//! One user message turn: the prompt-triggered scenarios, the closing reply (`slow`
//! streams it long), model calls (`system/status` `requesting`, partial `stream_event`s
//! and `assistant` frames, an `aborted` partial when an interrupt cuts a block), `user`
//! tool results with the running tool's `tool_progress` heartbeats, the process's one
//! `rate_limit_event`, and the `result` frame; `apierror`, `crash` and `bye` end the turn.

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::{Chat, InitMode, Running, Stop, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;
use crate::turn;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_HEARTBEAT_MS", "<ms> (0: none)", "30000", "structured mode: tool_progress heartbeat interval while a main-thread tool runs"),
];

const INPUT_PRICE: f64 = 3.0 / 1_000_000.0;
const OUTPUT_PRICE: f64 = 15.0 / 1_000_000.0;
/// What every model call reads from the prompt cache before the conversation: the system
/// prompt, the tools, MCP, memory files, skills and agents (the categories
/// `get_context_usage` reports). The conversation's own tokens add to it turn by turn.
pub(super) const CACHE_START: u64 = 16_842;
/// `ModelUsage.contextWindow` and `maxOutputTokens` of the fake's models.
const CONTEXT_WINDOW: u64 = 200_000;
const MAX_OUTPUT_TOKENS: u64 = 64_000;

/// The process's totals for one model (`result.modelUsage`, TS:5355-5382).
#[derive(Clone, Debug, Default)]
pub(super) struct ModelTotals {
    input: u64,
    output: u64,
    thinking: u64,
    cache_read: u64,
    cache_write: u64,
    cost: f64,
}

/// The `output_tokens` a call's `message_start` reports, and with it every `assistant`
/// message of the call: a placeholder, not the count (CT:300-304; REAL 8, 17 and 3
/// against 187 and 1131 in the results).
fn placeholder(output_tokens: u64) -> u64 {
    output_tokens.clamp(1, 8)
}

/// The API usage of a response: its request held `context` tokens, `cached` of them from the
/// cache and all but two of the rest written to it.
pub(super) fn api_usage(context: u64, cached: u64, output: u64) -> Value {
    json!({ "input_tokens": 2, "cache_creation_input_tokens": context.saturating_sub(cached + 2),
            "cache_read_input_tokens": cached, "output_tokens": output })
}

/// What a subagent's frames carry of a response's usage: the output count is the placeholder
/// (b3-background:39; the CLI streams no `message_delta` of a subagent).
pub(super) fn framed(usage: &Value) -> Value {
    let mut u = usage.clone();
    u["output_tokens"] = json!(placeholder(usage["output_tokens"].as_u64().unwrap_or(0)));
    u
}

/// A `tool_progress` heartbeat of a main-thread tool call (TS:5717-5744).
pub(super) fn heartbeat_frame(
    tool_use_id: &str,
    tool_name: &str,
    elapsed: Duration,
    uuid: &str,
    session: &str,
) -> Value {
    json!({
        "type": "tool_progress",
        "tool_use_id": tool_use_id,
        "tool_name": tool_name,
        "parent_tool_use_id": null,
        "elapsed_time_seconds": elapsed.as_millis() as f64 / 1000.0,
        "heartbeat": true,
        "uuid": uuid,
        "session_id": session
    })
}

/// The `rate_limit_event` of a claude.ai sign-in: allowed, the weekly window, `resetsAt` in
/// Unix seconds; the use is only in `unifiedWindows` (b1-main:21).
pub(super) fn rate_limit_frame(now_secs: i64, uuid: &str, session: &str) -> Value {
    limit_window("allowed", "seven_day", 0.12, now_secs + 5 * 86_400, uuid, session)
}

/// The `rate_limit_event` of one window.
pub(super) fn limit_window(status: &str, window: &str, used: f64, resets: i64, uuid: &str, session: &str) -> Value {
    json!({
        "type": "rate_limit_event",
        "rate_limit_info": {
            "status": status, "resetsAt": resets, "rateLimitType": window,
            "overageStatus": "rejected", "overageDisabledReason": "org_level_disabled", "isUsingOverage": false,
            "unifiedWindows": { window: { "utilization": used, "resetsAt": resets, "status": status } }
        },
        "uuid": uuid,
        "session_id": session
    })
}

impl Chat {
    fn stream(&mut self, event: Value) {
        if !self.partial {
            return;
        }
        let ping = event.get("type").and_then(Value::as_str) == Some("ping");
        let start = event.get("type").and_then(Value::as_str) == Some("message_start");
        if start && let Some(id) = event.pointer("/message/id").and_then(Value::as_str) {
            self.stream_message = id.to_string();
        }
        let mut v = json!({ "type": "stream_event", "event": event, "parent_tool_use_id": null, "uuid": self.s.uuid(), "session_id": self.s.session_id });
        // 2.1.331 (b1-main:9-19).
        if !ping {
            v["api_message_id"] = json!(self.stream_message);
        }
        if start {
            v["ttft_ms"] = json!(1);
            v["owed_rows"] = json!([]);
        }
        // The thinking display of the call, on its start and its thinking frames.
        let kind = |p: &str| v["event"].pointer(p).and_then(Value::as_str) == Some("thinking");
        let delta = v["event"].pointer("/delta/type").and_then(Value::as_str) == Some("thinking_delta");
        if start || delta || kind("/content_block/type") {
            v["thinking_display"] = json!(self.thinking_display());
        }
        if self.echo_stream && !ping {
            self.echo_stream = false;
            self.echo(&mut v);
        }
        emit(&v);
    }

    /// `thinking_display` of a call: `updates` (no text) or `summarized`.
    fn thinking_display(&self) -> &'static str {
        if self.thinking_omitted { "updates" } else { "summarized" }
    }

    /// `user_message_uuid` and `user_message_uuids` of the message the turn answers
    /// (TS:2000-2036); nothing for a message sent without a `uuid`.
    pub(super) fn echo(&self, v: &mut Value) {
        if let Some(u) = &self.answering {
            v["user_message_uuid"] = json!(u);
            let all: Vec<&String> = std::iter::once(u).chain(&self.folded).collect();
            v["user_message_uuids"] = json!(all);
        }
    }

    /// A main-thread `assistant` message (the turn's first one echoes the message uuid); returns
    /// its uuid, the one its transcript entry takes.
    fn assistant(&mut self, message: Value, aborted: bool) -> String {
        let uuid = self.s.uuid();
        let mut v = json!({ "type": "assistant", "message": message, "parent_tool_use_id": null, "session_id": self.s.session_id, "uuid": uuid, "timestamp": crate::time::now_iso() });
        // 2.1.331 (b1-main:22): the API request, and a thinking block's display and time.
        v["request_id"] = json!(format!("req_{}", self.stream_message));
        let block = v["message"]["content"][0].clone();
        if block["type"] == "thinking" {
            v["thinking_display"] = json!(self.thinking_display());
            v["thinking_duration_ms"] = json!(1);
        }
        if block["type"] == "tool_use"
            && let Some(id) = block["id"].as_str()
        {
            v["wire_tool_inputs"] = json!({ id: block["input"] });
        }
        if aborted {
            v["aborted"] = json!(true);
        }
        if self.echo_assistant {
            self.echo_assistant = false;
            self.echo(&mut v);
        }
        emit(&v);
        uuid
    }

    /// Adds a model call's tokens to the process totals of the current model.
    fn charge(&mut self, input: u64, output: u64, thinking: u64, cache_read: u64, cost: f64) {
        let t = self.model_usage.entry(self.s.model.clone()).or_default();
        t.input += input;
        t.output += output;
        t.thinking += thinking;
        t.cache_read += cache_read;
        t.cost += cost;
    }

    /// One message of a subagent on the chat's model, a response of its own in the totals.
    pub(super) fn agent_message(&mut self, content: Value, stop_reason: &str, usage: &Value) -> Value {
        let model = self.s.model.clone();
        self.charge_agent(&model, usage);
        let mut message = self.s.assistant_message(content, stop_reason, 0);
        message["usage"] = framed(usage);
        message
    }

    /// Adds a subagent's response to the process totals of its model (`modelUsage` counts all
    /// calls); `usage` is the API's, with the real output count.
    pub(super) fn charge_agent(&mut self, model: &str, usage: &Value) {
        let n = |key: &str| usage[key].as_u64().unwrap_or(0);
        let (input, output) = (n("input_tokens"), n("output_tokens"));
        let cache_write = n("cache_creation_input_tokens");
        let cost = (input + cache_write) as f64 * INPUT_PRICE + output as f64 * OUTPUT_PRICE;
        self.cost_total += cost;
        let t = self.model_usage.entry(model.to_string()).or_default();
        t.input += input;
        t.output += output;
        t.cache_read += n("cache_read_input_tokens");
        t.cache_write += cache_write;
        t.cost += cost;
    }

    /// The input tokens of the process so far, all models (`/compact`'s `pre_tokens`).
    pub(super) fn input_total(&self) -> u64 {
        self.model_usage.values().map(|t| t.input).sum()
    }

    /// `result.modelUsage`: the process totals per model (cumulative, TS:5355-5382).
    fn model_usage_json(&self) -> Value {
        let mut m = serde_json::Map::new();
        for (model, t) in &self.model_usage {
            m.insert(
                model.clone(),
                json!({
                    "inputTokens": t.input,
                    "outputTokens": t.output,
                    "thinkingTokens": t.thinking,
                    "cacheReadInputTokens": t.cache_read,
                    "cacheCreationInputTokens": t.cache_write,
                    "webSearchRequests": 0,
                    "costUSD": (t.cost * 1_000_000.0).round() / 1_000_000.0,
                    "contextWindow": CONTEXT_WINDOW,
                    "maxOutputTokens": MAX_OUTPUT_TOKENS,
                    "canonicalModel": model,
                    "provider": "firstParty",
                    "costBasis": "list"
                }),
            );
        }
        Value::Object(m)
    }

    /// A main-thread tool call starts running: heartbeats from now on (2.1.330 sends none
    /// for tool calls inside a subagent, TS:5744).
    pub(super) fn tool_started(&mut self, tool_use_id: &str, tool_name: &str) {
        if let Some(every) = self.heartbeat {
            self.running = Some(Running {
                tool_use_id: tool_use_id.to_string(),
                tool_name: tool_name.to_string(),
                started: Instant::now(),
                next: every,
            });
        }
    }

    /// The running tool's heartbeat, when one is due (called from [`Chat::pause`]).
    pub(super) fn beat(&mut self) {
        let (Some(every), Some(r)) = (self.heartbeat, self.running.as_mut()) else { return };
        let elapsed = r.started.elapsed();
        if elapsed < r.next {
            return;
        }
        while r.next <= elapsed {
            r.next += every;
        }
        let (id, name) = (r.tool_use_id.clone(), r.tool_name.clone());
        let uuid = self.s.uuid();
        emit(&heartbeat_frame(&id, &name, elapsed, &uuid, &self.s.session_id));
    }

    /// Streams block `i` (its start and deltas). On an interrupt: the stop and the text
    /// streamed so far.
    fn stream_block(&mut self, i: usize, block: &Value, pieces: usize, acc: &mut Acc) -> Result<(), (Stop, String)> {
        let mut sent = String::new();
        match block.get("type").and_then(Value::as_str) {
            Some("thinking") => {
                self.stream(json!({ "type": "content_block_start", "index": i, "content_block": { "type": "thinking", "thinking": "", "signature": "" } }));
                let text = block["thinking"].as_str().unwrap_or("").to_string();
                let omitted = text.is_empty();
                // Omitted display: no text, only pings and the token estimate.
                let steps = if omitted { block.get("steps").and_then(Value::as_u64).unwrap_or(6) as usize } else { 3 };
                let pieces = split(&text, steps);
                let mut estimate = 0u64;
                for n in 0..steps.max(pieces.len()) {
                    self.pause(self.delay).map_err(|stop| (stop, sent.clone()))?;
                    if let Some(piece) = pieces.get(n) {
                        self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "thinking_delta", "thinking": piece } }));
                        sent.push_str(piece);
                    }
                    let delta = 40 + 7 * n as u64;
                    estimate += delta;
                    acc.thinking += delta;
                    self.charge(0, delta, delta, 0, 0.0);
                    let mut frame = json!({ "type": "system", "subtype": "thinking_tokens", "estimated_tokens": estimate, "estimated_tokens_delta": delta, "uuid": self.s.uuid(), "session_id": self.s.session_id });
                    if let Some(u) = &self.answering {
                        frame["user_message_uuid"] = json!(u);
                    }
                    emit(&frame);
                }
                self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "signature_delta", "signature": "sig" } }));
            }
            Some("text") => {
                self.stream(json!({ "type": "content_block_start", "index": i, "content_block": { "type": "text", "text": "" } }));
                let text = block["text"].as_str().unwrap_or("").to_string();
                for piece in split(&text, pieces) {
                    self.pause(self.delay).map_err(|stop| (stop, sent.clone()))?;
                    self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "text_delta", "text": piece } }));
                    sent.push_str(&piece);
                }
            }
            _ => {
                let mut b = block.clone();
                b["input"] = json!({});
                self.stream(json!({ "type": "content_block_start", "index": i, "content_block": b }));
                let partial = block.get("input").map(Value::to_string).unwrap_or_default();
                self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "input_json_delta", "partial_json": partial } }));
            }
        }
        Ok(())
    }

    /// An interrupt cut block `i` of `message`: the text so far as an `assistant`
    /// message with `aborted: true` and no `stop_reason` (TS:1751), then the open block's
    /// `content_block_stop`, `message_delta` and `message_stop` (SO:122-130). An empty
    /// block sends no assistant message (only non-empty blocks do, SO:101).
    fn cut(&mut self, message: &Value, i: usize, block: &Value, partial: &str, output: u64) {
        if self.legacy.interrupt {
            return;
        }
        let kind = block.get("type").and_then(Value::as_str).unwrap_or("");
        if matches!(kind, "text" | "thinking") && !partial.is_empty() {
            let mut b = block.clone();
            if let Some(o) = b.as_object_mut() {
                o.remove("steps");
            }
            b[kind] = json!(partial);
            let mut m = message.clone();
            m["content"] = json!([b]);
            m["stop_reason"] = Value::Null;
            let uuid = self.assistant(m.clone(), true);
            self.s.record_assistant_as(m, uuid);
        }
        if kind != "tool_use" {
            self.stream(json!({ "type": "content_block_stop", "index": i }));
        }
        self.stream(json!({ "type": "message_delta", "delta": { "stop_reason": null, "stop_sequence": null }, "usage": { "output_tokens": output } }));
        self.stream(json!({ "type": "message_stop" }));
    }

    /// One model call: partial events, then one `assistant` message per block.
    pub(super) fn model_call(
        &mut self,
        acc: &mut Acc,
        content: Vec<Value>,
        stop_reason: &str,
        pieces: usize,
    ) -> Result<(), Stop> {
        // An interrupted turn makes no further model call (an interrupt, or a deny with
        // `interrupt: true`).
        if self.interrupted {
            return Err(Stop::Interrupted);
        }
        acc.calls += 1;
        let legacy = self.legacy.assistant;
        if !self.legacy.requesting {
            // 2.1.331 (b1-main:8): without `permissionMode`, with the messages the turn answers.
            let mut frame = json!({ "type": "system", "subtype": "status", "status": "requesting", "uuid": self.s.uuid(), "session_id": self.s.session_id });
            if let Some(uuid) = &self.answering {
                frame["user_message_uuids"] = json!([uuid]);
            }
            emit(&frame);
        }
        let text_len: usize = content.iter().filter_map(|b| b.get("text").and_then(Value::as_str)).map(str::len).sum();
        let input_tokens = 100 + acc.input / 2;
        let output_tokens = (text_len / 4 + 1) as u64 + 8 * content.len() as u64;
        acc.input += input_tokens;
        acc.output += output_tokens;
        let cost = input_tokens as f64 * INPUT_PRICE + output_tokens as f64 * OUTPUT_PRICE;
        self.cost_total += cost;
        // The conversation so far is read from the cache (it grows turn by turn).
        let cache_read = self.conversation;
        acc.cache_read += cache_read;
        self.charge(input_tokens, output_tokens, 0, cache_read, cost);
        let message = self.s.assistant_message(json!([]), stop_reason, text_len);
        let usage = json!({ "input_tokens": input_tokens, "output_tokens": output_tokens, "cache_creation_input_tokens": 0, "cache_read_input_tokens": cache_read });
        let mut start_usage = usage.clone();
        start_usage["output_tokens"] = json!(placeholder(output_tokens));
        let mut start = message.clone();
        start["stop_reason"] = Value::Null;
        if !legacy {
            start["usage"] = start_usage.clone();
        }
        // What every `assistant` message of the call carries: one block, `stop_reason:
        // null`, the start usage (DTS:3903).
        let mut each = message.clone();
        if !legacy {
            each["stop_reason"] = Value::Null;
        }
        each["usage"] = if legacy { usage.clone() } else { start_usage };
        self.stream(json!({ "type": "message_start", "message": start }));
        let thinking_before = acc.thinking;
        for (i, block) in content.iter().enumerate() {
            if let Err((stop, partial)) = self.stream_block(i, block, pieces, acc) {
                acc.aborted_streaming = true;
                let so_far = (partial.len() / 4) as u64 + (acc.thinking - thinking_before);
                self.cut(&each, i, block, &partial, so_far);
                return Err(stop);
            }
            let mut b = block.clone();
            if let Some(o) = b.as_object_mut() {
                o.remove("steps");
            }
            let mut m = each.clone();
            m["content"] = json!([b]);
            if legacy {
                // The earlier order: the block's stop, then its message.
                self.stream(json!({ "type": "content_block_stop", "index": i }));
                self.assistant(m, false);
            } else {
                // Each non-empty block's message comes before its `content_block_stop` (SO:99-120),
                // and is a transcript entry of its own under the message's uuid (what
                // `--resume-session-at` names).
                let uuid = self.assistant(m.clone(), false);
                self.s.record_assistant_as(m, uuid);
                self.stream(json!({ "type": "content_block_stop", "index": i }));
            }
        }
        let call_output = output_tokens + (acc.thinking - thinking_before);
        self.last_context = input_tokens + cache_read + call_output;
        // shape: the API's `message_delta.usage`: the real output count of
        // the call, with the input and cache counts beside it.
        let delta_usage = if legacy {
            json!({ "output_tokens": call_output })
        } else {
            json!({ "input_tokens": input_tokens, "cache_creation_input_tokens": 0, "cache_read_input_tokens": cache_read, "output_tokens": call_output })
        };
        self.stream(json!({ "type": "message_delta", "delta": { "stop_reason": stop_reason, "stop_sequence": null }, "usage": delta_usage }));
        self.stream(json!({ "type": "message_stop" }));
        if legacy {
            // The earlier transcript: one entry for the whole message.
            let mut full = message;
            full["content"] = Value::Array(
                content
                    .into_iter()
                    .map(|mut b| {
                        if let Some(o) = b.as_object_mut() {
                            o.remove("steps");
                        }
                        b
                    })
                    .collect(),
            );
            full["usage"] = usage;
            self.s.record_assistant(full);
        }
        if !self.rate_limit_sent && !self.legacy.rate_limit && self.s.auth.subscription() {
            self.rate_limit_sent = true;
            let uuid = self.s.uuid();
            emit(&rate_limit_frame(crate::time::unix_ms() / 1000, &uuid, &self.s.session_id));
        }
        self.pump();
        if self.interrupted {
            return Err(Stop::Interrupted);
        }
        Ok(())
    }

    pub(super) fn tool_result(
        &mut self,
        tool_use_id: &str,
        content: Value,
        is_error: bool,
        parent: Option<&str>,
        structured: Value,
    ) {
        if self.running.as_ref().is_some_and(|r| r.tool_use_id == tool_use_id) {
            self.running = None;
        }
        let mut msg = json!({
            "type": "user",
            "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": tool_use_id, "content": content, "is_error": is_error }] },
            "parent_tool_use_id": parent,
            "session_id": self.s.session_id,
            "uuid": self.s.uuid(),
            "timestamp": crate::time::now_iso(),
            "tool_result_meta": [{ "id": tool_use_id }]
        });
        let structured = super::scenarios::shaped(structured);
        if !is_error && !structured.is_null() {
            msg["tool_use_result"] = structured;
        }
        emit(&msg);
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn result(
        &mut self,
        acc: &Acc,
        subtype: &str,
        is_error: bool,
        text: &str,
        errors: Vec<String>,
        started: Instant,
        terminal_reason: &str,
    ) -> Value {
        let model_usage = if self.legacy.result {
            json!({ self.s.model.clone(): { "inputTokens": acc.input, "outputTokens": acc.output + acc.thinking, "thinkingTokens": acc.thinking, "costUSD": self.cost_total } })
        } else {
            self.model_usage_json()
        };
        let mut r = json!({
            "type": "result",
            "subtype": subtype,
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id,
            "duration_ms": started.elapsed().as_millis() as u64 + 1,
            "duration_api_ms": 50 * u64::from(acc.calls),
            "is_error": is_error,
            "num_turns": acc.calls,
            "stop_reason": if subtype == "success" && !is_error { json!("end_turn") } else { Value::Null },
            "total_cost_usd": (self.cost_total * 1_000_000.0).round() / 1_000_000.0,
            "usage": { "input_tokens": acc.input, "output_tokens": acc.output + acc.thinking, "cache_creation_input_tokens": 0, "cache_read_input_tokens": acc.cache_read, "output_tokens_details": { "thinking_tokens": acc.thinking } },
            "modelUsage": model_usage,
            "permission_denials": acc.denials,
            "fast_mode_state": "off",
            "fast_mode_disabled_reason": "sdk_opt_in_required",
            "result_index": self.turns_run,
            // 2.1.331's timings and counts (b1-main:44); the numbers are the fake's.
            "api_error_status": null,
            "begun_message_ids": [],
            "first_content_frame_ms": 1,
            "first_request_cache_read_input_tokens": acc.cache_read,
            "first_request_input_tokens": acc.input,
            "model_usage_since_last_result": {},
            "request_sent_wall_ms": 1,
            "safety_stops": 0,
            "subagent_stats": { "spawned": 0, "completed": 0, "failed": 0 },
            "time_to_request_ms": 1,
            "ttft_ms": 1,
            "ttft_stream_ms": 1,
        });
        if subtype == "success" {
            r["result"] = json!(text);
        } else {
            r["errors"] = json!(errors);
        }
        if let Some(ms) = acc.credential_expires_ms {
            // shape: the real format is unrecorded; `auth status` uses ISO 8601.
            r["credential_expires_at"] = json!(crate::time::iso_from_unix_ms(ms));
        }
        if !self.legacy.result {
            r["terminal_reason"] = json!(terminal_reason);
            r["queued_turn_count"] = json!(self.queued_human());
            self.echo(&mut r);
            // 2.1.331 (b1-main:44): a turn of the user's names its origin.
            if let Some(kind) = self.answering_origin.as_ref().filter(|_| self.answering.is_some()) {
                r["origin"] = json!({ "kind": kind });
            }
        }
        r
    }

    /// Runs one turn; `Some(code)` ends the process.
    pub(super) fn turn(&mut self, msg: &Value) -> Option<i32> {
        self.turns_run += 1;
        self.session_state("running");
        if std::mem::take(&mut self.empty_result) {
            self.emit_empty_result();
        }
        self.answering = msg.get("uuid").and_then(Value::as_str).filter(|u| !u.is_empty()).map(str::to_string);
        self.answering_origin = msg.pointer("/origin/kind").and_then(Value::as_str).map(str::to_string);
        self.folded.clear();
        if let Some(uuid) = self.answering.clone() {
            self.lifecycle(&uuid, "started");
        }
        if self.init_mode == InitMode::PerMessage || !self.init_sent {
            self.emit_init();
            self.settings_not_in_effect();
        }
        let echo = !self.legacy.result && self.answering.is_some();
        (self.echo_stream, self.echo_assistant) = (echo, echo);
        let prompt = text_of(msg);
        self.in_turn = true;
        self.interrupted = false;
        let started = Instant::now();
        let mut acc = Acc::default();
        self.s.prompt_id = Some(self.s.uuid());
        self.s.record_user(&prompt);
        if self.prompts.len() >= 50 {
            self.prompts.remove(0);
        }
        self.prompts.push(prompt.clone());
        if prompt.trim() == "/clear" {
            self.goal = None;
            self.clear_conversation(&acc, started);
            return None;
        }
        if let Some(focus) = super::scenarios::command(&prompt, "compact") {
            self.compact(focus, &acc, started);
            return None;
        }
        if let Some(text) = self.local_report(&prompt) {
            self.in_turn = false;
            let r = self.result(&acc, "success", false, &text, vec![], started, "completed");
            emit(&r);
            self.end_lifecycle("completed");
            self.answering = None;
            (self.echo_stream, self.echo_assistant) = (false, false);
            if self.queue.is_empty() {
                self.session_state("idle");
            }
            return None;
        }
        self.fire("UserPromptSubmit", json!({ "prompt": prompt }));
        let lower = prompt.to_lowercase();
        let outcome = self.script(&lower, &prompt, &mut acc);
        // What the turn added to the conversation is read from the cache from now on.
        self.conversation += acc.input + acc.output + acc.thinking;
        self.in_turn = false;
        self.running = None;
        let code = lower.contains("bye").then_some(0);
        let aborted = if acc.aborted_streaming { "aborted_streaming" } else { "aborted_tools" };
        match outcome {
            Ok(Ending::Done(text)) => {
                self.fire("Stop", json!({ "stop_hook_active": false, "last_assistant_message": text }));
                let r = self.result(&acc, "success", false, &text, vec![], started, "completed");
                emit(&r);
                self.end_lifecycle("completed");
            }
            Ok(Ending::ApiError(e)) => {
                let mut r = self.result(&acc, "success", true, &e.text, vec![], started, "api_error");
                r["api_error_status"] = json!(e.status);
                emit(&r);
                self.end_lifecycle("completed");
            }
            Ok(Ending::Crash) => {
                log("crash", json!({}));
                return Some(3);
            }
            Err(Stop::Interrupted) => {
                let errors = vec![interrupted_error(aborted)];
                let r = self.result(&acc, "error_during_execution", true, "", errors, started, aborted);
                emit(&r);
                self.end_lifecycle("cancelled");
            }
            Err(Stop::Eof) => {
                let errors = vec!["Input ended.".into()];
                let r = self.result(&acc, "error_during_execution", true, "", errors, started, aborted);
                emit(&r);
                self.end_lifecycle("cancelled");
            }
        }
        self.interrupted = false;
        self.answering = None;
        (self.echo_stream, self.echo_assistant) = (false, false);
        // `idle` once nothing is queued and no background agent runs (TS: it may come before
        // or after the result; "stays `running` while background agents or workflows live").
        if self.queue.is_empty() && self.background.is_empty() {
            self.session_state("idle");
        }
        code
    }

    /// What 2.1.331 sends before the first turn of a conversation resumed after background
    /// work (b4-fork:7-8): an init and a result without a model call, whose count says the
    /// user's message still waits.
    fn emit_empty_result(&mut self) {
        self.emit_init();
        let mut r = self.result(&Acc::default(), "success", false, "", vec![], Instant::now(), "completed");
        r["origin"] = json!({ "kind": "task-notification" });
        r["queued_turn_count"] = json!(1);
        if let Some(o) = r.as_object_mut() {
            o.remove("terminal_reason");
        }
        emit(&r);
        log("empty_result", json!({}));
    }

    /// `/clear` sent as a message: a `conversation_reset` with a new conversation id, then
    /// the command's result (no model call). Later messages carry another id, as on 2.1.331,
    /// or that one with `FAKE_CLAUDE_CLEAR_ID=same`; its transcript appears with the
    /// next message.
    // shape: the CLI's fields (`new_conversation_id`, `trigger`, `user_message_uuid`,
    // `timestamp`); PY:1843-1859 says later messages may carry another id.
    fn clear_conversation(&mut self, acc: &Acc, started: Instant) {
        let reset_id = self.s.rng.uuid();
        let mut frame = json!({
            "type": "conversation_reset",
            "new_conversation_id": reset_id,
            "trigger": "clear",
            "timestamp": crate::time::now_iso(),
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id
        });
        if let Some(u) = &self.answering {
            frame["user_message_uuid"] = json!(u);
            frame["user_message_from_human"] = json!(true);
        }
        emit(&frame);
        let next = if self.clear_id_other { self.s.rng.uuid() } else { reset_id.clone() };
        log("conversation_reset", json!({ "new_conversation_id": reset_id, "next_session_id": next }));
        self.s.reset_with(next);
        self.conversation = CACHE_START;
        // 2.1.331 (b1-main:170): the totals start over with the conversation.
        self.model_usage.clear();
        self.cost_total = 0.0;
        self.in_turn = false;
        let mut r = self.result(acc, "success", false, "", vec![], started, "completed");
        // 2.1.331: the local command's result names it.
        r["local_command"] = json!("clear");
        emit(&r);
        self.end_lifecycle("completed");
        self.answering = None;
        (self.echo_stream, self.echo_assistant) = (false, false);
        if self.queue.is_empty() {
            self.session_state("idle");
        }
    }

    fn script(&mut self, lower: &str, prompt: &str, acc: &mut Acc) -> Result<Ending, Stop> {
        // `/recap` and `/goal`: the command's own reply, one model call.
        if let Some(text) = self.command_reply(prompt) {
            self.model_call(acc, vec![json!({ "type": "text", "text": text })], "end_turn", 4)?;
            return Ok(Ending::Done(text));
        }
        if lower.contains("apierror") {
            return Ok(Ending::ApiError(ApiError { status: 500, text: turn::API_ERROR_TEXT.into() }));
        }
        let mut notes: Vec<String> = Vec::new();
        self.scenarios(lower, prompt, acc, &mut notes)?;
        if let Some(e) = self.api_failure(lower) {
            return Ok(Ending::ApiError(e));
        }
        if lower.contains("crash") {
            return Ok(Ending::Crash);
        }
        let lengthy = lower.contains("lengthy");
        let slow = lengthy || lower.contains("slow");
        let mut lines = vec![format!("Fake reply to: \"{}\"", prompt.chars().take(60).collect::<String>().trim())];
        lines.extend(notes);
        lines.push(turn::sentence(&mut self.s.rng));
        if slow {
            for _ in 0..(if lengthy { 60 } else { 8 }) {
                lines.push(turn::sentence(&mut self.s.rng));
            }
        }
        let text = lines.join("\n");
        let saved = self.delay;
        if slow {
            self.delay = self.delay.max(Duration::from_millis(40));
        }
        // `lengthy`: about 12 s of streaming (a UI reload lands in the middle of it).
        let pieces = if lengthy {
            300
        } else if slow {
            40
        } else {
            4
        };
        let r = self.model_call(acc, vec![json!({ "type": "text", "text": text })], "end_turn", pieces);
        self.delay = saved;
        r?;
        Ok(Ending::Done(text))
    }

    pub(super) fn tool_id(&mut self) -> String {
        format!("toolu_fake_{}", self.s.rng.hex(20))
    }
}

/// The internal text an interrupted turn's `errors` holds (b1-main:158); a host must not
/// show it.
pub(super) fn interrupted_error(terminal_reason: &str) -> String {
    let stop = if terminal_reason == "aborted_tools" { "tool_use" } else { "null" };
    format!("[ede_diagnostic] result_type=user last_content_type=n/a stop_reason={stop}")
}

enum Ending {
    Done(String),
    ApiError(ApiError),
    Crash,
}

/// A turn the API refused: its HTTP status, and the CLI's sentence about it.
pub(super) struct ApiError {
    pub(super) status: u32,
    pub(super) text: String,
}

#[derive(Default)]
pub(super) struct Acc {
    calls: u32,
    input: u64,
    output: u64,
    /// Thinking tokens of the turn (estimated as the frames said).
    thinking: u64,
    /// Cache reads of the turn's model calls.
    cache_read: u64,
    /// An interrupt cut a model call's stream (`terminal_reason` `aborted_streaming`; else
    /// `aborted_tools`).
    aborted_streaming: bool,
    pub(super) denials: Vec<Value>,
    /// The result's `credential_expires_at` (ms since 1970; the `loginsoon` scenario).
    pub(super) credential_expires_ms: Option<i64>,
}

pub(super) fn text_of(msg: &Value) -> String {
    match msg.get("message").and_then(|m| m.get("content")) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(blocks)) => blocks
            .iter()
            .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// `text` in about `n` pieces (at character boundaries).
fn split(text: &str, n: usize) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    if chars.is_empty() {
        return vec![];
    }
    let size = chars.len().div_ceil(n.max(1)).max(1);
    chars.chunks(size).map(|c| c.iter().collect()).collect()
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{api_usage, framed, heartbeat_frame, placeholder, rate_limit_frame};

    /// A heartbeat names the main-thread tool and the elapsed seconds.
    #[test]
    fn f9_tool_progress_heartbeat_frame() {
        let v = heartbeat_frame("toolu_1", "Bash", Duration::from_millis(30_250), "u", "s");
        assert_eq!(v["type"], "tool_progress");
        assert_eq!(v["tool_use_id"], "toolu_1");
        assert_eq!(v["tool_name"], "Bash");
        assert!(v["parent_tool_use_id"].is_null());
        assert_eq!(v["elapsed_time_seconds"], 30.25);
        assert_eq!(v["heartbeat"], true);
        assert_eq!((v["uuid"].as_str(), v["session_id"].as_str()), (Some("u"), Some("s")));
    }

    /// The rate-limit frame of a subscription while allowed (resets in seconds).
    #[test]
    fn f9_rate_limit_event_frame() {
        let v = rate_limit_frame(1_795_000_000, "u", "s");
        assert_eq!(v["type"], "rate_limit_event");
        let info = &v["rate_limit_info"];
        assert_eq!(info["status"], "allowed");
        assert_eq!(info["rateLimitType"], "seven_day");
        assert_eq!(info["resetsAt"], 1_795_000_000 + 5 * 86_400);
        assert!(info.get("utilization").is_none(), "absent while allowed (REAL)");
        assert_eq!(info["unifiedWindows"]["seven_day"]["utilization"], 0.12, "V1");
        assert_eq!(info["isUsingOverage"], false);
    }

    #[test]
    fn message_start_output_is_a_small_placeholder() {
        assert_eq!(placeholder(0), 1);
        assert_eq!(placeholder(5), 5);
        assert_eq!(placeholder(1131), 8);
        let usage = api_usage(1_200, 1_100, 180);
        assert_eq!(
            (&usage["cache_creation_input_tokens"], &usage["output_tokens"]),
            (&serde_json::json!(98), &serde_json::json!(180))
        );
        assert_eq!(framed(&usage)["output_tokens"], 8);
        assert_eq!(framed(&usage)["cache_read_input_tokens"], 1_100);
    }
}
