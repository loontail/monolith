//! The workspace read commands (W3-06a): listings, stat, path resolution, text, byte
//! ranges, line indexes, table pages, capability URLs and `open_external`. Each takes a
//! root id and a relative path, and every one goes through `monolith-workspace`'s guard.

use std::sync::Arc;

use monolith_core::RootId;
use monolith_core::workspace::{
    FsErrorCode, FsListing, FsStat, LineIndexInfo, RootPath, TablePage, TextFile, TextLines,
};
use monolith_workspace::{FS_ORIGIN, Workspace};
use serde::Serialize;
use tauri::State;
use tauri::ipc::{InvokeResponseBody, IpcResponse};

use super::{WsScope, blocking, build_roots, fs_error};
use crate::external::{self, ExternalApp, ExternalTarget};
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

/// The editor's header of `fs_open_text` (W3-14): what `fs_read_text` returns besides the
/// text, plus whether a save may write the file.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenTextHeader {
    meta: monolith_core::workspace::TextMeta,
    version: monolith_core::workspace::FileVersion,
    access: monolith_core::workspace::FileAccess,
}

/// A text file for the editor (W3-14) in one raw body: a little-endian `u32` length, that
/// many bytes of JSON (`{ meta, version, access }`), then the text as UTF-8. The text never
/// goes through JSON, so a 5 MB file opens as fast in a debug build as in a release (the
/// JSON path costs about 30 ms per MB there). `max_bytes` refuses larger files with
/// `tooLarge` before reading them.
#[tauri::command]
#[specta::specta]
pub async fn fs_open_text(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    encoding: Option<String>,
    max_bytes: Option<u64>,
) -> Result<FsBytes, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        if let Some(max) = max_bytes {
            let stat = ws.stat(&root, std::slice::from_ref(&path)).map_err(fs_error)?;
            match stat.into_iter().next() {
                Some(Ok(s)) if s.is_dir => return Err(fs_error(FsErrorCode::Invalid)),
                Some(Ok(s)) if s.size > max => return Err(fs_error(FsErrorCode::TooLarge)),
                Some(Ok(_)) => {}
                Some(Err(code)) => return Err(fs_error(code)),
                None => return Err(fs_error(FsErrorCode::Invalid)),
            }
        }
        let file = ws.read_text(&root, &path, encoding.as_deref()).map_err(fs_error)?;
        // A file the write path would refuse opens read-only (the core refuses the write anyway).
        let access = ws.access(&root, &path).unwrap_or(monolith_core::workspace::FileAccess::ReadOnlyRoot);
        let header = serde_json::to_vec(&OpenTextHeader { meta: file.meta, version: file.version, access })
            .map_err(|_| fs_error(FsErrorCode::Unavailable))?;
        let len = u32::try_from(header.len()).map_err(|_| fs_error(FsErrorCode::Unavailable))?;
        let mut body = Vec::with_capacity(4 + header.len() + file.text.len());
        body.extend_from_slice(&len.to_le_bytes());
        body.extend_from_slice(&header);
        body.extend_from_slice(file.text.as_bytes());
        Ok(FsBytes(body))
    })
    .await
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

/// A capability URL for one file (`http://monolith-fs.localhost/c/<token>`), for a viewer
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
        external::open(target, &final_path, is_dir, line, column).map_err(|e| {
            if matches!(e, external::ExternalError::System(_)) {
                tracing::warn!(target = ?target, "opening a file elsewhere failed");
            }
            external_error(e)
        })
    })
    .await
}

fn external_error(e: external::ExternalError) -> CommandError {
    use external::ExternalError as E;
    let refused = |code| CommandError::refused(code, e.to_string());
    match e {
        E::Executable => refused("executable"),
        E::NotInstalled => refused("notInstalled"),
        E::Folder => refused("folder"),
        E::NotCad => refused("notCad"),
        E::Unsupported | E::System(_) => CommandError::new(CommandErrorKind::Platform, None, e.to_string()),
    }
}

/// The editors `open_external` can hand a file to: those this computer has, known for the run.
#[tauri::command]
#[specta::specta]
pub async fn external_apps() -> Result<Vec<ExternalApp>, CommandError> {
    blocking(|| external::apps().map_err(external_error)).await
}

/// Names asked about at once, at most: a file's popover and its strip ask for one.
const MAX_DEFAULT_APP_NAMES: usize = 64;

/// Whether `open_external` hands each of `names` to its default app: never programs and scripts,
/// by the rule it refuses them with (`executable`), so the UI offers only what can work. By the
/// names alone: nothing is read or opened.
#[tauri::command]
#[specta::specta]
pub async fn default_app_allowed(names: Vec<String>) -> Result<Vec<bool>, CommandError> {
    blocking(move || default_app_answers(&names)).await
}

fn default_app_answers(names: &[String]) -> Result<Vec<bool>, CommandError> {
    if names.len() > MAX_DEFAULT_APP_NAMES {
        return Err(CommandError::invalid("too many names"));
    }
    Ok(names.iter().map(|name| external::default_app_allowed(name)).collect())
}

/// The user's own FreeCAD (W5-04): whether STEP, IGES and BREP files can be opened in it.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CadStatus {
    pub installed: bool,
    /// From its folder's name (`1.0`).
    pub version: Option<String>,
}

/// Looks for an installed FreeCAD in the standard folders, read-only; nothing starts.
#[tauri::command]
#[specta::specta]
pub async fn cad_status() -> Result<CadStatus, CommandError> {
    blocking(move || {
        let found = external::freecad::detect()
            .map_err(|e| CommandError::new(CommandErrorKind::Platform, None, e.to_string()))?;
        Ok(CadStatus { installed: found.is_some(), version: found.and_then(|f| f.version) })
    })
    .await
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn the_default_app_is_offered_by_the_rule_that_refuses_it() {
        let names = ["report.pdf", "main.py", "build.sh", "bundle.mjs", "README", "tool.EXE"].map(String::from);
        let answers = default_app_answers(&names).unwrap();
        for (name, allowed) in names.iter().zip(&answers) {
            assert_eq!(*allowed, external::default_app_allowed(name), "{name}");
        }
        assert_eq!(answers[1..4], [false, false, false], "scripts never go to their default app");
        assert!(!answers[5]);
        let many: Vec<String> = std::iter::repeat_n(String::from("a.txt"), MAX_DEFAULT_APP_NAMES + 1).collect();
        assert!(default_app_answers(&many).is_err());
    }
}
