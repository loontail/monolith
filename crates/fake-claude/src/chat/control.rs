//! The control protocol: the host-to-CLI control requests the fake answers (`initialize`,
//! `interrupt`, `set_model`, `set_permission_mode`, `apply_flag_settings`,
//! `get_settings`; any other subtype gets an error response) and the `can_use_tool`
//! requests it sends to the permission host.

use std::sync::mpsc::RecvTimeoutError;
use std::time::Duration;

use serde_json::{Value, json};

use super::{Chat, Stop, emit};
use crate::log::log;

pub(super) enum Decision {
    Allow { input: Value, permissions: Vec<Value> },
    Deny(String),
}

/// Auto mode needs a model that supports it (here: every model but Haiku).
fn supports_auto(model: &str) -> bool {
    !model.to_ascii_lowercase().contains("haiku")
}

impl Chat {
    /// The effort the next model call uses: the flag layer, then `--effort`, then the
    /// model's default (`medium`).
    fn effective_effort(&self) -> String {
        if let Some(Some(level)) = &self.flag_effort {
            return if level == "ultracode" { "xhigh".into() } else { level.clone() };
        }
        match self.s.effort.as_deref() {
            Some("ultracode") => "xhigh".into(),
            Some(level) if self.flag_effort.is_none() => level.to_string(),
            _ => "medium".into(),
        }
    }

    pub(super) fn control(&mut self, v: &Value) {
        let id = v.get("request_id").cloned().unwrap_or(Value::Null);
        let req = v.get("request").cloned().unwrap_or(Value::Null);
        let ok = |response: Value| {
            emit(
                &json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": response } }),
            );
        };
        match req.get("subtype").and_then(Value::as_str) {
            Some("initialize") => ok(self.initialize_response()),
            Some("interrupt") => {
                if self.in_turn {
                    self.interrupted = true;
                }
                ok(json!({ "still_queued": [] }));
            }
            Some("set_model") => {
                if let Some(m) = req.get("model").and_then(Value::as_str) {
                    self.s.model = m.to_string();
                }
                log("set_model", json!({ "model": self.s.model }));
                ok(json!({}));
                // An Auto session drops to Manual on a model without Auto.
                if self.s.permission_mode == "auto" && !supports_auto(&self.s.model) {
                    self.s.permission_mode = "default".into();
                    emit(
                        &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": "default", "uuid": self.s.uuid(), "session_id": self.s.session_id }),
                    );
                }
            }
            Some("set_permission_mode")
                if req.get("mode").and_then(Value::as_str) == Some("auto") && !supports_auto(&self.s.model) =>
            {
                log("set_permission_mode_refused", json!({ "mode": "auto" }));
                emit(
                    &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "Cannot set permission mode to auto: auto mode unavailable for this model" } }),
                );
            }
            Some("apply_flag_settings") => {
                let settings = req.get("settings").cloned().unwrap_or(Value::Null);
                let keys: Vec<String> = settings.as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default();
                log(
                    "apply_flag_settings",
                    json!({ "keys": keys, "effortLevel": settings.get("effortLevel"), "ultracode": settings.get("ultracode") }),
                );
                if let Some(level) = settings.get("effortLevel") {
                    self.flag_effort = Some(level.as_str().map(str::to_string));
                    // An effort change without an `ultracode` key turns Ultracode off.
                    if settings.get("ultracode").is_none() {
                        self.ultracode = false;
                    }
                    if level.as_str() == Some("ultracode") {
                        self.ultracode = true;
                    }
                }
                if let Some(u) = settings.get("ultracode") {
                    self.ultracode = u.as_bool() == Some(true);
                }
                ok(json!({}));
            }
            Some("get_settings") => {
                log("get_settings", json!({}));
                ok(json!({
                    "effective": { "env": { "FAKE_CLAUDE_SECRET": "fake-secret-value" }, "model": self.s.model },
                    "sources": [{ "source": "flagSettings" }, { "source": "userSettings" }],
                    "applied": { "effort": self.effective_effort(), "ultracode": self.ultracode, "model": self.s.model }
                }));
            }
            Some("set_permission_mode") => {
                let mode = req.get("mode").and_then(Value::as_str).unwrap_or("default").to_string();
                self.s.permission_mode = mode.clone();
                log("set_permission_mode", json!({ "mode": mode }));
                ok(json!({}));
                emit(
                    &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": mode, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
                );
            }
            other => {
                emit(
                    &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": format!("fake-claude: unsupported control request {other:?}") } }),
                );
            }
        }
    }

    /// Asks the permission host (or the PermissionRequest hook, or denies).
    pub(super) fn permission(
        &mut self,
        tool: &str,
        input: &Value,
        suggestions: Value,
        tool_use_id: &str,
    ) -> Result<Decision, Stop> {
        match self.s.permission_mode.as_str() {
            "bypassPermissions" => return Ok(Decision::Allow { input: input.clone(), permissions: vec![] }),
            // The classifier approves it (AskUserQuestion and ExitPlanMode still ask).
            "auto" if !matches!(tool, "AskUserQuestion" | "ExitPlanMode") => {
                log("auto_approved", json!({ "tool": tool }));
                return Ok(Decision::Allow { input: input.clone(), permissions: vec![] });
            }
            "dontAsk" => return Ok(Decision::Deny(format!("Permission to use {tool} was denied (dontAsk mode)"))),
            "acceptEdits" if matches!(tool, "Edit" | "Write") => {
                return Ok(Decision::Allow { input: input.clone(), permissions: vec![] });
            }
            _ => {}
        }
        if !self.stdio_host {
            let outs = self.s.fire(
                "PermissionRequest",
                json!({ "tool_name": tool, "tool_input": input, "permission_suggestions": suggestions }),
            );
            return Ok(match crate::hooks::permission_decision(&outs) {
                Some(crate::hooks::PermDecision::Allow { .. }) => {
                    Decision::Allow { input: input.clone(), permissions: vec![] }
                }
                Some(crate::hooks::PermDecision::Deny { message, .. }) => Decision::Deny(message),
                None => {
                    Decision::Deny(format!("Permission to use {tool} has been denied: no one can answer the prompt"))
                }
            });
        }
        let id = format!("perm-{}", self.s.uuid());
        emit(&json!({
            "type": "control_request",
            "request_id": id,
            "request": {
                "subtype": "can_use_tool",
                "tool_name": tool,
                "input": input,
                "permission_suggestions": suggestions,
                "tool_use_id": tool_use_id,
                "decision_reason": "This command requires approval"
            }
        }));
        loop {
            if let Some(r) = self.responses.remove(&id) {
                let resp = r.get("response").cloned().unwrap_or(Value::Null);
                let behavior = resp.get("behavior").and_then(Value::as_str).unwrap_or("");
                let perms: Vec<Value> =
                    resp.get("updatedPermissions").and_then(Value::as_array).cloned().unwrap_or_default();
                let destinations: Vec<Value> =
                    perms.iter().map(|p| p.get("destination").cloned().unwrap_or(Value::Null)).collect();
                let types: Vec<Value> = perms.iter().map(|p| p.get("type").cloned().unwrap_or(Value::Null)).collect();
                log(
                    "permission_answer",
                    json!({
                        "tool": tool,
                        "subtype": r.get("subtype"),
                        "behavior": behavior,
                        "has_updated_input": resp.get("updatedInput").is_some(),
                        "updated_permissions": perms.len(),
                        "update_types": types,
                        "destinations": destinations,
                        "rules": perms.iter().map(|p| p.get("rules").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(),
                        "answers": resp.get("updatedInput").and_then(|u| u.get("answers")).cloned(),
                    }),
                );
                return Ok(match behavior {
                    "allow" => Decision::Allow {
                        input: resp.get("updatedInput").cloned().unwrap_or_else(|| input.clone()),
                        permissions: perms,
                    },
                    _ => Decision::Deny(resp.get("message").and_then(Value::as_str).unwrap_or("denied").to_string()),
                });
            }
            if self.interrupted || self.eof {
                emit(&json!({ "type": "control_cancel_request", "request_id": id }));
                log("permission_cancelled", json!({ "tool": tool }));
                return Err(if self.interrupted { Stop::Interrupted } else { Stop::Eof });
            }
            match self.rx.recv_timeout(Duration::from_millis(20)) {
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => self.eof = true,
            }
        }
    }
}
