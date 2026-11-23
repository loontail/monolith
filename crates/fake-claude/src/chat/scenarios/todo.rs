//! `todo`: a TodoWrite call with three todos.

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn todos(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "todos": [
            { "content": "Read the code", "activeForm": "Reading the code", "status": "completed" },
            { "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "in_progress" },
            { "content": "Run the tests", "activeForm": "Running the tests", "status": "pending" }
        ] });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "TodoWrite", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_result(&id, json!("Todos have been modified successfully."), false, None, Value::Null);
        notes.push("I made a plan with three steps.".into());
        Ok(())
    }
}
