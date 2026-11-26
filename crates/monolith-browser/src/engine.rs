//! The engine behind the pane: [`BrowserEngine`], its capability flags, its errors and its
//! events. The Windows implementation is `windows` (own WebView2 controllers, spike-s8 option
//! C); every other platform has [`crate::unsupported`], which refuses.
//!
//! The calls are neutral (open, navigate, place, capture); nothing here takes a DevTools method
//! name, a script or a switch. Every call blocks with a deadline and must come from a worker
//! thread ([`EngineError::WrongThread`] otherwise); the engine does its work on the UI thread
//! the host gave it.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use url::Url;

use crate::grant::{BrowserClick, EnvironmentCleared};
use crate::identity::Identity;
use crate::local::LocalSite;
use crate::policy::{BlockReason, ManagedBrowser, UrlPolicy};
use crate::prompts::{Answer, DownloadInfo, Prompt, PromptId};
use crate::sites::SiteBook;
use crate::zoom::ZoomBook;

/// The most tabs an engine keeps, popups included (browser.md §2.3).
pub const MAX_TABS: usize = 12;
/// The longest address and title handed to the host.
pub const MAX_SHOWN_URL: usize = 2048;
pub const MAX_SHOWN_TITLE: usize = 256;

/// A tab of this run.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct TabId(pub u32);

/// What an engine can do. A feature whose flag is off is not offered; the flags an agent tool
/// needs are on only once the engine implements them (W5-01).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct EngineCapabilities {
    /// Tabs placed inside the main window.
    pub tabs: bool,
    /// A separate data folder and process tree per identity.
    pub identities: bool,
    /// InPrivate identities.
    pub in_private: bool,
    /// Local pages through the engine's own request handler.
    pub local_pages: bool,
    /// A picture of a tab (the freeze-frame under an overlay).
    pub capture: bool,
    /// The engine's processes end with the app, whatever still runs in them.
    pub ends_with_app: bool,
    /// Pages' questions (features, dialogs) reach the host, which answers them.
    pub prompts: bool,
    /// Downloads, each after the user's answer.
    pub downloads: bool,
    /// A local page may load from named web sites.
    pub local_web: bool,
    /// The page's developer tools in a window of their own.
    pub dev_tools: bool,
    /// SmartScreen can be turned on.
    pub smart_screen: bool,
    /// The runtime's own downloads (certificate and filter lists) can be turned off.
    pub runtime_services: bool,
    /// Find in page.
    pub find: bool,
    /// Zoom, per site and identity.
    pub zoom: bool,
    /// Holes in the pane: what the host draws there is seen over a live page.
    pub cutouts: bool,
    /// The engine's own context menu, with what a page may offer.
    pub context_menu: bool,
    /// The servers on this machine can be listed ([`crate::listeners`]).
    pub local_servers: bool,
    /// Agents (W5-01): trusted input, the accessibility tree, the network log, response bodies
    /// on session-local sites, an isolated script world.
    pub trusted_input: bool,
    pub ax_tree: bool,
    pub network_log: bool,
    pub response_bodies: bool,
    pub isolated_world: bool,
}

/// Why an engine call failed.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum EngineError {
    #[error("the browser pane is not available on this platform yet")]
    Unsupported,
    #[error("the browser engine's runtime is not installed")]
    RuntimeMissing,
    #[error("another process holds the browser's data folder")]
    FolderInUse,
    #[error("the browser's data folder cannot be used: {0}")]
    Folder(String),
    #[error("the browser process could not be tied to the app")]
    NotTied,
    #[error("the browser started with settings the app did not ask for: {0}")]
    Tampered(&'static str),
    #[error("there is no such tab")]
    NoTab,
    #[error("the page no longer asks this")]
    NoPrompt,
    #[error("there is no such download")]
    NoDownload,
    #[error("the file cannot be saved: {0}")]
    Download(&'static str),
    #[error("too many browser tabs are open")]
    TabLimit,
    #[error("the address is blocked: {}", .0.as_str())]
    Blocked(BlockReason),
    #[error("the browser did not answer in time")]
    Deadline,
    #[error("the browser pane has stopped")]
    Stopped,
    #[error("the browser engine was called on the UI thread")]
    WrongThread,
    #[error("the browser engine failed: {0}")]
    Os(String),
}

impl EngineError {
    /// The stable code the UI words the message from.
    pub fn code(&self) -> &'static str {
        match self {
            EngineError::Unsupported => "browserUnsupported",
            EngineError::RuntimeMissing => "browserRuntimeMissing",
            EngineError::FolderInUse => "browserFolderInUse",
            EngineError::Folder(_) => "browserFolder",
            EngineError::NotTied => "browserNotTied",
            EngineError::Tampered(_) => "browserTampered",
            EngineError::NoTab => "noTab",
            EngineError::NoPrompt => "noPrompt",
            EngineError::NoDownload => "noDownload",
            EngineError::Download(_) => "browserDownload",
            EngineError::TabLimit => "tabLimit",
            EngineError::Blocked(reason) => reason.code(),
            EngineError::Deadline => "browserTimeout",
            EngineError::Stopped => "browserStopped",
            EngineError::WrongThread => "wrongThread",
            EngineError::Os(_) => "browserFailed",
        }
    }
}

pub type EngineResult<T> = Result<T, EngineError>;

/// The main window's native handle, as the host has it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WindowHandle(pub isize);

/// Runs a closure on the UI thread; `false` when the app is gone.
pub type UiDispatch = Arc<dyn Fn(Box<dyn FnOnce() + Send>) -> bool + Send + Sync>;

/// Where the engine's events go (called on the UI thread: hand them on at once).
pub type EventSink = Arc<dyn Fn(EngineEvent) + Send + Sync>;

/// What the engine needs from its host.
#[derive(Clone)]
pub struct EngineConfig {
    /// `<MONOLITH_HOME>\browser`.
    pub data_root: PathBuf,
    pub parent: WindowHandle,
    pub ui: UiDispatch,
    pub events: EventSink,
    pub policy: SharedPolicy,
    /// The UI language the engine asks sites for (`en-US`).
    pub language: String,
    /// Key chords the host keeps for itself ([`EngineEvent::Accelerator`]), at the start;
    /// [`BrowserEngine::set_chords`] replaces them.
    pub chords: SharedChords,
    /// The user's remembered answers to sites ("Always allow", "Never").
    pub sites: SiteBook,
    /// How large the pages of each site are shown.
    pub zooms: ZoomBook,
    /// Where downloads go; without it every download is refused.
    pub downloads: Option<PathBuf>,
}

/// The policy both sides read: the engine in its events, the host when it changes.
#[derive(Clone, Debug, Default)]
pub struct SharedPolicy(Arc<RwLock<UrlPolicy>>);

impl SharedPolicy {
    pub fn new(policy: UrlPolicy) -> SharedPolicy {
        SharedPolicy(Arc::new(RwLock::new(policy)))
    }

    pub fn get(&self) -> UrlPolicy {
        self.0.read().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
    }

    pub fn set_managed(&self, managed: ManagedBrowser) {
        self.0.write().unwrap_or_else(std::sync::PoisonError::into_inner).managed = managed;
    }

    /// Replaces the app's ports. Tabs that are open keep the filters they started with, so the
    /// host sets this before the first tab.
    pub fn set_app_ports(&self, ports: BTreeSet<u16>) {
        self.0.write().unwrap_or_else(std::sync::PoisonError::into_inner).app_ports = ports;
    }
}

/// The chords the host keeps: read at every key press in a page, replaced when the user binds
/// others. Tabs that are open follow at once.
#[derive(Clone, Debug, Default)]
pub struct SharedChords(Arc<RwLock<BTreeSet<Chord>>>);

impl SharedChords {
    pub fn new(chords: impl IntoIterator<Item = Chord>) -> SharedChords {
        SharedChords(Arc::new(RwLock::new(chords.into_iter().collect())))
    }

    pub fn contains(&self, chord: &Chord) -> bool {
        self.0.read().unwrap_or_else(std::sync::PoisonError::into_inner).contains(chord)
    }

    pub fn set(&self, chords: impl IntoIterator<Item = Chord>) {
        *self.0.write().unwrap_or_else(std::sync::PoisonError::into_inner) = chords.into_iter().collect();
    }
}

/// What a new tab shows.
#[derive(Clone, Debug)]
pub enum TabContent {
    /// A page (already checked by the policy; the engine checks again).
    Page(Url),
    /// A local page: the site that serves it and the file's address in it.
    Local(LocalSite, Url),
}

/// The user's choices for the engine (Settings › Browser). They apply when an identity's
/// environment starts; what of them reaches a running one is [`BrowserEngine::set_choices`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EngineChoices {
    /// SmartScreen (D4: off by default).
    pub smart_screen: bool,
    /// The runtime's own services (component downloads). On by default (the lead's default
    /// after spike-s8; the user may turn them off); tests turn them off, so they make no
    /// request.
    pub runtime_services: bool,
}

impl Default for EngineChoices {
    fn default() -> EngineChoices {
        EngineChoices { smart_screen: false, runtime_services: true }
    }
}

impl EngineChoices {
    /// What SmartScreen can be in an environment that started with these choices while the
    /// user's are `now`: it can be turned off in open pages, but not on in an environment that
    /// started without it (the start's arguments cannot be taken back).
    pub fn smart_screen_now(self, now: EngineChoices) -> bool {
        self.smart_screen && now.smart_screen
    }

    /// Whether an environment that started with these choices works with others than `now`
    /// until it ends.
    pub fn differs_while_running(self, now: EngineChoices) -> bool {
        self.runtime_services != now.runtime_services || self.smart_screen_now(now) != now.smart_screen
    }
}

/// A new tab.
#[derive(Clone, Debug)]
pub struct OpenTab {
    pub identity: Identity,
    pub content: TabContent,
    pub choices: EngineChoices,
}

/// Back, forward, reload, stop.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum HistoryAction {
    Back,
    Forward,
    Reload,
    Stop,
}

/// The pane's place in the main window's client area, in physical pixels.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PixelRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// The largest coordinate or size taken from the UI.
const MAX_PIXELS: f64 = 16_384.0;

impl PixelRect {
    /// A CSS-pixel rectangle at a scale factor, inside a client area of `client` physical
    /// pixels. `None` for anything that is not a visible rectangle.
    pub fn from_css(css: [f64; 4], scale: f64, client: (u32, u32)) -> Option<PixelRect> {
        if !css.iter().all(|v| v.is_finite()) || !scale.is_finite() || !(0.1..=10.0).contains(&scale) {
            return None;
        }
        let px = |v: f64| (v * scale).round().clamp(-MAX_PIXELS, MAX_PIXELS) as i32;
        let (max_x, max_y) = (i32::try_from(client.0).ok()?, i32::try_from(client.1).ok()?);
        let (x0, y0) = (px(css[0]).clamp(0, max_x), px(css[1]).clamp(0, max_y));
        let (x1, y1) = (px(css[0] + css[2]).clamp(0, max_x), px(css[1] + css[3]).clamp(0, max_y));
        (x1 > x0 && y1 > y0).then_some(PixelRect { x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
    }

    fn touches(self, other: PixelRect) -> bool {
        self.x < other.x + other.width
            && other.x < self.x + self.width
            && self.y < other.y + other.height
            && other.y < self.y + self.height
    }
}

/// The most holes the pane has at once.
pub const MAX_HOLES: usize = 8;

/// A rectangle the pane leaves out, so that what the host draws there is seen and gets the mouse:
/// in the main window's client area, in physical pixels. It may go past the pane's edges.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PixelHole {
    pub rect: PixelRect,
    /// Of its corners.
    pub radius: i32,
}

impl PixelHole {
    /// A CSS-pixel rectangle at a scale factor, rounded outwards, so that nothing of the page
    /// shows at the edge of what is drawn there. `None` for one that takes nothing of `pane`.
    pub fn from_css(css: [f64; 4], radius: f64, scale: f64, pane: PixelRect) -> Option<PixelHole> {
        let finite = css.iter().chain([&radius]).all(|v| v.is_finite());
        if !finite || css[2] <= 0.0 || css[3] <= 0.0 || !(0.1..=10.0).contains(&scale) {
            return None;
        }
        let px = |v: f64| v.clamp(-MAX_PIXELS, MAX_PIXELS) as i32;
        let (x0, y0) = (px((css[0] * scale).floor()), px((css[1] * scale).floor()));
        let (x1, y1) = (px(((css[0] + css[2]) * scale).ceil()), px(((css[1] + css[3]) * scale).ceil()));
        let rect = PixelRect { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
        // Corners never meet.
        let most = rect.width.min(rect.height) / 2;
        let radius = px((radius * scale).round()).clamp(0, most);
        rect.touches(pane).then_some(PixelHole { rect, radius })
    }
}

/// Which colours a page that has both is asked for.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ColorScheme {
    /// As the system has it.
    #[default]
    Auto,
    Light,
    Dark,
}

/// The longest text that is looked for in a page.
pub const MAX_FIND: usize = 256;

/// Find in page.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FindRequest {
    /// Looks for `text` and goes to the first match (an empty one ends the search).
    Start {
        text: String,
    },
    Next,
    Previous,
    /// Nothing is marked any more.
    Stop,
}

/// The smallest and the largest zoom, in percent.
pub const ZOOM: std::ops::RangeInclusive<u16> = 25..=500;
/// A page nobody zoomed.
pub const NO_ZOOM: u16 = 100;

/// A key chord the host keeps (`key` is a Windows virtual-key code).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Chord {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub key: u16,
}

/// Why a page did not load.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LoadError {
    Certificate,
    NotFound,
    Refused,
    Timeout,
    Disconnected,
    Other,
}

/// One tab as the host shows it. `url` and `title` are the page's: untrusted text, cut and
/// without control characters.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TabInfo {
    pub id: TabId,
    pub identity: Identity,
    /// The tab whose page opened it.
    pub opener: Option<TabId>,
    /// A local page (offline).
    pub local: bool,
    /// The web sites a local page may load from ("Load from the web").
    pub web: Vec<String>,
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub error: Option<LoadError>,
    /// Its page process died; a reload starts it again.
    pub crashed: bool,
    /// In percent.
    pub zoom: u16,
    /// Something of a page has arrived: from then on its window shows where it is placed.
    pub ready: bool,
    /// Another number is another document (also the same address again); moving within one
    /// changes nothing.
    pub document: u32,
}

/// Why a tab closed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CloseReason {
    /// The host closed it.
    Host,
    /// The page closed itself (`window.close()`).
    Page,
    /// The identity's browser process ended.
    BrowserEnded,
}

/// What a page asked for and did not get.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Refused {
    Navigation,
    Frame,
    NewWindow,
    Request,
    Download,
    Permission,
    Dialog,
    Certificate,
    ClientCertificate,
    SignInPrompt,
    ExternalScheme,
    Notification,
    ScreenCapture,
    SaveAs,
    Sensors,
    FileAccess,
    LocalFonts,
    Midi,
    WindowPlacement,
    Autoplay,
}

/// What the engine tells its host.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EngineEvent {
    /// A tab opened (a popup included) or changed.
    Tab {
        tab: TabInfo,
    },
    Closed {
        tab: TabId,
        reason: CloseReason,
    },
    /// A page asked for something it did not get. `host` is the host asked for, when there is
    /// one (never a path or query).
    Refused {
        tab: TabId,
        what: Refused,
        reason: Option<BlockReason>,
        host: Option<String>,
    },
    /// A chord of [`EngineConfig::chords`] pressed in the page.
    Accelerator {
        tab: TabId,
        chord: Chord,
    },
    /// Tab leaves the page (the host moves its focus, forwards or backwards).
    FocusLeaves {
        tab: TabId,
        forward: bool,
    },
    /// The page got the keyboard focus.
    Focused {
        tab: TabId,
    },
    /// The page lost the keyboard focus.
    Blurred {
        tab: TabId,
    },
    /// What a search in the page found: `count` matches, the `active` one marked (1 is the first;
    /// 0: none). `text` is what the host asked for, as it asked (empty: nothing is looked for), so
    /// that what is said of an earlier text is told apart.
    Find {
        tab: TabId,
        text: String,
        active: u32,
        count: u32,
    },
    /// A page asks the user ([`BrowserEngine::answer`]).
    Prompt {
        prompt: Prompt,
    },
    /// The question is gone: answered, or its page was left.
    PromptGone {
        tab: TabId,
        prompt: PromptId,
    },
    /// A download the user accepted went on or ended.
    Download {
        download: DownloadInfo,
    },
    /// The user followed a link out of a local page. The host asks before it goes anywhere.
    Link {
        tab: TabId,
        url: String,
    },
}

impl EngineEvent {
    pub fn tab(&self) -> TabId {
        match self {
            EngineEvent::Tab { tab } => tab.id,
            EngineEvent::Prompt { prompt } => prompt.tab,
            EngineEvent::Download { download } => download.tab,
            EngineEvent::Closed { tab, .. }
            | EngineEvent::Refused { tab, .. }
            | EngineEvent::Accelerator { tab, .. }
            | EngineEvent::FocusLeaves { tab, .. }
            | EngineEvent::PromptGone { tab, .. }
            | EngineEvent::Link { tab, .. }
            | EngineEvent::Find { tab, .. }
            | EngineEvent::Focused { tab }
            | EngineEvent::Blurred { tab } => *tab,
        }
    }
}

/// The engine.
pub trait BrowserEngine: Send + Sync {
    fn capabilities(&self) -> EngineCapabilities;

    /// Opens a tab (hidden until [`BrowserEngine::place`] shows it). `cleared` proves that the
    /// host's start guard passed just now; the first tab of an identity starts its environment.
    fn open_tab(&self, cleared: EnvironmentCleared, tab: OpenTab) -> EngineResult<TabInfo>;

    fn close_tab(&self, tab: TabId) -> EngineResult<()>;

    /// Every tab, oldest first.
    fn tabs(&self) -> EngineResult<Vec<TabInfo>>;

    /// Navigates a tab (the policy is asked here and again in the navigation event).
    fn navigate(&self, tab: TabId, url: &Url) -> EngineResult<()>;

    fn history(&self, tab: TabId, action: HistoryAction) -> EngineResult<()>;

    /// Puts the pane at `rect`, without `holes`, and shows `active` there (a suspended tab starts
    /// again); `None` for either hides the pane. A tab shows once something of its page has
    /// arrived ([`TabInfo::ready`]). A hidden tab hides only its window, so it keeps rendering
    /// (spike-s8 5.2, 5.3).
    fn place(&self, rect: Option<PixelRect>, active: Option<TabId>, holes: &[PixelHole]) -> EngineResult<()>;

    /// The main window moved.
    fn window_moved(&self);

    /// The main window was minimized or restored: the engine does not pause by itself
    /// (spike-s8 5.7).
    fn window_minimized(&self, minimized: bool);

    /// Moves the keyboard focus into a tab (a user action in the host's UI).
    fn focus(&self, tab: TabId) -> EngineResult<()>;

    /// Replaces the chords the host keeps ([`EngineConfig::chords`]), in open tabs too.
    fn set_chords(&self, chords: Vec<Chord>);

    /// Looks for a text in the page; what it found comes as [`EngineEvent::Find`]. A search ends
    /// with its document.
    fn find(&self, tab: TabId, request: FindRequest) -> EngineResult<()>;

    /// Zooms a tab's page, and every other page of its site in the same identity, the next ones
    /// too ([`ZoomBook`]). Returns what it is now, within [`ZOOM`].
    fn zoom(&self, tab: TabId, percent: u16) -> EngineResult<u16>;

    /// The colours pages are asked for, and those of the engine's own menus.
    fn set_color_scheme(&self, scheme: ColorScheme);

    /// Frees a hidden tab's resources (its page is paused), and starts it again. The tab on
    /// screen is never suspended.
    fn suspend(&self, tab: TabId, suspended: bool) -> EngineResult<()>;

    /// Answers a page's question; only the user's click does.
    fn answer(&self, click: &BrowserClick, tab: TabId, prompt: PromptId, answer: Answer) -> EngineResult<()>;

    /// The questions that wait, oldest first.
    fn prompts(&self) -> EngineResult<Vec<Prompt>>;

    /// The downloads of this run, oldest first.
    fn downloads(&self) -> EngineResult<Vec<DownloadInfo>>;

    /// Stops a download that runs.
    fn cancel_download(&self, download: PromptId) -> EngineResult<()>;

    /// Where a finished download is (to show it in its folder; it is never opened).
    fn download_path(&self, download: PromptId) -> EngineResult<PathBuf>;

    /// Opens the page's developer tools in a window of their own (the user's action).
    fn open_dev_tools(&self, tab: TabId) -> EngineResult<()>;

    /// A PNG of the tab as it is shown.
    fn capture(&self, tab: TabId) -> EngineResult<Vec<u8>>;

    /// Takes the user's choices for the pages that are open: SmartScreen goes off with their
    /// next navigation, and on again where the environment started with it. The rest waits for
    /// the identity's next start ([`BrowserEngine::runs_with_other`]).
    fn set_choices(&self, choices: EngineChoices) -> EngineResult<()>;

    /// An open page works with other choices than these, until it is closed.
    fn runs_with_other(&self, choices: EngineChoices) -> bool;

    /// Closes every tab of an identity and ends its processes, giving them `grace` to write
    /// what is kept.
    fn stop_identity(&self, identity: &Identity, grace: Duration) -> EngineResult<()>;

    /// Ends everything, on any thread. `grace_for` says how long an identity's processes may
    /// take to write what is kept (zero: end them at once).
    fn shutdown(&self, grace_for: &dyn Fn(&Identity) -> Duration);
}

/// Cuts page text for display: control and invisible formatting characters out, at most `max`
/// characters.
pub fn shown_text(text: &str, max: usize) -> String {
    let clean = text.chars().filter(|c| {
        !c.is_control()
            && !matches!(c, '\u{00ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
    });
    clean.take(max).collect()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn css_rectangles_become_pixels_inside_the_window() {
        let client = (1920, 1230);
        assert_eq!(
            PixelRect::from_css([400.0, 60.0, 800.0, 700.0], 1.5, client),
            Some(PixelRect { x: 600, y: 90, width: 1200, height: 1050 })
        );
        // Cut to the window on every side.
        assert_eq!(
            PixelRect::from_css([-10.0, -10.0, 5000.0, 5000.0], 1.5, client),
            Some(PixelRect { x: 0, y: 0, width: 1920, height: 1230 })
        );
        for bad in [
            [0.0, 0.0, 0.0, 10.0],
            [0.0, 0.0, -5.0, 10.0],
            [2000.0, 0.0, 10.0, 10.0],
            [f64::NAN, 0.0, 10.0, 10.0],
            [0.0, f64::INFINITY, 10.0, 10.0],
        ] {
            assert_eq!(PixelRect::from_css(bad, 1.5, client), None, "{bad:?}");
        }
        for scale in [0.0, -1.0, 11.0, f64::NAN] {
            assert_eq!(PixelRect::from_css([0.0, 0.0, 10.0, 10.0], scale, client), None, "{scale}");
        }
        assert_eq!(PixelRect::from_css([0.0, 0.0, 10.0, 10.0], 1.0, (0, 0)), None);
    }

    #[test]
    fn holes_are_rounded_outwards() {
        let pane = PixelRect { x: 600, y: 90, width: 1200, height: 1050 };
        let hole = |css, radius| PixelHole::from_css(css, radius, 1.5, pane);
        // The site popover of the pictures, at 150 %.
        assert_eq!(
            hole([700.5, 60.25, 330.0, 185.0], 12.0),
            Some(PixelHole { rect: PixelRect { x: 1050, y: 90, width: 496, height: 278 }, radius: 18 })
        );
        // Past the pane's edges it stays what it is: its corners are where they are drawn.
        let over = hole([390.0, 50.0, 30.0, 30.0], 12.0).unwrap();
        assert_eq!(over.rect, PixelRect { x: 585, y: 75, width: 45, height: 45 });
        // Nothing of the pane.
        for outside in [[0.0, 0.0, 400.0, 800.0], [400.0, 0.0, 800.0, 60.0], [1200.0, 60.0, 10.0, 10.0]] {
            assert_eq!(hole(outside, 12.0), None, "{outside:?}");
        }
        for empty in [[700.0, 100.0, 0.0, 10.0], [700.0, 100.0, 10.0, -5.0], [f64::NAN, 0.0, 1.0, 1.0]] {
            assert_eq!(hole(empty, 12.0), None, "{empty:?}");
        }
        assert_eq!(hole([700.0, 100.0, 10.0, 10.0], f64::INFINITY), None);
        assert_eq!(PixelHole::from_css([700.0, 100.0, 10.0, 10.0], 1.0, f64::NAN, pane), None);
        assert_eq!(hole([700.0, 100.0, 10.0, 4.0], 100.0).unwrap().radius, 3);
        assert_eq!(hole([700.0, 100.0, 10.0, 4.0], -1.0).unwrap().radius, 0);
        // As large as it may be.
        let huge = hole([-1e300, -1e300, 2e300, 2e300], 0.0).unwrap();
        assert_eq!(huge.rect, PixelRect { x: -16_384, y: -16_384, width: 32_768, height: 32_768 });
    }

    #[test]
    fn shared_chords_are_replaced_for_every_holder() {
        let chord = |key: u16| Chord { ctrl: true, shift: false, alt: false, key };
        let kept = SharedChords::new([chord(0x4B)]);
        let seen = kept.clone();
        assert!(seen.contains(&chord(0x4B)) && !seen.contains(&chord(0x4A)));
        kept.set([chord(0x4A)]);
        assert!(seen.contains(&chord(0x4A)) && !seen.contains(&chord(0x4B)));
        kept.set([]);
        assert!(!seen.contains(&chord(0x4A)));
    }

    #[test]
    fn shown_text_is_cut_and_plain() {
        assert_eq!(shown_text("a\u{202e}b\u{200b}c\r\nd\u{7}", 10), "abcd");
        assert_eq!(shown_text("\u{43f}\u{440}\u{438}\u{432}\u{435}\u{442}", 3), "\u{43f}\u{440}\u{438}");
    }

    #[test]
    fn events_and_tabs_have_the_documented_shape() {
        let event = EngineEvent::Refused {
            tab: TabId(3),
            what: Refused::Navigation,
            reason: Some(BlockReason::Vendor),
            host: Some("claude.ai".into()),
        };
        assert_eq!(
            serde_json::to_value(&event).unwrap(),
            serde_json::json!({
                "kind": "refused", "tab": 3, "what": "navigation", "reason": "vendor", "host": "claude.ai"
            })
        );
        assert_eq!(event.tab(), TabId(3));
        let tab = TabInfo {
            id: TabId(1),
            identity: Identity::Private,
            opener: None,
            local: false,
            web: Vec::new(),
            url: "about:blank".into(),
            title: String::new(),
            loading: false,
            can_go_back: false,
            can_go_forward: false,
            error: Some(LoadError::Certificate),
            crashed: false,
            zoom: 110,
            ready: true,
            document: 2,
        };
        let v = serde_json::to_value(EngineEvent::Tab { tab }).unwrap();
        assert_eq!((v["tab"]["zoom"].as_u64(), v["tab"]["ready"].as_bool()), (Some(110), Some(true)));
        assert_eq!((v["kind"].as_str(), v["tab"]["canGoBack"].as_bool()), (Some("tab"), Some(false)));
        assert_eq!(v["tab"]["error"], "certificate");
        let found = EngineEvent::Find { tab: TabId(4), text: "needle".into(), active: 3, count: 12 };
        assert_eq!(
            serde_json::to_value(&found).unwrap(),
            serde_json::json!({ "kind": "find", "tab": 4, "text": "needle", "active": 3, "count": 12 })
        );
        assert_eq!((found.tab(), EngineEvent::Blurred { tab: TabId(5) }.tab()), (TabId(4), TabId(5)));
        let asked = serde_json::json!({ "kind": "start", "text": "x" });
        assert_eq!(serde_json::from_value::<FindRequest>(asked).unwrap(), FindRequest::Start { text: "x".into() });
        assert_eq!(serde_json::to_value(ColorScheme::Dark).unwrap(), "dark");
    }

    #[test]
    fn the_policy_is_shared() {
        let policy = SharedPolicy::default();
        let other = policy.clone();
        policy.set_app_ports(BTreeSet::from([1]));
        policy.set_managed(ManagedBrowser { block_external: true, external_tools_off: false });
        assert_eq!(other.get().app_ports, BTreeSet::from([1]));
        assert!(other.get().managed.block_external);
    }

    #[test]
    fn errors_have_codes() {
        assert_eq!(EngineError::Blocked(BlockReason::Vendor).code(), "blockedVendor");
        assert_eq!(EngineError::Blocked(BlockReason::Vendor).to_string(), "the address is blocked: vendor");
        assert_eq!(EngineError::Unsupported.code(), "browserUnsupported");
        assert_eq!(EngineError::NoPrompt.code(), "noPrompt");
        // On by default (the lead's default after spike-s8); SmartScreen is off (D4).
        let choices = EngineChoices::default();
        assert!(choices.runtime_services && !choices.smart_screen);
    }

    #[test]
    fn choices_reach_what_runs_as_far_as_they_can() {
        let of = |smart_screen, runtime_services| EngineChoices { smart_screen, runtime_services };
        for (started, now, smart_screen, differs) in [
            (of(false, true), of(false, true), false, false),
            (of(true, true), of(true, true), true, false),
            // Off at once.
            (of(true, true), of(false, true), false, false),
            // On only from the next start on.
            (of(false, true), of(true, true), false, true),
            // The runtime's services, either way, only from the next start on.
            (of(false, true), of(false, false), false, true),
            (of(true, false), of(true, true), true, true),
        ] {
            assert_eq!(started.smart_screen_now(now), smart_screen, "{started:?} {now:?}");
            assert_eq!(started.differs_while_running(now), differs, "{started:?} {now:?}");
        }
    }
}
