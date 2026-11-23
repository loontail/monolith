//! `ask`: an AskUserQuestion call answered through `can_use_tool` (only with
//! `--permission-prompt-tool stdio`); it needs the user's interaction, so it asks in every
//! mode but `dontAsk` (agent-sdk permissions.md).

use serde_json::{Value, json};

use crate::chat::control::{Ask, Decision};
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn ask_question(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        if !self.stdio_host {
            notes.push("I cannot ask questions here.".into());
        } else {
            let id = self.tool_id();
            let input = json!({ "questions": [{
                "question": "Which color should the button be?",
                "header": "Color",
                "options": [{ "label": "Blue", "description": "Calm" }, { "label": "Red", "description": "Bold" }],
                "multiSelect": false
            }] });
            self.model_call(
                acc,
                vec![json!({ "type": "tool_use", "id": id, "name": "AskUserQuestion", "input": input })],
                "tool_use",
                1,
            )?;
            // The card is where the user answers: no mode answers it (`requires_user_interaction`).
            let ask = Ask {
                display_name: Some("Answer questions".into()),
                requires_user_interaction: true,
                ..Ask::default()
            };
            match self.permission("AskUserQuestion", &input, json!([]), &id, ask)? {
                Decision::Allow { input: answered, .. } => {
                    let answers = answered.get("answers").cloned().unwrap_or(Value::Null);
                    let pairs: Vec<String> = answers
                        .as_object()
                        .into_iter()
                        .flatten()
                        .map(|(q, a)| format!("\"{q}\"=\"{}\"", a.as_str().unwrap_or("")))
                        .collect();
                    let text = format!(
                        "User has answered your questions: {}. You can now continue with the user's answers in mind.",
                        pairs.join(", ")
                    );
                    self.tool_result(
                        &id,
                        json!(text),
                        false,
                        None,
                        json!({ "questions": input["questions"], "answers": answers }),
                    );
                    let color = answers.get("Which color should the button be?").and_then(Value::as_str).unwrap_or("?");
                    notes.push(format!("You chose {color}."));
                }
                Decision::Deny(message) => {
                    self.tool_result(
                        &id,
                        json!(format!("The user doesn't want to proceed with this tool use. {message}")),
                        true,
                        None,
                        Value::Null,
                    );
                    notes.push("You declined to answer.".into());
                }
            }
        }
        Ok(())
    }
}
