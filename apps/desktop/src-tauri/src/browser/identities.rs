//! Whose sign-ins a tab uses (docs/design/browser.md "Identities"): the Git profiles as the pane
//! sees them, the choice to stay signed in, and what happens to each identity's folder.
//!
//! - The pane needs one thing of the Git profiles: which there are ([`BrowserProfiles`]). An
//!   identity whose profile is not listed opens nothing, and its folder goes. What a removed
//!   profile leaves in the pane is ended by [`BrowserState::retire`].
//! - Whatever deletes a folder has it alone for as long as it takes, its checks included
//!   ([`super::folders`]).

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use monolith_browser::data::{self, Retention};
use monolith_browser::{BrowserClick, Identity, IdentityPrefs, TabInfo};
use monolith_core::GitProfileId;
use monolith_store::StoreError;
use serde::Serialize;
use tauri::State;

use super::folders::Together;
use super::{BrowserState, blocking, engine_error, lock};
use crate::runtime::{CommandError, CommandErrorKind};
use crate::store::StoreMode;

/// The choices' keys in the database: this and the identity's folder.
const PREFS_PREFIX: &str = "browser.identity.";
/// What "Clear data" has not finished deleting: this and the identity's folder.
const CLEAR_PREFIX: &str = "browser.clear.";
/// The code of an identity whose Git profile is not listed (any more).
pub(super) const PROFILE_GONE: &str = "gitProfileGone";

/// What the pane needs to know of the Git profiles.
pub trait BrowserProfiles: Send + Sync {
    /// Their ids, in Settings order. `Err`: not known now, so their folders are left alone.
    fn list(&self) -> Result<Vec<GitProfileId>, StoreError>;
}

/// No Git profiles are known (docs/design/redesign/git-profiles.md brings them): only Private is
/// offered, and the profiles' folders are left alone.
#[derive(Clone, Copy, Debug, Default)]
pub struct NoProfiles;

impl BrowserProfiles for NoProfiles {
    fn list(&self) -> Result<Vec<GitProfileId>, StoreError> {
        Err(StoreError::NotFound("the Git profiles".to_string()))
    }
}

/// One identity the user can pick.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdentityView {
    pub identity: Identity,
    /// InPrivate: nothing is written to disk.
    pub in_private: bool,
    /// "Stay signed in".
    pub keep_data: bool,
    /// Its browser runs.
    pub running: bool,
}

fn prefs_key(identity: &Identity) -> String {
    format!("{PREFS_PREFIX}{}", identity.key())
}

fn clear_key(identity: &Identity) -> String {
    format!("{CLEAR_PREFIX}{}", identity.key())
}

/// A stored choice; what cannot be read keeps nothing.
fn prefs_of(stored: Option<serde_json::Value>) -> IdentityPrefs {
    stored.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

/// Files of an ended browser are still held.
fn not_cleared() -> CommandError {
    CommandError::new(CommandErrorKind::Platform, Some("browserNotCleared"), "some files are still held")
}

fn no_folder() -> CommandError {
    CommandError::invalid("the profile id is not a folder name")
}

impl BrowserState {
    /// The identities the user may pick: one per Git profile that is known, then Private.
    pub(super) fn identities(&self) -> Vec<Identity> {
        let profiles = self.profiles.list().unwrap_or_default();
        profiles.into_iter().map(Identity::Git).chain([Identity::Private]).collect()
    }

    /// The same as the UI shows them, with `tabs` open.
    pub(super) fn identity_views(&self, tabs: &[TabInfo]) -> Vec<IdentityView> {
        let view = |identity: Identity| IdentityView {
            in_private: identity.in_private(),
            keep_data: self.prefs(&identity).keeps(&identity),
            running: tabs.iter().any(|t| t.identity == identity),
            identity,
        };
        self.identities().into_iter().map(view).collect()
    }

    /// An identity the UI may name: Private, or a Git profile that exists.
    pub(super) fn check(&self, identity: &Identity) -> Result<(), CommandError> {
        match identity {
            Identity::Private => Ok(()),
            Identity::LocalPages | Identity::LocalWeb(_) => {
                Err(CommandError::invalid("local pages have their own identity"))
            }
            Identity::Git(id) => {
                if self.profiles.list()?.contains(id) {
                    return Ok(());
                }
                Err(CommandError::new(CommandErrorKind::NotFound, Some(PROFILE_GONE), "there is no such Git profile"))
            }
        }
    }

    fn stored_prefs(&self, identity: &Identity) -> Result<IdentityPrefs, StoreError> {
        Ok(prefs_of(self.store.setting_get(&prefs_key(identity))?))
    }

    /// The user's choices for an identity (nothing kept unless they said so).
    pub fn prefs(&self, identity: &Identity) -> IdentityPrefs {
        self.stored_prefs(identity).unwrap_or_default()
    }

    /// Stores the user's choices for a Git profile ("Stay signed in"); only from their click.
    pub fn set_prefs(
        &self,
        _click: &BrowserClick,
        identity: &Identity,
        prefs: IdentityPrefs,
    ) -> Result<(), CommandError> {
        if identity.in_private() {
            return Err(CommandError::invalid("this identity keeps nothing"));
        }
        let _used = self.folders.together(&identity.key());
        self.check(identity)?;
        let value = serde_json::to_value(prefs).map_err(|e| CommandError::invalid(e.to_string()))?;
        Ok(self.store.setting_set(&prefs_key(identity), &value)?)
    }

    /// What happens to each identity's folder, as things are when it is asked. Unknown (left alone)
    /// when the database cannot say; a profile that is gone keeps nothing, and its folder goes.
    pub(super) fn retention(&self) -> impl Fn(&Identity) -> Retention + use<'_> {
        let listed = (self.store.mode() == StoreMode::Sqlite).then(|| self.profiles.list().ok()).flatten();
        move |identity| match (identity.git(), &listed) {
            (None, _) => Retention::Wipe,
            (Some(_), None) => Retention::Unknown,
            (Some(id), Some(listed)) if !listed.contains(id) => Retention::Remove,
            (Some(_), Some(_)) => match (self.clear_waits(identity), self.stored_prefs(identity)) {
                // The user cleared it, whatever they keep from then on.
                (Ok(true), _) => Retention::Wipe,
                (Ok(false), Ok(prefs)) if prefs.keeps(identity) => Retention::Keep,
                (Ok(false), Ok(_)) => Retention::Wipe,
                (Err(_), _) | (_, Err(_)) => Retention::Unknown,
            },
        }
    }

    /// Ends an identity's browser and forgets what this run knows of its sites.
    fn end(&self, identity: &Identity) -> Result<(), CommandError> {
        let ended = match self.running() {
            Some(engine) => engine.stop_identity(identity, Duration::ZERO).map_err(engine_error),
            None => Ok(()),
        };
        self.sites.clear(identity);
        lock(&self.sites_loaded).remove(identity);
        ended
    }

    /// The identity's folder, for a tab that opens: a Git profile's only while it is listed, and
    /// with nothing in it that the user cleared.
    pub(super) fn use_folder(&self, identity: &Identity) -> Result<Together<'_>, CommandError> {
        let name = identity.key();
        loop {
            let used = self.folders.together(&name);
            if identity.git().is_none() {
                return Ok(used);
            }
            self.check(identity)?;
            if !self.clear_waits(identity)? {
                return Ok(used);
            }
            drop(used);
            let dir = data::identity_dir(&self.root, identity).ok_or_else(no_folder)?;
            let _alone = self.folders.alone(&name);
            if self.clear_waits(identity)? {
                self.delete_cleared(identity, &dir, self.waits.exit)?;
            }
        }
    }

    /// The user's click ends the identity's browser and deletes its data.
    pub(super) fn clear(&self, _click: &BrowserClick, identity: &Identity) -> Result<(), CommandError> {
        let dir = data::identity_dir(&self.root, identity).ok_or_else(no_folder)?;
        self.sweep_once();
        let _alone = self.folders.alone(&identity.key());
        self.end(identity)?;
        if !identity.in_private() {
            // Noted before it is done: what is still held, or what the app's end cuts off, is
            // deleted before the identity opens again, or by the next exit or start. Also when the
            // user keeps its data: they cleared this.
            self.store.setting_set(&clear_key(identity), &true.into())?;
        }
        self.delete_cleared(identity, &dir, self.waits.clear)?;
        tracing::info!(identity = %identity.key(), "browser: the user cleared an identity");
        Ok(())
    }

    fn delete_cleared(&self, identity: &Identity, dir: &Path, within: Duration) -> Result<(), CommandError> {
        if !data::wipe_within(dir, within) {
            return Err(not_cleared());
        }
        self.cleared(identity)
    }

    /// Nothing is left of what the user cleared.
    pub(super) fn cleared(&self, identity: &Identity) -> Result<(), CommandError> {
        Ok(self.store.setting_delete(&clear_key(identity))?)
    }

    /// "Clear data" has not finished deleting.
    pub(super) fn clear_waits(&self, identity: &Identity) -> Result<bool, StoreError> {
        Ok(self.store.setting_get(&clear_key(identity))?.is_some())
    }

    /// A Git profile was removed: its tabs close, its browser ends, and its folder and its choice
    /// go. Call it off the UI thread, once the profile is not listed any more, so that no tab
    /// opens as it again. No click: removing the profile was one. What cannot be deleted now goes
    /// when the app starts again, because the profile is not listed then either.
    #[cfg_attr(not(test), expect(dead_code, reason = "the Git profiles' remove command calls it (GP-1)"))]
    pub fn retire(&self, id: &GitProfileId) -> Result<(), CommandError> {
        let identity = Identity::Git(id.clone());
        let Some(dir) = data::identity_dir(&self.root, &identity) else { return Ok(()) };
        self.sweep_once();
        let _alone = self.folders.alone(&identity.key());
        // Each of these is done whatever becomes of the others.
        let ended = self.end(&identity);
        let forgotten = self.store.setting_delete(&prefs_key(&identity));
        let noted = self.cleared(&identity);
        let gone = data::delete_within(&dir, self.waits.clear);
        ended?;
        forgotten?;
        noted?;
        if !gone {
            return Err(not_cleared());
        }
        tracing::info!(identity = %identity.key(), "browser: a Git profile was removed");
        Ok(())
    }

    /// The open tabs of a Git profile (the words of its remove dialog).
    #[cfg_attr(not(test), expect(dead_code, reason = "the Git profiles' remove dialog shows it (GP-1)"))]
    pub fn tabs_of(&self, id: &GitProfileId) -> usize {
        let tabs = self.running().and_then(|engine| engine.tabs().ok()).unwrap_or_default();
        tabs.iter().filter(|t| t.identity.git() == Some(id)).count()
    }
}

/// "Stay signed in".
#[tauri::command]
#[specta::specta]
pub async fn browser_set_prefs(
    browser: State<'_, Arc<BrowserState>>,
    identity: Identity,
    prefs: IdentityPrefs,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_set_prefs");
    let browser = Arc::clone(&browser);
    blocking(move || browser.set_prefs(&click, &identity, prefs)).await
}
