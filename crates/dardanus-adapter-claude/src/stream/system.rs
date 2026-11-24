//! `system` messages other than `init` and the task frames: status and compaction,
//! permission denials, API retries, notifications, slash-command changes, thinking
//! progress.

use dardanus_core::{EventKind, Timestamp};
use serde_json::{Value, json};

use super::{KNOWN_QUIET, Mapped, Signal, StreamMapper, clean_text, commands, s, u};

impl StreamMapper {
    pub(super) fn system(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let sub = s(v, "subtype").unwrap_or("");
        match sub {
            "init" => self.init(v, ts, out),
            "status" => {
                let compacting = s(v, "status") == Some("compacting");
                if compacting && !self.compacting {
                    self.compacting = true;
                    out.events.push(self.event(ts, EventKind::CompactionStarted, json!({})));
                } else if !compacting && self.compacting && v.get("status").is_some_and(Value::is_null) {
                    self.compacting = false;
                    out.events.push(self.event(ts, EventKind::CompactionFinished, json!({})));
                }
                if let Some(mode) = s(v, "permissionMode") {
                    out.events.push(self.event(
                        ts,
                        EventKind::Other("permissionModeChanged".into()),
                        json!({ "permissionMode": mode }),
                    ));
                    out.signals.push(Signal::PermissionMode(mode.to_string()));
                }
            }
            "compact_boundary" => {
                let meta = v.get("compact_metadata").cloned().unwrap_or(Value::Null);
                if !self.compacting {
                    out.events.push(self.event(
                        ts,
                        EventKind::CompactionStarted,
                        json!({ "trigger": s(&meta, "trigger") }),
                    ));
                }
                self.compacting = false;
                out.events.push(self.event(
                    ts,
                    EventKind::CompactionFinished,
                    json!({ "trigger": s(&meta, "trigger"), "preTokens": meta.get("pre_tokens") }),
                ));
            }
            "permission_denied" => {
                out.events.push(self.event(
                    ts,
                    EventKind::Other("permissionDenied".into()),
                    json!({
                        "toolUseId": s(v, "tool_use_id"),
                        "toolName": s(v, "tool_name"),
                        "message": s(v, "message").map(clean_text),
                        "reason": s(v, "decision_reason_type"),
                    }),
                ));
            }
            "api_retry" => {
                out.events.push(self.event(
                    ts,
                    EventKind::Other("apiRetry".into()),
                    json!({
                        "attempt": v.get("attempt"),
                        "maxRetries": v.get("max_retries"),
                        "retryDelayMs": v.get("retry_delay_ms"),
                        "errorStatus": v.get("error_status"),
                        "error": s(v, "error"),
                    }),
                ));
            }
            "informational" | "notification" => {
                let text = s(v, "content").or_else(|| s(v, "message")).map(clean_text);
                out.events.push(self.event(
                    ts,
                    EventKind::Notification,
                    json!({ "message": text, "level": s(v, "level"), "source": sub }),
                ));
            }
            "commands_changed" => {
                out.events.push(self.event(
                    ts,
                    EventKind::Other("commandsChanged".into()),
                    json!({ "commands": commands(v.get("commands")) }),
                ));
            }
            "thinking_tokens" => {
                // The CLI's running estimate for the thinking block that streams now (also
                // when its text is omitted or redacted); main conversation only.
                let mut p = json!({ "estimatedTokens": u(v, "estimated_tokens") });
                if let Some(id) = &self.stream_message {
                    p["messageId"] = Value::String(id.clone());
                }
                if let Some(index) = self.open_thinking {
                    p["blockIndex"] = json!(index);
                }
                out.events.push(self.event(ts, EventKind::AgentThinkingProgress, p));
            }
            "background_tasks_changed" => self.background_tasks(v, ts, out),
            "task_notification" => self.task_notification(v, ts, out),
            other => {
                let key = format!("system/{}", other.chars().take(64).collect::<String>());
                if !KNOWN_QUIET.contains(&key.as_str()) {
                    self.warn_once(&key, ts, out);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    #[test]
    fn compaction_mode_reset_and_abandoned_tools() {
        let mut m = mapper();
        assert_eq!(
            kinds(&m.map(&json!({ "type": "system", "subtype": "status", "status": "compacting" }), Timestamp(1))),
            vec![EventKind::CompactionStarted]
        );
        assert_eq!(kinds(&m.map(&json!({ "type": "system", "subtype": "compact_boundary", "compact_metadata": { "trigger": "auto", "pre_tokens": 9 } }), Timestamp(2))), vec![EventKind::CompactionFinished]);
        assert!(
            m.map(&json!({ "type": "system", "subtype": "status", "status": null }), Timestamp(3)).events.is_empty()
        );
        let mode = m.map(
            &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": "acceptEdits" }),
            Timestamp(3),
        );
        assert_eq!(mode.signals, vec![Signal::PermissionMode("acceptEdits".into())]);
        let reset = m.map(
            &json!({ "type": "conversation_reset", "new_conversation_id": "1e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10" }),
            Timestamp(4),
        );
        assert_eq!(reset.events[0].payload["source"], "reset");
        m.map(&json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "a1", "name": "Agent", "input": {} }] } }), Timestamp(5));
        let gone = m.abandon(Timestamp(6), "processExited");
        let k: Vec<EventKind> = gone.iter().map(|e| e.kind.clone()).collect();
        assert_eq!(k, vec![EventKind::SubagentStopped, EventKind::ToolCallFailed]);
        assert!(m.abandon(Timestamp(7), "x").is_empty());
    }
}
