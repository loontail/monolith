//! A running Claude Code session: the real TUI in a pseudo console plus the bridge
//! (brief §4.2, §4.3, §6.5, §8.4, §9.3; B2 amendments to §4.2 and §6.5).
//!
//! One tokio task per session turns bridge messages (hooks, the relay's SessionStart and
//! statusline, decisions) and pseudo-console events (title, bell, OSC 7501, exit) into
//! normalized [`Event`]s, keeps the [`InputGate`] and the open interaction cards, and on
//! exit cleans up: open cards close, the tokens are revoked, the runtime folder goes, the
//! launch locks are released, and the job object ends whatever the CLI left running.
//!
//! The task is panic-contained: a handler that panics puts the session into a fault state
//! (decisions handed to the terminal, input-box sends refused, an `internalError`
//! warning), and a drop guard does the exit cleanup even if the task itself ends early.
//! The launch locks (the conversation, the Dardanus session id, the profile slot) are
//! released only after the last handle to the pseudo console is gone and the runtime
//! folder and bridge route are cleaned up, on the normal path and in the exit guard.
//!
//! Every PTY write comes from a user action through [`SessionHandle`]: input-box text
//! (`send_input`, through the gate), the user's own keystrokes in the terminal pane
//! (`PtyIo::write_user_bytes`), Interrupt and Stop. Nothing that arrives on the bridge
//! writes to the PTY or answers anything (hard constraints 4 and 11); decisions leave
//! only through [`SessionHandle::answer`].

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll};
use std::time::Duration;

use dardanus_bridge::BridgeMessage;
use dardanus_core::{
    BlockKind, CoreError, Event, EventKind, EventSource, EventStream, InteractionAnswer, InteractionKind, LiveChannels,
    OutputStream, ProfileId, PtyHandle, PtyIo, RequestId, SendOutcome, SessionHandle, SessionId, SessionStatus,
    Timestamp, TransportKind, UserInput,
};
use dardanus_pty::{PtyEvent, PtySession};
use futures_core::Stream;
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedReceiver;

use crate::gate::{self, GateDecision, HoldReason, InputGate, Observation, OscState};
use crate::hub::{BridgeHub, SessionQueue};
use crate::locks::LaunchGuard;
use crate::mapper::{self, DecisionContext, MapContext, PendingInteraction};
use crate::plugin::GeneratedSession;
use crate::vendor;

/// Interrupt: one lone ESC (`chat:cancel`).
pub const KEY_ESC: &[u8] = b"\x1b";
/// Stop: Ctrl+C, sent twice (the CLI exits on a second press at an idle prompt).
pub const KEY_CTRL_C: &[u8] = b"\x03";
/// Gap between the two Ctrl+C presses of one Stop click, so the TUI reads two key
/// presses instead of one two-byte chunk (verify in spike S1: presses and gap).
pub const CTRL_C_GAP: Duration = Duration::from_millis(120);
/// At most this many cursor position queries are remembered as unanswered.
pub const MAX_PENDING_CPR: u32 = 16;
/// Gap after the Esc that a Stop click sends first while a turn runs (B2 BG-09).
pub const STOP_INTERRUPT_GAP: Duration = Duration::from_millis(400);

/// Per-session behaviour the adapter configures.
#[derive(Clone, Debug)]
pub struct SessionOptions {
    /// How long the CLI has to exit after its input closed (Stop, the idle ceiling, "Stop
    /// idle chats", eviction, a restart) before the job ends it; on the pseudo-console, how
    /// long Stop waits before it reports "still running".
    pub stop_grace: Duration,
    /// Write input-box text while the session is working; the CLI queues it (brief §4.2,
    /// the default). Off: nothing is written while working and the UI keeps the draft.
    pub queue_while_working: bool,
    /// How long a sent prompt may stay unconfirmed by `UserPromptSubmit` before a warning.
    pub delivery_check: Duration,
    /// The hook hold time (cards turn read-only after it).
    pub decision_timeout: Duration,
    /// Structured sessions: how long a permission, question or plan card stays open before
    /// it is closed and the call denied (the control protocol itself never times out,
    /// B2 SDK-81).
    pub chat_decision_timeout: Duration,
    /// Structured sessions: after this long with nothing running (no turn, card, control
    /// request or background task), stdin is closed and the process ends; the next message
    /// resumes the conversation. `None` keeps the process until Stop or app exit.
    pub chat_idle_exit: Option<Duration>,
    /// Structured sessions: how long a send waits for a starting process to be ready.
    pub chat_ready_wait: Duration,
    /// Structured sessions: how long a control request (interrupt, model or mode change)
    /// waits for its response.
    pub chat_control_timeout: Duration,
    /// Structured sessions: register the plugin's `Elicitation` HTTP hook (W3-07; the
    /// default is [`crate::plugin::STRUCTURED_ELICITATION_HOOK`]). Off, a structured chat
    /// passes no `--plugin-dir` and takes MCP elicitations only as `elicitation` control
    /// requests on its own stdin (ADR "Elicitation route").
    pub chat_elicitation_hook: bool,
    /// Managed `allowManagedPermissionRulesOnly` (no rule-saving "always" options).
    pub managed_rules_only: bool,
    /// Bypass mode was enabled for this session and policy allows it.
    pub bypass_available: bool,
}

impl SessionOptions {
    /// How long to wait for a chat whose input was closed: the grace, then the job's end and
    /// the exit cleanup.
    pub fn close_wait(&self) -> Duration {
        self.stop_grace + Duration::from_secs(5)
    }
}

impl Default for SessionOptions {
    fn default() -> Self {
        SessionOptions {
            stop_grace: Duration::from_secs(8),
            queue_while_working: true,
            delivery_check: Duration::from_secs(5),
            decision_timeout: Duration::from_secs(590),
            chat_decision_timeout: Duration::from_secs(3600),
            chat_idle_exit: Some(Duration::from_secs(15 * 60)),
            chat_ready_wait: Duration::from_secs(15),
            chat_control_timeout: Duration::from_secs(10),
            chat_elicitation_hook: crate::plugin::STRUCTURED_ELICITATION_HOOK,
            managed_rules_only: false,
            bypass_available: false,
        }
    }
}

/// Milliseconds since the epoch.
pub fn now() -> Timestamp {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0);
    Timestamp(ms)
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

// ---------------------------------------------------------------------------------------
// Event fan-out
// ---------------------------------------------------------------------------------------

/// Events of these kinds that a subscriber has not read yet are bounded
/// ([`MAX_QUEUED_OBSERVATIONS`]); lifecycle, status, interaction, conversation and warning
/// events are always kept.
fn is_observation(kind: &EventKind) -> bool {
    !matches!(
        kind,
        EventKind::ProcessStarted
            | EventKind::ProcessExited
            | EventKind::StatusChanged
            | EventKind::InteractionOpened
            | EventKind::InteractionAnswered
            | EventKind::InteractionClosed
            | EventKind::VendorSessionStarted
            | EventKind::VendorSessionEnded
            | EventKind::UserPrompt
            | EventKind::TurnCompleted
            | EventKind::TurnFailed
            | EventKind::Warning
    )
}

/// Unread observation events one subscriber may have queued before new ones are dropped
/// (counted, then reported as one `eventsDropped` warning).
pub const MAX_QUEUED_OBSERVATIONS: usize = 20_000;

/// One subscriber's queue.
struct EventQueue {
    session: SessionId,
    capacity: usize,
    inner: Mutex<QueueState>,
}

#[derive(Default)]
struct QueueState {
    items: VecDeque<Event>,
    observations: usize,
    dropped: u64,
    closed: bool,
    /// The stream was dropped: nothing reads this queue any more.
    gone: bool,
    waker: Option<std::task::Waker>,
}

impl EventQueue {
    fn new(session: SessionId, capacity: usize) -> Arc<EventQueue> {
        Arc::new(EventQueue { session, capacity, inner: Mutex::new(QueueState::default()) })
    }

    /// Queues `e`; false when nobody reads the queue any more.
    fn push(&self, e: Event) -> bool {
        let mut q = lock(&self.inner);
        if q.gone {
            return false;
        }
        if is_observation(&e.kind) {
            if q.observations >= self.capacity {
                q.dropped += 1;
                return true;
            }
            q.observations += 1;
        }
        q.items.push_back(e);
        if let Some(w) = q.waker.take() {
            w.wake();
        }
        true
    }

    fn close(&self) {
        let mut q = lock(&self.inner);
        q.closed = true;
        if let Some(w) = q.waker.take() {
            w.wake();
        }
    }
}

struct QueueStream(Arc<EventQueue>);

impl Stream for QueueStream {
    type Item = Event;
    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Event>> {
        let queue = &self.0;
        let mut q = lock(&queue.inner);
        // Report drops once the reader has caught up a little.
        if q.dropped > 0 && q.observations <= queue.capacity / 2 {
            let count = std::mem::take(&mut q.dropped);
            return Poll::Ready(Some(app_event(
                &queue.session,
                EventKind::Warning,
                json!({
                    "code": "eventsDropped",
                    "count": count,
                    "message": "Some session events were dropped because they arrived faster than they could be stored.",
                }),
            )));
        }
        if let Some(e) = q.items.pop_front() {
            if is_observation(&e.kind) {
                q.observations -= 1;
            }
            return Poll::Ready(Some(e));
        }
        if q.closed {
            return Poll::Ready(None);
        }
        q.waker = Some(cx.waker().clone());
        Poll::Pending
    }
}

impl Drop for QueueStream {
    fn drop(&mut self) {
        lock(&self.0.inner).gone = true;
    }
}

/// Fan-out with bounded subscriber queues (review finding 10): every subscriber gets every
/// lifecycle, status, interaction and warning event published after it subscribed, and
/// observation events up to [`MAX_QUEUED_OBSERVATIONS`] unread ones. Events published
/// before the first subscription are kept for it (same bounds).
pub(crate) struct EventBus {
    session: SessionId,
    capacity: usize,
    inner: Mutex<BusInner>,
}

struct BusInner {
    subscribers: Vec<Arc<EventQueue>>,
    backlog: Option<Arc<EventQueue>>,
    closed: bool,
}

impl EventBus {
    pub(crate) fn new(session: SessionId) -> EventBus {
        EventBus::with_capacity(session, MAX_QUEUED_OBSERVATIONS)
    }

    fn with_capacity(session: SessionId, capacity: usize) -> EventBus {
        let backlog = Some(EventQueue::new(session.clone(), capacity));
        EventBus { session, capacity, inner: Mutex::new(BusInner { subscribers: Vec::new(), backlog, closed: false }) }
    }

    pub(crate) fn publish(&self, events: Vec<Event>) {
        if events.is_empty() {
            return;
        }
        let mut b = lock(&self.inner);
        if let Some(backlog) = &b.backlog {
            for e in events {
                backlog.push(e);
            }
            return;
        }
        for e in events {
            b.subscribers.retain(|s| s.push(e.clone()));
        }
    }

    pub(crate) fn subscribe(&self) -> EventStream {
        let mut b = lock(&self.inner);
        let queue = b.backlog.take().unwrap_or_else(|| EventQueue::new(self.session.clone(), self.capacity));
        if b.closed {
            queue.close();
        } else {
            b.subscribers.push(Arc::clone(&queue));
        }
        Box::pin(QueueStream(queue))
    }

    /// Ends every subscription (after the queued events).
    pub(crate) fn close(&self) {
        let mut b = lock(&self.inner);
        b.closed = true;
        for s in b.subscribers.drain(..) {
            s.close();
        }
        if let Some(backlog) = &b.backlog {
            backlog.close();
        }
    }
}

struct RecvStream<T>(UnboundedReceiver<T>);

impl<T> Stream for RecvStream<T> {
    type Item = T;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<T>> {
        self.0.poll_recv(cx)
    }
}

// ---------------------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct PendingSend {
    expected: String,
    sent_at: Timestamp,
    warned: bool,
}

struct Inner {
    gate: InputGate,
    status: SessionStatus,
    pending: HashMap<RequestId, PendingInteraction>,
    sends: VecDeque<PendingSend>,
    interrupt_sent: bool,
    stop_requested: bool,
    exited: bool,
    vendor_session: Option<String>,
    live: LiveChannels,
    bridge_silent_warned: bool,
    started_at: Timestamp,
    /// Dardanus's generated runtime files changed while the session ran (ADR 0003 T2):
    /// decisions go to the terminal from then on.
    tampered: bool,
    files_checked_at: Timestamp,
    /// A handler panicked: decisions go to the terminal, input-box sends are refused.
    faulted: bool,
    /// Bridge observations the hub dropped and no warning reported yet.
    dropped_unreported: u64,
    drop_warned_at: Option<Timestamp>,
}

/// The pseudo console; its drop closes the console and the job object. Writes hold a
/// clone for the length of one write; the exit cleanup waits for the last one.
pub(crate) struct PtyHolder {
    pub(crate) pty: PtySession,
}

/// Drops the PTY once no write holds it any more (at most about a second of waiting), so
/// the job object is closed before the launch locks go.
async fn drop_pty(holder: Option<Arc<PtyHolder>>) {
    let mut holder = holder;
    for _ in 0..100 {
        match holder.take().map(Arc::try_unwrap) {
            None => return,
            Some(Ok(last)) => {
                drop(last);
                return;
            }
            Some(Err(shared)) => {
                holder = Some(shared);
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }
    }
    tracing::warn!("a write still holds the pseudo console; it closes when the write returns");
}

pub(crate) struct Shared {
    pub(crate) id: SessionId,
    pub(crate) profile: ProfileId,
    hub: Arc<BridgeHub>,
    pty: Mutex<Option<Arc<PtyHolder>>>,
    inner: Mutex<Inner>,
    bus: EventBus,
    output: Mutex<Option<UnboundedReceiver<Vec<u8>>>>,
    exited: tokio::sync::watch::Receiver<bool>,
    options: SessionOptions,
    cli_version: String,
    /// The profile's CLI config folder (where its transcripts must live).
    account_dir: Option<PathBuf>,
    /// The conversation this launch started or resumed (`--session-id` / `--resume`).
    launched_vendor: Option<String>,
    /// Cursor position queries the CLI sent that the emulator has not answered yet.
    cpr_pending: Arc<AtomicU32>,
    /// One input-box send at a time: the text, the re-check and Enter of two sends never
    /// interleave.
    send_lock: tokio::sync::Mutex<()>,
    /// The generated runtime folder, to notice changes ([`GeneratedSession::changed_files`]).
    runtime_files: Option<GeneratedSession>,
}

/// How often bridge traffic re-checks the generated runtime files (ADR 0003 T2).
pub const FILES_CHECK_MS: i64 = 2_000;
/// At most one `bridgeDropped` warning this often.
pub const DROP_WARNING_MS: i64 = 5_000;

/// Everything the adapter hands over once the process runs.
pub(crate) struct Launched {
    pub id: SessionId,
    pub profile: ProfileId,
    pub hub: Arc<BridgeHub>,
    pub pty: PtySession,
    pub bridge_rx: Arc<SessionQueue>,
    pub pty_rx: UnboundedReceiver<PtyEvent>,
    pub output_rx: UnboundedReceiver<Vec<u8>>,
    pub runtime_dir: PathBuf,
    pub guard: LaunchGuard,
    pub options: SessionOptions,
    pub cli_version: String,
    pub vendor_session: Option<String>,
    /// The profile's CLI config folder (`CLAUDE_CONFIG_DIR`, or `~\.claude` for the default
    /// login): reported transcript paths must lie in its `projects\` folder.
    pub account_dir: Option<PathBuf>,
    /// Cursor position queries in the output not answered yet (the output sink counts).
    pub cpr_pending: Arc<AtomicU32>,
    /// The generated runtime folder (its files are re-checked on bridge traffic).
    pub runtime_files: Option<GeneratedSession>,
    /// Published before anything else (ProcessStarted, a ConPTY fallback warning).
    pub initial_events: Vec<Event>,
    pub started_at: Timestamp,
}

/// A running Claude Code session (PTY transport).
pub struct ClaudeSession {
    id: SessionId,
    profile: ProfileId,
    shared: Arc<Shared>,
}

impl std::fmt::Debug for ClaudeSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClaudeSession").field("id", &self.id).field("profile", &self.profile).finish()
    }
}

fn app_event(session: &SessionId, kind: EventKind, payload: Value) -> Event {
    Event::new(session.clone(), now(), kind, EventSource::App, payload)
}

fn warning(session: &SessionId, code: &str, message: &str) -> Event {
    app_event(session, EventKind::Warning, json!({ "code": code, "message": message }))
}

impl ClaudeSession {
    /// Starts the session task (call inside a tokio runtime).
    pub(crate) fn start(l: Launched) -> ClaudeSession {
        let (exited_tx, exited_rx) = tokio::sync::watch::channel(false);
        let mut gate = InputGate::new();
        gate.observe(Observation::ProcessStarted, l.started_at);
        let shared = Arc::new(Shared {
            id: l.id.clone(),
            profile: l.profile.clone(),
            hub: l.hub,
            pty: Mutex::new(Some(Arc::new(PtyHolder { pty: l.pty }))),
            inner: Mutex::new(Inner {
                gate,
                status: SessionStatus::Starting,
                pending: HashMap::new(),
                sends: VecDeque::new(),
                interrupt_sent: false,
                stop_requested: false,
                exited: false,
                vendor_session: l.vendor_session.clone(),
                live: LiveChannels::default(),
                bridge_silent_warned: false,
                started_at: l.started_at,
                tampered: false,
                files_checked_at: l.started_at,
                faulted: false,
                dropped_unreported: 0,
                drop_warned_at: None,
            }),
            bus: EventBus::new(l.id.clone()),
            output: Mutex::new(Some(l.output_rx)),
            exited: exited_rx,
            options: l.options,
            cli_version: l.cli_version,
            account_dir: l.account_dir,
            launched_vendor: l.vendor_session,
            cpr_pending: l.cpr_pending,
            send_lock: tokio::sync::Mutex::new(()),
            runtime_files: l.runtime_files,
        });
        shared.bus.publish(l.initial_events);
        let task_shared = Arc::clone(&shared);
        tokio::spawn(run(task_shared, l.bridge_rx, l.pty_rx, l.runtime_dir, l.guard, exited_tx));
        ClaudeSession { id: l.id, profile: l.profile, shared }
    }

    /// Whether the CLI process has exited (and cleanup is done).
    pub fn has_exited(&self) -> bool {
        *self.shared.exited.borrow()
    }

    /// Waits up to `timeout` for the exit; true if it happened.
    pub async fn wait_exited(&self, timeout: Duration) -> bool {
        wait_exited(&self.shared, timeout).await
    }

    /// The current status (also published as `StatusChanged` events).
    pub fn status(&self) -> SessionStatus {
        lock(&self.shared.inner).status
    }

    /// Which side channels have delivered something so far.
    pub fn live_channels(&self) -> LiveChannels {
        lock(&self.shared.inner).live.clone()
    }

    /// The open interaction cards.
    pub fn open_interactions(&self) -> Vec<dardanus_core::InteractionRequest> {
        lock(&self.shared.inner).pending.values().map(|p| p.request.clone()).collect()
    }

    /// The gate's answer right now (diagnostics and the UI's send button state).
    pub fn gate_decision(&self) -> GateDecision {
        lock(&self.shared.inner).gate.decide(now())
    }
}

async fn wait_exited(shared: &Shared, timeout: Duration) -> bool {
    let mut rx = shared.exited.clone();
    if *rx.borrow() {
        return true;
    }
    tokio::time::timeout(timeout, async {
        while rx.changed().await.is_ok() {
            if *rx.borrow() {
                return true;
            }
        }
        *rx.borrow()
    })
    .await
    .unwrap_or(false)
}

impl Shared {
    fn pty(&self) -> Result<Arc<PtyHolder>, CoreError> {
        lock(&self.pty).clone().ok_or_else(|| CoreError::Policy("notRunning: the session has ended".into()))
    }

    /// Re-checks Dardanus's generated runtime files (rate-limited, or at once with
    /// `force`). On a change: no more decisions from this session (open cards are handed
    /// to the terminal), and a `runtimeFilesChanged` warning that offers Stop. Nothing is
    /// written to the PTY (ADR 0003 T2).
    fn check_runtime_files(&self, force: bool) {
        let Some(files) = &self.runtime_files else { return };
        let ts = now();
        {
            let mut inner = lock(&self.inner);
            if inner.tampered || inner.exited || (!force && ts.0 - inner.files_checked_at.0 < FILES_CHECK_MS) {
                return;
            }
            inner.files_checked_at = ts;
        }
        let changed = files.changed_files();
        if changed.is_empty() {
            return;
        }
        let names: Vec<String> =
            changed.iter().map(|p| p.strip_prefix(&files.runtime_dir).unwrap_or(p).display().to_string()).collect();
        tracing::warn!(session = %self.id, files = ?names, "generated runtime files changed; decisions go to the terminal");
        let mut out = vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "runtimeFilesChanged",
                "files": names,
                "message": "Dardanus's files for this session were changed while it ran. Its requests are now answered in the terminal only; stop the session to be safe.",
            }),
        )];
        let mut inner = lock(&self.inner);
        inner.tampered = true;
        self.hand_back_all(&mut inner, "runtimeFilesChanged", &mut out);
        if let Some(e) = self.refresh_status(&mut inner, ts) {
            out.push(e);
        }
        drop(inner);
        self.bus.publish(out);
    }

    /// Hands every open card back to the terminal (the TUI's own dialog answers).
    fn hand_back_all(&self, inner: &mut Inner, reason: &str, out: &mut Vec<Event>) {
        let ts = now();
        let open: Vec<RequestId> = inner.pending.drain().map(|(k, _)| k).collect();
        for request in open {
            let _ = self.hub.answer(&request, dardanus_bridge::DecisionResponse::HandBack);
            inner.gate.observe(Observation::DecisionClosed { request: request.clone(), decided: false }, ts);
            out.push(app_event(
                &self.id,
                EventKind::InteractionClosed,
                json!({ "requestId": request, "reason": reason }),
            ));
        }
    }

    /// A handler panicked: the state may be inconsistent, so the session stops taking
    /// decisions and input-box text (review finding 12). The CLI keeps running; the user
    /// can still type in the terminal and stop the session.
    fn fault(&self, what: &str) {
        tracing::error!(session = %self.id, what, "a session handler panicked");
        let mut out = Vec::new();
        {
            let mut inner = lock(&self.inner);
            if inner.faulted {
                return;
            }
            inner.faulted = true;
            self.hand_back_all(&mut inner, "internalError", &mut out);
        }
        out.push(warning(
            &self.id,
            "internalError",
            "Dardanus hit an internal error in this session; answer prompts in the terminal and stop the session.",
        ));
        self.bus.publish(out);
    }

    /// Reports bridge observations the hub dropped (at most one warning per
    /// [`DROP_WARNING_MS`]).
    fn report_drops(&self, queue: &SessionQueue) {
        let n = queue.take_dropped();
        let ts = now();
        let mut inner = lock(&self.inner);
        inner.dropped_unreported += n;
        if inner.dropped_unreported == 0 || inner.drop_warned_at.is_some_and(|t| ts.0 - t.0 < DROP_WARNING_MS) {
            return;
        }
        let count = std::mem::take(&mut inner.dropped_unreported);
        inner.drop_warned_at = Some(ts);
        drop(inner);
        self.bus.publish(vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "bridgeDropped",
                "count": count,
                "message": "Some bridge messages of this session were dropped under load; the terminal shows everything.",
            }),
        )]);
    }

    fn ctx_ts(&self) -> Timestamp {
        now()
    }

    /// The status the gate and the open cards imply.
    fn derive_status(inner: &Inner, now: Timestamp) -> SessionStatus {
        if inner.exited {
            return inner.status;
        }
        if let Some(p) = inner.pending.values().next() {
            return SessionStatus::Blocked(match p.request.kind {
                InteractionKind::Permission => BlockKind::Permission,
                InteractionKind::Question | InteractionKind::PlanApproval | InteractionKind::Elicitation => {
                    BlockKind::Question
                }
                InteractionKind::Auth => BlockKind::Auth,
                InteractionKind::Other(_) => BlockKind::Other,
            });
        }
        match inner.gate.decide(now) {
            GateDecision::Send => SessionStatus::Idle,
            GateDecision::Queue => SessionStatus::Working,
            GateDecision::Hold(reason) => match reason {
                HoldReason::NotRunning => SessionStatus::Exited,
                HoldReason::NotStarted | HoldReason::BridgeSilent => SessionStatus::Starting,
                HoldReason::DecisionOpen => SessionStatus::Blocked(BlockKind::Permission),
                HoldReason::AnsweredInTerminal | HoldReason::Dialog(_) | HoldReason::Notification(_) => {
                    SessionStatus::Blocked(BlockKind::Dialog)
                }
                HoldReason::TerminalBlocked(kind) => SessionStatus::Blocked(match kind.as_deref() {
                    Some("permission") => BlockKind::Permission,
                    Some("question") => BlockKind::Question,
                    Some("auth") => BlockKind::Auth,
                    _ => BlockKind::Dialog,
                }),
                HoldReason::UsageLimit => SessionStatus::Blocked(BlockKind::Other),
                HoldReason::CustomKeybindings
                | HoldReason::VimMode(_)
                | HoldReason::TerminalInput
                | HoldReason::NoTurnRunning => {
                    if inner.gate.is_turn_running() {
                        SessionStatus::Working
                    } else {
                        SessionStatus::Idle
                    }
                }
            },
        }
    }

    /// Re-derives the status; returns a `StatusChanged` event when it changed.
    fn refresh_status(&self, inner: &mut Inner, now: Timestamp) -> Option<Event> {
        let status = Self::derive_status(inner, now);
        if status == inner.status {
            return None;
        }
        inner.status = status;
        Some(app_event(&self.id, EventKind::StatusChanged, json!({ "status": status })))
    }

    fn map_ctx(&self, ts: Timestamp) -> MapContext<'_> {
        MapContext { session: &self.id, ts, cli_version: Some(self.cli_version.as_str()) }
    }

    /// Checks a main-session SessionStart's `session_id` and `transcript_path` (review
    /// finding: whatever holds the bridge token can forge one; Resume later runs what is
    /// stored): the id must be a UUID, the path `<config>\projects\<folder>\<id>.jsonl` of
    /// this profile.
    fn check_vendor_session(&self, body: &Value) -> CheckedVendorSession {
        let raw_id = body.get("session_id").and_then(Value::as_str);
        let raw_path = body.get("transcript_path").and_then(Value::as_str).filter(|p| !p.is_empty());
        let id = raw_id.and_then(vendor::session_id);
        let transcript = match (&id, raw_path, &self.account_dir) {
            (Some(id), Some(p), Some(dir)) => vendor::transcript_path(p, dir, id),
            _ => None,
        };
        let rejected = (raw_id.is_some() && id.is_none()) || (raw_path.is_some() && transcript.is_none());
        let assigned = id.is_some() && id == self.launched_vendor.as_deref().and_then(vendor::session_id);
        CheckedVendorSession { id, transcript, assigned, rejected }
    }

    // -- bridge -----------------------------------------------------------------------

    fn on_bridge(&self, msg: BridgeMessage) {
        let ts = self.ctx_ts();
        let mut out = Vec::new();
        {
            let mut inner = lock(&self.inner);
            match msg {
                BridgeMessage::Hook { event, body, .. } => {
                    inner.live.hooks = true;
                    self.observe_hook(&mut inner, &event, &body, ts, &mut out);
                    out.extend(mapper::map_hook(&event, &body, &self.map_ctx(ts)));
                }
                BridgeMessage::Relay { kind, body, .. } => match kind.as_str() {
                    "SessionStart" => {
                        inner.live.hooks = true;
                        let agent_id = body.get("agent_id").and_then(Value::as_str).map(str::to_string);
                        let mut events = mapper::map_hook("SessionStart", &body, &self.map_ctx(ts));
                        if agent_id.is_none() {
                            let checked = self.check_vendor_session(&body);
                            for e in &mut events {
                                checked.apply(&mut e.payload);
                            }
                            if let Some(id) = &checked.id {
                                inner.vendor_session = Some(id.clone());
                            }
                            if checked.rejected {
                                out.push(warning(
                                    &self.id,
                                    "vendorSessionRejected",
                                    "A session start reported a conversation id or transcript path outside this profile; it was ignored.",
                                ));
                            }
                        }
                        inner.gate.observe(Observation::SessionStart { agent_id }, ts);
                        out.extend(events);
                    }
                    "statusline" => {
                        inner.live.statusline = true;
                        let update = mapper::map_statusline(&body, &self.map_ctx(ts), &self.profile);
                        inner.gate.observe(Observation::VimMode(update.vim_mode.clone()), ts);
                        out.extend(update.events);
                    }
                    other => out.push(Event::new(
                        self.id.clone(),
                        ts,
                        EventKind::Other(format!("relay:{other}")),
                        EventSource::Hook,
                        json!({}),
                    )),
                },
                BridgeMessage::Decision { request, .. } if inner.tampered || inner.faulted => {
                    // No decisions from a session whose files changed or that faulted.
                    if let Err(e) = self.hub.answer(&request, dardanus_bridge::DecisionResponse::HandBack) {
                        tracing::debug!(error = %e, "hand-back failed");
                    }
                    out.push(warning(&self.id, "decisionInTerminal", "Answer this request in the terminal."));
                }
                BridgeMessage::Decision { request, event, body, .. } => {
                    inner.live.hooks = true;
                    let expires_at = Timestamp(
                        ts.0.saturating_add(i64::try_from(self.options.decision_timeout.as_millis()).unwrap_or(0)),
                    );
                    let ctx = DecisionContext {
                        map: self.map_ctx(ts),
                        request: &request,
                        expires_at: Some(expires_at),
                        managed_rules_only: self.options.managed_rules_only,
                        bypass_available: self.options.bypass_available,
                        choose_scope: false,
                        question_free_text: false,
                    };
                    match mapper::map_decision(&event, &body, &ctx) {
                        Some(pending) => {
                            out.push(pending.opened_event(&self.map_ctx(ts)));
                            inner.gate.observe(Observation::DecisionOpened(request.clone()), ts);
                            inner.pending.insert(request, pending);
                        }
                        None => {
                            // The card cannot be shown in full: no decision from Dardanus,
                            // the TUI's own dialog answers (brief §8.4).
                            if let Err(e) = self.hub.answer(&request, dardanus_bridge::DecisionResponse::HandBack) {
                                tracing::debug!(error = %e, "hand-back of an unshowable decision failed");
                            }
                            out.push(warning(
                                &self.id,
                                "decisionInTerminal",
                                "A request could not be shown in full; answer it in the terminal.",
                            ));
                        }
                    }
                }
                BridgeMessage::DecisionClosed { request, .. } => {
                    if inner.pending.remove(&request).is_some() {
                        inner
                            .gate
                            .observe(Observation::DecisionClosed { request: request.clone(), decided: false }, ts);
                        out.push(Event::new(
                            self.id.clone(),
                            ts,
                            EventKind::InteractionClosed,
                            EventSource::Hook,
                            json!({ "requestId": request, "reason": "closed" }),
                        ));
                    }
                }
                BridgeMessage::ModBatch { body, .. } => {
                    inner.live.mod_events = true;
                    let summary = mod_summary(&body);
                    // The mod's turn.complete / session.stop end a turn for Interrupt (Esc
                    // fires no hook); as bridge data they release no hold.
                    let ends_turn = summary["names"]
                        .as_array()
                        .is_some_and(|n| n.iter().any(|v| v == "turn.complete" || v == "session.stop"));
                    if ends_turn && inner.gate.is_turn_running() {
                        inner.gate.observe(Observation::TurnEnded, ts);
                        inner.interrupt_sent = false;
                    }
                    out.push(Event::new(
                        self.id.clone(),
                        ts,
                        EventKind::Other("modBatch".into()),
                        EventSource::Mod,
                        summary,
                    ));
                }
                BridgeMessage::Otlp { .. } => {
                    // OTEL export is not enabled for sessions yet (brief A.6 needs the
                    // managed-policy check first); nothing is kept.
                    inner.live.otel = true;
                }
                BridgeMessage::Rejected { .. } | BridgeMessage::Dropped { .. } => {}
            }
            if let Some(e) = self.refresh_status(&mut inner, ts) {
                out.push(e);
            }
        }
        self.bus.publish(out);
    }

    /// Gate observations and the delivery check for one hook. Only main-agent turn events
    /// count (`gate::hook_observation`); tool events are not gate evidence.
    fn observe_hook(&self, inner: &mut Inner, event: &str, body: &Value, ts: Timestamp, out: &mut Vec<Event>) {
        if let Some(obs) = gate::hook_observation(event, body) {
            let turn_edge = matches!(
                obs,
                Observation::TurnStarted | Observation::TurnCompleted | Observation::TurnFailed { main: true, .. }
            );
            let started = obs == Observation::TurnStarted;
            inner.gate.observe(obs, ts);
            if turn_edge {
                inner.interrupt_sent = false;
            }
            if started {
                let prompt = body.get("prompt").and_then(Value::as_str).unwrap_or("");
                if let Some(i) = inner.sends.iter().position(|s| gate::prompt_matches(&s.expected, prompt)) {
                    inner.sends.remove(i);
                    out.push(app_event(&self.id, EventKind::Other("inputDelivered".into()), json!({})));
                }
            }
        }
        // `SessionEnd` (`/clear`, `/resume` and friends) is followed by a new SessionStart
        // (brief A.9); nothing to observe.
    }

    // -- pseudo console ---------------------------------------------------------------

    fn on_pty(&self, ev: PtyEvent) {
        let ts = self.ctx_ts();
        let mut out = Vec::new();
        {
            let mut inner = lock(&self.inner);
            match ev {
                PtyEvent::Title(title) => out.push(Event::new(
                    self.id.clone(),
                    ts,
                    EventKind::Other("terminalTitle".into()),
                    EventSource::Pty,
                    json!({ "title": title }),
                )),
                PtyEvent::Bell => out.push(Event::new(
                    self.id.clone(),
                    ts,
                    EventKind::Other("bell".into()),
                    EventSource::Pty,
                    json!({}),
                )),
                PtyEvent::Status(report) => {
                    if let Some(state) = OscState::from_report(&report) {
                        inner.live.osc7501 = true;
                        let (name, kind) = match &state {
                            Some(OscState::Idle) => ("idle", None),
                            Some(OscState::Working) => ("working", None),
                            Some(OscState::Done) => ("done", None),
                            Some(OscState::Blocked(k)) => ("blocked", k.clone()),
                            Some(OscState::Error) => ("error", None),
                            None => ("clear", None),
                        };
                        // No hook fires on Esc: OSC 7501 idle/done ends a running turn
                        // (brief A.2; B2 CLN-80); the gate handles it.
                        let ends_turn =
                            matches!(state, Some(OscState::Idle | OscState::Done)) && inner.gate.is_turn_running();
                        inner.gate.observe(Observation::Osc(state), ts);
                        if ends_turn {
                            inner.interrupt_sent = false;
                        }
                        out.push(Event::new(
                            self.id.clone(),
                            ts,
                            EventKind::Other("terminalStatus".into()),
                            EventSource::Osc,
                            json!({ "state": name, "kind": kind }),
                        ));
                    }
                }
                PtyEvent::StatusProbe | PtyEvent::Output(_) | PtyEvent::Exited(_) => {}
            }
            if let Some(e) = self.refresh_status(&mut inner, ts) {
                out.push(e);
            }
        }
        self.bus.publish(out);
    }

    // -- timers (UI warnings only; nothing is written) ------------------------------

    /// The next moment something time-based must be re-evaluated.
    fn next_deadline(&self) -> Option<Timestamp> {
        let inner = lock(&self.inner);
        let mut next: Option<Timestamp> = None;
        let mut consider = |t: Timestamp| next = Some(next.map_or(t, |n| n.min(t)));
        if !inner.bridge_silent_warned && !inner.exited {
            consider(Timestamp(inner.started_at.0 + gate::SILENT_BRIDGE_MS + 1));
        }
        let wait = i64::try_from(self.options.delivery_check.as_millis()).unwrap_or(5_000);
        for s in inner.sends.iter().filter(|s| !s.warned) {
            consider(Timestamp(s.sent_at.0 + wait));
        }
        next
    }

    fn on_timer(&self) {
        let ts = self.ctx_ts();
        let mut out = Vec::new();
        {
            let mut inner = lock(&self.inner);
            // One check, SILENT_BRIDGE_MS after the spawn (brief A.10).
            if !inner.bridge_silent_warned && ts.0 > inner.started_at.0 + gate::SILENT_BRIDGE_MS {
                inner.bridge_silent_warned = true;
                if inner.gate.bridge_silent(ts) {
                    out.push(warning(
                        &self.id,
                        "bridgeSilent",
                        "Claude Code has not confirmed the session yet; it may be showing a screen in the terminal.",
                    ));
                }
            }
            let wait = i64::try_from(self.options.delivery_check.as_millis()).unwrap_or(5_000);
            let mut unconfirmed = false;
            for s in inner.sends.iter_mut().filter(|s| !s.warned && ts.0 >= s.sent_at.0 + wait) {
                s.warned = true;
                unconfirmed = true;
            }
            if unconfirmed {
                out.push(warning(
                    &self.id,
                    "inputNotConfirmed",
                    "The CLI has not confirmed the prompt; it may be waiting for review in the terminal.",
                ));
            }
            if let Some(e) = self.refresh_status(&mut inner, ts) {
                out.push(e);
            }
        }
        self.bus.publish(out);
    }

    // -- writes -----------------------------------------------------------------------

    async fn write(&self, bytes: &[u8]) -> Result<(), CoreError> {
        let pty = self.pty()?;
        let bytes = bytes.to_vec();
        tokio::task::spawn_blocking(move || pty.pty.write(&bytes))
            .await
            .map_err(|e| CoreError::Io(e.to_string()))?
            .map_err(|e| CoreError::Io(e.to_string()))
    }
}

/// A main SessionStart's conversation id and transcript path after the checks.
struct CheckedVendorSession {
    id: Option<String>,
    transcript: Option<PathBuf>,
    /// The id is the one this launch passed with `--session-id` / `--resume`.
    assigned: bool,
    rejected: bool,
}

impl CheckedVendorSession {
    /// Replaces the reported values in an event payload with the checked ones (a value
    /// that failed is removed) and adds `assigned`.
    fn apply(&self, payload: &mut Value) {
        let Some(p) = payload.as_object_mut() else { return };
        match &self.id {
            Some(id) => p.insert("vendorSessionId".into(), Value::String(id.clone())),
            None => p.remove("vendorSessionId"),
        };
        match &self.transcript {
            Some(t) => p.insert("transcriptPath".into(), Value::String(t.display().to_string())),
            None => p.remove("transcriptPath"),
        };
        p.insert("assigned".into(), Value::Bool(self.assigned));
    }
}

/// A compact summary of a mod batch (Phase 3 maps the events themselves).
fn mod_summary(body: &Value) -> Value {
    let events = body.get("events").and_then(Value::as_array);
    let names: Vec<Value> = events
        .into_iter()
        .flatten()
        .filter_map(|e| e.get("type").or_else(|| e.get("event")).and_then(Value::as_str))
        .take(64)
        .map(|n| Value::String(n.to_string()))
        .collect();
    json!({ "count": events.map_or(0, Vec::len), "names": names })
}

/// Runs `f`; a panic in it faults the session instead of ending the task.
fn contained(shared: &Shared, what: &str, f: impl FnOnce()) {
    if std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).is_err() {
        shared.fault(what);
    }
}

/// Handles one bridge message: the runtime-file check (rate-limited, always before a
/// decision), the message, the hub's drop count.
fn bridge_message(shared: &Shared, queue: &SessionQueue, msg: BridgeMessage) {
    let decision = matches!(msg, BridgeMessage::Decision { .. });
    if matches!(
        msg,
        BridgeMessage::Hook { .. }
            | BridgeMessage::Decision { .. }
            | BridgeMessage::ModBatch { .. }
            | BridgeMessage::Relay { .. }
    ) {
        contained(shared, "runtime file check", || shared.check_runtime_files(decision));
    }
    contained(shared, "bridge message", || shared.on_bridge(msg));
    contained(shared, "drop report", || shared.report_drops(queue));
}

/// Exit cleanup that runs even when the task ends early (a panic outside a handler, an
/// aborted task, the runtime shutting down).
struct ExitGuard {
    shared: Arc<Shared>,
    runtime_dir: PathBuf,
    exited_tx: tokio::sync::watch::Sender<bool>,
    /// The launch locks, released last.
    launch: Option<LaunchGuard>,
    done: bool,
}

impl Drop for ExitGuard {
    fn drop(&mut self) {
        if !self.done {
            tracing::error!(session = %self.shared.id, "the session task ended early; cleaning up");
            let stop_requested = {
                let mut inner = lock(&self.shared.inner);
                inner.exited = true;
                inner.gate.observe(Observation::ProcessExited, now());
                inner.pending.clear();
                inner.stop_requested
            };
            self.shared.hub.unsubscribe(&self.shared.id);
            // The PTY first (its drop ends the job); the locks only after the cleanup.
            drop(lock(&self.shared.pty).take());
            let removed = remove_runtime_dir(&self.runtime_dir);
            drop(self.launch.take());
            self.shared.bus.publish(vec![app_event(
                &self.shared.id,
                EventKind::ProcessExited,
                json!({ "exitCode": null, "stopRequested": stop_requested, "runtimeRemoved": removed, "internalError": true }),
            )]);
            self.shared.bus.close();
        }
        let _ = self.exited_tx.send(true);
    }
}

async fn run(
    shared: Arc<Shared>,
    bridge_rx: Arc<SessionQueue>,
    mut pty_rx: UnboundedReceiver<PtyEvent>,
    runtime_dir: PathBuf,
    launch: LaunchGuard,
    exited_tx: tokio::sync::watch::Sender<bool>,
) {
    let mut guard = ExitGuard {
        shared: Arc::clone(&shared),
        runtime_dir: runtime_dir.clone(),
        exited_tx,
        launch: Some(launch),
        done: false,
    };
    let mut bridge_open = true;
    let mut exit_code = None;
    loop {
        let deadline = shared.next_deadline().map(|t| {
            let wait = u64::try_from((t.0 - now().0).max(0)).unwrap_or(0);
            tokio::time::Instant::now() + Duration::from_millis(wait)
        });
        tokio::select! {
            biased;
            msg = bridge_rx.recv(), if bridge_open => match msg {
                Some(m) => bridge_message(&shared, &bridge_rx, m),
                None => bridge_open = false,
            },
            ev = pty_rx.recv() => match ev {
                Some(PtyEvent::Exited(code)) => {
                    exit_code = code;
                    break;
                }
                Some(other) => contained(&shared, "terminal event", || shared.on_pty(other)),
                None => break,
            },
            () = sleep_until(deadline), if deadline.is_some() => contained(&shared, "timer", || shared.on_timer()),
        }
    }
    while let Some(m) = bridge_rx.try_recv() {
        contained(&shared, "bridge message", || shared.on_bridge(m));
    }
    let launch = guard.launch.take();
    finish(&shared, exit_code, runtime_dir, launch).await;
    guard.done = true;
}

async fn sleep_until(deadline: Option<tokio::time::Instant>) {
    match deadline {
        Some(d) => tokio::time::sleep_until(d).await,
        None => std::future::pending::<()>().await,
    }
}

/// Exit cleanup: open cards close, tokens revoked, runtime folder removed, locks
/// released, the job closed, then the exit events.
async fn finish(shared: &Arc<Shared>, exit_code: Option<u32>, runtime_dir: PathBuf, launch: Option<LaunchGuard>) {
    let ts = now();
    let mut out = Vec::new();
    let stop_requested;
    {
        let mut inner = lock(&shared.inner);
        inner.exited = true;
        inner.gate.observe(Observation::ProcessExited, ts);
        stop_requested = inner.stop_requested;
        let pending: Vec<RequestId> = inner.pending.drain().map(|(k, _)| k).collect();
        for request in pending {
            out.push(app_event(
                &shared.id,
                EventKind::InteractionClosed,
                json!({ "requestId": request, "reason": "sessionEnded" }),
            ));
        }
        let status = if stop_requested || exit_code == Some(0) { SessionStatus::Exited } else { SessionStatus::Failed };
        if inner.status != status {
            inner.status = status;
            out.push(app_event(&shared.id, EventKind::StatusChanged, json!({ "status": status })));
        }
    }
    shared.hub.unsubscribe(&shared.id);
    // The job ends whatever the CLI left running (no orphans, brief §6.5).
    let pty = lock(&shared.pty).take();
    drop_pty(pty).await;
    let dir = runtime_dir.clone();
    let removed = tokio::task::spawn_blocking(move || remove_runtime_dir(&dir)).await.unwrap_or(false);
    if !removed {
        tracing::warn!(dir = %runtime_dir.display(), "the runtime folder could not be removed; the startup sweep will retry");
    }
    // The locks last: no relaunch of this session or conversation overlaps the cleanup.
    drop(launch);
    out.push(app_event(
        &shared.id,
        EventKind::ProcessExited,
        json!({ "exitCode": exit_code, "stopRequested": stop_requested, "runtimeRemoved": removed }),
    ));
    tracing::info!(session = %shared.id, ?exit_code, stop_requested, "claude session ended");
    shared.bus.publish(out);
    shared.bus.close();
}

/// Removes the runtime folder, retrying briefly while the exiting CLI releases its files.
pub(crate) fn remove_runtime_dir(dir: &std::path::Path) -> bool {
    for attempt in 0..10 {
        match std::fs::remove_dir_all(dir) {
            Ok(()) => return true,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return true,
            Err(_) if attempt < 9 => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => {}
        }
    }
    !dir.exists()
}

// ---------------------------------------------------------------------------------------
// SessionHandle
// ---------------------------------------------------------------------------------------

/// The user's own keystrokes in the terminal pane and resizes.
struct SessionPty {
    shared: Arc<Shared>,
}

impl PtyIo for SessionPty {
    fn write_user_bytes(&self, bytes: &[u8]) -> dardanus_core::Result<()> {
        if bytes.is_empty() {
            return Ok(());
        }
        // Replies to the CLI's own queries are not typing; a cursor position report counts
        // as one only while a query is outstanding (it has the bytes of a modified F3).
        let reply = gate::reply_scan(bytes).is_some_and(|cprs| {
            cprs == 0
                || self
                    .shared
                    .cpr_pending
                    .fetch_update(Ordering::AcqRel, Ordering::Acquire, |p| p.checked_sub(cprs))
                    .is_ok()
        });
        if !reply {
            lock(&self.shared.inner).gate.observe(Observation::UserTypedInTerminal, now());
        }
        self.shared.pty()?.pty.write(bytes).map_err(|e| CoreError::Io(e.to_string()))
    }

    fn resize(&self, cols: u16, rows: u16) -> dardanus_core::Result<()> {
        self.shared.pty()?.pty.resize(cols, rows).map_err(|e| CoreError::Invalid(e.to_string()))
    }
}

fn policy(code: &str, message: impl std::fmt::Display) -> CoreError {
    CoreError::Policy(format!("{code}: {message}"))
}

#[async_trait::async_trait]
impl SessionHandle for ClaudeSession {
    fn session_id(&self) -> &SessionId {
        &self.id
    }

    fn profile_id(&self) -> &ProfileId {
        &self.profile
    }

    fn transport(&self) -> TransportKind {
        TransportKind::Pty
    }

    fn events(&self) -> EventStream {
        self.shared.bus.subscribe()
    }

    fn pty(&self) -> Option<PtyHandle> {
        Some(PtyHandle(Arc::new(SessionPty { shared: Arc::clone(&self.shared) })))
    }

    fn take_output(&self) -> Option<OutputStream> {
        lock(&self.shared.output).take().map(|rx| Box::pin(RecvStream(rx)) as OutputStream)
    }

    /// Input-box text: prepared ([`gate::prepare_text`]), checked by the gate, written,
    /// re-checked, then Enter (brief §4.2). `Held` carries a [`HoldReason::code`]; a
    /// `notSubmitted:` prefix means the text sits in the TUI prompt without Enter.
    async fn send_input(&self, input: UserInput) -> dardanus_core::Result<SendOutcome> {
        let (text, typed) = match input {
            UserInput::Typed(t) => (t, true),
            UserInput::Paste(t) => (t, false),
        };
        let prepared = gate::prepare_text(&text, typed).map_err(|e| CoreError::Invalid(e.to_string()))?;
        self.shared.pty()?;
        let _one_send = self.shared.send_lock.lock().await;
        if lock(&self.shared.inner).faulted {
            return Ok(SendOutcome::Held("internalError".into()));
        }
        let first = lock(&self.shared.inner).gate.decide(now());
        let queued = match first {
            GateDecision::Hold(reason) => return Ok(SendOutcome::Held(reason.code().to_string())),
            GateDecision::Queue if !self.shared.options.queue_while_working => return Ok(SendOutcome::Queued),
            GateDecision::Queue => true,
            GateDecision::Send => false,
        };
        self.shared.write(&prepared.body).await?;
        let second = lock(&self.shared.inner).gate.decide(now());
        match second {
            GateDecision::Hold(reason) => {
                self.shared.bus.publish(vec![warning(
                    &self.id,
                    "inputNotSubmitted",
                    "The text is in the terminal prompt but was not submitted; finish in the terminal.",
                )]);
                return Ok(SendOutcome::Held(format!("notSubmitted:{}", reason.code())));
            }
            GateDecision::Queue if !self.shared.options.queue_while_working && !queued => {
                return Ok(SendOutcome::Held("notSubmitted:working".into()));
            }
            _ => {}
        }
        self.shared.write(&prepared.enter).await?;
        let ts = now();
        let mut inner = lock(&self.shared.inner);
        inner.sends.push_back(PendingSend { expected: prepared.expected_prompt, sent_at: ts, warned: false });
        drop(inner);
        self.shared.bus.publish(vec![app_event(
            &self.id,
            EventKind::Other("inputSent".into()),
            json!({ "bracketed": prepared.bracketed, "queued": queued }),
        )]);
        Ok(if queued { SendOutcome::Queued } else { SendOutcome::Sent })
    }

    /// The user's answer on a card: the exact hook response, or an empty response for
    /// "Answer in terminal" (brief §8.4).
    async fn answer(&self, id: RequestId, answer: InteractionAnswer) -> dardanus_core::Result<()> {
        if answer.interrupt {
            // "Deny and stop" exists for chat cards only (the hook answers with `interrupt: false`).
            return Err(policy("invalidAnswer", "Deny and stop is only offered in chats"));
        }
        self.shared.check_runtime_files(true);
        let body = {
            let inner = lock(&self.shared.inner);
            if inner.tampered {
                return Err(policy("runtimeFilesChanged", "this session's files changed; answer in the terminal"));
            }
            if inner.faulted {
                return Err(policy("internalError", "this session hit an internal error; answer in the terminal"));
            }
            let pending =
                inner.pending.get(&id).ok_or_else(|| CoreError::NotFound(format!("no open interaction {id}")))?;
            mapper::answer_body(pending, &answer).map_err(|e| CoreError::Invalid(e.to_string()))?
        };
        if let Some(b) = &body {
            let problems = mapper::check_response_body(b);
            if !problems.is_empty() {
                return Err(policy("invalidAnswer", problems.join("; ")));
            }
        }
        let decided = body.is_some();
        let result = self.shared.hub.answer(&id, mapper::decision_response(body));
        if let Err(e @ dardanus_bridge::BridgeError::InvalidAnswer { .. }) = &result {
            // The bridge refused the body; the request stays open (and the card with it).
            return Err(policy("invalidAnswer", e));
        }
        let ts = now();
        let mut out = Vec::new();
        {
            let mut inner = lock(&self.shared.inner);
            if inner.pending.remove(&id).is_some() {
                inner.gate.observe(Observation::DecisionClosed { request: id.clone(), decided }, ts);
            }
            match &result {
                Ok(()) => out.push(app_event(
                    &self.id,
                    EventKind::InteractionAnswered,
                    json!({ "requestId": id, "optionId": answer.option_id, "handedBack": !decided }),
                )),
                Err(_) => out.push(app_event(
                    &self.id,
                    EventKind::InteractionClosed,
                    json!({ "requestId": id, "reason": "expired" }),
                )),
            }
            if let Some(e) = self.shared.refresh_status(&mut inner, ts) {
                out.push(e);
            }
        }
        self.shared.bus.publish(out);
        result.map_err(|e| CoreError::NotFound(format!("the request is no longer open: {e}")))
    }

    /// One lone Esc after a click, only while a turn runs and nothing is open, never twice
    /// per turn (B2 TERM-59, CLM-37).
    async fn interrupt(&self) -> dardanus_core::Result<()> {
        {
            let mut inner = lock(&self.shared.inner);
            if inner.interrupt_sent {
                return Err(policy("interruptSent", "Interrupt was already sent for this turn"));
            }
            inner.gate.can_interrupt(now()).map_err(|r| policy(r.code(), "Interrupt is not possible now"))?;
            inner.interrupt_sent = true;
        }
        self.shared.write(KEY_ESC).await
    }

    /// The user's Stop click: Esc first while a turn runs, then Ctrl+C twice, sent once;
    /// then a bounded wait. A CLI that stays (an exit dialog, background work) is left to
    /// the user; [`SessionHandle::terminate`] is the second, explicit click.
    async fn stop(&self) -> dardanus_core::Result<()> {
        if self.has_exited() {
            return Ok(());
        }
        let working = {
            let mut inner = lock(&self.shared.inner);
            if inner.stop_requested {
                return Err(policy("stopSent", "the exit keys were already sent; end the process instead"));
            }
            inner.stop_requested = true;
            inner.gate.is_turn_running()
        };
        self.shared.bus.publish(vec![app_event(&self.id, EventKind::Other("stopRequested".into()), json!({}))]);
        if working {
            self.shared.write(KEY_ESC).await?;
            tokio::time::sleep(STOP_INTERRUPT_GAP).await;
        }
        self.shared.write(KEY_CTRL_C).await?;
        tokio::time::sleep(CTRL_C_GAP).await;
        self.shared.write(KEY_CTRL_C).await?;
        if !wait_exited(&self.shared, self.shared.options.stop_grace).await {
            self.shared.bus.publish(vec![warning(
                &self.id,
                "stopPending",
                "Claude Code is still running; it may show a dialog in the terminal. Answer it there, or end the process.",
            )]);
        }
        Ok(())
    }

    /// Ends the process tree: closes the pseudo console and the job object.
    async fn terminate(&self) -> dardanus_core::Result<()> {
        if self.has_exited() {
            return Ok(());
        }
        lock(&self.shared.inner).stop_requested = true;
        let pty = lock(&self.shared.pty).take();
        if let Some(p) = &pty {
            p.pty.close();
        }
        drop_pty(pty).await;
        if !wait_exited(&self.shared, Duration::from_secs(15)).await {
            return Err(CoreError::Io("the session did not end".into()));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn ev(n: i64) -> Event {
        Event::new(SessionId::new("s"), Timestamp(n), EventKind::Warning, EventSource::App, json!({}))
    }

    async fn next(s: &mut EventStream) -> Option<Event> {
        std::future::poll_fn(|cx| s.as_mut().poll_next(cx)).await
    }

    #[tokio::test]
    async fn the_bus_keeps_early_events_and_fans_out_losslessly() {
        let bus = EventBus::new(SessionId::new("s"));
        bus.publish(vec![ev(1), ev(2)]);
        let mut a = bus.subscribe();
        bus.publish(vec![ev(3)]);
        let mut b = bus.subscribe();
        bus.publish(vec![ev(4)]);
        bus.close();
        let mut seen_a = Vec::new();
        while let Some(e) = next(&mut a).await {
            seen_a.push(e.ts.0);
        }
        let mut seen_b = Vec::new();
        while let Some(e) = next(&mut b).await {
            seen_b.push(e.ts.0);
        }
        assert_eq!(seen_a, vec![1, 2, 3, 4]);
        assert_eq!(seen_b, vec![4]);
        // After close a new subscription ends at once.
        let mut c = bus.subscribe();
        assert!(next(&mut c).await.is_none());
    }

    fn observation(n: i64) -> Event {
        Event::new(SessionId::new("s"), Timestamp(n), EventKind::AgentText, EventSource::Hook, json!({}))
    }

    /// Review finding 10: a slow reader gets every lifecycle, status, interaction and
    /// warning event, a bounded number of observations, and one `eventsDropped` warning.
    #[tokio::test]
    async fn the_bus_bounds_observations_but_never_drops_lifecycle_events() {
        let bus = EventBus::with_capacity(SessionId::new("s"), 4);
        let mut a = bus.subscribe();
        let mut batch: Vec<Event> = (0..10).map(observation).collect();
        batch.push(ev(100)); // a Warning: always kept
        batch.push(Event::new(
            SessionId::new("s"),
            Timestamp(101),
            EventKind::ProcessExited,
            EventSource::App,
            json!({}),
        ));
        bus.publish(batch);
        bus.close();
        let mut kinds = Vec::new();
        while let Some(e) = next(&mut a).await {
            kinds.push((
                e.kind.clone(),
                e.payload.get("code").and_then(Value::as_str).map(str::to_string),
                e.payload.get("count").cloned(),
            ));
        }
        let texts = kinds.iter().filter(|k| k.0 == EventKind::AgentText).count();
        assert_eq!(texts, 4, "{kinds:?}");
        let dropped: Vec<_> = kinds.iter().filter(|k| k.1.as_deref() == Some("eventsDropped")).collect();
        assert_eq!(dropped.len(), 1);
        assert_eq!(dropped[0].2, Some(json!(6)));
        assert!(kinds.iter().any(|k| k.0 == EventKind::ProcessExited));
        assert!(kinds.iter().any(|k| k.0 == EventKind::Warning && k.1.is_none()));
        // A dropped stream stops receiving.
        let bus = EventBus::new(SessionId::new("s"));
        let b = bus.subscribe();
        drop(b);
        bus.publish(vec![ev(1)]);
        assert!(lock(&bus.inner).subscribers.is_empty());
    }

    /// Review finding 11: when Dardanus's generated files change, open cards go back to the
    /// terminal, later decisions are handed back at once, answers are refused, and a
    /// `runtimeFilesChanged` warning names the files.
    #[tokio::test]
    async fn changed_runtime_files_stop_decisions() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = dardanus_core::Paths::resolve(Some(tmp.path()), tmp.path(), true);
        let session = SessionId::new("s1");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let relay_exe = tmp.path().join("bin").join("dardanus-relay.exe");
        let plan = crate::plugin::SessionPlan {
            main_checkout: None,
            paths: &paths,
            session: &session,
            profile: &own,
            account: crate::plugin::OwnAccount::Profile { config_dir: &config },
            other_profiles: &[],
            other_account_dirs: &[],
            other_account_files: &[],
            relay_exe: &relay_exe,
            bridge_port: Some(1),
            otel_port: None,
            managed_cleanup: false,
            decision_timeout_s: 600,
            structured: false,
            ultracode: false,
            checklist: false,
            choices: None,
            installed_plugins: None,
        };
        let generated = crate::plugin::generate_session(&plan).unwrap();
        let hooks = generated.plugin_dir.clone().unwrap().join("hooks").join("hooks.json");
        let (s, mut events) = shared().await;
        let Ok(mut owned) = Arc::try_unwrap(s) else { panic!("one owner") };
        owned.runtime_files = Some(generated);
        let s = Arc::new(owned);
        s.on_bridge(relay("SessionStart", json!({ "session_id": LAUNCHED })));
        let request = RequestId::new("r1");
        let decision = |r: &RequestId| BridgeMessage::Decision {
            session: SessionId::new("s1"),
            request: r.clone(),
            event: "PermissionRequest".into(),
            body: json!({ "hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": { "command": "ls" } }),
        };
        let queue = SessionQueue::new(16);
        bridge_message(&s, &queue, decision(&request));
        assert_eq!(lock(&s.inner).pending.len(), 1, "untouched files: the card opens");

        std::fs::write(&hooks, b"{}").unwrap();
        bridge_message(&s, &queue, decision(&RequestId::new("r2")));
        let seen = drain(&mut events).await;
        let warning = seen.iter().find(|e| e.payload["code"] == "runtimeFilesChanged").expect("a warning");
        assert!(
            warning.payload["files"].as_array().unwrap().iter().any(|f| f.as_str().unwrap().ends_with("hooks.json"))
        );
        assert!(
            seen.iter().any(|e| e.kind == EventKind::InteractionClosed && e.payload["reason"] == "runtimeFilesChanged")
        );
        assert!(lock(&s.inner).pending.is_empty(), "no card stays open, the new one never opened");
        assert!(seen.iter().any(|e| e.payload["code"] == "decisionInTerminal"));
        let handle = ClaudeSession { id: s.id.clone(), profile: s.profile.clone(), shared: Arc::clone(&s) };
        let err = handle.answer(request, InteractionAnswer::hand_back()).await.unwrap_err().to_string();
        assert!(err.contains("runtimeFilesChanged"), "{err}");
    }

    /// Review finding 12: a panicking handler faults the session (decisions handed back,
    /// sends refused) instead of killing the task.
    #[tokio::test]
    async fn a_panicking_handler_faults_the_session() {
        let (s, mut events) = shared().await;
        s.on_bridge(relay("SessionStart", json!({ "session_id": LAUNCHED })));
        contained(&s, "test", || panic!("boom"));
        assert!(lock(&s.inner).faulted);
        let seen = drain(&mut events).await;
        assert!(seen.iter().any(|e| e.payload["code"] == "internalError"));
        let queue = SessionQueue::new(16);
        bridge_message(
            &s,
            &queue,
            BridgeMessage::Decision {
                session: SessionId::new("s1"),
                request: RequestId::new("r1"),
                event: "PermissionRequest".into(),
                body: json!({ "hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": {} }),
            },
        );
        assert!(lock(&s.inner).pending.is_empty());
    }

    const LAUNCHED: &str = "0b6c5e3a-1f2d-4c3b-9a8e-7d6c5b4a3f21";
    const OTHER: &str = "1b6c5e3a-1f2d-4c3b-9a8e-7d6c5b4a3f21";
    const CONFIG: &str = r"D:\dh\profiles\ab12cd34\claude";

    /// A session's shared state without a process (the bridge messages are fed directly).
    async fn shared() -> (Arc<Shared>, EventStream) {
        let hub = BridgeHub::start(crate::hub::bridge_config()).await.unwrap();
        let (_tx, exited) = tokio::sync::watch::channel(false);
        let mut gate = InputGate::new();
        gate.observe(Observation::ProcessStarted, now());
        let s = Arc::new(Shared {
            id: SessionId::new("s1"),
            profile: ProfileId::new("ab12cd34"),
            hub,
            pty: Mutex::new(None),
            inner: Mutex::new(Inner {
                gate,
                status: SessionStatus::Starting,
                pending: HashMap::new(),
                sends: VecDeque::new(),
                interrupt_sent: false,
                stop_requested: false,
                exited: false,
                vendor_session: Some(LAUNCHED.into()),
                live: LiveChannels::default(),
                bridge_silent_warned: false,
                started_at: now(),
                tampered: false,
                files_checked_at: now(),
                faulted: false,
                dropped_unreported: 0,
                drop_warned_at: None,
            }),
            bus: EventBus::new(SessionId::new("s1")),
            output: Mutex::new(None),
            exited,
            options: SessionOptions::default(),
            cli_version: "2.1.330".into(),
            account_dir: Some(PathBuf::from(CONFIG)),
            launched_vendor: Some(LAUNCHED.into()),
            cpr_pending: Arc::new(AtomicU32::new(0)),
            send_lock: tokio::sync::Mutex::new(()),
            runtime_files: None,
        });
        let events = s.bus.subscribe();
        (s, events)
    }

    fn relay(kind: &str, body: Value) -> BridgeMessage {
        BridgeMessage::Relay { session: SessionId::new("s1"), kind: kind.into(), body }
    }

    fn hook(event: &str, body: Value) -> BridgeMessage {
        BridgeMessage::Hook { session: SessionId::new("s1"), event: event.into(), body }
    }

    async fn drain(s: &mut EventStream) -> Vec<Event> {
        let mut out = Vec::new();
        while let Ok(Some(e)) = tokio::time::timeout(Duration::from_millis(50), next(s)).await {
            out.push(e);
        }
        out
    }

    fn transcript(id: &str) -> String {
        format!(r"{CONFIG}\projects\D--proj\{id}.jsonl")
    }

    /// Review finding 1: a forged SessionStart cannot put a foreign id or path into what
    /// the desktop stores for Resume.
    #[tokio::test]
    async fn a_forged_session_start_cannot_choose_the_conversation() {
        let (s, mut events) = shared().await;
        let start = |e: &Vec<Event>| e.iter().find(|e| e.kind == EventKind::VendorSessionStarted).cloned().unwrap();
        let rejected = |e: &Vec<Event>| e.iter().any(|e| e.payload["code"] == "vendorSessionRejected");

        s.on_bridge(relay(
            "SessionStart",
            json!({ "session_id": "../../evil", "transcript_path": r"\\attacker\share\projects\x\evil.jsonl" }),
        ));
        let seen = drain(&mut events).await;
        let e = start(&seen);
        assert!(e.payload.get("vendorSessionId").is_none() && e.payload.get("transcriptPath").is_none(), "{e:?}");
        assert!(rejected(&seen));
        assert_eq!(lock(&s.inner).vendor_session.as_deref(), Some(LAUNCHED));

        // A real UUID with a transcript in another profile's folder: the id stays (it can
        // only be resumed after a transcript check), the path goes.
        s.on_bridge(relay(
            "SessionStart",
            json!({
                "session_id": OTHER.to_uppercase(),
                "transcript_path": format!(r"D:\dh\profiles\zz99yy88\claude\projects\D--proj\{OTHER}.jsonl"),
            }),
        ));
        let seen = drain(&mut events).await;
        let e = start(&seen);
        assert_eq!(e.payload["vendorSessionId"], OTHER, "canonical lowercase");
        assert!(e.payload.get("transcriptPath").is_none());
        assert_eq!(e.payload["assigned"], false);
        assert!(rejected(&seen));

        // The launched conversation with its own transcript passes unchanged.
        s.on_bridge(relay("SessionStart", json!({ "session_id": LAUNCHED, "transcript_path": transcript(LAUNCHED) })));
        let seen = drain(&mut events).await;
        let e = start(&seen);
        assert_eq!(e.payload["vendorSessionId"], LAUNCHED);
        assert_eq!(e.payload["transcriptPath"], transcript(LAUNCHED));
        assert_eq!(e.payload["assigned"], true);
        assert!(!rejected(&seen));

        // A subagent's SessionStart changes nothing.
        s.on_bridge(relay("SessionStart", json!({ "session_id": OTHER, "agent_id": "a1" })));
        drain(&mut events).await;
        assert_eq!(lock(&s.inner).vendor_session.as_deref(), Some(LAUNCHED));
    }

    /// Review finding 2, through the session's own bridge handling: after a hand-back,
    /// subagent tool events, a forged main tool event, notifications, the statusline and
    /// the mod keep the gate closed; the main session's Stop reopens it.
    #[tokio::test]
    async fn subagent_tool_events_after_a_hand_back_keep_the_gate_closed() {
        let (s, mut events) = shared().await;
        s.on_bridge(relay("SessionStart", json!({ "session_id": LAUNCHED })));
        s.on_bridge(hook("UserPromptSubmit", json!({ "prompt": "go" })));
        let request = RequestId::new("r1");
        s.on_bridge(BridgeMessage::Decision {
            session: SessionId::new("s1"),
            request: request.clone(),
            event: "PermissionRequest".into(),
            body: json!({ "hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": { "command": "ls" } }),
        });
        assert_eq!(lock(&s.inner).gate.decide(now()), GateDecision::Hold(HoldReason::DecisionOpen));
        // The hook timed out (or was handed back): the TUI dialog takes over.
        s.on_bridge(BridgeMessage::DecisionClosed { session: SessionId::new("s1"), request });
        let held = GateDecision::Hold(HoldReason::AnsweredInTerminal);
        assert_eq!(lock(&s.inner).gate.decide(now()), held);

        for msg in [
            hook("PreToolUse", json!({ "tool_name": "Read", "agent_id": "a1" })),
            hook("PostToolUse", json!({ "tool_name": "Read", "agent_id": "a1" })),
            hook("PostToolUse", json!({ "tool_name": "Read" })),
            hook("PostToolBatch", json!({})),
            hook("SubagentStop", json!({ "agent_id": "a1" })),
            hook("Stop", json!({ "agent_id": "a1" })),
            hook("UserPromptSubmit", json!({ "agent_id": "a1", "prompt": "x" })),
            hook("Notification", json!({ "notification_type": "elicitation_complete" })),
            relay("statusline", json!({ "vim": { "mode": "INSERT" } })),
            BridgeMessage::ModBatch {
                session: SessionId::new("s1"),
                body: json!({ "events": [{ "type": "turn.complete" }] }),
            },
        ] {
            let what = format!("{msg:?}");
            s.on_bridge(msg);
            assert_eq!(lock(&s.inner).gate.decide(now()), held, "{what}");
        }
        assert!(matches!(lock(&s.inner).status, SessionStatus::Blocked(_)));
        s.on_bridge(hook("Stop", json!({ "last_assistant_message": "done" })));
        assert_eq!(lock(&s.inner).gate.decide(now()), GateDecision::Send);
        let seen = drain(&mut events).await;
        assert!(seen.iter().any(|e| e.kind == EventKind::InteractionClosed));
        assert_eq!(lock(&s.inner).status, SessionStatus::Idle);
    }

    #[test]
    fn mod_batches_are_summarized() {
        let v =
            mod_summary(&json!({ "events": [{ "type": "turn.step", "text": "secret" }, { "type": "turn.complete" }] }));
        assert_eq!(v, json!({ "count": 2, "names": ["turn.step", "turn.complete"] }));
        assert_eq!(mod_summary(&json!({})), json!({ "count": 0, "names": [] }));
    }
}
