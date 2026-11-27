//! Monolith's trust gate for chats (ADR 0008; docs/design/chat-structured.md §1, §4):
//! `project_trust_status` shows what a project folder will run under `claude -p`, and
//! `project_trust_accept` records the user's "Trust this folder" for exactly that
//! fingerprint. Chats refuse to start (`trustRequired`) until it is recorded, and again
//! when what the folder runs changes. The CLI's own trust is never accepted for the user.
//!
//! Given a chat, both also cover the mods that chat's resume loads from its own mods
//! folder (SDK-30): they are listed with the folder's items, and the user's trust is
//! recorded for exactly those mods, per chat.
//!
//! A Monolith worktree (W2-11) is its own folder: chats in it run in the worktree, so the
//! worktree has its own trust, recorded per worktree. It inherits the project's only while it
//! runs exactly what the user trusted there (docs/design/redesign/chat.md 6.7, plan R25): the
//! portable fingerprint (the same form without the folder's path) equal to the one recorded with
//! the project's trust. The worktree's own record is then written with its own fingerprint; any
//! difference, or a project that is not trusted, asks. No record comes without the user's click
//! on the project's own dialog.
//!
//! The records live in the settings table (`project.trust.<projectId>`,
//! `worktree.trust.<worktreeId>`, `session.trust.mods.<sessionId>`); the inspection reads
//! only the project files `monolith_adapter_claude::trust` lists and the chat's mods
//! folder.

use std::path::PathBuf;
use std::sync::Arc;

use monolith_adapter_claude::adapter::normalize_cwd;
use monolith_adapter_claude::session::now;
use monolith_adapter_claude::trust::{self, PartPath, Parts, TrustReport};
use monolith_core::{Project, ProjectId, Session, SessionId, Timestamp, Worktree, WorktreeId};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::runtime::{CommandError, Runtime};

fn key(id: &ProjectId) -> String {
    format!("project.trust.{id}")
}

fn worktree_key(id: &WorktreeId) -> String {
    format!("worktree.trust.{id}")
}

/// The record key of the folder a chat runs in: the project's, or its worktree's.
fn place_key(project: &Project, worktree: Option<&Worktree>) -> String {
    match worktree {
        Some(w) => worktree_key(&w.id),
        None => key(&project.id),
    }
}

pub(crate) fn mods_key(id: &SessionId) -> String {
    format!("session.trust.mods.{id}")
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrustRecord {
    fingerprint: String,
    accepted_at: Timestamp,
    /// The [`trust::SCHEME`] the fingerprint was computed with.
    scheme: u32,
    /// The folder's fingerprint without its path ([`TrustReport::portable`]): what a new worktree
    /// of the project must equal to inherit the trust.
    portable: Option<String>,
}

/// The session mods the user trusted for one chat.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModsRecord {
    fingerprint: String,
    accepted_at: Timestamp,
}

/// One thing the folder runs or loads (the trust dialog's rows).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrustItemView {
    /// `hook`, `env`, `helper`, `mcpServer`, `mcpSetting`, `plugin`, `instructions`, `skill`,
    /// `agent`, `command`, `injected`, `outputStyle`, `rule`, `workflow`, `sessionMod` or
    /// `unreadable`.
    pub kind: String,
    /// The file or folder, relative to the project folder (`.claude\settings.json`,
    /// `..\.claude\skills\deploy\SKILL.md`), or `dev-mods\<id>` for a session mod.
    pub source: String,
    pub name: String,
    /// What runs (a command line or URL, a skill's frontmatter keys); env values are never
    /// shown.
    pub detail: Option<String>,
    /// `sessionStart`, `providerOverride` or `credentials`.
    pub warning: Option<String>,
    /// Chats cannot run in this folder while it is present.
    pub blocking: bool,
    /// `now` (runs in chats without any trust) or `cliTrust` (only once Claude Code itself
    /// trusts the folder).
    pub applies: String,
    /// `parent`, `nested`, `symlink`, `hooks`, `allowedTools`, `injected`, `contextFork`,
    /// `mcpServers`, `permissionMode`, `agent`, `headersHelper`, `off`, `tooLarge`,
    /// `badHeader`, `unreadable`, `protected`, `truncated`.
    pub flags: Vec<String>,
}

/// The trust state of a project folder (and a chat's session mods).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrustStatus {
    /// The user trusted exactly what the folder (and the chat's resume) runs now.
    pub trusted: bool,
    /// What `project_trust_accept` takes back.
    pub fingerprint: String,
    pub items: Vec<TrustItemView>,
    /// An item refuses chats whatever is trusted (a project `apiKeyHelper`).
    pub blocking: bool,
    /// When the user last trusted this folder (possibly for an older fingerprint).
    pub accepted_at: Option<Timestamp>,
    /// The folder was trusted before Monolith checked as much as it does now (an older
    /// gate): it asks once more, and the dialog says why.
    pub gate_updated: bool,
    /// The inspected folder.
    pub folder: String,
}

/// The folder a chat runs in: the project folder, or its place inside the worktree.
fn inspect(project: &Project, worktree: Option<&Worktree>) -> Result<TrustReport, CommandError> {
    let folder = worktree.map_or_else(|| project.path.clone(), Worktree::chat_dir);
    let cwd = normalize_cwd(&folder)?;
    Ok(trust::inspect(&cwd))
}

/// The profile's config folder and the conversation a resume of `session` continues: the
/// open chat's own (it may have moved on), else the stored session's latest.
fn mods_place(rt: &Runtime, session: &Session) -> Option<(PathBuf, String)> {
    mods_place_of(rt, session).map(|(dir, id, _)| (dir, id))
}

/// [`mods_place`], and whether it is the parent's: a branch whose fork is still to be made
/// (its own conversation has no transcript yet) resumes its parent's conversation, so the
/// parent's session mods load (W3-12).
fn mods_place_of(rt: &Runtime, session: &Session) -> Option<(PathBuf, String, bool)> {
    let profile = crate::profiles::get_profile(rt, &session.profile_id).ok()?;
    let dir = rt.adapter.account_config_dir(&profile)?;
    let id = match rt.sessions.find(&session.id) {
        Some(live) => live.chat.vendor_session(),
        None => session.current_vendor_session().map(|v| v.vendor_session_id.clone()),
    }?;
    if let Some(fork) = session.pending_fork()
        && !monolith_adapter_claude::vendor::has_transcript(&dir, &id)
    {
        return Some((dir, fork.parent_vendor_session.clone(), true));
    }
    Some((dir, id, false))
}

/// What the folder runs, plus the mods a resume of `session` loads.
fn inspect_for(
    rt: &Runtime,
    project: &Project,
    worktree: Option<&Worktree>,
    session: Option<&Session>,
) -> Result<TrustReport, CommandError> {
    let report = inspect(project, worktree)?;
    Ok(match session.and_then(|s| mods_place(rt, s)) {
        Some((dir, id)) => report.with_session_mods(trust::session_mods(&dir, &id)),
        None => report,
    })
}

fn record(rt: &Runtime, key: &str) -> Option<TrustRecord> {
    rt.store.setting_get(key).ok().flatten().and_then(|v| serde_json::from_value(v).ok())
}

fn mods_record(rt: &Runtime, session: &SessionId) -> Option<ModsRecord> {
    rt.store.setting_get(&mods_key(session)).ok().flatten().and_then(|v| serde_json::from_value(v).ok())
}

/// A worktree that runs exactly what the user trusted in its project (6.7): the project's record,
/// of the current scheme, carries the worktree's portable fingerprint.
fn inherits(rt: &Runtime, project: &Project, worktree: Option<&Worktree>, report: &TrustReport) -> bool {
    worktree.is_some()
        && report.blocking().is_none()
        && record(rt, &key(&project.id))
            .is_some_and(|r| r.scheme == trust::SCHEME && r.portable.as_deref() == Some(report.portable.as_str()))
}

fn status(
    rt: &Runtime,
    project: &Project,
    worktree: Option<&Worktree>,
    session: Option<&SessionId>,
    report: TrustReport,
) -> TrustStatus {
    let rec = record(rt, &place_key(project, worktree));
    let folder_trusted =
        rec.as_ref().is_some_and(|r| r.fingerprint == report.fingerprint) || inherits(rt, project, worktree, &report);
    let mods_trusted = match (&report.mods_fingerprint, session) {
        (None, _) => true,
        (Some(m), Some(s)) => mods_record(rt, s).is_some_and(|r| &r.fingerprint == m),
        (Some(_), None) => false,
    };
    let trusted = folder_trusted && mods_trusted;
    TrustStatus {
        trusted,
        blocking: report.blocking().is_some(),
        gate_updated: !folder_trusted && rec.as_ref().is_some_and(|r| r.scheme < trust::SCHEME),
        items: report
            .items
            .iter()
            .map(|i| TrustItemView {
                kind: i.kind.clone(),
                source: i.source.clone(),
                name: i.name.clone(),
                detail: i.detail.clone(),
                warning: i.warning.clone(),
                blocking: i.blocking,
                applies: i.applies.clone(),
                flags: i.flags.clone(),
            })
            .collect(),
        accepted_at: rec.map(|r| r.accepted_at),
        folder: report.folder.display().to_string(),
        fingerprint: report.launch_fingerprint(),
    }
}

/// The fingerprint the user trusted for the folder a chat of `project` runs in (the
/// worktree's when given), if any (blocking).
pub(crate) fn stored_fingerprint(rt: &Runtime, project: &Project, worktree: Option<&Worktree>) -> Option<String> {
    record(rt, &place_key(project, worktree)).map(|r| r.fingerprint)
}

/// The worktree a stored chat runs in, if any; `Err` when its row is missing (the chat is
/// then not trusted, see [`trusted_for`]).
fn session_worktree(rt: &Runtime, session: &Session) -> Result<Option<Worktree>, ()> {
    let Some(id) = &session.worktree_id else { return Ok(None) };
    rt.db().ok().and_then(|db| db.get_worktree(id).ok().flatten()).map(Some).ok_or(())
}

/// What a chat's launches are checked against (blocking; the adapter inspects again on
/// every launch): the folder's trusted fingerprint, combined with the session mods' when
/// the user trusted exactly the mods a resume of `session` loads now.
pub(crate) fn trusted_for(rt: &Runtime, project: &Project, session: &Session) -> Option<String> {
    let worktree = session_worktree(rt, session).ok()?;
    let folder = stored_fingerprint(rt, project, worktree.as_ref())?;
    let place = mods_place_of(rt, session);
    let mods = place.as_ref().and_then(|(dir, id, _)| trust::session_mods(dir, id).fingerprint);
    // A branch whose fork is still to be made loads its parent's mods: trusted as the parent's
    // chat trusted them, unless the branch has a record of its own (W3-12).
    let record = mods_record(rt, &session.id).or_else(|| match (&place, session.pending_fork()) {
        (Some((_, _, true)), Some(fork)) => mods_record(rt, &fork.parent),
        _ => None,
    });
    Some(match (mods, record) {
        (Some(now), Some(rec)) if now == rec.fingerprint => trust::launch_fingerprint(&folder, Some(&now)),
        _ => folder,
    })
}

/// The current fingerprint of the project folder when the user trusted exactly it;
/// `trustRequired` or `projectApiKeyHelper` otherwise (blocking: reads the project files).
pub(crate) fn require_trusted(rt: &Runtime, project: &Project) -> Result<String, CommandError> {
    require_trusted_in(rt, project, None)
}

/// [`require_trusted`] for the folder a chat runs in: the worktree's own trust when given.
pub(crate) fn require_trusted_in(
    rt: &Runtime,
    project: &Project,
    worktree: Option<&Worktree>,
) -> Result<String, CommandError> {
    let report = inspect(project, worktree)?;
    if let Some(item) = report.blocking() {
        return Err(CommandError::refused(
            "projectApiKeyHelper",
            format!(
                "{} in {} would replace the subscription login; chats cannot run in this folder",
                item.name, item.source
            ),
        ));
    }
    match stored_fingerprint(rt, project, worktree) {
        Some(f) if f == report.fingerprint => Ok(f),
        _ if inherits(rt, project, worktree, &report) => {
            // The worktree has its own record from now on: what it runs, as the project's click trusted.
            write_record(rt, &place_key(project, worktree), &report)?;
            tracing::info!(project = %project.id, "worktree trusted as its project");
            Ok(report.fingerprint)
        }
        Some(_) => {
            Err(CommandError::refused("trustRequired", "what this folder runs changed; review it and trust it again"))
        }
        None if worktree.is_some() => Err(CommandError::refused(
            "trustRequired",
            "this worktree's folder is not trusted for chats yet; review it first",
        )),
        None => {
            Err(CommandError::refused("trustRequired", "this folder is not trusted for chats yet; review it first"))
        }
    }
}

/// Records that the folder of `report` is trusted for chats, now; returns when.
fn write_record(rt: &Runtime, key: &str, report: &TrustReport) -> Result<Timestamp, CommandError> {
    let at = now();
    let rec = TrustRecord {
        fingerprint: report.fingerprint.clone(),
        accepted_at: at,
        scheme: trust::SCHEME,
        portable: Some(report.portable.clone()),
    };
    let v = serde_json::to_value(&rec).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(key, &v)?;
    Ok(at)
}

/// What the project folder runs now (blocking).
pub(crate) fn inspect_project(project: &Project) -> Result<TrustReport, CommandError> {
    inspect(project, None)
}

/// What one of Monolith's own changes of a project may change of its trust report.
pub(crate) enum OwnEdit<'a> {
    /// A settings file, by the name the report has for it; its text before (`None`: there was no
    /// file) and after.
    Settings { source: &'static str, before: Option<&'a str>, after: &'a str },
}

impl OwnEdit<'_> {
    /// The change from `before` to `after` is this one and no other.
    fn is_all(&self, before: &TrustReport, after: &TrustReport) -> bool {
        match self {
            OwnEdit::Settings { source, before: was, after: now } => {
                let parts = |text: Option<&str>| text.map_or(Some(Parts::new()), |t| trust::settings_parts(source, t));
                let path: PartPath = vec![(*source).to_string()];
                before.differs_only_in(after, &[path])
                    && parts(*was).is_some_and(|p| before.source_is(source, &p))
                    && parts(Some(now)).is_some_and(|p| after.source_is(source, &p))
            }
        }
    }
}

/// After one of Monolith's own changes of the project's files, made on the user's click: when the
/// user had trusted the folder exactly as it was `before` it, and nothing but the change is
/// different now, the record is for what the folder runs now. In every other case nothing is
/// recorded and the trust dialog asks. A worktree's and a chat's records are not touched. Returns
/// whether the record followed (blocking).
pub(crate) fn rebase_after_own_edit(
    rt: &Runtime,
    project: &Project,
    before: &TrustReport,
    own: &OwnEdit<'_>,
) -> Result<bool, CommandError> {
    let key = key(&project.id);
    let Some(rec) = record(rt, &key).filter(|r| r.fingerprint == before.fingerprint) else { return Ok(false) };
    let after = inspect(project, None)?;
    if !own.is_all(before, &after) {
        return Ok(false);
    }
    if after.fingerprint != rec.fingerprint {
        let rec = TrustRecord {
            fingerprint: after.fingerprint,
            scheme: trust::SCHEME,
            portable: Some(after.portable),
            ..rec
        };
        let v = serde_json::to_value(&rec).map_err(|e| CommandError::invalid(e.to_string()))?;
        rt.store.setting_set(&key, &v)?;
        tracing::info!(project = %project.id, "the folder's trust follows an edit made here");
    }
    Ok(true)
}

/// The trust of a project's folder in one word (Settings, Projects).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TrustState {
    Trusted,
    /// What the folder runs is not what was trusted.
    Changed,
    Untrusted,
    /// Chats cannot run here whatever is trusted.
    Blocked,
    /// The folder could not be looked at.
    Unreadable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrustSummary {
    pub state: TrustState,
    /// What blocks, or why the folder could not be looked at.
    pub reason: Option<String>,
}

/// The project folder's trust as it is now (blocking: reads the project files).
pub(crate) fn summary(rt: &Runtime, project: &Project) -> TrustSummary {
    let of = |state, reason| TrustSummary { state, reason };
    let report = match inspect(project, None) {
        Ok(report) => report,
        Err(e) => return of(TrustState::Unreadable, Some(e.message)),
    };
    if let Some(item) = report.blocking() {
        return of(TrustState::Blocked, Some(format!("{} in {}", item.name, item.source)));
    }
    match stored_fingerprint(rt, project, None) {
        Some(f) if f == report.fingerprint => of(TrustState::Trusted, None),
        Some(_) => of(TrustState::Changed, None),
        None => of(TrustState::Untrusted, None),
    }
}

/// Takes back every trust the user gave a project: its folder's, its worktrees', its chats' mods'
/// and the language servers confirmed there. Nothing that runs is touched: the next start of a
/// chat asks.
pub(crate) fn forget(rt: &Runtime, id: &ProjectId) -> Result<(), CommandError> {
    let mut keys = vec![key(id)];
    keys.extend(rt.store.setting_keys(&format!("lsp.confirm.project.{id}."))?);
    if let Ok(db) = rt.db() {
        for w in db.list_worktrees(Some(id), true)? {
            keys.push(worktree_key(&w.id));
            keys.extend(rt.store.setting_keys(&format!("lsp.confirm.worktree.{}.", w.id))?);
        }
    }
    let filter =
        monolith_store::SessionFilter { profile_id: None, project_id: Some(id.clone()), include_archived: true };
    keys.extend(rt.store.list_sessions(&filter)?.iter().map(|row| mods_key(&row.session.id)));
    for key in keys {
        rt.store.setting_delete(&key)?;
    }
    Ok(())
}

fn project_of(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

/// The chat `id` of `project`, when one is given.
fn session_of(rt: &Runtime, project: &Project, id: Option<&SessionId>) -> Result<Option<Session>, CommandError> {
    let Some(id) = id else { return Ok(None) };
    let session = rt.db()?.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
    if session.project_id != project.id {
        return Err(CommandError::invalid(format!("session {id} is not a chat of project {}", project.id)));
    }
    Ok(Some(session))
}

/// The worktree the gate looks at: the chat's own (a stored chat's worktree wins), else
/// `worktree_id` (a new chat in a worktree). It must belong to the project and still exist.
fn worktree_of(
    rt: &Runtime,
    project: &Project,
    session: Option<&Session>,
    worktree_id: Option<&WorktreeId>,
) -> Result<Option<Worktree>, CommandError> {
    let Some(id) = session.and_then(|s| s.worktree_id.as_ref()).or(worktree_id) else { return Ok(None) };
    let w = rt.db()?.get_worktree(id)?.ok_or_else(|| CommandError::not_found(format!("no worktree {id}")))?;
    if w.project_id != project.id {
        return Err(CommandError::invalid(format!("worktree {id} is not a worktree of project {}", project.id)));
    }
    if w.is_removed() {
        return Err(CommandError::refused("worktreeRemoved", "this worktree was removed; its chats can only be read"));
    }
    Ok(Some(w))
}

/// What the project folder will run in a chat (with `session_id`, also what that chat's
/// resume loads from its mods folder), and whether the user trusted exactly that. A chat
/// in a worktree (the chat's own, or `worktree_id` for a new one) looks at the worktree's
/// folder and its own trust record.
#[tauri::command]
#[specta::specta]
pub async fn project_trust_status(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    session_id: Option<SessionId>,
    worktree_id: Option<WorktreeId>,
) -> Result<TrustStatus, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || status_of(&rt, &project_id, session_id.as_ref(), worktree_id.as_ref()))
        .await
        .map_err(CommandError::join)?
}

pub(crate) fn status_of(
    rt: &Runtime,
    project_id: &ProjectId,
    session_id: Option<&SessionId>,
    worktree_id: Option<&WorktreeId>,
) -> Result<TrustStatus, CommandError> {
    let project = project_of(rt, project_id)?;
    let session = session_of(rt, &project, session_id)?;
    let worktree = worktree_of(rt, &project, session.as_ref(), worktree_id)?;
    let report = inspect_for(rt, &project, worktree.as_ref(), session.as_ref())?;
    Ok(status(rt, &project, worktree.as_ref(), session_id, report))
}

/// The user's "Trust this folder" for the `fingerprint` the dialog showed (with
/// `session_id`, also for that chat's session mods). Refused with `trustChanged` when the
/// folder or the mods changed since (show the new status), and with
/// `projectApiKeyHelper` for a folder chats cannot run in.
#[tauri::command]
#[specta::specta]
pub async fn project_trust_accept(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    fingerprint: String,
    session_id: Option<SessionId>,
    worktree_id: Option<WorktreeId>,
) -> Result<TrustStatus, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        accept(&rt, &project_id, &fingerprint, session_id.as_ref(), worktree_id.as_ref())
    })
    .await
    .map_err(CommandError::join)?
}

pub(crate) fn accept(
    rt: &Runtime,
    project_id: &ProjectId,
    fingerprint: &str,
    session_id: Option<&SessionId>,
    worktree_id: Option<&WorktreeId>,
) -> Result<TrustStatus, CommandError> {
    let project = project_of(rt, project_id)?;
    let session = session_of(rt, &project, session_id)?;
    let worktree = worktree_of(rt, &project, session.as_ref(), worktree_id)?;
    let report = inspect_for(rt, &project, worktree.as_ref(), session.as_ref())?;
    if report.launch_fingerprint() != fingerprint {
        return Err(CommandError::refused("trustChanged", "the folder changed since it was shown; review it again"));
    }
    if let Some(item) = report.blocking() {
        return Err(CommandError::refused(
            "projectApiKeyHelper",
            format!("{} in {} would replace the subscription login", item.name, item.source),
        ));
    }
    let at = write_record(rt, &place_key(&project, worktree.as_ref()), &report)?;
    if let (Some(mods), Some(id)) = (&report.mods_fingerprint, session_id) {
        let rec = ModsRecord { fingerprint: mods.clone(), accepted_at: at };
        let v = serde_json::to_value(&rec).map_err(|e| CommandError::invalid(e.to_string()))?;
        rt.store.setting_set(&mods_key(id), &v)?;
    }
    tracing::info!(
        project = %project.id,
        worktree = worktree.as_ref().map_or("", |w| w.id.as_str()),
        items = report.items.len(),
        "folder trusted for chats"
    );
    Ok(status(rt, &project, worktree.as_ref(), session_id, report))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trust_is_recorded_per_fingerprint_and_re_asked_after_a_change() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(folder.join(".git")).unwrap();
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder.clone(), repo: None };
        let err = require_trusted(&rt, &project).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("trustRequired"));
        let report = inspect(&project, None).unwrap();
        let rec = TrustRecord {
            fingerprint: report.fingerprint.clone(),
            accepted_at: Timestamp(1),
            scheme: trust::SCHEME,
            portable: None,
        };
        rt.store.setting_set(&key(&project.id), &serde_json::to_value(&rec).unwrap()).unwrap();
        assert_eq!(require_trusted(&rt, &project).unwrap(), report.fingerprint);
        assert!(status(&rt, &project, None, None, inspect(&project, None).unwrap()).trusted);
        std::fs::write(folder.join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
        assert_eq!(require_trusted(&rt, &project).unwrap_err().code.as_deref(), Some("trustRequired"));
        let s = status(&rt, &project, None, None, inspect(&project, None).unwrap());
        assert!(!s.trusted && s.accepted_at.is_some() && !s.gate_updated);
        assert_eq!(s.items[0].kind, "mcpServer");
        assert_eq!(s.items[0].applies, "now");
        std::fs::create_dir_all(folder.join(".claude")).unwrap();
        std::fs::write(folder.join(".claude").join("settings.json"), r#"{ "apiKeyHelper": "k" }"#).unwrap();
        assert_eq!(require_trusted(&rt, &project).unwrap_err().code.as_deref(), Some("projectApiKeyHelper"));
    }

    #[test]
    fn a_record_from_an_older_gate_asks_once_more_and_says_why() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(folder.join(".git")).unwrap();
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder, repo: None };
        // A record of another canonical form: an earlier scheme, another fingerprint.
        let old = TrustRecord {
            fingerprint: "sha256:old".into(),
            accepted_at: Timestamp(1),
            scheme: trust::SCHEME - 1,
            portable: None,
        };
        rt.store.setting_set(&key(&project.id), &serde_json::to_value(&old).unwrap()).unwrap();
        let s = status(&rt, &project, None, None, inspect(&project, None).unwrap());
        assert!(!s.trusted && s.gate_updated);
        // Trusted again: the record carries the current scheme and the note is gone.
        let report = inspect(&project, None).unwrap();
        let rec = TrustRecord {
            fingerprint: report.fingerprint.clone(),
            accepted_at: Timestamp(2),
            scheme: trust::SCHEME,
            portable: None,
        };
        rt.store.setting_set(&key(&project.id), &serde_json::to_value(&rec).unwrap()).unwrap();
        let s = status(&rt, &project, None, None, inspect(&project, None).unwrap());
        assert!(s.trusted && !s.gate_updated);
        // A later change under the same scheme is an ordinary change.
        std::fs::write(project.path.join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
        let s = status(&rt, &project, None, None, inspect(&project, None).unwrap());
        assert!(!s.trusted && !s.gate_updated);
    }

    /// 6.7, R25: a new worktree that runs exactly what its trusted project runs is trusted as the
    /// project was; one hook more, one setting changed or a project that is not trusted asks.
    #[test]
    fn a_worktree_inherits_the_trust_only_on_an_equal_fingerprint() {
        use monolith_core::WorktreeId;
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let write = |dir: &std::path::Path, rel: &str, text: &str| {
            let p = dir.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        };
        const HOOK: &str = r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "lint" }] }] } }"#;
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(folder.join(".git")).unwrap();
        write(&folder, ".claude/settings.json", HOOK);
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder.clone(), repo: None };
        let made = |id: &str| {
            let dir = tmp.path().join("worktrees").join(id);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(".git"), "gitdir: elsewhere").unwrap();
            write(&dir, ".claude/settings.json", HOOK);
            let w = Worktree {
                id: WorktreeId::new(id),
                project_id: project.id.clone(),
                path: dir,
                branch: format!("monolith/{id}"),
                base: "main".into(),
                base_commit: None,
                main_checkout: folder.clone(),
                subdir: String::new(),
                ports: None,
                created_at: Timestamp(1),
                removed_at: None,
            };
            rt.db().unwrap().upsert_worktree(&w).unwrap();
            w
        };
        rt.db().unwrap().upsert_project(&project).unwrap();
        let equal = made("w-equal");
        // The project is not trusted: the worktree asks.
        assert!(!status_of(&rt, &project.id, None, Some(&equal.id)).unwrap().trusted);
        assert_eq!(require_trusted_in(&rt, &project, Some(&equal)).unwrap_err().code.as_deref(), Some("trustRequired"));
        // The user trusts the project: the worktree that runs the same is trusted, with its own record.
        let plain = status_of(&rt, &project.id, None, None).unwrap();
        accept(&rt, &project.id, &plain.fingerprint, None, None).unwrap();
        assert!(status_of(&rt, &project.id, None, Some(&equal.id)).unwrap().trusted);
        assert!(stored_fingerprint(&rt, &project, Some(&equal)).is_none(), "a status writes nothing");
        let own = require_trusted_in(&rt, &project, Some(&equal)).unwrap();
        assert_eq!(stored_fingerprint(&rt, &project, Some(&equal)).as_deref(), Some(own.as_str()));
        assert_ne!(own, plain.fingerprint, "its own folder's fingerprint");
        // One hook more: asks.
        let more = made("w-more");
        write(
            &more.path,
            ".claude/settings.local.json",
            r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "x" }] }] } }"#,
        );
        assert!(!status_of(&rt, &project.id, None, Some(&more.id)).unwrap().trusted);
        assert!(require_trusted_in(&rt, &project, Some(&more)).is_err());
        // One setting changed: asks.
        let changed = made("w-changed");
        write(&changed.path, ".claude/settings.json", &HOOK.replace("lint", "lint --fix"));
        assert!(require_trusted_in(&rt, &project, Some(&changed)).is_err());
        assert!(stored_fingerprint(&rt, &project, Some(&changed)).is_none());
    }

    /// SDK-30: the mods a chat's resume loads are listed and trusted per chat; the folder's
    /// own trust is not enough for them, and other chats are not affected.
    #[test]
    fn session_mods_are_listed_and_trusted_for_their_chat_only() {
        use monolith_core::{Profile, ProfileId, ProviderId, SessionStatus, VendorSessionRef};
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(folder.join(".git")).unwrap();
        let config = tmp.path().join("config");
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#abc".into(),
            home_dir: Some(config.clone()),
            env_allowlist: vec![],
            identity_pin: None,
            created_at: Timestamp(1),
        };
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder, repo: None };
        let chat = |id: &str, vendor: &str| Session {
            id: SessionId::new(id),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: vendor.into(),
                transcript_path: None,
                started_at: Timestamp(1),
                profile_id: None,
            }],
            title: String::new(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
            moves: Vec::new(),
        };
        let (a, b) =
            (chat("s-a", "0b5c6c8e-7f4e-4c55-9a3b-3d1f2b9c7a10"), chat("s-b", "6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c"));
        {
            let db = rt.db().unwrap();
            db.upsert_profile(&profile).unwrap();
            db.upsert_project(&project).unwrap();
            db.upsert_session(&a).unwrap();
            db.upsert_session(&b).unwrap();
        }
        // The folder is trusted; chat a's mods folder has a mod the model wrote.
        let plain = status_of(&rt, &project.id, None, None).unwrap();
        accept(&rt, &project.id, &plain.fingerprint, None, None).unwrap();
        let mod_file = config
            .join("dev-mods")
            .join("0b5c6c8e-7f4e-4c55-9a3b-3d1f2b9c7a10")
            .join("theme")
            .join("hooks")
            .join("register.js");
        std::fs::create_dir_all(mod_file.parent().unwrap()).unwrap();
        std::fs::write(&mod_file, "export default {}").unwrap();
        let s = status_of(&rt, &project.id, Some(&a.id), None).unwrap();
        assert!(!s.trusted, "the folder's trust does not cover the mods");
        let m = s.items.iter().find(|i| i.kind == "sessionMod").expect("the mod is listed");
        assert_eq!((m.name.as_str(), m.applies.as_str()), ("theme", "now"));
        assert_ne!(s.fingerprint, plain.fingerprint);
        // What the launch is checked against does not include untrusted mods.
        assert_eq!(trusted_for(&rt, &project, &a).as_deref(), Some(plain.fingerprint.as_str()));
        assert!(status_of(&rt, &project.id, Some(&b.id), None).unwrap().trusted, "another chat has no mods");
        // Trusted for chat a: its launches now expect exactly these mods.
        let s = accept(&rt, &project.id, &s.fingerprint, Some(&a.id), None).unwrap();
        assert!(s.trusted);
        assert_eq!(trusted_for(&rt, &project, &a).as_deref(), Some(s.fingerprint.as_str()));
        // The model changes the mod: asked again.
        std::fs::write(&mod_file, "export default { changed: true }").unwrap();
        let again = status_of(&rt, &project.id, Some(&a.id), None).unwrap();
        assert!(!again.trusted);
        assert_eq!(
            accept(&rt, &project.id, &s.fingerprint, Some(&a.id), None).unwrap_err().code.as_deref(),
            Some("trustChanged")
        );
        // A chat of another project is refused.
        let other = Project { id: ProjectId::new("p2"), name: "q".into(), path: tmp.path().into(), repo: None };
        rt.db().unwrap().upsert_project(&other).unwrap();
        assert!(status_of(&rt, &other.id, Some(&a.id), None).is_err());
    }
}
