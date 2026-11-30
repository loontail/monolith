//! The archive commands: extracting entries into a project folder, adding files to an
//! archive, compressing files into a new one (with a password, for a zip or a 7z), changes inside
//! an archive (moves, renames, deletes, new folders), setting, changing or removing its password,
//! Stop and Undo. Each runs only from the user's own action in the window (a drop, a menu item, a
//! button) and through `monolith-workspace`, whose write path refuses protected and view-only
//! names, never follows a link, asks before it replaces (`Clash::Ask` brings the plan back) and
//! sends a replaced file to the Recycle Bin. Progress goes over the call's channel; its first event
//! names the operation for Stop. An encrypted archive's password (a 7z's, a zip's), typed in
//! Monolith's own dialog, is checked and kept in the core's memory until the archive's tab closes
//! (`archive_unlock`, `archive_lock`); a new one comes with the call that sets it. Nothing here
//! writes to a chat (hard constraint 4).

use std::path::Path;
use std::sync::Arc;

use monolith_core::RootId;
use monolith_core::archive::{ArchiveDone, ArchiveEdit, ArchiveEvent, ArchiveRun, Clash, CreateFormat, UndoDone};
use monolith_core::workspace::RootInfo;
use monolith_workspace::Workspace;
use monolith_workspace::archive::{AddRequest, ExtractRequest, Secret};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use super::{blocking, fs_error};
use crate::ipc::folders::{PickerSlot, window_handle};
use crate::runtime::{CommandError, CommandErrorKind};

type Ws<'a> = State<'a, Arc<Workspace>>;

/// Sends the channel's events; a closed channel (the window went) is no reason to stop.
fn sender(events: Channel<ArchiveEvent>) -> impl Fn(ArchiveEvent) + Sync {
    let events = std::sync::Mutex::new(events);
    move |e| {
        if let Ok(ch) = events.lock() {
            let _ = ch.send(e);
        }
    }
}

/// Runs an operation with its id and stop flag; the flag goes when it ends.
async fn run<T: Send + 'static>(
    ws: &Arc<Workspace>,
    events: Channel<ArchiveEvent>,
    f: impl FnOnce(
        &Workspace,
        u32,
        &std::sync::atomic::AtomicBool,
        &(dyn Fn(ArchiveEvent) + Sync),
    ) -> Result<T, CommandError>
    + Send
    + 'static,
) -> Result<T, CommandError> {
    let ws = Arc::clone(ws);
    blocking(move || {
        let (op, stop) = ws.begin_archive_op();
        let on = sender(events);
        on(ArchiveEvent::Started { op });
        let out = f(&ws, op, &stop, &on);
        ws.end_archive_op(op);
        out
    })
    .await
}

/// What to extract, and where.
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExtractSpec {
    /// The archive: a file of `root`.
    pub root: RootId,
    pub path: String,
    /// Entries by their place in the listing; none: all.
    pub entries: Vec<u32>,
    /// The archive folder they are taken from: that part of their names is left off.
    pub strip: String,
    /// The root (of the same project) and the folder they go into.
    pub to: RootId,
    pub into: String,
    /// `into`'s last folder gets the next free name (Extract all).
    pub fresh: bool,
    pub clash: Clash,
    /// Entries that unpack to far more than they take up are written too.
    pub large: bool,
    /// Files of `to` open in the window with unsaved edits: never replaced.
    pub keep: Vec<String>,
}

/// Extracts entries of an archive into a folder of the project. With `clash` = `ask`, a taken
/// file name or an entry that unpacks to far more than it takes up (`large` unset) brings the
/// plan back and nothing is written; with `replace` the files there go to the Recycle Bin.
/// Folders merge. An encrypted 7z's entries need its password first (`encrypted`).
#[tauri::command]
#[specta::specta]
pub async fn archive_extract(
    ws: Ws<'_>,
    spec: ExtractSpec,
    events: Channel<ArchiveEvent>,
) -> Result<ArchiveRun, CommandError> {
    run(&ws, events, move |ws, op, stop, on| {
        let req = ExtractRequest {
            archive: &spec.path,
            entries: &spec.entries,
            strip: &spec.strip,
            to: &spec.to,
            into: &spec.into,
            fresh: spec.fresh,
            clash: spec.clash,
            large: spec.large,
            keep: &spec.keep,
        };
        ws.archive_extract(&spec.root, &req, op, stop, on).map_err(fs_error)
    })
    .await
}

/// Adds files and folders of root `from` to the archive `path` (a zip, a tar or a 7z; a compressed
/// tar is written again whole), into its folder `into`. With `clash` = `ask`, a name the archive
/// holds brings the plan back (with the archive's size when it is written again whole).
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn archive_add(
    ws: Ws<'_>,
    root: RootId,
    path: String,
    from: RootId,
    sources: Vec<String>,
    into: String,
    clash: Clash,
    events: Channel<ArchiveEvent>,
) -> Result<ArchiveRun, CommandError> {
    run(&ws, events, move |ws, op, stop, on| {
        let req = AddRequest { archive: &path, from: &from, sources: &sources, into: &into, clash };
        ws.archive_add(&root, &req, op, stop, on).map_err(fs_error)
    })
    .await
}

/// A password the user typed (twice) in Monolith's own dialog for a new archive: its files are
/// encrypted with it (AES-256), a 7z's names too with `names`. It goes into the core's memory for
/// the call only, never written or logged.
#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NewLock {
    pub password: String,
    pub names: bool,
}

impl std::fmt::Debug for NewLock {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NewLock").field("names", &self.names).finish_non_exhaustive()
    }
}

/// Compresses files and folders of one folder into a new archive beside them (the next free
/// name). It takes them as they are on disk, ignored files, `.git` and generated folders too;
/// protected files and links stay out. With `lock` (a zip or a 7z; a tar takes none:
/// `unsupported`) its files are encrypted with the password the user typed.
#[tauri::command]
#[specta::specta]
pub async fn archive_create(
    ws: Ws<'_>,
    root: RootId,
    paths: Vec<String>,
    format: CreateFormat,
    lock: Option<NewLock>,
    events: Channel<ArchiveEvent>,
) -> Result<ArchiveDone, CommandError> {
    let lock = lock.map(|l| (Secret::new(l.password), l.names));
    run(&ws, events, move |ws, op, stop, on| {
        let lock = lock.as_ref().map(|(s, names)| (s, *names));
        ws.archive_create(&root, &paths, format, lock, op, stop, on).map_err(fs_error)
    })
    .await
}

/// Sets, changes or removes the password of the zip or 7z `path` (null: removed), typed twice in
/// Monolith's own dialog: the archive is written again with every entry packed again under it
/// (the password kept for it opens the old entries; `encrypted` when none is). The new password is
/// kept in the core's memory for the archive until its tab closes, never written or logged.
#[tauri::command]
#[specta::specta]
pub async fn archive_password(
    ws: Ws<'_>,
    root: RootId,
    path: String,
    password: Option<String>,
    names: bool,
    events: Channel<ArchiveEvent>,
) -> Result<ArchiveDone, CommandError> {
    let password = password.map(Secret::new);
    run(&ws, events, move |ws, op, stop, on| {
        ws.archive_password(&root, &path, password, names, op, stop, on).map_err(fs_error)
    })
    .await
}

/// Changes inside the archive `path`, the user's own (a drag in its tree, Rename, Delete, New
/// Folder), written in one rewrite. With `clash` = `ask`, a move onto files of the same name brings
/// the plan back (with the archive's size when it is written again whole) and nothing is written;
/// with `replace` those files leave the archive. Folders merge.
#[tauri::command]
#[specta::specta]
pub async fn archive_edit(
    ws: Ws<'_>,
    root: RootId,
    path: String,
    edits: Vec<ArchiveEdit>,
    clash: Clash,
    events: Channel<ArchiveEvent>,
) -> Result<ArchiveRun, CommandError> {
    run(&ws, events, move |ws, op, stop, on| {
        ws.archive_edit(&root, &path, &edits, clash, op, stop, on).map_err(fs_error)
    })
    .await
}

/// The password the user typed in Monolith's own dialog for an encrypted archive (a 7z's AES, a
/// zip's ZipCrypto or WinZip AES):
/// checked against the archive, and when right kept in memory for it until `archive_lock` (its
/// tab closed). Never written, never logged. False for a wrong one; `unsupported` for an archive
/// whose passwords are not read here.
#[tauri::command]
#[specta::specta]
pub async fn archive_unlock(ws: Ws<'_>, root: RootId, path: String, password: String) -> Result<bool, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.archive_unlock(&root, &path, password).map_err(fs_error)).await
}

/// Forgets an archive's password (its tab closed).
#[tauri::command]
#[specta::specta]
pub async fn archive_lock(ws: Ws<'_>, root: RootId, path: String) -> Result<(), CommandError> {
    ws.archive_lock(&root, &path);
    Ok(())
}

/// Stops a running operation (the user's Stop); what it wrote is removed.
#[tauri::command]
#[specta::specta]
pub async fn archive_stop(ws: Ws<'_>, op: u32) -> Result<(), CommandError> {
    ws.stop_archive_op(op);
    Ok(())
}

/// Takes an operation back: what it created goes to the Recycle Bin, what it replaced is
/// written back where it is still what the operation left.
#[tauri::command]
#[specta::specta]
pub async fn archive_undo(window: tauri::WebviewWindow, ws: Ws<'_>, op: u32) -> Result<UndoDone, CommandError> {
    let owner = window_handle(&window);
    let ws = Arc::clone(&ws);
    blocking(move || ws.archive_undo(op, owner).map_err(fs_error)).await
}

/// A folder of the project, as a root and a path in it.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FolderPlace {
    pub root: RootInfo,
    pub path: String,
}

/// Extract to…: the system's folder dialog, modal to the window; the folder must lie in a
/// writable folder of the project `near` belongs to (`outside` otherwise). Null when the user
/// cancels.
#[tauri::command]
#[specta::specta]
pub async fn archive_pick_folder(
    window: tauri::WebviewWindow,
    ws: Ws<'_>,
    near: RootId,
) -> Result<Option<FolderPlace>, CommandError> {
    let Some(slot) = PickerSlot::take() else { return Ok(None) };
    let owner = window_handle(&window);
    let ws = Arc::clone(&ws);
    // The dialog runs its own modal message loop: on a blocking-pool thread.
    blocking(move || {
        let picked = crate::platform::pick_folder(owner, "Extract to");
        drop(slot);
        let picked = picked.map_err(|e| {
            if e.kind() == std::io::ErrorKind::Unsupported {
                return CommandError::new(CommandErrorKind::Platform, Some("unsupported"), "not on this system yet");
            }
            tracing::warn!(error = %e, "the folder dialog failed");
            CommandError::new(CommandErrorKind::Platform, None, "the folder dialog failed")
        })?;
        let Some(place) = picked else { return Ok(None) };
        let (root, path) = ws.place_of(&near, Path::new(&place)).map_err(fs_error)?;
        Ok(Some(FolderPlace { root, path }))
    })
    .await
}
