//! Proof of what allows a network request or a change (hard constraint 12).
//!
//! Every function of this crate that reaches the network, starts a build or changes what runs
//! takes a [`UserClick`] by reference, so no code path can do it without one. Only the desktop's
//! `#[tauri::command]` handlers create one
//! (`lsp_manager::tests::clicks_come_only_from_command_handlers` scans for it), and it is never
//! stored.

/// The user's click in the window for one IPC command.
#[derive(Debug)]
pub struct UserClick {
    command: &'static str,
}

impl UserClick {
    /// The proof for one click; `command` names the IPC command it came through (logs).
    pub fn clicked(command: &'static str) -> UserClick {
        UserClick { command }
    }

    pub fn command(&self) -> &'static str {
        self.command
    }
}

/// Anything that allows a request (the fetcher's parameter).
pub trait Grant {
    fn label(&self) -> &'static str;
}

impl Grant for UserClick {
    fn label(&self) -> &'static str {
        self.command
    }
}
