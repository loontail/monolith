//! "Branch chat" (W3-12; roadmap W3-12, profiles.md §3.5, docs/design/chat-structured.md
//! §20): a new chat of the same account that continues another chat's conversation. The
//! original stays as it is.
//!
//! - `session_branch` (the chat menu's Branch chat, or Branch from here on the latest user
//!   message, the user's click): the source must be quiet (`sourceBusy`), under the sign-in
//!   it started with (`chatIdentityChanged`), with a saved transcript of its conversation in
//!   the profile's own folder (`noTranscript`), in a trusted folder. A new row in the same
//!   profile, project and worktree records its fork origin (`Session.fork`, the parent's last
//!   seq as the fork point) and launches on the same click; its first launch passes
//!   `--resume <parent conversation> --fork-session --session-id <own>` (the adapter's
//!   init guard checks what the CLI made of it). A refused launch leaves no row. No account
//!   is chosen and none is offered (C5); nothing is copied or staged (C2); nothing is written
//!   to the CLI but the launch's handshake until the user sends a message (C4: the UI sends
//!   the first message on the same click only when the user typed one).
//! - `session_lineage` and `session_lineage_events`: the parents a branch continues, oldest
//!   first, and each one's stored events up to its fork point (by reference, never copied,
//!   so a parent's retention purge applies to the branch's view too). A deleted parent keeps
//!   its title in the branch's origin, a stub for the divider.
//!
//! A terminal-era chat (`transport: pty`) can be branched too: that is how it continues as a
//! structured chat (STATUS follow-up). "Branch from here" on an earlier message needs a
//! truncating resume (`--resume-session-at`, D7 (6): only after V3, W5-07), so it is refused
//! with `branchPointUnavailable`.

use super::*;
use dardanus_adapter_claude::structured::UserAction;
use dardanus_core::{ForkKind, ForkOrigin};
use dardanus_store::Store;
use lifecycle::{SessionStarted, chat_request, check_launchable_profile, eviction_candidate, is_cap, launch_refusal};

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
    /// It is still in Dardanus (a deleted parent's events are gone with it).
    pub exists: bool,
    pub archived: bool,
    /// A chat from the terminal days.
    pub terminal: bool,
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
/// it cut short (profiles.md §3.9 "Source busy").
pub(super) fn source_busy(live: &LiveSession) -> bool {
    matches!(live.chat.state(), "starting" | "working" | "needsYou")
        || live.chat.close_facts().is_some_and(|f| f.running && !f.quiet())
}

fn busy_refusal() -> CommandError {
    CommandError::refused(
        "sourceBusy",
        "the chat is busy (a turn, an open request or a launch); branch it when it has finished",
    )
}

/// The conversation a branch of `source` forks: the open chat's own (it may have moved on
/// with `/clear`), else the newest one Dardanus may resume; it must have a transcript in the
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
/// with the opt-in or in Bypass, D2).
pub(super) fn branch_options(source: &ChatOptions) -> ChatOptions {
    let mut o = source.clone();
    if o.permission_mode.as_deref() == Some(dardanus_adapter_claude::bypass::BYPASS_MODE) {
        o.permission_mode = Some("default".into());
    }
    o
}

/// Checks the source and stores the branch's row (blocking). `live_vendor` is the open
/// source chat's conversation; `from_item` the user message Branch from here names.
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
    // T10: never continue a conversation under another sign-in of its account.
    if let Some(started) = &source.started_identity
        && super::identity::current(&profile).as_ref() != Some(started)
    {
        return Err(CommandError::refused(
            "chatIdentityChanged",
            "this chat started under a different sign-in of this account; it cannot continue under the current one",
        ));
    }
    if let Some(item) = from_item {
        let latest = db.latest_of_kind(&source.id, &EventKind::UserPrompt)?.and_then(|(_, item)| item);
        if latest.as_deref() != Some(item) {
            return Err(CommandError::refused(
                "branchPointUnavailable",
                "a branch starts from the chat's latest message; branching from an earlier one comes with conversation rewind",
            ));
        }
    }
    let conversation = branch_source(rt, &source, &profile, live_vendor)?;
    let project = db
        .get_project(&source.project_id)?
        .ok_or_else(|| CommandError::not_found(format!("no project {}", source.project_id)))?;
    // A removed worktree's chat can only be read (W2-11).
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
        transport: TransportKind::StreamJson,
        vendor_sessions: vec![VendorSessionRef {
            vendor_session_id: new_vendor_session_id(),
            transcript_path: None,
            started_at: ts,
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
            // The launch on this click moves it to the parent's last seq then (`persist`).
            fork_point_seq: db.last_seq(&source.id)?.unwrap_or(0),
            parent_title: source.title.clone(),
            kind: ForkKind::Branch,
            at: ts,
            failed: false,
        }),
    };
    db.upsert_session(&session)?;
    Ok(BranchPlan { session, profile, project, worktree, trusted, options })
}

/// Branch chat (module docs): the user's click on the chat menu's item or on Branch from here
/// (`from_item`, the latest user message's item id). Events of the new chat arrive on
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
    // click (as for session_start, BT-10); never a chat of another account (C5).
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
    Ok(SessionStarted { session_id: id })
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
            terminal: parent.as_ref().is_some_and(|p| p.transport == TransportKind::Pty),
            up_to_seq: origin.fork_point_seq,
            at: origin.at,
            kind: origin.kind,
        });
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

/// The store side of a branch's launch events (`persist`): a fork launch takes the parent's
/// history up to its last seq now; a fork the CLI did not make is never tried again.
pub(super) fn note_fork_event(db: &Store, id: &SessionId, e: &Event) -> Result<(), dardanus_store::StoreError> {
    let forked = e.kind == EventKind::ProcessStarted && e.payload["fork"]["source"].is_string();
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
    use dardanus_core::{IdentityPin, Paths, PolicyFlags};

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
            env_allowlist: vec![],
            identity_pin: Some(pin()),
            policy_flags: PolicyFlags::default(),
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
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: vendor.into(),
                transcript_path: None,
                started_at: Timestamp(1),
            }],
            title: "Fix login bug".into(),
            status: SessionStatus::Exited,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: super::super::identity::current(profile),
            fork: None,
        }
    }

    fn prompt(db: &Store, id: &str, item: &str) {
        let mut e = Event::new(
            SessionId::new(id),
            Timestamp(2),
            EventKind::UserPrompt,
            dardanus_core::EventSource::App,
            serde_json::json!({ "text": "hello" }),
        );
        e.item_id = Some(dardanus_core::ItemId::new(item));
        db.append_event(&mut e).unwrap();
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
        assert_eq!(s.transport, TransportKind::StreamJson);
        assert_eq!(s.parent_session_id, Some(SessionId::new("s1")));
        assert_eq!(s.title, "Fix login bug");
        assert_eq!(s.started_identity, super::super::identity::current(&w.profile));
        assert_ne!(s.vendor_sessions[0].vendor_session_id, PARENT_VENDOR, "a conversation of its own");
        let fork = s.fork.clone().unwrap();
        assert_eq!(fork.parent_vendor_session, PARENT_VENDOR);
        assert_eq!((fork.fork_point_seq, fork.kind, fork.failed), (2, ForkKind::Branch, false));
        assert_eq!(fork.parent_profile, w.profile.id, "the same account: no account is chosen (C5)");
        assert!(s.pending_fork().is_some());
        // The options carry over, Bypass excepted (never a default, D2).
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
        let rows = || db.list_sessions(&dardanus_store::SessionFilter::default()).unwrap().len();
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
        // T10: started under another sign-in of the account.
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
    fn a_terminal_era_chat_branches_into_a_structured_chat() {
        let w = world();
        let db = w.rt.db().unwrap();
        let mut pty = chat(&w.profile, "s-pty", PARENT_VENDOR);
        pty.transport = TransportKind::Pty;
        db.upsert_session(&pty).unwrap();
        let plan = plan_branch(&w.rt, &SessionId::new("s-pty"), None, None).unwrap();
        assert_eq!(plan.session.transport, TransportKind::StreamJson);
        assert_eq!(plan.session.fork.unwrap().parent_vendor_session, PARENT_VENDOR);
        let links = lineage(db, &plan.session.id).unwrap();
        assert!(links[0].terminal);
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
            Event::new(b.id.clone(), Timestamp(9), kind, dardanus_core::EventSource::App, payload)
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
