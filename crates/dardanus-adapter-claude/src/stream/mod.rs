//! The stream-json protocol of `claude -p --input-format stream-json --output-format
//! stream-json --verbose --include-partial-messages` (ADR 0008; message shapes from the
//! Agent SDK reference, code.claude.com/docs/en/agent-sdk/typescript, and B2
//! headless.md SDK-43..SDK-81; docs/design/chat-structured.md §2).
//!
//! - Outgoing lines ([`user_message`], [`control_request`], [`control_success`],
//!   [`control_error`]) are single-line JSON ending in LF, never blank lines (B2 SDK-74).
//! - [`StreamMapper`] turns each parsed stdout line into core [`Event`]s, session
//!   [`Signal`]s and at most one [`ControlIn`] (a control request, response or cancel
//!   for the session to handle). Parsing is tolerant (brief §12.3): unknown fields are
//!   ignored, unknown message types become one `warning` per type, nothing panics.
//! - Strings shown to the user are cleaned after parsing ([`clean_text`]): C0 controls
//!   except tab and line breaks, DEL, C1 and bidirectional overrides are removed, since
//!   the stream escapes them but the parsed strings contain them again (B2 SDK-73).
//!   Tool inputs are kept as sent; [`has_hidden`] flags hidden characters in them so a
//!   card can say so.
//! - Stored payloads are bounded: tool results at [`MAX_RESULT_BYTES`] of text, assistant
//!   text at [`MAX_TEXT_BYTES`], tool inputs at [`MAX_INPUT_BYTES`]. Image data is never
//!   stored (counted only).

use std::collections::{HashMap, HashSet};

use dardanus_core::{Event, EventKind, EventSource, ItemId, SessionId, Timestamp};
use serde_json::{Map, Value, json};

/// The longest stdout line read; a longer one is dropped with a warning (spec §1).
pub const MAX_LINE_BYTES: usize = 16 << 20;
/// Tool result text kept for storage (spec §2).
pub const MAX_RESULT_BYTES: usize = 64 << 10;
/// Assistant text or thinking kept per block.
pub const MAX_TEXT_BYTES: usize = 1 << 20;
/// A tool input larger than this (serialized) is stored as a stub.
pub const MAX_INPUT_BYTES: usize = 256 << 10;

// ---------------------------------------------------------------------------------------
// Outgoing lines
// ---------------------------------------------------------------------------------------

/// One user message (SDKUserMessage): `content` blocks (text first, then images and
/// documents), `parent_tool_use_id: null`, the Dardanus message id as `uuid`, and
/// `origin: {kind: "human"}` because the user typed it (B2 SDK-68, CLN-23).
pub fn user_message(uuid: &str, content: Vec<Value>) -> Value {
    json!({
        "type": "user",
        "message": { "role": "user", "content": content },
        "parent_tool_use_id": null,
        "uuid": uuid,
        "origin": { "kind": "human" }
    })
}

/// `{type: "control_request", request_id, request}` (B2 SDK-57).
pub fn control_request(request_id: &str, request: Value) -> Value {
    json!({ "type": "control_request", "request_id": request_id, "request": request })
}

/// The success `control_response` echoing `request_id` (B2 SDK-57).
pub fn control_success(request_id: &str, response: Value) -> Value {
    json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id, "response": response } })
}

/// The error `control_response` for a request Dardanus does not serve.
pub fn control_error(request_id: &str, error: &str) -> Value {
    json!({ "type": "control_response", "response": { "subtype": "error", "request_id": request_id, "error": error } })
}

/// Compact JSON plus LF: always one line (serde escapes line breaks inside strings).
pub fn line(v: &Value) -> Vec<u8> {
    let mut bytes = serde_json::to_vec(v).unwrap_or_else(|_| b"{}".to_vec());
    bytes.push(b'\n');
    bytes
}

// ---------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------

fn hidden(c: char) -> bool {
    let u = u32::from(c);
    (u < 0x20 && !matches!(c, '\t' | '\n' | '\r'))
        || u == 0x7f
        || (0x80..=0x9f).contains(&u)
        || (0x202a..=0x202e).contains(&u)
        || (0x2066..=0x2069).contains(&u)
        || u == 0x200e
        || u == 0x200f
        || u == 0x061c
}

/// Removes C0 controls except tab, LF and CR, DEL, C1 and bidirectional controls.
pub fn clean_text(s: &str) -> String {
    if !s.chars().any(hidden) {
        return s.to_string();
    }
    s.chars().filter(|c| !hidden(*c)).collect()
}

/// True when any string in `v` holds a character [`clean_text`] would remove.
pub fn has_hidden(v: &Value) -> bool {
    match v {
        Value::String(s) => s.chars().any(hidden),
        Value::Array(a) => a.iter().any(has_hidden),
        Value::Object(m) => m.iter().any(|(k, v)| k.chars().any(hidden) || has_hidden(v)),
        _ => false,
    }
}

/// At most `max` bytes of `s`, cut at a character boundary.
pub fn truncate(s: &str, max: usize) -> (&str, bool) {
    if s.len() <= max {
        return (s, false);
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    (&s[..end], true)
}

/// The tool kind the chat shows (spec §2) and, for MCP tools, the server name.
pub fn tool_kind(name: &str) -> (&'static str, Option<String>) {
    if let Some(rest) = name.strip_prefix("mcp__") {
        let server = rest.split("__").next().filter(|s| !s.is_empty()).map(str::to_string);
        return ("mcp", server);
    }
    let kind = match name {
        "Read" | "NotebookRead" => "read",
        "Edit" | "MultiEdit" | "NotebookEdit" => "edit",
        "Write" => "write",
        "Bash" | "BashOutput" | "KillShell" | "KillBash" | "TaskStop" | "PowerShell" | "Monitor" => "bash",
        "Grep" | "Glob" | "LS" | "ToolSearch" | "LSP" => "search",
        "WebFetch" | "WebSearch" | "web_search" | "web_fetch" => "web",
        "Task" | "Agent" => "task",
        "TodoWrite" => "todo",
        "ExitPlanMode" | "EnterPlanMode" => "plan",
        "AskUserQuestion" => "question",
        _ => "other",
    };
    (kind, None)
}

fn is_subagent_tool(name: &str) -> bool {
    matches!(name, "Task" | "Agent")
}

fn s<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

fn u(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// `{input, output, cacheRead, cacheWrite}` from an API usage object.
pub fn usage(v: &Value) -> Value {
    json!({
        "input": u(v, "input_tokens"),
        "output": u(v, "output_tokens"),
        "cacheRead": u(v, "cache_read_input_tokens"),
        "cacheWrite": u(v, "cache_creation_input_tokens"),
    })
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

/// A tool input as stored: the input itself, or a stub when it is too large.
fn stored_input(input: &Value) -> (Value, bool) {
    let size = serde_json::to_vec(input).map(|v| v.len()).unwrap_or(0);
    if size <= MAX_INPUT_BYTES { (input.clone(), false) } else { (json!({ "bytes": size }), true) }
}

// ---------------------------------------------------------------------------------------
// Inbound mapping
// ---------------------------------------------------------------------------------------

/// A control-protocol message for the session to handle.
#[derive(Clone, Debug, PartialEq)]
pub enum ControlIn {
    /// A request from the CLI (`can_use_tool`, or a subtype Dardanus does not serve).
    Request { request_id: String, subtype: String, request: Value },
    /// The answer to a request Dardanus sent.
    Response { request_id: String, result: Result<Value, String> },
    /// The CLI withdrew one of its requests (for example after an interrupt).
    Cancel { request_id: String },
}

/// State changes the session needs besides the events.
#[derive(Clone, Debug, PartialEq)]
pub enum Signal {
    /// `system/init`.
    Init {
        session_id: Option<String>,
        api_key_source: Option<String>,
        permission_mode: Option<String>,
        model: Option<String>,
    },
    /// `conversation_reset` (`/clear`): the conversation id changed.
    Reset { session_id: Option<String> },
    /// The main conversation produced model output (a turn is running).
    Activity,
    /// A `result`: the turn ended.
    TurnEnded { failed: bool, total_cost_usd: Option<f64> },
    /// The CLI reported a permission mode (init or `system/status`).
    PermissionMode(String),
    /// The live background-task set (`system/background_tasks_changed`).
    BackgroundTasks(usize),
}

#[derive(Debug, Default)]
pub struct Mapped {
    pub events: Vec<Event>,
    pub signals: Vec<Signal>,
    pub control: Option<ControlIn>,
}

#[derive(Clone, Debug)]
struct ToolCall {
    name: String,
    started: Timestamp,
    agent_type: Option<String>,
    description: Option<String>,
}

/// Message types and `system` subtypes that are understood and deliberately not mapped.
const KNOWN_QUIET: &[&str] = &[
    "keep_alive",
    // 2.1.330 sends it per uuid-stamped user message (capability `msg_lifecycle_v1`);
    // undocumented, so not mapped yet (bugs-reported.md E5).
    "command_lifecycle",
    "tool_progress",
    "tool_use_summary",
    "prompt_suggestion",
    "auth_status",
    "system/hook_started",
    "system/hook_progress",
    "system/hook_response",
    "system/task_started",
    "system/task_progress",
    "system/task_updated",
    "system/task_notification",
    "system/session_state_changed",
    "system/files_persisted",
    "system/plugin_install",
    "system/control_request_progress",
    "system/local_command_output",
    "system/worker_shutting_down",
    "system/memory_recall",
    "system/elicitation_complete",
    "system/mirror_error",
];

/// Maps stdout lines of one chat (across its processes) to events.
#[derive(Debug)]
pub struct StreamMapper {
    session: SessionId,
    warned: HashSet<String>,
    /// Content blocks already seen per assistant message id (the block index of the next
    /// one; the CLI sends one `assistant` message per content block).
    blocks: HashMap<String, usize>,
    tools: HashMap<String, ToolCall>,
    /// The message id of the main conversation's current streamed message.
    stream_message: Option<String>,
    /// The thinking block that streams now (its block index), between its
    /// `content_block_start` and `content_block_stop`.
    open_thinking: Option<u64>,
    compacting: bool,
    last_usage: Option<Value>,
    context_tokens: Option<u64>,
}

impl StreamMapper {
    pub fn new(session: SessionId) -> StreamMapper {
        StreamMapper {
            session,
            warned: HashSet::new(),
            blocks: HashMap::new(),
            tools: HashMap::new(),
            stream_message: None,
            open_thinking: None,
            compacting: false,
            last_usage: None,
            context_tokens: None,
        }
    }

    fn event(&self, ts: Timestamp, kind: EventKind, payload: Value) -> Event {
        Event::new(self.session.clone(), ts, kind, EventSource::Stream, payload)
    }

    fn warn_once(&mut self, key: &str, ts: Timestamp, out: &mut Mapped) {
        if self.warned.insert(key.to_string()) {
            out.events.push(Event::new(
                self.session.clone(),
                ts,
                EventKind::Warning,
                EventSource::App,
                json!({ "code": "unknownMessage", "type": key, "message": format!("Claude Code sent a message type Dardanus does not know ({key}); it is ignored.") }),
            ));
        }
    }

    /// Tool calls (and subagents) still running when the process ended: they fail.
    pub fn abandon(&mut self, ts: Timestamp, reason: &str) -> Vec<Event> {
        let mut out = Vec::new();
        let mut open: Vec<(String, ToolCall)> = self.tools.drain().collect();
        open.sort_by_key(|a| a.1.started);
        for (id, call) in open {
            if is_subagent_tool(&call.name) {
                out.push(self.event(
                    ts,
                    EventKind::SubagentStopped,
                    json!({ "toolUseId": id, "agentType": call.agent_type, "description": call.description, "ended": reason }),
                ));
            }
            let mut e = self.event(ts, EventKind::ToolCallFailed, json!({ "toolUseId": id, "error": reason }));
            e.item_id = Some(ItemId::new(id));
            out.push(e);
        }
        self.blocks.clear();
        self.stream_message = None;
        self.open_thinking = None;
        if self.compacting {
            self.compacting = false;
            out.push(self.event(ts, EventKind::CompactionFinished, json!({ "ended": reason })));
        }
        out
    }

    /// Maps one parsed stdout line.
    pub fn map(&mut self, v: &Value, ts: Timestamp) -> Mapped {
        let mut out = Mapped::default();
        let Some(kind) = s(v, "type") else {
            self.warn_once("(no type)", ts, &mut out);
            return out;
        };
        match kind {
            "system" => self.system(v, ts, &mut out),
            "assistant" => self.assistant(v, ts, &mut out),
            "user" => self.user(v, ts, &mut out),
            "stream_event" => self.stream_event(v, ts, &mut out),
            "result" => self.result(v, ts, &mut out),
            "rate_limit_event" => self.rate_limit(v, ts, &mut out),
            "conversation_reset" => {
                let id = s(v, "new_conversation_id").map(str::to_string);
                out.events.push(self.event(
                    ts,
                    EventKind::VendorSessionStarted,
                    json!({ "vendorSessionId": id, "main": true, "source": "reset", "trigger": s(v, "trigger") }),
                ));
                out.signals.push(Signal::Reset { session_id: id });
            }
            "control_request" => {
                let request = v.get("request").cloned().unwrap_or(Value::Null);
                out.control = Some(ControlIn::Request {
                    request_id: s(v, "request_id").unwrap_or("").to_string(),
                    subtype: s(&request, "subtype").unwrap_or("").to_string(),
                    request,
                });
            }
            "control_response" => {
                let r = v.get("response").cloned().unwrap_or(Value::Null);
                let request_id = s(&r, "request_id").unwrap_or("").to_string();
                let result = match s(&r, "subtype") {
                    Some("success") => Ok(r.get("response").cloned().unwrap_or(Value::Null)),
                    _ => Err(s(&r, "error").unwrap_or("error").to_string()),
                };
                out.control = Some(ControlIn::Response { request_id, result });
            }
            "control_cancel_request" => {
                out.control = Some(ControlIn::Cancel { request_id: s(v, "request_id").unwrap_or("").to_string() });
            }
            k if KNOWN_QUIET.contains(&k) => {}
            other => {
                let key = other.chars().take(64).collect::<String>();
                self.warn_once(&key, ts, &mut out);
            }
        }
        out
    }

    fn system(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let sub = s(v, "subtype").unwrap_or("");
        match sub {
            "init" => {
                let names = |key: &str| -> Vec<Value> {
                    v.get(key)
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(|n| Value::String(clean_text(n)))
                        .collect()
                };
                let servers: Vec<Value> = v
                    .get("mcp_servers")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|m| json!({ "name": s(m, "name").map(clean_text), "status": s(m, "status") }))
                    .collect();
                let plugins: Vec<Value> = v
                    .get("plugins")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|p| s(p, "name").map(|n| Value::String(clean_text(n))))
                    .collect();
                let id = s(v, "session_id").map(str::to_string);
                let mode = s(v, "permissionMode").map(str::to_string);
                out.events.push(self.event(
                    ts,
                    EventKind::VendorSessionStarted,
                    json!({
                        "vendorSessionId": id,
                        "main": true,
                        "source": "init",
                        "model": s(v, "model"),
                        "permissionMode": mode,
                        "cwd": s(v, "cwd"),
                        "tools": names("tools"),
                        "slashCommands": names("slash_commands"),
                        "mcpServers": servers,
                        "plugins": plugins,
                        "apiKeySource": s(v, "apiKeySource"),
                        "claudeCodeVersion": s(v, "claude_code_version"),
                        "capabilities": names("capabilities"),
                        "outputStyle": s(v, "output_style"),
                        "effort": v.get("effort").cloned().unwrap_or(Value::Null),
                    }),
                ));
                out.signals.push(Signal::Init {
                    session_id: id,
                    api_key_source: s(v, "apiKeySource").map(str::to_string),
                    permission_mode: mode.clone(),
                    model: s(v, "model").map(str::to_string),
                });
                if let Some(m) = mode {
                    out.signals.push(Signal::PermissionMode(m));
                }
            }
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
            "background_tasks_changed" => {
                let tasks: Vec<Value> = v
                    .get("tasks")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter(|t| t.get("ambient").and_then(Value::as_bool) != Some(true))
                    .map(|t| {
                        json!({
                            "taskId": s(t, "task_id"),
                            "taskType": s(t, "task_type"),
                            "description": s(t, "description").map(clean_text),
                            "subagentType": s(t, "subagent_type"),
                        })
                    })
                    .collect();
                out.signals.push(Signal::BackgroundTasks(tasks.len()));
                out.events.push(self.event(ts, EventKind::BackgroundTasksChanged, json!({ "tasks": tasks })));
            }
            other => {
                let key = format!("system/{}", other.chars().take(64).collect::<String>());
                if !KNOWN_QUIET.contains(&key.as_str()) {
                    self.warn_once(&key, ts, out);
                }
            }
        }
    }

    fn parent(v: &Value) -> Option<String> {
        s(v, "parent_tool_use_id").filter(|p| !p.is_empty()).map(str::to_string)
    }

    fn assistant(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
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
                    self.tool_result(block, ts, out);
                }
                _ => {}
            }
        }
        if !blocks.is_empty() {
            self.blocks.insert(message_id, base + blocks.len());
        }
    }

    fn tool_use(&mut self, block: &Value, parent: Option<&str>, ts: Timestamp, out: &mut Mapped) {
        let id = s(block, "id").unwrap_or("").to_string();
        let name = s(block, "name").unwrap_or("").to_string();
        let input = block.get("input").cloned().unwrap_or_else(|| json!({}));
        let (kind, server) = tool_kind(&name);
        let (stored, input_truncated) = stored_input(&input);
        let mut p = json!({ "toolUseId": id, "name": clean_text(&name), "kind": kind, "input": stored });
        if input_truncated {
            p["inputTruncated"] = Value::Bool(true);
        }
        if let Some(pid) = parent {
            p["parentToolUseId"] = Value::String(pid.to_string());
        }
        if let Some(server) = &server {
            p["mcpServer"] = Value::String(clean_text(server));
        }
        if has_hidden(&input) {
            p["hiddenCharacters"] = Value::Bool(true);
        }
        let mut e = self.event(ts, EventKind::ToolCallStarted, p);
        e.item_id = Some(ItemId::new(id.clone()));
        out.events.push(e);
        let mut call = ToolCall { name: name.clone(), started: ts, agent_type: None, description: None };
        if is_subagent_tool(&name) {
            let agent_type = s(&input, "subagent_type").unwrap_or("general-purpose").to_string();
            let description = s(&input, "description").map(clean_text);
            let mut p = json!({ "toolUseId": id, "agentType": clean_text(&agent_type), "description": description });
            if let Some(pid) = parent {
                p["parentToolUseId"] = Value::String(pid.to_string());
            }
            out.events.push(self.event(ts, EventKind::SubagentStarted, p));
            call.agent_type = Some(agent_type);
            call.description = description;
        }
        if name == "TodoWrite" {
            let todos: Vec<Value> = input
                .get("todos")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|t| {
                    json!({
                        "content": s(t, "content").map(clean_text).unwrap_or_default(),
                        "activeForm": s(t, "activeForm").map(clean_text).unwrap_or_default(),
                        "status": s(t, "status").unwrap_or("pending"),
                    })
                })
                .collect();
            let mut p = json!({ "todos": todos, "toolUseId": id });
            if let Some(pid) = parent {
                p["parentToolUseId"] = Value::String(pid.to_string());
            }
            out.events.push(self.event(ts, EventKind::TaskListChanged, p));
        }
        if !id.is_empty() {
            self.tools.insert(id, call);
        }
    }

    fn tool_result(&mut self, block: &Value, ts: Timestamp, out: &mut Mapped) {
        let id = s(block, "tool_use_id").unwrap_or("").to_string();
        let call = self.tools.remove(&id);
        let is_error = block.get("is_error").and_then(Value::as_bool).unwrap_or(false);
        let mut e = if is_error {
            let (text, _) = result_text(block.get("content"));
            let (kept, _) = truncate(&text, MAX_RESULT_BYTES);
            self.event(ts, EventKind::ToolCallFailed, json!({ "toolUseId": id, "error": clean_text(kept) }))
        } else {
            let mut p = json!({ "toolUseId": id, "result": result_payload(block.get("content")) });
            if let Some(c) = &call {
                p["durationMs"] = json!((ts.0 - c.started.0).max(0));
            }
            self.event(ts, EventKind::ToolCallFinished, p)
        };
        e.item_id = Some(ItemId::new(id.clone()));
        if let Some(c) = &call
            && is_subagent_tool(&c.name)
        {
            out.events.push(self.event(
                ts,
                EventKind::SubagentStopped,
                json!({ "toolUseId": id, "agentType": c.agent_type, "description": c.description, "failed": is_error }),
            ));
        }
        out.events.push(e);
    }

    fn user(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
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
                        Some("tool_result") => self.tool_result(b, ts, out),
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

    fn stream_event(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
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

    fn result(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let subtype = s(v, "subtype").unwrap_or("success");
        let is_error = v.get("is_error").and_then(Value::as_bool).unwrap_or(false);
        let total = v.get("total_cost_usd").and_then(Value::as_f64);
        let failed = subtype != "success" || is_error;
        if failed {
            let errors: Vec<String> = v
                .get("errors")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(clean_text)
                .collect();
            let message = if errors.is_empty() {
                s(v, "result").map(|r| clean_text(truncate(r, MAX_RESULT_BYTES).0)).unwrap_or_default()
            } else {
                errors.join("; ")
            };
            let subtype = if subtype == "success" { "api_error" } else { subtype };
            let mut p = json!({ "subtype": subtype, "message": message, "durationMs": v.get("duration_ms"), "numTurns": v.get("num_turns") });
            if let Some(reason) = s(v, "startup_failure_reason") {
                p["startupFailureReason"] = Value::String(reason.to_string());
            }
            if let Some(status) = v.get("api_error_status").filter(|x| !x.is_null()) {
                p["apiErrorStatus"] = status.clone();
            }
            out.events.push(self.event(ts, EventKind::TurnFailed, p));
        } else {
            let text = s(v, "result").unwrap_or("");
            let (kept, _) = truncate(text, MAX_RESULT_BYTES);
            let mut p = json!({
                "durationMs": v.get("duration_ms").and_then(Value::as_u64).unwrap_or(0),
                "numTurns": v.get("num_turns").and_then(Value::as_u64).unwrap_or(0),
                "usage": usage(v.get("usage").unwrap_or(&Value::Null)),
                "lastAssistantMessage": clean_text(kept),
                "stopReason": s(v, "stop_reason"),
                "permissionDenials": v.get("permission_denials").and_then(Value::as_array).map_or(0, Vec::len),
            });
            if let Some(t) = total {
                p["totalCostUsd"] = json!(t);
            }
            // Of the output, the thinking tokens (main loop only; 0 without a breakdown).
            p["usage"]["thinking"] = json!(
                v.get("usage").and_then(|us| us.get("output_tokens_details")).map_or(0, |d| u(d, "thinking_tokens"))
            );
            if let Some(c) = self.context_tokens {
                p["contextTokens"] = json!(c);
            }
            out.events.push(self.event(ts, EventKind::TurnCompleted, p));
        }
        self.blocks.clear();
        self.stream_message = None;
        self.open_thinking = None;
        out.signals.push(Signal::TurnEnded { failed, total_cost_usd: total });
    }

    fn rate_limit(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let info = v.get("rate_limit_info").cloned().unwrap_or(Value::Null);
        let resets = info.get("resetsAt").or_else(|| info.get("resets_at")).and_then(Value::as_f64);
        // Seconds or milliseconds since the epoch, tolerantly (B2 SDK-49).
        let resets_ms = resets.map(|r| if r < 1e11 { (r * 1000.0) as i64 } else { r as i64 });
        out.events.push(self.event(
            ts,
            EventKind::RateLimitUpdated,
            json!({
                "status": s(&info, "status"),
                "resetsAt": resets_ms,
                "utilization": info.get("utilization"),
                "rateLimitType": s(&info, "rateLimitType").or_else(|| s(&info, "rate_limit_type")),
                "errorCode": s(&info, "errorCode"),
                "rateLimits": [],
            }),
        ));
        if s(&info, "errorCode") == Some("credits_required") {
            out.events.push(Event::new(
                self.session.clone(),
                ts,
                EventKind::Warning,
                EventSource::Stream,
                json!({ "code": "creditsRequired", "message": "The plan's included usage is used up." }),
            ));
        }
    }
}

/// `[{name, description, argumentHint}]` from SlashCommand objects (or plain names).
pub fn commands(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(500)
        .filter_map(|c| match c {
            Value::String(n) => Some(json!({ "name": clean_text(n) })),
            Value::Object(m) => {
                let name = m.get("name").and_then(Value::as_str)?;
                let mut o = Map::new();
                o.insert("name".into(), Value::String(clean_text(name)));
                if let Some(d) = m.get("description").and_then(Value::as_str) {
                    o.insert("description".into(), Value::String(clean_text(truncate(d, 1000).0)));
                }
                if let Some(h) = m.get("argumentHint").or_else(|| m.get("argument_hint")).and_then(Value::as_str) {
                    o.insert("argumentHint".into(), Value::String(clean_text(truncate(h, 200).0)));
                }
                Some(Value::Object(o))
            }
            _ => None,
        })
        .collect()
}

/// The effort levels a model may list (`supportedEffortLevels`).
pub const EFFORT_LEVELS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

/// The model catalog of an `initialize` response (`models: ModelInfo[]`), cleaned: each
/// entry `{value, resolvedModel, displayName, description, supportsEffort,
/// supportedEffortLevels, supportsAdaptiveThinking, supportsFastMode, supportsAutoMode}`.
/// An entry without a usable `value` is dropped; at most 100 entries.
pub fn models(v: Option<&Value>) -> Vec<Value> {
    let flag = |m: &Map<String, Value>, key: &str| m.get(key).and_then(Value::as_bool).unwrap_or(false);
    let text = |m: &Map<String, Value>, key: &str, max: usize| {
        m.get(key).and_then(Value::as_str).map(|t| Value::String(clean_text(truncate(t, max).0)))
    };
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|m| {
            let value = m.get("value").and_then(Value::as_str).map(clean_text)?;
            if value.is_empty() || value.len() > 100 {
                return None;
            }
            let levels: Vec<Value> = m
                .get("supportedEffortLevels")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|l| EFFORT_LEVELS.contains(l))
                .map(|l| Value::String(l.to_string()))
                .collect();
            Some(json!({
                "value": value,
                "resolvedModel": text(m, "resolvedModel", 100),
                "displayName": text(m, "displayName", 100),
                "description": text(m, "description", 500),
                "supportsEffort": flag(m, "supportsEffort"),
                "supportedEffortLevels": levels,
                "supportsAdaptiveThinking": flag(m, "supportsAdaptiveThinking"),
                "supportsFastMode": flag(m, "supportsFastMode"),
                "supportsAutoMode": flag(m, "supportsAutoMode"),
            }))
        })
        .take(100)
        .collect()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn mapper() -> StreamMapper {
        StreamMapper::new(SessionId::new("s1"))
    }

    fn kinds(m: &Mapped) -> Vec<EventKind> {
        m.events.iter().map(|e| e.kind.clone()).collect()
    }

    #[test]
    fn outgoing_lines_are_single_line_json() {
        let l = line(&user_message("u1", vec![json!({ "type": "text", "text": "a\nb" })]));
        assert_eq!(l.iter().filter(|b| **b == b'\n').count(), 1);
        assert_eq!(*l.last().unwrap(), b'\n');
        let v: Value = serde_json::from_slice(&l).unwrap();
        assert_eq!(v["origin"], json!({ "kind": "human" }));
        assert_eq!(v["parent_tool_use_id"], Value::Null);
        assert_eq!(v["message"]["content"][0]["text"], "a\nb");
        let r = control_success("r1", json!({ "behavior": "deny", "message": "no" }));
        assert_eq!(r["response"]["request_id"], "r1");
        assert_eq!(control_request("x", json!({ "subtype": "interrupt" }))["request"]["subtype"], "interrupt");
        assert_eq!(control_error("y", "nope")["response"]["subtype"], "error");
    }

    #[test]
    fn tool_kinds_follow_the_spec() {
        assert_eq!(tool_kind("Read").0, "read");
        assert_eq!(tool_kind("MultiEdit").0, "edit");
        assert_eq!(tool_kind("Write").0, "write");
        assert_eq!(tool_kind("Bash").0, "bash");
        assert_eq!(tool_kind("Grep").0, "search");
        assert_eq!(tool_kind("WebFetch").0, "web");
        assert_eq!(tool_kind("Agent").0, "task");
        assert_eq!(tool_kind("TodoWrite").0, "todo");
        assert_eq!(tool_kind("ExitPlanMode").0, "plan");
        assert_eq!(tool_kind("AskUserQuestion").0, "question");
        assert_eq!(tool_kind("mcp__github__create_issue"), ("mcp", Some("github".into())));
        assert_eq!(tool_kind("Whatever").0, "other");
    }

    #[test]
    fn hidden_characters_are_cleaned_from_text_and_flagged_in_inputs() {
        assert_eq!(clean_text("a\u{202e}b\u{7}c\td\n"), "abc\td\n");
        assert_eq!(clean_text("plain"), "plain");
        assert!(has_hidden(&json!({ "command": "rm -rf \u{202e}x" })));
        assert!(!has_hidden(&json!({ "command": "ls", "n": 1 })));
        assert_eq!(truncate("aé", 2), ("a", true));
    }

    #[test]
    fn init_maps_to_the_vendor_session_and_signals_the_checks() {
        let mut m = mapper();
        let out = m.map(
            &json!({
                "type": "system", "subtype": "init", "session_id": "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10",
                "apiKeySource": "none", "model": "m", "permissionMode": "default", "cwd": "C:\\p",
                "tools": ["Read", "Bash"], "slash_commands": ["clear"], "mcp_servers": [{ "name": "db", "status": "connected" }],
                "claude_code_version": "2.1.330", "plugins": [{ "name": "dardanus-bridge", "path": "C:\\x" }]
            }),
            Timestamp(1),
        );
        assert_eq!(kinds(&out), vec![EventKind::VendorSessionStarted]);
        let p = &out.events[0].payload;
        assert_eq!(p["main"], true);
        assert_eq!(p["tools"], json!(["Read", "Bash"]));
        assert_eq!(p["mcpServers"][0]["status"], "connected");
        assert_eq!(p["apiKeySource"], "none");
        assert!(matches!(&out.signals[0], Signal::Init { api_key_source: Some(k), .. } if k == "none"));
        assert_eq!(out.signals[1], Signal::PermissionMode("default".into()));
    }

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
    fn tools_subagents_and_todos_nest_by_parent_tool_use_id() {
        let mut m = mapper();
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "m1", "content": [
            { "type": "tool_use", "id": "task_1", "name": "Agent", "input": { "subagent_type": "Explore", "description": "Find it", "prompt": "..." } }
        ] }, "parent_tool_use_id": null }), Timestamp(1));
        assert_eq!(kinds(&a), vec![EventKind::ToolCallStarted, EventKind::SubagentStarted]);
        assert_eq!(a.events[0].payload["kind"], "task");
        assert_eq!(
            a.events[1].payload,
            json!({ "toolUseId": "task_1", "agentType": "Explore", "description": "Find it" })
        );
        let p = m.map(&json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": "Find it" }] }, "parent_tool_use_id": "task_1" }), Timestamp(2));
        assert_eq!(kinds(&p), vec![EventKind::Other("subagentPrompt".into())]);
        let c = m.map(
            &json!({ "type": "assistant", "message": { "id": "m2", "content": [
            { "type": "tool_use", "id": "r1", "name": "Read", "input": { "file_path": "C:\\p\\a.rs" } }
        ] }, "parent_tool_use_id": "task_1" }),
            Timestamp(3),
        );
        assert_eq!(c.events[0].payload["parentToolUseId"], "task_1");
        assert!(!c.signals.contains(&Signal::Activity), "subagent output is not main-turn activity");
        let r = m.map(&json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": "r1", "content": [{ "type": "text", "text": "fn main() {}" }, { "type": "image", "source": {} }] }
        ] }, "parent_tool_use_id": "task_1" }), Timestamp(13));
        assert_eq!(kinds(&r), vec![EventKind::ToolCallFinished]);
        assert_eq!(
            r.events[0].payload["result"],
            json!({ "text": "fn main() {}", "truncated": false, "bytes": 12, "images": 1 })
        );
        assert_eq!(r.events[0].payload["durationMs"], 10);
        let done = m.map(
            &json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": "task_1", "content": "found" }
        ] }, "parent_tool_use_id": null }),
            Timestamp(20),
        );
        assert_eq!(kinds(&done), vec![EventKind::SubagentStopped, EventKind::ToolCallFinished]);
        let t = m.map(&json!({ "type": "assistant", "message": { "id": "m3", "content": [
            { "type": "tool_use", "id": "t1", "name": "TodoWrite", "input": { "todos": [{ "content": "A", "activeForm": "Doing A", "status": "in_progress", "id": "x" }] } }
        ] }, "parent_tool_use_id": null }), Timestamp(21));
        assert_eq!(kinds(&t), vec![EventKind::ToolCallStarted, EventKind::TaskListChanged]);
        assert_eq!(
            t.events[1].payload["todos"],
            json!([{ "content": "A", "activeForm": "Doing A", "status": "in_progress" }])
        );
        let f = m.map(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "denied", "is_error": true }] } }), Timestamp(22));
        assert_eq!(f.events[0].kind, EventKind::ToolCallFailed);
        assert_eq!(f.events[0].payload["error"], "denied");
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

    #[test]
    fn the_model_catalog_is_cleaned() {
        let list = models(Some(&json!([
            { "value": "default", "resolvedModel": "claude-opus-5-5", "displayName": "Default (recommended)", "description": "Opus\u{202e} 5.5",
              "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high", "xhigh", "max", "ultra"], "supportsAutoMode": true },
            { "value": "fable", "displayName": "Fable 5.2", "supportsFastMode": true },
            { "displayName": "no value" },
            "fable"
        ])));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["supportedEffortLevels"], json!(["low", "medium", "high", "xhigh", "max"]));
        assert_eq!(list[0]["description"], "Opus 5.5");
        assert_eq!(list[0]["supportsAutoMode"], true);
        assert_eq!(list[1]["value"], "fable");
        assert_eq!(list[1]["resolvedModel"], Value::Null);
        assert_eq!(list[1]["supportsEffort"], false);
        assert!(models(None).is_empty());
    }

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

    #[test]
    fn results_end_turns() {
        let mut m = mapper();
        m.map(&json!({ "type": "assistant", "message": { "id": "m", "content": [], "usage": { "input_tokens": 5, "cache_read_input_tokens": 100, "output_tokens": 7 } } }), Timestamp(1));
        let ok = m.map(&json!({ "type": "result", "subtype": "success", "is_error": false, "duration_ms": 900, "num_turns": 2, "result": "Done", "total_cost_usd": 0.01, "usage": { "input_tokens": 5, "output_tokens": 7, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 3 }, "permission_denials": [] }), Timestamp(2));
        assert_eq!(kinds(&ok), vec![EventKind::TurnCompleted]);
        let p = &ok.events[0].payload;
        assert_eq!(p["usage"], json!({ "input": 5, "output": 7, "cacheRead": 100, "cacheWrite": 3, "thinking": 0 }));
        assert_eq!(p["contextTokens"], 112);
        assert_eq!(p["lastAssistantMessage"], "Done");
        assert_eq!(ok.signals, vec![Signal::TurnEnded { failed: false, total_cost_usd: Some(0.01) }]);
        let bad = m.map(&json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["boom"], "startup_failure_reason": "org_pin_mismatch" }), Timestamp(3));
        assert_eq!(kinds(&bad), vec![EventKind::TurnFailed]);
        assert_eq!(bad.events[0].payload["subtype"], "error_during_execution");
        assert_eq!(bad.events[0].payload["message"], "boom");
        assert_eq!(bad.events[0].payload["startupFailureReason"], "org_pin_mismatch");
        let api = m.map(
            &json!({ "type": "result", "subtype": "success", "is_error": true, "result": "API Error: 500" }),
            Timestamp(4),
        );
        assert_eq!(api.events[0].payload["subtype"], "api_error");
    }

    #[test]
    fn control_messages_and_unknown_types() {
        let mut m = mapper();
        let r = m.map(&json!({ "type": "control_request", "request_id": "r1", "request": { "subtype": "can_use_tool", "tool_name": "Bash" } }), Timestamp(1));
        assert!(matches!(r.control, Some(ControlIn::Request { ref subtype, .. }) if subtype == "can_use_tool"));
        let r = m.map(&json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "d1", "response": { "commands": [] } } }), Timestamp(1));
        assert!(matches!(r.control, Some(ControlIn::Response { ref request_id, result: Ok(_) }) if request_id == "d1"));
        let r = m.map(&json!({ "type": "control_response", "response": { "subtype": "error", "request_id": "d2", "error": "nope" } }), Timestamp(1));
        assert!(matches!(r.control, Some(ControlIn::Response { result: Err(ref e), .. }) if e == "nope"));
        let r = m.map(&json!({ "type": "control_cancel_request", "request_id": "r1" }), Timestamp(1));
        assert_eq!(r.control, Some(ControlIn::Cancel { request_id: "r1".into() }));
        let w = m.map(&json!({ "type": "future_thing" }), Timestamp(1));
        assert_eq!(kinds(&w), vec![EventKind::Warning]);
        assert!(m.map(&json!({ "type": "future_thing" }), Timestamp(2)).events.is_empty(), "one warning per type");
        assert!(m.map(&json!({ "type": "tool_progress", "tool_use_id": "x" }), Timestamp(2)).events.is_empty());
        assert_eq!(
            kinds(&m.map(&json!({ "type": "system", "subtype": "new_kind" }), Timestamp(2))),
            vec![EventKind::Warning]
        );
        assert!(m.map(&json!({ "type": "system", "subtype": "hook_started" }), Timestamp(2)).events.is_empty());
    }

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
