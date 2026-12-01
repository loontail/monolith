//! "Branch chat": a new chat of the same account that continues another chat's conversation. The
//! original stays as it is.
//!
//! - `session_branch` (the chat menu's Branch chat, or Branch from here on the latest user
//!   message or under an answer, the user's click): the source must be quiet (`sourceBusy`),
//!   under the sign-in it started with (`chatIdentityChanged`), with a saved transcript of its
//!   conversation in the profile's own folder (`noTranscript`), in a trusted folder. A new row in
//!   the same profile, project and worktree records its fork origin (`Session.fork`, the
//!   parent's last seq as the fork point) and launches on the same click; its first launch
//!   passes `--resume <parent conversation> --fork-session --session-id <own>` (the adapter's
//!   init guard checks what the CLI made of it). A refused launch leaves no row. No account
//!   is chosen and none is offered; nothing is copied or staged (hard constraint 2); nothing is written
//!   to the CLI but the launch's handshake until the user sends a message (hard constraint 4: the UI sends
//!   the first message on the same click only when the user typed one).
//! - Branch from here under an earlier answer ([`branch_point`]): the main conversation's
//!   answer text, found by its item id, keeps the parent's conversation up to its transcript
//!   entry (the text's `uuid`): the origin's `resume_at`, and the first launch adds
//!   `--resume-session-at <entry>` (the CLI's truncating resume in print mode, the Agent SDK's
//!   `resumeSessionAt` with `forkSession`). Its fork point is the last stored event of what it
//!   keeps, which no launch moves. The latest turn's closing answer, with nothing of the
//!   conversation after it, is a fork of the whole conversation. Any other message (an earlier
//!   user message, a sub-agent's text, an API error sentence, a text cut short, a text stored
//!   without its entry, or one from before the chat's conversation changed) is refused with
//!   `branchPointUnavailable`.
//! - `session_lineage` and `session_lineage_events`: the parents a branch continues, oldest
//!   first, and each one's stored events up to its fork point (by reference, never copied,
//!   so a parent's retention purge applies to the branch's view too). A deleted parent keeps
//!   its title in the branch's origin, a stub for the divider.

use super::*;
use lifecycle::{SessionStarted, chat_request, check_launchable_profile, eviction_candidate, is_cap, launch_refusal};
use monolith_adapter_claude::structured::UserAction;
use monolith_core::{ForkKind, ForkOrigin};
use monolith_store::Store;
use serde_json::Value;

/// The most parents a lineage lists (a branch of a branch of …).
pub(super) const MAX_LINEAGE: usize = 8;
/// Parent events per `session_lineage_events` page.
const LINEAGE_PAGE: u32 = 2000;

/// One parent in a branch's history, oldest first ([`session_lineage`]).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LineageLink {
    /// The parent chat.
    pub session_id: SessionId,
    /// Its title now, or the one the branch kept when the parent was deleted.
    pub title: String,
    /// It is still in Monolith (a deleted parent's events are gone with it).
    pub exists: bool,
    pub archived: bool,
    /// The parent's stored events up to this seq belong to the branch's history.
    pub up_to_seq: u64,
    /// When the chat after it in the list was branched from it.
    pub at: Timestamp,
    pub kind: ForkKind,
}

/// One page of a parent's events for the lineage view.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LineagePage {
    pub events: Vec<Event>,
    /// More events follow (ask again after the last one's `seq`).
    pub more: bool,
}

/// The new chat a branch creates, before it launches.
pub(super) struct BranchPlan {
    pub session: Session,
    pub profile: Profile,
    pub project: Project,
    pub worktree: Option<Worktree>,
    pub trusted: String,
    pub options: ChatOptions,
}

/// A source chat that is in the middle of something: a launch, a turn, an open card, or a
/// control request on its way. Its transcript may be mid-write, and a fork of it could load
/// it cut short.
pub(super) fn source_busy(live: &LiveSession) -> bool {
    matches!(live.chat.state(), "starting" | "working" | "needsYou")
        || live.chat.close_facts().is_some_and(|f| f.running && !f.quiet())
}

fn busy_refusal() -> CommandError {
    CommandError::refused(
        "sourceBusy",
        "the chat is busy (a turn, an open request or a launch); fork it when it has finished",
    )
}

/// The conversation a branch of `source` forks: the open chat's own (it may have moved on
/// with `/clear`), else the newest one Monolith may resume; it must have a transcript in the
/// profile's own folder.
fn branch_source(
    rt: &Runtime,
    source: &Session,
    profile: &Profile,
    live: Option<String>,
) -> Result<String, CommandError> {
    let id = live
        .and_then(|v| vendor::session_id(&v))
        .or_else(|| rt.adapter.resume_target(source, profile))
        .ok_or_else(no_transcript)?;
    let has = rt.adapter.account_config_dir(profile).is_some_and(|dir| vendor::has_transcript(&dir, &id));
    if has { Ok(id) } else { Err(no_transcript()) }
}

fn no_transcript() -> CommandError {
    CommandError::refused(
        "noTranscript",
        "Claude Code has no saved history of this chat in this account's folder yet (or its retention removed it)",
    )
}

/// What the branch starts with: the source's options, except Bypass (a new chat never starts
/// with the opt-in or in Bypass).
pub(super) fn branch_options(source: &ChatOptions) -> ChatOptions {
    let mut o = source.clone();
    if o.permission_mode.as_deref() == Some(monolith_adapter_claude::bypass::BYPASS_MODE) {
        o.permission_mode = Some("default".into());
    }
    o
}

/// Where a branch starts in its parent's conversation ([`branch_point`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum BranchPoint {
    /// All of it: the fork point follows the parent's last seq until the fork is made.
    Whole,
    /// Up to an earlier answer: `entry` is its text's transcript entry (`resume_at`), `up_to_seq`
    /// the last stored event of the conversation the branch keeps.
    Answer { entry: String, up_to_seq: u64 },
}

/// Events read at a time while a branch point is looked for.
const POINT_PAGE: u32 = 500;

fn point_unavailable() -> CommandError {
    CommandError::refused(
        "branchPointUnavailable",
        "a fork starts from the chat's latest message or from one of its answers; this message is not one of them",
    )
}

/// An event that carries the conversation on past an answer: a main-conversation text,
/// thinking block or tool call, a user message, a compaction.
fn moves_on(e: &Event) -> bool {
    let main = || e.payload.get("parentToolUseId").is_none_or(Value::is_null);
    match e.kind {
        EventKind::AgentText | EventKind::AgentThinking | EventKind::ToolCallStarted => main(),
        EventKind::UserPrompt | EventKind::CompactionStarted => true,
        _ => false,
    }
}

/// Where Branch from here on `from_item` starts in `source`'s conversation `conversation` (none:
/// the chat menu's Branch chat, the whole conversation). The latest user message's item id is the
/// whole conversation too; otherwise the item must be a main-conversation answer text that
/// names its transcript entry (`uuid`), neither an API error sentence nor cut short, from the
/// conversation the branch forks (a `/clear` or a move since then started another). The kept
/// conversation runs from that text through the stored events that close its message and its
/// turn (its `usageUpdated`, the turn's end) up to the next event that moves the conversation on
/// ([`moves_on`]); when nothing does, the text closes the latest turn: the whole conversation.
pub(super) fn branch_point(
    db: &Store,
    source: &SessionId,
    conversation: &str,
    from_item: Option<&str>,
) -> Result<BranchPoint, CommandError> {
    let Some(item) = from_item else { return Ok(BranchPoint::Whole) };
    let latest = db.latest_of_kind(source, &EventKind::UserPrompt)?.and_then(|(_, item)| item);
    if latest.as_deref() == Some(item) {
        return Ok(BranchPoint::Whole);
    }
    let text = db.event_of_item(source, &EventKind::AgentText, item)?.ok_or_else(point_unavailable)?;
    let set = |key: &str| text.payload.get(key).is_some_and(|v| !v.is_null() && *v != Value::Bool(false));
    if set("parentToolUseId") || set("apiError") || set("interrupted") {
        return Err(point_unavailable());
    }
    let entry =
        text.payload["uuid"].as_str().and_then(vendor::entry_uuid).map(str::to_string).ok_or_else(point_unavailable)?;
    // Every conversation the chat started after the answer must be the one the branch forks.
    let same = |e: &Event| {
        e.payload["main"] == false
            || e.payload["vendorSessionId"].as_str().and_then(vendor::session_id).is_none_or(|id| id == conversation)
    };
    let mut after = text.seq;
    loop {
        let inits = db.events_of_kind(source, &EventKind::VendorSessionStarted, after, POINT_PAGE)?;
        if !inits.iter().all(same) {
            return Err(point_unavailable());
        }
        match inits.last() {
            Some(last) if inits.len() == POINT_PAGE as usize => after = last.seq,
            _ => break,
        }
    }
    let mut up_to_seq = text.seq;
    loop {
        let page = db.events_after(source, up_to_seq, POINT_PAGE)?;
        if page.is_empty() {
            return Ok(BranchPoint::Whole);
        }
        for e in &page {
            if moves_on(e) {
                return Ok(BranchPoint::Answer { entry, up_to_seq });
            }
            up_to_seq = e.seq;
        }
    }
}

/// Checks the source and stores the branch's row (blocking). `live_vendor` is the open
/// source chat's conversation; `from_item` the message Branch from here names: the latest
/// user message or an answer's text ([`branch_point`]).
pub(super) fn plan_branch(
    rt: &Runtime,
    source_id: &SessionId,
    live_vendor: Option<String>,
    from_item: Option<&str>,
) -> Result<BranchPlan, CommandError> {
    let db = rt.db()?;
    let source =
        db.get_session(source_id)?.ok_or_else(|| CommandError::not_found(format!("no session {source_id}")))?;
    let profile = get_profile(rt, &source.profile_id)?;
    // Never continue a conversation under another sign-in of its account.
    if let Some(started) = &source.started_identity
        && super::identity::current(&profile).as_ref() != Some(started)
    {
        return Err(CommandError::refused(
            "chatIdentityChanged",
            "this chat started under a different sign-in of this account; it cannot continue under the current one",
        ));
    }
    let conversation = branch_source(rt, &source, &profile, live_vendor)?;
    let (fork_point_seq, resume_at) = match branch_point(db, &source.id, &conversation, from_item)? {
        // The launch on this click moves it to the parent's last seq then (`persist`).
        BranchPoint::Whole => (db.last_seq(&source.id)?.unwrap_or(0), None),
        BranchPoint::Answer { entry, up_to_seq } => (up_to_seq, Some(entry)),
    };
    let project = db
        .get_project(&source.project_id)?
        .ok_or_else(|| CommandError::not_found(format!("no project {}", source.project_id)))?;
    // A removed worktree's chat can only be read.
    let worktree = source.worktree_id.as_ref().map(|w| crate::worktrees::usable(rt, &project, w)).transpose()?;
    // The folder's trust (a refusal opens the gate), then what the fork launch is checked
    // against: the folder's, with the parent's session mods as the parent's chat trusted them.
    crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    let trusted = crate::trust::trusted_for(rt, &project, &source).ok_or_else(|| {
        CommandError::refused("trustRequired", "this folder is not trusted for chats yet; review it first")
    })?;
    let options = branch_options(&load_options(rt, &source.id));
    let ts = now();
    let session = Session {
        id: new_session_id()?,
        provider_id: source.provider_id.clone(),
        profile_id: profile.id.clone(),
        project_id: project.id.clone(),
        worktree_id: source.worktree_id.clone(),
        vendor_sessions: vec![VendorSessionRef {
            vendor_session_id: new_vendor_session_id(),
            transcript_path: None,
            started_at: ts,
            profile_id: Some(profile.id.clone()),
        }],
        title: source.title.clone(),
        status: SessionStatus::Starting,
        parent_session_id: Some(source.id.clone()),
        created_at: ts,
        archived: false,
        started_identity: super::identity::current(&profile),
        fork: Some(ForkOrigin {
            parent: source.id.clone(),
            parent_profile: profile.id.clone(),
            parent_vendor_session: conversation,
            fork_point_seq,
            resume_at,
            parent_title: source.title.clone(),
            kind: ForkKind::Branch,
            at: ts,
            failed: false,
        }),
        moves: Vec::new(),
    };
    db.upsert_session(&session)?;
    Ok(BranchPlan { session, profile, project, worktree, trusted, options })
}

/// Branch chat (module docs): the user's click on the chat menu's item or on Branch from here
/// (`from_item`: the latest user message's item id, or an answer text's
/// `<messageId>:<blockIndex>`, [`branch_point`]). Events of the new chat arrive on
/// `on_events`, as for `session_start`. Refusals: `sourceBusy`, `chatIdentityChanged`,
/// `noTranscript`, `branchPointUnavailable`, the trust gate's, and the launch's
/// (`profileRemoved`, `signInRunning`, `profileCap`, `notSignedIn`, ...); none leaves a row.
#[tauri::command]
#[specta::specta]
pub async fn session_branch(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    from_item: Option<String>,
    on_events: Channel<Vec<Event>>,
) -> Result<SessionStarted, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let live = rt.sessions.find(&session_id);
    if live.as_ref().is_some_and(|l| source_busy(l)) {
        return Err(busy_refusal());
    }
    let profile_id = {
        let rt = Arc::clone(&rt);
        let id = session_id.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<ProfileId, CommandError> {
            let s = rt.db()?.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            Ok(s.profile_id)
        })
        .await
        .map_err(CommandError::join)??
    };
    // No logout, removal or sign-in of the profile while the branch starts (ops.rs).
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Launch)?;
    check_launchable_profile(&rt, &profile_id)?;
    let plan = {
        let rt = Arc::clone(&rt);
        let (id, vendor) = (session_id.clone(), live.as_ref().and_then(|l| l.chat.vendor_session()));
        tauri::async_runtime::spawn_blocking(move || plan_branch(&rt, &id, vendor, from_item.as_deref()))
            .await
            .map_err(CommandError::join)??
    };
    let BranchPlan { session, profile, project, worktree, trusted, options } = plan;
    let id = session.id.clone();
    let forget = |rt: &Runtime| {
        if let Ok(db) = rt.db() {
            let _ = crate::attachments::delete_chat(&rt.adapter.config().paths, db, &profile_id, &id);
        }
    };
    // The cost so far is the parent's (the first total includes it), so the request says
    // the conversation existed before this run.
    let opened = rt.adapter.open_chat(chat_request(session, profile, project, worktree, &options, Some(trusted), true));
    let chat = match opened {
        Ok(c) => c,
        Err(e) => {
            forget(&rt);
            return Err(e.into());
        }
    };
    let live = register(&rt, chat, Some(on_events));
    // At the profile cap, the oldest idle chat of the same account makes room inside this
    // click (as for session_start); never a chat of another account (hard constraint 5).
    let by = UserAction::clicked("session_branch");
    let mut launched = live.chat.launch().await;
    if is_cap(&launched)
        && let Some(victim) = eviction_candidate(&rt, &profile_id, &id)
        && victim.chat.evict(&by, &id, None).await
    {
        victim.wait_exited(rt.adapter.config().session.close_wait()).await;
        launched = live.chat.launch().await;
    }
    if let Err(e) = launched {
        live.chat.close().await;
        rt.sessions.remove(&id);
        forget(&rt);
        tracing::info!(error = %e, "branch refused");
        return Err(launch_refusal(&rt, &profile_id, CommandError::from_core(e)));
    }
    save_options(&rt, &id, &options);
    tracing::info!(session = %id, parent = %session_id, "chat branched");
    Ok(SessionStarted { session_id: id, setup: None })
}

/// The parents `id` continues, oldest first (empty for a chat that is no branch). The walk
/// stops at a deleted parent (its stub ends the list), a loop, or [`MAX_LINEAGE`].
pub(super) fn lineage(db: &Store, id: &SessionId) -> Result<Vec<LineageLink>, CommandError> {
    let mut out = Vec::new();
    let Some(mut current) = db.get_session(id)? else { return Ok(out) };
    let mut seen = vec![id.clone()];
    while let Some(origin) = current.fork.clone() {
        if out.len() >= MAX_LINEAGE || seen.contains(&origin.parent) {
            break;
        }
        seen.push(origin.parent.clone());
        let parent = db.get_session(&origin.parent)?;
        out.push(LineageLink {
            session_id: origin.parent.clone(),
            title: parent.as_ref().map_or_else(|| origin.parent_title.clone(), |p| p.title.clone()),
            exists: parent.is_some(),
            archived: parent.as_ref().is_some_and(|p| p.archived),
            up_to_seq: origin.fork_point_seq,
            at: origin.at,
            kind: origin.kind,
        });
        // A hand-off names its source only: none of its history is this chat's.
        if origin.kind == ForkKind::HandOff {
            break;
        }
        match parent {
            Some(p) => current = p,
            None => break,
        }
    }
    out.reverse();
    Ok(out)
}

/// The parents a branch continues, oldest first: the lineage view's dividers (a read).
#[tauri::command]
#[specta::specta]
pub async fn session_lineage(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<Vec<LineageLink>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || lineage(rt.db()?, &session_id)).await.map_err(CommandError::join)?
}

/// One page of `parent_id`'s stored events after `after_seq`, up to its fork point in
/// `session_id`'s lineage (a read). Refused for a chat that is not in that lineage.
pub(super) fn lineage_page(
    db: &Store,
    session_id: &SessionId,
    parent_id: &SessionId,
    after_seq: u64,
) -> Result<LineagePage, CommandError> {
    let link = lineage(db, session_id)?
        .into_iter()
        .find(|l| &l.session_id == parent_id)
        .ok_or_else(|| CommandError::invalid(format!("{parent_id} is not in the history of {session_id}")))?;
    let mut events = db.events_between(parent_id, after_seq, link.up_to_seq, LINEAGE_PAGE + 1)?;
    let more = events.len() > LINEAGE_PAGE as usize;
    events.truncate(LINEAGE_PAGE as usize);
    Ok(LineagePage { events, more })
}

/// The parent's history above a branch's divider, a page at a time (module docs).
#[tauri::command]
#[specta::specta]
pub async fn session_lineage_events(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    parent_id: SessionId,
    after_seq: u64,
) -> Result<LineagePage, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || lineage_page(rt.db()?, &session_id, &parent_id, after_seq))
        .await
        .map_err(CommandError::join)?
}

/// A branch's launch that forks its parent again (its own conversation has no transcript
/// yet) needs the parent quiet, as the branch's first launch did (`sourceBusy`).
pub(super) fn check_pending_fork(rt: &Runtime, id: &SessionId) -> Result<(), CommandError> {
    let Some(session) = rt.db()?.get_session(id)? else { return Ok(()) };
    let Some(fork) = session.pending_fork() else { return Ok(()) };
    let own = session.current_vendor_session().map(|v| v.vendor_session_id.clone()).unwrap_or_default();
    let profile = get_profile(rt, &session.profile_id)?;
    let has_own = rt.adapter.account_config_dir(&profile).is_some_and(|dir| vendor::has_transcript(&dir, &own));
    if !has_own && rt.sessions.find(&fork.parent).is_some_and(|l| source_busy(&l)) {
        return Err(busy_refusal());
    }
    Ok(())
}

/// The store side of a branch's launch events (`persist`): a fork launch of the whole
/// conversation takes the parent's history up to its last seq now (a branch from an earlier
/// answer keeps its fork point: it forks up to that answer whatever the parent did since); a
/// fork the CLI did not make is never tried again.
pub(super) fn note_fork_event(db: &Store, id: &SessionId, e: &Event) -> Result<(), monolith_store::StoreError> {
    // A moved chat's fork launch continues its own conversation, not a parent's.
    let forked = e.kind == EventKind::ProcessStarted
        && e.payload["fork"]["source"].is_string()
        && e.payload["fork"]["move"] != true;
    let failed = e.kind == EventKind::TurnFailed && e.payload["subtype"] == "forkFailed";
    if !forked && !failed {
        return Ok(());
    }
    let Some(mut s) = db.get_session(id)? else { return Ok(()) };
    let Some(fork) = s.fork.as_mut() else { return Ok(()) };
    if failed {
        if fork.failed {
            return Ok(());
        }
        fork.failed = true;
    } else {
        if fork.resume_at.is_some() {
            return Ok(());
        }
        let Some(seq) = db.last_seq(&fork.parent)? else { return Ok(()) };
        if seq == fork.fork_point_seq {
            return Ok(());
        }
        fork.fork_point_seq = seq;
        fork.at = e.ts;
    }
    db.upsert_session(&s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::{IdentityPin, Paths};

    struct World {
        _tmp: tempfile::TempDir,
        rt: Arc<Runtime>,
        config: std::path::PathBuf,
        project: Project,
        profile: Profile,
    }

    const PARENT_VENDOR: &str = "0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e";

    fn pin() -> IdentityPin {
        IdentityPin {
            auth_method: "claude.ai".into(),
            config_directory: "C:\\p".into(),
            organization_id: Some("org".into()),
            email_hash: Some("hash-a".into()),
            pinned_at: Timestamp(1),
        }
    }

    /// A trusted project, a signed-in profile with a config folder, and chat `s1` whose
    /// conversation has a transcript there.
    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(folder.join(".git")).unwrap();
        let config = tmp.path().join("config");
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f9fd5".into(),
            home_dir: Some(config.clone()),
            identity_pin: Some(pin()),
            created_at: Timestamp(1),
        };
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder, repo: None };
        let db = rt.db().unwrap();
        db.upsert_profile(&profile).unwrap();
        db.upsert_project(&project).unwrap();
        db.upsert_session(&chat(&profile, "s1", PARENT_VENDOR)).unwrap();
        transcript(&config, PARENT_VENDOR);
        let plain = crate::trust::status_of(&rt, &project.id, None, None).unwrap();
        crate::trust::accept(&rt, &project.id, &plain.fingerprint, None, None).unwrap();
        World { _tmp: tmp, rt, config, project, profile }
    }

    fn transcript(config: &std::path::Path, id: &str) {
        let dir = config.join("projects").join("C--proj");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{id}.jsonl")), "{\"type\":\"user\"}\n").unwrap();
    }

    fn chat(profile: &Profile, id: &str, vendor: &str) -> Session {
        Session {
            id: SessionId::new(id),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: ProjectId::new("p1"),
            worktree_id: None,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: vendor.into(),
                transcript_path: None,
                started_at: Timestamp(1),
                profile_id: None,
            }],
            title: "Fix login bug".into(),
            status: SessionStatus::Exited,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: super::super::identity::current(profile),
            fork: None,
            moves: Vec::new(),
        }
    }

    fn prompt(db: &Store, id: &str, item: &str) {
        let mut e = Event::new(
            SessionId::new(id),
            Timestamp(2),
            EventKind::UserPrompt,
            monolith_core::EventSource::App,
            serde_json::json!({ "text": "hello" }),
        );
        e.item_id = Some(monolith_core::ItemId::new(item));
        db.append_event(&mut e).unwrap();
    }

    /// Stores one stream event of chat `id`; returns its seq.
    fn stream(db: &Store, id: &str, kind: EventKind, item: Option<&str>, payload: serde_json::Value) -> u64 {
        let mut e = Event::new(SessionId::new(id), Timestamp(3), kind, monolith_core::EventSource::Stream, payload);
        e.item_id = item.map(monolith_core::ItemId::new);
        db.append_event(&mut e).unwrap()
    }

    /// An answer text of the main conversation (`entry`: its uuid, if any).
    fn answer(db: &Store, id: &str, message: &str, block: u64, entry: Option<&str>) -> u64 {
        let mut p = serde_json::json!({ "messageId": message, "blockIndex": block, "text": "answer" });
        if let Some(entry) = entry {
            p["uuid"] = entry.into();
        }
        stream(db, id, EventKind::AgentText, Some(&format!("{message}:{block}")), p)
    }

    const E1: &str = "00000000-0000-4000-8000-000000000049";
    const E2: &str = "00000000-0000-4000-8000-000000000081";
    const E3: &str = "00000000-0000-4000-8000-000000000115";

    /// Two turns of chat `s1`: the first closes with an answer, the second answers, calls a tool
    /// (a sub-agent's text among its events) and answers again; then the process ends.
    fn two_turns(db: &Store) {
        use serde_json::json;
        prompt(db, "s1", "u-1"); // 1
        stream(db, "s1", EventKind::VendorSessionStarted, None, json!({ "vendorSessionId": PARENT_VENDOR })); // 2
        stream(db, "s1", EventKind::AgentThinking, Some("msg_1:0"), json!({ "messageId": "msg_1", "blockIndex": 0 })); // 3
        answer(db, "s1", "msg_1", 1, Some(E1)); // 4
        stream(db, "s1", EventKind::UsageUpdated, None, json!({ "messageId": "msg_1" })); // 5
        stream(db, "s1", EventKind::TurnCompleted, None, json!({})); // 6
        prompt(db, "s1", "u-2"); // 7
        answer(db, "s1", "msg_2", 0, Some(E2)); // 8
        stream(db, "s1", EventKind::ToolCallStarted, Some("toolu_1"), json!({ "toolUseId": "toolu_1" })); // 9
        let sub =
            json!({ "messageId": "msg_s", "blockIndex": 0, "text": "x", "parentToolUseId": "toolu_1", "uuid": E1 });
        stream(db, "s1", EventKind::AgentText, Some("msg_s:0"), sub); // 10
        stream(db, "s1", EventKind::ToolCallFinished, Some("toolu_1"), json!({ "toolUseId": "toolu_1" })); // 11
        answer(db, "s1", "msg_3", 0, Some(E3)); // 12
        stream(db, "s1", EventKind::UsageUpdated, None, json!({ "messageId": "msg_3" })); // 13
        stream(db, "s1", EventKind::TurnCompleted, None, json!({})); // 14
        stream(db, "s1", EventKind::ProcessExited, None, json!({})); // 15
    }

    #[test]
    fn a_branch_from_an_answer_keeps_the_conversation_up_to_it() {
        let w = world();
        let db = w.rt.db().unwrap();
        two_turns(db);
        let s1 = SessionId::new("s1");
        let point = |item: &str| branch_point(db, &s1, PARENT_VENDOR, Some(item));
        let answer_at = |entry: &str, up_to_seq| BranchPoint::Answer { entry: entry.into(), up_to_seq };
        // The first turn's answer: the turn's end comes along, the next user message does not.
        assert_eq!(point("msg_1:1").unwrap(), answer_at(E1, 6));
        // An answer a tool call follows within its turn.
        assert_eq!(point("msg_2:0").unwrap(), answer_at(E2, 8));
        // The latest turn's closing answer, and the latest user message: the whole conversation.
        assert_eq!(point("msg_3:0").unwrap(), BranchPoint::Whole);
        assert_eq!(point("u-2").unwrap(), BranchPoint::Whole);
        assert_eq!(branch_point(db, &s1, PARENT_VENDOR, None).unwrap(), BranchPoint::Whole);
        // Neither an earlier user message, a thinking block, a sub-agent's text nor an unknown item.
        for item in ["u-1", "msg_1:0", "msg_s:0", "msg_9:0"] {
            assert_eq!(point(item).unwrap_err().code.as_deref(), Some("branchPointUnavailable"), "{item}");
        }

        // The stored row: the entry, the kept conversation's last event; a launch keeps both.
        let plan = plan_branch(&w.rt, &s1, None, Some("msg_1:1")).unwrap();
        let fork = plan.session.fork.clone().unwrap();
        assert_eq!((fork.resume_at.as_deref(), fork.fork_point_seq), (Some(E1), 6));
        assert_eq!(db.get_session(&plan.session.id).unwrap().unwrap(), plan.session);
        let started = Event::new(
            plan.session.id.clone(),
            Timestamp(9),
            EventKind::ProcessStarted,
            monolith_core::EventSource::App,
            serde_json::json!({ "fork": { "source": PARENT_VENDOR, "resumeAt": E1 } }),
        );
        note_fork_event(db, &plan.session.id, &started).unwrap();
        let kept = db.get_session(&plan.session.id).unwrap().unwrap().fork.unwrap();
        assert_eq!((kept.fork_point_seq, kept.at), (6, fork.at), "not the parent's last seq (15)");
        assert_eq!(lineage(db, &plan.session.id).unwrap()[0].up_to_seq, 6);
        // The closing answer branches the whole conversation, as Branch chat does.
        let whole = plan_branch(&w.rt, &s1, None, Some("msg_3:0")).unwrap().session.fork.unwrap();
        assert_eq!((whole.resume_at, whole.fork_point_seq), (None, 15));
    }

    #[test]
    fn answers_that_are_no_branch_point_are_refused() {
        use serde_json::json;
        let w = world();
        let db = w.rt.db().unwrap();
        let s1 = SessionId::new("s1");
        let code = |item: &str| branch_point(db, &s1, PARENT_VENDOR, Some(item)).err().and_then(|e| e.code);
        prompt(db, "s1", "u-1");
        // Stored before texts named their entry, or with something else in its place.
        answer(db, "s1", "old", 0, None);
        answer(db, "s1", "odd", 0, Some("u-1"));
        // An API error sentence, and a text an interrupt cut short.
        let error =
            json!({ "messageId": "err", "blockIndex": 0, "text": "API Error", "apiError": "rate_limit", "uuid": E2 });
        stream(db, "s1", EventKind::AgentText, Some("err:0"), error);
        let cut = json!({ "messageId": "cut", "blockIndex": 0, "text": "Once", "interrupted": true, "uuid": E3 });
        stream(db, "s1", EventKind::AgentText, Some("cut:0"), cut);
        answer(db, "s1", "good", 0, Some(E1));
        prompt(db, "s1", "u-2");
        for item in ["old:0", "odd:0", "err:0", "cut:0"] {
            assert_eq!(code(item).as_deref(), Some("branchPointUnavailable"), "{item}");
        }
        assert!(matches!(branch_point(db, &s1, PARENT_VENDOR, Some("good:0")), Ok(BranchPoint::Answer { .. })));
        // A `/clear` (or a move) since the answer: the conversation the branch forks no longer
        // holds it.
        stream(db, "s1", EventKind::VendorSessionStarted, None, json!({ "vendorSessionId": PARENT_VENDOR }));
        assert!(code("good:0").is_none(), "the same conversation again");
        let other = "6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c";
        stream(db, "s1", EventKind::VendorSessionStarted, None, json!({ "vendorSessionId": other, "source": "reset" }));
        assert_eq!(code("good:0").as_deref(), Some("branchPointUnavailable"));
        assert!(branch_point(db, &s1, other, Some("u-2")).is_ok(), "the latest message is the whole conversation");
        // Nothing was stored.
        assert_eq!(db.list_sessions(&monolith_store::SessionFilter::default()).unwrap().len(), 1);
    }

    #[test]
    fn a_branch_is_a_new_row_of_the_same_account_that_names_its_parent() {
        let w = world();
        let db = w.rt.db().unwrap();
        prompt(db, "s1", "u-1");
        prompt(db, "s1", "u-2");
        save_options(
            &w.rt,
            &SessionId::new("s1"),
            &ChatOptions {
                model: Some("opus".into()),
                permission_mode: Some("bypassPermissions".into()),
                effort: Some("high".into()),
                ultracode: Some(true),
                add_dirs: Some(vec![r"C:\extra".into()]),
                extensions: None,
            },
        );
        let plan = plan_branch(&w.rt, &SessionId::new("s1"), None, None).unwrap();
        let s = db.get_session(&plan.session.id).unwrap().unwrap();
        assert_eq!(s, plan.session, "stored before the launch");
        assert_ne!(s.id.as_str(), "s1");
        assert_eq!((s.profile_id.clone(), s.project_id.clone()), (w.profile.id.clone(), w.project.id.clone()));
        assert_eq!(s.parent_session_id, Some(SessionId::new("s1")));
        assert_eq!(s.title, "Fix login bug");
        assert_eq!(s.started_identity, super::super::identity::current(&w.profile));
        assert_ne!(s.vendor_sessions[0].vendor_session_id, PARENT_VENDOR, "a conversation of its own");
        let fork = s.fork.clone().unwrap();
        assert_eq!(fork.parent_vendor_session, PARENT_VENDOR);
        assert_eq!((fork.fork_point_seq, fork.kind, fork.failed), (2, ForkKind::Branch, false));
        assert_eq!(fork.parent_profile, w.profile.id, "the same account: no account is chosen (C5)");
        assert!(s.pending_fork().is_some());
        // The options carry over, Bypass excepted (never a default).
        assert_eq!(plan.options.model.as_deref(), Some("opus"));
        assert_eq!(plan.options.permission_mode.as_deref(), Some("default"));
        assert_eq!((plan.options.effort.as_deref(), plan.options.ultracode), (Some("high"), Some(true)));
        assert_eq!(plan.options.add_dirs, Some(vec![r"C:\extra".to_string()]));
        // The parent is untouched.
        let parent = db.get_session(&SessionId::new("s1")).unwrap().unwrap();
        assert_eq!(parent, chat(&w.profile, "s1", PARENT_VENDOR));
    }

    #[test]
    fn branch_refusals_leave_no_row() {
        let w = world();
        let db = w.rt.db().unwrap();
        let rows = || db.list_sessions(&monolith_store::SessionFilter::default()).unwrap().len();
        let code = |r: Result<BranchPlan, CommandError>| r.err().and_then(|e| e.code);
        // Branch from here: only the latest message.
        prompt(db, "s1", "u-1");
        prompt(db, "s1", "u-2");
        assert_eq!(
            code(plan_branch(&w.rt, &SessionId::new("s1"), None, Some("u-1"))).as_deref(),
            Some("branchPointUnavailable")
        );
        assert!(plan_branch(&w.rt, &SessionId::new("s1"), None, Some("u-2")).is_ok());
        assert_eq!(rows(), 2);
        // No transcript of the conversation (never sent, or retention removed it).
        db.upsert_session(&chat(&w.profile, "s2", "6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c")).unwrap();
        assert_eq!(code(plan_branch(&w.rt, &SessionId::new("s2"), None, None)).as_deref(), Some("noTranscript"));
        // The open chat's own conversation counts (it may have moved on).
        transcript(&w.config, "6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c");
        let moved = Some("11111111-2222-4333-8444-555555555555".to_string());
        assert_eq!(code(plan_branch(&w.rt, &SessionId::new("s2"), moved, None)).as_deref(), Some("noTranscript"));
        // Started under another sign-in of the account.
        let mut other = chat(&w.profile, "s3", PARENT_VENDOR);
        other.started_identity = Some("another-sign-in".into());
        db.upsert_session(&other).unwrap();
        assert_eq!(code(plan_branch(&w.rt, &SessionId::new("s3"), None, None)).as_deref(), Some("chatIdentityChanged"));
        // An untrusted folder (what it runs changed).
        std::fs::write(w.project.path.join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
        assert_eq!(code(plan_branch(&w.rt, &SessionId::new("s1"), None, None)).as_deref(), Some("trustRequired"));
        assert_eq!(rows(), 4, "the refusals stored nothing (s1, its one branch, s2, s3)");
        assert!(plan_branch(&w.rt, &SessionId::new("nope"), None, None).is_err());
    }

    #[test]
    fn the_lineage_lists_parents_oldest_first_with_a_stub_for_a_deleted_one() {
        let w = world();
        let db = w.rt.db().unwrap();
        for i in 1..=5 {
            prompt(db, "s1", &format!("a-{i}"));
        }
        let b = plan_branch(&w.rt, &SessionId::new("s1"), None, None).unwrap().session;
        // The branch's own conversation gets a transcript; it can be branched in turn.
        transcript(&w.config, &b.vendor_sessions[0].vendor_session_id);
        for i in 1..=3 {
            prompt(db, b.id.as_str(), &format!("b-{i}"));
        }
        let c = plan_branch(&w.rt, &b.id, None, None).unwrap().session;
        let links = lineage(db, &c.id).unwrap();
        assert_eq!(
            links.iter().map(|l| l.session_id.clone()).collect::<Vec<_>>(),
            vec![SessionId::new("s1"), b.id.clone()]
        );
        assert_eq!(links.iter().map(|l| l.up_to_seq).collect::<Vec<_>>(), vec![5, 3]);
        assert!(links.iter().all(|l| l.exists && !l.archived && l.kind == ForkKind::Branch));
        assert!(lineage(db, &SessionId::new("s1")).unwrap().is_empty(), "no branch");

        // Each parent's page stops at its fork point, and only lineage members are read.
        prompt(db, "s1", "a-6");
        let page = lineage_page(db, &c.id, &SessionId::new("s1"), 0).unwrap();
        assert_eq!(page.events.iter().map(|e| e.seq).collect::<Vec<_>>(), vec![1, 2, 3, 4, 5]);
        assert!(!page.more);
        assert_eq!(lineage_page(db, &c.id, &SessionId::new("s1"), 3).unwrap().events.len(), 2);
        assert!(lineage_page(db, &c.id, &c.id, 0).is_err(), "not its own parent");
        assert!(lineage_page(db, &b.id, &b.id, 0).is_err());

        // Archived and deleted parents: an archived one shows as it is; a deleted one keeps a
        // stub (its title) and ends the walk; its events are gone with it.
        db.set_session_archived(&b.id, true).unwrap();
        assert!(lineage(db, &c.id).unwrap()[1].archived);
        db.set_session_title(&SessionId::new("s1"), "Renamed later").unwrap();
        assert_eq!(lineage(db, &c.id).unwrap()[0].title, "Renamed later");
        db.delete_session(&b.id).unwrap();
        let links = lineage(db, &c.id).unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!((links[0].title.as_str(), links[0].exists), ("Fix login bug", false));
        assert!(lineage_page(db, &c.id, &b.id, 0).unwrap().events.is_empty());
    }

    #[test]
    fn a_loop_or_a_long_chain_ends_the_lineage() {
        let w = world();
        let db = w.rt.db().unwrap();
        let link = |id: &str, parent: &str| {
            let mut s = chat(&w.profile, id, PARENT_VENDOR);
            s.parent_session_id = Some(SessionId::new(parent));
            s.fork = Some(ForkOrigin {
                parent: SessionId::new(parent),
                parent_profile: w.profile.id.clone(),
                parent_vendor_session: PARENT_VENDOR.into(),
                fork_point_seq: 0,
                resume_at: None,
                parent_title: parent.into(),
                kind: ForkKind::Branch,
                at: Timestamp(1),
                failed: false,
            });
            db.upsert_session(&s).unwrap();
        };
        link("x", "y");
        link("y", "x");
        assert_eq!(lineage(db, &SessionId::new("x")).unwrap().len(), 1, "a loop is walked once");
        for i in 0..20 {
            link(&format!("n{i}"), &format!("n{}", i + 1));
        }
        assert_eq!(lineage(db, &SessionId::new("n0")).unwrap().len(), MAX_LINEAGE);
    }

    #[test]
    fn launch_events_move_the_fork_point_and_mark_a_failed_fork() {
        let w = world();
        let db = w.rt.db().unwrap();
        prompt(db, "s1", "a-1");
        let b = plan_branch(&w.rt, &SessionId::new("s1"), None, None).unwrap().session;
        prompt(db, "s1", "a-2");
        let ev = |kind: EventKind, payload: serde_json::Value| {
            Event::new(b.id.clone(), Timestamp(9), kind, monolith_core::EventSource::App, payload)
        };
        // A launch without a fork changes nothing.
        note_fork_event(db, &b.id, &ev(EventKind::ProcessStarted, serde_json::json!({ "fork": null }))).unwrap();
        assert_eq!(db.get_session(&b.id).unwrap().unwrap().fork.unwrap().fork_point_seq, 1);
        note_fork_event(
            db,
            &b.id,
            &ev(EventKind::ProcessStarted, serde_json::json!({ "fork": { "source": PARENT_VENDOR } })),
        )
        .unwrap();
        let fork = db.get_session(&b.id).unwrap().unwrap().fork.unwrap();
        assert_eq!((fork.fork_point_seq, fork.at), (2, Timestamp(9)));
        note_fork_event(db, &b.id, &ev(EventKind::TurnFailed, serde_json::json!({ "subtype": "forkFailed" }))).unwrap();
        let s = db.get_session(&b.id).unwrap().unwrap();
        assert!(s.fork.as_ref().unwrap().failed);
        assert!(s.pending_fork().is_none());
        // Another failure is just a failed turn.
        let other = ev(EventKind::TurnFailed, serde_json::json!({ "subtype": "error_during_execution" }));
        note_fork_event(db, &SessionId::new("s1"), &other).unwrap();
        assert!(db.get_session(&SessionId::new("s1")).unwrap().unwrap().fork.is_none());
    }

    #[test]
    fn a_pending_forks_relaunch_loads_the_parents_mods_as_the_parent_trusted_them() {
        let w = world();
        let b = plan_branch(&w.rt, &SessionId::new("s1"), None, None).unwrap().session;
        let folder_only = crate::trust::trusted_for(&w.rt, &w.project, &b).unwrap();
        // The parent's conversation has a session mod, trusted for the parent's chat.
        let mod_file = w.config.join("dev-mods").join(PARENT_VENDOR).join("theme").join("hooks").join("register.js");
        std::fs::create_dir_all(mod_file.parent().unwrap()).unwrap();
        std::fs::write(&mod_file, "export default {}").unwrap();
        let s1 = SessionId::new("s1");
        let st = crate::trust::status_of(&w.rt, &w.project.id, Some(&b.id), None).unwrap();
        assert!(st.items.iter().any(|i| i.kind == "sessionMod"), "the fork still to be made loads the parent's mods");
        assert_eq!(crate::trust::trusted_for(&w.rt, &w.project, &b).as_deref(), Some(folder_only.as_str()));
        let parent = crate::trust::status_of(&w.rt, &w.project.id, Some(&s1), None).unwrap();
        crate::trust::accept(&w.rt, &w.project.id, &parent.fingerprint, Some(&s1), None).unwrap();
        assert_eq!(crate::trust::trusted_for(&w.rt, &w.project, &b).as_deref(), Some(parent.fingerprint.as_str()));
        // Once the branch has its own transcript, its own conversation's mods count.
        transcript(&w.config, &b.vendor_sessions[0].vendor_session_id);
        assert_eq!(crate::trust::trusted_for(&w.rt, &w.project, &b).as_deref(), Some(folder_only.as_str()));
    }
}
