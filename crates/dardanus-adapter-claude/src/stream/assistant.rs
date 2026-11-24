//! Model output: `assistant` messages (text, thinking, tool calls, usage) and the
//! streamed `stream_event` deltas and counters of the main conversation.
//!
//! - **Block index (P14).** The CLI sends one `assistant` message per non-empty content
//!   block, before that block's `content_block_stop` (protocol.md §1.5). With partial
//!   messages on, the index is the open `content_block_start`'s, so a skipped (empty)
//!   block does not shift the final text away from its deltas; without them, the count of
//!   earlier blocks of the same message id.
//! - **Usage (P9).** The `assistant` messages carry the `message_start` usage, whose
//!   `output_tokens` is a placeholder. A streamed message's `usageUpdated` comes with its
//!   `message_delta` (the real output count, the input and cache counts from the delta or
//!   else from `message_start`); a message without partial events keeps its own usage.
//! - **Interrupted partials.** A block an interrupt cut arrives as an `assistant` message
//!   with `aborted: true` and the text so far: it is the block's final text, marked
//!   `interrupted`.
//! - **Thinking time (CU-09).** A thinking block's final event carries `startedAt` and
//!   `durationMs` from its `content_block_start`.
//! - **Tool input (E3).** While a `tool_use` block's input streams, transient
//!   `toolInputProgress { toolUseId, name, kind, messageId, blockIndex, bytes, started? }`
//!   events count the bytes (one at the start, then every [`TOOL_INPUT_STEP`] bytes).
//! - **Supersedes (P13).** An `assistant` message whose `supersedes` names earlier message
//!   uuids retracts their items (`messagesRetracted`, reason `superseded`).
//! - **Reports (W3-05).** The answer to a typed `/context` or `/usage` carries a structured
//!   copy (`context_usage`, `usage_report`); its text block's `agentText` carries the
//!   bounded projection as `contextReport` or `usageReport` ([`super::usage`]).

use dardanus_core::{Event, EventKind, EventSource, ItemId, Timestamp};
use serde_json::{Value, json};

use super::tools::tool_kind;
use super::{
    MAX_TEXT_BYTES, Mapped, OpenToolInput, Signal, StreamMapper, TOOL_INPUT_STEP, clean_text, s, truncate, u, usage,
};

/// The structured copy of a `/context` (`context_usage`) or `/usage` (`usage_report`)
/// answer (TS:1763-1771), as the `agentText` field it becomes: `contextReport` or
/// `usageReport` ([`super::usage`]).
fn report(v: &Value) -> Option<(&'static str, Value)> {
    if let Some(c) = v.get("context_usage").filter(|c| c.is_object()) {
        return Some(("contextReport", super::usage::context_usage(c)));
    }
    v.get("usage_report").filter(|r| r.is_object()).map(|r| ("usageReport", super::usage::usage_report(r)))
}

impl StreamMapper {
    /// `usageUpdated` for one main-conversation API response, when it changed.
    fn usage_updated(&mut self, us: &Value, model: Option<&str>, ts: Timestamp, out: &mut Mapped) {
        let total = u(us, "input_tokens")
            + u(us, "cache_read_input_tokens")
            + u(us, "cache_creation_input_tokens")
            + u(us, "output_tokens");
        self.context_tokens = Some(total);
        if let Some(m) = model.filter(|m| !m.is_empty()) {
            self.context_model = Some(m.to_string());
        }
        let usage = usage(us);
        if self.last_usage.as_ref() != Some(&usage) {
            self.last_usage = Some(usage.clone());
            out.events.push(self.event(
                ts,
                EventKind::UsageUpdated,
                json!({ "usage": usage, "contextTokens": total, "model": model }),
            ));
        }
    }

    pub(super) fn assistant(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let message = v.get("message").cloned().unwrap_or(Value::Null);
        let parent = Self::parent(v);
        let message_id = s(&message, "id")
            .map(str::to_string)
            .or_else(|| s(v, "uuid").map(str::to_string))
            .unwrap_or_else(|| "message".to_string());
        // Streamed: its `message_start` was seen (main conversation, partial messages on).
        let streamed = parent.is_none() && self.stream_message.as_deref() == Some(message_id.as_str());
        if parent.is_none() {
            out.signals.push(Signal::Activity);
            if let Some(us) = message.get("usage").filter(|u| u.is_object()) {
                if streamed {
                    // A placeholder output count: the message's `message_delta` reports it.
                    if self.stream_usage.is_none() {
                        self.stream_usage = Some(us.clone());
                    }
                } else {
                    let model = s(&message, "model").map(str::to_string);
                    self.usage_updated(us, model.as_deref(), ts, out);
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
        let superseded = self.retract(v.get("supersedes"));
        self.retracted_event(ts, superseded, "superseded", out);
        let aborted = v.get("aborted").and_then(Value::as_bool) == Some(true);
        let base = *self.blocks.get(&message_id).unwrap_or(&0);
        let blocks = message.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
        // One block per message, streamed: the open block's index (P14).
        let open = if streamed && blocks.len() == 1 { self.open_block } else { None };
        let mut next = base;
        let mut items: Vec<String> = Vec::new();
        // The `/context` and `/usage` answers (main conversation only): their structured
        // copy rides on the message's text block, which shows it as a table (W3-05).
        let mut report = if parent.is_none() { report(v) } else { None };
        for (i, block) in blocks.iter().enumerate() {
            let index = open.map_or(base + i, |o| usize::try_from(o).unwrap_or(base + i));
            next = next.max(index + 1);
            let with_parent = |mut p: Value| {
                if let Some(pid) = &parent {
                    p["parentToolUseId"] = Value::String(pid.clone());
                }
                if aborted {
                    p["interrupted"] = Value::Bool(true);
                }
                p
            };
            let item = format!("{message_id}:{index}");
            match s(block, "type") {
                Some("text") => {
                    let text = s(block, "text").unwrap_or("");
                    let (kept, truncated) = truncate(text, MAX_TEXT_BYTES);
                    let mut p =
                        with_parent(json!({ "messageId": message_id, "blockIndex": index, "text": clean_text(kept) }));
                    if truncated {
                        p["truncated"] = Value::Bool(true);
                    }
                    if let Some((key, value)) = report.take() {
                        p[key] = value;
                    }
                    let mut e = self.event(ts, EventKind::AgentText, p);
                    e.item_id = Some(ItemId::new(item.clone()));
                    out.events.push(e);
                    items.push(item);
                }
                Some(kind @ ("thinking" | "redacted_thinking")) => {
                    let redacted = kind == "redacted_thinking";
                    let text = if redacted { "" } else { s(block, "thinking").unwrap_or("") };
                    let (kept, _) = truncate(text, MAX_TEXT_BYTES);
                    let mut p = with_parent(
                        json!({ "messageId": message_id, "blockIndex": index, "text": clean_text(kept), "redacted": redacted }),
                    );
                    if open.is_some()
                        && let Some((at, started)) = self.thinking_started
                        && usize::try_from(at).ok() == Some(index)
                    {
                        p["startedAt"] = json!(started.0);
                        p["durationMs"] = json!((ts.0 - started.0).max(0));
                    }
                    let mut e = self.event(ts, EventKind::AgentThinking, p);
                    e.item_id = Some(ItemId::new(item.clone()));
                    out.events.push(e);
                    items.push(item);
                }
                Some("tool_use" | "server_tool_use" | "mcp_tool_use") => {
                    if let Some(id) = s(block, "id").filter(|id| !id.is_empty()) {
                        items.push(id.to_string());
                    }
                    if self.open_tool.as_ref().is_some_and(|t| Some(t.index) == open) {
                        // Its input is complete: `toolCallStarted` takes over.
                        self.open_tool = None;
                    }
                    self.tool_use(block, parent.as_deref(), ts, out);
                }
                Some(t) if t.ends_with("_tool_result") => {
                    self.tool_result(block, None, parent.as_deref(), ts, out);
                }
                _ => {}
            }
        }
        if !blocks.is_empty() {
            self.blocks.insert(message_id, next);
        }
        if let Some(uuid) = s(v, "uuid") {
            self.remember_uuid(uuid, items);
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
                self.end_stream_message();
                let message = e.get("message");
                self.stream_message = message.and_then(|m| s(m, "id")).map(str::to_string);
                self.stream_usage = message.and_then(|m| m.get("usage")).filter(|u| u.is_object()).cloned();
                self.stream_model = message.and_then(|m| s(m, "model")).map(str::to_string);
            }
            Some("content_block_start") if parent.is_none() => {
                let block = e.get("content_block").unwrap_or(&Value::Null);
                let index = e.get("index").and_then(Value::as_u64).unwrap_or(0);
                self.open_block = Some(index);
                let message_id = self.stream_message.clone().unwrap_or_else(|| "message".into());
                match s(block, "type") {
                    Some("thinking" | "redacted_thinking") => {
                        // A thinking block began: the chat shows it at once, before any text
                        // (the text is often omitted) or the final block arrives.
                        self.open_thinking = Some(index);
                        self.thinking_started = Some((index, ts));
                        out.events.push(self.event(
                            ts,
                            EventKind::AgentThinkingProgress,
                            json!({ "messageId": message_id, "blockIndex": index, "estimatedTokens": 0, "started": true }),
                        ));
                    }
                    Some("tool_use" | "server_tool_use" | "mcp_tool_use") => {
                        // The call's input streams now (minutes for a long Write): a
                        // provisional row with the bytes so far (E3).
                        let id = s(block, "id").unwrap_or("").to_string();
                        let name = s(block, "name").unwrap_or("");
                        let (kind, _) = tool_kind(name);
                        let mut p = json!({ "toolUseId": id, "name": clean_text(name), "kind": kind, "messageId": message_id, "blockIndex": index, "bytes": 0, "started": true });
                        if let Some(server) = tool_kind(name).1 {
                            p["mcpServer"] = Value::String(clean_text(&server));
                        }
                        let mut ev = self.event(ts, EventKind::ToolInputProgress, p);
                        if !id.is_empty() {
                            ev.item_id = Some(ItemId::new(id.clone()));
                        }
                        out.events.push(ev);
                        self.open_tool = Some(OpenToolInput { index, tool_use_id: id, bytes: 0, reported: 0 });
                    }
                    _ => {}
                }
            }
            Some("content_block_stop") => {
                let index = e.get("index").and_then(Value::as_u64);
                if index.is_some() && index == self.open_thinking {
                    self.open_thinking = None;
                }
                if parent.is_none() {
                    if index.is_some() && index == self.open_block {
                        self.open_block = None;
                    }
                    if self.open_tool.as_ref().is_some_and(|t| Some(t.index) == index) {
                        self.open_tool = None;
                    }
                }
            }
            Some("message_delta") if parent.is_none() => {
                // The real output count of this API response so far (the `assistant`
                // messages carry only the start placeholder).
                let delta_usage = e.get("usage").filter(|u| u.is_object());
                if let Some(tokens) = delta_usage.and_then(|us| us.get("output_tokens")).and_then(Value::as_u64) {
                    let message_id = self.stream_message.clone().unwrap_or_else(|| "message".into());
                    out.events.push(self.event(
                        ts,
                        EventKind::OutputProgress,
                        json!({ "messageId": message_id, "outputTokens": tokens }),
                    ));
                    // The stored usage of the response: input and cache from the delta, else
                    // from its start; the output from the delta (P9).
                    let start = self.stream_usage.clone().unwrap_or(Value::Null);
                    let pick = |key: &str| {
                        delta_usage
                            .and_then(|d| d.get(key))
                            .and_then(Value::as_u64)
                            .or_else(|| start.get(key).and_then(Value::as_u64))
                            .unwrap_or(0)
                    };
                    let combined = json!({
                        "input_tokens": pick("input_tokens"),
                        "cache_read_input_tokens": pick("cache_read_input_tokens"),
                        "cache_creation_input_tokens": pick("cache_creation_input_tokens"),
                        "output_tokens": tokens,
                    });
                    let model = self.stream_model.clone();
                    self.usage_updated(&combined, model.as_deref(), ts, out);
                }
            }
            Some("content_block_delta") => {
                let Some(delta) = e.get("delta") else { return };
                let index = e.get("index").and_then(Value::as_u64).unwrap_or(0);
                let message_id = self.stream_message.clone().unwrap_or_else(|| "message".into());
                let (kind, text) = match s(delta, "type") {
                    Some("text_delta") => (EventKind::AgentTextDelta, s(delta, "text")),
                    Some("thinking_delta") => (EventKind::AgentThinkingDelta, s(delta, "thinking")),
                    Some("input_json_delta") if parent.is_none() => {
                        self.tool_input_delta(index, s(delta, "partial_json").unwrap_or(""), ts, out);
                        return;
                    }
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

    /// More input of the streaming tool call: a progress event every [`TOOL_INPUT_STEP`]
    /// bytes (E3).
    fn tool_input_delta(&mut self, index: u64, partial: &str, ts: Timestamp, out: &mut Mapped) {
        let Some(tool) = self.open_tool.as_mut().filter(|t| t.index == index) else { return };
        tool.bytes += partial.len();
        if tool.bytes - tool.reported < TOOL_INPUT_STEP {
            return;
        }
        tool.reported = tool.bytes;
        let (id, bytes) = (tool.tool_use_id.clone(), tool.bytes);
        let mut e = self.event(ts, EventKind::ToolInputProgress, json!({ "toolUseId": id, "bytes": bytes }));
        if !id.is_empty() {
            e.item_id = Some(ItemId::new(id));
        }
        out.events.push(e);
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
        // Streamed: its usage is the start placeholder, stored with `message_delta` (P9).
        assert_eq!(kinds(&a), vec![EventKind::AgentThinking]);
        assert_eq!(a.events[0].payload["blockIndex"], 0);
        let b = m.map(&json!({ "type": "assistant", "message": { "id": "msg_1", "content": [{ "type": "text", "text": "Hello" }], "usage": { "input_tokens": 10, "output_tokens": 2 } }, "parent_tool_use_id": null }), Timestamp(5));
        assert_eq!(kinds(&b), vec![EventKind::AgentText]);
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
        assert_eq!(kinds(&out), vec![EventKind::OutputProgress, EventKind::UsageUpdated]);
        assert_eq!(out.events[0].payload, json!({ "messageId": "msg_1", "outputTokens": 1131 }));
        assert!(out.events[0].kind.is_transient());
        let text = m.map(&json!({ "type": "stream_event", "event": { "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } }, "parent_tool_use_id": null }), Timestamp(7));
        assert!(text.events.is_empty(), "only thinking blocks open a live row");
        assert!(m.map(&json!({ "type": "command_lifecycle", "state": "started" }), Timestamp(8)).events.is_empty());
        let done = m.map(&json!({ "type": "result", "subtype": "success", "usage": { "input_tokens": 1, "output_tokens": 1131, "output_tokens_details": { "thinking_tokens": 820 } } }), Timestamp(9));
        assert_eq!(done.events[0].payload["usage"]["thinking"], 820);
    }

    fn ev(event: Value) -> Value {
        json!({ "type": "stream_event", "event": event, "parent_tool_use_id": null })
    }

    /// P9: the `assistant` usage is the `message_start` placeholder (CT:300-304; REAL 8
    /// against 1131); the stored count comes with `message_delta`.
    #[test]
    fn output_tokens_come_from_message_delta_not_the_placeholder() {
        let mut m = mapper();
        let start_usage = json!({ "input_tokens": 100, "cache_read_input_tokens": 40, "cache_creation_input_tokens": 0, "output_tokens": 8 });
        m.map(&ev(json!({ "type": "message_start", "message": { "id": "msg_1", "model": "claude-opus-5-5", "usage": start_usage } })), Timestamp(1));
        m.map(
            &ev(json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } })),
            Timestamp(2),
        );
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "msg_1", "model": "claude-opus-5-5", "content": [{ "type": "text", "text": "Hi" }], "usage": start_usage, "stop_reason": null }, "parent_tool_use_id": null }), Timestamp(3));
        assert_eq!(kinds(&a), vec![EventKind::AgentText], "no usage from the placeholder");
        m.map(&ev(json!({ "type": "content_block_stop", "index": 0 })), Timestamp(4));
        let d = m.map(&ev(json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn" }, "usage": { "output_tokens": 1131 } })), Timestamp(5));
        assert_eq!(kinds(&d), vec![EventKind::OutputProgress, EventKind::UsageUpdated]);
        assert_eq!(
            d.events[1].payload["usage"],
            json!({ "input": 100, "output": 1131, "cacheRead": 40, "cacheWrite": 0 })
        );
        assert_eq!(d.events[1].payload["contextTokens"], 1271);
        assert_eq!(d.events[1].payload["model"], "claude-opus-5-5");
        assert!(!d.events[1].kind.is_transient());
        // Without partial messages the message's own usage is all there is.
        let mut m = mapper();
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "m2", "content": [], "usage": { "input_tokens": 5, "output_tokens": 7 } } }), Timestamp(1));
        assert_eq!(kinds(&a), vec![EventKind::UsageUpdated]);
        assert_eq!(a.events[0].payload["usage"]["output"], 7);
    }

    /// P14 (Q16): one `assistant` per non-empty block, before its `content_block_stop`
    /// (SO:99-120); an empty block sends none, so counting messages would shift the index.
    #[test]
    fn the_block_index_is_the_open_content_block_start() {
        let mut m = mapper();
        m.map(&ev(json!({ "type": "message_start", "message": { "id": "msg_1" } })), Timestamp(1));
        // Block 0 is empty: a start and a stop, no assistant message.
        m.map(
            &ev(json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } })),
            Timestamp(2),
        );
        m.map(&ev(json!({ "type": "content_block_stop", "index": 0 })), Timestamp(3));
        m.map(
            &ev(json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } })),
            Timestamp(4),
        );
        let d = m.map(
            &ev(json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "text_delta", "text": "Hel" } })),
            Timestamp(5),
        );
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "msg_1", "content": [{ "type": "text", "text": "Hello" }] }, "parent_tool_use_id": null }), Timestamp(6));
        assert_eq!(d.events[0].payload["blockIndex"], 1);
        assert_eq!(a.events[0].payload["blockIndex"], 1, "the same block as its deltas");
        assert_eq!(a.events[0].item_id.as_ref().unwrap().as_str(), "msg_1:1");
        m.map(&ev(json!({ "type": "content_block_stop", "index": 1 })), Timestamp(7));
        // Without partial messages: the count of earlier blocks of the message.
        let mut m = mapper();
        m.map(
            &json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "text", "text": "a" }] } }),
            Timestamp(1),
        );
        let b = m.map(
            &json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "text", "text": "b" }] } }),
            Timestamp(2),
        );
        assert_eq!(b.events[0].payload["blockIndex"], 1);
    }

    /// STATUS "partial text lost after a reload" (F7): the cut block arrives as an
    /// `assistant` with `aborted: true` and the text so far (TS:1751).
    #[test]
    fn an_aborted_partial_is_the_final_text_marked_interrupted() {
        let mut m = mapper();
        m.map(&ev(json!({ "type": "message_start", "message": { "id": "msg_1" } })), Timestamp(1));
        m.map(
            &ev(json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } })),
            Timestamp(2),
        );
        let a = m.map(&json!({ "type": "assistant", "aborted": true, "message": { "id": "msg_1", "content": [{ "type": "text", "text": "Once upon a" }], "stop_reason": null }, "parent_tool_use_id": null }), Timestamp(3));
        assert_eq!(kinds(&a), vec![EventKind::AgentText]);
        assert_eq!(
            a.events[0].payload,
            json!({ "messageId": "msg_1", "blockIndex": 0, "text": "Once upon a", "interrupted": true })
        );
        assert!(!a.events[0].kind.is_transient(), "stored: it survives a reload");
    }

    /// CU-09: a thinking block's time runs from its `content_block_start`.
    #[test]
    fn a_thinking_block_carries_its_start_and_duration() {
        let mut m = mapper();
        m.map(&ev(json!({ "type": "message_start", "message": { "id": "msg_1" } })), Timestamp(1_000));
        m.map(&ev(json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "" } })), Timestamp(1_010));
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "msg_1", "content": [{ "type": "thinking", "thinking": "", "signature": "s" }] }, "parent_tool_use_id": null }), Timestamp(5_260));
        assert_eq!(a.events[0].payload["startedAt"], 1_010);
        assert_eq!(a.events[0].payload["durationMs"], 4_250);
        // A block without a start of its own has neither.
        let b = m.map(&json!({ "type": "assistant", "message": { "id": "m2", "content": [{ "type": "thinking", "thinking": "" }] } }), Timestamp(6_000));
        assert!(b.events[0].payload.get("durationMs").is_none());
    }

    /// E3: `content_block_start` (tool_use) and `input_json_delta` (protocol.md §1.5).
    #[test]
    fn a_streaming_tool_input_counts_its_bytes() {
        let mut m = mapper();
        m.map(&ev(json!({ "type": "message_start", "message": { "id": "msg_1" } })), Timestamp(1));
        let s0 = m.map(&ev(json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "tool_use", "id": "toolu_1", "name": "Write", "input": {} } })), Timestamp(2));
        assert_eq!(kinds(&s0), vec![EventKind::ToolInputProgress]);
        assert!(s0.events[0].kind.is_transient());
        assert_eq!(
            s0.events[0].payload,
            json!({ "toolUseId": "toolu_1", "name": "Write", "kind": "write", "messageId": "msg_1", "blockIndex": 0, "bytes": 0, "started": true })
        );
        let piece = "x".repeat(600);
        let d1 = m.map(&ev(json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "input_json_delta", "partial_json": piece } })), Timestamp(3));
        assert!(d1.events.is_empty(), "below the step");
        let d2 = m.map(&ev(json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "input_json_delta", "partial_json": piece } })), Timestamp(4));
        assert_eq!(d2.events[0].payload, json!({ "toolUseId": "toolu_1", "bytes": 1200 }));
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "msg_1", "content": [{ "type": "tool_use", "id": "toolu_1", "name": "Write", "input": { "file_path": "a" } }] }, "parent_tool_use_id": null }), Timestamp(5));
        assert_eq!(kinds(&a), vec![EventKind::ToolCallStarted]);
        let late = m.map(&ev(json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "input_json_delta", "partial_json": "x".repeat(2000) } })), Timestamp(6));
        assert!(late.events.is_empty(), "the call's own row took over");
    }

    /// P13: `assistant.supersedes` (protocol.md §1.4) names earlier message uuids.
    #[test]
    fn a_superseding_message_retracts_the_earlier_items() {
        let mut m = mapper();
        m.map(&json!({ "type": "assistant", "uuid": "u-old", "message": { "id": "m1", "content": [{ "type": "text", "text": "draft" }] } }), Timestamp(1));
        let b = m.map(&json!({ "type": "assistant", "uuid": "u-new", "supersedes": ["u-old", "u-unknown"], "message": { "id": "m2", "content": [{ "type": "text", "text": "final" }] } }), Timestamp(2));
        assert_eq!(kinds(&b), vec![EventKind::Other("messagesRetracted".into()), EventKind::AgentText]);
        assert_eq!(b.events[0].payload, json!({ "itemIds": ["m1:0"], "reason": "superseded" }));
        let again = m.map(
            &json!({ "type": "assistant", "supersedes": ["u-old"], "message": { "id": "m3", "content": [] } }),
            Timestamp(3),
        );
        assert!(again.events.is_empty(), "retracted once");
    }
    /// W3-05: a typed `/context` or `/usage` answer carries its structured copy on the text
    /// block (TS:1763-1771); a subagent's message does not, nor does an ordinary one.
    #[test]
    fn context_and_usage_answers_carry_their_reports() {
        let mut m = mapper();
        let ctx = m.map(&json!({
            "type": "assistant", "parent_tool_use_id": null,
            "message": { "id": "m1", "content": [{ "type": "text", "text": "| Category | Tokens |" }] },
            "context_usage": { "model": "claude-opus-5-5", "total_tokens": 42_000, "raw_max_tokens": 200_000, "percentage": 21,
                "categories": [{ "name": "Messages", "tokens": 38_000, "kind": "used" }],
                "mcp_tools": [], "memory_files": [{ "path": r"C:\src\CLAUDE.md", "type": "Project", "tokens": 800 }], "agents": [] }
        }), Timestamp(1));
        let p = &ctx.events[0].payload;
        assert_eq!(p["text"], "| Category | Tokens |", "the text stays for search and copy");
        assert_eq!(p["contextReport"]["totalTokens"], 42_000);
        assert_eq!(p["contextReport"]["memoryFiles"][0]["tokens"], 800);
        let usage = m.map(&json!({
            "type": "assistant", "message": { "id": "m2", "content": [{ "type": "text", "text": "Session: 34% used" }] },
            "usage_report": { "session": { "total_cost_usd": 0.5 }, "rate_limits": { "limits": [{ "kind": "session", "group": "session", "percent": 34, "resets_at": null, "severity": "normal", "is_active": true }] } }
        }), Timestamp(2));
        assert_eq!(usage.events[0].payload["usageReport"]["limits"][0]["percent"], 34.0);
        let sub = m.map(&json!({
            "type": "assistant", "parent_tool_use_id": "toolu_9",
            "message": { "id": "m3", "content": [{ "type": "text", "text": "x" }] }, "context_usage": { "total_tokens": 1 }
        }), Timestamp(3));
        assert!(sub.events[0].payload.get("contextReport").is_none());
        let plain = m.map(
            &json!({ "type": "assistant", "message": { "id": "m4", "content": [{ "type": "text", "text": "hi" }] } }),
            Timestamp(4),
        );
        let keys: Vec<&String> = plain.events[0].payload.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["blockIndex", "messageId", "text"]);
    }
}
