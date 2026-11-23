//! `tool`: a Bash call (`echo fake-claude`, no approval). `perm`: the same call needs
//! approval (the permission card). `hidden`: it needs approval and its input carries a
//! bidi control.

use serde_json::{Value, json};

use crate::chat::control::Decision;
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn bash(&mut self, lower: &str, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let command = if lower.contains("hidden") { "echo fake\u{202e}-claude" } else { "echo fake-claude" };
        let input = json!({ "command": command, "description": "Print a test line" });
        self.model_call(
            acc,
            vec![
                json!({ "type": "text", "text": "I'll run a quick command to check." }),
                json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input }),
            ],
            "tool_use",
            2,
        )?;
        let needs = lower.contains("perm") || lower.contains("hidden");
        let decision = if needs {
            let suggestions = json!([
                { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "echo fake-claude" }], "behavior": "allow", "destination": "localSettings" },
                { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "echo fake-claude" }], "behavior": "allow", "destination": "session" }
            ]);
            self.permission("Bash", &input, suggestions, &id)?
        } else {
            Decision::Allow { input: input.clone(), permissions: vec![] }
        };
        match decision {
            Decision::Allow { .. } => {
                self.pause(self.delay)?;
                self.tool_result(
                    &id,
                    json!("fake-claude\n"),
                    false,
                    None,
                    json!({ "stdout": "fake-claude\n", "stderr": "", "interrupted": false }),
                );
                notes.push("The command printed `fake-claude`.".into());
            }
            Decision::Deny(message) => {
                acc.denials.push(json!({ "tool_name": "Bash", "tool_use_id": id, "tool_input": input }));
                self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
                notes.push(format!("The Bash call was denied: {message}"));
            }
        }
        Ok(())
    }
}
