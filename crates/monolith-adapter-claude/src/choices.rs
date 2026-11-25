//! A chat's extension choices for Claude Code (docs/design/extensions.md "Per-chat choices"):
//! how the vendor-neutral [`ExtensionChoices`] become keys of the chat's generated
//! `--settings` file (the CLI's flag layer) and the map a running chat takes live.
//!
//! - **Restrictions only.** `enabledPlugins` gets `false` for a plugin the user turned off and
//!   never `true` for one (a `true` makes the CLI fetch a plugin it does not have,
//!   `pages/plugins__loading.md:218`), so nothing is ever fetched on Monolith's behalf.
//!   `skillOverrides` carries skills off, `deniedMcpServers` (and, for the project's
//!   `.mcp.json` servers, `disabledMcpjsonServers`) servers off. No allow rule, no
//!   `--mcp-config`, `--plugin-dir` or `--strict-mcp-config`: a managed value still wins (hard
//!   constraint 8).
//! - **The bridge entry** (`monolith-bridge@inline: true`) stays exactly while the chat's
//!   launch passes `--plugin-dir` (W3-07's ADR 0016, roadmap L20): the caller says so.

use monolith_core::ExtensionChoices;
use monolith_core::extensions::{is_plugin_id, is_server_name, is_skill_name};
use serde_json::{Map, Value, json};

use crate::plugin::PLUGIN_ID;

/// The settings keys a chat's choices may add (`ALLOWED_SETTINGS_KEYS` lists them too).
pub const CHOICE_SETTINGS_KEYS: &[&str] =
    &["enabledPlugins", "skillOverrides", "deniedMcpServers", "disabledMcpjsonServers"];

/// The `skillOverrides` state of a skill that is off.
const SKILL_OFF: &str = "off";

/// The `enabledPlugins` map of a chat: the bridge entry while the launch passes
/// `--plugin-dir`, `false` for every plugin turned off.
fn plugin_map(choices: &ExtensionChoices, bridge: bool) -> Map<String, Value> {
    let bridge = bridge.then(|| (PLUGIN_ID.to_string(), Value::Bool(true)));
    let off = choices.plugins_off.iter().filter(|id| is_plugin_id(id)).map(|id| (id.clone(), Value::Bool(false)));
    bridge.into_iter().chain(off).collect()
}

/// The `skillOverrides` map of a chat (every skill it turned off).
pub fn skill_map(choices: &ExtensionChoices) -> Map<String, Value> {
    choices
        .skills_off
        .iter()
        .filter(|name| is_skill_name(name))
        .map(|name| (name.clone(), Value::String(SKILL_OFF.to_string())))
        .collect()
}

/// What a launch writes for the chat's choices: see the module docs. `bridge`: the launch
/// passes `--plugin-dir` (the bridge entry).
pub fn settings_entries(choices: &ExtensionChoices, bridge: bool) -> Map<String, Value> {
    let mut out = Map::new();
    let plugins = plugin_map(choices, bridge);
    if !plugins.is_empty() {
        out.insert("enabledPlugins".into(), Value::Object(plugins));
    }
    let skills = skill_map(choices);
    if !skills.is_empty() {
        out.insert("skillOverrides".into(), Value::Object(skills));
    }
    let servers: Vec<(&String, &bool)> = choices.servers_off.iter().filter(|(n, _)| is_server_name(n)).collect();
    if !servers.is_empty() {
        // shape: settings-reference §deniedMcpServers (entries match by `serverName`,
        // `serverCommand` or `serverUrl`); only the name is used.
        let denied: Vec<Value> = servers.iter().map(|(n, _)| json!({ "serverName": n })).collect();
        out.insert("deniedMcpServers".into(), Value::Array(denied));
    }
    let project: Vec<Value> =
        servers.iter().filter(|(_, project)| **project).map(|(n, _)| Value::String((*n).clone())).collect();
    if !project.is_empty() {
        out.insert("disabledMcpjsonServers".into(), Value::Array(project));
    }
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
                    } else if on != &Value::Bool(false) {
                        problems.push(format!("enabledPlugins.{id} may only be false"));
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
                    if state.as_str() != Some(SKILL_OFF) {
                        problems.push(format!("skillOverrides.{name} may only be \"{SKILL_OFF}\""));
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
        other => problems.push(format!("{other} is not a choice key")),
    }
    problems
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::ExtensionChange;

    use super::*;

    fn choices() -> ExtensionChoices {
        ExtensionChoices::default()
            .with(&ExtensionChange::Plugin { id: "ship@market".into(), off: true }, false)
            .with(&ExtensionChange::Skill { name: "triage".into(), off: true }, false)
            .with(&ExtensionChange::Server { name: "issues".into(), off: true }, true)
            .with(&ExtensionChange::Server { name: "docs".into(), off: true }, false)
    }

    /// Never `true` for a plugin; the bridge entry only while `--plugin-dir` is passed.
    #[test]
    fn plugins_are_only_turned_off_and_the_bridge_follows_the_plugin_dir() {
        let with = plugin_map(&choices(), true);
        assert_eq!(Value::Object(with), json!({ "monolith-bridge@inline": true, "ship@market": false }));
        assert_eq!(Value::Object(plugin_map(&choices(), false)), json!({ "ship@market": false }));
        assert!(plugin_map(&ExtensionChoices::default(), false).is_empty());
        let mut odd = choices();
        odd.plugins_off.insert("monolith-bridge@inline".into());
        assert_eq!(plugin_map(&odd, true)["monolith-bridge@inline"], true, "the bridge is nobody's choice");
    }

    #[test]
    fn every_choice_becomes_its_settings_key_and_passes_the_checks() {
        let keys = settings_entries(&choices(), true);
        assert_eq!(
            Value::Object(keys.clone()),
            json!({
                "enabledPlugins": { "monolith-bridge@inline": true, "ship@market": false },
                "skillOverrides": { "triage": "off" },
                "deniedMcpServers": [{ "serverName": "docs" }, { "serverName": "issues" }],
                "disabledMcpjsonServers": ["issues"]
            })
        );
        assert!(keys.keys().all(|k| CHOICE_SETTINGS_KEYS.contains(&k.as_str())));
        for (k, v) in &keys {
            assert!(check_choice_value(k, v).is_empty(), "{k}: {:?}", check_choice_value(k, v));
        }
        // Nothing chosen and no bridge: nothing written.
        assert!(settings_entries(&ExtensionChoices::default(), false).is_empty());
    }

    #[test]
    fn the_value_checks_refuse_what_a_choice_never_writes() {
        let bad: &[(&str, Value)] = &[
            ("enabledPlugins", json!({ "monolith-bridge@inline": false })),
            ("enabledPlugins", json!({ "x": false })),
            ("enabledPlugins", json!({ "a@m": true })),
            ("enabledPlugins", json!({ "a@m": "no" })),
            ("enabledPlugins", json!([])),
            ("skillOverrides", json!({ "a": "on" })),
            ("skillOverrides", json!({ "a": "name-only" })),
            ("skillOverrides", json!({ "p:a": "off" })),
            ("deniedMcpServers", json!([{ "serverName": "a", "serverCommand": "x" }])),
            ("deniedMcpServers", json!([{ "serverUrl": "https://x" }])),
            ("deniedMcpServers", json!("a")),
            ("disabledMcpjsonServers", json!([1])),
            ("disableClaudeAiConnectors", json!(true)),
            ("outputStyle", json!("Terse")),
            ("enableAllProjectMcpServers", json!(true)),
        ];
        for (k, v) in bad {
            assert!(!check_choice_value(k, v).is_empty(), "{k} {v}");
        }
    }
}
