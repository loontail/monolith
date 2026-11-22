//! Sessions (brief §4.2, §6.2, §8.4): start and resume, the event pipeline into the store
//! and the timeline channel, input-box text, Interrupt, Stop, and interaction cards.
//!
//! Per session, one task reads the session's events, appends them to the store's event
//! log (which assigns `seq`), updates the projections (status, title, vendor sessions,
//! interactions, rate limits, search text) and forwards them to the UI's timeline channel
//! in batches at least 16 ms apart (brief §6.2). The terminal's bytes go to its terminal
//! (terminals.rs). Every PTY write here comes from a user command.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use dardanus_adapter_claude::SharedAdapter;
use dardanus_adapter_claude::adapter::{new_session_id, new_vendor_session_id};
use dardanus_adapter_claude::session::now;
use dardanus_adapter_claude::vendor;
use dardanus_core::{
    AgentAdapter, Event, EventKind, EventStream, InteractionAnswer, InteractionRequest, ProfileId, ProjectId,
    ProviderId, RateLimit, RequestId, ResumeSession, SendOutcome, Session, SessionHandle, SessionId, SessionStatus,
    StartSession, TransportKind, UserInput, VendorSessionRef,
};
use dardanus_store::InteractionState;
use futures_util::StreamExt;
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;

use crate::ops::ProfileOp;
use crate::profiles::{get_profile, is_removed};
use crate::runtime::{CommandError, Runtime};
use crate::terminals::{Terminal, TerminalBytes};

/// Timeline batches are at least this far apart (brief §6.2).
const FRAME: Duration = Duration::from_millis(16);
/// Longest title kept from the terminal title.
const MAX_TITLE: usize = 200;
/// Largest input-box text one `session_send_text` takes.
pub const MAX_SEND_BYTES: usize = 256 << 10;

/// Terminal sizes the UI may ask for (columns, rows), clamped for a start.
pub fn clamp_size(cols: u16, rows: u16) -> (u16, u16) {
    (
        cols.clamp(crate::terminals::MIN_SIZE, crate::terminals::MAX_COLS),
        rows.clamp(crate::terminals::MIN_SIZE, crate::terminals::MAX_ROWS),
    )
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A running session.
pub struct LiveSession {
    pub id: SessionId,
    pub handle: Arc<dyn SessionHandle>,
    pub terminal: Arc<Terminal>,
    timeline: Mutex<Option<Channel<Vec<Event>>>>,
    /// Open cards by id (for the store projection and `interaction_answer`).
    requests: Mutex<HashMap<RequestId, InteractionRequest>>,
    exited: tokio::sync::watch::Sender<bool>,
}

impl LiveSession {
    fn send_timeline(&self, events: &[Event]) {
        let mut tl = lock(&self.timeline);
        if let Some(ch) = tl.as_ref()
            && ch.send(events.to_vec()).is_err()
        {
            *tl = None;
        }
    }

    pub(crate) fn has_exited(&self) -> bool {
        *self.exited.borrow()
    }

    pub(crate) async fn wait_exited(&self, timeout: Duration) -> bool {
        let mut rx = self.exited.subscribe();
        if *rx.borrow() {
            return true;
        }
        tokio::time::timeout(timeout, async {
            while rx.changed().await.is_ok() {
                if *rx.borrow() {
                    return true;
                }
            }
            false
        })
        .await
        .unwrap_or(false)
    }
}

#[derive(Default)]
pub struct SessionRegistry {
    live: Mutex<HashMap<SessionId, Arc<LiveSession>>>,
}

impl SessionRegistry {
    pub fn all(&self) -> Vec<Arc<LiveSession>> {
        lock(&self.live).values().cloned().collect()
    }

    pub fn get(&self, id: &SessionId) -> Result<Arc<LiveSession>, CommandError> {
        lock(&self.live)
            .get(id)
            .cloned()
            .ok_or_else(|| CommandError::refused("notRunning", format!("session {id} is not running")))
    }

    fn insert(&self, s: Arc<LiveSession>) {
        lock(&self.live).insert(s.id.clone(), s);
    }

    fn remove(&self, id: &SessionId) {
        lock(&self.live).remove(id);
    }

    fn owner_of(&self, request: &RequestId) -> Option<Arc<LiveSession>> {
        lock(&self.live).values().find(|s| lock(&s.requests).contains_key(request)).cloned()
    }
}

/// What `session_start` and `session_resume` return.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SessionStarted {
    pub session_id: SessionId,
    /// The session's terminal (write, resize, re-attach).
    pub terminal_id: String,
}

/// The result of sending input-box text.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SendResult {
    /// "sent", "queued" (the session is working) or "held" (the gate refused).
    pub outcome: SendKind,
    /// Whether any byte reached the terminal. `queued` + `false`: nothing was written and
    /// the draft stays for the user to send after the turn. `held` + `true`: the text sits
    /// in the terminal prompt without Enter (finish there).
    pub written: bool,
    /// Why it was held: "notStarted", "decisionOpen", "answeredInTerminal", "dialog",
    /// "notification", "terminalBlocked", "usageLimit", "vimMode", "terminalInput",
    /// "bridgeSilent", "customKeybindings", "working", "notRunning".
    pub reason: Option<String>,
    /// What the text writer noticed in the text: "shellMode" (starts with `!`: a shell
    /// command the CLI runs without asking), "slashCommand", "trailingBackslash" (Enter
    /// adds a newline instead of submitting), "invisibleRemoved", "controlsRemoved",
    /// "tabsExpanded".
    pub warnings: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SendKind {
    Sent,
    Queued,
    Held,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StopResult {
    /// The CLI exited. `false` after a graceful stop: it still runs (a dialog in the
    /// terminal, background work); the UI shows the terminal and offers "End process"
    /// (`session_stop` with `force`).
    pub exited: bool,
}

fn send_result(outcome: SendOutcome, queue_policy: bool, warnings: Vec<String>) -> SendResult {
    match outcome {
        SendOutcome::Sent => SendResult { outcome: SendKind::Sent, written: true, reason: None, warnings },
        SendOutcome::Queued => SendResult { outcome: SendKind::Queued, written: queue_policy, reason: None, warnings },
        SendOutcome::Held(code) => match code.strip_prefix("notSubmitted:") {
            Some(rest) => {
                SendResult { outcome: SendKind::Held, written: true, reason: Some(rest.to_string()), warnings }
            }
            None => SendResult { outcome: SendKind::Held, written: false, reason: Some(code), warnings },
        },
    }
}

/// Applies one event to the store; returns it with its `seq`.
fn persist(rt: &Runtime, live: &LiveSession, mut e: Event) -> Event {
    let Ok(db) = rt.db() else { return e };
    if let Err(err) = db.append_event(&mut e) {
        tracing::warn!(error = %err, "cannot append an event");
        return e;
    }
    let result: Result<(), dardanus_store::StoreError> = (|| {
        match &e.kind {
            EventKind::StatusChanged => {
                if let Ok(status) = serde_json::from_value::<SessionStatus>(e.payload["status"].clone()) {
                    db.set_session_status(&live.id, status)?;
                }
            }
            EventKind::VendorSessionStarted if e.payload["main"] == true => {
                // The session runtime checked both values (a UUID; a transcript in the
                // profile's own projects folder) and removed what failed; the id is
                // checked again here because Resume runs what is stored.
                if let Some(vid) = e.payload["vendorSessionId"].as_str().and_then(vendor::session_id)
                    && let Some(mut s) = db.get_session(&live.id)?
                {
                    let path = e.payload["transcriptPath"].as_str().map(std::path::PathBuf::from);
                    let current = s.current_vendor_session().and_then(|v| vendor::session_id(&v.vendor_session_id));
                    if current.as_deref() != Some(vid.as_str()) {
                        s.vendor_sessions.push(VendorSessionRef {
                            vendor_session_id: vid,
                            transcript_path: path,
                            started_at: e.ts,
                        });
                        db.upsert_session(&s)?;
                    } else if let Some(path) = path
                        && let Some(last) = s.vendor_sessions.last_mut()
                        && last.transcript_path.is_none()
                    {
                        last.transcript_path = Some(path);
                        db.upsert_session(&s)?;
                    }
                }
            }
            EventKind::InteractionOpened => {
                if let Ok(req) = serde_json::from_value::<InteractionRequest>(e.payload["request"].clone()) {
                    db.upsert_interaction(&req, InteractionState::Open)?;
                    lock(&live.requests).insert(req.id.clone(), req);
                }
            }
            EventKind::InteractionAnswered | EventKind::InteractionClosed => {
                if let Ok(id) = serde_json::from_value::<RequestId>(e.payload["requestId"].clone())
                    && let Some(req) = lock(&live.requests).remove(&id)
                {
                    let state = match (&e.kind, e.payload["handedBack"].as_bool()) {
                        (EventKind::InteractionAnswered, Some(true)) => InteractionState::HandedBack,
                        (EventKind::InteractionAnswered, _) => InteractionState::Answered,
                        _ => InteractionState::Expired,
                    };
                    db.upsert_interaction(&req, state)?;
                }
            }
            EventKind::RateLimitUpdated => {
                if let Ok(limits) = serde_json::from_value::<Vec<RateLimit>>(e.payload["rateLimits"].clone()) {
                    for l in &limits {
                        db.upsert_rate_limit(l)?;
                    }
                }
            }
            EventKind::Other(name) if name == "terminalTitle" => {
                if let Some(t) = e.payload["title"].as_str() {
                    let t: String = t.trim().chars().take(MAX_TITLE).collect();
                    if !t.is_empty() {
                        db.set_session_title(&live.id, &t)?;
                    }
                }
            }
            EventKind::UserPrompt => {
                if let Some(text) = e.payload["prompt"].as_str() {
                    db.index_text(&live.id, e.seq, text)?;
                }
            }
            EventKind::TurnCompleted => {
                if let Some(text) = e.payload["lastAssistantMessage"].as_str() {
                    db.index_text(&live.id, e.seq, text)?;
                }
            }
            _ => {}
        }
        Ok(())
    })();
    if let Err(err) = result {
        tracing::warn!(error = %err, kind = ?e.kind, "cannot update a projection");
    }
    e
}

/// Reads a session's events into the store and the timeline until the session ends.
async fn pump(rt: Arc<Runtime>, live: Arc<LiveSession>, mut events: EventStream) {
    let mut ended = false;
    while !ended {
        let Some(first) = events.next().await else { break };
        let mut batch = vec![first];
        let deadline = tokio::time::Instant::now() + FRAME;
        while let Ok(Some(e)) = tokio::time::timeout_at(deadline, events.next()).await {
            batch.push(e);
        }
        ended = batch.iter().any(|e| e.kind == EventKind::ProcessExited);
        let (rt2, live2) = (Arc::clone(&rt), Arc::clone(&live));
        let stored = tauri::async_runtime::spawn_blocking(move || {
            batch.into_iter().map(|e| persist(&rt2, &live2, e)).collect::<Vec<_>>()
        })
        .await
        .unwrap_or_default();
        live.send_timeline(&stored);
    }
    // The stream ended: the session's process is gone and its cleanup done.
    let _ = live.exited.send(true);
    live.terminal.mark_ended(None);
    rt.sessions.remove(&live.id);
    tracing::debug!(session = %live.id, "session pipeline ended");
}

/// Forwards the session's terminal output to its terminal.
async fn forward_output(terminal: Arc<Terminal>, handle: Arc<dyn SessionHandle>) {
    let Some(mut out) = handle.take_output() else { return };
    while let Some(chunk) = out.next().await {
        terminal.push_output(&chunk);
    }
}

fn register(
    rt: &Arc<Runtime>,
    handle: Box<dyn SessionHandle>,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<Vec<Event>>,
) -> SessionStarted {
    let handle: Arc<dyn SessionHandle> = Arc::from(handle);
    let id = handle.session_id().clone();
    let events = handle.events();
    let pty = handle.pty();
    let terminal = match (rt.terminals.session_terminal(&id), pty) {
        (Some(t), _) if !t.ended() => t,
        (old, Some(pty)) => {
            if let Some(o) = old {
                rt.terminals.remove(&o.id);
            }
            rt.terminals.add_session(&id, pty)
        }
        (Some(t), None) => t,
        (None, None) => rt.terminals.add_session(&id, dardanus_core::PtyHandle(Arc::new(NoPty))),
    };
    terminal.attach(on_output, None);
    let (exited, _) = tokio::sync::watch::channel(false);
    let live = Arc::new(LiveSession {
        id: id.clone(),
        handle: Arc::clone(&handle),
        terminal: Arc::clone(&terminal),
        timeline: Mutex::new(Some(on_events)),
        requests: Mutex::new(HashMap::new()),
        exited,
    });
    rt.sessions.insert(Arc::clone(&live));
    tauri::async_runtime::spawn(forward_output(Arc::clone(&terminal), handle));
    tauri::async_runtime::spawn(pump(Arc::clone(rt), live, events));
    SessionStarted { session_id: id, terminal_id: terminal.id.clone() }
}

/// For transports without a terminal (none yet).
struct NoPty;

impl dardanus_core::PtyIo for NoPty {
    fn write_user_bytes(&self, _: &[u8]) -> dardanus_core::Result<()> {
        Err(dardanus_core::CoreError::Unsupported("this session has no terminal".into()))
    }
    fn resize(&self, _: u16, _: u16) -> dardanus_core::Result<()> {
        Ok(())
    }
}

fn check_launchable_profile(rt: &Runtime, profile: &ProfileId) -> Result<(), CommandError> {
    if is_removed(rt, profile) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed; its history is read-only"));
    }
    if rt.terminals.login_of(profile).is_some() {
        return Err(CommandError::refused("signInRunning", "finish the sign-in terminal first"));
    }
    Ok(())
}

/// Starts a new session of `profile_id` in `project_id`: the real CLI in a terminal
/// (bytes on `on_output`), its events on `on_events` (batches; each event carries its
/// store `seq`). Refused with a reason when the bridge is down, the CLI is below the gate,
/// the profile is not signed in, the identity check fails or a limit is reached.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn session_start(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    profile_id: ProfileId,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<Vec<Event>>,
) -> Result<SessionStarted, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    // No logout, removal or sign-in of the profile while it starts (ops.rs).
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Launch)?;
    check_launchable_profile(&rt, &profile_id)?;
    let (cols, rows) = clamp_size(cols, rows);
    let (profile, project, session) = {
        let rt = Arc::clone(&rt);
        let (profile_id, project_id) = (profile_id.clone(), project_id.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<_, CommandError> {
            let db = rt.db()?;
            let profile = get_profile(&rt, &profile_id)?;
            let project = db
                .get_project(&project_id)?
                .ok_or_else(|| CommandError::not_found(format!("no project {project_id}")))?;
            let ts = now();
            let session = Session {
                id: new_session_id()?,
                provider_id: ProviderId::new(dardanus_adapter_claude::PROVIDER_ID),
                profile_id: profile.id.clone(),
                project_id: project.id.clone(),
                worktree_id: None,
                transport: TransportKind::Pty,
                vendor_sessions: vec![VendorSessionRef {
                    vendor_session_id: new_vendor_session_id(),
                    transcript_path: None,
                    started_at: ts,
                }],
                title: String::new(),
                status: SessionStatus::Starting,
                parent_session_id: None,
                created_at: ts,
                archived: false,
            };
            db.upsert_session(&session)?;
            Ok((profile, project, session))
        })
        .await
        .map_err(CommandError::join)??
    };
    let id = session.id.clone();
    let req = StartSession {
        session,
        profile,
        project,
        worktree: None,
        permission_mode: None,
        model: None,
        effort: None,
        cols,
        rows,
    };
    match SharedAdapter(Arc::clone(&rt.adapter)).start(req).await {
        Ok(handle) => Ok(register(&rt, handle, on_output, on_events)),
        Err(e) => {
            // A refused start leaves no row behind.
            if let Ok(db) = rt.db() {
                let _ = db.delete_session(&id);
            }
            tracing::info!(error = %e, "session start refused");
            Err(CommandError::from_core(e))
        }
    }
}

/// Resumes a stored session: `claude --resume <its latest conversation>` under its
/// profile, with the same channels as `session_start`.
#[tauri::command]
#[specta::specta]
pub async fn session_resume(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<Vec<Event>>,
) -> Result<SessionStarted, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    if rt.sessions.get(&session_id).is_ok() {
        return Err(CommandError::refused("conversationOpen", "the session is already running"));
    }
    let (cols, rows) = clamp_size(cols, rows);
    let (session, profile, project) = {
        let rt = Arc::clone(&rt);
        let id = session_id.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<_, CommandError> {
            let db = rt.db()?;
            let session = db.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            let profile = get_profile(&rt, &session.profile_id)?;
            let project = db
                .get_project(&session.project_id)?
                .ok_or_else(|| CommandError::not_found(format!("no project {}", session.project_id)))?;
            Ok((session, profile, project))
        })
        .await
        .map_err(CommandError::join)??
    };
    let _op = rt.profile_ops.begin(&profile.id, ProfileOp::Launch)?;
    check_launchable_profile(&rt, &profile.id)?;
    // Only a conversation Dardanus assigned, or one with a transcript in the profile's own
    // projects folder (never an id or path a forged SessionStart reported).
    let vendor = rt
        .adapter
        .resume_target(&session, &profile)
        .ok_or_else(|| CommandError::refused("nothingToResume", "the session has no conversation to resume"))?;
    let start = StartSession {
        session,
        profile,
        project,
        worktree: None,
        permission_mode: None,
        model: None,
        effort: None,
        cols,
        rows,
    };
    let handle = SharedAdapter(Arc::clone(&rt.adapter))
        .resume(ResumeSession { start, vendor_session: vendor })
        .await
        .map_err(CommandError::from_core)?;
    Ok(register(&rt, handle, on_output, on_events))
}

/// Re-attaches the timeline after a UI reload: stored events after `after_seq`, then live
/// ones (dedupe by `seq`). Works for running and ended sessions.
#[tauri::command]
#[specta::specta]
pub async fn session_attach_events(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    after_seq: u64,
    on_events: Channel<Vec<Event>>,
) -> Result<bool, CommandError> {
    let rt = Arc::clone(&rt);
    let live = rt.sessions.get(&session_id).ok();
    if let Some(l) = &live {
        *lock(&l.timeline) = Some(on_events.clone());
    }
    let rt2 = Arc::clone(&rt);
    let id = session_id.clone();
    let stored = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<Event>, CommandError> {
        Ok(rt2.db()?.events_after(&id, after_seq, 100_000)?)
    })
    .await
    .map_err(CommandError::join)??;
    for chunk in stored.chunks(500) {
        let _ = on_events.send(chunk.to_vec());
    }
    Ok(live.is_some())
}

/// Sends input-box text through the input gate (brief §4.2). Nothing is written when the
/// gate holds; while the session works the draft stays (no automatic sending).
#[tauri::command]
#[specta::specta]
pub async fn session_send_text(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    text: String,
) -> Result<SendResult, CommandError> {
    if text.len() > MAX_SEND_BYTES {
        return Err(CommandError::invalid(format!("the text is longer than {} KiB", MAX_SEND_BYTES >> 10)));
    }
    let live = rt.sessions.get(&session_id)?;
    // The same pure preparation the session runs, for the UI's notes on the text.
    let warnings = dardanus_adapter_claude::gate::prepare_text(&text, true)
        .map(|p| p.warnings.iter().map(|w| w.code().to_string()).collect())
        .unwrap_or_default();
    let outcome = live.handle.send_input(UserInput::Typed(text)).await.map_err(CommandError::from_core)?;
    Ok(send_result(outcome, rt.adapter.config().session.queue_while_working, warnings))
}

/// Interrupt (one Esc), only while a turn runs and nothing is open.
#[tauri::command]
#[specta::specta]
pub async fn session_interrupt(rt: State<'_, Arc<Runtime>>, session_id: SessionId) -> Result<(), CommandError> {
    let live = rt.sessions.get(&session_id)?;
    live.handle.interrupt().await.map_err(CommandError::from_core)
}

/// Stop: the CLI's own exit keys, sent once, then a bounded wait. `force` (the user's
/// second, explicit click) ends the process tree.
#[tauri::command]
#[specta::specta]
pub async fn session_stop(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    force: bool,
) -> Result<StopResult, CommandError> {
    let live = rt.sessions.get(&session_id)?;
    if force {
        live.handle.terminate().await.map_err(CommandError::from_core)?;
    } else {
        live.handle.stop().await.map_err(CommandError::from_core)?;
    }
    let exited = live.has_exited() || live.wait_exited(Duration::from_millis(1500)).await;
    Ok(StopResult { exited })
}

/// Open interaction cards of one session, or of all sessions (the Inbox).
#[tauri::command]
#[specta::specta]
pub async fn interactions_open(
    rt: State<'_, Arc<Runtime>>,
    session_id: Option<SessionId>,
) -> Result<Vec<InteractionRequest>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || Ok(rt.db()?.open_interactions(session_id.as_ref())?))
        .await
        .map_err(CommandError::join)?
}

/// The user's answer on a full card (brief §8.4). `optionId: null` = "Answer in
/// terminal": no decision, the TUI's own dialog takes over.
#[tauri::command]
#[specta::specta]
pub async fn interaction_answer(
    rt: State<'_, Arc<Runtime>>,
    request_id: RequestId,
    answer: InteractionAnswer,
) -> Result<(), CommandError> {
    let live = rt
        .sessions
        .owner_of(&request_id)
        .ok_or_else(|| CommandError::refused("notOpen", "the request is no longer open; answer in the terminal"))?;
    live.handle.answer(request_id, answer).await.map_err(CommandError::from_core)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn send_outcomes_map_to_results() {
        let none = Vec::new;
        assert_eq!(
            send_result(SendOutcome::Sent, false, none()),
            SendResult { outcome: SendKind::Sent, written: true, reason: None, warnings: vec![] }
        );
        assert_eq!(
            send_result(SendOutcome::Queued, false, none()),
            SendResult { outcome: SendKind::Queued, written: false, reason: None, warnings: vec![] }
        );
        assert!(send_result(SendOutcome::Queued, true, none()).written);
        assert_eq!(
            send_result(SendOutcome::Held("decisionOpen".into()), false, none()),
            SendResult {
                outcome: SendKind::Held,
                written: false,
                reason: Some("decisionOpen".into()),
                warnings: vec![]
            }
        );
        assert_eq!(
            send_result(SendOutcome::Held("notSubmitted:dialog".into()), false, vec!["shellMode".into()]),
            SendResult {
                outcome: SendKind::Held,
                written: true,
                reason: Some("dialog".into()),
                warnings: vec!["shellMode".into()]
            }
        );
        assert_eq!(clamp_size(0, 0), (2, 2));
        assert_eq!(clamp_size(5000, 5000), (1000, 500));
        assert_eq!(clamp_size(120, 30), (120, 30));
    }
}
