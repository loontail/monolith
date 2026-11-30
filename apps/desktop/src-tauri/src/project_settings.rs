//! Settings, Projects: the folders a project
//! gives its chats, its trust as it is now, another place for a project whose folder moved, and
//! its removal with its chats. The page's list, names and the folder itself are projects.rs.
//!
//! - **Folders** (`project.folders.<id>`): canonical folders the user picked. Every launch of the
//!   project's chats reads them and passes each as `--add-dir`, beside the folders a chat was
//!   granted itself; a chat that runs keeps what it was started with.
//! - **Locate**: the project keeps its id and with it its chats; what the new folder runs was never
//!   looked at, so its trust is gone (trust.rs [`forget`](crate::trust::forget)).
//! - **Remove**: only Monolith's records go, never the folder. Its chats go with it when the dialog
//!   that says so was answered, and its drafts of unsaved text always.
//! - **Discard**: a project made for a clone that failed, given up on (Cancel): removed as above,
//!   without chats, and its folder deleted when this run made it and it is empty
//!   (projects.rs [`MadeFolders`](crate::projects::MadeFolders)).
//!
//! Neither happens while a chat of the project runs, as a quit has it (quit.rs): it would lose work.
//! A process that only waits for the next message is ended.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use monolith_adapter_claude::adapter::{ProjectFolders, normalize_cwd};
use monolith_adapter_claude::structured::UserAction;
use monolith_core::{Project, ProjectId, Session, SessionId};
use monolith_store::SessionFilter;
use monolith_workspace::Workspace;
use serde::Serialize;
use tauri::State;

use crate::git::GitView;
use crate::lsp_manager::LspState;
use crate::projects::{self, FolderError, ProjectItem};
use crate::runtime::{CommandError, Runtime};
use crate::sessions::LiveSession;
use crate::store::StoreHandle;
use crate::trust::TrustSummary;
use crate::workspace::drafts::Drafts;

/// The most folders a project gives its chats (a launch passes at most 32, the chat's own among
/// them).
const MAX_FOLDERS: usize = 16;

fn folders_key(id: &ProjectId) -> String {
    format!("project.folders.{id}")
}

/// The folders of a project as stored; a value that is none is no folder.
pub(crate) fn folders(store: &StoreHandle, id: &ProjectId) -> Vec<String> {
    let stored = store.setting_get(&folders_key(id)).ok().flatten();
    stored.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

/// What the adapter reads at every launch.
pub(crate) fn for_launches(store: &Arc<StoreHandle>) -> ProjectFolders {
    let store = Arc::clone(store);
    Arc::new(move |id| folders(&store, id))
}

/// A folder one chat was granted.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatFolder {
    pub session_id: SessionId,
    pub title: String,
    pub path: String,
}

/// What the page shows of a project besides its name and folder.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSettings {
    /// The folders every chat of the project gets.
    pub folders: Vec<String>,
    /// The folders single chats got besides.
    pub chat_folders: Vec<ChatFolder>,
    /// `None` while the folder is missing: there is nothing to look at.
    pub trust: Option<TrustSummary>,
    pub missing: bool,
}

fn project_of(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.store.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

/// The project's chats, archived ones included.
fn chats(rt: &Runtime, id: &ProjectId) -> Result<Vec<Session>, CommandError> {
    let filter = SessionFilter { profile_id: None, project_id: Some(id.clone()), include_archived: true };
    Ok(rt.store.list_sessions(&filter)?.into_iter().map(|row| row.session).collect())
}

fn read(rt: &Runtime, id: &ProjectId) -> Result<ProjectSettings, CommandError> {
    let project = project_of(rt, id)?;
    let missing = !project.path.is_dir();
    let mut chat_folders = Vec::new();
    for chat in chats(rt, id)? {
        let granted = crate::sessions::options::load_options(rt, &chat.id).add_dirs.unwrap_or_default();
        chat_folders.extend(granted.into_iter().map(|path| ChatFolder {
            session_id: chat.id.clone(),
            title: chat.title.clone(),
            path,
        }));
    }
    Ok(ProjectSettings {
        folders: folders(&rt.store, id),
        chat_folders,
        trust: (!missing).then(|| crate::trust::summary(rt, &project)),
        missing,
    })
}

fn folder_error(e: FolderError) -> CommandError {
    let code = if e == FolderError::Reserved { "protectedName" } else { "folderInvalid" };
    CommandError::refused(code, e.to_string())
}

/// `raw` as a folder chats may be given: existing, canonical, on a drive of this computer, and
/// neither Monolith's data nor an account's folder (hard constraint 2).
fn checked_folder(rt: &Runtime, ws: &Workspace, raw: &str) -> Result<PathBuf, CommandError> {
    let paths = &rt.adapter.config().paths;
    let folder = projects::canonical_folder(raw, &crate::paths::all_dirs(paths)).map_err(folder_error)?;
    let local = normalize_cwd(&folder)
        .map_err(|_| CommandError::refused("folderInvalid", "only a folder on a drive of this computer can be used"))?;
    crate::workspace::refresh_rules(rt, ws, paths)?;
    let accounts = crate::workspace::deny_spec(paths, &rt.store.list_profiles()?).config_dirs;
    let of_an_account = accounts.into_iter().any(|dir| {
        let dir = std::fs::canonicalize(&dir).map_or(dir, projects::simplify);
        projects::is_within(&local, &dir)
    });
    if of_an_account || ws.folder_refusal(&local).is_some() {
        return Err(CommandError::refused("protectedName", "this folder is kept from chats"));
    }
    Ok(local)
}

fn same(a: &str, b: &Path) -> bool {
    projects::same_path(Path::new(a), b)
}

pub(crate) fn add_folder(rt: &Runtime, ws: &Workspace, id: &ProjectId, raw: &str) -> Result<(), CommandError> {
    let project = project_of(rt, id)?;
    let folder = checked_folder(rt, ws, raw)?;
    if projects::is_within(&folder, &project.path) {
        return Err(CommandError::refused("folderInvalid", "the project's folder is there already"));
    }
    let mut all = folders(&rt.store, id);
    if all.iter().any(|f| same(f, &folder)) {
        return Ok(());
    }
    if all.len() >= MAX_FOLDERS {
        return Err(CommandError::refused("folderInvalid", format!("a project has at most {MAX_FOLDERS} folders")));
    }
    all.push(folder.to_string_lossy().into_owned());
    rt.store.setting_set(&folders_key(id), &serde_json::json!(all))?;
    tracing::info!(project = %id, folders = all.len(), "a folder was added to a project");
    Ok(())
}

fn remove_folder(rt: &Runtime, id: &ProjectId, folder: &str) -> Result<(), CommandError> {
    project_of(rt, id)?;
    let mut all = folders(&rt.store, id);
    let Some(at) = all.iter().position(|f| f == folder) else {
        return Err(CommandError::refused("folderInvalid", "the folder is not in this project's list"));
    };
    all.remove(at);
    if all.is_empty() {
        rt.store.setting_delete(&folders_key(id))?;
    } else {
        rt.store.setting_set(&folders_key(id), &serde_json::json!(all))?;
    }
    Ok(())
}

/// The project's folder and those of its worktrees: where its language servers run.
fn places(rt: &Runtime, project: &Project) -> Result<Vec<PathBuf>, CommandError> {
    let mut out = vec![project.path.clone()];
    if let Ok(db) = rt.db() {
        out.extend(db.list_worktrees(Some(&project.id), false)?.into_iter().map(|w| w.path));
    }
    Ok(out)
}

/// The open chats among `chats`; refused while one would lose work if its process ended now.
fn open_chats(rt: &Runtime, chats: &[Session]) -> Result<Vec<Arc<LiveSession>>, CommandError> {
    let open: Vec<_> = chats.iter().filter_map(|chat| rt.sessions.find(&chat.id)).collect();
    match running(&open) {
        0 => Ok(open),
        1 => Err(CommandError::refused("chatsRunning", "a chat is running")),
        n => Err(CommandError::refused("chatsRunning", format!("{n} chats are running"))),
    }
}

/// How many of `open` would lose work if their processes ended now (as a quit has it).
fn running(open: &[Arc<LiveSession>]) -> u32 {
    let n = open.iter().filter(|live| !crate::quit::busy_now(&live.chat).is_empty()).count();
    u32::try_from(n).unwrap_or(u32::MAX)
}

async fn relocate(rt: &Arc<Runtime>, id: &ProjectId, raw: &str) -> Result<Project, CommandError> {
    let (mut project, folder, chats) = {
        let (rt, id, raw) = (Arc::clone(rt), id.clone(), raw.to_string());
        blocking(move || {
            let project = project_of(&rt, &id)?;
            let reserved = crate::paths::all_dirs(&rt.adapter.config().paths);
            let folder = projects::canonical_folder(&raw, &reserved).map_err(folder_error)?;
            if rt.store.find_project_by_path(&folder)?.is_some_and(|other| other.id != id) {
                return Err(CommandError::refused("alreadyProject", "this folder belongs to another project"));
            }
            Ok((project, folder, chats(&rt, &id)?))
        })
        .await?
    };
    // A process that waits for the next message is in the old folder.
    for live in open_chats(rt, &chats)? {
        if let Err(e) = live.handle.terminate().await {
            tracing::debug!(error = %e, "ending an idle chat of a located project");
        }
    }
    let rt = Arc::clone(rt);
    blocking(move || {
        // What is in the new folder was never looked at.
        crate::trust::forget(&rt, &project.id)?;
        let old = std::mem::replace(&mut project.path, folder);
        rt.store.upsert_project(&project)?;
        // The repositories Git profiles saw only in the old folder are nobody's now.
        rt.git_identities.forget_seen(&old);
        tracing::info!(project = %project.id, "project located");
        Ok(project)
    })
    .await
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(CommandError::join)?
}

/// Forgets every chat of the project, then the project with all that is kept about it. The hooks it
/// keeps out of its files go back into them first (`hookNotBack` when one cannot: nothing is
/// forgotten).
async fn remove(
    rt: &Arc<Runtime>,
    lsp: &Arc<LspState>,
    by: UserAction,
    id: &ProjectId,
    delete_chats: bool,
) -> Result<(), CommandError> {
    let (found, places, project) = {
        let (rt, id) = (Arc::clone(rt), id.clone());
        blocking(move || {
            let project = project_of(&rt, &id)?;
            let chats = chats(&rt, &id)?;
            if !delete_chats && !chats.is_empty() {
                return Err(CommandError::refused("hasChats", "this project has chats"));
            }
            Ok((chats, places(&rt, &project)?, project))
        })
        .await?
    };
    open_chats(rt, &found)?;
    for chat in &found {
        crate::sessions::manage::end(rt, &chat.id).await;
    }
    let (rt, lsp, id) = (Arc::clone(rt), Arc::clone(lsp), id.clone());
    blocking(move || {
        crate::tools::put_back_project(&rt, &by, &project)?;
        let folder = project.path;
        lsp.stop_in(&places);
        for chat in &found {
            crate::sessions::manage::forget(&rt, &chat.profile_id, &chat.id)?;
        }
        crate::trust::forget(&rt, &id)?;
        // A chat that was started meanwhile keeps its project, and its worktrees their setups' marks.
        rt.store.delete_project(&id).map_err(|e| match e {
            monolith_store::StoreError::InUse { .. } => CommandError::refused("hasChats", "this project has chats"),
            e => e.into(),
        })?;
        crate::worktree_setup::forget_gone(&rt)?;
        let own = format!(".{id}");
        for key in rt.store.setting_keys("project.")?.into_iter().filter(|key| key.ends_with(&own)) {
            rt.store.setting_delete(&key)?;
        }
        rt.git_identities.forget_seen(&folder);
        tracing::info!(project = %id, chats = found.len(), "project removed");
        Ok(())
    })
    .await
}

// ---- Commands ----

/// The project's folders, the folders of its chats and its trust as it is now (the files of the
/// folder are read for it). Nothing is changed.
#[tauri::command]
#[specta::specta]
pub async fn project_settings_get(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
) -> Result<ProjectSettings, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || read(&rt, &project_id)).await
}

/// "Add folder" (the folder the user picked): every later launch of the project's chats passes it.
#[tauri::command]
#[specta::specta]
pub async fn project_folder_add(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    project_id: ProjectId,
    path: String,
) -> Result<ProjectSettings, CommandError> {
    let (rt, ws) = (Arc::clone(&rt), Arc::clone(&ws));
    blocking(move || {
        add_folder(&rt, &ws, &project_id, &path)?;
        read(&rt, &project_id)
    })
    .await
}

/// Takes a folder of the project's list away; a chat that runs keeps it until its next start.
#[tauri::command]
#[specta::specta]
pub async fn project_folder_remove(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    path: String,
) -> Result<ProjectSettings, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        remove_folder(&rt, &project_id, &path)?;
        read(&rt, &project_id)
    })
    .await
}

/// "Locate" (the folder the user picked): the project with its chats is there now. Its trust is
/// gone. Refused for the folder of another project (`alreadyProject`) and while a chat runs
/// (`chatsRunning`).
#[tauri::command]
#[specta::specta]
pub async fn project_relocate(
    rt: State<'_, Arc<Runtime>>,
    git: State<'_, Arc<GitView>>,
    project_id: ProjectId,
    path: String,
) -> Result<ProjectItem, CommandError> {
    let rt = Arc::clone(&rt);
    let project = relocate(&rt, &project_id, &path).await?;
    // The Git view looks through the new folder when it has looked through the old one.
    if git.known(&project_id).is_some() {
        crate::git::registry::rescan(&rt, &git, &project_id);
    }
    blocking(move || Ok(ProjectItem::new(&project))).await
}

/// "Stop trusting": the project's trust goes, with its worktrees' and that of its chats' mods. Its
/// language servers end; a chat that is open finishes, its next start asks.
#[tauri::command]
#[specta::specta]
pub async fn project_trust_revoke(
    rt: State<'_, Arc<Runtime>>,
    lsp: State<'_, Arc<LspState>>,
    project_id: ProjectId,
) -> Result<ProjectSettings, CommandError> {
    let (rt, lsp) = (Arc::clone(&rt), Arc::clone(&lsp));
    blocking(move || {
        let project = project_of(&rt, &project_id)?;
        crate::trust::forget(&rt, &project_id)?;
        lsp.stop_in(&places(&rt, &project)?);
        tracing::info!(project = %project_id, "project trust taken back");
        read(&rt, &project_id)
    })
    .await
}

/// How many chats of the project run: those that removal and Locate refuse on (`chatsRunning`),
/// a turn, a card, a background task, a watcher, a schedule or an answer of Claude Code on its
/// way. The Remove dialog asks when it opens.
#[tauri::command]
#[specta::specta]
pub async fn project_running(rt: State<'_, Arc<Runtime>>, project_id: ProjectId) -> Result<u32, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || running_in(&rt, &project_id)).await
}

fn running_in(rt: &Runtime, id: &ProjectId) -> Result<u32, CommandError> {
    project_of(rt, id)?;
    let open: Vec<_> = chats(rt, id)?.iter().filter_map(|chat| rt.sessions.find(&chat.id)).collect();
    Ok(running(&open))
}

/// Removes a project from Monolith; the folder itself is never touched. With `delete_chats` (the
/// dialog said so) its chats go too, without it they refuse (`hasChats`); while one runs nothing is
/// removed (`chatsRunning`). Its drafts of unsaved text go with it.
#[tauri::command]
#[specta::specta]
pub async fn project_remove(
    rt: State<'_, Arc<Runtime>>,
    lsp: State<'_, Arc<LspState>>,
    git: State<'_, Arc<GitView>>,
    drafts: State<'_, Arc<Drafts>>,
    project_id: ProjectId,
    delete_chats: bool,
) -> Result<(), CommandError> {
    let by = UserAction::clicked("project_remove");
    remove(&rt, &lsp, by, &project_id, delete_chats).await?;
    git.forget_project(&project_id);
    let drafts = Arc::clone(&drafts);
    let forgotten = blocking(move || Ok(drafts.forget_project(&project_id))).await?;
    // The project is gone either way: the core's next list of drafts deletes what is left.
    if let Err(code) = forgotten {
        tracing::warn!(code = code.as_str(), "the drafts of a removed project were not all deleted");
    }
    Ok(())
}

/// Takes back a project made for a clone that failed, which the user gave up on: removed as
/// `project_remove` removes one without its chats, then its folder deleted when this run made it
/// (`project_create`) and nothing is in it. A folder that was there before is never touched.
#[tauri::command]
#[specta::specta]
pub async fn project_discard(
    rt: State<'_, Arc<Runtime>>,
    lsp: State<'_, Arc<LspState>>,
    git: State<'_, Arc<GitView>>,
    drafts: State<'_, Arc<Drafts>>,
    app: State<'_, crate::ipc::AppState>,
    project_id: ProjectId,
) -> Result<(), CommandError> {
    let folder = {
        let (rt, id) = (Arc::clone(&rt), project_id.clone());
        blocking(move || Ok(project_of(&rt, &id)?.path)).await?
    };
    project_remove(rt, lsp, git, drafts, project_id, false).await?;
    let made = Arc::clone(&app.made);
    let gone = blocking(move || Ok(made.delete_if_empty(&folder))).await?;
    tracing::info!(gone, "a made project was discarded");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::options::{ChatOptions, save_options};
    use crate::trust::TrustState;
    use monolith_core::{
        AssignmentSource, AssignmentState, GitAssignment, Paths, Profile, ProfileId, ProviderId, SessionStatus,
        Timestamp, VendorSessionRef, Worktree, WorktreeId, Written,
    };
    use monolith_store::{GitRepoRow, path_key};

    struct World {
        tmp: tempfile::TempDir,
        rt: Arc<Runtime>,
        ws: Arc<Workspace>,
        lsp: Arc<LspState>,
        id: ProjectId,
    }

    fn folder(path: PathBuf) -> PathBuf {
        std::fs::create_dir_all(&path).unwrap();
        projects::simplify(std::fs::canonicalize(path).unwrap())
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        std::fs::create_dir_all(&paths.root).unwrap();
        let rt = Runtime::for_tests(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()));
        let id = ProjectId::new("p1");
        let path = folder(tmp.path().join("app"));
        rt.store.upsert_project(&Project { id: id.clone(), name: "app".into(), path, repo: None }).unwrap();
        let ws = crate::workspace::create(&paths, &[]);
        let lsp = Arc::new(LspState::open(&paths));
        World { tmp, rt, ws, lsp, id }
    }

    impl World {
        fn add(&self, path: &Path) -> Result<(), CommandError> {
            add_folder(&self.rt, &self.ws, &self.id, &path.to_string_lossy())
        }

        fn folders(&self) -> Vec<String> {
            folders(&self.rt.store, &self.id)
        }

        fn chat(&self, id: &str, project: &str) -> Session {
            let db = self.rt.db().unwrap();
            let profile = Profile {
                id: ProfileId::new("ab12cd34"),
                provider_id: ProviderId::new("claude"),
                label: "Work".into(),
                color: "#4f8cff".into(),
                home_dir: None,
                identity_pin: None,
                created_at: Timestamp(1),
            };
            db.upsert_profile(&profile).unwrap();
            let session = Session {
                id: SessionId::new(id),
                provider_id: ProviderId::new("claude"),
                profile_id: profile.id,
                project_id: ProjectId::new(project),
                worktree_id: None,
                vendor_sessions: vec![VendorSessionRef {
                    vendor_session_id: "0b5c6c8e-7f4e-4c55-9a3b-3d1f2b9c7a10".into(),
                    transcript_path: None,
                    started_at: Timestamp(1),
                    profile_id: None,
                }],
                title: format!("Chat {id}"),
                status: SessionStatus::Idle,
                parent_session_id: None,
                created_at: Timestamp(1),
                archived: false,
                started_identity: None,
                fork: None,
                moves: Vec::new(),
            };
            db.upsert_session(&session).unwrap();
            session
        }

        fn trust(&self) {
            let st = crate::trust::status_of(&self.rt, &self.id, None, None).unwrap();
            crate::trust::accept(&self.rt, &self.id, &st.fingerprint, None, None).unwrap();
        }

        fn state(&self) -> TrustState {
            read(&self.rt, &self.id).unwrap().trust.unwrap().state
        }

        /// A repository Git profiles saw (never chose) in `top`.
        fn seen(&self, top: &Path) {
            let common_dir = top.join(".git");
            let data = GitAssignment {
                common_dir: common_dir.clone(),
                top_level: top.to_path_buf(),
                source: AssignmentSource::Commit,
                written: Written::default(),
                next: None,
                problem: None,
            };
            let row = GitRepoRow {
                key: path_key(&common_dir),
                profile_id: None,
                state: AssignmentState::Seen,
                updated_at: Timestamp(1),
                data,
            };
            self.rt.db().unwrap().upsert_git_repo(&row).unwrap();
        }

        /// Where the repositories Git profiles knows are.
        fn repos(&self) -> Vec<PathBuf> {
            let rows = self.rt.db().unwrap().git_repo_rows().unwrap();
            rows.into_iter().map(|r| r.data.top_level).collect()
        }
    }

    fn code<T>(r: Result<T, CommandError>) -> Option<String> {
        r.err().and_then(|e| e.code)
    }

    #[test]
    fn folders_are_checked_kept_once_and_read_by_every_launch() {
        let w = world();
        let launches = for_launches(&w.rt.store);
        assert!(launches(&w.id).is_empty());
        let (docs, shared) = (folder(w.tmp.path().join("docs")), folder(w.tmp.path().join("shared")));
        w.add(&docs).unwrap();
        w.add(&shared).unwrap();
        w.add(&w.tmp.path().join("DOCS").join(".")).unwrap();
        let text = |p: &Path| p.to_string_lossy().into_owned();
        assert_eq!(w.folders(), [text(&docs), text(&shared)], "the same folder is kept once");
        assert_eq!(launches(&w.id), w.folders());
        assert!(launches(&ProjectId::new("other")).is_empty());

        // Missing, a file, relative, the project's own folder or one inside it.
        let file = docs.join("a.txt");
        std::fs::write(&file, "x").unwrap();
        let app = w.tmp.path().join("app");
        let inside = folder(app.join("src"));
        for bad in [docs.join("missing"), file, PathBuf::from("docs"), app, inside] {
            assert_eq!(code(w.add(&bad)).as_deref(), Some("folderInvalid"), "{}", bad.display());
        }
        // Monolith's own data, and an account's folder.
        let logs = folder(w.rt.adapter.config().paths.logs());
        assert_eq!(code(w.add(&logs)).as_deref(), Some("protectedName"));
        let account = folder(w.tmp.path().join("elsewhere").join(".claude"));
        let profile = Profile {
            id: ProfileId::new("cd34ab12"),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#abc".into(),
            home_dir: Some(account.clone()),
            identity_pin: None,
            created_at: Timestamp(1),
        };
        w.rt.db().unwrap().upsert_profile(&profile).unwrap();
        assert_eq!(code(w.add(&account.join("projects"))).as_deref(), Some("folderInvalid"), "it is not there");
        assert_eq!(code(w.add(&folder(account.join("projects")))).as_deref(), Some("protectedName"));
        assert_eq!(w.folders().len(), 2);

        // Taken away it is gone for the next launch.
        remove_folder(&w.rt, &w.id, &text(&docs)).unwrap();
        assert_eq!(launches(&w.id), [text(&shared)]);
        assert_eq!(code(remove_folder(&w.rt, &w.id, &text(&docs))).as_deref(), Some("folderInvalid"));
        remove_folder(&w.rt, &w.id, &text(&shared)).unwrap();
        assert!(w.rt.store.setting_keys("project.").unwrap().is_empty());
        // At most so many.
        for n in 0..MAX_FOLDERS {
            w.add(&folder(w.tmp.path().join(format!("f{n}")))).unwrap();
        }
        assert_eq!(code(w.add(&folder(w.tmp.path().join("one-more")))).as_deref(), Some("folderInvalid"));
        // What is stored and is no list is no folder.
        w.rt.store.setting_set(&folders_key(&w.id), &serde_json::json!({ "a": 1 })).unwrap();
        assert!(launches(&w.id).is_empty());
    }

    #[test]
    fn the_page_has_the_folders_of_the_chats_too() {
        let w = world();
        let chat = w.chat("s1", "p1");
        let docs = folder(w.tmp.path().join("docs"));
        w.add(&docs).unwrap();
        save_options(&w.rt, &chat.id, &ChatOptions { add_dirs: Some(vec![r"C:\notes".into()]), ..Default::default() });
        let seen = read(&w.rt, &w.id).unwrap();
        assert_eq!(seen.folders, [docs.to_string_lossy()]);
        assert_eq!(
            seen.chat_folders,
            [ChatFolder { session_id: chat.id, title: "Chat s1".into(), path: r"C:\notes".into() }]
        );
        assert!(!seen.missing);
        assert_eq!(seen.trust.unwrap().state, TrustState::Untrusted);
    }

    #[test]
    fn trust_taken_back_asks_again_at_the_next_start() {
        let w = world();
        let chat = w.chat("s1", "p1");
        let store = &w.rt.store;
        let worktree = Worktree {
            id: WorktreeId::new("w1"),
            project_id: w.id.clone(),
            path: folder(w.tmp.path().join("wt")),
            branch: "b".into(),
            base: "main".into(),
            base_commit: None,
            main_checkout: w.tmp.path().join("app"),
            subdir: String::new(),
            ports: None,
            created_at: Timestamp(1),
            removed_at: None,
        };
        w.rt.db().unwrap().upsert_worktree(&worktree).unwrap();
        assert_eq!(w.state(), TrustState::Untrusted);
        w.trust();
        assert_eq!(w.state(), TrustState::Trusted);
        let kept = [
            "worktree.trust.w1".to_string(),
            crate::trust::mods_key(&chat.id),
            "lsp.confirm.project.p1.rust-analyzer".into(),
            "lsp.confirm.worktree.w1.rust-analyzer".into(),
        ];
        for key in &kept {
            store.setting_set(key, &serde_json::json!({})).unwrap();
        }
        // Another project's is its own.
        store.setting_set("lsp.confirm.project.p11.rust-analyzer", &serde_json::json!({})).unwrap();
        store.setting_set("project.trust.p11", &serde_json::json!({})).unwrap();

        // What the folder runs changed: said so.
        let project = project_of(&w.rt, &w.id).unwrap();
        std::fs::write(project.path.join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
        assert_eq!(w.state(), TrustState::Changed);
        w.trust();

        crate::trust::forget(&w.rt, &w.id).unwrap();
        assert_eq!(w.state(), TrustState::Untrusted);
        assert_eq!(code(crate::trust::require_trusted(&w.rt, &project)).as_deref(), Some("trustRequired"));
        assert_eq!(crate::trust::trusted_for(&w.rt, &project, &chat), None, "the next launch asks");
        for key in &kept {
            assert_eq!(store.setting_get(key).unwrap(), None, "{key}");
        }
        assert!(store.setting_get("project.trust.p11").unwrap().is_some());
        assert!(store.setting_get("lsp.confirm.project.p11.rust-analyzer").unwrap().is_some());

        // A folder chats cannot run in says what blocks.
        std::fs::create_dir_all(project.path.join(".claude")).unwrap();
        std::fs::write(project.path.join(".claude").join("settings.json"), r#"{ "apiKeyHelper": "k" }"#).unwrap();
        let blocked = read(&w.rt, &w.id).unwrap().trust.unwrap();
        assert_eq!(blocked.state, TrustState::Blocked);
        assert!(blocked.reason.unwrap().contains("apiKeyHelper"));
    }

    #[tokio::test]
    async fn a_located_project_keeps_its_chats_and_loses_its_trust() {
        let w = world();
        let chat = w.chat("s1", "p1");
        w.trust();
        let old = project_of(&w.rt, &w.id).unwrap().path;
        w.seen(&old);
        let moved = w.tmp.path().join("moved");
        std::fs::rename(&old, &moved).unwrap();
        let seen = read(&w.rt, &w.id).unwrap();
        assert!(seen.missing && seen.trust.is_none());

        // Not the folder of another project, nor one Monolith keeps.
        let other = folder(w.tmp.path().join("other"));
        let second = Project { id: ProjectId::new("p2"), name: "other".into(), path: other.clone(), repo: None };
        w.rt.store.upsert_project(&second).unwrap();
        assert_eq!(code(relocate(&w.rt, &w.id, &other.to_string_lossy()).await).as_deref(), Some("alreadyProject"));
        let logs = folder(w.rt.adapter.config().paths.logs());
        assert_eq!(code(relocate(&w.rt, &w.id, &logs.to_string_lossy()).await).as_deref(), Some("protectedName"));
        assert_eq!(code(relocate(&w.rt, &w.id, &old.to_string_lossy()).await).as_deref(), Some("folderInvalid"));
        assert_eq!(project_of(&w.rt, &w.id).unwrap().path, old);

        let located = relocate(&w.rt, &w.id, &moved.to_string_lossy()).await.unwrap();
        assert!(located.path.ends_with("moved"));
        assert_eq!(located.name, "app", "its name is the user's");
        assert_eq!(chats(&w.rt, &w.id).unwrap().iter().map(|c| &c.id).collect::<Vec<_>>(), [&chat.id]);
        assert_eq!(w.state(), TrustState::Untrusted);
        assert!(w.repos().is_empty(), "what Git profiles saw in the old folder is nobody's");
    }

    #[tokio::test]
    async fn a_project_goes_with_its_chats_only_when_asked_for() {
        let w = world();
        let (a, b) = (w.chat("s1", "p1"), w.chat("s2", "p1"));
        w.rt.db().unwrap().set_session_archived(&b.id, true).unwrap();
        let path = project_of(&w.rt, &w.id).unwrap().path;
        std::fs::write(path.join("kept.txt"), "x").unwrap();
        let other = folder(w.tmp.path().join("other"));
        w.rt.store
            .upsert_project(&Project { id: ProjectId::new("xp1"), name: "o".into(), path: other.clone(), repo: None })
            .unwrap();
        let theirs = w.chat("s3", "xp1");
        w.seen(&path.join("lib"));
        w.seen(&other);
        w.trust();
        w.add(&folder(w.tmp.path().join("docs"))).unwrap();
        save_options(&w.rt, &a.id, &ChatOptions::default());
        for key in ["project.anything.p1", "project.account.p1", "project.trust.xp1", "project.worktree.xp1"] {
            w.rt.store.setting_set(key, &serde_json::json!({})).unwrap();
        }

        // Chats that are not open do not run.
        assert_eq!(running_in(&w.rt, &w.id).unwrap(), 0);
        assert!(running_in(&w.rt, &ProjectId::new("gone")).is_err());
        assert_eq!(
            code(remove(&w.rt, &w.lsp, by(), &w.id, false).await).as_deref(),
            Some("hasChats"),
            "archived ones count"
        );
        assert_eq!(chats(&w.rt, &w.id).unwrap().len(), 2);
        remove(&w.rt, &w.lsp, by(), &w.id, true).await.unwrap();
        assert!(w.rt.store.get_project(&w.id).unwrap().is_none());
        for chat in [&a, &b] {
            assert!(w.rt.db().unwrap().get_session(&chat.id).unwrap().is_none());
            assert!(w.rt.store.setting_get(&format!("chat.options.{}", chat.id)).unwrap().is_none());
        }
        assert_eq!(w.rt.store.setting_keys("project.").unwrap(), ["project.trust.xp1", "project.worktree.xp1"]);
        assert!(w.rt.db().unwrap().get_session(&theirs.id).unwrap().is_some());
        assert!(path.join("kept.txt").is_file(), "the folder and its files stay");
        assert_eq!(w.repos(), [other], "Git profiles forget only what they saw in the project's folder");
        // Once more: there is no such project.
        assert!(remove(&w.rt, &w.lsp, by(), &w.id, true).await.is_err());
        // Without chats nothing has to be said.
        for chat in chats(&w.rt, &ProjectId::new("xp1")).unwrap() {
            crate::sessions::manage::forget(&w.rt, &chat.profile_id, &chat.id).unwrap();
        }
        remove(&w.rt, &w.lsp, by(), &ProjectId::new("xp1"), false).await.unwrap();
        assert!(w.rt.store.list_projects().unwrap().is_empty());
    }

    fn by() -> UserAction {
        UserAction::clicked("test")
    }
}
