//! The workspace commands (roadmap W3-06a; ide §9): roots built here from the store, never
//! from a path the webview names, and every read through `dardanus-workspace`'s guard.
//!
//! - **Roots.** `ws_roots({kind:"chat", id})` gives the chat's project root (or, for a
//!   worktree chat, its worktree and, when the chat runs deeper, its cwd), its `--add-dir`
//!   folders and its attachments (read-only); `{kind:"project", id}` the project and its
//!   live worktrees. `ws_pick_file` adds one file the user chose in the open dialog.
//! - **The deny rules** come from here: the data root (worktrees aside), `%APPDATA%\Anthropic`,
//!   `%USERPROFILE%\.claude` and every profile's config folder (with the adapter's skip
//!   list), the home root's `.config.json`, and the adapter's credential names anywhere.
//! - **Reads** (`fs_*`) take a root id and a relative path; the protocol (`fsproto.rs`)
//!   serves the same files by URL.
//! - **`open_external`** hands a file to an editor, Explorer or the default app, only on
//!   the user's click (`external.rs`).
//!
//! Errors carry a code (`denied`, `notFound`, `tooLarge`, `binary`, `inUse`, …) and a plain
//! message, never a path.

use std::path::PathBuf;
use std::sync::Arc;

use dardanus_core::workspace::{
    FsChangeBatch, FsErrorCode, FsListing, FsStat, LineIndexInfo, RootInfo, RootKind, RootPath, TablePage, TextFile,
    TextLines,
};
use dardanus_core::{Paths, Profile, ProjectId, RootId, SessionId};
use dardanus_workspace::{DenyRulesSpec, FS_ORIGIN, RootSpec, WatchId, Workspace};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::{Channel, InvokeResponseBody, IpcResponse};

use crate::external::{self, ExternalTarget};
use crate::ipc::AppState;
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// The deny rules for this user and data root.
pub fn deny_spec(paths: &Paths, profiles: &[Profile]) -> DenyRulesSpec {
    let env_dir = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    let user_home = env_dir("USERPROFILE");
    let mut config_dirs: Vec<PathBuf> = user_home.iter().map(|h| h.join(".claude")).collect();
    config_dirs.extend(profiles.iter().filter_map(|p| p.home_dir.clone()));
    config_dirs.extend(profiles.iter().filter_map(|p| p.identity_pin.as_ref().map(|i| i.config_directory.clone())));
    // A config folder the user's own CLI uses outside Dardanus.
    config_dirs.extend(env_dir("CLAUDE_CONFIG_DIR"));
    config_dirs.sort();
    config_dirs.dedup();
    DenyRulesSpec {
        data_root: paths.root.clone(),
        data_root_allowed: vec![paths.worktrees()],
        denied_trees: env_dir("APPDATA").map(|a| a.join("Anthropic")).into_iter().collect(),
        config_dirs,
        user_home,
        names_anywhere: dardanus_adapter_claude::profiles::CREDENTIAL_NAMES.iter().map(|n| (*n).to_string()).collect(),
        config_entry_protected: Arc::new(dardanus_adapter_claude::profiles::is_protected_entry),
    }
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
        FsErrorCode::Invalid => (CommandErrorKind::InvalidValue, "invalid request"),
        FsErrorCode::Unavailable => (CommandErrorKind::Platform, "the file system call failed"),
    };
    CommandError::new(kind, Some(code.as_str()), message)
}

/// Whose roots: a chat's or a project's.
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum WsScope {
    Chat(SessionId),
    Project(ProjectId),
}

impl WsScope {
    fn key(&self) -> String {
        match self {
            WsScope::Chat(id) => format!("chat:{id}"),
            WsScope::Project(id) => format!("project:{id}"),
        }
    }
}

/// Registers the scope's roots (idempotent) and returns them. A folder that is gone or
/// refused is left out.
fn build_roots(rt: &Runtime, ws: &Workspace, paths: &Paths, scope: &WsScope) -> Result<Vec<RootInfo>, CommandError> {
    let db = rt.db()?;
    ws.set_rules(&deny_spec(paths, &db.list_profiles()?));
    let key = scope.key();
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
            for dir in options.add_dirs.unwrap_or_default() {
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
    }
    let mut out = Vec::new();
    for (kind, path, read_only) in specs {
        match ws.add_root(RootSpec { kind, path, scope: key.clone(), read_only }) {
            Ok(info) => out.push(info),
            Err(code) => tracing::info!(code = %code, kind = ?kind, "a workspace root was left out"),
        }
    }
    Ok(out)
}

async fn blocking<T: Send + 'static>(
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

/// Shows the open dialog for one file and makes it a read-only root; null when the user
/// cancels.
#[tauri::command]
#[specta::specta]
pub async fn ws_pick_file(
    window: tauri::WebviewWindow,
    ws: State<'_, Arc<Workspace>>,
) -> Result<Option<RootInfo>, CommandError> {
    #[cfg(windows)]
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner = {
        let _ = &window;
        0
    };
    let ws = Arc::clone(&ws);
    blocking(move || {
        let picked = external::platform::pick_file(owner, "Open a file read-only").map_err(|e| {
            tracing::warn!(error = %e, "the file picker failed");
            CommandError::new(CommandErrorKind::Platform, None, "the file picker failed")
        })?;
        match picked {
            None => Ok(None),
            Some(path) => ws
                .add_root(RootSpec { kind: RootKind::Pick, path, scope: "pick".into(), read_only: true })
                .map(Some)
                .map_err(fs_error),
        }
    })
    .await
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
        let sink: dardanus_workspace::Sink = Arc::new(move |batch| {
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

/// One level of a folder: protected entries left out, links badged, `.gitignore` matches
/// marked.
#[tauri::command]
#[specta::specta]
pub async fn fs_list(ws: State<'_, Arc<Workspace>>, root: RootId, path: String) -> Result<FsListing, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.list(&root, &path).map_err(fs_error)).await
}

/// One `fs_stat` answer.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FsStatItem {
    pub stat: Option<FsStat>,
    pub error: Option<FsErrorCode>,
}

/// Stats up to 512 paths of one root.
#[tauri::command]
#[specta::specta]
pub async fn fs_stat(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    paths: Vec<String>,
) -> Result<Vec<FsStatItem>, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        let list = ws.stat(&root, &paths).map_err(fs_error)?;
        Ok(list
            .into_iter()
            .map(|r| match r {
                Ok(stat) => FsStatItem { stat: Some(stat), error: None },
                Err(code) => FsStatItem { stat: None, error: Some(code) },
            })
            .collect())
    })
    .await
}

/// Maps up to 512 paths from tool output (absolute, or relative to the chat's folder) into
/// the scope's roots; null for paths outside them, UNC paths included (never opened).
#[tauri::command]
#[specta::specta]
pub async fn fs_resolve(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    scope: WsScope,
    paths: Vec<String>,
) -> Result<Vec<Option<RootPath>>, CommandError> {
    let (rt, ws, data) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    blocking(move || {
        build_roots(&rt, &ws, &data, &scope)?;
        ws.resolve_paths(&scope.key(), &paths).map_err(fs_error)
    })
    .await
}

/// A text file (up to 64 MiB), decoded; `encoding` (a WHATWG label) forces one.
#[tauri::command]
#[specta::specta]
pub async fn fs_read_text(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    encoding: Option<String>,
) -> Result<TextFile, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.read_text(&root, &path, encoding.as_deref()).map_err(fs_error)).await
}

/// Raw bytes for the UI (`ArrayBuffer`): the IPC body, not JSON.
pub struct FsBytes(pub Vec<u8>);

impl IpcResponse for FsBytes {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

impl specta::Type for FsBytes {
    fn definition(_: &mut specta::Types) -> specta::datatype::DataType {
        specta::datatype::DataType::Reference(specta_typescript::define("ArrayBuffer"))
    }
}

/// Up to 4 MiB from `offset` (fewer at the end of the file), raw.
#[tauri::command]
#[specta::specta]
pub async fn fs_read_range(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    offset: u64,
    len: u64,
) -> Result<FsBytes, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.read_range(&root, &path, offset, len).map(FsBytes).map_err(fs_error)).await
}

/// Indexes a large text's lines (a 1 GB log in well under a second).
#[tauri::command]
#[specta::specta]
pub async fn fs_line_index(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
) -> Result<LineIndexInfo, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.line_index(&root, &path).map_err(fs_error)).await
}

/// Up to 10 000 lines from line `start` (0-based) of an indexed text.
#[tauri::command]
#[specta::specta]
pub async fn fs_read_lines(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    start: u64,
    count: u64,
) -> Result<TextLines, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.read_lines(&root, &path, start, count).map_err(fs_error)).await
}

/// Up to 1000 rows of a CSV or TSV file from data row `start`.
#[tauri::command]
#[specta::specta]
pub async fn fs_table_page(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    start: u64,
    count: u64,
) -> Result<TablePage, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.table_page(&root, &path, start, count).map_err(fs_error)).await
}

/// A capability URL for one file (`http://dardanus-fs.localhost/c/<token>`), for a viewer
/// frame; it ends with `fs_capability_revoke` (the tab closes) or the app run.
#[tauri::command]
#[specta::specta]
pub async fn fs_capability_url(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
) -> Result<String, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.capability(&root, &path).map(|t| format!("{FS_ORIGIN}/c/{t}")).map_err(fs_error)).await
}

#[tauri::command]
#[specta::specta]
pub async fn fs_capability_revoke(ws: State<'_, Arc<Workspace>>, url: String) -> Result<(), CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        let token = url.rsplit('/').next().unwrap_or("");
        ws.revoke_capability(token);
        Ok(())
    })
    .await
}

/// Opens a file or folder of a root in VS Code, Cursor or Zed (at `line` and `column`), in
/// Explorer (selected), or with its default app (executables and scripts refused with
/// `executable`: offer Explorer). Called only from the user's click.
#[tauri::command]
#[specta::specta]
pub async fn open_external(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    target: ExternalTarget,
    line: Option<u32>,
    column: Option<u32>,
) -> Result<(), CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        let (final_path, is_dir) = ws.external_target(&root, &path).map_err(fs_error)?;
        external::open(target, &final_path, is_dir, line, column).map_err(|e| match e {
            external::ExternalError::Executable => CommandError::refused("executable", e.to_string()),
            external::ExternalError::NotInstalled => CommandError::refused("notInstalled", e.to_string()),
            external::ExternalError::Folder => CommandError::refused("folder", e.to_string()),
            external::ExternalError::System(detail) => {
                tracing::warn!(target = ?target, "opening a file elsewhere failed");
                CommandError::new(CommandErrorKind::Platform, None, format!("the system refused: {detail}"))
            }
        })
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
        for code in [FsErrorCode::Denied, FsErrorCode::NotFound, FsErrorCode::InUse, FsErrorCode::Unavailable] {
            let e = fs_error(code);
            assert_eq!(e.code.as_deref(), Some(code.as_str()));
            assert!(!e.message.contains('\\') && !e.message.contains('/'));
        }
    }
}
