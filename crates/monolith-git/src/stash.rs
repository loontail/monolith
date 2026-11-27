//! The stash (docs/design/redesign/git.md 6.4), on the user's click. An entry is named by its
//! commit: its place changes with every push and drop of anybody.

use std::collections::BTreeSet;
use std::io::ErrorKind;
use std::path::Path;

use crate::branch::gone;
use crate::checks::is_commit_id;
use crate::index::{check_paths, nul_list};
use crate::invocation::Kind;
use crate::porcelain;
use crate::refs::Stash;
use crate::run::{CancelToken, Git, GitError, LONG_READ_TIMEOUT, WriteRun};
use crate::{RepoRoots, native_path};

const FROM_FILE: &str = "--pathspec-from-file=-";
const FILE_NUL: &str = "--pathspec-file-nul";

/// What to put aside.
#[derive(Clone, Copy, Debug, Default)]
pub struct NewStash<'a> {
    pub message: Option<&'a str>,
    /// Everything otherwise, untracked files too.
    pub paths: Option<&'a [String]>,
    /// What is staged only.
    pub staged: bool,
}

/// The files an entry holds.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct StashFiles {
    /// Tracked ones, by every name they have in it.
    pub tracked: Vec<String>,
    pub untracked: Vec<String>,
}

impl StashFiles {
    pub fn all(&self) -> Vec<String> {
        let all: BTreeSet<&String> = self.tracked.iter().chain(&self.untracked).collect();
        all.into_iter().cloned().collect()
    }
}

/// A message as git keeps it.
pub fn title(message: &str, branch: Option<&str>) -> String {
    // Git ends it at the first line break.
    let message = message.lines().next().unwrap_or_default().trim();
    format!("On {}: {message}", branch.unwrap_or("(no branch)"))
}

fn entry(oid: &str) -> Result<(), GitError> {
    if is_commit_id(oid) { Ok(()) } else { Err(GitError::Invalid("not a stash".into())) }
}

impl Git {
    /// The entry that is `oid`, where it is now.
    pub fn stash_of(&self, roots: &RepoRoots, oid: &str) -> Result<Stash, GitError> {
        entry(oid)?;
        let found = self.stashes(roots)?.into_iter().find(|s| s.oid == oid);
        found.ok_or_else(|| gone("there is no such stash"))
    }

    /// The newest entry's commit.
    pub fn stash_top(&self, dir: &Path) -> Result<Option<String>, GitError> {
        self.ref_oid(dir, "refs/stash")
    }

    /// Puts changes aside; the new entry, or `None` when there was nothing. It does all of it or
    /// nothing: git stores the entry first and then takes the changes out of the work tree, and it
    /// stops at a file it cannot remove (one another program holds open, a path too long for
    /// Windows) with the others gone already. Then what it took comes back and the entry goes
    /// ([`Git::unpush`]), and the failure is git's.
    pub fn stash_push(&self, dir: &Path, new: &NewStash<'_>, run: &WriteRun<'_>) -> Result<Option<String>, GitError> {
        let before = self.stash_top(dir)?;
        // Not without paths: git means all of its own pathspec for the untracked files.
        let mut args: Vec<&str> = new.paths.iter().map(|_| "--literal-pathspecs").collect();
        args.extend(["stash", "push", "--quiet"]);
        // Git takes one or the other.
        args.push(if new.staged { "--staged" } else { "--include-untracked" });
        if let Some(message) = new.message {
            args.extend(["-m", message]);
        }
        let mut stdin = None;
        if let Some(paths) = new.paths {
            check_paths(paths)?;
            args.extend([FROM_FILE, FILE_NUL]);
            stdin = Some(nul_list(paths));
        }
        let pushed = self.write_locked(dir, &args, stdin.as_deref(), run);
        let made = match self.stash_top(dir) {
            Ok(now) => now.filter(|now| before.as_ref() != Some(now)),
            Err(e) => return pushed.and(Err(e)),
        };
        match (pushed, made) {
            (Ok(_), made) => Ok(made),
            (Err(failed), None) => Err(failed),
            (Err(failed), Some(oid)) => Err(self.unpush(dir, &oid, new, failed, run)),
        }
    }

    /// After a push that failed once git had stored entry `oid`: the work tree and the index hold
    /// again what they held before, and the entry goes. Not stopped by the user's Cancel, which may
    /// be what ended the push. When that fails too, the entry stays with what it holds, and the
    /// failure names it.
    fn unpush(&self, dir: &Path, oid: &str, new: &NewStash<'_>, failed: GitError, run: &WriteRun<'_>) -> GitError {
        let go = CancelToken::new();
        let back = WriteRun { cancel: &go, ..*run };
        let undone = self.put_back(dir, oid, new, &back).and_then(|()| {
            let roots = self.checkout(dir)?.roots.clone();
            self.stash_drop(&roots, oid, &back).map(drop)
        });
        let Err(e) = undone else { return failed };
        tracing::warn!(code = e.code(), "what a failed stash took out of the work tree did not come back");
        let title = self.stash_own_title(dir, oid).ok().flatten().unwrap_or_else(|| oid.to_string());
        match failed {
            GitError::Failed { command, code, stderr } => GitError::Failed {
                command,
                code,
                stderr: format!("the changes wait in the stash \"{title}\"\n{stderr}"),
            },
            other => other,
        }
    }

    /// The index holds what entry `oid` kept of it, and the work tree the files the entry took (of
    /// the paths it was asked for): tracked ones where they are not as it has them, untracked ones
    /// that are gone. A push of what is staged keeps nothing of the work tree's other changes, so
    /// the work tree is left as it is then.
    fn put_back(&self, dir: &Path, oid: &str, new: &NewStash<'_>, run: &WriteRun<'_>) -> Result<(), GitError> {
        let asked = |p: &String| {
            new.paths.is_none_or(|named| {
                named
                    .iter()
                    .map(|n| n.trim_end_matches('/'))
                    .any(|n| p == n || p.strip_prefix(n).is_some_and(|rest| rest.starts_with('/')))
            })
        };
        let restore = |source: &str, paths: &[String]| -> Result<(), GitError> {
            if paths.is_empty() {
                return Ok(());
            }
            let source = format!("--source={source}");
            let args = ["--literal-pathspecs", "restore", &source, "--worktree", "--overlay", FROM_FILE, FILE_NUL];
            self.write_locked(dir, &args, Some(&nul_list(paths)), run).map(drop)
        };
        if let Some(index) = self.parent(dir, oid, 2)? {
            self.put_index_tree(dir, &index, run)?;
        }
        if new.staged {
            return Ok(());
        }
        let files = self.stash_files(dir, oid)?;
        let tracked: BTreeSet<&String> = files.tracked.iter().filter(|p| asked(p)).collect();
        if !tracked.is_empty() {
            let args = ["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", oid, "--"];
            let out = self.execute(self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout;
            let differ: Vec<String> = porcelain::nul_paths(&out).into_iter().filter(|p| tracked.contains(p)).collect();
            // One the entry does not hold was not there before either; git's reset brought back
            // HEAD's version of it, which stays.
            let held = self.in_tree_all(dir, oid, &differ)?;
            restore(oid, &differ.into_iter().filter(|p| held.contains(p)).collect::<Vec<_>>())?;
        }
        if let Some(untracked) = self.parent(dir, oid, 3)? {
            let gone = |p: &&String| {
                let there = std::fs::symlink_metadata(dir.join(native_path(p)));
                there.is_err_and(|e| e.kind() == ErrorKind::NotFound)
            };
            let gone: Vec<String> = files.untracked.iter().filter(|p| asked(p)).filter(gone).cloned().collect();
            restore(&untracked, &gone)?;
        }
        Ok(())
    }

    /// Brings an entry back and, with `drop`, takes it off the stash; on conflicts (`true`) it
    /// stays there. What was staged is staged again where that fits.
    pub fn stash_apply(&self, roots: &RepoRoots, oid: &str, drop: bool, run: &WriteRun<'_>) -> Result<bool, GitError> {
        let dir = &roots.top_level;
        let name = format!("stash@{{{}}}", self.stash_of(roots, oid)?.index);
        let command = if drop { "pop" } else { "apply" };
        let first = self.write_locked(dir, &["stash", command, "--quiet", "--index", &name], None, run);
        let refused = match first {
            Ok(_) => return Ok(false),
            // Nothing was touched by then.
            Err(e) if without_index(&e) => {
                let name = format!("stash@{{{}}}", self.stash_of(roots, oid)?.index);
                match self.write_locked(dir, &["stash", command, "--quiet", &name], None, run) {
                    Ok(_) => return Ok(false),
                    Err(e) => e,
                }
            }
            Err(e) => e,
        };
        let failed = matches!(refused, GitError::Failed { .. });
        if failed && !self.unmerged(dir)?.is_empty() { Ok(true) } else { Err(refused) }
    }

    /// Takes an entry off the stash; its commit stays for a while. What it was called.
    pub fn stash_drop(&self, roots: &RepoRoots, oid: &str, run: &WriteRun<'_>) -> Result<String, GitError> {
        let found = self.stash_of(roots, oid)?;
        let name = format!("stash@{{{}}}", found.index);
        self.write(&roots.top_level, &["stash", "drop", "--quiet", &name], None, run)?;
        Ok(found.title)
    }

    /// Puts an entry (back) on top of the stash, called `title`.
    pub fn stash_store(&self, dir: &Path, oid: &str, title: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        entry(oid)?;
        self.write(dir, &["stash", "store", "--quiet", "-m", title, oid], None, run).map(drop)
    }

    /// Calls an entry something else; it is on top then. What it was called.
    pub fn stash_rename(
        &self,
        roots: &RepoRoots,
        oid: &str,
        new: &str,
        run: &WriteRun<'_>,
    ) -> Result<String, GitError> {
        // Dropped first: git does not write an entry that is on top already once more.
        let old = self.stash_drop(roots, oid, run)?;
        let stored = self.stash_store(&roots.top_level, oid, new, run);
        if let Err(e) = stored {
            self.stash_store(&roots.top_level, oid, &old, run)?;
            return Err(e);
        }
        Ok(old)
    }

    /// Brings an entry back on a new branch where it was made, and takes it off the stash. True
    /// when that stopped on conflicts.
    pub fn stash_branch(&self, roots: &RepoRoots, oid: &str, name: &str, run: &WriteRun<'_>) -> Result<bool, GitError> {
        let dir = &roots.top_level;
        if !self.valid_branch_name(dir, name)? {
            return Err(GitError::Invalid(format!("not a valid branch name: {name:?}")));
        }
        if self.branch_exists(dir, name)? {
            return Err(GitError::Invalid(format!("a branch {name:?} exists already")));
        }
        let place = format!("stash@{{{}}}", self.stash_of(roots, oid)?.index);
        match self.write_locked(dir, &["stash", "branch", name, &place], None, run) {
            Ok(_) => Ok(false),
            Err(e @ GitError::Failed { .. }) => {
                if self.unmerged(dir)?.is_empty() {
                    Err(e)
                } else {
                    Ok(true)
                }
            }
            Err(e) => Err(e),
        }
    }

    /// The files an entry holds.
    pub fn stash_files(&self, dir: &Path, oid: &str) -> Result<StashFiles, GitError> {
        entry(oid)?;
        let base = self.parent(dir, oid, 1)?.ok_or_else(|| gone("the stash is gone"))?;
        let names = |old: &str, new: &str| -> Result<Vec<String>, GitError> {
            let args = ["diff-tree", "-r", "-z", "--no-commit-id", "--name-only", "--no-renames", old, new, "--"];
            Ok(porcelain::nul_paths(&self.execute(self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout))
        };
        let mut tracked: BTreeSet<String> = names(&base, oid)?.into_iter().collect();
        if let Some(index) = self.parent(dir, oid, 2)? {
            tracked.extend(names(&base, &index)?);
        }
        let untracked = match self.parent(dir, oid, 3)? {
            Some(other) => {
                let args = ["ls-tree", "-r", "-z", "--name-only", "--full-tree", &other];
                let spec = self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT);
                porcelain::nul_paths(&self.execute(spec)?.ok()?.stdout)
            }
            None => Vec::new(),
        };
        Ok(StashFiles { tracked: tracked.into_iter().collect(), untracked })
    }

    /// The commit's own message, which its entry is called by until it is renamed.
    pub fn stash_own_title(&self, dir: &Path, oid: &str) -> Result<Option<String>, GitError> {
        entry(oid)?;
        let args = ["log", "--no-walk", "--no-decorate", "--format=%s", "--end-of-options", oid, "--"];
        let out = self.run(dir, &args, Kind::Read)?;
        Ok(out.success().then(|| out.text()))
    }
}

/// What was staged does not fit any more; nothing was touched.
fn without_index(e: &GitError) -> bool {
    matches!(e, GitError::Failed { stderr, .. } if stderr.contains("onflicts in index. Try without --index"))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::errors::{Ran, Verdict, classify};
    use crate::testing::{commit_all, git, git_ok, go, init_repo};

    fn write(repo: &Path, name: &str, text: &str) {
        std::fs::write(repo.join(name), text).unwrap();
    }

    fn read(repo: &Path, name: &str) -> String {
        std::fs::read_to_string(repo.join(name)).unwrap()
    }

    fn codes(git: &Git, repo: &Path) -> Vec<String> {
        let s = git.status(repo).unwrap();
        let all = s.changed.iter().map(|c| format!("{} {}", c.code, c.path));
        all.chain(s.untracked.iter().map(|p| format!("?? {p}"))).collect()
    }

    #[test]
    fn everything_is_put_aside_and_comes_back_staged_as_it_was() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let r = git.checkout(&repo).unwrap().roots.clone();
        assert_eq!(git.stash_push(&repo, &NewStash::default(), &go().run()).unwrap(), None, "nothing to put aside");
        write(&repo, "README.md", "# staged\n");
        git_ok(&git, &repo, &["add", "README.md"]);
        write(&repo, "README.md", "# work\n");
        write(&repo, "new.txt", "new\n");
        let oid = git.stash_push(&repo, &NewStash::default(), &go().run()).unwrap().unwrap();
        assert_eq!(codes(&git, &repo), [""; 0]);
        let found = git.stash_of(&r, &oid).unwrap();
        assert_eq!((found.index, found.message.as_str()), (0, "WIP on main"));
        let files = git.stash_files(&repo, &oid).unwrap();
        assert_eq!(
            (files.tracked.as_slice(), files.untracked.as_slice()),
            (&["README.md".to_string()][..], &["new.txt".to_string()][..])
        );
        assert_eq!(files.all(), ["README.md", "new.txt"]);
        assert!(!git.stash_apply(&r, &oid, false, &go().run()).unwrap());
        assert_eq!(codes(&git, &repo), ["MM README.md", "?? new.txt"]);
        assert_eq!(git.stashes(&r).unwrap().len(), 1, "applied, not popped");
        git_ok(&git, &repo, &["reset", "-q", "--hard"]);
        std::fs::remove_file(repo.join("new.txt")).unwrap();
        assert!(!git.stash_apply(&r, &oid, true, &go().run()).unwrap());
        assert_eq!((codes(&git, &repo).len(), git.stashes(&r).unwrap().len()), (2, 0));
        assert_eq!(git.stash_apply(&r, &oid, true, &go().run()).unwrap_err().code(), "gone");
        assert!(git.stash_of(&r, "stash@{0}").is_err());
    }

    #[test]
    fn some_files_or_the_staged_ones_are_put_aside() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let r = git.checkout(&repo).unwrap().roots.clone();
        write(&repo, "README.md", "# work\n");
        write(&repo, "src/lib.rs", "work\n");
        write(&repo, "new[1].txt", "new\n");
        let paths = ["README.md".to_string(), "new[1].txt".to_string()];
        let new = NewStash { message: Some("some of it"), paths: Some(&paths), staged: false };
        let oid = git.stash_push(&repo, &new, &go().run()).unwrap().unwrap();
        assert_eq!(codes(&git, &repo), [".M src/lib.rs"]);
        assert_eq!(git.stash_of(&r, &oid).unwrap().message, "some of it");
        write(&repo, "README.md", "# staged\n");
        git_ok(&git, &repo, &["add", "README.md"]);
        let staged = NewStash { staged: true, ..NewStash::default() };
        git.stash_push(&repo, &staged, &go().run()).unwrap().unwrap();
        assert_eq!(codes(&git, &repo), [".M src/lib.rs"]);
        assert_eq!(git.stashes(&r).unwrap().len(), 2);
    }

    #[test]
    fn entries_are_named_by_their_commit_whatever_their_place() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let r = git.checkout(&repo).unwrap().roots.clone();
        let mut ids = Vec::new();
        for n in 0..3 {
            write(&repo, "README.md", &format!("# {n}\n"));
            let message = format!("number {n}");
            let new = NewStash { message: Some(&message), ..NewStash::default() };
            ids.push(git.stash_push(&repo, &new, &go().run()).unwrap().unwrap());
        }
        let list = || git.stashes(&r).unwrap().into_iter().map(|s| s.message).collect::<Vec<_>>();
        assert_eq!(list(), ["number 2", "number 1", "number 0"]);
        assert_eq!(git.stash_drop(&r, &ids[1], &go().run()).unwrap(), "On main: number 1");
        assert_eq!(list(), ["number 2", "number 0"]);
        git.stash_store(&repo, &ids[1], "On main: number 1", &go().run()).unwrap();
        assert_eq!(list(), ["number 1", "number 2", "number 0"], "it is on top now");
        assert_eq!(git.stash_drop(&r, &"a".repeat(40), &go().run()).unwrap_err().code(), "gone");
        // The one on top is renamed too.
        let old = git.stash_rename(&r, &ids[1], &title("called", Some("main")), &go().run()).unwrap();
        assert_eq!(
            (old.as_str(), list()),
            ("On main: number 1", vec!["called".into(), "number 2".into(), "number 0".into()])
        );
        git.stash_rename(&r, &ids[0], &title("last\nline", None), &go().run()).unwrap();
        assert_eq!(list(), ["last", "called", "number 2"]);
        assert_eq!(git.stash_own_title(&repo, &ids[0]).unwrap().as_deref(), Some("On main: number 0"));
        assert_eq!(git.stash_own_title(&repo, &"b".repeat(40)).unwrap(), None);
    }

    #[test]
    fn what_does_not_fit_stops_or_is_refused_and_stays_in_the_stash() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let r = git.checkout(&repo).unwrap().roots.clone();
        write(&repo, "README.md", "# stashed\n");
        let oid = git.stash_push(&repo, &NewStash::default(), &go().run()).unwrap().unwrap();
        // In the way: refused, nothing touched.
        write(&repo, "README.md", "# mine\n");
        let refused = git.stash_apply(&r, &oid, true, &go().run()).unwrap_err();
        let GitError::Failed { stderr, .. } = &refused else { panic!("{refused}") };
        let verdict = classify(&Ran { stderr, ..Ran::default() });
        assert!(matches!(&verdict, Verdict::Overwritten { files, .. } if *files == ["README.md"]), "{verdict:?}");
        assert_eq!(read(&repo, "README.md"), "# mine\n");
        // Committed: a conflict.
        commit_all(&git, &repo, "mine");
        assert!(git.stash_apply(&r, &oid, true, &go().run()).unwrap());
        assert_eq!((git.unmerged(&repo).unwrap(), git.stashes(&r).unwrap().len()), (vec!["README.md".to_string()], 1));
        git_ok(&git, &repo, &["reset", "-q", "--hard"]);
        // On a branch where it was made it fits.
        assert!(!git.stash_branch(&r, &oid, "from-stash", &go().run()).unwrap());
        assert_eq!((read(&repo, "README.md").as_str(), git.stashes(&r).unwrap().len()), ("# stashed\n", 0));
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("from-stash"));
        assert!(git.stash_branch(&r, &oid, "a..b", &go().run()).is_err());
        assert!(git.stash_branch(&r, &oid, "main", &go().run()).is_err(), "taken");
    }

    #[test]
    fn a_staged_part_that_does_not_fit_comes_back_unstaged() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let r = git.checkout(&repo).unwrap().roots.clone();
        write(&repo, "f.txt", "a\nb\nc\nd\ne\nf\ng\nh\n");
        commit_all(&git, &repo, "base");
        write(&repo, "f.txt", "STAGED\nb\nc\nd\ne\nf\ng\nh\n");
        git_ok(&git, &repo, &["add", "f.txt"]);
        write(&repo, "f.txt", "a\nb\nc\nd\ne\nf\ng\nWORK\n");
        let oid = git.stash_push(&repo, &NewStash::default(), &go().run()).unwrap().unwrap();
        write(&repo, "f.txt", "OTHER\nb\nc\nd\ne\nf\ng\nh\n");
        commit_all(&git, &repo, "other");
        assert!(!git.stash_apply(&r, &oid, true, &go().run()).unwrap());
        assert_eq!(read(&repo, "f.txt"), "OTHER\nb\nc\nd\ne\nf\ng\nWORK\n");
        assert_eq!(codes(&git, &repo), [".M f.txt"]);
    }

    /// The index, the files and the stash as they are.
    fn state(git: &Git, repo: &Path, names: &[&str]) -> (Vec<String>, String, Vec<Option<String>>, String) {
        let files = names.iter().map(|n| std::fs::read_to_string(repo.join(n)).ok()).collect();
        let stashes = git_ok(git, repo, &["stash", "list", "--format=%H %gs"]);
        (codes(git, repo), git_ok(git, repo, &["ls-files", "--stage"]), files, stashes)
    }

    /// `add` takes in what it can of the named files and then refuses an ignored one: git stored
    /// the entry before that.
    #[test]
    fn a_push_that_git_stops_after_storing_its_entry_leaves_everything_as_it_was() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        write(&repo, "src/lib.rs", "older\n");
        let older = git.stash_push(&repo, &NewStash::default(), &go().run()).unwrap().unwrap();
        write(&repo, "README.md", "# work\n");
        write(&repo, "new.txt", "new\n");
        write(&repo, "x.local", "ignored\n");
        let names = ["README.md", "new.txt", "x.local", "src/lib.rs"];
        let before = state(&git, &repo, &names);
        let paths: Vec<String> = ["README.md", "new.txt", "x.local"].map(String::from).to_vec();
        let new = NewStash { message: Some("Before x"), paths: Some(&paths), staged: false };
        let refused = git.stash_push(&repo, &new, &go().run()).unwrap_err();
        assert!(matches!(refused, GitError::Failed { .. }), "{refused}");
        assert_eq!(state(&git, &repo, &names), before);
        assert_eq!(git.stash_top(&repo).unwrap().as_deref(), Some(older.as_str()));
    }

    /// Git's own clean stops at a file another program holds open, after it removed the others and
    /// before it reset the tracked ones.
    #[cfg(windows)]
    #[test]
    fn a_push_that_cannot_remove_an_open_file_takes_nothing_out_of_the_work_tree() {
        use std::os::windows::fs::OpenOptionsExt;
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        write(&repo, "README.md", "# staged\n");
        git_ok(&git, &repo, &["add", "README.md"]);
        write(&repo, "README.md", "# work\n");
        write(&repo, "src/lib.rs", "work\n");
        std::fs::create_dir_all(repo.join("sub")).unwrap();
        write(&repo, "sub/notes.txt", "notes\n");
        write(&repo, "a-notes.txt", "notes\n");
        write(&repo, "server.log", "log\n");
        let names = ["README.md", "src/lib.rs", "sub/notes.txt", "a-notes.txt", "server.log"];
        let before = state(&git, &repo, &names);
        // As a running server holds its log: others may read and write it, not delete it.
        let held = std::fs::OpenOptions::new().read(true).share_mode(1 | 2).open(repo.join("server.log")).unwrap();
        let new = NewStash { message: Some("Before x"), ..NewStash::default() };
        let refused = git.stash_push(&repo, &new, &go().run()).unwrap_err();
        assert!(matches!(refused, GitError::Failed { .. }), "{refused}");
        assert_eq!(state(&git, &repo, &names), before);
        assert_eq!(git.stash_top(&repo).unwrap(), None);
        drop(held);
        git.stash_push(&repo, &new, &go().run()).unwrap().unwrap();
        assert_eq!(codes(&git, &repo), [""; 0]);
    }

    /// The same with a folder whose path is too long for Windows: the failure is `longPath`, and
    /// after the user allows long paths the push takes everything.
    #[cfg(windows)]
    #[test]
    fn a_push_that_meets_a_path_too_long_for_windows_takes_nothing_out_of_the_work_tree() {
        use crate::FailureCode;
        use crate::run::FolderRules;
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        write(&repo, "README.md", "# work\n");
        write(&repo, "notes.txt", "notes\n");
        let deep: Vec<String> = (1..=12).map(|n| format!("a-very-long-folder-name-number-{n}")).collect();
        std::fs::create_dir_all(repo.join(deep.join("/"))).unwrap();
        std::fs::write(repo.join(deep.join("/")).join("u.txt"), "u\n").unwrap();
        let names = ["README.md", "notes.txt"];
        let before = state(&git, &repo, &names);
        let refused = git.stash_push(&repo, &NewStash::default(), &go().run()).unwrap_err();
        assert_eq!(refused.cause(), Some(FailureCode::LongPath), "{refused}");
        assert_eq!(state(&git, &repo, &names), before);
        assert_eq!(git.stash_top(&repo).unwrap(), None);
        let common = git.checkout(&repo).unwrap().roots.common_dir.clone();
        git.set_folder_rules(FolderRules { long_paths: vec![common], ..FolderRules::default() });
        git.checkout(&repo).unwrap();
        let oid = git.stash_push(&repo, &NewStash::default(), &go().run()).unwrap().unwrap();
        assert_eq!(git.stash_files(&repo, &oid).unwrap().untracked.len(), 2);
        assert!(!repo.join(&deep[0]).exists());
    }
}
