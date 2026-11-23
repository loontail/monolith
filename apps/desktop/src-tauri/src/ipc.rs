//! Typed IPC (brief 6.2, 7): every command the UI can call, exported to TypeScript with
//! tauri-specta. The UI imports `src/lib/ipc/bindings.ts` only; nothing calls `invoke`
//! by hand.
//!
//! Commands are `async` so they run on the async runtime instead of the main (UI)
//! thread; store calls go through `spawn_blocking`.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use dardanus_core::{Paths, Profile, ProjectId, Session, Timestamp};
use dardanus_store::{SessionFilter, StoreError};
use serde::Serialize;
use serde_json::Value;
use tauri::State;
use tauri_specta::{Builder, ErrorHandlingMode, collect_commands, collect_events};

use crate::links;
use crate::paths;
use crate::platform;
use crate::projects::{self, ProjectItem};
use crate::settings::SettingKey;
use crate::store::{StoreHandle, StoreMode};

/// Shared state of the running app.
pub struct AppState {
    pub paths: Paths,
    pub store: Arc<StoreHandle>,
    pub warnings: Vec<AppWarning>,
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
    #[error("not found: {0}")]
    NotFound(String),
    /// Refused because something still refers to it (a project that has chats).
    #[error("still in use: {0}")]
    InUse(String),
}

impl From<StoreError> for IpcError {
    fn from(e: StoreError) -> Self {
        match e {
            StoreError::NotFound(what) => IpcError::NotFound(what),
            StoreError::InUse { .. } => {
                tracing::info!(error = %e, "store refused a delete");
                IpcError::InUse(e.to_string())
            }
            e => {
                tracing::error!(error = %e, "store call failed");
                IpcError::Storage(e.to_string())
            }
        }
    }
}

fn platform_error(context: &'static str) -> impl FnOnce(std::io::Error) -> IpcError {
    move |e| {
        tracing::error!(error = %e, "{context}");
        IpcError::Platform(e.to_string())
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

/// Projects known to Dardanus (docs/design/ui-v2.md 2.3), ordered by folder.
#[tauri::command]
#[specta::specta]
pub async fn projects_list(state: State<'_, AppState>) -> Result<Vec<ProjectItem>, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        // `ProjectItem::new` checks whether each folder still exists: file-system IO.
        Ok(store.list_projects()?.iter().map(ProjectItem::new).collect())
    })
    .await
    .map_err(join_error)?
}

/// Adds a folder as a project, or returns the project that already has it. The path is
/// canonicalized; Dardanus's own data folders are refused.
#[tauri::command]
#[specta::specta]
pub async fn project_add(state: State<'_, AppState>, path: String) -> Result<ProjectItem, IpcError> {
    let store = Arc::clone(&state.store);
    // The data root first (refused itself; its scratch area stays usable), then the
    // folders Dardanus keeps its data in (refused with everything below them).
    let reserved = paths::all_dirs(&state.paths);
    tauri::async_runtime::spawn_blocking(move || {
        let folder = projects::canonical_folder(&path, &reserved).map_err(|e| IpcError::InvalidValue(e.to_string()))?;
        let (project, new) = projects::add(&store, folder)?;
        if new {
            tracing::info!(id = %project.id, "project added");
        }
        Ok(ProjectItem::new(&project))
    })
    .await
    .map_err(join_error)?
}

/// Renames a project; the name is trimmed and checked.
#[tauri::command]
#[specta::specta]
pub async fn project_rename(state: State<'_, AppState>, id: ProjectId, name: String) -> Result<ProjectItem, IpcError> {
    let name = projects::valid_name(&name).map_err(|e| IpcError::InvalidValue(e.to_string()))?;
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || Ok(ProjectItem::new(&projects::rename(&store, &id, name)?)))
        .await
        .map_err(join_error)?
}

/// Forgets a project; the folder itself is never touched. Refused (`inUse`) while chats,
/// archived ones included, belong to it.
#[tauri::command]
#[specta::specta]
pub async fn project_remove(state: State<'_, AppState>, id: ProjectId) -> Result<(), IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        store.delete_project(&id)?;
        tracing::info!(%id, "project removed");
        Ok(())
    })
    .await
    .map_err(join_error)?
}

/// Opens Explorer on a project's folder, after checking that it is an existing folder.
#[tauri::command]
#[specta::specta]
pub async fn project_reveal(state: State<'_, AppState>, id: ProjectId) -> Result<(), IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        let project = store.get_project(&id)?.ok_or_else(|| IpcError::NotFound(format!("project {id}")))?;
        platform::open_folder(&project.path).map_err(platform_error("cannot open a project folder"))
    })
    .await
    .map_err(join_error)?
}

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

/// One folder picker at a time: a second request while one is open returns no folder.
static PICKER_OPEN: AtomicBool = AtomicBool::new(false);

struct PickerSlot;

impl PickerSlot {
    fn take() -> Option<PickerSlot> {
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
fn window_handle(window: &tauri::WebviewWindow) -> isize {
    window.hwnd().map(|h| h.0 as isize).unwrap_or(0)
}

#[cfg(not(windows))]
fn window_handle(_window: &tauri::WebviewWindow) -> isize {
    0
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
            projects_list,
            project_add,
            project_rename,
            project_remove,
            project_reveal,
            open_logs_folder,
            pick_folder,
            // Session runtime (runtime.rs, profiles.rs, terminals.rs, sessions.rs, trust.rs)
            crate::runtime::cli_status,
            crate::runtime::runtime_status,
            crate::profiles::profiles_list,
            crate::profiles::profile_create,
            crate::profiles::profile_login_start,
            crate::profiles::profile_check_sign_in,
            crate::profiles::profile_adopt_default_detect,
            crate::profiles::profile_adopt_default,
            crate::profiles::profile_update,
            crate::profiles::profile_logout,
            crate::profiles::profile_remove,
            crate::terminals::terminal_write,
            crate::terminals::terminal_resize,
            crate::terminals::terminal_close,
            crate::terminals::terminal_attach,
            crate::terminals::terminals_list,
            crate::sessions::session_start,
            crate::sessions::session_send,
            crate::sessions::session_attach_events,
            crate::sessions::session_interrupt,
            crate::sessions::session_stop,
            crate::sessions::session_set_model,
            crate::sessions::session_set_permission_mode,
            crate::sessions::session_apply_settings,
            crate::sessions::profile_models,
            crate::sessions::chat_rename,
            crate::sessions::interactions_open,
            crate::sessions::interaction_answer,
            crate::trust::project_trust_status,
            crate::trust::project_trust_accept,
            crate::quit::app_quit,
        ])
        .events(collect_events![crate::quit::QuitRequested])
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
        for command in [
            "appInfo",
            "settingsGet",
            "settingsSet",
            "listProfiles",
            "listSessions",
            "openExternalUrl",
            "projectsList",
            "projectAdd",
            "projectRename",
            "projectRemove",
            "projectReveal",
            "openLogsFolder",
            "pickFolder",
            "cliStatus",
            "runtimeStatus",
            "profilesList",
            "profileCreate",
            "profileLoginStart",
            "profileCheckSignIn",
            "profileAdoptDefaultDetect",
            "profileAdoptDefault",
            "profileUpdate",
            "profileLogout",
            "profileRemove",
            "terminalWrite",
            "terminalResize",
            "terminalClose",
            "terminalAttach",
            "terminalsList",
            "sessionStart",
            "sessionSend",
            "sessionAttachEvents",
            "sessionInterrupt",
            "sessionStop",
            "sessionSetModel",
            "sessionSetPermissionMode",
            "sessionApplySettings",
            "profileModels",
            "chatRename",
            "projectTrustStatus",
            "projectTrustAccept",
            "interactionsOpen",
            "interactionAnswer",
            "appQuit",
            "quitRequested",
        ] {
            assert!(fresh.contains(command), "{command} missing from the bindings");
        }
    }

    #[test]
    fn ipc_errors_serialize_with_a_kind() {
        let json = serde_json::to_value(IpcError::InvalidUrl("x".into())).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "invalidUrl", "message": "x" }));
        let json = serde_json::to_value(IpcError::InUse("project p".into())).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "inUse", "message": "project p" }));
    }

    #[test]
    fn store_errors_map_to_kinds_the_ui_tells_apart() {
        let in_use = IpcError::from(StoreError::InUse { what: "project p".into(), sessions: 2 });
        assert!(matches!(in_use, IpcError::InUse(ref m) if m.contains('2')), "{in_use:?}");
        assert_eq!(IpcError::from(StoreError::NotFound("project p".into())), IpcError::NotFound("project p".into()));
        assert!(matches!(IpcError::from(StoreError::Invalid("x".into())), IpcError::Storage(_)));
    }

    #[test]
    fn only_one_folder_picker_at_a_time() {
        let first = PickerSlot::take().expect("the first picker gets the slot");
        assert!(PickerSlot::take().is_none());
        drop(first);
        assert!(PickerSlot::take().is_some());
    }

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
