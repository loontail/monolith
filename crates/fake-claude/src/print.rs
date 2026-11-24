//! Print mode (`-p`): text, json or stream-json output (brief A.13; the Agent SDK message
//! types in agent-sdk__typescript.md). Hooks run as in interactive mode, with one
//! MessageDisplay call per assistant message; a PermissionRequest that no hook decides is
//! denied (nobody can answer a prompt).

use std::io::{BufRead, Read, Write};

use serde_json::{Value, json};

use crate::cli::Parsed;
use crate::hooks::{self, Outcome, PermDecision, PreDecision, Status};
use crate::log::log;
use crate::session::Session;
use crate::turn::{self, ToolPlan};

const INPUT_PRICE: f64 = 3.0 / 1_000_000.0;
const OUTPUT_PRICE: f64 = 15.0 / 1_000_000.0;

pub fn run(p: &Parsed) -> i32 {
    let out_fmt = p.value("output-format").unwrap_or("text").to_string();
    let in_fmt = p.value("input-format").unwrap_or("text").to_string();
    if out_fmt == "stream-json" && !p.flag("verbose") {
        eprintln!("Error: When using --print, --output-format=stream-json requires --verbose");
        return 1;
    }
    if in_fmt == "stream-json" && out_fmt != "stream-json" {
        eprintln!("Error: --input-format=stream-json requires output-format=stream-json.");
        return 1;
    }
    if p.flag("bg") {
        eprintln!("Error: --bg cannot be used with --print");
        return 1;
    }
    let first_prompt = if in_fmt == "text" {
        let prompt = match p.positionals.first() {
            Some(prompt) => prompt.clone(),
            None => {
                let mut s = String::new();
                let _ = std::io::stdin().read_to_string(&mut s);
                s.trim_end().to_string()
            }
        };
        if prompt.trim().is_empty() {
            eprintln!("Error: Input must be provided either through stdin or as a prompt argument when using --print");
            return 1;
        }
        Some(prompt)
    } else {
        None
    };
    let s = match Session::new(p) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            // V1 (a3-resume-missing:2): with the variable a refused start also writes a
            // result, without `startup_failure_reason` for a conversation it does not know.
            let results = std::env::var("CLAUDE_CODE_STARTUP_FAILURE_RESULTS");
            if out_fmt == "stream-json" && matches!(results.as_deref().map(str::trim), Ok("1" | "true")) {
                println!(
                    "{}",
                    json!({
                        "type": "result", "subtype": "error_during_execution", "duration_ms": 0, "duration_api_ms": 0,
                        "is_error": true, "num_turns": 0, "stop_reason": null, "session_id": p.value("resume"),
                        "total_cost_usd": 0, "usage": { "input_tokens": 0, "output_tokens": 0 }, "modelUsage": {},
                        "permission_denials": [], "uuid": uuid::Uuid::new_v4().to_string(), "errors": [e], "result_index": 0
                    })
                );
            }
            return 1;
        }
    };
    if in_fmt == "stream-json" && s.auth.logged_in() {
        // The long-lived structured mode with the control protocol (Dardanus chats).
        return crate::chat::run(p, s);
    }
    let mut pm = PrintMode {
        stream: out_fmt == "stream-json",
        partial: p.flag("include-partial-messages") && out_fmt == "stream-json",
        hook_events: p.flag("include-hook-events") && out_fmt == "stream-json",
        replay: p.flag("replay-user-messages"),
        max_turns: p.value("max-turns").and_then(|v| v.parse().ok()),
        budget: p.value("max-budget-usd").and_then(|v| v.parse().ok()),
        cost_total: 0.0,
        s,
    };
    if p.value("permission-prompt-tool").is_some() {
        log(
            "not_simulated",
            json!({ "flag": "--permission-prompt-tool", "detail": "no MCP host; undecided requests are denied" }),
        );
    }

    pm.s.transcript.touch();
    let extra = json!({ "source": pm.s.source, "model": pm.s.model });
    pm.fire("SessionStart", extra);
    pm.emit_init();

    let mut last: Option<Value> = None;
    if !pm.s.auth.logged_in() {
        let r = pm.result("success", true, Some("Not logged in · Please run /login"), &Acc::default(), Vec::new());
        pm.emit(&r);
        last = Some(r);
    } else if let Some(prompt) = first_prompt {
        let r = pm.turn(&prompt);
        pm.emit(&r);
        last = Some(r);
    } else {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            let v: Value = match serde_json::from_str(&line) {
                Ok(v) => v,
                Err(e) => {
                    eprintln!("Error parsing streaming input line: {e}");
                    continue;
                }
            };
            match v.get("type").and_then(Value::as_str) {
                Some("user") => {
                    let text = user_text(v.get("message").unwrap_or(&Value::Null));
                    if pm.replay {
                        let uuid =
                            v.get("uuid").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| pm.s.uuid());
                        let echo = json!({
                            "type": "user",
                            "message": v.get("message").cloned().unwrap_or(Value::Null),
                            "parent_tool_use_id": null,
                            "session_id": pm.s.session_id,
                            "uuid": uuid,
                            "isReplay": true
                        });
                        pm.emit(&echo);
                    }
                    let r = pm.turn(&text);
                    pm.emit(&r);
                    last = Some(r);
                }
                Some("control_request") => {
                    let id = v.get("request_id").cloned().unwrap_or(Value::Null);
                    pm.emit(&json!({
                        "type": "control_response",
                        "response": { "subtype": "error", "request_id": id, "error": "fake-claude: control requests are not simulated" }
                    }));
                }
                other => log("stream_input_ignored", json!({ "type": other })),
            }
        }
    }

    pm.fire("SessionEnd", json!({ "reason": "other" }));
    let Some(r) = last else { return 0 };
    let is_error = r.get("is_error").and_then(Value::as_bool).unwrap_or(false);
    match out_fmt.as_str() {
        "json" => println!("{r}"),
        "text" => {
            let text = r
                .get("result")
                .and_then(Value::as_str)
                .map(str::to_string)
                .or_else(|| {
                    r.get("errors")
                        .and_then(Value::as_array)
                        .and_then(|e| e.first())
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .unwrap_or_default();
            println!("{text}");
        }
        _ => {}
    }
    if is_error { 1 } else { 0 }
}

fn user_text(message: &Value) -> String {
    match message.get("content") {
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

#[derive(Default)]
struct Acc {
    calls: u32,
    input_tokens: u64,
    output_tokens: u64,
    denials: Vec<Value>,
    last_text: String,
}

enum Stop {
    MaxTurns,
    Budget,
}

struct PrintMode {
    s: Session,
    stream: bool,
    partial: bool,
    hook_events: bool,
    replay: bool,
    max_turns: Option<u32>,
    budget: Option<f64>,
    cost_total: f64,
}

impl PrintMode {
    fn emit(&self, v: &Value) {
        if self.stream {
            let mut o = std::io::stdout().lock();
            let _ = writeln!(o, "{v}");
            let _ = o.flush();
        }
    }

    fn fire(&mut self, event: &str, extra: Value) -> Vec<Outcome> {
        let outs = self.s.fire(event, extra);
        if self.hook_events {
            for o in &outs {
                let hook_id = self.s.uuid();
                let base = json!({ "type": "system", "hook_id": hook_id, "hook_name": format!("{event}:{}", o.source), "hook_event": event, "session_id": self.s.session_id });
                let mut started = base.clone();
                started["subtype"] = json!("hook_started");
                started["uuid"] = json!(self.s.uuid());
                self.emit(&started);
                let mut resp = base;
                resp["subtype"] = json!("hook_response");
                resp["uuid"] = json!(self.s.uuid());
                resp["output"] = json!(o.stdout);
                resp["stdout"] = json!(o.stdout);
                resp["stderr"] = json!(o.stderr);
                if let Some(c) = o.exit_code {
                    resp["exit_code"] = json!(c);
                }
                resp["outcome"] = json!(match o.status {
                    Status::Success => "success",
                    Status::Cancelled | Status::Timeout => "cancelled",
                    _ => "error",
                });
                self.emit(&resp);
            }
        }
        outs
    }

    fn emit_init(&mut self) {
        let plugins: Vec<Value> =
            self.s.plugins.iter().map(|p| json!({ "name": p.name, "path": p.root.to_string_lossy() })).collect();
        let init = json!({
            "type": "system",
            "subtype": "init",
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id,
            "apiKeySource": self.s.auth.api_key_source(),
            "claude_code_version": self.s.version,
            "cwd": self.s.cwd.to_string_lossy(),
            "tools": self.s.tools(),
            "mcp_servers": [],
            "model": self.s.model,
            "permissionMode": self.s.permission_mode,
            "slash_commands": ["clear", "compact", "context", "cost", "exit"],
            "output_style": "default",
            "agents": [],
            "skills": [],
            "plugins": plugins,
            "capabilities": []
        });
        self.emit(&init);
    }

    fn usage(input: u64, output: u64) -> Value {
        json!({
            "input_tokens": input,
            "cache_creation_input_tokens": 0,
            "cache_read_input_tokens": 0,
            "output_tokens": output,
            "server_tool_use": { "web_search_requests": 0, "web_fetch_requests": 0 },
            "service_tier": "standard"
        })
    }

    /// One simulated model request producing one assistant message.
    fn model_call(&mut self, acc: &mut Acc, turn_id: &str, content: Vec<Value>, stop_reason: &str) -> Result<(), Stop> {
        if self.max_turns.is_some_and(|m| acc.calls >= m) {
            return Err(Stop::MaxTurns);
        }
        acc.calls += 1;
        let text: String = content
            .iter()
            .filter_map(|b| {
                (b.get("type").and_then(Value::as_str) == Some("text"))
                    .then(|| b.get("text").and_then(Value::as_str))
                    .flatten()
            })
            .collect::<Vec<_>>()
            .join("\n");
        let input_tokens = 100 + acc.input_tokens / 2 + turn::tokens(&acc.last_text);
        let output_tokens = turn::tokens(&text) + 8 * (content.len() as u64 - 1);
        acc.input_tokens += input_tokens;
        acc.output_tokens += output_tokens;
        self.cost_total += input_tokens as f64 * INPUT_PRICE + output_tokens as f64 * OUTPUT_PRICE;
        let mut message = self.s.assistant_message(Value::Array(content.clone()), stop_reason, text.len());
        message["usage"] = json!({ "input_tokens": input_tokens, "output_tokens": output_tokens, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0 });
        if self.partial {
            self.emit_partials(&message, &content, output_tokens);
        }
        let uuid = self.s.uuid();
        self.emit(&json!({
            "type": "assistant",
            "message": message,
            "parent_tool_use_id": null,
            "session_id": self.s.session_id,
            "uuid": uuid
        }));
        if !text.is_empty() {
            let message_id = self.s.uuid();
            self.fire(
                "MessageDisplay",
                json!({ "turn_id": turn_id, "message_id": message_id, "index": 0, "final": true, "delta": text }),
            );
            acc.last_text = text;
        }
        self.s.record_assistant(message);
        if self.budget.is_some_and(|b| self.cost_total > b) {
            return Err(Stop::Budget);
        }
        Ok(())
    }

    fn emit_partials(&mut self, message: &Value, content: &[Value], output_tokens: u64) {
        let mut start = message.clone();
        start["content"] = json!([]);
        start["stop_reason"] = Value::Null;
        let mut events = vec![json!({ "type": "message_start", "message": start })];
        for (i, block) in content.iter().enumerate() {
            match block.get("type").and_then(Value::as_str) {
                Some("tool_use") => {
                    let mut b = block.clone();
                    b["input"] = json!({});
                    events.push(json!({ "type": "content_block_start", "index": i, "content_block": b }));
                    let partial = block.get("input").map(Value::to_string).unwrap_or_default();
                    events.push(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "input_json_delta", "partial_json": partial } }));
                }
                _ => {
                    events.push(json!({ "type": "content_block_start", "index": i, "content_block": { "type": "text", "text": "" } }));
                    let text = block.get("text").and_then(Value::as_str).unwrap_or("");
                    for piece in text.split_inclusive('\n') {
                        events.push(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "text_delta", "text": piece } }));
                    }
                }
            }
            events.push(json!({ "type": "content_block_stop", "index": i }));
        }
        events.push(json!({ "type": "message_delta", "delta": { "stop_reason": message["stop_reason"], "stop_sequence": null }, "usage": { "output_tokens": output_tokens } }));
        events.push(json!({ "type": "message_stop" }));
        for e in events {
            let uuid = self.s.uuid();
            self.emit(&json!({ "type": "stream_event", "event": e, "parent_tool_use_id": null, "uuid": uuid, "session_id": self.s.session_id }));
        }
    }

    fn result(&mut self, subtype: &str, is_error: bool, text: Option<&str>, acc: &Acc, errors: Vec<String>) -> Value {
        let mut r = json!({
            "type": "result",
            "subtype": subtype,
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id,
            "duration_ms": 50 + 120 * u64::from(acc.calls),
            "duration_api_ms": 100 * u64::from(acc.calls),
            "is_error": is_error,
            "num_turns": acc.calls,
            "stop_reason": if subtype == "success" && !is_error { json!("end_turn") } else { Value::Null },
            "total_cost_usd": (self.cost_total * 1_000_000.0).round() / 1_000_000.0,
            "usage": Self::usage(acc.input_tokens, acc.output_tokens),
            "modelUsage": {
                self.s.model.clone(): {
                    "inputTokens": acc.input_tokens,
                    "outputTokens": acc.output_tokens,
                    "cacheReadInputTokens": 0,
                    "cacheCreationInputTokens": 0,
                    "webSearchRequests": 0,
                    "costUSD": (self.cost_total * 1_000_000.0).round() / 1_000_000.0,
                    "contextWindow": 200000,
                    "maxOutputTokens": 32000
                }
            },
            "permission_denials": acc.denials,
        });
        if subtype == "success" {
            r["result"] = json!(text.unwrap_or(""));
        } else {
            r["errors"] = json!(errors);
        }
        r
    }

    fn stopped(&mut self, why: Stop, acc: &Acc) -> Value {
        match why {
            Stop::MaxTurns => {
                let n = self.max_turns.unwrap_or(0);
                self.result("error_max_turns", true, None, acc, vec![format!("Reached maximum number of turns ({n})")])
            }
            Stop::Budget => {
                let b = self.budget.unwrap_or(0.0);
                self.result("error_max_budget_usd", true, None, acc, vec![format!("Reached maximum budget (${b})")])
            }
        }
    }

    fn turn(&mut self, prompt: &str) -> Value {
        let mut acc = Acc::default();
        self.s.prompt_id = Some(self.s.uuid());
        self.s.record_user(prompt);
        let outs = self.fire("UserPromptSubmit", json!({ "prompt": prompt }));
        if let Some(reason) = hooks::prompt_block(&outs) {
            let text = format!("Prompt blocked by a UserPromptSubmit hook: {reason}");
            return self.result("success", true, Some(&text), &acc, Vec::new());
        }
        let turn_id = self.s.uuid();
        let plan = turn::plan(prompt, &mut self.s.rng);
        if plan.api_error {
            let uuid = self.s.uuid();
            let message =
                self.s.assistant_message(json!([{ "type": "text", "text": turn::API_ERROR_TEXT }]), "stop_sequence", 0);
            self.emit(&json!({ "type": "assistant", "message": message, "parent_tool_use_id": null, "session_id": self.s.session_id, "uuid": uuid, "error": "server_error" }));
            self.fire(
                "StopFailure",
                json!({ "error": "server_error", "error_details": "500 api_error (fake-claude simulated failure)", "last_assistant_message": turn::API_ERROR_TEXT }),
            );
            let mut r = self.result("success", true, Some(turn::API_ERROR_TEXT), &acc, Vec::new());
            r["api_error_status"] = json!(500);
            return r;
        }
        let mut reply = plan.reply.clone();
        if let (Some(tool), Some(intro)) = (plan.tool.clone(), plan.intro.clone()) {
            let content = vec![
                json!({ "type": "text", "text": intro }),
                json!({ "type": "tool_use", "id": tool.tool_use_id, "name": tool.name, "input": tool.input }),
            ];
            if let Err(why) = self.model_call(&mut acc, &turn_id, content, "tool_use") {
                return self.stopped(why, &acc);
            }
            match self.decide(&tool) {
                Ok(()) => {
                    self.tool_result(&tool, &format!("{}\n", tool.output), false);
                    self.fire(
                        "PostToolUse",
                        json!({ "tool_name": tool.name, "tool_input": tool.input, "tool_response": tool.response(), "tool_use_id": tool.tool_use_id, "duration_ms": 12 }),
                    );
                }
                Err(message) => {
                    acc.denials.push(
                        json!({ "tool_name": tool.name, "tool_use_id": tool.tool_use_id, "tool_input": tool.input }),
                    );
                    self.tool_result(&tool, &message, true);
                    reply = self.s.denied_reply(&tool, &message);
                }
            }
        }
        if let Err(why) =
            self.model_call(&mut acc, &turn_id, vec![json!({ "type": "text", "text": reply })], "end_turn")
        {
            return self.stopped(why, &acc);
        }
        let last = acc.last_text.clone();
        self.fire(
            "Stop",
            json!({ "stop_hook_active": false, "last_assistant_message": last, "background_tasks": [], "session_crons": [] }),
        );
        self.result("success", false, Some(&last), &acc, Vec::new())
    }

    /// PreToolUse, then the permission decision. `Err` carries the denial text.
    fn decide(&mut self, tool: &ToolPlan) -> Result<(), String> {
        let outs = self.fire(
            "PreToolUse",
            json!({ "tool_name": tool.name, "tool_input": tool.input, "tool_use_id": tool.tool_use_id }),
        );
        let ask = match hooks::pretool_decision(&outs) {
            PreDecision::Deny(reason) => return Err(reason),
            PreDecision::Allow => false,
            PreDecision::Ask => true,
            PreDecision::Defer | PreDecision::None => tool.needs_permission,
        };
        if !ask {
            return Ok(());
        }
        match self.s.permission_mode.as_str() {
            "bypassPermissions" => return Ok(()),
            "dontAsk" => return Err(format!("Permission to use {} was denied (dontAsk mode)", tool.name)),
            _ => {}
        }
        let outs = self.fire(
            "PermissionRequest",
            json!({ "tool_name": tool.name, "tool_input": tool.input, "permission_suggestions": tool.suggestions() }),
        );
        match hooks::permission_decision(&outs) {
            Some(PermDecision::Allow { .. }) => Ok(()),
            Some(PermDecision::Deny { message, .. }) => Err(message),
            None => Err(format!(
                "Permission to use {} has been denied: no one can answer the prompt in print mode",
                tool.name
            )),
        }
    }

    fn tool_result(&mut self, tool: &ToolPlan, content: &str, is_error: bool) {
        self.s.record_tool_result(tool, content, is_error);
        let uuid = self.s.uuid();
        let mut msg = json!({
            "type": "user",
            "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": tool.tool_use_id, "content": content, "is_error": is_error }] },
            "parent_tool_use_id": null,
            "session_id": self.s.session_id,
            "uuid": uuid
        });
        if !is_error {
            msg["tool_use_result"] = tool.response();
        }
        self.emit(&msg);
    }
}
