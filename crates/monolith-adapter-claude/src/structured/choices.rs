//! A chat's extension choices (docs/design/extensions.md "Per-chat choices"): what the user
//! turned off for this chat, kept in the chat and written into the generated `--settings` file
//! at every launch ([`crate::choices`]).
//!
//! - **MCP servers and plugins** apply at a launch only: a running process keeps them until it
//!   restarts at the user's next message ([`super::restart`]).
//! - **Skills** also go to the running process as part of the click (`apply_flag_settings
//!   {skillOverrides: <full map>}`, from its next turn).
//! - **Policy (C8):** plugins and skills have no choices under `extensionsReadOnly`, the
//!   organization's MCP servers none under `mcpRestricted`. Refused without a write.
//!
//! Every change publishes `extensionChoicesChanged` with the chat's choices after it.
//!
//! [`ChatSession::reload_plugins`] is the click on a failed plugin's Reload.

use monolith_core::extensions::{is_plugin_id, is_server_name, is_skill_name};
use monolith_core::{ExtensionChange, ExtensionChoices};

use super::*;
use crate::choices::skill_map;

/// What a choice did ([`ChatSession::choose`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChoiceResult {
    /// The chat's choices after the change (what its next start writes).
    pub choices: ExtensionChoices,
    /// The process runs without some of the choices: it restarts at the next message.
    pub pending: bool,
}

impl ChatShared {
    /// Refuses a change the managed policy of the chat's latest launch owns (C8).
    fn check_choice_policy(&self, change: &ExtensionChange) -> Result<(), CoreError> {
        let view = lock(&self.policy).clone();
        let has = |e: PolicyEffect| view.as_ref().is_some_and(|v| v.has(e));
        match change {
            ExtensionChange::Plugin { .. } | ExtensionChange::Skill { .. } if has(PolicyEffect::ExtensionsReadOnly) => {
                Err(policy("policyLocked", "your organization manages plugins and skills"))
            }
            ExtensionChange::Server { name, .. } => {
                let source = lock(&self.mapper).mcp_tools().source_of(name).map(str::to_string);
                let locked = match source.as_deref() {
                    Some("managed" | "enterprise") => has(PolicyEffect::McpRestricted),
                    Some("plugin") => has(PolicyEffect::ExtensionsReadOnly),
                    _ => false,
                };
                if locked {
                    return Err(policy("policyLocked", "your organization's policy manages this MCP server"));
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }

    /// The process runs without some of the chat's choices.
    fn choices_pending(&self) -> bool {
        let Some(proc) = self.current().filter(|p| !*p.exited.borrow()) else { return false };
        let wanted = lock(&self.state).extensions.clone();
        wanted != *lock(&proc.choices)
    }

    fn choices_event(&self, change: &ExtensionChange, choices: &ExtensionChoices) -> Event {
        app_event(
            &self.id,
            EventKind::Other("extensionChoicesChanged".into()),
            json!({
                "kind": change.kind(),
                "name": change.name(),
                "off": change.off(),
                "choices": choices,
                "pending": self.choices_pending(),
            }),
        )
    }
}

/// Checks the name of one change (before anything is written).
fn check_change(change: &ExtensionChange) -> Result<(), CoreError> {
    let ok = match change {
        ExtensionChange::Plugin { id, .. } => is_plugin_id(id),
        ExtensionChange::Skill { name, .. } => is_skill_name(name),
        ExtensionChange::Server { name, .. } => is_server_name(name),
    };
    if ok {
        Ok(())
    } else {
        Err(invalid(format!("{} {:?} is not a name Claude Code reported", change.kind(), change.name())))
    }
}

impl ChatSession {
    /// The chat's extension choices (what its next launch writes).
    pub fn extension_choices(&self) -> ExtensionChoices {
        lock(&self.shared.state).extensions.clone()
    }

    /// Whether the running process lacks some of the chat's choices.
    pub fn extension_choices_pending(&self) -> bool {
        self.shared.choices_pending()
    }

    /// One change of the chat's choices, on the user's click (module docs). Refused without a
    /// write: `invalid` (a name), `policyLocked` (C8); a skill the running CLI refuses is
    /// `controlRequestRefused` (the choice is not kept).
    pub async fn choose(&self, by: &UserAction, change: ExtensionChange) -> Result<ChoiceResult, CoreError> {
        check_change(&change)?;
        self.shared.check_choice_policy(&change)?;
        let _one = self.shared.options_lock.lock().await;
        let project = match &change {
            ExtensionChange::Server { name, .. } => {
                lock(&self.shared.mapper).mcp_tools().source_of(name) == Some("project")
            }
            _ => false,
        };
        let before = lock(&self.shared.state).extensions.clone();
        let next = before.with(&change, project);
        next.validate().map_err(invalid)?;
        let proc = self.ready_proc();
        tracing::info!(session = %self.id, by = by.command(), kind = change.kind(), off = change.off(), running = proc.is_some(), "extension choice");
        if let (ExtensionChange::Skill { .. }, Some(p)) = (&change, proc) {
            let request = UserRequest::ApplyFlagSettings(FlagSettings::skills(skill_map(&next)));
            match self.shared.client(&p).user(by, request, self.shared.options.chat_control_timeout).await {
                Ok(_) => lock(&p.choices).skills_off = next.skills_off.clone(),
                Err(ControlError::NoResponse | ControlError::Ended) => {}
                Err(e) => return Err(self.refusal(ControlSubtype::ApplyFlagSettings, e)),
            }
        }
        lock(&self.shared.state).extensions = next.clone();
        let pending = self.shared.choices_pending();
        self.shared.publish(vec![self.shared.choices_event(&change, &next)]);
        Ok(ChoiceResult { choices: next, pending })
    }

    /// Loads the chat's plugins again (`reload_plugins`), on the user's click (a failed plugin's
    /// Reload); then one `mcp_status` as part of the same click. Refused without a write while
    /// no process runs (`notRunning`); a CLI error reply is `controlRequestRefused`.
    pub async fn reload_plugins(&self, by: &UserAction) -> Result<(), CoreError> {
        let proc = self.shared.live_proc()?;
        let timeout = self.shared.options.chat_control_timeout;
        let client = self.shared.client(&proc);
        tracing::info!(session = %self.id, by = by.command(), "plugins reload");
        let request = UserRequest::ReloadPlugins { refuse_if_busy: true };
        let reply =
            client.user(by, request, timeout).await.map_err(|e| self.refusal(ControlSubtype::ReloadPlugins, e))?;
        let mut out = Vec::new();
        let commands = stream::commands(reply.get("commands"));
        if !commands.is_empty() {
            out.push(app_event(&self.id, EventKind::Other("commandsChanged".into()), json!({ "commands": commands })));
        }
        let mut payload = json!({ "errorCount": reply.get("error_count").and_then(Value::as_u64).unwrap_or(0) });
        if reply.get("plugins").is_some_and(Value::is_array) {
            payload["loadedPlugins"] = Value::Array(stream::extensions::loaded_plugins(reply.get("plugins")));
        }
        out.push(app_event(&self.id, EventKind::Other("pluginsReloaded".into()), payload));
        self.shared.publish(out);
        self.status_after(by, &proc).await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn a_change_with_a_name_the_cli_never_reports_is_refused() {
        let plugin = |id: &str| check_change(&ExtensionChange::Plugin { id: id.into(), off: true });
        assert!(plugin("ship@market").is_ok());
        assert!(plugin("monolith-bridge@inline").is_err());
        let skill = |name: &str| check_change(&ExtensionChange::Skill { name: name.into(), off: true });
        assert!(skill("triage").is_ok());
        assert!(skill("issue-kit:triage").is_err());
        let server = |name: &str| check_change(&ExtensionChange::Server { name: name.into(), off: true });
        assert!(server("claude.ai Calendar").is_ok());
        assert!(server("--x").is_err());
    }
}
