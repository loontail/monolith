//! The workspace write commands: the editor's save, the save of an unsaved new file
//! (the system's save dialog, then a place in the project), and the Files view's New, Rename
//! and move, Duplicate and Delete. Each goes through `monolith-workspace`'s write path, which
//! never follows a link, refuses protected and managed names and writes a guarded one only
//! for the user's own save, and checks the version a save was edited from. They run only
//! from the user's own action in the window: a save of the user's edits (Ctrl+S, autosave
//! of those edits, Keep mine) or a click in Files. Nothing here writes to a chat (hard constraint 4).

use std::path::Path;
use std::sync::Arc;

use monolith_core::workspace::{FileAccess, FileVersion, SaveEncoding, SavedAs};
use monolith_core::{ProjectId, RootId};
use monolith_workspace::Workspace;
use tauri::State;

use super::{WsScope, blocking, build_roots, fs_error};
use crate::external;
use crate::ipc::AppState;
use crate::ipc::folders::window_handle;
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// Whether the editor may save the file: writable, read-only by its attribute (a save asks
/// first), in a read-only root, guarded (agents read it as they start: only the user's own
/// save), managed (never), or reached through a link (writes never pass links).
#[tauri::command]
#[specta::specta]
pub async fn fs_access(ws: State<'_, Arc<Workspace>>, root: RootId, path: String) -> Result<FileAccess, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.access(&root, &path).map_err(fs_error)).await
}

/// Saves `text` with the file's encoding and BOM, line breaks exactly as the text carries
/// them. `expected` is the version the text was edited from (null: the file must not exist);
/// another version on disk is `conflict` and nothing is written. `overwriteReadOnly` only
/// after the user agreed to overwrite a read-only file; `guardedOk` only for the user's own
/// save (Ctrl+S, a Save they clicked), never autosave, replace or a language server: a
/// guarded file is `denied` without it. Returns the version now on disk.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn fs_write_text(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    path: String,
    text: String,
    encoding: SaveEncoding,
    expected: Option<FileVersion>,
    overwrite_read_only: bool,
    guarded_ok: bool,
) -> Result<FileVersion, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        ws.save_text(&root, &path, &text, &encoding, expected.as_ref(), overwrite_read_only, guarded_ok)
            .map_err(fs_error)
    })
    .await
}

/// Saves an unsaved new file: the system's save dialog, modal to the
/// window, opens in `root`'s folder (a root of `project`) with `name` suggested and asks
/// before it replaces a file. The place must lie in a writable folder of the project
/// (`outside` otherwise; nothing is written and the text stays in its tab); then the normal
/// write path. Null when the user cancels. Only the user's Ctrl+S or Save starts it.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn ws_save_as(
    window: tauri::WebviewWindow,
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    project: ProjectId,
    root: RootId,
    name: String,
    text: String,
    encoding: SaveEncoding,
) -> Result<Option<SavedAs>, CommandError> {
    let owner = window_handle(&window);
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    blocking(move || {
        let scope = WsScope::Project(project);
        let roots = build_roots(&rt, &ws, &paths, &scope)?;
        let start = roots
            .iter()
            .find(|r| r.id == root)
            .ok_or_else(|| CommandError::new(CommandErrorKind::InvalidValue, None, "the root is not the project's"))?;
        let picked = external::platform::save_file(owner, Path::new(&start.path), suggested(&name)).map_err(|e| {
            if e.kind() == std::io::ErrorKind::Unsupported {
                return CommandError::new(CommandErrorKind::Platform, Some("unsupported"), "not on this system yet");
            }
            tracing::warn!(error = %e, "the save dialog failed");
            CommandError::new(CommandErrorKind::Platform, None, "the save dialog failed")
        })?;
        let Some(place) = picked else { return Ok(None) };
        let (root, path, version) = ws.save_as(&scope.key(), &place, &text, &encoding).map_err(fs_error)?;
        Ok(Some(SavedAs { root, path, version }))
    })
    .await
}

/// The name the save dialog suggests: the one the tab was given, without folders or
/// characters a file name cannot have; empty when nothing is left.
fn suggested(name: &str) -> &str {
    let last = name.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if last.is_empty() || last.chars().any(|c| c.is_control() || r#"<>:"|?*"#.contains(c)) || last.len() > 255 {
        ""
    } else {
        last
    }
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

/// After a drop in the Files tree merged folders: removes those of `folders` it emptied, deepest
/// first, each one of the dropped `moved` paths or below one, never a root or a link, and only
/// while empty (one that holds anything stays). Not to the Recycle Bin: an empty folder holds
/// nothing to bring back. How many went.
#[tauri::command]
#[specta::specta]
pub async fn fs_remove_emptied(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    moved: Vec<String>,
    folders: Vec<String>,
) -> Result<u32, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.remove_emptied(&root, &moved, &folders).map_err(fs_error)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_suggested_name_is_a_plain_file_name() {
        assert_eq!(suggested("notes.md"), "notes.md");
        assert_eq!(suggested("  src/lib/new.ts "), "new.ts");
        assert_eq!(suggested(r"C:\Users\x\evil.txt"), "evil.txt");
        for none in ["", "   ", "a/", "what?.txt", "a\u{7}b", "<x>"] {
            assert_eq!(suggested(none), "", "{none:?}");
        }
        assert_eq!(suggested(&"x".repeat(256)), "");
    }
}
