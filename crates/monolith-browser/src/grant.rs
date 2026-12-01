//! Proofs of what allows something (hard constraint 11; the pattern of `monolith_lsp_manager::grant`).
//!
//! - [`BrowserClick`]: the user clicked in the window. Only the desktop's `#[tauri::command]`
//!   handlers create one; it is never stored. Approving a site, revoking one, answering a page's
//!   question and changing an identity's choices need it, so nothing that arrives on another route (an MCP call, a
//!   bridge event) can do any of these.
//! - [`EnvironmentCleared`]: the host's start guard passed just now. Creating a browser
//!   environment takes it by value, so it cannot happen unchecked.

/// The user's click in the window for one IPC command.
#[derive(Debug)]
pub struct BrowserClick {
    command: &'static str,
}

impl BrowserClick {
    /// The proof for one click; `command` names the IPC command it came through (logs).
    pub fn clicked(command: &'static str) -> BrowserClick {
        BrowserClick { command }
    }

    pub fn command(&self) -> &'static str {
        self.command
    }

    /// The same click on the engine's own thread (the engine only; a click is not cloned).
    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    pub(crate) fn forward(&self) -> BrowserClick {
        BrowserClick { command: self.command }
    }
}

/// What the host's start guard returns when nothing stands in the way of a second browser
/// environment. The desktop implements it for `webview_env::SecondaryEnvironmentCleared` and
/// nothing else (a source scan there checks it).
pub trait GuardProof {}

/// The start guard passed. Made from the guard's own token, which it consumes; get it right
/// before opening a tab and never keep it.
#[derive(Debug)]
#[must_use]
pub struct EnvironmentCleared(());

impl EnvironmentCleared {
    pub fn new<P: GuardProof>(proof: P) -> EnvironmentCleared {
        drop(proof);
        EnvironmentCleared(())
    }

    /// The environment is being created now: the proof is spent.
    pub(crate) fn spend(self) {}
}
