//! Where an identity's browsing data lives, and the tabs' compiled content rules.
//!
//! - **A browser profile** has a persistent WebKit data store (`dataStoreForIdentifier:`) whose
//!   identifier is written in the identity's folder ([`STORE_FILE`]). WebKit keeps the store in
//!   its own place, outside that folder, so the file ties the two: what clears or deletes the
//!   folder (`crate::data`) takes the identifier with it, the next start of the identity makes a
//!   new store, and [`collect`] removes every store of Monolith's that no folder names. It runs
//!   whenever a profile's store is opened, and the engine's shutdown removes the stores of the
//!   identities whose data does not stay (those it is given no grace for).
//! - **Private and local pages** have a non-persistent store each, which writes nothing to disk
//!   and goes with its last tab's identity.
//!
//! Monolith's identifiers carry a tag ([`TAG`]) in their first bytes, so that [`collect`] never
//! touches a store that something else in the process made.

use std::cell::Cell;
use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::Path;
use std::rc::Rc;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::{AnyThread, MainThreadMarker};
use objc2_foundation::{NSArray, NSError, NSString, NSURL, NSUUID};
use objc2_web_kit::{WKContentRuleList, WKContentRuleListStore, WKWebsiteDataStore};

use super::once;
use crate::data;
use crate::engine::{EngineError, EngineResult};
use crate::identity::Identity;

/// The file in a profile's folder that names its WebKit store.
pub const STORE_FILE: &str = "webkit-store";
/// The folder under the data root where WebKit keeps the compiled rules (emptied at the engine's
/// first use).
pub const RULES_DIR: &str = "webkit-rules";
/// The first bytes of every identifier Monolith makes ("MONO").
const TAG: [u8; 4] = *b"MONO";

/// A new identifier: the tag, then random bytes (a version 4 UUID otherwise).
pub fn new_identifier() -> Option<String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).ok()?;
    b[..4].copy_from_slice(&TAG);
    b[6] = 0x40 | (b[6] & 0x0f);
    b[8] = 0x80 | (b[8] & 0x3f);
    let hex: String = b.iter().map(|x| format!("{x:02X}")).collect();
    Some(format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]))
}

/// Whether an identifier is one Monolith made, in the spelling NSUUID gives.
pub fn is_ours(id: &str) -> bool {
    let tag: String = TAG.iter().map(|x| format!("{x:02X}")).collect();
    id.len() == 36
        && id.to_ascii_uppercase().starts_with(&tag)
        && id
            .chars()
            .enumerate()
            .all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() })
}

/// The identifier a profile's folder names, made and written when there is none (or one that is
/// not Monolith's).
pub fn read_or_create(dir: &Path) -> io::Result<String> {
    let file = dir.join(STORE_FILE);
    if fs::symlink_metadata(&file).is_ok_and(|m| m.file_type().is_file())
        && let Ok(text) = fs::read_to_string(&file)
        && is_ours(text.trim())
    {
        return Ok(text.trim().to_ascii_uppercase());
    }
    let id = new_identifier().ok_or_else(|| io::Error::other("no random bytes"))?;
    // A link in its place is replaced, never followed.
    if fs::symlink_metadata(&file).is_ok() {
        fs::remove_file(&file)?;
    }
    fs::write(&file, &id)?;
    Ok(id)
}

/// The identifiers the identities' folders under `root` name now.
pub fn named(root: &Path) -> BTreeSet<String> {
    named_by(root).into_iter().map(|(_, id)| id).collect()
}

/// The identities whose folders under `root` name a store, and its identifier.
pub fn named_by(root: &Path) -> Vec<(Identity, String)> {
    let identities = data::identities(root).unwrap_or_default();
    let read = |dir: &Path| {
        let file = dir.join(STORE_FILE);
        let plain = fs::symlink_metadata(&file).is_ok_and(|m| m.file_type().is_file());
        plain.then(|| fs::read_to_string(&file).ok()).flatten().map(|t| t.trim().to_ascii_uppercase())
    };
    identities
        .into_iter()
        .filter_map(|i| Some((data::identity_dir(root, &i).and_then(|d| read(&d))?, i)))
        .filter(|(id, _)| is_ours(id))
        .map(|(id, i)| (i, id))
        .collect()
}

/// Empties the folder of the compiled rules: what an earlier run compiled is compiled again.
pub fn clear_rules(root: &Path) -> io::Result<()> {
    let dir = root.join(RULES_DIR);
    match fs::symlink_metadata(&dir) {
        Ok(m) if m.file_type().is_dir() => fs::remove_dir_all(&dir)?,
        Ok(_) => fs::remove_file(&dir)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    fs::create_dir_all(&dir)
}

fn uuid(id: &str) -> Option<Retained<NSUUID>> {
    NSUUID::initWithUUIDString(NSUUID::alloc(), &NSString::from_str(id))
}

/// An identity's store: the persistent one `id` names, or a new non-persistent one.
pub fn store(mtm: MainThreadMarker, id: Option<&str>) -> EngineResult<Retained<WKWebsiteDataStore>> {
    match id {
        Some(id) => {
            let id = uuid(id).ok_or_else(|| EngineError::Folder("the store's identifier".into()))?;
            // SAFETY: a valid, non-zero identifier.
            Ok(unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&id, mtm) })
        }
        // SAFETY: plain constructor on the main thread.
        None => Ok(unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) }),
    }
}

/// Removes a store; `done` hears whether it is gone. One a web view still uses stays.
pub fn remove(mtm: MainThreadMarker, id: &str, done: impl FnOnce(bool) + 'static) {
    let Some(id) = uuid(id) else { return done(false) };
    let done = once(done);
    let block = RcBlock::new(move |error: *mut NSError| {
        if !error.is_null() {
            // SAFETY: WebKit hands a valid error, or none.
            let text = unsafe { &*error }.localizedDescription().to_string();
            tracing::debug!(error = %text, "browser: a data store could not be removed");
        }
        done(error.is_null());
    });
    // SAFETY: a valid identifier and a block that outlives the call.
    unsafe { WKWebsiteDataStore::removeDataStoreForIdentifier_completionHandler(&id, &block, mtm) };
}

/// Removes every store of Monolith's that `keep` does not name; `done` hears when every removal
/// has answered.
pub fn collect(mtm: MainThreadMarker, keep: BTreeSet<String>, done: impl FnOnce() + 'static) {
    let done = Rc::new(once(move |()| done()));
    let block = RcBlock::new(move |ids: std::ptr::NonNull<NSArray<NSUUID>>| {
        // SAFETY: WebKit hands a valid array.
        let ids = unsafe { ids.as_ref() };
        // SAFETY: the completion runs on the main thread.
        let mtm = unsafe { MainThreadMarker::new_unchecked() };
        let gone: Vec<String> = ids
            .iter()
            .map(|id| id.UUIDString().to_string().to_ascii_uppercase())
            .filter(|id| is_ours(id) && !keep.contains(id))
            .collect();
        if gone.is_empty() {
            return done(());
        }
        let left = Rc::new(Cell::new(gone.len()));
        for id in gone {
            tracing::info!("browser: removing a data store no identity keeps");
            let (left, done) = (Rc::clone(&left), Rc::clone(&done));
            remove(mtm, &id, move |_| {
                left.set(left.get().saturating_sub(1));
                if left.get() == 0 {
                    done(());
                }
            });
        }
    });
    // SAFETY: a block that outlives the call.
    unsafe { WKWebsiteDataStore::fetchAllDataStoreIdentifiers(&block, mtm) };
}

/// The store of compiled rules under the data root.
pub fn rule_store(mtm: MainThreadMarker, root: &Path) -> Option<Retained<WKContentRuleListStore>> {
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&root.join(RULES_DIR).to_string_lossy()), true);
    // SAFETY: a file address on the main thread.
    unsafe { WKContentRuleListStore::storeWithURL(Some(&url), mtm) }
}

/// The identifier of a list of rules within this run: the same rules, the same list.
pub fn rules_id(json: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    json.hash(&mut h);
    format!("monolith-{:016x}-{}", h.finish(), json.len())
}

/// Compiles rules; `then` gets the list on the main thread. Rules WebKit refuses are an error: no
/// tab opens without its guard.
pub fn compile(
    store: &WKContentRuleListStore,
    id: &str,
    json: &str,
    then: impl FnOnce(EngineResult<Retained<WKContentRuleList>>) + 'static,
) {
    let then = once(then);
    let block = RcBlock::new(move |list: *mut WKContentRuleList, error: *mut NSError| {
        // SAFETY: WebKit hands a valid list or a valid error.
        let result = match unsafe { Retained::retain(list) } {
            Some(list) => Ok(list),
            None => {
                let text = if error.is_null() {
                    "no list".to_string()
                } else {
                    // SAFETY: as above.
                    unsafe { &*error }.localizedDescription().to_string()
                };
                tracing::error!(error = %text, "browser: WebKit refused the guard's rules");
                Err(EngineError::Os(format!("the guard's rules were refused: {text}")))
            }
        };
        then(result);
    });
    // SAFETY: strings and a block that outlive the call.
    unsafe {
        store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
            Some(&NSString::from_str(id)),
            Some(&NSString::from_str(json)),
            Some(&block),
        );
    }
}

/// Removes a compiled list from the store (a local page's, when its tab closes).
pub fn forget_rules(store: &WKContentRuleListStore, id: &str) {
    // WebKit calls the completion even when it is declared optional: one that does nothing.
    let done = RcBlock::new(|_: *mut NSError| {});
    // SAFETY: a string and a block that outlive the call.
    unsafe { store.removeContentRuleListForIdentifier_completionHandler(Some(&NSString::from_str(id)), Some(&done)) };
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::BrowserProfileId;

    use super::*;

    #[test]
    fn identifiers_are_tagged_random_and_recognized() {
        let a = new_identifier().unwrap();
        let b = new_identifier().unwrap();
        assert_ne!(a, b);
        assert!(is_ours(&a) && is_ours(&a.to_ascii_lowercase()), "{a}");
        assert!(a.starts_with("4D4F4E4F-"), "{a}");
        assert_eq!(&a[14..15], "4", "version 4");
        // NSUUID reads it back the same.
        assert_eq!(uuid(&a).unwrap().UUIDString().to_string(), a);
        for other in ["", "4D4F4E4F", "12345678-1234-4234-8234-123456789012", "4D4F4E4F-1234-4234-8234-12345678901Z"] {
            assert!(!is_ours(other), "{other}");
        }
    }

    #[test]
    fn a_folder_names_its_store_until_it_is_cleared() {
        let tmp = tempfile::tempdir().unwrap();
        let identity = Identity::Profile(BrowserProfileId::new("ab12cd34"));
        let dir = data::prepare(tmp.path(), &identity).unwrap();
        let id = read_or_create(&dir).unwrap();
        assert_eq!(read_or_create(&dir).unwrap(), id, "kept");
        assert_eq!(named(tmp.path()), BTreeSet::from([id.clone()]));
        // A clear takes the file with the rest, and the next start has another store.
        assert!(data::wipe_within(&dir, std::time::Duration::from_secs(1)));
        assert!(named(tmp.path()).is_empty());
        let next = read_or_create(&dir).unwrap();
        assert_ne!(next, id);
        // Something that is not Monolith's identifier is replaced.
        fs::write(dir.join(STORE_FILE), "not an id").unwrap();
        assert_ne!(read_or_create(&dir).unwrap(), next);
    }

    #[test]
    fn rules_of_the_same_text_have_the_same_identifier() {
        assert_eq!(rules_id("[1]"), rules_id("[1]"));
        assert_ne!(rules_id("[1]"), rules_id("[2]"));
        assert!(rules_id("[]").starts_with("monolith-"));
    }
}
