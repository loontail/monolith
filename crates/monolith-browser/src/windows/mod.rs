//! The Windows engine: own WebView2 controllers, one per tab, each in its own child window of
//! the main window, one environment and data folder per identity.
//!
//! Every COM object lives on the UI thread, in [`UI`]. Other threads post closures to it and
//! get plain values back through a channel with a deadline; completion handlers run on the UI
//! thread and answer the same way, so nothing pumps messages or blocks the UI thread. No
//! borrow of `UI` is held across a COM call: a call may run an event handler at once.

mod args;
mod ask;
mod claims;
mod com;
mod devtools;
mod find;
pub mod listen;
#[cfg(test)]
mod live;
mod menu;
mod process;
mod tab;
mod zoom;

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread::ThreadId;
use std::time::{Duration, Instant, SystemTime};

use url::Url;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC,
    COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO, COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK,
    COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT, CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2,
    ICoreWebView2_3, ICoreWebView2_13, ICoreWebView2_19, ICoreWebView2Controller, ICoreWebView2Environment,
    ICoreWebView2Environment5, ICoreWebView2Environment7, ICoreWebView2Environment10, ICoreWebView2EnvironmentOptions,
};
use webview2_com::{
    BrowserProcessExitedEventHandler, CallDevToolsProtocolMethodCompletedHandler, CapturePreviewCompletedHandler,
    CoreWebView2EnvironmentOptions, CreateCoreWebView2ControllerCompletedHandler,
    CreateCoreWebView2EnvironmentCompletedHandler, TrySuspendCompletedHandler,
};
use windows::Win32::Foundation::{HWND, RECT};
use windows::core::{Interface, PCWSTR};

use crate::data;
use crate::engine::{
    BrowserEngine, Chord, CloseReason, ColorScheme, EngineCapabilities, EngineChoices, EngineConfig, EngineError,
    EngineEvent, EngineResult, FindRequest, HistoryAction, MAX_HOLES, MAX_SHOWN_TITLE, MAX_SHOWN_URL, MAX_TABS,
    NO_ZOOM, OpenTab, PixelHole, PixelRect, TabContent, TabId, TabInfo, shown_text,
};
use crate::grant::{BrowserClick, EnvironmentCleared};
use crate::identity::Identity;
use crate::local::{LocalSite, START_SCRIPT};
use crate::policy::{RequestKind, TabScope};
use crate::prompts::{Answer, DownloadInfo, Prompt, PromptId};

use self::com::{HostWindow, Shape};
use self::process::Running;

/// The agent flags turn on with their implementation.
pub const CAPABILITIES: EngineCapabilities = EngineCapabilities {
    tabs: true,
    identities: true,
    in_private: true,
    local_pages: true,
    capture: true,
    ends_with_app: true,
    prompts: true,
    downloads: true,
    local_web: true,
    dev_tools: true,
    smart_screen: true,
    runtime_services: true,
    find: true,
    zoom: true,
    // Measured on the real runtime.
    cutouts: true,
    context_menu: true,
    local_servers: true,
    trusted_input: false,
    ax_tree: false,
    network_log: false,
    response_bodies: false,
    isolated_world: false,
};

/// An identity's first start can take several seconds.
const OPEN_DEADLINE: Duration = Duration::from_secs(60);
const CALL_DEADLINE: Duration = Duration::from_secs(10);
const CAPTURE_DEADLINE: Duration = Duration::from_secs(5);
/// The size of a page that was never placed.
const DEFAULT_SIZE: (i32, i32) = (1024, 768);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What every thread shares.
struct Shared {
    config: EngineConfig,
    ui_thread: OnceLock<ThreadId>,
    stopped: AtomicBool,
    next_tab: AtomicU32,
    next_prompt: AtomicU32,
    /// The tabs as last reported, for [`BrowserEngine::tabs`].
    tabs: Mutex<BTreeMap<TabId, TabInfo>>,
    /// The downloads of this run, for [`BrowserEngine::downloads`].
    downloads: Mutex<BTreeMap<PromptId, DownloadInfo>>,
    /// An environment was started.
    started: AtomicBool,
    /// The user's choices as last given ([`BrowserEngine::set_choices`]).
    choices: Mutex<Option<EngineChoices>>,
    /// The colours pages are asked for.
    scheme: Mutex<ColorScheme>,
    /// Reads local pages' files off the UI thread (one thread, started with the first page).
    reader: Mutex<Option<mpsc::Sender<ReadJob>>>,
    /// Extra browser arguments of a test (the post-start check, network off).
    #[cfg(test)]
    test_args: Mutex<String>,
}

impl Shared {
    fn emit(&self, event: EngineEvent) {
        (self.config.events)(event);
    }

    fn next_prompt(&self) -> PromptId {
        PromptId(self.next_prompt.fetch_add(1, Ordering::Relaxed))
    }

    fn on_ui_thread(&self) -> bool {
        self.ui_thread.get() == Some(&std::thread::current().id())
    }

    /// The user's choices now. `read` are those the host read before it asked for a tab: they may
    /// be older than a change that came meanwhile.
    fn choices_now(&self, read: EngineChoices) -> EngineChoices {
        lock(&self.choices).unwrap_or(read)
    }

    /// Posts `f` to the UI thread.
    fn post(self: &Arc<Self>, f: impl FnOnce(&Arc<Shared>) + Send + 'static) -> bool {
        let shared = Arc::clone(self);
        (self.config.ui)(Box::new(move || {
            let _ = shared.ui_thread.set(std::thread::current().id());
            f(&shared);
        }))
    }
}

type ReadJob = Box<dyn FnOnce() + Send>;

impl Shared {
    /// Runs `job` on the reader thread; `false` when it cannot.
    fn read(&self, job: ReadJob) -> bool {
        let mut reader = lock(&self.reader);
        if reader.is_none() {
            let (tx, rx) = mpsc::channel::<ReadJob>();
            let spawned = std::thread::Builder::new().name("browser-local-pages".into()).spawn(move || {
                for job in rx {
                    job();
                }
            });
            if spawned.is_ok() {
                *reader = Some(tx);
            }
        }
        reader.as_ref().is_some_and(|tx| tx.send(job).is_ok())
    }
}

/// Answers a waiting caller. Dropped without an answer, the caller gets an error.
struct Reply<T>(SyncSender<EngineResult<T>>);

impl<T> Reply<T> {
    /// `false` when the caller has given up waiting.
    fn send(&self, value: EngineResult<T>) -> bool {
        self.0.try_send(value).is_ok()
    }
}

/// The UI thread's own state.
#[derive(Default)]
struct Ui {
    slots: BTreeMap<Identity, Slot>,
    /// What was being created for identities that were stopped meanwhile.
    ending: BTreeMap<Identity, Ending>,
    next_creation: u64,
    tabs: BTreeMap<TabId, Tab>,
    /// Tabs being created.
    opening: usize,
    rect: Option<PixelRect>,
    active: Option<TabId>,
    minimized: bool,
    /// Requests of local pages whose file is being read.
    local_requests: BTreeMap<u64, tab::LocalRequest>,
    next_local: u64,
    /// Pages' questions that wait for the user.
    prompts: BTreeMap<PromptId, ask::Waiting>,
    downloads: BTreeMap<PromptId, ask::Download>,
}

impl Ui {
    /// A number for something that is being created: the engine answers later, and by then the
    /// identity may have been stopped ([`close_identity`]).
    fn next_creation(&mut self) -> u64 {
        self.next_creation += 1;
        self.next_creation
    }
}

type EnvWaiter = Box<dyn FnOnce(EngineResult<ICoreWebView2Environment>)>;

/// One identity's environment.
#[derive(Default)]
struct Slot {
    env: Option<ICoreWebView2Environment>,
    /// Which creation it came from.
    created: u64,
    /// The creation that is under way.
    starting: Option<u64>,
    /// The web hosts the environment resolves for a local page.
    web: Vec<String>,
    /// The choices it started with.
    choices: EngineChoices,
    /// Tabs waiting for the environment while it is being created.
    waiting: Vec<EnvWaiter>,
    /// Tabs whose controller is being created, with who waits for them.
    creating: BTreeMap<u64, TabDone>,
    running: Option<Running>,
    /// Puts its pages' developer tools beside the main window.
    tools: Option<devtools::Watch>,
}

/// What was being created for an identity when it was stopped. It ends as soon as it is there;
/// until then the identity's browser may still start.
#[derive(Default)]
struct Ending {
    /// How much has not come yet.
    left: usize,
    /// The browser processes that came with it.
    running: Vec<Running>,
    /// Who stopped the identity, and ends them.
    waiting: Vec<Reply<Vec<Running>>>,
}

struct Tab {
    info: TabInfo,
    host: HostWindow,
    controller: ICoreWebView2Controller,
    core: ICoreWebView2,
    /// The host of a local page.
    local: Option<LocalSite>,
    suspended: bool,
    /// What its window leaves out now.
    shape: Shape,
    /// Its search, once something was looked for.
    find: Option<find::Finder>,
    /// The choices in force for it (a popup takes them).
    choices: EngineChoices,
    /// The page was told to show no more dialogs (until it is left).
    muted: bool,
    /// The address of the navigation under way, and whether its certificate was refused or it
    /// became a download.
    navigating: String,
    bad_certificate: bool,
    downloaded: bool,
    /// The user stopped it, or entered another address, whose navigation starts when it has ended:
    /// that it ends then is no failure.
    stopped: bool,
    replaced: bool,
}

thread_local! {
    static UI: RefCell<Ui> = RefCell::new(Ui::default());
}

fn ui<T>(f: impl FnOnce(&mut Ui) -> T) -> T {
    UI.with(|u| f(&mut u.borrow_mut()))
}

fn core_of(tab: TabId) -> EngineResult<ICoreWebView2> {
    ui(|u| u.tabs.get(&tab).map(|t| t.core.clone())).ok_or(EngineError::NoTab)
}

pub struct WebView2Engine {
    shared: Arc<Shared>,
}

impl WebView2Engine {
    pub fn new(config: EngineConfig) -> WebView2Engine {
        WebView2Engine {
            shared: Arc::new(Shared {
                config,
                ui_thread: OnceLock::new(),
                stopped: AtomicBool::new(false),
                next_tab: AtomicU32::new(1),
                next_prompt: AtomicU32::new(1),
                tabs: Mutex::default(),
                downloads: Mutex::default(),
                started: AtomicBool::new(false),
                choices: Mutex::default(),
                scheme: Mutex::default(),
                reader: Mutex::default(),
                #[cfg(test)]
                test_args: Mutex::default(),
            }),
        }
    }

    /// Runs `f` on the UI thread and waits for its answer.
    fn call<T: Send + 'static>(
        &self,
        deadline: Duration,
        f: impl FnOnce(&Arc<Shared>, Reply<T>) + Send + 'static,
    ) -> EngineResult<T> {
        if self.shared.on_ui_thread() {
            return Err(EngineError::WrongThread);
        }
        if self.shared.stopped.load(Ordering::Acquire) {
            return Err(EngineError::Stopped);
        }
        let (tx, rx) = mpsc::sync_channel(1);
        let posted = self.shared.post(move |shared| f(shared, Reply(tx)));
        if !posted {
            return Err(EngineError::Stopped);
        }
        match rx.recv_timeout(deadline) {
            Ok(result) => result,
            Err(RecvTimeoutError::Timeout) => Err(EngineError::Deadline),
            Err(RecvTimeoutError::Disconnected) => Err(EngineError::Stopped),
        }
    }

    /// [`Self::call`] for work that is done when `f` returns.
    fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Arc<Shared>) -> EngineResult<T> + Send + 'static,
    ) -> EngineResult<T> {
        self.call(CALL_DEADLINE, move |shared, reply| {
            let result = f(shared);
            reply.send(result);
        })
    }
}

// ---- Environments ------------------------------------------------------------------------

/// Hands `then` the identity's environment, creating it first when there is none.
fn with_environment(
    shared: &Arc<Shared>,
    identity: &Identity,
    cleared: Option<EnvironmentCleared>,
    choices: EngineChoices,
    web: &[String],
    then: EnvWaiter,
) {
    let (ready, same) = ui(|u| u.slots.get(identity).map_or((None, false), |s| (s.env.clone(), s.web == web)));
    if let Some(env) = ready {
        // A running environment keeps the hosts it started with; one whose browser process ended
        // must not join another engine's.
        let ours = data::identity_dir(&shared.config.data_root, identity).is_some_and(|d| claims::take(&d, shared));
        return then(match (same, ours) {
            (true, true) => Ok(env),
            (false, _) => Err(EngineError::Os("the environment has other hosts".into())),
            (_, false) => Err(EngineError::FolderInUse),
        });
    }
    let Some(cleared) = cleared else {
        // A popup needs its opener's environment, which is gone.
        return then(Err(EngineError::Stopped));
    };
    let first = ui(|u| {
        let creation = u.next_creation();
        let slot = u.slots.entry(identity.clone()).or_default();
        slot.waiting.push(then);
        slot.web = web.to_vec();
        if slot.starting.is_some() {
            return None;
        }
        slot.starting = Some(creation);
        slot.choices = choices;
        Some(creation)
    });
    if let Some(creation) = first {
        create_environment(shared, identity, creation, cleared, choices, web);
    }
}

fn environment_ready(
    shared: &Arc<Shared>,
    identity: &Identity,
    creation: u64,
    result: EngineResult<ICoreWebView2Environment>,
) {
    let waiting = ui(|u| {
        let slot = u.slots.get_mut(identity).filter(|s| s.starting == Some(creation))?;
        slot.starting = None;
        slot.created = creation;
        slot.env = result.as_ref().ok().cloned();
        Some(std::mem::take(&mut slot.waiting))
    });
    // The identity was stopped meanwhile, and who waited has heard of it.
    let Some(waiting) = waiting else { return ended(shared, identity, None) };
    if result.is_err()
        && let Some(dir) = data::identity_dir(&shared.config.data_root, identity)
    {
        claims::give_up(&dir, shared);
    }
    for then in waiting {
        then(result.clone());
    }
}

/// The options of every environment of the pane.
fn environment_options(arguments: String, language: String) -> ICoreWebView2EnvironmentOptions {
    let options = CoreWebView2EnvironmentOptions::default();
    // SAFETY: plain setters on an object no one else has yet.
    unsafe {
        options.set_additional_browser_arguments(arguments);
        options.set_language(language);
        options.set_allow_single_sign_on_using_os_primary_account(false);
        options.set_exclusive_user_data_folder_access(true);
        // The engine uploads crash dumps by default. With this they stay in the data folder
        // (`data::prune_crash_reports` bounds them) and nothing is sent.
        options.set_is_custom_crash_reporting_enabled(true);
        options.set_enable_tracking_prevention(true);
        options.set_are_browser_extensions_enabled(false);
    }
    options.into()
}

/// Starts an environment. `cleared` (the start guard's proof) ends here.
fn create_environment(
    shared: &Arc<Shared>,
    identity: &Identity,
    creation: u64,
    cleared: EnvironmentCleared,
    choices: EngineChoices,
    web: &[String],
) {
    let config = &shared.config;
    let Some(dir) = data::identity_dir(&config.data_root, identity) else {
        return environment_ready(shared, identity, creation, Err(EngineError::Folder("not a folder name".into())));
    };
    if !claims::take(&dir, shared) {
        tracing::error!(identity = %identity.key(), "browser: another engine of this process holds the folder");
        return environment_ready(shared, identity, creation, Err(EngineError::FolderInUse));
    }
    let arguments = args::browser_arguments(&config.policy.get(), identity, choices, web);
    #[cfg(test)]
    let arguments = format!("{arguments} {}", lock(&shared.test_args));
    let options = environment_options(arguments, config.language.clone());
    let started = Instant::now();
    let handler = {
        let (identity, dir, shared) = (identity.clone(), dir.clone(), Arc::clone(shared));
        CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
            let result = hr
                .map_err(|e| com::creation_error(&e))
                .and_then(|()| env.ok_or_else(|| EngineError::Os("no environment".into())))
                .and_then(|env| check_environment(&env, &dir).map(|()| env));
            if let Ok(env) = &result {
                watch_exit(&shared, env, &identity, creation);
                shared.started.store(true, Ordering::Release);
                tracing::info!(
                    identity = %identity.key(),
                    ms = started.elapsed().as_millis() as u64,
                    version = %com::text(|p| unsafe { env.BrowserVersionString(p) }),
                    "browser: environment ready"
                );
            }
            environment_ready(&shared, &identity, creation, result);
            Ok(())
        }))
    };
    cleared.spend();
    // SAFETY: the options and handler are COM objects that outlive the call; the folder is a
    // NUL-terminated string.
    let call = unsafe {
        CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &com::wide(&dir.to_string_lossy()), &options, &handler)
    };
    if let Err(e) = call {
        environment_ready(shared, identity, creation, Err(com::creation_error(&e)));
    }
}

/// The environment uses the folder it was asked to use: an override that moves it is refused.
fn check_environment(env: &ICoreWebView2Environment, dir: &std::path::Path) -> EngineResult<()> {
    let actual = env
        .cast::<ICoreWebView2Environment7>()
        .map(|e| com::text(|p| unsafe { e.UserDataFolder(p) }))
        .map_err(|e| com::os(&e))?;
    let same = |a: &str, b: &str| a.trim_end_matches('\\').eq_ignore_ascii_case(b.trim_end_matches('\\'));
    if same(&actual, &dir.to_string_lossy()) {
        Ok(())
    } else {
        tracing::error!("browser: the environment uses another data folder than asked for");
        Err(EngineError::Tampered("another data folder"))
    }
}

/// Tabs end with their browser process; the next tab starts a new environment (and so asks the
/// start guard again).
fn watch_exit(shared: &Arc<Shared>, env: &ICoreWebView2Environment, identity: &Identity, creation: u64) {
    let Ok(env5) = env.cast::<ICoreWebView2Environment5>() else { return };
    let (identity, shared) = (identity.clone(), Arc::downgrade(shared));
    let handler = BrowserProcessExitedEventHandler::create(Box::new(move |_, args| {
        let mut pid = 0u32;
        if let Some(a) = args {
            // SAFETY: reads an out-parameter.
            unsafe {
                let _ = a.BrowserProcessId(&mut pid);
            }
        }
        if let Some(shared) = shared.upgrade() {
            browser_exited(&shared, &identity, creation, pid);
        }
        Ok(())
    }));
    let mut token = 0i64;
    // SAFETY: registers a handler; it lives as long as the environment.
    unsafe {
        let _ = env5.add_BrowserProcessExited(&handler, &mut token);
    }
}

fn browser_exited(shared: &Arc<Shared>, identity: &Identity, creation: u64, pid: u32) {
    let (gone, running) = ui(|u| {
        // An older environment or process of the same identity: its tabs are gone already.
        let current = |s: &Slot| s.created == creation && s.running.as_ref().is_none_or(|r| r.pid == pid);
        let Some(slot) = u.slots.get_mut(identity).filter(|s| current(s)) else { return (Vec::new(), None) };
        slot.env = None;
        let running = slot.running.take();
        let gone: Vec<TabId> = u.tabs.iter().filter(|(_, t)| &t.info.identity == identity).map(|(id, _)| *id).collect();
        (gone, running)
    });
    for id in gone {
        close_tab(shared, id, CloseReason::BrowserEnded);
    }
    ask::downloads_ended(shared, identity);
    // Dropping the job ends helpers that outlived the browser process.
    drop(running);
    tracing::debug!(identity = %identity.key(), pid, "browser: process exited");
}

// ---- Tabs --------------------------------------------------------------------------------

/// A tab to create.
struct TabRequest {
    identity: Identity,
    /// `None` for a popup: the engine navigates it.
    content: Option<TabContent>,
    opener: Option<TabId>,
    choices: EngineChoices,
}

impl TabRequest {
    /// The site of a local page.
    fn site(&self) -> Option<&LocalSite> {
        match &self.content {
            Some(TabContent::Local(site, _)) => Some(site),
            Some(TabContent::Page(_)) | None => None,
        }
    }
}

/// Called on the UI thread with the tab, or why there is none.
type TabDone = Box<dyn FnOnce(EngineResult<(TabInfo, ICoreWebView2)>)>;

fn create_tab(shared: &Arc<Shared>, cleared: Option<EnvironmentCleared>, request: TabRequest, done: TabDone) {
    if shared.stopped.load(Ordering::Acquire) {
        return done(Err(EngineError::Stopped));
    }
    let full = ui(|u| {
        let full = u.tabs.len() + u.opening >= MAX_TABS;
        if !full {
            u.opening += 1;
        }
        full
    });
    if full {
        return done(Err(EngineError::TabLimit));
    }
    let done: TabDone = Box::new(move |result| {
        ui(|u| u.opening = u.opening.saturating_sub(1));
        done(result);
    });
    let (identity, choices) = (request.identity.clone(), shared.choices_now(request.choices));
    let web: Vec<String> = request.site().map(|s| s.web().to_vec()).unwrap_or_default();
    let then: EnvWaiter = {
        let shared = Arc::clone(shared);
        Box::new(move |env| match env {
            Ok(env) => create_controller(&shared, &env, request, done),
            Err(e) => done(Err(e)),
        })
    };
    with_environment(shared, &identity, cleared, choices, &web, then);
}

/// Who waits for a tab whose controller is being created. `None`: its identity was stopped, and
/// they have heard of it.
fn waits_for(identity: &Identity, creation: u64) -> Option<TabDone> {
    ui(|u| u.slots.get_mut(identity)?.creating.remove(&creation))
}

fn create_controller(shared: &Arc<Shared>, env: &ICoreWebView2Environment, request: TabRequest, done: TabDone) {
    let rect = ui(|u| u.rect);
    let size = rect.map_or(DEFAULT_SIZE, |r| (r.width, r.height));
    let host = match HostWindow::new(shared.config.parent.0, size) {
        Ok(host) => host,
        Err(e) => return done(Err(com::os(&e))),
    };
    let hwnd = host.hwnd();
    let identity = request.identity.clone();
    let creation = ui(|u| {
        let creation = u.next_creation();
        let Some(slot) = u.slots.get_mut(&identity) else { return Err(done) };
        slot.creating.insert(creation, done);
        Ok(creation)
    });
    let creation = match creation {
        Ok(creation) => creation,
        Err(done) => return done(Err(EngineError::Stopped)),
    };
    let asked = Instant::now();
    let start = || -> windows::core::Result<()> {
        let env10: ICoreWebView2Environment10 = env.cast()?;
        // SAFETY: COM calls on the UI thread; every object outlives its call.
        unsafe {
            let options = env10.CreateCoreWebView2ControllerOptions()?;
            options.SetProfileName(&com::wide(request.identity.profile_name()))?;
            options.SetIsInPrivateModeEnabled(request.identity.in_private())?;
            let handler = {
                let (shared, env) = (Arc::clone(shared), env.clone());
                let mut pending = Some((request, host));
                CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |hr, controller| {
                    let Some((request, host)) = pending.take() else { return Ok(()) };
                    // An identity's first one starts its browser process.
                    tracing::debug!(ms = asked.elapsed().as_millis() as u64, "browser: controller ready");
                    let controller = hr
                        .map_err(|e| com::creation_error(&e))
                        .and_then(|()| controller.ok_or_else(|| EngineError::Os("no controller".into())));
                    match (waits_for(&request.identity, creation), controller) {
                        (Some(done), Ok(controller)) => adopt(&shared, &env, &controller, host, request, done),
                        (Some(done), Err(e)) => done(Err(e)),
                        (None, controller) => ended(&shared, &request.identity, controller.ok().map(|c| (&env, c))),
                    }
                    Ok(())
                }))
            };
            env10.CreateCoreWebView2ControllerWithOptions(hwnd, &options, &handler)
        }
    };
    if let Err(e) = start()
        && let Some(done) = waits_for(&identity, creation)
    {
        done(Err(com::creation_error(&e)));
    }
}

/// Something that was being created when its identity was stopped has come, or will not: a page
/// closes before anything loads in it, and whoever stopped the identity ends its browser.
fn ended(
    shared: &Arc<Shared>,
    identity: &Identity,
    late: Option<(&ICoreWebView2Environment, ICoreWebView2Controller)>,
) {
    let dir = data::identity_dir(&shared.config.data_root, identity);
    let running = late.and_then(|(env, controller)| {
        let mut pid = 0u32;
        // SAFETY: reads an out-parameter of the controller we just got.
        let known = unsafe { controller.CoreWebView2().and_then(|core| core.BrowserProcessId(&mut pid)) };
        let running = known.ok().and_then(|()| {
            if let Some(dir) = &dir {
                claims::runs(dir, shared, pid);
            }
            Running::tie(env, pid).ok()
        });
        // SAFETY: closes it; nothing has loaded in it.
        unsafe {
            let _ = controller.Close();
        }
        running
    });
    let over = ui(|u| {
        let ending = u.ending.get_mut(identity)?;
        ending.left = ending.left.saturating_sub(1);
        ending.running.extend(running);
        if ending.left > 0 { None } else { u.ending.remove(identity) }
    });
    let Some(Ending { mut running, waiting, .. }) = over else { return };
    if let Some(dir) = dir.filter(|_| !ui(|u| u.slots.contains_key(identity))) {
        claims::give_up(&dir, shared);
    }
    // Nobody waits (any more): the job ends them with its last handle.
    for reply in waiting {
        reply.send(Ok(std::mem::take(&mut running)));
    }
}

/// Turns a new controller into a tab: the process is tied and checked, the settings, the
/// handlers and the request filter are in place, and only then anything loads.
fn adopt(
    shared: &Arc<Shared>,
    env: &ICoreWebView2Environment,
    controller: &ICoreWebView2Controller,
    host: HostWindow,
    request: TabRequest,
    done: TabDone,
) {
    let local = request.site().cloned();
    let started = ui(|u| u.slots.get(&request.identity).map(|s| s.choices)).unwrap_or(request.choices);
    let now = shared.choices_now(request.choices);
    let choices = EngineChoices { smart_screen: started.smart_screen_now(now), ..now };
    let id = TabId(shared.next_tab.fetch_add(1, Ordering::Relaxed));
    let prepared = (|| -> EngineResult<ICoreWebView2> {
        // SAFETY: COM calls on the UI thread.
        let core = unsafe { controller.CoreWebView2() }.map_err(|e| com::os(&e))?;
        tie(shared, env, &core, &request.identity)?;
        tab::configure(controller, &core, choices.smart_screen && local.is_none()).map_err(|e| tab::too_old(&e))?;
        set_scheme(&core, &request.identity, *lock(&shared.scheme));
        tab::arm(shared, id, env, controller, &core, local.as_ref()).map_err(|e| tab::too_old(&e))?;
        // SAFETY: as above. The controller stays visible; showing and hiding a tab is its
        // window's.
        unsafe {
            let (width, height) = ui(|u| u.rect).map_or(DEFAULT_SIZE, |r| (r.width, r.height));
            let _ = controller.SetBounds(RECT { left: 0, top: 0, right: width, bottom: height });
            let _ = controller.SetIsVisible(!ui(|u| u.minimized));
        }
        Ok(core)
    })();
    let core = match prepared {
        Ok(core) => core,
        Err(e) => {
            // SAFETY: closes the controller we just got; nothing has loaded in it.
            unsafe {
                let _ = controller.Close();
            }
            return done(Err(e));
        }
    };
    let info = TabInfo {
        id,
        identity: request.identity.clone(),
        opener: request.opener,
        local: local.is_some(),
        web: local.as_ref().map(|s| s.web().to_vec()).unwrap_or_default(),
        url: "about:blank".into(),
        title: String::new(),
        loading: false,
        can_go_back: false,
        can_go_forward: false,
        error: None,
        crashed: false,
        zoom: NO_ZOOM,
        ready: false,
        document: 0,
    };
    ui(|u| {
        u.tabs.insert(
            id,
            Tab {
                info: info.clone(),
                host,
                controller: controller.clone(),
                core: core.clone(),
                local: local.clone(),
                suspended: false,
                shape: Shape::default(),
                find: None,
                choices,
                muted: false,
                navigating: String::new(),
                bad_certificate: false,
                downloaded: false,
                stopped: false,
                replaced: false,
            },
        )
    });
    // A change that came meanwhile found no tab.
    if local.is_none() && shared.choices_now(request.choices) != now {
        apply_choices(id, shared.choices_now(request.choices));
    }
    set_scheme(&core, &request.identity, *lock(&shared.scheme));
    lock(&shared.tabs).insert(id, info.clone());
    shared.emit(EngineEvent::Tab { tab: info.clone() });
    match request.content {
        Some(TabContent::Page(url)) => {
            let result = load(shared, &core, &url, local.as_ref());
            finish_open(shared, id, info, core, result, done);
        }
        Some(TabContent::Local(_, url)) => {
            // The script that removes WebRTC is in place before the first document.
            let shared = Arc::clone(shared);
            tab::add_start_script(
                &core.clone(),
                START_SCRIPT,
                Box::new(move |added| {
                    let result = added.and_then(|()| load(&shared, &core, &url, local.as_ref()));
                    finish_open(&shared, id, info, core, result, done);
                }),
            );
        }
        None => done(Ok((info, core))),
    }
}

fn finish_open(
    shared: &Arc<Shared>,
    id: TabId,
    info: TabInfo,
    core: ICoreWebView2,
    result: EngineResult<()>,
    done: TabDone,
) {
    match result {
        Ok(()) => done(Ok((info, core))),
        Err(e) => {
            close_tab(shared, id, CloseReason::Host);
            done(Err(e));
        }
    }
}

/// The only way the engine itself navigates. The policy is asked here because a `javascript:`
/// address runs in the page without any navigation event.
fn load(shared: &Shared, core: &ICoreWebView2, url: &Url, local: Option<&LocalSite>) -> EngineResult<()> {
    let policy = shared.config.policy.get();
    policy.check_url(url, RequestKind::Page, scope_of(local)).map_err(EngineError::Blocked)?;
    // SAFETY: COM call on the UI thread.
    unsafe { core.Navigate(&com::wide(url.as_str())) }.map_err(|e| com::os(&e))
}

/// Ties the identity's browser process to the app and checks how it was started (both once per
/// process).
fn tie(
    shared: &Arc<Shared>,
    env: &ICoreWebView2Environment,
    core: &ICoreWebView2,
    identity: &Identity,
) -> EngineResult<()> {
    let mut pid = 0u32;
    // SAFETY: reads an out-parameter.
    unsafe { core.BrowserProcessId(&mut pid) }.map_err(|e| com::os(&e))?;
    if ui(|u| u.slots.get(identity).and_then(|s| s.running.as_ref()).is_some_and(|r| r.pid == pid)) {
        return Ok(());
    }
    if let Some(dir) = data::identity_dir(&shared.config.data_root, identity) {
        claims::runs(&dir, shared, pid);
    }
    let running = Running::tie(env, pid)?;
    if let Err(e) = running.verify() {
        running.kill();
        return Err(e);
    }
    let tools = devtools::watch(shared.config.parent.0, pid);
    // What is replaced, or comes too late, ends outside the borrow.
    let tied = ui(|u| match u.slots.get_mut(identity) {
        Some(slot) => {
            slot.tools = tools;
            Ok(slot.running.replace(running))
        }
        None => Err(running),
    });
    tied.map(drop).map_err(|_| EngineError::Stopped)
}

/// Closes a tab and reports it. Nothing when it is gone already.
fn close_tab(shared: &Arc<Shared>, id: TabId, reason: CloseReason) {
    // Nothing of the page waits for an answer any more.
    ask::refuse_all(shared, id, true);
    let Some(tab) = ui(|u| {
        if u.active == Some(id) {
            u.active = None;
        }
        u.tabs.remove(&id)
    }) else {
        return;
    };
    // SAFETY: the controller is ours; closed once.
    unsafe {
        let _ = tab.controller.Close();
    }
    let identity = tab.info.identity.clone();
    // The window goes after its controller.
    drop(tab);
    if identity.in_private() && !ui(|u| u.tabs.values().any(|t| t.info.identity == identity)) {
        // Its session ends with its last page, and so does what its sites were told.
        shared.config.sites.clear(&identity);
        shared.config.zooms.clear(&identity);
    }
    lock(&shared.tabs).remove(&id);
    shared.emit(EngineEvent::Closed { tab: id, reason });
}

/// Reads the tab's state from the engine, applies `change` and reports it.
fn update_tab(shared: &Arc<Shared>, id: TabId, change: impl FnOnce(&mut TabInfo)) {
    let Ok(core) = core_of(id) else { return };
    // SAFETY: reads out-parameters on the UI thread.
    let (url, title, back, forward) = unsafe {
        (
            com::text(|p| core.Source(p)),
            com::text(|p| core.DocumentTitle(p)),
            com::flag(|b| core.CanGoBack(b)),
            com::flag(|b| core.CanGoForward(b)),
        )
    };
    let info = ui(|u| {
        let tab = u.tabs.get_mut(&id)?;
        let before = tab.info.clone();
        tab.info.url = shown_text(&url, MAX_SHOWN_URL);
        tab.info.title = shown_text(&title, MAX_SHOWN_TITLE);
        tab.info.can_go_back = back;
        tab.info.can_go_forward = forward;
        change(&mut tab.info);
        (tab.info != before).then(|| tab.info.clone())
    });
    if let Some(info) = info {
        lock(&shared.tabs).insert(id, info.clone());
        shared.emit(EngineEvent::Tab { tab: info });
    }
}

/// Something of the tab's page has arrived: its window shows where it is placed. Before that there
/// is nothing in it but the engine's own ground.
fn tab_ready(shared: &Arc<Shared>, id: TabId) {
    if ui(|u| u.tabs.get(&id).is_some_and(|t| !t.info.ready)) {
        update_tab(shared, id, |info| info.ready = true);
        show_active();
    }
}

/// The colours a tab's pages are asked for. A runtime that cannot be told keeps the system's.
fn set_scheme(core: &ICoreWebView2, identity: &Identity, scheme: ColorScheme) {
    let (value, media) = match scheme {
        ColorScheme::Auto => (COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO, ""),
        ColorScheme::Light => (COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT, "light"),
        ColorScheme::Dark => (COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK, "dark"),
    };
    // SAFETY: COM calls on the UI thread; the handler outlives its call.
    let set = unsafe {
        core.cast::<ICoreWebView2_13>()
            .and_then(|c| c.Profile())
            .and_then(|p| p.SetPreferredColorScheme(value))
            .and_then(|()| {
                if !identity.in_private() {
                    return Ok(());
                }
                // An InPrivate profile takes the value and asks pages for the system's all the same
                // (runtime 158): their tab is told.
                let params = format!(r#"{{"features":[{{"name":"prefers-color-scheme","value":"{media}"}}]}}"#);
                let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                core.CallDevToolsProtocolMethod(&com::wide("Emulation.setEmulatedMedia"), &com::wide(&params), &done)
            })
    };
    if let Err(e) = set {
        tracing::debug!(error = %e, "browser: pages keep the system's colours");
    }
}

/// The tab's policy scope.
fn scope_of(site: Option<&LocalSite>) -> TabScope<'_> {
    match site {
        Some(site) => TabScope::Local { host: site.host(), web: site.web() },
        None => TabScope::Web,
    }
}

// ---- The trait ---------------------------------------------------------------------------

impl BrowserEngine for WebView2Engine {
    fn capabilities(&self) -> EngineCapabilities {
        CAPABILITIES
    }

    fn open_tab(&self, cleared: EnvironmentCleared, tab: OpenTab) -> EngineResult<TabInfo> {
        let policy = self.shared.config.policy.get();
        match (&tab.content, &tab.identity) {
            (TabContent::Page(url), identity) if identity.is_choosable() => {
                policy.check_url(url, RequestKind::Page, TabScope::Web).map_err(EngineError::Blocked)?;
            }
            // Offline in the shared local environment, with web access only in one of its own.
            (TabContent::Local(site, url), identity)
                if identity.is_local() && site.web().is_empty() == (*identity == Identity::LocalPages) =>
            {
                policy.check_url(url, RequestKind::Page, scope_of(Some(site))).map_err(EngineError::Blocked)?;
            }
            // A page as the local identity, or a local page as a profile.
            _ => return Err(EngineError::Os("this identity does not open that".into())),
        }
        let dir = data::prepare(&self.shared.config.data_root, &tab.identity)
            .map_err(|e| EngineError::Folder(e.to_string()))?;
        if !lock(&self.shared.tabs).values().any(|t| t.identity == tab.identity) {
            // What a crash of an earlier run left stays within its bounds.
            data::prune_crash_reports(&dir, SystemTime::now());
        }
        self.call(OPEN_DEADLINE, move |shared, reply| {
            let request =
                TabRequest { identity: tab.identity, content: Some(tab.content), opener: None, choices: tab.choices };
            let late = Arc::clone(shared);
            create_tab(
                shared,
                Some(cleared),
                request,
                Box::new(move |result| {
                    let id = result.as_ref().ok().map(|(info, _)| info.id);
                    let heard = reply.send(result.map(|(info, _)| info));
                    // The caller gave up: no tab nobody knows of.
                    if let (false, Some(id)) = (heard, id) {
                        close_tab(&late, id, CloseReason::Host);
                    }
                }),
            );
        })
    }

    fn close_tab(&self, tab: TabId) -> EngineResult<()> {
        self.run(move |shared| {
            core_of(tab)?;
            close_tab(shared, tab, CloseReason::Host);
            Ok(())
        })
    }

    fn tabs(&self) -> EngineResult<Vec<TabInfo>> {
        Ok(lock(&self.shared.tabs).values().cloned().collect())
    }

    fn navigate(&self, tab: TabId, url: &Url) -> EngineResult<()> {
        let url = url.clone();
        self.run(move |shared| {
            let (core, site) =
                ui(|u| u.tabs.get(&tab).map(|t| (t.core.clone(), t.local.clone()))).ok_or(EngineError::NoTab)?;
            // A dialog must not hold the tab against the user.
            ask::refuse_all(shared, tab, false);
            let replaced = |replaced: bool| {
                ui(|u| {
                    if let Some(t) = u.tabs.get_mut(&tab) {
                        t.replaced = replaced && t.info.loading;
                    }
                });
            };
            replaced(true);
            load(shared, &core, &url, site.as_ref()).inspect_err(|_| replaced(false))
        })
    }

    fn history(&self, tab: TabId, action: HistoryAction) -> EngineResult<()> {
        self.run(move |shared| {
            let core = core_of(tab)?;
            ask::refuse_all(shared, tab, false);
            ui(|u| {
                if let Some(t) = u.tabs.get_mut(&tab) {
                    t.stopped = t.info.loading && action == HistoryAction::Stop;
                }
            });
            // SAFETY: COM calls on the UI thread.
            unsafe {
                match action {
                    HistoryAction::Back => core.GoBack(),
                    HistoryAction::Forward => core.GoForward(),
                    HistoryAction::Reload => core.Reload(),
                    HistoryAction::Stop => core.Stop(),
                }
            }
            .map_err(|e| com::os(&e))?;
            if action == HistoryAction::Reload {
                update_tab(shared, tab, |info| info.crashed = false);
            }
            Ok(())
        })
    }

    fn place(&self, rect: Option<PixelRect>, active: Option<TabId>, holes: &[PixelHole]) -> EngineResult<()> {
        let holes: Vec<PixelHole> = holes.iter().take(MAX_HOLES).copied().collect();
        self.run(move |_| {
            if let Some(id) = active
                && ui(|u| !u.tabs.contains_key(&id))
            {
                return Err(EngineError::NoTab);
            }
            let (tabs, resumed): (Vec<(HWND, ICoreWebView2Controller)>, _) = ui(|u| {
                if rect.is_some() {
                    u.rect = rect;
                }
                u.active = active.filter(|_| rect.is_some());
                let minimized = u.minimized;
                let resumed = u.active.and_then(|id| u.tabs.get_mut(&id)).filter(|t| t.suspended).map(|t| {
                    t.suspended = false;
                    (t.controller.clone(), t.core.clone(), minimized)
                });
                (u.tabs.values().map(|t| (t.host.hwnd(), t.controller.clone())).collect(), resumed)
            });
            if let Some((controller, core, minimized)) = resumed {
                resume_tab(&controller, &core, minimized).map_err(|e| com::os(&e))?;
            }
            if let Some(r) = rect {
                for (hwnd, controller) in &tabs {
                    com::place_window(*hwnd, r);
                    // SAFETY: COM call on the UI thread.
                    unsafe {
                        let _ = controller.SetBounds(RECT { left: 0, top: 0, right: r.width, bottom: r.height });
                    }
                }
                cut_active(r, &holes);
            }
            show_active();
            Ok(())
        })
    }

    fn window_moved(&self) {
        self.shared.post(|_| {
            let controllers: Vec<ICoreWebView2Controller> =
                ui(|u| u.tabs.values().map(|t| t.controller.clone()).collect());
            for c in controllers {
                // SAFETY: COM call on the UI thread.
                unsafe {
                    let _ = c.NotifyParentWindowPositionChanged();
                }
            }
            devtools::follow();
        });
    }

    fn window_minimized(&self, minimized: bool) {
        self.shared.post(move |_| {
            let controllers: Vec<ICoreWebView2Controller> = ui(|u| {
                if u.minimized == minimized {
                    return Vec::new();
                }
                u.minimized = minimized;
                u.tabs.values().filter(|t| !t.suspended).map(|t| t.controller.clone()).collect()
            });
            for c in controllers {
                // SAFETY: COM call on the UI thread.
                unsafe {
                    let _ = c.SetIsVisible(!minimized);
                }
            }
            devtools::away(minimized);
        });
    }

    fn focus(&self, tab: TabId) -> EngineResult<()> {
        self.run(move |_| {
            let controller = ui(|u| u.tabs.get(&tab).map(|t| t.controller.clone())).ok_or(EngineError::NoTab)?;
            // SAFETY: COM call on the UI thread.
            unsafe { controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) }.map_err(|e| com::os(&e))
        })
    }

    fn set_chords(&self, chords: Vec<Chord>) {
        self.shared.config.chords.set(chords);
    }

    fn find(&self, tab: TabId, request: FindRequest) -> EngineResult<()> {
        self.run(move |shared| find::request(shared, tab, request))
    }

    fn zoom(&self, tab: TabId, percent: u16) -> EngineResult<u16> {
        self.run(move |shared| zoom::set(shared, tab, percent))
    }

    fn set_color_scheme(&self, scheme: ColorScheme) {
        // First: a tab that is being opened takes it when it is there.
        *lock(&self.shared.scheme) = scheme;
        self.shared.post(move |_| {
            let tabs: Vec<_> = ui(|u| u.tabs.values().map(|t| (t.core.clone(), t.info.identity.clone())).collect());
            for (core, identity) in tabs {
                set_scheme(&core, &identity, scheme);
            }
        });
    }

    fn suspend(&self, tab: TabId, suspended: bool) -> EngineResult<()> {
        self.call(CALL_DEADLINE, move |_, reply| {
            let parts = ui(|u| {
                // What the user looks at goes on.
                let suspended = suspended && u.active != Some(tab);
                let t = u.tabs.get_mut(&tab)?;
                t.suspended = suspended;
                Some((t.controller.clone(), t.core.clone(), u.minimized, suspended))
            });
            let Some((controller, core, minimized, suspended)) = parts else {
                reply.send(Err(EngineError::NoTab));
                return;
            };
            let reply = Rc::new(reply);
            let result = suspend_tab(&controller, &core, suspended, minimized, &reply);
            match result {
                Ok(true) => {}
                Ok(false) => {
                    reply.send(Ok(()));
                }
                Err(e) => {
                    reply.send(Err(com::os(&e)));
                }
            }
        })
    }

    fn answer(&self, click: &BrowserClick, tab: TabId, prompt: PromptId, answer: Answer) -> EngineResult<()> {
        // The proof stays on this side; the UI thread gets one made from it.
        let click = click.forward();
        self.run(move |shared| ask::answer(shared, &click, tab, prompt, answer))
    }

    fn prompts(&self) -> EngineResult<Vec<Prompt>> {
        self.run(|_| Ok(ask::waiting()))
    }

    fn downloads(&self) -> EngineResult<Vec<DownloadInfo>> {
        Ok(lock(&self.shared.downloads).values().cloned().collect())
    }

    fn cancel_download(&self, download: PromptId) -> EngineResult<()> {
        self.run(move |shared| ask::cancel_download(shared, download))
    }

    fn download_path(&self, download: PromptId) -> EngineResult<PathBuf> {
        self.run(move |_| ask::download_path(download))
    }

    /// The runtime's window of the page's tools, beside the main window ([`devtools`]).
    fn open_dev_tools(&self, tab: TabId) -> EngineResult<()> {
        self.run(move |_| {
            let core = core_of(tab)?;
            // SAFETY: COM call on the UI thread.
            unsafe { core.OpenDevToolsWindow() }.map_err(|e| com::os(&e))
        })
    }

    fn capture(&self, tab: TabId) -> EngineResult<Vec<u8>> {
        self.call(CAPTURE_DEADLINE, move |_, reply| {
            let core = match core_of(tab) {
                Ok(core) => core,
                Err(e) => {
                    reply.send(Err(e));
                    return;
                }
            };
            let Some(stream) = com::empty_stream() else {
                reply.send(Err(EngineError::Os("no memory stream".into())));
                return;
            };
            let reply = Rc::new(reply);
            let handler = {
                let (reply, stream) = (Rc::clone(&reply), stream.clone());
                CapturePreviewCompletedHandler::create(Box::new(move |hr| {
                    reply.send(hr.and_then(|()| com::read_stream(&stream)).map_err(|e| com::os(&e)));
                    Ok(())
                }))
            };
            // SAFETY: the stream and handler outlive the call.
            let call = unsafe { core.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &handler) };
            if let Err(e) = call {
                reply.send(Err(com::os(&e)));
            }
        })
    }

    fn set_choices(&self, choices: EngineChoices) -> EngineResult<()> {
        // First: a tab that is being opened takes them when it is there.
        *lock(&self.shared.choices) = Some(choices);
        self.run(move |_| {
            for id in ui(|u| web_tabs(u)) {
                apply_choices(id, choices);
            }
            Ok(())
        })
    }

    fn runs_with_other(&self, choices: EngineChoices) -> bool {
        let differs = self.run(move |_| {
            let other = |id: TabId| {
                let (_, started, checks) = started_with(id)?;
                Some(started.differs_while_running(choices) || (checks && !choices.smart_screen))
            };
            Ok(ui(|u| web_tabs(u)).into_iter().any(|id| other(id) == Some(true)))
        });
        differs.unwrap_or(false)
    }

    fn stop_identity(&self, identity: &Identity, grace: Duration) -> EngineResult<()> {
        let stopped = identity.clone();
        let running = self.run(move |shared| Ok(close_identity(shared, &stopped)))?;
        if let Some(running) = running {
            running.stop(grace);
        }
        // What was being created then: its browser may be starting only now.
        let stopped = identity.clone();
        let late = self.call(CALL_DEADLINE, move |_, reply| {
            let nothing = ui(|u| match u.ending.get_mut(&stopped) {
                Some(ending) => {
                    ending.waiting.push(reply);
                    None
                }
                None => Some(reply),
            });
            if let Some(reply) = nothing {
                reply.send(Ok(Vec::new()));
            }
        })?;
        for running in late {
            running.stop(Duration::ZERO);
        }
        Ok(())
    }

    fn shutdown(&self, grace_for: &dyn Fn(&Identity) -> Duration) {
        if !self.shared.started.load(Ordering::Acquire) {
            // Nothing ever ran.
            self.shared.stopped.store(true, Ordering::Release);
            return;
        }
        let running = if self.shared.on_ui_thread() {
            self.shared.stopped.store(true, Ordering::Release);
            close_all(&self.shared)
        } else {
            let running = self.run(|shared| {
                shared.stopped.store(true, Ordering::Release);
                Ok(close_all(shared))
            });
            self.shared.stopped.store(true, Ordering::Release);
            running.unwrap_or_default()
        };
        // Those that need no grace first: they end at once.
        let (kept, rest): (Vec<_>, Vec<_>) = running.into_iter().partition(|(i, _)| !grace_for(i).is_zero());
        for (_, r) in rest {
            r.stop(Duration::ZERO);
        }
        let start = Instant::now();
        for (identity, r) in kept {
            r.stop(grace_for(&identity).saturating_sub(start.elapsed()));
        }
    }
}

/// The open web pages. (A local page's choices are always the same.)
fn web_tabs(u: &Ui) -> Vec<TabId> {
    u.tabs.iter().filter(|(_, t)| t.local.is_none()).map(|(id, _)| *id).collect()
}

/// A tab, the choices its environment started with, and whether SmartScreen checks it.
fn started_with(id: TabId) -> Option<(ICoreWebView2, EngineChoices, bool)> {
    ui(|u| {
        let t = u.tabs.get(&id)?;
        Some((t.core.clone(), u.slots.get(&t.info.identity)?.choices, t.choices.smart_screen))
    })
}

/// Gives an open web page the user's choices, as far as its environment can take them. One that
/// cannot be set keeps what it has, and counts as such ([`BrowserEngine::runs_with_other`]).
fn apply_choices(id: TabId, choices: EngineChoices) {
    let Some((core, started, _)) = started_with(id) else { return };
    let smart_screen = started.smart_screen_now(choices);
    if tab::set_smart_screen(&core, smart_screen).is_ok() {
        ui(|u| {
            if let Some(t) = u.tabs.get_mut(&id) {
                t.choices = EngineChoices { smart_screen, ..choices };
            }
        });
    }
}

/// Gives the active tab's window, which is at `at`, its holes. One that is hidden keeps its old
/// ones until it is shown again.
fn cut_active(at: PixelRect, holes: &[PixelHole]) {
    let shape = Shape::of(at, holes);
    let changes = ui(|u| {
        let t = u.tabs.get(&u.active?)?;
        (t.shape != shape).then(|| (t.info.id, t.host.hwnd()))
    });
    let Some((id, hwnd)) = changes else { return };
    if !com::shape_window(hwnd, &shape) {
        tracing::warn!(tab = id.0, "browser: the pane's window did not take its shape");
        return;
    }
    ui(|u| {
        if let Some(t) = u.tabs.get_mut(&id) {
            t.shape = shape;
        }
    });
}

/// Shows the active tab's window, once there is something in it, and hides the others'.
fn show_active() {
    let windows: Vec<(HWND, bool)> =
        ui(|u| u.tabs.iter().map(|(id, t)| (t.host.hwnd(), u.active == Some(*id) && t.info.ready)).collect());
    for (hwnd, _) in windows.iter().filter(|(_, active)| !active) {
        com::show_window(*hwnd, false);
    }
    for (hwnd, _) in windows.iter().filter(|(_, active)| *active) {
        com::show_window(*hwnd, true);
    }
}

/// Starts a suspended tab again.
fn resume_tab(
    controller: &ICoreWebView2Controller,
    core: &ICoreWebView2,
    minimized: bool,
) -> windows::core::Result<()> {
    // SAFETY: COM calls on the UI thread.
    unsafe {
        core.cast::<ICoreWebView2_3>()?.Resume()?;
        core.cast::<ICoreWebView2_19>()?.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL)?;
        controller.SetIsVisible(!minimized)
    }
}

/// Suspends or resumes a tab. `Ok(true)`: the answer comes from the completion handler.
fn suspend_tab(
    controller: &ICoreWebView2Controller,
    core: &ICoreWebView2,
    suspended: bool,
    minimized: bool,
    reply: &Rc<Reply<()>>,
) -> windows::core::Result<bool> {
    if !suspended {
        return resume_tab(controller, core, minimized).map(|()| false);
    }
    let core3: ICoreWebView2_3 = core.cast()?;
    let core19: ICoreWebView2_19 = core.cast()?;
    // SAFETY: COM calls on the UI thread; the handler outlives its call.
    unsafe {
        // Suspending needs an invisible controller.
        controller.SetIsVisible(false)?;
        core19.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW)?;
        let reply = Rc::clone(reply);
        let handler = TrySuspendCompletedHandler::create(Box::new(move |hr, _ok| {
            reply.send(hr.map_err(|e| com::os(&e)));
            Ok(())
        }));
        core3.TrySuspend(&handler)?;
    }
    Ok(true)
}

/// Closes an identity's tabs, also those that are being opened, and gives up its environment;
/// returns its process to end. What is being created goes on to [`Ending`].
fn close_identity(shared: &Arc<Shared>, identity: &Identity) -> Option<Running> {
    let ids: Vec<TabId> =
        ui(|u| u.tabs.iter().filter(|(_, t)| &t.info.identity == identity).map(|(id, _)| *id).collect());
    for id in ids {
        close_tab(shared, id, CloseReason::Host);
    }
    ask::downloads_ended(shared, identity);
    let slot = ui(|u| {
        let slot = u.slots.remove(identity)?;
        let left = slot.creating.len() + usize::from(slot.starting.is_some());
        if left > 0 {
            u.ending.entry(identity.clone()).or_default().left += left;
        }
        Some((slot, left > 0))
    });
    let (slot, more) = slot?;
    if slot.running.is_none()
        && !more
        && let Some(dir) = data::identity_dir(&shared.config.data_root, identity)
    {
        claims::give_up(&dir, shared);
    }
    drop(slot.env);
    for then in slot.waiting {
        then(Err(EngineError::Stopped));
    }
    for done in slot.creating.into_values() {
        done(Err(EngineError::Stopped));
    }
    slot.running
}

fn close_all(shared: &Arc<Shared>) -> Vec<(Identity, Running)> {
    let identities: Vec<Identity> = ui(|u| u.slots.keys().cloned().collect());
    let mut out = Vec::new();
    for identity in identities {
        if let Some(running) = close_identity(shared, &identity) {
            out.push((identity, running));
        }
    }
    // Who stopped an identity and still waits hears that the engine ended.
    drop(ui(|u| std::mem::take(&mut u.ending)));
    out
}
