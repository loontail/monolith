//! How large the pages of a site are shown, in an identity's folder beside its sites' answers: it
//! lives exactly as long as they do. The engine shows and changes it (`monolith_browser::zoom`), in
//! the menu and with a page's own keys and wheel, so what changed is written a moment later.

use std::io;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use monolith_browser::zoom::FILE;
use monolith_browser::{Identity, data};

use super::choices::read_held;
use super::identities::PROFILE_GONE;
use super::{BrowserState, lock};

/// How long changes wait for each other: the wheel makes many.
const WRITE_AFTER: Duration = Duration::from_millis(500);

impl BrowserState {
    fn zoom_file(&self, identity: &Identity) -> Option<PathBuf> {
        (!identity.in_private()).then(|| data::identity_dir(&self.root, identity).map(|d| d.join(FILE)))?
    }

    /// Reads an identity's sizes, once per run and after its data was cleared; for who uses the folder
    /// already.
    pub(super) fn read_zooms(&self, identity: &Identity) -> io::Result<()> {
        let Some(file) = self.zoom_file(identity) else { return Ok(()) };
        let mut loaded = lock(&self.zooms_loaded);
        if loaded.contains(identity) {
            return Ok(());
        }
        // What has to go is not read again, whatever of it is still held.
        if !self.must_go(identity).unwrap_or(false)
            && let Some(text) = read_held(&file)?
        {
            self.zooms.load(identity, &text);
        }
        loaded.insert(identity.clone());
        Ok(())
    }

    /// A page's size changed, perhaps: what did is written soon.
    pub(super) fn zooms_changed(self: &Arc<Self>) {
        if !self.zooms.has_changed() || self.zooms_wait.swap(true, Ordering::AcqRel) {
            return;
        }
        let state = Arc::clone(self);
        let spawned = std::thread::Builder::new().name("browser-zoom".into()).spawn(move || {
            std::thread::sleep(WRITE_AFTER);
            state.zooms_wait.store(false, Ordering::Release);
            for identity in state.zooms.take_changed() {
                state.store_zooms(&identity);
            }
        });
        if let Err(e) = spawned {
            self.zooms_wait.store(false, Ordering::Release);
            tracing::warn!(error = %e, "browser: the sizes of sites are stored with the next change");
        }
    }

    /// Writes an identity's sizes into its folder. What cannot be stored counts for this run.
    pub(super) fn store_zooms(&self, identity: &Identity) {
        let _used = self.folders.together(&identity.key());
        // Its profile was removed meanwhile: nothing of it is written any more.
        if self.check(identity).is_err_and(|e| e.code.as_deref() == Some(PROFILE_GONE)) {
            return;
        }
        self.write_zooms(identity);
    }

    /// The same, for who has the folder already.
    pub(super) fn write_zooms(&self, identity: &Identity) {
        let Some(file) = self.zoom_file(identity) else { return };
        // Sizes that were not read are not written over.
        let written = self.read_zooms(identity).and_then(|()| {
            // One writer at a time, so the last one wrote what is so now.
            let _turn = lock(&self.zooms_loaded);
            self.put(identity, &file, self.zooms.to_json(identity).as_deref())
        });
        if let Err(e) = written {
            tracing::warn!(identity = %identity.key(), error = %e, "browser: cannot store the sizes of sites");
        }
    }
}
