//! `big`: a Grep call with a 100 KB tool result.

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn big_result(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "pattern": "x", "path": "." });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Grep", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_result(&id, json!("x".repeat(100_000)), false, None, Value::Null);
        notes.push("The search found many lines.".into());
        Ok(())
    }
}
