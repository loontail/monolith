//! Per-chat extension choices (W3-02b): what the `--settings` file says about plugins
//! (`enabledPlugins`), skills (`skillOverrides`), the output style (`outputStyle`), MCP
//! servers (`deniedMcpServers`, `disabledMcpjsonServers`, `disableClaudeAiConnectors`)
//! and agents (`permissions.deny` entries `Agent(<name>)`); the flag layer's
//! `enabledPlugins` and `skillOverrides` (`apply_flag_settings`, `control.rs`); and the
//! control requests `reload_plugins`, `reload_skills` and `reload_output_styles`.
//!
//! - **Plugins.** The installed set is `crate::plugins` (`FAKE_CLAUDE_EXTENSIONS=rich`:
//!   issue-kit, ship, lint-kit, broken-kit; plain: none) plus every `--plugin-dir` plugin
//!   as `<name>@inline` (always loaded; its `enabledPlugins` entry is accepted silently).
//!   An install loads when its entry is `true` or, without an entry, when the user's
//!   settings have it on (lint-kit is off there). One with load errors (broken-kit) never
//!   loads; while enabled it is in init's `plugin_errors`. A plugin that is not loaded
//!   takes its skills, agents, commands and output styles (`<name>:...`) and its MCP
//!   servers (`plugin:<name>:...`, `mcp.rs`) with it. `true` for an id that is not
//!   installed is logged as `plugin_fetch` (the real CLI would fetch it from its
//!   marketplace) and loads nothing.
//! - **Skills.** `skillOverrides` states `on`, `name-only`, `user-invocable-only` keep a
//!   skill listed; `off` drops it from init `skills`, init `slash_commands` and the
//!   command lists. An unknown state counts as `on` (`skill_override_ignored`, the name).
//! - **Flag layer.** `apply_flag_settings` `enabledPlugins` (the full map) replaces the
//!   `--settings` map, as the CLI merges settings layers per top-level key; plugins load
//!   only at a `reload_plugins`. `skillOverrides` (the full map) replaces the skill states
//!   at once (the next init). `outputStyle` sets the style at once (an addition of the
//!   fake). `null` for any of them falls back to `--settings`.
//! - **Reloads.** `reload_plugins` loads the set the current map gives, unless
//!   `hold_on_cache_impact` holds it (the set differs and, by `FAKE_CLAUDE_RELOAD_HOLD`, a
//!   turn already ran): then nothing changes and the answer says `held: true` with the
//!   plugin MCP servers the change would add and drop. `reload_skills` answers the
//!   commands, `reload_output_styles` the styles.
//!
//! The log records ids, names and counts only.

use std::collections::BTreeMap;

use serde_json::{Map, Value, json};

use super::Chat;
use super::mcp::LeftOut;
use crate::knobs::{Knob, knob};
use crate::log::log;
use crate::plugins::Install;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_RELOAD_HOLD", "auto|always|never", "auto", "structured mode: reload_plugins with hold_on_cache_impact holds a changed plugin set once a turn ran (auto), also before the first turn (always), or never"),
];

/// `FAKE_CLAUDE_RELOAD_HOLD`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Hold {
    /// Hold once a turn ran in this process (the prompt cache holds something).
    Auto,
    /// Hold whenever asked and the set differs.
    Always,
    /// Never hold.
    Never,
}

impl Hold {
    fn parse(v: Option<&str>) -> Hold {
        match v.map(str::trim) {
            None | Some("" | "auto") => Hold::Auto,
            Some("always") => Hold::Always,
            Some("never") => Hold::Never,
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_RELOAD_HOLD", "value": other }));
                Hold::Auto
            }
        }
    }
}

/// Whether `reload_plugins` holds the new set: `hold_on_cache_impact: true` (`asked`), the
/// set differs from the loaded one, and the knob allows it (`auto`: once a turn ran).
pub(super) fn holds(mode: Hold, asked: bool, differs: bool, turns_run: u64) -> bool {
    asked
        && differs
        && match mode {
            Hold::Auto => turns_run > 0,
            Hold::Always => true,
            Hold::Never => false,
        }
}

/// A `skillOverrides` state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SkillState {
    On,
    NameOnly,
    UserInvocableOnly,
    Off,
}

/// `skillOverrides` (name -> state); a state the fake does not know counts as `on` and is
/// logged as `skill_override_ignored` with the skill's name. Not an object: none.
pub(super) fn skill_states(v: Option<&Value>) -> BTreeMap<String, SkillState> {
    let mut out = BTreeMap::new();
    for (name, state) in v.and_then(Value::as_object).into_iter().flatten() {
        let s = match state.as_str() {
            Some("on") => SkillState::On,
            Some("name-only") => SkillState::NameOnly,
            Some("user-invocable-only") => SkillState::UserInvocableOnly,
            Some("off") => SkillState::Off,
            _ => {
                log("skill_override_ignored", json!({ "name": name }));
                SkillState::On
            }
        };
        out.insert(name.clone(), s);
    }
    out
}

/// What a plugin map loads from the installs.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct PluginSet {
    /// The installs that load (names, in install order).
    pub loaded: Vec<&'static str>,
    /// Enabled installs that fail to load (names; init `plugin_errors`).
    pub failed: Vec<&'static str>,
    /// `true` ids that are not installed and not `@inline` (the CLI would fetch them).
    pub fetch: Vec<String>,
}

/// The set `map` (`enabledPlugins`; `None`: no entries) loads from `installs`. An entry
/// that is not a boolean counts as absent.
// shape: whether the real CLI fetches a `true` id it does not have at start, or only on
// `/plugin install`, is unverified; the fake logs `plugin_fetch` and loads nothing.
pub(super) fn plugin_set(installs: &'static [Install], map: Option<&Map<String, Value>>) -> PluginSet {
    let entry = |id: &str| map.and_then(|m| m.get(id)).and_then(Value::as_bool);
    let mut set = PluginSet::default();
    for i in installs {
        if !entry(i.id).unwrap_or(i.enabled) {
            continue;
        }
        if i.errors.is_empty() {
            set.loaded.push(i.name);
        } else {
            set.failed.push(i.name);
        }
    }
    for (id, v) in map.into_iter().flatten() {
        if v.as_bool() == Some(true) && !id.ends_with("@inline") && !installs.iter().any(|i| i.id == id) {
            set.fetch.push(id.clone());
        }
    }
    set
}

/// The plugins a change from `before` to `after` loads (gained) and unloads (lost).
pub(super) fn plugin_change<'a>(before: &[&'a str], after: &[&'a str]) -> (Vec<&'a str>, Vec<&'a str>) {
    let gained = after.iter().filter(|p| !before.contains(p)).copied().collect();
    let lost = before.iter().filter(|p| !after.contains(p)).copied().collect();
    (gained, lost)
}

/// `permissions.deny` entries `Agent(<name>)`: the names.
pub(super) fn denied_agents(settings: &Map<String, Value>) -> Vec<String> {
    let deny = settings.get("permissions").and_then(|p| p.get("deny")).and_then(Value::as_array);
    deny.into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter_map(|r| r.trim().strip_prefix("Agent(").and_then(|r| r.strip_suffix(')')))
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .collect()
}

/// What `--settings` leaves out of the MCP set: `deniedMcpServers` entries with a
/// `serverName` (entries naming a command or URL are not simulated),
/// `disabledMcpjsonServers` names and `disableClaudeAiConnectors: true`.
pub(super) fn left_out(settings: &Map<String, Value>) -> LeftOut {
    let names = |key: &str, field: Option<&str>| -> Vec<String> {
        let items = settings.get(key).and_then(Value::as_array).into_iter().flatten();
        items
            .filter_map(|e| match field {
                Some(f) => e.get(f).and_then(Value::as_str),
                None => e.as_str(),
            })
            .map(str::to_string)
            .collect()
    };
    LeftOut {
        denied: names("deniedMcpServers", Some("serverName")),
        mcpjson: names("disabledMcpjsonServers", None),
        connectors: settings.get("disableClaudeAiConnectors").and_then(Value::as_bool) == Some(true),
    }
}

/// The ids of `map` set to `value`.
fn ids_set_to(map: Option<&Map<String, Value>>, value: bool) -> Vec<&str> {
    map.into_iter().flatten().filter(|(_, v)| v.as_bool() == Some(value)).map(|(id, _)| id.as_str()).collect()
}

/// The chat's extension choices.
pub(super) struct Extensions {
    pub installs: &'static [Install],
    /// `--settings` `enabledPlugins`.
    settings_plugins: Option<Map<String, Value>>,
    /// The flag layer's `enabledPlugins`: replaces the `--settings` map at the next reload.
    flag_plugins: Option<Map<String, Value>>,
    /// The loaded set (applied at start and by `reload_plugins`).
    pub plugins: PluginSet,
    settings_skills: BTreeMap<String, SkillState>,
    flag_skills: Option<BTreeMap<String, SkillState>>,
    settings_style: Option<String>,
    flag_style: Option<String>,
    /// `Agent(<name>)` deny rules of `--settings`.
    agents_denied: Vec<String>,
    pub hold: Hold,
}

impl Extensions {
    /// The choices of `--settings` (logged once as `extension_settings`, and `plugin_fetch`
    /// per id the CLI would fetch) and what they leave out of the MCP set.
    pub(super) fn from_settings(settings: &Map<String, Value>, rich: bool) -> (Extensions, LeftOut) {
        let installs = crate::plugins::installs(rich);
        let settings_plugins = settings.get("enabledPlugins").and_then(Value::as_object).cloned();
        let plugins = plugin_set(installs, settings_plugins.as_ref());
        let left = left_out(settings);
        let ext = Extensions {
            installs,
            plugins,
            settings_skills: skill_states(settings.get("skillOverrides")),
            flag_skills: None,
            settings_style: settings.get("outputStyle").and_then(Value::as_str).map(str::to_string),
            flag_style: None,
            agents_denied: denied_agents(settings),
            hold: Hold::parse(std::env::var("FAKE_CLAUDE_RELOAD_HOLD").ok().as_deref()),
            flag_plugins: None,
            settings_plugins,
        };
        log(
            "extension_settings",
            json!({
                "plugins_off": ids_set_to(ext.settings_plugins.as_ref(), false),
                "plugins_on": ids_set_to(ext.settings_plugins.as_ref(), true),
                "skills_off": ext.settings_skills.values().filter(|s| **s == SkillState::Off).count(),
                "output_style": ext.settings_style.is_some(),
                "denied_servers": left.denied.len(),
                "disabled_mcpjson": left.mcpjson.len(),
                "connectors_off": left.connectors,
                "agents_denied": ext.agents_denied.len(),
            }),
        );
        for id in &ext.plugins.fetch {
            log("plugin_fetch", json!({ "id": id }));
        }
        (ext, left)
    }

    /// The installs that are not loaded (their items and servers are hidden).
    pub(super) fn unloaded(&self) -> Vec<&'static str> {
        self.installs.iter().map(|i| i.name).filter(|n| !self.plugins.loaded.contains(n)).collect()
    }

    /// Whether `item` (a skill, agent, command or output style) belongs to an install that
    /// is not loaded (`<plugin>:<item>`).
    pub(super) fn hides(&self, item: &str) -> bool {
        item.split_once(':')
            .is_some_and(|(p, _)| self.installs.iter().any(|i| i.name == p) && !self.plugins.loaded.contains(&p))
    }

    fn skills(&self) -> &BTreeMap<String, SkillState> {
        self.flag_skills.as_ref().unwrap_or(&self.settings_skills)
    }

    /// Whether `skillOverrides` turns `name` off.
    pub(super) fn skill_off(&self, name: &str) -> bool {
        self.skills().get(name) == Some(&SkillState::Off)
    }

    /// Whether a deny rule `Agent(<name>)` leaves the agent out.
    pub(super) fn agent_denied(&self, name: &str) -> bool {
        self.agents_denied.iter().any(|a| a == name)
    }

    /// The output style: the flag layer's, then `--settings`' `outputStyle`, else `default`.
    pub(super) fn output_style(&self) -> &str {
        self.flag_style.as_deref().or(self.settings_style.as_deref()).unwrap_or("default")
    }

    /// The plugin map a reload loads: the flag layer's, else `--settings`'.
    fn plugin_map(&self) -> Option<&Map<String, Value>> {
        self.flag_plugins.as_ref().or(self.settings_plugins.as_ref())
    }

    /// `apply_flag_settings`: the flag layer's `enabledPlugins`, `skillOverrides` and
    /// `outputStyle` (each replaces the `--settings` value; `null` falls back to it; any
    /// other type is ignored).
    pub(super) fn apply_flags(&mut self, settings: &Value) {
        match settings.get("enabledPlugins") {
            Some(Value::Object(m)) => self.flag_plugins = Some(m.clone()),
            Some(Value::Null) => self.flag_plugins = None,
            _ => {}
        }
        match settings.get("skillOverrides") {
            Some(v @ Value::Object(_)) => self.flag_skills = Some(skill_states(Some(v))),
            Some(Value::Null) => self.flag_skills = None,
            _ => {}
        }
        match settings.get("outputStyle") {
            Some(Value::String(s)) => self.flag_style = Some(s.clone()),
            Some(Value::Null) => self.flag_style = None,
            _ => {}
        }
    }
}

impl Chat {
    /// `reload_plugins {hold_on_cache_impact?, refuse_if_busy?}`: loads the set the current
    /// plugin map gives, or holds it (see the module doc). The answer lists the commands,
    /// agents, loaded plugins and MCP rows after it, the plugin error count, `held` when
    /// `hold_on_cache_impact` was passed, and `cache_impact` when held. `refuse_if_busy`
    /// during a turn gets an error.
    // shape: `{commands, agents, plugins, mcpServers, error_count}` follows the SDK's
    // reload_plugins response; `held` and `cache_impact {mcp_servers_added,
    // mcp_servers_removed, lsp_tool_change}` and the busy refusal text are the W3-02b
    // contract's and the fake's (V2 checks them).
    pub(super) fn reload_plugins(&mut self, req: &Value) -> Result<Value, String> {
        let hold_key = req.get("hold_on_cache_impact");
        let asked = hold_key.and_then(Value::as_bool) == Some(true);
        if req.get("refuse_if_busy").and_then(Value::as_bool) == Some(true) && self.in_turn {
            log(
                "reload_plugins",
                json!({ "hold": asked, "held": false, "plugins": self.plugin_rows().len(), "refused": true }),
            );
            return Err("Cannot reload plugins while a turn is running".into());
        }
        let target = plugin_set(self.ext.installs, self.ext.plugin_map());
        let differs = target.loaded != self.ext.plugins.loaded;
        let held = holds(self.ext.hold, asked, differs, self.turns_run);
        let impact = held.then(|| {
            let (gained, lost) = plugin_change(&self.ext.plugins.loaded, &target.loaded);
            json!({
                "mcp_servers_added": self.mcp.plugin_servers(&gained),
                "mcp_servers_removed": self.mcp.plugin_servers(&lost),
                "lsp_tool_change": null
            })
        });
        if !held {
            for id in &target.fetch {
                log("plugin_fetch", json!({ "id": id }));
            }
            self.ext.plugins = target;
            self.mcp.hide_plugins(&self.ext.unloaded());
        }
        let plugins = self.plugin_rows();
        let n = plugins.len();
        let mut reply = json!({
            "commands": self.command_rows(),
            "agents": self.agent_rows(),
            "plugins": plugins,
            "mcpServers": self.mcp.rows(),
            "error_count": self.plugin_errors().len(),
        });
        if hold_key.is_some() {
            reply["held"] = json!(held);
        }
        if let Some(impact) = impact {
            reply["cache_impact"] = impact;
        }
        log("reload_plugins", json!({ "hold": asked, "held": held, "plugins": n, "refused": false }));
        Ok(reply)
    }

    /// `reload_skills`: `{commands}`, the `initialize` command rows with the current skill
    /// states applied.
    // shape: the response is undocumented; the fake answers the `initialize` rows.
    pub(super) fn reload_skills(&mut self) -> Value {
        let commands = self.command_rows();
        log("reload_skills", json!({ "commands": commands.len() }));
        json!({ "commands": commands })
    }

    /// `reload_output_styles`: `{output_style, available_output_styles}`.
    // shape: the response is undocumented; the keys are `initialize`'s.
    pub(super) fn reload_output_styles(&mut self) -> Value {
        let styles = self.output_styles();
        log("reload_output_styles", json!({ "styles": styles.len() }));
        json!({ "output_style": self.ext.output_style(), "available_output_styles": styles })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use serde_json::{Map, Value, json};

    use super::{
        Extensions, Hold, PluginSet, SkillState, denied_agents, holds, left_out, plugin_change, plugin_set,
        skill_states,
    };
    use crate::plugins::{RICH, installs};

    fn map(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn plugin_set_follows_the_map_then_the_user_settings() {
        assert_eq!(
            plugin_set(RICH, None),
            PluginSet { loaded: vec!["issue-kit", "ship"], failed: vec!["broken-kit"], fetch: vec![] }
        );
        let m = map(json!({
            "issue-kit@market": false, "lint-kit@market": true, "broken-kit@market": false,
            "dardanus-bridge@inline": true, "elsewhere@other": true, "gone@market": false, "odd@market": "yes"
        }));
        assert_eq!(
            plugin_set(RICH, Some(&m)),
            PluginSet { loaded: vec!["ship", "lint-kit"], failed: vec![], fetch: vec!["elsewhere@other".into()] }
        );
        // Plain: nothing installed; a `true` id is fetched, `@inline` accepted silently.
        let plain = plugin_set(installs(false), Some(&map(json!({ "issue-kit@market": true, "x@inline": true }))));
        assert_eq!(plain, PluginSet { loaded: vec![], failed: vec![], fetch: vec!["issue-kit@market".into()] });
        assert_eq!(plugin_set(installs(false), None), PluginSet::default());
    }

    #[test]
    fn extensions_hide_the_items_of_unloaded_installs() {
        let settings = map(json!({ "enabledPlugins": { "issue-kit@market": false, "lint-kit@market": true } }));
        let (ext, _) = Extensions::from_settings(&settings, true);
        assert_eq!(ext.plugins.loaded, ["ship", "lint-kit"]);
        assert_eq!(ext.unloaded(), ["issue-kit", "broken-kit"]);
        assert!(ext.hides("issue-kit:triage-plus") && ext.hides("issue-kit:Terse"));
        assert!(!ext.hides("lint-kit:lint") && !ext.hides("ship:deploy"));
        assert!(!ext.hides("anthropic-skills:pdf"), "not an install");
        assert!(!ext.hides("release-notes"));
        let (plain, _) = Extensions::from_settings(&settings, false);
        assert!(plain.unloaded().is_empty() && !plain.hides("issue-kit:triage-plus"));
        let (default, _) = Extensions::from_settings(&Map::new(), true);
        assert!(default.hides("lint-kit:lint"), "lint-kit is off in the user's settings");
        assert_eq!(default.output_style(), "default");
    }

    #[test]
    fn skill_overrides_parse_and_off_hides() {
        let states = skill_states(Some(&json!({
            "a": "on", "b": "name-only", "c": "user-invocable-only", "d": "off", "e": "sometimes", "f": 3
        })));
        let want: Vec<(&str, SkillState)> = vec![
            ("a", SkillState::On),
            ("b", SkillState::NameOnly),
            ("c", SkillState::UserInvocableOnly),
            ("d", SkillState::Off),
            ("e", SkillState::On),
            ("f", SkillState::On),
        ];
        assert_eq!(states.iter().map(|(k, v)| (k.as_str(), *v)).collect::<Vec<_>>(), want);
        assert!(skill_states(Some(&json!(["off"]))).is_empty());
        assert!(skill_states(None).is_empty());

        let settings = map(
            json!({ "skillOverrides": { "triage": "off", "pr-summary": "name-only" }, "outputStyle": "Explanatory" }),
        );
        let (mut ext, _) = Extensions::from_settings(&settings, true);
        assert!(ext.skill_off("triage") && !ext.skill_off("pr-summary") && !ext.skill_off("other"));
        assert_eq!(ext.output_style(), "Explanatory");
        // The flag layer replaces the whole map; `null` falls back to `--settings`.
        ext.apply_flags(&json!({ "skillOverrides": { "pr-summary": "off" }, "outputStyle": "Learning" }));
        assert!(!ext.skill_off("triage") && ext.skill_off("pr-summary"));
        assert_eq!(ext.output_style(), "Learning");
        ext.apply_flags(&json!({ "skillOverrides": null, "outputStyle": null }));
        assert!(ext.skill_off("triage") && !ext.skill_off("pr-summary"));
        assert_eq!(ext.output_style(), "Explanatory");
        ext.apply_flags(&json!({ "skillOverrides": "off", "effortLevel": "high" }));
        assert!(ext.skill_off("triage"), "a non-object is ignored");
    }

    #[test]
    fn flag_layer_plugins_replace_the_settings_map_at_reload() {
        let settings = map(json!({ "enabledPlugins": { "issue-kit@market": false } }));
        let (mut ext, _) = Extensions::from_settings(&settings, true);
        assert_eq!(ext.plugin_map(), settings["enabledPlugins"].as_object());
        ext.apply_flags(&json!({ "enabledPlugins": { "lint-kit@market": true } }));
        assert_eq!(ext.plugins.loaded, ["ship"], "not applied before a reload");
        // Shallow merge: issue-kit has no entry in the flag map, so the user's settings apply.
        assert_eq!(plugin_set(ext.installs, ext.plugin_map()).loaded, ["issue-kit", "ship", "lint-kit"]);
        ext.apply_flags(&json!({ "enabledPlugins": null }));
        assert_eq!(plugin_set(ext.installs, ext.plugin_map()).loaded, ["ship"]);
    }

    #[test]
    fn agent_deny_rules_name_agents() {
        let s = map(
            json!({ "permissions": { "deny": ["Agent(reviewer)", " Agent( Explore ) ", "Bash(rm:*)", "Agent()", "Agent", 4], "allow": ["Agent(Plan)"] } }),
        );
        assert_eq!(denied_agents(&s), ["reviewer", "Explore"]);
        assert!(denied_agents(&Map::new()).is_empty());
        let (ext, _) = Extensions::from_settings(&s, false);
        assert!(ext.agent_denied("reviewer") && !ext.agent_denied("Plan"));
    }

    #[test]
    fn mcp_settings_name_what_is_left_out() {
        let s = map(json!({
            "deniedMcpServers": [{ "serverName": "docs" }, { "serverCommand": ["x"] }, "bare"],
            "disabledMcpjsonServers": ["local-db", 3],
            "disableClaudeAiConnectors": true
        }));
        let l = left_out(&s);
        assert_eq!((l.denied, l.mcpjson, l.connectors), (vec!["docs".to_string()], vec!["local-db".to_string()], true));
        let none = left_out(&map(json!({ "disableClaudeAiConnectors": "yes" })));
        assert!(none.denied.is_empty() && none.mcpjson.is_empty() && !none.connectors);
    }

    #[test]
    fn reload_holds_only_a_changed_set_when_asked() {
        // auto: after the first turn only.
        assert!(!holds(Hold::Auto, true, true, 0));
        assert!(holds(Hold::Auto, true, true, 1));
        assert!(!holds(Hold::Auto, true, false, 3), "same set: applied");
        assert!(!holds(Hold::Auto, false, true, 3), "not asked");
        assert!(holds(Hold::Always, true, true, 0));
        assert!(!holds(Hold::Always, true, false, 0));
        assert!(!holds(Hold::Never, true, true, 9));
        assert_eq!(Hold::parse(None), Hold::Auto);
        assert_eq!(Hold::parse(Some(" always ")), Hold::Always);
        assert_eq!(Hold::parse(Some("never")), Hold::Never);
        assert_eq!(Hold::parse(Some("maybe")), Hold::Auto);
        let (gained, lost) = plugin_change(&["issue-kit", "ship"], &["ship", "lint-kit"]);
        assert_eq!((gained, lost), (vec!["lint-kit"], vec!["issue-kit"]));
        assert_eq!(plugin_change(&["a"], &["a"]), (vec![], vec![]));
    }
}
