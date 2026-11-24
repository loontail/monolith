//! The Permissions view (W3-07; docs/design/permissions.md): the rules a chat's CLI
//! applies, read while the view is open (decision D1 (a), ADR 0009).
//!
//! - `session_permission_rules` is the call of a Permissions view the user opened and that
//!   is on screen (the panel's Permissions tab, Settings › Permissions): when it opens, and
//!   on its Refresh click. The proof of it ([`ViewOpen`]) is made here and nowhere else; the
//!   runtime's 1 s floor bounds it, so a repeated call writes nothing.
//! - Read-only (roadmap L2): no command writes a permission rule. Rules reach a settings
//!   file only through the user's answer on a card, which the CLI saves itself.

use super::*;
use dardanus_adapter_claude::structured::ViewOpen;
use dardanus_core::PermissionRules;

/// The rules of a chat as its CLI reports them now (`list_permission_rules`), for a
/// Permissions view the user opened and that is on screen; `None` while the chat has no
/// ready process (nothing is asked). Refused: `tooSoon` (asked less than a second ago;
/// nothing written), `controlRequestRefused`, `controlFailed`.
#[tauri::command]
#[specta::specta]
pub async fn session_permission_rules(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<Option<PermissionRules>, CommandError> {
    let Some(live) = rt.sessions.find(&session_id) else { return Ok(None) };
    let by = ViewOpen::visible("session_permission_rules");
    live.chat.permission_rules(&by).await.map_err(CommandError::from_core)
}

#[cfg(test)]
mod tests {
    include!("../ipc/acl_commands.rs");

    /// Roadmap L2 (W3-07 Accept "no save IPC exists"): the Permissions view reads only. The
    /// app commands that name permissions or rules are the mode change, this read and the
    /// accounts' folder rules (W3-04, which pick an account, not a permission).
    #[test]
    fn no_app_command_writes_a_permission_rule() {
        let named: Vec<&str> =
            APP_COMMANDS.iter().copied().filter(|c| c.contains("permission") || c.contains("rule")).collect();
        assert_eq!(named, ["session_set_permission_mode", "session_permission_rules", "account_rules_set"]);
    }
}
