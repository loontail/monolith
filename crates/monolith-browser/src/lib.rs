//! monolith-browser: the browser pane's engine.
//!
//! The pane shows untrusted pages next to the privileged UI. It is built from the platform's own
//! engine, never from a Tauri webview, so no page gets Tauri's scripts, protocols or IPC.
//!
//! | Module | What |
//! |---|---|
//! | [`identity`] | whose sign-ins a tab uses: one data folder and process tree per identity |
//! | [`policy`] | which addresses load at all (vendor hosts never, the app's hosts and ports never) |
//! | [`guard`] | the request filter and the resolver rules made from the policy |
//! | [`approvals`] | site approvals for agents, in every permission mode |
//! | [`local`] | local pages: own host, CSP, offline |
//! | [`listen`] | what listens on this machine, for the list of local servers |
//! | [`data`] | the data folders: wiped at exit and after a crash unless kept |
//! | [`prompts`] | what pages ask the user, the answers, downloads |
//! | [`sites`] | what the user allowed a site to use, per identity |
//! | [`zoom`] | how large the pages of a site are shown, per identity |
//! | [`grant`] | proofs: the user's click, the start guard |
//! | [`engine`] | the [`engine::BrowserEngine`] trait, its capabilities and events |
//! | `windows` | own WebView2 controllers (every WebView2 and Win32 call of the crate) |
//! | `macos` | own WKWebViews (every WebKit, AppKit and libproc call of the crate) |
//! | [`unsupported`] | every other platform: refuses |

pub mod approvals;
pub mod data;
pub mod engine;
pub mod grant;
pub mod guard;
pub mod identity;
pub mod listen;
pub mod local;
#[cfg(target_os = "macos")]
mod macos;
pub mod policy;
pub mod prompts;
pub mod sites;
pub mod unsupported;
#[cfg(windows)]
mod windows;
pub mod zoom;

use std::sync::Arc;

pub use crate::approvals::SiteOrigin;
pub use crate::engine::{
    BrowserEngine, Chord, CloseReason, ColorScheme, EngineCapabilities, EngineChoices, EngineConfig, EngineError,
    EngineEvent, EngineResult, FindRequest, HistoryAction, LoadError, OpenTab, PixelHole, PixelRect, Refused,
    SharedChords, SharedPolicy, TabContent, TabId, TabInfo, WindowHandle,
};
pub use crate::grant::{BrowserClick, EnvironmentCleared, GuardProof};
pub use crate::identity::Identity;
pub use crate::listen::{Listener, ProcessFacts, listeners, process_facts, process_started};
pub use crate::local::{LocalFile, LocalFiles, LocalSite};
pub use crate::policy::{
    BlockReason, InputKind, ManagedBrowser, SearchEngine, SiteClass, UrlPolicy, input_kind, parse_address, parse_input,
};
pub use crate::prompts::{Answer, Ask, DialogKind, DownloadInfo, DownloadState, Prompt, PromptId};
pub use crate::sites::{SiteBook, SiteFeature, SiteRule};
pub use crate::zoom::ZoomBook;

/// This platform's engine. Cheap: nothing starts before the first tab.
#[cfg(windows)]
pub fn create_engine(config: EngineConfig) -> Arc<dyn BrowserEngine> {
    Arc::new(windows::WebView2Engine::new(config))
}

/// This platform's engine. Cheap: nothing starts before the first tab. `config.parent` is the main
/// window, as an `NSWindow` pointer (or its content view's); the pane goes into its content view.
/// Its work runs on the main dispatch queue, which is AppKit's thread: `config.ui` is not used.
#[cfg(target_os = "macos")]
pub fn create_engine(config: EngineConfig) -> Arc<dyn BrowserEngine> {
    Arc::new(macos::WebKitEngine::new(config))
}

/// This platform's engine: none yet, so it refuses.
#[cfg(not(any(windows, target_os = "macos")))]
pub fn create_engine(_config: EngineConfig) -> Arc<dyn BrowserEngine> {
    Arc::new(unsupported::UnsupportedEngine)
}

/// What this platform's engine can do, known without starting it.
pub fn platform_capabilities() -> EngineCapabilities {
    #[cfg(windows)]
    return windows::CAPABILITIES;
    #[cfg(target_os = "macos")]
    return macos::CAPABILITIES;
    #[cfg(not(any(windows, target_os = "macos")))]
    return EngineCapabilities::default();
}
