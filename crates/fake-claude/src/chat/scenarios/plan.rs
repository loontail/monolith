//! `plan`: an ExitPlanMode call answered through `can_use_tool` (only with
//! `--permission-prompt-tool stdio`); an allow applies the `setMode` it carries, and without one
//! goes back to the mode before plan mode (the CLI's `prePlanMode`), not to `default`.

use serde_json::{Value, json};

use crate::chat::control::{Ask, Decision};
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop, emit};

impl Chat {
    pub(super) fn exit_plan(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        if !self.stdio_host {
            notes.push("I cannot leave plan mode here.".into());
        } else {
            let id = self.tool_id();
            let input = json!({ "plan": "1. Read the code\n2. Fix the bug\n3. Run the tests" });
            self.model_call(
                acc,
                vec![json!({ "type": "tool_use", "id": id, "name": "ExitPlanMode", "input": input })],
                "tool_use",
                1,
            )?;
            // 2.1.331 (b1-main:217): no suggestions; the host changes the mode itself.
            let suggestions = if self.legacy.permission {
                json!([{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }])
            } else {
                json!([])
            };
            let ask = Ask { requires_user_interaction: true, ..Ask::default() };
            match self.permission("ExitPlanMode", &input, suggestions, &id, ask)? {
                Decision::Allow { permissions, .. } => {
                    let mode = permissions
                        .iter()
                        .find(|p| p.get("type").and_then(Value::as_str) == Some("setMode"))
                        .and_then(|p| p.get("mode").and_then(Value::as_str))
                        .map_or_else(|| self.s.pre_plan_mode.clone(), str::to_string);
                    self.s.permission_mode = mode.clone();
                    emit(
                        &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": mode, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
                    );
                    self.tool_result(
                        &id,
                        json!("User has approved your plan. You can now start coding."),
                        false,
                        None,
                        super::results::exit_plan(input["plan"].as_str().unwrap_or("")),
                    );
                    notes.push(format!("The plan was approved; mode {mode}."));
                }
                Decision::Deny(message) => {
                    self.tool_result(
                        &id,
                        json!(format!("The user doesn't want to proceed with this plan: {message}")),
                        true,
                        None,
                        Value::Null,
                    );
                    notes.push(format!("I keep planning: {message}"));
                }
            }
        }
        Ok(())
    }
}
