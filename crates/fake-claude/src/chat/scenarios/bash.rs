//! `tool`: a Bash call (`echo fake-claude`, no approval, unless an ask rule of `--settings`
//! matches it). With `FAKE_CLAUDE_SETTINGS_RULES` the rules of the settings files decide first
//! (`rules.rs`). `perm`: the same call needs approval (the permission card). `hidden`: it
//! needs approval and its input carries a bidi control. `interact`: it needs approval with
//! `requires_user_interaction: true` (no mode answers it). `touchfile`: a command that changes
//! a file of the project, `touchbeside` one in the folder beside it; both ask with the real
//! suggestions for such a command (b1-main:96): the exact rule, the folder, accept edits.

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
        let settings = self.settings_rule("Bash", command);
        let asks = if settings == Some("allow") {
            None
        } else if settings == Some("ask")
            || lower.contains("perm")
            || lower.contains("hidden")
            || lower.contains("interact")
        {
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
            _ if settings == Some("deny") => Decision::Deny("Permission to use Bash has been denied.".into()),
            Some(mut ask) => {
                // 2.1.331 (b3-background:20): a command without file changes suggests its rule only.
                ask.description = Some(description.into());
                let rule = json!([{ "toolName": "Bash", "ruleContent": "echo fake-claude" }]);
                let mut suggestions = vec![
                    json!({ "type": "addRules", "rules": rule, "behavior": "allow", "destination": "localSettings" }),
                ];
                if self.legacy.permission {
                    suggestions.push(
                        json!({ "type": "addRules", "rules": rule, "behavior": "allow", "destination": "session" }),
                    );
                }
                let suggestions = Value::Array(suggestions);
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

    /// `touchfile` / `touchbeside`: `touch` of a file in the project, or in the folder beside it
    /// ([`Chat::beside_dir`]). The card has no reason; the path is in `blocked_path`.
    pub(super) fn touch_file(&mut self, beside: bool, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let dir = if beside { self.beside_dir() } else { self.s.cwd.clone() };
        let path = dir.join("local.txt").to_string_lossy().into_owned();
        let command = if beside { format!("touch \"{path}\"") } else { "touch local.txt".to_string() };
        let input = json!({ "command": command, "description": "Create empty file local.txt" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input })],
            "tool_use",
            1,
        )?;
        let suggestions = json!([
            { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": command }], "behavior": "allow", "destination": "localSettings" },
            { "type": "addDirectories", "directories": [dir.to_string_lossy()], "destination": "session" },
            { "type": "setMode", "mode": "acceptEdits", "destination": "session" }
        ]);
        let ask =
            Ask { description: Some("Create empty file local.txt".into()), blocked_path: Some(path), ..Ask::default() };
        match self.permission("Bash", &input, suggestions, &id, ask)? {
            Decision::Allow { .. } => {
                self.tool_started(&id, "Bash");
                self.pause(self.delay)?;
                // Nothing is written: the result only says so.
                self.tool_result(
                    &id,
                    json!("(Bash completed with no output)"),
                    false,
                    None,
                    json!({ "stdout": "", "stderr": "", "interrupted": false, "isImage": false, "noOutputExpected": true }),
                );
                notes.push("The file was created.".into());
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
