//! Proof of what allows a network request or a change (C12; ADR 0012).
//!
//! Every function of this crate that reaches the network takes one of these by reference, so
//! no code path can fetch without one:
//!
//! - [`UserClick`]: the user clicked in the window. Only the desktop's `#[tauri::command]`
//!   handlers create one (`lsp_manager::tests::clicks_come_only_from_command_handlers` scans
//!   for it), it is never stored, and every download, removal and choice needs one.
//! - [`ScheduledCheck`]: the opt-in daily update check ("Check for language-server updates
//!   when Dardanus starts", off by default). Only [`crate::updates::due`] creates one, and only
//!   while the setting is on and the last check is a day old. It allows update checks, never a
//!   download.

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

/// The opt-in daily update check is due (see [`crate::updates::due`]).
#[derive(Debug)]
pub struct ScheduledCheck {
    pub(crate) _due: (),
}

/// What allows an update check: a click or the opt-in schedule.
#[derive(Debug)]
pub enum CheckGrant<'a> {
    Click(&'a UserClick),
    Scheduled(&'a ScheduledCheck),
}

impl CheckGrant<'_> {
    /// For logs: the command, or `scheduled`.
    pub fn label(&self) -> &'static str {
        match self {
            CheckGrant::Click(c) => c.command(),
            CheckGrant::Scheduled(_) => "scheduled",
        }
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

impl Grant for CheckGrant<'_> {
    fn label(&self) -> &'static str {
        CheckGrant::label(self)
    }
}
