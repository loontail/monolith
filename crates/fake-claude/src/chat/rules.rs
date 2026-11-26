//! The permission rules of the settings files. fake-claude reads no user, project or local settings
//! but for these, and only with `FAKE_CLAUDE_SETTINGS_RULES=1`: then every Bash call looks at the
//! account's `settings.json` and the project's `.claude/settings.json` and `.claude/settings.local.json`
//! as they are at that moment, as the real CLI does (it watches them). Of the matching rules a deny
//! wins over an ask and an ask over an allow. The matching is the fake's own, simpler one
//! ([`super::control::ask_rule`]).

use serde_json::Value;

use crate::chat::Chat;
use crate::chat::control::ask_rule;
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_SETTINGS_RULES", "1", "none", "structured mode: a Bash call follows the permission rules of the account's and the project's settings files, read at that moment"),
];

impl Chat {
    /// The list of the settings files that a call of `tool` with `content` falls in.
    pub(super) fn settings_rule(&self, tool: &str, content: &str) -> Option<&'static str> {
        if std::env::var("FAKE_CLAUDE_SETTINGS_RULES").ok().as_deref().map(str::trim) != Some("1") {
            return None;
        }
        let project = self.s.cwd.join(".claude");
        let files = [
            self.s.config_dir.join("settings.json"),
            project.join("settings.json"),
            project.join("settings.local.json"),
        ];
        let settings: Vec<Value> = files
            .iter()
            .filter_map(|f| serde_json::from_str(std::fs::read_to_string(f).ok()?.trim_start_matches('\u{feff}')).ok())
            .collect();
        let hit = ["deny", "ask", "allow"].into_iter().find(|list| {
            settings.iter().any(|s| ask_rule(s.get("permissions").and_then(|p| p.get(*list)), tool, content).is_some())
        });
        log("settings_rule", serde_json::json!({ "tool": tool, "list": hit }));
        hit
    }
}
