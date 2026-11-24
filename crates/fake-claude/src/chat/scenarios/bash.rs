//! `tool`: a Bash call (`echo fake-claude`, no approval, unless an ask rule of `--settings`
//! matches it). `perm`: the same call needs approval (the permission card). `hidden`: it
//! needs approval and its input carries a bidi control. `interact`: it needs approval with
//! `requires_user_interaction: true` (no mode answers it).

use serde_json::{Value, json};

use crate::chat::control::{Ask, Decision};
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn bash(&mut self, lower: &str, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let command = if lower.contains("hidden") { "echo fake\u{202e}-claude" } else { "echo fake-claude" };
        let description = "Print a test line";
        let input = json!({ "command": command, "description": description });
        self.model_call(
            acc,
            vec![
                json!({ "type": "text", "text": "I'll run a quick command to check." }),
                json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input }),
            ],
            "tool_use",
            2,
        )?;
        let asks = if lower.contains("perm") || lower.contains("hidden") || lower.contains("interact") {
            Some(Ask {
                decision_reason: Some("This command requires approval".into()),
                decision_reason_type: Some("other"),
                requires_user_interaction: lower.contains("interact"),
                ..Ask::default()
            })
        } else {
            self.rule_ask("Bash", command)
        };
        let decision = match asks {
            Some(mut ask) => {
                // shape: field meanings from PY `ToolPermissionContext`; the wording is the fake's.
                ask.title = Some(format!("Claude wants to run {command}"));
                ask.display_name = Some("Bash command".into());
                ask.description = Some(description.into());
                let suggestions = json!([
                    { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "echo fake-claude" }], "behavior": "allow", "destination": "localSettings" },
                    { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "echo fake-claude" }], "behavior": "allow", "destination": "session" }
                ]);
                self.permission("Bash", &input, suggestions, &id, ask)?
            }
            None => Decision::Allow { input: input.clone(), permissions: vec![] },
        };
        match decision {
            Decision::Allow { .. } => {
                self.tool_started(&id, "Bash");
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
