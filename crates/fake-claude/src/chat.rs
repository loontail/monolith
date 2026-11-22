//! Structured print mode: `-p --input-format stream-json --output-format stream-json`, the
//! transport of Dardanus chats (ADR 0008). Shapes follow the Agent SDK reference
//! (code.claude.com/docs/en/agent-sdk/typescript) and B2 headless.md.
//!
//! - **Long-lived.** stdin is read on its own thread; one turn runs per `user` line, more
//!   lines queue; control requests are answered while a turn runs. End of input finishes
//!   the queued turns and exits 0 (an open permission request is cancelled and denied).
//! - **Output.** `system/init` (at start, or before the first turn with
//!   `FAKE_CLAUDE_STREAM_INIT=first-message`), per model call the partial `stream_event`s
//!   (`--include-partial-messages`, main conversation only) and one `assistant` message
//!   per content block (same message id), `user` tool results, subagent messages with
//!   `parent_tool_use_id`, `system/status`, and one `result` per turn with `usage`,
//!   `total_cost_usd` (process total), `num_turns`, `duration_ms`, `permission_denials`.
//! - **Control protocol.** `initialize` (commands, models, an `account` with
//!   `apiKeySource`), `interrupt` (the turn ends with `error_during_execution`; an open
//!   permission request gets a `control_cancel_request`), `set_model`,
//!   `set_permission_mode`; any other subtype gets an error response.
//! - **Permission host.** With `--permission-prompt-tool stdio`, a call that needs
//!   approval, AskUserQuestion and ExitPlanMode send `can_use_tool` control requests and
//!   wait for the `control_response` (`allow` with `updatedInput` / `updatedPermissions`,
//!   or `deny`). Without it, AskUserQuestion and ExitPlanMode are unavailable and a call
//!   that needs approval goes to a PermissionRequest hook or is denied, as in `-p`.
//!
//! What a turn does follows words in the prompt (case-insensitive; combinable):
//! `think` (a thinking block), `slow` (a long streamed reply, interruptible), `read`
//! (Read, no approval), `tool` (Bash, no approval), `perm` (Bash that needs approval),
//! `agent` (an Explore subagent that reads a file), `todo` (TodoWrite), `ask`
//! (AskUserQuestion), `plan` (ExitPlanMode), `elicit` (an MCP elicitation through the
//! Elicitation hook), `big` (a 100 KB tool result), `hidden` (a tool input with a bidi
//! control), `apierror` (an API error result), `bye` (exit 0 after the result), `crash`
//! (exit 3 in the middle of the turn).
//!
//! Knobs: `FAKE_CLAUDE_STREAM_DELAY_MS` (pause between streamed pieces, default 2;
//! `slow` turns use at least 40), `FAKE_CLAUDE_API_KEY_SOURCE` (overrides `apiKeySource`),
//! `FAKE_CLAUDE_STREAM_INIT`. Every stdin line is logged by type and subtype only
//! (`stdin`), and every permission answer by its shape (`permission_answer`).

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, Write};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::cli::Parsed;
use crate::log::log;
use crate::session::Session;
use crate::turn;

const INPUT_PRICE: f64 = 3.0 / 1_000_000.0;
const OUTPUT_PRICE: f64 = 15.0 / 1_000_000.0;

enum Input {
    Line(Value),
    Eof,
}

/// Why a turn stopped early.
enum Stop {
    Interrupted,
    Eof,
}

enum Decision {
    Allow { input: Value, permissions: Vec<Value> },
    Deny(String),
}

struct Chat {
    s: Session,
    rx: Receiver<Input>,
    queue: VecDeque<Value>,
    responses: HashMap<String, Value>,
    eof: bool,
    interrupted: bool,
    in_turn: bool,
    stdio_host: bool,
    partial: bool,
    replay: bool,
    forward_text: bool,
    init_sent: bool,
    init_at_start: bool,
    delay: Duration,
    cost_total: f64,
    api_key_source: String,
}

fn emit(v: &Value) {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{v}");
    let _ = o.flush();
}

pub fn run(p: &Parsed, s: Session) -> i32 {
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Value>(&line) {
                Ok(v) => {
                    if tx.send(Input::Line(v)).is_err() {
                        return;
                    }
                }
                Err(e) => {
                    eprintln!("Error parsing streaming input line: {e}");
                    log("stdin_invalid", json!({}));
                }
            }
        }
        let _ = tx.send(Input::Eof);
    });
    let delay = std::env::var("FAKE_CLAUDE_STREAM_DELAY_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(2);
    let api_key_source = std::env::var("FAKE_CLAUDE_API_KEY_SOURCE")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| s.auth.api_key_source().to_string());
    let mut c = Chat {
        rx,
        queue: VecDeque::new(),
        responses: HashMap::new(),
        eof: false,
        interrupted: false,
        in_turn: false,
        stdio_host: p.value("permission-prompt-tool") == Some("stdio"),
        partial: p.flag("include-partial-messages"),
        replay: p.flag("replay-user-messages"),
        forward_text: p.flag("forward-subagent-text"),
        init_sent: false,
        init_at_start: std::env::var("FAKE_CLAUDE_STREAM_INIT").ok().as_deref() != Some("first-message"),
        delay: Duration::from_millis(delay),
        cost_total: 0.0,
        api_key_source,
        s,
    };
    if let Some(tool) = p.value("permission-prompt-tool")
        && tool != "stdio"
    {
        log("not_simulated", json!({ "flag": "--permission-prompt-tool", "value": tool }));
    }
    c.s.transcript.touch();
    let extra = json!({ "source": c.s.source, "model": c.s.model });
    c.s.fire("SessionStart", extra);
    if c.init_at_start {
        c.emit_init();
    }
    loop {
        if let Some(msg) = c.queue.pop_front() {
            let code = c.turn(&msg);
            if let Some(code) = code {
                c.s.fire("SessionEnd", json!({ "reason": "other" }));
                return code;
            }
            continue;
        }
        if c.eof {
            break;
        }
        match c.rx.recv() {
            Ok(input) => c.handle(input),
            Err(_) => c.eof = true,
        }
    }
    c.s.end("other");
    0
}

impl Chat {
    fn emit_init(&mut self) {
        self.init_sent = true;
        let plugins: Vec<Value> =
            self.s.plugins.iter().map(|p| json!({ "name": p.name, "path": p.root.to_string_lossy() })).collect();
        let mut tools = self.s.tools();
        if self.stdio_host {
            tools.extend(["AskUserQuestion".to_string(), "ExitPlanMode".to_string()]);
        }
        emit(&json!({
            "type": "system",
            "subtype": "init",
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id,
            "apiKeySource": self.api_key_source,
            "claude_code_version": self.s.version,
            "cwd": self.s.cwd.to_string_lossy(),
            "tools": tools,
            "mcp_servers": [{ "name": "fake-mcp", "status": "connected" }],
            "model": self.s.model,
            "permissionMode": self.s.permission_mode,
            "slash_commands": ["clear", "compact", "context", "cost"],
            "output_style": "default",
            "agents": ["general-purpose", "Explore"],
            "skills": [],
            "plugins": plugins,
            "capabilities": ["interrupt_receipt_v1"]
        }));
    }

    /// One stdin line (or the end of input), at any time.
    fn handle(&mut self, input: Input) {
        let v = match input {
            Input::Eof => {
                self.eof = true;
                return;
            }
            Input::Line(v) => v,
        };
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("").to_string();
        let subtype = v.get("request").and_then(|r| r.get("subtype")).and_then(Value::as_str).map(str::to_string);
        log("stdin", json!({ "type": kind, "subtype": subtype, "in_turn": self.in_turn }));
        match kind.as_str() {
            "user" => {
                if self.replay {
                    let uuid =
                        v.get("uuid").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| self.s.uuid());
                    emit(&json!({
                        "type": "user",
                        "message": v.get("message").cloned().unwrap_or(Value::Null),
                        "parent_tool_use_id": null,
                        "session_id": self.s.session_id,
                        "uuid": uuid,
                        "isReplay": true
                    }));
                }
                let origin = v.get("origin").and_then(|o| o.get("kind")).cloned().unwrap_or(Value::Null);
                log("user_message", json!({ "origin": origin, "blocks": blocks(&v) }));
                self.queue.push_back(v);
            }
            "control_request" => self.control(&v),
            "control_response" => {
                let r = v.get("response").cloned().unwrap_or(Value::Null);
                if let Some(id) = r.get("request_id").and_then(Value::as_str) {
                    self.responses.insert(id.to_string(), r);
                }
            }
            other => log("stream_input_ignored", json!({ "type": other })),
        }
    }

    fn control(&mut self, v: &Value) {
        let id = v.get("request_id").cloned().unwrap_or(Value::Null);
        let req = v.get("request").cloned().unwrap_or(Value::Null);
        let ok = |response: Value| {
            emit(
                &json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": response } }),
            );
        };
        match req.get("subtype").and_then(Value::as_str) {
            Some("initialize") => ok(json!({
                "commands": [
                    { "name": "clear", "description": "Clear the conversation", "argumentHint": "" },
                    { "name": "compact", "description": "Compact the conversation", "argumentHint": "[instructions]" },
                    { "name": "review", "description": "Review a pull request", "argumentHint": "<pr>" }
                ],
                "agents": [],
                "output_style": "default",
                "available_output_styles": ["default"],
                "models": [{ "value": "fake-model", "displayName": "Fake", "description": "fake-claude" }],
                "account": { "email": "someone@example.invalid", "subscriptionType": "max", "apiKeySource": self.api_key_source },
                "claude_code_version": self.s.version
            })),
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

    /// Takes in whatever stdin has delivered (no waiting).
    fn pump(&mut self) {
        while let Ok(input) = self.rx.try_recv() {
            self.handle(input);
        }
    }

    /// A pause between streamed pieces, reading stdin meanwhile.
    fn pause(&mut self, d: Duration) -> Result<(), Stop> {
        let until = Instant::now() + d;
        loop {
            self.pump();
            if self.interrupted {
                return Err(Stop::Interrupted);
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(());
            }
            match self.rx.recv_timeout(left.min(Duration::from_millis(20))) {
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => self.eof = true,
            }
        }
    }

    fn stream(&mut self, event: Value) {
        if self.partial {
            emit(
                &json!({ "type": "stream_event", "event": event, "parent_tool_use_id": null, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
            );
        }
    }

    /// One model call: partial events, then one `assistant` message per block.
    fn model_call(&mut self, acc: &mut Acc, content: Vec<Value>, stop_reason: &str, pieces: usize) -> Result<(), Stop> {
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
                    for piece in split(&text, 3) {
                        self.pause(self.delay)?;
                        self.stream(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "thinking_delta", "thinking": piece } }));
                    }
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

    fn tool_result(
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

    /// Asks the permission host (or the PermissionRequest hook, or denies).
    fn permission(
        &mut self,
        tool: &str,
        input: &Value,
        suggestions: Value,
        tool_use_id: &str,
    ) -> Result<Decision, Stop> {
        match self.s.permission_mode.as_str() {
            "bypassPermissions" => return Ok(Decision::Allow { input: input.clone(), permissions: vec![] }),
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
                log(
                    "permission_answer",
                    json!({
                        "tool": tool,
                        "subtype": r.get("subtype"),
                        "behavior": behavior,
                        "has_updated_input": resp.get("updatedInput").is_some(),
                        "updated_permissions": perms.len(),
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

    fn result(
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
            "usage": { "input_tokens": acc.input, "output_tokens": acc.output, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 40 * u64::from(acc.calls) },
            "modelUsage": { self.s.model.clone(): { "inputTokens": acc.input, "outputTokens": acc.output, "costUSD": self.cost_total } },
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
    fn turn(&mut self, msg: &Value) -> Option<i32> {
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
        if lower.contains("think") {
            let thinking =
                json!({ "type": "thinking", "thinking": "Let me think about this carefully.", "signature": "sig" });
            self.model_call(acc, vec![thinking], "end_turn", 1)?;
        }
        if lower.contains("read") {
            let id = self.tool_id();
            let input = json!({ "file_path": self.s.cwd.join("README.md").to_string_lossy() });
            self.model_call(
                acc,
                vec![json!({ "type": "tool_use", "id": id, "name": "Read", "input": input })],
                "tool_use",
                1,
            )?;
            self.pause(self.delay)?;
            self.tool_result(&id, json!("1\t# Fake project\n"), false, None, json!({ "type": "text" }));
            notes.push("The README says it is a fake project.".into());
        }
        if lower.contains("tool") || lower.contains("perm") || lower.contains("hidden") {
            let id = self.tool_id();
            let command = if lower.contains("hidden") { "echo fake\u{202e}-claude" } else { "echo fake-claude" };
            let input = json!({ "command": command, "description": "Print a test line" });
            self.model_call(
                acc,
                vec![
                    json!({ "type": "text", "text": "I'll run a quick command to check." }),
                    json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input }),
                ],
                "tool_use",
                2,
            )?;
            let needs = lower.contains("perm") || lower.contains("hidden");
            let decision = if needs {
                let suggestions = json!([
                    { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "echo fake-claude" }], "behavior": "allow", "destination": "localSettings" },
                    { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "echo fake-claude" }], "behavior": "allow", "destination": "session" }
                ]);
                self.permission("Bash", &input, suggestions, &id)?
            } else {
                Decision::Allow { input: input.clone(), permissions: vec![] }
            };
            match decision {
                Decision::Allow { .. } => {
                    self.pause(self.delay)?;
                    self.tool_result(
                        &id,
                        json!("fake-claude\n"),
                        false,
                        None,
                        json!({ "stdout": "fake-claude\n", "stderr": "", "interrupted": false }),
                    );
                    notes.push("The command printed `fake-claude`.".into());
                }
                Decision::Deny(message) => {
                    acc.denials.push(json!({ "tool_name": "Bash", "tool_use_id": id, "tool_input": input }));
                    self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
                    notes.push(format!("The Bash call was denied: {message}"));
                }
            }
        }
        if lower.contains("big") {
            let id = self.tool_id();
            let input = json!({ "pattern": "x", "path": "." });
            self.model_call(
                acc,
                vec![json!({ "type": "tool_use", "id": id, "name": "Grep", "input": input })],
                "tool_use",
                1,
            )?;
            self.tool_result(&id, json!("x".repeat(100_000)), false, None, Value::Null);
            notes.push("The search found many lines.".into());
        }
        if lower.contains("agent") {
            let task = self.tool_id();
            let input =
                json!({ "subagent_type": "Explore", "description": "Look around", "prompt": "Find the README" });
            self.model_call(
                acc,
                vec![json!({ "type": "tool_use", "id": task, "name": "Agent", "input": input })],
                "tool_use",
                1,
            )?;
            self.sub(&task, json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": "Find the README" }] }, "parent_tool_use_id": task }));
            let read = self.tool_id();
            let rinput = json!({ "file_path": self.s.cwd.join("README.md").to_string_lossy() });
            let msg = self.s.assistant_message(
                json!([{ "type": "tool_use", "id": read, "name": "Read", "input": rinput }]),
                "tool_use",
                0,
            );
            self.sub(&task, json!({ "type": "assistant", "message": msg, "parent_tool_use_id": task }));
            self.pause(self.delay)?;
            self.tool_result(&read, json!("1\t# Fake project\n"), false, Some(&task), Value::Null);
            if self.forward_text {
                let msg = self.s.assistant_message(
                    json!([{ "type": "text", "text": "The README is at the root." }]),
                    "end_turn",
                    26,
                );
                self.sub(&task, json!({ "type": "assistant", "message": msg, "parent_tool_use_id": task }));
            }
            self.pause(self.delay)?;
            self.tool_result(
                &task,
                json!([{ "type": "text", "text": "The README is at the root." }]),
                false,
                None,
                json!({ "status": "completed" }),
            );
            notes.push("The agent found the README.".into());
        }
        if lower.contains("todo") {
            let id = self.tool_id();
            let input = json!({ "todos": [
                { "content": "Read the code", "activeForm": "Reading the code", "status": "completed" },
                { "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "in_progress" },
                { "content": "Run the tests", "activeForm": "Running the tests", "status": "pending" }
            ] });
            self.model_call(
                acc,
                vec![json!({ "type": "tool_use", "id": id, "name": "TodoWrite", "input": input })],
                "tool_use",
                1,
            )?;
            self.tool_result(&id, json!("Todos have been modified successfully."), false, None, Value::Null);
            notes.push("I made a plan with three steps.".into());
        }
        if lower.contains("ask") {
            if !self.stdio_host {
                notes.push("I cannot ask questions here.".into());
            } else {
                let id = self.tool_id();
                let input = json!({ "questions": [{
                    "question": "Which color should the button be?",
                    "header": "Color",
                    "options": [{ "label": "Blue", "description": "Calm" }, { "label": "Red", "description": "Bold" }],
                    "multiSelect": false
                }] });
                self.model_call(
                    acc,
                    vec![json!({ "type": "tool_use", "id": id, "name": "AskUserQuestion", "input": input })],
                    "tool_use",
                    1,
                )?;
                match self.permission("AskUserQuestion", &input, json!([]), &id)? {
                    Decision::Allow { input: answered, .. } => {
                        let answers = answered.get("answers").cloned().unwrap_or(Value::Null);
                        let pairs: Vec<String> = answers
                            .as_object()
                            .into_iter()
                            .flatten()
                            .map(|(q, a)| format!("\"{q}\"=\"{}\"", a.as_str().unwrap_or("")))
                            .collect();
                        let text = format!(
                            "User has answered your questions: {}. You can now continue with the user's answers in mind.",
                            pairs.join(", ")
                        );
                        self.tool_result(
                            &id,
                            json!(text),
                            false,
                            None,
                            json!({ "questions": input["questions"], "answers": answers }),
                        );
                        let color =
                            answers.get("Which color should the button be?").and_then(Value::as_str).unwrap_or("?");
                        notes.push(format!("You chose {color}."));
                    }
                    Decision::Deny(message) => {
                        self.tool_result(
                            &id,
                            json!(format!("The user doesn't want to proceed with this tool use. {message}")),
                            true,
                            None,
                            Value::Null,
                        );
                        notes.push("You declined to answer.".into());
                    }
                }
            }
        }
        if lower.contains("plan") {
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
                let suggestions = json!([{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }]);
                match self.permission("ExitPlanMode", &input, suggestions, &id)? {
                    Decision::Allow { permissions, .. } => {
                        let mode = permissions
                            .iter()
                            .find(|p| p.get("type").and_then(Value::as_str) == Some("setMode"))
                            .and_then(|p| p.get("mode").and_then(Value::as_str))
                            .unwrap_or("default")
                            .to_string();
                        self.s.permission_mode = mode.clone();
                        emit(
                            &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": mode, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
                        );
                        self.tool_result(
                            &id,
                            json!("User has approved your plan. You can now start coding."),
                            false,
                            None,
                            Value::Null,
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
        }
        if lower.contains("elicit") {
            let outs = self.s.fire(
                "Elicitation",
                json!({ "mcp_server_name": "fake-mcp", "message": "Pick a color", "mode": "form", "requested_schema": { "type": "object", "properties": { "color": { "type": "string" } } } }),
            );
            let action = outs
                .iter()
                .filter_map(|o| serde_json::from_str::<Value>(o.stdout.trim()).ok())
                .find_map(|v| {
                    v.get("hookSpecificOutput")
                        .and_then(|h| h.get("action"))
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .unwrap_or_else(|| "cancel".into());
            log("elicitation_answer", json!({ "action": action }));
            notes.push(format!("The elicitation was answered with {action}."));
        }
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

    fn sub(&mut self, _task: &str, mut v: Value) {
        v["session_id"] = json!(self.s.session_id);
        v["uuid"] = json!(self.s.uuid());
        emit(&v);
    }

    fn tool_id(&mut self) -> String {
        format!("toolu_fake_{}", self.s.rng.hex(20))
    }
}

enum Ending {
    Done(String),
    ApiError,
    Crash,
}

#[derive(Default)]
struct Acc {
    calls: u32,
    input: u64,
    output: u64,
    denials: Vec<Value>,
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

/// Block types of a user message (for the log; no content).
fn blocks(msg: &Value) -> Vec<Value> {
    match msg.get("message").and_then(|m| m.get("content")) {
        Some(Value::Array(b)) => b.iter().map(|x| x.get("type").cloned().unwrap_or(Value::Null)).collect(),
        Some(Value::String(_)) => vec![json!("string")],
        _ => vec![],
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
