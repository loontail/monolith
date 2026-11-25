//! The stream-json frames of hook runs: `system/hook_started` and `system/hook_response`
//! (agent-sdk__typescript.md, `--include-hook-events`). SessionStart and Setup hooks are
//! reported without the flag; Notification, SessionEnd, PreCompact and PostCompact ones never.

use serde_json::{Value, json};

use crate::hooks::{Outcome, Status, matcher_value};

/// Whether the hooks of `event` are reported (`included`: `--include-hook-events`).
pub fn reported(event: &str, included: bool) -> bool {
    match event {
        "SessionStart" | "Setup" => true,
        "Notification" | "SessionEnd" | "PreCompact" | "PostCompact" => false,
        _ => included,
    }
}

/// `hook_name`: the event and, after a colon, the value its matcher is tested against
/// (`PreToolUse:Write`, `SessionStart:startup`); the event alone when it has none (`Stop`).
pub fn hook_name(event: &str, payload: &Value) -> String {
    match matcher_value(event, payload) {
        Some(value) if !value.is_empty() => format!("{event}:{value}"),
        _ => event.to_string(),
    }
}

/// One run as its frames name it.
pub struct Run<'a> {
    pub id: &'a str,
    pub event: &'a str,
    pub name: &'a str,
    pub session: &'a str,
}

impl Run<'_> {
    fn frame(&self, subtype: &str, uuid: String) -> Value {
        json!({
            "type": "system", "subtype": subtype, "hook_id": self.id, "hook_name": self.name,
            "hook_event": self.event, "uuid": uuid, "session_id": self.session
        })
    }

    pub fn started(&self, uuid: String) -> Value {
        self.frame("hook_started", uuid)
    }

    /// What a hook that still runs has printed.
    pub fn progress(&self, uuid: String, stdout: &str) -> Value {
        let mut v = self.frame("hook_progress", uuid);
        v["output"] = json!(stdout);
        v["stdout"] = json!(stdout);
        v["stderr"] = json!("");
        v
    }

    /// `outcome` is `success`, `error` or `cancelled`.
    pub fn response(&self, uuid: String, outcome: &str, exit_code: Option<i32>, stdout: &str, stderr: &str) -> Value {
        let mut v = self.frame("hook_response", uuid);
        // `output` is what the hook printed, both streams together.
        v["output"] = json!(format!("{stdout}{stderr}"));
        v["stdout"] = json!(stdout);
        v["stderr"] = json!(stderr);
        if let Some(code) = exit_code {
            v["exit_code"] = json!(code);
        }
        v["outcome"] = json!(outcome);
        v
    }

    /// The response to a hook that ran; `None` for one that did not (or runs on, async).
    pub fn outcome(&self, uuid: String, o: &Outcome) -> Option<Value> {
        let outcome = match o.status {
            Status::Success => "success",
            Status::Cancelled | Status::Timeout => "cancelled",
            Status::Blocking | Status::Error => "error",
            Status::Skipped => return None,
        };
        Some(self.response(uuid, outcome, o.exit_code, &o.stdout, &o.stderr))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{hook_name, reported};

    #[test]
    fn a_hook_is_named_after_its_event_and_what_its_matcher_sees() {
        for (event, payload, name) in [
            ("PreToolUse", json!({ "tool_name": "Write" }), "PreToolUse:Write"),
            ("SessionStart", json!({ "source": "startup" }), "SessionStart:startup"),
            ("Elicitation", json!({ "mcp_server_name": "issues" }), "Elicitation:issues"),
            ("SubagentStop", json!({ "agent_type": "Explore" }), "SubagentStop:Explore"),
            ("SubagentStop", json!({}), "SubagentStop"),
            ("Stop", json!({ "tool_name": "Write" }), "Stop"),
            ("UserPromptSubmit", json!({ "prompt": "hello" }), "UserPromptSubmit"),
        ] {
            assert_eq!(hook_name(event, &payload), name);
        }
    }

    #[test]
    fn the_flag_gates_all_but_the_documented_events() {
        for included in [false, true] {
            assert!(reported("SessionStart", included) && reported("Setup", included));
            for never in ["Notification", "SessionEnd", "PreCompact", "PostCompact"] {
                assert!(!reported(never, included), "{never}");
            }
            assert_eq!(reported("PreToolUse", included), included);
        }
    }
}
