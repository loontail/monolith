//! monolith-browser: the browser pane's engine (roadmap W4-08a; brief §9.6; ADR "Browser
//! embedding and the in-band MCP route"; docs/design/browser.md).
//!
//! The pane shows untrusted pages next to the privileged UI. It is built from the platform's own
//! engine, never from a Tauri webview, so no page gets Tauri's scripts, protocols or IPC
//! (ADR 0003 T19).
//!
//! | Module | What |
//! |---|---|
//! | [`identity`] | whose sign-ins a tab uses: one data folder and process tree per identity |
//! | [`policy`] | which addresses load at all (vendor hosts never, the app's hosts and ports never) |
//! | [`guard`] | the request filter and the resolver rules made from the policy |
//! | [`approvals`] | site approvals for agents, in every permission mode |
//! | [`local`] | local pages: own host, CSP, offline |
//! | [`data`] | the data folders: wiped at exit and after a crash unless kept; what earlier versions left |
//! | [`prompts`] | what pages ask the user, the answers, downloads |
//! | [`sites`] | what the user allowed a site to use, per identity |
//! | [`grant`] | proofs: the user's click, the start guard |
//! | [`engine`] | the [`engine::BrowserEngine`] trait, its capabilities and events |
//! | `windows` | own WebView2 controllers (every WebView2 and Win32 call of the crate) |
//! | [`unsupported`] | every other platform: refuses |

pub mod approvals;
pub mod data;
pub mod engine;
pub mod grant;
pub mod guard;
pub mod identity;
pub mod local;
pub mod policy;
pub mod prompts;
pub mod sites;
pub mod unsupported;
#[cfg(windows)]
mod windows;

use std::sync::Arc;

pub use crate::approvals::SiteOrigin;
pub use crate::engine::{
    BrowserEngine, Chord, CloseReason, EngineCapabilities, EngineChoices, EngineConfig, EngineError, EngineEvent,
    EngineResult, HistoryAction, LoadError, OpenTab, PixelRect, Refused, SharedPolicy, TabContent, TabId, TabInfo,
    WindowHandle,
};
pub use crate::grant::{BrowserClick, EnvironmentCleared, GuardProof};
pub use crate::identity::{Identity, IdentityPrefs};
pub use crate::local::{LocalFile, LocalFiles, LocalSite};
pub use crate::policy::{
    BlockReason, InputKind, ManagedBrowser, SearchEngine, SiteClass, UrlPolicy, input_kind, parse_address, parse_input,
};
pub use crate::prompts::{Answer, Ask, DialogKind, DownloadInfo, DownloadState, Prompt, PromptId};
pub use crate::sites::{SiteBook, SiteFeature, SiteRule};

/// This platform's engine. Cheap: nothing starts before the first tab.
#[cfg(windows)]
pub fn create_engine(config: EngineConfig) -> Arc<dyn BrowserEngine> {
    Arc::new(windows::WebView2Engine::new(config))
}

/// This platform's engine: none yet, so it refuses.
#[cfg(not(windows))]
pub fn create_engine(_config: EngineConfig) -> Arc<dyn BrowserEngine> {
    Arc::new(unsupported::UnsupportedEngine)
}

/// What this platform's engine can do, known without starting it.
pub fn platform_capabilities() -> EngineCapabilities {
    #[cfg(windows)]
    return windows::CAPABILITIES;
    #[cfg(not(windows))]
    return EngineCapabilities::default();
}
