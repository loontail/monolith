//! Folders and native dialogs: the logs folder and the project folder picker.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::State;

use super::{AppState, IpcError, join_error, platform_error};
use crate::platform;

/// Opens Explorer on Dardanus's logs folder (Settings > About).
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

#[cfg(not(windows))]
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
