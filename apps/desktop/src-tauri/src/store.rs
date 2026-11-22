//! `StoreHandle`: the shell's only door to persistent state.
//!
//! STORE SWITCH. `dardanus-store` has a fixed API whose bodies are still being written
//! (they `unimplemented!()` today). Until they land the shell runs on `Memory`: settings
//! live in memory for this run and the profile and session lists are empty. After the
//! store task is merged, set `SQLITE_STORE_ENABLED` below to `true`; nothing else in the
//! shell changes, because every caller goes through the methods of `StoreHandle`.

use std::collections::BTreeMap;
use std::sync::Mutex;

use dardanus_core::{Paths, Profile};
use dardanus_store::{SessionFilter, SessionRow, Store, StoreError};
use serde_json::Value;

/// The switch: `true` opens `<DARDANUS_HOME>\db\dardanus.sqlite` through dardanus-store.
pub const SQLITE_STORE_ENABLED: bool = false;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StoreMode {
    Sqlite,
    /// In-memory fallback: settings last until the app exits.
    Memory,
    /// The database could not be opened; running on the in-memory fallback.
    MemoryAfterError,
}

pub enum StoreHandle {
    Sqlite(Store),
    Memory { settings: Mutex<BTreeMap<String, Value>>, after_error: bool },
}

impl StoreHandle {
    pub fn open(paths: &Paths) -> StoreHandle {
        if SQLITE_STORE_ENABLED {
            match Store::open(&paths.database_file()) {
                Ok(store) => return StoreHandle::Sqlite(store),
                Err(e) => {
                    tracing::error!(error = %e, "cannot open the database; using the in-memory fallback");
                    return StoreHandle::memory(true);
                }
            }
        }
        StoreHandle::memory(false)
    }

    pub fn memory(after_error: bool) -> StoreHandle {
        StoreHandle::Memory { settings: Mutex::new(BTreeMap::new()), after_error }
    }

    pub fn mode(&self) -> StoreMode {
        match self {
            StoreHandle::Sqlite(_) => StoreMode::Sqlite,
            StoreHandle::Memory { after_error: false, .. } => StoreMode::Memory,
            StoreHandle::Memory { after_error: true, .. } => StoreMode::MemoryAfterError,
        }
    }

    pub fn setting_get(&self, key: &str) -> Result<Option<Value>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.setting_get(key),
            StoreHandle::Memory { settings, .. } => Ok(lock(settings).get(key).cloned()),
        }
    }

    pub fn setting_set(&self, key: &str, value: &Value) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.setting_set(key, value),
            StoreHandle::Memory { settings, .. } => {
                lock(settings).insert(key.to_string(), value.clone());
                Ok(())
            }
        }
    }

    pub fn list_profiles(&self) -> Result<Vec<Profile>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.list_profiles(),
            StoreHandle::Memory { .. } => Ok(Vec::new()),
        }
    }

    pub fn list_sessions(&self, filter: &SessionFilter) -> Result<Vec<SessionRow>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.list_sessions(filter),
            StoreHandle::Memory { .. } => Ok(Vec::new()),
        }
    }
}

/// A poisoned lock only means another thread panicked mid-insert of a plain map entry;
/// the map itself stays consistent, so keep using it.
fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_fallback_keeps_settings_and_lists_nothing() {
        let store = StoreHandle::memory(false);
        assert_eq!(store.mode(), StoreMode::Memory);
        assert_eq!(store.setting_get("ui.theme").unwrap(), None);
        store.setting_set("ui.theme", &Value::from("light")).unwrap();
        assert_eq!(store.setting_get("ui.theme").unwrap(), Some(Value::from("light")));
        assert!(store.list_profiles().unwrap().is_empty());
        assert!(store.list_sessions(&SessionFilter::default()).unwrap().is_empty());
    }

    #[test]
    fn the_switch_is_off_until_the_store_lands() {
        // Flip together with SQLITE_STORE_ENABLED; this test then opens a temp database.
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().to_path_buf() };
        std::fs::create_dir_all(paths.db()).unwrap();
        let store = StoreHandle::open(&paths);
        let expected = if SQLITE_STORE_ENABLED { StoreMode::Sqlite } else { StoreMode::Memory };
        assert_eq!(store.mode(), expected);
        store.setting_set("ui.language", &Value::from("ru")).unwrap();
        assert_eq!(store.setting_get("ui.language").unwrap(), Some(Value::from("ru")));
    }
}
