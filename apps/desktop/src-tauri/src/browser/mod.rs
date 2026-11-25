//! The browser pane's host (roadmap W4-08a, W4-08b; docs/design/browser.md): the engine of
//! `monolith-browser` placed in the main window, its IPC, and what only the app knows: the start
//! guard, the app's own ports, the managed policy, the identities' choices.
//!
//! - **Started by the user only.** `browser_open` and `browser_open_file` start the engine;
//!   nothing runs before the first one. Every open passes the start guard
//!   ([`crate::webview_env::check_secondary_environment`]) right before it, and on a refusal
//!   nothing is created.
//! - **Commands come from the main webview** (the app ACL, ADR 0003 T16). The pane has no Tauri
//!   webview, so no page and no agent can call one. Agent tools (W5-01) get their own route,
//!   with `monolith_browser::approvals` in front of it.
//! - **Data.** An identity's folder is emptied when the app exits and when it starts, unless the
//!   user chose to keep it ([`BrowserState::set_prefs`]). When the database is not available the
//!   choice is not known and account folders are left alone.
//! - **The user's clicks.** Answering a page, changing a choice, clearing and "Load from the
//!   web" take a `BrowserClick`, made in the command that bears its name (`choices`, `pane`).
//! - **Logs** carry tab ids, identity keys and reason codes, never an address or a title.

pub mod choices;
mod events;
mod files;
pub mod pane;
#[cfg(test)]
mod tests;

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, SystemTime};

use monolith_adapter_claude::policy::{self, PolicyInputs};
use monolith_browser::data::{self, Retention};
use monolith_browser::{
    BrowserClick, BrowserEngine, Chord, DownloadInfo, EngineCapabilities, EngineConfig, EngineError,
    EnvironmentCleared, GuardProof, HistoryAction, Identity, IdentityPrefs, ManagedBrowser, OpenTab, PixelRect, Prompt,
    SharedChords, SharedPolicy, SiteBook, TabContent, TabId, TabInfo, UrlPolicy, WindowHandle,
};
use monolith_core::{Paths, PolicyEffect, PolicyView, ProfileId, RootId};
use monolith_workspace::Workspace;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_specta::Event as _;

pub use choices::BrowserSettings;
pub use events::BrowserChanged;

use crate::runtime::{CommandError, CommandErrorKind, Runtime};
use crate::store::{StoreHandle, StoreMode};
use crate::webview_env::SecondaryEnvironmentCleared;
use crate::window::MAIN_LABEL;

/// How long a kept identity's browser may take to write its data when the app exits.
const EXIT_GRACE: Duration = Duration::from_secs(3);
/// How long the exit waits for the files of an ended browser to become free.
const WIPE_WITHIN: Duration = Duration::from_secs(2);
/// The language the engine asks sites for: the UI's (docs/design/ui-v2.md R12).
const LANGUAGE: &str = "en-US";

/// The one thing that proves the start guard passed (ADR 0003 T20, T21).
impl GuardProof for SecondaryEnvironmentCleared {}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The start guard: the proof, or every reason against (tests pass their own).
type StartGuard = Box<dyn Fn() -> Result<EnvironmentCleared, Vec<String>> + Send + Sync>;

/// The app's guard: the W3-00 check, its token spent on the proof.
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
    out.extend(['P', 'N', 'E', 'G', 'F', 'T', 'B'].map(|c| ctrl_shift(letter(c))));
    out.push(ctrl_shift(VK_TAB));
    out.push(Chord { alt: true, ..ctrl(letter('B')) });
    out
}

/// The pane's own chords, whatever the app's are bound to: the address, a new tab, reload, the
/// developer tools, back and forward.
fn pane_chords() -> Vec<Chord> {
    const VK_F5: u16 = 0x74;
    const VK_F12: u16 = 0x7B;
    const VK_LEFT: u16 = 0x25;
    const VK_RIGHT: u16 = 0x27;
    let plain = |key: u16| Chord { ctrl: false, shift: false, alt: false, key };
    let alt = |key: u16| Chord { alt: true, ..plain(key) };
    let mut out: Vec<Chord> = ['L', 'T', 'R'].map(|c| ctrl(letter(c))).to_vec();
    out.extend([plain(VK_F5), plain(VK_F12), alt(VK_LEFT), alt(VK_RIGHT)]);
    out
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
        BrowserState::with_guard(paths, store, start_guard())
    }

    fn with_guard(paths: &Paths, store: Arc<StoreHandle>, guard: StartGuard) -> BrowserState {
        BrowserState {
            root: paths.browser(),
            store,
            policy: SharedPolicy::new(UrlPolicy::default()),
            chords: SharedChords::new(app_chords().into_iter().chain(pane_chords())),
            guard,
            engine: OnceLock::new(),
            events: Arc::default(),
            local_sites: files::LocalSites::default(),
            sites: SiteBook::default(),
            sites_loaded: Mutex::default(),
            last_slot: Mutex::default(),
            swept: Mutex::new(false),
            away: Mutex::default(),
        }
    }

    /// At startup: empties what a crash left, on a thread of its own.
    pub fn startup(self: &Arc<Self>) {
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
        match data::sweep(&self.root, retention, SystemTime::now()) {
            Ok(report) if report != data::SweepReport::default() => {
                tracing::info!(
                    wiped = report.wiped,
                    kept = report.kept,
                    skipped = report.skipped,
                    failed = report.failed,
                    "browser: swept the identities' folders"
                );
            }
            Ok(_) => {}
            Err(e) => tracing::warn!(error = %e, "browser: cannot sweep the identities' folders"),
        }
    }

    /// What happens to each identity's folder. Unknown (left alone) when the database cannot
    /// say; an account that is gone is not kept.
    fn retention(&self) -> impl Fn(&Identity) -> Retention + use<> {
        let known: Option<Vec<(Identity, IdentityPrefs)>> = (self.store.mode() == StoreMode::Sqlite)
            .then(|| self.store.list_profiles().ok())
            .flatten()
            .map(|profiles| {
                profiles
                    .into_iter()
                    .filter(|p| !self.is_removed(&p.id))
                    .map(|p| Identity::Account(p.id))
                    .map(|i| (i.clone(), self.prefs(&i)))
                    .collect()
            });
        move |identity| match &known {
            _ if identity.in_private() => Retention::Wipe,
            None => Retention::Unknown,
            Some(known) => match known.iter().find(|(i, _)| i == identity) {
                Some((i, prefs)) if prefs.keeps(i) => Retention::Keep,
                Some(_) | None => Retention::Wipe,
            },
        }
    }

    fn is_removed(&self, id: &ProfileId) -> bool {
        crate::profiles::removed_in(&self.store, id)
    }

    fn prefs_key(identity: &Identity) -> String {
        format!("browser.identity.{}", identity.key())
    }

    /// The user's choices for an identity (nothing kept unless they said so).
    pub fn prefs(&self, identity: &Identity) -> IdentityPrefs {
        self.store
            .setting_get(&Self::prefs_key(identity))
            .ok()
            .flatten()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default()
    }

    /// Stores the user's choices for an identity ("Keep cookies after Monolith closes"); only
    /// from their click.
    pub fn set_prefs(
        &self,
        _click: &BrowserClick,
        identity: &Identity,
        prefs: IdentityPrefs,
    ) -> Result<(), CommandError> {
        let value = serde_json::to_value(prefs).map_err(|e| CommandError::invalid(e.to_string()))?;
        Ok(self.store.setting_set(&Self::prefs_key(identity), &value)?)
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
                if let Err(e) = changed.emit_to(&emitter, MAIN_LABEL) {
                    tracing::warn!(error = %e, "browser: cannot send events to the window");
                }
            });
            if let Err(e) = started {
                tracing::warn!(error = %e, "browser: no event thread; the pane's state will not update");
            }
            monolith_browser::create_engine(EngineConfig {
                data_root: self.root.clone(),
                parent,
                ui: Arc::new(move |task| ui.run_on_main_thread(task).is_ok()),
                events: Arc::new(move |event| queue.push(event)),
                policy: self.policy.clone(),
                language: LANGUAGE.to_string(),
                chords: self.chords.clone(),
                sites: self.sites.clone(),
                downloads: app.path().download_dir().ok(),
            })
        });
        Ok(Arc::clone(engine))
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
        // The last thing before the engine: what it proves is how things are now.
        let cleared = (self.guard)().map_err(|refusals| guard_error(&refusals))?;
        let engine = engine()?;
        self.load_sites(&identity);
        let choices = self.settings().engine();
        engine.open_tab(cleared, OpenTab { identity, content, choices }).map_err(engine_error)
    }

    /// What the user typed, as an address (or their search engine's).
    fn typed(&self, text: &str) -> Result<tauri::Url, CommandError> {
        monolith_browser::parse_input(text, self.settings().search())
            .map_err(|reason| engine_error(EngineError::Blocked(reason)))
    }

    /// On app exit (UI thread): every browser process ends, and what is not kept is deleted. A
    /// folder that is still held is emptied by the next start.
    pub fn shutdown(&self) {
        self.events.close();
        let Some(engine) = self.running() else { return };
        let retention = self.retention();
        engine.shutdown(&|identity| match retention(identity) {
            Retention::Wipe => Duration::ZERO,
            Retention::Keep | Retention::Unknown => EXIT_GRACE,
        });
        for identity in engine.started() {
            let Some(dir) = data::identity_dir(&self.root, &identity) else { continue };
            if retention(&identity) != Retention::Wipe {
                // What is kept keeps no more than its share of crash reports.
                data::prune_crash_reports(&dir, SystemTime::now());
                continue;
            }
            if !data::wipe_within(&dir, WIPE_WITHIN) {
                tracing::warn!(identity = %identity.key(), "browser: the data is emptied at the next start");
            }
        }
    }

    pub fn window_moved(&self) {
        if let Some(engine) = self.running() {
            engine.window_moved();
        }
    }

    /// The main window was resized, minimized or restored.
    pub fn window_resized(&self, app: &AppHandle) {
        let minimized = app.get_webview_window(MAIN_LABEL).and_then(|w| w.is_minimized().ok()).unwrap_or(false);
        self.window_minimized(minimized);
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

/// The managed keys the pane mirrors, from a policy view (C8). Both are read from managed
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

/// Brings the policy up to date before a tab opens or navigates (blocking).
fn refresh_policy(app: &AppHandle, rt: &Runtime, browser: &BrowserState) {
    let dev =
        if cfg!(dev) { app.config().build.dev_url.as_ref().and_then(tauri::Url::port_or_known_default) } else { None };
    browser.policy.set_app_ports(app_ports(rt.adapter.hub().map(|h| h.port()), dev));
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

/// An identity the UI may name: the clean one, or an account that exists.
fn check_identity(rt: &Runtime, identity: &Identity) -> Result<(), CommandError> {
    match identity {
        Identity::Clean => Ok(()),
        Identity::LocalPages | Identity::LocalWeb(_) => {
            Err(CommandError::invalid("local pages have their own identity"))
        }
        Identity::Account(id) => {
            crate::profiles::get_profile(rt, id)?;
            if crate::profiles::is_removed(rt, id) {
                return Err(CommandError::refused("profileRemoved", "the profile was removed"));
            }
            Ok(())
        }
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(CommandError::join)?
}

// ---- IPC ---------------------------------------------------------------------------------

/// One identity the user can pick.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdentityView {
    pub identity: Identity,
    /// InPrivate: nothing is written to disk.
    pub in_private: bool,
    /// "Keep cookies after Monolith closes".
    pub keep_data: bool,
    /// The one-time question about it was answered.
    pub keep_asked: bool,
    /// Its browser runs.
    pub running: bool,
}

/// The pane as the UI shows it.
#[derive(Clone, Debug, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStatus {
    pub capabilities: EngineCapabilities,
    /// Why the pane will not start now (the start guard's reasons); empty when it will.
    pub refusals: Vec<String>,
    /// One per account, then the clean one.
    pub identities: Vec<IdentityView>,
    pub tabs: Vec<TabInfo>,
    /// What pages ask and nobody answered yet.
    pub prompts: Vec<Prompt>,
    /// The downloads of this run.
    pub downloads: Vec<DownloadInfo>,
    /// Where downloads go.
    pub downloads_folder: Option<String>,
    pub settings: BrowserSettings,
    /// The managed keys in force.
    pub managed: ManagedBrowser,
    /// Managed settings may apply that Monolith cannot read.
    pub managed_unknown: bool,
}

/// The pane's rectangle in the window, in CSS pixels.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PaneRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// What the pane can do here, why it would not start, its identities and its open tabs.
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
        let mut identities: Vec<Identity> = rt
            .store
            .list_profiles()?
            .into_iter()
            .filter(|p| !crate::profiles::is_removed(&rt, &p.id))
            .map(|p| Identity::Account(p.id))
            .collect();
        identities.push(Identity::Clean);
        Ok(BrowserStatus {
            capabilities: monolith_browser::platform_capabilities(),
            refusals: (browser.guard)().err().unwrap_or_default(),
            identities: identities
                .into_iter()
                .map(|identity| {
                    let prefs = browser.prefs(&identity);
                    IdentityView {
                        in_private: identity.in_private(),
                        keep_data: prefs.keeps(&identity),
                        keep_asked: prefs.keep_asked,
                        running: tabs.iter().any(|t| t.identity == identity),
                        identity,
                    }
                })
                .collect(),
            tabs,
            prompts,
            downloads,
            downloads_folder: app.path().download_dir().ok().map(|p| p.to_string_lossy().into_owned()),
            settings: browser.settings(),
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
        check_identity(&rt, &identity)?;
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

/// Puts the pane at `rect` (CSS pixels in the window) and shows `active` there; null for
/// either hides it. The rectangle is cut to the window.
#[tauri::command]
#[specta::specta]
pub async fn browser_place(
    window: WebviewWindow,
    browser: State<'_, Arc<BrowserState>>,
    rect: Option<PaneRect>,
    active: Option<TabId>,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || {
        let Some(engine) = browser.running() else { return Ok(()) };
        let window_error = |e: tauri::Error| CommandError::new(CommandErrorKind::Platform, None, e.to_string());
        let rect = match rect {
            None => None,
            Some(r) => {
                let size = window.inner_size().map_err(window_error)?;
                let scale = window.scale_factor().map_err(window_error)?;
                PixelRect::from_css([r.x, r.y, r.width, r.height], scale, (size.width, size.height))
            }
        };
        engine.place(rect, active).map_err(engine_error)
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
            window.as_ref().set_focus().map_err(|e| CommandError::new(CommandErrorKind::Platform, None, e.to_string()))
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
