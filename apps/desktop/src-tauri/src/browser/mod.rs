//! The browser pane's host: the engine of
//! `monolith-browser` placed in the main window, its IPC, and what only the app knows: the start
//! guard, the app's own ports, the managed policy, the browser profiles.
//!
//! - **Started by the user only.** `browser_open` and `browser_open_file` start the engine;
//!   nothing runs before the first one. Every open passes the start guard
//!   ([`crate::webview_env::check_secondary_environment`]) right before it, and on a refusal
//!   nothing is created.
//! - **Commands come from the main webview** (the app ACL). The pane has no Tauri
//!   webview, so no page and no agent can call one. Agent tools get their own route,
//!   with `monolith_browser::approvals` in front of it.
//! - **Data.** An identity's folder is emptied when the app exits and when it starts, unless the
//!   user chose that its profile stays signed in (`profiles`). When the database is not available
//!   which profiles there are is not known and their folders are left alone (`identities`).
//!   Whatever deletes a folder has it alone (`folders`).
//! - **The user's clicks.** Answering a page, changing a choice or the list of profiles, clearing
//!   and "Load from the web" take a `BrowserClick`, made in the command that bears its name
//!   (`choices`, `pane`, `profiles`).
//! - **Logs** carry tab ids, identity keys and reason codes, never an address or a title.

pub mod choices;
mod events;
mod files;
mod folders;
mod identities;
pub mod pane;
pub mod profiles;
pub mod servers;
#[cfg(test)]
mod tests;
mod zoom;

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use monolith_adapter_claude::policy::{self, PolicyInputs};
use monolith_browser::data::{self, Retention};
use monolith_browser::engine::MAX_HOLES;
use monolith_browser::policy::{RequestKind, TabScope};
use monolith_browser::{
    BrowserEngine, Chord, ColorScheme, DownloadInfo, EngineCapabilities, EngineConfig, EngineError, EngineEvent,
    EnvironmentCleared, GuardProof, HistoryAction, Identity, ManagedBrowser, OpenTab, PixelHole, PixelRect, Prompt,
    SharedChords, SharedPolicy, SiteBook, TabContent, TabId, TabInfo, UrlPolicy, WindowHandle, ZoomBook,
};
use monolith_core::{Paths, PolicyEffect, PolicyView, ProfileId, RootId};
use monolith_workspace::Workspace;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_specta::Event as _;

pub use choices::BrowserSettings;
pub use events::BrowserChanged;
pub use profiles::{BrowserProfileView, BrowserProfiles, BrowserProfilesChanged};

use crate::runtime::{CommandError, CommandErrorKind, Runtime};
use crate::store::StoreHandle;
use crate::webview_env::SecondaryEnvironmentCleared;
use crate::window::MAIN_LABEL;

/// How long a kept identity's browser may take to write its data when the app exits.
const EXIT_GRACE: Duration = Duration::from_secs(3);

/// How long files that something holds are waited for (the processes of a browser that was just
/// ended, a scanner, a backup).
#[derive(Clone, Copy, Debug)]
struct Waits {
    /// When the user clears an identity or removes its profile: for the files of its ended browser.
    clear: Duration,
    /// At the exit, and before a tab opens on what a clear left.
    exit: Duration,
}

impl Default for Waits {
    fn default() -> Waits {
        Waits { clear: Duration::from_secs(8), exit: Duration::from_secs(2) }
    }
}

/// The language the engine asks sites for: the UI's.
const LANGUAGE: &str = "en-US";

/// The one thing that proves the start guard passed.
impl GuardProof for SecondaryEnvironmentCleared {}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The start guard: the proof, or every reason against (tests pass their own).
type StartGuard = Box<dyn Fn() -> Result<EnvironmentCleared, Vec<String>> + Send + Sync>;

/// The app's guard: the secondary environment check, its token spent on the proof.
fn start_guard() -> StartGuard {
    Box::new(|| match crate::webview_env::check_secondary_environment() {
        Ok(cleared) => Ok(EnvironmentCleared::new(cleared)),
        Err(refusals) => Err(refusals.iter().map(ToString::to_string).collect()),
    })
}

/// Chords at most in one list of the UI's.
const MAX_CHORDS: usize = 64;

const fn ctrl(key: u16) -> Chord {
    Chord { ctrl: true, shift: false, alt: false, key }
}

/// The virtual-key code of a letter or a digit.
fn letter(c: char) -> u16 {
    u16::try_from(u32::from(c)).unwrap_or_default()
}

/// The chords the app keeps while a page has the focus, as virtual-key codes: the defaults of
/// src/lib/keys/actions.ts, until the UI sends what the user bound
/// ([`BrowserState::set_chords`]). The engine's own accelerators are off.
fn app_chords() -> Vec<Chord> {
    let ctrl_shift = |key: u16| Chord { shift: true, ..ctrl(key) };
    const VK_TAB: u16 = 0x09;
    const VK_PRIOR: u16 = 0x21;
    const VK_NEXT: u16 = 0x22;
    const VK_OEM_COMMA: u16 = 0xBC;
    const VK_OEM_3: u16 = 0xC0;
    const VK_F4: u16 = 0x73;
    let mut out: Vec<Chord> =
        ['K', 'B', 'W', 'P', 'N', 'J'].into_iter().chain('1'..='9').map(|c| ctrl(letter(c))).collect();
    out.extend([VK_TAB, VK_PRIOR, VK_NEXT, VK_F4, VK_OEM_COMMA, VK_OEM_3].map(ctrl));
    out.extend(['P', 'N', 'E', 'G', 'F', 'H', 'M', 'T', 'B'].map(|c| ctrl_shift(letter(c))));
    out.push(ctrl_shift(VK_TAB));
    out.push(Chord { alt: true, ..ctrl(letter('B')) });
    // The next and the previous result of find in files.
    let f4 = Chord { ctrl: false, shift: false, alt: false, key: VK_F4 };
    out.extend([f4, Chord { shift: true, ..f4 }]);
    out
}

/// The pane's own chords, whatever the app's are bound to: the address, a new tab, reload, the
/// developer tools, back and forward, find and its next and previous match, and zoom (with the main
/// keys, where a plus may be a shifted one, and the numeric ones). Back and forward are Alt+← and
/// Alt+→ on Windows, ⌘[ and ⌘] on macOS (Option+arrow moves by word there). The developer tools are
/// F12, and the system's browser's key: Ctrl+Shift+I on Windows, ⌥⌘I on macOS: handed over, the UI
/// asks for the page's own (`browser_dev_tools`); the app's webview never gets them.
fn pane_chords() -> Vec<Chord> {
    const VK_F3: u16 = 0x72;
    const VK_F5: u16 = 0x74;
    const VK_F12: u16 = 0x7B;
    const VK_OEM_PLUS: u16 = 0xBB;
    const VK_OEM_MINUS: u16 = 0xBD;
    const VK_NUMPAD0: u16 = 0x60;
    const VK_ADD: u16 = 0x6B;
    const VK_SUBTRACT: u16 = 0x6D;
    let plain = |key: u16| Chord { ctrl: false, shift: false, alt: false, key };
    let shift = |chord: Chord| Chord { shift: true, ..chord };
    let mut out: Vec<Chord> = ['L', 'T', 'R', 'F', '0'].map(|c| ctrl(letter(c))).to_vec();
    out.extend([VK_OEM_PLUS, VK_OEM_MINUS, VK_NUMPAD0, VK_ADD, VK_SUBTRACT].map(ctrl));
    out.extend([plain(VK_F3), shift(plain(VK_F3)), shift(ctrl(VK_OEM_PLUS))]);
    out.extend([plain(VK_F5), plain(VK_F12), inspector()]);
    out.extend(back_and_forward());
    out
}

/// Ctrl+Shift+I.
#[cfg(not(target_os = "macos"))]
fn inspector() -> Chord {
    Chord { ctrl: true, shift: true, alt: false, key: letter('I') }
}

/// ⌥⌘I (a chord's ctrl is ⌘ on macOS).
#[cfg(target_os = "macos")]
fn inspector() -> Chord {
    Chord { ctrl: true, shift: false, alt: true, key: letter('I') }
}

/// Alt+← and Alt+→.
#[cfg(not(target_os = "macos"))]
fn back_and_forward() -> [Chord; 2] {
    const VK_LEFT: u16 = 0x25;
    const VK_RIGHT: u16 = 0x27;
    [VK_LEFT, VK_RIGHT].map(|key| Chord { ctrl: false, shift: false, alt: true, key })
}

/// ⌘[ and ⌘] (a chord's ctrl is ⌘ on macOS).
#[cfg(target_os = "macos")]
fn back_and_forward() -> [Chord; 2] {
    const VK_OEM_4: u16 = 0xDB;
    const VK_OEM_6: u16 = 0xDD;
    [VK_OEM_4, VK_OEM_6].map(ctrl)
}

/// Whether a page may ever hand a chord to the app. Never the keys that send, stop or answer a
/// card in the chat beside it, in any modifier, and nothing a page types: a key without Ctrl or
/// Alt, unless it is an F key.
fn may_hand(chord: &Chord) -> bool {
    const VK_BACK: u16 = 0x08;
    const VK_RETURN: u16 = 0x0D;
    const VK_ESCAPE: u16 = 0x1B;
    const VK_SPACE: u16 = 0x20;
    const VK_DELETE: u16 = 0x2E;
    const VK_DECIMAL: u16 = 0x6E;
    const VK_OEM_PERIOD: u16 = 0xBE;
    let of_the_chat = [VK_BACK, VK_RETURN, VK_ESCAPE, VK_SPACE, VK_DELETE, VK_DECIMAL, VK_OEM_PERIOD];
    let f_key = (0x70..=0x87).contains(&chord.key);
    (1..=0xFE).contains(&chord.key) && !of_the_chat.contains(&chord.key) && (chord.ctrl || chord.alt || f_key)
}

/// The browser pane's state (app state).
pub struct BrowserState {
    /// `<MONOLITH_HOME>\browser`.
    root: PathBuf,
    store: Arc<StoreHandle>,
    /// The list of browser profiles.
    profiles: Arc<dyn BrowserProfiles>,
    /// A change of the list, or of a project's choice, is under way.
    listing: Mutex<()>,
    policy: SharedPolicy,
    /// The chords pages hand over: what the engine starts with.
    chords: SharedChords,
    guard: StartGuard,
    engine: OnceLock<Arc<dyn BrowserEngine>>,
    events: Arc<events::EventQueue>,
    local_sites: files::LocalSites,
    /// What the sites of each identity may use.
    sites: SiteBook,
    sites_loaded: Mutex<BTreeSet<Identity>>,
    /// How large their pages are shown.
    zooms: ZoomBook,
    zooms_loaded: Mutex<BTreeSet<Identity>>,
    /// A change of them is about to be written.
    zooms_wait: AtomicBool,
    /// The colours pages are asked for.
    scheme: Mutex<ColorScheme>,
    /// The processes that listen on this machine, as far as they were looked at.
    processes: servers::Processes,
    /// Who uses the identities' folders now.
    folders: folders::Folders,
    /// Whose data has to go and has not yet, as far as this run knows (the database knows more).
    unfinished: Mutex<BTreeSet<Identity>>,
    /// Whose data the start left alone, because it did not know whether it is kept.
    unknown: Mutex<BTreeSet<Identity>>,
    waits: Waits,
    /// A change of the settings is under way.
    changing: Mutex<()>,
    /// The last slot given to a local page with web access.
    last_slot: Mutex<u8>,
    /// The start sweep ran (a tab waits for it).
    swept: Mutex<bool>,
    /// Why the pages are off: the main window is minimized, or in the tray.
    away: Mutex<Away>,
}

/// The main window is not on screen.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Away {
    minimized: bool,
    hidden: bool,
}

impl Away {
    fn any(self) -> bool {
        self.minimized || self.hidden
    }
}

impl BrowserState {
    /// Nothing is started or read here.
    pub fn new(paths: &Paths, store: Arc<StoreHandle>) -> BrowserState {
        let profiles = Arc::clone(&store);
        BrowserState::with_guard(paths, store, profiles, start_guard())
    }

    fn with_guard(
        paths: &Paths,
        store: Arc<StoreHandle>,
        profiles: Arc<dyn BrowserProfiles>,
        guard: StartGuard,
    ) -> BrowserState {
        BrowserState {
            root: paths.browser(),
            store,
            profiles,
            listing: Mutex::default(),
            policy: SharedPolicy::new(UrlPolicy::default()),
            chords: SharedChords::new(app_chords().into_iter().chain(pane_chords())),
            guard,
            engine: OnceLock::new(),
            events: Arc::default(),
            local_sites: files::LocalSites::default(),
            sites: SiteBook::default(),
            sites_loaded: Mutex::default(),
            zooms: ZoomBook::default(),
            zooms_loaded: Mutex::default(),
            zooms_wait: AtomicBool::new(false),
            scheme: Mutex::default(),
            processes: servers::Processes::default(),
            folders: folders::Folders::default(),
            unfinished: Mutex::default(),
            unknown: Mutex::default(),
            waits: Waits::default(),
            changing: Mutex::default(),
            last_slot: Mutex::default(),
            swept: Mutex::new(false),
            away: Mutex::default(),
        }
    }

    /// At startup: there is a profile, and what a crash left is emptied, on a thread of its own.
    pub fn startup(self: &Arc<Self>) {
        self.first_profile();
        let state = Arc::clone(self);
        let spawned = std::thread::Builder::new().name("browser-sweep".into()).spawn(move || state.sweep_once());
        if let Err(e) = spawned {
            tracing::warn!(error = %e, "browser: cannot start the sweep; it runs with the first tab");
        }
    }

    fn sweep_once(&self) {
        let mut swept = lock(&self.swept);
        if *swept {
            return;
        }
        *swept = true;
        let retention = self.retention();
        let report = match data::sweep(&self.root, &retention, SystemTime::now()) {
            Ok(report) => report,
            Err(e) => return tracing::warn!(error = %e, "browser: cannot sweep the identities' folders"),
        };
        if report != data::SweepReport::default() {
            tracing::info!(
                wiped = report.wiped,
                removed = report.removed,
                kept = report.kept,
                skipped = report.skipped.len(),
                failed = report.failed.len(),
                "browser: swept the identities' folders"
            );
        }
        // No page opens on what could not be deleted, whatever is kept from now on.
        for identity in report.failed.iter().filter(|i| retention(i) == Retention::Wipe) {
            let _ = self.has_to_go(identity);
        }
        lock(&self.unknown).extend(report.skipped);
    }

    /// The engine, when it was started.
    fn running(&self) -> Option<&Arc<dyn BrowserEngine>> {
        self.engine.get()
    }

    fn require(&self) -> Result<Arc<dyn BrowserEngine>, CommandError> {
        self.running().cloned().ok_or_else(|| engine_error(EngineError::NoTab))
    }

    /// The engine, made on first use (nothing starts before the first tab).
    fn engine(&self, app: &AppHandle) -> Result<Arc<dyn BrowserEngine>, CommandError> {
        if let Some(engine) = self.engine.get() {
            return Ok(Arc::clone(engine));
        }
        let window = app
            .get_webview_window(MAIN_LABEL)
            .ok_or_else(|| CommandError::new(CommandErrorKind::Platform, None, "the main window is gone"))?;
        let parent = WindowHandle(crate::ipc::folders::window_handle(&window));
        if cfg!(windows) && parent.0 == 0 {
            return Err(CommandError::new(CommandErrorKind::Platform, None, "the main window has no handle"));
        }
        let engine = self.engine.get_or_init(|| {
            let (ui, emitter, queue) = (app.clone(), app.clone(), Arc::clone(&self.events));
            let started = self.events.start(move |changed| {
                // A tab says when its size changes.
                if changed.events.iter().any(|e| matches!(e, EngineEvent::Tab { .. }))
                    && let Some(state) = emitter.try_state::<Arc<BrowserState>>()
                {
                    state.inner().zooms_changed();
                }
                if let Err(e) = changed.emit_to(&emitter, MAIN_LABEL) {
                    tracing::warn!(error = %e, "browser: cannot send events to the window");
                }
            });
            if let Err(e) = started {
                tracing::warn!(error = %e, "browser: no event thread; the pane's state will not update");
            }
            let engine = monolith_browser::create_engine(EngineConfig {
                data_root: self.root.clone(),
                parent,
                ui: Arc::new(move |task| ui.run_on_main_thread(task).is_ok()),
                events: Arc::new(move |event| queue.push(event)),
                policy: self.policy.clone(),
                language: LANGUAGE.to_string(),
                chords: self.chords.clone(),
                sites: self.sites.clone(),
                zooms: self.zooms.clone(),
                downloads: app.path().download_dir().ok(),
            });
            engine.set_color_scheme(*lock(&self.scheme));
            engine
        });
        Ok(Arc::clone(engine))
    }

    /// The colours pages are asked for, now and in an engine that starts later.
    fn set_scheme(&self, scheme: ColorScheme) {
        *lock(&self.scheme) = scheme;
        if let Some(engine) = self.running() {
            engine.set_color_scheme(scheme);
        }
    }

    /// Whether an address of a link may open here at all, as a page of its own.
    fn may_open(&self, address: &str) -> Result<(), CommandError> {
        let refused = |reason| engine_error(EngineError::Blocked(reason));
        self.policy.get().check(address, RequestKind::Page, TabScope::Web).map(drop).map_err(refused)
    }

    /// The chords pages hand over from now on: the app's as the user bound them, and the pane's
    /// own. A list with one a page must keep is refused whole.
    fn set_chords(&self, chords: Vec<Chord>) -> Result<(), CommandError> {
        if chords.len() > MAX_CHORDS {
            return Err(CommandError::invalid(format!("more than {MAX_CHORDS} chords")));
        }
        if let Some(refused) = chords.iter().find(|c| !may_hand(c)) {
            return Err(CommandError::invalid(format!("a page keeps this chord: {refused:?}")));
        }
        let chords: Vec<Chord> = chords.into_iter().chain(pane_chords()).collect();
        // An engine that starts later takes them from here.
        self.chords.set(chords.iter().copied());
        if let Some(engine) = self.running() {
            engine.set_chords(chords);
        }
        Ok(())
    }

    /// Opens a tab behind the guard. `engine` is made only when the guard passed.
    fn open(
        &self,
        engine: impl FnOnce() -> Result<Arc<dyn BrowserEngine>, CommandError>,
        identity: Identity,
        content: TabContent,
    ) -> Result<TabInfo, CommandError> {
        self.sweep_once();
        let _used = self.use_folder(&identity)?;
        // The last thing before the engine: what it proves is how things are now.
        let cleared = (self.guard)().map_err(|refusals| guard_error(&refusals))?;
        let engine = engine()?;
        if let Err(e) = self.read_sites(&identity) {
            // Its sites are asked about; the next answer reads them again before it is stored.
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot read the sites' answers");
        }
        if let Err(e) = self.read_zooms(&identity) {
            // Its sites are shown as they are; the next change reads them again before it is stored.
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot read the sizes of sites");
        }
        let choices = self.settings().engine();
        engine.open_tab(cleared, OpenTab { identity, content, choices }).map_err(engine_error)
    }

    /// What the user typed, as an address (or their search engine's).
    fn typed(&self, text: &str) -> Result<tauri::Url, CommandError> {
        monolith_browser::parse_input(text, self.settings().search.template())
            .map_err(|reason| engine_error(EngineError::Blocked(reason)))
    }

    /// On app exit (UI thread): every browser process ends, and what is not kept is deleted, also of
    /// an identity that was not opened in this run (the user may have stopped keeping it). What is
    /// still held, or still being cleared, is left to the next start.
    pub fn shutdown(&self) {
        self.events.close();
        if let Some(engine) = self.running() {
            let retention = self.retention();
            engine.shutdown(&|identity| match retention(identity) {
                Retention::Wipe | Retention::Remove => Duration::ZERO,
                Retention::Keep | Retention::Unknown => EXIT_GRACE,
            });
        }
        let identities = match data::identities(&self.root) {
            Ok(identities) => identities,
            Err(e) => return tracing::warn!(error = %e, "browser: cannot look after the identities' folders"),
        };
        let until = Instant::now() + self.waits.exit;
        let left = || until.saturating_duration_since(Instant::now());
        for identity in identities {
            let Some(dir) = data::identity_dir(&self.root, &identity) else { continue };
            let free = self.folders.alone_within(&identity.key(), left());
            if free.is_none() || !self.leave(&identity, &dir, left()) {
                tracing::warn!(identity = %identity.key(), "browser: the next start looks after its data");
            }
        }
    }

    /// What becomes of an identity's data when the app exits, as things are now: the choice may
    /// have changed while the browser ended. `false`: not all of it could be deleted.
    fn leave(&self, identity: &Identity, dir: &Path, within: Duration) -> bool {
        match (self.retention())(identity) {
            Retention::Keep | Retention::Unknown => {
                // What is kept keeps no more than its share of crash reports, and the sizes that
                // were about to be written.
                data::prune_crash_reports(dir, SystemTime::now());
                if self.zooms.take_changed_of(identity) {
                    self.write_zooms(identity);
                }
                true
            }
            retention => {
                // Nothing of it is written after this.
                self.zooms.clear(identity);
                if retention == Retention::Remove {
                    data::delete_within(dir, within)
                } else {
                    data::wipe_within(dir, within) && self.has_gone(identity).is_ok()
                }
            }
        }
    }

    pub fn window_moved(&self) {
        if let Some(engine) = self.running() {
            engine.window_moved();
        }
    }

    /// The main window was resized, minimized or restored: what the engine keeps beside it (a page's
    /// developer tools on Windows) follows its size.
    pub fn window_resized(&self, app: &AppHandle) {
        let minimized = app.get_webview_window(MAIN_LABEL).and_then(|w| w.is_minimized().ok()).unwrap_or(false);
        self.window_minimized(minimized);
        self.window_moved();
    }

    fn window_minimized(&self, minimized: bool) {
        self.set_away(|away| away.minimized = minimized);
    }

    /// The main window went to the tray, or came back (tray.rs): its pages are off meanwhile, as
    /// while it is minimized. Coming back shows the active tab again.
    pub fn window_hidden(&self, hidden: bool) {
        self.set_away(|away| away.hidden = hidden);
    }

    fn set_away(&self, change: impl FnOnce(&mut Away)) {
        let any = {
            let mut away = lock(&self.away);
            change(&mut away);
            away.any()
        };
        if let Some(engine) = self.running() {
            engine.window_minimized(any);
        }
    }

    #[cfg(test)]
    fn with_engine(self, engine: Arc<dyn BrowserEngine>) -> BrowserState {
        let _ = self.engine.set(engine);
        self
    }

    #[cfg(all(test, windows))]
    fn with_waits(self, waits: Waits) -> BrowserState {
        BrowserState { waits, ..self }
    }
}

/// The ports the app itself listens on: the bridge, and in development builds the dev server
/// and its HMR socket (the same port, or the next one; scripts/lib/dev-ports.mjs).
fn app_ports(bridge: Option<u16>, dev_server: Option<u16>) -> BTreeSet<u16> {
    let mut ports: BTreeSet<u16> = bridge.into_iter().collect();
    if let Some(port) = dev_server {
        ports.insert(port);
        ports.extend(port.checked_add(1));
    }
    ports
}

/// The managed keys the pane mirrors, from a policy view. Both are read from managed
/// sources only, so the same for every account.
fn managed_browser(view: &PolicyView) -> ManagedBrowser {
    let has = |name: &str| view.keys_with(PolicyEffect::BrowserRestricted).any(|k| k.key == name);
    ManagedBrowser {
        block_external: has("disableBrowserExternalNavigation"),
        external_tools_off: has("browserExternalPageTools"),
    }
}

/// Reads the managed policy (blocking: a few small files and two registry values).
fn read_managed(rt: &Runtime) -> PolicyView {
    policy::read_view(
        &rt.adapter.config().policy,
        &PolicyInputs {
            profile_id: &ProfileId::new(ProfileId::DEFAULT),
            project_id: None,
            config_dir: None,
            project_dir: None,
            cli_version: None,
        },
    )
}

/// The ports the app listens on now.
fn own_ports(app: &AppHandle, rt: &Runtime) -> BTreeSet<u16> {
    let dev =
        if cfg!(dev) { app.config().build.dev_url.as_ref().and_then(tauri::Url::port_or_known_default) } else { None };
    app_ports(rt.adapter.hub().map(|h| h.port()), dev)
}

/// Brings the policy up to date before a tab opens or navigates (blocking).
fn refresh_policy(app: &AppHandle, rt: &Runtime, browser: &BrowserState) {
    browser.policy.set_app_ports(own_ports(app, rt));
    browser.policy.set_managed(managed_browser(&read_managed(rt)));
}

fn engine_error(e: EngineError) -> CommandError {
    let kind = match &e {
        EngineError::Unsupported | EngineError::RuntimeMissing | EngineError::Deadline | EngineError::Stopped => {
            CommandErrorKind::Unavailable
        }
        EngineError::NoTab | EngineError::NoPrompt | EngineError::NoDownload => CommandErrorKind::NotFound,
        EngineError::Blocked(_)
        | EngineError::TabLimit
        | EngineError::FolderInUse
        | EngineError::NotTied
        | EngineError::Tampered(_) => CommandErrorKind::Refused,
        EngineError::Folder(_) | EngineError::Download(_) | EngineError::WrongThread | EngineError::Os(_) => {
            CommandErrorKind::Platform
        }
    };
    CommandError::new(kind, Some(e.code()), e.to_string())
}

/// The start guard's refusal, with every reason (the UI shows them; nothing is worked around).
fn guard_error(refusals: &[String]) -> CommandError {
    tracing::warn!(reasons = refusals.len(), "browser: the start guard refused: {}", refusals.join("; "));
    CommandError::refused("browserGuard", refusals.join("; "))
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(CommandError::join)?
}

// ---- IPC ---------------------------------------------------------------------------------

/// The pane as the UI shows it.
#[derive(Clone, Debug, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStatus {
    pub capabilities: EngineCapabilities,
    /// Why the pane will not start now (the start guard's reasons); empty when it will.
    pub refusals: Vec<String>,
    /// The browser profiles, in their order; null: not known now, so only Private opens.
    pub profiles: Option<Vec<BrowserProfileView>>,
    pub tabs: Vec<TabInfo>,
    /// What pages ask and nobody answered yet.
    pub prompts: Vec<Prompt>,
    /// The downloads of this run.
    pub downloads: Vec<DownloadInfo>,
    /// Where downloads go.
    pub downloads_folder: Option<String>,
    pub settings: BrowserSettings,
    /// Pages are open that keep the settings they started with until they are closed.
    pub stale: bool,
    /// The managed keys in force.
    pub managed: ManagedBrowser,
    /// Managed settings may apply that Monolith cannot read.
    pub managed_unknown: bool,
}

/// The pane's rectangle in the window, in CSS pixels. One with a measure that is no number is no
/// place: the pane hides.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PaneRect {
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub x: f64,
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub y: f64,
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub width: f64,
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub height: f64,
}

/// What the app draws over the pane, in CSS pixels of the window: the pane leaves it out. One with
/// a measure that is no number is left out of the holes, not the pane out of its place.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PaneHole {
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub x: f64,
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub y: f64,
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub width: f64,
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub height: f64,
    /// Of its corners.
    #[serde(deserialize_with = "css_number")]
    #[specta(type = f64)]
    pub radius: f64,
}

/// A measure of the UI's. JSON has no NaN and no infinity, so the UI sends those (a size divided by
/// zero, say) as `null`: NaN here, which the cut to pixels leaves out.
fn css_number<'de, D: serde::Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
    Ok(Option::<f64>::deserialize(d)?.unwrap_or(f64::NAN))
}

/// The holes as the engine cuts them: the first few that touch the pane.
fn pixel_holes(holes: &[PaneHole], scale: f64, pane: PixelRect) -> Vec<PixelHole> {
    let cut = |h: &PaneHole| PixelHole::from_css([h.x, h.y, h.width, h.height], h.radius, scale, pane);
    holes.iter().filter_map(cut).take(MAX_HOLES).collect()
}

/// What the pane can do here, why it would not start, its profiles and its open tabs.
/// Starts nothing.
#[tauri::command]
#[specta::specta]
pub async fn browser_status(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
) -> Result<BrowserStatus, CommandError> {
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        let view = read_managed(&rt);
        let engine = browser.running();
        let tabs = engine.map(|e| e.tabs()).transpose().map_err(engine_error)?.unwrap_or_default();
        // A list the engine cannot give now is empty: this is a view.
        let prompts = engine.and_then(|e| e.prompts().ok()).unwrap_or_default();
        let downloads = engine.and_then(|e| e.downloads().ok()).unwrap_or_default();
        let settings = browser.settings();
        Ok(BrowserStatus {
            capabilities: monolith_browser::platform_capabilities(),
            refusals: (browser.guard)().err().unwrap_or_default(),
            profiles: browser.profile_views(),
            tabs,
            prompts,
            downloads,
            downloads_folder: app.path().download_dir().ok().map(|p| p.to_string_lossy().into_owned()),
            stale: engine.is_some_and(|e| e.runs_with_other(settings.engine())),
            settings,
            managed: managed_browser(&view),
            managed_unknown: view.may_apply_unknown,
        })
    })
    .await
}

/// Opens a tab as `identity`, at `address` as the user typed it (without one, a blank page).
/// The first tab of an identity starts its browser. The tab shows once `browser_place` puts
/// it on screen.
#[tauri::command]
#[specta::specta]
pub async fn browser_open(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
    address: Option<String>,
) -> Result<TabInfo, CommandError> {
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        browser.check(&identity)?;
        let url = browser.typed(address.as_deref().unwrap_or("about:blank"))?;
        refresh_policy(&app, &rt, &browser);
        browser.open(|| browser.engine(&app), identity, TabContent::Page(url))
    })
    .await
}

/// Opens an HTML file of a workspace root as a local page: its folder through the file guard,
/// on an origin of its own, offline.
#[tauri::command]
#[specta::specta]
pub async fn browser_open_file(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
) -> Result<TabInfo, CommandError> {
    let (rt, browser, ws) = (Arc::clone(&rt), Arc::clone(&browser), Arc::clone(&ws));
    blocking(move || {
        let (site, url) = browser.local_sites.open(&ws, &root, &path).map_err(crate::workspace::fs_error)?;
        refresh_policy(&app, &rt, &browser);
        browser.open(|| browser.engine(&app), Identity::LocalPages, TabContent::Local(site, url))
    })
    .await
}

/// Closes a tab.
#[tauri::command]
#[specta::specta]
pub async fn browser_close(browser: State<'_, Arc<BrowserState>>, tab: TabId) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.require()?.close_tab(tab).map_err(engine_error)).await
}

/// Navigates a tab to an address as the user typed it. Refused addresses come back as
/// `blocked…` codes; nothing is sent to a search engine unless the user set one.
#[tauri::command]
#[specta::specta]
pub async fn browser_navigate(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    tab: TabId,
    address: String,
) -> Result<(), CommandError> {
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        let engine = browser.require()?;
        let url = browser.typed(&address)?;
        refresh_policy(&app, &rt, &browser);
        engine.navigate(tab, &url).map_err(engine_error)
    })
    .await
}

/// Back, forward, reload or stop.
#[tauri::command]
#[specta::specta]
pub async fn browser_history(
    browser: State<'_, Arc<BrowserState>>,
    tab: TabId,
    action: HistoryAction,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.require()?.history(tab, action).map_err(engine_error)).await
}

/// Puts the pane at `rect` (CSS pixels in the window), without `holes`, and shows `active` there;
/// null for either hides it. The rectangle is cut to the window.
#[tauri::command]
#[specta::specta]
pub async fn browser_place(
    window: WebviewWindow,
    browser: State<'_, Arc<BrowserState>>,
    rect: Option<PaneRect>,
    active: Option<TabId>,
    holes: Vec<PaneHole>,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || {
        let Some(engine) = browser.running() else { return Ok(()) };
        let window_error = |e: tauri::Error| CommandError::new(CommandErrorKind::Platform, None, e.to_string());
        let Some(r) = rect else { return engine.place(None, active, &[]).map_err(engine_error) };
        let size = window.inner_size().map_err(window_error)?;
        let scale = window.scale_factor().map_err(window_error)?;
        let rect = PixelRect::from_css([r.x, r.y, r.width, r.height], scale, (size.width, size.height));
        let holes = rect.map(|pane| pixel_holes(&holes, scale, pane)).unwrap_or_default();
        engine.place(rect, active, &holes).map_err(engine_error)
    })
    .await
}

/// Moves the keyboard focus into a tab's page, or (null) back to the app's own UI: the user's
/// action in the pane's UI, or a chord of the app's pressed in a page.
#[tauri::command]
#[specta::specta]
pub async fn browser_focus(
    window: WebviewWindow,
    browser: State<'_, Arc<BrowserState>>,
    tab: Option<TabId>,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || match tab {
        Some(tab) => browser.require()?.focus(tab).map_err(engine_error),
        None => {
            let platform = |e: String| CommandError::new(CommandErrorKind::Platform, None, e);
            window.as_ref().set_focus().map_err(|e| platform(e.to_string()))?;
            // macOS: the window was key already; the keyboard goes from the page's view to the
            // app's own webview.
            #[cfg(target_os = "macos")]
            window
                .with_webview(|webview| {
                    if let Err(e) = crate::platform::focus_view(webview.inner() as isize) {
                        tracing::warn!(error = %e, "the keyboard stays in the page");
                    }
                })
                .map_err(|e| platform(e.to_string()))?;
            Ok(())
        }
    })
    .await
}

/// The app's own chords while a page has the focus, as the user bound them (Settings, Keyboard).
#[tauri::command]
#[specta::specta]
pub fn browser_set_chords(browser: State<'_, Arc<BrowserState>>, chords: Vec<Chord>) -> Result<(), CommandError> {
    browser.set_chords(chords)
}

/// The colours pages are asked for: the app's theme, or the system's.
#[tauri::command]
#[specta::specta]
pub fn browser_set_theme(browser: State<'_, Arc<BrowserState>>, scheme: ColorScheme) -> Result<(), CommandError> {
    browser.set_scheme(scheme);
    Ok(())
}

/// Whether a link's address may open in the pane; a refused one comes back as a `blocked…` code.
/// Nothing opens.
#[tauri::command]
#[specta::specta]
pub async fn browser_check(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    address: String,
) -> Result<(), CommandError> {
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        refresh_policy(&app, &rt, &browser);
        browser.may_open(&address)
    })
    .await
}
