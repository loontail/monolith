//! `agent`: an Explore subagent that reads the README; its messages carry
//! `parent_tool_use_id` (its text only with `--forward-subagent-text`).

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop, emit};

impl Chat {
    pub(super) fn subagent(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let task = self.tool_id();
        let input = json!({ "subagent_type": "Explore", "description": "Look around", "prompt": "Find the README" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": task, "name": "Agent", "input": input })],
            "tool_use",
            1,
        )?;
        self.sub(&task, json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": "Find the README" }] }, "parent_tool_use_id": task }));
        let read = self.tool_id();
        let rinput = json!({ "file_path": self.s.cwd.join("README.md").to_string_lossy() });
        let msg = self.s.assistant_message(
            json!([{ "type": "tool_use", "id": read, "name": "Read", "input": rinput }]),
            "tool_use",
            0,
        );
        self.sub(&task, json!({ "type": "assistant", "message": msg, "parent_tool_use_id": task }));
        self.pause(self.delay)?;
        self.tool_result(&read, json!("1\t# Fake project\n"), false, Some(&task), Value::Null);
        if self.forward_text {
            let msg = self.s.assistant_message(
                json!([{ "type": "text", "text": "The README is at the root." }]),
                "end_turn",
                26,
            );
            self.sub(&task, json!({ "type": "assistant", "message": msg, "parent_tool_use_id": task }));
        }
        self.pause(self.delay)?;
        self.tool_result(
            &task,
            json!([{ "type": "text", "text": "The README is at the root." }]),
            false,
            None,
            json!({ "status": "completed" }),
        );
        notes.push("The agent found the README.".into());
        Ok(())
    }

    fn sub(&mut self, _task: &str, mut v: Value) {
        v["session_id"] = json!(self.s.session_id);
        v["uuid"] = json!(self.s.uuid());
        emit(&v);
    }
}
