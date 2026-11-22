//! Typed IPC (brief 6.2, 7): every command the UI can call, exported to TypeScript with
//! tauri-specta. The UI imports `src/lib/ipc/bindings.ts` only; nothing calls `invoke`
//! by hand.
//!
//! Commands are `async` so they run on the async runtime instead of the main (UI)
//! thread; store calls go through `spawn_blocking`.

use std::sync::Arc;

use dardanus_core::{Paths, Profile, Session, Timestamp};
use dardanus_store::SessionFilter;
use serde::Serialize;
use serde_json::Value;
use tauri::State;
use tauri_specta::{Builder, ErrorHandlingMode, collect_commands};

use crate::links;
use crate::platform;
use crate::settings::SettingKey;
use crate::store::{StoreHandle, StoreMode};

/// Shared state of the running app.
pub struct AppState {
    pub paths: Paths,
    pub store: Arc<StoreHandle>,
    pub warnings: Vec<AppWarning>,
    pub os_locale: Option<String>,
}

/// Errors the UI can tell apart; the message is plain text for logs and details.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type, thiserror::Error)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum IpcError {
    #[error("invalid value: {0}")]
    InvalidValue(String),
    #[error("invalid link: {0}")]
    InvalidUrl(String),
    #[error("storage error: {0}")]
    Storage(String),
    #[error("system error: {0}")]
    Platform(String),
}

impl From<dardanus_store::StoreError> for IpcError {
    fn from(e: dardanus_store::StoreError) -> Self {
        tracing::error!(error = %e, "store call failed");
        IpcError::Storage(e.to_string())
    }
}

fn join_error(e: tauri::Error) -> IpcError {
    tracing::error!(error = %e, "background task failed");
    IpcError::Platform("background task failed".to_string())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum StorageMode {
    /// Settings and history are saved in the database.
    Database,
    /// Settings last until the app exits (the database is not available).
    Memory,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WarningCode {
    /// The database is not enabled yet; settings are kept for this run only.
    SettingsNotSaved,
    /// The database failed to open; settings are kept for this run only.
    StorageFailed,
    /// Some data folders could not get the protected access list.
    FoldersNotProtected,
    /// The log file could not be set up; logging is limited.
    LoggingDegraded,
}

/// A startup problem shown in the status bar; the UI words it from `code`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppWarning {
    pub code: WarningCode,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BuildInfo {
    /// Rust target triple, e.g. "x86_64-pc-windows-msvc".
    pub target: String,
    /// "debug" or "release".
    pub profile: String,
    pub tauri_version: String,
    /// The WebView2 runtime version, when it can be read.
    pub webview_version: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub debug: bool,
    /// The data root (DARDANUS_HOME or the LocalAppData default).
    pub data_root: String,
    /// BCP 47 tag of the OS UI language, e.g. "ru-RU".
    pub os_locale: Option<String>,
    pub storage: StorageMode,
    pub warnings: Vec<AppWarning>,
    pub build: BuildInfo,
}

/// One sidebar row (mirrors `dardanus_store::SessionRow`, which has no specta derive).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SessionListItem {
    pub session: Session,
    pub project_path: String,
    pub profile_label: String,
    pub profile_color: String,
    pub last_event_at: Option<Timestamp>,
    pub open_interactions: u32,
    pub running_subagents: u32,
}

impl From<dardanus_store::SessionRow> for SessionListItem {
    fn from(row: dardanus_store::SessionRow) -> Self {
        SessionListItem {
            session: row.session,
            project_path: row.project_path.to_string_lossy().into_owned(),
            profile_label: row.profile_label,
            profile_color: row.profile_color,
            last_event_at: row.last_event_at,
            open_interactions: row.open_interactions,
            running_subagents: row.running_subagents,
        }
    }
}

pub fn app_info_for(state: &AppState) -> AppInfo {
    AppInfo {
        name: "Dardanus".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        debug: cfg!(debug_assertions),
        data_root: state.paths.root.to_string_lossy().into_owned(),
        os_locale: state.os_locale.clone(),
        storage: match state.store.mode() {
            StoreMode::Sqlite => StorageMode::Database,
            StoreMode::Memory | StoreMode::MemoryAfterError => StorageMode::Memory,
        },
        warnings: state.warnings.clone(),
        build: BuildInfo {
            target: env!("DARDANUS_TARGET").to_string(),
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

/// The stored value of a whitelisted setting, or null when unset (the UI has defaults).
#[tauri::command]
#[specta::specta]
pub async fn settings_get(state: State<'_, AppState>, key: SettingKey) -> Result<Option<Value>, IpcError> {
    let store = Arc::clone(&state.store);
    let value =
        tauri::async_runtime::spawn_blocking(move || store.setting_get(key.as_str())).await.map_err(join_error)??;
    // A stored value outside the whitelist (older build, manual edit) reads as unset.
    Ok(value.filter(|v| key.validate(v).is_ok()))
}

/// Saves a whitelisted setting after checking its value.
#[tauri::command]
#[specta::specta]
pub async fn settings_set(state: State<'_, AppState>, key: SettingKey, value: Value) -> Result<(), IpcError> {
    key.validate(&value).map_err(|reason| IpcError::InvalidValue(format!("{}: {reason}", key.as_str())))?;
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || store.setting_set(key.as_str(), &value))
        .await
        .map_err(join_error)??;
    tracing::info!(key = key.as_str(), "setting saved");
    Ok(())
}

/// Profiles known to Dardanus (empty until profiles arrive in Phase 2).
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
    let rows =
        tauri::async_runtime::spawn_blocking(move || store.list_sessions(&filter)).await.map_err(join_error)??;
    Ok(rows.into_iter().map(SessionListItem::from).collect())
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

/// The command set and binding options; used by the app and by the bindings test.
pub fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        .commands(collect_commands![
            app_info,
            settings_get,
            settings_set,
            list_profiles,
            list_sessions,
            open_external_url,
        ])
        .error_handling(ErrorHandlingMode::Result)
        // Timestamps (ms since 1970) and counters stay far below 2^53.
        .dangerously_cast_bigints_to_number()
}

/// Generating `src/lib/ipc/bindings.ts` (debug builds and tests only, so release
/// binaries carry no build-machine path).
#[cfg(any(debug_assertions, test))]
pub mod bindings {
    use std::path::Path;

    use specta_typescript::Typescript;
    use tauri_specta::Builder;

    /// Where the generated bindings live (committed).
    pub const PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/lib/ipc/bindings.ts");

    const HEADER: &str = "// Generated by tauri-specta from apps/desktop/src-tauri/src/ipc.rs; do not edit.\n\
        // Regenerate: start the debug app, or run `cargo test -p dardanus-desktop bindings` with \
        DARDANUS_UPDATE_BINDINGS=1.\n";

    /// Renders the TypeScript bindings into a string.
    pub fn render(builder: &Builder<tauri::Wry>) -> anyhow::Result<String> {
        let tmp = std::env::temp_dir().join(format!("dardanus-bindings-{}.ts", std::process::id()));
        let result = builder.export(Typescript::default().header(HEADER), &tmp);
        let text = result.map_err(anyhow::Error::from).and_then(|()| Ok(std::fs::read_to_string(&tmp)?));
        let _ = std::fs::remove_file(&tmp);
        Ok(text?.replace("\r\n", "\n"))
    }

    /// Writes the bindings when they changed. Returns whether the file was rewritten.
    pub fn export(builder: &Builder<tauri::Wry>, path: &Path) -> anyhow::Result<bool> {
        let fresh = render(builder)?;
        let current = std::fs::read_to_string(path).unwrap_or_default().replace("\r\n", "\n");
        if current == fresh {
            return Ok(false);
        }
        std::fs::write(path, fresh)?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bindings_are_up_to_date() {
        let builder = specta_builder();
        if std::env::var_os("DARDANUS_UPDATE_BINDINGS").is_some() {
            bindings::export(&builder, std::path::Path::new(bindings::PATH)).unwrap();
        }
        let fresh = bindings::render(&builder).unwrap();
        let committed = std::fs::read_to_string(bindings::PATH).unwrap_or_default().replace("\r\n", "\n");
        assert!(
            committed == fresh,
            "src/lib/ipc/bindings.ts is stale: run this test with DARDANUS_UPDATE_BINDINGS=1 and commit the result"
        );
        for command in ["appInfo", "settingsGet", "settingsSet", "listProfiles", "listSessions", "openExternalUrl"] {
            assert!(fresh.contains(command), "{command} missing from the bindings");
        }
    }

    #[test]
    fn ipc_errors_serialize_with_a_kind() {
        let json = serde_json::to_value(IpcError::InvalidUrl("x".into())).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "invalidUrl", "message": "x" }));
    }

    #[test]
    fn app_info_reports_memory_storage_and_warnings() {
        let state = AppState {
            paths: Paths { root: std::path::PathBuf::from(r"D:\dh") },
            store: Arc::new(StoreHandle::memory(false)),
            warnings: vec![AppWarning { code: WarningCode::SettingsNotSaved, detail: None }],
            os_locale: Some("ru-RU".into()),
        };
        let info = app_info_for(&state);
        assert_eq!(info.storage, StorageMode::Memory);
        assert_eq!(info.os_locale.as_deref(), Some("ru-RU"));
        assert_eq!(info.data_root, r"D:\dh");
        assert_eq!(info.warnings.len(), 1);
        assert!(!info.build.target.is_empty());
    }
}
