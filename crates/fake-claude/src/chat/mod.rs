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
//! - **Control protocol.** `initialize` (commands, the model catalog `models` with effort
//!   levels and Auto support, an `account` with `apiKeySource`, `fast_mode_state`),
//!   `interrupt` (the turn ends with `error_during_execution`; an open permission request
//!   gets a `control_cancel_request`), `set_model`, `set_permission_mode` (`auto` only on a
//!   model with Auto: "Cannot set permission mode to auto: auto mode unavailable for this
//!   model"), `apply_flag_settings` (`effortLevel`, `ultracode`; the keys sent are logged),
//!   `get_settings` (`applied.effort` / `applied.ultracode`, plus an `effective.env` value a
//!   host must not keep); any other subtype gets an error response.
//! - **Auto mode** approves the calls that would ask (the classifier), logged as
//!   `auto_approved`.
//! - **Permission host.** With `--permission-prompt-tool stdio`, a call that needs
//!   approval, AskUserQuestion and ExitPlanMode send `can_use_tool` control requests and
//!   wait for the `control_response` (`allow` with `updatedInput` / `updatedPermissions`,
//!   or `deny`). Without it, AskUserQuestion and ExitPlanMode are unavailable and a call
//!   that needs approval goes to a PermissionRequest hook or is denied, as in `-p`.
//!
//! What a turn does follows words in the prompt (case-insensitive; combinable):
//! `think` (a thinking block with `system/thinking_tokens` frames), `ponder` (a long
//! thinking block whose text is omitted, as on Opus 5.5), `slow` (a long streamed reply,
//! interruptible), `read`
//! (Read, no approval), `tool` (Bash, no approval), `perm` (Bash that needs approval),
//! `agent` (an Explore subagent that reads a file), `background` (an Explore subagent
//! launched in the background: `async_launched`, later `task_notification` and a
//! task-notification turn), `todo` (TodoWrite), `ask`
//! (AskUserQuestion), `plan` (ExitPlanMode), `elicit` (an MCP elicitation through the
//! Elicitation hook), `big` (a 100 KB tool result), `hidden` (a tool input with a bidi
//! control), `apierror` (an API error result), `bye` (exit 0 after the result), `crash`
//! (exit 3 in the middle of the turn).
//!
//! Knobs: `FAKE_CLAUDE_STREAM_DELAY_MS` (pause between streamed pieces, default 2;
//! `slow` turns use at least 40, `ponder` at least 80), `FAKE_CLAUDE_API_KEY_SOURCE`
//! (overrides `apiKeySource`), `FAKE_CLAUDE_STREAM_INIT`, `FAKE_CLAUDE_THINKING_DISPLAY`
//! (`omitted`: thinking text is never sent, as on Opus 5.5), `FAKE_CLAUDE_CAPABILITIES`
//! (replaces the `capabilities` of `system/init`); all in `--help`. Every stdin line is logged by
//! type and subtype only (`stdin`), and every permission answer by its shape
//! (`permission_answer`, with the `updatedPermissions` types and destinations).
//!
//! Modules: this file holds the chat state, the stdin thread and the event loop;
//! `init` the `system/init` frame and the `initialize` response; `turn` one user
//! message turn (model calls, tool results, the `result` frame); `control` the host's
//! control requests and the `can_use_tool` requests the fake sends; `scenarios` one
//! file per prompt-triggered scenario.

mod control;
mod init;
mod scenarios;
mod turn;

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, Write};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::cli::Parsed;
use crate::knobs::{Knob, knob};
use crate::log::log;
use crate::session::Session;

/// The structured mode's knobs (`crate::knobs`); a scenario lists its own in its file.
#[rustfmt::skip]
const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_STREAM_DELAY_MS", "<ms>", "2", "structured mode: pause between streamed pieces (`slow` at least 40, `ponder` 80)"),
    knob("FAKE_CLAUDE_STREAM_INIT", "first-message", "at start", "structured mode: system/init before the first turn instead of at start"),
    knob("FAKE_CLAUDE_API_KEY_SOURCE", "<source>", "from FAKE_CLAUDE_AUTH", "structured mode: apiKeySource in system/init and initialize"),
];

/// Every knob of the structured mode, for the registry.
pub(crate) fn knobs() -> impl Iterator<Item = &'static Knob> {
    KNOBS.iter().chain(init::KNOBS).chain(scenarios::knobs())
}

enum Input {
    Line(Value),
    Eof,
}

/// Why a turn stopped early.
enum Stop {
    Interrupted,
    Eof,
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
    /// The flag layer's `effortLevel` (`apply_flag_settings`); `None`: never set.
    flag_effort: Option<Option<String>>,
    /// Ultracode on (`--effort ultracode`, `"ultracode": true` in `--settings`, or
    /// `apply_flag_settings`).
    ultracode: bool,
    /// `FAKE_CLAUDE_THINKING_DISPLAY=omitted`.
    thinking_omitted: bool,
    /// Background agents still running (`background`); they end while the chat is idle.
    background: Vec<scenarios::Background>,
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
    let ultracode =
        s.effort.as_deref() == Some("ultracode") || s.settings.get("ultracode").and_then(Value::as_bool) == Some(true);
    let mut c = Chat {
        flag_effort: None,
        ultracode,
        thinking_omitted: std::env::var("FAKE_CLAUDE_THINKING_DISPLAY").ok().as_deref() == Some("omitted"),
        background: Vec::new(),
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
            // Background agents end with the input (their notifications, no more turns).
            c.finish_background(true);
            break;
        }
        // Idle: wait for input, or until the next background agent ends.
        match c.background_due() {
            Some(due) if due <= Instant::now() => c.finish_background(false),
            Some(due) => match c.rx.recv_timeout(due.saturating_duration_since(Instant::now())) {
                Ok(input) => c.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => c.eof = true,
            },
            None => match c.rx.recv() {
                Ok(input) => c.handle(input),
                Err(_) => c.eof = true,
            },
        }
    }
    c.s.end("other");
    0
}

impl Chat {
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
}

/// Block types of a user message (for the log; no content).
fn blocks(msg: &Value) -> Vec<Value> {
    match msg.get("message").and_then(|m| m.get("content")) {
        Some(Value::Array(b)) => b.iter().map(|x| x.get("type").cloned().unwrap_or(Value::Null)).collect(),
        Some(Value::String(_)) => vec![json!("string")],
        _ => vec![],
    }
}
