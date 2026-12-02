//! Starting, sending to, interrupting and stopping a chat; reopening a stored chat on
//! its first action after an app restart.

use super::*;
use monolith_adapter_claude::structured::{SentMessage, UserAction};

/// What `session_start` returns.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SessionStarted {
    pub session_id: SessionId,
    /// The chat is the first one in a worktree whose setup is due (the worktree was made while the
    /// project had a command, which still has one, and the setup has not started): the window opens
    /// it in a terminal tab (`shell_open_setup`).
    pub setup: Option<WorktreeId>,
}

/// One attachment as the UI sends it.
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SendAttachment {
    pub name: String,
    pub media_type: String,
    pub data_base64: String,
}

/// One composer message (`session_send`).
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
    /// Why it was held: "internalError".
    pub reason: Option<String>,
    /// The item id of the message's `userPrompt` event: the composer's bubble is confirmed
    /// by it. `None` when nothing was written (`held`).
    pub item_id: Option<String>,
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

pub(super) fn send_result(sent: SentMessage) -> SendResult {
    let item_id = sent.item_id.map(|id| id.as_str().to_string());
    match sent.outcome {
        SendOutcome::Sent => SendResult { outcome: SendKind::Sent, reason: None, item_id },
        SendOutcome::Queued => SendResult { outcome: SendKind::Queued, reason: None, item_id },
        SendOutcome::Held(code) => SendResult { outcome: SendKind::Held, reason: Some(code), item_id: None },
    }
}

/// A chat title from the first prompt: its first line, trimmed and shortened.
pub(super) fn title_from(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let mut t: String = line.chars().filter(|c| !c.is_control()).take(80).collect();
    if line.chars().count() > 80 {
        t.push('…');
    }
    t
}

pub(crate) fn check_launchable_profile(rt: &Runtime, profile: &ProfileId) -> Result<(), CommandError> {
    if is_removed(rt, profile) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed; its history is read-only"));
    }
    if rt.terminals.login_of(profile).is_some() {
        return Err(CommandError::refused("signInRunning", "finish the sign-in first"));
    }
    Ok(())
}

pub(super) fn chat_request(
    session: Session,
    profile: Profile,
    project: Project,
    worktree: Option<Worktree>,
    o: &ChatOptions,
    trusted: Option<String>,
    resume: bool,
) -> ChatRequest {
    ChatRequest {
        start: start_request(session, profile, project, worktree, o),
        trusted_fingerprint: trusted,
        resume,
        ultracode: o.ultracode == Some(true),
        // A chat opens without the bypass opt-in (never a default); a reopen restores
        // the stored one (`open_or_reopen`).
        bypass_opt_in: false,
        add_dirs: o.add_dirs.clone().unwrap_or_default(),
        // What the user turned off for this chat.
        extensions: o.extensions.clone().unwrap_or_default(),
        probe: false,
    }
}

pub(super) fn start_request(
    session: Session,
    profile: Profile,
    project: Project,
    worktree: Option<Worktree>,
    o: &ChatOptions,
) -> StartSession {
    StartSession {
        session,
        profile,
        project,
        worktree,
        permission_mode: o.permission_mode.clone(),
        model: o.model.clone(),
        effort: o.effort.clone(),
    }
}

/// Starts a new chat of `profile_id` in `project_id`, in the Monolith worktree
/// `worktree_id` when given (the chat's cwd is its place in the worktree): refused
/// with `trustRequired` when the folder (the worktree's own, for a worktree chat) is not
/// trusted (or what it runs changed), with `worktreeRemoved` / `worktreeMissing` /
/// `worktreeBusy` for a worktree that cannot take chats, and with the adapter's codes
/// when the bridge is down, the CLI is below the gate, the profile is not signed in, the
/// identity check fails or a limit is reached. Events arrive on `on_events` in batches;
/// each stored event carries its `seq`. `handoff_from`: the chat whose summary this one starts
/// with (its own project and worktree, under the organization gate
/// `continueNotAllowed`); the UI sends the summary on the same click, and the source gets its
/// `handedOff` divider. `bypass`: the user turned Bypass permissions on for this new chat in
/// Monolith's own question (hard constraint 7: per chat, never a default): the chat starts with its
/// opt-in, and so with the flag that lets it switch to and from Bypass at once, in the mode of
/// `options` (Bypass, or another mode picked after the opt-in), where the policy read now for its
/// folder allows it (`bypassUnavailable` otherwise); never for a hand-off. Bypass without it is
/// refused.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn session_start(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    profile_id: ProfileId,
    options: ChatOptions,
    worktree_id: Option<WorktreeId>,
    handoff_from: Option<SessionId>,
    bypass: bool,
    on_events: Channel<Vec<Event>>,
) -> Result<SessionStarted, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    check_start_bypass(&options, bypass, handoff_from.is_some())?;
    // No logout, removal or sign-in of the profile while it starts (ops.rs).
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Launch)?;
    check_launchable_profile(&rt, &profile_id)?;
    let in_worktree = worktree_id.clone();
    let (profile, project, worktree, session, trusted) = {
        let rt = Arc::clone(&rt);
        let (profile_id, project_id, handoff_from) = (profile_id.clone(), project_id.clone(), handoff_from.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<_, CommandError> {
            let db = rt.db()?;
            let profile = get_profile(&rt, &profile_id)?;
            let project = db
                .get_project(&project_id)?
                .ok_or_else(|| CommandError::not_found(format!("no project {project_id}")))?;
            let worktree = worktree_id.as_ref().map(|id| crate::worktrees::usable(&rt, &project, id)).transpose()?;
            let fork = handoff_from
                .map(|source| super::handoff::origin_of(&rt, &source, &profile, &project.id, worktree_id.as_ref()))
                .transpose()?;
            // The trust gate before anything is stored (the launch checks it again); a
            // worktree asks for its own.
            let trusted = crate::trust::require_trusted_in(&rt, &project, worktree.as_ref())?;
            // Bypass where the policy of the chat's folder allows it (every launch checks again).
            if bypass {
                let folder = worktree.as_ref().map_or_else(|| project.path.clone(), Worktree::chat_dir);
                let view = rt.adapter.policy_view_blocking(&profile, Some((&project.id, &folder)), None);
                if let Some(b) = monolith_adapter_claude::bypass::policy_block(&view) {
                    return Err(CommandError::refused("bypassUnavailable", b.message()));
                }
            }
            let ts = now();
            let session = Session {
                id: new_session_id()?,
                provider_id: ProviderId::new(monolith_adapter_claude::PROVIDER_ID),
                profile_id: profile.id.clone(),
                project_id: project.id.clone(),
                worktree_id: worktree.as_ref().map(|w| w.id.clone()),
                vendor_sessions: vec![VendorSessionRef {
                    vendor_session_id: new_vendor_session_id(),
                    transcript_path: None,
                    started_at: ts,
                    profile_id: Some(profile.id.clone()),
                }],
                // A hand-off goes on with its source's work, under its name; any other chat is
                // named by its first message.
                title: fork.as_ref().map(|f| f.parent_title.clone()).unwrap_or_default(),
                status: SessionStatus::Starting,
                parent_session_id: fork.as_ref().map(|f| f.parent.clone()),
                created_at: ts,
                archived: false,
                // The identity this chat starts under (the launch checks the sign-in
                // against the same pin).
                started_identity: super::identity::current(&profile),
                fork,
                moves: Vec::new(),
            };
            db.upsert_session(&session)?;
            Ok((profile, project, worktree, session, trusted))
        })
        .await
        .map_err(CommandError::join)??
    };
    let id = session.id.clone();
    let target = profile.clone();
    // A new chat starts with the bypass opt-in only when its own question gave it (never a default).
    let opened = rt.adapter.open_chat(ChatRequest {
        bypass_opt_in: bypass,
        ..chat_request(session, profile, project, worktree, &options, Some(trusted), false)
    });
    let chat = match opened {
        Ok(c) => c,
        Err(e) => {
            if let Ok(db) = rt.db() {
                let _ = crate::attachments::delete_chat(&rt.adapter.config().paths, db, &profile_id, &id);
            }
            return Err(e.into());
        }
    };
    // The chat's options and its opt-in are stored before it launches: whatever reads the chat
    // while it starts (the side bar's list, a view that attaches, `session_options`) finds the
    // mode and the opt-in it starts with. A refused start takes them back with the chat.
    save_options(&rt, &id, &options);
    if bypass && let Err(e) = super::bypass::save_bypass(&rt, &id, true) {
        tracing::warn!(error = %e.message, "cannot keep the new chat's bypass opt-in");
    }
    let live = register(&rt, chat, Some(on_events));
    // At the profile cap, the oldest idle chat of the same account makes room, inside this
    // click, and the launch runs once more (automatic eviction).
    let by = UserAction::clicked("session_start");
    let mut launched = live.chat.launch().await;
    if is_cap(&launched)
        && let Some(victim) = eviction_candidate(&rt, &profile_id, &id)
        && victim.chat.evict(&by, &id, None).await
    {
        victim.wait_exited(rt.adapter.config().session.close_wait()).await;
        launched = live.chat.launch().await;
    }
    if let Err(e) = launched {
        // A refused start leaves no row and no open chat behind.
        live.chat.close().await;
        rt.sessions.remove(&id);
        if let Ok(db) = rt.db() {
            let _ = crate::attachments::delete_chat(&rt.adapter.config().paths, db, &profile_id, &id);
        }
        forget_start(&rt, &id);
        tracing::info!(error = %e, "chat start refused");
        return Err(launch_refusal(&rt, &profile_id, CommandError::from_core(e)));
    }
    // The project remembers the account its last chat started under.
    crate::accounts::remember_project(&rt, &project_id, &profile_id);
    if let Some(source) = &handoff_from {
        super::handoff::record_handed_off(&rt, source, &id, &target);
    }
    let setup = crate::worktree_setup::setup_due(&rt.store, &project_id, in_worktree.as_ref());
    Ok(SessionStarted { session_id: id, setup })
}

/// A refused start's stored options and opt-in go with its chat.
fn forget_start(rt: &Runtime, id: &SessionId) {
    let _ = rt.store.setting_delete(&super::options::options_key(id));
    let _ = super::bypass::forget_bypass(rt, id);
}

/// A new chat's Bypass: only with the opt-in its own dialog gave (`bypass`), and never for a
/// hand-off, whose chat is another chat's continuation.
fn check_start_bypass(options: &ChatOptions, bypass: bool, handoff: bool) -> Result<(), CommandError> {
    let wants = options.permission_mode.as_deref() == Some(monolith_adapter_claude::bypass::BYPASS_MODE);
    if wants && !bypass {
        return Err(CommandError::invalid(
            "a new chat starts in Bypass permissions only after its own confirmation dialog",
        ));
    }
    if bypass && handoff {
        return Err(CommandError::invalid("a hand-off's chat does not start in Bypass permissions"));
    }
    Ok(())
}

/// The open chat of `session_id`, or the stored one opened again (after an app restart):
/// its first launch resumes the conversation. The profile, project and trust are
/// refreshed from the store either way.
pub(crate) async fn open_or_reopen(
    rt: &Arc<Runtime>,
    session_id: &SessionId,
) -> Result<Arc<LiveSession>, CommandError> {
    let (session, profile, project, worktree, trusted) = {
        let rt = Arc::clone(rt);
        let id = session_id.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<_, CommandError> {
            let db = rt.db()?;
            let session = db.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            let profile = get_profile(&rt, &session.profile_id)?;
            let project = db
                .get_project(&session.project_id)?
                .ok_or_else(|| CommandError::not_found(format!("no project {}", session.project_id)))?;
            // A chat in a removed worktree can only be read.
            let worktree =
                session.worktree_id.as_ref().map(|w| crate::worktrees::usable(&rt, &project, w)).transpose()?;
            // The folder's trust, and the session mods' when the user trusted them.
            let trusted = crate::trust::trusted_for(&rt, &project, &session);
            Ok((session, profile, project, worktree, trusted))
        })
        .await
        .map_err(CommandError::join)??
    };
    if let Some(live) = rt.sessions.find(session_id) {
        live.chat.set_context(profile, project, trusted);
        return Ok(live);
    }
    if rt.adapter.resume_target(&session, &profile).is_none() {
        return Err(CommandError::refused("nothingToResume", "the chat has no conversation to resume"));
    }
    let options = load_options(rt, session_id);
    let bypass = super::bypass::load_bypass(&rt.store, session_id);
    let chat = rt.adapter.open_chat(ChatRequest {
        bypass_opt_in: bypass,
        ..chat_request(session, profile, project, worktree, &options, trusted, true)
    })?;
    // A view attached before the chat opened (after an app restart) gets its live events:
    // the registry hands it the waiting channel.
    Ok(register(rt, chat, None))
}

/// One composer message: text and attachments (images as image blocks, PDFs and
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
    let by = UserAction::clicked("session_send");
    // A chat without a title is named after this message (`name_chat`).
    let untitled = {
        let (rt, id) = (Arc::clone(&rt), session_id.clone());
        tauri::async_runtime::spawn_blocking(move || {
            rt.db().ok().and_then(|db| db.get_session(&id).ok().flatten()).is_some_and(|s| s.title.trim().is_empty())
        })
        .await
        .unwrap_or(false)
    };
    // A send that has to start the CLI is a launch (ops.rs); one into a running process is not.
    let _op = if live.chat.is_running() {
        None
    } else {
        rt.check_cdp()?;
        let profile = live.chat.profile_id().clone();
        check_launchable_profile(&rt, &profile)?;
        let op = rt.profile_ops.begin(&profile, ProfileOp::Launch)?;
        // A branch that still forks its parent needs the parent quiet. A chat that moved
        // to this account has its conversation's copy here, copied again when it went.
        {
            let (rt, id) = (Arc::clone(&rt), session_id.clone());
            tauri::async_runtime::spawn_blocking(move || {
                super::branch::check_pending_fork(&rt, &id)?;
                super::continue_in::ensure_staged(&rt, &UserAction::clicked("session_send"), &id)
            })
            .await
            .map_err(CommandError::join)??;
        }
        Some(op)
    };
    let msg = ChatMessage {
        text: message.text,
        attachments: message
            .attachments
            .into_iter()
            .map(|a| ChatAttachment { name: a.name, media_type: a.media_type, data_base64: a.data_base64 })
            .collect(),
    };
    let profile = live.chat.profile_id().clone();
    let first_text = untitled.then(|| msg.text.clone());
    // A turn that begins while the app ends would be cut off unseen (quit.rs).
    rt.check_not_ending()?;
    // At the profile cap (the send had to start the CLI; nothing was written), the oldest
    // idle chat of the same account makes room inside this click and the send runs once
    // more (automatic eviction).
    let mut sent = live.chat.send_message(msg.clone()).await;
    if is_cap(&sent)
        && let Some(victim) = eviction_candidate(&rt, &profile, &session_id)
    {
        let title = rt.db().ok().and_then(|db| db.get_session(&session_id).ok().flatten()).map(|s| s.title);
        if victim.chat.evict(&by, &session_id, title.as_deref()).await {
            victim.wait_exited(rt.adapter.config().session.close_wait()).await;
            sent = live.chat.send_message(msg).await;
        }
    }
    let sent = sent.map_err(|e| launch_refusal(&rt, &profile, CommandError::from_core(e)))?;
    // The message went to the CLI: the same send asks it for the chat's title.
    if let Some(text) = first_text
        && !matches!(sent.outcome, SendOutcome::Held(_))
    {
        tauri::async_runtime::spawn(name_chat(rt, Arc::clone(&live), by, text));
    }
    Ok(send_result(sent))
}

/// Whether a generated title replaces the stored one: only no title, or the first line of the
/// message it was made of (`placeholder`); a title the user gave stays.
fn takes_generated(stored: &str, placeholder: &str) -> bool {
    stored.trim().is_empty() || stored == placeholder
}

/// Names an untitled chat after its first message, as part of the user's send of it (`by`):
/// the CLI makes a title and keeps it as its own ([`ChatSession::generate_title`], once
/// per chat, never retried). The chat takes it unless the user renamed it meanwhile: its
/// stored title is still empty or the first line of that message (the placeholder the
/// pipeline stores, [`title_from`]), and a `chatRenamed {source: "generated"}` moves the
/// sidebar, the tab and the header. Without a title only the log says so.
async fn name_chat(rt: Arc<Runtime>, live: Arc<LiveSession>, by: UserAction, text: String) {
    let Some(title) = live.chat.generate_title(&by, &text).await else { return };
    let _naming = live.naming.lock().await;
    if live.renamed.load(Ordering::Acquire) {
        tracing::info!(session = %live.id, "the user renamed the chat; the generated title is dropped");
        return;
    }
    let placeholder = title_from(&text);
    let kept = {
        let (rt, id, title) = (Arc::clone(&rt), live.id.clone(), title.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<bool, CommandError> {
            Ok(rt.db()?.set_session_title_if(&id, &title, |stored| takes_generated(stored, &placeholder))?)
        })
        .await
        .map_err(CommandError::join)
        .and_then(|r| r)
    };
    match kept {
        Ok(true) => live.chat.keep_generated_title(&title),
        Ok(false) => tracing::info!(session = %live.id, "the chat has another title; the generated one is dropped"),
        Err(e) => tracing::info!(session = %live.id, error = %e, "cannot keep the generated title"),
    }
}

/// A launch the profile cap refused (`profileBusy`).
pub(super) fn is_cap<T>(r: &Result<T, monolith_core::CoreError>) -> bool {
    r.as_ref().err().and_then(monolith_adapter_claude::adapter::error_code) == Some("profileBusy")
}

/// The chat automatic eviction closes for a launch of `profile` the cap refused:
/// the oldest chat of that same account that passes the shared close predicate
/// (`may_close`: no turn, card, pending request, background task, watcher, wakeup or cron),
/// never the chat that needs the room. Never a chat of another account (hard constraint 5).
pub(super) fn eviction_candidate(rt: &Runtime, profile: &ProfileId, except: &SessionId) -> Option<Arc<LiveSession>> {
    idle_chats(rt, profile).into_iter().find(|c| &c.session_id != except).and_then(|c| rt.sessions.find(&c.session_id))
}

/// The profile cap refused the user's launch (`profileBusy`): when chats of that
/// same account may be closed (`may_close`), the refusal says so (`profileCap`) and the
/// UI lists them (`profile_idle_chats`) with "Stop idle chats of <account>"; otherwise it
/// stays `profileBusy`. Nothing closes here: only the user's click does.
pub(super) fn launch_refusal(rt: &Runtime, profile: &ProfileId, e: CommandError) -> CommandError {
    if e.code.as_deref() != Some("profileBusy") {
        return e;
    }
    cap_refusal(idle_chats(rt, profile).len(), e)
}

fn cap_refusal(closable: usize, e: CommandError) -> CommandError {
    if closable == 0 {
        return e;
    }
    CommandError::refused(
        "profileCap",
        format!(
            "this account already runs as many chats as it may at once; {closable} of them can be stopped to make room"
        ),
    )
}

/// One chat the cap refusal offers to stop.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdleChat {
    pub session_id: SessionId,
    pub title: String,
}

/// The running chats of `profile` that pass the close predicate, oldest first.
fn idle_chats(rt: &Runtime, profile: &ProfileId) -> Vec<IdleChat> {
    let mut out: Vec<(Timestamp, IdleChat)> = rt
        .sessions
        .all()
        .into_iter()
        .filter(|s| s.chat.profile_id() == profile && s.chat.may_close())
        .map(|s| {
            let stored = rt.db().ok().and_then(|db| db.get_session(&s.id).ok().flatten());
            let created = stored.as_ref().map_or(Timestamp(0), |x| x.created_at);
            let title = stored.map(|x| x.title).unwrap_or_default();
            (created, IdleChat { session_id: s.id.clone(), title })
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.session_id.as_str().cmp(b.1.session_id.as_str())));
    out.into_iter().map(|(_, c)| c).collect()
}

/// The chats of `profile_id` that "Stop idle chats" would close now (a read; the cap
/// refusal shows them, all checked). Never chats of another account (hard constraint 5).
#[tauri::command]
#[specta::specta]
pub async fn profile_idle_chats(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
) -> Result<Vec<IdleChat>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || Ok(idle_chats(&rt, &profile_id))).await.map_err(CommandError::join)?
}

/// What "Stop idle chats of <account>" did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StopIdleResult {
    /// The chats whose process ended.
    pub stopped: Vec<SessionId>,
    /// Checked chats left running: another account's, gone, or busy again (an open card,
    /// a turn, background work) when the click came.
    pub skipped: Vec<SessionId>,
}

/// "Stop idle chats of <account>" on the cap refusal (the user's click): closes
/// the stdin of each checked chat of `profile_id` that still passes the close predicate
/// (an end of input; nothing is written), all at once, and waits for them to end (the job
/// ends what outlives the grace). The UI then retries its launch once, on the same
/// click. Approvals given in those chats are asked again when they resume (the dialog says
/// so).
#[tauri::command]
#[specta::specta]
pub async fn profile_stop_idle_chats(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    session_ids: Vec<SessionId>,
) -> Result<StopIdleResult, CommandError> {
    let by = UserAction::clicked("profile_stop_idle_chats");
    let mut closed = Vec::new();
    let mut skipped = Vec::new();
    for id in session_ids {
        match rt.sessions.find(&id) {
            Some(live) if live.chat.profile_id() == &profile_id && live.chat.close_idle(&by).await => {
                closed.push(live);
            }
            _ => skipped.push(id),
        }
    }
    // Their inputs are closed already: they end together, so one deadline bounds them all.
    let deadline = tokio::time::Instant::now() + rt.adapter.config().session.close_wait();
    for live in &closed {
        live.wait_exited(deadline.saturating_duration_since(tokio::time::Instant::now())).await;
    }
    let mut stopped = Vec::new();
    for live in closed {
        if live.has_exited() {
            stopped.push(live.id.clone());
        } else {
            skipped.push(live.id.clone());
        }
    }
    tracing::info!(profile = %profile_id, stopped = stopped.len(), skipped = skipped.len(), "stopped idle chats");
    Ok(StopIdleResult { stopped, skipped })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_chat_starts_in_bypass_only_with_its_own_opt_in() {
        let mode = |m: &str| ChatOptions { permission_mode: Some(m.into()), ..ChatOptions::default() };
        let bypass = mode(monolith_adapter_claude::bypass::BYPASS_MODE);
        let refused = check_start_bypass(&bypass, false, false).unwrap_err();
        assert!(matches!(refused.kind, crate::runtime::CommandErrorKind::InvalidValue), "{refused:?}");
        assert!(check_start_bypass(&bypass, true, false).is_ok());
        // The opt-in with another mode: the chat may switch to Bypass without asking again.
        assert!(check_start_bypass(&mode("plan"), true, false).is_ok());
        assert!(check_start_bypass(&mode("plan"), false, false).is_ok());
        // Never for a hand-off.
        assert!(check_start_bypass(&bypass, true, true).is_err());
        assert!(check_start_bypass(&mode("default"), true, true).is_err());
    }

    #[test]
    fn send_outcomes_map_to_results() {
        let sent = |outcome, id: Option<&str>| SentMessage { outcome, item_id: id.map(monolith_core::ItemId::new) };
        assert_eq!(
            send_result(sent(SendOutcome::Sent, Some("u-1"))),
            SendResult { outcome: SendKind::Sent, reason: None, item_id: Some("u-1".into()) }
        );
        let queued = send_result(sent(SendOutcome::Queued, Some("u-2")));
        assert_eq!(queued.outcome, SendKind::Queued);
        assert_eq!(queued.item_id.as_deref(), Some("u-2"), "the bubble is confirmed by this id");
        assert_eq!(
            send_result(sent(SendOutcome::Held("internalError".into()), Some("never"))),
            SendResult { outcome: SendKind::Held, reason: Some("internalError".into()), item_id: None }
        );
        // The wire shape the UI reads.
        let json = serde_json::to_value(send_result(sent(SendOutcome::Sent, Some("u-3")))).unwrap();
        assert_eq!(json["itemId"], "u-3");
    }

    #[test]
    fn the_cap_refusal_offers_stopping_only_when_chats_of_that_account_may_close() {
        let busy = || CommandError::refused("profileBusy", "the profile runs 4 sessions (the limit)");
        assert_eq!(cap_refusal(0, busy()).code.as_deref(), Some("profileBusy"), "nothing closable");
        let cap = cap_refusal(2, busy());
        assert_eq!(cap.code.as_deref(), Some("profileCap"));
        assert!(cap.message.contains('2'), "{}", cap.message);
        // Only the cap: other refusals pass through, and without closable chats it stays busy.
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let p = ProfileId::new("ab12cd34");
        assert_eq!(launch_refusal(&rt, &p, busy()).code.as_deref(), Some("profileBusy"));
        let other = CommandError::refused("notSignedIn", "x");
        assert_eq!(launch_refusal(&rt, &p, other).code.as_deref(), Some("notSignedIn"));
        assert!(idle_chats(&rt, &p).is_empty());
    }

    #[test]
    fn titles_come_from_the_first_line() {
        assert_eq!(title_from("\n  fix the build\nmore"), "fix the build");
        assert_eq!(title_from(""), "");
        let long = "x".repeat(100);
        assert_eq!(title_from(&long).chars().count(), 81);
    }

    #[test]
    fn a_generated_title_replaces_only_the_first_line_or_nothing() {
        let first = "fix the build\nit fails on CI";
        let placeholder = title_from(first);
        assert!(takes_generated("", &placeholder));
        assert!(takes_generated("  ", &placeholder));
        assert!(takes_generated(&placeholder, &placeholder), "the first line it stands in for");
        assert!(!takes_generated("Release notes", &placeholder), "the user's rename stays");
        assert!(!takes_generated("fix the build now", &placeholder));
    }
}
