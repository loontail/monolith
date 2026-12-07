//! Chats: start, send, interrupt, stop, the
//! model, permission mode, effort and Ultracode, the event pipeline into the store and the
//! timeline channel, interaction cards, renames, and each profile's model catalog.
//!
//! Every chat runs on the structured transport (`claude -p` stream-json): a
//! [`ChatSession`] per open chat, which outlives its CLI processes. Per chat, one task
//! reads the chat's events, appends the stored ones to the event log (which assigns
//! `seq`), updates the projections (status, title, vendor sessions, interactions, rate
//! limits, search text) and forwards batches to the UI's timeline channel at least 16 ms
//! apart. Transient events (streamed deltas) go to the channel only, with
//! `seq` 0. Every stdin write here comes from a user command.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use futures_util::StreamExt;
use monolith_adapter_claude::adapter::{new_session_id, new_vendor_session_id};
use monolith_adapter_claude::session::now;
use monolith_adapter_claude::structured::{ChatAttachment, ChatMessage, ChatRequest, ChatSession, EffectiveSettings};
use monolith_adapter_claude::vendor;
use monolith_core::{
    Event, EventKind, EventStream, InteractionAnswer, InteractionRequest, Profile, ProfileId, Project, ProjectId,
    ProviderId, RequestId, SendOutcome, Session, SessionHandle, SessionId, SessionStatus, StartSession,
    VendorSessionRef, Worktree, WorktreeId,
};
use monolith_store::InteractionState;
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::ops::ProfileOp;
use crate::profiles::{get_profile, is_removed};
use crate::runtime::{CommandError, Runtime};
use monolith_core::Timestamp;

pub(crate) mod attach;
pub(crate) mod branch;
pub(crate) mod bypass;
pub(crate) mod continue_in;
pub(crate) mod export;
pub(crate) mod handoff;
mod hooks;
pub(crate) mod identity;
pub(crate) mod interactions;
pub(crate) mod lifecycle;
pub(crate) mod manage;
pub(crate) mod options;
pub(crate) mod servers;
pub(crate) mod tasks;
pub(crate) mod usage;

use lifecycle::{open_or_reopen, title_from};
use options::{ChatOptions, ModelCatalog, ModelInfo, load_options, models_key, save_options};

/// Timeline batches are at least this far apart.
const FRAME: Duration = Duration::from_millis(16);
/// Longest title kept.
const MAX_TITLE: usize = 200;
/// Largest message text one `session_send` takes (the attachments are capped apart).
pub const MAX_SEND_BYTES: usize = 256 << 10;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// An open chat (its process may or may not run).
pub struct LiveSession {
    pub id: SessionId,
    pub chat: Arc<ChatSession>,
    pub handle: Arc<dyn SessionHandle>,
    timeline: Mutex<Option<Channel<Vec<Event>>>>,
    /// Open cards by id (for the store projection and `interaction_answer`).
    requests: Mutex<HashMap<RequestId, InteractionRequest>>,
    hook_runs: hooks::HookRuns,
    /// True once its pipeline stored and sent the chat's last event ([`pump`]).
    pumped: tokio::sync::watch::Sender<bool>,
    /// Held while a rename or a generated title is stored and published, so the two land in
    /// the same order in the store and on the timeline.
    naming: tokio::sync::Mutex<()>,
    /// The user renamed the chat in this run: a generated title no longer replaces its title.
    renamed: AtomicBool,
    /// What a view that attaches again replays of the running tasks' progress
    /// ([`attach::KeptProgress`]).
    progress: Mutex<attach::KeptProgress>,
}

impl LiveSession {
    /// The latest progress of each task still running, oldest first (`seq` 0: transient).
    pub(crate) fn kept_progress(&self) -> Vec<Event> {
        lock(&self.progress).all()
    }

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

    /// Waits (at most `timeout`) until the pipeline of a closed chat has handed on its last
    /// event; true when it has.
    pub(crate) async fn pumped(&self, timeout: Duration) -> bool {
        let mut rx = self.pumped.subscribe();
        tokio::time::timeout(timeout, rx.wait_for(|done| *done)).await.is_ok_and(|r| r.is_ok())
    }
}

#[derive(Default)]
pub struct SessionRegistry {
    live: Mutex<HashMap<SessionId, Arc<LiveSession>>>,
    /// Timeline channels attached to chats that are not open in this run yet (a chat
    /// opened after an app restart): the chat takes its channel when it opens.
    waiting: Mutex<HashMap<SessionId, Channel<Vec<Event>>>>,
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

    pub(crate) fn find(&self, id: &SessionId) -> Option<Arc<LiveSession>> {
        lock(&self.live).get(id).cloned()
    }

    /// Opens a chat in this run; a view that attached while it was not open (its channel
    /// waits) gets its live events from now on. Under the waiting lock, so an
    /// attach either finds the chat open or leaves its channel for it.
    fn insert(&self, s: Arc<LiveSession>) {
        let mut waiting = lock(&self.waiting);
        if let Some(channel) = waiting.remove(&s.id) {
            let mut timeline = lock(&s.timeline);
            if timeline.is_none() {
                *timeline = Some(channel);
            }
        }
        lock(&self.live).insert(s.id.clone(), s);
    }

    fn remove(&self, id: &SessionId) -> Option<Arc<LiveSession>> {
        lock(&self.live).remove(id)
    }

    fn owner_of(&self, request: &RequestId) -> Option<Arc<LiveSession>> {
        lock(&self.live).values().find(|s| lock(&s.requests).contains_key(request)).cloned()
    }
}

/// What chats left of an account that is removed: its limits, models and CLI report.
pub(crate) fn forget_account(rt: &Runtime, id: &ProfileId) -> Result<(), CommandError> {
    for key in [usage::limits_key(id), models_key(id), options::cli_report_key(id)] {
        rt.store.setting_delete(&key)?;
    }
    Ok(())
}

/// Applies one event to the store; returns it with its `seq` (transient events are not
/// stored and keep `seq` 0).
fn persist(rt: &Runtime, live: &LiveSession, mut e: Event) -> Event {
    lock(&live.progress).note(&e);
    if e.kind.is_transient() {
        return e;
    }
    if e.kind == EventKind::Other("modelsChanged".into())
        && let Ok(models) = serde_json::from_value::<Vec<ModelInfo>>(e.payload["models"].clone())
        && !models.is_empty()
    {
        // The home composer lists them before any chat of this profile runs.
        let catalog = ModelCatalog { models, updated_at: Some(e.ts) };
        if let Ok(v) = serde_json::to_value(&catalog)
            && let Err(err) = rt.store.setting_set(&models_key(live.chat.profile_id()), &v)
        {
            tracing::warn!(error = %err, "cannot keep the model catalog");
        }
    }
    if e.kind == EventKind::Other("accountPlan".into())
        && let Some(plan) = e.payload["plan"].as_str()
    {
        // The plan the CLI reported for this account. Nothing else of `account` arrives.
        crate::accounts::note_plan(rt, live.chat.profile_id(), plan, e.ts);
    }
    if e.kind == EventKind::Other("foldersChanged".into())
        && let Ok(folders) = serde_json::from_value::<Vec<String>>(e.payload["folders"].clone())
    {
        // The Folders list every later launch passes as `--add-dir` (from the user's answer
        // on an `addDirectories` option, or a removal).
        let mut o = load_options(rt, &live.id);
        o.add_dirs = (!folders.is_empty()).then_some(folders);
        save_options(rt, &live.id, &o);
    }
    if e.kind == EventKind::RateLimitUpdated || e.kind == EventKind::Other("planUsageReported".into()) {
        // The profile's plan limits: they inform only, nothing picks an account.
        usage::remember_limits(rt, live.chat.profile_id(), &e);
    }
    if e.kind == EventKind::McpStatusChanged {
        servers::remember(rt, live.chat.profile_id(), &live.id, &e);
    }
    if matches!(e.kind, EventKind::TurnCompleted | EventKind::TurnFailed)
        && let Some(at) = e.payload["credentialExpiresAt"].as_i64().filter(|t| *t > 0)
    {
        // The login's latest expected end, from the result.
        crate::profiles::note_credential_expiry(rt, live.chat.profile_id(), Timestamp(at));
    }
    if e.kind == EventKind::Other("permissionModeChanged".into()) && e.payload["reason"] == "bypassUnavailable" {
        // A launch could not use Bypass: the chat runs in Manual, and so do its
        // later launches until the user picks Bypass again.
        let mut o = load_options(rt, &live.id);
        if o.permission_mode.as_deref() == Some(monolith_adapter_claude::bypass::BYPASS_MODE) {
            o.permission_mode = e.payload["permissionMode"].as_str().map(str::to_string);
            save_options(rt, &live.id, &o);
        }
    }
    let Ok(db) = rt.db() else { return e };
    if let Err(err) = db.append_event(&mut e) {
        tracing::warn!(error = %err, "cannot append an event");
        return e;
    }
    let result: Result<(), monolith_store::StoreError> = (|| {
        match &e.kind {
            EventKind::StatusChanged => {
                if let Ok(status) = serde_json::from_value::<SessionStatus>(e.payload["status"].clone()) {
                    db.set_session_status(&live.id, status)?;
                }
            }
            EventKind::VendorSessionStarted if e.payload["main"] == true => {
                if e.payload["source"] == "init" {
                    options::remember_cli_report(rt, live.chat.profile_id(), &e);
                }
                // The chat checked the id (a UUID from the CLI's own stdout); checked again
                // here because a later resume runs what is stored.
                if let Some(vid) = e.payload["vendorSessionId"].as_str().and_then(vendor::session_id)
                    && let Some(mut s) = db.get_session(&live.id)?
                {
                    // Every transcript path is kept and the latest wins; the
                    // adapter checked it against the profile's own `projects\` folder.
                    let path = e.payload["transcriptPath"].as_str().map(std::path::PathBuf::from);
                    if s.record_vendor_session(&vid, path, e.ts, live.chat.profile_id()) {
                        db.upsert_session(&s)?;
                    }
                }
                // A moved chat's first init in its new account: the CLI took the move.
                continue_in::note_move_event(rt, db, &live.id, &e)?;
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
            EventKind::UserPrompt => {
                if let Some(text) = e.payload["text"].as_str() {
                    db.index_text(&live.id, e.seq, text)?;
                    // Its first line names an untitled chat until a generated title or the
                    // user's rename replaces it; it never replaces either.
                    let t = title_from(text);
                    if !t.is_empty() {
                        match db.set_session_title_if(&live.id, &t, |stored| stored.trim().is_empty()) {
                            Ok(_) | Err(monolith_store::StoreError::NotFound(_)) => {}
                            Err(e) => return Err(e),
                        }
                    }
                }
            }
            EventKind::TurnCompleted => {
                if let Some(text) = e.payload["lastAssistantMessage"].as_str() {
                    db.index_text(&live.id, e.seq, text)?;
                }
            }
            // A branch's fork launch takes its fork point now; a fork the CLI did
            // not make is never tried again. A move the CLI refused is marked.
            EventKind::ProcessStarted | EventKind::TurnFailed => {
                branch::note_fork_event(db, &live.id, &e)?;
                continue_in::note_move_event(rt, db, &live.id, &e)?;
            }
            EventKind::HookRun => live.hook_runs.stored(db, &live.id)?,
            _ => {}
        }
        // The images the event references: indexed, then the chat's cap.
        crate::attachments::index_event(&rt.adapter.config().paths, db, live.chat.profile_id(), &e)?;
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
        .unwrap_or_else(|e| {
            tracing::error!(session = %live.id, error = %e, "a batch of the chat's events was lost");
            Vec::new()
        });
        live.send_timeline(&stored);
        // A move the CLI refused at its first launch is taken back.
        if stored.iter().any(|e| e.kind == EventKind::TurnFailed && e.payload["subtype"] == "continueFailed") {
            continue_in::undo_refused(&rt, &live.id);
        }
        // A moved chat's copy goes once the CLI's fork carries the conversation.
        if stored.iter().any(|e| e.kind == EventKind::TurnCompleted) {
            continue_in::release_after_turn(&rt, &live.id);
        }
    }
    live.pumped.send_replace(true);
    tracing::debug!(session = %live.id, "chat pipeline ended");
}

fn register(rt: &Arc<Runtime>, chat: ChatSession, on_events: Option<Channel<Vec<Event>>>) -> Arc<LiveSession> {
    let chat = Arc::new(chat);
    let handle: Arc<dyn SessionHandle> = Arc::clone(&chat) as Arc<dyn SessionHandle>;
    let id = chat.session_id().clone();
    // The profile's last CLI report, before the chat's first launch (gating, the notice).
    options::seed_cli_report(rt, chat.profile_id());
    let events = chat.events();
    let live = Arc::new(LiveSession {
        id,
        chat,
        handle,
        timeline: Mutex::new(on_events),
        requests: Mutex::new(HashMap::new()),
        hook_runs: hooks::HookRuns::default(),
        pumped: tokio::sync::watch::channel(false).0,
        naming: tokio::sync::Mutex::new(()),
        renamed: AtomicBool::new(false),
        progress: Mutex::default(),
    });
    rt.sessions.insert(Arc::clone(&live));
    tauri::async_runtime::spawn(pump(Arc::clone(rt), Arc::clone(&live), events));
    live
}

/// Renames a chat (1-200 printable characters; bidirectional controls are dropped). The
/// stored title changes, and a `chatRenamed {title, source, cli}` event carries it:
/// an open chat publishes it through its pipeline after its running CLI got the title as
/// its own (`rename_session`, so `claude --resume <title>` finds it); a chat not open in
/// this run gets it in its event log (and on a view's waiting channel).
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
    let title = monolith_adapter_claude::stream::clean_text(&title);
    if title.is_empty() {
        return Err(CommandError::invalid(format!("the title must be 1-{MAX_TITLE} printable characters")));
    }
    // A generated title on its way stays behind the rename (`name_chat`).
    let live = rt.sessions.find(&session_id);
    let _naming = match &live {
        Some(live) => {
            let guard = live.naming.lock().await;
            live.renamed.store(true, Ordering::Release);
            Some(guard)
        }
        None => None,
    };
    {
        let rt = Arc::clone(&rt);
        let (id, title) = (session_id.clone(), title.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<(), CommandError> {
            let db = rt.db()?;
            db.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            db.set_session_title(&id, &title)?;
            Ok(())
        })
        .await
        .map_err(CommandError::join)??;
    }
    if let Some(live) = &live {
        live.chat.rename(&title).await.map_err(CommandError::from_core)?;
        return Ok(());
    }
    let payload = serde_json::json!({ "title": title, "source": "user", "cli": false });
    tauri::async_runtime::spawn_blocking(move || record_closed(&rt, &session_id, "chatRenamed", payload))
        .await
        .map_err(CommandError::join)?
}

/// An app event of a chat that is not open in this run: stored in its log, and sent to a
/// view whose channel waits for the chat.
fn record_closed(rt: &Runtime, id: &SessionId, kind: &str, payload: serde_json::Value) -> Result<(), CommandError> {
    let mut e = Event::new(id.clone(), now(), EventKind::Other(kind.into()), monolith_core::EventSource::App, payload);
    rt.db()?.append_event(&mut e)?;
    if let Some(channel) = lock(&rt.sessions.waiting).get(id)
        && channel.send(vec![e]).is_err()
    {
        tracing::debug!(session = %id, "the waiting view is gone");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::source_scan::production_sources;

    /// Hard constraint 4: everything that writes to a chat's CLI (or creates the proof of a
    /// user action, `UserAction::clicked`) is called only from a `#[tauri::command]`
    /// handler, i.e. from the user's action in the window (`app_quit` is the user's
    /// confirmed quit), or from a function that is handed that proof (a `UserAction`, by
    /// reference or moved in, which only `UserAction::clicked` makes and nothing copies). The
    /// adapter's `user_actions_come_only_from_user_entry_points` pins the other half. The scan
    /// sees every production line, also after a test item near the top of a file.
    #[test]
    fn user_actions_come_only_from_click_handlers() {
        let guarded = [
            "UserAction::clicked(",
            ".chat.launch(",
            ".chat.send(",
            ".chat.send_message(",
            ".chat.set_model(",
            ".chat.set_permission_mode(",
            ".chat.apply_settings(",
            ".chat.read(",
            ".chat.rename(",
            ".chat.generate_title(",
            ".chat.send_now(",
            ".chat.plan_usage(",
            ".chat.view_reads(",
            "ViewOpen::visible(",
            ".handle.send_input(",
            ".handle.interrupt(",
            ".handle.stop(",
            ".handle.answer(",
            ".chat.close_idle(",
            ".chat.evict(",
            ".chat.follow_tool_env(",
            ".chat.stop_task(",
            ".chat.background(",
            ".chat.task_output(",
            ".chat.cancel_queued(",
            ".chat.set_bypass_opt_in(",
            ".chat.mcp_view(",
            ".chat.mcp_enable(",
            ".chat.mcp_reconnect(",
            ".chat.choose(",
            ".chat.reload_plugins(",
            // Every library call that runs the CLI.
            ".adapter.ext_change(",
            ".adapter.ext_save_options(",
            ".adapter.ext_options(",
            ".adapter.ext_lists(",
            ".adapter.ext_probe(",
            // An account's limits and its models on the click, and its chats ended by a sign-out.
            ".adapter.usage_probe(",
            ".adapter.models_probe(",
            "stop_for_account(&rt, &by",
            // Every MCP change.
            ".adapter.ext_mcp_add(",
            ".adapter.ext_mcp_remove(",
            // Every edit of a settings file.
            "settings_files::edit(",
            // A hook kept out of its file, and a skill made, copied or removed.
            ".park_hook(",
            "skills_admin::create(",
            "skills_admin::import(",
            "skills_admin::remove(",
            // The app's own update: its package only on the user's click (the feed's version is
            // asked on its own, updates.rs).
            "update.download(",
            "start_sign_in(&rt",
        ];
        let sources = production_sources();
        let mut seen = 0;
        let mut after_a_test_item = false;
        for (path, code) in &sources {
            let lines: Vec<&str> = code.lines().collect();
            for (i, line) in lines.iter().enumerate() {
                if line.trim_start().starts_with("//") || !guarded.iter().any(|g| line.contains(g)) {
                    continue;
                }
                // The nearest function above, and the attributes right above it.
                let at = (0..=i).rev().find(|&j| {
                    let t = lines[j].trim_start();
                    let t = t.strip_prefix("pub(crate) ").or_else(|| t.strip_prefix("pub ")).unwrap_or(t);
                    t.starts_with("async fn ") || t.starts_with("fn ")
                });
                let at = at.unwrap_or_else(|| panic!("no function around {path}:{}", i + 1));
                let command = (0..at)
                    .rev()
                    .map(|j| lines[j].trim())
                    .take_while(|l| l.starts_with("#[") || l.starts_with("///"))
                    .any(|l| l == "#[tauri::command]");
                // Its signature, up to the body: a function handed the proof of the click.
                let end = (at..lines.len()).find(|&j| lines[j].trim_end().ends_with('{')).unwrap_or(at);
                let handed = lines[at..=end].iter().any(|l| l.replace("UserAction::", "").contains("UserAction"));
                let makes = line.contains("UserAction::clicked(");
                assert!(
                    command || (handed && !makes),
                    "{} is not in a #[tauri::command] handler nor handed its click ({path}:{})",
                    line.trim(),
                    i + 1
                );
                seen += 1;
                if path.contains("git_profiles") && line.contains(".chat.follow_tool_env(") {
                    after_a_test_item = true;
                }
            }
        }
        assert!(seen >= 9, "the chat's entry points were found ({seen})");
        // git_profiles/mod.rs declares a test module near its top: the call below it is seen.
        assert!(after_a_test_item, "the scan reaches past a test item at the top of a file");
    }
}
