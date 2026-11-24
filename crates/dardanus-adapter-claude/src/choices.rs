//! A chat's extension choices for Claude Code (W3-02b; docs/design/extensions.md
//! "Per-chat choices"; extensions research §4.1, G7, G14): how the vendor-neutral
//! [`ExtensionChoices`] become keys of the chat's generated `--settings` file (the CLI's
//! flag layer) and the maps a running chat takes live, and which plugins a profile has
//! installed (`claude plugin list --json`).
//!
//! - **Restrictions and selections only.** `enabledPlugins` gets `false` for a plugin the
//!   user turned off and `true` only for an id the CLI itself lists as installed: a `true`
//!   makes the CLI fetch a plugin it does not have (`pages/plugins__loading.md:218`), so
//!   nothing is ever fetched on Dardanus's behalf. `skillOverrides` carries skill states,
//!   `deniedMcpServers` (and, for the project's `.mcp.json` servers,
//!   `disabledMcpjsonServers`) servers off, `disableClaudeAiConnectors` every account
//!   connector off, an `Agent(<name>)` deny rule an agent off, `outputStyle` the style. No
//!   allow rule, no `--mcp-config`, `--plugin-dir` or `--strict-mcp-config`: a managed
//!   value still wins (hard constraint 8).
//! - **The bridge entry** (`dardanus-bridge@inline: true`) stays exactly while the chat's
//!   launch passes `--plugin-dir` (W3-07's ADR 0016, roadmap L20): the caller says so.
//! - **`plugin list --json`** runs with the profile's own environment in the chat's
//!   folder, under the profile's CLI lock. Only the ids, scopes, versions, the enabled flag
//!   and an error count are kept: the plugins' MCP server definitions (which can hold env
//!   and header values), install paths and notes are dropped unread (hard constraint 2).

use std::collections::BTreeSet;
use std::path::Path;

use dardanus_core::extensions::{is_agent_name, is_output_style, is_plugin_id, is_server_name, is_skill_name};
use dardanus_core::{ExtensionChoices, Profile, SkillState};
use serde_json::{Map, Value, json};

use crate::adapter::{AdapterError, ClaudeAdapter};
use crate::auth::AuthError;
use crate::locks::HeldLock;
use crate::plugin::PLUGIN_ID;
use crate::runner::{RunError, RunRequest};
use crate::stream;

/// The settings keys a chat's choices may add (`ALLOWED_SETTINGS_KEYS` lists them too).
pub const CHOICE_SETTINGS_KEYS: &[&str] = &[
    "enabledPlugins",
    "skillOverrides",
    "deniedMcpServers",
    "disabledMcpjsonServers",
    "disableClaudeAiConnectors",
    "outputStyle",
];

/// At most this many plugins are read from `plugin list --json`.
pub const MAX_INSTALLED: usize = 500;

/// The deny rule that turns an agent off for the chat.
pub fn agent_rule(name: &str) -> String {
    format!("Agent({name})")
}

/// Whether `rule` is an agent deny rule a chat's choices can produce.
pub fn is_agent_rule(rule: &str) -> bool {
    rule.strip_prefix("Agent(").and_then(|r| r.strip_suffix(')')).is_some_and(is_agent_name)
}

/// The settings keys of a chat's choices for one launch ([`settings_entries`]).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChoiceSettings {
    /// Top-level keys (only [`CHOICE_SETTINGS_KEYS`]).
    pub keys: Map<String, Value>,
    /// Deny rules for agents turned off (`Agent(<name>)`), added to `permissions.deny`.
    pub agent_rules: Vec<String>,
    /// Plugins turned on whose id the CLI did not list as installed: left out.
    pub skipped: Vec<String>,
}

/// The `enabledPlugins` map of a chat: the bridge entry while the launch passes
/// `--plugin-dir`, `false` for every plugin turned off, `true` only for ids in `installed`
/// (`None`: unknown, so no `true` at all). Returns the map and the ids left out.
pub fn plugin_map(
    choices: &ExtensionChoices,
    bridge: bool,
    installed: Option<&BTreeSet<String>>,
) -> (Map<String, Value>, Vec<String>) {
    let mut map = Map::new();
    let mut skipped = Vec::new();
    if bridge {
        map.insert(PLUGIN_ID.to_string(), Value::Bool(true));
    }
    for (id, on) in &choices.plugins {
        if !is_plugin_id(id) {
            continue;
        }
        if !*on {
            map.insert(id.clone(), Value::Bool(false));
        } else if installed.is_some_and(|set| set.contains(id)) {
            map.insert(id.clone(), Value::Bool(true));
        } else {
            skipped.push(id.clone());
        }
    }
    (map, skipped)
}

/// The `skillOverrides` map of a chat (every state it set).
pub fn skill_map(choices: &ExtensionChoices) -> Map<String, Value> {
    choices
        .skills
        .iter()
        .filter(|(name, _)| is_skill_name(name))
        .map(|(name, state)| (name.clone(), Value::String(state.as_str().to_string())))
        .collect()
}

/// What a launch writes for the chat's choices: see the module docs. `bridge`: the launch
/// passes `--plugin-dir` (the bridge entry); `installed`: the ids `plugin list --json`
/// reported for this launch.
pub fn settings_entries(
    choices: &ExtensionChoices,
    bridge: bool,
    installed: Option<&BTreeSet<String>>,
) -> ChoiceSettings {
    let mut out = ChoiceSettings::default();
    let (plugins, skipped) = plugin_map(choices, bridge, installed);
    out.skipped = skipped;
    if !plugins.is_empty() {
        out.keys.insert("enabledPlugins".into(), Value::Object(plugins));
    }
    let skills = skill_map(choices);
    if !skills.is_empty() {
        out.keys.insert("skillOverrides".into(), Value::Object(skills));
    }
    let servers: Vec<&String> = choices.servers_off.keys().filter(|n| is_server_name(n)).collect();
    if !servers.is_empty() {
        // shape: settings-reference §deniedMcpServers (entries match by `serverName`,
        // `serverCommand` or `serverUrl`); only the name is used.
        let denied: Vec<Value> = servers.iter().map(|n| json!({ "serverName": n })).collect();
        out.keys.insert("deniedMcpServers".into(), Value::Array(denied));
    }
    let project: Vec<Value> = choices
        .servers_off
        .iter()
        .filter(|(n, project)| **project && is_server_name(n))
        .map(|(n, _)| Value::String(n.clone()))
        .collect();
    if !project.is_empty() {
        out.keys.insert("disabledMcpjsonServers".into(), Value::Array(project));
    }
    if choices.connectors_off {
        out.keys.insert("disableClaudeAiConnectors".into(), Value::Bool(true));
    }
    if let Some(style) = choices.output_style.as_deref().filter(|s| is_output_style(s)) {
        out.keys.insert("outputStyle".into(), Value::String(style.to_string()));
    }
    out.agent_rules = choices.agents_off.iter().filter(|n| is_agent_name(n)).map(|n| agent_rule(n)).collect();
    out
}

/// Checks the value of one [`CHOICE_SETTINGS_KEYS`] key in a generated settings file
/// (`check_settings`). Returns the problems.
pub fn check_choice_value(key: &str, value: &Value) -> Vec<String> {
    let mut problems = Vec::new();
    match key {
        "enabledPlugins" => match value.as_object() {
            Some(map) => {
                for (id, on) in map {
                    if id == PLUGIN_ID {
                        if on != &Value::Bool(true) {
                            problems.push(format!("enabledPlugins.{id} must be true"));
                        }
                    } else if !is_plugin_id(id) {
                        problems.push(format!("enabledPlugins has an unexpected id {id}"));
                    } else if !on.is_boolean() {
                        problems.push(format!("enabledPlugins.{id} is not a Boolean"));
                    }
                }
            }
            None => problems.push("enabledPlugins is not an object".into()),
        },
        "skillOverrides" => match value.as_object() {
            Some(map) => {
                for (name, state) in map {
                    if !is_skill_name(name) {
                        problems.push(format!("skillOverrides has an unexpected skill {name}"));
                    }
                    if state.as_str().is_none_or(|s| SkillState::parse(s).is_none()) {
                        problems.push(format!("skillOverrides.{name} is not a skill state"));
                    }
                }
            }
            None => problems.push("skillOverrides is not an object".into()),
        },
        "deniedMcpServers" => match value.as_array() {
            Some(list) => {
                for entry in list {
                    let ok = entry.as_object().is_some_and(|o| {
                        o.len() == 1 && o.get("serverName").and_then(Value::as_str).is_some_and(is_server_name)
                    });
                    if !ok {
                        problems.push(format!("unexpected deniedMcpServers entry {entry}"));
                    }
                }
            }
            None => problems.push("deniedMcpServers is not a list".into()),
        },
        "disabledMcpjsonServers" => match value.as_array() {
            Some(list) => {
                for entry in list {
                    if !entry.as_str().is_some_and(is_server_name) {
                        problems.push(format!("unexpected disabledMcpjsonServers entry {entry}"));
                    }
                }
            }
            None => problems.push("disabledMcpjsonServers is not a list".into()),
        },
        "disableClaudeAiConnectors" => {
            if value != &Value::Bool(true) {
                problems.push("disableClaudeAiConnectors may only be true".into());
            }
        }
        "outputStyle" => {
            if !value.as_str().is_some_and(is_output_style) {
                problems.push("outputStyle is not an output style name".into());
            }
        }
        other => problems.push(format!("{other} is not a choice key")),
    }
    problems
}

/// One plugin `claude plugin list --json` reported, reduced to what Dardanus shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstalledPlugin {
    /// `name@marketplace` (also `@skills-dir` and `@synced`).
    pub id: String,
    /// `user`, `project`, `local`, `managed`, `synced`, …
    pub scope: Option<String>,
    pub version: Option<String>,
    /// Enabled in the merged settings files.
    pub enabled: bool,
    /// How many load errors it has.
    pub errors: usize,
}

impl InstalledPlugin {
    /// The name part of the id (what init's `plugins[].name` is).
    pub fn name(&self) -> &str {
        self.id.split_once('@').map_or(self.id.as_str(), |(n, _)| n)
    }
}

/// The JSON array of a `plugin list --json` output: the whole output, else from the first
/// line that starts with `[` (a CLI may print a notice before it).
fn json_array(stdout: &str) -> Option<Vec<Value>> {
    if let Ok(Value::Array(list)) = serde_json::from_str::<Value>(stdout.trim()) {
        return Some(list);
    }
    let at = stdout.lines().scan(0usize, |pos, line| {
        let start = *pos;
        *pos += line.len() + 1;
        Some((start, line))
    });
    for (start, line) in at {
        if line.trim_start().starts_with('[')
            && let Some(rest) = stdout.get(start..)
            && let Ok(Value::Array(list)) = serde_json::from_str::<Value>(rest.trim())
        {
            return Some(list);
        }
    }
    None
}

fn short(v: Option<&Value>, max: usize) -> Option<String> {
    let s = v?.as_str()?;
    let s = stream::clean_text(stream::truncate(s, max).0);
    (!s.is_empty()).then_some(s)
}

/// Parses `plugin list --json` (pages/plugins__cli-reference.md "JSON output"): one object
/// per install. Entries without a usable id are skipped; at most [`MAX_INSTALLED`].
pub fn parse_plugin_list(stdout: &str) -> Result<Vec<InstalledPlugin>, String> {
    let list = json_array(stdout).ok_or_else(|| "the plugin list is not a JSON array".to_string())?;
    let mut out: Vec<InstalledPlugin> = Vec::new();
    for entry in list.iter().take(MAX_INSTALLED) {
        let Some(id) = entry.get("id").and_then(Value::as_str).filter(|id| is_plugin_id(id)) else { continue };
        if out.iter().any(|p| p.id == id) {
            continue;
        }
        out.push(InstalledPlugin {
            id: id.to_string(),
            scope: short(entry.get("scope"), 16),
            version: short(entry.get("version"), 32),
            enabled: entry.get("enabled").and_then(Value::as_bool).unwrap_or(false),
            errors: entry.get("errors").and_then(Value::as_array).map_or(0, Vec::len),
        });
    }
    Ok(out)
}

/// The ids of a plugin list.
pub fn ids(plugins: &[InstalledPlugin]) -> BTreeSet<String> {
    plugins.iter().map(|p| p.id.clone()).collect()
}

impl ClaudeAdapter {
    /// `claude plugin list --json` with the profile's environment in `cwd`, with the
    /// profile's CLI lock held through `hold` (blocking). A command that outlives the wait is
    /// never killed (it keeps the lock until it exits) and reads as `authStillRunning`.
    pub(crate) fn plugin_list_held(
        &self,
        exe: &Path,
        profile: &Profile,
        cwd: &Path,
        hold: HeldLock,
    ) -> Result<Vec<InstalledPlugin>, AdapterError> {
        let env = self.profile_env(profile)?;
        let request = RunRequest {
            program: exe.to_path_buf(),
            args: vec!["plugin".into(), "list".into(), "--json".into()],
            env: env.pairs().to_vec(),
            cwd: cwd.to_path_buf(),
            timeout: self.config.auth_timeout,
            kill_on_timeout: false,
            hold: Some(hold),
            stdin: None,
        };
        let out = self.runner.run(&request).map_err(|e| match e {
            RunError::Timeout(d) => AdapterError::Auth(AuthError::StillRunning(d)),
            other => AdapterError::Io(other.to_string()),
        })?;
        if out.exit_code != Some(0) {
            tracing::info!(profile = %profile.id, exit_code = ?out.exit_code, "plugin list failed");
            return Err(AdapterError::Io(format!("claude plugin list exited with {:?}", out.exit_code)));
        }
        let plugins = parse_plugin_list(&out.stdout).map_err(AdapterError::Io)?;
        tracing::debug!(profile = %profile.id, plugins = plugins.len(), "plugin list read");
        Ok(plugins)
    }

    /// The plugins the profile has installed, as its CLI lists them in the chat's folder
    /// `cwd` (the folder must be the chat's trusted one; the caller checks): an Extensions
    /// view's read, and a click that turns a plugin on. Waits for the profile's CLI lock.
    pub async fn installed_plugins(
        self: &std::sync::Arc<Self>,
        profile: &Profile,
        cwd: &Path,
    ) -> Result<Vec<InstalledPlugin>, AdapterError> {
        let cli = self.resolve_cli().await?;
        let hold = self.cli_lock(&profile.id).await?;
        let me = std::sync::Arc::clone(self);
        let (profile, cwd, handle) = (profile.clone(), cwd.to_path_buf(), hold.handle());
        let r = tokio::task::spawn_blocking(move || me.plugin_list_held(&cli.exe, &profile, &cwd, handle))
            .await
            .map_err(|e| AdapterError::Io(e.to_string()))?;
        drop(hold);
        r
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use dardanus_core::ExtensionChange;

    use super::*;

    fn choices() -> ExtensionChoices {
        ExtensionChoices::default()
            .with(&ExtensionChange::Plugin { id: "ship@market".into(), on: Some(false) }, false)
            .with(&ExtensionChange::Plugin { id: "lint-kit@market".into(), on: Some(true) }, false)
            .with(&ExtensionChange::Plugin { id: "gone@market".into(), on: Some(true) }, false)
            .with(&ExtensionChange::Skill { name: "triage".into(), state: Some(SkillState::Off) }, false)
            .with(&ExtensionChange::Server { name: "issues".into(), off: true }, true)
            .with(&ExtensionChange::Server { name: "docs".into(), off: true }, false)
            .with(&ExtensionChange::Connectors { off: true }, false)
            .with(&ExtensionChange::Agent { name: "reviewer".into(), off: true }, false)
            .with(&ExtensionChange::OutputStyle { style: Some("Explanatory".into()) }, false)
    }

    /// Never `true` for a plugin the CLI did not list as installed; the bridge entry only
    /// while `--plugin-dir` is passed.
    #[test]
    fn plugins_turn_on_only_when_installed_and_the_bridge_follows_the_plugin_dir() {
        let installed: BTreeSet<String> = ["lint-kit@market".to_string(), "ship@market".to_string()].into();
        let (map, skipped) = plugin_map(&choices(), true, Some(&installed));
        assert_eq!(
            Value::Object(map),
            json!({ "dardanus-bridge@inline": true, "lint-kit@market": true, "ship@market": false })
        );
        assert_eq!(skipped, ["gone@market"], "not installed: left out, never true");
        let (map, skipped) = plugin_map(&choices(), false, None);
        assert_eq!(Value::Object(map), json!({ "ship@market": false }), "no bridge, and no true without a list");
        assert_eq!(skipped, ["gone@market", "lint-kit@market"]);
        let (map, _) = plugin_map(&ExtensionChoices::default(), false, None);
        assert!(map.is_empty());
    }

    #[test]
    fn every_choice_becomes_its_settings_key_and_passes_the_checks() {
        let installed: BTreeSet<String> = ["lint-kit@market".to_string()].into();
        let s = settings_entries(&choices(), true, Some(&installed));
        assert_eq!(
            Value::Object(s.keys.clone()),
            json!({
                "enabledPlugins": { "dardanus-bridge@inline": true, "lint-kit@market": true, "ship@market": false },
                "skillOverrides": { "triage": "off" },
                "deniedMcpServers": [{ "serverName": "docs" }, { "serverName": "issues" }],
                "disabledMcpjsonServers": ["issues"],
                "disableClaudeAiConnectors": true,
                "outputStyle": "Explanatory"
            })
        );
        assert_eq!(s.agent_rules, ["Agent(reviewer)"]);
        assert!(s.agent_rules.iter().all(|r| is_agent_rule(r)));
        assert!(s.keys.keys().all(|k| CHOICE_SETTINGS_KEYS.contains(&k.as_str())));
        for (k, v) in &s.keys {
            assert!(check_choice_value(k, v).is_empty(), "{k}: {:?}", check_choice_value(k, v));
        }
        // Nothing chosen and no bridge: nothing written.
        let empty = settings_entries(&ExtensionChoices::default(), false, None);
        assert!(empty.keys.is_empty() && empty.agent_rules.is_empty());
    }

    #[test]
    fn the_value_checks_refuse_what_a_choice_never_writes() {
        let bad: &[(&str, Value)] = &[
            ("enabledPlugins", json!({ "dardanus-bridge@inline": false })),
            ("enabledPlugins", json!({ "x": true })),
            ("enabledPlugins", json!({ "a@m": "yes" })),
            ("enabledPlugins", json!([])),
            ("skillOverrides", json!({ "a": "hidden" })),
            ("skillOverrides", json!({ "p:a": "off" })),
            ("deniedMcpServers", json!([{ "serverName": "a", "serverCommand": "x" }])),
            ("deniedMcpServers", json!([{ "serverUrl": "https://x" }])),
            ("deniedMcpServers", json!("a")),
            ("disabledMcpjsonServers", json!([1])),
            ("disableClaudeAiConnectors", json!(false)),
            ("outputStyle", json!("a\nb")),
            ("enableAllProjectMcpServers", json!(true)),
        ];
        for (k, v) in bad {
            assert!(!check_choice_value(k, v).is_empty(), "{k} {v}");
        }
        assert!(
            !is_agent_rule("Agent(*)") && !is_agent_rule("Bash(rm *)") && is_agent_rule("Agent(issue-kit:triager)")
        );
    }

    /// The plugin list keeps ids, scopes, versions, the flag and an error count; the
    /// servers' definitions (with their env values) and paths are dropped.
    #[test]
    fn the_plugin_list_keeps_only_what_is_shown() {
        let out = r#"Warning: something first
[
  {"id":"issue-kit@market","version":"1.2.0","scope":"user","enabled":true,"installPath":"C:\\p","mcpServers":{"tracker":{"env":{"TOKEN":"fake-plugin-secret-7f3a"}}}},
  {"id":"lint-kit@market","version":"2.0.1","scope":"user","enabled":false},
  {"id":"broken-kit@market","version":"0.3.0","scope":"project","enabled":true,"errors":["bad"]},
  {"id":"dardanus-bridge@inline","scope":"session","enabled":true},
  {"id":"no id"},
  {"version":"1"}
]"#;
        let list = parse_plugin_list(out).unwrap();
        assert_eq!(
            list.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
            ["issue-kit@market", "lint-kit@market", "broken-kit@market"]
        );
        assert_eq!(list[0].name(), "issue-kit");
        assert!(list[0].enabled && !list[1].enabled);
        assert_eq!((list[2].errors, list[2].scope.as_deref()), (1, Some("project")));
        assert!(!format!("{list:?}").contains("fake-plugin-secret"));
        assert_eq!(ids(&list).len(), 3);
        assert!(parse_plugin_list("[]").unwrap().is_empty());
        assert!(parse_plugin_list("not json").is_err());
    }
}
