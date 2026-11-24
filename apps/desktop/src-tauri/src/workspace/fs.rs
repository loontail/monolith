//! The workspace read commands (W3-06a): listings, stat, path resolution, text, byte
//! ranges, line indexes, table pages, capability URLs and `open_external`. Each takes a
//! root id and a relative path, and every one goes through `dardanus-workspace`'s guard.

use std::sync::Arc;

use dardanus_core::RootId;
use dardanus_core::workspace::{
    FsErrorCode, FsListing, FsStat, LineIndexInfo, RootPath, TablePage, TextFile, TextLines,
};
use dardanus_workspace::{FS_ORIGIN, Workspace};
use serde::Serialize;
use tauri::State;
use tauri::ipc::{InvokeResponseBody, IpcResponse};

use super::{WsScope, blocking, build_roots, fs_error};
use crate::external::{self, ExternalTarget};
use crate::ipc::AppState;
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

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
