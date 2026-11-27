//! A chat's own extension choices (docs/design/extensions.md "Per-chat choices"): what the user
//! turned off for one chat, without editing the user's or the project's files. They are
//! restrictions of what the chat's account already has, never allow rules: plugins, skills and
//! MCP servers off. The adapter writes them at each launch into the chat's generated settings.
//!
//! Pure data and its checks (no IO). Names are the ones the agent's CLI reported; each check
//! keeps them to the characters a settings value can carry safely.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

/// At most this many entries per kind of choice.
pub const MAX_CHOICES: usize = 200;

/// One chat's choices (stored with the chat's options; an empty value changes nothing).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct ExtensionChoices {
    /// Plugins off for this chat, by id (`name@marketplace`).
    pub plugins_off: BTreeSet<String>,
    /// Skills off for this chat, by name (not plugin skills: they follow their plugin).
    pub skills_off: BTreeSet<String>,
    /// MCP servers off for this chat, by the name the CLI reported; `true` for a server of
    /// the project's `.mcp.json`.
    pub servers_off: BTreeMap<String, bool>,
}

/// One change of a chat's choices ("Turn off here", "Turn on here").
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ExtensionChange {
    Plugin { id: String, off: bool },
    Skill { name: String, off: bool },
    Server { name: String, off: bool },
}

impl ExtensionChange {
    /// The kind (logs and events).
    pub fn kind(&self) -> &'static str {
        match self {
            ExtensionChange::Plugin { .. } => "plugin",
            ExtensionChange::Skill { .. } => "skill",
            ExtensionChange::Server { .. } => "server",
        }
    }

    /// The name it changes.
    pub fn name(&self) -> &str {
        match self {
            ExtensionChange::Plugin { id, .. } => id,
            ExtensionChange::Skill { name, .. } | ExtensionChange::Server { name, .. } => name,
        }
    }

    /// It turns the thing off.
    pub fn off(&self) -> bool {
        match self {
            ExtensionChange::Plugin { off, .. }
            | ExtensionChange::Skill { off, .. }
            | ExtensionChange::Server { off, .. } => *off,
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

/// A skill a chat can turn off: 1-128 characters of `[A-Za-z0-9._-]`. A namespaced name
/// (`plugin:skill`, `anthropic-skills:pdf`) is a plugin's or the account's, which
/// `skillOverrides` does not reach.
pub fn is_skill_name(name: &str) -> bool {
    chars_ok(name, 128, &[])
}

/// An MCP server name as the CLI reports them: 1-200 characters of `[A-Za-z0-9 _.:@/-]`,
/// trimmed, not starting with `-`.
pub fn is_server_name(name: &str) -> bool {
    name.trim() == name && chars_ok(name, 200, &[' ', ':', '@', '/'])
}

impl ExtensionChoices {
    /// Nothing chosen: the launch writes nothing for it.
    pub fn is_empty(&self) -> bool {
        self == &ExtensionChoices::default()
    }

    /// How many choices there are.
    pub fn count(&self) -> usize {
        self.plugins_off.len() + self.skills_off.len() + self.servers_off.len()
    }

    /// Checks every name and the counts; the message names the first problem.
    pub fn validate(&self) -> Result<(), String> {
        let too_many = [
            ("plugins", self.plugins_off.len()),
            ("skills", self.skills_off.len()),
            ("MCP servers", self.servers_off.len()),
        ];
        if let Some((what, _)) = too_many.iter().find(|(_, n)| *n > MAX_CHOICES) {
            return Err(format!("at most {MAX_CHOICES} {what} per chat"));
        }
        if let Some(id) = self.plugins_off.iter().find(|k| !is_plugin_id(k)) {
            return Err(format!("{id:?} is not a plugin id (name@marketplace)"));
        }
        if let Some(name) = self.skills_off.iter().find(|k| !is_skill_name(k)) {
            return Err(format!("{name:?} is not a skill a chat can turn off (plugin skills follow their plugin)"));
        }
        if let Some(name) = self.servers_off.keys().find(|k| !is_server_name(k)) {
            return Err(format!("{name:?} is not an MCP server name"));
        }
        Ok(())
    }

    /// The choices after `change` (`project`: the server is one of the project's
    /// `.mcp.json`, as the CLI reported its source). The result is not checked here.
    pub fn with(&self, change: &ExtensionChange, project: bool) -> ExtensionChoices {
        fn set(list: &mut BTreeSet<String>, name: &str, off: bool) {
            if off {
                list.insert(name.to_string());
            } else {
                list.remove(name);
            }
        }
        let mut next = self.clone();
        match change {
            ExtensionChange::Plugin { id, off } => set(&mut next.plugins_off, id, *off),
            ExtensionChange::Skill { name, off } => set(&mut next.skills_off, name, *off),
            ExtensionChange::Server { name, off: true } => {
                next.servers_off.insert(name.clone(), project);
            }
            ExtensionChange::Server { name, off: false } => {
                next.servers_off.remove(name);
            }
        }
        next
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn names_keep_to_what_settings_carry() {
        for ok in ["issue-kit@market", "lint.kit@team_tools", "x@synced", "y@skills-dir"] {
            assert!(is_plugin_id(ok), "{ok}");
        }
        for bad in ["issue-kit", "@m", "a@", "a@b@c", "monolith-bridge@inline", "-a@m", "a b@m", "a@m\n", "a\"@m"] {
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
    }

    #[test]
    fn changes_build_the_choices_and_serialize_camel_case() {
        let c = ExtensionChoices::default();
        assert!(c.is_empty() && c.validate().is_ok());
        let changes = |off: bool| {
            [
                ExtensionChange::Plugin { id: "ship@market".into(), off },
                ExtensionChange::Skill { name: "triage".into(), off },
                ExtensionChange::Server { name: "issues".into(), off },
            ]
        };
        let c = changes(true).iter().fold(c, |c, change| c.with(change, true));
        assert_eq!(c.count(), 3);
        assert!(c.validate().is_ok());
        assert_eq!(
            serde_json::to_value(&c).unwrap(),
            serde_json::json!({
                "pluginsOff": ["ship@market"], "skillsOff": ["triage"], "serversOff": { "issues": true }
            })
        );
        // Undoing each one gives the empty value again.
        assert!(changes(false).iter().fold(c, |c, change| c.with(change, true)).is_empty());
        // What is left out was not chosen.
        let part: ExtensionChoices = serde_json::from_value(serde_json::json!({ "skillsOff": [] })).unwrap();
        assert!(part.is_empty());
        let change: ExtensionChange =
            serde_json::from_value(serde_json::json!({ "kind": "server", "name": "docs", "off": true })).unwrap();
        assert_eq!(change, ExtensionChange::Server { name: "docs".into(), off: true });
        assert_eq!((change.kind(), change.name(), change.off()), ("server", "docs", true));
    }

    #[test]
    fn a_bad_name_or_too_many_is_refused() {
        let mut c = ExtensionChoices::default();
        c.plugins_off.insert("not-an-id".into());
        assert!(c.validate().unwrap_err().contains("not-an-id"));
        let mut c = ExtensionChoices::default();
        c.skills_off.insert("issue-kit:triage-plus".into());
        assert!(c.validate().unwrap_err().contains("plugin skills"));
        let mut c = ExtensionChoices::default();
        c.servers_off.insert("--x".into(), false);
        assert!(c.validate().is_err());
        let mut c = ExtensionChoices::default();
        for i in 0..=MAX_CHOICES {
            c.skills_off.insert(format!("a{i}"));
        }
        assert!(c.validate().unwrap_err().contains("at most"));
    }
}
