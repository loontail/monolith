//! The user's choices for the pane (Settings › Browser): the pane's own settings and what a site
//! may use. Every change is the user's click in the window ([`BrowserClick`], made in the command
//! and nowhere else).
//!
//! What a site may use is stored in the identity's own folder, with its cookies, and lives
//! exactly as long as they do; nothing of a page is in the database. The database holds only the
//! choices: the settings below and one `IdentityPrefs` per Git profile (`identities`).

use std::fs;
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use monolith_browser::data;
use monolith_browser::sites::{FILE as SITES_FILE, MAX_FILE as MAX_SITES_FILE};
use monolith_browser::{BrowserClick, EngineChoices, Identity, SearchEngine, SiteFeature, SiteOrigin, SiteRule};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::identities::PROFILE_GONE;
use super::{BrowserState, blocking, lock};
use crate::runtime::{CommandError, CommandErrorKind};

/// The settings' key in the database.
const SETTINGS_KEY: &str = "browser.settings";
/// How often a file that another program holds is read, and after how long again.
const READ_TRIES: u32 = 5;
const READ_AGAIN: Duration = Duration::from_millis(40);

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
}

impl BrowserState {
    /// The pane's settings (a value that cannot be read is its default).
    pub fn settings(&self) -> BrowserSettings {
        let stored = self.store.setting_get(SETTINGS_KEY).ok().flatten();
        stored.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
    }

    pub(super) fn set_settings(&self, _click: &BrowserClick, settings: &BrowserSettings) -> Result<(), CommandError> {
        let value = serde_json::to_value(settings).map_err(|e| CommandError::invalid(e.to_string()))?;
        // One change after the other: the open pages end up with what is stored.
        let _turn = lock(&self.changing);
        self.store.setting_set(SETTINGS_KEY, &value)?;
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

    /// Reads what the identity's sites may use, once per run and after its data was cleared. What
    /// cannot be read now is read the next time.
    pub fn load_sites(&self, identity: &Identity) -> io::Result<()> {
        // What a crash left is gone before any of it is read.
        self.sweep_once();
        let _used = self.folders.together(&identity.key());
        self.read_sites(identity)
    }

    /// The same, for who uses the folder already.
    pub(super) fn read_sites(&self, identity: &Identity) -> io::Result<()> {
        let Some(file) = self.sites_file(identity) else { return Ok(()) };
        // Held until it is read: nobody goes on without the answers.
        let mut loaded = lock(&self.sites_loaded);
        if loaded.contains(identity) {
            return Ok(());
        }
        // What has to go is not read again, whatever of it is still held.
        if !self.must_go(identity).unwrap_or(false)
            && let Some(text) = read_held(&file)?
        {
            self.sites.load(identity, &text);
        }
        loaded.insert(identity.clone());
        Ok(())
    }

    /// Writes what the identity's sites may use into its folder. What cannot be stored counts for
    /// this run all the same.
    pub fn store_sites(&self, identity: &Identity) -> Result<(), CommandError> {
        let Some(file) = self.sites_file(identity) else { return Ok(()) };
        let _used = self.folders.together(&identity.key());
        // Its profile was removed meanwhile: nothing of it is written any more.
        if self.check(identity).is_err_and(|e| e.code.as_deref() == Some(PROFILE_GONE)) {
            return Ok(());
        }
        // Answers that were not read are not written over.
        self.read_sites(identity).and_then(|()| self.write_sites(identity, &file)).map_err(|e| {
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot store the sites' answers");
            CommandError::new(CommandErrorKind::Storage, Some("browserNotStored"), "a site's answer is not stored")
        })
    }

    fn write_sites(&self, identity: &Identity, file: &Path) -> io::Result<()> {
        // One writer at a time, so the last one wrote what is so now.
        let _turn = lock(&self.sites_loaded);
        let text = (!self.sites.list(identity).is_empty()).then(|| self.sites.to_json(identity));
        self.put(identity, file, text.as_deref())
    }

    /// Writes a file of the identity's folder; `None`: there is none.
    pub(super) fn put(&self, identity: &Identity, file: &Path, text: Option<&str>) -> io::Result<()> {
        let Some(text) = text else {
            return fs::remove_file(file).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) });
        };
        data::prepare(&self.root, identity)?;
        let part = file.with_extension("json.part");
        let mut out = fs::File::create(&part)?;
        out.write_all(text.as_bytes())?;
        // It is on the disk before it takes the old one's place: a power cut leaves one of them.
        out.sync_all()?;
        drop(out);
        fs::rename(&part, file)
    }

    /// The user's click forgets one answer.
    pub(super) fn forget_site(
        &self,
        click: &BrowserClick,
        identity: &Identity,
        origin: &SiteOrigin,
        feature: SiteFeature,
    ) -> Result<(), CommandError> {
        self.load_sites(identity).map_err(|e| unread(&e))?;
        if self.sites.forget(click, identity, origin, feature) {
            self.store_sites(identity)?;
        }
        Ok(())
    }
}

/// The sites' answers are there and cannot be read.
fn unread(e: &io::Error) -> CommandError {
    CommandError::new(CommandErrorKind::Storage, None, format!("the sites' answers cannot be read: {e}"))
}

/// The text of a file, `None` when there is no such file (a link, or one that is too large, is
/// none). One that another program holds is read again for a moment.
pub(super) fn read_held(file: &Path) -> io::Result<Option<String>> {
    for _ in 1..READ_TRIES {
        if let Ok(text) = read_text(file) {
            return Ok(text);
        }
        std::thread::sleep(READ_AGAIN);
    }
    read_text(file)
}

fn read_text(file: &Path) -> io::Result<Option<String>> {
    let read = || -> io::Result<Option<String>> {
        let meta = file.symlink_metadata()?;
        if !meta.is_file() || meta.len() > MAX_SITES_FILE {
            return Ok(None);
        }
        let mut bytes = Vec::new();
        fs::File::open(file)?.take(MAX_SITES_FILE).read_to_end(&mut bytes)?;
        // Damaged text gives the answers that can be read; it is not unreadable for ever.
        Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
    };
    read().or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(None) } else { Err(e) })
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
        browser.load_sites(&identity).map_err(|e| unread(&e))?;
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
        browser.forget_site(&click, &identity, &origin, feature)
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
