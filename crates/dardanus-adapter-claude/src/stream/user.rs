//! `user` messages: tool results (bounded for storage) and user text the CLI emits
//! itself (subagent prompts, synthetic and injected messages).
//!
//! An Agent call that returns `tool_use_result.status` `async_launched` (a background
//! subagent, the `-p` default) or `remote_launched` (a cloud session) has not ended: its
//! `toolCallFinished` carries `background` and no `subagentStopped` follows; the
//! subagent ends with its task's `system/task_notification` (`tasks.rs`, `taskEnded`;
//! W2-13, CU-05 = BT-13).

use dardanus_core::{EventKind, ItemId, Timestamp};
use serde_json::{Value, json};

use super::tools::is_subagent_tool;
use super::{MAX_RESULT_BYTES, Mapped, StreamMapper, clean_text, s, truncate};

/// How a background Agent launch reports itself: `(status, task id)`, where the task id is
/// `agentId` (`async_launched`) or `taskId` (`remote_launched`), or None for any other
/// result (a `completed` report, no structured result).
fn background_launch(structured: Option<&Value>) -> Option<(&'static str, Option<String>)> {
    let r = structured?;
    let status = match s(r, "status")? {
        "async_launched" => "async_launched",
        "remote_launched" => "remote_launched",
        _ => return None,
    };
    let task = s(r, "agentId").or_else(|| s(r, "taskId")).filter(|t| !t.is_empty()).map(clean_text);
    Some((status, task))
}

/// The text of a tool result's `content` (a string or text blocks), the number of image
/// blocks, and the total text size.
fn result_text(content: Option<&Value>) -> (String, usize) {
    match content {
        Some(Value::String(t)) => (t.clone(), 0),
        Some(Value::Array(blocks)) => {
            let mut text = String::new();
            let mut images = 0;
            for b in blocks {
                match s(b, "type") {
                    Some("text") => {
                        if !text.is_empty() {
                            text.push('\n');
                        }
                        text.push_str(s(b, "text").unwrap_or(""));
                    }
                    Some("image") => images += 1,
                    _ => {}
                }
            }
            (text, images)
        }
        Some(other) if !other.is_null() => (other.to_string(), 0),
        _ => (String::new(), 0),
    }
}

/// The bounded result payload of `toolCallFinished`.
pub fn result_payload(content: Option<&Value>) -> Value {
    let (text, images) = result_text(content);
    let bytes = text.len();
    let (kept, truncated) = truncate(&text, MAX_RESULT_BYTES);
    let mut r = json!({ "text": clean_text(kept), "truncated": truncated, "bytes": bytes });
    if images > 0 {
        r["images"] = json!(images);
    }
    r
}

impl StreamMapper {
    /// One `tool_result` block; `structured` is the message's `tool_use_result`.
    pub(super) fn tool_result(&mut self, block: &Value, structured: Option<&Value>, ts: Timestamp, out: &mut Mapped) {
        let id = s(block, "tool_use_id").unwrap_or("").to_string();
        let call = self.tools.remove(&id);
        let is_error = block.get("is_error").and_then(Value::as_bool).unwrap_or(false);
        let subagent = call.as_ref().is_some_and(|c| is_subagent_tool(&c.name));
        let background = if subagent && !is_error { background_launch(structured) } else { None };
        let mut e = if is_error {
            let (text, _) = result_text(block.get("content"));
            let (kept, _) = truncate(&text, MAX_RESULT_BYTES);
            self.event(ts, EventKind::ToolCallFailed, json!({ "toolUseId": id, "error": clean_text(kept) }))
        } else {
            let mut p = json!({ "toolUseId": id, "result": result_payload(block.get("content")) });
            if let Some(c) = &call {
                p["durationMs"] = json!((ts.0 - c.started.0).max(0));
            }
            if let Some((status, task)) = &background {
                p["background"] = json!({ "status": status, "taskId": task });
            }
            self.event(ts, EventKind::ToolCallFinished, p)
        };
        e.item_id = Some(ItemId::new(id.clone()));
        if let Some((_, task)) = &background {
            // Launched, not ended: the subagent runs on until its task's notification.
            self.background.insert(task.clone().unwrap_or_else(|| id.clone()), id.clone());
        } else if let Some(c) = &call
            && subagent
        {
            out.events.push(self.event(
                ts,
                EventKind::SubagentStopped,
                json!({ "toolUseId": id, "agentType": c.agent_type, "description": c.description, "failed": is_error }),
            ));
        }
        out.events.push(e);
    }

    pub(super) fn user(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        if v.get("isReplay").and_then(Value::as_bool) == Some(true) {
            return;
        }
        let parent = Self::parent(v);
        let content = v.get("message").and_then(|m| m.get("content"));
        let mut texts = Vec::new();
        match content {
            Some(Value::String(t)) => texts.push(t.clone()),
            Some(Value::Array(blocks)) => {
                for b in blocks {
                    match s(b, "type") {
                        Some("tool_result") => self.tool_result(b, v.get("tool_use_result"), ts, out),
                        Some("text") => texts.push(s(b, "text").unwrap_or("").to_string()),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
        if texts.is_empty() {
            return;
        }
        let text = texts.join("\n");
        let (kept, truncated) = truncate(&text, MAX_RESULT_BYTES);
        let name = if parent.is_some() { "subagentPrompt" } else { "userMessage" };
        out.events.push(self.event(
            ts,
            EventKind::Other(name.into()),
            json!({
                "text": clean_text(kept),
                "truncated": truncated,
                "parentToolUseId": parent,
                "synthetic": v.get("isSynthetic").and_then(Value::as_bool).unwrap_or(false),
                "origin": v.get("origin").and_then(|o| o.get("kind")).cloned().unwrap_or(Value::Null),
            }),
        ));
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::mapper;
    use crate::stream::*;

    #[test]
    fn large_results_are_truncated_for_storage() {
        let big = "x".repeat(MAX_RESULT_BYTES + 10);
        let p = result_payload(Some(&Value::String(big)));
        assert_eq!(p["truncated"], true);
        assert_eq!(p["bytes"], MAX_RESULT_BYTES + 10);
        assert_eq!(p["text"].as_str().unwrap().len(), MAX_RESULT_BYTES);
        let mut m = mapper();
        let huge = json!({ "content": "y".repeat(MAX_INPUT_BYTES + 1) });
        let e = m.map(&json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "w", "name": "Write", "input": huge }] } }), Timestamp(1));
        assert_eq!(e.events[0].payload["inputTruncated"], true);
    }
}
