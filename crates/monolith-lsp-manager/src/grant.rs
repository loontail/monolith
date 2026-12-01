//! Who asks the manager for something.
//!
//! - [`UserClick`] proves a choice made in the window about what runs on this computer: switching a
//!   language's server on or off (for a server found on this PC, the consent to run exactly that
//!   program), installing a server, cancelling an install, removing one. Only the desktop's
//!   `#[tauri::command]` handlers create one
//!   (`lsp_manager::tests::clicks_come_only_from_command_handlers` scans for it) and it is never
//!   stored, so nothing that reaches the app another way (a bridge endpoint, an agent, a timer)
//!   can put a new server on this computer or let one run.
//! - A request needs no click. [`Asker`] only names who made it in the fetcher's log line: a
//!   command (`lsp_install`) or a task of the app's own ([`AUTO_UPDATE`]).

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

/// Who a request is for, by its name in the log line.
pub trait Asker {
    fn label(&self) -> &'static str;
}

/// The older name of [`Asker`], which the app's update check still implements.
pub use Asker as Grant;

impl Asker for UserClick {
    fn label(&self) -> &'static str {
        self.command
    }
}

/// A task by its name.
impl Asker for &'static str {
    fn label(&self) -> &'static str {
        self
    }
}

/// The update of installed servers to the catalog's versions ([`crate::Manager::update_installed`]).
pub const AUTO_UPDATE: &str = "lsp auto-update";
