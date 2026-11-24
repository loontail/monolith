//! The workspace write commands (W3-14): the editor's save and the Files view's New, Rename
//! and move, Duplicate and Delete. Each takes a root id and relative paths and goes through
//! `dardanus-workspace`'s write path, which never follows a link, refuses protected and
//! view-only names in Rust, and checks the version a save was edited from. They run only
//! from the user's own action in the window: a save of the user's edits (Ctrl+S, autosave
//! of those edits, Keep mine) or a click in Files. Nothing here writes to a chat (C4).

use std::sync::Arc;

use dardanus_core::RootId;
use dardanus_core::workspace::{FileAccess, FileVersion, SaveEncoding};
use dardanus_workspace::Workspace;
use tauri::State;

use super::{blocking, fs_error};
use crate::runtime::CommandError;

/// Whether the editor may save the file: writable, read-only by its attribute (a save asks
/// first), in a read-only root, view-only (it changes what Claude runs), or reached through
/// a link (writes never pass links).
#[tauri::command]
#[specta::specta]
pub async fn fs_access(ws: State<'_, Arc<Workspace>>, root: RootId, path: String) -> Result<FileAccess, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.access(&root, &path).map_err(fs_error)).await
}

/// Saves `text` with the file's encoding and BOM, line breaks exactly as the text carries
/// them. `expected` is the version the text was edited from (null: the file must not exist);
/// another version on disk is `conflict` and nothing is written. `overwriteReadOnly` only
/// after the user agreed to overwrite a read-only file. Returns the version now on disk.
#[tauri::command]
#[specta::specta]
pub async fn fs_write_text(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    text: String,
    encoding: SaveEncoding,
    expected: Option<FileVersion>,
    overwrite_read_only: bool,
) -> Result<FileVersion, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        ws.write_text(&root, &path, &text, &encoding, expected.as_ref(), overwrite_read_only).map_err(fs_error)
    })
    .await
}

/// New File or New Folder (`exists` when the name is taken).
#[tauri::command]
#[specta::specta]
pub async fn fs_create(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    is_dir: bool,
) -> Result<(), CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.create(&root, &path, is_dir).map_err(fs_error)).await
}

/// Rename, or move inside the root (`exists` when the target is taken).
#[tauri::command]
#[specta::specta]
pub async fn fs_rename(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    from: String,
    to: String,
) -> Result<(), CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.rename(&root, &from, &to).map_err(fs_error)).await
}

/// Duplicate a file (`exists` when the target is taken).
#[tauri::command]
#[specta::specta]
pub async fn fs_copy(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    from: String,
    to: String,
) -> Result<(), CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.copy(&root, &from, &to).map_err(fs_error)).await
}

/// Moves files and folders to the Recycle Bin in one operation (Explorer's Undo brings them
/// back); refused on a volume without one. The UI confirms first.
#[tauri::command]
#[specta::specta]
pub async fn fs_trash(
    window: tauri::WebviewWindow,
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    paths: Vec<String>,
) -> Result<(), CommandError> {
    #[cfg(windows)]
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner = {
        let _ = &window;
        0
    };
    let ws = Arc::clone(&ws);
    blocking(move || ws.trash(&root, &paths, owner).map_err(fs_error)).await
}
