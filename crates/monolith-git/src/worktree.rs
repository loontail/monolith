//! Worktrees of a repository: made, locked, removed (docs/design/worktrees.md), on the user's
//! click. The checks before one is removed are the caller's.

use std::ffi::OsString;
use std::path::Path;

use crate::branch::gone;
use crate::checkout::Checkout;
use crate::checks::plain_rev;
use crate::porcelain::WorktreeEntry;
use crate::reach;
use crate::run::{Git, GitError, WriteRun};
use crate::{same_folder, same_path};

impl Git {
    /// `git worktree add -b <branch> <path> <commit>` in `repo`: makes the worktree on a
    /// new branch at `commit` (a commit id, so no upstream is set up).
    pub fn worktree_add(
        &self,
        repo: &Path,
        path: &Path,
        branch: &str,
        commit: &str,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if !plain_rev(branch) || !plain_rev(commit) || !path.is_absolute() {
            return Err(GitError::Invalid("worktree add needs a branch, a commit and an absolute path".into()));
        }
        let args: Vec<OsString> = vec![
            "worktree".into(),
            "add".into(),
            "-b".into(),
            branch.into(),
            "--".into(),
            path.as_os_str().to_os_string(),
            commit.into(),
        ];
        self.write(repo, &args, None, run).map(drop)
    }

    /// `git worktree add <path> <branch>` in `repo`: makes the worktree on an existing local
    /// branch.
    pub fn worktree_add_branch(
        &self,
        repo: &Path,
        path: &Path,
        branch: &str,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if !plain_rev(branch) || !path.is_absolute() || !self.branch_exists(repo, branch)? {
            return Err(GitError::Invalid(format!("no local branch {branch:?}")));
        }
        let args: [OsString; 5] =
            ["worktree".into(), "add".into(), "--".into(), path.as_os_str().to_os_string(), branch.into()];
        self.write(repo, &args, None, run).map(drop)
    }

    /// Takes back what a stopped [`Git::worktree_add`] left: the half-made worktree, which git
    /// keeps locked, and the branch when it was made for it (`made_at`, its commit).
    pub fn worktree_undo_add(
        &self,
        repo: &Path,
        path: &Path,
        made: Option<(&str, &str)>,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        let listed = self.worktrees(repo)?.iter().any(|w| same_folder(&w.path, path));
        if listed && path.exists() {
            let args = ["worktree", "remove", "--force", "--force", "--"].map(OsString::from);
            let args: Vec<OsString> = args.into_iter().chain([path.as_os_str().to_os_string()]).collect();
            self.write(repo, &args, None, run)?;
        }
        if let Some((branch, commit)) = made
            && self.branch_exists(repo, branch)?
        {
            // Only while it is where it was made.
            let name = format!("refs/heads/{branch}");
            self.write(repo, &["update-ref", "-d", &name, commit], None, run)?;
        }
        Ok(())
    }

    /// `git worktree remove [--force] <path>` in `repo`. The caller ran the removal checks
    /// first and removed the links inside ([`crate::links::remove_links`]); `force` only
    /// after that removed tracked links (git would see them as deleted files).
    pub fn worktree_remove(&self, repo: &Path, path: &Path, force: bool, run: &WriteRun<'_>) -> Result<(), GitError> {
        let mut args: Vec<OsString> = vec!["worktree".into(), "remove".into()];
        if force {
            args.push("--force".into());
        }
        args.push("--".into());
        args.push(path.as_os_str().to_os_string());
        self.write(repo, &args, None, run).map(drop)
    }

    /// `git worktree prune`: forgets worktrees whose folder is gone (after a removal that
    /// deleted the folder but failed before git's own bookkeeping).
    pub fn worktree_prune(&self, repo: &Path, run: &WriteRun<'_>) -> Result<(), GitError> {
        self.write(repo, &["worktree", "prune"], None, run).map(drop)
    }

    /// Keeps a worktree from being removed or forgotten.
    pub fn worktree_lock(&self, checkout: &Checkout, path: &Path, run: &WriteRun<'_>) -> Result<(), GitError> {
        self.on_worktree(checkout, "lock", path, run)
    }

    pub fn worktree_unlock(&self, checkout: &Checkout, path: &Path, run: &WriteRun<'_>) -> Result<(), GitError> {
        self.on_worktree(checkout, "unlock", path, run)
    }

    /// The repository forgets a worktree whose folder is gone.
    pub fn worktree_forget(&self, checkout: &Checkout, path: &Path, run: &WriteRun<'_>) -> Result<(), GitError> {
        let listed = self.linked(checkout, path)?;
        if listed.path.is_dir() {
            return Err(GitError::Invalid("the worktree's folder is there".into()));
        }
        self.on_worktree(checkout, "remove", path, run)
    }

    /// A linked worktree as the repository lists it. Git looks at the folder of each when it looks
    /// for one: not where that is on another computer.
    pub fn linked(&self, checkout: &Checkout, path: &Path) -> Result<WorktreeEntry, GitError> {
        let list = self.worktree_list(checkout)?;
        let near = &checkout.roots.common_dir;
        if list.iter().skip(1).any(|w| reach::follow(&w.path, near).is_none()) {
            return Err(GitError::Invalid("a worktree of the repository is on another computer".into()));
        }
        let found = list.into_iter().skip(1).find(|w| same_path(&w.path, path));
        found.ok_or_else(|| gone("the repository lists no such worktree"))
    }

    fn on_worktree(&self, checkout: &Checkout, command: &str, path: &Path, run: &WriteRun<'_>) -> Result<(), GitError> {
        let listed = self.linked(checkout, path)?;
        let args: [OsString; 4] =
            ["worktree".into(), command.into(), "--".into(), listed.path.as_os_str().to_os_string()];
        self.write(&checkout.roots.top_level, &args, None, run).map(drop)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, go, init_repo};

    #[test]
    fn a_stopped_add_is_taken_back_with_its_branch() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let head = git_ok(&git, &repo, &["rev-parse", "HEAD"]);
        let wt = tmp.path().join("wt");
        git.worktree_add(&repo, &wt, "half", &head, &go().run()).unwrap();
        // As git leaves one it did not finish.
        git_ok(&git, &repo, &["worktree", "lock", "--reason", "initializing", &wt.display().to_string()]);
        git.worktree_undo_add(&repo, &wt, Some(("half", &head)), &go().run()).unwrap();
        assert!(!wt.exists() && git.worktrees(&repo).unwrap().len() == 1);
        assert!(!git.branch_exists(&repo, "half").unwrap());
        // Nothing was made; or the branch has moved on.
        git.worktree_undo_add(&repo, &wt, Some(("half", &head)), &go().run()).unwrap();
        git_ok(&git, &repo, &["switch", "-q", "-c", "half"]);
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        commit_all(&git, &repo, "work");
        assert!(git.worktree_undo_add(&repo, &wt, Some(("half", &head)), &go().run()).is_err());
        assert!(git.branch_exists(&repo, "half").unwrap());
    }

    #[test]
    fn a_worktree_is_locked_unlocked_and_forgotten_by_its_folder() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let head = git_ok(&git, &repo, &["rev-parse", "HEAD"]);
        let (one, two) = (tmp.path().join("one"), tmp.path().join("two"));
        git.worktree_add(&repo, &one, "one", &head, &go().run()).unwrap();
        git.worktree_add(&repo, &two, "two", &head, &go().run()).unwrap();
        let c = git.checkout(&repo).unwrap();
        let locked = |path: &Path| git.linked(&c, path).unwrap().locked;
        git.worktree_lock(&c, &one, &go().run()).unwrap();
        assert!(locked(&one).is_some() && locked(&two).is_none());
        assert!(git.worktree_lock(&c, &one, &go().run()).is_err(), "locked already");
        assert!(git.worktree_forget(&c, &two, &go().run()).is_err(), "its folder is there");
        std::fs::remove_dir_all(&one).unwrap();
        assert!(git.worktree_forget(&c, &one, &go().run()).is_err(), "locked: perhaps a drive that comes back");
        git.worktree_unlock(&c, &one, &go().run()).unwrap();
        std::fs::remove_dir_all(&two).unwrap();
        git.worktree_forget(&c, &one, &go().run()).unwrap();
        assert_eq!(git.linked(&c, &one).unwrap_err().code(), "gone");
        assert!(git.linked(&c, &two).is_ok(), "only the one that was named");
        assert!(git.linked(&c, &repo).is_err(), "the main checkout is none");
    }
}
