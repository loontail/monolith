//! Whose sign-ins a tab uses (docs/design/browser.md "Identities"): the Git profiles as the pane
//! sees them, the choice to stay signed in, what happens to each identity's folder, and what the
//! identities of earlier versions left.
//!
//! - The pane needs one thing of the Git profiles: which there are ([`BrowserProfiles`]). An
//!   identity whose profile is not listed opens nothing, and its folder goes. What a removed
//!   profile leaves in the pane is ended by [`BrowserState::retire`].
//! - **Earlier versions** had one identity per AI account and a clean one. Nothing opens their
//!   folders again. What the user chose to keep of an account stays until the user moves it to a
//!   Git profile or deletes it, each with a click of its own; the rest goes with the first start
//!   ([`monolith_browser::data`]). Nothing maps an account to a Git profile by itself.
//! - Whatever deletes, moves or replaces a folder has it alone for as long as it takes, its checks
//!   included ([`super::folders`]).

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use monolith_browser::data::{self, Retention};
use monolith_browser::{BrowserClick, Identity, IdentityPrefs, TabInfo};
use monolith_core::{GitProfileId, ProfileId};
use monolith_store::StoreError;
use serde::Serialize;
use tauri::State;

use super::folders::Together;
use super::{BrowserState, blocking, engine_error, lock};
use crate::runtime::{CommandError, CommandErrorKind};
use crate::store::StoreMode;

/// The choices' keys in the database: this and the identity's folder.
const PREFS_PREFIX: &str = "browser.identity.";
/// Those of earlier versions' identities: one per AI account, and the clean one.
const OLD_ACCOUNT_PREFS: &str = "browser.identity.acct-";
const OLD_CLEAN_PREFS: &str = "browser.identity.clean";
/// What "Clear data" has not finished deleting: this and the identity's folder.
const CLEAR_PREFIX: &str = "browser.clear.";
/// The code of an identity whose Git profile is not listed (any more).
pub(super) const PROFILE_GONE: &str = "gitProfileGone";

/// What the pane needs to know of the Git profiles.
pub trait BrowserProfiles: Send + Sync {
    /// Their ids, in Settings order. `Err`: not known now, so their folders are left alone.
    fn list(&self) -> Result<Vec<GitProfileId>, StoreError>;
}

/// This build has no Git profiles (docs/design/redesign/git-profiles.md brings them): only Private
/// is offered. It does not know which there are either, so the folders that a build with profiles
/// made on the same data are left alone.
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
    /// It stays signed in and holds something: nothing is moved over that.
    pub has_data: bool,
    /// Its browser runs.
    pub running: bool,
}

/// What an earlier version kept for an AI account: never opened, until the user moves it to a
/// Git profile or deletes it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LegacyIdentity {
    pub account: ProfileId,
    /// `None`: the account was removed.
    pub label: Option<String>,
}

fn prefs_key(identity: &Identity) -> String {
    format!("{PREFS_PREFIX}{}", identity.key())
}

fn legacy_key(account: &ProfileId) -> String {
    format!("{PREFS_PREFIX}{}", data::legacy_folder(account))
}

fn clear_key(identity: &Identity) -> String {
    format!("{CLEAR_PREFIX}{}", identity.key())
}

/// A stored choice; what cannot be read keeps nothing.
fn prefs_of(stored: Option<serde_json::Value>) -> IdentityPrefs {
    stored.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn no_legacy() -> CommandError {
    CommandError::new(CommandErrorKind::NotFound, Some("noLegacy"), "nothing is kept for this account")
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
            has_data: self.keeps_something(&identity).unwrap_or(false),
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

    fn store_prefs(&self, identity: &Identity, prefs: IdentityPrefs) -> Result<(), CommandError> {
        let value = serde_json::to_value(prefs).map_err(|e| CommandError::invalid(e.to_string()))?;
        Ok(self.store.setting_set(&prefs_key(identity), &value)?)
    }

    /// The user's choices for an identity (nothing kept unless they said so).
    pub fn prefs(&self, identity: &Identity) -> IdentityPrefs {
        self.stored_prefs(identity).unwrap_or_default()
    }

    /// Stores the user's choices for an identity ("Stay signed in"); only from their click.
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
        self.store_prefs(identity, prefs)
    }

    /// Whether an identity stays signed in and holds something. What "Clear data" has not finished
    /// deleting is nothing.
    fn keeps_something(&self, identity: &Identity) -> Result<bool, StoreError> {
        let Some(dir) = data::identity_dir(&self.root, identity) else { return Ok(false) };
        Ok(self.stored_prefs(identity)?.keeps(identity) && !self.clear_waits(identity)? && data::holds_data(&dir))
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
            let _alone = self.folders.alone(&[&name]);
            if self.clear_waits(identity)? {
                self.delete_cleared(identity, &dir, self.waits.exit)?;
            }
        }
    }

    /// The user's click ends the identity's browser and deletes its data.
    pub(super) fn clear(&self, _click: &BrowserClick, identity: &Identity) -> Result<(), CommandError> {
        let dir = data::identity_dir(&self.root, identity).ok_or_else(no_folder)?;
        self.sweep_once();
        let _alone = self.folders.alone(&[&identity.key()]);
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
        // What a move set aside is the identity's, too.
        let aside = data::aside_dir(&self.root, identity).is_none_or(|a| data::delete_within(&a, within));
        if !data::wipe_within(dir, within) || !aside {
            return Err(not_cleared());
        }
        self.cleared(identity)
    }

    /// Nothing is left of what the user cleared.
    pub(super) fn cleared(&self, identity: &Identity) -> Result<(), CommandError> {
        Ok(self.store.setting_delete(&clear_key(identity))?)
    }

    /// "Clear data" has not finished deleting.
    fn clear_waits(&self, identity: &Identity) -> Result<bool, StoreError> {
        Ok(self.store.setting_get(&clear_key(identity))?.is_some())
    }

    /// After the start's clean-up: drops the notes of what is deleted now.
    pub(super) fn drop_done_clears(&self) {
        let notes = self.store.setting_keys(CLEAR_PREFIX).unwrap_or_else(|e| {
            tracing::warn!(error = %e, "browser: cannot list what was not cleared");
            Vec::new()
        });
        for key in notes {
            let identity = key.strip_prefix(CLEAR_PREFIX).and_then(Identity::from_folder);
            let dir = identity.and_then(|i| data::identity_dir(&self.root, &i));
            if !dir.is_some_and(|dir| data::holds_data(&dir))
                && let Err(e) = self.store.setting_delete(&key)
            {
                tracing::warn!(error = %e, "browser: cannot drop the note of a clear");
            }
        }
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
        let _alone = self.folders.alone(&[&identity.key()]);
        // Each of these is done whatever becomes of the others.
        let ended = self.end(&identity);
        let forgotten = self.store.setting_delete(&prefs_key(&identity));
        let noted = self.cleared(&identity);
        let aside = data::aside_dir(&self.root, &identity).is_none_or(|a| data::delete_within(&a, self.waits.clear));
        let gone = data::delete_within(&dir, self.waits.clear);
        ended?;
        forgotten?;
        noted?;
        if !gone || !aside {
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

    // ---- Earlier versions ----

    /// What happens to `dir`, a folder of an earlier version's identity of an account.
    pub(super) fn legacy_retention(&self, account: &ProfileId, dir: &Path) -> Retention {
        if self.store.mode() != StoreMode::Sqlite {
            return Retention::Unknown;
        }
        match self.store.setting_get(&legacy_key(account)).map(prefs_of) {
            // One that was cleared, or emptied with its account, kept its row and the runtime's
            // components: there is nothing to keep.
            Ok(IdentityPrefs { keep_data: true }) if data::holds_data(dir) => Retention::Keep,
            Ok(_) => Retention::Remove,
            Err(_) => Retention::Unknown,
        }
    }

    /// The folder an earlier version's identity of an account has, when the user chose to keep it.
    fn kept_legacy(&self, account: &ProfileId) -> Option<PathBuf> {
        data::legacy_dir(&self.root, account).filter(|dir| self.legacy_retention(account, dir) == Retention::Keep)
    }

    /// Drops the choices of earlier versions' identities that are not there (any more): all but
    /// those of a kept folder, whose row says that it is kept.
    pub(super) fn drop_old_choices(&self) {
        if self.store.mode() != StoreMode::Sqlite {
            return;
        }
        let rows = self.store.setting_keys(OLD_ACCOUNT_PREFS).unwrap_or_else(|e| {
            tracing::warn!(error = %e, "browser: cannot list the old identities' choices");
            Vec::new()
        });
        let there = |key: &String| {
            let account = key.strip_prefix(PREFS_PREFIX).and_then(data::legacy_account);
            account.is_some_and(|a| {
                let dirs = data::legacy_dirs(&self.root, &a);
                dirs.iter().any(|dir| self.legacy_retention(&a, dir) != Retention::Remove)
            })
        };
        let gone = rows.iter().filter(|key| !there(key)).map(String::as_str);
        for key in gone.chain([OLD_CLEAN_PREFS]) {
            if let Err(e) = self.store.setting_delete(key) {
                tracing::warn!(error = %e, "browser: cannot drop an old identity's choice");
            }
        }
    }

    /// What earlier versions kept for AI accounts and the user has not decided about: in the
    /// accounts' order, those of removed accounts last.
    pub(super) fn legacy(&self) -> Vec<LegacyIdentity> {
        let mut kept = data::legacy_accounts(&self.root).unwrap_or_default();
        kept.retain(|account| self.kept_legacy(account).is_some());
        if kept.is_empty() {
            return Vec::new();
        }
        let mut accounts = self.store.list_profiles().unwrap_or_default();
        accounts.retain(|p| !crate::profiles::removed_in(&self.store, &p.id));
        let place = |id: &ProfileId| accounts.iter().position(|p| &p.id == id);
        kept.sort_by_key(|id| place(id).unwrap_or(usize::MAX));
        kept.into_iter()
            .map(|account| LegacyIdentity { label: place(&account).map(|at| accounts[at].label.clone()), account })
            .collect()
    }

    /// The user's click moves what was kept for an account to a Git profile: its tabs close, what
    /// it has itself goes unless the user keeps it (then this is refused), and it stays signed in.
    /// All of it moves, or both are as they were.
    pub(super) fn move_legacy(
        &self,
        _click: &BrowserClick,
        account: &ProfileId,
        profile: &GitProfileId,
    ) -> Result<(), CommandError> {
        let target = Identity::Git(profile.clone());
        self.check(&target)?;
        // The start's clean-up comes first: what it deletes is not moved.
        self.sweep_once();
        let _alone = self.folders.alone(&[&data::legacy_folder(account), &target.key()]);
        // What was so at the click may not be any more; from here on it stays so.
        self.check(&target)?;
        if self.kept_legacy(account).is_none() {
            return Err(no_legacy());
        }
        if self.keeps_something(&target)? {
            return Err(CommandError::refused("identityHasData", "this Git profile keeps sign-ins of its own"));
        }
        let in_use = |e: io::Error| {
            tracing::warn!(identity = %target.key(), error = %e, "browser: cannot move an old identity");
            CommandError::refused("browserFolderInUse", "the folder cannot be moved now")
        };
        // Nothing holds a file of it: only then do the profile's pages close.
        let mut moving = data::LegacyMove::begin(&self.root, account, &target, self.waits.step).map_err(in_use)?;
        self.end(&target)?;
        moving.make_room(self.waits.clear).map_err(in_use)?;
        // A profile that was removed meanwhile takes nothing along.
        self.check(&target)?;
        let (before, waited) = (self.stored_prefs(&target)?, self.clear_waits(&target)?);
        // The choice first: what is moved is kept from its first moment on.
        let kept = self.store_prefs(&target, IdentityPrefs { keep_data: true }).and_then(|()| self.cleared(&target));
        let moved = kept.and_then(|()| moving.finish(self.waits.step).map_err(in_use));
        let emptied = match moved {
            Ok(emptied) => emptied,
            Err(e) => {
                self.put_choice_back(&target, before, waited);
                return Err(e);
            }
        };
        // Its row names a folder that is no more; the next start would drop it too.
        if data::legacy_dir(&self.root, account).is_none()
            && let Err(e) = self.store.setting_delete(&legacy_key(account))
        {
            tracing::warn!(error = %e, "browser: cannot drop an old identity's choice");
        }
        tracing::info!(
            identity = %target.key(),
            emptied,
            "browser: the user moved an old identity to a Git profile"
        );
        Ok(())
    }

    /// A move did not happen after all.
    fn put_choice_back(&self, identity: &Identity, before: IdentityPrefs, clear_waited: bool) {
        let note = if clear_waited {
            self.store.setting_set(&clear_key(identity), &true.into()).map_err(CommandError::from)
        } else {
            Ok(())
        };
        if let Err(e) = self.store_prefs(identity, before).and(note) {
            tracing::warn!(identity = %identity.key(), error = %e.message, "browser: cannot put a choice back");
        }
    }

    /// The user's click deletes what was kept for an account.
    pub(super) fn delete_legacy(&self, _click: &BrowserClick, account: &ProfileId) -> Result<(), CommandError> {
        self.sweep_once();
        let _alone = self.folders.alone(&[&data::legacy_folder(account)]);
        self.kept_legacy(account).ok_or_else(no_legacy)?;
        // The choice first: what is still held then goes with the next start.
        self.store.setting_delete(&legacy_key(account))?;
        let dirs = data::legacy_dirs(&self.root, account);
        let left = dirs.iter().filter(|dir| !data::delete_within(dir, self.waits.clear)).count();
        if left > 0 {
            return Err(not_cleared());
        }
        tracing::info!("browser: the user deleted an old identity");
        Ok(())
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
    blocking(move || {
        browser.check(&identity)?;
        browser.set_prefs(&click, &identity, prefs)
    })
    .await
}

/// Moves what an earlier version kept for an AI account to a Git profile (its sign-ins, storage
/// and site answers). The profile's tabs close and what it has itself goes; a profile that keeps
/// sign-ins of its own refuses (`identityHasData`).
#[tauri::command]
#[specta::specta]
pub async fn browser_legacy_move(
    browser: State<'_, Arc<BrowserState>>,
    account: ProfileId,
    profile: GitProfileId,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_legacy_move");
    let browser = Arc::clone(&browser);
    blocking(move || browser.move_legacy(&click, &account, &profile)).await
}

/// Deletes what an earlier version kept for an AI account.
#[tauri::command]
#[specta::specta]
pub async fn browser_legacy_delete(
    browser: State<'_, Arc<BrowserState>>,
    account: ProfileId,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_legacy_delete");
    let browser = Arc::clone(&browser);
    blocking(move || browser.delete_legacy(&click, &account)).await
}
