//! `skill`: a Skill call with arguments (W2-05, E10: a named row instead of "Used a tool").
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
        let input = json!({ "skill": "review", "args": "the bridge responses" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Skill", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_started(&id, "Skill");
        self.pause(self.delay)?;
        self.tool_result(&id, json!("Launching skill: review"), false, None, Value::Null);
        notes.push("The review skill ran.".into());
        Ok(())
    }
}
