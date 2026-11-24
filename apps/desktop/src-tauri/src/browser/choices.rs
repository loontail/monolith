//! The user's choices for the pane (Settings › Browser): the pane's own settings, an identity's
//! "Keep cookies", what a site may use, clearing and deleting. Every change is the user's click
//! in the window ([`BrowserClick`], made in the command and nowhere else).
//!
//! What a site may use is stored in the identity's own folder, with its cookies, and lives
//! exactly as long as they do; nothing of a page is in the database. The database holds only the
//! choices: the settings below and one `IdentityPrefs` per account.

use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use dardanus_browser::data;
use dardanus_browser::sites::{FILE as SITES_FILE, MAX_FILE as MAX_SITES_FILE};
use dardanus_browser::{BrowserClick, EngineChoices, Identity, IdentityPrefs, SiteFeature, SiteOrigin, SiteRule};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::{BrowserState, blocking, check_identity, engine_error, lock};
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// The settings' key in the database.
const SETTINGS_KEY: &str = "browser.settings";
/// How long clearing waits for the files of an ended browser.
const CLEAR_WITHIN: Duration = Duration::from_secs(8);

/// Settings › Browser.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct BrowserSettings {
    /// SmartScreen in the pane (D4: off by default).
    pub smart_screen: bool,
    /// The question about it, asked on first use, was answered.
    pub smart_screen_asked: bool,
    /// `DNT: 1` on every request.
    pub do_not_track: bool,
    /// The runtime's own downloads: certificate, tracking and DRM components. On by default
    /// (the lead's default; the user may turn them off).
    pub component_updates: bool,
    /// An `https` address with one `%s`; empty: nothing is sent to a search engine.
    pub search: String,
    /// Web links of a chat open in the pane instead of the system browser (the link dialog
    /// still asks).
    pub links_in_pane: bool,
}

impl Default for BrowserSettings {
    fn default() -> BrowserSettings {
        BrowserSettings {
            smart_screen: false,
            smart_screen_asked: false,
            do_not_track: false,
            component_updates: true,
            search: String::new(),
            links_in_pane: false,
        }
    }
}

impl BrowserSettings {
    /// What the engine gets when an identity's environment starts.
    pub fn engine(&self) -> EngineChoices {
        EngineChoices {
            smart_screen: self.smart_screen,
            runtime_services: self.component_updates,
            do_not_track: self.do_not_track,
        }
    }

    /// The search address, when one is set.
    pub fn search(&self) -> Option<&str> {
        (!self.search.is_empty()).then_some(self.search.as_str())
    }
}

impl BrowserState {
    /// The pane's settings (a value that cannot be read is its default).
    pub fn settings(&self) -> BrowserSettings {
        self.store
            .setting_get(SETTINGS_KEY)
            .ok()
            .flatten()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default()
    }

    pub(super) fn set_settings(&self, _click: &BrowserClick, settings: &BrowserSettings) -> Result<(), CommandError> {
        if !settings.search.is_empty() && dardanus_browser::check_search(&settings.search).is_err() {
            return Err(CommandError::refused("searchAddress", "not a search address"));
        }
        let value = serde_json::to_value(settings).map_err(|e| CommandError::invalid(e.to_string()))?;
        Ok(self.store.setting_set(SETTINGS_KEY, &value)?)
    }

    fn sites_file(&self, identity: &Identity) -> Option<PathBuf> {
        // Never past this run for an InPrivate identity.
        (!identity.in_private()).then(|| data::identity_dir(&self.root, identity).map(|d| d.join(SITES_FILE)))?
    }

    /// Reads what the identity's sites may use, once per run and after its data was cleared.
    pub fn load_sites(&self, identity: &Identity) {
        let Some(file) = self.sites_file(identity) else { return };
        if !lock(&self.sites_loaded).insert(identity.clone()) {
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
        let written = data::prepare(&self.root, identity).and_then(|_| {
            let part = file.with_extension("json.part");
            fs::write(&part, self.sites.to_json(identity))?;
            fs::rename(&part, &file)
        });
        if let Err(e) = written {
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot store a site's answer");
        }
    }

    /// Ends the identity's browser and deletes its data. `whole`: its folder and its choices
    /// too.
    pub(super) fn clear(&self, _click: &BrowserClick, identity: &Identity, whole: bool) -> Result<(), CommandError> {
        if let Some(engine) = self.running() {
            engine.stop_identity(identity, Duration::ZERO).map_err(engine_error)?;
        }
        self.sites.clear(identity);
        lock(&self.sites_loaded).remove(identity);
        let Some(dir) = data::identity_dir(&self.root, identity) else {
            return Err(CommandError::invalid("the account id is not a folder name"));
        };
        let empty = data::wipe_within(&dir, CLEAR_WITHIN);
        let gone = if whole { empty && data::delete(&self.root, identity).is_ok() } else { empty };
        if whole {
            self.store.setting_delete(&Self::prefs_key(identity))?;
        }
        if gone {
            tracing::info!(identity = %identity.key(), whole, "browser: the user cleared an identity");
            return Ok(());
        }
        // What is left goes at the next start, unless the user keeps this identity's data.
        Err(CommandError::new(CommandErrorKind::Platform, Some("browserNotCleared"), "some files are still held"))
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

/// "Keep cookies after Dardanus closes", and that the question about it was answered.
#[tauri::command]
#[specta::specta]
pub async fn browser_set_prefs(
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
    prefs: IdentityPrefs,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_set_prefs");
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        check_identity(&rt, &identity)?;
        browser.set_prefs(&click, &identity, prefs)
    })
    .await
}

/// What the sites of an identity may use (the user's remembered answers).
#[tauri::command]
#[specta::specta]
pub async fn browser_sites(
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
) -> Result<Vec<SiteRule>, CommandError> {
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        check_identity(&rt, &identity)?;
        browser.load_sites(&identity);
        Ok(browser.sites.list(&identity))
    })
    .await
}

/// Forgets one answer: the site is asked about again.
#[tauri::command]
#[specta::specta]
pub async fn browser_site_forget(
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
    origin: SiteOrigin,
    feature: SiteFeature,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_site_forget");
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        check_identity(&rt, &identity)?;
        if browser.sites.forget(&click, &identity, &origin, feature) {
            browser.store_sites(&identity);
        }
        Ok(())
    })
    .await
}

/// Clears an identity's browsing data now: its tabs close and its cookies, storage, history,
/// cache and the sites' answers go.
#[tauri::command]
#[specta::specta]
pub async fn browser_clear_data(
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_clear_data");
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        check_identity(&rt, &identity)?;
        browser.clear(&click, &identity, false)
    })
    .await
}

/// Deletes an identity: its tabs close and its folder and choices go. The account stays; its
/// next tab starts an empty one.
#[tauri::command]
#[specta::specta]
pub async fn browser_delete_identity(
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_delete_identity");
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        check_identity(&rt, &identity)?;
        browser.clear(&click, &identity, true)
    })
    .await
}
