//! The app shell's own commands: app facts, whitelisted settings, the stored lists and
//! external links.

use std::collections::HashMap;
use std::sync::Arc;

use monolith_store::SessionFilter;
use serde_json::Value;
use tauri::{AppHandle, Manager as _, State};

use super::{AppInfo, AppState, BuildInfo, IpcError, SessionListItem, StorageMode, join_error};
use crate::settings::{self, SettingKey};
use crate::store::{StoreHandle, StoreMode};
use crate::{links, platform};

pub fn app_info_for(state: &AppState, licenses: bool, updates: bool) -> AppInfo {
    AppInfo {
        name: "Monolith".to_string(),
        version: crate::VERSION.to_string(),
        debug: cfg!(debug_assertions),
        data_root: state.paths.root.to_string_lossy().into_owned(),
        home: monolith_workspace::deny::user_home().map(|home| home.to_string_lossy().into_owned()),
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
        update_feed: updates,
        licenses,
    }
}

/// Version, build and data-root facts plus startup warnings.
#[tauri::command]
#[specta::specta]
pub async fn app_info(app: AppHandle, state: State<'_, AppState>) -> Result<AppInfo, IpcError> {
    let licenses = super::folders::licenses(&app).is_some();
    Ok(app_info_for(&state, licenses, crate::updates::enabled(app.config())))
}

/// A setting as it is stored. Unset, a switch reads as its default ([`SettingKey::default_flag`])
/// and any other key as nothing (the UI has the default). A stored value outside the whitelist
/// reads as unset.
fn setting(store: &StoreHandle, key: SettingKey) -> Result<Option<Value>, IpcError> {
    let value = store.setting_get(key.as_str())?;
    Ok(value.filter(|v| key.validate(v).is_ok()).or_else(|| key.default_flag().map(Value::Bool)))
}

fn all_settings(store: &StoreHandle) -> Result<HashMap<SettingKey, Value>, IpcError> {
    let mut out = HashMap::new();
    for key in settings::ALL {
        if let Some(value) = setting(store, key)? {
            out.insert(key, value);
        }
    }
    Ok(out)
}

/// Every whitelisted setting that has a value, in one read at the app's start ([`settings_get`]).
#[tauri::command]
#[specta::specta]
pub async fn settings_get_all(state: State<'_, AppState>) -> Result<HashMap<SettingKey, Value>, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || all_settings(&store)).await.map_err(join_error)?
}

/// The stored value of a whitelisted setting. Unset, a switch reads as its default
/// ([`SettingKey::default_flag`]) and any other key as null (the UI has the default).
#[tauri::command]
#[specta::specta]
pub async fn settings_get(state: State<'_, AppState>, key: SettingKey) -> Result<Option<Value>, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || setting(&store, key)).await.map_err(join_error)?
}

/// Saves a whitelisted setting after checking its value, then tells who follows it: the chats
/// from their next start on; the tray, the window's own theme and ground, the taskbar count and
/// the update of installed language servers (turned on) at once.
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
    tauri::async_runtime::spawn_blocking(move || store.setting_set(key.as_str(), &value))
        .await
        .map_err(join_error)??;
    match key {
        SettingKey::ChatThinkingSummaries | SettingKey::ChatChecklist => {
            settings::hand_to_chats(&rt.store, &rt.adapter);
        }
        SettingKey::UiTheme => crate::look::follow(&app),
        SettingKey::WindowKeepInTray => crate::tray::follow_setting(&app, &rt),
        SettingKey::NotificationsNeedsYou => crate::notifications::draw(&app),
        SettingKey::LspAutoUpdate => {
            if let Some(lsp) = app.try_state::<Arc<crate::lsp_manager::LspState>>() {
                crate::lsp_manager::update_by_themselves(&lsp, &rt.store);
            }
        }
        _ => {}
    }
    tracing::info!(key = key.as_str(), "setting saved");
    Ok(())
}

/// The stored chats as side bar rows, archived ones only when asked.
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
    use monolith_core::Paths;

    #[test]
    fn app_info_reports_memory_storage_and_warnings() {
        let state = AppState {
            paths: Paths { root: std::path::PathBuf::from(r"D:\dh") },
            store: Arc::new(StoreHandle::memory(false)),
            warnings: vec![AppWarning { code: WarningCode::SettingsNotSaved, detail: None }],
            made: Arc::default(),
        };
        let info = app_info_for(&state, true, false);
        assert_eq!(info.storage, StorageMode::Memory);
        assert_eq!(info.data_root, r"D:\dh");
        assert_eq!(info.warnings.len(), 1);
        assert!(!info.build.target.is_empty());
        assert!(info.licenses);
    }

    /// Hard constraint 6: the product's name, identifier, window title, page title and installer
    /// carry no vendor's name, the name About shows is the product's, and the README says it is not
    /// affiliated (the About notice is pinned by settings.dom.test.ts).
    #[test]
    fn the_product_carries_no_vendor_name() {
        const VENDORS: [&str; 5] = ["claude", "anthropic", "openai", "codex", "chatgpt"];
        let named = |what: &str, text: &str| {
            let lower = text.to_lowercase();
            assert!(!VENDORS.iter().any(|v| lower.contains(v)), "{what} names a vendor: {text}");
        };
        let context = crate::context::<tauri::test::MockRuntime>();
        let config = context.config();
        assert_eq!(config.product_name.as_deref(), Some("Monolith"));
        named("the identifier", &config.identifier);
        for window in &config.app.windows {
            assert_eq!(window.title, "Monolith", "the title of window {}", window.label);
        }
        let state = AppState {
            paths: Paths { root: std::path::PathBuf::from(r"D:\dh") },
            store: Arc::new(StoreHandle::memory(false)),
            warnings: vec![],
            made: Arc::default(),
        };
        assert_eq!(Some(app_info_for(&state, false, false).name.as_str()), config.product_name.as_deref());
        let here = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        for file in ["tauri.conf.json", "tauri.bundle.conf.json", "../package.json", "../src/app.html"] {
            named(file, &std::fs::read_to_string(here.join(file)).unwrap());
        }
        // The package itself (its dependencies are crate names, not the product's).
        let manifest = std::fs::read_to_string(here.join("Cargo.toml")).unwrap();
        named("the package", manifest.split("\n[").next().unwrap());
        for icon in std::fs::read_dir(here.join("icons")).unwrap() {
            named("an icon's file name", &icon.unwrap().file_name().to_string_lossy());
        }
        let readme = std::fs::read_to_string(here.join("../../../README.md")).unwrap();
        assert!(readme.contains("not affiliated with or endorsed by"), "the README's notice");
    }

    /// One read gives what a read of each key gives: stored values, the switches' defaults, and
    /// nothing for what is unset or not a value the key takes.
    #[test]
    fn one_read_gives_every_setting() {
        let store = StoreHandle::memory(false);
        let fresh = all_settings(&store).unwrap();
        assert_eq!(fresh.get(&SettingKey::ChatChecklist), Some(&Value::Bool(true)));
        assert_eq!(fresh.get(&SettingKey::ChatThinkingSummaries), Some(&Value::Bool(true)));
        assert!(!fresh.contains_key(&SettingKey::UiTheme));
        store.setting_set("ui.theme", &Value::from("light")).unwrap();
        store.setting_set("ui.textSize", &Value::from("huge")).unwrap();
        store.setting_set("chat.checklist", &Value::Bool(false)).unwrap();
        store.setting_set("notifications.finished", &Value::from("yes")).unwrap();
        store.setting_set("not.a.key", &Value::from(1)).unwrap();
        let all = all_settings(&store).unwrap();
        assert_eq!(all.get(&SettingKey::UiTheme), Some(&Value::from("light")));
        assert!(!all.contains_key(&SettingKey::UiTextSize));
        assert_eq!(all.get(&SettingKey::ChatChecklist), Some(&Value::Bool(false)));
        assert_eq!(all.get(&SettingKey::NotificationsFinished), Some(&Value::Bool(false)));
        for key in settings::ALL {
            assert_eq!(setting(&store, key).unwrap().as_ref(), all.get(&key), "{}", key.as_str());
        }
    }
}
