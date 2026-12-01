//! Folders and native dialogs: the logs folder, the data folder, the licences of what ships with the
//! app, and the project folder picker.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use monolith_core::workspace::{RootInfo, RootKind};
use monolith_workspace::{RootSpec, Workspace};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager, State};

use super::{AppState, IpcError, join_error, platform_error};
use crate::platform;

/// The licences of what ships with the app (scripts/third-party.mjs; tauri.bundle.conf.json puts it
/// beside the app, and a release build without it fails).
const LICENSES: &str = "THIRD-PARTY.txt";

/// Opens Explorer on Monolith's logs folder (Settings > About).
#[tauri::command]
#[specta::specta]
pub async fn open_logs_folder(state: State<'_, AppState>) -> Result<(), IpcError> {
    let logs = state.paths.logs();
    tauri::async_runtime::spawn_blocking(move || {
        platform::open_folder(&logs).map_err(platform_error("cannot open the logs folder"))
    })
    .await
    .map_err(join_error)?
}

/// Opens Explorer on the folder of the chats and settings (Settings, About). Only the user looks
/// into it: nothing of it is listed or opened in the app.
#[tauri::command]
#[specta::specta]
pub async fn open_data_folder(state: State<'_, AppState>) -> Result<(), IpcError> {
    let root = state.paths.root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        platform::open_folder(&root).map_err(platform_error("cannot open the data folder"))
    })
    .await
    .map_err(join_error)?
}

/// The licences' file, when this build has it: beside the app, or in a development build where
/// scripts/third-party.mjs writes it.
pub(super) fn licenses<R: tauri::Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let beside = app.path().resolve(LICENSES, BaseDirectory::Resource).ok();
    let written =
        cfg!(debug_assertions).then(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("native").join(LICENSES));
    beside.into_iter().chain(written).find(|path| platform::is_plain_file(path))
}

/// Makes the licences' file a read-only root (a `pick` root: one file, read-only): the UI opens it
/// as a file tab.
#[tauri::command]
#[specta::specta]
pub async fn open_licenses(app: AppHandle, ws: State<'_, Arc<Workspace>>) -> Result<RootInfo, IpcError> {
    let ws = Arc::clone(&ws);
    tauri::async_runtime::spawn_blocking(move || {
        let path = licenses(&app).ok_or_else(|| IpcError::NotFound(format!("{LICENSES} is not there")))?;
        ws.add_root(RootSpec { kind: RootKind::Pick, path, scope: "pick".into(), read_only: true }).map_err(|code| {
            tracing::warn!(%code, "the licences cannot be opened");
            IpcError::Platform(code.as_str().to_string())
        })
    })
    .await
    .map_err(join_error)?
}

/// One native picker at a time (the folder picker, the export's save dialog): a second
/// request while one is open returns nothing.
static PICKER_OPEN: AtomicBool = AtomicBool::new(false);

pub(crate) struct PickerSlot;

impl PickerSlot {
    pub(crate) fn take() -> Option<PickerSlot> {
        (!PICKER_OPEN.swap(true, Ordering::AcqRel)).then_some(PickerSlot)
    }
}

impl Drop for PickerSlot {
    fn drop(&mut self) {
        PICKER_OPEN.store(false, Ordering::Release);
    }
}

/// Shows the native folder picker, modal to the calling window. Returns the chosen
/// folder, or null when the user cancels. Nothing is recorded until `project_add`.
#[tauri::command]
#[specta::specta]
pub async fn pick_folder(window: tauri::WebviewWindow) -> Result<Option<String>, IpcError> {
    let Some(slot) = PickerSlot::take() else { return Ok(None) };
    let owner = window_handle(&window);
    // The dialog runs its own modal message loop: on a blocking-pool thread, never on the
    // main thread or the async runtime's worker threads.
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let _slot = slot;
        platform::pick_folder(owner, "Choose a project folder")
    })
    .await
    .map_err(join_error)?
    .map_err(platform_error("the folder picker failed"))?;
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

/// The window's HWND as an integer (0 when unavailable), so it can cross threads.
#[cfg(windows)]
pub(crate) fn window_handle(window: &tauri::WebviewWindow) -> isize {
    window.hwnd().map(|h| h.0 as isize).unwrap_or(0)
}

/// The window's NSWindow pointer as an integer (platform/macos.rs takes it back), 0 for none.
#[cfg(target_os = "macos")]
pub(crate) fn window_handle(window: &tauri::WebviewWindow) -> isize {
    window.ns_window().map(|w| w as isize).unwrap_or(0)
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn window_handle(_window: &tauri::WebviewWindow) -> isize {
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_folder_picker_at_a_time() {
        let first = PickerSlot::take().expect("the first picker gets the slot");
        assert!(PickerSlot::take().is_none());
        drop(first);
        assert!(PickerSlot::take().is_some());
    }
}
