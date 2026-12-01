//! The workspace commands: roots built here from the store, never
//! from a path the webview names, and every read through `monolith-workspace`'s guard.
//!
//! - **Roots.** `ws_roots({kind:"chat", id})` gives the chat's project root (or, for a
//!   worktree chat, its worktree and, when the chat runs deeper, its cwd), its `--add-dir`
//!   folders and its attachments (read-only); `{kind:"project", id}` the project and its
//!   live worktrees; `{kind:"worktree", id}` what a chat started in that worktree sees before
//!   it has options of its own (New chat's `@` list: the worktree, its cwd when deeper, the
//!   project's added folders). `ws_refused_roots` says which folders of a scope were left out
//!   and why.
//! - **The deny rules** come from here: the data root (the worktrees and the accounts' own skills,
//!   commands, agents, rules and instructions aside), `%APPDATA%\Anthropic`,
//!   `%USERPROFILE%\.claude` and every profile's config folder (with the adapter's skip
//!   list), the home root's `.config.json`, and the adapter's credential names anywhere.
//! - **Reads** (`fs_*`, `fs.rs`) take a root id and a relative path; the protocol
//!   (`fsproto.rs`) serves the same files by URL. **`fs_reveal`** (also `fs.rs`) shows a file
//!   or folder in Explorer, only on the user's click (`external.rs`). No file goes to another
//!   editor or app: Monolith opens them itself.
//! - **Writes** (`ops.rs`): the editor's save, the save of an unsaved new file into a
//!   folder of its project, and the Files view's New, Rename and move, Duplicate and Delete to
//!   the Recycle Bin, through the crate's write path.
//! - **Drafts** (`drafts.rs`): text no save holds yet, in the protected data folder
//!   `drafts`, which no `fs_*` read reaches.
//! - **Previews** (`preview.rs`): tables, documents, notebooks, archives and fonts as
//!   plain models; `monolith-preview` parses, the crate's guard opens.
//! - **Quick open and find in files** (`search.rs`): the file index, the streamed
//!   search with cancel, and replace on the user's click.
//!
//! Errors carry a code (`denied`, `notFound`, `tooLarge`, `binary`, `inUse`, …) and a plain
//! message, never a path.

use std::path::PathBuf;
use std::sync::Arc;

use monolith_core::workspace::{FsChangeBatch, FsErrorCode, RefusedRoot, RootInfo, RootKind};
use monolith_core::{Paths, Profile, ProjectId, RootId, SessionId, WorktreeId};
use monolith_workspace::{DenyRulesSpec, RootSpec, WatchId, Workspace};
use serde::Deserialize;
use tauri::State;
use tauri::ipc::Channel;

use crate::ipc::AppState;
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

pub mod archive;
pub mod drafts;
pub mod fs;
pub mod ops;
pub mod preview;
pub mod search;

/// What of an account's config folder in the data root is the user's own text.
const ACCOUNT_FILES: &[&str] = &["skills", "commands", "agents", "rules", "CLAUDE.md"];

/// The deny rules for this user and data root.
pub fn deny_spec(paths: &Paths, profiles: &[Profile]) -> DenyRulesSpec {
    let env_dir = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    let user_home = monolith_workspace::deny::user_home();
    let mut config_dirs: Vec<PathBuf> = user_home.iter().map(|h| h.join(".claude")).collect();
    config_dirs.extend(profiles.iter().filter_map(|p| p.home_dir.clone()));
    config_dirs.extend(profiles.iter().filter_map(|p| p.identity_pin.as_ref().map(|i| i.config_directory.clone())));
    // A config folder the user's own CLI uses outside Monolith.
    config_dirs.extend(env_dir("CLAUDE_CONFIG_DIR"));
    config_dirs.sort();
    config_dirs.dedup();
    let accounts = profiles.iter().filter(|p| p.id.is_valid()).map(|p| paths.profile_config_dir(&p.id));
    let texts = accounts.flat_map(|dir| ACCOUNT_FILES.iter().map(move |name| dir.join(name)));
    DenyRulesSpec {
        data_root: paths.root.clone(),
        data_root_allowed: std::iter::once(paths.worktrees()).chain(texts).collect(),
        // The vendor's own app folders: %APPDATA%\Anthropic on Windows, Application Support's on macOS.
        denied_trees: monolith_workspace::deny::vendor_trees(),
        config_dirs,
        user_home,
        names_anywhere: monolith_adapter_claude::profiles::CREDENTIAL_NAMES.iter().map(|n| (*n).to_string()).collect(),
        config_entry_protected: Arc::new(monolith_adapter_claude::profiles::is_protected_entry),
        // The machine's managed settings are read (policy.rs) and never written; on macOS also the
        // managed preferences an MDM profile installs.
        view_only_trees: managed_trees(),
    }
}

fn managed_trees() -> Vec<PathBuf> {
    let managed = PathBuf::from(monolith_adapter_claude::policy::MANAGED_DIR);
    #[cfg(target_os = "macos")]
    return vec![managed, PathBuf::from(monolith_adapter_claude::policy::MANAGED_PREFERENCES_DIR)];
    #[cfg(not(target_os = "macos"))]
    vec![managed]
}

/// The service for this run (rules from the stored profiles; refreshed by `ws_roots`).
pub fn create(paths: &Paths, profiles: &[Profile]) -> Arc<Workspace> {
    Arc::new(Workspace::new(&deny_spec(paths, profiles)))
}

/// An error code as a command error (no path in the message).
pub fn fs_error(code: FsErrorCode) -> CommandError {
    let (kind, message) = match code {
        FsErrorCode::Denied => (CommandErrorKind::Refused, "this file cannot be opened here"),
        FsErrorCode::NotFound => (CommandErrorKind::NotFound, "the file does not exist"),
        FsErrorCode::Conflict => (CommandErrorKind::Refused, "the file changed on disk"),
        FsErrorCode::TooLarge => (CommandErrorKind::Refused, "the file is too large for this view"),
        FsErrorCode::Binary => (CommandErrorKind::Refused, "the file is not text"),
        FsErrorCode::InUse => (CommandErrorKind::Refused, "another program holds the file"),
        FsErrorCode::ReadOnly => (CommandErrorKind::Refused, "the file is marked read-only"),
        FsErrorCode::Lossy => (CommandErrorKind::Refused, "the file's encoding cannot store this text"),
        FsErrorCode::Exists => (CommandErrorKind::Refused, "a file or folder of that name exists"),
        FsErrorCode::Damaged => (CommandErrorKind::Refused, "the file is damaged or not what its name says"),
        FsErrorCode::Encrypted => (CommandErrorKind::Refused, "the file needs a password"),
        FsErrorCode::Unsupported => (CommandErrorKind::Refused, "this variant of the format is not read here"),
        FsErrorCode::Invalid => (CommandErrorKind::InvalidValue, "invalid request"),
        FsErrorCode::Unavailable => (CommandErrorKind::Platform, "the file system call failed"),
        FsErrorCode::Outside => (CommandErrorKind::Refused, "the place is not in a writable folder of the project"),
        FsErrorCode::Full => (CommandErrorKind::Refused, "there is no more room for it"),
        FsErrorCode::Stopped => (CommandErrorKind::Refused, "stopped before it was done"),
    };
    CommandError::new(kind, Some(code.as_str()), message)
}

/// Whose roots: a chat's, a project's, or those a chat started in a worktree will have.
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum WsScope {
    Chat(SessionId),
    Project(ProjectId),
    Worktree(WorktreeId),
}

impl WsScope {
    pub(crate) fn key(&self) -> String {
        match self {
            WsScope::Chat(id) => format!("chat:{id}"),
            WsScope::Project(id) => format!("project:{id}"),
            WsScope::Worktree(id) => format!("worktree:{id}"),
        }
    }
}

/// Brings the deny rules up to date with the stored profiles.
pub(crate) fn refresh_rules(rt: &Runtime, ws: &Workspace, paths: &Paths) -> Result<(), CommandError> {
    ws.set_rules(&deny_spec(paths, &rt.store.list_profiles()?));
    Ok(())
}

/// The folders of a scope that may become roots, with the deny rules brought up to date.
fn root_specs(rt: &Runtime, ws: &Workspace, paths: &Paths, scope: &WsScope) -> Result<Vec<RootSpec>, CommandError> {
    refresh_rules(rt, ws, paths)?;
    let db = rt.db()?;
    let mut specs: Vec<(RootKind, PathBuf, bool)> = Vec::new();
    match scope {
        WsScope::Chat(id) => {
            let session = db.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no chat {id}")))?;
            let project = db
                .get_project(&session.project_id)?
                .ok_or_else(|| CommandError::not_found("the chat's project is gone"))?;
            let worktree = match &session.worktree_id {
                Some(w) => db.get_worktree(w)?.filter(|w| !w.is_removed()),
                None => None,
            };
            match &worktree {
                Some(w) => {
                    specs.push((RootKind::Worktree, w.path.clone(), false));
                    if w.chat_dir() != w.path {
                        specs.push((RootKind::ChatCwd, w.chat_dir(), false));
                    }
                }
                None if session.worktree_id.is_none() => specs.push((RootKind::Project, project.path.clone(), false)),
                // A removed worktree's chat: nothing of the worktree is left to show.
                None => {}
            }
            let options = crate::sessions::options::load_options(rt, id);
            let mut added = crate::project_settings::folders(&rt.store, &project.id);
            added.extend(options.add_dirs.unwrap_or_default());
            for dir in added {
                specs.push((RootKind::AddedDir, PathBuf::from(dir), false));
            }
            let attachments = paths.session_attachments(&session.profile_id, &session.id);
            if attachments.is_dir() {
                specs.push((RootKind::Attachments, attachments, true));
            }
        }
        WsScope::Project(id) => {
            let project = db.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))?;
            specs.push((RootKind::Project, project.path.clone(), false));
            for w in db.list_worktrees(Some(id), false)? {
                specs.push((RootKind::Worktree, w.path.clone(), false));
            }
        }
        WsScope::Worktree(id) => {
            let w = db.get_worktree(id)?.ok_or_else(|| CommandError::not_found(format!("no worktree {id}")))?;
            // A removed worktree: nothing of it is left to show.
            if !w.is_removed() {
                specs.push((RootKind::Worktree, w.path.clone(), false));
                if w.chat_dir() != w.path {
                    specs.push((RootKind::ChatCwd, w.chat_dir(), false));
                }
                for dir in crate::project_settings::folders(&rt.store, &w.project_id) {
                    specs.push((RootKind::AddedDir, PathBuf::from(dir), false));
                }
            }
        }
    }
    let key = scope.key();
    Ok(specs
        .into_iter()
        .map(|(kind, path, read_only)| RootSpec { kind, path, scope: key.clone(), read_only })
        .collect())
}

/// Registers the scope's roots (idempotent) and returns them. A folder that is gone or
/// refused is left out ([`refused_roots`] says why).
pub(crate) fn build_roots(
    rt: &Runtime,
    ws: &Workspace,
    paths: &Paths,
    scope: &WsScope,
) -> Result<Vec<RootInfo>, CommandError> {
    let mut out = Vec::new();
    for spec in root_specs(rt, ws, paths, scope)? {
        let kind = spec.kind;
        match ws.add_root(spec) {
            Ok(info) => out.push(info),
            Err(code) => tracing::info!(code = %code, kind = ?kind, "a workspace root was left out"),
        }
    }
    Ok(out)
}

/// The folders of the scope that `build_roots` leaves out, and why.
fn refused_roots(
    rt: &Runtime,
    ws: &Workspace,
    paths: &Paths,
    scope: &WsScope,
) -> Result<Vec<RefusedRoot>, CommandError> {
    let specs = root_specs(rt, ws, paths, scope)?;
    Ok(specs.iter().filter_map(|s| ws.refusal(s).map(|reason| RefusedRoot { kind: s.kind, reason })).collect())
}

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(CommandError::join)?
}

/// The roots of a chat or a project (registered on first use; ids and URL tokens last for
/// this run).
#[tauri::command]
#[specta::specta]
pub async fn ws_roots(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    scope: WsScope,
) -> Result<Vec<RootInfo>, CommandError> {
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    blocking(move || build_roots(&rt, &ws, &paths, &scope)).await
}

/// The folders of a chat or a project that are not among its roots, and why, so that the
/// views can say it instead of showing nothing.
#[tauri::command]
#[specta::specta]
pub async fn ws_refused_roots(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    scope: WsScope,
) -> Result<Vec<RefusedRoot>, CommandError> {
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    blocking(move || refused_roots(&rt, &ws, &paths, &scope)).await
}

/// Sends the root's change batches to `on_changes` (at most every 100 ms) until
/// `ws_unwatch` with the returned id.
#[tauri::command]
#[specta::specta]
pub async fn ws_watch(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    on_changes: Channel<FsChangeBatch>,
) -> Result<u64, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        let sink: monolith_workspace::Sink = Arc::new(move |batch| {
            let _ = on_changes.send(batch);
        });
        ws.watch(&root, sink).map(|w| w.0).map_err(fs_error)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn ws_unwatch(ws: State<'_, Arc<Workspace>>, watch: u64) -> Result<(), CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        ws.unwatch(WatchId(watch));
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn the_shell_rules_deny_the_credential_names_and_the_data_root() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        std::fs::create_dir_all(paths.worktrees().join("w")).unwrap();
        let proj = tmp.path().join("proj");
        std::fs::create_dir_all(&proj).unwrap();
        for n in [".credentials.json", ".claude.json", ".oauth_refresh.lock", ".config.json"] {
            std::fs::write(proj.join(n), "secret").unwrap();
        }
        std::fs::write(paths.root.join("x.db"), "secret").unwrap();
        let ws = create(&paths, &[]);
        let root =
            ws.add_root(RootSpec { kind: RootKind::Project, path: proj, scope: "s".into(), read_only: false }).unwrap();
        for n in [".credentials.json", ".claude.json", ".oauth_refresh.lock"] {
            assert_eq!(ws.read_text(&root.id, n, None).err(), Some(FsErrorCode::Denied), "{n}");
        }
        // Not a config folder and not the home root: an ordinary file.
        assert!(ws.read_text(&root.id, ".config.json", None).is_ok());
        let home = RootSpec { kind: RootKind::Project, path: paths.root.clone(), scope: "s".into(), read_only: false };
        assert_eq!(ws.add_root(home).err(), Some(FsErrorCode::Denied));
        let wt = RootSpec {
            kind: RootKind::Worktree,
            path: paths.worktrees().join("w"),
            scope: "s".into(),
            read_only: false,
        };
        assert!(ws.add_root(wt).is_ok());
    }

    #[test]
    fn a_project_folder_in_the_data_root_is_left_out_with_the_reason() {
        use monolith_core::Project;
        use monolith_core::workspace::RootRefusal;

        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let store = Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap());
        let rt = Runtime::for_tests(&paths, store);
        let ws = create(&paths, &[]);
        let scope_of = |id: &str, path: PathBuf| {
            let id = ProjectId::new(id);
            let project = Project { id: id.clone(), name: "p".into(), path, repo: None };
            rt.db().unwrap().upsert_project(&project).unwrap();
            WsScope::Project(id)
        };
        let inside = paths.root.join("scratch").join("proj");
        let outside = tmp.path().join("proj");
        for dir in [&inside, &outside] {
            std::fs::create_dir_all(dir).unwrap();
        }

        let refused = |scope: &WsScope| {
            let roots = build_roots(&rt, &ws, &paths, scope).unwrap();
            let refused = refused_roots(&rt, &ws, &paths, scope).unwrap();
            assert_eq!(roots.len() + refused.len(), 1, "each folder is a root or has a reason");
            refused.first().map(|r| (r.kind, r.reason))
        };
        assert_eq!(refused(&scope_of("in", inside)), Some((RootKind::Project, RootRefusal::DataRoot)));
        assert_eq!(refused(&scope_of("out", outside)), None);
        let gone = scope_of("gone", tmp.path().join("gone"));
        assert_eq!(refused(&gone), Some((RootKind::Project, RootRefusal::Unavailable)));
    }

    #[test]
    fn a_worktree_scope_is_its_folder_its_chat_folder_and_the_project_added_folders() {
        use monolith_core::{Project, Timestamp, Worktree};

        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let store = Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap());
        let rt = Runtime::for_tests(&paths, store);
        let ws = create(&paths, &[]);
        let checkout = tmp.path().join("repo");
        // Each worktree's folder is named after its id.
        let tree = |id: &str| paths.worktrees().join(id);
        let added = tmp.path().join("shared");
        for dir in
            [checkout.join("app"), tree("deep").join("app"), tree("top"), tree("gone").join("app"), added.clone()]
        {
            std::fs::create_dir_all(dir).unwrap();
        }
        let project = Project { id: ProjectId::new("p"), name: "app".into(), path: checkout.join("app"), repo: None };
        rt.db().unwrap().upsert_project(&project).unwrap();
        crate::project_settings::add_folder(&rt, &ws, &project.id, &added.to_string_lossy()).unwrap();
        let worktree = |id: &str, subdir: &str, removed: bool| Worktree {
            id: WorktreeId::new(id),
            project_id: project.id.clone(),
            path: tree(id),
            branch: format!("monolith/{id}"),
            base: "main".into(),
            base_commit: None,
            main_checkout: checkout.clone(),
            subdir: subdir.into(),
            ports: None,
            created_at: Timestamp(0),
            removed_at: removed.then_some(Timestamp(1)),
        };
        let kinds = |id: &str| -> Vec<(RootKind, PathBuf)> {
            let roots = build_roots(&rt, &ws, &paths, &WsScope::Worktree(WorktreeId::new(id))).unwrap();
            roots.into_iter().map(|r| (r.kind, PathBuf::from(r.path))).collect()
        };
        let db = rt.db().unwrap();
        db.upsert_worktree(&worktree("deep", "app", false)).unwrap();
        db.upsert_worktree(&worktree("top", "", false)).unwrap();
        db.upsert_worktree(&worktree("gone", "app", true)).unwrap();

        let deep = kinds("deep");
        assert_eq!(
            deep.iter().map(|(k, _)| *k).collect::<Vec<_>>(),
            [RootKind::Worktree, RootKind::ChatCwd, RootKind::AddedDir]
        );
        assert!(
            deep[1].1.ends_with(std::path::Path::new("deep").join("app")),
            "a project below the repository's top runs there in the worktree"
        );
        assert_eq!(kinds("top").iter().map(|(k, _)| *k).collect::<Vec<_>>(), [RootKind::Worktree, RootKind::AddedDir]);
        assert!(kinds("gone").is_empty(), "a removed worktree shows nothing");
        let unknown = build_roots(&rt, &ws, &paths, &WsScope::Worktree(WorktreeId::new("nope")));
        assert!(unknown.is_err());
    }

    #[test]
    fn the_spec_names_the_user_config_folder_and_the_vendor_appdata_folder() {
        let paths = Paths { root: PathBuf::from(r"C:\dh") };
        let spec = deny_spec(&paths, &[]);
        if let Some(home) = std::env::var_os("USERPROFILE") {
            assert!(spec.config_dirs.contains(&PathBuf::from(&home).join(".claude")));
            assert_eq!(spec.user_home.as_deref(), Some(std::path::Path::new(&home)));
        }
        if let Some(appdata) = std::env::var_os("APPDATA") {
            assert_eq!(spec.denied_trees, [PathBuf::from(appdata).join("Anthropic")]);
        }
        assert_eq!(spec.data_root_allowed, [paths.worktrees()]);
        assert!((spec.config_entry_protected)(std::path::Path::new("backups/x")));
        assert!(!(spec.config_entry_protected)(std::path::Path::new("skills/s/SKILL.md")));
    }

    #[test]
    fn error_messages_name_no_path() {
        for code in [
            FsErrorCode::Denied,
            FsErrorCode::NotFound,
            FsErrorCode::InUse,
            FsErrorCode::ReadOnly,
            FsErrorCode::Lossy,
            FsErrorCode::Exists,
            FsErrorCode::Unavailable,
        ] {
            let e = fs_error(code);
            assert_eq!(e.code.as_deref(), Some(code.as_str()));
            assert!(!e.message.contains('\\') && !e.message.contains('/'));
        }
    }
}
