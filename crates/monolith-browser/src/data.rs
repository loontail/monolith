//! The identities' data folders (brief §9.4, §9.5, §9.6; D4; docs/design/browser.md "Data").
//!
//! `<MONOLITH_HOME>\browser\<identity>\` is one engine data folder per identity. The parent has
//! the protected DACL (paths.rs in the desktop) and the agent deny rules.
//!
//! - **Not kept** (the default, and always for the InPrivate identities): the folder's
//!   browsing data goes when the app exits and, because a crash skips that, again when the app
//!   starts ([`sweep`]). Everything is deleted except the runtime's own downloaded components
//!   ([`COMPONENTS`]: certificate lists, DRM and language files; no site data), so the next
//!   start does not fetch about 20 MB again. A folder the list does not know is deleted.
//! - **Kept:** nothing is deleted but crash reports: those older than a week, and the oldest
//!   beyond [`MAX_CRASH_REPORTS`].
//! - **Gone:** the folder of a Git profile that no longer exists is deleted whole.
//! - **Crash reports** stay in the identity's folder and are never uploaded (C12; the
//!   environment's options say so). Clearing the identity's data deletes them.
//! - **Earlier versions** had one identity per AI account (`acct-<account id>`) and a `clean`
//!   one. No engine opens these folders again: the sweep deletes them, except an account's that
//!   the user chose to keep, which stays until the user moves it to a Git profile
//!   ([`LegacyMove`]) or deletes it.
//!
//! Only folders whose name is an identity's, or was one's, are touched, links are never
//! followed, and a folder that is a link is refused ([`prepare`]).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use monolith_core::ProfileId;

use crate::identity::Identity;

/// The engine's folder inside a data folder.
pub const ENGINE_DIR: &str = "EBWebView";

/// The folder of the identity earlier versions called clean.
const OLD_CLEAN: &str = "clean";
/// The folders of earlier versions' identities, one per AI account.
const OLD_ACCOUNT_PREFIX: &str = "acct-";
/// Before the name of one that is on its way to a Git profile ([`LegacyMove`]).
const MOVING_PREFIX: &str = "moving-";
/// Before the name of a profile's folder that made room for one: it goes.
const ASIDE_PREFIX: &str = "aside-";

/// The runtime's component folders (spike-s8 2.3 and the W4-08a listing): downloaded by the
/// runtime, the same for every user, without site data.
pub const COMPONENTS: &[&str] = &[
    "AutoLaunchProtocolsComponent",
    "CertificateRevocation",
    "MEIPreload",
    "OriginTrials",
    "PKIMetadata",
    "Speech Recognition",
    "Subresource Filter",
    "Trust Protection Lists",
    "TrustTokenKeyCommitments",
    "WidevineCdm",
    "component_crx_cache",
    "hyphen-data",
];

/// Crash reports of a kept identity are deleted after this (brief §9.5).
pub const CRASH_REPORT_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// The most an identity's crash reports may take together; the oldest go first.
pub const MAX_CRASH_REPORTS: u64 = 32 << 20;

/// What happens to an identity's folder when the app starts or exits.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Retention {
    /// The user chose to keep it.
    Keep,
    /// Delete its browsing data.
    Wipe,
    /// Nothing opens it any more: delete the folder.
    Remove,
    /// Not known now (the settings cannot be read): leave it alone.
    Unknown,
}

/// What a sweep did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SweepReport {
    pub wiped: usize,
    pub removed: usize,
    pub kept: usize,
    pub skipped: usize,
    /// Identities with something left that could not be deleted.
    pub failed: usize,
}

/// The data folder of an identity.
pub fn identity_dir(root: &Path, identity: &Identity) -> Option<PathBuf> {
    Some(root.join(identity.folder()?))
}

fn is_link(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(meta.file_type().is_symlink()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// A folder that is really there, not a link to one.
fn is_plain_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_dir())
}

fn invalid(what: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, what)
}

fn refuse_link(path: &Path) -> io::Result<()> {
    if is_link(path)? { Err(invalid("the browser's data folder is a link")) } else { Ok(()) }
}

/// Creates the identity's folder and returns it. Refused when the folder, or the one above it,
/// is a link: the data would go somewhere else.
pub fn prepare(root: &Path, identity: &Identity) -> io::Result<PathBuf> {
    let dir = identity_dir(root, identity).ok_or_else(|| invalid("the identity has no folder name"))?;
    fs::create_dir_all(root)?;
    for path in [root, dir.as_path(), &dir.join(ENGINE_DIR)] {
        refuse_link(path)?;
    }
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Removes one entry without following it.
fn remove_entry(path: &Path) -> io::Result<()> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    let kind = meta.file_type();
    if kind.is_dir() {
        return fs::remove_dir_all(path);
    }
    if kind.is_symlink() {
        // A folder link is removed as a folder, a file link as a file; neither is followed.
        return fs::remove_dir(path).or_else(|_| fs::remove_file(path));
    }
    if meta.permissions().readonly() {
        let mut p = meta.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        p.set_readonly(false);
        fs::set_permissions(path, p)?;
    }
    fs::remove_file(path)
}

/// The browsing data in an identity's folder: everything but the runtime's components.
fn browsing_data(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut out = Vec::new();
    for entry in read_dir(dir)? {
        let is_engine = entry.file_name() == ENGINE_DIR && entry.file_type().is_ok_and(|t| t.is_dir());
        if !is_engine {
            out.push(entry.path());
            continue;
        }
        for inner in read_dir(&entry.path())? {
            let name = inner.file_name();
            let component = COMPONENTS.iter().any(|c| name == *c) && inner.file_type().is_ok_and(|t| t.is_dir());
            if !component {
                out.push(inner.path());
            }
        }
    }
    Ok(out)
}

/// Whether an identity's folder holds browsing data (one that cannot be read counts as if; a link
/// holds none).
pub fn holds_data(dir: &Path) -> bool {
    is_plain_dir(dir) && !browsing_data(dir).is_ok_and(|data| data.is_empty())
}

/// Deletes the browsing data in an identity's folder. Returns what could not be deleted.
pub fn wipe(dir: &Path) -> io::Result<usize> {
    if is_link(dir)? {
        // Not ours to empty: remove the link itself.
        return remove_entry(dir).map(|()| 0);
    }
    Ok(browsing_data(dir)?.iter().filter(|path| remove_entry(path).is_err()).count())
}

fn read_dir(dir: &Path) -> io::Result<Vec<fs::DirEntry>> {
    match fs::read_dir(dir) {
        Ok(entries) => entries.collect(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

/// [`wipe`], again until nothing is left or `within` has passed: the engine's processes may
/// still hold a file for a moment after they were ended.
pub fn wipe_within(dir: &Path, within: Duration) -> bool {
    let start = Instant::now();
    loop {
        match wipe(dir) {
            Ok(0) => return true,
            Ok(_) | Err(_) if start.elapsed() < within => std::thread::sleep(Duration::from_millis(50)),
            Ok(_) | Err(_) => return false,
        }
    }
}

/// Deletes an identity's folder entirely, the components too, again until it is gone or
/// `within` has passed. A link is removed as one.
pub fn delete_within(dir: &Path, within: Duration) -> bool {
    let start = Instant::now();
    loop {
        // The wipe goes past what is held, so as much as possible is gone either way.
        let empty = !is_plain_dir(dir) || matches!(wipe(dir), Ok(0));
        if empty && remove_entry(dir).is_ok() {
            return true;
        }
        if start.elapsed() >= within {
            return false;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// The AI account whose identity an earlier version kept in a folder of this name, or whose is on
/// its way to a Git profile in it.
pub fn legacy_account(name: &str) -> Option<ProfileId> {
    let name = name.strip_prefix(MOVING_PREFIX).unwrap_or(name);
    let id = ProfileId::new(name.strip_prefix(OLD_ACCOUNT_PREFIX)?);
    id.is_valid().then_some(id)
}

/// The name of the folder of an account's old identity.
pub fn legacy_folder(account: &ProfileId) -> String {
    format!("{OLD_ACCOUNT_PREFIX}{account}")
}

/// The folders of an AI account's old identity that are there: its own, and the one a move that
/// was cut off left it in. (A link is none.)
pub fn legacy_dirs(root: &Path, account: &ProfileId) -> Vec<PathBuf> {
    if !account.is_valid() || is_link(root).unwrap_or(true) {
        return Vec::new();
    }
    let name = legacy_folder(account);
    let names = [name.clone(), format!("{MOVING_PREFIX}{name}")];
    names.into_iter().map(|n| root.join(n)).filter(|dir| is_plain_dir(dir)).collect()
}

/// The folder of an AI account's old identity, when there is one.
pub fn legacy_dir(root: &Path, account: &ProfileId) -> Option<PathBuf> {
    legacy_dirs(root, account).into_iter().next()
}

/// The AI accounts whose old identity is still there.
pub fn legacy_accounts(root: &Path) -> io::Result<Vec<ProfileId>> {
    let mut accounts: Vec<ProfileId> = read_dir(root)?
        .iter()
        .filter_map(|e| legacy_account(e.file_name().to_str()?))
        .filter(|account| legacy_dir(root, account).is_some())
        .collect();
    accounts.sort();
    accounts.dedup();
    Ok(accounts)
}

/// What a profile's folder that made room for an old identity is called, until it is deleted.
pub fn aside_dir(root: &Path, identity: &Identity) -> Option<PathBuf> {
    Some(root.join(format!("{ASIDE_PREFIX}{}", identity.folder()?)))
}

fn is_aside(name: &str) -> bool {
    name.strip_prefix(ASIDE_PREFIX).and_then(Identity::from_folder).is_some()
}

/// Renames a folder to a name nothing has, again until it is done or `within` has passed:
/// something may hold a file in it for a moment.
fn rename_within(from: &Path, to: &Path, within: Duration) -> io::Result<()> {
    let start = Instant::now();
    loop {
        match fs::symlink_metadata(to) {
            Ok(_) => return Err(io::Error::from(io::ErrorKind::AlreadyExists)),
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            Err(_) => {}
        }
        match fs::rename(from, to) {
            Err(e) if e.kind() != io::ErrorKind::NotFound && start.elapsed() < within => {
                std::thread::sleep(Duration::from_millis(50));
            }
            done => return done,
        }
    }
}

/// An AI account's old identity on its way to a Git profile's, as it is: the cookies, the storage
/// and the site answers all move, or nothing changes. Dropped before [`LegacyMove::finish`], the
/// folders are put back; cut off by the app's end, the old identity is still the account's
/// ([`legacy_account`]) and the start deletes only what the profile had.
///
/// The order is what makes it so: the old folder takes a name of its own first, which proves that
/// nothing holds a file in it, and the profile's folder makes room in one step, too.
#[derive(Debug)]
pub struct LegacyMove {
    /// The old identity's folder: where it was, and where it is now.
    from: PathBuf,
    now: PathBuf,
    /// The profile's.
    to: PathBuf,
    aside: PathBuf,
    made_room: bool,
    within: Duration,
    done: bool,
}

impl LegacyMove {
    /// Starts the move; nothing of the profile is touched. Each step waits for what holds a file
    /// until its `within` has passed, and so does giving the move up.
    pub fn begin(root: &Path, account: &ProfileId, to: &Identity, within: Duration) -> io::Result<LegacyMove> {
        let from = legacy_dir(root, account).ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
        let profile = Some(to).filter(|i| !i.in_private());
        let dirs = profile.and_then(|i| Some((identity_dir(root, i)?, aside_dir(root, i)?)));
        let (to, aside) = dirs.ok_or_else(|| invalid("not the identity of a Git profile"))?;
        let moving = root.join(format!("{MOVING_PREFIX}{}", legacy_folder(account)));
        let now = if fs::symlink_metadata(&moving).is_ok() {
            // A move that was cut off left one there. It is this one, or it stays the account's.
            from.clone()
        } else {
            rename_within(&from, &moving, within)?;
            moving
        };
        Ok(LegacyMove { from, now, to, aside, made_room: false, within, done: false })
    }

    /// Sets what the profile has aside. Its browser has ended.
    pub fn make_room(&mut self, within: Duration) -> io::Result<()> {
        // What an earlier move left.
        if !delete_within(&self.aside, within) {
            return Err(io::Error::from(io::ErrorKind::AlreadyExists));
        }
        match rename_within(&self.to, &self.aside, within) {
            Ok(()) => self.made_room = true,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        Ok(())
    }

    /// The old identity becomes the profile's, and what that had is deleted. `false`: something
    /// of it is held, and goes with the next start.
    pub fn finish(mut self, within: Duration) -> io::Result<bool> {
        rename_within(&self.now, &self.to, within)?;
        self.done = true;
        Ok(delete_within(&self.aside, within))
    }
}

impl Drop for LegacyMove {
    fn drop(&mut self) {
        if self.done {
            return;
        }
        if self.made_room
            && let Err(e) = rename_within(&self.aside, &self.to, self.within)
        {
            tracing::warn!(error = %e, "browser: cannot put a profile's folder back");
        }
        if self.now != self.from
            && let Err(e) = rename_within(&self.now, &self.from, self.within)
        {
            tracing::warn!(error = %e, "browser: cannot put an old identity back; it waits under the name of its move");
        }
    }
}

/// The entries of a folder inside an identity's that is really there.
fn read_plain_dir(dir: &Path) -> Vec<fs::DirEntry> {
    if is_plain_dir(dir) { read_dir(dir).unwrap_or_default() } else { Vec::new() }
}

/// Deletes crash reports older than [`CRASH_REPORT_AGE`], the oldest beyond
/// [`MAX_CRASH_REPORTS`], and what was attached to any.
pub fn prune_crash_reports(dir: &Path, now: SystemTime) {
    let engine = dir.join(ENGINE_DIR);
    let crashes = engine.join("Crashpad");
    // Behind a link they are not this identity's.
    if ![dir, engine.as_path(), crashes.as_path()].into_iter().all(is_plain_dir) {
        return;
    }
    for entry in read_plain_dir(&crashes.join("attachments")) {
        let _ = remove_entry(&entry.path());
    }
    let mut reports: Vec<(SystemTime, u64, PathBuf)> = read_plain_dir(&crashes.join("reports"))
        .iter()
        .map(|e| {
            let meta = e.metadata().ok();
            let time = meta.as_ref().and_then(|m| m.modified().ok()).unwrap_or(SystemTime::UNIX_EPOCH);
            (time, meta.map_or(0, |m| m.len()), e.path())
        })
        .collect();
    // Newest first: what fits stays.
    reports.sort_by_key(|r| std::cmp::Reverse(r.0));
    let mut kept = 0u64;
    for (time, size, path) in reports {
        kept = kept.saturating_add(size);
        let old = now.duration_since(time).is_ok_and(|age| age > CRASH_REPORT_AGE);
        if old || kept > MAX_CRASH_REPORTS {
            let _ = remove_entry(&path);
        }
    }
}

/// Every identity folder under `root` gets what `retention` says, and every folder of an earlier
/// version's identity goes unless `legacy` keeps this one of its account. Other entries stay.
pub fn sweep(
    root: &Path,
    retention: impl Fn(&Identity) -> Retention,
    legacy: impl Fn(&ProfileId, &Path) -> Retention,
    now: SystemTime,
) -> io::Result<SweepReport> {
    let mut report = SweepReport::default();
    refuse_link(root)?;
    for entry in read_dir(root)? {
        let (name, dir) = (entry.file_name(), entry.path());
        let Some(name) = name.to_str() else { continue };
        let what = match (Identity::from_folder(name), legacy_account(name)) {
            (Some(identity), _) if identity.in_private() => Retention::Wipe,
            (Some(identity), _) => retention(&identity),
            (None, Some(account)) => match legacy(&account, &dir) {
                // Nothing fills it again, so nothing of it is worth staying; a link is none.
                Retention::Wipe => Retention::Remove,
                Retention::Keep if !is_plain_dir(&dir) => Retention::Remove,
                other => other,
            },
            (None, None) if name == OLD_CLEAN || is_aside(name) => Retention::Remove,
            (None, None) => continue,
        };
        match what {
            Retention::Keep => {
                prune_crash_reports(&dir, now);
                report.kept += 1;
            }
            Retention::Unknown => report.skipped += 1,
            Retention::Wipe => match wipe(&dir) {
                Ok(0) => report.wiped += 1,
                Ok(_) | Err(_) => report.failed += 1,
            },
            Retention::Remove if delete_within(&dir, Duration::ZERO) => report.removed += 1,
            Retention::Remove => report.failed += 1,
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::GitProfileId;

    use super::*;

    fn profile(id: &str) -> Identity {
        Identity::Git(GitProfileId::new(id))
    }

    fn account(id: &str) -> ProfileId {
        ProfileId::new(id)
    }

    /// No folder of an earlier version is expected.
    fn none(_: &ProfileId, _: &Path) -> Retention {
        panic!("there is no old identity here")
    }

    /// A folder as the runtime leaves it: site data, components, and something new.
    fn fill(root: &Path, identity: &Identity) -> PathBuf {
        fill_dir(prepare(root, identity).unwrap())
    }

    fn fill_dir(dir: PathBuf) -> PathBuf {
        for file in [
            r"EBWebView/WV2Profile_account/Network/Cookies",
            r"EBWebView/WV2Profile_account/Local Storage/leveldb/000003.log",
            r"EBWebView/Default/Preferences",
            r"EBWebView/Local State",
            r"EBWebView/Crashpad/reports/a.dmp",
            r"EBWebView/ShaderCache/data_0",
            r"EBWebView/SomethingNew/site.db",
            r"EBWebView/Subresource Filter/Unindexed Rules/10.0/rules",
            r"EBWebView/WidevineCdm/latest",
            r"EBWebView/component_crx_cache/x",
            r"stray.txt",
        ] {
            let path = dir.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"x").unwrap();
        }
        dir
    }

    fn files(dir: &Path) -> Vec<String> {
        fn walk(base: &Path, dir: &Path, out: &mut Vec<String>) {
            for e in fs::read_dir(dir).unwrap().map(Result::unwrap) {
                if e.file_type().unwrap().is_dir() {
                    walk(base, &e.path(), out);
                } else {
                    out.push(e.path().strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/"));
                }
            }
        }
        let mut out = Vec::new();
        walk(dir, dir, &mut out);
        out.sort();
        out
    }

    #[test]
    fn a_wipe_leaves_only_the_runtimes_components() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = fill(tmp.path(), &profile("ab12cd34"));
        assert!(holds_data(&dir));
        assert_eq!(wipe(&dir).unwrap(), 0);
        assert!(!holds_data(&dir), "the components are none");
        assert_eq!(
            files(&dir),
            [
                "EBWebView/Subresource Filter/Unindexed Rules/10.0/rules",
                "EBWebView/WidevineCdm/latest",
                "EBWebView/component_crx_cache/x"
            ]
        );
        assert!(wipe_within(&dir, Duration::ZERO), "again: nothing left to do");
        assert_eq!(wipe(&tmp.path().join("missing")).unwrap(), 0);
        assert!(!holds_data(&tmp.path().join("missing")));
        fs::write(dir.join("sites.json"), b"[]").unwrap();
        assert!(holds_data(&dir));
    }

    #[test]
    fn the_sweep_wipes_what_is_not_kept_and_touches_nothing_else() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let (kept, wiped, unknown) = (profile("kept1234"), profile("left1234"), profile("what1234"));
        let gone = profile("gone1234");
        for identity in [&kept, &wiped, &unknown, &gone, &Identity::Private, &Identity::LocalPages] {
            fill(root, identity);
        }
        let others = [
            "import-tmp/x",
            "notes.txt",
            "git-/x",
            "acct-/x",
            "acct-A/x",
            "clean2/x",
            "wv2/Cookies",
            "moving-/x",
            "moving-git-ab12cd34/x",
            "moving-acct-A/x",
            "aside-/x",
            "aside-acct-ab12cd34/x",
            "aside-git-A/x",
        ];
        for other in others {
            let path = root.join(other);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"x").unwrap();
        }
        let retention = |i: &Identity| match i.git().map(GitProfileId::as_str) {
            Some("kept1234") => Retention::Keep,
            Some("what1234") => Retention::Unknown,
            // The Git profile does not exist any more.
            Some("gone1234") => Retention::Remove,
            // The InPrivate identities are wiped whatever is answered.
            None => Retention::Keep,
            _ => Retention::Wipe,
        };
        let report = sweep(root, retention, none, SystemTime::now()).unwrap();
        assert_eq!(report, SweepReport { wiped: 3, removed: 1, kept: 1, skipped: 1, failed: 0 });
        let cookies = r"EBWebView/WV2Profile_account/Network/Cookies";
        for (identity, left) in [
            (&kept, true),
            (&unknown, true),
            (&wiped, false),
            (&gone, false),
            (&Identity::Private, false),
            (&Identity::LocalPages, false),
        ] {
            assert_eq!(identity_dir(root, identity).unwrap().join(cookies).exists(), left, "{identity:?}");
        }
        // A wiped one's components stay for its next start; a profile that is gone has none.
        assert!(identity_dir(root, &wiped).unwrap().join("EBWebView/WidevineCdm/latest").exists());
        assert!(!identity_dir(root, &gone).unwrap().exists());
        for other in others {
            assert!(root.join(other).exists(), "{other}");
        }
    }

    /// `clean` and an account's identity that was not kept are gone after a start, a kept one
    /// stays until the user decides, and nothing is touched while the database cannot say.
    #[test]
    fn old_identities_go_unless_their_account_was_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let old = |name: &str| fill_dir(root.join(name));
        for name in ["clean", "acct-kept1234", "acct-left1234", "acct-what1234", "acct-default"] {
            old(name);
        }
        // What a move that was cut off left: an old identity under its other name, and what a
        // profile had (that goes).
        for name in ["acct-both1234", "moving-acct-both1234", "moving-acct-left1234", "aside-git-ab12cd34"] {
            old(name);
        }
        let mine = fill(root, &profile("ab12cd34"));
        let legacy = |a: &ProfileId, dir: &Path| match a.as_str() {
            "kept1234" => Retention::Keep,
            // By the folder, when there are two.
            "both1234" if dir.ends_with("moving-acct-both1234") => Retention::Keep,
            "what1234" => Retention::Unknown,
            // Not kept, however that is said.
            "left1234" => Retention::Wipe,
            _ => Retention::Remove,
        };
        let later = SystemTime::now() + CRASH_REPORT_AGE + Duration::from_secs(60);
        let report = sweep(root, |_| Retention::Keep, legacy, later).unwrap();
        assert_eq!(report, SweepReport { wiped: 0, removed: 6, kept: 3, skipped: 1, failed: 0 });
        let there = |name: &str| root.join(name).exists();
        assert!(!there("clean") && !there("acct-left1234") && !there("acct-default"), "whole folders");
        assert!(!there("acct-both1234") && !there("moving-acct-left1234") && !there("aside-git-ab12cd34"));
        assert!(there("moving-acct-both1234/EBWebView/WV2Profile_account/Network/Cookies"));
        assert!(there("acct-kept1234/EBWebView/WV2Profile_account/Network/Cookies"));
        assert!(!there("acct-kept1234/EBWebView/Crashpad/reports/a.dmp"), "its old crash reports went");
        assert!(there("acct-what1234/EBWebView/Crashpad/reports/a.dmp"), "left alone");
        assert!(mine.join("EBWebView/WV2Profile_account/Network/Cookies").exists());
        assert_eq!(
            legacy_accounts(root).unwrap(),
            [account("both1234"), account("kept1234"), account("what1234")],
            "an account once"
        );
        // Without the database: the InPrivate one goes, the accounts' stay.
        old("clean");
        let report = sweep(root, |_| Retention::Unknown, |_, _| Retention::Unknown, SystemTime::now()).unwrap();
        assert_eq!(report, SweepReport { wiped: 0, removed: 1, kept: 0, skipped: 4, failed: 0 });
        assert!(!there("clean") && there("acct-kept1234") && there("acct-what1234"));
        assert!(legacy_accounts(&root.join("missing")).unwrap().is_empty());
    }

    #[test]
    fn a_kept_old_identity_moves_whole_or_not_at_all() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let from = fill_dir(root.join("acct-work1234"));
        fs::write(from.join("sites.json"), b"[]").unwrap();
        let moved = files(&from);
        let to = profile("prof1234");
        let begin = |account_id: &str, to: &Identity| LegacyMove::begin(root, &account(account_id), to, Duration::ZERO);
        // An identity that keeps nothing, an account that has none, a name that is no id.
        let before = files(root);
        for bad in [Identity::Private, Identity::LocalPages, Identity::LocalWeb(1), profile("..")] {
            assert_eq!(begin("work1234", &bad).unwrap_err().kind(), io::ErrorKind::InvalidInput);
        }
        for missing in ["none1234", "", "..", "A"] {
            assert_eq!(begin(missing, &to).unwrap_err().kind(), io::ErrorKind::NotFound, "{missing:?}");
        }
        assert_eq!(files(root), before, "a refusal changes nothing");

        // The profile has something itself: it is there until the move is done, and back when it
        // is given up at any point.
        let target = fill(root, &to);
        fs::write(target.join("own.txt"), b"x").unwrap();
        let before = files(root);
        drop(begin("work1234", &to).unwrap());
        assert_eq!(files(root), before);
        let mut given_up = begin("work1234", &to).unwrap();
        assert!(!from.exists() && target.join("own.txt").exists(), "the old one first");
        assert_eq!(legacy_accounts(root).unwrap(), [account("work1234")], "it is still the account's");
        given_up.make_room(Duration::ZERO).unwrap();
        assert!(!target.exists());
        drop(given_up);
        assert_eq!(files(root), before);
        // Something came in the way: both are put back.
        let mut late = begin("work1234", &to).unwrap();
        late.make_room(Duration::ZERO).unwrap();
        fs::create_dir(&target).unwrap();
        let now = late.now.clone();
        assert_eq!(late.finish(Duration::ZERO).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert!(!now.exists() && from.join("sites.json").exists());
        fs::remove_dir(&target).unwrap();
        fs::rename(aside_dir(root, &to).unwrap(), &target).unwrap();
        assert_eq!(files(root), before, "what was in the way was not touched");

        let mut moving = begin("work1234", &to).unwrap();
        moving.make_room(Duration::ZERO).unwrap();
        assert!(moving.finish(Duration::ZERO).unwrap(), "nothing is left of what the profile had");
        assert!(!from.exists());
        assert_eq!(files(&target), moved);
        assert_eq!(files(root).len(), moved.len(), "and nothing else is there");
        assert!(legacy_accounts(root).unwrap().is_empty());
        assert_eq!(begin("work1234", &to).unwrap_err().kind(), io::ErrorKind::NotFound);
        // A profile without a folder.
        fill_dir(root.join("acct-work1234"));
        let mut moving = begin("work1234", &profile("prof1235")).unwrap();
        moving.make_room(Duration::ZERO).unwrap();
        assert!(moving.finish(Duration::ZERO).unwrap());
        assert!(root.join("git-prof1235/EBWebView/Local State").exists());
    }

    /// The app ends in the middle of a move, at any point: the old identity is still the account's
    /// and moves later, and the start deletes only what the profile had.
    #[test]
    fn a_move_that_was_cut_off_goes_on_later() {
        for made_room in [false, true] {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path();
            let to = profile("prof1234");
            let moved = files(&fill_dir(root.join("acct-work1234")));
            fs::write(fill(root, &to).join("own.txt"), b"x").unwrap();
            let begin = || LegacyMove::begin(root, &account("work1234"), &to, Duration::ZERO).unwrap();
            let mut cut_off = begin();
            if made_room {
                cut_off.make_room(Duration::ZERO).unwrap();
            }
            std::mem::forget(cut_off);
            // The next start.
            let seen = std::cell::RefCell::new(Vec::new());
            let legacy = |a: &ProfileId, dir: &Path| {
                seen.borrow_mut().push((a.clone(), dir.to_path_buf()));
                Retention::Keep
            };
            let report = sweep(root, |_| Retention::Keep, legacy, SystemTime::now()).unwrap();
            assert_eq!((report.kept, report.removed), if made_room { (1, 1) } else { (2, 0) });
            let there = legacy_dir(root, &account("work1234")).unwrap();
            assert_eq!(*seen.borrow(), [(account("work1234"), there.clone())]);
            assert_eq!(legacy_accounts(root).unwrap(), [account("work1234")]);
            assert_eq!(files(&there), moved);
            assert_eq!(identity_dir(root, &to).unwrap().exists(), !made_room);
            assert!(!aside_dir(root, &to).unwrap().exists());
            // Given up again it stays where it is.
            drop(begin());
            assert_eq!(legacy_dir(root, &account("work1234")).unwrap(), there);
            let mut again = begin();
            again.make_room(Duration::ZERO).unwrap();
            assert!(again.finish(Duration::ZERO).unwrap());
            assert_eq!(files(&identity_dir(root, &to).unwrap()), moved);
            assert!(legacy_accounts(root).unwrap().is_empty());
        }
        // Something made the account's folder anew meanwhile (an earlier version): that one moves,
        // and the other is still the account's.
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fill_dir(root.join("moving-acct-work1234"));
        fs::write(fill_dir(root.join("acct-work1234")).join("newer.txt"), b"x").unwrap();
        let mut moving = LegacyMove::begin(root, &account("work1234"), &profile("prof1234"), Duration::ZERO).unwrap();
        moving.make_room(Duration::ZERO).unwrap();
        assert!(moving.finish(Duration::ZERO).unwrap());
        assert!(root.join("git-prof1234/newer.txt").exists());
        assert_eq!(legacy_dirs(root, &account("work1234")), [root.join("moving-acct-work1234")]);
    }

    #[test]
    fn kept_identities_lose_only_old_crash_reports() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = fill(tmp.path(), &profile("kept1234"));
        let before = files(&dir).len();
        sweep(tmp.path(), |_| Retention::Keep, none, SystemTime::now()).unwrap();
        assert_eq!(files(&dir).len(), before);
        let later = SystemTime::now() + CRASH_REPORT_AGE + Duration::from_secs(60);
        sweep(tmp.path(), |_| Retention::Keep, none, later).unwrap();
        assert_eq!(files(&dir).len(), before - 1);
        assert!(!dir.join("EBWebView/Crashpad/reports/a.dmp").exists());
    }

    /// C12: crash reports stay in the identity's folder, in a bounded amount, and go with its
    /// data. (The environment's option that keeps them here is checked in `windows`.)
    #[test]
    fn crash_reports_are_bounded_and_go_with_the_data() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = prepare(tmp.path(), &profile("kept1234")).unwrap();
        let crashes = dir.join("EBWebView/Crashpad");
        fs::create_dir_all(crashes.join("reports")).unwrap();
        fs::create_dir_all(crashes.join("attachments/x")).unwrap();
        fs::write(crashes.join("attachments/x/log"), b"x").unwrap();
        fs::write(crashes.join("metadata"), b"x").unwrap();
        let now = SystemTime::now();
        let report = |name: &str, size: u64, age_minutes: u64| {
            let path = crashes.join("reports").join(name);
            let file = fs::File::create(&path).unwrap();
            // Sparse: the length counts, nothing is written.
            file.set_len(size).unwrap();
            file.set_modified(now - Duration::from_secs(age_minutes * 60)).unwrap();
            path
        };
        let newest = report("new.dmp", 10 << 20, 1);
        let middle = report("mid.dmp", 20 << 20, 5);
        let oldest = report("old.dmp", 10 << 20, 9);
        let huge_and_old = report("huge.dmp", MAX_CRASH_REPORTS * 2, 10);
        sweep(tmp.path(), |_| Retention::Keep, none, now).unwrap();
        assert!(newest.exists() && middle.exists(), "what fits stays");
        assert!(!oldest.exists() && !huge_and_old.exists() && !crashes.join("attachments/x").exists());
        // One that alone is too large does not stay either.
        let huge = report("huge.dmp", MAX_CRASH_REPORTS + 1, 0);
        prune_crash_reports(&dir, now);
        assert!(!huge.exists());
        // Cleared with the identity's data.
        let again = report("again.dmp", 1, 0);
        assert!(wipe_within(&dir, Duration::from_secs(5)));
        assert!(!again.exists() && !crashes.exists());
    }

    #[test]
    fn read_only_files_go_too_and_delete_removes_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = fill(tmp.path(), &profile("ab12cd34"));
        let read_only = |file: &str| {
            let path = dir.join(file);
            let mut p = fs::metadata(&path).unwrap().permissions();
            p.set_readonly(true);
            fs::set_permissions(&path, p).unwrap();
        };
        read_only("EBWebView/WV2Profile_account/Network/Cookies");
        assert!(wipe_within(&dir, Duration::from_secs(1)));
        fill(tmp.path(), &profile("ab12cd34"));
        read_only("EBWebView/WV2Profile_account/Network/Cookies");
        read_only("EBWebView/WidevineCdm/latest");
        assert!(delete_within(&dir, Duration::from_secs(1)));
        assert!(!dir.exists());
        assert!(delete_within(&dir, Duration::ZERO), "again: nothing left to do");
    }

    /// Something holds a file: the rest goes, the folder is not said to be gone, and it goes once
    /// the file is free. A folder that moves stays whole until it is.
    #[cfg(windows)]
    #[test]
    fn a_held_file_is_waited_for() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let cookies = "EBWebView/WV2Profile_account/Network/Cookies";
        // No sharing: nobody else may delete or move it.
        let hold = |dir: &Path| fs::OpenOptions::new().read(true).share_mode(0).open(dir.join(cookies)).unwrap();
        let soon = |held: fs::File| {
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(150));
                drop(held);
            })
        };
        let dir = fill(tmp.path(), &profile("ab12cd34"));
        let held = hold(&dir);
        assert!(!delete_within(&dir, Duration::from_millis(120)));
        assert!(dir.join(cookies).exists() && !dir.join("EBWebView/Local State").exists());
        let freed = soon(held);
        assert!(delete_within(&dir, Duration::from_secs(10)));
        assert!(!dir.exists());
        freed.join().unwrap();

        // A move: of the old identity's file it is proved before anything is touched.
        let (from, to) = (fill_dir(tmp.path().join("acct-work1234")), profile("ab12cd35"));
        let target = fill(tmp.path(), &to);
        let before = files(tmp.path());
        let (briefly, long) = (Duration::from_millis(120), Duration::from_secs(10));
        let begin = |within| LegacyMove::begin(tmp.path(), &account("work1234"), &to, within);
        let held = hold(&from);
        assert!(begin(briefly).is_err());
        assert_eq!(files(tmp.path()), before);
        let freed = soon(held);
        let mut moving = begin(long).unwrap();
        freed.join().unwrap();
        // Of the profile's, with nothing deleted.
        let held = hold(&target);
        assert!(moving.make_room(briefly).is_err());
        drop(moving);
        assert_eq!(files(tmp.path()), before);
        let freed = soon(held);
        let mut moving = begin(long).unwrap();
        moving.make_room(long).unwrap();
        freed.join().unwrap();
        // Of the old one again, since: it is waited for, and given up whole.
        let held = hold(&moving.now);
        let moved = moving.now.clone();
        let refused = std::thread::scope(|scope| {
            let finish = scope.spawn(|| moving.finish(briefly).is_err());
            std::thread::sleep(Duration::from_millis(400));
            assert!(moved.exists(), "not put back while it is held");
            drop(held);
            finish.join().unwrap()
        });
        assert!(refused);
        assert_eq!(files(tmp.path()), before);
        let mut moving = begin(long).unwrap();
        moving.make_room(long).unwrap();
        let freed = soon(hold(&moving.now));
        assert!(moving.finish(long).unwrap());
        freed.join().unwrap();
        assert!(!from.exists() && target.join(cookies).exists());
        // Of what the profile had: the move is done, and the rest goes with the next start.
        fill_dir(from);
        let mut moving = begin(long).unwrap();
        moving.make_room(long).unwrap();
        let aside = moving.aside.clone();
        let held = hold(&aside);
        assert!(!moving.finish(briefly).unwrap());
        assert!(target.join(cookies).exists() && aside.join(cookies).exists());
        drop(held);
        assert_eq!(sweep(tmp.path(), |_| Retention::Keep, none, SystemTime::now()).unwrap().removed, 1);
        assert!(target.join(cookies).exists() && !aside.exists());
    }

    #[cfg(windows)]
    fn junction(link: &Path, target: &Path) {
        let status = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[cfg(windows)]
    #[test]
    fn links_are_refused_and_never_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let outside = tmp.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("precious.txt"), b"x").unwrap();
        let root = tmp.path().join("browser");
        fs::create_dir_all(&root).unwrap();
        // The identity's folder is a junction: refused for use, removed as a link by a wipe.
        junction(&root.join("git-ab12cd34"), &outside);
        assert!(prepare(&root, &profile("ab12cd34")).is_err());
        assert!(!holds_data(&root.join("git-ab12cd34")), "what is behind it is not its own");
        assert_eq!(sweep(&root, |_| Retention::Wipe, none, SystemTime::now()).unwrap().wiped, 1);
        assert!(!root.join("git-ab12cd34").exists());
        assert!(outside.join("precious.txt").exists());
        // Kept: what is behind it is not pruned either.
        let dump = outside.join("EBWebView/Crashpad/reports/a.dmp");
        fs::create_dir_all(dump.parent().unwrap()).unwrap();
        fs::write(&dump, b"x").unwrap();
        junction(&root.join("git-ab12cd34"), &outside);
        let later = SystemTime::now() + CRASH_REPORT_AGE * 2;
        sweep(&root, |_| Retention::Keep, none, later).unwrap();
        assert!(dump.exists());
        fs::remove_dir(root.join("git-ab12cd34")).unwrap();
        // An old identity that is one: none at all, so not moved, and the link goes.
        junction(&root.join("acct-ab12cd34"), &outside);
        assert!(legacy_accounts(&root).unwrap().is_empty());
        let moved = LegacyMove::begin(&root, &account("ab12cd34"), &profile("ab12cd34"), Duration::ZERO);
        assert_eq!(moved.unwrap_err().kind(), io::ErrorKind::NotFound);
        assert_eq!(sweep(&root, |_| Retention::Keep, |_, _| Retention::Keep, later).unwrap().removed, 1);
        assert!(!root.join("acct-ab12cd34").exists());
        junction(&root.join("clean"), &outside);
        assert_eq!(sweep(&root, |_| Retention::Keep, none, later).unwrap().removed, 1);
        assert!(dump.exists() && outside.join("precious.txt").exists());
        // A profile's folder, or one aside, that is one: the link makes room and goes.
        junction(&root.join("git-ab12cd38"), &outside);
        junction(&root.join("aside-git-ab12cd38"), &outside);
        fill_dir(root.join("acct-work1234"));
        let mut moving = LegacyMove::begin(&root, &account("work1234"), &profile("ab12cd38"), Duration::ZERO).unwrap();
        moving.make_room(Duration::ZERO).unwrap();
        assert!(moving.finish(Duration::ZERO).unwrap());
        assert!(is_plain_dir(&root.join("git-ab12cd38")) && !root.join("aside-git-ab12cd38").exists());
        assert!(dump.exists() && outside.join("precious.txt").exists());
        junction(&root.join("aside-git-ab12cd38"), &outside);
        assert_eq!(sweep(&root, |_| Retention::Keep, none, later).unwrap().removed, 1);
        assert!(dump.exists() && outside.join("precious.txt").exists());
        // A junction inside, one posing as a component included.
        let dir = fill(&root, &profile("ab12cd35"));
        junction(&dir.join("EBWebView").join("hyphen-data"), &outside);
        junction(&dir.join("EBWebView").join("WV2Profile_account").join("link"), &outside);
        assert_eq!(wipe(&dir).unwrap(), 0);
        assert!(!dir.join("EBWebView").join("hyphen-data").exists());
        assert!(outside.join("precious.txt").exists());
        // The engine folder itself, and the root.
        let dir = prepare(&root, &profile("ab12cd36")).unwrap();
        junction(&dir.join(ENGINE_DIR), &outside);
        assert!(prepare(&root, &profile("ab12cd36")).is_err());
        assert_eq!(wipe(&dir).unwrap(), 0);
        assert!(outside.join("precious.txt").exists());
        fill_dir(outside.join("acct-work1234"));
        let linked_root = tmp.path().join("linked");
        junction(&linked_root, &outside);
        assert!(prepare(&linked_root, &Identity::Private).is_err());
        assert!(sweep(&linked_root, |_| Retention::Wipe, none, SystemTime::now()).is_err());
        assert_eq!(legacy_dir(&linked_root, &account("work1234")), None);
        assert!(legacy_accounts(&linked_root).unwrap().is_empty());
        let moved = LegacyMove::begin(&linked_root, &account("work1234"), &profile("ab12cd37"), Duration::ZERO);
        assert!(moved.is_err());
        assert!(outside.join("precious.txt").exists());
    }
}
