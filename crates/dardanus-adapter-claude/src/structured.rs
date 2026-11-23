//! A chat on the structured transport (ADR 0008; docs/design/chat-structured.md §1-§4):
//! `claude -p --input-format stream-json --output-format stream-json --verbose
//! --include-partial-messages --permission-prompt-tool stdio` on pipes, inside the
//! kill-on-close job, with the Appendix B environment.
//!
//! A [`ChatSession`] lives as long as the chat is open in the app and outlives its
//! processes: one long-lived process at a time, each user message one stdin line. After
//! the process exits (Stop, the idle ceiling, a crash), the next message starts a new one
//! with `--resume <conversation>`; the event stream continues across processes.
//!
//! Approvals use the stdio control protocol (`--permission-prompt-tool stdio`): the CLI
//! sends `can_use_tool` control requests and Dardanus answers with a `control_response`
//! only from [`ChatSession::answer`], the user's click on the full card (hard constraints
//! 4, 9 and 11). A card that expires, or that is open when the process ends, is closed
//! and the call denied; nothing is ever approved by the app. MCP elicitations arrive as
//! the observe-only plugin's `Elicitation` hook and are answered the same way.
//!
//! Everything written to stdin comes from a user action through the methods here (send,
//! answer, interrupt, model, mode, effort or Ultracode change, Stop) and the launch the
//! user started (its `initialize` request and one read-only `get_settings` for the effort
//! the CLI applies). The only other writes are refusals: the denial of a card whose
//! time ran out and an error reply to a control request Dardanus does not serve. The idle
//! ceiling closes stdin (an end of input, not a write). [`SessionHandle::terminate`] (app
//! exit without the user's confirmation) writes nothing: the job ends the process tree.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use dardanus_bridge::BridgeMessage;
use dardanus_core::{
    BlockKind, CoreError, Event, EventKind, EventSource, EventStream, InteractionAnswer, InteractionKind,
    InteractionRequest, OptionKind, Profile, ProfileId, Project, PtyHandle, RequestId, SendOutcome, SessionHandle,
    SessionId, SessionStatus, StartSession, Timestamp, TransportKind, UserInput, VendorSessionRef,
};
use dardanus_pty::process::{PipeChild, PipeConfig};
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot, watch};

use crate::adapter::{AdapterError, ClaudeAdapter, LAUNCH_PERMISSION_MODES, LaunchRequest, check_launch_options};
use crate::capture::Capture;
use crate::hub::SessionQueue;
use crate::locks::LaunchGuard;
use crate::mapper::{self, DecisionContext, MapContext, PendingInteraction};
use crate::plugin::GeneratedSession;
use crate::session::{EventBus, FILES_CHECK_MS, SessionOptions, now, remove_runtime_dir};
use crate::stream::{self, ControlIn, Signal, StreamMapper};
use crate::{trust, vendor};

/// Flags every structured launch passes (spec §1), before the session's own.
pub const STREAM_FLAGS: &[&str] = &[
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
];

/// Flags no structured launch ever passes (hard constraint 7; B2 SDK-13, SDK-56).
pub const FORBIDDEN_FLAGS: &[&str] = &[
    "--bare",
    "--dangerously-skip-permissions",
    "--allow-dangerously-skip-permissions",
    "--permission-prompts",
    "--no-session-persistence",
];

/// Dardanus's own environment addition for structured launches: a refused start writes
/// a result naming the reason (B2 SDK-76, ENV-53).
pub const STREAM_ENV: &[(&str, &str)] = &[("CLAUDE_CODE_STARTUP_FAILURE_RESULTS", "1")];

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

fn app_event(session: &SessionId, kind: EventKind, payload: Value) -> Event {
    Event::new(session.clone(), now(), kind, EventSource::App, payload)
}

fn warning(session: &SessionId, code: &str, message: &str) -> Event {
    app_event(session, EventKind::Warning, json!({ "code": code, "message": message }))
}

// ---------------------------------------------------------------------------------------
// Requests and messages
// ---------------------------------------------------------------------------------------

/// Opens a chat ([`ClaudeAdapter::open_chat`]).
#[derive(Clone, Debug)]
pub struct ChatRequest {
    /// The stored session (its first vendor conversation is the one Dardanus assigned),
    /// the profile and the project; `permission_mode`, `model` and `effort` are the chat's
    /// options for its launches.
    pub start: StartSession,
    /// The fingerprint the user trusted for the project folder, if any ([`trust`]).
    pub trusted_fingerprint: Option<String>,
    /// The conversation exists already: the first launch resumes it.
    pub resume: bool,
    /// The chat's Ultracode switch (with `start.effort`, the effort settings of its launches).
    pub ultracode: bool,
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
    pub ultracode: Option<bool>,
}

/// Where an effort or Ultracode change took effect, and what the CLI applies after it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SettingsApplied {
    pub applied: Applied,
    /// Read back with `get_settings` after a change the process took; `None` without.
    pub effective: Option<EffectiveSettings>,
}

/// The `applied` part of a `get_settings` response; everything else in it (sources,
/// `env` values) is dropped unread.
pub fn effective_settings(response: &Value) -> EffectiveSettings {
    let applied = response.get("applied").unwrap_or(&Value::Null);
    let effort = match applied.get("effort") {
        Some(Value::String(level)) => Some(level.as_str()),
        Some(Value::Object(o)) => o.get("level").and_then(Value::as_str),
        _ => None,
    }
    .filter(|l| stream::EFFORT_LEVELS.contains(l) || *l == "ultracode")
    .map(str::to_string);
    EffectiveSettings { effort, ultracode: applied.get("ultracode").and_then(Value::as_bool) }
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
        listed.push(json!({ "kind": kind, "name": name, "mediaType": media, "bytes": data.len() }));
    }
    Ok((blocks, listed))
}

// ---------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------

/// How an open card is answered.
#[derive(Clone, Debug)]
enum Route {
    /// A `can_use_tool` control request (the stdio permission host).
    Control { control_id: String, input: Value },
    /// An `Elicitation` hook held by the bridge.
    Hook,
}

#[derive(Clone, Debug)]
struct Card {
    pending: PendingInteraction,
    route: Route,
    generation: u64,
    expires_at: Option<Timestamp>,
}

/// A bounded tail of stderr (never stored raw; an excerpt explains a failed start).
#[derive(Default)]
struct Tail {
    lines: std::collections::VecDeque<String>,
}

impl Tail {
    fn push(&mut self, line: String) {
        if line.trim().is_empty() {
            return;
        }
        if self.lines.len() >= STDERR_LINES {
            self.lines.pop_front();
        }
        self.lines.push_back(stream::truncate(&line, 2000).0.to_string());
    }

    /// The last few lines, cleaned and redacted, for an error message.
    fn excerpt(&self) -> Option<String> {
        let last: Vec<&str> = self.lines.iter().rev().take(5).map(String::as_str).collect();
        if last.is_empty() {
            return None;
        }
        let text = last.into_iter().rev().collect::<Vec<_>>().join("\n");
        let text = dardanus_core::redact::redact(&stream::clean_text(&text)).into_owned();
        Some(stream::truncate(&text, 1000).0.to_string())
    }
}

/// One running CLI process.
struct Proc {
    generation: u64,
    pid: u32,
    child: Arc<PipeChild>,
    stdin: Mutex<Option<File>>,
    /// Control requests Dardanus sent, waiting for their `control_response`.
    outgoing: Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>,
    ready: watch::Sender<bool>,
    exited: watch::Receiver<bool>,
    stop_requested: AtomicBool,
    idle_exit: AtomicBool,
    /// Refused (`apiKeySource`): terminated, never ready for input.
    refused: AtomicBool,
    stderr: Arc<Mutex<Tail>>,
    runtime_files: GeneratedSession,
    files_checked_at: Mutex<Timestamp>,
    tampered: AtomicBool,
    /// The `initialize` request id (its response marks the process ready).
    initialize_id: String,
    /// Debug builds with `DARDANUS_DEV_CAPTURE=1`: the raw stream-json lines ([`crate::capture`]).
    capture: Option<Capture>,
}

struct ChatState {
    start: StartSession,
    trusted: Option<String>,
    resumable: bool,
    /// The conversation the next launch resumes (a canonical UUID).
    vendor: Option<String>,
    /// The permission mode the next launch passes (whitelisted).
    mode: String,
    /// The chat's Ultracode switch (the next launch's, and the last one sent).
    ultracode: bool,
    proc: Option<Arc<Proc>>,
    generation: u64,
    launching: bool,
    status: &'static str,
    reason: Option<String>,
    pending: HashMap<RequestId, Card>,
    turn_running: bool,
    interrupt_sent: bool,
    background: usize,
    last_total_cost: Option<f64>,
    last_activity: Timestamp,
    closed: bool,
    faulted: bool,
    /// The last failure stays the status until the next launch (a refused process may
    /// still be ending).
    hold_error: bool,
    /// The conversation started in this app run: its first result's total is its cost.
    cost_known: bool,
}

pub(crate) struct ChatShared {
    id: SessionId,
    adapter: Arc<ClaudeAdapter>,
    bus: EventBus,
    state: Mutex<ChatState>,
    mapper: Mutex<StreamMapper>,
    /// One launch or send at a time (a send may start the process first).
    launch_lock: tokio::sync::Mutex<()>,
    options: SessionOptions,
    seq: AtomicU64,
    cli_version: Mutex<String>,
    /// How often the timer woke the chat's task (tests: a past deadline must not spin).
    timer_wakeups: AtomicU64,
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

/// The status the chat reports (`statusChanged.state`, spec §2) and the stored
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
        self.bus.publish(out);
    }

    fn current(&self) -> Option<Arc<Proc>> {
        lock(&self.state).proc.clone()
    }

    /// Writes one line to the process's stdin (blocking work off the async runtime).
    async fn write(&self, proc: &Arc<Proc>, v: &Value) -> Result<(), CoreError> {
        if let Some(c) = &proc.capture {
            c.stdin(v);
        }
        let bytes = stream::line(v);
        let p = Arc::clone(proc);
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("").to_string();
        let r = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
            let mut guard = lock(&p.stdin);
            let stdin = guard.as_mut().ok_or_else(|| std::io::Error::from(std::io::ErrorKind::BrokenPipe))?;
            stdin.write_all(&bytes)?;
            stdin.flush()
        })
        .await
        .map_err(|e| CoreError::Io(e.to_string()))?;
        tracing::debug!(session = %self.id, kind, ok = r.is_ok(), "stdin line");
        lock(&self.state).last_activity = now();
        r.map_err(|e| policy("notRunning", format!("the process does not take input any more: {e}")))
    }

    /// Sends a control request and waits for its response.
    async fn control(&self, proc: &Arc<Proc>, request: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id("req");
        let (tx, rx) = oneshot::channel();
        lock(&proc.outgoing).insert(id.clone(), tx);
        if let Err(e) = self.write(proc, &stream::control_request(&id, request)).await {
            lock(&proc.outgoing).remove(&id);
            return Err(e.to_string());
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(r)) => r,
            Ok(Err(_)) => Err("the process ended".into()),
            Err(_) => {
                lock(&proc.outgoing).remove(&id);
                Err("no response".into())
            }
        }
    }

    /// Re-checks the generated runtime files (rate-limited, or at once with `force`). On a
    /// change: every open card is denied, later requests are denied at once, a
    /// `runtimeFilesChanged` warning offers Stop (ADR 0003 T2).
    async fn check_files(&self, proc: &Arc<Proc>, force: bool) -> bool {
        if proc.tampered.load(Ordering::Acquire) {
            return true;
        }
        let ts = now();
        {
            let mut at = lock(&proc.files_checked_at);
            if !force && ts.0 - at.0 < FILES_CHECK_MS {
                return false;
            }
            *at = ts;
        }
        let changed = proc.runtime_files.changed_files();
        if changed.is_empty() {
            return false;
        }
        proc.tampered.store(true, Ordering::Release);
        let names: Vec<String> = changed
            .iter()
            .map(|p| p.strip_prefix(&proc.runtime_files.runtime_dir).unwrap_or(p).display().to_string())
            .collect();
        tracing::warn!(session = %self.id, files = ?names, "generated runtime files changed; requests are denied");
        self.publish(vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "runtimeFilesChanged",
                "files": names,
                "message": "Dardanus's files for this chat were changed while it ran. Its requests are now denied; stop the chat to be safe.",
            }),
        )]);
        self.deny_all(proc, "runtimeFilesChanged", "Denied: Dardanus's files for this session changed.").await;
        true
    }

    /// Denies every open card of `proc` (a refusal, never an approval) and closes them.
    async fn deny_all(&self, proc: &Arc<Proc>, reason: &str, message: &str) {
        let cards: Vec<(RequestId, Card)> = {
            let mut st = lock(&self.state);
            let ids: Vec<RequestId> =
                st.pending.iter().filter(|(_, c)| c.generation == proc.generation).map(|(k, _)| k.clone()).collect();
            ids.into_iter().filter_map(|k| st.pending.remove(&k).map(|c| (k, c))).collect()
        };
        let mut out = Vec::new();
        for (id, card) in cards {
            self.refuse_card(proc, &card, message).await;
            out.push(app_event(&self.id, EventKind::InteractionClosed, json!({ "requestId": id, "reason": reason })));
        }
        let mut st = lock(&self.state);
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    /// The refusal of one card: a deny for a permission request, a cancel for an
    /// elicitation.
    async fn refuse_card(&self, proc: &Arc<Proc>, card: &Card, message: &str) {
        match &card.route {
            Route::Control { control_id, .. } => {
                let deny = json!({ "behavior": "deny", "message": message, "interrupt": false });
                if let Err(e) = self.write(proc, &stream::control_success(control_id, deny)).await {
                    tracing::debug!(error = %e, "denying a card failed (the process is gone)");
                }
            }
            Route::Hook => {
                let body = json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                let _ = self
                    .adapter
                    .hub()
                    .map(|h| h.answer(&card.pending.request.id, dardanus_bridge::DecisionResponse::Body(body)));
            }
        }
    }

    // -- stdout ---------------------------------------------------------------------

    async fn on_line(self: &Arc<Self>, proc: &Arc<Proc>, v: Value) {
        if let Some(c) = &proc.capture {
            c.stdout(&v);
        }
        let ts = now();
        let mapped = {
            let mut m = lock(&self.mapper);
            m.map(&v, ts)
        };
        let mut events = mapped.events;
        let mut out_after: Vec<Event> = Vec::new();
        let mut refuse: Option<(String, String)> = None;
        {
            let mut st = lock(&self.state);
            st.last_activity = ts;
            for sig in &mapped.signals {
                match sig {
                    Signal::Init { session_id, api_key_source, .. } => {
                        self.adopt_vendor(&mut st, session_id.as_deref(), &mut events, ts);
                        match api_key_source {
                            // Refused before the process counts as ready: no send slips in.
                            Some(source) if source != "none" => refuse = Some((source.clone(), "init".into())),
                            _ => {
                                proc.ready.send_replace(true);
                            }
                        }
                    }
                    Signal::Reset { session_id } => {
                        self.adopt_vendor(&mut st, session_id.as_deref(), &mut events, ts);
                    }
                    Signal::Activity => {
                        if !st.turn_running {
                            st.turn_running = true;
                        }
                    }
                    Signal::TurnEnded { failed, total_cost_usd } => {
                        let interrupted = st.interrupt_sent;
                        st.turn_running = false;
                        st.interrupt_sent = false;
                        let delta = match (total_cost_usd, st.last_total_cost) {
                            (Some(t), Some(last)) if *t >= last => Some(t - last),
                            (Some(t), None) if st.cost_known => Some(*t),
                            _ => None,
                        };
                        if let Some(t) = total_cost_usd {
                            st.last_total_cost = Some(*t);
                        }
                        for e in events.iter_mut() {
                            match e.kind {
                                EventKind::TurnCompleted => {
                                    if let Some(d) = delta {
                                        e.payload["costUsd"] = json!((d * 1_000_000.0).round() / 1_000_000.0);
                                    }
                                }
                                EventKind::TurnFailed if *failed && interrupted => {
                                    e.payload["interrupted"] = Value::Bool(true);
                                }
                                _ => {}
                            }
                        }
                    }
                    Signal::PermissionMode(m) => {
                        if LAUNCH_PERMISSION_MODES.contains(&m.as_str()) {
                            st.mode = m.clone();
                        }
                    }
                    Signal::BackgroundTasks(n) => st.background = *n,
                }
            }
            self.refresh(&mut st, &mut out_after);
        }
        events.extend(out_after);
        self.publish(events);
        if let Some((source, _)) = refuse {
            self.refuse_api_key(proc, &source).await;
            return;
        }
        if let Some(control) = mapped.control {
            self.on_control(proc, control).await;
        }
        if !proc.tampered.load(Ordering::Acquire) {
            self.check_files(proc, false).await;
        }
    }

    /// A conversation id from init or a reset: checked (a UUID), recorded for the next
    /// resume, and the event payload replaced with the checked value.
    fn adopt_vendor(&self, st: &mut ChatState, raw: Option<&str>, events: &mut [Event], ts: Timestamp) {
        let id = raw.and_then(vendor::session_id);
        for e in events.iter_mut().filter(|e| e.kind == EventKind::VendorSessionStarted) {
            match &id {
                Some(id) => e.payload["vendorSessionId"] = Value::String(id.clone()),
                None => {
                    if let Some(p) = e.payload.as_object_mut() {
                        p.remove("vendorSessionId");
                    }
                }
            }
            let assigned = id.is_some()
                && st.start.session.vendor_sessions.first().and_then(|v| vendor::session_id(&v.vendor_session_id))
                    == id;
            e.payload["assigned"] = Value::Bool(assigned);
        }
        let Some(id) = id else { return };
        if st.vendor.as_deref() != Some(id.as_str()) {
            st.vendor = Some(id.clone());
        }
        if st.start.session.current_vendor_session().and_then(|v| vendor::session_id(&v.vendor_session_id)).as_deref()
            != Some(id.as_str())
        {
            st.start.session.vendor_sessions.push(VendorSessionRef {
                vendor_session_id: id,
                transcript_path: None,
                started_at: ts,
            });
        }
        st.resumable = true;
    }

    /// `apiKeySource` is not `none`: the session is stopped at once, writing nothing (an
    /// API-key or helper login must not run a subscription chat, B2 SDK-70/71).
    async fn refuse_api_key(&self, proc: &Arc<Proc>, source: &str) {
        if proc.refused.swap(true, Ordering::AcqRel) {
            return;
        }
        tracing::warn!(session = %self.id, source, "apiKeySource is not none; stopping the chat");
        let mut out = vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "apiKeySource",
                "apiKeySource": source,
                "message": format!("Claude Code reported the API key source \"{source}\" instead of the subscription login; the chat was stopped."),
            }),
        )];
        out.push(app_event(
            &self.id,
            EventKind::TurnFailed,
            json!({ "subtype": "apiKeySource", "message": "The chat was stopped: an API key would be used instead of the subscription." }),
        ));
        {
            let mut st = lock(&self.state);
            self.set_error(&mut st, "apiKeySource", &mut out);
        }
        self.publish(out);
        proc.stop_requested.store(true, Ordering::Release);
        proc.child.terminate();
        // Wakes a send that waits for the process; it finds the refusal.
        proc.ready.send_replace(true);
    }

    async fn on_control(self: &Arc<Self>, proc: &Arc<Proc>, control: ControlIn) {
        match control {
            ControlIn::Response { request_id, result } => {
                if request_id == proc.initialize_id {
                    self.on_initialized(proc, result).await;
                    return;
                }
                if let Some(tx) = lock(&proc.outgoing).remove(&request_id) {
                    let _ = tx.send(result);
                }
            }
            ControlIn::Cancel { request_id } => {
                let mut out = Vec::new();
                let mut st = lock(&self.state);
                let id = st
                    .pending
                    .iter()
                    .find(|(_, c)| matches!(&c.route, Route::Control { control_id, .. } if *control_id == request_id))
                    .map(|(k, _)| k.clone());
                if let Some(id) = id {
                    st.pending.remove(&id);
                    out.push(app_event(
                        &self.id,
                        EventKind::InteractionClosed,
                        json!({ "requestId": id, "reason": "cancelled" }),
                    ));
                }
                self.refresh(&mut st, &mut out);
                drop(st);
                self.publish(out);
            }
            ControlIn::Request { request_id, subtype, request } => {
                if subtype == "can_use_tool" {
                    self.on_permission(proc, &request_id, &request).await;
                } else {
                    let msg = format!("Dardanus does not serve {subtype:?} requests");
                    let _ = self.write(proc, &stream::control_error(&request_id, &msg)).await;
                    self.publish(vec![app_event(
                        &self.id,
                        EventKind::Other("controlRequestRefused".into()),
                        json!({ "subtype": stream::clean_text(&subtype) }),
                    )]);
                }
            }
        }
    }

    /// `get_settings` (read-only): the effort and Ultracode the CLI applies now.
    async fn read_settings(&self, proc: &Arc<Proc>) -> Option<EffectiveSettings> {
        let id = self.next_id("req");
        if let Some(c) = &proc.capture {
            c.settings_request(&id);
        }
        let (tx, rx) = oneshot::channel();
        lock(&proc.outgoing).insert(id.clone(), tx);
        let request = stream::control_request(&id, json!({ "subtype": "get_settings" }));
        if self.write(proc, &request).await.is_err() {
            lock(&proc.outgoing).remove(&id);
            return None;
        }
        match tokio::time::timeout(self.options.chat_control_timeout, rx).await {
            Ok(Ok(Ok(response))) => Some(effective_settings(&response)),
            Ok(_) => None,
            Err(_) => {
                lock(&proc.outgoing).remove(&id);
                None
            }
        }
    }

    async fn on_initialized(self: &Arc<Self>, proc: &Arc<Proc>, result: Result<Value, String>) {
        let mut out = Vec::new();
        match &result {
            Ok(r) => {
                // `account` may carry the e-mail: only `apiKeySource` is read, nothing is kept.
                let source = r.get("account").and_then(|a| a.get("apiKeySource")).and_then(Value::as_str);
                if let Some(source) = source
                    && source != "none"
                {
                    let source = source.to_string();
                    self.refuse_api_key(proc, &source).await;
                    return;
                }
                proc.ready.send_replace(true);
                let commands = stream::commands(r.get("commands"));
                if !commands.is_empty() {
                    out.push(Event::new(
                        self.id.clone(),
                        now(),
                        EventKind::Other("commandsChanged".into()),
                        EventSource::Stream,
                        json!({ "commands": commands }),
                    ));
                }
                // The model catalog of this CLI and account (Fable, effort levels, Auto).
                let models = stream::models(r.get("models"));
                if !models.is_empty() {
                    let mut p = json!({ "models": models });
                    if let Some(state) = r.get("fast_mode_state").and_then(Value::as_str) {
                        p["fastModeState"] = Value::String(stream::clean_text(state));
                    }
                    out.push(Event::new(
                        self.id.clone(),
                        now(),
                        EventKind::Other("modelsChanged".into()),
                        EventSource::Stream,
                        p,
                    ));
                }
                // Part of the launch the user started: which effort the CLI applies (`-p`
                // init does not say). Read-only; its own task, since this one reads stdout.
                let shared = Arc::clone(self);
                let proc = Arc::clone(proc);
                tokio::spawn(async move {
                    if let Some(effective) = shared.read_settings(&proc).await {
                        shared.publish(vec![app_event(
                            &shared.id,
                            EventKind::Other("settingsReported".into()),
                            json!({ "effort": effective.effort, "ultracode": effective.ultracode }),
                        )]);
                    }
                });
            }
            Err(e) => {
                proc.ready.send_replace(true);
                tracing::debug!(session = %self.id, error = %e, "initialize was refused; continuing without it");
            }
        }
        let mut st = lock(&self.state);
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    /// A `can_use_tool` request becomes a card (spec §3); one that cannot be shown in full
    /// is denied.
    async fn on_permission(&self, proc: &Arc<Proc>, control_id: &str, req: &Value) {
        let ts = now();
        let deny = |msg: &str| {
            stream::control_success(control_id, json!({ "behavior": "deny", "message": msg, "interrupt": false }))
        };
        if self.check_files(proc, true).await || lock(&self.state).faulted {
            let _ = self.write(proc, &deny("Denied: this Dardanus session can no longer take decisions.")).await;
            return;
        }
        let tool = req.get("tool_name").and_then(Value::as_str).unwrap_or("");
        let input = req.get("input").cloned().unwrap_or_else(|| json!({}));
        let body = json!({
            "hook_event_name": "PermissionRequest",
            "tool_name": tool,
            "tool_input": input,
            "permission_suggestions": req.get("permission_suggestions").cloned().unwrap_or_else(|| json!([])),
            "mcp_server": req.get("mcp_server").cloned().unwrap_or(Value::Null),
        });
        // Unique across app runs: the store keeps cards by id.
        let request = RequestId::new(format!("card-{}", uuid::Uuid::new_v4()));
        let timeout = i64::try_from(self.options.chat_decision_timeout.as_millis()).unwrap_or(i64::MAX);
        let expires_at = Some(Timestamp(ts.0.saturating_add(timeout)));
        let version = lock(&self.cli_version).clone();
        let ctx = DecisionContext {
            map: MapContext { session: &self.id, ts, cli_version: Some(&version) },
            request: &request,
            expires_at,
            managed_rules_only: self.options.managed_rules_only,
            bypass_available: false,
            // The user picks where an "allow" rule is saved (docs/design/chat-structured.md §3).
            choose_scope: true,
        };
        let Some(mut pending) = mapper::map_decision("PermissionRequest", &body, &ctx) else {
            let _ = self.write(proc, &deny("Denied: the request could not be shown in full.")).await;
            self.publish(vec![warning(
                &self.id,
                "decisionDenied",
                "A request could not be shown in full; it was denied.",
            )]);
            return;
        };
        let flag = |a: &str, b: &str| req.get(a).or_else(|| req.get(b)).and_then(Value::as_bool).unwrap_or(false);
        let suppress_always = flag("suppressAlwaysAllowRule", "suppress_always_allow_rule");
        if suppress_always {
            pending.request.options.retain(|o| o.kind != OptionKind::AllowAlways);
        }
        if let Some(p) = pending.request.payload.as_object_mut() {
            p.insert("route".into(), json!("canUseTool"));
            p.insert("defaultToNo".into(), json!(flag("defaultToNo", "default_to_no")));
            for (key, out) in [
                ("tool_use_id", "toolUseId"),
                ("blocked_path", "blockedPath"),
                ("decision_reason", "decisionReason"),
                ("decision_reason_type", "decisionReasonType"),
                ("title", "displayTitle"),
                ("display_name", "displayName"),
                ("description", "description"),
                ("agent_id", "agentId"),
                ("parent_tool_use_id", "parentToolUseId"),
            ] {
                if let Some(v) = req.get(key).filter(|v| !v.is_null()) {
                    let v = match v {
                        Value::String(s) => Value::String(stream::clean_text(s)),
                        other => other.clone(),
                    };
                    p.insert(out.into(), v);
                }
            }
            if stream::has_hidden(&input) {
                p.insert("hiddenCharacters".into(), json!(true));
            }
            p.insert("deniedWhenUnanswered".into(), json!(true));
        }
        let opened = pending.opened_event(&MapContext { session: &self.id, ts, cli_version: Some(&version) });
        let mut out = vec![opened];
        let mut st = lock(&self.state);
        st.pending.insert(
            request,
            Card {
                pending,
                route: Route::Control { control_id: control_id.to_string(), input },
                generation: proc.generation,
                expires_at,
            },
        );
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    // -- bridge -----------------------------------------------------------------------

    async fn on_bridge(&self, proc: &Arc<Proc>, msg: BridgeMessage) {
        match msg {
            BridgeMessage::Decision { request, event, body, .. } if event == "Elicitation" => {
                let hub = self.adapter.hub().cloned();
                if self.check_files(proc, true).await || lock(&self.state).faulted {
                    if let Some(h) = hub {
                        let body =
                            json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                        let _ = h.answer(&request, dardanus_bridge::DecisionResponse::Body(body));
                    }
                    return;
                }
                let ts = now();
                let timeout = i64::try_from(self.options.decision_timeout.as_millis()).unwrap_or(i64::MAX);
                let expires_at = Some(Timestamp(ts.0.saturating_add(timeout)));
                let version = lock(&self.cli_version).clone();
                let ctx = DecisionContext {
                    map: MapContext { session: &self.id, ts, cli_version: Some(&version) },
                    request: &request,
                    expires_at,
                    managed_rules_only: self.options.managed_rules_only,
                    bypass_available: false,
                    choose_scope: false,
                };
                match mapper::map_decision("Elicitation", &body, &ctx) {
                    Some(pending) => {
                        let mut out = vec![pending.opened_event(&ctx.map)];
                        let mut st = lock(&self.state);
                        st.pending.insert(
                            request,
                            Card { pending, route: Route::Hook, generation: proc.generation, expires_at },
                        );
                        self.refresh(&mut st, &mut out);
                        drop(st);
                        self.publish(out);
                    }
                    None => {
                        if let Some(h) = hub {
                            let body =
                                json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                            let _ = h.answer(&request, dardanus_bridge::DecisionResponse::Body(body));
                        }
                    }
                }
            }
            BridgeMessage::Decision { request, .. } => {
                // No other decision hook is registered for chats; never answered here.
                if let Some(h) = self.adapter.hub() {
                    let _ = h.answer(&request, dardanus_bridge::DecisionResponse::HandBack);
                }
            }
            BridgeMessage::DecisionClosed { request, .. } => {
                let mut out = Vec::new();
                let mut st = lock(&self.state);
                if st.pending.remove(&request).is_some() {
                    out.push(app_event(
                        &self.id,
                        EventKind::InteractionClosed,
                        json!({ "requestId": request, "reason": "closed" }),
                    ));
                }
                self.refresh(&mut st, &mut out);
                drop(st);
                self.publish(out);
            }
            // The stream carries the rest; hook observations are not mapped for chats.
            _ => {}
        }
    }

    // -- timers -----------------------------------------------------------------------

    fn next_deadline(&self, proc: &Proc) -> Option<Timestamp> {
        let st = lock(&self.state);
        let mut next: Option<Timestamp> = None;
        let mut consider = |t: Timestamp| next = Some(next.map_or(t, |n| n.min(t)));
        for c in st.pending.values().filter(|c| c.generation == proc.generation) {
            if let Some(t) = c.expires_at {
                consider(t);
            }
        }
        // The idle ceiling only while nothing runs (the conditions `on_timer` closes on);
        // otherwise a past deadline would wake the loop at once, over and over (BT-02).
        if let Some(idle) = self.options.chat_idle_exit
            && !proc.idle_exit.load(Ordering::Acquire)
            && *proc.ready.borrow()
            && !st.turn_running
            && st.pending.is_empty()
            && st.background == 0
            && lock(&proc.outgoing).is_empty()
        {
            let ms = i64::try_from(idle.as_millis()).unwrap_or(i64::MAX);
            consider(Timestamp(st.last_activity.0.saturating_add(ms)));
        }
        next
    }

    async fn on_timer(&self, proc: &Arc<Proc>) {
        self.timer_wakeups.fetch_add(1, Ordering::Relaxed);
        let ts = now();
        let expired: Vec<(RequestId, Card)> = {
            let mut st = lock(&self.state);
            let ids: Vec<RequestId> = st
                .pending
                .iter()
                .filter(|(_, c)| c.generation == proc.generation && c.expires_at.is_some_and(|t| t <= ts))
                .map(|(k, _)| k.clone())
                .collect();
            ids.into_iter().filter_map(|k| st.pending.remove(&k).map(|c| (k, c))).collect()
        };
        let mut out = Vec::new();
        for (id, card) in expired {
            self.refuse_card(proc, &card, "Denied: no answer in time.").await;
            out.push(app_event(
                &self.id,
                EventKind::InteractionClosed,
                json!({ "requestId": id, "reason": "expired" }),
            ));
        }
        if let Some(idle) = self.options.chat_idle_exit {
            let close = {
                let st = lock(&self.state);
                let ms = i64::try_from(idle.as_millis()).unwrap_or(i64::MAX);
                *proc.ready.borrow()
                    && !st.turn_running
                    && st.pending.is_empty()
                    && st.background == 0
                    && lock(&proc.outgoing).is_empty()
                    && ts.0 >= st.last_activity.0.saturating_add(ms)
            };
            if close && !proc.idle_exit.swap(true, Ordering::AcqRel) {
                tracing::info!(session = %self.id, "idle ceiling: closing stdin");
                drop(lock(&proc.stdin).take());
                out.push(app_event(&self.id, EventKind::Other("idleExit".into()), json!({})));
            }
        }
        let mut st = lock(&self.state);
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    /// A handler panicked: open cards are denied, sends are refused from now on.
    async fn fault(&self, proc: &Arc<Proc>, what: &str) {
        tracing::error!(session = %self.id, what, "a chat handler panicked");
        {
            let mut st = lock(&self.state);
            if st.faulted {
                return;
            }
            st.faulted = true;
        }
        self.deny_all(proc, "internalError", "Denied: Dardanus hit an internal error.").await;
        self.publish(vec![warning(
            &self.id,
            "internalError",
            "Dardanus hit an internal error in this chat; stop it and start a new one.",
        )]);
    }
}

// ---------------------------------------------------------------------------------------
// Launch
// ---------------------------------------------------------------------------------------

/// What one stdout line became on the reader thread.
enum Line {
    Json(Value),
    Invalid,
    TooLong(usize),
}

/// Reads stdout as NDJSON with a per-line cap (blocking thread).
fn read_lines(file: File, tx: mpsc::Sender<Line>) {
    let mut reader = BufReader::with_capacity(1 << 16, file);
    let mut buf: Vec<u8> = Vec::new();
    let mut dropping = false;
    let mut dropped = 0usize;
    loop {
        let chunk = match reader.fill_buf() {
            Ok([]) | Err(_) => break,
            Ok(c) => c,
        };
        let (take, end) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        if dropping {
            dropped += take;
        } else if buf.len() + take > stream::MAX_LINE_BYTES {
            dropping = true;
            dropped = buf.len() + take;
            buf.clear();
        } else {
            buf.extend_from_slice(&chunk[..take]);
        }
        reader.consume(take);
        if end {
            let line = if dropping {
                dropping = false;
                Line::TooLong(std::mem::take(&mut dropped))
            } else {
                let text = String::from_utf8_lossy(&buf);
                let t = text.trim();
                if t.is_empty() {
                    buf.clear();
                    continue;
                }
                match serde_json::from_str::<Value>(t) {
                    Ok(v) => Line::Json(v),
                    Err(_) => Line::Invalid,
                }
            };
            buf.clear();
            if tx.blocking_send(line).is_err() {
                return;
            }
        }
    }
}

/// Keeps the last stderr lines (blocking thread); nothing is logged.
fn read_stderr(file: File, tail: Arc<Mutex<Tail>>) {
    let reader = BufReader::new(file.take(64 << 20));
    for line in reader.split(b'\n') {
        let Ok(line) = line else { break };
        lock(&tail).push(String::from_utf8_lossy(&line).trim_end().to_string());
    }
}

impl ClaudeAdapter {
    /// Opens a chat: no process yet ([`ChatSession::launch`] or the first
    /// [`ChatSession::send`] starts one).
    pub fn open_chat(self: &Arc<Self>, req: ChatRequest) -> Result<ChatSession, AdapterError> {
        let start = req.start;
        if !crate::plugin::is_safe_id(start.session.id.as_str()) {
            return Err(AdapterError::Invalid(format!("session id {:?}", start.session.id)));
        }
        if !start.profile.id.is_valid() || start.session.profile_id != start.profile.id {
            return Err(AdapterError::Invalid("the session does not belong to this profile".into()));
        }
        check_launch_options(&start)?;
        let first = start.session.vendor_sessions.first().map(|v| v.vendor_session_id.clone());
        let vendor = match start.session.current_vendor_session() {
            Some(v) => Some(
                vendor::session_id(&v.vendor_session_id)
                    .ok_or_else(|| AdapterError::Invalid("the conversation id is not a UUID".into()))?,
            ),
            None => None,
        };
        if first.is_none() {
            return Err(AdapterError::Invalid("a chat needs a conversation id assigned by Dardanus".into()));
        }
        let id = start.session.id.clone();
        let profile = start.profile.id.clone();
        let mode = start.permission_mode.clone().unwrap_or_else(|| "default".to_string());
        let shared = Arc::new(ChatShared {
            id: id.clone(),
            adapter: Arc::clone(self),
            bus: EventBus::new(id.clone()),
            state: Mutex::new(ChatState {
                start,
                trusted: req.trusted_fingerprint,
                resumable: req.resume,
                vendor,
                mode,
                proc: None,
                generation: 0,
                launching: false,
                ultracode: req.ultracode,
                status: "exited",
                reason: None,
                pending: HashMap::new(),
                turn_running: false,
                interrupt_sent: false,
                background: 0,
                last_total_cost: None,
                last_activity: now(),
                closed: false,
                faulted: false,
                hold_error: false,
                cost_known: !req.resume,
            }),
            mapper: Mutex::new(StreamMapper::new(id.clone())),
            launch_lock: tokio::sync::Mutex::new(()),
            options: self.config.session.clone(),
            seq: AtomicU64::new(0),
            cli_version: Mutex::new(String::new()),
            timer_wakeups: AtomicU64::new(0),
        });
        Ok(ChatSession { id, profile, shared })
    }
}

impl ChatShared {
    /// Starts a process if none runs (the caller holds `launch_lock`).
    async fn ensure_running(self: &Arc<Self>) -> Result<Arc<Proc>, CoreError> {
        if let Some(p) = self.current() {
            let ending = *p.exited.borrow()
                || lock(&p.stdin).is_none()
                || p.stop_requested.load(Ordering::Acquire)
                || p.child.wait(Some(Duration::ZERO)).is_some();
            if !ending {
                return Ok(p);
            }
            // Its cleanup releases the conversation lock the next launch needs.
            let mut rx = p.exited.clone();
            let _ = tokio::time::timeout(Duration::from_secs(20), async {
                while !*rx.borrow() {
                    if rx.changed().await.is_err() {
                        break;
                    }
                }
            })
            .await;
        }
        self.launch_now().await
    }

    async fn launch_now(self: &Arc<Self>) -> Result<Arc<Proc>, CoreError> {
        let (req, trusted, mode, ultracode) = {
            let mut st = lock(&self.state);
            if st.closed {
                return Err(policy("notRunning", "the chat was closed"));
            }
            st.launching = true;
            st.hold_error = false;
            let mut out = Vec::new();
            self.refresh(&mut st, &mut out);
            drop(st);
            self.publish(out);
            let st = lock(&self.state);
            let mut start = st.start.clone();
            start.permission_mode = Some(st.mode.clone());
            let resume = if st.resumable { st.vendor.clone() } else { None };
            (LaunchRequest { start, resume }, st.trusted.clone(), st.mode.clone(), st.ultracode)
        };
        let result = self.spawn(req, trusted, &mode, ultracode).await;
        let mut out = Vec::new();
        let mut st = lock(&self.state);
        st.launching = false;
        match &result {
            Ok(p) => {
                st.proc = Some(Arc::clone(p));
                st.resumable = true;
                st.turn_running = false;
                st.interrupt_sent = false;
                st.background = 0;
                st.last_activity = now();
                self.refresh(&mut st, &mut out);
            }
            Err(e) => {
                let code = e.code();
                self.set_error(&mut st, code, &mut out);
            }
        }
        drop(st);
        self.publish(out);
        result.map_err(AdapterError::into_core)
    }

    async fn spawn(
        self: &Arc<Self>,
        req: LaunchRequest,
        trusted: Option<String>,
        mode: &str,
        ultracode: bool,
    ) -> Result<Arc<Proc>, AdapterError> {
        // Dardanus's trust gate (spec §1): what the folder runs, against what the user
        // trusted. Checked on every launch, resumes included.
        let cwd_source = req.start.worktree.as_ref().map_or(&req.start.project.path, |w| &w.path).clone();
        let cwd = crate::adapter::normalize_cwd(&cwd_source)?;
        let report = tokio::task::spawn_blocking(move || trust::inspect(&cwd))
            .await
            .map_err(|e| AdapterError::Io(e.to_string()))?;
        if let Some(item) = report.blocking() {
            return Err(AdapterError::ProjectCredentialHelper(format!("{} in {}", item.name, item.source)));
        }
        if trusted.as_deref() != Some(report.fingerprint.as_str()) {
            return Err(AdapterError::TrustRequired);
        }

        let extra: Vec<(String, String)> =
            STREAM_ENV.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect();
        // Ultracode with a level of its own goes in the generated settings.
        let settings_ultracode = ultracode && req.start.effort.is_some();
        let prepared = self.adapter.prepare(&req, true, &extra, settings_ultracode).await?;
        let mut args: Vec<String> = STREAM_FLAGS.iter().map(|s| (*s).to_string()).collect();
        args.extend(prepared.session_args());
        args.extend(["--permission-mode".to_string(), mode.to_string()]);
        if let Some(model) = &req.start.model {
            args.extend(["--model".to_string(), model.clone()]);
        }
        args.extend(effort_args(req.start.effort.as_deref(), ultracode));
        if let Some(bad) = args.iter().find(|a| FORBIDDEN_FLAGS.contains(&a.as_str())) {
            return Err(AdapterError::Invalid(format!("{bad} is never passed")));
        }
        let crate::adapter::Prepared {
            hub,
            session_id,
            cwd,
            vendor_id,
            resumed,
            cli,
            guard,
            cli_hold,
            bridge_rx,
            runtime_dir,
            generated,
            child_env,
            undo,
            ..
        } = prepared;
        let config = PipeConfig::new(cli.exe.clone(), args, child_env.into_pairs(), cwd.clone());
        let child = tokio::task::spawn_blocking(move || PipeChild::spawn(&config))
            .await
            .map_err(|e| AdapterError::Io(e.to_string()))?
            .map_err(|e| AdapterError::Spawn(e.to_string()))?;
        drop(cli_hold);
        undo.disarm();
        *lock(&self.cli_version) = cli.version.to_string();

        let child = Arc::new(child);
        let pid = child.pid();
        let (stdout, stderr, stdin) = (child.take_stdout(), child.take_stderr(), child.take_stdin());
        let (exit_tx, exit_rx) = watch::channel(false);
        let (ready_tx, _ready_rx) = watch::channel(false);
        let generation = {
            let mut st = lock(&self.state);
            st.generation += 1;
            st.generation
        };
        let proc = Arc::new(Proc {
            generation,
            pid,
            child: Arc::clone(&child),
            stdin: Mutex::new(stdin),
            outgoing: Mutex::new(HashMap::new()),
            ready: ready_tx,
            exited: exit_rx,
            stop_requested: AtomicBool::new(false),
            idle_exit: AtomicBool::new(false),
            refused: AtomicBool::new(false),
            stderr: Arc::new(Mutex::new(Tail::default())),
            runtime_files: generated.clone(),
            files_checked_at: Mutex::new(now()),
            tampered: AtomicBool::new(false),
            initialize_id: self.next_id("init"),
            capture: Capture::open(&self.adapter.config.paths, &self.id),
        });
        let (line_tx, line_rx) = mpsc::channel::<Line>(1024);
        let (code_tx, code_rx) = oneshot::channel::<Option<u32>>();
        let threads = (|| -> std::io::Result<()> {
            if let Some(out) = stdout {
                std::thread::Builder::new()
                    .name(format!("chat-stdout-{pid}"))
                    .spawn(move || read_lines(out, line_tx))?;
            }
            if let Some(err) = stderr {
                let tail = Arc::clone(&proc.stderr);
                std::thread::Builder::new().name(format!("chat-stderr-{pid}")).spawn(move || read_stderr(err, tail))?;
            }
            let waiter = Arc::clone(&child);
            std::thread::Builder::new().name(format!("chat-exit-{pid}")).spawn(move || {
                let _ = code_tx.send(waiter.wait(None));
            })?;
            Ok(())
        })();
        if let Err(e) = threads {
            child.terminate();
            hub.unsubscribe(&session_id);
            remove_runtime_dir(&runtime_dir);
            return Err(AdapterError::Io(e.to_string()));
        }

        let ts = now();
        let mut initial = vec![app_event(
            &session_id,
            EventKind::ProcessStarted,
            json!({
                "pid": pid,
                "exe": cli.exe,
                "cliVersion": cli.version.to_string(),
                "transport": "streamJson",
                "vendorSessionId": vendor_id,
                "resumed": resumed,
                "cwd": cwd,
                "permissionMode": mode,
                "model": req.start.model,
                "effort": req.start.effort,
                "ultracode": ultracode,
            }),
        )];
        initial.extend(crate::adapter::runtime_warnings(&session_id, ts, &generated));
        self.publish(initial);
        tracing::info!(session = %session_id, pid, resumed, "chat process started");

        let task_shared = Arc::clone(self);
        let task_proc = Arc::clone(&proc);
        tokio::spawn(run(task_shared, task_proc, line_rx, bridge_rx, code_rx, runtime_dir, guard, exit_tx, hub));

        // The launch's protocol handshake (the SDK sends the same): its response marks the
        // process ready and lists the slash commands. `account` is read for
        // `apiKeySource` only.
        let init = stream::control_request(&proc.initialize_id, json!({ "subtype": "initialize" }));
        if let Err(e) = self.write(&proc, &init).await {
            tracing::debug!(error = %e, "initialize could not be written");
        }
        Ok(proc)
    }
}

/// Exit cleanup that runs even if the task ends early (panic outside a handler).
struct ExitGuard {
    shared: Arc<ChatShared>,
    proc: Arc<Proc>,
    runtime_dir: PathBuf,
    exited_tx: watch::Sender<bool>,
    launch: Option<LaunchGuard>,
    hub: Arc<crate::hub::BridgeHub>,
    done: bool,
}

impl Drop for ExitGuard {
    fn drop(&mut self) {
        if !self.done {
            tracing::error!(session = %self.shared.id, "the chat task ended early; cleaning up");
            {
                let mut st = lock(&self.shared.state);
                st.pending.retain(|_, c| c.generation != self.proc.generation);
                if st.proc.as_ref().is_some_and(|p| p.generation == self.proc.generation) {
                    st.proc = None;
                }
                st.turn_running = false;
            }
            self.hub.unsubscribe(&self.shared.id);
            self.proc.child.terminate();
            let removed = remove_runtime_dir(&self.runtime_dir);
            drop(self.launch.take());
            self.shared.bus.publish(vec![app_event(
                &self.shared.id,
                EventKind::ProcessExited,
                json!({ "exitCode": null, "stopRequested": false, "runtimeRemoved": removed, "internalError": true }),
            )]);
        }
        let _ = self.exited_tx.send(true);
    }
}

async fn sleep_until(deadline: Option<tokio::time::Instant>) {
    match deadline {
        Some(d) => tokio::time::sleep_until(d).await,
        None => std::future::pending::<()>().await,
    }
}

/// Runs `f`; a panic in it faults the chat instead of ending the task.
async fn contained<F: std::future::Future<Output = ()>>(shared: &ChatShared, proc: &Arc<Proc>, what: &str, f: F) {
    let mut f = Box::pin(f);
    let caught = std::future::poll_fn(|cx| {
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f.as_mut().poll(cx))) {
            Ok(std::task::Poll::Ready(())) => std::task::Poll::Ready(false),
            Ok(std::task::Poll::Pending) => std::task::Poll::Pending,
            Err(_) => std::task::Poll::Ready(true),
        }
    })
    .await;
    if caught {
        shared.fault(proc, what).await;
    }
}

#[allow(clippy::too_many_arguments)]
async fn run(
    shared: Arc<ChatShared>,
    proc: Arc<Proc>,
    mut lines: mpsc::Receiver<Line>,
    bridge: Arc<SessionQueue>,
    mut code_rx: oneshot::Receiver<Option<u32>>,
    runtime_dir: PathBuf,
    launch: LaunchGuard,
    exited_tx: watch::Sender<bool>,
    hub: Arc<crate::hub::BridgeHub>,
) {
    let mut guard = ExitGuard {
        shared: Arc::clone(&shared),
        proc: Arc::clone(&proc),
        runtime_dir: runtime_dir.clone(),
        exited_tx,
        launch: Some(launch),
        hub: Arc::clone(&hub),
        done: false,
    };
    let mut bridge_open = true;
    let mut stdout_open = true;
    let mut exit_code: Option<Option<u32>> = None;
    let mut warned_long = false;
    loop {
        let deadline = shared.next_deadline(&proc).map(|t| {
            let wait = u64::try_from((t.0 - now().0).max(0)).unwrap_or(0);
            tokio::time::Instant::now() + Duration::from_millis(wait)
        });
        tokio::select! {
            biased;
            line = lines.recv(), if stdout_open => match line {
                Some(Line::Json(v)) => contained(&shared, &proc, "stdout line", shared.on_line(&proc, v)).await,
                Some(Line::Invalid) => tracing::debug!(session = %shared.id, "a stdout line was not JSON"),
                Some(Line::TooLong(n)) => {
                    if !warned_long {
                        warned_long = true;
                        shared.publish(vec![app_event(&shared.id, EventKind::Warning, json!({
                            "code": "lineTooLong", "bytes": n,
                            "message": "Claude Code sent a message larger than 16 MiB; it was dropped.",
                        }))]);
                    }
                }
                None => stdout_open = false,
            },
            msg = bridge.recv(), if bridge_open => match msg {
                Some(m) => contained(&shared, &proc, "bridge message", shared.on_bridge(&proc, m)).await,
                None => bridge_open = false,
            },
            code = &mut code_rx, if exit_code.is_none() => {
                exit_code = Some(code.unwrap_or(None));
                // The rest of stdout, briefly: a descendant may hold the pipe open.
                let until = tokio::time::Instant::now() + DRAIN_AFTER_EXIT;
                while stdout_open {
                    match tokio::time::timeout_at(until, lines.recv()).await {
                        Ok(Some(Line::Json(v))) => contained(&shared, &proc, "stdout line", shared.on_line(&proc, v)).await,
                        Ok(Some(_)) => {}
                        Ok(None) | Err(_) => stdout_open = false,
                    }
                }
                break;
            },
            () = sleep_until(deadline), if deadline.is_some() => contained(&shared, &proc, "timer", shared.on_timer(&proc)).await,
        }
        if !stdout_open && exit_code.is_none() {
            // stdout ended first: the exit follows (bounded).
            if let Ok(code) = tokio::time::timeout(Duration::from_secs(5), &mut code_rx).await {
                exit_code = Some(code.unwrap_or(None));
            }
            break;
        }
    }
    let code = exit_code.flatten();
    let launch = guard.launch.take();
    finish(&shared, &proc, &hub, code, runtime_dir, launch).await;
    guard.done = true;
}

/// Exit cleanup, as for the pseudo-console transport: open cards close (the call is gone
/// with the process), running tool calls fail, the tokens are revoked, the job ends what
/// is left, the runtime folder goes, the locks are released, then `processExited`.
async fn finish(
    shared: &Arc<ChatShared>,
    proc: &Arc<Proc>,
    hub: &crate::hub::BridgeHub,
    exit_code: Option<u32>,
    runtime_dir: PathBuf,
    launch: Option<LaunchGuard>,
) {
    let ts = now();
    let mut out = Vec::new();
    {
        let mut st = lock(&shared.state);
        let ids: Vec<RequestId> =
            st.pending.iter().filter(|(_, c)| c.generation == proc.generation).map(|(k, _)| k.clone()).collect();
        for id in ids {
            st.pending.remove(&id);
            out.push(app_event(
                &shared.id,
                EventKind::InteractionClosed,
                json!({ "requestId": id, "reason": "sessionEnded" }),
            ));
        }
        st.turn_running = false;
        st.interrupt_sent = false;
        st.background = 0;
    }
    out.extend(lock(&shared.mapper).abandon(ts, "processExited"));
    for (_, tx) in lock(&proc.outgoing).drain() {
        let _ = tx.send(Err("the process ended".into()));
    }
    hub.unsubscribe(&shared.id);
    proc.child.terminate();
    let dir = runtime_dir.clone();
    let removed = tokio::task::spawn_blocking(move || remove_runtime_dir(&dir)).await.unwrap_or(false);
    if !removed {
        tracing::warn!(dir = %runtime_dir.display(), "the runtime folder could not be removed; the startup sweep will retry");
    }
    drop(launch);
    let stop_requested = proc.stop_requested.load(Ordering::Acquire);
    let idle_exit = proc.idle_exit.load(Ordering::Acquire);
    let clean = stop_requested || idle_exit || exit_code == Some(0);
    let mut payload = json!({
        "exitCode": exit_code,
        "stopRequested": stop_requested,
        "idleExit": idle_exit,
        "runtimeRemoved": removed,
        "pid": proc.pid,
    });
    if !clean && let Some(excerpt) = lock(&proc.stderr).excerpt() {
        payload["error"] = Value::String(excerpt);
    }
    out.push(app_event(&shared.id, EventKind::ProcessExited, payload));
    {
        let mut st = lock(&shared.state);
        if st.proc.as_ref().is_some_and(|p| p.generation == proc.generation) {
            st.proc = None;
        }
        if !st.hold_error {
            if clean {
                st.status = "exited";
                st.reason = if idle_exit { Some("idle".into()) } else { None };
                out.push(app_event(
                    &shared.id,
                    EventKind::StatusChanged,
                    json!({ "state": "exited", "reason": st.reason, "status": SessionStatus::Exited }),
                ));
            } else {
                shared.set_error(&mut st, "processExited", &mut out);
            }
        }
    }
    tracing::info!(session = %shared.id, ?exit_code, stop_requested, idle_exit, "chat process ended");
    shared.publish(out);
}

// ---------------------------------------------------------------------------------------
// The chat's API
// ---------------------------------------------------------------------------------------

impl ChatSession {
    /// Starts the process now (session start); a no-op while one runs.
    pub async fn launch(&self) -> Result<(), CoreError> {
        let _one = self.shared.launch_lock.lock().await;
        self.shared.ensure_running().await.map(|_| ())
    }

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

    /// `starting`, `idle`, `working`, `needsYou`, `error` or `exited` (spec §2).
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

    /// Waits up to `timeout` until no process runs.
    pub async fn wait_stopped(&self, timeout: Duration) -> bool {
        let Some(proc) = self.shared.current() else { return true };
        let mut rx = proc.exited.clone();
        tokio::time::timeout(timeout, async {
            while !*rx.borrow() {
                if rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await
        .is_ok()
    }

    /// One user message (spec §4 `session_send`): text and attachments as content blocks,
    /// `origin: {kind: "human"}`. Starts (resumes) the process first when none runs.
    /// `Queued` while a turn runs or a card is open: the CLI queues it.
    pub async fn send(&self, msg: ChatMessage) -> Result<SendOutcome, CoreError> {
        let (blocks, attachments) = content_blocks(&msg)?;
        let _one = self.shared.launch_lock.lock().await;
        if lock(&self.shared.state).faulted {
            return Ok(SendOutcome::Held("internalError".into()));
        }
        let proc = self.shared.ensure_running().await?;
        if !*proc.ready.borrow() {
            let mut rx = proc.ready.subscribe();
            let mut exited = proc.exited.clone();
            let _ = tokio::time::timeout(self.shared.options.chat_ready_wait, async {
                loop {
                    if *rx.borrow() || *exited.borrow() {
                        break;
                    }
                    tokio::select! {
                        r = rx.changed() => if r.is_err() { break },
                        r = exited.changed() => if r.is_err() { break },
                    }
                }
            })
            .await;
        }
        {
            let st = lock(&self.shared.state);
            if st.hold_error {
                let reason = st.reason.clone().unwrap_or_else(|| "notRunning".into());
                return Err(policy(
                    &reason,
                    "the chat's process was refused or ended before the message could be sent",
                ));
            }
        }
        if *proc.exited.borrow() {
            return Err(policy("notRunning", "the chat's process ended before the message could be sent"));
        }
        let uuid = uuid::Uuid::new_v4().to_string();
        let queued = {
            let st = lock(&self.shared.state);
            st.turn_running || !st.pending.is_empty()
        };
        // The prompt is published before the line is written, so it precedes everything
        // the CLI answers with on the timeline.
        let mut prompt = app_event(
            &self.id,
            EventKind::UserPrompt,
            json!({ "text": msg.text, "attachments": attachments, "queued": queued }),
        );
        prompt.item_id = Some(dardanus_core::ItemId::new(uuid.clone()));
        let mut out = vec![prompt];
        {
            let mut st = lock(&self.shared.state);
            st.turn_running = true;
            self.shared.refresh(&mut st, &mut out);
        }
        self.shared.publish(out);
        if let Err(e) = self.shared.write(&proc, &stream::user_message(&uuid, blocks)).await {
            let mut out = vec![app_event(
                &self.id,
                EventKind::Warning,
                json!({ "code": "inputNotSent", "itemId": uuid, "message": "The message could not be sent: the process ended." }),
            )];
            let mut st = lock(&self.shared.state);
            st.turn_running = false;
            self.shared.refresh(&mut st, &mut out);
            drop(st);
            self.shared.publish(out);
            return Err(e);
        }
        Ok(if queued { SendOutcome::Queued } else { SendOutcome::Sent })
    }

    /// The model for this chat: a control request while a process runs, otherwise (or when
    /// the CLI refuses it) from the next launch on.
    pub async fn set_model(&self, model: Option<String>) -> Result<Applied, CoreError> {
        {
            let mut st = lock(&self.shared.state);
            let mut probe = st.start.clone();
            probe.model = model.clone();
            check_launch_options(&probe).map_err(AdapterError::into_core)?;
            st.start.model = model.clone();
        }
        let applied = match (self.shared.current(), &model) {
            (Some(p), Some(m)) if *p.ready.borrow() && !*p.exited.borrow() => {
                let r = self
                    .shared
                    .control(
                        &p,
                        json!({ "subtype": "set_model", "model": m }),
                        self.shared.options.chat_control_timeout,
                    )
                    .await;
                if r.is_ok() { Applied::Now } else { Applied::NextStart }
            }
            _ => Applied::NextStart,
        };
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Other("modelChanged".into()),
            json!({ "model": model, "applied": applied.as_str() }),
        )]);
        Ok(applied)
    }

    /// The permission mode (`default`, `acceptEdits`, `plan` or `auto`): a control request
    /// while a process runs, otherwise from the next launch on. A mode the running CLI
    /// refuses (`auto` on a model without it) is not kept: the error says why.
    pub async fn set_permission_mode(&self, mode: &str) -> Result<Applied, CoreError> {
        if !LAUNCH_PERMISSION_MODES.contains(&mode) {
            return Err(invalid(format!("permission mode {mode:?} is not offered")));
        }
        let before = std::mem::replace(&mut lock(&self.shared.state).mode, mode.to_string());
        let applied = match self.shared.current() {
            Some(p) if *p.ready.borrow() && !*p.exited.borrow() => {
                let r = self
                    .shared
                    .control(
                        &p,
                        json!({ "subtype": "set_permission_mode", "mode": mode }),
                        self.shared.options.chat_control_timeout,
                    )
                    .await;
                match r {
                    Ok(_) => Applied::Now,
                    Err(e) if e == "no response" || e == "the process ended" => Applied::NextStart,
                    Err(e) => {
                        lock(&self.shared.state).mode = before;
                        let message = stream::clean_text(stream::truncate(&e, 500).0);
                        return Err(policy("modeRefused", message));
                    }
                }
            }
            _ => Applied::NextStart,
        };
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Other("permissionModeChanged".into()),
            json!({ "permissionMode": mode, "applied": applied.as_str(), "requested": true }),
        )]);
        Ok(applied)
    }

    /// The effort level (`low` … `max`, `None` for the model's default) and the Ultracode
    /// switch, always both (the CLI turns Ultracode off on an effort change that omits it):
    /// an `apply_flag_settings` control request while a process runs, then `get_settings`
    /// for what the CLI applies; otherwise, or when the process cannot take it now, from the
    /// next launch on (`--effort`). A change the running CLI refuses is not kept.
    pub async fn apply_settings(&self, effort: Option<String>, ultracode: bool) -> Result<SettingsApplied, CoreError> {
        if let Some(level) = &effort
            && !stream::EFFORT_LEVELS.contains(&level.as_str())
        {
            return Err(invalid(format!("effort level {level:?} is not offered")));
        }
        let before = {
            let mut st = lock(&self.shared.state);
            let before = (st.start.effort.clone(), st.ultracode);
            st.start.effort = effort.clone();
            st.ultracode = ultracode;
            before
        };
        let mut effective = None;
        let applied = match self.shared.current() {
            Some(p) if *p.ready.borrow() && !*p.exited.borrow() => {
                // Only these two keys: `permissions` or `env` would replace the generated
                // settings' own (cli-features.md §3.2).
                let settings = json!({
                    "effortLevel": effort,
                    "ultracode": if ultracode { Value::Bool(true) } else { Value::Null },
                });
                let r = self
                    .shared
                    .control(
                        &p,
                        json!({ "subtype": "apply_flag_settings", "settings": settings }),
                        self.shared.options.chat_control_timeout,
                    )
                    .await;
                match r {
                    Ok(_) => {
                        effective = self.shared.read_settings(&p).await;
                        Applied::Now
                    }
                    Err(e) if e == "no response" || e == "the process ended" => Applied::NextStart,
                    Err(e) => {
                        let mut st = lock(&self.shared.state);
                        (st.start.effort, st.ultracode) = before;
                        drop(st);
                        let message = stream::clean_text(stream::truncate(&e, 500).0);
                        return Err(policy("settingsRefused", message));
                    }
                }
            }
            _ => Applied::NextStart,
        };
        let mut payload = json!({ "effort": effort, "ultracode": ultracode, "applied": applied.as_str() });
        if let Some(e) = &effective {
            payload["effective"] = json!({ "effort": e.effort, "ultracode": e.ultracode });
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("effortChanged".into()), payload)]);
        Ok(SettingsApplied { applied, effective })
    }

    /// Closes the chat: the process ends through the job (no write) and the event stream
    /// ends.
    pub async fn close(&self) {
        lock(&self.shared.state).closed = true;
        let _ = SessionHandle::terminate(self).await;
        self.shared.bus.close();
    }
}

/// The control-protocol decision for the user's answer on a card (spec §3): the mapper's
/// hook decision, or a deny for `optionId: null`; an allow always carries `updatedInput`
/// (the original input unless the answer changes it).
fn structured_decision(
    pending: &PendingInteraction,
    answer: &InteractionAnswer,
    input: &Value,
) -> Result<Value, CoreError> {
    let body = if answer.is_hand_back() {
        let message = answer
            .message
            .as_deref()
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .unwrap_or("Denied by the user in Dardanus.");
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "deny", "message": message, "interrupt": false } } })
    } else {
        mapper::answer_body(pending, answer).map_err(invalid)?.ok_or_else(|| invalid("no decision"))?
    };
    let problems = mapper::check_response_body(&body);
    if !problems.is_empty() {
        return Err(policy("invalidAnswer", problems.join("; ")));
    }
    let mut decision = body["hookSpecificOutput"]["decision"].clone();
    if decision.get("behavior").and_then(Value::as_str) == Some("allow") && decision.get("updatedInput").is_none() {
        decision["updatedInput"] = input.clone();
    }
    Ok(decision)
}

#[async_trait::async_trait]
impl SessionHandle for ChatSession {
    fn session_id(&self) -> &SessionId {
        &self.id
    }

    fn profile_id(&self) -> &ProfileId {
        &self.profile
    }

    fn transport(&self) -> TransportKind {
        TransportKind::StreamJson
    }

    fn events(&self) -> EventStream {
        self.shared.bus.subscribe()
    }

    fn pty(&self) -> Option<PtyHandle> {
        None
    }

    async fn send_input(&self, input: UserInput) -> dardanus_core::Result<SendOutcome> {
        let text = match input {
            UserInput::Typed(t) | UserInput::Paste(t) => t,
        };
        self.send(ChatMessage { text, attachments: Vec::new() }).await
    }

    /// The user's answer on a card: a `control_response` for a permission, question or
    /// plan card, the hook response for an elicitation. `optionId: null` denies (spec §4).
    async fn answer(&self, id: RequestId, answer: InteractionAnswer) -> dardanus_core::Result<()> {
        let card = lock(&self.shared.state)
            .pending
            .get(&id)
            .cloned()
            .ok_or_else(|| CoreError::NotFound(format!("no open interaction {id}")))?;
        let proc = self.shared.current().filter(|p| p.generation == card.generation);
        let Some(proc) = proc else {
            return Err(CoreError::NotFound("the request is no longer open: the process ended".into()));
        };
        if self.shared.check_files(&proc, true).await {
            return Err(policy("runtimeFilesChanged", "this chat's files changed; its requests are denied"));
        }
        if lock(&self.shared.state).faulted {
            return Err(policy("internalError", "this chat hit an internal error"));
        }
        let result = match &card.route {
            Route::Control { control_id, input } => {
                let decision = structured_decision(&card.pending, &answer, input)?;
                // Claimed before the write so a second click cannot answer twice.
                if lock(&self.shared.state).pending.remove(&id).is_none() {
                    return Err(CoreError::NotFound(format!("no open interaction {id}")));
                }
                self.shared.write(&proc, &stream::control_success(control_id, decision)).await
            }
            Route::Hook => {
                let body = if answer.is_hand_back() {
                    json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } })
                } else {
                    mapper::answer_body(&card.pending, &answer)
                        .map_err(invalid)?
                        .ok_or_else(|| invalid("no decision"))?
                };
                let problems = mapper::check_response_body(&body);
                if !problems.is_empty() {
                    return Err(policy("invalidAnswer", problems.join("; ")));
                }
                if lock(&self.shared.state).pending.remove(&id).is_none() {
                    return Err(CoreError::NotFound(format!("no open interaction {id}")));
                }
                let hub = self.shared.adapter.hub().cloned().ok_or_else(|| policy("bridgeUnavailable", "no bridge"))?;
                hub.answer(&id, dardanus_bridge::DecisionResponse::Body(body))
                    .map_err(|e| CoreError::NotFound(format!("the request is no longer open: {e}")))
            }
        };
        let mut out = Vec::new();
        match &result {
            Ok(()) => out.push(app_event(
                &self.id,
                EventKind::InteractionAnswered,
                json!({ "requestId": id, "optionId": answer.option_id, "handedBack": false, "denied": answer.is_hand_back() }),
            )),
            Err(_) => out.push(app_event(&self.id, EventKind::InteractionClosed, json!({ "requestId": id, "reason": "expired" }))),
        }
        let mut st = lock(&self.shared.state);
        st.last_activity = now();
        self.shared.refresh(&mut st, &mut out);
        drop(st);
        self.shared.publish(out);
        result
    }

    /// The control-protocol interrupt, only while a turn runs, once per turn (spec §4).
    async fn interrupt(&self) -> dardanus_core::Result<()> {
        let proc = self.shared.current().ok_or_else(|| policy("notRunning", "no process runs"))?;
        {
            let mut st = lock(&self.shared.state);
            if !st.turn_running {
                return Err(policy("noTurnRunning", "nothing to interrupt"));
            }
            if st.interrupt_sent {
                return Err(policy("interruptSent", "Interrupt was already sent for this turn"));
            }
            st.interrupt_sent = true;
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("interruptSent".into()), json!({}))]);
        self.shared
            .control(&proc, json!({ "subtype": "interrupt" }), self.shared.options.chat_control_timeout)
            .await
            .map(|_| ())
            .map_err(|e| policy("interruptFailed", e))
    }

    /// The user's Stop: the interrupt while a turn runs, then stdin closes (the CLI ends
    /// and cancels its open prompts), a bounded wait, then the job.
    async fn stop(&self) -> dardanus_core::Result<()> {
        let Some(proc) = self.shared.current() else { return Ok(()) };
        if *proc.exited.borrow() {
            return Ok(());
        }
        if proc.stop_requested.swap(true, Ordering::AcqRel) {
            return Err(policy("stopSent", "Stop was already sent; end the process instead"));
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("stopRequested".into()), json!({}))]);
        let working = {
            let mut st = lock(&self.shared.state);
            let w = st.turn_running && !st.interrupt_sent;
            if w {
                st.interrupt_sent = true;
            }
            w
        };
        if working {
            let _ = self.shared.control(&proc, json!({ "subtype": "interrupt" }), Duration::from_secs(2)).await;
        }
        drop(lock(&proc.stdin).take());
        if !self.wait_stopped(self.shared.options.stop_grace).await {
            proc.child.terminate();
            let _ = self.wait_stopped(Duration::from_secs(5)).await;
        }
        Ok(())
    }

    /// Ends the process tree at once through the job; nothing is written (app exit
    /// without the user's confirmation, or "End process").
    async fn terminate(&self) -> dardanus_core::Result<()> {
        let Some(proc) = self.shared.current() else { return Ok(()) };
        proc.stop_requested.store(true, Ordering::Release);
        proc.child.terminate();
        if !self.wait_stopped(Duration::from_secs(15)).await {
            return Err(CoreError::Io("the chat process did not end".into()));
        }
        Ok(())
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
        assert!(content_blocks(&ChatMessage::default()).is_err());
        assert!(content_blocks(&ChatMessage { text: "x".repeat(MAX_TEXT_BYTES + 1), attachments: vec![] }).is_err());
        let exe = ChatAttachment {
            name: "x.exe".into(),
            media_type: "application/x-msdownload".into(),
            data_base64: "AA==".into(),
        };
        assert!(content_blocks(&ChatMessage { text: "x".into(), attachments: vec![exe] }).is_err());
    }

    #[test]
    fn hand_back_on_a_structured_card_denies_and_allows_carry_the_input() {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let ctx = DecisionContext {
            map: MapContext { session: &sid, ts: Timestamp(1), cli_version: None },
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
            choose_scope: true,
        };
        let input = json!({ "command": "ls" });
        let p = mapper::map_decision("PermissionRequest", &json!({ "tool_name": "Bash", "tool_input": input }), &ctx)
            .unwrap();
        let deny = structured_decision(&p, &InteractionAnswer::hand_back(), &input).unwrap();
        assert_eq!(deny["behavior"], "deny");
        let allow = structured_decision(
            &p,
            &InteractionAnswer {
                option_id: Some("allow-once".into()),
                form_values: None,
                message: None,
                destination: None,
            },
            &input,
        )
        .unwrap();
        assert_eq!(allow, json!({ "behavior": "allow", "updatedInput": { "command": "ls" } }));
        assert!(
            structured_decision(
                &p,
                &InteractionAnswer { option_id: Some("nope".into()), ..Default::default() },
                &input
            )
            .is_err()
        );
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
        assert_eq!(effective_settings(&r), EffectiveSettings { effort: Some("high".into()), ultracode: Some(true) });
        let r = json!({ "applied": { "effort": { "level": "xhigh" } } });
        assert_eq!(effective_settings(&r).effort.as_deref(), Some("xhigh"));
        assert_eq!(effective_settings(&json!({ "applied": { "effort": "--x" } })), EffectiveSettings::default());
        assert_eq!(effective_settings(&json!({})), EffectiveSettings::default());
    }

    #[test]
    fn flags_never_include_the_forbidden_ones() {
        for f in STREAM_FLAGS {
            assert!(!FORBIDDEN_FLAGS.contains(f));
        }
        assert!(STREAM_FLAGS.contains(&"--permission-prompt-tool"));
        let tail = Tail { lines: ["x".into(), "Authorization: Bearer abcdefabcdef".into()].into_iter().collect() };
        let e = tail.excerpt().unwrap();
        assert!(!e.contains("abcdefabcdef"), "{e}");
    }
}
