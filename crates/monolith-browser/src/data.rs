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
//! - **Crash reports** stay in the identity's folder and are never uploaded (C12; the
//!   environment's options say so). Clearing the identity's data deletes them.
//!
//! Only folders whose name is an identity's are touched, links are never followed, and a
//! folder that is a link is refused ([`prepare`]).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use crate::identity::Identity;

/// The engine's folder inside a data folder.
pub const ENGINE_DIR: &str = "EBWebView";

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
    /// Not known now (the settings cannot be read): leave it alone.
    Unknown,
}

/// What a sweep did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SweepReport {
    pub wiped: usize,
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

/// Creates the identity's folder and returns it. Refused when the folder, or the one above it,
/// is a link: the data would go somewhere else.
pub fn prepare(root: &Path, identity: &Identity) -> io::Result<PathBuf> {
    let dir = identity_dir(root, identity)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "the account id is not a folder name"))?;
    fs::create_dir_all(root)?;
    for path in [root, dir.as_path(), &dir.join(ENGINE_DIR)] {
        if is_link(path)? {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "the browser's data folder is a link"));
        }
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

/// Deletes the browsing data in an identity's folder. Returns what could not be deleted.
pub fn wipe(dir: &Path) -> io::Result<usize> {
    if is_link(dir)? {
        // Not ours to empty: remove the link itself.
        return remove_entry(dir).map(|()| 0);
    }
    let mut left = 0;
    for entry in read_dir(dir)? {
        let path = entry.path();
        let is_engine = entry.file_name() == ENGINE_DIR && entry.file_type().is_ok_and(|t| t.is_dir());
        if !is_engine {
            left += usize::from(remove_entry(&path).is_err());
            continue;
        }
        for inner in read_dir(&path)? {
            let name = inner.file_name();
            let component = COMPONENTS.iter().any(|c| name == *c) && inner.file_type().is_ok_and(|t| t.is_dir());
            if !component {
                left += usize::from(remove_entry(&inner.path()).is_err());
            }
        }
    }
    Ok(left)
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

/// Deletes an identity's folder entirely (Delete identity, W4-08b).
pub fn delete(root: &Path, identity: &Identity) -> io::Result<()> {
    match identity_dir(root, identity) {
        Some(dir) => remove_entry(&dir),
        None => Ok(()),
    }
}

/// Deletes crash reports older than [`CRASH_REPORT_AGE`], the oldest beyond
/// [`MAX_CRASH_REPORTS`], and what was attached to any.
pub fn prune_crash_reports(dir: &Path, now: SystemTime) {
    let crashes = dir.join(ENGINE_DIR).join("Crashpad");
    for entry in read_dir(&crashes.join("attachments")).unwrap_or_default() {
        let _ = remove_entry(&entry.path());
    }
    let mut reports: Vec<(SystemTime, u64, PathBuf)> = read_dir(&crashes.join("reports"))
        .unwrap_or_default()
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

/// Every identity folder under `root` gets what `retention` says. Other entries stay.
pub fn sweep(root: &Path, retention: impl Fn(&Identity) -> Retention, now: SystemTime) -> io::Result<SweepReport> {
    let mut report = SweepReport::default();
    if is_link(root)? {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "the browser's data folder is a link"));
    }
    for entry in read_dir(root)? {
        let Some(identity) = entry.file_name().to_str().and_then(Identity::from_folder) else { continue };
        let dir = entry.path();
        let what = if identity.in_private() { Retention::Wipe } else { retention(&identity) };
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
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::ProfileId;

    use super::*;

    fn account(id: &str) -> Identity {
        Identity::Account(ProfileId::new(id))
    }

    /// A folder as the runtime leaves it: site data, components, and something new.
    fn fill(root: &Path, identity: &Identity) -> PathBuf {
        let dir = prepare(root, identity).unwrap();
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
        let dir = fill(tmp.path(), &account("ab12cd34"));
        assert_eq!(wipe(&dir).unwrap(), 0);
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
    }

    #[test]
    fn the_sweep_wipes_what_is_not_kept_and_touches_nothing_else() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let (kept, wiped, unknown) = (account("kept1234"), account("gone1234"), account("what1234"));
        for identity in [&kept, &wiped, &unknown, &Identity::Clean, &Identity::LocalPages] {
            fill(root, identity);
        }
        for other in ["import-tmp/x", "notes.txt", "acct-/x", "wv2/Cookies"] {
            let path = root.join(other);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"x").unwrap();
        }
        let retention = |i: &Identity| match i.account().map(ProfileId::as_str) {
            Some("kept1234") => Retention::Keep,
            Some("what1234") => Retention::Unknown,
            // The InPrivate identities are wiped whatever is answered.
            None => Retention::Keep,
            _ => Retention::Wipe,
        };
        let report = sweep(root, retention, SystemTime::now()).unwrap();
        assert_eq!(report, SweepReport { wiped: 3, kept: 1, skipped: 1, failed: 0 });
        let cookies = r"EBWebView/WV2Profile_account/Network/Cookies";
        for (identity, left) in [
            (&kept, true),
            (&unknown, true),
            (&wiped, false),
            (&Identity::Clean, false),
            (&Identity::LocalPages, false),
        ] {
            assert_eq!(identity_dir(root, identity).unwrap().join(cookies).exists(), left, "{identity:?}");
        }
        for other in ["import-tmp/x", "notes.txt", "acct-/x", "wv2/Cookies"] {
            assert!(root.join(other).exists(), "{other}");
        }
    }

    #[test]
    fn kept_identities_lose_only_old_crash_reports() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = fill(tmp.path(), &account("kept1234"));
        let before = files(&dir).len();
        sweep(tmp.path(), |_| Retention::Keep, SystemTime::now()).unwrap();
        assert_eq!(files(&dir).len(), before);
        let later = SystemTime::now() + CRASH_REPORT_AGE + Duration::from_secs(60);
        sweep(tmp.path(), |_| Retention::Keep, later).unwrap();
        assert_eq!(files(&dir).len(), before - 1);
        assert!(!dir.join("EBWebView/Crashpad/reports/a.dmp").exists());
    }

    /// C12: crash reports stay in the identity's folder, in a bounded amount, and go with its
    /// data. (The environment's option that keeps them here is checked in `windows`.)
    #[test]
    fn crash_reports_are_bounded_and_go_with_the_data() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = prepare(tmp.path(), &account("kept1234")).unwrap();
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
        sweep(tmp.path(), |_| Retention::Keep, now).unwrap();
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
        let dir = fill(tmp.path(), &account("ab12cd34"));
        let path = dir.join("EBWebView/WV2Profile_account/Network/Cookies");
        let mut p = fs::metadata(&path).unwrap().permissions();
        p.set_readonly(true);
        fs::set_permissions(&path, p).unwrap();
        assert!(wipe_within(&dir, Duration::from_secs(1)));
        delete(tmp.path(), &account("ab12cd34")).unwrap();
        assert!(!dir.exists());
        delete(tmp.path(), &account("ab12cd34")).unwrap();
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
        junction(&root.join("acct-ab12cd34"), &outside);
        assert!(prepare(&root, &account("ab12cd34")).is_err());
        assert_eq!(sweep(&root, |_| Retention::Wipe, SystemTime::now()).unwrap().wiped, 1);
        assert!(!root.join("acct-ab12cd34").exists());
        assert!(outside.join("precious.txt").exists());
        // A junction inside, one posing as a component included.
        let dir = fill(&root, &account("ab12cd35"));
        junction(&dir.join("EBWebView").join("hyphen-data"), &outside);
        junction(&dir.join("EBWebView").join("WV2Profile_account").join("link"), &outside);
        assert_eq!(wipe(&dir).unwrap(), 0);
        assert!(!dir.join("EBWebView").join("hyphen-data").exists());
        assert!(outside.join("precious.txt").exists());
        // The engine folder itself, and the root.
        let dir = prepare(&root, &account("ab12cd36")).unwrap();
        junction(&dir.join(ENGINE_DIR), &outside);
        assert!(prepare(&root, &account("ab12cd36")).is_err());
        assert_eq!(wipe(&dir).unwrap(), 0);
        assert!(outside.join("precious.txt").exists());
        let linked_root = tmp.path().join("linked");
        junction(&linked_root, &outside);
        assert!(prepare(&linked_root, &Identity::Clean).is_err());
        assert!(sweep(&linked_root, |_| Retention::Wipe, SystemTime::now()).is_err());
        assert!(outside.join("precious.txt").exists());
    }
}
