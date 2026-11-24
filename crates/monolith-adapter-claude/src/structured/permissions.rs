//! The Permissions view's read (W3-07; docs/design/permissions.md; decision D1 (a), ADR
//! 0009): the rules the chat's CLI applies, as `list_permission_rules` reports them.
//!
//! Read-only (roadmap L2): Monolith never writes a permission rule. A rule reaches a
//! settings file only through the user's answer on a card, which the CLI saves itself; no
//! typed request here or in [`super::control`] carries rules (`FlagSettings` refuses
//! `permissions`, and `update_settings` has no variant).
//!
//! The view (the panel's Permissions tab, Settings › Permissions) asks when it opens, and
//! again only on its Refresh click; never from a timer, a hidden chat or the stdout reader.
//! The subtype's 1 s floor ([`ControlSubtype::min_interval`]) bounds a view that asks too
//! often: such a call writes nothing.

use monolith_core::PermissionRules;

use super::*;

impl ChatSession {
    /// The read of a Permissions view the user opened and that is on screen: one
    /// `list_permission_rules` with the view's grant. `Ok(None)` while no process is ready
    /// (nothing is written). Refused without a write: `tooSoon` (the floor),
    /// `controlRequestRefused` (a CLI that does not offer it); after a write:
    /// `controlRequestRefused` (the CLI's error reply), `controlFailed` (no answer).
    pub async fn permission_rules(&self, by: &ViewOpen) -> Result<Option<PermissionRules>, CoreError> {
        let Some(proc) = self.ready_proc() else { return Ok(None) };
        let timeout = self.shared.options.chat_control_timeout;
        let read = self.shared.client(&proc).read(ReadGrant::from(by), ReadRequest::ListPermissionRules, timeout).await;
        match read {
            Ok(reply) => {
                let rules = stream::permissions::rules(&reply, now());
                // Counts only: rules and folders may name paths.
                tracing::debug!(
                    session = %self.id,
                    view = by.view(),
                    rules = rules.rules.len(),
                    folders = rules.workspace_directories.len(),
                    errors = rules.errors.len(),
                    managed_only = rules.managed_only,
                    withheld = rules.withheld,
                    "permission rules"
                );
                Ok(Some(rules))
            }
            Err(ControlError::TooSoon) => Err(policy("tooSoon", "the rules were read less than a second ago")),
            Err(e) => Err(self.refusal(ControlSubtype::ListPermissionRules, e)),
        }
    }
}
