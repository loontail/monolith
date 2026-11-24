//! `skill`: a Skill call with arguments (W2-05, E10: a named row instead of "Used a tool").
//! With `FAKE_CLAUDE_EXTENSIONS=rich` the skill is the plugin's `issue-kit:triage-plus`
//! (W3-02c: the row names the plugin).
//!
//! shape: the Skill tool's input `{skill, args?}` and its result text "Launching skill:
//! <name>" follow the CLI's tool description; no `tool_use_result` (its shape is not in the
//! cached typings). The skill name is the fake's.

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn skill(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let skill = if self.rich { "issue-kit:triage-plus" } else { "review" };
        let input = json!({ "skill": skill, "args": "the bridge responses" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Skill", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_started(&id, "Skill");
        self.pause(self.delay)?;
        self.tool_result(&id, json!(format!("Launching skill: {skill}")), false, None, Value::Null);
        notes.push(format!("The {skill} skill ran."));
        Ok(())
    }
}
