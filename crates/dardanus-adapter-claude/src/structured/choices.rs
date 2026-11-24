//! A chat's extension choices (W3-02b; docs/design/extensions.md "Per-chat choices"): what
//! the user turned off or on for this chat, kept in the chat and written into the
//! generated `--settings` file at every launch ([`crate::choices`]), and applied to the
//! running process where the CLI documents it, always as part of the user's click:
//!
//! - **Plugins:** `apply_flag_settings {enabledPlugins: <full map>}`, then
//!   `reload_plugins {hold_on_cache_impact: true}`. A reload the CLI holds (it would
//!   re-read the conversation without its prompt cache) is not applied: the user picks
//!   "Apply now" (a second click: [`ChatSession::reload_extensions`] without the hold) or
//!   "At the next start". A plugin turned on is sent `true` only when `plugin list --json`
//!   lists it as installed right then.
//! - **Skills:** `apply_flag_settings {skillOverrides: <full map>}`, from the next turn.
//! - **MCP servers:** off for this chat at the next start (`deniedMcpServers`, and
//!   `disabledMcpjsonServers` for the project's `.mcp.json` servers). While
//!   [`MCP_TOGGLE_LIVE`] is on, the same click also turns the server off or on in the
//!   running CLI (`mcp_toggle`, W3-02a).
//! - **Account connectors, agents, the output style:** at the next start only (`permissions`
//!   is never sent live: it would replace the generated deny rules). "Apply now" restarts
//!   the chat on a click ([`ChatSession::restart_for_choices`], the transparent resume),
//!   and says that approvals given in this chat will be asked again (L21).
//! - **Policy (C8):** plugins and skills have no choices under `extensionsReadOnly`, the
//!   organization's MCP servers none under `mcpRestricted`, agents none under
//!   `noRememberRules` (the CLI ignores settings rules there). Refused without a write.
//!
//! Every change publishes `extensionChoicesChanged` with the chat's choices after it.

use dardanus_core::extensions::{is_agent_name, is_output_style, is_plugin_id, is_server_name, is_skill_name};
use dardanus_core::{ExtensionChange, ExtensionChoices};

use super::*;
use crate::choices::{plugin_map, skill_map};

/// Whether turning an MCP server off or on for a chat also sends `mcp_toggle` to its running
/// CLI (W3-02a's live route). V2 (W3-09, extensions research §8 item 3) checks whether
/// `mcp_toggle` writes `.claude.json`; if it does, this goes `false` and the switch only
/// records the chat's choice for the next start (`deniedMcpServers`), with "Apply now"
/// restarting the chat. The UI's `MCP_TOGGLE_LIVE` (`lib/extensions/model.ts`) mirrors it.
pub const MCP_TOGGLE_LIVE: bool = true;

/// The sentence every restart by Dardanus carries (L21).
const APPROVALS_ASKED_AGAIN: &str = "Approvals you gave in this chat will be asked again.";

/// At most this many server names of a held reload's cache impact are kept.
const MAX_IMPACT_NAMES: usize = 50;

/// Where a choice took effect.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChoiceApplied {
    /// The running process took it.
    Now,
    /// It applies when the chat's process starts next (or now, through "Apply now").
    NextStart,
    /// A plugin reload the CLI held: "Apply now" (the reload without the hold) or "At the
    /// next start" is the user's pick.
    Held,
}

impl ChoiceApplied {
    pub fn as_str(self) -> &'static str {
        match self {
            ChoiceApplied::Now => "now",
            ChoiceApplied::NextStart => "nextStart",
            ChoiceApplied::Held => "held",
        }
    }
}

/// What a held plugin reload would change (`cache_impact`): the plugin MCP servers it would
/// register or drop (plugin-authored names, checked), and the LSP tool change.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CacheImpact {
    pub servers_added: Vec<String>,
    pub servers_removed: Vec<String>,
    /// `adds`, `may-add`, `removes`, `may-remove`, or `None`.
    pub lsp_tool_change: Option<String>,
}

/// The answer to a `reload_plugins` request.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PluginReload {
    pub held: bool,
    pub cache_impact: Option<CacheImpact>,
    /// The CLI's count of plugin load errors.
    pub error_count: u64,
}

fn names(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|n| is_server_name(n))
        .take(MAX_IMPACT_NAMES)
        .map(str::to_string)
        .collect()
}

/// Reads a `reload_plugins` answer (`SDKControlReloadPluginsResponse`): `held`,
/// `cache_impact` (only with `held`), `error_count`. Everything else is left to the init
/// that follows.
pub fn plugin_reload(reply: &Value) -> PluginReload {
    let held = reply.get("held").and_then(Value::as_bool) == Some(true);
    let cache_impact = held.then(|| {
        let ci = reply.get("cache_impact");
        let lsp = ci
            .and_then(|c| c.get("lsp_tool_change"))
            .and_then(Value::as_str)
            .filter(|s| matches!(*s, "adds" | "may-add" | "removes" | "may-remove"))
            .map(str::to_string);
        CacheImpact {
            servers_added: names(ci.and_then(|c| c.get("mcp_servers_added"))),
            servers_removed: names(ci.and_then(|c| c.get("mcp_servers_removed"))),
            lsp_tool_change: lsp,
        }
    });
    PluginReload { held, cache_impact, error_count: reply.get("error_count").and_then(Value::as_u64).unwrap_or(0) }
}

impl CacheImpact {
    fn json(&self) -> Value {
        json!({
            "serversAdded": self.servers_added,
            "serversRemoved": self.servers_removed,
            "lspToolChange": self.lsp_tool_change,
        })
    }
}

/// What a choice did ([`ChatSession::choose`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChoiceResult {
    pub applied: ChoiceApplied,
    /// The chat's choices after the change (what its next start writes).
    pub choices: ExtensionChoices,
    /// The process runs without some of the choices: "Apply now" restarts it.
    pub pending: bool,
    /// A held plugin reload's impact.
    pub cache_impact: Option<CacheImpact>,
    /// Plugins turned on that the CLI does not list as installed: not sent.
    pub skipped: Vec<String>,
    /// An MCP switch's live toggle: the open view's next read ([`McpViewRead`]).
    pub mcp: Option<McpViewRead>,
}

/// What [`ChatSession::reload_extensions`] reloads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReloadKind {
    Plugins,
    Skills,
    OutputStyles,
}

impl ReloadKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ReloadKind::Plugins => "plugins",
            ReloadKind::Skills => "skills",
            ReloadKind::OutputStyles => "outputStyles",
        }
    }
}

/// The parts of the choices that only a launch applies (agents, the output style, the
/// account connectors and, without [`MCP_TOGGLE_LIVE`], the MCP servers), and the plugin
/// and skill maps a process may not have taken.
fn differs(a: &ExtensionChoices, b: &ExtensionChoices) -> bool {
    a != b
}

impl ChatShared {
    /// The chat's folder (the project, or its worktree): where `plugin list --json` runs.
    fn chat_folder(&self) -> Result<PathBuf, CoreError> {
        let start = lock(&self.state).start.clone();
        let folder =
            start.worktree.as_ref().map_or_else(|| start.project.path.clone(), dardanus_core::Worktree::chat_dir);
        crate::adapter::normalize_cwd(&folder).map_err(AdapterError::into_core)
    }

    /// The installed plugin ids, when the choices turn one on; `None` without (or when the
    /// list failed: then nothing is turned on).
    async fn installed_for(
        &self,
        choices: &ExtensionChoices,
    ) -> Result<Option<std::collections::BTreeSet<String>>, CoreError> {
        if !choices.plugins.values().any(|on| *on) {
            return Ok(None);
        }
        let profile = lock(&self.state).start.profile.clone();
        let folder = self.chat_folder()?;
        match self.adapter.installed_plugins(&profile, &folder).await {
            Ok(list) => Ok(Some(crate::choices::ids(&list))),
            Err(e @ AdapterError::Auth(_)) => Err(e.into_core()),
            Err(e) => {
                tracing::info!(session = %self.id, error = %e, "the plugin list failed; plugins turned on are left out");
                Ok(None)
            }
        }
    }

    /// Refuses a change the managed policy of the chat's latest launch owns (C8).
    fn check_choice_policy(&self, change: &ExtensionChange) -> Result<(), CoreError> {
        let view = lock(&self.policy).clone();
        let has = |e: PolicyEffect| view.as_ref().is_some_and(|v| v.has(e));
        match change {
            ExtensionChange::Plugin { .. } | ExtensionChange::Skill { .. } if has(PolicyEffect::ExtensionsReadOnly) => {
                Err(policy("policyLocked", "your organization manages plugins and skills"))
            }
            ExtensionChange::Agent { .. } if has(PolicyEffect::NoRememberRules) => Err(policy(
                "policyLocked",
                "your organization's policy applies only its own permission rules, so an agent cannot be turned off for one chat",
            )),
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
        differs(&wanted, &lock(&proc.choices))
    }

    fn choices_event(&self, change: &ExtensionChange, applied: ChoiceApplied, choices: &ExtensionChoices) -> Event {
        app_event(
            &self.id,
            EventKind::Other("extensionChoicesChanged".into()),
            json!({
                "kind": change.kind(),
                "name": change.name(),
                "applied": applied.as_str(),
                "choices": choices,
                "pending": self.choices_pending(),
            }),
        )
    }

    /// An applied plugin reload: the process has the plugin choices now, and the `/` menu
    /// gets the reply's commands.
    fn reload_applied(&self, proc: &Proc, reply: &Value, choices: &ExtensionChoices) {
        lock(&proc.choices).plugins = choices.plugins.clone();
        let commands = stream::commands(reply.get("commands"));
        if !commands.is_empty() {
            self.publish(vec![app_event(
                &self.id,
                EventKind::Other("commandsChanged".into()),
                json!({ "commands": commands }),
            )]);
        }
    }
}

/// Checks the names of one change (before anything is written).
fn check_change(change: &ExtensionChange) -> Result<(), CoreError> {
    let ok = match change {
        ExtensionChange::Plugin { id, .. } => is_plugin_id(id),
        ExtensionChange::Skill { name, .. } => is_skill_name(name),
        ExtensionChange::Server { name, .. } => is_server_name(name),
        ExtensionChange::Agent { name, .. } => is_agent_name(name),
        ExtensionChange::OutputStyle { style } => style.as_deref().is_none_or(is_output_style),
        ExtensionChange::Connectors { .. } => true,
    };
    if ok {
        Ok(())
    } else {
        Err(invalid(format!("{} {:?} is not a name Claude Code reported", change.kind(), change.name())))
    }
}

impl ChatSession {
    /// An applied plugin reload adds or drops plugin MCP servers: one `mcp_status` as part of
    /// the same click (D1: like Turn off or Reconnect), and an open view's schedule starts over.
    async fn status_after_reload(&self, by: &UserAction, proc: &Arc<Proc>) {
        lock(&proc.mcp_watch).open(now());
        let timeout = self.shared.options.chat_control_timeout;
        match self.shared.client(proc).read(ReadGrant::from(by), ReadRequest::McpStatus, timeout).await {
            Ok(reply) => self.shared.mcp_answered(proc, &reply, "action"),
            Err(ControlError::NotOffered(_)) => {}
            Err(e) => {
                let e = self.refusal(ControlSubtype::McpStatus, e);
                tracing::debug!(session = %self.id, error = %e, "mcp status after the plugin reload failed");
            }
        }
    }

    /// The chat's extension choices (what its next launch writes).
    pub fn extension_choices(&self) -> ExtensionChoices {
        lock(&self.shared.state).extensions.clone()
    }

    /// Whether the running process lacks some of the chat's choices ("Apply now" restarts it).
    pub fn extension_choices_pending(&self) -> bool {
        self.shared.choices_pending()
    }

    /// One change of the chat's choices, on the user's click (module docs). The chat keeps
    /// it for its next launches; the documented kinds go to the running process as part of
    /// the click. Refused without a write: `invalid` (a name), `policyLocked` (C8),
    /// `unknownServer`; a CLI error reply is `controlRequestRefused` (the choice is not
    /// kept).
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
        let timeout = self.shared.options.chat_control_timeout;
        let mut result = ChoiceResult {
            applied: ChoiceApplied::NextStart,
            choices: next.clone(),
            pending: false,
            cache_impact: None,
            skipped: Vec::new(),
            mcp: None,
        };
        tracing::info!(session = %self.id, by = by.command(), kind = change.kind(), running = proc.is_some(), "extension choice");
        match (&change, proc) {
            (ExtensionChange::Plugin { .. }, Some(p)) => {
                let installed = self.shared.installed_for(&next).await?;
                let (map, skipped) = plugin_map(&next, p.hook_route, installed.as_ref());
                result.skipped = skipped;
                let client = self.shared.client(&p);
                let r = client.user(by, UserRequest::ApplyFlagSettings(FlagSettings::plugins(map)), timeout).await;
                match r {
                    Ok(_) => {
                        let reload = UserRequest::ReloadPlugins { hold_on_cache_impact: true, refuse_if_busy: true };
                        match client.user(by, reload, timeout).await {
                            Ok(reply) => {
                                let r = plugin_reload(&reply);
                                if r.held {
                                    result.applied = ChoiceApplied::Held;
                                    result.cache_impact = r.cache_impact;
                                } else {
                                    self.shared.reload_applied(&p, &reply, &next);
                                    self.status_after_reload(by, &p).await;
                                    result.applied = ChoiceApplied::Now;
                                }
                            }
                            // The flag layer has the map; the reload did not happen (a turn
                            // runs, or no answer): it applies at the next start.
                            Err(e) => {
                                tracing::info!(session = %self.id, error = %e, "the plugin reload did not happen");
                            }
                        }
                    }
                    Err(ControlError::NoResponse | ControlError::Ended) => {}
                    Err(e) => return Err(self.refusal(ControlSubtype::ApplyFlagSettings, e)),
                }
            }
            (ExtensionChange::Skill { .. }, Some(p)) => {
                let request = UserRequest::ApplyFlagSettings(FlagSettings::skills(skill_map(&next)));
                match self.shared.client(&p).user(by, request, timeout).await {
                    Ok(_) => {
                        lock(&p.choices).skills = next.skills.clone();
                        result.applied = ChoiceApplied::Now;
                    }
                    Err(ControlError::NoResponse | ControlError::Ended) => {}
                    Err(e) => return Err(self.refusal(ControlSubtype::ApplyFlagSettings, e)),
                }
            }
            (ExtensionChange::Server { name, off }, Some(p))
                if MCP_TOGGLE_LIVE && lock(&self.shared.mapper).mcp_tools().knows(name) =>
            {
                // W3-02a's live route, kept behind its switch; the same click.
                let read = self.mcp_toggle(by, name, !off).await?;
                lock(&p.choices).servers_off = next.servers_off.clone();
                result.mcp = Some(read);
                result.applied = ChoiceApplied::Now;
            }
            _ => {}
        }
        lock(&self.shared.state).extensions = next.clone();
        result.pending = self.shared.choices_pending();
        let event = self.shared.choices_event(&change, result.applied, &next);
        let mut out = vec![event];
        if !result.skipped.is_empty() {
            out.push(warning(
                &self.id,
                "pluginChoiceSkipped",
                "A plugin you turned on for this chat is not installed in this account, so it stays off.",
            ));
        }
        self.shared.publish(out);
        Ok(result)
    }

    /// Reloads plugins, skills or output styles on the user's click (Reload, or "Apply now"
    /// in the held-reload dialog: plugins with `hold: false`). Refused without a write while
    /// no process runs (`notRunning`). Returns the plugin reload's answer (plugins only).
    pub async fn reload_extensions(
        &self,
        by: &UserAction,
        kind: ReloadKind,
        hold: bool,
    ) -> Result<Option<PluginReload>, CoreError> {
        let proc = self.shared.live_proc()?;
        let timeout = self.shared.options.chat_control_timeout;
        let client = self.shared.client(&proc);
        tracing::info!(session = %self.id, by = by.command(), kind = kind.as_str(), hold, "extensions reload");
        let request = match kind {
            ReloadKind::Plugins => UserRequest::ReloadPlugins { hold_on_cache_impact: hold, refuse_if_busy: true },
            ReloadKind::Skills => UserRequest::ReloadSkills,
            ReloadKind::OutputStyles => UserRequest::ReloadOutputStyles,
        };
        let subtype = request.subtype();
        let reply = client.user(by, request, timeout).await.map_err(|e| self.refusal(subtype, e))?;
        let mut payload = json!({ "what": kind.as_str() });
        let mut out = Vec::new();
        let mut servers_changed = false;
        let answer = match kind {
            ReloadKind::Plugins => {
                let r = plugin_reload(&reply);
                payload["held"] = Value::Bool(r.held);
                payload["errorCount"] = json!(r.error_count);
                if let Some(ci) = &r.cache_impact {
                    payload["cacheImpact"] = ci.json();
                }
                if !r.held {
                    let choices = lock(&self.shared.state).extensions.clone();
                    self.shared.reload_applied(&proc, &reply, &choices);
                    servers_changed = true;
                }
                Some(r)
            }
            ReloadKind::Skills => {
                // shape: undocumented; read as the `initialize` commands.
                let commands = stream::commands(reply.get("commands"));
                if !commands.is_empty() {
                    out.push(app_event(
                        &self.id,
                        EventKind::Other("commandsChanged".into()),
                        json!({ "commands": commands }),
                    ));
                }
                None
            }
            ReloadKind::OutputStyles => {
                // shape: undocumented; read as the `initialize` fields.
                let catalog = stream::extensions::catalog(&reply);
                payload["outputStyle"] = catalog.get("outputStyle").cloned().unwrap_or(Value::Null);
                payload["availableOutputStyles"] = catalog.get("availableOutputStyles").cloned().unwrap_or(json!([]));
                None
            }
        };
        out.push(app_event(&self.id, EventKind::Other("extensionsReloaded".into()), payload));
        self.shared.publish(out);
        if servers_changed {
            self.status_after_reload(by, &proc).await;
        }
        Ok(answer)
    }

    /// "Apply now" for choices only a launch applies (the user's click in the restart
    /// dialog, which says approvals given in this chat will be asked again): the process
    /// ends (stdin closes, an end of input; the job ends it after the grace) and a new one
    /// starts at once, resuming the conversation with the chat's choices. Refused without a
    /// write while the chat is busy (`chatBusy`: a turn, a card, background work) or not
    /// running (`notRunning`).
    pub async fn restart_for_choices(&self, by: &UserAction) -> Result<(), CoreError> {
        let _one = self.shared.launch_lock.lock().await;
        let proc = self.shared.live_proc()?;
        {
            let st = lock(&self.shared.state);
            let facts = self.shared.close_facts(&st, &proc);
            if !facts.may_close() {
                return Err(policy(
                    "chatBusy",
                    "this chat is working; restart it when it is idle, or let the choices apply at its next start",
                ));
            }
        }
        tracing::info!(session = %self.id, by = by.command(), "restarting the chat for its extension choices");
        proc.stop_requested.store(true, Ordering::Release);
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Notification,
            json!({
                "message": format!("Restarting this chat to apply your extension choices. {APPROVALS_ASKED_AGAIN}"),
                "level": "notice",
                "source": "dardanus",
                "code": "extensionsRestart",
            }),
        )]);
        drop(lock(&proc.stdin).take());
        if !self.wait_stopped(self.shared.options.stop_grace).await {
            proc.child.terminate();
            let _ = self.wait_stopped(Duration::from_secs(5)).await;
        }
        self.shared.ensure_running().await.map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn a_held_reload_names_what_it_would_change() {
        let reply = json!({
            "commands": [], "agents": [], "plugins": [], "mcpServers": [], "error_count": 1,
            "held": true,
            "cache_impact": {
                "mcp_servers_added": ["plugin:lint-kit:rules"],
                "mcp_servers_removed": ["plugin:issue-kit:tracker", "bad\"name"],
                "lsp_tool_change": "may-add"
            }
        });
        let r = plugin_reload(&reply);
        assert!(r.held);
        assert_eq!(r.error_count, 1);
        let ci = r.cache_impact.unwrap();
        assert_eq!(ci.servers_added, ["plugin:lint-kit:rules"]);
        assert_eq!(ci.servers_removed, ["plugin:issue-kit:tracker"], "a name a server could not have is dropped");
        assert_eq!(ci.lsp_tool_change.as_deref(), Some("may-add"));
        let applied = plugin_reload(&json!({ "held": false, "cache_impact": { "mcp_servers_added": ["x"] } }));
        assert!(!applied.held && applied.cache_impact.is_none(), "cache_impact only with held");
        assert_eq!(plugin_reload(&json!({})), PluginReload::default());
        assert_eq!(ChoiceApplied::Held.as_str(), "held");
        const { assert!(MCP_TOGGLE_LIVE) };
    }

    #[test]
    fn a_change_with_a_name_the_cli_never_reports_is_refused() {
        assert!(check_change(&ExtensionChange::Plugin { id: "ship@market".into(), on: Some(false) }).is_ok());
        assert!(
            check_change(&ExtensionChange::Plugin { id: "dardanus-bridge@inline".into(), on: Some(false) }).is_err()
        );
        assert!(check_change(&ExtensionChange::Skill { name: "issue-kit:triage".into(), state: None }).is_err());
        assert!(check_change(&ExtensionChange::Agent { name: "x)".into(), off: true }).is_err());
        assert!(check_change(&ExtensionChange::OutputStyle { style: None }).is_ok());
        assert!(check_change(&ExtensionChange::OutputStyle { style: Some("a\"b".into()) }).is_err());
        assert!(check_change(&ExtensionChange::Server { name: "--x".into(), off: true }).is_err());
    }
}
