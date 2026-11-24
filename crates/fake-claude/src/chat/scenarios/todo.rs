//! `todo`: a TodoWrite call with three todos, only with `FAKE_CLAUDE_LEGACY=tools`.
//! 2.1.330 offers no todo tools on Opus 5.5 by default (TD:13-30; REAL's init), so by
//! default the turn only says so; the Task* tools of the opt-in belong to W2-10.

use serde_json::json;

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn todos(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        if !self.legacy.tools {
            notes.push("I have no todo tool here.".into());
            return Ok(());
        }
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
        let structured = super::results::todo_write(&input["todos"]);
        self.tool_result(&id, json!("Todos have been modified successfully."), false, None, structured);
        notes.push("I made a plan with three steps.".into());
        Ok(())
    }
}
