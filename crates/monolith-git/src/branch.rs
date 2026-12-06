//! Branches, tags and the refs behind them, on the user's click.
//! None of it reaches a remote.

use std::path::Path;

use crate::checkout::Checkout;
use crate::checks::{is_commit_id, plain_ref_name, plain_rev};
use crate::config::{ConfigScope, key_parts};
use crate::graph::cut;
use crate::invocation::Kind;
use crate::remote_url::{AddressProblem, check_address};
use crate::run::{Git, GitError, WriteRun};

/// The longest subject handed on, in characters.
const MAX_SUBJECT: usize = 400;
/// What git says for "there is none" in place of an object.
pub(crate) fn zeros(hex: usize) -> String {
    "0".repeat(hex)
}

/// What checking out a remote branch does with the local branch of its name.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Tracking {
    /// There is none: it is made, following the remote branch.
    Make,
    /// It has nothing the remote branch has not: it goes forward from `at` to `to`, where the
    /// remote branch is.
    Forward { at: String, to: String },
    /// It stays where it is. `ahead`, `behind`: the commits it has that the remote branch has not,
    /// and the other way round; `follows`: the other branch it follows (`upstream/main`);
    /// `elsewhere`: it is checked out in another worktree.
    Stay { ahead: u32, behind: u32, follows: Option<String>, elsewhere: bool },
}

impl Git {
    /// Whether `name` is a valid new branch name (`check-ref-format --branch`).
    pub fn valid_branch_name(&self, dir: &Path, name: &str) -> Result<bool, GitError> {
        // `@` and `HEAD` pass check-ref-format but git refuses them as branch names.
        if name.is_empty()
            || name == "@"
            || name == "HEAD"
            || name.starts_with('-')
            || name.len() > 255
            || name.chars().any(char::is_control)
        {
            return Ok(false);
        }
        let out = self.run(dir, &["check-ref-format", "--branch", name], Kind::Read)?;
        Ok(out.success() && String::from_utf8_lossy(&out.stdout).trim() == name)
    }

    /// The object a ref (its whole name) is at; a tag not peeled.
    pub fn ref_oid(&self, dir: &Path, full: &str) -> Result<Option<String>, GitError> {
        if !plain_rev(full) || !full.starts_with("refs/") {
            return Err(GitError::Invalid("not the whole name of a ref".into()));
        }
        let out = self.run(dir, &["rev-parse", "--verify", "--quiet", "--end-of-options", full], Kind::Read)?;
        Ok(out.success().then(|| out.text()).filter(|id| is_commit_id(id)))
    }

    /// The whole name of the branch, remote branch or tag people call `name`, in that order.
    pub fn full_ref(&self, dir: &Path, name: &str) -> Result<Option<String>, GitError> {
        if !plain_ref_name(name) {
            return Err(GitError::Invalid("not a valid name".into()));
        }
        let all = ["refs/heads/", "refs/remotes/", "refs/tags/"].map(|p| format!("{p}{name}"));
        let mut args = vec!["for-each-ref", "--format=%(refname)"];
        args.extend(all.iter().map(String::as_str));
        let found = self.read(dir, &args)?;
        let found = String::from_utf8_lossy(&found);
        let there = |full: &&String| found.lines().any(|l| l.trim() == full.as_str());
        Ok(all.iter().find(there).cloned())
    }

    /// Moves a ref, as long as it is at `old` (`None`: as long as it is not there).
    pub fn put_ref(
        &self,
        dir: &Path,
        full: &str,
        new: &str,
        old: Option<&str>,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if !plain_rev(full) || !full.starts_with("refs/") || !is_commit_id(new) || !old.is_none_or(is_commit_id) {
            return Err(GitError::Invalid("not a ref and its objects".into()));
        }
        let none = zeros(new.len());
        self.write(dir, &["update-ref", "--create-reflog", full, new, old.unwrap_or(&none)], None, run).map(drop)
    }

    /// Deletes a ref, as long as it is at `old`.
    pub fn delete_ref(&self, dir: &Path, full: &str, old: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !plain_rev(full) || !full.starts_with("refs/") || !is_commit_id(old) {
            return Err(GitError::Invalid("not a ref and its object".into()));
        }
        self.write(dir, &["update-ref", "-d", full, old], None, run).map(drop)
    }

    // ---- Where HEAD stands ----

    /// Switches to a local branch (never makes one from a remote).
    pub fn switch_branch(&self, dir: &Path, branch: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if branch.starts_with('-') || !self.branch_exists(dir, branch)? {
            return Err(gone(&format!("there is no branch {branch}")));
        }
        self.write_locked(dir, &["switch", "--no-guess", "--progress", branch], None, run).map(drop)
    }

    /// Checks a commit out without a branch.
    pub fn switch_detached(&self, dir: &Path, oid: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        self.write_locked(dir, &["switch", "--detach", "--progress", oid], None, run).map(drop)
    }

    /// Switches to a branch that follows a remote one: the local one of that name, else a new one.
    /// True when it was made.
    pub fn switch_tracking(
        &self,
        dir: &Path,
        remote: &str,
        branch: &str,
        run: &WriteRun<'_>,
    ) -> Result<bool, GitError> {
        if !plain_ref_name(remote) || !plain_ref_name(branch) {
            return Err(GitError::Invalid("not a valid name".into()));
        }
        if self.branch_exists(dir, branch)? {
            return self.switch_branch(dir, branch, run).map(|()| false);
        }
        let full = format!("refs/remotes/{remote}/{branch}");
        if self.ref_oid(dir, &full)?.is_none() {
            return Err(gone(&format!("there is no branch {remote}/{branch}")));
        }
        let args = ["switch", "--progress", "-c", branch, "--track", &full];
        self.write_locked(dir, &args, None, run).map(|_| true)
    }

    /// What checking out `branch` of `remote` does with the local branch of that name: it is made
    /// where there is none, goes forward where that loses nothing, and else stays where it is.
    pub fn tracking(&self, dir: &Path, remote: &str, branch: &str) -> Result<Tracking, GitError> {
        if !plain_ref_name(remote) || !plain_ref_name(branch) {
            return Err(GitError::Invalid("not a valid name".into()));
        }
        let full = format!("refs/remotes/{remote}/{branch}");
        let Some(to) = self.ref_oid(dir, &full)? else {
            return Err(gone(&format!("there is no branch {remote}/{branch}")));
        };
        let local = format!("refs/heads/{branch}");
        let format = "--format=%(refname)%00%(objectname)%00%(upstream)%00%(worktreepath)";
        let listed = self.read(dir, &["for-each-ref", format, &local])?;
        let listed = String::from_utf8_lossy(&listed).into_owned();
        let of = |line: &str| {
            let mut fields = line.split('\0').map(str::to_string);
            Some((fields.next()?, fields.next()?, fields.next()?, fields.next()?))
        };
        let found = listed.lines().filter_map(of).find(|(name, ..)| *name == local);
        let Some((_, at, upstream, worktree)) = found else { return Ok(Tracking::Make) };
        // Checked out here it moves with HEAD; in another worktree never under that worktree.
        let elsewhere = !worktree.is_empty() && self.current_branch(dir)?.as_deref() != Some(branch);
        let follows = Some(upstream).filter(|u| !u.is_empty() && *u != full).map(|u| {
            let short = u.strip_prefix("refs/remotes/").or_else(|| u.strip_prefix("refs/heads/"));
            short.map_or_else(|| u.clone(), str::to_string)
        });
        let (ahead, behind) = self.apart(dir, &at, &to)?;
        if ahead == 0 && behind > 0 && follows.is_none() && !elsewhere {
            return Ok(Tracking::Forward { at, to });
        }
        Ok(Tracking::Stay { ahead, behind, follows, elsewhere })
    }

    /// Makes a branch at a commit and switches to it. It follows none.
    pub fn switch_new(&self, dir: &Path, name: &str, start: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !self.valid_branch_name(dir, name)? {
            return Err(GitError::Invalid(format!("not a valid branch name: {name:?}")));
        }
        if !is_commit_id(start) {
            return Err(GitError::Invalid("a branch starts at a commit id".into()));
        }
        if self.branch_exists(dir, name)? {
            return Err(GitError::Invalid(format!("a branch {name:?} exists already")));
        }
        let args = ["switch", "--progress", "--no-track", "-c", name, start];
        self.write_locked(dir, &args, None, run).map(drop)
    }

    // ---- Branches ----

    /// Makes a branch at a commit without switching to it. It follows none.
    pub fn branch_at(&self, dir: &Path, name: &str, start: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !self.valid_branch_name(dir, name)? || !is_commit_id(start) {
            return Err(GitError::Invalid("a branch needs a valid name and a commit id".into()));
        }
        if self.branch_exists(dir, name)? {
            return Err(GitError::Invalid(format!("a branch {name:?} exists already")));
        }
        self.write(dir, &["branch", "--no-track", "--", name, start], None, run).map(drop)
    }

    /// Renames a branch, with its settings and its reflog.
    pub fn branch_rename(&self, dir: &Path, from: &str, to: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !plain_ref_name(from) || !self.valid_branch_name(dir, to)? {
            return Err(GitError::Invalid("not a valid branch name".into()));
        }
        if !self.branch_exists(dir, from)? {
            return Err(gone(&format!("there is no branch {from}")));
        }
        self.write(dir, &["branch", "-m", "--", from, to], None, run).map(drop)
    }

    /// Deletes a branch, also one whose commits are nowhere else: the caller asked.
    pub fn branch_delete(&self, dir: &Path, name: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !plain_ref_name(name) {
            return Err(GitError::Invalid("not a valid branch name".into()));
        }
        self.write(dir, &["branch", "-D", "--", name], None, run).map(drop)
    }

    /// The subjects of the commits no other branch, remote branch or tag has, `max` of them at
    /// most, and whether there are more.
    pub fn only_on(&self, dir: &Path, name: &str, max: usize) -> Result<(Vec<String>, bool), GitError> {
        if !plain_ref_name(name) {
            return Err(GitError::Invalid("not a valid branch name".into()));
        }
        let (own, exclude) = (format!("refs/heads/{name}"), format!("--exclude={name}"));
        let count = format!("--max-count={}", max + 1);
        let args = [
            "log",
            "--format=%s",
            &count,
            "--no-decorate",
            &own,
            "--not",
            &exclude,
            "--branches",
            "--remotes",
            "--tags",
            "--",
        ];
        let out = self.read(dir, &args)?;
        let mut subjects: Vec<String> =
            String::from_utf8_lossy(&out).lines().map(|l| cut(l.trim_end(), MAX_SUBJECT)).collect();
        let more = subjects.len() > max;
        subjects.truncate(max);
        Ok((subjects, more))
    }

    /// The entries of `branch.<name>.*` in the repository's own settings, for the branch to have
    /// them again. A value that is an address with a user or a password in it (`push -u <url>`
    /// writes the whole address into `branch.<name>.remote`) is left out: a secret is kept nowhere.
    pub fn branch_settings(&self, checkout: &Checkout, name: &str) -> Vec<(String, String)> {
        let of_branch = |key: &str| key_parts(key).is_some_and(|(s, sub, _)| s == "branch" && sub == Some(name));
        let entries = checkout.config.entries().iter();
        entries
            .filter(|e| e.scope == ConfigScope::Local && e.exact && of_branch(&e.key))
            .map(|e| (e.key.clone(), e.value.clone().unwrap_or_else(|| "true".to_string())))
            .filter(|(_, value)| !holds_secret(value))
            .collect()
    }

    /// Adds entries of [`Git::branch_settings`] again.
    pub fn put_branch_settings(
        &self,
        dir: &Path,
        entries: &[(String, String)],
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        for (key, value) in entries {
            if !key_parts(key).is_some_and(|(section, sub, _)| section == "branch" && sub.is_some()) {
                return Err(GitError::Invalid("not a setting of a branch".into()));
            }
            self.write(dir, &["config", "--local", "--add", key, value], None, run)?;
        }
        Ok(())
    }

    /// The commit a branch can go forward to and the one it is at: where its upstream is, when it
    /// has everything the branch has. `Ok(None)`: it is there already.
    pub fn forward_of(&self, dir: &Path, name: &str) -> Result<Option<(String, String)>, GitError> {
        if !plain_ref_name(name) {
            return Err(GitError::Invalid("not a valid branch name".into()));
        }
        let full = format!("refs/heads/{name}");
        let format = "--format=%(refname)%00%(objectname)%00%(upstream)";
        let listed = self.read(dir, &["for-each-ref", format, &full])?;
        let listed = String::from_utf8_lossy(&listed).into_owned();
        let of = |line: &str| {
            let mut fields = line.split('\0').map(str::to_string);
            Some((fields.next()?, fields.next()?, fields.next()?))
        };
        let found = listed.lines().filter_map(of).find(|(n, _, _)| *n == full);
        let Some((_, at, upstream)) = found else { return Err(gone(&format!("there is no branch {name}"))) };
        let Some(to) = Some(upstream).filter(|u| !u.is_empty()).map_or(Ok(None), |u| self.ref_oid(dir, &u))? else {
            return Err(gone(&format!("{name} follows no branch that is here")));
        };
        if to == at {
            return Ok(None);
        }
        if !self.is_ancestor(dir, &at, &to)? {
            // As git itself would say it.
            return Err(GitError::Failed {
                command: "update-ref".into(),
                code: "1".into(),
                stderr: format!("! [rejected] {name} (non-fast-forward)"),
            });
        }
        Ok(Some((at, to)))
    }

    /// Makes the branch `name` follow `branch` of `remote`, the branch of it here (its
    /// remote-tracking branch, as the remote's settings map them, says which); `None`: none.
    pub fn set_upstream(
        &self,
        dir: &Path,
        name: &str,
        upstream: Option<(&str, &str)>,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if !plain_ref_name(name) || upstream.is_some_and(|(r, b)| !plain_ref_name(r) || !plain_ref_name(b)) {
            return Err(GitError::Invalid("not a valid name".into()));
        }
        if !self.branch_exists(dir, name)? {
            return Err(gone(&format!("there is no branch {name}")));
        }
        let Some((remote, branch)) = upstream else {
            let set = self.run(dir, &["config", "--get", &format!("branch.{name}.merge")], Kind::Read)?;
            if !set.success() {
                // It follows nothing already.
                return Ok(());
            }
            return self.write(dir, &["branch", "--unset-upstream", name], None, run).map(drop);
        };
        let full = format!("refs/remotes/{remote}/{branch}");
        if self.ref_oid(dir, &full)?.is_none() {
            return Err(gone(&format!("there is no branch {remote}/{branch}")));
        }
        self.write(dir, &["branch", &format!("--set-upstream-to={full}"), name], None, run).map(drop)
    }

    /// Whether `old` is `new` or one of the commits before it.
    pub fn is_ancestor(&self, dir: &Path, old: &str, new: &str) -> Result<bool, GitError> {
        if !is_commit_id(old) || !is_commit_id(new) {
            return Err(GitError::Invalid("not commit ids".into()));
        }
        let out = self.run(dir, &["merge-base", "--is-ancestor", old, new], Kind::Read)?;
        match out.code {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => Err(out.failure()),
        }
    }

    // ---- Tags ----

    /// Makes a tag at a commit; with a message an annotated one.
    pub fn tag_create(
        &self,
        dir: &Path,
        name: &str,
        oid: &str,
        message: Option<&str>,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if !plain_ref_name(name) || !is_commit_id(oid) {
            return Err(GitError::Invalid("a tag needs a valid name and a commit id".into()));
        }
        match message {
            // `tag.gpgSign` would make an annotated one of it.
            None => self.write(dir, &["tag", "--no-sign", "--", name, oid], None, run),
            Some(text) => {
                let args = ["tag", "-a", "--cleanup=whitespace", "-F", "-", "--", name, oid];
                self.write(dir, &args, Some(text.as_bytes()), run)
            }
        }
        .map(drop)
    }
}

/// An address with a user or a password in it, where a token is pasted as either. SSH's user is
/// a name.
fn holds_secret(value: &str) -> bool {
    if matches!(check_address(value), Err(AddressProblem::Secret)) {
        return true;
    }
    let Some((scheme, rest)) = value.split_once("://") else { return false };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    authority.contains('@') && !scheme.to_ascii_lowercase().contains("ssh")
}

/// What was named is not there (any more).
pub(crate) fn gone(line: &str) -> GitError {
    GitError::Failed {
        command: "rev-parse".into(),
        code: "1".into(),
        stderr: format!("fatal: unknown revision: {line}"),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::GitError;
    use crate::errors::FailureCode;
    use crate::testing::{commit_all, git, git_ok, go, head, init_repo};

    #[test]
    fn branches_are_made_and_switched_to_with_checked_names() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let first = head(&git, &repo);
        for bad in ["", "-x", "a..b", "a b", "x.lock", "@", "a\nb"] {
            assert!(!git.valid_branch_name(&repo, bad).unwrap(), "{bad:?}");
            assert!(git.switch_new(&repo, bad, &first, &go().run()).is_err(), "{bad:?}");
        }
        git.switch_new(&repo, "feature/x", &first, &go().run()).unwrap();
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("feature/x"));
        assert!(git.switch_new(&repo, "feature/x", &first, &go().run()).is_err(), "exists");
        assert!(git.switch_new(&repo, "y", "main", &go().run()).is_err(), "a commit id only");
        git.switch_branch(&repo, "main", &go().run()).unwrap();
        assert_eq!(git.switch_branch(&repo, "nope", &go().run()).unwrap_err().code(), "gone");
        assert!(git.switch_branch(&repo, "--orphan", &go().run()).is_err());
        git.switch_detached(&repo, &first, &go().run()).unwrap();
        assert_eq!(git.current_branch(&repo).unwrap(), None);
        assert!(git.switch_detached(&repo, "main", &go().run()).is_err());
        let refs = git.refs_read(&git.checkout(&repo).unwrap()).unwrap();
        assert!(refs.locals.iter().all(|b| b.upstream.is_none()));
    }

    #[test]
    fn a_branch_is_made_at_a_commit_without_switching_to_it() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let first = head(&git, &repo);
        std::fs::write(repo.join("b.txt"), "b\n").unwrap();
        commit_all(&git, &repo, "second");
        std::fs::write(repo.join("b.txt"), "changed\n").unwrap();
        git.branch_at(&repo, "side", &first, &go().run()).unwrap();
        // HEAD and the files stay; the branch is at the commit and follows nothing.
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("main"));
        assert_eq!(std::fs::read_to_string(repo.join("b.txt")).unwrap(), "changed\n");
        assert_eq!(git.ref_oid(&repo, "refs/heads/side").unwrap().as_deref(), Some(first.as_str()));
        let refs = git.refs_read(&git.checkout(&repo).unwrap()).unwrap();
        assert!(refs.locals.iter().any(|b| b.name == "side" && !b.current && b.upstream.is_none()));
        assert!(git.branch_at(&repo, "side", &first, &go().run()).is_err(), "exists");
        assert!(git.branch_at(&repo, "a..b", &first, &go().run()).is_err(), "a bad name");
        assert!(git.branch_at(&repo, "y", "main", &go().run()).is_err(), "a commit id only");
    }

    #[test]
    fn a_remote_branch_is_followed_by_a_local_one() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let origin = init_repo(&git, &tmp.path().join("origin"));
        git_ok(&git, &origin, &["branch", "topic"]);
        let repo = tmp.path().join("clone");
        git_ok(&git, tmp.path(), &["clone", "-q", &origin.display().to_string(), "clone"]);
        // A tag of the same name is not meant.
        git_ok(&git, &repo, &["tag", "origin/topic"]);
        assert!(git.switch_tracking(&repo, "origin", "topic", &go().run()).unwrap());
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("topic"));
        assert_eq!(git_ok(&git, &repo, &["config", "branch.topic.merge"]), "refs/heads/topic");
        git.switch_branch(&repo, "main", &go().run()).unwrap();
        assert!(!git.switch_tracking(&repo, "origin", "topic", &go().run()).unwrap(), "it is here already");
        assert_eq!(git.switch_tracking(&repo, "origin", "none", &go().run()).unwrap_err().code(), "gone");
        assert_eq!(git.full_ref(&repo, "main").unwrap().as_deref(), Some("refs/heads/main"));
        assert_eq!(git.full_ref(&repo, "origin/main").unwrap().as_deref(), Some("refs/remotes/origin/main"));
        assert_eq!(git.full_ref(&repo, "origin/topic").unwrap().as_deref(), Some("refs/remotes/origin/topic"));
        assert_eq!(git.full_ref(&repo, "origin").unwrap(), None, "a folder of refs is none");
        assert!(git.full_ref(&repo, "-x").is_err());
    }

    #[test]
    fn a_remote_branch_takes_the_local_one_of_its_name_forward_only_where_that_loses_nothing() {
        use crate::branch::Tracking;
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let c0 = head(&git, &repo);
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", "c1"]);
        let c1 = head(&git, &repo);
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", "c2"]);
        let c2 = head(&git, &repo);
        git_ok(&git, &repo, &["remote", "add", "origin", "https://host.example/o/r.git"]);
        git_ok(&git, &repo, &["remote", "add", "fork", "https://host.example/me/r.git"]);
        // Each local branch at `at`, its namesake of origin at `there`, followed or not.
        let pair = |name: &str, at: &str, there: &str, follows: Option<&str>| {
            git_ok(&git, &repo, &["update-ref", &format!("refs/remotes/origin/{name}"), there]);
            git_ok(&git, &repo, &["branch", "-q", "--no-track", name, at]);
            if let Some(up) = follows {
                git_ok(&git, &repo, &["branch", "-q", &format!("--set-upstream-to={up}"), name]);
            }
        };
        pair("behind", &c0, &c2, Some("origin/behind"));
        pair("even", &c2, &c2, Some("origin/even"));
        pair("ahead", &c2, &c0, Some("origin/ahead"));
        pair("loose", &c0, &c2, None);
        git_ok(&git, &repo, &["update-ref", "refs/remotes/fork/other", &c0]);
        pair("other", &c0, &c2, Some("fork/other"));
        let own = git_ok(&git, &repo, &["commit-tree", "-p", &c1, "-m", "own", &format!("{c1}^{{tree}}")]);
        pair("apart", &own, &c2, Some("origin/apart"));
        pair("busy", &c0, &c2, Some("origin/busy"));
        let wt = tmp.path().join("busy-wt");
        git_ok(&git, &repo, &["worktree", "add", "-q", &wt.display().to_string(), "busy"]);
        git_ok(&git, &repo, &["update-ref", "refs/remotes/origin/new", &c2]);

        let of = |name: &str| git.tracking(&repo, "origin", name).unwrap();
        let stay = |ahead, behind, follows: Option<&str>, elsewhere| Tracking::Stay {
            ahead,
            behind,
            follows: follows.map(str::to_string),
            elsewhere,
        };
        assert_eq!(of("new"), Tracking::Make);
        assert_eq!(of("behind"), Tracking::Forward { at: c0.clone(), to: c2.clone() });
        // Following nothing, it goes forward too: it follows nothing else.
        assert_eq!(of("loose"), Tracking::Forward { at: c0.clone(), to: c2.clone() });
        assert_eq!(of("even"), stay(0, 0, None, false));
        assert_eq!(of("ahead"), stay(2, 0, None, false));
        assert_eq!(of("apart"), stay(1, 1, None, false));
        assert_eq!(of("other"), stay(0, 2, Some("fork/other"), false));
        assert_eq!(of("busy"), stay(0, 2, None, true));
        // Checked out here it goes forward with HEAD.
        git_ok(&git, &repo, &["switch", "-q", "behind"]);
        assert_eq!(of("behind"), Tracking::Forward { at: c0.clone(), to: c2.clone() });
        assert_eq!(git.tracking(&repo, "origin", "nope").unwrap_err().code(), "gone");
        assert_eq!(git.tracking(&repo, "-x", "behind").unwrap_err().code(), "invalid");
        assert_eq!(git.apart(&repo, &own, &c2).unwrap(), (1, 1));
        assert!(git.apart(&repo, "main", &c2).is_err(), "commit ids only");
    }

    #[test]
    fn a_deleted_branch_comes_back_with_its_settings() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "-c", "feature/x"]);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "only here");
        for (key, value) in [("remote", "origin"), ("merge", "refs/heads/x"), ("description", "two\nlines")] {
            git_ok(&git, &repo, &["config", &format!("branch.feature/x.{key}"), value]);
        }
        let at = head(&git, &repo);
        assert_eq!(git.only_on(&repo, "feature/x", 5).unwrap(), (vec!["only here".to_string()], false));
        assert_eq!(git.only_on(&repo, "main", 5).unwrap(), (vec![], false));
        let here = git.branch_delete(&repo, "feature/x", &go().run()).unwrap_err();
        assert!(here.line().contains("feature/x"), "checked out: {here}");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        let kept = git.branch_settings(&git.checkout(&repo).unwrap(), "feature/x");
        assert_eq!(kept.len(), 3);
        git.branch_delete(&repo, "feature/x", &go().run()).unwrap();
        assert_eq!(git.ref_oid(&repo, "refs/heads/feature/x").unwrap(), None);
        assert!(git.branch_settings(&git.checkout(&repo).unwrap(), "feature/x").is_empty());
        git.put_ref(&repo, "refs/heads/feature/x", &at, None, &go().run()).unwrap();
        git.put_branch_settings(&repo, &kept, &go().run()).unwrap();
        assert_eq!(git.ref_oid(&repo, "refs/heads/feature/x").unwrap(), Some(at.clone()));
        assert_eq!(git.branch_settings(&git.checkout(&repo).unwrap(), "feature/x"), kept);
        // Somebody else's ref of that name is not replaced.
        assert!(git.put_ref(&repo, "refs/heads/feature/x", &at, None, &go().run()).is_err());
        assert!(git.put_branch_settings(&repo, &[("core.hooksPath".into(), "x".into())], &go().run()).is_err());
        // An address with a token in it is kept nowhere: `push -u <address>` writes it there.
        for (value, kept) in [
            ("https://user:ghp_0123456789@github.com/o/r", false),
            ("https://ghp_0123456789@github.com/o/r", false),
            ("https://x-access-token@host.example/o/r.git", false),
            ("ssh://git@host.example/o/r.git", true),
            ("git@host.example:o/r.git", true),
            ("https://host.example/o/r.git", true),
        ] {
            git_ok(&git, &repo, &["config", "branch.feature/x.pushRemote", value]);
            let settings = git.branch_settings(&git.checkout(&repo).unwrap(), "feature/x");
            assert_eq!(settings.iter().any(|(_, v)| v == value), kept, "{value}");
        }
        let (many, more) = {
            git_ok(&git, &repo, &["switch", "-q", "feature/x"]);
            for n in 0..3 {
                git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", &format!("more {n}")]);
            }
            git.only_on(&repo, "feature/x", 2).unwrap()
        };
        assert_eq!((many, more), (vec!["more 2".to_string(), "more 1".to_string()], true));
    }

    #[test]
    fn a_branch_is_renamed_and_goes_forward_to_its_upstream_only() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["branch", "old"]);
        git.branch_rename(&repo, "old", "new", &go().run()).unwrap();
        assert!(git.branch_exists(&repo, "new").unwrap() && !git.branch_exists(&repo, "old").unwrap());
        assert_eq!(git.branch_rename(&repo, "old", "x", &go().run()).unwrap_err().code(), "gone");
        assert!(git.branch_rename(&repo, "new", "main", &go().run()).is_err(), "taken");
        assert!(git.branch_rename(&repo, "new", "a..b", &go().run()).is_err());

        assert_eq!(git.forward_of(&repo, "new").unwrap_err().code(), "gone", "it follows nothing");
        git_ok(&git, &repo, &["branch", "-q", "--set-upstream-to=main", "new"]);
        assert_eq!(git.forward_of(&repo, "new").unwrap(), None, "there already");
        let at = head(&git, &repo);
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", "next"]);
        let to = head(&git, &repo);
        assert_eq!(git.forward_of(&repo, "new").unwrap(), Some((at.clone(), to.clone())));
        git.put_ref(&repo, "refs/heads/new", &to, Some(&at), &go().run()).unwrap();
        assert!(git.put_ref(&repo, "refs/heads/new", &to, Some(&at), &go().run()).is_err(), "it moved meanwhile");
        git_ok(&git, &repo, &["switch", "-q", "new"]);
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", "apart"]);
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", "elsewhere"]);
        assert_eq!(git.forward_of(&repo, "new").unwrap_err().cause(), Some(FailureCode::Behind));
        assert!(git.forward_of(&repo, "none").is_err());
    }

    #[test]
    fn a_branch_follows_a_remotes_branch_and_then_none() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["remote", "add", "origin", "https://host.example/o/r.git"]);
        git_ok(&git, &repo, &["remote", "add", "my/fork", "https://host.example/me/r.git"]);
        for full in ["refs/remotes/origin/main", "refs/remotes/my/fork/feature/x"] {
            git_ok(&git, &repo, &["update-ref", full, "HEAD"]);
        }
        git_ok(&git, &repo, &["branch", "topic"]);
        let settings = || git_ok(&git, &repo, &["config", "--get-regexp", "^branch\\.topic\\."]);
        git.set_upstream(&repo, "topic", Some(("origin", "main")), &go().run()).unwrap();
        assert_eq!(settings(), "branch.topic.remote origin\nbranch.topic.merge refs/heads/main");
        // A remote whose name has a slash, and a branch whose name has one.
        git.set_upstream(&repo, "topic", Some(("my/fork", "feature/x")), &go().run()).unwrap();
        assert_eq!(settings(), "branch.topic.remote my/fork\nbranch.topic.merge refs/heads/feature/x");
        git.set_upstream(&repo, "topic", None, &go().run()).unwrap();
        assert!(!crate::testing::git_try(&git, &repo, &["config", "--get-regexp", "^branch\\.topic\\."]));
        // Following nothing already is no failure.
        git.set_upstream(&repo, "topic", None, &go().run()).unwrap();
        let gone = |e: GitError| e.code() == "gone";
        assert!(gone(git.set_upstream(&repo, "topic", Some(("origin", "nope")), &go().run()).unwrap_err()));
        assert!(gone(git.set_upstream(&repo, "nobody", Some(("origin", "main")), &go().run()).unwrap_err()));
        for (name, remote, branch) in
            [("-x", "origin", "main"), ("topic", "--all", "main"), ("topic", "origin", "a..b")]
        {
            let refused = git.set_upstream(&repo, name, Some((remote, branch)), &go().run()).unwrap_err();
            assert_eq!(refused.code(), "invalid", "{name} {remote} {branch}");
        }
    }

    #[test]
    fn tags_are_plain_or_hold_a_message() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let at = head(&git, &repo);
        // A setting that signs every tag does not make an annotated one of a plain one.
        git_ok(&git, &repo, &["config", "tag.gpgSign", "true"]);
        git.tag_create(&repo, "v1", &at, None, &go().run()).unwrap();
        assert_eq!(git.ref_oid(&repo, "refs/tags/v1").unwrap(), Some(at.clone()));
        git_ok(&git, &repo, &["config", "tag.gpgSign", "false"]);
        git.tag_create(&repo, "v2", &at, Some("second\n\n# not a comment"), &go().run()).unwrap();
        let object = git.ref_oid(&repo, "refs/tags/v2").unwrap().unwrap();
        assert_ne!(object, at);
        let body = git_ok(&git, &repo, &["for-each-ref", "--format=%(contents)", "refs/tags/v2"]);
        assert!(body.contains("# not a comment"), "{body}");
        assert!(git.tag_create(&repo, "v1", &at, None, &go().run()).is_err(), "taken");
        assert!(git.tag_create(&repo, "v 3", &at, None, &go().run()).is_err());
        git.delete_ref(&repo, "refs/tags/v2", &object, &go().run()).unwrap();
        git.put_ref(&repo, "refs/tags/v2", &object, None, &go().run()).unwrap();
        assert_eq!(git.ref_oid(&repo, "refs/tags/v2").unwrap(), Some(object), "the same annotated tag");
        assert!(git.delete_ref(&repo, "refs/tags/v2", &at, &go().run()).is_err(), "not where it is");
    }
}
