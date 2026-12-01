//! Model output: `assistant` messages (text, thinking, tool calls, usage) and the
//! streamed `stream_event` deltas and counters of the main conversation.
//!
//! - **Block index.** The CLI sends one `assistant` message per non-empty content
//!   block, before that block's `content_block_stop`. With partial
//!   messages on, the index is the open `content_block_start`'s, so a skipped (empty)
//!   block does not shift the final text away from its deltas; without them, the count of
//!   earlier blocks of the same message id.
//! - **Usage.** The `assistant` messages carry the `message_start` usage, whose
//!   `output_tokens` is a placeholder. A streamed message's `usageUpdated` comes with its
//!   `message_delta` (the real output count, the input and cache counts from the delta or
//!   else from `message_start`); a message without partial events keeps its own usage. The
//!   event names its API response (`messageId`), so that a reader counts each one once. A
//!   message whose usage is all zero made no API call (the CLI's own texts): no usage.
//! - **Agent usage.** A message inside a call (a subagent, a forked skill, a workflow's agent)
//!   gives `agentUsage { toolUseId, agentId, messageId, model, usage }`, once per call and
//!   response (again only when its figures change). Its output count is the placeholder: the
//!   CLI streams no `message_delta` of a subagent (b3-background:39 says 7 output tokens,
//!   the result's totals 8).
//! - **Interrupted partials.** A block an interrupt cut arrives as an `assistant` message
//!   with `aborted: true` and the text so far: it is the block's final text, marked
//!   `interrupted`.
//! - **Thinking time.** A thinking block's final event carries `startedAt` and
//!   `durationMs` from its `content_block_start`, and `estimatedTokens`: the last
//!   `system/thinking_tokens` estimate of that block (none came: no field).
//! - **Tool input.** While a `tool_use` block's input streams, transient
//!   `toolInputProgress { toolUseId, name, kind, messageId, blockIndex, bytes, started? }`
//!   events count the bytes (one at the start, then every [`TOOL_INPUT_STEP`] bytes).
//! - **Supersedes.** An `assistant` message whose `supersedes` names earlier message
//!   uuids retracts their items (`messagesRetracted`, reason `superseded`).
//! - **Errors.** A message the CLI flags with an `error` is its own sentence about it, not an
//!   answer: its `agentText` carries the code as `apiError`, and the main conversation's is what
//!   the turn's end says it failed of (`failure.rs`). The `assistantError` warning says `folded`:
//!   a row of the log only.
//! - **Reports.** The answer to a typed `/context` or `/usage` carries a structured
//!   copy (`context_usage`, `usage_report`); its text block's `agentText` carries the
//!   bounded projection as `contextReport` or `usageReport` ([`super::usage`]).
//! - **Entry uuid.** An `agentText` carries `uuid`, the `assistant` line's own uuid as the CLI
//!   wrote it (only when it has a UUID's shape): with partial messages on there is one line per
//!   content block, so it names that block's transcript entry, the point a branch from that
//!   answer resumes at (`--resume-session-at`).

use monolith_core::{Event, EventKind, EventSource, ItemId, Timestamp};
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

/// Responses inside calls whose `agentUsage` is remembered at most (oldest dropped first).
const MAX_AGENT_RESPONSES: usize = 512;

/// Every token of an API usage object, cache reads included.
fn all_tokens(us: &Value) -> u64 {
    u(us, "input_tokens")
        + u(us, "cache_read_input_tokens")
        + u(us, "cache_creation_input_tokens")
        + u(us, "output_tokens")
}

impl StreamMapper {
    /// `usageUpdated` for one main-conversation API response, when it changed.
    fn usage_updated(&mut self, message_id: &str, us: &Value, model: Option<&str>, ts: Timestamp, out: &mut Mapped) {
        let total = all_tokens(us);
        if total == 0 {
            return;
        }
        self.context_tokens = Some(total);
        if let Some(m) = model.filter(|m| !m.is_empty()) {
            self.context_model = Some(m.to_string());
        }
        let usage = usage(us);
        if self.last_usage.as_ref().is_none_or(|(id, last)| id != message_id || *last != usage) {
            self.last_usage = Some((message_id.to_string(), usage.clone()));
            out.events.push(self.event(
                ts,
                EventKind::UsageUpdated,
                json!({ "messageId": message_id, "usage": usage, "contextTokens": total, "model": model }),
            ));
        }
    }

    /// `agentUsage` for one API response inside `call` (module docs), when it is new or its
    /// figures changed.
    fn agent_usage(
        &mut self,
        v: &Value,
        message: &Value,
        call: &str,
        message_id: &str,
        ts: Timestamp,
        out: &mut Mapped,
    ) {
        let Some(us) = message.get("usage").filter(|us| us.is_object() && all_tokens(us) > 0) else { return };
        let usage = usage(us);
        let key = (call.to_string(), message_id.to_string());
        match self.agent_usage.insert(key.clone(), usage.clone()) {
            Some(known) if known == usage => return,
            Some(_) => {}
            None => {
                self.agent_usage_order.push_back(key);
                while self.agent_usage_order.len() > MAX_AGENT_RESPONSES {
                    if let Some(old) = self.agent_usage_order.pop_front() {
                        self.agent_usage.remove(&old);
                    }
                }
            }
        }
        out.events.push(self.event(
            ts,
            EventKind::Other("agentUsage".into()),
            json!({
                "toolUseId": call,
                "agentId": super::tasks::id(v, "agent_id"),
                "messageId": message_id,
                "model": s(message, "model").filter(|m| !m.is_empty()).map(|m| clean_text(truncate(m, 100).0)),
                "usage": usage,
            }),
        ));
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
                    self.usage_updated(&message_id, us, model.as_deref(), ts, out);
                }
            }
        } else if let Some(call) = &parent {
            self.agent_usage(v, &message, call, &message_id, ts, out);
        }
        let blocks = message.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
        let error = s(v, "error").filter(|e| !e.is_empty()).map(|e| clean_text(truncate(e, 64).0));
        if let Some(code) = &error {
            out.events.push(Event::new(
                self.session.clone(),
                ts,
                EventKind::Warning,
                EventSource::Stream,
                json!({
                    "code": "assistantError",
                    "error": code,
                    "folded": true,
                    "message": format!("Claude Code reported an error: {code}"),
                }),
            ));
            if parent.is_none() {
                self.trouble.error(code, blocks.iter().find_map(|b| s(b, "text")).unwrap_or(""));
            }
        }
        let superseded = self.retract(v.get("supersedes"));
        self.retracted_event(ts, superseded, "superseded", out);
        let aborted = v.get("aborted").and_then(Value::as_bool) == Some(true);
        let base = *self.blocks.get(&message_id).unwrap_or(&0);
        // One block per message, streamed: the open block's index.
        let open = if streamed && blocks.len() == 1 { self.open_block } else { None };
        let mut next = base;
        let mut items: Vec<String> = Vec::new();
        // The `/context` and `/usage` answers (main conversation only): their structured
        // copy rides on the message's text block, which shows it as a table.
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
                    if let Some(code) = &error {
                        p["apiError"] = Value::String(code.clone());
                    }
                    if let Some((key, value)) = report.take() {
                        p[key] = value;
                    }
                    if let Some(uuid) = s(v, "uuid").and_then(crate::vendor::entry_uuid) {
                        p["uuid"] = Value::String(uuid.to_string());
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
                        if let Some(tokens) = self.thinking_estimate {
                            p["estimatedTokens"] = json!(tokens);
                        }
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
                        self.thinking_estimate = None;
                        out.events.push(self.event(
                            ts,
                            EventKind::AgentThinkingProgress,
                            json!({ "messageId": message_id, "blockIndex": index, "estimatedTokens": 0, "started": true }),
                        ));
                    }
                    Some("tool_use" | "server_tool_use" | "mcp_tool_use") => {
                        // The call's input streams now (minutes for a long Write): a
                        // provisional row with the bytes so far.
                        let id = s(block, "id").unwrap_or("").to_string();
                        let name = s(block, "name").unwrap_or("");
                        let (kind, _) = tool_kind(name);
                        let mut p = json!({ "toolUseId": id, "name": clean_text(name), "kind": kind, "messageId": message_id, "blockIndex": index, "bytes": 0, "started": true });
                        super::extensions::set_server(&mut p, &self.mcp, name);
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
                    // from its start; the output from the delta.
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
                    self.usage_updated(&message_id, &combined, model.as_deref(), ts, out);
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
    /// bytes.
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
        // Streamed: its usage is the start placeholder, stored with `message_delta`.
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

    /// The `assistant` usage is the `message_start` placeholder (CT:300-304; REAL 8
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

    /// Each response is reported once, by its message id: two with the same figures are two,
    /// the blocks of one are one, and a message of the CLI's own (no API call, all zero) is
    /// none and does not empty the context.
    #[test]
    fn usage_names_its_response() {
        let said = |id: &str, usage: Value| json!({ "type": "assistant", "message": { "id": id, "model": "claude-opus-5-5", "content": [], "usage": usage }, "parent_tool_use_id": null });
        let usage = json!({ "input_tokens": 2, "cache_creation_input_tokens": 100, "output_tokens": 8 });
        let mut m = mapper();
        let a = m.map(&said("m1", usage.clone()), Timestamp(1));
        assert_eq!(
            a.events[0].payload,
            json!({ "messageId": "m1", "model": "claude-opus-5-5", "contextTokens": 110,
                    "usage": { "input": 2, "output": 8, "cacheRead": 0, "cacheWrite": 100 } })
        );
        assert!(m.map(&said("m1", usage.clone()), Timestamp(2)).events.is_empty(), "another block of it");
        let b = m.map(&said("m2", usage), Timestamp(3));
        assert_eq!((kinds(&b), &b.events[0].payload["messageId"]), (vec![EventKind::UsageUpdated], &json!("m2")));
        let own = json!({ "input_tokens": 0, "output_tokens": 0, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0 });
        assert!(m.map(&said("m3", own), Timestamp(4)).events.is_empty());
        let end = m.map(&json!({ "type": "result", "subtype": "success", "result": "x" }), Timestamp(5));
        assert_eq!(end.events[0].payload["contextTokens"], 110);
    }

    /// The streamed message's id names the `message_delta` usage too.
    #[test]
    fn a_streamed_usage_names_its_response() {
        let mut m = mapper();
        for (id, at) in [("msg_1", 1), ("msg_2", 3)] {
            m.map(&ev(json!({ "type": "message_start", "message": { "id": id, "model": "claude-opus-5-5", "usage": { "input_tokens": 3, "output_tokens": 1 } } })), Timestamp(at));
            let d = m.map(
                &ev(json!({ "type": "message_delta", "delta": {}, "usage": { "output_tokens": 40 } })),
                Timestamp(at + 1),
            );
            assert_eq!(kinds(&d), vec![EventKind::OutputProgress, EventKind::UsageUpdated], "{id}");
            assert_eq!(d.events[1].payload["messageId"], id);
        }
    }

    fn agent_usage(m: &Mapped) -> Vec<&Value> {
        m.events.iter().filter(|e| e.kind == EventKind::Other("agentUsage".into())).map(|e| &e.payload).collect()
    }

    /// A subagent's response gives its model and usage once per (call, message id), again only
    /// when the figures change; the main conversation's context does not move.
    #[test]
    fn a_subagents_response_gives_its_model_and_usage_once() {
        let frame = |call: &str, id: &str, block: Value, output: u64| {
            json!({ "type": "assistant", "parent_tool_use_id": call, "agent_id": "a1\u{202e}",
                "message": { "id": id, "model": "claude-haiku-5-5", "content": [block],
                    "usage": { "input_tokens": 2, "cache_creation_input_tokens": 900, "cache_read_input_tokens": 40, "output_tokens": output } } })
        };
        let text = json!({ "type": "text", "text": "hm" });
        let read = json!({ "type": "tool_use", "id": "r1", "name": "Read", "input": { "file_path": "a" } });
        let mut m = mapper();
        let first = m.map(&frame("call_1", "m1", text.clone(), 7), Timestamp(1));
        assert_eq!(kinds(&first), vec![EventKind::Other("agentUsage".into()), EventKind::AgentText]);
        assert_eq!(
            first.events[0].payload,
            json!({ "toolUseId": "call_1", "agentId": "a1", "messageId": "m1", "model": "claude-haiku-5-5",
                    "usage": { "input": 2, "output": 7, "cacheRead": 40, "cacheWrite": 900 } })
        );
        assert!(!first.events[0].kind.is_transient(), "stored: a reload keeps it");
        assert!(!first.signals.contains(&Signal::Activity));
        assert!(
            agent_usage(&m.map(&frame("call_1", "m1", read.clone(), 7), Timestamp(2))).is_empty(),
            "its next block"
        );
        let grown = m.map(&frame("call_1", "m1", text.clone(), 31), Timestamp(3));
        assert_eq!(agent_usage(&grown)[0]["usage"]["output"], 31, "the last figures count");
        assert_eq!(
            agent_usage(&m.map(&frame("call_2", "m1", text.clone(), 31), Timestamp(4))).len(),
            1,
            "another call"
        );
        assert_eq!(
            agent_usage(&m.map(&frame("call_1", "m2", text.clone(), 31), Timestamp(5))).len(),
            1,
            "another response"
        );
        // No usage, or none at all: no event. Without an agent id and a model it still counts.
        let bare = m.map(&json!({ "type": "assistant", "parent_tool_use_id": "call_1", "message": { "id": "m3", "content": [text] } }), Timestamp(6));
        assert!(agent_usage(&bare).is_empty());
        let zero = m.map(&json!({ "type": "assistant", "parent_tool_use_id": "call_1", "message": { "id": "m4", "content": [], "usage": { "input_tokens": 0, "output_tokens": 0 } } }), Timestamp(7));
        assert!(agent_usage(&zero).is_empty());
        let plain = m.map(&json!({ "type": "assistant", "parent_tool_use_id": "call_1", "message": { "id": "m5", "content": [], "usage": { "input_tokens": 1 } } }), Timestamp(8));
        assert_eq!(
            (&agent_usage(&plain)[0]["agentId"], &agent_usage(&plain)[0]["model"]),
            (&Value::Null, &Value::Null)
        );
        // The main conversation has no usage of its own yet.
        let end = m.map(&json!({ "type": "result", "subtype": "success", "result": "x" }), Timestamp(9));
        assert!(end.events[0].payload.get("contextTokens").is_none());
    }

    /// The remembered responses are bounded; the oldest goes first.
    #[test]
    fn the_remembered_agent_responses_are_bounded() {
        let frame = |id: usize| json!({ "type": "assistant", "parent_tool_use_id": "c", "message": { "id": format!("m{id}"), "content": [], "usage": { "input_tokens": 1 } } });
        let mut m = mapper();
        for id in 0..600 {
            assert_eq!(agent_usage(&m.map(&frame(id), Timestamp(1))).len(), 1);
        }
        assert_eq!((m.agent_usage.len(), m.agent_usage_order.len()), (512, 512));
        assert!(agent_usage(&m.map(&frame(599), Timestamp(2))).is_empty(), "remembered");
        assert_eq!(agent_usage(&m.map(&frame(0), Timestamp(2))).len(), 1, "forgotten: reported again");
    }

    /// b3-background:39: the only real subagent frame, with its model and its usage (the
    /// output count is the placeholder: the totals say 8).
    #[test]
    fn the_real_agent_reports_its_model_and_usage() {
        let mut m = mapper();
        let mut seen = Vec::new();
        for l in crate::test_fixtures::recording("b3-background").lines() {
            let r: Value = serde_json::from_str(l).unwrap();
            if r["dir"] == "out" && r["line"].is_object() {
                let out = m.map(&r["line"], Timestamp(1));
                seen.extend(agent_usage(&out).into_iter().cloned());
            }
        }
        assert_eq!(
            seen,
            vec![json!({ "toolUseId": "toolu_0003", "agentId": "a2a24abab4b24dfab", "messageId": "msg_0004",
                "model": "claude-haiku-5-5", "usage": { "input": 2, "output": 7, "cacheRead": 0, "cacheWrite": 20_590 } })]
        );
    }

    /// One `assistant` per non-empty block, before its `content_block_stop`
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

    /// Partial text is not lost after a reload: the cut block arrives as an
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

    /// A thinking block's time runs from its `content_block_start`.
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

    /// `content_block_start` (tool_use) and `input_json_delta`.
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

    /// Each text names its own transcript entry: the uuid of the `assistant` line that carried
    /// its block, as written; one that is no UUID is left out.
    #[test]
    fn a_text_carries_the_uuid_of_its_entry() {
        let mut m = mapper();
        let entry = "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10";
        let a = m.map(&json!({ "type": "assistant", "uuid": entry, "message": { "id": "m1", "content": [{ "type": "text", "text": "Done." }] }, "parent_tool_use_id": null }), Timestamp(1));
        assert_eq!(a.events[0].payload, json!({ "messageId": "m1", "blockIndex": 0, "text": "Done.", "uuid": entry }));
        let sub = m.map(&json!({ "type": "assistant", "uuid": "1e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10", "message": { "id": "m2", "content": [{ "type": "text", "text": "x" }] }, "parent_tool_use_id": "toolu_1" }), Timestamp(2));
        assert_eq!(sub.events[0].payload["uuid"], "1e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10");
        let odd = m.map(&json!({ "type": "assistant", "uuid": "u-1", "message": { "id": "m3", "content": [{ "type": "text", "text": "y" }] } }), Timestamp(3));
        assert!(odd.events[0].payload.get("uuid").is_none());
        let thinking = m.map(&json!({ "type": "assistant", "uuid": entry, "message": { "id": "m4", "content": [{ "type": "thinking", "thinking": "" }] } }), Timestamp(4));
        assert!(thinking.events[0].payload.get("uuid").is_none(), "texts only");
    }

    /// `assistant.supersedes` names earlier message uuids.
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
    /// A typed `/context` or `/usage` answer carries its structured copy on the text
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
