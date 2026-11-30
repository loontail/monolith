//! The stream-json protocol of `claude -p --input-format stream-json --output-format
//! stream-json --verbose --include-partial-messages --include-hook-events` (message
//! shapes from the Agent SDK reference, code.claude.com/docs/en/agent-sdk/typescript).
//!
//! - Outgoing lines ([`user_message`], [`control_request`], [`control_success`],
//!   [`control_error`]) are single-line JSON ending in LF, never blank lines.
//! - [`StreamMapper`] turns each parsed stdout line into core [`Event`]s, session
//!   [`Signal`]s and at most one [`ControlIn`] (a control request, response or cancel
//!   for the session to handle). Parsing is tolerant: unknown fields are
//!   ignored, unknown message types become one `warning` per type, nothing panics.
//! - Strings shown to the user are cleaned after parsing ([`clean_text`]): C0 controls
//!   except tab and line breaks, DEL, C1 and bidirectional overrides are removed, since
//!   the stream escapes them but the parsed strings contain them again.
//!   Tool inputs are kept as sent; [`has_hidden`] flags hidden and zero-width characters
//!   in them ([`hidden`], a wider set than the one removed from text) so a card can show
//!   them and say so.
//! - Stored payloads are bounded: tool results at [`MAX_RESULT_BYTES`] of text, assistant
//!   text at [`MAX_TEXT_BYTES`], tool inputs at [`MAX_INPUT_BYTES`], structured results by
//!   [`results`]. Image data never enters an event: image blocks become
//!   [`Mapped::attachments`] (stored by hash, `crate::attachments`) and the event carries
//!   their references.

use std::collections::{HashMap, HashSet, VecDeque};

use monolith_core::{Event, EventKind, EventSource, ItemId, SessionId, Timestamp};
use serde_json::{Value, json};

mod assistant;
mod checklist;
pub mod extensions;
mod failure;
pub mod hooks;
mod init;
pub(crate) mod mask;
mod result;
pub mod results;
mod schedule;
mod system;
mod tasks;
mod tools;
pub mod usage;
mod user;
mod workflow;

pub use checklist::ChecklistItem;
pub use init::{
    EFFORT_LEVELS, account_plan, commands, init_event, initialize_events, models, plan, plan_of, plan_word,
};
pub use schedule::{CRON_MAX_AGE_MS, ScheduledJob, WAKEUP_GRACE_MS};
pub use tasks::{PROGRESS_FRAME_MS, ProgressFrames, TaskEntry, task_kind};
pub use tools::tool_kind;
pub use user::result_payload;

use tools::is_subagent_tool;

/// The longest stdout line read; a longer one is dropped with a warning.
pub const MAX_LINE_BYTES: usize = 16 << 20;
/// Tool result text kept for storage.
pub const MAX_RESULT_BYTES: usize = 64 << 10;
/// Assistant text or thinking kept per block.
pub const MAX_TEXT_BYTES: usize = 1 << 20;
/// A tool input larger than this (serialized) is stored as a stub.
pub const MAX_INPUT_BYTES: usize = 256 << 10;

// ---------------------------------------------------------------------------------------
// Outgoing lines
// ---------------------------------------------------------------------------------------

/// One user message (SDKUserMessage): `content` blocks (text first, then images and
/// documents), `parent_tool_use_id: null`, the Monolith message id as `uuid`,
/// `origin: {kind: "human"}` because the user typed it, and `priority`
/// stated explicitly: `next`, the CLI's default, reads a message sent during a turn into
/// that turn after its current tool calls (TS:1809-1813).
pub fn user_message(uuid: &str, content: Vec<Value>) -> Value {
    user_message_with(uuid, content, Priority::Next)
}

/// When a user message sent during a running turn reaches Claude (`priority`;
/// TS:1809-1813).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Priority {
    /// The CLI's default: read in the running turn after its current tool calls.
    Next,
    /// "Send now": with `origin: human`, the work that can move goes to the
    /// background and Claude reads the message in the same turn; otherwise the turn is
    /// interrupted and Claude reads it next (2.1.286+, `interrupt_send_now_v1`).
    Now,
}

impl Priority {
    pub fn wire(self) -> &'static str {
        match self {
            Priority::Next => "next",
            Priority::Now => "now",
        }
    }
}

/// [`user_message`] with an explicit [`Priority`].
pub fn user_message_with(uuid: &str, content: Vec<Value>, priority: Priority) -> Value {
    json!({
        "type": "user",
        "message": { "role": "user", "content": content },
        "parent_tool_use_id": null,
        "uuid": uuid,
        "origin": { "kind": "human" },
        "priority": priority.wire()
    })
}

/// `{type: "control_request", request_id, request}`.
pub fn control_request(request_id: &str, request: Value) -> Value {
    json!({ "type": "control_request", "request_id": request_id, "request": request })
}

/// The success `control_response` echoing `request_id`.
pub fn control_success(request_id: &str, response: Value) -> Value {
    json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id, "response": response } })
}

/// The error `control_response` for a request Monolith does not serve.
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

/// The characters [`clean_text`] removes from strings shown to the user: C0 controls
/// except tab, LF and CR, DEL, C1 and the bidirectional controls. Zero-width joiners stay,
/// so emoji sequences and scripts that need ZWJ / ZWNJ keep rendering.
fn removed(c: char) -> bool {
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

/// Hidden and zero-width characters: what a card shows as a visible `⟨U+XXXX⟩`
/// token and what sets `hiddenCharacters` on a tool input. The same set as the UI's
/// `lib/cards/visibleText.ts`; both are tested against `fixtures/unicode/hidden-chars.json`.
/// Tab, LF and CR are not in it; U+FE0E and U+FE0F (text and emoji presentation selectors)
/// are left out on purpose.
pub fn hidden(c: char) -> bool {
    matches!(
        u32::from(c),
        0x00..=0x08
            | 0x0b..=0x0c
            | 0x0e..=0x1f
            | 0x7f..=0x9f
            | 0xad
            | 0x34f
            | 0x61c
            | 0x115f..=0x1160
            | 0x17b4..=0x17b5
            | 0x180b..=0x180f
            | 0x200b..=0x200f
            | 0x2028..=0x202e
            | 0x2060..=0x2064
            | 0x2066..=0x206f
            | 0x3164
            | 0xfe00..=0xfe0d
            | 0xfeff
            | 0xffa0
            | 0xfff9..=0xfffb
            | 0x1d173..=0x1d17a
            | 0xe0000..=0xe007f
            | 0xe0100..=0xe01ef
    )
}

/// Removes C0 controls except tab, LF and CR, DEL, C1 and bidirectional controls.
pub fn clean_text(s: &str) -> String {
    if !s.chars().any(removed) {
        return s.to_string();
    }
    s.chars().filter(|c| !removed(*c)).collect()
}

/// True when any string in `v` (keys included) holds a [`hidden`] character.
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

fn s<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

fn u(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// The turn this `turnFailed` payload ends was interrupted: it did not fail of anything.
pub fn interrupted(payload: &mut Value) {
    if let Some(p) = payload.as_object_mut() {
        p.insert("interrupted".into(), Value::Bool(true));
        p.remove("cause");
        p.remove("limit");
    }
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

// ---------------------------------------------------------------------------------------
// Inbound mapping
// ---------------------------------------------------------------------------------------

/// A control-protocol message for the session to handle.
#[derive(Clone, Debug, PartialEq)]
pub enum ControlIn {
    /// A request from the CLI (`can_use_tool`, or a subtype Monolith does not serve).
    Request { request_id: String, subtype: String, request: Value },
    /// The answer to a request Monolith sent.
    Response { request_id: String, result: Result<Value, Refusal> },
    /// The CLI withdrew one of its requests (for example after an interrupt).
    Cancel { request_id: String },
}

/// The CLI's error reply to a control request: its text, and the code 2.1.331 sends beside
/// some (`error_code`: `auto_mode_model`, `bypass_not_launched`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub message: String,
    pub code: Option<String>,
}

/// State changes the session needs besides the events.
#[derive(Clone, Debug, PartialEq)]
pub enum Signal {
    /// `system/init` (every one, also when it is mapped to a transient `sessionInfo`).
    Init {
        session_id: Option<String>,
        api_key_source: Option<String>,
        permission_mode: Option<String>,
        model: Option<String>,
        /// `claude_code_version`, cleaned.
        cli_version: Option<String>,
        /// `capabilities`, cleaned (empty when the init lists none).
        capabilities: Vec<String>,
    },
    /// `conversation_reset` (`/clear`): the conversation id changed.
    Reset { session_id: Option<String> },
    /// The main conversation produced model output (a turn is running).
    Activity,
    /// `command_lifecycle started` for a message (its uuid): Claude reads it now, in a turn of
    /// its own or folded into the running one.
    MessageStarted(String),
    /// A `result`: the turn ended. `queued` is its `queued_turn_count`: messages that wait
    /// for turns of their own, so the chat keeps working. `answered` are the uuids
    /// of the messages it answered (`user_message_uuid(s)`).
    TurnEnded { failed: bool, total_cost_usd: Option<f64>, queued: u64, answered: Vec<String> },
    /// A result that is no turn: what it says about the queue and the running cost.
    EmptyResult { total_cost_usd: Option<f64>, queued: u64 },
    /// The CLI reported a permission mode (init or `system/status`).
    PermissionMode(String),
    /// The live background-task set (`system/background_tasks_changed`): its size with
    /// ambient tasks, and how many of them are ambient.
    BackgroundTasks { all: usize, ambient: usize },
    /// Backgrounded tasks of the registry still running (task started, not ended).
    RunningTasks(usize),
    /// The pending wakeups and crons changed: their expiry times.
    Schedule(Vec<Timestamp>),
    /// A scheduling result Monolith cannot read: a job may be pending until the process ends.
    ScheduleUnknown,
    /// `system/session_state_changed`: `idle`, `running` or `requiresAction`.
    SessionState(&'static str),
    /// `system/informational` with `tag: "settings_not_in_effect"`: its cleaned text. The
    /// session stops the chat when the text names Monolith's own `--settings` file.
    SettingsNotInEffect(String),
    /// `system/elicitation_complete`: an MCP server confirmed a URL-mode
    /// elicitation; an open card for it closes.
    ElicitationComplete { server: String, elicitation_id: String },
}

#[derive(Debug, Default)]
pub struct Mapped {
    pub events: Vec<Event>,
    pub signals: Vec<Signal>,
    pub control: Option<ControlIn>,
    /// Images the events reference by hash, for the chat to store before it publishes them.
    pub attachments: Vec<crate::attachments::NewAttachment>,
}

#[derive(Clone, Debug)]
struct ToolCall {
    name: String,
    started: Timestamp,
    agent_type: Option<String>,
    description: Option<String>,
}

/// What the task, schedule and checklist mapping keeps about a tool call until its result:
/// the subagent call it runs in and, for TaskCreate and TaskUpdate, its input.
#[derive(Clone, Debug, Default)]
struct CallInfo {
    parent: Option<String>,
    input: Option<Value>,
}

/// A main-conversation `tool_use` block whose input streams now.
#[derive(Clone, Debug)]
struct OpenToolInput {
    index: u64,
    tool_use_id: String,
    /// Input bytes received so far (`input_json_delta`).
    bytes: usize,
    /// `bytes` when the last progress event went out.
    reported: usize,
}

/// A `toolInputProgress` event goes out every this many input bytes.
pub const TOOL_INPUT_STEP: usize = 1 << 10;
/// Assistant message uuids remembered for retractions, oldest dropped first.
const MAX_REMEMBERED_UUIDS: usize = 512;

/// The message types [`StreamMapper::map`] maps (`system` by its subtypes, [`MAPPED_SYSTEM`]).
pub const MAPPED_TYPES: &[&str] = &[
    "system",
    "assistant",
    "user",
    "stream_event",
    "result",
    "rate_limit_event",
    "conversation_reset",
    "control_request",
    "control_response",
    "control_cancel_request",
    "tool_progress",
    "command_lifecycle",
];

/// The `system` subtypes the mapper maps (`system.rs`).
pub const MAPPED_SYSTEM: &[&str] = &[
    "init",
    "status",
    "compact_boundary",
    "permission_denied",
    "api_retry",
    "informational",
    "notification",
    "model_refusal_fallback",
    "model_refusal_no_fallback",
    "session_writes_lost",
    "commands_changed",
    "thinking_tokens",
    "background_tasks_changed",
    "task_notification",
    "task_started",
    "task_progress",
    "task_updated",
    "session_state_changed",
    "elicitation_complete",
    "hook_started",
    "hook_response",
];

/// Message types and `system` subtypes that are understood and deliberately not mapped.
/// `system/session_title_changed {title}` comes after a rename and a generated title: the
/// chat's title is the user's rename or the answer to `generate_session_title`.
pub const KNOWN_QUIET: &[&str] = &[
    "keep_alive",
    "tool_use_summary",
    "prompt_suggestion",
    "auth_status",
    "system/hook_progress",
    "system/files_persisted",
    "system/plugin_install",
    "system/control_request_progress",
    "system/local_command_output",
    "system/worker_shutting_down",
    "system/memory_recall",
    "system/mirror_error",
    "system/session_title_changed",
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
    /// The last reported usage of the main conversation, and the response it is of.
    last_usage: Option<(String, Value)>,
    /// The reported usage per response inside a call (call, message id), oldest first in
    /// the order (`agentUsage`, `assistant.rs`).
    agent_usage: HashMap<(String, String), Value>,
    agent_usage_order: VecDeque<(String, String)>,
    /// What the main conversation's context held after its last API response: the turn's
    /// `contextTokens`. None after a compaction or `/clear` until a response tells it anew.
    context_tokens: Option<u64>,
    /// The model of the main conversation's latest API response (its `usageUpdated`): the
    /// `modelUsage` row whose window the turn's `contextWindow` names.
    context_model: Option<String>,
    /// Agent calls launched in the background (`async_launched`, `remote_launched`) whose
    /// task has not ended: task id (the agent id) to the call's tool use id. Kept across
    /// processes, so a notification without `tool_use_id` still finds its call.
    background: HashMap<String, String>,
    /// The payload of this process's latest `system/init` (an identical one is a
    /// transient `sessionInfo`).
    last_init: Option<Value>,
    /// The permission mode the CLI reported last (init or `system/status`); a status with
    /// the same mode stores no `permissionModeChanged`.
    reported_mode: Option<String>,
    /// The content block of the main conversation's streamed message that is open now
    /// (between its `content_block_start` and `content_block_stop`): the block index of
    /// the `assistant` message that arrives for it.
    open_block: Option<u64>,
    /// When the open thinking block began (its index and time).
    thinking_started: Option<(u64, Timestamp)>,
    /// The CLI's last `system/thinking_tokens` estimate for that block (the estimate restarts
    /// at each block): its final `agentThinking` keeps it as `estimatedTokens`.
    thinking_estimate: Option<u64>,
    /// The `message_start` usage and model of the streamed message: the input and cache
    /// counts of its `usageUpdated`, whose output comes from `message_delta`.
    stream_usage: Option<Value>,
    stream_model: Option<String>,
    open_tool: Option<OpenToolInput>,
    /// Item ids per `assistant` message uuid (retractions), and their order.
    by_uuid: HashMap<String, Vec<String>>,
    uuid_order: VecDeque<String>,
    /// The latest text per `system/notification` key (a repeat is not stored again).
    notified: HashMap<String, String>,
    /// The CLI's task registry by task id, and the order tasks came in (`tasks.rs`).
    tasks: HashMap<String, TaskEntry>,
    task_order: VecDeque<String>,
    /// The task ids of the last `background_tasks_changed` set (ambient included).
    live_set: Vec<String>,
    /// Facts about running tool calls the task mapping needs ([`CallInfo`]).
    call_info: HashMap<String, CallInfo>,
    /// The pending wakeups and crons (`schedule.rs`).
    schedule: Vec<ScheduledJob>,
    /// The turn a wakeup or cron started (`command_lifecycle started` with `wakeup_source`),
    /// until its result or its end (`schedule.rs`).
    woken: Option<schedule::Woken>,
    /// Claude's checklist from the task tools (`checklist.rs`).
    checklist: Vec<ChecklistItem>,
    /// Which MCP server each tool belongs to (init's server names, `mcp_status`'s tool
    /// lists). Kept across processes: a resumed conversation names the same.
    mcp: extensions::McpTools,
    /// The running process's hook runs (`hooks.rs`).
    hooks: hooks::HookTracker,
    /// What the running turn ran into (`failure.rs`).
    trouble: failure::Trouble,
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
            agent_usage: HashMap::new(),
            agent_usage_order: VecDeque::new(),
            context_tokens: None,
            context_model: None,
            background: HashMap::new(),
            last_init: None,
            reported_mode: None,
            open_block: None,
            thinking_started: None,
            thinking_estimate: None,
            stream_usage: None,
            stream_model: None,
            open_tool: None,
            by_uuid: HashMap::new(),
            uuid_order: VecDeque::new(),
            notified: HashMap::new(),
            tasks: HashMap::new(),
            task_order: VecDeque::new(),
            live_set: Vec::new(),
            call_info: HashMap::new(),
            schedule: Vec::new(),
            woken: None,
            checklist: Vec::new(),
            mcp: extensions::McpTools::default(),
            hooks: hooks::HookTracker::default(),
            trouble: failure::Trouble::default(),
        }
    }

    /// The servers of an `mcp_status` answer ([`extensions::mcp_status`] rows): later MCP
    /// tool calls name their server from these tool lists.
    pub fn learn_mcp_status(&mut self, servers: &[Value]) {
        self.mcp.learn_status(servers);
    }

    /// Which MCP servers this chat's CLI reported (init and `mcp_status`).
    pub fn mcp_tools(&self) -> &extensions::McpTools {
        &self.mcp
    }

    /// Notes what the task, schedule and checklist mapping needs of a `tool_use` block.
    fn note_tool_use(&mut self, id: &str, name: &str, input: &Value, parent: Option<&str>) {
        if id.is_empty() {
            return;
        }
        let input = matches!(name, "TaskCreate" | "TaskUpdate").then(|| input.clone());
        if parent.is_none() && input.is_none() {
            return;
        }
        if self.call_info.len() >= 4096 {
            self.call_info.clear();
        }
        self.call_info.insert(id.to_string(), CallInfo { parent: parent.map(str::to_string), input });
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
                json!({ "code": "unknownMessage", "type": key, "message": format!("Claude Code sent a message type Monolith does not know ({key}); it is ignored.") }),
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
        self.end_stream_message();
        self.call_info.clear();
        self.end_tasks();
        self.end_schedule(ts, &mut out);
        self.end_hooks(ts, &mut out);
        // The next process starts afresh: its first init is stored, its first mode report
        // is a change.
        self.last_init = None;
        self.reported_mode = None;
        self.by_uuid.clear();
        self.uuid_order.clear();
        self.notified.clear();
        self.trouble.clear();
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
                self.context_tokens = None;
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
                    _ => Err(Refusal {
                        message: s(&r, "error").unwrap_or("error").to_string(),
                        code: s(&r, "error_code").filter(|c| !c.is_empty() && c.len() <= 64).map(clean_text),
                    }),
                };
                out.control = Some(ControlIn::Response { request_id, result });
            }
            "control_cancel_request" => {
                out.control = Some(ControlIn::Cancel { request_id: s(v, "request_id").unwrap_or("").to_string() });
            }
            "tool_progress" => self.tool_progress(v, ts, &mut out),
            "command_lifecycle" => self.command_lifecycle(v, ts, &mut out),
            k if KNOWN_QUIET.contains(&k) => {}
            other => {
                let key = other.chars().take(64).collect::<String>();
                self.warn_once(&key, ts, &mut out);
            }
        }
        out
    }

    fn parent(v: &Value) -> Option<String> {
        s(v, "parent_tool_use_id").filter(|p| !p.is_empty()).map(str::to_string)
    }

    /// Forgets the streamed message: its open block, thinking start and estimate, usage and
    /// tool input.
    fn end_stream_message(&mut self) {
        self.stream_message = None;
        self.open_thinking = None;
        self.open_block = None;
        self.thinking_started = None;
        self.thinking_estimate = None;
        self.stream_usage = None;
        self.stream_model = None;
        self.open_tool = None;
    }

    /// An approved tool call's duration counts from the user's answer, not from its
    /// `tool_use`: the time the user took is not the tool's.
    pub fn restart_tool_clock(&mut self, tool_use_id: &str, ts: Timestamp) {
        if let Some(call) = self.tools.get_mut(tool_use_id) {
            call.started = ts;
        }
    }

    /// Remembers the item ids an `assistant` message uuid produced (bounded).
    fn remember_uuid(&mut self, uuid: &str, items: Vec<String>) {
        if uuid.is_empty() || items.is_empty() {
            return;
        }
        if !self.by_uuid.contains_key(uuid) {
            self.uuid_order.push_back(uuid.to_string());
            while self.uuid_order.len() > MAX_REMEMBERED_UUIDS {
                if let Some(old) = self.uuid_order.pop_front() {
                    self.by_uuid.remove(&old);
                }
            }
        }
        self.by_uuid.entry(uuid.to_string()).or_default().extend(items);
    }

    /// The item ids of the `assistant` messages `uuids` names (those this mapper saw), each
    /// once; they are forgotten after this.
    fn retract(&mut self, uuids: Option<&Value>) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for u in uuids.and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            if let Some(items) = self.by_uuid.remove(u) {
                self.uuid_order.retain(|x| x != u);
                for i in items {
                    if !out.contains(&i) {
                        out.push(i);
                    }
                }
            }
        }
        out
    }

    /// `messagesRetracted { itemIds, reason }` when any item was retracted.
    fn retracted_event(&self, ts: Timestamp, items: Vec<String>, reason: &str, out: &mut Mapped) {
        if !items.is_empty() {
            out.events.push(self.event(
                ts,
                EventKind::Other("messagesRetracted".into()),
                json!({ "itemIds": items, "reason": reason }),
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    pub(super) fn mapper() -> StreamMapper {
        StreamMapper::new(SessionId::new("s1"))
    }

    pub(super) fn kinds(m: &Mapped) -> Vec<EventKind> {
        m.events.iter().map(|e| e.kind.clone()).collect()
    }

    #[test]
    fn outgoing_lines_are_single_line_json() {
        let l = line(&user_message("u1", vec![json!({ "type": "text", "text": "a\nb" })]));
        assert_eq!(l.iter().filter(|b| **b == b'\n').count(), 1);
        assert_eq!(*l.last().unwrap(), b'\n');
        let v: Value = serde_json::from_slice(&l).unwrap();
        assert_eq!(v["origin"], json!({ "kind": "human" }));
        assert_eq!(v["priority"], "next", "stated, not left to the default");
        assert_eq!(v["parent_tool_use_id"], Value::Null);
        assert_eq!(v["message"]["content"][0]["text"], "a\nb");
        // "Send now" states `now`; everything else is the same line.
        let now = user_message_with("u1", vec![json!({ "type": "text", "text": "a\nb" })], Priority::Now);
        assert_eq!(now["priority"], "now");
        assert_eq!(now["origin"], json!({ "kind": "human" }), "send now needs the human origin");
        let mut same = now.clone();
        same["priority"] = json!("next");
        assert_eq!(same, v);
        let r = control_success("r1", json!({ "behavior": "deny", "message": "no" }));
        assert_eq!(r["response"]["request_id"], "r1");
        assert_eq!(control_request("x", json!({ "subtype": "interrupt" }))["request"]["subtype"], "interrupt");
        assert_eq!(control_error("y", "nope")["response"]["subtype"], "error");
    }

    #[test]
    fn hidden_characters_are_cleaned_from_text_and_flagged_in_inputs() {
        assert_eq!(clean_text("a\u{202e}b\u{7}c\td\n"), "abc\td\n");
        assert_eq!(clean_text("plain"), "plain");
        assert!(has_hidden(&json!({ "command": "rm -rf \u{202e}x" })));
        assert!(!has_hidden(&json!({ "command": "ls", "n": 1 })));
        assert_eq!(truncate("aé", 2), ("a", true));
        // Zero-width characters are flagged in inputs but stay in text (emoji, ZWNJ scripts).
        assert!(has_hidden(&json!({ "command": "echo a\u{200b}b" })));
        assert!(has_hidden(&json!({ "content": "tag\u{e0041}" })));
        assert!(!has_hidden(&json!({ "content": "ok \u{2705}\u{fe0f}" })), "emoji presentation selector");
        assert_eq!(clean_text("👩\u{200d}💻 \u{200c}"), "👩\u{200d}💻 \u{200c}");
    }

    /// `hidden` is exactly the shared set the UI tests too.
    #[test]
    fn the_hidden_set_matches_the_shared_fixture() {
        let doc: Value = serde_json::from_str(include_str!("../../../../fixtures/unicode/hidden-chars.json")).unwrap();
        let ranges: Vec<(u32, u32)> = doc["ranges"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| (r[0].as_u64().unwrap() as u32, r[1].as_u64().unwrap() as u32))
            .collect();
        assert!(!ranges.is_empty());
        for u in 0..=0x10_ffffu32 {
            let Some(c) = char::from_u32(u) else { continue };
            let listed = ranges.iter().any(|(a, b)| (*a..=*b).contains(&u));
            assert_eq!(hidden(c), listed, "U+{u:04X}");
            // Everything clean_text removes is hidden too.
            if removed(c) {
                assert!(listed, "U+{u:04X} is removed from text but not flagged");
            }
        }
    }

    /// c6-suggestions: the CLI's `file_suggestions` answers with absolute
    /// paths of the account's synced skills, whose folder names are the organization's and the
    /// account's ids. Monolith does not ask for them (no such request exists), and such an
    /// answer would reach no event and no signal.
    #[test]
    fn paths_with_account_ids_reach_no_event() {
        use crate::structured::ControlSubtype;
        assert!(ControlSubtype::ALL.iter().all(|s| s.wire() != "file_suggestions"));
        let text = &crate::test_fixtures::recording("c6-suggestions");
        assert!(text.contains("synced"), "the fixture has the paths");
        let mut m = mapper();
        let mut answers = 0;
        for l in text.lines() {
            let r: Value = serde_json::from_str(l).unwrap();
            if r["dir"] != "out" || !r["line"].is_object() {
                continue;
            }
            let out = m.map(&r["line"], Timestamp(1));
            for e in &out.events {
                assert!(!e.payload.to_string().contains("synced"), "{:?}", e.kind);
            }
            assert!(!format!("{:?}", out.signals).contains("synced"));
            if r["line"].to_string().contains("\"suggestions\"") {
                answers += 1;
                assert!(out.events.is_empty() && out.signals.is_empty());
            }
        }
        assert!(answers > 1);
    }

    /// The tables say what the mapper does: every listed type and subtype maps without the
    /// unknown-message warning, and one it does not list warns.
    #[test]
    fn the_mapped_tables_are_the_mappers() {
        let frames = MAPPED_TYPES
            .iter()
            .filter(|t| **t != "system")
            .map(|t| json!({ "type": t }))
            .chain(MAPPED_SYSTEM.iter().map(|s| json!({ "type": "system", "subtype": s })))
            .chain(KNOWN_QUIET.iter().map(|k| match k.split_once('/') {
                Some((t, s)) => json!({ "type": t, "subtype": s }),
                None => json!({ "type": k }),
            }));
        for f in frames {
            let unknown = mapper().map(&f, Timestamp(1)).events.iter().any(|e| e.payload["code"] == "unknownMessage");
            assert!(!unknown, "{f}");
        }
        let other = mapper().map(&json!({ "type": "system", "subtype": "not_a_subtype" }), Timestamp(1));
        assert_eq!(other.events[0].payload["code"], "unknownMessage");
    }

    #[test]
    fn control_messages_and_unknown_types() {
        let mut m = mapper();
        let r = m.map(&json!({ "type": "control_request", "request_id": "r1", "request": { "subtype": "can_use_tool", "tool_name": "Bash" } }), Timestamp(1));
        assert!(matches!(r.control, Some(ControlIn::Request { ref subtype, .. }) if subtype == "can_use_tool"));
        let r = m.map(&json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "d1", "response": { "commands": [] } } }), Timestamp(1));
        assert!(matches!(r.control, Some(ControlIn::Response { ref request_id, result: Ok(_) }) if request_id == "d1"));
        let r = m.map(&json!({ "type": "control_response", "response": { "subtype": "error", "request_id": "d2", "error": "nope" } }), Timestamp(1));
        assert!(
            matches!(r.control, Some(ControlIn::Response { result: Err(ref e), .. }) if e.message == "nope" && e.code.is_none())
        );
        let r = m.map(&json!({ "type": "control_cancel_request", "request_id": "r1" }), Timestamp(1));
        assert_eq!(r.control, Some(ControlIn::Cancel { request_id: "r1".into() }));
        let w = m.map(&json!({ "type": "future_thing" }), Timestamp(1));
        assert_eq!(kinds(&w), vec![EventKind::Warning]);
        assert!(m.map(&json!({ "type": "future_thing" }), Timestamp(2)).events.is_empty(), "one warning per type");
        assert_eq!(
            kinds(&m.map(&json!({ "type": "tool_progress", "tool_use_id": "x" }), Timestamp(2))),
            vec![EventKind::ToolProgress],
            "W2-10 maps the heartbeats"
        );
        assert_eq!(
            kinds(&m.map(&json!({ "type": "system", "subtype": "new_kind" }), Timestamp(2))),
            vec![EventKind::Warning]
        );
        for quiet in ["hook_started", "hook_progress"] {
            assert!(m.map(&json!({ "type": "system", "subtype": quiet }), Timestamp(2)).events.is_empty(), "{quiet}");
        }
        // The CLI's report of its title after a rename or a generated title: no warning.
        let titled = json!({ "type": "system", "subtype": "session_title_changed", "title": "Fix the build" });
        assert!(m.map(&titled, Timestamp(2)).events.is_empty());
    }
}
