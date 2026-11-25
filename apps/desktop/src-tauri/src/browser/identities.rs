//! Whose sign-ins a tab uses (docs/design/browser.md "Identities"), and what happens to each
//! identity's folder.
//!
//! - An identity whose profile is not listed ([`super::profiles`]) opens nothing, and its folder
//!   goes. What a removed profile leaves in the pane is ended by [`BrowserState::retire`].
//! - Whatever deletes a folder has it alone for as long as it takes, its checks included
//!   ([`super::folders`]).

use std::time::Duration;

use monolith_browser::data::{self, Retention};
use monolith_browser::{BrowserClick, Identity};
use monolith_core::BrowserProfileId;
use monolith_store::StoreError;

use super::folders::Together;
use super::{BrowserState, engine_error, lock};
use crate::runtime::{CommandError, CommandErrorKind};

/// What has to go and has not yet ("Clear data", or a start that could not delete it): this and the
/// identity's folder.
const CLEAR_PREFIX: &str = "browser.clear.";

fn clear_key(identity: &Identity) -> String {
    format!("{CLEAR_PREFIX}{}", identity.key())
}

/// Files of an ended browser are still held.
fn not_cleared() -> CommandError {
    CommandError::new(CommandErrorKind::Platform, Some("browserNotCleared"), "some files are still held")
}

fn no_folder() -> CommandError {
    CommandError::invalid("the profile id is not a folder name")
}

impl BrowserState {
    /// An identity the UI may name: Private, or a browser profile that exists.
    pub(super) fn check(&self, identity: &Identity) -> Result<(), CommandError> {
        match identity {
            Identity::Private => Ok(()),
            Identity::LocalPages | Identity::LocalWeb(_) => {
                Err(CommandError::invalid("local pages have their own identity"))
            }
            Identity::Profile(id) => self.profile(id).map(drop),
        }
    }

    /// What happens to each identity's folder, as things are when it is asked. Unknown (left alone)
    /// when the database cannot say; a profile that is gone keeps nothing, and its folder goes.
    pub(super) fn retention(&self) -> impl Fn(&Identity) -> Retention + use<'_> {
        move |identity| {
            let Some(id) = identity.profile() else { return Retention::Wipe };
            let Ok(listed) = self.profiles.list() else {
                let cleared = lock(&self.unfinished).contains(identity);
                return if cleared { Retention::Wipe } else { Retention::Unknown };
            };
            let Some(profile) = listed.iter().find(|p| p.id == *id) else { return Retention::Remove };
            match self.must_go(identity) {
                // Whatever the user keeps from then on.
                Ok(true) => Retention::Wipe,
                Ok(false) if profile.keep_data => Retention::Keep,
                Ok(false) => Retention::Wipe,
                Err(_) => Retention::Unknown,
            }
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
        self.zooms.clear(identity);
        lock(&self.zooms_loaded).remove(identity);
        ended
    }

    /// The identity's folder, for a tab that opens: a profile's only while it is listed, and
    /// with nothing in it that has to go.
    pub(super) fn use_folder(&self, identity: &Identity) -> Result<Together<'_>, CommandError> {
        let name = identity.key();
        loop {
            let used = self.folders.together(&name);
            if identity.profile().is_none() {
                return Ok(used);
            }
            self.check(identity)?;
            self.ask_again(identity);
            if !self.must_go(identity)? {
                return Ok(used);
            }
            drop(used);
            let dir = data::identity_dir(&self.root, identity).ok_or_else(no_folder)?;
            let _alone = self.folders.alone(&name);
            if !self.must_go(identity)? {
                continue;
            }
            // A browser that did not answer when it was asked to end may have gone on.
            self.end(identity)?;
            if !data::wipe_within(&dir, self.waits.exit) {
                return Err(not_cleared());
            }
            // While it is noted, the exit deletes what comes next: nothing opens then.
            self.has_gone(identity)?;
        }
    }

    /// The start's sweep did not know whether the identity's data is kept: what is so now decides,
    /// once, before the first page opens on it.
    fn ask_again(&self, identity: &Identity) {
        let mut unknown = lock(&self.unknown);
        if unknown.remove(identity) && (self.retention())(identity) == Retention::Wipe {
            let _ = self.has_to_go(identity);
        }
    }

    /// The user's click ends the identity's browser and deletes its data.
    pub(super) fn clear(&self, _click: &BrowserClick, identity: &Identity) -> Result<(), CommandError> {
        let dir = data::identity_dir(&self.root, identity).ok_or_else(no_folder)?;
        // Before anything is waited for: what the app's end cuts off, what is still held, and what
        // a browser writes that does not end, is deleted before the identity opens again, or by
        // the next exit or start. Also when the user keeps its data: they cleared this.
        let _ = self.has_to_go(identity);
        self.sweep_once();
        let _alone = self.folders.alone(&identity.key());
        // Who had the folder until now may have finished what was noted.
        let noted = self.has_to_go(identity);
        self.end(identity)?;
        if !data::wipe_within(&dir, self.waits.clear) {
            // Not stored: after this run nothing finishes it.
            noted?;
            return Err(not_cleared());
        }
        if let Err(e) = self.has_gone(identity) {
            // It has. What it costs is an empty wipe before the identity opens again.
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot note that a clear is over");
        }
        tracing::info!(identity = %identity.key(), "browser: the user cleared an identity");
        Ok(())
    }

    /// The identity's data has to go, whatever is kept from then on. In this run that counts also
    /// when it cannot be stored. (An InPrivate identity's goes in any case.)
    pub(super) fn has_to_go(&self, identity: &Identity) -> Result<(), StoreError> {
        if identity.in_private() {
            return Ok(());
        }
        lock(&self.unfinished).insert(identity.clone());
        let noted = self.store.setting_set(&clear_key(identity), &true.into());
        if let Err(e) = &noted {
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot note that data has to go");
        }
        noted
    }

    /// Nothing is left of it.
    pub(super) fn has_gone(&self, identity: &Identity) -> Result<(), StoreError> {
        let key = clear_key(identity);
        if self.store.setting_get(&key)?.is_some() {
            self.store.setting_delete(&key)?;
        }
        lock(&self.unfinished).remove(identity);
        Ok(())
    }

    /// Something of the identity's data has to go and has not yet.
    pub(super) fn must_go(&self, identity: &Identity) -> Result<bool, StoreError> {
        Ok(lock(&self.unfinished).contains(identity) || self.store.setting_get(&clear_key(identity))?.is_some())
    }

    /// A profile was removed: its tabs close, its browser ends, and its folder goes. Call it off the
    /// UI thread, once the profile is not listed any more, so that no tab opens as it again. No
    /// click: removing the profile was one. What cannot be deleted now goes when the app starts
    /// again, because the profile is not listed then either.
    pub(super) fn retire(&self, id: &BrowserProfileId) -> Result<(), CommandError> {
        let identity = Identity::Profile(id.clone());
        let Some(dir) = data::identity_dir(&self.root, &identity) else { return Ok(()) };
        self.sweep_once();
        let _alone = self.folders.alone(&identity.key());
        // Each of these is done whatever becomes of the others.
        let ended = self.end(&identity);
        let noted = self.has_gone(&identity);
        let gone = data::delete_within(&dir, self.waits.clear);
        ended?;
        noted?;
        if !gone {
            return Err(not_cleared());
        }
        tracing::info!(identity = %identity.key(), "browser: a profile was removed");
        Ok(())
    }
}
