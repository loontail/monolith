//! A parallel walk of a root for the file index, find in files and Compress.
//!
//! It lists folders the way `Workspace::list` does and leaves out what a listing leaves out,
//! and a little more:
//!
//! - **Never followed.** The start folder is resolved by the guard; every folder below it is
//!   opened by its path without following it ([`win::open_dir_nofollow`]), and a symbolic
//!   link or junction is reported as an entry but never entered (pnpm's `node_modules`
//!   junctions, a link to a share).
//! - **Never listed:** protected names anywhere, paths the deny list refuses (checked by path
//!   only in folders where a path can be denied, [`DenyRules::may_deny_below`]) and the save
//!   path's temp files.
//! - **Left out unless asked** (`include_vcs`): the VCS folders (`.git`, `.hg`, `.svn`), whose
//!   contents are not the project's files to an index or a search; Compress takes them.
//! - **Left out unless asked** (`include_ignored`): what `.gitignore` and the root's
//!   `.git/info/exclude` ignore (each file read through the guard; an ignored folder is not
//!   entered), and the folders the watcher drops (`node_modules` and other generated folders,
//!   the top-level `target`), so an index kept up to date by the watcher never holds a path
//!   the watcher would not report on.
//! - **Excluded** by the caller's globs (folders are pruned).
//!
//! Workers take folders from one queue; a folder's subfolders go back to the queue before its
//! files are visited, so the walk spreads over the threads while a slow visit (a search)
//! runs. Nothing here logs a path.

use std::fs::File;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex};

use globset::GlobSet;
use monolith_core::workspace::FsErrorCode;

use crate::deny::DenyRules;
use crate::gitignore::{self, Chain};
use crate::roots::Root;
use crate::watch::{NOISE_ANYWHERE, NOISE_TOP, is_save_temp};
use crate::{FsResult, guard, paths, win};

/// Entries one folder lists at most in a walk (a listing for the tree caps at 20 000).
pub const FOLDER_CAP: usize = 200_000;
/// `IsReparseTagNameSurrogate`: symbolic links and mount points (junctions), not cloud
/// placeholders or deduplicated files.
const NAME_SURROGATE: u32 = 0x2000_0000;
/// `FILE_ATTRIBUTE_OFFLINE`, `FILE_ATTRIBUTE_RECALL_ON_OPEN`, `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS`:
/// a placeholder whose data is not on this computer (reading it would download it).
pub(crate) const NOT_LOCAL: u32 = 0x0000_1000 | 0x0004_0000 | 0x0040_0000;
/// VCS folders never walked (their contents are not the project's files).
pub(crate) const VCS: &[&str] = &[".GIT", ".HG", ".SVN"];

/// One entry the walk found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Found {
    /// Relative to the root, with `/`.
    pub rel: String,
    pub is_dir: bool,
    /// A symbolic link or junction (a folder one is not entered).
    pub link: bool,
    pub size: u64,
    /// A cloud placeholder whose data is not on this computer.
    pub not_local: bool,
}

/// How a walk went.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct WalkStats {
    pub folders: u32,
    /// Every folder was listed in full (no error, no cap) and nothing stopped the walk.
    pub complete: bool,
}

/// What to walk and what to leave out.
pub struct Walk<'a> {
    pub rules: &'a DenyRules,
    pub root: &'a Arc<Root>,
    pub siblings: &'a [Arc<Root>],
    pub include_ignored: bool,
    pub include_vcs: bool,
    /// Paths (and folders) left out, matched against the relative path.
    pub exclude: Option<&'a GlobSet>,
    /// Set from outside to stop (a cancel); the walk also sets it when `visit` says stop.
    pub stop: &'a AtomicBool,
    pub threads: usize,
}

/// A small file read whole through the guard (an ignore file), or `None`.
pub(crate) fn read_small(
    rules: &DenyRules,
    root: &Arc<Root>,
    siblings: &[Arc<Root>],
    rel: &str,
    cap: u64,
) -> Option<String> {
    use std::io::Read;
    let r = guard::resolve(rules, root, siblings, rel).ok()?;
    if r.info.is_dir() || r.info.size > cap {
        return None;
    }
    let mut f = win::reopen_read(&r.handle).ok()?;
    let mut buf = Vec::new();
    f.by_ref().take(cap).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

struct Job {
    /// Components below the root (original case).
    parts: Vec<String>,
    /// The folder's verbatim path.
    path: String,
    /// [`paths::comps`] of `path`.
    comps: Vec<String>,
    chain: Chain,
    /// The start folder comes opened by the guard, with its chain already loaded.
    opened: Option<File>,
}

#[derive(Default)]
struct Queue {
    state: Mutex<(Vec<Job>, usize)>,
    cv: Condvar,
}

impl Queue {
    /// The next folder, or `None` when the walk is over (nothing queued, nobody busy) or
    /// stopped.
    fn next(&self, stop: &AtomicBool) -> Option<Job> {
        let mut s = self.state.lock().ok()?;
        loop {
            if stop.load(Ordering::Relaxed) {
                self.cv.notify_all();
                return None;
            }
            if let Some(job) = s.0.pop() {
                s.1 += 1;
                return Some(job);
            }
            if s.1 == 0 {
                self.cv.notify_all();
                return None;
            }
            s = self.cv.wait(s).ok()?;
        }
    }

    fn push(&self, jobs: Vec<Job>) {
        if jobs.is_empty() {
            return;
        }
        if let Ok(mut s) = self.state.lock() {
            s.0.extend(jobs);
        }
        self.cv.notify_all();
    }

    fn done(&self) {
        if let Ok(mut s) = self.state.lock() {
            s.1 = s.1.saturating_sub(1);
        }
        self.cv.notify_all();
    }
}

impl Walk<'_> {
    /// Walks the folder `start` of the root ("" is the root) and calls `visit` for every
    /// entry below it, from several threads; `visit` returns false to stop the walk.
    pub fn run(&self, start: &str, visit: &(dyn Fn(Found) -> bool + Sync)) -> FsResult<WalkStats> {
        let r = guard::resolve(self.rules, self.root, self.siblings, start)?;
        if !r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let dir = win::open_dir(&r.handle, &r.final_path).map_err(|e| guard::io_code(&e))?;
        let parts: Vec<String> = r.parts.clone();
        let chain = if self.include_ignored {
            Chain::default()
        } else {
            let p: Vec<&str> = parts.iter().map(String::as_str).collect();
            Chain::load(&p, |rel| read_small(self.rules, self.root, self.siblings, rel, gitignore::FILE_CAP))
        };
        let queue = Queue::default();
        queue.push(vec![Job {
            comps: paths::comps(&r.final_path),
            path: r.final_path,
            parts,
            chain,
            opened: Some(dir),
        }]);
        let folders = AtomicU32::new(0);
        let incomplete = AtomicBool::new(false);
        let exempt: Vec<&[String]> = std::iter::once(self.root)
            .chain(self.siblings)
            .filter(|x| x.kind == monolith_core::workspace::RootKind::Attachments)
            .map(|x| x.comps.as_slice())
            .collect();
        let threads = self.threads.clamp(1, 16);
        std::thread::scope(|s| {
            for _ in 0..threads {
                s.spawn(|| {
                    while let Some(job) = queue.next(self.stop) {
                        folders.fetch_add(1, Ordering::Relaxed);
                        if !self.folder(job, &queue, &exempt, visit) {
                            incomplete.store(true, Ordering::Relaxed);
                        }
                        queue.done();
                    }
                });
            }
        });
        let stopped = self.stop.load(Ordering::Relaxed);
        Ok(WalkStats {
            folders: folders.load(Ordering::Relaxed),
            complete: !stopped && !incomplete.load(Ordering::Relaxed),
        })
    }

    /// Lists one folder, queues its subfolders and visits its entries. Returns false when
    /// the folder could not be listed in full.
    fn folder(&self, job: Job, queue: &Queue, exempt: &[&[String]], visit: &(dyn Fn(Found) -> bool + Sync)) -> bool {
        let loaded_own = job.opened.is_some();
        let dir = match job.opened {
            Some(f) => f,
            None => match win::open_dir_nofollow(&job.path) {
                Ok(f) => f,
                Err(_) => return false,
            },
        };
        let Ok((raw, truncated)) = win::list_dir(&dir, FOLDER_CAP) else { return false };
        drop(dir);
        let parts: Vec<&str> = job.parts.iter().map(String::as_str).collect();
        let chain = if self.include_ignored || loaded_own {
            job.chain
        } else {
            match raw.iter().find(|e| !e.is_dir() && e.name.eq_ignore_ascii_case(".gitignore")) {
                Some(e) => {
                    let rel = join_rel(&parts, &e.name);
                    let text = read_small(self.rules, self.root, self.siblings, &rel, gitignore::FILE_CAP);
                    job.chain.with(&parts, &text.into_iter().collect::<Vec<_>>())
                }
                None => job.chain,
            }
        };
        let check_paths = self.rules.may_deny_below(&job.comps);
        let top = parts.is_empty();
        let mut files = Vec::new();
        let mut dirs = Vec::new();
        let mut jobs = Vec::new();
        for e in raw {
            if self.rules.is_protected_name(&e.name) {
                continue;
            }
            let folded = paths::fold(&e.name);
            if is_save_temp(&folded) || (!self.include_vcs && VCS.contains(&folded.as_str())) {
                continue;
            }
            let is_dir = e.is_dir();
            let link = e.reparse_tag.is_some_and(|t| t & NAME_SURROGATE != 0);
            let comps = if check_paths || (is_dir && !link) {
                let mut c = job.comps.clone();
                c.push(folded.clone());
                Some(c)
            } else {
                None
            };
            if check_paths && comps.as_ref().is_some_and(|c| self.rules.is_denied(c, exempt)) {
                continue;
            }
            if is_dir
                && !self.include_ignored
                && (NOISE_ANYWHERE.contains(&folded.as_str()) || (top && NOISE_TOP.contains(&folded.as_str())))
            {
                continue;
            }
            let mut rel_parts = parts.clone();
            rel_parts.push(&e.name);
            if !self.include_ignored && chain.is_ignored_entry(&rel_parts, is_dir) {
                continue;
            }
            let rel = rel_parts.join("/");
            if self.exclude.is_some_and(|g| g.is_match(&rel)) {
                continue;
            }
            let found = Found {
                is_dir,
                link,
                size: if is_dir { 0 } else { e.size },
                not_local: e.attributes & NOT_LOCAL != 0,
                rel,
            };
            if is_dir && !link {
                let mut child_parts = job.parts.clone();
                child_parts.push(e.name.clone());
                jobs.push(Job {
                    parts: child_parts,
                    path: paths::join(&job.path, &[&e.name]),
                    comps: comps.unwrap_or_default(),
                    chain: chain.clone(),
                    opened: None,
                });
            }
            if is_dir { dirs.push(found) } else { files.push(found) }
        }
        queue.push(jobs);
        for found in dirs.into_iter().chain(files) {
            if self.stop.load(Ordering::Relaxed) {
                return false;
            }
            if !visit(found) {
                self.stop.store(true, Ordering::Relaxed);
                return false;
            }
        }
        !truncated
    }
}

fn join_rel(parts: &[&str], name: &str) -> String {
    if parts.is_empty() { name.to_string() } else { format!("{}/{name}", parts.join("/")) }
}

/// Globs from the search box: comma-separated in the UI, one per item here. A glob without
/// `/` matches a name at any depth and everything inside a folder of that name (`*.rs`,
/// `tests`); one with `/` is relative to the root (`src/**/*.ts`, `docs/`). Matching is
/// case-insensitive, and `*` stays inside one component. `None` for an empty list.
pub fn glob_set(globs: &[String]) -> Result<Option<GlobSet>, FsErrorCode> {
    let mut b = globset::GlobSetBuilder::new();
    let mut any = false;
    for raw in globs {
        let g = raw.trim().replace('\\', "/");
        let g = g.trim_start_matches("./").trim_start_matches('/');
        let g = g.trim_end_matches('/');
        if g.is_empty() {
            continue;
        }
        let forms = if g.contains('/') || g.starts_with("**") {
            vec![g.to_string(), format!("{g}/**")]
        } else {
            vec![format!("**/{g}"), format!("**/{g}/**")]
        };
        for form in forms {
            let glob = globset::GlobBuilder::new(&form)
                .case_insensitive(true)
                .literal_separator(true)
                .build()
                .map_err(|_| FsErrorCode::Invalid)?;
            b.add(glob);
        }
        any = true;
    }
    if !any {
        return Ok(None);
    }
    b.build().map(Some).map_err(|_| FsErrorCode::Invalid)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn globs_without_a_slash_match_at_any_depth() {
        let g = glob_set(&["*.rs".into(), " tests ".into(), "".into()]).unwrap().unwrap();
        for p in ["main.rs", "src/main.rs", "a/b/C.RS", "tests", "crates/x/tests", "crates/x/tests/a.txt"] {
            assert!(g.is_match(p), "{p}");
        }
        for p in ["main.rs.bak", "src/testsuite/a.txt", "a.ts"] {
            assert!(!g.is_match(p), "{p}");
        }
    }

    #[test]
    fn globs_with_a_slash_start_at_the_root() {
        let g = glob_set(&["src/**/*.ts".into(), "./docs/".into(), r"apps\web".into()]).unwrap().unwrap();
        for p in ["src/a.ts", "src/x/y/b.ts", "docs", "docs/a/b.md", "apps/web/x.svelte"] {
            assert!(g.is_match(p), "{p}");
        }
        for p in ["lib/src/a.ts", "src/a.tsx", "mydocs/a.md", "x/apps/web/y"] {
            assert!(!g.is_match(p), "{p}");
        }
        assert!(glob_set(&[]).unwrap().is_none());
        assert!(glob_set(&["  ".into()]).unwrap().is_none());
        assert_eq!(glob_set(&["a[".into()]).err(), Some(FsErrorCode::Invalid));
    }

    /// The UI's "Find in folder" puts each character a glob reads into a class of its own
    /// (`[[]`, `[]]`, `[{]`, `[*]`, …): the folder matches as it is named.
    #[test]
    fn a_folder_escaped_into_classes_matches_only_itself() {
        let g = glob_set(&["app/[[]slug[]]/**".into()]).unwrap().unwrap();
        assert!(g.is_match("app/[slug]/page.tsx"));
        for p in ["app/s/page.tsx", "app/g/x.ts", "app/slug/page.tsx"] {
            assert!(!g.is_match(p), "{p}");
        }
        let g = glob_set(&["a[{]b[,]c[}][*][?]/**".into()]).unwrap().unwrap();
        assert!(g.is_match("a{b,c}*?/x.rs"));
        assert!(!g.is_match("ab/x.rs"));
        assert!(!g.is_match("a{b,c}xy/x.rs"));
    }
}
