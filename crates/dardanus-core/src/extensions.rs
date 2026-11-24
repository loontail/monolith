//! A chat's own extension choices (W3-02b; docs/design/extensions.md "Per-chat choices"):
//! what the user turned off or on for one chat, without editing the user's or the
//! project's files. They are restrictions and selections of what the chat's account
//! already has, never allow rules: plugins off (or on, only when already installed),
//! skill states, MCP servers off, every account connector off, agents off, and the output
//! style. The adapter writes them at each launch into the chat's generated settings and
//! applies the documented ones to a running chat on the user's click.
//!
//! Pure data and its checks (no IO). Names are the ones the agent's CLI reported; each
//! check keeps them to the characters a settings value or a permission rule can carry
//! safely.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

/// At most this many entries per kind of choice.
pub const MAX_CHOICES: usize = 200;

/// How a skill is offered (the four states of the CLI's `skillOverrides`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "kebab-case")]
pub enum SkillState {
    /// Listed to the model and in the `/` menu (the default).
    On,
    /// Listed by name only (its description left out of the listing).
    NameOnly,
    /// Only the user can invoke it; the model does not see it.
    UserInvocableOnly,
    /// Not offered at all.
    Off,
}

impl SkillState {
    pub const ALL: [SkillState; 4] =
        [SkillState::On, SkillState::NameOnly, SkillState::UserInvocableOnly, SkillState::Off];

    /// The settings value.
    pub fn as_str(self) -> &'static str {
        match self {
            SkillState::On => "on",
            SkillState::NameOnly => "name-only",
            SkillState::UserInvocableOnly => "user-invocable-only",
            SkillState::Off => "off",
        }
    }

    pub fn parse(value: &str) -> Option<SkillState> {
        SkillState::ALL.into_iter().find(|s| s.as_str() == value)
    }
}

/// One chat's choices (stored with the chat's options; an empty value changes nothing).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct ExtensionChoices {
    /// Plugins off (`false`) or on (`true`) for this chat, by id (`name@marketplace`). A
    /// plugin with no entry follows the account's and the project's settings.
    pub plugins: BTreeMap<String, bool>,
    /// Skill states for this chat, by skill name (not plugin skills: they follow their
    /// plugin).
    pub skills: BTreeMap<String, SkillState>,
    /// MCP servers off for this chat, by the name the CLI reported; `true` for a server of
    /// the project's `.mcp.json`.
    pub servers_off: BTreeMap<String, bool>,
    /// Every account connector off for this chat.
    pub connectors_off: bool,
    /// Agents off for this chat (a deny rule for the agent tool with that agent's name).
    pub agents_off: BTreeSet<String>,
    /// The chat's output style; `None` leaves the account's or the project's.
    pub output_style: Option<String>,
}

/// One change of a chat's choices (a click in the Extensions views).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ExtensionChange {
    /// `on: None` drops the chat's entry (the plugin follows the settings files again).
    Plugin { id: String, on: Option<bool> },
    /// `state: None` drops the chat's entry.
    Skill { name: String, state: Option<SkillState> },
    /// An MCP server off for this chat, or on again.
    Server { name: String, off: bool },
    /// Every account connector off for this chat, or back to the account's.
    Connectors { off: bool },
    /// An agent off for this chat, or on again.
    Agent { name: String, off: bool },
    /// The output style; `None` drops the chat's choice.
    OutputStyle { style: Option<String> },
}

impl ExtensionChange {
    /// The kind (logs and events).
    pub fn kind(&self) -> &'static str {
        match self {
            ExtensionChange::Plugin { .. } => "plugin",
            ExtensionChange::Skill { .. } => "skill",
            ExtensionChange::Server { .. } => "server",
            ExtensionChange::Connectors { .. } => "connectors",
            ExtensionChange::Agent { .. } => "agent",
            ExtensionChange::OutputStyle { .. } => "outputStyle",
        }
    }

    /// The name it changes (`None` for the connectors switch).
    pub fn name(&self) -> Option<&str> {
        match self {
            ExtensionChange::Plugin { id, .. } => Some(id),
            ExtensionChange::Skill { name, .. }
            | ExtensionChange::Server { name, .. }
            | ExtensionChange::Agent { name, .. } => Some(name),
            ExtensionChange::OutputStyle { style } => style.as_deref(),
            ExtensionChange::Connectors { .. } => None,
        }
    }
}

fn chars_ok(s: &str, max: usize, extra: &[char]) -> bool {
    !s.is_empty()
        && s.len() <= max
        && !s.starts_with('-')
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') || extra.contains(&c))
}

/// A plugin id as settings files key it: `name@origin`, each part 1-100 characters of
/// `[A-Za-z0-9._-]`. Session-only (`@inline`) plugins are passed on the command line, so
/// they are not a chat's choice.
pub fn is_plugin_id(id: &str) -> bool {
    let Some((name, origin)) = id.split_once('@') else { return false };
    chars_ok(name, 100, &[]) && chars_ok(origin, 100, &[]) && origin != "inline"
}

/// A skill a chat can set a state for: 1-128 characters of `[A-Za-z0-9._-]`. A namespaced
/// name (`plugin:skill`, `anthropic-skills:pdf`) is a plugin's or the account's, which
/// `skillOverrides` does not reach.
pub fn is_skill_name(name: &str) -> bool {
    chars_ok(name, 128, &[])
}

/// An MCP server name as the CLI reports them: 1-200 characters of `[A-Za-z0-9 _.:@/-]`,
/// trimmed, not starting with `-`.
pub fn is_server_name(name: &str) -> bool {
    name.trim() == name && chars_ok(name, 200, &[' ', ':', '@', '/'])
}

/// An agent name for its deny rule (`Agent(<name>)`): 1-128 characters of
/// `[A-Za-z0-9._:-]` (plugin agents are `plugin:name`).
pub fn is_agent_name(name: &str) -> bool {
    chars_ok(name, 128, &[':'])
}

/// An output style name (`Explanatory`, `plugin:Terse`): 1-64 characters of
/// `[A-Za-z0-9 ._:-]`, trimmed.
pub fn is_output_style(name: &str) -> bool {
    name.trim() == name && chars_ok(name, 64, &[' ', ':'])
}

impl ExtensionChoices {
    /// Nothing chosen: the launch writes nothing for it.
    pub fn is_empty(&self) -> bool {
        self == &ExtensionChoices::default()
    }

    /// How many choices there are (the composer chip's count).
    pub fn count(&self) -> usize {
        self.plugins.len()
            + self.skills.len()
            + self.servers_off.len()
            + usize::from(self.connectors_off)
            + self.agents_off.len()
            + usize::from(self.output_style.is_some())
    }

    /// Checks every name and the counts; the message names the first problem.
    pub fn validate(&self) -> Result<(), String> {
        let too_many = [
            ("plugins", self.plugins.len()),
            ("skills", self.skills.len()),
            ("MCP servers", self.servers_off.len()),
            ("agents", self.agents_off.len()),
        ];
        if let Some((what, _)) = too_many.iter().find(|(_, n)| *n > MAX_CHOICES) {
            return Err(format!("at most {MAX_CHOICES} {what} per chat"));
        }
        if let Some(id) = self.plugins.keys().find(|k| !is_plugin_id(k)) {
            return Err(format!("{id:?} is not a plugin id (name@marketplace)"));
        }
        if let Some(name) = self.skills.keys().find(|k| !is_skill_name(k)) {
            return Err(format!("{name:?} is not a skill a chat can set (plugin skills follow their plugin)"));
        }
        if let Some(name) = self.servers_off.keys().find(|k| !is_server_name(k)) {
            return Err(format!("{name:?} is not an MCP server name"));
        }
        if let Some(name) = self.agents_off.iter().find(|k| !is_agent_name(k)) {
            return Err(format!("{name:?} is not an agent name"));
        }
        if let Some(style) = self.output_style.as_deref().filter(|s| !is_output_style(s)) {
            return Err(format!("{style:?} is not an output style name"));
        }
        Ok(())
    }

    /// The choices after `change` (`project`: the server is one of the project's
    /// `.mcp.json`, as the CLI reported its source). The result is not checked here.
    pub fn with(&self, change: &ExtensionChange, project: bool) -> ExtensionChoices {
        let mut next = self.clone();
        match change {
            ExtensionChange::Plugin { id, on } => match on {
                Some(on) => {
                    next.plugins.insert(id.clone(), *on);
                }
                None => {
                    next.plugins.remove(id);
                }
            },
            ExtensionChange::Skill { name, state } => match state {
                Some(state) => {
                    next.skills.insert(name.clone(), *state);
                }
                None => {
                    next.skills.remove(name);
                }
            },
            ExtensionChange::Server { name, off } => {
                if *off {
                    next.servers_off.insert(name.clone(), project);
                } else {
                    next.servers_off.remove(name);
                }
            }
            ExtensionChange::Connectors { off } => next.connectors_off = *off,
            ExtensionChange::Agent { name, off } => {
                if *off {
                    next.agents_off.insert(name.clone());
                } else {
                    next.agents_off.remove(name);
                }
            }
            ExtensionChange::OutputStyle { style } => next.output_style = style.clone(),
        }
        next
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn names_keep_to_what_settings_and_rules_carry() {
        for ok in ["issue-kit@market", "lint.kit@team_tools", "x@synced", "y@skills-dir"] {
            assert!(is_plugin_id(ok), "{ok}");
        }
        for bad in ["issue-kit", "@m", "a@", "a@b@c", "dardanus-bridge@inline", "-a@m", "a b@m", "a@m\n", "a\"@m"] {
            assert!(!is_plugin_id(bad), "{bad:?}");
        }
        assert!(is_skill_name("release-notes") && is_skill_name("pr_summary.v2"));
        for bad in ["", "issue-kit:triage", "anthropic-skills:pdf", "a b", "-x", &"s".repeat(129)] {
            assert!(!is_skill_name(bad), "{bad:?}");
        }
        for ok in ["docs", "plugin:issue-kit:tracker", "claude.ai Calendar"] {
            assert!(is_server_name(ok), "{ok}");
        }
        for bad in ["", " docs", "a\"b", "a)b", "--x"] {
            assert!(!is_server_name(bad), "{bad:?}");
        }
        assert!(is_agent_name("reviewer") && is_agent_name("issue-kit:triager"));
        for bad in ["", "a(b", "a)b", "a b", "a*", "-a"] {
            assert!(!is_agent_name(bad), "{bad:?}");
        }
        assert!(is_output_style("Explanatory") && is_output_style("issue-kit:Terse") && is_output_style("My style"));
        for bad in ["", " x", "x\"", "a\nb", &"s".repeat(65)] {
            assert!(!is_output_style(bad), "{bad:?}");
        }
    }

    #[test]
    fn changes_build_the_choices_and_serialize_camel_case() {
        let c = ExtensionChoices::default();
        assert!(c.is_empty() && c.validate().is_ok());
        let c = c
            .with(&ExtensionChange::Plugin { id: "ship@market".into(), on: Some(false) }, false)
            .with(&ExtensionChange::Skill { name: "triage".into(), state: Some(SkillState::UserInvocableOnly) }, false)
            .with(&ExtensionChange::Server { name: "issues".into(), off: true }, true)
            .with(&ExtensionChange::Connectors { off: true }, false)
            .with(&ExtensionChange::Agent { name: "reviewer".into(), off: true }, false)
            .with(&ExtensionChange::OutputStyle { style: Some("Explanatory".into()) }, false);
        assert_eq!(c.count(), 6);
        assert!(c.validate().is_ok());
        assert_eq!(
            serde_json::to_value(&c).unwrap(),
            serde_json::json!({
                "plugins": { "ship@market": false },
                "skills": { "triage": "user-invocable-only" },
                "serversOff": { "issues": true },
                "connectorsOff": true,
                "agentsOff": ["reviewer"],
                "outputStyle": "Explanatory"
            })
        );
        // Undoing each one gives the empty value again.
        let back = c
            .with(&ExtensionChange::Plugin { id: "ship@market".into(), on: None }, false)
            .with(&ExtensionChange::Skill { name: "triage".into(), state: None }, false)
            .with(&ExtensionChange::Server { name: "issues".into(), off: false }, false)
            .with(&ExtensionChange::Connectors { off: false }, false)
            .with(&ExtensionChange::Agent { name: "reviewer".into(), off: false }, false)
            .with(&ExtensionChange::OutputStyle { style: None }, false);
        assert!(back.is_empty());
        // Stored before W3-02b (or partly): still reads.
        let old: ExtensionChoices = serde_json::from_value(serde_json::json!({ "plugins": {} })).unwrap();
        assert!(old.is_empty());
        let change: ExtensionChange =
            serde_json::from_value(serde_json::json!({ "kind": "outputStyle", "style": null })).unwrap();
        assert_eq!(change, ExtensionChange::OutputStyle { style: None });
        assert_eq!(change.kind(), "outputStyle");
        assert_eq!(SkillState::parse("name-only"), Some(SkillState::NameOnly));
        assert_eq!(SkillState::parse("hidden"), None);
    }

    #[test]
    fn a_bad_name_or_too_many_is_refused() {
        let mut c = ExtensionChoices::default();
        c.plugins.insert("not-an-id".into(), false);
        assert!(c.validate().unwrap_err().contains("not-an-id"));
        let mut c = ExtensionChoices::default();
        c.skills.insert("issue-kit:triage-plus".into(), SkillState::Off);
        assert!(c.validate().unwrap_err().contains("plugin skills"));
        let mut c = ExtensionChoices::default();
        c.agents_off.insert("Agent(x)".into());
        assert!(c.validate().is_err());
        let mut c = ExtensionChoices::default();
        for i in 0..=MAX_CHOICES {
            c.agents_off.insert(format!("a{i}"));
        }
        assert!(c.validate().unwrap_err().contains("at most"));
    }
}
