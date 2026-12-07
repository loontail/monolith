//! Continue in another account:
//! a chat goes on in another account of the same provider in place, the same row, title,
//! tabs, draft, worktree and events.
//!
//! - `session_continue_preview(sessionId, target)` (a read): whether the move may happen and what
//!   the dialog says (the conversation is sent again, plan and organization lines, a model the
//!   target does not offer), with a token of what it saw.
//! - `session_continue(sessionId, target, token)` (the dialog's Continue): the organization gate,
//!   the target's sign-in, program and policy, the source quiet, then the conversation copied into
//!   the target's own folder (`monolith_adapter_claude::stage`), the chat's pictures and options
//!   carried over, and in one store transaction the row's new account with its `accountMoved`
//!   event. Nothing is launched and nothing is written to a CLI: the user's next message launches
//!   `--resume <source> --fork-session --session-id <assigned>` in the target's folder.
//! - `session_continue_undo(sessionId)`: back, while no message followed (and for a move the CLI
//!   refused); the copy, the pictures, the options, the account and its conversations as they
//!   were, with `accountMoveUndone`.
//! - A move the CLI refuses at its first launch (its init kept the source's id) is undone
//!   at once; the failed turn's line offers the hand-off to that account.
//! - A crash record (`move.pending.<session>`) is written before each step and names what will be
//!   or was done (the files a copy is about to write among it); the start of the next run finishes
//!   or undoes what it finds. What was copied stays in `move.staged.<session>` with the fork the
//!   CLI made of it, and goes once that fork's own transcript carries the conversation
//!   ([`release_copies`], after a turn of the chat and at the next start): until then, or for a
//!   fork that never does, it stays until the chat is deleted.
//! - An undo is all or nothing: everything is checked first, the pictures go back (the one step
//!   that can be refused, while a picture is open), then the row with its event, then the rest
//!   from the record, which the next start replays when a run dies in between. A move whose source
//!   account was removed cannot be taken back: the chat goes on where it is, its copy with it.
//!
//! The organization gate (`accounts.continueTo`): chats of an organization's account continue
//! only in the accounts switched on for it, here and for hand-offs. Nothing here picks, offers or
//! orders an account (hard constraint 5): the user names the target.

use std::collections::HashMap;
use std::path::Path;

use monolith_adapter_claude::stage::{self, ForkHolds, Planned, StageError, Staged};
use monolith_adapter_claude::structured::UserAction;
use monolith_core::{AccountMove, MoveState, Moving, PlanKind, PolicyEffect};
use sha2::{Digest, Sha256};

use super::*;
use crate::profiles::{SignInState, view_of};

// ---------------------------------------------------------------------------------------
// The organization gate
// ---------------------------------------------------------------------------------------

/// `{ "<from>": ["<to>", …] }`: where chats of an organization's account may continue.
const CONTINUE_TO_KEY: &str = "accounts.continueTo";

fn continue_rules(rt: &Runtime) -> HashMap<ProfileId, Vec<ProfileId>> {
    rt.store
        .setting_get(CONTINUE_TO_KEY)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

fn save_rules(rt: &Runtime, rules: &HashMap<ProfileId, Vec<ProfileId>>) -> Result<(), CommandError> {
    let v = serde_json::to_value(rules).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(CONTINUE_TO_KEY, &v)?;
    Ok(())
}

/// The plan's kind as the CLI named it; unknown until it did.
pub(crate) fn plan_kind(rt: &Runtime, id: &ProfileId) -> PlanKind {
    crate::accounts::load_meta(rt, id).plan.map_or(PlanKind::Unknown, |p| p.kind)
}

/// The accounts chats of `from` may continue in, when `from` is an organization's.
pub(crate) fn continue_to(rt: &Runtime, from: &ProfileId) -> Vec<ProfileId> {
    continue_rules(rt).remove(from).unwrap_or_default()
}

/// Whether chats of `from` may go on in `to` (an organization's account only where the user
/// switched it on; an unknown plan counts as personal for the gate). A chat that goes on in its
/// own account (the summary of a conversation the CLI no longer has) stays in it: no gate.
pub(crate) fn continue_allowed(rt: &Runtime, from: &ProfileId, to: &ProfileId) -> bool {
    from == to || plan_kind(rt, from) != PlanKind::Organization || continue_to(rt, from).contains(to)
}

pub(crate) fn not_allowed(from_label: &str) -> CommandError {
    CommandError::refused("continueNotAllowed", format!("chats of {from_label} do not continue in that account"))
}

/// One edit of the switches at a time: two that overlapped would each write the map they read,
/// and the second would take the first one's switch back without a word.
fn editing(rt: &Runtime) -> std::sync::MutexGuard<'_, ()> {
    rt.continue_edits.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// An account goes: no chat continues in it any more, and with `own` its own switches go too (a
/// removed account whose chats stay readable keeps the switches for them).
pub(crate) fn forget_rules(rt: &Runtime, id: &ProfileId, own: bool) -> Result<(), CommandError> {
    let _edit = editing(rt);
    let mut rules = continue_rules(rt);
    let before = rules.clone();
    if own {
        rules.remove(id);
    }
    for targets in rules.values_mut() {
        targets.retain(|t| t != id);
    }
    if rules != before {
        save_rules(rt, &rules)?;
    }
    Ok(())
}

fn set_rule(rt: &Runtime, from: &ProfileId, to: &ProfileId, on: bool) -> Result<Vec<ProfileId>, CommandError> {
    let profile = get_profile(rt, from)?;
    get_profile(rt, to)?;
    if is_removed(rt, from) || is_removed(rt, to) {
        return Err(CommandError::refused("profileRemoved", "the account was removed"));
    }
    if from == to {
        return Err(CommandError::invalid("an account is no target of its own"));
    }
    if plan_kind(rt, from) != PlanKind::Organization {
        return Err(CommandError::refused(
            "notOrganization",
            format!("{} is no organization's account; its chats continue anywhere", profile.label),
        ));
    }
    let now = {
        let _edit = editing(rt);
        let mut rules = continue_rules(rt);
        let list = rules.entry(from.clone()).or_default();
        list.retain(|t| t != to);
        if on {
            list.push(to.clone());
        }
        let now = list.clone();
        if now.is_empty() {
            rules.remove(from);
        }
        save_rules(rt, &rules)?;
        now
    };
    rt.account_events.account(from);
    Ok(now)
}

/// "Chats may continue in" (Settings, AI accounts, an organization's account): the user's switch
/// for one target. Returns the targets switched on now. Refused: `notOrganization`,
/// `profileRemoved`.
#[tauri::command]
#[specta::specta]
pub async fn account_continue_set(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    target_id: ProfileId,
    on: bool,
) -> Result<Vec<ProfileId>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || set_rule(&rt, &profile_id, &target_id, on))
        .await
        .map_err(CommandError::join)?
}

// ---------------------------------------------------------------------------------------
// The crash record and the copies
// ---------------------------------------------------------------------------------------

/// What a move under way has done, written before each step.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MoveRecord {
    pub from: ProfileId,
    pub to: ProfileId,
    /// The conversation forked in `to`, and what was copied of it there.
    pub source: Option<String>,
    pub staged: Option<Staged>,
    /// What a copy under way is about to write in `to` (until it is `staged`).
    pub planned: Option<Planned>,
    /// The chat's options before the move (Undo puts them back).
    pub options: ChatOptions,
    pub bypass: bool,
    /// The pictures' folder was moved to `to`.
    pub attachments: bool,
}

/// One copy a move left in an account's folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StagedCopy {
    pub profile: ProfileId,
    pub staged: Staged,
    /// The conversation copied, and the CLI's fork of it there: while both are known, the copy
    /// goes once the fork carries the conversation ([`release_copies`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fork: Option<String>,
}

fn record_key(id: &SessionId) -> String {
    format!("move.pending.{id}")
}

fn copies_key(id: &SessionId) -> String {
    format!("move.staged.{id}")
}

pub(crate) fn load_record(rt: &Runtime, id: &SessionId) -> Option<MoveRecord> {
    rt.store.setting_get(&record_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok())
}

fn save_record(rt: &Runtime, id: &SessionId, record: &MoveRecord) -> Result<(), CommandError> {
    let v = serde_json::to_value(record).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(&record_key(id), &v)?;
    Ok(())
}

fn load_copies(rt: &Runtime, id: &SessionId) -> Vec<StagedCopy> {
    rt.store
        .setting_get(&copies_key(id))
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

fn keep_copy(rt: &Runtime, id: &SessionId, copy: StagedCopy) {
    let mut copies = load_copies(rt, id);
    // Every copy stays known, also a later one into the same account's folder.
    copies.retain(|c| c != &copy);
    copies.push(copy);
    if let Ok(v) = serde_json::to_value(&copies)
        && let Err(e) = rt.store.setting_set(&copies_key(id), &v)
    {
        tracing::warn!(error = %e, "cannot keep where a move copied a conversation");
    }
}

/// The config folder of an account (`None` when it has none any more).
fn config_of(rt: &Runtime, id: &ProfileId) -> Option<PathBuf> {
    get_profile(rt, id).ok().and_then(|p| rt.adapter.account_config_dir(&p))
}

/// A deleted chat takes its copies and its record.
pub(crate) fn forget_chat(rt: &Runtime, id: &SessionId) {
    let mut copies = load_copies(rt, id);
    if let Some(record) = load_record(rt, id) {
        if let Some(planned) = &record.planned
            && let Some(dir) = config_of(rt, &record.to)
        {
            stage::discard(config_of(rt, &record.from).as_deref(), &dir, planned);
        }
        if let Some(staged) = record.staged {
            copies.push(StagedCopy { profile: record.to, staged, source: None, fork: None });
        }
    }
    for copy in copies {
        if let Some(dir) = config_of(rt, &copy.profile) {
            stage::unstage(&dir, &copy.staged);
        }
    }
    for key in [record_key(id), copies_key(id)] {
        if let Err(e) = rt.store.setting_delete(&key) {
            tracing::warn!(error = %e, "cannot forget a chat's moves");
        }
    }
}

/// The CLI took the move with its fork `fork`: its record's copy is kept with the chat until the
/// fork carries the conversation ([`release_copies`]), and the record goes.
fn settle_done(rt: &Runtime, id: &SessionId, fork: Option<String>) {
    let Some(record) = load_record(rt, id) else { return };
    keep_what_stays(rt, id, record, fork);
    if let Err(e) = rt.store.setting_delete(&record_key(id)) {
        tracing::warn!(error = %e, "cannot drop a settled move's record");
    }
}

/// A move that stays (the CLI took it, or it can no longer be taken back): its copy is kept with
/// the chat, with the CLI's fork of it when known (`fork`); what a copy cut short left goes.
fn keep_what_stays(rt: &Runtime, id: &SessionId, record: MoveRecord, fork: Option<String>) {
    if let Some(planned) = &record.planned
        && let Some(dir) = config_of(rt, &record.to)
    {
        stage::discard(config_of(rt, &record.from).as_deref(), &dir, planned);
    }
    if let Some(staged) = record.staged {
        let fork = fork.filter(|_| record.source.is_some());
        keep_copy(rt, id, StagedCopy { profile: record.to.clone(), staged, source: record.source, fork });
    }
}

/// Removes the chat's copies whose fork carries the conversation by now ([`stage::fork_holds`]);
/// a copy whose fork never will is not asked again. A copy stays while a branch still to be
/// launched forks its conversation in that account. Blocking: it reads the transcripts.
pub(crate) fn release_copies(rt: &Runtime, id: &SessionId) {
    let copies = load_copies(rt, id);
    let mut gone = Vec::new();
    let mut settled = Vec::new();
    for copy in copies.iter().filter(|c| c.fork.is_some()) {
        let (Some(source), Some(fork), Some(dir)) = (&copy.source, &copy.fork, config_of(rt, &copy.profile)) else {
            continue;
        };
        if branch_forks(rt, id, &copy.profile, source) {
            continue;
        }
        match stage::fork_holds(&dir, &copy.staged, source, fork) {
            ForkHolds::Yes => {
                let report = stage::unstage(&dir, &copy.staged);
                tracing::info!(session = %id, removed = report.removed, kept = report.kept.len(), "a copy its fork no longer needs went");
                if report.kept.is_empty() { gone.push(copy.clone()) } else { settled.push(copy.clone()) }
            }
            ForkHolds::No => settled.push(copy.clone()),
            ForkHolds::NotYet => {}
        }
    }
    if gone.is_empty() && settled.is_empty() {
        return;
    }
    let _edit = editing(rt);
    let mut now = load_copies(rt, id);
    now.retain(|c| !gone.contains(c));
    for c in now.iter_mut().filter(|c| settled.contains(c)) {
        c.fork = None;
    }
    let saved = if now.is_empty() {
        rt.store.setting_delete(&copies_key(id)).map(drop).map_err(|e| e.to_string())
    } else {
        serde_json::to_value(&now)
            .map_err(|e| e.to_string())
            .and_then(|v| rt.store.setting_set(&copies_key(id), &v).map(drop).map_err(|e| e.to_string()))
    };
    if let Err(e) = saved {
        tracing::warn!(error = %e, "cannot keep which copies of a chat went");
    }
}

/// After a completed turn of the chat: its copies whose fork may carry the conversation by now are
/// looked at off the chat's pipeline.
pub(super) fn release_after_turn(rt: &Arc<Runtime>, id: &SessionId) {
    if !load_copies(rt, id).iter().any(|c| c.fork.is_some()) {
        return;
    }
    let (rt, id) = (Arc::clone(rt), id.clone());
    tauri::async_runtime::spawn_blocking(move || release_copies(&rt, &id));
}

/// At start: every chat's copies whose fork may carry the conversation by now (a run that ended
/// before the chat's turn did). Blocking.
pub(crate) fn release_all(rt: &Runtime) {
    let Ok(keys) = rt.db().and_then(|db| Ok(db.setting_keys("move.staged.")?)) else { return };
    for key in keys {
        release_copies(rt, &SessionId::new(key.trim_start_matches("move.staged.")));
    }
}

/// Whether another chat in `profile`, a branch not launched yet, forks `source` there.
fn branch_forks(rt: &Runtime, id: &SessionId, profile: &ProfileId, source: &str) -> bool {
    let filter =
        monolith_store::SessionFilter { profile_id: Some(profile.clone()), project_id: None, include_archived: true };
    let Ok(rows) = rt.db().and_then(|db| Ok(db.list_sessions(&filter)?)) else { return true };
    rows.iter().any(|r| {
        &r.session.id != id
            && r.session.pending_fork().is_some_and(|f| f.parent_vendor_session.eq_ignore_ascii_case(source))
    })
}

// ---------------------------------------------------------------------------------------
// Pictures and options
// ---------------------------------------------------------------------------------------

/// The chat's pictures folder in `from` and where it goes in `to` (`attachments\<account>\<chat>`);
/// `None` when it has none. Refused when `to` has one already.
fn pictures_of(
    rt: &Runtime,
    id: &SessionId,
    from: &ProfileId,
    to: &ProfileId,
) -> Result<Option<(PathBuf, PathBuf)>, CommandError> {
    let paths = &rt.adapter.config().paths;
    let src = monolith_adapter_claude::attachments::session_dir(paths, from, id)
        .map_err(|e| CommandError::invalid(e.to_string()))?;
    let dst = monolith_adapter_claude::attachments::session_dir(paths, to, id)
        .map_err(|e| CommandError::invalid(e.to_string()))?;
    if !src.exists() {
        return Ok(None);
    }
    if dst.exists() {
        return Err(CommandError::refused("stageFailed", "the chat's pictures are in the other account already"));
    }
    Ok(Some((src, dst)))
}

/// Moves the chat's pictures folder between accounts (nothing to do when `from` has none). A folder
/// with a file open in another program cannot be renamed (`picturesOpen`).
fn move_attachments(rt: &Runtime, id: &SessionId, from: &ProfileId, to: &ProfileId) -> Result<(), CommandError> {
    let Some((src, dst)) = pictures_of(rt, id, from, to)? else { return Ok(()) };
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| CommandError::refused("stageFailed", e.to_string()))?;
    }
    std::fs::rename(&src, &dst).map_err(|e| match e.kind() {
        std::io::ErrorKind::PermissionDenied => {
            CommandError::refused("picturesOpen", "a picture of this chat is open in another program")
        }
        _ => CommandError::refused("stageFailed", e.to_string()),
    })
}

/// What a move did besides the row, taken back from its record (an undo once the row is back, a
/// move that failed before it, the next start after a run that died): the pictures, the copy (or
/// what a copy cut short left), the options and the opt-in as they were, then the record goes.
/// Pictures that cannot go back yet keep the record, so the next start tries again.
fn put_back(rt: &Runtime, id: &SessionId, record: &MoveRecord) {
    let pictures = !record.attachments || {
        let moved = move_attachments(rt, id, &record.to, &record.from);
        if let Err(e) = &moved {
            tracing::warn!(session = %id, error = %e.message, "cannot move the chat's pictures back yet");
        }
        moved.is_ok()
    };
    if let Some(dir) = config_of(rt, &record.to) {
        if let Some(staged) = &record.staged {
            let report = stage::unstage(&dir, staged);
            if !report.kept.is_empty() {
                // The CLI wrote to the copy: it is its own now, and goes with the chat.
                keep_copy(
                    rt,
                    id,
                    StagedCopy { profile: record.to.clone(), staged: staged.clone(), source: None, fork: None },
                );
            }
        }
        if let Some(planned) = &record.planned {
            stage::discard(config_of(rt, &record.from).as_deref(), &dir, planned);
        }
    }
    save_options(rt, id, &record.options);
    // Exactly the opt-in it had: one given in the other account meanwhile is not carried back.
    let bypass =
        if record.bypass { super::bypass::restore_bypass(rt, id) } else { super::bypass::forget_bypass(rt, id) };
    if let Err(e) = bypass {
        tracing::warn!(session = %id, error = %e.message, "cannot put a chat's bypass opt-in back");
    }
    if pictures && let Err(e) = rt.store.setting_delete(&record_key(id)) {
        tracing::warn!(session = %id, error = %e, "cannot drop a move's record");
    }
}

/// What the chat starts with in `to`: a model the target does not offer goes
/// (when its catalog is known), Bypass and Auto that the target's policy refuses go to Ask first,
/// the extension choices of the other account go; folders, effort and Ultracode stay.
fn options_for(
    o: &ChatOptions,
    catalog: Option<&ModelCatalog>,
    policy: &monolith_core::PolicyView,
) -> (ChatOptions, bool) {
    let mut out = o.clone();
    let dropped = match (&o.model, catalog.filter(|c| !c.models.is_empty())) {
        (Some(model), Some(c)) => {
            !c.models.iter().any(|m| &m.value == model || m.resolved_model.as_ref() == Some(model))
        }
        _ => false,
    };
    if dropped {
        out.model = None;
    }
    let mode = o.permission_mode.as_deref();
    if mode == Some(monolith_adapter_claude::bypass::BYPASS_MODE)
        || (mode == Some("auto") && policy.has(PolicyEffect::AutoUnavailable))
    {
        out.permission_mode = Some("default".into());
    }
    out.extensions = None;
    (out, dropped)
}

fn catalog_of(rt: &Runtime, id: &ProfileId) -> Option<ModelCatalog> {
    rt.store.setting_get(&models_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok())
}

fn model_name(catalog: Option<&ModelCatalog>, model: &str) -> String {
    catalog
        .and_then(|c| c.models.iter().find(|m| m.value == model || m.resolved_model.as_deref() == Some(model)))
        .and_then(|m| m.display_name.clone())
        .unwrap_or_else(|| model.to_string())
}

// ---------------------------------------------------------------------------------------
// The preview
// ---------------------------------------------------------------------------------------

/// What a continue does with the conversation.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContinueKind {
    /// The conversation is forked in the target.
    Fork,
    /// Nothing has been said yet: the chat just changes its account.
    Fresh,
    /// The CLI no longer has the conversation: a new chat with a summary is what is left.
    Summary,
}

/// The lines of the dialog that apply.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContinueWarning {
    /// "The whole conversation is sent again."
    Resent,
    /// "Work conversation moves to a personal plan and its data terms."
    ToPersonal,
    /// "<target>'s organization can see this conversation."
    IntoOrganization,
    /// "This conversation moves to another organization."
    OtherOrganization,
    /// "<model> is not offered there, the default model answers."
    ModelDropped,
    /// "Both accounts are the same sign-in."
    SameSignIn,
}

/// Why it cannot happen now, with the refusal's code.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContinueBlock {
    pub code: String,
    pub message: String,
}

/// The chat's model and what answers in the target (`to: None`: the default model).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelChange {
    pub from: String,
    pub to: Option<String>,
}

/// What the dialog shows before the user's click (a read).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContinuePreview {
    /// The account the chat continues from: a pending move's source, which the continue takes back
    /// first (its gate, its lines, its conversation), else the chat's own.
    pub from: ProfileId,
    pub allowed: bool,
    pub block: Option<ContinueBlock>,
    pub kind: ContinueKind,
    pub warnings: Vec<ContinueWarning>,
    pub model: Option<ModelChange>,
    /// What this preview saw; `session_continue` refuses with `continueStale` when it changed.
    pub token: String,
}

/// What `session_continue` did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContinueResult {
    pub profile_id: ProfileId,
    /// The seq of the chat's `accountMoved` event.
    pub seq: u64,
    pub model_dropped: bool,
}

fn refused(code: &str, message: impl Into<String>) -> CommandError {
    CommandError::refused(code, message)
}

/// The two accounts and what the checks of both need.
struct Pair {
    session: Session,
    from: Profile,
    to: Profile,
    project: Project,
    worktree: Option<Worktree>,
}

/// Where a continue starts.
enum Start {
    /// From `p.from`; `undo`: the chat's pending move is taken back first, on the same click, so
    /// the chat continues from that move's source account.
    Move { p: Box<Pair>, undo: bool },
    /// The target is where the chat's pending move came from: going there is the undo alone. `from`
    /// is the account the chat is in now.
    Back { from: ProfileId },
}

/// Whether an account a move came from is still there to go back to (a removed one's folder went).
fn still_there(rt: &Runtime, id: &ProfileId) -> bool {
    get_profile(rt, id).is_ok() && !is_removed(rt, id)
}

/// The chat's pending move that can be taken back: no message followed it and the account it came
/// from is still there.
fn undoable_pending<'a>(
    rt: &Runtime,
    db: &monolith_store::Store,
    session: &'a Session,
) -> Result<Option<&'a AccountMove>, CommandError> {
    let Some(m) = session.pending_move() else { return Ok(None) };
    if db.latest_of_kind(&session.id, &EventKind::UserPrompt)?.is_some_and(|(seq, _)| seq > m.seq) {
        return Ok(None);
    }
    Ok(still_there(rt, &m.from).then_some(m))
}

fn start_of(rt: &Runtime, id: &SessionId, target: &ProfileId) -> Result<Start, CommandError> {
    let db = rt.db()?;
    let session = db.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
    let pending = undoable_pending(rt, db, &session)?;
    let from = match pending {
        Some(m) if &m.from == target => return Ok(Start::Back { from: session.profile_id.clone() }),
        Some(m) => m.from.clone(),
        None => session.profile_id.clone(),
    };
    let undo = pending.is_some();
    Ok(Start::Move { p: Box::new(pair_of(rt, session, &from, target)?), undo })
}

fn pair_of(rt: &Runtime, session: Session, from: &ProfileId, target: &ProfileId) -> Result<Pair, CommandError> {
    let db = rt.db()?;
    let from = get_profile(rt, from)?;
    let to = get_profile(rt, target)?;
    if from.id == to.id {
        return Err(CommandError::invalid("the chat is in that account already"));
    }
    if from.provider_id != to.provider_id {
        return Err(refused("providerMismatch", "another program cannot open this conversation"));
    }
    if is_removed(rt, &to.id) {
        return Err(refused("profileRemoved", "the account was removed"));
    }
    let project = db
        .get_project(&session.project_id)?
        .ok_or_else(|| CommandError::not_found(format!("no project {}", session.project_id)))?;
    let worktree = session.worktree_id.as_ref().map(|w| crate::worktrees::usable(rt, &project, w)).transpose()?;
    Ok(Pair { session, from, to, project, worktree })
}

/// The target can run the chat now: signed in under its pin, no sign-in running, its program
/// there, its policy allowing this CLI. Returns the target's policy view (blocking).
fn check_target(rt: &Runtime, p: &Pair) -> Result<monolith_core::PolicyView, CommandError> {
    // Removed, or its sign-in runs (`profileRemoved`, `signInRunning`).
    crate::sessions::lifecycle::check_launchable_profile(rt, &p.to.id)?;
    let view = view_of(rt, &p.to.id)?;
    match view.sign_in {
        SignInState::SignedIn if p.to.identity_pin.is_some() => {}
        SignInState::IdentityChanged => {
            return Err(refused("identityChanged", format!("{} is signed in as another account now", p.to.label)));
        }
        _ => return Err(refused("notSignedIn", format!("{} needs a sign-in", p.to.label))),
    }
    let cli =
        rt.adapter.resolve_cli_blocking().map_err(|_| refused("programMissing", "Claude Code is not installed"))?;
    let cwd = p.worktree.as_ref().map_or_else(|| p.project.path.clone(), Worktree::chat_dir);
    let policy = rt.adapter.policy_view_blocking(&p.to, Some((&p.project.id, &cwd)), Some(cli.version));
    if policy.has(PolicyEffect::VersionBlocked) {
        return Err(refused(
            "policyVersionBlocked",
            format!("{}'s organization does not allow this Claude Code version", p.to.label),
        ));
    }
    Ok(policy)
}

/// The source is quiet: no turn, card, launch, queued message, background task,
/// schedule, and no other process holds its conversation.
fn check_quiet(rt: &Runtime, session: &Session, live: Option<&Arc<LiveSession>>) -> Result<(), CommandError> {
    if let Some(live) = live {
        if super::branch::source_busy(live) {
            return Err(refused("sourceBusy", "wait for the answer, or stop it"));
        }
        if live.chat.close_facts().is_some_and(|f| !f.held_by().is_empty()) {
            return Err(refused("backgroundWork", "something still runs in this chat"));
        }
    }
    let running = live.is_some_and(|l| l.chat.is_running());
    let locks = rt.adapter.locks();
    let held = !running
        && session
            .vendor_sessions
            .iter()
            .filter_map(|v| vendor::session_id(&v.vendor_session_id))
            .any(|id| locks.is_open(&id));
    if held {
        return Err(refused("conversationOpen", "this chat is open in a terminal"));
    }
    Ok(())
}

/// Whether the chat has said anything yet.
fn has_prompt(rt: &Runtime, id: &SessionId) -> Result<bool, CommandError> {
    Ok(rt.db()?.latest_of_kind(id, &EventKind::UserPrompt)?.is_some())
}

/// The conversation the move forks: the open chat's own, else the newest one of
/// the source account Monolith may resume, else a pending branch's parent; `None` when nothing
/// has been said. Refused: `noTranscript`, `ambiguousTranscript`.
fn source_of(rt: &Runtime, p: &Pair, live: Option<String>) -> Result<Option<String>, CommandError> {
    let dir = rt.adapter.account_config_dir(&p.from);
    let found = |id: &str| -> Result<bool, CommandError> {
        let Some(dir) = &dir else { return Ok(false) };
        match stage::find_transcript(dir, id) {
            Ok(_) => Ok(true),
            Err(stage::FindError::None) => Ok(false),
            Err(stage::FindError::Many) => {
                Err(refused("ambiguousTranscript", "Claude Code no longer has this conversation"))
            }
        }
    };
    // A pending move forks what it would have forked: from its source when it is taken back
    // first, else from its copy in this account.
    let candidates = p
        .session
        .pending_move()
        .and_then(|m| m.source_vendor_session.clone())
        .into_iter()
        .chain(live.and_then(|v| vendor::session_id(&v)))
        .chain(rt.adapter.resume_target(&p.session, &p.from))
        .chain(p.session.pending_fork().and_then(|f| vendor::session_id(&f.parent_vendor_session)));
    for id in candidates {
        if found(&id)? {
            return Ok(Some(id));
        }
    }
    if has_prompt(rt, &p.session.id)? {
        return Err(refused("noTranscript", "Claude Code no longer has this conversation"));
    }
    Ok(None)
}

/// The lines about plans, organizations and sign-ins (an unknown plan is an organization's for
/// these lines).
fn plan_lines(rt: &Runtime, p: &Pair) -> Vec<ContinueWarning> {
    let same = match (&p.from.identity_pin, &p.to.identity_pin) {
        (Some(a), Some(b)) => monolith_adapter_claude::identity::same_account(a, b),
        _ => false,
    };
    if same {
        return vec![ContinueWarning::SameSignIn];
    }
    let from_org = plan_kind(rt, &p.from.id) != PlanKind::Personal;
    let to_kind = plan_kind(rt, &p.to.id);
    let org = |profile: &Profile| profile.identity_pin.as_ref().and_then(|pin| pin.organization_id.clone());
    match (from_org, to_kind != PlanKind::Personal) {
        (true, false) => vec![ContinueWarning::ToPersonal],
        (false, true) => vec![ContinueWarning::IntoOrganization],
        (true, true) => match (org(&p.from), org(&p.to)) {
            (Some(a), Some(b)) if a == b => Vec::new(),
            _ => vec![ContinueWarning::OtherOrganization],
        },
        (false, false) => Vec::new(),
    }
}

fn token_of(
    id: &SessionId,
    to: &Profile,
    last_seq: u64,
    policy: Option<&monolith_core::PolicyView>,
    rule: bool,
) -> String {
    let pin = to.identity_pin.as_ref().map(monolith_adapter_claude::identity::pin_fingerprint).unwrap_or_default();
    let policy = policy.map(|p| serde_json::to_string(p).unwrap_or_default()).unwrap_or_default();
    let mut h = Sha256::new();
    for part in [id.as_str(), to.id.as_str(), &last_seq.to_string(), &pin, &policy, &rule.to_string()] {
        h.update(part.as_bytes());
        h.update([0]);
    }
    h.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// The preview (blocking). `live_vendor`: the open chat's own conversation.
fn preview(
    rt: &Runtime,
    id: &SessionId,
    target: &ProfileId,
    live: Option<&Arc<LiveSession>>,
) -> Result<ContinuePreview, CommandError> {
    let last_seq = rt.db()?.last_seq(id)?.unwrap_or(0);
    let (p, undo) = match start_of(rt, id, target)? {
        Start::Move { p, undo } => (p, undo),
        Start::Back { from } => {
            // Back where the pending move came from: nothing is copied or sent again.
            let to = get_profile(rt, target)?;
            return Ok(ContinuePreview {
                from,
                allowed: true,
                block: None,
                kind: ContinueKind::Fresh,
                warnings: Vec::new(),
                model: None,
                token: token_of(id, &to, last_seq, None, true),
            });
        }
    };
    let rule = continue_allowed(rt, &p.from.id, &p.to.id);
    // The options the move takes along are those its undo puts back.
    let options =
        undo.then(|| load_record(rt, id).map(|r| r.options)).flatten().unwrap_or_else(|| load_options(rt, id));
    let catalog = catalog_of(rt, &p.to.id);
    let blocked = |e: CommandError, kind: ContinueKind| ContinuePreview {
        from: p.from.id.clone(),
        allowed: false,
        block: Some(ContinueBlock { code: e.code.clone().unwrap_or_else(|| "refused".into()), message: e.message }),
        kind,
        warnings: Vec::new(),
        model: None,
        token: String::new(),
    };
    if !rule {
        return Ok(blocked(not_allowed(&p.from.label), ContinueKind::Fork));
    }
    let policy = match check_target(rt, &p) {
        Ok(policy) => policy,
        Err(e) => return Ok(blocked(e, ContinueKind::Fork)),
    };
    if let Err(e) = check_quiet(rt, &p.session, live) {
        return Ok(blocked(e, ContinueKind::Fork));
    }
    let source = match source_of(rt, &p, live.and_then(|l| l.chat.vendor_session())) {
        Ok(s) => s,
        Err(e) => return Ok(blocked(e, ContinueKind::Summary)),
    };
    let kind = if source.is_some() { ContinueKind::Fork } else { ContinueKind::Fresh };
    let (_, dropped) = options_for(&options, catalog.as_ref(), &policy);
    let mut warnings = vec![ContinueWarning::Resent];
    warnings.extend(plan_lines(rt, &p));
    let model = options
        .model
        .as_deref()
        .filter(|_| dropped)
        .map(|m| ModelChange { from: model_name(catalog_of(rt, &p.from.id).as_ref(), m), to: None });
    if dropped {
        warnings.push(ContinueWarning::ModelDropped);
    }
    Ok(ContinuePreview {
        from: p.from.id.clone(),
        allowed: true,
        block: None,
        kind,
        warnings,
        model,
        token: token_of(id, &p.to, last_seq, Some(&policy), rule),
    })
}

/// What the dialog's Continue may do (blocking): the checks on the row as it is,
/// with `token` against what the preview saw.
enum Checked {
    Back,
    Move { p: Box<Pair>, policy: Box<monolith_core::PolicyView>, source: Option<String>, undo: bool },
}

fn check_continue(
    rt: &Runtime,
    id: &SessionId,
    target: &ProfileId,
    live: Option<&Arc<LiveSession>>,
    token: Option<&str>,
) -> Result<Checked, CommandError> {
    let last_seq = rt.db()?.last_seq(id)?.unwrap_or(0);
    let stale = |seen: String| token.is_some_and(|t| t != seen);
    let (p, undo) = match start_of(rt, id, target)? {
        Start::Back { .. } => {
            if stale(token_of(id, &get_profile(rt, target)?, last_seq, None, true)) {
                return Err(refused("continueStale", "something changed; check again"));
            }
            return Ok(Checked::Back);
        }
        Start::Move { p, undo } => (p, undo),
    };
    if !continue_allowed(rt, &p.from.id, &p.to.id) {
        return Err(not_allowed(&p.from.label));
    }
    let policy = check_target(rt, &p)?;
    check_quiet(rt, &p.session, live)?;
    if stale(token_of(id, &p.to, last_seq, Some(&policy), true)) {
        return Err(refused("continueStale", "something changed; check again"));
    }
    let source = source_of(rt, &p, live.and_then(|l| l.chat.vendor_session()))?;
    Ok(Checked::Move { p, policy: Box::new(policy), source, undo })
}

/// What a continue of the chat into `target` would do and say (a read; nothing is copied or
/// launched).
#[tauri::command]
#[specta::specta]
pub async fn session_continue_preview(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    target: ProfileId,
) -> Result<ContinuePreview, CommandError> {
    let rt = Arc::clone(&rt);
    let live = rt.sessions.find(&session_id);
    tauri::async_runtime::spawn_blocking(move || preview(&rt, &session_id, &target, live.as_ref()))
        .await
        .map_err(CommandError::join)?
}

// ---------------------------------------------------------------------------------------
// The move
// ---------------------------------------------------------------------------------------

/// Takes an open chat out of this run's registry (its account changes under it): its adapter
/// chat closes and its pipeline ends; a view's channel waits for the chat's next opening, so it
/// gets the move's event and everything after it.
async fn retire_live(rt: &Arc<Runtime>, id: &SessionId) {
    let Some(live) = rt.sessions.find(id) else { return };
    live.chat.close().await;
    live.pumped(Duration::from_secs(5)).await;
    let mut waiting = lock(&rt.sessions.waiting);
    if let Some(live) = rt.sessions.remove(id)
        && let Some(channel) = lock(&live.timeline).take()
    {
        waiting.insert(id.clone(), channel);
    }
}

/// An app event of a chat that is not open in this run, stored in the same transaction as the
/// row's new account; sent to the view that waits for it.
fn tell_waiting(rt: &Runtime, id: &SessionId, e: &Event) {
    if let Some(channel) = lock(&rt.sessions.waiting).get(id)
        && channel.send(vec![e.clone()]).is_err()
    {
        tracing::debug!(session = %id, "the waiting view is gone");
    }
}

fn account_ref(profile: &Profile) -> serde_json::Value {
    serde_json::json!({ "id": profile.id, "name": profile.label })
}

/// The move's steps for a quiet, closed chat (blocking), on the user's click `by`. A failure
/// undoes what was done, in reverse order, and is `stageFailed` (or the copy's own code).
fn do_move(
    rt: &Runtime,
    by: &UserAction,
    p: &Pair,
    source: Option<String>,
    policy: &monolith_core::PolicyView,
) -> Result<ContinueResult, CommandError> {
    let id = p.session.id.clone();
    if let Some(earlier) = load_record(rt, &id) {
        if earlier.from == p.session.profile_id {
            // A move cut short whose pictures could not go back yet: they go back first.
            put_back(rt, &id, &earlier);
            if load_record(rt, &id).is_some() {
                return Err(refused("picturesOpen", "a picture of this chat is open in another program"));
            }
        } else {
            // A move before this one that could not be taken back (its source went, or a message
            // followed it): what it copied stays with the chat.
            keep_what_stays(rt, &id, earlier, None);
        }
    }
    let options = load_options(rt, &id);
    let bypass = super::bypass::load_bypass(&rt.store, &id);
    let mut record = MoveRecord {
        from: p.from.id.clone(),
        to: p.to.id.clone(),
        source: source.clone(),
        staged: None,
        planned: None,
        options: options.clone(),
        bypass,
        attachments: false,
    };
    save_record(rt, &id, &record)?;
    let fail = |record: &MoveRecord, e: CommandError| {
        put_back(rt, &id, record);
        e
    };
    // The copy: what it writes is in the record before its first file is.
    if let Some(conversation) = &source {
        let (Some(src), Some(dst)) = (rt.adapter.account_config_dir(&p.from), rt.adapter.account_config_dir(&p.to))
        else {
            return Err(fail(&record, refused("stageFailed", "an account has no folder")));
        };
        let staged = stage_conversation(by, &src, &dst, conversation, |planned| {
            record.planned = Some(planned.clone());
            save_record(rt, &id, &record).map_err(|e| StageError::Io(e.message))
        });
        match staged {
            Ok(staged) => {
                record.staged = Some(staged);
                record.planned = None;
            }
            Err(e) => return Err(fail(&record, stage_refusal(&e))),
        }
        if let Err(e) = save_record(rt, &id, &record) {
            return Err(fail(&record, e));
        }
    }
    // The pictures, recorded before they move.
    match pictures_of(rt, &id, &p.from.id, &p.to.id) {
        Err(e) => return Err(fail(&record, e)),
        Ok(None) => {}
        Ok(Some(_)) => {
            record.attachments = true;
            if let Err(e) = save_record(rt, &id, &record) {
                return Err(fail(&record, e));
            }
            if let Err(e) = move_attachments(rt, &id, &p.from.id, &p.to.id) {
                return Err(fail(&record, e));
            }
        }
    }
    // The options: never a bypass opt-in in another account.
    let (moved, dropped) = options_for(&options, catalog_of(rt, &p.to.id).as_ref(), policy);
    save_options(rt, &id, &moved);
    if bypass && let Err(e) = super::bypass::forget_bypass(rt, &id) {
        return Err(fail(&record, e));
    }
    // The row and its event, in one transaction.
    let mut session = p.session.clone();
    session.move_account(Moving {
        to: p.to.id.clone(),
        from_name: p.from.label.clone(),
        to_name: p.to.label.clone(),
        source: source.clone(),
        vendor_session: new_vendor_session_id(),
        identity: super::identity::current(&p.to),
        at: now(),
    });
    let mut e = Event::new(
        id.clone(),
        now(),
        EventKind::Other("accountMoved".into()),
        monolith_core::EventSource::App,
        serde_json::json!({
            "from": account_ref(&p.from),
            "to": account_ref(&p.to),
            "modelDropped": dropped,
            "fresh": source.is_none(),
        }),
    );
    let seq = match rt.db().and_then(|db| Ok(db.move_session(&mut session, &p.from.id, &mut e)?)) {
        Ok(seq) => seq,
        Err(err) => return Err(fail(&record, refused("stageFailed", err.message))),
    };
    tell_waiting(rt, &id, &e);
    rt.account_events.account(&p.from.id);
    rt.account_events.account(&p.to.id);
    tracing::info!(session = %id, fresh = source.is_none(), "chat continued in another account");
    Ok(ContinueResult { profile_id: p.to.id.clone(), seq, model_dropped: dropped })
}

/// The one way a conversation is copied into another account's folder: on the user's click (the
/// dialog's Continue, or the first message after it). `record` keeps what it is about to write.
fn stage_conversation(
    by: &UserAction,
    source: &Path,
    target: &Path,
    id: &str,
    record: impl FnOnce(&Planned) -> Result<(), StageError>,
) -> Result<Staged, StageError> {
    tracing::info!(by = by.command(), "copying a conversation into another account's folder");
    stage::stage_recorded(source, target, id, record)
}

pub(crate) fn stage_refusal(e: &StageError) -> CommandError {
    match e.code() {
        "noTranscript" | "ambiguousTranscript" => refused(e.code(), "Claude Code no longer has this conversation"),
        "sourceBusy" => refused("sourceBusy", "the conversation changed while it was copied; wait for the answer"),
        _ => refused("stageFailed", e.to_string()),
    }
}

/// "Continue" in the dialog: the chat goes on in `target`, in place. Nothing is launched
/// and nothing reaches a CLI; the user's next message does.
#[tauri::command]
#[specta::specta]
pub async fn session_continue(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    target: ProfileId,
    token: String,
) -> Result<ContinueResult, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let by = UserAction::clicked("session_continue");
    let mut accounts = {
        let rt = Arc::clone(&rt);
        let id = session_id.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ProfileId>, CommandError> {
            let s = rt.db()?.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            Ok(s.pending_move().map(|m| m.from.clone()).into_iter().chain([s.profile_id]).collect())
        })
        .await
        .map_err(CommandError::join)??
    };
    // No sign-in, sign-out or removal of an account it touches meanwhile (in id order).
    accounts.push(target.clone());
    accounts.sort();
    accounts.dedup();
    let _ops = accounts.iter().map(|a| rt.profile_ops.begin(a, ProfileOp::Launch)).collect::<Result<Vec<_>, _>>()?;
    let check = |token: Option<String>| {
        let (rt, id, target, live) =
            (Arc::clone(&rt), session_id.clone(), target.clone(), rt.sessions.find(&session_id));
        async move {
            tauri::async_runtime::spawn_blocking(move || {
                check_continue(&rt, &id, &target, live.as_ref(), token.as_deref())
            })
            .await
            .map_err(CommandError::join)?
        }
    };
    // The checks before anything changes, against what the preview saw.
    let mut checked = check(Some(token)).await?;
    // A pending move is taken back first, on the same click; then the checks again on
    // the row as it is now.
    if matches!(checked, Checked::Back | Checked::Move { undo: true, .. }) {
        if let Some(live) = rt.sessions.find(&session_id)
            && live.chat.is_running()
            && (super::branch::source_busy(&live) || !live.chat.close_idle(&by).await)
        {
            return Err(refused("sourceBusy", "wait for the answer, or stop it"));
        }
        let seq = undo_move(&rt, &session_id, Undo::Pending).await?;
        if matches!(checked, Checked::Back) {
            return Ok(ContinueResult { profile_id: target.clone(), seq, model_dropped: false });
        }
        checked = check(None).await?;
    }
    let Checked::Move { p, policy, source: wanted_source, .. } = checked else {
        return Err(refused("continueStale", "something changed; check again"));
    };
    let live = rt.sessions.find(&session_id);
    // The source's process ends; one that does not end in time keeps the chat here.
    if let Some(live) = &live
        && live.chat.is_running()
        && (!live.chat.close_idle(&by).await || !live.wait_exited(rt.adapter.config().session.close_wait()).await)
    {
        return Err(refused("sourceBusy", "wait for the answer, or stop it"));
    }
    retire_live(&rt, &session_id).await;
    let rt2 = Arc::clone(&rt);
    let result = tauri::async_runtime::spawn_blocking(move || do_move(&rt2, &by, &p, wanted_source, &policy))
        .await
        .map_err(CommandError::join)??;
    Ok(result)
}

// ---------------------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------------------

/// Which moves an undo takes back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Undo {
    /// The user's Undo, or a new continue: a pending move no message followed, or a failed one.
    Pending,
    /// The CLI refused the move at its first launch.
    Refused,
}

/// Takes the chat's last move back (blocking part), all or nothing: everything is checked
/// first; the pictures go back (refused while one is open: `picturesOpen`), then the row with its
/// event in one transaction, then the rest from the record (replayed by the next start when the
/// run dies before). Refused: `cannotUndo`, also when the account it came from was removed.
fn undo_blocking(rt: &Runtime, id: &SessionId, which: Undo) -> Result<u64, CommandError> {
    let db = rt.db()?;
    let session = db.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
    let Some(last) = session.moves.last().cloned() else {
        return Err(refused("cannotUndo", "this chat has no move to take back"));
    };
    let after_prompt = db.latest_of_kind(id, &EventKind::UserPrompt)?.is_some_and(|(seq, _)| seq > last.seq);
    let undoable = match which {
        Undo::Pending => last.state == MoveState::Failed || (last.state == MoveState::Pending && !after_prompt),
        Undo::Refused => last.state != MoveState::Done,
    };
    if !undoable {
        return Err(refused("cannotUndo", "a message followed the move; it stays"));
    }
    let mut back = session.clone();
    let undone = back.undo_move().ok_or_else(|| refused("cannotUndo", "this move cannot be taken back"))?;
    if !still_there(rt, &undone.from) {
        return Err(refused("cannotUndo", format!("{} was removed; the chat goes on here", undone.from_name)));
    }
    let to = get_profile(rt, &undone.from)?;
    let record = load_record(rt, id).filter(|r| r.from == undone.from && r.to == undone.to);
    // The pictures first: the one step that can be refused, before anything else changed.
    let pictures = record.as_ref().is_some_and(|r| r.attachments);
    if pictures {
        move_attachments(rt, id, &undone.to, &undone.from)?;
    }
    let bypass = record.as_ref().map_or_else(|| super::bypass::load_bypass(&rt.store, id), |r| r.bypass);
    let mut e = Event::new(
        id.clone(),
        now(),
        EventKind::Other("accountMoveUndone".into()),
        monolith_core::EventSource::App,
        serde_json::json!({
            "of": undone.seq,
            "to": account_ref(&to),
            "refused": which == Undo::Refused,
            "bypassOptIn": bypass,
        }),
    );
    let seq = match db.move_session(&mut back, &undone.to, &mut e) {
        Ok(seq) => seq,
        Err(err) => {
            if pictures && let Err(e) = move_attachments(rt, id, &undone.from, &undone.to) {
                tracing::warn!(session = %id, error = %e.message, "cannot return the chat's pictures to the move");
            }
            return Err(err.into());
        }
    };
    // The row is back: the copy, the options and the opt-in follow from the record.
    if let Some(record) = &record {
        put_back(rt, id, record);
    }
    tell_waiting(rt, id, &e);
    rt.account_events.account(&undone.from);
    rt.account_events.account(&undone.to);
    tracing::info!(session = %id, refused = which == Undo::Refused, "a move to another account was taken back");
    Ok(seq)
}

/// The caller ended an idle process of the chat on the user's click; one that still runs (the CLI
/// refused the move and is being stopped) is waited for.
async fn undo_move(rt: &Arc<Runtime>, id: &SessionId, which: Undo) -> Result<u64, CommandError> {
    if let Some(live) = rt.sessions.find(id)
        && live.chat.is_running()
        && !live.wait_exited(rt.adapter.config().session.close_wait()).await
    {
        return Err(refused("sourceBusy", "wait for the answer, or stop it"));
    }
    retire_live(rt, id).await;
    let (rt, id) = (Arc::clone(rt), id.clone());
    tauri::async_runtime::spawn_blocking(move || undo_blocking(&rt, &id, which)).await.map_err(CommandError::join)?
}

/// Undo on the divider of a move no message followed: the chat is where it was. Refused:
/// `cannotUndo`, `sourceBusy`.
#[tauri::command]
#[specta::specta]
pub async fn session_continue_undo(rt: State<'_, Arc<Runtime>>, session_id: SessionId) -> Result<u64, CommandError> {
    let rt = Arc::clone(&rt);
    let session = {
        let (rt, id) = (Arc::clone(&rt), session_id.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<Session, CommandError> {
            rt.db()?.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))
        })
        .await
        .map_err(CommandError::join)??
    };
    let Some(last) = session.moves.last() else {
        return Err(refused("cannotUndo", "this chat has no move to take back"));
    };
    let (first, second) = if last.from <= last.to { (&last.from, &last.to) } else { (&last.to, &last.from) };
    let _ops = (rt.profile_ops.begin(first, ProfileOp::Launch)?, rt.profile_ops.begin(second, ProfileOp::Launch)?);
    // An idle process of the moved chat ends on this click.
    if let Some(live) = rt.sessions.find(&session_id)
        && live.chat.is_running()
    {
        let by = UserAction::clicked("session_continue_undo");
        if super::branch::source_busy(&live) || !live.chat.close_idle(&by).await {
            return Err(refused("sourceBusy", "wait for the answer, or stop it"));
        }
    }
    undo_move(&rt, &session_id, Undo::Pending).await
}

// ---------------------------------------------------------------------------------------
// What the chat's own events say about its move
// ---------------------------------------------------------------------------------------

/// The store side of a moved chat's launch events (`persist`): the CLI took the move (an init
/// that names the chat's conversation), or refused it (`continueFailed`). Returns whether the
/// refusal's undo should follow.
pub(super) fn note_move_event(
    rt: &Runtime,
    db: &monolith_store::Store,
    id: &SessionId,
    e: &Event,
) -> Result<bool, monolith_store::StoreError> {
    let took = e.kind == EventKind::VendorSessionStarted && e.payload["vendorSessionId"].is_string();
    let failed = e.kind == EventKind::TurnFailed && e.payload["subtype"] == "continueFailed";
    if !took && !failed {
        return Ok(false);
    }
    let Some(mut s) = db.get_session(id)? else { return Ok(false) };
    let Some(m) = s.moves.last_mut().filter(|m| m.state == MoveState::Pending) else { return Ok(false) };
    m.state = if failed { MoveState::Failed } else { MoveState::Done };
    db.upsert_session(&s)?;
    if took {
        settle_done(rt, id, e.payload["vendorSessionId"].as_str().map(str::to_string));
    }
    Ok(failed)
}

/// The CLI refused the move at its first launch: once its process has ended, the
/// move is taken back, so the chat goes on where it was; the failed turn's line offers the
/// hand-off.
pub(super) fn undo_refused(rt: &Arc<Runtime>, id: &SessionId) {
    let (rt, id) = (Arc::clone(rt), id.clone());
    tauri::async_runtime::spawn(async move {
        if let Some(live) = rt.sessions.find(&id) {
            live.wait_exited(rt.adapter.config().session.close_wait()).await;
        }
        if let Err(e) = undo_move(&rt, &id, Undo::Refused).await {
            tracing::warn!(session = %id, error = %e.message, "cannot take a refused move back");
        }
    });
}

/// Before the first launch of a moved chat (`session_send`, the user's click `by`): the copy is
/// still there and the source's transcript is still the one copied; else it is copied again (the
/// user went on in a terminal meanwhile, or the copy went). Blocking.
pub(super) fn ensure_staged(rt: &Runtime, by: &UserAction, id: &SessionId) -> Result<(), CommandError> {
    let Some(session) = rt.db()?.get_session(id)? else { return Ok(()) };
    let Some(m) = session.pending_move() else { return Ok(()) };
    let Some(source) = m.source_vendor_session.clone() else { return Ok(()) };
    let Some(mut record) = load_record(rt, id) else {
        return Err(refused("stageFailed", "the record of this move is gone; undo it and continue again"));
    };
    let Some(dst) = config_of(rt, &m.to) else {
        return Err(refused("stageFailed", "this account has no folder"));
    };
    // The source's folder while its account is there (a removed account's went with it).
    let src = config_of(rt, &m.from).filter(|_| !is_removed(rt, &m.from));
    if record.staged.as_ref().is_some_and(|s| stage::still_staged(src.as_deref(), &dst, s, &source)) {
        return Ok(());
    }
    let Some(src) = src else {
        return Err(refused("noTranscript", "Claude Code no longer has this conversation"));
    };
    // Copied again: the old copy goes first, and what a copy cut short left.
    if let Some(old) = record.staged.take() {
        stage::unstage(&dst, &old);
    }
    if let Some(planned) = record.planned.take() {
        stage::discard(Some(&src), &dst, &planned);
    }
    save_record(rt, id, &record)?;
    let staged = stage_conversation(by, &src, &dst, &source, |planned| {
        record.planned = Some(planned.clone());
        save_record(rt, id, &record).map_err(|e| StageError::Io(e.message))
    })
    .map_err(|e| stage_refusal(&e))?;
    record.staged = Some(staged);
    record.planned = None;
    save_record(rt, id, &record)
}

// ---------------------------------------------------------------------------------------
// The next start after a crash
// ---------------------------------------------------------------------------------------

/// Each record a run left: a row still in `from` had its move cut short, or its undo after
/// the row went back (the pictures, the copy or what a copy cut short left, the options and the
/// opt-in go back); a row in `to` whose move the CLI took keeps its copy with the chat; a row in
/// `to` still pending or refused keeps its record.
pub(crate) fn recover(rt: &Runtime) {
    let Ok(db) = rt.db() else { return };
    let Ok(keys) = db.setting_keys("move.pending.") else { return };
    for key in keys {
        let id = SessionId::new(key.trim_start_matches("move.pending."));
        let Some(record) = load_record(rt, &id) else { continue };
        let row = db.get_session(&id).ok().flatten();
        match row {
            None => forget_chat(rt, &id),
            Some(s) if s.profile_id == record.from => {
                put_back(rt, &id, &record);
                tracing::info!(session = %id, "a move cut short by the last run was taken back");
            }
            Some(s) if s.profile_id == record.to && s.moves.last().is_some_and(|m| m.state == MoveState::Done) => {
                settle_done(rt, &id, s.current_vendor_session().map(|v| v.vendor_session_id.clone()));
            }
            Some(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use monolith_adapter_claude::adapter::{AdapterConfig, BaseEnv, ClaudeAdapter};
    use monolith_adapter_claude::runner::{CommandRunner, RunError, RunOutput, RunRequest};
    use monolith_core::{ForkKind, IdentityPin, Paths, ProviderId};

    use super::*;
    use crate::store::StoreHandle;

    const V1: &str = "0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e";
    const CANARY: &str = "canary: never copied, listed or read";

    /// A CLI that only says its version: nothing here runs an account command.
    struct VersionOnly;

    impl CommandRunner for VersionOnly {
        fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError> {
            assert_eq!(request.args, ["--version"], "only the version is asked");
            Ok(RunOutput { exit_code: Some(0), stdout: "2.1.400 (Claude Code)\n".into(), stderr: String::new() })
        }
    }

    struct World {
        tmp: tempfile::TempDir,
        rt: Arc<Runtime>,
        work: Profile,
        personal: Profile,
        project: Project,
    }

    fn pin(org: &str, email: &str) -> IdentityPin {
        IdentityPin {
            auth_method: "claude.ai".into(),
            config_directory: PathBuf::from(r"C:\unused"),
            organization_id: Some(org.into()),
            email_hash: Some(email.into()),
            pinned_at: Timestamp(1),
        }
    }

    fn account(rt: &Runtime, tmp: &Path, id: &str, label: &str, plan: &str, pin: IdentityPin) -> Profile {
        let home = tmp.join(id).join("claude");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".credentials.json"), CANARY).unwrap();
        let profile = Profile {
            id: ProfileId::new(id),
            provider_id: ProviderId::new("claude"),
            label: label.into(),
            color: "#8457c9".into(),
            home_dir: Some(home),
            identity_pin: Some(pin),
            created_at: Timestamp(1),
        };
        rt.db().unwrap().upsert_profile(&profile).unwrap();
        crate::accounts::note_plan(rt, &profile.id, plan, Timestamp(2));
        profile
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        for d in paths.protected_dirs() {
            std::fs::create_dir_all(d).unwrap();
        }
        let exe = Runtime::stand_in_cli(tmp.path());
        let mut config = AdapterConfig::new(paths.clone(), "0.0.0-test", "ab".repeat(32));
        config.exe_override = Some(exe);
        config.min_exe_bytes = 0;
        config.base_env = BaseEnv::Fixed(vec![
            ("USERPROFILE".into(), tmp.path().join("user").display().to_string()),
            ("SystemRoot".into(), r"C:\Windows".into()),
        ]);
        let adapter = ClaudeAdapter::with_runner(config, Err("no bridge in unit tests".into()), Arc::new(VersionOnly));
        let rt = Runtime::for_tests_with(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()), Arc::new(adapter));
        let work = account(&rt, tmp.path(), "work1234", "Claude Work", "team", pin("org-w", "hash-w"));
        let personal = account(&rt, tmp.path(), "pers5678", "Claude Personal", "max", pin("org-p", "hash-p"));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(&folder).unwrap();
        let project = Project { id: ProjectId::new("p1"), name: "atlas".into(), path: folder, repo: None };
        rt.db().unwrap().upsert_project(&project).unwrap();
        World { tmp, rt, work, personal, project }
    }

    fn transcript(profile: &Profile, id: &str, text: &str) -> PathBuf {
        let dir = profile.home_dir.as_ref().unwrap().join("projects").join("C--proj");
        std::fs::create_dir_all(dir.join(id).join("subagents")).unwrap();
        std::fs::write(dir.join(id).join("subagents").join("agent-1.jsonl"), "{}\n").unwrap();
        let file = dir.join(format!("{id}.jsonl"));
        std::fs::write(&file, text).unwrap();
        file
    }

    impl World {
        /// Chat `id` of `profile` whose conversation is `vendor`; with `said`, a message of the
        /// user and a transcript in the account's folder.
        fn chat(&self, id: &str, profile: &Profile, vendor: &str, said: bool) -> Session {
            let s = Session {
                id: SessionId::new(id),
                provider_id: ProviderId::new("claude"),
                profile_id: profile.id.clone(),
                project_id: self.project.id.clone(),
                worktree_id: None,
                vendor_sessions: vec![VendorSessionRef {
                    vendor_session_id: vendor.into(),
                    transcript_path: None,
                    started_at: Timestamp(1),
                    profile_id: Some(profile.id.clone()),
                }],
                title: "Fix flaky migration".into(),
                status: SessionStatus::Exited,
                parent_session_id: None,
                created_at: Timestamp(1),
                archived: false,
                started_identity: super::super::identity::current(profile),
                fork: None,
                moves: Vec::new(),
            };
            let db = self.rt.db().unwrap();
            db.upsert_session(&s).unwrap();
            if said {
                let mut e = Event::new(
                    s.id.clone(),
                    Timestamp(2),
                    EventKind::UserPrompt,
                    monolith_core::EventSource::App,
                    serde_json::json!({ "text": "fix it" }),
                );
                db.append_event(&mut e).unwrap();
                transcript(profile, vendor, "{\"type\":\"user\",\"text\":\"lantern\"}\n");
            }
            s
        }

        fn session(&self, id: &str) -> Session {
            self.rt.db().unwrap().get_session(&SessionId::new(id)).unwrap().unwrap()
        }

        fn preview(&self, id: &str, to: &Profile) -> ContinuePreview {
            preview(&self.rt, &SessionId::new(id), &to.id, None).unwrap()
        }

        /// The click's steps without the async parts (no chat is open in these tests).
        fn continue_to(&self, id: &str, to: &Profile) -> Result<ContinueResult, CommandError> {
            let token = self.preview(id, to).token;
            let sid = SessionId::new(id);
            let mut checked = check_continue(&self.rt, &sid, &to.id, None, Some(&token))?;
            if matches!(checked, Checked::Back | Checked::Move { undo: true, .. }) {
                let seq = undo_blocking(&self.rt, &sid, Undo::Pending)?;
                if matches!(checked, Checked::Back) {
                    return Ok(ContinueResult { profile_id: to.id.clone(), seq, model_dropped: false });
                }
                checked = check_continue(&self.rt, &sid, &to.id, None, None)?;
            }
            let Checked::Move { p, policy, source, undo: false } = checked else { panic!("checked twice") };
            do_move(&self.rt, &UserAction::clicked("session_continue"), &p, source, &policy)
        }

        fn copies(&self, profile: &Profile) -> Vec<String> {
            let root = profile.home_dir.as_ref().unwrap().join("projects");
            let mut out = Vec::new();
            let mut stack = vec![root.clone()];
            while let Some(d) = stack.pop() {
                for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
                    let path = e.path();
                    if path.is_dir() {
                        stack.push(path);
                    } else {
                        out.push(path.strip_prefix(&root).unwrap().display().to_string().replace('\\', "/"));
                    }
                }
            }
            out.sort();
            out
        }
    }

    fn hash(path: &Path) -> String {
        stage::hash_file(path).unwrap()
    }

    #[test]
    fn the_gate_is_an_organizations_and_goes_with_its_accounts() {
        let w = world();
        let rt = &w.rt;
        assert!(continue_allowed(rt, &w.personal.id, &w.work.id), "a personal account's chats continue anywhere");
        assert!(!continue_allowed(rt, &w.work.id, &w.personal.id), "off for every target of an organization's");
        assert!(continue_allowed(rt, &w.work.id, &w.work.id), "an organization's chats stay in its own account");
        let refused = set_rule(rt, &w.personal.id, &w.work.id, true).unwrap_err();
        assert_eq!(refused.code.as_deref(), Some("notOrganization"));
        assert_eq!(set_rule(rt, &w.work.id, &w.personal.id, true).unwrap(), vec![w.personal.id.clone()]);
        assert!(continue_allowed(rt, &w.work.id, &w.personal.id));
        assert_eq!(view_of(rt, &w.work.id).unwrap().continue_to, vec![w.personal.id.clone()]);
        assert!(set_rule(rt, &w.work.id, &w.personal.id, false).unwrap().is_empty());
        assert!(!continue_allowed(rt, &w.work.id, &w.personal.id));
        // An unknown plan is no organization's for the gate.
        let mut unknown = w.personal.clone();
        unknown.id = ProfileId::new("unkn0001");
        rt.db().unwrap().upsert_profile(&unknown).unwrap();
        assert!(continue_allowed(rt, &unknown.id, &w.work.id));
        // An account that goes takes its switches, both ways.
        set_rule(rt, &w.work.id, &w.personal.id, true).unwrap();
        forget_rules(rt, &w.personal.id, true).unwrap();
        assert!(continue_to(rt, &w.work.id).is_empty());
    }

    /// Switches the user turns at once (the IPC runs each on a thread of its own) are all kept: an
    /// edit never writes back a map that another one changed meanwhile.
    #[test]
    fn switches_turned_at_once_are_all_kept() {
        let w = world();
        let targets: Vec<Profile> = (0..6)
            .map(|i| {
                account(
                    &w.rt,
                    w.tmp.path(),
                    &format!("trgt{i:04}"),
                    &format!("Target {i}"),
                    "pro",
                    pin("org-t", "hash-t"),
                )
            })
            .collect();
        for round in 0..8 {
            let on = round % 2 == 0;
            let start = std::sync::Barrier::new(targets.len());
            std::thread::scope(|s| {
                for target in &targets {
                    let (rt, from, start) = (&w.rt, &w.work.id, &start);
                    s.spawn(move || {
                        start.wait();
                        set_rule(rt, from, &target.id, on).unwrap();
                    });
                }
            });
            let mut now = continue_to(&w.rt, &w.work.id);
            now.sort();
            let want: Vec<ProfileId> = if on { targets.iter().map(|t| t.id.clone()).collect() } else { Vec::new() };
            assert_eq!(now, want, "round {round}");
        }
        // An account that goes while a switch changes takes only its own.
        set_rule(&w.rt, &w.work.id, &targets[1].id, true).unwrap();
        let start = std::sync::Barrier::new(2);
        std::thread::scope(|s| {
            s.spawn(|| {
                start.wait();
                set_rule(&w.rt, &w.work.id, &targets[0].id, true).unwrap();
            });
            s.spawn(|| {
                start.wait();
                forget_rules(&w.rt, &targets[1].id, true).unwrap();
            });
        });
        assert_eq!(continue_to(&w.rt, &w.work.id), vec![targets[0].id.clone()]);
    }

    /// A removed organization's account whose chats stay readable is still an organization's: its
    /// chats go on only where its switches were on, also as a hand-off.
    #[test]
    fn a_removed_organizations_chats_keep_its_gate() {
        let w = world();
        let client = account(&w.rt, w.tmp.path(), "clnt9012", "Client", "pro", pin("org-c", "hash-c"));
        let s1 = w.chat("s1", &w.work, V1, true);
        set_rule(&w.rt, &w.work.id, &client.id, true).unwrap();
        crate::accounts::forget_account(&w.rt, &w.work.id, true).unwrap();
        w.rt.store
            .setting_set(&format!("profile.state.{}", w.work.id), &serde_json::json!({ "removedAt": 5 }))
            .unwrap();
        assert_eq!(plan_kind(&w.rt, &w.work.id), PlanKind::Organization);
        assert!(!continue_allowed(&w.rt, &w.work.id, &w.personal.id), "never switched on");
        assert!(continue_allowed(&w.rt, &w.work.id, &client.id), "the user's switch stays");
        let refused = super::super::handoff::origin_of(&w.rt, &s1.id, &w.personal, &w.project.id, None).unwrap_err();
        assert_eq!(refused.code.as_deref(), Some("continueNotAllowed"));
        assert!(super::super::handoff::origin_of(&w.rt, &s1.id, &client, &w.project.id, None).is_ok());
        // An account that goes with all it had takes its plan and its switches.
        crate::accounts::forget_account(&w.rt, &w.work.id, false).unwrap();
        assert_eq!(plan_kind(&w.rt, &w.work.id), PlanKind::Unknown);
        assert!(continue_to(&w.rt, &w.work.id).is_empty());
    }

    #[test]
    fn the_preview_says_what_the_dialog_shows_and_refuses_what_cannot_be() {
        let w = world();
        w.chat("s1", &w.work, V1, true);
        // Off for an organization's chats until the user's switch.
        let p = w.preview("s1", &w.personal);
        assert!(!p.allowed);
        assert_eq!(p.block.unwrap().code, "continueNotAllowed");
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let p = w.preview("s1", &w.personal);
        assert!(p.allowed, "{p:?}");
        assert_eq!(p.kind, ContinueKind::Fork);
        assert_eq!(p.warnings, vec![ContinueWarning::Resent, ContinueWarning::ToPersonal]);
        assert!(!p.token.is_empty());
        // Into an organization from a personal account; the same sign-in twice.
        w.chat("s2", &w.personal, "11111111-2222-4333-8444-555555555555", true);
        assert_eq!(w.preview("s2", &w.work).warnings, vec![ContinueWarning::Resent, ContinueWarning::IntoOrganization]);
        let mut same = w.personal.clone();
        same.id = ProfileId::new("same0001");
        same.label = "Claude Personal 2".into();
        same.home_dir = Some(w.tmp.path().join("same0001").join("claude"));
        std::fs::create_dir_all(same.home_dir.as_ref().unwrap()).unwrap();
        w.rt.db().unwrap().upsert_profile(&same).unwrap();
        crate::accounts::note_plan(&w.rt, &same.id, "max", Timestamp(2));
        assert_eq!(w.preview("s2", &same).warnings, vec![ContinueWarning::Resent, ContinueWarning::SameSignIn]);
        // A model the target does not offer (its catalog is known).
        save_options(&w.rt, &SessionId::new("s1"), &ChatOptions { model: Some("fable".into()), ..Default::default() });
        let catalog = ModelCatalog {
            models: vec![options::ModelInfo { value: "opus".into(), ..Default::default() }],
            updated_at: Some(Timestamp(3)),
        };
        w.rt.store.setting_set(&models_key(&w.personal.id), &serde_json::to_value(&catalog).unwrap()).unwrap();
        let p = w.preview("s1", &w.personal);
        assert!(p.warnings.contains(&ContinueWarning::ModelDropped));
        assert_eq!(p.model, Some(ModelChange { from: "fable".into(), to: None }));
        // Nothing said yet: no copy, no dialog. Said but gone: only a summary is left.
        w.chat("s3", &w.work, "22222222-2222-4333-8444-555555555555", false);
        assert_eq!(w.preview("s3", &w.personal).kind, ContinueKind::Fresh);
        let gone = w.chat("s4", &w.work, "33333333-2222-4333-8444-555555555555", false);
        let mut e = Event::new(
            gone.id.clone(),
            Timestamp(2),
            EventKind::UserPrompt,
            monolith_core::EventSource::App,
            serde_json::json!({ "text": "x" }),
        );
        w.rt.db().unwrap().append_event(&mut e).unwrap();
        let p = w.preview("s4", &w.personal);
        assert_eq!((p.allowed, p.kind, p.block.unwrap().code.as_str()), (false, ContinueKind::Summary, "noTranscript"));
        // A target that is signed out, or removed.
        let state = format!("profile.state.{}", w.personal.id);
        w.rt.store.setting_set(&state, &serde_json::json!({ "signIn": "signedOut" })).unwrap();
        assert_eq!(w.preview("s1", &w.personal).block.unwrap().code, "notSignedIn");
        w.rt.store
            .setting_set(&format!("profile.state.{}", w.personal.id), &serde_json::json!({ "removedAt": 5 }))
            .unwrap();
        assert_eq!(
            preview(&w.rt, &SessionId::new("s1"), &w.personal.id, None).unwrap_err().code.as_deref(),
            Some("profileRemoved")
        );
    }

    #[test]
    fn a_move_is_in_place_with_its_copy_pictures_and_options_and_undo_puts_it_all_back() {
        let w = world();
        let s1 = w.chat("s1", &w.work, V1, true);
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let source = w.work.home_dir.as_ref().unwrap().join("projects").join("C--proj").join(format!("{V1}.jsonl"));
        let before = hash(&source);
        let options = ChatOptions {
            model: Some("opus".into()),
            permission_mode: Some("bypassPermissions".into()),
            effort: Some("high".into()),
            ultracode: Some(true),
            add_dirs: Some(vec![r"C:\extra".into()]),
            extensions: Some(Default::default()),
        };
        save_options(&w.rt, &s1.id, &options);
        super::super::bypass::restore_bypass(&w.rt, &s1.id).unwrap();
        // The chat's pictures.
        let paths = &w.rt.adapter.config().paths;
        let pictures = monolith_adapter_claude::attachments::session_dir(paths, &w.work.id, &s1.id).unwrap();
        std::fs::create_dir_all(&pictures).unwrap();
        std::fs::write(pictures.join("a".repeat(64)), b"png").unwrap();

        let done = w.continue_to("s1", &w.personal).unwrap();
        assert_eq!(done.profile_id, w.personal.id);
        assert!(!done.model_dropped, "no catalog of the target yet: the model stays");
        // The same row, now in the other account, with its event in the same transaction.
        let moved = w.session("s1");
        assert_eq!(moved.profile_id, w.personal.id);
        assert_eq!((moved.title.as_str(), moved.created_at), ("Fix flaky migration", Timestamp(1)));
        let m = moved.pending_move().unwrap();
        assert_eq!((m.seq, m.source_vendor_session.as_deref()), (done.seq, Some(V1)));
        assert_eq!(moved.started_identity, super::super::identity::current(&w.personal));
        let event = w.rt.db().unwrap().events_after(&s1.id, done.seq - 1, 5).unwrap();
        assert_eq!(event[0].kind, EventKind::Other("accountMoved".into()));
        assert_eq!(event[0].payload["to"]["name"], "Claude Personal");
        assert_eq!(event[0].payload["from"]["name"], "Claude Work");
        // The copy in the target's own folder; the source and every canary as they were.
        assert_eq!(
            w.copies(&w.personal),
            [format!("C--proj/{V1}.jsonl"), format!("C--proj/{V1}/subagents/agent-1.jsonl")]
        );
        assert_eq!(hash(&source), before);
        for p in [&w.work, &w.personal] {
            let canary = p.home_dir.as_ref().unwrap().join(".credentials.json");
            assert_eq!(std::fs::read_to_string(canary).unwrap(), CANARY);
        }
        // The old conversation is never resumed in the new account.
        let target = get_profile(&w.rt, &w.personal.id).unwrap();
        assert!(!w.rt.adapter.is_resumable(&moved, &target, V1), "the copy is forked only");
        assert_eq!(w.rt.adapter.resume_target(&moved, &target).as_deref(), moved.assigned_vendor());
        // Pictures follow; bypass and extension choices start over; the rest stays.
        assert!(!pictures.exists());
        let there = monolith_adapter_claude::attachments::session_dir(paths, &w.personal.id, &s1.id).unwrap();
        assert!(there.join("a".repeat(64)).is_file());
        let now = load_options(&w.rt, &s1.id);
        assert_eq!(now.permission_mode.as_deref(), Some("default"));
        assert_eq!(now.extensions, None);
        assert_eq!(
            (now.model.as_deref(), now.effort.as_deref(), now.ultracode),
            (Some("opus"), Some("high"), Some(true))
        );
        assert_eq!(now.add_dirs, options.add_dirs);
        assert!(!super::super::bypass::load_bypass(&w.rt.store, &s1.id));
        assert!(load_record(&w.rt, &s1.id).is_some_and(|r| r.attachments && r.staged.is_some()));

        // Undo: everything back, and the divider's move gone.
        undo_blocking(&w.rt, &s1.id, Undo::Pending).unwrap();
        let back = w.session("s1");
        assert_eq!(back.profile_id, w.work.id);
        assert!(back.moves.is_empty());
        assert_eq!(back.vendor_sessions, s1.vendor_sessions);
        assert_eq!(back.started_identity, s1.started_identity);
        assert!(w.copies(&w.personal).is_empty());
        assert!(pictures.join("a".repeat(64)).is_file());
        assert_eq!(load_options(&w.rt, &s1.id), options);
        assert!(super::super::bypass::load_bypass(&w.rt.store, &s1.id));
        assert!(load_record(&w.rt, &s1.id).is_none());
        let last = w.rt.db().unwrap().events_after(&s1.id, done.seq, 5).unwrap();
        assert_eq!(last[0].kind, EventKind::Other("accountMoveUndone".into()));
        assert_eq!(last[0].payload["of"], done.seq);
        assert_eq!(last[0].payload["bypassOptIn"], true, "the view learns the opt-in it has again");
        assert_eq!(hash(&source), before);

        // A → B → A: and once a message followed, the move stays.
        w.continue_to("s1", &w.personal).unwrap();
        let mut e = Event::new(
            s1.id.clone(),
            Timestamp(9),
            EventKind::UserPrompt,
            monolith_core::EventSource::App,
            serde_json::json!({ "text": "go on" }),
        );
        w.rt.db().unwrap().append_event(&mut e).unwrap();
        assert_eq!(undo_blocking(&w.rt, &s1.id, Undo::Pending).unwrap_err().code.as_deref(), Some("cannotUndo"));
    }

    /// The opt-in is the chat's in one account: one given after the move stays there when the move
    /// is taken back.
    #[test]
    fn an_undo_puts_back_exactly_the_opt_in_the_chat_had() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let s1 = w.chat("s1", &w.work, V1, true);
        w.continue_to("s1", &w.personal).unwrap();
        super::super::bypass::restore_bypass(&w.rt, &s1.id).unwrap();
        let seq = undo_blocking(&w.rt, &s1.id, Undo::Pending).unwrap();
        assert!(!super::super::bypass::load_bypass(&w.rt.store, &s1.id));
        let undone = w.rt.db().unwrap().events_after(&s1.id, seq - 1, 1).unwrap();
        assert_eq!(undone[0].payload["bypassOptIn"], false);
    }

    #[test]
    fn a_pending_move_goes_back_first_and_back_to_its_source_is_the_undo() {
        let w = world();
        let client = account(&w.rt, w.tmp.path(), "clnt9012", "Client", "pro", pin("org-c", "hash-c"));
        let s1 = w.chat("s1", &w.work, V1, true);
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let options = ChatOptions {
            model: Some("opus".into()),
            permission_mode: Some("bypassPermissions".into()),
            ..Default::default()
        };
        save_options(&w.rt, &s1.id, &options);
        w.continue_to("s1", &w.personal).unwrap();
        // On to a third account: the gate, the lines and the conversation are the source's.
        let p = w.preview("s1", &client);
        assert_eq!(p.block.map(|b| b.code).as_deref(), Some("continueNotAllowed"), "Work's chats are off for Client");
        set_rule(&w.rt, &w.work.id, &client.id, true).unwrap();
        let p = w.preview("s1", &client);
        assert!(p.allowed, "{p:?}");
        assert_eq!(
            (p.kind, p.warnings),
            (ContinueKind::Fork, vec![ContinueWarning::Resent, ContinueWarning::ToPersonal])
        );
        let done = w.continue_to("s1", &client).unwrap();
        assert_eq!(done.profile_id, client.id);
        let s = w.session("s1");
        assert_eq!(s.profile_id, client.id);
        assert_eq!(s.moves.len(), 1, "the pending move was taken back first");
        assert_eq!((&s.moves[0].from, s.moves[0].source_vendor_session.as_deref()), (&w.work.id, Some(V1)));
        assert!(w.copies(&w.personal).is_empty());
        assert_eq!(w.copies(&client), [format!("C--proj/{V1}.jsonl"), format!("C--proj/{V1}/subagents/agent-1.jsonl")]);
        // Back to where the pending move came from: the undo alone, nothing copied or sent again.
        let p = w.preview("s1", &w.work);
        assert_eq!((p.allowed, p.kind, p.warnings.len()), (true, ContinueKind::Fresh, 0));
        let back = w.continue_to("s1", &w.work).unwrap();
        let s = w.session("s1");
        assert_eq!((&s.profile_id, s.moves.len()), (&w.work.id, 0));
        assert_eq!(Some(back.seq), w.rt.db().unwrap().last_seq(&s1.id).unwrap());
        assert_eq!(s.vendor_sessions, s1.vendor_sessions);
        assert_eq!(load_options(&w.rt, &s1.id), options);
        assert!(w.copies(&client).is_empty());
    }

    /// The source account of a pending move was removed with everything it had: the chat goes on
    /// where it is, from the copy there. Undo has nowhere to go and changes nothing.
    #[test]
    fn a_pending_move_whose_source_went_stays_with_its_copy() {
        let w = world();
        let client = account(&w.rt, w.tmp.path(), "clnt9012", "Client", "pro", pin("org-c", "hash-c"));
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let s1 = w.chat("s1", &w.work, V1, true);
        let paths = &w.rt.adapter.config().paths;
        let pictures = monolith_adapter_claude::attachments::session_dir(paths, &w.work.id, &s1.id).unwrap();
        std::fs::create_dir_all(&pictures).unwrap();
        std::fs::write(pictures.join("a".repeat(64)), b"png").unwrap();
        save_options(&w.rt, &s1.id, &ChatOptions { model: Some("opus".into()), ..Default::default() });
        w.continue_to("s1", &w.personal).unwrap();
        let options = load_options(&w.rt, &s1.id);
        let there = monolith_adapter_claude::attachments::session_dir(paths, &w.personal.id, &s1.id).unwrap();
        let copy = w.personal.home_dir.as_ref().unwrap().join("projects").join("C--proj").join(format!("{V1}.jsonl"));
        // Work goes with nothing of its own left: its row and its folder.
        w.rt.db().unwrap().delete_profile(&w.work.id).unwrap();
        std::fs::remove_dir_all(w.work.home_dir.as_ref().unwrap()).unwrap();

        // The first message still forks the copy here.
        ensure_staged(&w.rt, &UserAction::clicked("session_send"), &s1.id).unwrap();
        assert!(copy.is_file());
        let err = undo_blocking(&w.rt, &s1.id, Undo::Pending).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("cannotUndo"));
        assert!(err.message.contains("Claude Work was removed"), "{}", err.message);
        let s = w.session("s1");
        assert_eq!((&s.profile_id, s.moves.len()), (&w.personal.id, 1));
        assert!(copy.is_file() && there.join("a".repeat(64)).is_file());
        assert_eq!(load_options(&w.rt, &s1.id), options);
        assert!(load_record(&w.rt, &s1.id).is_some());

        // On to another account: from here, the copy's conversation, under this account's gate.
        let p = w.preview("s1", &client);
        assert!(p.allowed, "{p:?}");
        assert_eq!((&p.from, p.kind), (&w.personal.id, ContinueKind::Fork));
        w.continue_to("s1", &client).unwrap();
        assert_eq!(w.session("s1").profile_id, client.id);
        assert!(w.copies(&client).contains(&format!("C--proj/{V1}.jsonl")));
        assert!(copy.is_file(), "the first copy stays with the chat");
        assert_eq!(load_copies(&w.rt, &s1.id).len(), 1);
        forget_chat(&w.rt, &s1.id);
        assert!(w.copies(&w.personal).is_empty() && w.copies(&client).is_empty());
    }

    /// A chat that went there and back, each move taken by the CLI and followed by a message: each
    /// copy stays known, also the second into the same folder, and all go with the chat.
    #[test]
    fn every_copy_of_a_chat_that_went_back_and_forth_goes_with_it() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let id = SessionId::new("s1");
        w.chat("s1", &w.work, V1, true);
        let go = |to: &Profile| {
            w.continue_to("s1", to).unwrap();
            let assigned = w.session("s1").assigned_vendor().unwrap().to_string();
            // The CLI's fork, its own file in the target.
            transcript(to, &assigned, "{\"type\":\"user\",\"text\":\"forked\"}\n");
            let took = Event::new(
                id.clone(),
                Timestamp(10),
                EventKind::VendorSessionStarted,
                monolith_core::EventSource::Stream,
                serde_json::json!({ "vendorSessionId": assigned }),
            );
            note_move_event(&w.rt, w.rt.db().unwrap(), &id, &took).unwrap();
            let mut said = Event::new(
                id.clone(),
                Timestamp(11),
                EventKind::UserPrompt,
                monolith_core::EventSource::App,
                serde_json::json!({ "text": "go on" }),
            );
            w.rt.db().unwrap().append_event(&mut said).unwrap();
            assigned
        };
        let f1 = go(&w.personal);
        let f2 = go(&w.work);
        let f3 = go(&w.personal);
        assert_eq!(load_copies(&w.rt, &id).len(), 3);
        assert!(w.copies(&w.personal).contains(&format!("C--proj/{V1}.jsonl")));
        forget_chat(&w.rt, &id);
        // What is left is each account's own: the first conversation and the CLI's forks.
        let own = |ids: &[&str]| -> Vec<String> {
            let mut out: Vec<String> = ids
                .iter()
                .flat_map(|v| [format!("C--proj/{v}.jsonl"), format!("C--proj/{v}/subagents/agent-1.jsonl")])
                .collect();
            out.sort();
            out
        };
        assert_eq!(w.copies(&w.personal), own(&[&f1, &f3]));
        assert_eq!(w.copies(&w.work), own(&[V1, &f2]));
    }

    /// A transcript line of a message.
    fn line(kind: &str, uuid: &str, parent: Option<&str>) -> String {
        serde_json::json!({ "type": kind, "uuid": uuid, "parentUuid": parent, "message": { "content": "x" } })
            .to_string()
            + "\n"
    }

    /// A chat of the personal account whose conversation has messages, moved to work and taken
    /// there by the CLI under the id Monolith assigned: that id.
    fn moved_and_taken(w: &World) -> String {
        let id = SessionId::new("s1");
        w.chat("s1", &w.personal, V1, true);
        transcript(&w.personal, V1, &[line("user", "u-1", None), line("assistant", "a-1", Some("u-1"))].concat());
        w.continue_to("s1", &w.work).unwrap();
        let assigned = w.session("s1").assigned_vendor().unwrap().to_string();
        let took = Event::new(
            id.clone(),
            Timestamp(10),
            EventKind::VendorSessionStarted,
            monolith_core::EventSource::Stream,
            serde_json::json!({ "vendorSessionId": assigned }),
        );
        note_move_event(&w.rt, w.rt.db().unwrap(), &id, &took).unwrap();
        let copies = load_copies(&w.rt, &id);
        assert_eq!(copies.len(), 1);
        assert_eq!((copies[0].source.as_deref(), copies[0].fork.as_deref()), (Some(V1), Some(assigned.as_str())));
        assigned
    }

    /// The copy goes once the CLI's fork carries the conversation in its own transcript, the
    /// source's stays; a branch still to be launched from the conversation there keeps it.
    #[test]
    fn a_copy_goes_once_the_fork_carries_the_conversation() {
        let w = world();
        let id = SessionId::new("s1");
        let fork = moved_and_taken(&w);
        let source = w.personal.home_dir.as_ref().unwrap().join("projects").join("C--proj").join(format!("{V1}.jsonl"));
        let before = hash(&source);
        // No fork transcript yet: asked again later.
        release_copies(&w.rt, &id);
        assert_eq!(load_copies(&w.rt, &id)[0].fork.as_deref(), Some(fork.as_str()));
        let history = [line("user", "u-1", None), line("assistant", "a-1", Some("u-1"))].concat();
        transcript(&w.work, &fork, &(history + &line("user", "u-2", Some("a-1"))));
        // A branch of the moved chat, not launched yet, forks the copied conversation.
        let mut branch = w.chat("b1", &w.work, "7d1e2f30-4a5b-4c6d-8e7f-90a1b2c3d4e5", false);
        branch.fork = Some(monolith_core::ForkOrigin {
            parent: id.clone(),
            parent_profile: w.work.id.clone(),
            parent_vendor_session: V1.into(),
            fork_point_seq: 2,
            resume_at: None,
            parent_title: "Fix flaky migration".into(),
            kind: ForkKind::Branch,
            at: Timestamp(3),
            failed: false,
        });
        w.rt.db().unwrap().upsert_session(&branch).unwrap();
        release_copies(&w.rt, &id);
        assert!(w.copies(&w.work).contains(&format!("C--proj/{V1}.jsonl")), "the branch still needs it");
        w.rt.db().unwrap().delete_session(&branch.id).unwrap();
        release_copies(&w.rt, &id);
        assert_eq!(
            w.copies(&w.work),
            vec![format!("C--proj/{fork}.jsonl"), format!("C--proj/{fork}/subagents/agent-1.jsonl")],
            "only the fork's own files are left"
        );
        assert!(load_copies(&w.rt, &id).is_empty());
        assert_eq!(hash(&source), before, "the source is as it was");
    }

    /// A fork that only points at the conversation never carries it: the copy stays with the chat,
    /// is not asked about again, and goes with the chat.
    #[test]
    fn a_copy_stays_while_its_fork_does_not_carry_the_conversation() {
        let w = world();
        let id = SessionId::new("s1");
        let fork = moved_and_taken(&w);
        transcript(&w.work, &fork, &line("user", "u-2", Some("a-1")));
        release_copies(&w.rt, &id);
        let copies = load_copies(&w.rt, &id);
        assert_eq!((copies.len(), copies[0].fork.as_deref()), (1, None));
        assert!(w.copies(&w.work).contains(&format!("C--proj/{V1}.jsonl")));
        release_all(&w.rt);
        assert!(w.copies(&w.work).contains(&format!("C--proj/{V1}.jsonl")));
        forget_chat(&w.rt, &id);
        assert!(!w.copies(&w.work).contains(&format!("C--proj/{V1}.jsonl")));
    }

    /// A picture of the chat open in another program holds its folder: the move and its undo
    /// wait for it, and neither changes anything meanwhile.
    #[cfg(windows)]
    #[test]
    fn a_picture_that_is_open_holds_the_move_and_its_undo() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let s1 = w.chat("s1", &w.work, V1, true);
        let paths = &w.rt.adapter.config().paths;
        let here = monolith_adapter_claude::attachments::session_dir(paths, &w.work.id, &s1.id).unwrap();
        let there = monolith_adapter_claude::attachments::session_dir(paths, &w.personal.id, &s1.id).unwrap();
        std::fs::create_dir_all(&here).unwrap();
        let name = "a".repeat(64);
        std::fs::write(here.join(&name), b"png").unwrap();

        let held = std::fs::File::open(here.join(&name)).unwrap();
        let err = w.continue_to("s1", &w.personal).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("picturesOpen"));
        assert_eq!(w.session("s1").profile_id, w.work.id);
        assert!(w.copies(&w.personal).is_empty() && load_record(&w.rt, &s1.id).is_none());
        assert!(here.join(&name).is_file());
        drop(held);

        w.continue_to("s1", &w.personal).unwrap();
        let held = std::fs::File::open(there.join(&name)).unwrap();
        let err = undo_blocking(&w.rt, &s1.id, Undo::Pending).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("picturesOpen"));
        let s = w.session("s1");
        assert_eq!((&s.profile_id, s.moves.len()), (&w.personal.id, 1));
        assert!(there.join(&name).is_file() && w.copies(&w.personal).len() == 2);
        assert!(load_record(&w.rt, &s1.id).is_some());
        drop(held);
        undo_blocking(&w.rt, &s1.id, Undo::Pending).unwrap();
        assert_eq!(w.session("s1").profile_id, w.work.id);
        assert!(here.join(&name).is_file() && !there.exists());
    }

    #[test]
    fn a_fresh_chat_changes_its_account_without_a_copy() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        w.chat("s1", &w.personal, V1, false);
        let done = w.continue_to("s1", &w.work).unwrap();
        let s = w.session("s1");
        assert_eq!(s.profile_id, w.work.id);
        assert_eq!(s.moves[0].source_vendor_session, None);
        assert!(w.copies(&w.work).is_empty());
        let e = w.rt.db().unwrap().events_after(&s.id, done.seq - 1, 1).unwrap();
        assert_eq!(e[0].payload["fresh"], true);
        // The token of an earlier preview is stale once something changed.
        let p = w.preview("s1", &w.personal);
        let mut e = Event::new(
            s.id.clone(),
            Timestamp(9),
            EventKind::Other("chatRenamed".into()),
            monolith_core::EventSource::App,
            serde_json::json!({}),
        );
        w.rt.db().unwrap().append_event(&mut e).unwrap();
        let p2 = w.preview("s1", &w.personal);
        assert_ne!(p.token, p2.token);
    }

    #[test]
    fn the_cli_taking_or_refusing_the_move_is_noted_and_a_refused_one_goes_back() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        w.chat("s1", &w.work, V1, true);
        w.continue_to("s1", &w.personal).unwrap();
        let db = w.rt.db().unwrap();
        let ev = |kind: EventKind, payload: serde_json::Value| {
            Event::new(SessionId::new("s1"), Timestamp(10), kind, monolith_core::EventSource::Stream, payload)
        };
        // An init stripped of the source's id decides nothing; the refusal marks it failed.
        assert!(
            !note_move_event(
                &w.rt,
                db,
                &SessionId::new("s1"),
                &ev(EventKind::VendorSessionStarted, serde_json::json!({ "forkFailed": true }))
            )
            .unwrap()
        );
        let failed = ev(EventKind::TurnFailed, serde_json::json!({ "subtype": "continueFailed", "cause": "start" }));
        assert!(note_move_event(&w.rt, db, &SessionId::new("s1"), &failed).unwrap());
        assert_eq!(w.session("s1").moves[0].state, MoveState::Failed);
        undo_blocking(&w.rt, &SessionId::new("s1"), Undo::Refused).unwrap();
        assert_eq!(w.session("s1").profile_id, w.work.id);
        assert!(w.copies(&w.personal).is_empty());

        // Taken: done, and the copy stays with the chat until it is deleted.
        w.continue_to("s1", &w.personal).unwrap();
        let assigned = w.session("s1").assigned_vendor().unwrap().to_string();
        let took =
            ev(EventKind::VendorSessionStarted, serde_json::json!({ "vendorSessionId": assigned, "main": true }));
        assert!(!note_move_event(&w.rt, db, &SessionId::new("s1"), &took).unwrap());
        assert_eq!(w.session("s1").moves[0].state, MoveState::Done);
        assert!(load_record(&w.rt, &SessionId::new("s1")).is_none());
        assert_eq!(load_copies(&w.rt, &SessionId::new("s1")).len(), 1);
        assert_eq!(
            undo_blocking(&w.rt, &SessionId::new("s1"), Undo::Pending).unwrap_err().code.as_deref(),
            Some("cannotUndo")
        );
        assert_eq!(w.copies(&w.personal).len(), 2);
        forget_chat(&w.rt, &SessionId::new("s1"));
        assert!(w.copies(&w.personal).is_empty(), "a deleted chat takes its copies");
        assert!(load_copies(&w.rt, &SessionId::new("s1")).is_empty());
    }

    #[test]
    fn a_copy_that_went_or_a_source_that_changed_is_copied_again_before_the_first_launch() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        w.chat("s1", &w.work, V1, true);
        w.continue_to("s1", &w.personal).unwrap();
        let by = UserAction::clicked("session_send");
        let copy = w.personal.home_dir.as_ref().unwrap().join("projects").join("C--proj").join(format!("{V1}.jsonl"));
        std::fs::remove_file(&copy).unwrap();
        ensure_staged(&w.rt, &by, &SessionId::new("s1")).unwrap();
        assert!(copy.is_file());
        // The user went on in a terminal in the source account meantime.
        transcript(&w.work, V1, "{\"type\":\"user\",\"text\":\"lantern\"}\n{\"type\":\"user\",\"text\":\"more\"}\n");
        ensure_staged(&w.rt, &by, &SessionId::new("s1")).unwrap();
        assert!(std::fs::read_to_string(&copy).unwrap().contains("more"));
        let record = load_record(&w.rt, &SessionId::new("s1")).unwrap();
        assert_eq!(record.staged.unwrap().transcript(V1).unwrap().sha256, hash(&copy));
    }

    #[test]
    fn the_next_start_finishes_or_undoes_what_a_run_left() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        // A move cut short after its copy and pictures: the row is still in `from`.
        let s1 = w.chat("s1", &w.work, V1, true);
        let src = w.work.home_dir.clone().unwrap();
        let dst = w.personal.home_dir.clone().unwrap();
        let staged = stage::stage(&src, &dst, V1).unwrap();
        let paths = &w.rt.adapter.config().paths;
        let there = monolith_adapter_claude::attachments::session_dir(paths, &w.personal.id, &s1.id).unwrap();
        std::fs::create_dir_all(&there).unwrap();
        save_record(
            &w.rt,
            &s1.id,
            &MoveRecord {
                from: w.work.id.clone(),
                to: w.personal.id.clone(),
                source: Some(V1.into()),
                staged: Some(staged),
                planned: None,
                options: ChatOptions { model: Some("opus".into()), ..Default::default() },
                bypass: false,
                attachments: true,
            },
        )
        .unwrap();
        // A move the CLI took, whose record the run did not drop.
        w.chat("s2", &w.work, "44444444-2222-4333-8444-555555555555", true);
        w.continue_to("s2", &w.personal).unwrap();
        let mut s2 = w.session("s2");
        s2.moves[0].state = MoveState::Done;
        w.rt.db().unwrap().upsert_session(&s2).unwrap();
        // A pending one stays as it is.
        w.chat("s3", &w.work, "55555555-2222-4333-8444-555555555555", true);
        w.continue_to("s3", &w.personal).unwrap();

        recover(&w.rt);
        assert!(load_record(&w.rt, &s1.id).is_none());
        assert!(
            !there.exists()
                && monolith_adapter_claude::attachments::session_dir(paths, &w.work.id, &s1.id).unwrap().exists()
        );
        assert_eq!(load_options(&w.rt, &s1.id).model.as_deref(), Some("opus"));
        assert!(load_record(&w.rt, &s2.id).is_none());
        assert_eq!(load_copies(&w.rt, &s2.id).len(), 1);
        assert!(load_record(&w.rt, &SessionId::new("s3")).is_some());
        assert_eq!(
            w.copies(&w.personal),
            [
                "C--proj/44444444-2222-4333-8444-555555555555.jsonl",
                "C--proj/44444444-2222-4333-8444-555555555555/subagents/agent-1.jsonl",
                "C--proj/55555555-2222-4333-8444-555555555555.jsonl",
                "C--proj/55555555-2222-4333-8444-555555555555/subagents/agent-1.jsonl",
            ],
            "s1's copy went"
        );
    }

    /// A run that died while it copied: its record named what the copy would write and the
    /// pictures before they moved. The next start removes what it left; a continue then works.
    #[test]
    fn the_next_start_removes_what_a_copy_cut_short_left() {
        let w = world();
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let s1 = w.chat("s1", &w.work, V1, true);
        let src = w.work.home_dir.clone().unwrap();
        let dst = w.personal.home_dir.clone().unwrap();
        let paths = &w.rt.adapter.config().paths;
        let pictures = monolith_adapter_claude::attachments::session_dir(paths, &w.work.id, &s1.id).unwrap();
        std::fs::create_dir_all(&pictures).unwrap();
        // What the copy wrote; what it made was never recorded.
        let mut planned = None;
        stage::stage_recorded(&src, &dst, V1, |p| {
            planned = Some(p.clone());
            Ok(())
        })
        .unwrap();
        let half = dst.join("projects").join("C--proj").join(V1).join("subagents").join(".monolith-stage-9-0.tmp");
        std::fs::write(&half, "half a copy").unwrap();
        let record = MoveRecord {
            from: w.work.id.clone(),
            to: w.personal.id.clone(),
            source: Some(V1.into()),
            staged: None,
            planned,
            options: ChatOptions::default(),
            bypass: false,
            // Recorded before the pictures moved; they never did.
            attachments: true,
        };
        save_record(&w.rt, &s1.id, &record).unwrap();

        recover(&w.rt);
        assert!(w.copies(&w.personal).is_empty());
        assert!(!dst.join("projects").exists(), "the folders it made went too");
        assert!(pictures.is_dir(), "the pictures stay where they are");
        assert!(load_record(&w.rt, &s1.id).is_none());
        w.continue_to("s1", &w.personal).unwrap();
        assert_eq!(w.copies(&w.personal).len(), 2);
    }

    #[test]
    fn a_hand_off_starts_under_the_gate_and_names_its_source_only() {
        let w = world();
        let s1 = w.chat("s1", &w.work, V1, true);
        let refused = super::super::handoff::origin_of(&w.rt, &s1.id, &w.personal, &w.project.id, None).unwrap_err();
        assert_eq!(refused.code.as_deref(), Some("continueNotAllowed"), "the gate covers hand-offs");
        // A conversation the CLI no longer has goes on as a summary in its own account, switch or not.
        let own = super::super::handoff::origin_of(&w.rt, &s1.id, &w.work, &w.project.id, None).unwrap();
        assert_eq!((own.kind, own.parent_profile.as_str()), (ForkKind::HandOff, w.work.id.as_str()));
        set_rule(&w.rt, &w.work.id, &w.personal.id, true).unwrap();
        let other = ProjectId::new("p2");
        assert!(super::super::handoff::origin_of(&w.rt, &s1.id, &w.personal, &other, None).is_err());
        let origin = super::super::handoff::origin_of(&w.rt, &s1.id, &w.personal, &w.project.id, None).unwrap();
        assert_eq!(
            (origin.kind, origin.parent_vendor_session.as_str(), origin.fork_point_seq),
            (ForkKind::HandOff, "", 0)
        );
        let mut child = w.chat("s2", &w.personal, "66666666-2222-4333-8444-555555555555", false);
        child.fork = Some(origin);
        child.parent_session_id = Some(s1.id.clone());
        w.rt.db().unwrap().upsert_session(&child).unwrap();
        assert!(child.pending_fork().is_none(), "nothing of the source is forked");
        let links = super::super::branch::lineage(w.rt.db().unwrap(), &child.id).unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!((links[0].kind, links[0].up_to_seq), (ForkKind::HandOff, 0));
        assert!(
            super::super::branch::lineage_page(w.rt.db().unwrap(), &child.id, &s1.id, 0).unwrap().events.is_empty()
        );
        // Its divider on the source.
        super::super::handoff::record_handed_off(&w.rt, &s1.id, &child.id, &w.personal);
        let (_, item) =
            w.rt.db().unwrap().latest_of_kind(&s1.id, &EventKind::Other("handedOff".into())).unwrap().unwrap();
        assert!(item.is_none());
        let e = w.rt.db().unwrap().events_after(&s1.id, 0, 10).unwrap();
        let handed = e.iter().find(|e| e.kind == EventKind::Other("handedOff".into())).unwrap();
        assert_eq!(handed.payload["to"]["sessionId"], "s2");
        assert_eq!(handed.payload["to"]["name"], "Claude Personal");
    }

    /// Every copy into another account's folder is made on a click: the functions that stage
    /// take the proof of one.
    #[test]
    fn staging_needs_a_click() {
        let source = include_str!("continue_in.rs").split("#[cfg(test)]").next().unwrap().to_string();
        let stages: Vec<&str> =
            source.lines().filter(|l| l.contains("stage::stage(") || l.contains("stage::stage_recorded(")).collect();
        assert_eq!(stages.len(), 1, "one place copies: {stages:?}");
        assert!(source.contains("fn stage_conversation(\n    by: &UserAction,"), "it takes the click first");
        let callers: Vec<&str> =
            source.lines().filter(|l| l.contains("stage_conversation(") && !l.starts_with("fn ")).collect();
        assert_eq!(callers.len(), 2, "the dialog's Continue and the first message: {callers:?}");
        assert!(callers.iter().all(|l| l.contains("stage_conversation(by,")), "{callers:?}");
    }
}
