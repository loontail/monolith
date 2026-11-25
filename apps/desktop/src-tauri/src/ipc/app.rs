//! The app shell's own commands: app facts, whitelisted settings, the stored lists and
//! external links.

use std::sync::Arc;

use monolith_core::Profile;
use monolith_store::SessionFilter;
use serde_json::Value;
use tauri::{AppHandle, State};

use super::{AppInfo, AppState, BuildInfo, IpcError, SessionListItem, StorageMode, join_error};
use crate::settings::SettingKey;
use crate::store::StoreMode;
use crate::{links, platform};

pub fn app_info_for(state: &AppState) -> AppInfo {
    AppInfo {
        name: "Monolith".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        debug: cfg!(debug_assertions),
        data_root: state.paths.root.to_string_lossy().into_owned(),
        storage: match state.store.mode() {
            StoreMode::Sqlite => StorageMode::Database,
            StoreMode::Memory | StoreMode::MemoryAfterError => StorageMode::Memory,
        },
        warnings: state.warnings.clone(),
        build: BuildInfo {
            target: env!("MONOLITH_TARGET").to_string(),
            profile: if cfg!(debug_assertions) { "debug" } else { "release" }.to_string(),
            tauri_version: tauri::VERSION.to_string(),
            webview_version: tauri::webview_version().ok(),
        },
    }
}

/// Version, build and data-root facts plus startup warnings.
#[tauri::command]
#[specta::specta]
pub async fn app_info(state: State<'_, AppState>) -> Result<AppInfo, IpcError> {
    Ok(app_info_for(&state))
}

/// The stored value of a whitelisted setting. Unset, a switch reads as its default
/// ([`SettingKey::default_flag`]) and any other key as null (the UI has the default).
#[tauri::command]
#[specta::specta]
pub async fn settings_get(state: State<'_, AppState>, key: SettingKey) -> Result<Option<Value>, IpcError> {
    let store = Arc::clone(&state.store);
    let value =
        tauri::async_runtime::spawn_blocking(move || store.setting_get(key.as_str())).await.map_err(join_error)??;
    // A stored value outside the whitelist (older build, manual edit) reads as unset.
    Ok(value.filter(|v| key.validate(v).is_ok()).or_else(|| key.default_flag().map(Value::Bool)))
}

/// Saves a whitelisted setting after checking its value. "Show thinking summaries" applies
/// from the next chat launch on; "Keep working in the tray", the window's own theme and ground, and
/// the taskbar count (it follows "A chat needs you") at once.
#[tauri::command]
#[specta::specta]
pub async fn settings_set(
    app: AppHandle,
    state: State<'_, AppState>,
    rt: State<'_, Arc<crate::runtime::Runtime>>,
    key: SettingKey,
    value: Value,
) -> Result<(), IpcError> {
    key.validate(&value).map_err(|reason| IpcError::InvalidValue(format!("{}: {reason}", key.as_str())))?;
    let store = Arc::clone(&state.store);
    let saved = value.clone();
    tauri::async_runtime::spawn_blocking(move || store.setting_set(key.as_str(), &saved))
        .await
        .map_err(join_error)??;
    match key {
        SettingKey::ChatThinkingSummaries => {
            rt.adapter.set_thinking_summaries(value.as_bool().unwrap_or(true));
        }
        SettingKey::UiTheme => crate::look::follow(&app),
        SettingKey::WindowKeepInTray => crate::tray::follow_setting(&app, &rt),
        SettingKey::NotificationsNeedsYou => crate::notifications::draw(&app),
        _ => {}
    }
    tracing::info!(key = key.as_str(), "setting saved");
    Ok(())
}

/// Profiles known to Monolith (empty until profiles arrive in Phase 2).
#[tauri::command]
#[specta::specta]
pub async fn list_profiles(state: State<'_, AppState>) -> Result<Vec<Profile>, IpcError> {
    let store = Arc::clone(&state.store);
    Ok(tauri::async_runtime::spawn_blocking(move || store.list_profiles()).await.map_err(join_error)??)
}

/// Sidebar rows (empty until sessions arrive in Phase 2).
#[tauri::command]
#[specta::specta]
pub async fn list_sessions(
    state: State<'_, AppState>,
    include_archived: bool,
) -> Result<Vec<SessionListItem>, IpcError> {
    let store = Arc::clone(&state.store);
    let filter = SessionFilter { include_archived, ..SessionFilter::default() };
    let rows = tauri::async_runtime::spawn_blocking(move || -> Result<_, IpcError> {
        let rows = store.list_sessions(&filter)?;
        Ok(rows
            .into_iter()
            .map(|row| {
                // A bypass chat: its opt-in, then (only when opted in) its stored pick.
                let bypass = crate::sessions::bypass::is_bypass_chat(&store, &row.session);
                SessionListItem { bypass, ..SessionListItem::from(row) }
            })
            .collect::<Vec<_>>())
    })
    .await
    .map_err(join_error)??;
    Ok(rows)
}

/// Opens an http(s) link in the system browser. The UI calls this only after it showed
/// the full URL and the user confirmed; the link is checked again here.
#[tauri::command]
#[specta::specta]
pub async fn open_external_url(url: String) -> Result<(), IpcError> {
    let url = links::validate_external_url(&url).map_err(|e| IpcError::InvalidUrl(e.to_string()))?;
    let host = url.host_str().unwrap_or_default().to_string();
    let target = url.to_string();
    tauri::async_runtime::spawn_blocking(move || platform::open_url(&target)).await.map_err(join_error)?.map_err(
        |e| {
            tracing::error!(error = %e, "cannot open a link");
            IpcError::Platform(e.to_string())
        },
    )?;
    tracing::info!(%host, "opened a link in the system browser");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc::{AppWarning, WarningCode};
    use crate::store::StoreHandle;
    use monolith_core::Paths;

    #[test]
    fn app_info_reports_memory_storage_and_warnings() {
        let state = AppState {
            paths: Paths { root: std::path::PathBuf::from(r"D:\dh") },
            store: Arc::new(StoreHandle::memory(false)),
            warnings: vec![AppWarning { code: WarningCode::SettingsNotSaved, detail: None }],
        };
        let info = app_info_for(&state);
        assert_eq!(info.storage, StorageMode::Memory);
        assert_eq!(info.data_root, r"D:\dh");
        assert_eq!(info.warnings.len(), 1);
        assert!(!info.build.target.is_empty());
    }
}
