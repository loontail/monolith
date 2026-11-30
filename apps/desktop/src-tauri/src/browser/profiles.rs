//! The browser profiles: the user's list of them,
//! and which one a project's pages open as. A profile is a name, a colour, a sign and a data folder
//! of its own; it knows nothing of AI accounts and Git profiles.
//!
//! - The list is the database's ([`BrowserProfiles`]). Without it which profiles there are is not
//!   known: their folders are left alone and only Private opens.
//! - A list that is empty gets its first profile when the app starts; the last one stays.
//! - Every change is the user's click in the window, made in the command that bears its name, and
//!   every window hears of it ([`BrowserProfilesChanged`]).

use std::sync::Arc;

use monolith_adapter_claude::session::now;
use monolith_browser::BrowserClick;
use monolith_core::browser_profile::{self, BrowserProfile, LabelProblem, MAX_LABEL};
use monolith_core::mark::{Sign, SignProblem};
use monolith_core::{BrowserProfileId, ProjectId};
use monolith_store::{Store, StoreError};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_specta::Event as _;

use super::{BrowserState, blocking, lock};
use crate::runtime::{CommandError, CommandErrorKind};
use crate::store::StoreHandle;

/// The code of a profile that is not listed (any more).
pub(super) const PROFILE_GONE: &str = "profileGone";

/// The list of profiles, in the order the user sees them. `Err`: not known now. (The database's;
/// tests have their own.)
pub trait BrowserProfiles: Send + Sync {
    fn list(&self) -> Result<Vec<BrowserProfile>, StoreError>;
    /// A new one, the last.
    fn add(&self, profile: &BrowserProfile) -> Result<(), StoreError>;
    fn change(&self, profile: &BrowserProfile) -> Result<(), StoreError>;
    /// Those that are named first, then the others as they are.
    fn order(&self, ids: &[BrowserProfileId]) -> Result<(), StoreError>;
    /// Every project's choice of it goes too.
    fn remove(&self, id: &BrowserProfileId) -> Result<(), StoreError>;
}

/// The database. Nothing of the profiles is known without it.
fn database(store: &StoreHandle) -> Result<&Store, StoreError> {
    match store {
        StoreHandle::Sqlite(store) => Ok(store),
        StoreHandle::Memory { .. } => Err(StoreError::Invalid("the database is not open".to_string())),
    }
}

impl BrowserProfiles for StoreHandle {
    fn list(&self) -> Result<Vec<BrowserProfile>, StoreError> {
        database(self)?.browser_profiles()
    }

    fn add(&self, profile: &BrowserProfile) -> Result<(), StoreError> {
        database(self)?.add_browser_profile(profile)
    }

    fn change(&self, profile: &BrowserProfile) -> Result<(), StoreError> {
        database(self)?.change_browser_profile(profile)
    }

    fn order(&self, ids: &[BrowserProfileId]) -> Result<(), StoreError> {
        database(self)?.order_browser_profiles(ids)
    }

    fn remove(&self, id: &BrowserProfileId) -> Result<(), StoreError> {
        database(self)?.remove_browser_profile(id)
    }
}

/// A profile as the UI shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProfileView {
    pub id: BrowserProfileId,
    pub label: String,
    /// #rrggbb
    pub color: String,
    /// The drawing it shows on its colour (`monolith_core::mark::GLYPHS`; `initial`: its letters, or
    /// its emoji).
    pub glyph: String,
    /// The emoji it shows instead (`monolith_core::mark::check_emoji`).
    pub emoji: Option<String>,
    /// One or two letters of its own; none: the first of its name.
    pub letters: Option<String>,
    /// "Stay signed in".
    pub keep_data: bool,
}

impl From<BrowserProfile> for BrowserProfileView {
    fn from(p: BrowserProfile) -> BrowserProfileView {
        BrowserProfileView {
            id: p.id,
            label: p.label,
            color: p.color,
            glyph: p.sign.glyph_name().to_string(),
            emoji: p.sign.emoji,
            letters: p.sign.letters,
            keep_data: p.keep_data,
        }
    }
}

/// What of a profile changes; what is left out stays. Its sign changes as a whole: with `glyph`,
/// `emoji` and `letters` are the new ones too (none: none).
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct BrowserProfileChange {
    pub label: Option<String>,
    pub color: Option<String>,
    pub glyph: Option<String>,
    pub emoji: Option<String>,
    pub letters: Option<String>,
    pub keep_data: Option<bool>,
}

/// The profile a project's new tabs open as.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectBrowserProfile {
    pub project: ProjectId,
    pub profile: BrowserProfileId,
}

/// Emitted (event name `browser-profiles-changed`) to every window: the list of profiles, or the
/// choice of a project, is another now.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
pub struct BrowserProfilesChanged;

/// A new random id.
fn new_id() -> BrowserProfileId {
    let mut bytes = [0u8; 5];
    bytes.copy_from_slice(&uuid::Uuid::new_v4().as_bytes()[..5]);
    BrowserProfileId::from_random(bytes)
}

fn gone() -> CommandError {
    CommandError::new(CommandErrorKind::NotFound, Some(PROFILE_GONE), "there is no such browser profile")
}

fn color(text: &str) -> Result<String, CommandError> {
    let found = browser_profile::check_color(text);
    found.map(str::to_string).ok_or_else(|| CommandError::invalid("no colour of a browser profile"))
}

fn sign(glyph: &str, emoji: Option<&str>, letters: Option<&str>) -> Result<Sign, CommandError> {
    Sign::check(glyph, emoji, letters).map_err(|problem| {
        CommandError::invalid(match problem {
            SignProblem::Glyph => "no sign of a browser profile",
            SignProblem::Emoji => "no emoji of the set",
            SignProblem::Letters => "the letters of a profile are one or two letters or digits",
        })
    })
}

/// A label no other of `profiles` has.
fn free_label(text: &str, profiles: &[BrowserProfile], but: Option<&BrowserProfileId>) -> Result<String, CommandError> {
    let label = browser_profile::check_label(text).map_err(|problem| match problem {
        LabelProblem::Length => {
            CommandError::refused("profileLabel", format!("a name has 1 to {MAX_LABEL} characters"))
        }
        LabelProblem::Hidden => CommandError::refused("profileLabelHidden", "a name cannot hold hidden characters"),
    })?;
    if profiles.iter().any(|p| Some(&p.id) != but && browser_profile::same_label(&p.label, &label)) {
        return Err(CommandError::refused("profileLabelTaken", "another browser profile has this name"));
    }
    Ok(label)
}

impl BrowserState {
    /// The profiles as the UI shows them; `None`: not known now.
    pub(super) fn profile_views(&self) -> Option<Vec<BrowserProfileView>> {
        let profiles = self.profiles.list().ok()?;
        Some(profiles.into_iter().map(BrowserProfileView::from).collect())
    }

    /// A profile that is listed.
    pub(super) fn profile(&self, id: &BrowserProfileId) -> Result<BrowserProfile, CommandError> {
        self.profiles.list()?.into_iter().find(|p| p.id == *id).ok_or_else(gone)
    }

    /// At startup: a list that is empty gets its first profile.
    pub(super) fn first_profile(&self) {
        let _turn = lock(&self.listing);
        // Not known now: there is none to make.
        if !self.profiles.list().is_ok_and(|profiles| profiles.is_empty()) {
            return;
        }
        match self.profiles.add(&BrowserProfile::first(new_id(), now())) {
            Ok(()) => tracing::info!("browser: the first profile was made"),
            Err(e) => tracing::warn!(error = %e, "browser: cannot make the first profile"),
        }
    }

    pub(super) fn create_profile(
        &self,
        _click: &BrowserClick,
        label: &str,
        of_color: &str,
        of_sign: (&str, Option<&str>, Option<&str>),
    ) -> Result<BrowserProfileView, CommandError> {
        // One change after the other: what is checked is still so when it is stored.
        let _turn = lock(&self.listing);
        let label = free_label(label, &self.profiles.list()?, None)?;
        let profile = BrowserProfile {
            id: new_id(),
            label,
            color: color(of_color)?,
            sign: sign(of_sign.0, of_sign.1, of_sign.2)?,
            // Off before the user says so.
            keep_data: false,
            created_at: now(),
        };
        self.profiles.add(&profile)?;
        tracing::info!(profile = %profile.id, "browser: a profile was made");
        Ok(profile.into())
    }

    pub(super) fn change_profile(
        &self,
        _click: &BrowserClick,
        id: &BrowserProfileId,
        change: &BrowserProfileChange,
    ) -> Result<(), CommandError> {
        let _turn = lock(&self.listing);
        let profiles = self.profiles.list()?;
        let mut profile = profiles.iter().find(|p| p.id == *id).cloned().ok_or_else(gone)?;
        if let Some(text) = &change.label {
            profile.label = free_label(text, &profiles, Some(id))?;
        }
        // The colour it has stays one, also where no list has it any more.
        if let Some(text) = change.color.as_ref().filter(|c| **c != profile.color) {
            profile.color = color(text)?;
        }
        if let Some(text) = &change.glyph {
            profile.sign = sign(text, change.emoji.as_deref(), change.letters.as_deref())?;
        }
        if let Some(keep) = change.keep_data {
            profile.keep_data = keep;
        }
        Ok(self.profiles.change(&profile)?)
    }

    pub(super) fn reorder_profiles(&self, _click: &BrowserClick, ids: &[BrowserProfileId]) -> Result<(), CommandError> {
        let _turn = lock(&self.listing);
        Ok(self.profiles.order(ids)?)
    }

    /// Takes a profile off the list, and every project's choice of it. From then on nothing opens
    /// as it, and what it has is deleted by the next start at the latest; [`BrowserState::retire`]
    /// does it now.
    pub(super) fn take_off(&self, _click: &BrowserClick, id: &BrowserProfileId) -> Result<(), CommandError> {
        let _turn = lock(&self.listing);
        let profiles = self.profiles.list()?;
        if !profiles.iter().any(|p| p.id == *id) {
            return Err(gone());
        }
        if profiles.len() == 1 {
            return Err(CommandError::refused("profileLast", "the last browser profile stays"));
        }
        Ok(self.profiles.remove(id)?)
    }

    /// The projects with a profile of their own.
    pub(super) fn project_profiles(&self) -> Result<Vec<ProjectBrowserProfile>, CommandError> {
        let chosen = database(&self.store)?.project_browser_profiles()?;
        Ok(chosen.into_iter().map(|(project, profile)| ProjectBrowserProfile { project, profile }).collect())
    }

    /// The profile a project's new tabs open as; `None`: the one used last.
    pub(super) fn set_project_profile(
        &self,
        _click: &BrowserClick,
        project: &ProjectId,
        id: Option<&BrowserProfileId>,
    ) -> Result<(), CommandError> {
        let _turn = lock(&self.listing);
        if let Some(id) = id {
            self.profile(id)?;
        }
        database(&self.store)?.set_project_browser_profile(project, id).map_err(|e| match e {
            StoreError::NotFound(what) => CommandError::not_found(what),
            e => e.into(),
        })
    }
}

/// Every window hears that the profiles, or a project's choice, are others now.
fn changed(app: &AppHandle) {
    if let Err(e) = BrowserProfilesChanged.emit(app) {
        tracing::warn!(error = %e, "browser: cannot tell the windows that the profiles changed");
    }
}

/// A new profile, the last of the list, with its colour and its sign (`initial`: its letter, or the
/// letters given), or an emoji.
#[tauri::command]
#[specta::specta]
pub async fn browser_profile_create(
    app: AppHandle,
    browser: State<'_, Arc<BrowserState>>,
    label: String,
    color: String,
    glyph: String,
    emoji: Option<String>,
    letters: Option<String>,
) -> Result<BrowserProfileView, CommandError> {
    let click = BrowserClick::clicked("browser_profile_create");
    let browser = Arc::clone(&browser);
    blocking(move || {
        let made = browser.create_profile(&click, &label, &color, (&glyph, emoji.as_deref(), letters.as_deref()))?;
        changed(&app);
        Ok(made)
    })
    .await
}

/// A profile's name, its colour, its sign, or whether it stays signed in.
#[tauri::command]
#[specta::specta]
pub async fn browser_profile_update(
    app: AppHandle,
    browser: State<'_, Arc<BrowserState>>,
    id: BrowserProfileId,
    change: BrowserProfileChange,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_profile_update");
    let browser = Arc::clone(&browser);
    blocking(move || {
        browser.change_profile(&click, &id, &change)?;
        changed(&app);
        Ok(())
    })
    .await
}

/// The order of the profiles: the first is the one a new tab takes when nothing else says.
#[tauri::command]
#[specta::specta]
pub async fn browser_profile_reorder(
    app: AppHandle,
    browser: State<'_, Arc<BrowserState>>,
    ids: Vec<BrowserProfileId>,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_profile_reorder");
    let browser = Arc::clone(&browser);
    blocking(move || {
        browser.reorder_profiles(&click, &ids)?;
        changed(&app);
        Ok(())
    })
    .await
}

/// Removes a profile: its pages close, and its sign-ins, its storage and what its sites were given
/// are deleted. Never the last one.
#[tauri::command]
#[specta::specta]
pub async fn browser_profile_remove(
    app: AppHandle,
    browser: State<'_, Arc<BrowserState>>,
    id: BrowserProfileId,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_profile_remove");
    let browser = Arc::clone(&browser);
    blocking(move || {
        browser.take_off(&click, &id)?;
        // Nobody offers it while its browser ends.
        changed(&app);
        browser.retire(&id)
    })
    .await
}

/// The projects whose new tabs open as a profile of their own.
#[tauri::command]
#[specta::specta]
pub async fn browser_project_profiles(
    browser: State<'_, Arc<BrowserState>>,
) -> Result<Vec<ProjectBrowserProfile>, CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.project_profiles()).await
}

/// The profile a project's new tabs open as; without one, the profile used last.
#[tauri::command]
#[specta::specta]
pub async fn browser_set_project_profile(
    app: AppHandle,
    browser: State<'_, Arc<BrowserState>>,
    project: ProjectId,
    profile: Option<BrowserProfileId>,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_set_project_profile");
    let browser = Arc::clone(&browser);
    blocking(move || {
        browser.set_project_profile(&click, &project, profile.as_ref())?;
        changed(&app);
        Ok(())
    })
    .await
}
