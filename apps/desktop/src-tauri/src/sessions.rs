//! Chats (ADR 0008; docs/design/chat-structured.md §4): start, send, interrupt, stop, the
//! model and permission mode, the event pipeline into the store and the timeline channel,
//! interaction cards and renames.
//!
//! Every chat runs on the structured transport (`claude -p` stream-json): a
//! [`ChatSession`] per open chat, which outlives its CLI processes. Per chat, one task
//! reads the chat's events, appends the stored ones to the event log (which assigns
//! `seq`), updates the projections (status, title, vendor sessions, interactions, rate
//! limits, search text) and forwards batches to the UI's timeline channel at least 16 ms
//! apart (brief §6.2). Transient events (streamed deltas) go to the channel only, with
//! `seq` 0. Every stdin write here comes from a user command.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use dardanus_adapter_claude::adapter::{new_session_id, new_vendor_session_id};
use dardanus_adapter_claude::session::now;
use dardanus_adapter_claude::structured::{ChatAttachment, ChatMessage, ChatRequest, ChatSession};
use dardanus_adapter_claude::vendor;
use dardanus_core::{
    Event, EventKind, EventStream, InteractionAnswer, InteractionRequest, Profile, ProfileId, Project, ProjectId,
    ProviderId, RateLimit, RequestId, SendOutcome, Session, SessionHandle, SessionId, SessionStatus, StartSession,
    TransportKind, VendorSessionRef,
};
use dardanus_store::InteractionState;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::ops::ProfileOp;
use crate::profiles::{get_profile, is_removed};
use crate::runtime::{CommandError, Runtime};

/// Timeline batches are at least this far apart (brief §6.2).
const FRAME: Duration = Duration::from_millis(16);
/// Longest title kept.
const MAX_TITLE: usize = 200;
/// Largest message text one `session_send` takes (the attachments are capped apart).
pub const MAX_SEND_BYTES: usize = 256 << 10;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn options_key(id: &SessionId) -> String {
    format!("chat.options.{id}")
}

/// An open chat (its process may or may not run).
pub struct LiveSession {
    pub id: SessionId,
    pub chat: Arc<ChatSession>,
    pub handle: Arc<dyn SessionHandle>,
    timeline: Mutex<Option<Channel<Vec<Event>>>>,
    /// Open cards by id (for the store projection and `interaction_answer`).
    requests: Mutex<HashMap<RequestId, InteractionRequest>>,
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

    /// True when no CLI process runs for the chat.
    pub(crate) fn has_exited(&self) -> bool {
        !self.chat.is_running()
    }

    pub(crate) async fn wait_exited(&self, timeout: Duration) -> bool {
        self.chat.wait_stopped(timeout).await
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

    /// Chats with a CLI process running.
    pub fn running(&self) -> usize {
        lock(&self.live).values().filter(|s| s.chat.is_running()).count()
    }

    pub fn get(&self, id: &SessionId) -> Result<Arc<LiveSession>, CommandError> {
        lock(&self.live)
            .get(id)
            .cloned()
            .ok_or_else(|| CommandError::refused("notRunning", format!("chat {id} is not open")))
    }

    fn find(&self, id: &SessionId) -> Option<Arc<LiveSession>> {
        lock(&self.live).get(id).cloned()
    }

    fn insert(&self, s: Arc<LiveSession>) {
        lock(&self.live).insert(s.id.clone(), s);
    }

    fn remove(&self, id: &SessionId) -> Option<Arc<LiveSession>> {
        lock(&self.live).remove(id)
    }

    fn owner_of(&self, request: &RequestId) -> Option<Arc<LiveSession>> {
        lock(&self.live).values().find(|s| lock(&s.requests).contains_key(request)).cloned()
    }
}

/// The chat's launch options (spec §4); `None` leaves the CLI's default.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatOptions {
    pub model: Option<String>,
    /// `default`, `acceptEdits` or `plan`.
    pub permission_mode: Option<String>,
    pub effort: Option<String>,
}

/// What `session_start` returns.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SessionStarted {
    pub session_id: SessionId,
}

/// One attachment as the UI sends it.
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SendAttachment {
    pub name: String,
    pub media_type: String,
    pub data_base64: String,
}

/// One composer message (spec §4 `session_send`).
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SendMessage {
    pub text: String,
    #[serde(default)]
    pub attachments: Vec<SendAttachment>,
}

/// The result of a send.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SendResult {
    /// "sent", "queued" (a turn runs or a card is open: the CLI queues it) or "held"
    /// (nothing was written; `reason` says why).
    pub outcome: SendKind,
    /// Whether the message was written to the CLI.
    pub written: bool,
    /// Why it was held: "internalError".
    pub reason: Option<String>,
    /// Notes about the text (none for chats today; kept for the composer).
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
    /// No process runs for the chat any more.
    pub exited: bool,
}

/// Where a model or permission-mode change took effect.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    /// "now" (the running process took it) or "nextStart".
    pub applied: String,
}

fn send_result(outcome: SendOutcome) -> SendResult {
    match outcome {
        SendOutcome::Sent => SendResult { outcome: SendKind::Sent, written: true, reason: None, warnings: vec![] },
        SendOutcome::Queued => SendResult { outcome: SendKind::Queued, written: true, reason: None, warnings: vec![] },
        SendOutcome::Held(code) => {
            SendResult { outcome: SendKind::Held, written: false, reason: Some(code), warnings: vec![] }
        }
    }
}

/// A chat title from the first prompt: its first line, trimmed and shortened.
fn title_from(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let mut t: String = line.chars().filter(|c| !c.is_control()).take(80).collect();
    if line.chars().count() > 80 {
        t.push('…');
    }
    t
}

/// Applies one event to the store; returns it with its `seq` (transient events are not
/// stored and keep `seq` 0).
fn persist(rt: &Runtime, live: &LiveSession, mut e: Event) -> Event {
    if e.kind.is_transient() {
        return e;
    }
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
                // The chat checked the id (a UUID from the CLI's own stdout); checked again
                // here because a later resume runs what is stored.
                if let Some(vid) = e.payload["vendorSessionId"].as_str().and_then(vendor::session_id)
                    && let Some(mut s) = db.get_session(&live.id)?
                {
                    let current = s.current_vendor_session().and_then(|v| vendor::session_id(&v.vendor_session_id));
                    if current.as_deref() != Some(vid.as_str()) {
                        s.vendor_sessions.push(VendorSessionRef {
                            vendor_session_id: vid,
                            transcript_path: None,
                            started_at: e.ts,
                        });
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
                    let state = match &e.kind {
                        EventKind::InteractionAnswered => InteractionState::Answered,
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
            EventKind::UserPrompt => {
                if let Some(text) = e.payload["text"].as_str() {
                    db.index_text(&live.id, e.seq, text)?;
                    if let Some(s) = db.get_session(&live.id)?
                        && s.title.trim().is_empty()
                    {
                        let t = title_from(text);
                        if !t.is_empty() {
                            db.set_session_title(&live.id, &t)?;
                        }
                    }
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

/// Reads a chat's events into the store and the timeline until the chat closes.
async fn pump(rt: Arc<Runtime>, live: Arc<LiveSession>, mut events: EventStream) {
    while let Some(first) = events.next().await {
        let mut batch = vec![first];
        let deadline = tokio::time::Instant::now() + FRAME;
        while let Ok(Some(e)) = tokio::time::timeout_at(deadline, events.next()).await {
            batch.push(e);
        }
        let (rt2, live2) = (Arc::clone(&rt), Arc::clone(&live));
        let stored = tauri::async_runtime::spawn_blocking(move || {
            batch.into_iter().map(|e| persist(&rt2, &live2, e)).collect::<Vec<_>>()
        })
        .await
        .unwrap_or_default();
        live.send_timeline(&stored);
    }
    tracing::debug!(session = %live.id, "chat pipeline ended");
}

fn register(rt: &Arc<Runtime>, chat: ChatSession, on_events: Option<Channel<Vec<Event>>>) -> Arc<LiveSession> {
    let chat = Arc::new(chat);
    let handle: Arc<dyn SessionHandle> = Arc::clone(&chat) as Arc<dyn SessionHandle>;
    let id = chat.session_id().clone();
    let events = chat.events();
    let live = Arc::new(LiveSession {
        id,
        chat,
        handle,
        timeline: Mutex::new(on_events),
        requests: Mutex::new(HashMap::new()),
    });
    rt.sessions.insert(Arc::clone(&live));
    tauri::async_runtime::spawn(pump(Arc::clone(rt), Arc::clone(&live), events));
    live
}

fn check_launchable_profile(rt: &Runtime, profile: &ProfileId) -> Result<(), CommandError> {
    if is_removed(rt, profile) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed; its history is read-only"));
    }
    if rt.terminals.login_of(profile).is_some() {
        return Err(CommandError::refused("signInRunning", "finish the sign-in first"));
    }
    Ok(())
}

fn load_options(rt: &Runtime, id: &SessionId) -> ChatOptions {
    rt.store
        .setting_get(&options_key(id))
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

fn save_options(rt: &Runtime, id: &SessionId, o: &ChatOptions) {
    if let Ok(v) = serde_json::to_value(o)
        && let Err(e) = rt.store.setting_set(&options_key(id), &v)
    {
        tracing::warn!(error = %e, "cannot save the chat options");
    }
}

fn start_request(session: Session, profile: Profile, project: Project, o: &ChatOptions) -> StartSession {
    StartSession {
        session,
        profile,
        project,
        worktree: None,
        permission_mode: o.permission_mode.clone(),
        model: o.model.clone(),
        effort: o.effort.clone(),
        cols: 120,
        rows: 30,
    }
}

/// Starts a new chat of `profile_id` in `project_id`: refused with `trustRequired` when
/// the folder is not trusted (or what it runs changed), and with the adapter's codes when
/// the bridge is down, the CLI is below the gate, the profile is not signed in, the
/// identity check fails or a limit is reached. Events arrive on `on_events` in batches;
/// each stored event carries its `seq`.
#[tauri::command]
#[specta::specta]
pub async fn session_start(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    profile_id: ProfileId,
    options: ChatOptions,
    on_events: Channel<Vec<Event>>,
) -> Result<SessionStarted, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    // No logout, removal or sign-in of the profile while it starts (ops.rs).
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Launch)?;
    check_launchable_profile(&rt, &profile_id)?;
    let (profile, project, session, trusted) = {
        let rt = Arc::clone(&rt);
        let (profile_id, project_id) = (profile_id.clone(), project_id.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<_, CommandError> {
            let db = rt.db()?;
            let profile = get_profile(&rt, &profile_id)?;
            let project = db
                .get_project(&project_id)?
                .ok_or_else(|| CommandError::not_found(format!("no project {project_id}")))?;
            // The trust gate before anything is stored (the launch checks it again).
            let trusted = crate::trust::require_trusted(&rt, &project)?;
            let ts = now();
            let session = Session {
                id: new_session_id()?,
                provider_id: ProviderId::new(dardanus_adapter_claude::PROVIDER_ID),
                profile_id: profile.id.clone(),
                project_id: project.id.clone(),
                worktree_id: None,
                transport: TransportKind::StreamJson,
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
            Ok((profile, project, session, trusted))
        })
        .await
        .map_err(CommandError::join)??
    };
    let id = session.id.clone();
    let opened = rt.adapter.open_chat(ChatRequest {
        start: start_request(session, profile, project, &options),
        trusted_fingerprint: Some(trusted),
        resume: false,
    });
    let chat = match opened {
        Ok(c) => c,
        Err(e) => {
            if let Ok(db) = rt.db() {
                let _ = db.delete_session(&id);
            }
            return Err(e.into());
        }
    };
    let live = register(&rt, chat, Some(on_events));
    if let Err(e) = live.chat.launch().await {
        // A refused start leaves no row and no open chat behind.
        live.chat.close().await;
        rt.sessions.remove(&id);
        if let Ok(db) = rt.db() {
            let _ = db.delete_session(&id);
        }
        tracing::info!(error = %e, "chat start refused");
        return Err(CommandError::from_core(e));
    }
    save_options(&rt, &id, &options);
    Ok(SessionStarted { session_id: id })
}

/// The open chat of `session_id`, or the stored one opened again (after an app restart):
/// its first launch resumes the conversation. The profile, project and trust are
/// refreshed from the store either way.
async fn open_or_reopen(rt: &Arc<Runtime>, session_id: &SessionId) -> Result<Arc<LiveSession>, CommandError> {
    let (session, profile, project) = {
        let rt = Arc::clone(rt);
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
    let trusted = crate::trust::stored_fingerprint(rt, &project);
    if let Some(live) = rt.sessions.find(session_id) {
        live.chat.set_context(profile, project, trusted);
        return Ok(live);
    }
    if session.transport != TransportKind::StreamJson {
        return Err(CommandError::refused(
            "terminalSession",
            "this session ran in a terminal; it can be read but not continued as a chat",
        ));
    }
    if rt.adapter.resume_target(&session, &profile).is_none() {
        return Err(CommandError::refused("nothingToResume", "the chat has no conversation to resume"));
    }
    let options = load_options(rt, session_id);
    let chat = rt.adapter.open_chat(ChatRequest {
        start: start_request(session, profile, project, &options),
        trusted_fingerprint: trusted,
        resume: true,
    })?;
    Ok(register(rt, chat, None))
}

/// One composer message (spec §4): text and attachments (images as image blocks, PDFs and
/// text files as documents). A user action only. Starts the CLI (resuming the
/// conversation) when no process runs; while a turn runs or a card is open the CLI queues
/// it (`queued`).
#[tauri::command]
#[specta::specta]
pub async fn session_send(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    message: SendMessage,
) -> Result<SendResult, CommandError> {
    let rt = Arc::clone(&rt);
    if message.text.len() > MAX_SEND_BYTES {
        return Err(CommandError::invalid(format!("the text is longer than {} KiB", MAX_SEND_BYTES >> 10)));
    }
    let live = open_or_reopen(&rt, &session_id).await?;
    // A send that has to start the CLI is a launch (ops.rs); one into a running process is not.
    let _op = if live.chat.is_running() {
        None
    } else {
        rt.check_cdp()?;
        let profile = live.chat.profile_id().clone();
        check_launchable_profile(&rt, &profile)?;
        Some(rt.profile_ops.begin(&profile, ProfileOp::Launch)?)
    };
    let msg = ChatMessage {
        text: message.text,
        attachments: message
            .attachments
            .into_iter()
            .map(|a| ChatAttachment { name: a.name, media_type: a.media_type, data_base64: a.data_base64 })
            .collect(),
    };
    let outcome = live.chat.send(msg).await.map_err(CommandError::from_core)?;
    Ok(send_result(outcome))
}

/// The control-protocol interrupt, only while a turn runs (once per turn).
#[tauri::command]
#[specta::specta]
pub async fn session_interrupt(rt: State<'_, Arc<Runtime>>, session_id: SessionId) -> Result<(), CommandError> {
    let live = rt.sessions.get(&session_id)?;
    live.handle.interrupt().await.map_err(CommandError::from_core)
}

/// Stop: the interrupt while a turn runs, then the CLI's input ends and it exits (open
/// cards are denied); after a bounded wait the job object ends it. `force` (the second,
/// explicit click) ends the process tree at once. The chat stays open: the next message
/// resumes it.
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

/// The chat's model: a control request while its process runs, otherwise from the next
/// start (`applied`). `null` returns to the CLI's default at the next start.
#[tauri::command]
#[specta::specta]
pub async fn session_set_model(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    model: Option<String>,
) -> Result<ApplyResult, CommandError> {
    let rt = Arc::clone(&rt);
    let live = open_or_reopen(&rt, &session_id).await?;
    let applied = live.chat.set_model(model.clone()).await.map_err(CommandError::from_core)?;
    let mut o = load_options(&rt, &session_id);
    o.model = model;
    save_options(&rt, &session_id, &o);
    Ok(ApplyResult { applied: applied.as_str().to_string() })
}

/// The chat's permission mode (`default`, `acceptEdits`, `plan`): a control request while
/// its process runs, otherwise from the next start.
#[tauri::command]
#[specta::specta]
pub async fn session_set_permission_mode(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    mode: String,
) -> Result<ApplyResult, CommandError> {
    let rt = Arc::clone(&rt);
    let live = open_or_reopen(&rt, &session_id).await?;
    let applied = live.chat.set_permission_mode(&mode).await.map_err(CommandError::from_core)?;
    let mut o = load_options(&rt, &session_id);
    o.permission_mode = Some(mode);
    save_options(&rt, &session_id, &o);
    Ok(ApplyResult { applied: applied.as_str().to_string() })
}

/// Re-attaches the timeline after a UI reload: stored events after `after_seq`, then live
/// ones (dedupe by `seq`; transient deltas are live only and carry `seq` 0). Works for
/// open and closed chats; true while the chat's process runs.
#[tauri::command]
#[specta::specta]
pub async fn session_attach_events(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    after_seq: u64,
    on_events: Channel<Vec<Event>>,
) -> Result<bool, CommandError> {
    let rt = Arc::clone(&rt);
    let live = rt.sessions.find(&session_id);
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
    Ok(live.is_some_and(|l| l.chat.is_running()))
}

/// Renames a chat (1-200 printable characters).
#[tauri::command]
#[specta::specta]
pub async fn chat_rename(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    title: String,
) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    let title = title.trim().to_string();
    if title.is_empty() || title.chars().count() > MAX_TITLE || title.chars().any(char::is_control) {
        return Err(CommandError::invalid(format!("the title must be 1-{MAX_TITLE} printable characters")));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let db = rt.db()?;
        db.get_session(&session_id)?.ok_or_else(|| CommandError::not_found(format!("no session {session_id}")))?;
        db.set_session_title(&session_id, &title)?;
        Ok(())
    })
    .await
    .map_err(CommandError::join)?
}

/// Open interaction cards of one chat, or of all chats (the Inbox).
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

/// The user's answer on a full card (spec §3). `optionId: null` denies, with `message`
/// as the reason Claude sees.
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
        .ok_or_else(|| CommandError::refused("notOpen", "the request is no longer open"))?;
    live.handle.answer(request_id, answer).await.map_err(CommandError::from_core)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn send_outcomes_map_to_results() {
        assert_eq!(
            send_result(SendOutcome::Sent),
            SendResult { outcome: SendKind::Sent, written: true, reason: None, warnings: vec![] }
        );
        assert_eq!(send_result(SendOutcome::Queued).outcome, SendKind::Queued);
        assert!(send_result(SendOutcome::Queued).written, "the CLI queues it");
        assert_eq!(
            send_result(SendOutcome::Held("internalError".into())),
            SendResult {
                outcome: SendKind::Held,
                written: false,
                reason: Some("internalError".into()),
                warnings: vec![]
            }
        );
    }

    #[test]
    fn titles_come_from_the_first_line() {
        assert_eq!(title_from("\n  fix the build\nmore"), "fix the build");
        assert_eq!(title_from(""), "");
        let long = "x".repeat(100);
        assert_eq!(title_from(&long).chars().count(), 81);
    }

    #[test]
    fn chat_options_serialize_camel_case() {
        let o = ChatOptions { model: None, permission_mode: Some("plan".into()), effort: None };
        assert_eq!(
            serde_json::to_value(&o).unwrap(),
            serde_json::json!({ "model": null, "permissionMode": "plan", "effort": null })
        );
        let m: SendMessage = serde_json::from_value(serde_json::json!({ "text": "hi" })).unwrap();
        assert!(m.attachments.is_empty());
    }
}
