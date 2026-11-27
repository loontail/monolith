//! Git's lock files: what a killed run left behind, and how long one stands
//! (docs/design/redesign/git.md 6.2).
//!
//! A lock does not say whose it is, and git closes the file long before it lets go of it: while the
//! editor or a hook of `git commit -a` runs, its `index.lock` can be deleted, and with it what the
//! commit is made of. So locks are removed only for an operation that holds them itself until it is
//! done (not a commit, whose hooks run without), and only while no other git runs anywhere
//! ([`crate::launch::Launcher::others_run`]). What stays is the user's to remove.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::RepoRoots;
use crate::errors::FailureCode;
use crate::run::{CancelToken, GitError};

/// Files below `refs` looked through at most.
const MAX_REFS: usize = 20_000;
/// How often and how long an index operation waits for another process's lock.
const RETRIES: u32 = 5;
const RETRY_PAUSE: Duration = Duration::from_millis(150);

fn locks_below(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut stack = vec![dir.to_path_buf()];
    let mut seen = 0usize;
    while let Some(d) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&d) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > MAX_REFS {
                return;
            }
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() {
                stack.push(entry.path());
            } else if entry.path().extension().is_some_and(|e| e == "lock") {
                out.push(entry.path());
            }
        }
    }
}

/// Removes a lock that was written after `since`, unless a process holds it open.
pub(crate) fn remove(lock: &Path, since: SystemTime) -> bool {
    // The write time, not the creation time: Windows hands a new file the creation time of one of
    // the same name that went shortly before.
    let written = std::fs::symlink_metadata(lock).and_then(|m| m.modified());
    written.is_ok_and(|t| t >= since) && std::fs::remove_file(lock).is_ok()
}

/// Removes the locks a killed git left in a checkout: only those written after `since` (when the
/// run started), only after nothing of the run lives any more, and only when the caller knows that
/// they are its own. Returns what was removed.
pub fn sweep(roots: &RepoRoots, since: SystemTime) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> =
        ["index.lock", "HEAD.lock", "config.worktree.lock"].iter().map(|n| roots.git_dir.join(n)).collect();
    candidates.extend(["config.lock", "packed-refs.lock", "shallow.lock"].iter().map(|n| roots.common_dir.join(n)));
    locks_below(&roots.common_dir.join("refs"), &mut candidates);
    locks_below(&roots.git_dir.join("refs"), &mut candidates);
    candidates.sort();
    candidates.dedup();
    candidates.into_iter().filter(|lock| remove(lock, since)).collect()
}

/// Waits, as [`retry`] would, while another process holds the index of the checkout whose git
/// folder is `git_dir`: for what must not run twice, such as a pull, which reaches the remote
/// before it takes the index.
pub fn wait_for_index(git_dir: &Path, cancel: &CancelToken) {
    let mut left = RETRIES;
    while left > 0 && git_dir.join("index.lock").exists() && !cancel.is_cancelled() {
        left -= 1;
        std::thread::sleep(RETRY_PAUSE);
    }
}

/// How long `index.lock` has stood untouched, when there is one.
pub fn index_lock_age(git_dir: &Path) -> Option<Duration> {
    let written = std::fs::symlink_metadata(git_dir.join("index.lock")).and_then(|m| m.modified()).ok()?;
    Some(written.elapsed().unwrap_or_default())
}

/// True when another process holds the index.
pub fn is_locked(e: &GitError) -> bool {
    e.cause() == Some(FailureCode::IndexLocked)
}

/// Runs an index operation again while another process holds the index, for a short while.
pub fn retry<T>(cancel: &CancelToken, mut f: impl FnMut() -> Result<T, GitError>) -> Result<T, GitError> {
    let mut left = RETRIES;
    loop {
        match f() {
            Err(e) if left > 0 && is_locked(&e) && !cancel.is_cancelled() => {
                left -= 1;
                std::thread::sleep(RETRY_PAUSE);
            }
            done => return done,
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, init_repo};

    #[test]
    fn only_locks_written_since_then_go() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let roots = git.checkout(&repo).unwrap().roots.clone();
        let dot = repo.join(".git");
        let old = dot.join("packed-refs.lock");
        std::fs::write(&old, "").unwrap();
        std::thread::sleep(Duration::from_millis(30));
        let since = SystemTime::now();
        std::thread::sleep(Duration::from_millis(30));
        for lock in ["index.lock", "HEAD.lock", "refs/heads/main.lock", "config.lock"] {
            std::fs::write(dot.join(lock), "").unwrap();
        }
        std::fs::write(dot.join("refs/heads/not-a-lock"), "").unwrap();
        assert!(index_lock_age(&dot).unwrap() < Duration::from_secs(10));
        let removed = sweep(&roots, since);
        assert_eq!(removed.len(), 4, "{removed:?}");
        assert!(old.exists() && dot.join("refs/heads/not-a-lock").exists());
        assert!(!dot.join("index.lock").exists() && index_lock_age(&dot).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn a_lock_another_process_holds_open_stays() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let roots = git.checkout(&repo).unwrap().roots.clone();
        let lock = repo.join(".git").join("index.lock");
        let since = SystemTime::now() - Duration::from_secs(1);
        // As git itself opens it: others may read and write, not delete.
        use std::os::windows::fs::OpenOptionsExt;
        let held = std::fs::OpenOptions::new().create_new(true).write(true).share_mode(1 | 2).open(&lock).unwrap();
        assert!(sweep(&roots, since).is_empty());
        assert!(lock.exists());
        drop(held);
        assert_eq!(sweep(&roots, since).len(), 1);
    }

    #[test]
    fn a_held_index_is_waited_for_a_short_while() {
        let held = || GitError::Failed {
            command: "add".into(),
            code: "128".into(),
            stderr: "fatal: Unable to create 'x/.git/index.lock': File exists.".into(),
        };
        let mut calls = 0;
        let go = CancelToken::new();
        let done = retry(&go, || {
            calls += 1;
            if calls < 3 { Err(held()) } else { Ok(calls) }
        });
        assert_eq!(done.unwrap(), 3);
        let mut calls = 0;
        let err = retry(&go, || -> Result<(), GitError> {
            calls += 1;
            Err(held())
        });
        assert!(is_locked(&err.unwrap_err()) && calls == 6);
        // Anything else is not tried again.
        let mut calls = 0;
        let _ = retry(&go, || -> Result<(), GitError> {
            calls += 1;
            Err(GitError::Missing)
        });
        assert_eq!(calls, 1);
        // Nor once the user stopped it.
        go.cancel();
        let mut calls = 0;
        let _ = retry(&go, || -> Result<(), GitError> {
            calls += 1;
            Err(held())
        });
        assert_eq!(calls, 1);
    }
}
