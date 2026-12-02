//! A chat on the structured transport:
//! `claude -p --input-format stream-json --output-format stream-json --verbose
//! --include-partial-messages --include-hook-events --permission-prompt-tool stdio` on pipes,
//! inside the kill-on-close job, with the docs/constraints.md Appendix B environment.
//!
//! A [`ChatSession`] lives as long as the chat is open in the app and outlives its
//! processes: one long-lived process at a time, each user message one stdin line. After
//! the process exits (Stop, the idle ceiling, a crash), the next message starts a new one
//! with `--resume <conversation>`; the event stream continues across processes.
//!
//! Approvals use the stdio control protocol (`--permission-prompt-tool stdio`): the CLI
//! sends `can_use_tool` control requests and Monolith answers with a `control_response`
//! only from [`ChatSession::answer`], the user's click on the full card (hard constraints
//! 4, 9 and 11). A card has no expiry: it waits for the user's answer, and one that is open
//! when the process ends is closed (the CLI denies the call); nothing is ever answered on a
//! timer, and nothing is ever approved by the app. MCP elicitations arrive as
//! `elicitation` control requests, or, while the plugin still registers it, as its
//! `Elicitation` hook, and are answered the same way.
//!
//! Everything written to stdin comes from a user action through the methods here (send and
//! the title of a chat's first message, answer, interrupt, model, mode, effort or Ultracode
//! change, Stop, "Check plan usage"),
//! the launch the user started (its `initialize` request and its bounded read-only requests,
//! [`launch_reads`]) and a view the user opened (`get_context_usage
//! {detail:"summary"}` and `get_settings`, on open and at most once per finished turn, and once
//! more on the user's Try again after one Claude Code did not answer, [`ChatSession::view_reads`];
//! `mcp_status` on open and every 5 s while a server is pending, [`ChatSession::mcp_view`]). A
//! model, mode or effort change made while a launch runs waits inside the same call until the
//! process is ready and then goes out; the launch also re-reads the mode and model just
//! before it builds its arguments. The only other writes are refusals: an error reply to a
//! control request Monolith does not serve, and the denial of a request that cannot be shown in
//! full or that arrives (or is open) once the chat's runtime files changed or it hit an
//! internal error. The idle
//! ceiling closes stdin (an end of input, not a write). [`SessionHandle::terminate`] (app
//! exit without the user's confirmation) writes nothing: the job ends the process tree.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use monolith_bridge::BridgeMessage;
use monolith_core::{
    BlockKind, CoreError, Event, EventKind, EventSource, EventStream, InteractionAnswer, InteractionKind,
    InteractionRequest, MoveState, OptionKind, PolicyEffect, PolicyView, Profile, ProfileId, Project, RequestId,
    SendOutcome, SessionHandle, SessionId, SessionStatus, StartSession, Timestamp, VendorSessionRef,
};
use monolith_pty::process::{PipeChild, PipeConfig};
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot, watch};

use crate::adapter::{AdapterError, ClaudeAdapter, LAUNCH_PERMISSION_MODES, LaunchRequest, check_chat_options};
use crate::attachments::{NewAttachment, Origin};
use crate::capture::Capture;
use crate::hub::SessionMessages;
use crate::locks::LaunchGuard;
use crate::mapper::{self, DecisionContext, MapContext, PendingInteraction};
use crate::plugin::GeneratedSession;
use crate::session::{EventBus, SessionOptions, app_event, now, remove_runtime_dir, warning};
use crate::stream::{self, ControlIn, Signal, StreamMapper};
use crate::{trust, vendor};

mod actions;
mod bypass;
mod choices;
mod control;
mod extensions;
mod init;
mod input;
mod interactions;
mod launch_reads;
mod lifecycle;
mod restart;
mod tasks;

pub use bypass::BypassOptIn;
pub use choices::ChoiceResult;
pub use control::{
    ControlClass, ControlError, ControlSubtype, FLAG_SETTINGS_KEYS, FORWARD_SUBAGENT_TEXT, FlagSettings,
    PER_TASK_STOP_AFFORDANCE, ReadGrant, ReadRequest, Requirement, UserAction, UserRequest, VIEW_READS, ViewOpen,
    ViewReads,
};
pub use extensions::{MCP_VIEW_EVERY, MCP_VIEW_WINDOW, McpViewRead};
use interactions::Card;
pub use launch_reads::{LAUNCH_MCP_READS, LAUNCH_WATCH};
use lifecycle::Tail;
pub use lifecycle::{BACKGROUND_WORK_WAIT, CloseFacts, EXIT_GRACE, end_all, stop_all};
pub use tasks::{MAX_OUTPUT_BYTES, OutputTrigger, TaskOutput, strip_terminal};

/// Flags every structured launch passes, before the session's own.
pub const STREAM_FLAGS: &[&str] = &[
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--include-hook-events",
    "--permission-prompt-tool",
    "stdio",
];

/// Flags no structured launch ever passes (hard constraint 7).
/// `--allow-dangerously-skip-permissions` is not here: it is the opt-in's flag, passed only
/// for a chat the user opted in where policy allows ([`crate::bypass::check_args`]
/// refuses it on every other launch).
pub const FORBIDDEN_FLAGS: &[&str] =
    &["--bare", "--dangerously-skip-permissions", "--permission-prompts", "--no-session-persistence"];

/// Monolith's own environment additions for structured launches ([`crate::env::STRUCTURED_ADDITIONS`]):
/// a refused start writes a result naming the reason, and the CLI
/// reports its session state.
pub const STREAM_ENV: &[(&str, &str)] = crate::env::STRUCTURED_ADDITIONS;

/// Largest message text one send takes (the input box's cap).
pub const MAX_TEXT_BYTES: usize = 256 << 10;
/// Attachments per message.
pub const MAX_ATTACHMENTS: usize = 20;
/// Decoded size of one attachment.
pub const MAX_ATTACHMENT_BYTES: usize = 10 << 20;
/// Decoded size of all attachments of one message.
pub const MAX_ATTACHMENTS_TOTAL: usize = 30 << 20;
/// Lines of stderr kept for error messages (never stored raw).
const STDERR_LINES: usize = 40;
/// How long the exit cleanup waits for the rest of stdout after the process ended.
const DRAIN_AFTER_EXIT: Duration = Duration::from_secs(2);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn policy(code: &str, message: impl std::fmt::Display) -> CoreError {
    CoreError::Policy(format!("{code}: {message}"))
}

fn invalid(message: impl std::fmt::Display) -> CoreError {
    CoreError::Invalid(format!("invalid: {message}"))
}

// ---------------------------------------------------------------------------------------
// Requests and messages
// ---------------------------------------------------------------------------------------

/// Opens a chat ([`ClaudeAdapter::open_chat`]).
#[derive(Clone, Debug)]
pub struct ChatRequest {
    /// The stored session (its first vendor conversation is the one Monolith assigned),
    /// the profile and the project; `permission_mode`, `model` and `effort` are the chat's
    /// options for its launches.
    pub start: StartSession,
    /// What the user trusted for this chat's launches, if anything: the folder's
    /// fingerprint, combined with the session mods' once the user trusted those
    /// ([`trust::launch_fingerprint`]).
    pub trusted_fingerprint: Option<String>,
    /// The conversation was started in an earlier app run (its cost before this run is
    /// unknown). Whether a launch resumes depends on its transcript.
    pub resume: bool,
    /// The chat's Ultracode switch (with `start.effort`, the effort settings of its launches).
    pub ultracode: bool,
    /// The chat's Folders list: each one goes to every launch as `--add-dir`
    /// ([`crate::adapter::add_dir_args`]). It grows only from the user's answer on an
    /// `addDirectories` card option and shrinks only from the user's removal.
    pub add_dirs: Vec<String>,
    /// The chat's bypass opt-in as stored (given only in Monolith's dialog, on a click,
    /// [`ChatSession::set_bypass_opt_in`]): a launch passes the bypass flag only with it,
    /// in any folder, where policy allows ([`crate::bypass`]). `false` for a new chat.
    pub bypass_opt_in: bool,
    /// The chat's extension choices as stored: every launch writes them into its
    /// generated settings ([`crate::choices`]); they change only on the user's click
    /// ([`ChatSession::choose`]).
    pub extensions: monolith_core::ExtensionChoices,
    /// A probe ([`crate::probe`], [`crate::extprobe`]): nothing is read at its launch but the
    /// settings.
    pub probe: bool,
}

/// One file the user attached (base64 as the UI sends it).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChatAttachment {
    pub name: String,
    pub media_type: String,
    pub data_base64: String,
}

/// One user message from the composer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ChatMessage {
    pub text: String,
    pub attachments: Vec<ChatAttachment>,
}

/// What [`ChatSession::send_message`] did with one message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SentMessage {
    pub outcome: SendOutcome,
    /// The item id of the message's `userPrompt` event; `None` when nothing was written.
    pub item_id: Option<monolith_core::ItemId>,
}

/// Where a model or permission-mode change took effect.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Applied {
    /// The running process took it (control request).
    Now,
    /// It applies when the next process starts (no process, or the CLI refused it).
    NextStart,
}

impl Applied {
    pub fn as_str(self) -> &'static str {
        match self {
            Applied::Now => "now",
            Applied::NextStart => "nextStart",
        }
    }
}

/// The effort the CLI reports it applies (`get_settings` `applied`); `None` where the
/// response did not say.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EffectiveSettings {
    pub effort: Option<String>,
    /// Ultracode is on (asked for and available).
    pub ultracode: Option<bool>,
    /// The running model has it (`applied.ultracodeAvailable`, 2.1.331): without it
    /// `apply_flag_settings {ultracode: true}` succeeds and Ultracode stays off.
    pub ultracode_available: Option<bool>,
    /// The layers the CLI reads settings from, in its order (names only): `account`, `project`,
    /// `local`, `chat` (Monolith's file) or `organization`.
    pub sources: Vec<String>,
}

impl EffectiveSettings {
    /// As events carry it (`settingsReported`, `effortChanged.effective`).
    pub fn payload(&self) -> Value {
        json!({
            "effort": self.effort,
            "ultracode": self.ultracode,
            "ultracodeAvailable": self.ultracode_available,
            "sources": self.sources,
        })
    }
}

/// Where an effort or Ultracode change took effect, and what the CLI applies after it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SettingsApplied {
    pub applied: Applied,
    /// Read back with `get_settings` after a change the process took; `None` without.
    pub effective: Option<EffectiveSettings>,
}

/// The word for a settings layer the CLI names (`SettingSource`).
fn layer(source: &str) -> Option<&'static str> {
    match source {
        "userSettings" => Some("account"),
        "projectSettings" => Some("project"),
        "localSettings" => Some("local"),
        "flagSettings" => Some("chat"),
        "policySettings" => Some("organization"),
        _ => None,
    }
}

/// The `applied` part of a `get_settings` response and the names of its sources; everything else
/// in it (the sources' settings, `env` values) is dropped unread.
pub fn effective_settings(response: &Value) -> EffectiveSettings {
    let applied = response.get("applied").unwrap_or(&Value::Null);
    let effort = match applied.get("effort") {
        Some(Value::String(level)) => Some(level.as_str()),
        Some(Value::Object(o)) => o.get("level").and_then(Value::as_str),
        _ => None,
    }
    .filter(|l| stream::EFFORT_LEVELS.contains(l) || *l == "ultracode")
    .map(str::to_string);
    let flag = |key: &str| applied.get(key).and_then(Value::as_bool);
    let mut sources: Vec<String> = Vec::new();
    for source in response.get("sources").and_then(Value::as_array).into_iter().flatten() {
        if let Some(word) = source.get("source").and_then(Value::as_str).and_then(layer)
            && !sources.iter().any(|s| s == word)
        {
            sources.push(word.to_string());
        }
    }
    let (ultracode, ultracode_available) = (flag("ultracode"), flag("ultracodeAvailable"));
    EffectiveSettings { effort, ultracode, ultracode_available, sources }
}

/// The effort flags of a launch: `--effort <level>`, or `--effort ultracode` for Ultracode
/// without a level of its own (with a level, Ultracode goes in the generated settings).
pub fn effort_args(effort: Option<&str>, ultracode: bool) -> Vec<String> {
    match (effort, ultracode) {
        (Some(level), _) => vec!["--effort".into(), level.into()],
        (None, true) => vec!["--effort".into(), "ultracode".into()],
        (None, false) => vec![],
    }
}

/// Most folders a chat's Folders list keeps.
pub const MAX_FOLDERS: usize = 32;

/// `base` with the folders of `added` appended that it does not hold yet (compared without
/// case, as Windows paths are), empty and control-character entries dropped, at most
/// [`MAX_FOLDERS`].
pub fn merge_folders(base: &[String], added: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for f in base.iter().chain(added) {
        let f = f.trim();
        if f.is_empty() || f.chars().any(char::is_control) || f.len() > 4096 {
            continue;
        }
        if out.len() >= MAX_FOLDERS {
            break;
        }
        if !out.iter().any(|o| o.to_lowercase() == f.to_lowercase()) {
            out.push(f.to_string());
        }
    }
    out
}

/// The `foldersChanged` event: the chat's whole Folders list after a change.
fn folders_changed(session: &SessionId, folders: &[String]) -> Event {
    app_event(session, EventKind::Other("foldersChanged".into()), json!({ "folders": folders }))
}

const IMAGE_TYPES: &[&str] = &["image/png", "image/jpeg", "image/gif", "image/webp"];

/// Decodes standard base64 (padding optional, no whitespace).
pub fn decode_base64(text: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some(u32::from(c - b'A')),
            b'a'..=b'z' => Some(u32::from(c - b'a') + 26),
            b'0'..=b'9' => Some(u32::from(c - b'0') + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let bytes = text.trim_end_matches('=').as_bytes();
    if bytes.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3 + 3);
    for chunk in bytes.chunks(4) {
        let mut acc = 0u32;
        for (i, c) in chunk.iter().enumerate() {
            acc |= val(*c)? << (18 - 6 * i);
        }
        out.push((acc >> 16) as u8);
        if chunk.len() > 2 {
            out.push((acc >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(acc as u8);
        }
    }
    Some(out)
}

/// The content blocks of a message: the text, then one block per attachment (images as
/// base64 image blocks, PDFs as base64 documents, text files as text documents). Returns
/// the blocks and the attachment list for the `userPrompt` event.
pub fn content_blocks(msg: &ChatMessage) -> Result<(Vec<Value>, Vec<Value>), CoreError> {
    message_parts(msg).map(|p| (p.blocks, p.listed))
}

/// A message as it is sent, listed and kept ([`message_parts`]).
#[derive(Debug)]
pub struct MessageParts {
    /// The content blocks for stdin.
    pub blocks: Vec<Value>,
    /// The `userPrompt` attachment list (no data).
    pub listed: Vec<Value>,
    /// The images to store, one per hash.
    pub images: Vec<NewAttachment>,
}

/// [`content_blocks`] and the images to keep: each image that sniffs as one becomes a
/// [`NewAttachment`] and its `userPrompt` entry carries the `hash`.
pub fn message_parts(msg: &ChatMessage) -> Result<MessageParts, CoreError> {
    if msg.text.len() > MAX_TEXT_BYTES {
        return Err(invalid(format!("the text is longer than {} KiB", MAX_TEXT_BYTES >> 10)));
    }
    if msg.text.trim().is_empty() && msg.attachments.is_empty() {
        return Err(invalid("the message is empty"));
    }
    if msg.attachments.len() > MAX_ATTACHMENTS {
        return Err(invalid(format!("at most {MAX_ATTACHMENTS} attachments per message")));
    }
    let mut blocks = Vec::new();
    if !msg.text.trim().is_empty() {
        blocks.push(json!({ "type": "text", "text": msg.text }));
    }
    let mut listed = Vec::new();
    let mut images = Vec::new();
    let mut total = 0usize;
    for a in &msg.attachments {
        let name: String = a.name.chars().filter(|c| !c.is_control()).take(200).collect();
        let media = a.media_type.trim().to_ascii_lowercase();
        let data = decode_base64(a.data_base64.trim()).ok_or_else(|| invalid(format!("{name}: not base64")))?;
        if data.len() > MAX_ATTACHMENT_BYTES {
            return Err(invalid(format!("{name} is larger than {} MiB", MAX_ATTACHMENT_BYTES >> 20)));
        }
        total += data.len();
        if total > MAX_ATTACHMENTS_TOTAL {
            return Err(invalid(format!(
                "the attachments are larger than {} MiB together",
                MAX_ATTACHMENTS_TOTAL >> 20
            )));
        }
        let (kind, block) = if IMAGE_TYPES.contains(&media.as_str()) {
            (
                "image",
                json!({ "type": "image", "source": { "type": "base64", "media_type": media, "data": a.data_base64.trim() } }),
            )
        } else if media == "application/pdf" {
            (
                "file",
                json!({ "type": "document", "source": { "type": "base64", "media_type": media, "data": a.data_base64.trim() }, "title": name }),
            )
        } else if media.starts_with("text/") || media == "application/json" {
            let text = String::from_utf8(data.clone()).map_err(|_| invalid(format!("{name} is not UTF-8 text")))?;
            (
                "file",
                json!({ "type": "document", "source": { "type": "text", "media_type": "text/plain", "data": text }, "title": name }),
            )
        } else {
            return Err(invalid(format!("{name}: {media} attachments are not supported")));
        };
        blocks.push(block);
        let mut entry = json!({ "kind": kind, "name": name, "mediaType": media, "bytes": data.len() });
        if kind == "image"
            && let Some(a) = NewAttachment::new(data, Origin::User)
        {
            entry["hash"] = json!(a.hash);
            if !images.iter().any(|i: &NewAttachment| i.hash == a.hash) {
                images.push(a);
            }
        }
        listed.push(entry);
    }
    Ok(MessageParts { blocks, listed, images })
}

// ---------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------

/// A control request Monolith sent that waits for its `control_response`.
struct Outgoing {
    answer: oneshot::Sender<Result<Value, ControlError>>,
    /// Neither it nor its answer is activity of the chat ([`launch_reads`]).
    quiet: bool,
}

/// One running CLI process.
struct Proc {
    generation: u64,
    started_at: Timestamp,
    pid: u32,
    child: Arc<PipeChild>,
    /// Its stdin ([`input`]): nothing on the async side waits on a pipe write.
    input: input::Input,
    outgoing: Mutex<HashMap<String, Outgoing>>,
    ready: watch::Sender<bool>,
    exited: watch::Receiver<bool>,
    stop_requested: AtomicBool,
    idle_exit: AtomicBool,
    /// Refused (`apiKeySource`, or Monolith's settings not in effect): terminated, never
    /// ready for input.
    refused: AtomicBool,
    /// Why it was refused (`processExited.refused`): `apiKeySource` or `settingsNotInEffect`.
    refused_by: std::sync::OnceLock<&'static str>,
    stderr: Arc<Mutex<Tail>>,
    runtime_files: GeneratedSession,
    files_checked_at: Mutex<Timestamp>,
    tampered: AtomicBool,
    /// The `initialize` request id (its response marks the process ready).
    initialize_id: String,
    /// What the launch may still read ([`ReadGrant::launch`]).
    launch_reads: Mutex<launch_reads::LaunchReads>,
    /// The turn rate of a Usage view's reads: what was read since which finished turn
    /// ([`ChatSession::view_reads`]).
    view_reads: Mutex<control::ViewLedger>,
    /// An open Context view's `mcp_status` schedule ([`ChatSession::mcp_view`]).
    mcp_watch: Mutex<extensions::McpWatch>,
    /// The `capabilities` of this process's latest `system/init` (`None` before the first);
    /// the control client gates subtypes on them.
    capabilities: Mutex<Option<Vec<String>>>,
    /// Debug builds with `MONOLITH_DEV_CAPTURE=1`: the raw stream-json lines ([`crate::capture`]).
    capture: Option<Capture>,
    /// What this process's launch did about bypass: the opt-in it saw and whether it passed
    /// the flag. A process whose opt-in differs from the chat's is restarted at the next
    /// message sent while it may close.
    bypass: crate::bypass::BypassLaunch,
    /// The launch registered the plugin's `Elicitation` hook; without it nothing on
    /// the bridge becomes a card.
    hook_route: bool,
    /// The folder it works in, and what that folder's Git profile changed in its environment.
    cwd: PathBuf,
    tool_env: monolith_core::ToolEnvChange,
    /// The profile asks for something else by now: the process ends when it may.
    tool_env_changed: AtomicBool,
    /// The extension choices this process runs with: the launch's, then the skills a click
    /// applied live. A chat whose choices differ restarts at the next message ([`restart`]).
    choices: Mutex<monolith_core::ExtensionChoices>,
    /// The account's tools as this process was launched with them
    /// ([`ClaudeAdapter::tools_epoch`]).
    tools_epoch: u64,
    /// A fork launch: the conversation it continues in its own (a branch's parent or a
    /// move's copy). The first init that names a conversation is
    /// checked against both ([`init::fork_verdict`]).
    fork: Option<ForkLaunch>,
    fork_checked: AtomicBool,
}

impl Proc {
    /// It ended, or it is to end and takes no more input.
    fn is_ending(&self) -> bool {
        let set = |flag: &AtomicBool| flag.load(Ordering::Acquire);
        *self.exited.borrow()
            || set(&self.stop_requested)
            || set(&self.idle_exit)
            || set(&self.refused)
            || !self.input.is_open()
    }
}

/// What a fork launch asked the CLI for: `source` forked into `own`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ForkLaunch {
    pub source: String,
    pub own: String,
    /// The first launch of a chat that moved to this account (else a branch's).
    pub moved: bool,
}

/// The restart that gives a running process launched without the chat's bypass opt-in its flag
/// (hard constraint 7): the user's click asked for it (the opt-in, or a pick of Bypass) while the
/// process could not close without losing work.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BypassRestart {
    /// None is asked for.
    None,
    /// It waits for the process's work to end (its turn, cards, tasks): then it runs by itself,
    /// once, as the click's own consequence ([`ChatShared::bypass_restart_due`]).
    Waiting,
    /// It runs.
    Running,
}

struct ChatState {
    start: StartSession,
    trusted: Option<String>,
    /// The conversation the next launch continues (a canonical UUID): `--resume` when its
    /// transcript exists, else `--session-id` with the same id.
    vendor: Option<String>,
    /// The permission mode the user asked for: the next launch passes it (whitelisted).
    /// A mode the CLI reports replaces it, except while a mode change of the user is still
    /// on its way (`mode_pending`).
    mode: String,
    /// `set_permission_mode` calls that run (waiting for a launch, or for the CLI's
    /// answer): reported modes (init, `system/status`) do not overwrite the requested one
    /// meanwhile.
    mode_pending: u32,
    /// The chat's Ultracode switch (the next launch's, and the last one sent).
    ultracode: bool,
    /// The chat's bypass opt-in ([`ChatRequest::bypass_opt_in`]).
    bypass_opt_in: bool,
    /// The restart that gives a process launched without the opt-in its flag (`restart.rs`).
    bypass_restart: BypassRestart,
    /// The Folders list, passed as `--add-dir` on every launch ([`ChatRequest::add_dirs`]).
    add_dirs: Vec<String>,
    /// The chat's extension choices ([`ChatRequest::extensions`]; the next launch's).
    extensions: monolith_core::ExtensionChoices,
    proc: Option<Arc<Proc>>,
    generation: u64,
    launching: bool,
    status: &'static str,
    reason: Option<String>,
    pending: HashMap<RequestId, Card>,
    turn_running: bool,
    interrupt_sent: bool,
    /// The last `background_tasks_changed` set of this process, ambient tasks included, and
    /// how many of it are ambient.
    background: usize,
    ambient: usize,
    /// Backgrounded tasks the CLI started in this process that have not ended.
    running_tasks: usize,
    /// When this process's pending wakeups and crons expire.
    schedule: Vec<Timestamp>,
    /// A scheduling result Monolith could not read (or one from a subagent): a job may be
    /// pending, so the chat counts as busy until the process ends.
    schedule_unknown: bool,
    /// The CLI's own session state (`session_state_changed`) says it runs or waits for
    /// an answer: a cross-check that keeps the chat busy.
    cli_busy: bool,
    /// The idle-ceiling note went out for the current hold (once per hold).
    held_noted: bool,
    /// The messages sent while a turn ran that no turn answered yet, oldest first
    /// (`session_cancel_queued`, Send now; [`actions::QueuedMessage`]).
    queued: Vec<actions::QueuedMessage>,
    last_total_cost: Option<f64>,
    last_activity: Timestamp,
    closed: bool,
    faulted: bool,
    /// The last failure stays the status until the next launch (a refused process may
    /// still be ending).
    hold_error: bool,
    /// The conversation started in this app run: its first result's total is its cost.
    cost_known: bool,
    /// Take back and Send now ([`actions`]).
    queue: actions::QueueState,
}

pub(crate) struct ChatShared {
    id: SessionId,
    adapter: Arc<ClaudeAdapter>,
    bus: EventBus,
    state: Mutex<ChatState>,
    mapper: Mutex<StreamMapper>,
    /// One launch or send at a time (a send may start the process first).
    launch_lock: tokio::sync::Mutex<()>,
    /// One model, mode or effort change at a time, in the order the user made them (a
    /// change during a launch waits for it).
    options_lock: tokio::sync::Mutex<()>,
    options: SessionOptions,
    seq: AtomicU64,
    cli_version: Mutex<String>,
    /// How often the timer woke the chat's task (tests: a past deadline must not spin).
    timer_wakeups: AtomicU64,
    /// The managed policy read at the latest launch.
    policy: Mutex<Option<PolicyView>>,
    /// Transient task progress waiting for its frame.
    progress: Mutex<stream::ProgressFrames>,
    /// `system/commands_changed` lists waiting to be folded into one.
    commands: Mutex<stream::extensions::CommandFold>,
    /// The last output read per task and when (the tail and `get_task_output` rates).
    outputs: Mutex<HashMap<String, (Timestamp, TaskOutput)>>,
    /// When each rate-bounded read-only request last went out (`ControlClient::read`).
    read_rates: Mutex<HashMap<String, Timestamp>>,
    /// What the chat's CLI said about its MCP servers.
    servers: Mutex<extensions::ServerBook>,
    /// The chat asked its CLI for a title once ([`ChatSession::generate_title`]): never again.
    title_asked: AtomicBool,
    /// [`ChatRequest::probe`].
    probe: bool,
}

/// A chat on the structured transport.
pub struct ChatSession {
    id: SessionId,
    profile: ProfileId,
    shared: Arc<ChatShared>,
}

impl std::fmt::Debug for ChatSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ChatSession").field("id", &self.id).field("profile", &self.profile).finish()
    }
}

/// The status the chat reports (`statusChanged.state`) and the stored
/// [`SessionStatus`].
fn derive(st: &ChatState) -> (&'static str, SessionStatus) {
    if st.launching {
        return ("starting", SessionStatus::Starting);
    }
    if st.hold_error {
        return ("error", SessionStatus::Failed);
    }
    let Some(proc) = &st.proc else {
        return match st.status {
            "error" => ("error", SessionStatus::Failed),
            _ => ("exited", SessionStatus::Exited),
        };
    };
    if !*proc.ready.borrow() {
        return ("starting", SessionStatus::Starting);
    }
    if let Some(card) = st.pending.values().next() {
        let kind = match card.pending.request.kind {
            InteractionKind::Permission => BlockKind::Permission,
            InteractionKind::Auth => BlockKind::Auth,
            InteractionKind::Other(_) => BlockKind::Other,
            _ => BlockKind::Question,
        };
        return ("needsYou", SessionStatus::Blocked(kind));
    }
    if st.turn_running {
        return ("working", SessionStatus::Working);
    }
    ("idle", SessionStatus::Idle)
}

impl ChatShared {
    fn next_id(&self, prefix: &str) -> String {
        format!("{prefix}-{}-{}", self.id, self.seq.fetch_add(1, Ordering::Relaxed) + 1)
    }

    /// Re-derives the status; a `statusChanged` event when it changed (or `force`).
    fn refresh(&self, st: &mut ChatState, out: &mut Vec<Event>) {
        let (state, status) = derive(st);
        if state == st.status {
            return;
        }
        st.status = state;
        if state != "error" {
            st.reason = None;
        }
        out.push(app_event(
            &self.id,
            EventKind::StatusChanged,
            json!({ "state": state, "reason": st.reason, "status": status }),
        ));
    }

    fn set_error(&self, st: &mut ChatState, reason: &str, out: &mut Vec<Event>) {
        st.hold_error = true;
        st.status = "error";
        st.reason = Some(reason.to_string());
        out.push(app_event(
            &self.id,
            EventKind::StatusChanged,
            json!({ "state": "error", "reason": reason, "status": SessionStatus::Failed }),
        ));
    }

    fn publish(&self, out: Vec<Event>) {
        lock(&self.commands).publishing(&out);
        self.bus.publish(out);
    }

    /// Stores the images `events` reference in the chat's attachment folder before they
    /// are published, and marks the references with what was stored.
    async fn keep_attachments(&self, items: Vec<NewAttachment>, events: &mut [Event]) {
        if items.is_empty() {
            return;
        }
        let profile = lock(&self.state).start.profile.id.clone();
        crate::attachments::keep(&self.adapter.config.paths, &profile, &self.id, items, events).await;
    }

    fn current(&self) -> Option<Arc<Proc>> {
        lock(&self.state).proc.clone()
    }

    /// Writes one line to the process's stdin: activity of the chat.
    async fn write(&self, proc: &Arc<Proc>, v: &Value) -> Result<(), CoreError> {
        let written = self.write_quiet(proc, v).await;
        lock(&self.state).last_activity = now();
        written
    }

    /// Writes one line to the process's stdin ([`ChatShared::deliver`]), no activity of the
    /// chat; a line still on its way after the wait counts as sent.
    async fn write_quiet(&self, proc: &Arc<Proc>, v: &Value) -> Result<(), CoreError> {
        let kind = line_kind(v);
        match self.deliver(proc, v).await? {
            Delivery::Done(r) => r,
            Delivery::OnItsWay(written) => {
                let id = self.id.clone();
                tokio::spawn(async move {
                    if let Ok(Err(e)) | Err(e) = written.await.map_err(|_| broken()) {
                        tracing::debug!(session = %id, kind, error = %e, "a stdin line on its way was not written");
                    }
                });
                Ok(())
            }
        }
    }

    /// Writes a user message's line ([`ChatShared::deliver`]): activity of the chat. One still
    /// on its way after the wait counts as sent; if its write fails later (the process ended
    /// first), the message says it was not sent.
    async fn write_message(self: &Arc<Self>, proc: &Arc<Proc>, v: &Value, item: &str) -> Result<(), CoreError> {
        let delivered = self.deliver(proc, v).await;
        lock(&self.state).last_activity = now();
        match delivered? {
            Delivery::Done(r) => r,
            Delivery::OnItsWay(written) => {
                let shared = Arc::clone(self);
                let item = item.to_string();
                tokio::spawn(async move {
                    if let Ok(Err(_)) | Err(_) = written.await {
                        shared.publish(vec![not_sent(&shared.id, &item)]);
                    }
                });
                Ok(())
            }
        }
    }

    /// Writes one line without waiting for it (a refusal from the process's own task, which
    /// must go on reading stdout meanwhile); a failure is only logged.
    fn write_detached(&self, proc: &Arc<Proc>, v: &Value) {
        let kind = line_kind(v);
        let Ok(written) = self.queue_line(proc, v) else { return };
        let id = self.id.clone();
        tokio::spawn(async move {
            if let Ok(Err(e)) | Err(e) = written.await.map_err(|_| broken()) {
                tracing::debug!(session = %id, kind, error = %e, "a refusal could not be written (the process is gone)");
            }
        });
    }

    /// Queues one line for the process's stdin ([`input`]); refused at once (`notRunning`)
    /// when the input is closed.
    fn queue_line(&self, proc: &Arc<Proc>, v: &Value) -> Result<input::Written, CoreError> {
        if let Some(c) = &proc.capture {
            c.stdin(v);
        }
        proc.input.send(stream::line(v)).map_err(|e| {
            tracing::debug!(session = %self.id, kind = line_kind(v), ok = false, "stdin line");
            not_taking(&e)
        })
    }

    /// Queues one line and waits for its write at most `chat_input_wait`: a CLI that does not
    /// read (a hung event loop, a long line on a full pipe) holds up no caller. A line still on
    /// its way goes out when the CLI reads, or is lost with the process, like any line the CLI
    /// had not read yet.
    async fn deliver(&self, proc: &Arc<Proc>, v: &Value) -> Result<Delivery, CoreError> {
        let kind = line_kind(v);
        let mut written = self.queue_line(proc, v)?;
        match tokio::time::timeout(self.options.chat_input_wait, &mut written).await {
            Ok(r) => {
                let r = r.unwrap_or_else(|_| Err(broken()));
                tracing::debug!(session = %self.id, kind, ok = r.is_ok(), "stdin line");
                Ok(Delivery::Done(r.map_err(|e| not_taking(&e))))
            }
            Err(_) => {
                tracing::warn!(session = %self.id, kind, "Claude Code does not read its input; the line is on its way");
                Ok(Delivery::OnItsWay(written))
            }
        }
    }
}

/// What became of a line [`ChatShared::deliver`] waited for.
enum Delivery {
    Done(Result<(), CoreError>),
    /// Not written within the wait; the receiver says when it is.
    OnItsWay(input::Written),
}

/// A message that did not reach the CLI (`inputNotSent`; its bubble says so).
fn not_sent(session: &SessionId, item: &str) -> Event {
    app_event(
        session,
        EventKind::Warning,
        json!({ "code": "inputNotSent", "itemId": item, "message": "The message could not be sent: the process ended." }),
    )
}

/// The `type` of a stdin line, for the log.
fn line_kind(v: &Value) -> String {
    v.get("type").and_then(Value::as_str).unwrap_or("").to_string()
}

fn broken() -> std::io::Error {
    std::io::Error::from(std::io::ErrorKind::BrokenPipe)
}

fn not_taking(e: &std::io::Error) -> CoreError {
    policy("notRunning", format!("the process does not take input any more: {e}"))
}

// ---------------------------------------------------------------------------------------
// The chat's API
// ---------------------------------------------------------------------------------------

impl ChatSession {
    /// The latest profile, project and trusted fingerprint (the desktop passes them before
    /// a send, so a resume checks the current sign-in pin and trust).
    pub fn set_context(&self, profile: Profile, project: Project, trusted_fingerprint: Option<String>) {
        let mut st = lock(&self.shared.state);
        if profile.id == st.start.profile.id {
            st.start.profile = profile;
        }
        if project.id == st.start.project.id {
            st.start.project = project;
        }
        st.trusted = trusted_fingerprint;
    }

    /// True while a CLI process runs for this chat.
    pub fn is_running(&self) -> bool {
        self.shared.current().is_some_and(|p| !*p.exited.borrow())
    }

    /// `starting`, `idle`, `working`, `needsYou`, `error` or `exited`.
    pub fn state(&self) -> &'static str {
        lock(&self.shared.state).status
    }

    /// The conversation the next launch resumes.
    pub fn vendor_session(&self) -> Option<String> {
        lock(&self.shared.state).vendor.clone()
    }

    /// The permission mode the next launch passes.
    pub fn permission_mode(&self) -> String {
        lock(&self.shared.state).mode.clone()
    }

    /// The Folders list the next launch passes as `--add-dir`.
    pub fn folders(&self) -> Vec<String> {
        lock(&self.shared.state).add_dirs.clone()
    }

    /// The user replaced the Folders list (a removal in the chat's Folders view): it
    /// applies from the next launch; a `foldersChanged` event carries the new list.
    pub fn set_folders(&self, folders: Vec<String>) {
        let folders = merge_folders(&[], &folders);
        lock(&self.shared.state).add_dirs.clone_from(&folders);
        self.shared.publish(vec![folders_changed(&self.id, &folders)]);
    }

    pub fn open_interactions(&self) -> Vec<InteractionRequest> {
        lock(&self.shared.state).pending.values().map(|c| c.pending.request.clone()).collect()
    }

    /// How often the chat's timer fired so far (tests).
    pub fn timer_wakeups(&self) -> u64 {
        self.shared.timer_wakeups.load(Ordering::Relaxed)
    }

    /// The PID of the running process (tests).
    pub fn pid(&self) -> Option<u32> {
        self.shared.current().map(|p| p.pid)
    }

    /// What the chat's CLI started, and what that started, as far as it still runs (without the
    /// CLI itself).
    pub fn process_ids(&self) -> Vec<u32> {
        let Some(proc) = self.shared.current() else { return Vec::new() };
        let mut pids = proc.child.process_ids().unwrap_or_else(|e| {
            tracing::debug!(session = %self.id, error = %e, "the processes of a chat cannot be listed");
            Vec::new()
        });
        pids.retain(|pid| *pid != proc.pid);
        pids
    }
}

#[async_trait::async_trait]
impl SessionHandle for ChatSession {
    fn session_id(&self) -> &SessionId {
        &self.id
    }

    fn profile_id(&self) -> &ProfileId {
        &self.profile
    }

    fn events(&self) -> EventStream {
        self.shared.bus.subscribe()
    }

    /// The user's answer on a card ([`ChatSession::answer_card`]).
    async fn answer(&self, id: RequestId, answer: InteractionAnswer) -> monolith_core::Result<()> {
        self.answer_card(id, answer).await
    }

    /// The control-protocol interrupt ([`ChatSession::interrupt_turn`]).
    async fn interrupt(&self) -> monolith_core::Result<()> {
        self.interrupt_turn().await
    }

    /// The user's Stop ([`ChatSession::stop_process`]).
    async fn stop(&self) -> monolith_core::Result<()> {
        self.stop_process().await
    }

    /// Ends the process tree through the job ([`ChatSession::terminate_process`]).
    async fn terminate(&self) -> monolith_core::Result<()> {
        self.terminate_process().await
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn base64_decodes() {
        assert_eq!(decode_base64("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(decode_base64("aGVsbG8").unwrap(), b"hello");
        assert_eq!(decode_base64("").unwrap(), b"");
        assert!(decode_base64("a").is_none());
        assert!(decode_base64("a$==").is_none());
    }

    #[test]
    fn messages_become_content_blocks_with_caps() {
        let (blocks, listed) = content_blocks(&ChatMessage {
            text: "look".into(),
            attachments: vec![
                ChatAttachment { name: "a.png".into(), media_type: "image/png".into(), data_base64: "iVBORw==".into() },
                ChatAttachment { name: "n.txt".into(), media_type: "text/plain".into(), data_base64: "aGk=".into() },
            ],
        })
        .unwrap();
        assert_eq!(blocks[0], json!({ "type": "text", "text": "look" }));
        assert_eq!(blocks[1]["type"], "image");
        assert_eq!(blocks[1]["source"]["media_type"], "image/png");
        assert_eq!(blocks[2]["source"], json!({ "type": "text", "media_type": "text/plain", "data": "hi" }));
        assert_eq!(listed[0]["kind"], "image");
        assert_eq!(listed[1]["kind"], "file");
        assert!(listed.iter().all(|l| l.get("data").is_none()), "no data in the event");
        assert!(listed[0].get("hash").is_none(), "four bytes are no image: nothing to keep");
        assert!(content_blocks(&ChatMessage::default()).is_err());
        assert!(content_blocks(&ChatMessage { text: "x".repeat(MAX_TEXT_BYTES + 1), attachments: vec![] }).is_err());
        let exe = ChatAttachment {
            name: "x.exe".into(),
            media_type: "application/x-msdownload".into(),
            data_base64: "AA==".into(),
        };
        assert!(content_blocks(&ChatMessage { text: "x".into(), attachments: vec![exe] }).is_err());
    }

    /// The composer attaches PDFs and UTF-8 text (JSON included) as document
    /// blocks with their names; the event lists them as files, without their data.
    #[test]
    fn pdf_and_json_attachments_are_sent_as_document_blocks() {
        let pdf = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n";
        let msg = ChatMessage {
            text: "summarize".into(),
            attachments: vec![
                ChatAttachment {
                    name: "report.pdf".into(),
                    media_type: "application/pdf".into(),
                    data_base64: crate::attachments::tests::b64(pdf),
                },
                ChatAttachment {
                    name: "data.json".into(),
                    media_type: "application/json".into(),
                    data_base64: crate::attachments::tests::b64(br#"{"a":1}"#),
                },
            ],
        };
        let MessageParts { blocks, listed, images } = message_parts(&msg).unwrap();
        assert_eq!(blocks[1]["type"], "document");
        assert_eq!(blocks[1]["title"], "report.pdf");
        assert_eq!(blocks[1]["source"]["type"], "base64");
        assert_eq!(blocks[1]["source"]["media_type"], "application/pdf");
        assert_eq!(decode_base64(blocks[1]["source"]["data"].as_str().unwrap()).unwrap(), pdf);
        assert_eq!(
            blocks[2],
            json!({ "type": "document", "source": { "type": "text", "media_type": "text/plain", "data": "{\"a\":1}" }, "title": "data.json" })
        );
        assert_eq!(
            listed[0],
            json!({ "kind": "file", "name": "report.pdf", "mediaType": "application/pdf", "bytes": pdf.len() })
        );
        assert_eq!(listed[1]["kind"], "file");
        assert!(images.is_empty(), "documents are not stored as images");
        // Text that is not UTF-8 is refused before anything is written.
        let latin = ChatAttachment {
            name: "l.txt".into(),
            media_type: "text/plain".into(),
            data_base64: crate::attachments::tests::b64(&[0xe9, 0x74, 0xe9]),
        };
        assert!(message_parts(&ChatMessage { text: "x".into(), attachments: vec![latin] }).is_err());
    }

    #[test]
    fn image_attachments_are_hashed_for_the_store() {
        use crate::attachments::tests::{b64, png};
        let shot = png(20, 10, false);
        let image = ChatAttachment { name: "shot.png".into(), media_type: "image/png".into(), data_base64: b64(&shot) };
        let msg = ChatMessage { text: "see".into(), attachments: vec![image.clone(), image] };
        let MessageParts { blocks, listed, images } = message_parts(&msg).unwrap();
        let hash = crate::attachments::sha256_hex(&shot);
        assert_eq!(blocks.len(), 3, "both blocks are sent");
        assert_eq!(listed[0]["hash"], hash.as_str());
        assert_eq!(listed[1]["hash"], hash.as_str());
        assert_eq!(images.len(), 1, "one file per hash");
        assert_eq!((images[0].origin, images[0].data.as_slice()), (Origin::User, shot.as_slice()));
    }

    #[test]
    fn effort_flags_and_the_applied_settings() {
        assert!(effort_args(None, false).is_empty());
        assert_eq!(effort_args(Some("high"), false), vec!["--effort", "high"]);
        assert_eq!(effort_args(None, true), vec!["--effort", "ultracode"]);
        assert_eq!(
            effort_args(Some("high"), true),
            vec!["--effort", "high"],
            "the level stays; Ultracode is a setting"
        );
        let r = json!({ "applied": { "effort": "high", "ultracode": true }, "effective": { "env": { "TOKEN": "x" } } });
        assert_eq!(
            effective_settings(&r),
            EffectiveSettings { effort: Some("high".into()), ultracode: Some(true), ..Default::default() }
        );
        let r = json!({ "applied": { "effort": { "level": "xhigh" } } });
        assert_eq!(effective_settings(&r).effort.as_deref(), Some("xhigh"));
        assert_eq!(effective_settings(&json!({ "applied": { "effort": "--x" } })), EffectiveSettings::default());
        assert_eq!(effective_settings(&json!({})), EffectiveSettings::default());
    }

    /// a2-haiku45-modes:9: on a model without Ultracode the request succeeds
    /// and only the readback says that it is off and why.
    #[test]
    fn ultracode_where_the_model_lacks_it_reads_as_unavailable() {
        let reply = |file: &str, line: usize| -> Value {
            serde_json::from_str::<Value>(file.lines().nth(line - 1).unwrap()).unwrap()["line"]["response"]["response"]
                .clone()
        };
        let haiku45 = &crate::test_fixtures::recording("a2-haiku45-modes");
        let off = effective_settings(&reply(haiku45, 9));
        assert_eq!((off.ultracode, off.ultracode_available), (Some(false), Some(false)));
        assert_eq!(off.effort, None, "a model without effort levels");
        assert_eq!(off.payload()["ultracodeAvailable"], false);
        let haiku55 = &crate::test_fixtures::recording("a1-control");
        let on = effective_settings(&reply(haiku55, 12));
        assert_eq!((on.effort.as_deref(), on.ultracode, on.ultracode_available), (Some("low"), Some(true), Some(true)));
        assert!(!on.payload().to_string().contains("env"), "nothing else of the answer");
    }

    /// Of the settings' sources only their names are kept, once each.
    #[test]
    fn the_settings_sources_are_names() {
        let reply = json!({ "applied": {}, "sources": [
            { "source": "userSettings", "settings": { "env": { "TOKEN": "fake-env-value" } } },
            { "source": "projectSettings", "settings": {} },
            { "source": "localSettings", "settings": {} },
            { "source": "localSettings" },
            { "source": "flagSettings", "settings": {} },
            { "source": "policySettings", "settings": {} },
            { "source": "somethingNew" },
            "userSettings"
        ] });
        let e = effective_settings(&reply);
        assert_eq!(e.sources, ["account", "project", "local", "chat", "organization"]);
        assert!(!e.payload().to_string().contains("fake-env-value"));
        assert!(effective_settings(&json!({ "sources": "x" })).sources.is_empty());
    }
}
