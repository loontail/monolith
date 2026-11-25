//! The user's choices for the pane (Settings › Browser): the pane's own settings and what a site
//! may use. Every change is the user's click in the window ([`BrowserClick`], made in the command
//! and nowhere else).
//!
//! What a site may use is stored in the identity's own folder, with its cookies, and lives
//! exactly as long as they do; nothing of a page is in the database. The database holds only the
//! choices: the settings below and one `IdentityPrefs` per Git profile (`identities`).

use std::fs;
use std::io::{ErrorKind, Read};
use std::path::PathBuf;
use std::sync::Arc;

use monolith_browser::data;
use monolith_browser::sites::{FILE as SITES_FILE, MAX_FILE as MAX_SITES_FILE};
use monolith_browser::{BrowserClick, EngineChoices, Identity, SearchEngine, SiteFeature, SiteOrigin, SiteRule};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use super::identities::PROFILE_GONE;
use super::{BrowserState, blocking, lock};
use crate::runtime::CommandError;

/// The settings' key in the database.
const SETTINGS_KEY: &str = "browser.settings";

/// Settings › Browser.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct BrowserSettings {
    /// SmartScreen in the pane (D4: off by default).
    pub smart_screen: bool,
    /// The runtime's own downloads: certificate, tracking and DRM components. On by default
    /// (the lead's default; the user may turn them off).
    pub component_updates: bool,
    /// Where words that are not an address go: nowhere before the user picked an engine.
    pub search: SearchEngine,
}

impl Default for BrowserSettings {
    fn default() -> BrowserSettings {
        BrowserSettings { smart_screen: false, component_updates: true, search: SearchEngine::Ask }
    }
}

impl BrowserSettings {
    /// What the engine gets when an identity's environment starts.
    pub fn engine(&self) -> EngineChoices {
        EngineChoices { smart_screen: self.smart_screen, runtime_services: self.component_updates }
    }

    /// Stored settings: an engine this version does not know asks, fields it does not know are
    /// left out.
    fn of_stored(mut stored: Value) -> BrowserSettings {
        if let Some(search) = stored.get_mut("search") {
            let engine: Option<SearchEngine> = serde_json::from_value(search.clone()).ok();
            let engine = engine.unwrap_or_else(|| SearchEngine::of_template(search.as_str().unwrap_or_default()));
            *search = serde_json::to_value(engine).unwrap_or_default();
        }
        serde_json::from_value(stored).unwrap_or_default()
    }
}

/// Earlier versions stored the search as an address, or an empty one.
fn is_old(stored: &Value) -> bool {
    stored.get("search").and_then(Value::as_str).is_some_and(|s| s.is_empty() || s.contains("://"))
}

impl BrowserState {
    /// The pane's settings (a value that cannot be read is its default).
    pub fn settings(&self) -> BrowserSettings {
        self.store.setting_get(SETTINGS_KEY).ok().flatten().map(BrowserSettings::of_stored).unwrap_or_default()
    }

    fn store_settings(&self, settings: &BrowserSettings) -> Result<(), CommandError> {
        let value = serde_json::to_value(settings).map_err(|e| CommandError::invalid(e.to_string()))?;
        Ok(self.store.setting_set(SETTINGS_KEY, &value)?)
    }

    /// Brings settings of an earlier version into this one's form.
    pub(super) fn migrate_settings(&self) {
        let stored = self.store.setting_get(SETTINGS_KEY).ok().flatten().filter(is_old);
        if let Some(Err(e)) = stored.map(|s| self.store_settings(&BrowserSettings::of_stored(s))) {
            tracing::warn!(error = %e, "browser: cannot store the settings in their new form");
        }
    }

    pub(super) fn set_settings(&self, _click: &BrowserClick, settings: &BrowserSettings) -> Result<(), CommandError> {
        // One change after the other: the open pages end up with what is stored.
        let _turn = lock(&self.changing);
        self.store_settings(settings)?;
        if let Some(engine) = self.running()
            && let Err(e) = engine.set_choices(settings.engine())
        {
            // Stored; the pages that are open keep the old ones.
            tracing::warn!(code = e.code(), "browser: the open pages did not take the changed settings");
        }
        Ok(())
    }

    fn sites_file(&self, identity: &Identity) -> Option<PathBuf> {
        // Never past this run for an InPrivate identity.
        (!identity.in_private()).then(|| data::identity_dir(&self.root, identity).map(|d| d.join(SITES_FILE)))?
    }

    /// Reads what the identity's sites may use, once per run and after its data was cleared or
    /// replaced.
    pub fn load_sites(&self, identity: &Identity) {
        let _used = self.folders.together(&identity.key());
        self.read_sites(identity);
    }

    /// The same, for who uses the folder already.
    pub(super) fn read_sites(&self, identity: &Identity) {
        let Some(file) = self.sites_file(identity) else { return };
        // Held until it is read: nobody goes on without the answers.
        let mut loaded = lock(&self.sites_loaded);
        if !loaded.insert(identity.clone()) {
            return;
        }
        let plain = file.symlink_metadata().is_ok_and(|m| m.is_file() && m.len() <= MAX_SITES_FILE);
        if !plain {
            return;
        }
        let mut text = String::new();
        let read = fs::File::open(&file).and_then(|f| f.take(MAX_SITES_FILE).read_to_string(&mut text));
        match read {
            Ok(_) => self.sites.load(identity, &text),
            Err(e) => tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot read the sites' answers"),
        }
    }

    /// Writes what the identity's sites may use into its folder.
    pub fn store_sites(&self, identity: &Identity) {
        let Some(file) = self.sites_file(identity) else { return };
        let _used = self.folders.together(&identity.key());
        // Its profile was removed meanwhile: nothing of it is written any more.
        if self.check(identity).is_err_and(|e| e.code.as_deref() == Some(PROFILE_GONE)) {
            return;
        }
        // Its data was replaced meanwhile: those answers are not written over.
        self.read_sites(identity);
        // One writer at a time, so the last one wrote what is so now.
        let _turn = lock(&self.sites_loaded);
        let written = if self.sites.list(identity).is_empty() {
            fs::remove_file(&file).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) })
        } else {
            data::prepare(&self.root, identity).and_then(|_| {
                let part = file.with_extension("json.part");
                fs::write(&part, self.sites.to_json(identity))?;
                fs::rename(&part, &file)
            })
        };
        if let Err(e) = written {
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot store a site's answer");
        }
    }

    /// The user's click forgets one answer.
    pub(super) fn forget_site(
        &self,
        click: &BrowserClick,
        identity: &Identity,
        origin: &SiteOrigin,
        feature: SiteFeature,
    ) {
        self.load_sites(identity);
        if self.sites.forget(click, identity, origin, feature) {
            self.store_sites(identity);
        }
    }
}

/// Changes the pane's settings.
#[tauri::command]
#[specta::specta]
pub async fn browser_set_settings(
    browser: State<'_, Arc<BrowserState>>,
    settings: BrowserSettings,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_set_settings");
    let browser = Arc::clone(&browser);
    blocking(move || browser.set_settings(&click, &settings)).await
}

/// What the sites of an identity may use (the user's remembered answers).
#[tauri::command]
#[specta::specta]
pub async fn browser_sites(
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
) -> Result<Vec<SiteRule>, CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || {
        browser.check(&identity)?;
        browser.load_sites(&identity);
        Ok(browser.sites.list(&identity))
    })
    .await
}

/// Forgets one answer: the site is asked about again.
#[tauri::command]
#[specta::specta]
pub async fn browser_site_forget(
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
    origin: SiteOrigin,
    feature: SiteFeature,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_site_forget");
    let browser = Arc::clone(&browser);
    blocking(move || {
        browser.check(&identity)?;
        browser.forget_site(&click, &identity, &origin, feature);
        Ok(())
    })
    .await
}

/// Clears an identity's browsing data now: its tabs close and its cookies, storage, history,
/// cache and the sites' answers go.
#[tauri::command]
#[specta::specta]
pub async fn browser_clear_data(browser: State<'_, Arc<BrowserState>>, identity: Identity) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_clear_data");
    let browser = Arc::clone(&browser);
    blocking(move || {
        browser.check(&identity)?;
        browser.clear(&click, &identity)
    })
    .await
}
