//! `.worktreeinclude`: a file at the project's checkout root in
//! .gitignore syntax. A new worktree gets a copy of each file that both matches one of
//! its patterns and is ignored by the repository (`.env`, local config), since git does
//! not check those out. Tracked files are already there; untracked files that are not
//! ignored are not copied.
//!
//! Copies are plain files only: a link (or a file reached through a linked folder) is
//! skipped, as is every path the caller protects (the names of hard constraint 2), anything that
//! would leave the worktree, a file the worktree already has, and anything past the caps.

use std::path::{Component, Path, PathBuf};

use crate::links::{EntryKind, kind_of};
use crate::run::{Git, GitError};

pub const INCLUDE_FILE: &str = ".worktreeinclude";
/// Files copied at most.
pub const MAX_FILES: usize = 2_000;
/// Bytes copied at most.
pub const MAX_BYTES: u64 = 256 << 20;
/// Largest `.worktreeinclude` read.
const MAX_INCLUDE_BYTES: u64 = 64 << 10;

/// Why a matching file was not copied.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Skip {
    /// A name of hard constraint 2 (credentials, account files).
    Protected,
    /// A link, or reached through a linked folder.
    Link,
    /// Not a plain relative path inside the checkout.
    Path,
    /// The worktree has it already.
    Exists,
    /// Past [`MAX_FILES`] or [`MAX_BYTES`].
    Cap,
    /// Reading or writing failed.
    Io,
}

impl Skip {
    pub fn code(self) -> &'static str {
        match self {
            Skip::Protected => "protected",
            Skip::Link => "link",
            Skip::Path => "path",
            Skip::Exists => "exists",
            Skip::Cap => "cap",
            Skip::Io => "io",
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CopyReport {
    pub copied: Vec<String>,
    pub skipped: Vec<(String, Skip)>,
    pub bytes: u64,
}

/// The ignored files of `checkout` that `.worktreeinclude` matches, relative with forward
/// slashes; empty without the file. Reads only.
pub fn candidates(git: &Git, checkout: &Path) -> Result<Vec<String>, GitError> {
    let file = checkout.join(INCLUDE_FILE);
    let Ok(meta) = std::fs::symlink_metadata(&file) else { return Ok(Vec::new()) };
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > MAX_INCLUDE_BYTES {
        return Ok(Vec::new());
    }
    let matching = git.untracked_matching(checkout, &file)?;
    if matching.is_empty() {
        return Ok(Vec::new());
    }
    let mut ignored = git.ignored(checkout, &matching)?;
    ignored.sort();
    ignored.dedup();
    Ok(ignored)
}

/// The relative path as plain components, or `None` (absolute, `..`, a drive, a stream).
fn plain_parts(rel: &str) -> Option<Vec<String>> {
    let p = Path::new(rel);
    let mut parts = Vec::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => {
                let s = s.to_str()?;
                if s.contains(':') || s.is_empty() {
                    return None;
                }
                parts.push(s.to_string());
            }
            _ => return None,
        }
    }
    (!parts.is_empty()).then_some(parts)
}

/// Copies `files` (from [`candidates`]) from `checkout` into `worktree`. `protected` gets
/// each relative path (forward slashes) and refuses the names of hard constraint 2.
pub fn copy(checkout: &Path, worktree: &Path, files: &[String], protected: &dyn Fn(&str) -> bool) -> CopyReport {
    let mut report = CopyReport::default();
    for rel in files {
        let rel_slash = rel.replace('\\', "/");
        let skip = |report: &mut CopyReport, why: Skip| report.skipped.push((rel_slash.clone(), why));
        let Some(parts) = plain_parts(&rel_slash) else {
            skip(&mut report, Skip::Path);
            continue;
        };
        if protected(&rel_slash) {
            skip(&mut report, Skip::Protected);
            continue;
        }
        if report.copied.len() >= MAX_FILES {
            skip(&mut report, Skip::Cap);
            continue;
        }
        // Every folder on the way and the file itself must be plain (no link).
        let mut src = checkout.to_path_buf();
        let mut linked = false;
        for (i, part) in parts.iter().enumerate() {
            src.push(part);
            let want = if i + 1 == parts.len() { None } else { Some(EntryKind::Dir) };
            match (kind_of(&src), want) {
                (Ok(EntryKind::Dir), Some(EntryKind::Dir)) => {}
                (Ok(EntryKind::Other), None) => {}
                _ => {
                    linked = true;
                    break;
                }
            }
        }
        if linked || !src.is_file() {
            skip(&mut report, Skip::Link);
            continue;
        }
        let dest: PathBuf = parts.iter().fold(worktree.to_path_buf(), |p, part| p.join(part));
        if std::fs::symlink_metadata(&dest).is_ok() {
            skip(&mut report, Skip::Exists);
            continue;
        }
        let size = std::fs::metadata(&src).map(|m| m.len()).unwrap_or(u64::MAX);
        if report.bytes.saturating_add(size) > MAX_BYTES {
            skip(&mut report, Skip::Cap);
            continue;
        }
        let result = dest.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::copy(&src, &dest));
        match result {
            Ok(n) => {
                report.bytes += n;
                report.copied.push(rel_slash);
            }
            Err(e) => {
                tracing::warn!(error = %e, "a .worktreeinclude file could not be copied");
                skip(&mut report, Skip::Io);
            }
        }
    }
    report
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, init_repo};

    #[test]
    fn only_ignored_matching_files_are_copied_and_protected_names_never() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        // Ignored by .gitignore: .env, target/, *.local. Matching .worktreeinclude: .env,
        // config/*.local, notes.md (not ignored), the credential file (protected).
        std::fs::write(repo.join(INCLUDE_FILE), ".env\nconfig/*.local\nnotes.md\n.credentials.json\n").unwrap();
        std::fs::write(repo.join(".env"), "SECRET_FOR_DEV=1\n").unwrap();
        std::fs::create_dir_all(repo.join("config")).unwrap();
        std::fs::write(repo.join("config").join("db.local"), "local\n").unwrap();
        std::fs::write(repo.join("config").join("other.local"), "x\n").unwrap();
        std::fs::write(repo.join("notes.md"), "not ignored\n").unwrap();
        std::fs::write(repo.join(".credentials.json"), "{}").unwrap();
        std::fs::write(repo.join(".gitignore"), ".env\ntarget/\n*.local\n.credentials.json\n").unwrap();
        let files = candidates(&git, &repo).unwrap();
        assert_eq!(files, [".credentials.json", ".env", "config/db.local", "config/other.local"]);
        let wt = tmp.path().join("wt");
        std::fs::create_dir_all(wt.join("config")).unwrap();
        std::fs::write(wt.join("config").join("other.local"), "mine\n").unwrap();
        let report = copy(&repo, &wt, &files, &|p| p.ends_with(".credentials.json"));
        assert_eq!(report.copied, [".env", "config/db.local"]);
        assert_eq!(
            report.skipped,
            vec![(".credentials.json".to_string(), Skip::Protected), ("config/other.local".to_string(), Skip::Exists)]
        );
        assert_eq!(std::fs::read_to_string(wt.join(".env")).unwrap(), "SECRET_FOR_DEV=1\n");
        assert_eq!(std::fs::read_to_string(wt.join("config").join("other.local")).unwrap(), "mine\n");
        assert!(!wt.join(".credentials.json").exists());
        // No .worktreeinclude: nothing.
        std::fs::remove_file(repo.join(INCLUDE_FILE)).unwrap();
        assert!(candidates(&git, &repo).unwrap().is_empty());
    }

    #[test]
    fn paths_that_leave_the_worktree_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let report =
            copy(tmp.path(), &tmp.path().join("wt"), &["../x".into(), "C:/x".into(), "a/b:stream".into()], &|_| false);
        assert!(report.copied.is_empty());
        assert!(report.skipped.iter().all(|(_, s)| *s == Skip::Path), "{report:?}");
    }

    #[cfg(windows)]
    #[test]
    fn files_reached_through_a_junction_are_not_copied() {
        let tmp = tempfile::tempdir().unwrap();
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("x.local"), "x").unwrap();
        let checkout = tmp.path().join("repo");
        std::fs::create_dir_all(&checkout).unwrap();
        crate::testing::junction(&checkout.join("linked"), &outside);
        let report = copy(&checkout, &tmp.path().join("wt"), &["linked/x.local".into()], &|_| false);
        assert_eq!(report.skipped, vec![("linked/x.local".to_string(), Skip::Link)]);
    }
}
