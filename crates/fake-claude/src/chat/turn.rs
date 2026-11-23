//! One user message turn: the prompt-triggered scenarios, the closing reply (`slow`
//! streams it long), model calls (partial `stream_event`s and `assistant` frames), `user`
//! tool results, and the `result` frame; `apierror`, `crash` and `bye` end the turn.

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::{Chat, Stop, emit};
use crate::log::log;
use crate::turn;

const INPUT_PRICE: f64 = 3.0 / 1_000_000.0;
const OUTPUT_PRICE: f64 = 15.0 / 1_000_000.0;

impl Chat {
    fn stream(&mut self, event: Value) {
        if self.partial {
            emit(
                &json!({ "type": "stream_event", "event": event, "parent_tool_use_id": null, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
            );
        }
    }

    /// One model call: partial events, then one `assistant` message per block.
    pub(super) fn model_call(
        &mut self,
        acc: &mut Acc,
        content: Vec<Value>,
        stop_reason: &str,
        pieces: usize,
    ) -> Result<(), Stop> {
        acc.calls += 1;
        let text_len: usize = content.iter().filter_map(|b| b.get("text").and_then(Value::as_str)).map(str::len).sum();
        let input_tokens = 100 + acc.input / 2;
        let output_tokens = (text_len / 4 + 1) as u64 + 8 * content.len() as u64;
        acc.input += input_tokens;
        acc.output += output_tokens;
        self.cost_total += input_tokens as f64 * INPUT_PRICE + output_tokens as f64 * OUTPUT_PRICE;
        let message = self.s.assistant_message(json!([]), stop_reason, text_len);
        let id = message["id"].as_str().unwrap_or("msg").to_string();
        let usage = json!({ "input_tokens": input_tokens, "output_tokens": output_tokens, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 40 });
        let mut start = message.clone();
        start["stop_reason"] = Value::Null;
        self.stream(json!({ "type": "message_start", "message": start }));
        for (i, block) in content.iter().enumerate() {
            match block.get("type").and_then(Value::as_str) {
                Some("thinking") => {
                    self.stream(json!({ "type": "content_block_start", "index": i, "content_block": { "type": "thinking", "thinking": "", "signature": "" } }));
                    let text = block["thinking"].as_str().unwrap_or("").to_string();
                    let omitted = text.is_empty();
                    // Omitted display: no text, only pings and the token estimate.
                    let steps =
                        if omitted { block.get("steps").and_then(Value::as_u64).unwrap_or(6) as usize } else { 3 };
                    let pieces = split(&text, steps);
                    let mut estimate = 0u64;
                    for n in 0..steps.max(pieces.len()) {
                        self.pause(self.delay)?;
                        if let Some(piece) = pieces.get(n) {
                            self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "thinking_delta", "thinking": piece } }));
                        }
                        estimate += 40 + 7 * n as u64;
                        emit(
                            &json!({ "type": "system", "subtype": "thinking_tokens", "estimated_tokens": estimate, "estimated_tokens_delta": 40 + 7 * n as u64, "user_message_uuid": self.s.prompt_id, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
                        );
                    }
                    acc.thinking += estimate;
                    self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "signature_delta", "signature": "sig" } }));
                }
                Some("text") => {
                    self.stream(json!({ "type": "content_block_start", "index": i, "content_block": { "type": "text", "text": "" } }));
                    let text = block["text"].as_str().unwrap_or("").to_string();
                    for piece in split(&text, pieces) {
                        self.pause(self.delay)?;
                        self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "text_delta", "text": piece } }));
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
            self.stream(json!({ "type": "content_block_stop", "index": i }));
            let mut m = message.clone();
            m["content"] = json!([block]);
            m["usage"] = usage.clone();
            emit(
                &json!({ "type": "assistant", "message": m, "parent_tool_use_id": null, "session_id": self.s.session_id, "uuid": self.s.uuid() }),
            );
        }
        let output_tokens = output_tokens + acc.thinking_in_call(content.len());
        self.stream(json!({ "type": "message_delta", "delta": { "stop_reason": stop_reason, "stop_sequence": null }, "usage": { "output_tokens": output_tokens } }));
        self.stream(json!({ "type": "message_stop" }));
        let mut full = message;
        full["content"] = Value::Array(content);
        full["usage"] = usage;
        self.s.record_assistant(full);
        let _ = id;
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
        let mut msg = json!({
            "type": "user",
            "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": tool_use_id, "content": content, "is_error": is_error }] },
            "parent_tool_use_id": parent,
            "session_id": self.s.session_id,
            "uuid": self.s.uuid()
        });
        if !is_error && !structured.is_null() {
            msg["tool_use_result"] = structured;
        }
        emit(&msg);
    }

    pub(super) fn result(
        &mut self,
        acc: &Acc,
        subtype: &str,
        is_error: bool,
        text: &str,
        errors: Vec<String>,
        started: Instant,
    ) -> Value {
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
            "usage": { "input_tokens": acc.input, "output_tokens": acc.output + acc.thinking, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 40 * u64::from(acc.calls), "output_tokens_details": { "thinking_tokens": acc.thinking } },
            "modelUsage": { self.s.model.clone(): { "inputTokens": acc.input, "outputTokens": acc.output + acc.thinking, "thinkingTokens": acc.thinking, "costUSD": self.cost_total } },
            "permission_denials": acc.denials,
        });
        if subtype == "success" {
            r["result"] = json!(text);
        } else {
            r["errors"] = json!(errors);
        }
        r
    }

    /// Runs one turn; `Some(code)` ends the process.
    pub(super) fn turn(&mut self, msg: &Value) -> Option<i32> {
        if !self.init_sent {
            self.emit_init();
        }
        let prompt = text_of(msg);
        self.in_turn = true;
        self.interrupted = false;
        let started = Instant::now();
        let mut acc = Acc::default();
        self.s.prompt_id = Some(self.s.uuid());
        self.s.record_user(&prompt);
        self.s.fire("UserPromptSubmit", json!({ "prompt": prompt }));
        let lower = prompt.to_lowercase();
        let outcome = self.script(&lower, &prompt, &mut acc);
        self.in_turn = false;
        let code = lower.contains("bye").then_some(0);
        match outcome {
            Ok(Ending::Done(text)) => {
                self.s.fire("Stop", json!({ "stop_hook_active": false, "last_assistant_message": text }));
                let r = self.result(&acc, "success", false, &text, vec![], started);
                emit(&r);
            }
            Ok(Ending::ApiError) => {
                let mut r = self.result(&acc, "success", true, turn::API_ERROR_TEXT, vec![], started);
                r["api_error_status"] = json!(500);
                emit(&r);
            }
            Ok(Ending::Crash) => {
                log("crash", json!({}));
                return Some(3);
            }
            Err(Stop::Interrupted) => {
                let r =
                    self.result(&acc, "error_during_execution", true, "", vec!["Request was aborted.".into()], started);
                emit(&r);
            }
            Err(Stop::Eof) => {
                let r = self.result(&acc, "error_during_execution", true, "", vec!["Input ended.".into()], started);
                emit(&r);
            }
        }
        self.interrupted = false;
        code
    }

    fn script(&mut self, lower: &str, prompt: &str, acc: &mut Acc) -> Result<Ending, Stop> {
        if lower.contains("apierror") {
            return Ok(Ending::ApiError);
        }
        let mut notes: Vec<String> = Vec::new();
        self.scenarios(lower, acc, &mut notes)?;
        if lower.contains("crash") {
            return Ok(Ending::Crash);
        }
        let slow = lower.contains("slow");
        let mut lines = vec![format!("Fake reply to: \"{}\"", prompt.chars().take(60).collect::<String>().trim())];
        lines.extend(notes);
        lines.push(turn::sentence(&mut self.s.rng));
        if slow {
            for _ in 0..8 {
                lines.push(turn::sentence(&mut self.s.rng));
            }
        }
        let text = lines.join("\n");
        let saved = self.delay;
        if slow {
            self.delay = self.delay.max(Duration::from_millis(40));
        }
        let pieces = if slow { 40 } else { 4 };
        let r = self.model_call(acc, vec![json!({ "type": "text", "text": text })], "end_turn", pieces);
        self.delay = saved;
        r?;
        Ok(Ending::Done(text))
    }

    pub(super) fn tool_id(&mut self) -> String {
        format!("toolu_fake_{}", self.s.rng.hex(20))
    }
}

enum Ending {
    Done(String),
    ApiError,
    Crash,
}

#[derive(Default)]
pub(super) struct Acc {
    calls: u32,
    input: u64,
    output: u64,
    /// Thinking tokens of the turn (estimated as the frames said).
    thinking: u64,
    /// `thinking` before the current model call (for its `message_delta`).
    thinking_before_call: u64,
    pub(super) denials: Vec<Value>,
}

impl Acc {
    /// The thinking tokens this model call added (its `message_delta` counts them), then
    /// marks the call done.
    fn thinking_in_call(&mut self, _blocks: usize) -> u64 {
        let added = self.thinking - self.thinking_before_call;
        self.thinking_before_call = self.thinking;
        added
    }
}

fn text_of(msg: &Value) -> String {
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
