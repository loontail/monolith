//! The macOS engine: own WKWebViews, one per tab, in a view of their own above the app's webview
//! in the main window, one WebKit data store per identity ([`stores`]).
//!
//! Every WebKit and AppKit object lives on the main thread, in [`UI`]. Other threads queue
//! closures on the main dispatch queue and get plain values back through a channel with a
//! deadline; completion handlers run on the main thread and answer the same way, so nothing ever
//! waits on the main thread. No borrow of `UI` is held across a WebKit call: a call may run a
//! delegate method at once.
//!
//! The guard of every tab, armed before anything loads:
//!
//! - **Content rules** ([`crate::guard::content_rules`], compiled by WebKit): the vendor hosts,
//!   the app's hosts and ports, user names in addresses and `file:` are blocked for every load of
//!   the tab, before it leaves: documents, frames, subresources, fetches, WebSockets, pings,
//!   prefetches, and each hop of a redirect. A local page's rules block everything but its own
//!   host and the web hosts the user named for it.
//! - **The navigation policy** (the tab's delegate): every page, frame and new window is asked of
//!   [`UrlPolicy::check`](crate::policy::UrlPolicy::check), as on Windows, managed policy included.
//! - **Local pages** are served by the engine itself on a scheme of their own ([`scheme`]);
//!   WebKit lets no page register a handler for `http` or `https`.
//!
//! What WebKit does not give, and so is not covered as on Windows (where resolver rules make the
//! same names and ports unresolvable for the identity's whole browser):
//!
//! - DNS prefetching and `preconnect`: WebKit may look up a refused name or open a TCP
//!   connection to a refused port without sending a request. Nothing is sent over it.
//! - Names that resolve to this machine (DNS rebinding) are refused only on the app's ports, as
//!   on Windows; a name is never refused for what it resolves to.
//! - WebRTC's own connections (ICE, TURN) pass no rule; local pages remove WebRTC with
//!   [`START_SCRIPT`], as on Windows.
//! - Whether service workers' own fetches pass the content rules is WebKit's; the navigation
//!   policy does not see them.
//! - A refused subresource is not reported to the host: WebKit tells nobody which rule blocked
//!   what. Pages, frames and windows are reported as on Windows.

mod ask;
mod delegate;
mod find;
mod geometry;
mod keys;
pub mod listen;
mod scheme;
mod stores;
mod views;
mod zoom;

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use dispatch2::DispatchQueue;
use objc2::rc::Retained;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua};
use objc2_foundation::{NSDate, NSDefaultRunLoopMode, NSRunLoop, NSString, NSURL, NSURLRequest};
use objc2_web_kit::{
    WKContentRuleList, WKContentRuleListStore, WKInactiveSchedulingPolicy, WKUserContentController, WKUserScript,
    WKUserScriptInjectionTime, WKWebViewConfiguration, WKWebsiteDataStore,
};
use url::Url;

use crate::data;
use crate::engine::{
    BrowserEngine, Chord, CloseReason, ColorScheme, EngineCapabilities, EngineChoices, EngineConfig, EngineError,
    EngineEvent, EngineResult, FindRequest, HistoryAction, MAX_HOLES, MAX_SHOWN_TITLE, MAX_SHOWN_URL, MAX_TABS,
    NO_ZOOM, OpenTab, PixelHole, PixelRect, TabContent, TabId, TabInfo, shown_text,
};
use crate::grant::{BrowserClick, EnvironmentCleared};
use crate::guard::{self, RuleScope};
use crate::identity::Identity;
use crate::local::{LocalSite, START_SCRIPT};
use crate::policy::{RequestKind, TabScope};
use crate::prompts::{Answer, DownloadInfo, Prompt, PromptId};

use self::delegate::TabDelegate;
use self::scheme::LocalScheme;
use self::views::{PageBox, PageView, PaneView};

/// What WebKit gives. The developer tools are WebKit's inspector of the page, docked in the pane
/// ([`views`]). There is no SmartScreen, and WebKit's own downloads are the system's.
pub const CAPABILITIES: EngineCapabilities = EngineCapabilities {
    tabs: true,
    identities: true,
    in_private: true,
    local_pages: true,
    capture: true,
    // WebKit's processes are the app's XPC services: they end with it.
    ends_with_app: true,
    prompts: true,
    downloads: true,
    local_web: true,
    dev_tools: true,
    smart_screen: false,
    runtime_services: false,
    find: true,
    zoom: true,
    cutouts: true,
    context_menu: true,
    local_servers: true,
    trusted_input: false,
    ax_tree: false,
    network_log: false,
    response_bodies: false,
    isolated_world: false,
};

/// The scheme local pages are served on (WebKit serves `https` itself and lets nobody else). The
/// host and every report see them as `https://<host>/`, as on Windows.
pub const LOCAL_SCHEME: &str = "monolith-local";

/// The first rules can take a moment to compile.
const OPEN_DEADLINE: Duration = Duration::from_secs(30);
const CALL_DEADLINE: Duration = Duration::from_secs(10);
const CAPTURE_DEADLINE: Duration = Duration::from_secs(5);
/// How long the shutdown waits for the stores that go.
const REMOVE_DEADLINE: Duration = Duration::from_secs(2);
/// The size of a page that was never placed, in points.
const DEFAULT_SIZE: (f64, f64) = (1024.0, 768.0);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A closure for a callback WebKit may call more than once in theory: only the first call counts.
pub(crate) fn once<A>(f: impl FnOnce(A) + 'static) -> impl Fn(A) + 'static {
    let f = RefCell::new(Some(f));
    move |a| {
        let taken = f.borrow_mut().take();
        if let Some(f) = taken {
            f(a);
        }
    }
}

/// What every thread shares.
struct Shared {
    config: EngineConfig,
    stopped: AtomicBool,
    next_tab: AtomicU32,
    next_prompt: AtomicU32,
    /// The tabs as last reported, for [`BrowserEngine::tabs`].
    tabs: Mutex<BTreeMap<TabId, TabInfo>>,
    /// The downloads of this run, for [`BrowserEngine::downloads`].
    downloads: Mutex<BTreeMap<PromptId, DownloadInfo>>,
    /// A store was opened.
    started: AtomicBool,
    /// The compiled rules of an earlier run were cleared.
    rules_cleared: AtomicBool,
    /// The user's choices as last given ([`BrowserEngine::set_choices`]).
    choices: Mutex<Option<EngineChoices>>,
    /// The colours pages are asked for.
    scheme: Mutex<ColorScheme>,
    /// Reads local pages' files off the main thread (one thread, started with the first page).
    reader: Mutex<Option<mpsc::Sender<ReadJob>>>,
}

type ReadJob = Box<dyn FnOnce() + Send>;

impl Shared {
    fn emit(&self, event: EngineEvent) {
        (self.config.events)(event);
    }

    fn next_prompt(&self) -> PromptId {
        PromptId(self.next_prompt.fetch_add(1, Ordering::Relaxed))
    }

    fn choices_now(&self, read: EngineChoices) -> EngineChoices {
        lock(&self.choices).unwrap_or(read)
    }

    /// Queues `f` on the main thread.
    fn post(self: &Arc<Self>, f: impl FnOnce(&Arc<Shared>, MainThreadMarker) + Send + 'static) {
        let shared = Arc::clone(self);
        DispatchQueue::main().exec_async(move || {
            // SAFETY: the main queue runs on the main thread.
            let mtm = unsafe { MainThreadMarker::new_unchecked() };
            f(&shared, mtm);
        });
    }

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

/// The main thread's own state.
#[derive(Default)]
struct Ui {
    /// The view the tabs are in, inside the main window's content view.
    pane: Option<Retained<PaneView>>,
    slots: BTreeMap<Identity, Slot>,
    tabs: BTreeMap<TabId, Tab>,
    /// Tabs being created, and of which identities.
    opening: usize,
    opening_as: Vec<Identity>,
    rect: Option<PixelRect>,
    holes: Vec<PixelHole>,
    active: Option<TabId>,
    minimized: bool,
    /// Compiled rules by identifier, and the store they are kept in.
    rules: BTreeMap<String, Retained<WKContentRuleList>>,
    rule_store: Option<Retained<WKContentRuleListStore>>,
    /// Requests of local pages whose file is being read.
    local_tasks: BTreeMap<u64, scheme::Pending>,
    next_local: u64,
    /// Pages' questions that wait for the user.
    prompts: BTreeMap<PromptId, ask::Waiting>,
    /// Downloads that have not asked yet, and those the user accepted.
    starting: Vec<ask::Starting>,
    downloads: BTreeMap<PromptId, ask::Download>,
}

/// One identity's store.
struct Slot {
    store: Retained<WKWebsiteDataStore>,
    /// The persistent store's identifier (a browser profile's).
    id: Option<String>,
}

struct Tab {
    info: TabInfo,
    view: Retained<PageView>,
    /// The view the page is in, with its inspector when it is docked: what shows and hides.
    page_box: Retained<PageBox>,
    delegate: Retained<TabDelegate>,
    /// A local page's request handler, kept as long as its page.
    _scheme: Option<Retained<LocalScheme>>,
    local: Option<LocalSite>,
    /// The identifier of its rules (a local page's are its own).
    rules: String,
    suspended: bool,
    find: find::Finder,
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

fn view_of(tab: TabId) -> EngineResult<Retained<PageView>> {
    ui(|u| u.tabs.get(&tab).map(|t| t.view.clone())).ok_or(EngineError::NoTab)
}

/// An address as the host and the policy see it: a local page's own scheme is `https`.
pub(crate) fn from_engine(address: &str) -> String {
    match address.strip_prefix(LOCAL_SCHEME).and_then(|rest| rest.strip_prefix("://")) {
        Some(rest) => format!("https://{rest}"),
        None => address.to_string(),
    }
}

/// An address as WebKit loads it: a local page's own host is served on [`LOCAL_SCHEME`].
pub(crate) fn to_engine(url: &Url, site: Option<&LocalSite>) -> String {
    match site {
        Some(site) if url.scheme() == "https" && url.host_str() == Some(site.host()) && url.port().is_none() => {
            format!("{LOCAL_SCHEME}{}", &url.as_str()["https".len()..])
        }
        _ => url.to_string(),
    }
}

/// The tab's policy scope.
fn scope_of(site: Option<&LocalSite>) -> TabScope<'_> {
    match site {
        Some(site) => TabScope::Local { host: site.host(), web: site.web() },
        None => TabScope::Web,
    }
}

fn rule_scope(site: Option<&LocalSite>) -> RuleScope<'_> {
    match site {
        Some(site) => RuleScope::Local { scheme: LOCAL_SCHEME, host: site.host(), web: site.web() },
        None => RuleScope::Web,
    }
}

pub struct WebKitEngine {
    shared: Arc<Shared>,
}

impl WebKitEngine {
    pub fn new(config: EngineConfig) -> WebKitEngine {
        // Before any inspector reads where it goes.
        views::dock_inspectors_right();
        WebKitEngine {
            shared: Arc::new(Shared {
                config,
                stopped: AtomicBool::new(false),
                next_tab: AtomicU32::new(1),
                next_prompt: AtomicU32::new(1),
                tabs: Mutex::default(),
                downloads: Mutex::default(),
                started: AtomicBool::new(false),
                rules_cleared: AtomicBool::new(false),
                choices: Mutex::default(),
                scheme: Mutex::default(),
                reader: Mutex::default(),
            }),
        }
    }

    /// Runs `f` on the main thread and waits for its answer. Refused on the main thread itself,
    /// which would wait for itself.
    fn call<T: Send + 'static>(
        &self,
        deadline: Duration,
        f: impl FnOnce(&Arc<Shared>, MainThreadMarker, Reply<T>) + Send + 'static,
    ) -> EngineResult<T> {
        if MainThreadMarker::new().is_some() {
            return Err(EngineError::WrongThread);
        }
        if self.shared.stopped.load(Ordering::Acquire) {
            return Err(EngineError::Stopped);
        }
        let (tx, rx) = mpsc::sync_channel(1);
        self.shared.post(move |shared, mtm| f(shared, mtm, Reply(tx)));
        match rx.recv_timeout(deadline) {
            Ok(result) => result,
            Err(RecvTimeoutError::Timeout) => Err(EngineError::Deadline),
            Err(RecvTimeoutError::Disconnected) => Err(EngineError::Stopped),
        }
    }

    /// [`Self::call`] for work that is done when `f` returns.
    fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Arc<Shared>, MainThreadMarker) -> EngineResult<T> + Send + 'static,
    ) -> EngineResult<T> {
        self.call(CALL_DEADLINE, move |shared, mtm, reply| {
            let result = f(shared, mtm);
            reply.send(result);
        })
    }

    /// Runs `f` on the main thread now, or queues it there.
    fn soon(&self, f: impl FnOnce(&Arc<Shared>, MainThreadMarker) + Send + 'static) {
        match MainThreadMarker::new() {
            Some(mtm) => f(&self.shared, mtm),
            None => self.shared.post(f),
        }
    }
}

// ---- Tabs --------------------------------------------------------------------------------

/// A tab to create.
struct TabRequest {
    identity: Identity,
    content: TabContent,
    choices: EngineChoices,
    /// A profile's store identifier.
    store_id: Option<String>,
    /// What the identities' folders name, for [`stores::collect`].
    named: BTreeSet<String>,
    /// The tab's content rules.
    rules: String,
}

impl TabRequest {
    fn site(&self) -> Option<&LocalSite> {
        match &self.content {
            TabContent::Local(site, _) => Some(site),
            TabContent::Page(_) => None,
        }
    }
}

type TabDone = Box<dyn FnOnce(EngineResult<TabInfo>)>;

/// Opens the identity's store when it has none. `cleared` (the start guard's proof) ends here.
fn ensure_slot(
    shared: &Arc<Shared>,
    mtm: MainThreadMarker,
    identity: &Identity,
    cleared: EnvironmentCleared,
    store_id: Option<&str>,
    named: BTreeSet<String>,
) -> EngineResult<()> {
    if ui(|u| u.slots.contains_key(identity)) {
        return Ok(());
    }
    cleared.spend();
    let store = stores::store(mtm, store_id)?;
    ui(|u| u.slots.insert(identity.clone(), Slot { store, id: store_id.map(str::to_string) }));
    shared.started.store(true, Ordering::Release);
    if store_id.is_some() {
        // What earlier clears and crashes left; the stores open now stay.
        let mut keep = named;
        keep.extend(ui(|u| u.slots.values().filter_map(|s| s.id.clone()).collect::<Vec<_>>()));
        stores::collect(mtm, keep, || {});
    }
    tracing::info!(identity = %identity.key(), "browser: data store ready");
    Ok(())
}

/// The compiled rules of `json`, compiled first when needed.
fn with_rules(
    shared: &Arc<Shared>,
    mtm: MainThreadMarker,
    json: &str,
    then: impl FnOnce(EngineResult<(String, Retained<WKContentRuleList>)>) + 'static,
) {
    let id = stores::rules_id(json);
    if let Some(list) = ui(|u| u.rules.get(&id).cloned()) {
        return then(Ok((id, list)));
    }
    let store = ui(|u| u.rule_store.clone()).or_else(|| {
        let store = stores::rule_store(mtm, &shared.config.data_root)?;
        ui(|u| u.rule_store = Some(store.clone()));
        Some(store)
    });
    let Some(store) = store else { return then(Err(EngineError::Os("no store for the guard's rules".into()))) };
    let started = Instant::now();
    let key = id.clone();
    stores::compile(&store, &id, json, move |result| {
        tracing::debug!(ms = started.elapsed().as_millis() as u64, "browser: rules compiled");
        then(result.map(|list| {
            ui(|u| u.rules.insert(key.clone(), list.clone()));
            (key, list)
        }));
    });
}

fn create_tab(
    shared: &Arc<Shared>,
    mtm: MainThreadMarker,
    cleared: EnvironmentCleared,
    request: TabRequest,
    done: TabDone,
) {
    if shared.stopped.load(Ordering::Acquire) {
        cleared.spend();
        return done(Err(EngineError::Stopped));
    }
    let full = ui(|u| {
        let full = u.tabs.len() + u.opening >= MAX_TABS;
        if !full {
            u.opening += 1;
            u.opening_as.push(request.identity.clone());
        }
        full
    });
    if full {
        cleared.spend();
        return done(Err(EngineError::TabLimit));
    }
    let identity = request.identity.clone();
    let done: TabDone = Box::new(move |result| {
        ui(|u| {
            u.opening = u.opening.saturating_sub(1);
            if let Some(at) = u.opening_as.iter().position(|i| *i == identity) {
                u.opening_as.remove(at);
            }
        });
        done(result);
    });
    if let Err(e) =
        ensure_slot(shared, mtm, &request.identity, cleared, request.store_id.as_deref(), request.named.clone())
    {
        return done(Err(e));
    }
    let json = request.rules.clone();
    let shared2 = Arc::clone(shared);
    with_rules(shared, mtm, &json, move |rules| {
        // SAFETY: the completion runs on the main thread.
        let mtm = unsafe { MainThreadMarker::new_unchecked() };
        match rules {
            Ok((id, list)) => open_page(&shared2, mtm, request, &id, &list, done),
            Err(e) => done(Err(e)),
        }
    });
}

/// A new tab's configuration: its identity's store, its rules, and for a local page its handler
/// and the script that removes WebRTC.
fn configuration(
    mtm: MainThreadMarker,
    store: &WKWebsiteDataStore,
    rules: &WKContentRuleList,
    scheme: Option<&LocalScheme>,
) -> Retained<WKWebViewConfiguration> {
    // SAFETY: plain setters on objects no page has yet, on the main thread.
    unsafe {
        let config = WKWebViewConfiguration::new(mtm);
        config.setWebsiteDataStore(store);
        let content = WKUserContentController::new(mtm);
        content.addContentRuleList(rules);
        if let Some(scheme) = scheme {
            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                WKUserScript::alloc(mtm),
                &NSString::from_str(START_SCRIPT),
                WKUserScriptInjectionTime::AtDocumentStart,
                false,
            );
            content.addUserScript(&script);
            config.setURLSchemeHandler_forURLScheme(
                Some(objc2::runtime::ProtocolObject::from_ref(scheme)),
                &NSString::from_str(LOCAL_SCHEME),
            );
        }
        config.setUserContentController(&content);
        let preferences = config.preferences();
        // Windows open only on the user's action, and become tabs.
        preferences.setJavaScriptCanOpenWindowsAutomatically(false);
        // No Safe Browsing lookups, as SmartScreen is off on Windows.
        preferences.setFraudulentWebsiteWarningEnabled(false);
        // A page's full screen would be a window of its own.
        preferences.setElementFullscreenEnabled(false);
        // A hidden tab goes on as on Windows; a suspended one is paused ([`suspend_tab`]).
        preferences.setInactiveSchedulingPolicy(WKInactiveSchedulingPolicy::None);
        config.setAllowsAirPlayForMediaPlayback(false);
        config
    }
}

fn open_page(
    shared: &Arc<Shared>,
    mtm: MainThreadMarker,
    request: TabRequest,
    rules_id: &str,
    rules: &WKContentRuleList,
    done: TabDone,
) {
    let Some(store) = ui(|u| u.slots.get(&request.identity).map(|s| s.store.clone())) else {
        // Stopped meanwhile.
        return done(Err(EngineError::Stopped));
    };
    let local = request.site().cloned();
    let id = TabId(shared.next_tab.fetch_add(1, Ordering::Relaxed));
    let scheme = local.as_ref().map(|site| LocalScheme::new(mtm, shared, id, site.clone()));
    let config = configuration(mtm, &store, rules, scheme.as_deref());
    let choices = shared.choices_now(request.choices);
    let info =
        adopt(shared, mtm, id, &config, request.identity.clone(), None, local.clone(), choices, scheme, rules_id);
    let url = match &request.content {
        TabContent::Page(url) | TabContent::Local(_, url) => url.clone(),
    };
    match load(shared, id, &url) {
        Ok(()) => done(Ok(info)),
        Err(e) => {
            close_tab(shared, mtm, id, CloseReason::Host);
            done(Err(e));
        }
    }
}

/// Makes a page from `config` and turns it into a tab: its settings and delegates are in place
/// before anything loads in it.
#[allow(clippy::too_many_arguments)]
fn adopt(
    shared: &Arc<Shared>,
    mtm: MainThreadMarker,
    id: TabId,
    config: &WKWebViewConfiguration,
    identity: Identity,
    opener: Option<TabId>,
    local: Option<LocalSite>,
    choices: EngineChoices,
    scheme: Option<Retained<LocalScheme>>,
    rules: &str,
) -> TabInfo {
    let pane = views::pane(shared, mtm);
    let size = pane.as_ref().map(|p| p.bounds().size).map_or(DEFAULT_SIZE, |s| (s.width, s.height));
    let view = PageView::new(mtm, shared, id, config, size);
    let delegate = TabDelegate::new(mtm, shared, id, local.clone());
    delegate::arm(&view, &delegate);
    views::configure_page(&view);
    set_scheme_of(&view, *lock(&shared.scheme));
    let page_box = PageBox::new(mtm, &view);
    if let Some(pane) = &pane {
        views::add_box(pane, &page_box);
    }
    let info = TabInfo {
        id,
        identity,
        opener,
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
                view,
                page_box,
                delegate,
                _scheme: scheme,
                local,
                rules: rules.to_string(),
                suspended: false,
                find: find::Finder::default(),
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
    lock(&shared.tabs).insert(id, info.clone());
    shared.emit(EngineEvent::Tab { tab: info.clone() });
    info
}

/// A new window a page opened, as a tab of the opener's identity (WebKit hands the
/// configuration: the opener's store and rules). `None` when there is no room.
fn adopt_popup(
    shared: &Arc<Shared>,
    mtm: MainThreadMarker,
    opener: TabId,
    config: &WKWebViewConfiguration,
) -> EngineResult<Retained<PageView>> {
    if shared.stopped.load(Ordering::Acquire) {
        return Err(EngineError::Stopped);
    }
    let (identity, choices, rules) = ui(|u| {
        let t = u.tabs.get(&opener)?;
        Some((t.info.identity.clone(), t.choices, t.rules.clone()))
    })
    .ok_or(EngineError::NoTab)?;
    if ui(|u| u.tabs.len() + u.opening >= MAX_TABS) {
        return Err(EngineError::TabLimit);
    }
    let id = TabId(shared.next_tab.fetch_add(1, Ordering::Relaxed));
    adopt(shared, mtm, id, config, identity, Some(opener), None, choices, None, &rules);
    view_of(id)
}

/// The only way the engine itself navigates. The policy is asked here because a `javascript:`
/// address runs in the page without asking the navigation policy.
fn load(shared: &Shared, id: TabId, url: &Url) -> EngineResult<()> {
    let (view, site) = ui(|u| u.tabs.get(&id).map(|t| (t.view.clone(), t.local.clone()))).ok_or(EngineError::NoTab)?;
    let policy = shared.config.policy.get();
    policy.check_url(url, RequestKind::Page, scope_of(site.as_ref())).map_err(EngineError::Blocked)?;
    let address = to_engine(url, site.as_ref());
    let ns = NSURL::URLWithString(&NSString::from_str(&address))
        .ok_or(EngineError::Blocked(crate::policy::BlockReason::Invalid))?;
    let request = NSURLRequest::requestWithURL(&ns);
    // SAFETY: a plain navigation on the main thread.
    unsafe { view.loadRequest(&request) };
    Ok(())
}

/// Closes a tab and reports it. Nothing when it is gone already.
fn close_tab(shared: &Arc<Shared>, mtm: MainThreadMarker, id: TabId, reason: CloseReason) {
    // Nothing of the page waits for an answer any more: WebKit wants every one answered.
    ask::refuse_all(shared, id, true);
    let Some(tab) = ui(|u| {
        if u.active == Some(id) {
            u.active = None;
        }
        u.tabs.remove(&id)
    }) else {
        return;
    };
    delegate::disarm(&tab.view, &tab.delegate);
    // Its inspector goes with it, docked or in a window of its own.
    views::close_inspector(&tab.view);
    // SAFETY: plain calls on the main thread.
    unsafe {
        tab.view.stopLoading();
        tab.view.removeFromSuperview();
    }
    tab.page_box.removeFromSuperview();
    let identity = tab.info.identity.clone();
    if tab.local.is_some() {
        let store = ui(|u| u.rule_store.clone());
        let shared_rules = ui(|u| u.tabs.values().any(|t| t.rules == tab.rules));
        if let (Some(store), false) = (store, shared_rules) {
            ui(|u| u.rules.remove(&tab.rules));
            stores::forget_rules(&store, &tab.rules);
        }
    }
    drop(tab);
    // (A tab of it that is being opened keeps the session.)
    let last = ui(|u| !u.tabs.values().any(|t| t.info.identity == identity) && !u.opening_as.contains(&identity));
    if identity.in_private() && last {
        // Its session ends with its last page, and so does what its sites were told.
        shared.config.sites.clear(&identity);
        shared.config.zooms.clear(&identity);
        // A new store for the next page: nothing of this one's carries over.
        ui(|u| u.slots.remove(&identity));
    }
    lock(&shared.tabs).remove(&id);
    shared.emit(EngineEvent::Closed { tab: id, reason });
    views::show_active(mtm);
}

/// Reads the tab's state from WebKit, applies `change` and reports it.
fn update_tab(shared: &Arc<Shared>, id: TabId, change: impl FnOnce(&mut TabInfo)) {
    let Ok(view) = view_of(id) else { return };
    // SAFETY: plain getters on the main thread.
    let (url, title, back, forward) = unsafe {
        (
            view.URL().and_then(|u| u.absoluteString()).map(|s| from_engine(&s.to_string())),
            view.title().map(|t| t.to_string()).unwrap_or_default(),
            view.canGoBack(),
            view.canGoForward(),
        )
    };
    let info = ui(|u| {
        let tab = u.tabs.get_mut(&id)?;
        let before = tab.info.clone();
        if let Some(url) = url {
            tab.info.url = shown_text(&url, MAX_SHOWN_URL);
        }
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

/// Something of the tab's page has arrived: its view shows where it is placed.
fn tab_ready(shared: &Arc<Shared>, mtm: MainThreadMarker, id: TabId) {
    if ui(|u| u.tabs.get(&id).is_some_and(|t| !t.info.ready)) {
        update_tab(shared, id, |info| info.ready = true);
        views::show_active(mtm);
    }
}

/// The colours a page is asked for: those of its view's appearance.
fn set_scheme_of(view: &PageView, scheme: ColorScheme) {
    let name = match scheme {
        ColorScheme::Auto => None,
        // SAFETY: AppKit's own constants.
        ColorScheme::Light => Some(unsafe { NSAppearanceNameAqua }),
        ColorScheme::Dark => Some(unsafe { NSAppearanceNameDarkAqua }),
    };
    let appearance = name.and_then(NSAppearance::appearanceNamed);
    view.setAppearance(appearance.as_deref());
}

/// Pauses or resumes a hidden tab.
fn suspend_tab(view: &PageView, suspended: bool) {
    let policy = if suspended { WKInactiveSchedulingPolicy::Suspend } else { WKInactiveSchedulingPolicy::None };
    // A completion that does nothing: WebKit may call one it was not given.
    let done = block2::RcBlock::new(|| {});
    // SAFETY: plain calls on the main thread; the preferences are the page's own.
    unsafe {
        view.configuration().preferences().setInactiveSchedulingPolicy(policy);
        view.setAllMediaPlaybackSuspended_completionHandler(suspended, Some(&done));
    }
}

/// Closes an identity's tabs and gives up its store.
fn close_identity(shared: &Arc<Shared>, mtm: MainThreadMarker, identity: &Identity) {
    let ids: Vec<TabId> =
        ui(|u| u.tabs.iter().filter(|(_, t)| &t.info.identity == identity).map(|(id, _)| *id).collect());
    for id in ids {
        close_tab(shared, mtm, id, CloseReason::Host);
    }
    ask::downloads_ended(shared, identity);
    ui(|u| u.slots.remove(identity));
}

fn close_all(shared: &Arc<Shared>, mtm: MainThreadMarker) {
    // What the pages leave to be released goes now, not with this turn of the run loop: WebKit
    // removes no store a page still holds.
    objc2::rc::autoreleasepool(|_| {
        let identities: Vec<Identity> = ui(|u| u.slots.keys().cloned().collect());
        for identity in identities {
            close_identity(shared, mtm, &identity);
        }
        // A tab whose identity's store was gone already (a popup that outlived it, say).
        let left: Vec<TabId> = ui(|u| u.tabs.keys().copied().collect());
        for id in left {
            close_tab(shared, mtm, id, CloseReason::Host);
        }
    });
}

/// Removes every store of Monolith's that `keep` does not name and waits up to
/// [`REMOVE_DEADLINE`], turning the main run loop meanwhile (this is the main thread at the app's
/// exit: the answers come through it).
fn collect_now(mtm: MainThreadMarker, keep: BTreeSet<String>) {
    let done = std::rc::Rc::new(std::cell::Cell::new(false));
    let heard = std::rc::Rc::clone(&done);
    stores::collect(mtm, keep, move || heard.set(true));
    let until = Instant::now() + REMOVE_DEADLINE;
    while !done.get() && Instant::now() < until {
        // SAFETY: turns the main run loop once, on the main thread.
        unsafe {
            NSRunLoop::currentRunLoop()
                .runMode_beforeDate(NSDefaultRunLoopMode, &NSDate::dateWithTimeIntervalSinceNow(0.05));
        }
    }
    if !done.get() {
        tracing::warn!("browser: data stores are left to the next start");
    }
}

// ---- The trait ---------------------------------------------------------------------------

impl BrowserEngine for WebKitEngine {
    fn capabilities(&self) -> EngineCapabilities {
        CAPABILITIES
    }

    fn open_tab(&self, cleared: EnvironmentCleared, tab: OpenTab) -> EngineResult<TabInfo> {
        let policy = self.shared.config.policy.get();
        match (&tab.content, &tab.identity) {
            (TabContent::Page(url), identity) if identity.is_choosable() => {
                policy.check_url(url, RequestKind::Page, TabScope::Web).map_err(EngineError::Blocked)?;
            }
            // Offline in the shared local identity, with web access only in one of its own.
            (TabContent::Local(site, url), identity)
                if identity.is_local() && site.web().is_empty() == (*identity == Identity::LocalPages) =>
            {
                policy.check_url(url, RequestKind::Page, scope_of(Some(site))).map_err(EngineError::Blocked)?;
            }
            // A page as the local identity, or a local page as a profile.
            _ => return Err(EngineError::Os("this identity does not open that".into())),
        }
        let root = &self.shared.config.data_root;
        let dir = data::prepare(root, &tab.identity).map_err(|e| EngineError::Folder(e.to_string()))?;
        let store_id = match tab.identity.profile() {
            Some(_) => Some(stores::read_or_create(&dir).map_err(|e| EngineError::Folder(e.to_string()))?),
            None => None,
        };
        let named = if store_id.is_some() { stores::named(root) } else { BTreeSet::new() };
        if !self.shared.rules_cleared.swap(true, Ordering::AcqRel)
            && let Err(e) = stores::clear_rules(root)
        {
            tracing::warn!(error = %e, "browser: the compiled rules of an earlier run stay");
        }
        let site = match &tab.content {
            TabContent::Local(site, _) => Some(site.clone()),
            TabContent::Page(_) => None,
        };
        let rules = guard::content_rules(&policy, rule_scope(site.as_ref()));
        self.call(OPEN_DEADLINE, move |shared, mtm, reply| {
            let request = TabRequest {
                identity: tab.identity,
                content: tab.content,
                choices: tab.choices,
                store_id,
                named,
                rules,
            };
            let late = Arc::clone(shared);
            create_tab(
                shared,
                mtm,
                cleared,
                request,
                Box::new(move |result| {
                    let id = result.as_ref().ok().map(|info| info.id);
                    let heard = reply.send(result);
                    // The caller gave up: no tab nobody knows of.
                    if let (false, Some(id)) = (heard, id) {
                        // SAFETY: tab callbacks run on the main thread.
                        let mtm = unsafe { MainThreadMarker::new_unchecked() };
                        close_tab(&late, mtm, id, CloseReason::Host);
                    }
                }),
            );
        })
    }

    fn close_tab(&self, tab: TabId) -> EngineResult<()> {
        self.run(move |shared, mtm| {
            view_of(tab)?;
            close_tab(shared, mtm, tab, CloseReason::Host);
            Ok(())
        })
    }

    fn tabs(&self) -> EngineResult<Vec<TabInfo>> {
        Ok(lock(&self.shared.tabs).values().cloned().collect())
    }

    fn navigate(&self, tab: TabId, url: &Url) -> EngineResult<()> {
        let url = url.clone();
        self.run(move |shared, _| {
            view_of(tab)?;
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
            load(shared, tab, &url).inspect_err(|_| replaced(false))
        })
    }

    fn history(&self, tab: TabId, action: HistoryAction) -> EngineResult<()> {
        self.run(move |shared, _| {
            let view = view_of(tab)?;
            ask::refuse_all(shared, tab, false);
            ui(|u| {
                if let Some(t) = u.tabs.get_mut(&tab) {
                    t.stopped = t.info.loading && action == HistoryAction::Stop;
                }
            });
            // SAFETY: plain navigation calls on the main thread.
            unsafe {
                match action {
                    HistoryAction::Back => drop(view.goBack()),
                    HistoryAction::Forward => drop(view.goForward()),
                    HistoryAction::Reload => drop(view.reload()),
                    HistoryAction::Stop => view.stopLoading(),
                }
            }
            if action == HistoryAction::Reload {
                update_tab(shared, tab, |info| info.crashed = false);
            }
            Ok(())
        })
    }

    fn place(&self, rect: Option<PixelRect>, active: Option<TabId>, holes: &[PixelHole]) -> EngineResult<()> {
        let holes: Vec<PixelHole> = holes.iter().take(MAX_HOLES).copied().collect();
        self.run(move |shared, mtm| {
            if let Some(id) = active
                && ui(|u| !u.tabs.contains_key(&id))
            {
                return Err(EngineError::NoTab);
            }
            let resumed = ui(|u| {
                if rect.is_some() {
                    u.rect = rect;
                    u.holes.clone_from(&holes);
                }
                u.active = active.filter(|_| rect.is_some());
                let t = u.active.and_then(|id| u.tabs.get_mut(&id)).filter(|t| t.suspended)?;
                t.suspended = false;
                Some(t.view.clone())
            });
            if let Some(view) = resumed {
                suspend_tab(&view, false);
            }
            if views::pane(shared, mtm).is_none() {
                return Err(EngineError::Os("the main window has no view for the pane".into()));
            }
            views::place(mtm, rect, &holes);
            views::show_active(mtm);
            Ok(())
        })
    }

    /// The pane is a view of the window: it moves with it.
    fn window_moved(&self) {}

    /// WebKit sees by itself that a minimized window's pages are not on screen.
    fn window_minimized(&self, minimized: bool) {
        self.soon(move |_, _| ui(|u| u.minimized = minimized));
    }

    fn focus(&self, tab: TabId) -> EngineResult<()> {
        self.run(move |_, _| {
            let view = view_of(tab)?;
            let window = view.window().ok_or_else(|| EngineError::Os("the page is not in a window".into()))?;
            if window.makeFirstResponder(Some(&view)) {
                Ok(())
            } else {
                Err(EngineError::Os("the page did not take the focus".into()))
            }
        })
    }

    fn set_chords(&self, chords: Vec<Chord>) {
        self.shared.config.chords.set(chords);
    }

    fn find(&self, tab: TabId, request: FindRequest) -> EngineResult<()> {
        self.run(move |shared, mtm| find::request(shared, mtm, tab, request))
    }

    fn zoom(&self, tab: TabId, percent: u16) -> EngineResult<u16> {
        self.run(move |shared, _| zoom::set(shared, tab, percent))
    }

    fn set_color_scheme(&self, scheme: ColorScheme) {
        // First: a tab that is being opened takes it when it is there.
        *lock(&self.shared.scheme) = scheme;
        self.soon(move |_, _| {
            let views: Vec<Retained<PageView>> = ui(|u| u.tabs.values().map(|t| t.view.clone()).collect());
            for view in views {
                set_scheme_of(&view, scheme);
            }
        });
    }

    fn suspend(&self, tab: TabId, suspended: bool) -> EngineResult<()> {
        self.run(move |_, _| {
            let view = ui(|u| {
                // What the user looks at goes on.
                let suspended = suspended && u.active != Some(tab);
                let t = u.tabs.get_mut(&tab)?;
                t.suspended = suspended;
                Some((t.view.clone(), suspended))
            });
            let (view, suspended) = view.ok_or(EngineError::NoTab)?;
            suspend_tab(&view, suspended);
            Ok(())
        })
    }

    fn answer(&self, click: &BrowserClick, tab: TabId, prompt: PromptId, answer: Answer) -> EngineResult<()> {
        // The proof stays on this side; the main thread gets one made from it.
        let click = click.forward();
        self.run(move |shared, mtm| ask::answer(shared, mtm, &click, tab, prompt, answer))
    }

    fn prompts(&self) -> EngineResult<Vec<Prompt>> {
        self.run(|_, _| Ok(ask::waiting()))
    }

    fn downloads(&self) -> EngineResult<Vec<DownloadInfo>> {
        Ok(lock(&self.shared.downloads).values().cloned().collect())
    }

    fn cancel_download(&self, download: PromptId) -> EngineResult<()> {
        self.run(move |shared, _| ask::cancel_download(shared, download))
    }

    fn download_path(&self, download: PromptId) -> EngineResult<PathBuf> {
        self.run(move |_, _| ask::download_path(download))
    }

    /// WebKit's inspector of the page, docked in the pane on the page's right where it fits
    /// ([`views`]). A WebKit without the call says so.
    fn open_dev_tools(&self, tab: TabId) -> EngineResult<()> {
        self.run(move |_, _| {
            let view = view_of(tab)?;
            views::show_inspector(&view)
        })
    }

    fn capture(&self, tab: TabId) -> EngineResult<Vec<u8>> {
        self.call(CAPTURE_DEADLINE, move |_, mtm, reply| match view_of(tab) {
            Ok(view) => views::capture(mtm, &view, move |png| {
                reply.send(png);
            }),
            Err(e) => {
                reply.send(Err(e));
            }
        })
    }

    /// Nothing of the choices applies to WebKit (no SmartScreen; its services are the system's).
    fn set_choices(&self, choices: EngineChoices) -> EngineResult<()> {
        *lock(&self.shared.choices) = Some(choices);
        Ok(())
    }

    fn runs_with_other(&self, _choices: EngineChoices) -> bool {
        false
    }

    /// WebKit's processes are its own and shared: the identity's pages close, its store is given
    /// up (a private one's data goes with it), and what a profile keeps is WebKit's to write.
    fn stop_identity(&self, identity: &Identity, _grace: Duration) -> EngineResult<()> {
        let stopped = identity.clone();
        self.run(move |shared, mtm| {
            close_identity(shared, mtm, &stopped);
            Ok(())
        })
    }

    fn shutdown(&self, grace_for: &dyn Fn(&Identity) -> Duration) {
        if !self.shared.started.load(Ordering::Acquire) {
            // Nothing ever ran.
            self.shared.stopped.store(true, Ordering::Release);
            return;
        }
        // The stores of the identities whose data stays; every other store of Monolith's goes now
        // (those of identities that keep nothing, and those an earlier clear left), and the next
        // start's collection removes what could not go.
        let keep: BTreeSet<String> = stores::named_by(&self.shared.config.data_root)
            .into_iter()
            .filter(|(identity, _)| !grace_for(identity).is_zero())
            .map(|(_, id)| id)
            .collect();
        if let Some(mtm) = MainThreadMarker::new() {
            self.shared.stopped.store(true, Ordering::Release);
            close_all(&self.shared, mtm);
            collect_now(mtm, keep);
            return;
        }
        let closed = self.run(|shared, mtm| {
            shared.stopped.store(true, Ordering::Release);
            close_all(shared, mtm);
            Ok(())
        });
        self.shared.stopped.store(true, Ordering::Release);
        if closed.is_err() {
            return;
        }
        let (tx, rx) = mpsc::sync_channel::<()>(1);
        self.shared.post(move |_, mtm| {
            stores::collect(mtm, keep, move || {
                let _ = tx.try_send(());
            });
        });
        let _ = rx.recv_timeout(REMOVE_DEADLINE);
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::Arc;

    use super::*;
    use crate::local::tests::Fake;

    #[test]
    fn local_pages_are_https_to_the_host_and_their_own_scheme_to_webkit() {
        let site = LocalSite::new(Arc::new(Fake(std::collections::HashMap::new()))).unwrap();
        let url = site.url("a b/index.html").unwrap();
        let engine = to_engine(&url, Some(&site));
        assert_eq!(engine, format!("monolith-local://{}/a%20b/index.html", site.host()));
        assert_eq!(from_engine(&engine), url.as_str());
        // Another host, scheme or port stays what it is.
        for other in ["https://example.com/", "http://x.monolith.test/", &format!("https://{}:8443/", site.host())] {
            let url = Url::parse(other).unwrap();
            assert_eq!(to_engine(&url, Some(&site)), url.as_str());
        }
        assert_eq!(to_engine(&url, None), url.as_str(), "a web tab loads nothing on the local scheme");
        assert_eq!(from_engine("https://example.com/"), "https://example.com/");
        assert_eq!(from_engine("monolith-localx://h/"), "monolith-localx://h/");
    }
}
