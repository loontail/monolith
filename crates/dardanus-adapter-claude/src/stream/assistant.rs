//! Model output: `assistant` messages (text, thinking, tool calls, usage) and the
//! streamed `stream_event` deltas and counters of the main conversation.

use dardanus_core::{Event, EventKind, EventSource, ItemId, Timestamp};
use serde_json::{Value, json};

use super::{MAX_TEXT_BYTES, Mapped, Signal, StreamMapper, clean_text, s, truncate, u, usage};

impl StreamMapper {
    pub(super) fn assistant(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let message = v.get("message").cloned().unwrap_or(Value::Null);
        let parent = Self::parent(v);
        let message_id = s(&message, "id")
            .map(str::to_string)
            .or_else(|| s(v, "uuid").map(str::to_string))
            .unwrap_or_else(|| "message".to_string());
        if parent.is_none() {
            out.signals.push(Signal::Activity);
            if let Some(us) = message.get("usage").filter(|u| u.is_object()) {
                let total = u(us, "input_tokens")
                    + u(us, "cache_read_input_tokens")
                    + u(us, "cache_creation_input_tokens")
                    + u(us, "output_tokens");
                self.context_tokens = Some(total);
                let usage = usage(us);
                if self.last_usage.as_ref() != Some(&usage) {
                    self.last_usage = Some(usage.clone());
                    out.events.push(self.event(
                        ts,
                        EventKind::UsageUpdated,
                        json!({ "usage": usage, "contextTokens": total, "model": s(&message, "model") }),
                    ));
                }
            }
        }
        if let Some(err) = s(v, "error") {
            out.events.push(Event::new(
                self.session.clone(),
                ts,
                EventKind::Warning,
                EventSource::Stream,
                json!({ "code": "assistantError", "error": err, "message": format!("Claude Code reported an error: {err}") }),
            ));
        }
        let base = *self.blocks.get(&message_id).unwrap_or(&0);
        let blocks = message.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
        for (i, block) in blocks.iter().enumerate() {
            let index = base + i;
            let with_parent = |mut p: Value| {
                if let Some(pid) = &parent {
                    p["parentToolUseId"] = Value::String(pid.clone());
                }
                p
            };
            match s(block, "type") {
                Some("text") => {
                    let text = s(block, "text").unwrap_or("");
                    let (kept, truncated) = truncate(text, MAX_TEXT_BYTES);
                    let mut p =
                        with_parent(json!({ "messageId": message_id, "blockIndex": index, "text": clean_text(kept) }));
                    if truncated {
                        p["truncated"] = Value::Bool(true);
                    }
                    let mut e = self.event(ts, EventKind::AgentText, p);
                    e.item_id = Some(ItemId::new(format!("{message_id}:{index}")));
                    out.events.push(e);
                }
                Some("thinking") => {
                    let text = s(block, "thinking").unwrap_or("");
                    let (kept, _) = truncate(text, MAX_TEXT_BYTES);
                    let p = with_parent(
                        json!({ "messageId": message_id, "blockIndex": index, "text": clean_text(kept), "redacted": false }),
                    );
                    let mut e = self.event(ts, EventKind::AgentThinking, p);
                    e.item_id = Some(ItemId::new(format!("{message_id}:{index}")));
                    out.events.push(e);
                }
                Some("redacted_thinking") => {
                    let p = with_parent(
                        json!({ "messageId": message_id, "blockIndex": index, "text": "", "redacted": true }),
                    );
                    out.events.push(self.event(ts, EventKind::AgentThinking, p));
                }
                Some("tool_use" | "server_tool_use" | "mcp_tool_use") => {
                    self.tool_use(block, parent.as_deref(), ts, out);
                }
                Some(t) if t.ends_with("_tool_result") => {
                    self.tool_result(block, None, ts, out);
                }
                _ => {}
            }
        }
        if !blocks.is_empty() {
            self.blocks.insert(message_id, base + blocks.len());
        }
    }

    pub(super) fn stream_event(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let Some(e) = v.get("event") else { return };
        let parent = Self::parent(v);
        if parent.is_none() {
            out.signals.push(Signal::Activity);
        }
        match s(e, "type") {
            Some("message_start") => {
                self.stream_message = e.get("message").and_then(|m| s(m, "id")).map(str::to_string);
                self.open_thinking = None;
            }
            Some("content_block_start") if parent.is_none() => {
                let block = e.get("content_block").unwrap_or(&Value::Null);
                if matches!(s(block, "type"), Some("thinking" | "redacted_thinking")) {
                    // A thinking block began: the chat shows it at once, before any text (the
                    // text is often omitted) or the final block arrives.
                    let index = e.get("index").and_then(Value::as_u64).unwrap_or(0);
                    self.open_thinking = Some(index);
                    let message_id = self.stream_message.clone().unwrap_or_else(|| "message".into());
                    out.events.push(self.event(
                        ts,
                        EventKind::AgentThinkingProgress,
                        json!({ "messageId": message_id, "blockIndex": index, "estimatedTokens": 0, "started": true }),
                    ));
                }
            }
            Some("content_block_stop") => {
                let index = e.get("index").and_then(Value::as_u64);
                if index.is_some() && index == self.open_thinking {
                    self.open_thinking = None;
                }
            }
            Some("message_delta") if parent.is_none() => {
                // The real output count of this API response so far (the `assistant`
                // messages carry only the start placeholder).
                if let Some(tokens) = e.get("usage").and_then(|us| us.get("output_tokens")).and_then(Value::as_u64) {
                    let message_id = self.stream_message.clone().unwrap_or_else(|| "message".into());
                    out.events.push(self.event(
                        ts,
                        EventKind::OutputProgress,
                        json!({ "messageId": message_id, "outputTokens": tokens }),
                    ));
                }
            }
            Some("content_block_delta") => {
                let Some(delta) = e.get("delta") else { return };
                let index = e.get("index").and_then(Value::as_u64).unwrap_or(0);
                let message_id = self.stream_message.clone().unwrap_or_else(|| "message".into());
                let (kind, text) = match s(delta, "type") {
                    Some("text_delta") => (EventKind::AgentTextDelta, s(delta, "text")),
                    Some("thinking_delta") => (EventKind::AgentThinkingDelta, s(delta, "thinking")),
                    _ => return,
                };
                let Some(text) = text.filter(|t| !t.is_empty()) else { return };
                let mut p = json!({ "messageId": message_id, "blockIndex": index, "delta": clean_text(text) });
                if let Some(pid) = parent {
                    p["parentToolUseId"] = Value::String(pid);
                }
                out.events.push(self.event(ts, kind, p));
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    #[test]
    fn streamed_and_final_blocks_share_message_id_and_block_index() {
        let mut m = mapper();
        m.map(&json!({ "type": "stream_event", "event": { "type": "message_start", "message": { "id": "msg_1" } }, "parent_tool_use_id": null }), Timestamp(1));
        let d = m.map(&json!({ "type": "stream_event", "event": { "type": "content_block_delta", "index": 0, "delta": { "type": "thinking_delta", "thinking": "hm" } }, "parent_tool_use_id": null }), Timestamp(2));
        assert_eq!(kinds(&d), vec![EventKind::AgentThinkingDelta]);
        assert!(d.events[0].kind.is_transient());
        let d = m.map(&json!({ "type": "stream_event", "event": { "type": "content_block_delta", "index": 1, "delta": { "type": "text_delta", "text": "Hel" } }, "parent_tool_use_id": null }), Timestamp(3));
        assert_eq!(d.events[0].payload, json!({ "messageId": "msg_1", "blockIndex": 1, "delta": "Hel" }));
        // One assistant message per block, same message id.
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "msg_1", "content": [{ "type": "thinking", "thinking": "hm" }], "usage": { "input_tokens": 10, "output_tokens": 2 } }, "parent_tool_use_id": null }), Timestamp(4));
        assert_eq!(kinds(&a), vec![EventKind::UsageUpdated, EventKind::AgentThinking]);
        assert_eq!(a.events[1].payload["blockIndex"], 0);
        let b = m.map(&json!({ "type": "assistant", "message": { "id": "msg_1", "content": [{ "type": "text", "text": "Hello" }], "usage": { "input_tokens": 10, "output_tokens": 2 } }, "parent_tool_use_id": null }), Timestamp(5));
        assert_eq!(kinds(&b), vec![EventKind::AgentText], "same usage: no second usageUpdated");
        assert_eq!(b.events[0].payload, json!({ "messageId": "msg_1", "blockIndex": 1, "text": "Hello" }));
        assert_eq!(b.events[0].item_id.as_ref().unwrap().as_str(), "msg_1:1");
        assert!(b.signals.contains(&Signal::Activity));
    }

    #[test]
    fn thinking_and_output_progress_are_transient_counters() {
        let mut m = mapper();
        m.map(&json!({ "type": "stream_event", "event": { "type": "message_start", "message": { "id": "msg_1" } }, "parent_tool_use_id": null }), Timestamp(1));
        let start = m.map(&json!({ "type": "stream_event", "event": { "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "" } }, "parent_tool_use_id": null }), Timestamp(2));
        assert_eq!(kinds(&start), vec![EventKind::AgentThinkingProgress]);
        assert_eq!(
            start.events[0].payload,
            json!({ "messageId": "msg_1", "blockIndex": 0, "estimatedTokens": 0, "started": true })
        );
        let tok = m.map(&json!({ "type": "system", "subtype": "thinking_tokens", "estimated_tokens": 1200, "estimated_tokens_delta": 40, "user_message_uuid": "u1" }), Timestamp(3));
        assert_eq!(kinds(&tok), vec![EventKind::AgentThinkingProgress]);
        assert_eq!(tok.events[0].payload, json!({ "estimatedTokens": 1200, "messageId": "msg_1", "blockIndex": 0 }));
        assert!(tok.events[0].kind.is_transient());
        m.map(&json!({ "type": "stream_event", "event": { "type": "content_block_stop", "index": 0 }, "parent_tool_use_id": null }), Timestamp(4));
        let later =
            m.map(&json!({ "type": "system", "subtype": "thinking_tokens", "estimated_tokens": 5 }), Timestamp(5));
        assert!(later.events[0].payload.get("blockIndex").is_none(), "no open block after its stop");
        let out = m.map(&json!({ "type": "stream_event", "event": { "type": "message_delta", "delta": { "stop_reason": "end_turn" }, "usage": { "output_tokens": 1131 } }, "parent_tool_use_id": null }), Timestamp(6));
        assert_eq!(kinds(&out), vec![EventKind::OutputProgress]);
        assert_eq!(out.events[0].payload, json!({ "messageId": "msg_1", "outputTokens": 1131 }));
        assert!(out.events[0].kind.is_transient());
        let text = m.map(&json!({ "type": "stream_event", "event": { "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } }, "parent_tool_use_id": null }), Timestamp(7));
        assert!(text.events.is_empty(), "only thinking blocks open a live row");
        assert!(m.map(&json!({ "type": "command_lifecycle", "state": "started" }), Timestamp(8)).events.is_empty());
        let done = m.map(&json!({ "type": "result", "subtype": "success", "usage": { "input_tokens": 1, "output_tokens": 1131, "output_tokens_details": { "thinking_tokens": 820 } } }), Timestamp(9));
        assert_eq!(done.events[0].payload["usage"]["thinking"], 820);
    }
}
