//! What reaches a remote (docs/design/redesign/git.md 6.4): fetch, prune, pull, push (also with a
//! lease), deleting and pushing a remote's names, fetching a pull request's head, clone and
//! submodules. On the user's click only (or the background fetch the user turned on), as the
//! identity of the operation says; nothing here asks the user anything itself, and nothing tries
//! again.
//!
//! Runs are [`Kind::Net`]: no time limit, cancelled at once. Their progress reaches the
//! operation's listener as git prints it. None of them goes into a submodule (whatever the
//! settings say): git would run what the submodule's own settings and hooks name there, which
//! nobody looked at. Submodules are fetched with an update of their own.

use std::path::Path;

use crate::checks::{is_commit_id, plain_path, plain_ref_name};
use crate::errors::{FailureCode, Ran, Verdict, classify};
use crate::invocation::Kind;
use crate::locks;
use crate::progress::Progress;
use crate::run::{Git, GitError, RunOut, RunSpec, WriteRun};
use crate::sequence::Ended;
use crate::{RepoRoots, porcelain};

/// Paths a submodule update names on its command line at most.
const MAX_SUBMODULES: usize = 300;

/// A push of the superproject only: also not the check of what its submodules pushed.
const NO_SUBMODULES: &str = "--recurse-submodules=no";

/// How Pull brings the upstream in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullMode {
    /// HEAD's own commits go on top; the user's merges stay.
    Rebase,
    /// A merge commit where the histories differ.
    Merge,
    /// The branch's own rule (`branch.<name>.rebase`), as git reads it.
    Branch,
}

/// A push of one branch.
#[derive(Clone, Copy, Debug)]
pub struct Push<'a> {
    pub remote: &'a str,
    /// The local branch.
    pub branch: &'a str,
    /// Its name there.
    pub to: &'a str,
    /// The branch follows what it pushed to from now on.
    pub set_upstream: bool,
    /// Replace what is there, but only while it is still this commit.
    pub lease: Option<&'a str>,
}

/// What a fetch into a local branch did with it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HeadFetch {
    /// Made, moved on to the fetched commit, or there already.
    Moved,
    /// It has commits of its own that the fetched one has not: it stays as it is.
    Kept,
}

fn name(text: &str) -> Result<(), GitError> {
    if plain_ref_name(text) { Ok(()) } else { Err(GitError::Invalid("not a valid name".into())) }
}

/// Git refused to move a branch to a commit that has not all of its own.
fn not_forward(e: &GitError) -> bool {
    let GitError::Failed { stderr, .. } = e else { return false };
    matches!(classify(&Ran { stderr, ..Ran::default() }), Verdict::Failed(f) if f.code == FailureCode::Behind)
}

impl Git {
    /// Runs a write that reaches a remote, as [`Git::act`] does a local one.
    pub(crate) fn reach<S: AsRef<std::ffi::OsStr>>(
        &self,
        dir: &Path,
        args: &[S],
        run: &WriteRun<'_>,
    ) -> Result<RunOut, GitError> {
        let invocation = self.invocation(dir, args, Kind::Net, run.identity);
        let spec = RunSpec::new(invocation, Kind::Net).cancel(run.cancel);
        let Some(listener) = run.listener else { return self.execute(spec) };
        let mut heard = |p: Progress| listener.progress(p);
        let out = self.execute(spec.progress(&mut heard))?;
        listener.ran(&out);
        Ok(out)
    }

    /// [`Git::reach`] with a non-zero exit as [`GitError::Failed`] in git's words, which a push
    /// prints on stdout.
    fn reached<S: AsRef<std::ffi::OsStr>>(
        &self,
        dir: &Path,
        args: &[S],
        run: &WriteRun<'_>,
    ) -> Result<RunOut, GitError> {
        let out = self.reach(dir, args, run)?;
        if out.success() { Ok(out) } else { Err(out.refusal()) }
    }

    /// Fetches every remote, or one.
    pub fn fetch(&self, dir: &Path, remote: Option<&str>, run: &WriteRun<'_>) -> Result<(), GitError> {
        let args = match remote {
            Some(remote) => {
                name(remote)?;
                vec!["fetch", "--progress", "--no-recurse-submodules", remote]
            }
            None => vec!["fetch", "--progress", "--no-recurse-submodules", "--all"],
        };
        self.reached(dir, &args, run).map(drop)
    }

    /// Takes the names of a remote's branches out that are gone there.
    pub fn prune(&self, dir: &Path, remote: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        name(remote)?;
        self.reached(dir, &["remote", "prune", remote], run).map(drop)
    }

    /// Brings the upstream into HEAD's branch; changes are put aside meanwhile. Stopping on
    /// conflicts is a state. It runs once: another process's index is waited for before it
    /// starts, and one taken while it fetched fails it (`indexLocked`), as a second run would
    /// reach the remote, and ask its questions, again.
    pub fn pull(&self, roots: &RepoRoots, mode: PullMode, run: &WriteRun<'_>) -> Result<Ended, GitError> {
        let dir = &roots.top_level;
        // Submodules move on a click of their own.
        let mut args = vec![
            "-c",
            "submodule.recurse=false",
            "pull",
            "--progress",
            "--no-recurse-submodules",
            "--autostash",
            "--no-edit",
        ];
        match mode {
            PullMode::Rebase => args.push("--rebase=merges"),
            PullMode::Merge => args.extend(["--no-rebase", "--ff"]),
            PullMode::Branch => {}
        }
        locks::wait_for_index(&roots.git_dir, run.cancel);
        let out = self.reach(dir, &args, run)?;
        self.ended(dir, out)
    }

    /// Pushes a branch: `refs/heads/<branch>` to `refs/heads/<to>` of the remote.
    pub fn push(&self, dir: &Path, push: &Push<'_>, run: &WriteRun<'_>) -> Result<(), GitError> {
        name(push.remote)?;
        name(push.branch)?;
        name(push.to)?;
        let mut args: Vec<String> =
            ["push", "--progress", "--porcelain", NO_SUBMODULES].into_iter().map(String::from).collect();
        if push.set_upstream {
            args.push("--set-upstream".into());
        }
        if let Some(expected) = push.lease {
            if !is_commit_id(expected) {
                return Err(GitError::Invalid("not a commit id".into()));
            }
            args.push(format!("--force-with-lease=refs/heads/{}:{expected}", push.to));
            args.push("--force-if-includes".into());
        }
        args.push(push.remote.into());
        args.push(format!("refs/heads/{}:refs/heads/{}", push.branch, push.to));
        self.reached(dir, &args, run).map(drop)
    }

    /// Pushes a tag.
    pub fn push_tag(&self, dir: &Path, remote: &str, tag: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        name(remote)?;
        name(tag)?;
        let spec = format!("refs/tags/{tag}:refs/tags/{tag}");
        self.reached(dir, &["push", "--progress", "--porcelain", NO_SUBMODULES, remote, &spec], run).map(drop)
    }

    /// Deletes a branch (`refs/heads/…`) or a tag (`refs/tags/…`) on a remote.
    pub fn push_delete(&self, dir: &Path, remote: &str, full: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        name(remote)?;
        let short = full.strip_prefix("refs/heads/").or_else(|| full.strip_prefix("refs/tags/"));
        if !short.is_some_and(plain_ref_name) {
            return Err(GitError::Invalid("not the whole name of a branch or a tag".into()));
        }
        self.reached(dir, &["push", "--porcelain", NO_SUBMODULES, remote, "--delete", full], run).map(drop)
    }

    /// Fetches `src` of a remote (a pull request's head) into the local branch `branch`. A branch
    /// it makes follows `src` from then on. One that is there moves on to a commit that has all
    /// of its own; it is replaced only while it is where a fetch left it, which holds nothing of
    /// the user's (the request's author rewrote it since).
    pub fn fetch_into(
        &self,
        dir: &Path,
        remote: &str,
        src: &str,
        branch: &str,
        run: &WriteRun<'_>,
    ) -> Result<HeadFetch, GitError> {
        name(remote)?;
        name(branch)?;
        if !src.starts_with("refs/") || !plain_ref_name(&src["refs/".len()..]) {
            return Err(GitError::Invalid("not the whole name of a ref".into()));
        }
        let full = format!("refs/heads/{branch}");
        let before = self.ref_oid(dir, &full)?;
        let replace = match &before {
            Some(tip) => self.fetched_last(dir, &full, tip)?,
            None => false,
        };
        let spec = format!("{}{src}:{full}", if replace { "+" } else { "" });
        let out = self.reach(dir, &["fetch", "--progress", "--no-recurse-submodules", remote, &spec], run)?;
        if !out.success() {
            let refusal = out.refusal();
            let kept = before.is_some() && not_forward(&refusal) && self.ref_oid(dir, &full)? == before;
            return if kept { Ok(HeadFetch::Kept) } else { Err(refusal) };
        }
        if before.is_none() {
            for (key, value) in [("remote", remote), ("merge", src)] {
                self.write(dir, &["config", "--local", &format!("branch.{branch}.{key}"), value], None, run)?;
            }
        }
        Ok(HeadFetch::Moved)
    }

    /// The newest entry of the reflog of `full` is a fetch that left it at `tip`: nothing was
    /// committed there or moved it since. Without a reflog nobody can tell.
    fn fetched_last(&self, dir: &Path, full: &str, tip: &str) -> Result<bool, GitError> {
        let out = self.run(dir, &["log", "-g", "-n1", "--format=%H%x00%gs", full, "--"], Kind::Read)?;
        let text = out.text();
        let last = text.split_once('\0').filter(|_| out.success());
        Ok(last.is_some_and(|(oid, subject)| oid == tip && subject.starts_with("fetch ")))
    }

    /// Clones `url` into `into` of `parent` (`.` for `parent` itself, which is empty).
    pub fn clone_repo(&self, parent: &Path, url: &str, into: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        crate::remote_url::check_address(url)
            .map_err(|_| GitError::Invalid("not an address of a repository".into()))?;
        if into != "." && !plain_path(into) {
            return Err(GitError::Invalid("not a folder's name".into()));
        }
        self.reached(parent, &["clone", "--progress", "--recurse-submodules", "--", url, into], run).map(drop)
    }

    /// Checks out what a superproject records of its submodules, with theirs.
    pub fn submodule_update(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        if paths.is_empty() || paths.len() > MAX_SUBMODULES || !paths.iter().all(|p| plain_path(p)) {
            return Err(GitError::Invalid("not submodules of the repository".into()));
        }
        let mut args: Vec<&str> = vec!["submodule", "update", "--init", "--recursive", "--progress", "--"];
        args.extend(paths.iter().map(String::as_str));
        self.reached(dir, &args, run).map(drop)
    }

    /// The branch a remote's HEAD names (its default branch, as the last fetch saw it).
    pub fn remote_head(&self, dir: &Path, remote: &str) -> Result<Option<String>, GitError> {
        name(remote)?;
        let full = format!("refs/remotes/{remote}/HEAD");
        let out = self.run(dir, &["symbolic-ref", "-q", &full], Kind::Read)?;
        let prefix = format!("refs/remotes/{remote}/");
        Ok(out.success().then(|| out.text()).and_then(|t| t.strip_prefix(&prefix).map(str::to_string)))
    }

    /// Fetches what a partial clone left on the remote for `objects` (`<rev>:<path>`, `:<path>`):
    /// each is read once, which brings it.
    pub fn download(&self, dir: &Path, objects: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        for object in objects {
            let (rev, path) = object.split_once(':').ok_or_else(|| GitError::Invalid("not an object".into()))?;
            let base = rev.strip_suffix('^').unwrap_or(rev);
            let known = rev.is_empty() || is_commit_id(base) || base == "HEAD";
            if !known || !plain_path(path) {
                return Err(GitError::Invalid("not an object".into()));
            }
            let id = self.run(dir, &["rev-parse", "--verify", "--quiet", "--end-of-options", object], Kind::Read)?;
            // What is not there at that place has nothing to bring.
            let Some(id) = id.success().then(|| id.text()).filter(|i| is_commit_id(i)) else { continue };
            self.reached(dir, &["cat-file", "-s", &id], run)?;
        }
        Ok(())
    }

    /// The subjects of the commits `theirs` has and `mine` has not: what a force push replaces.
    /// At most `most`, and whether there are more.
    pub fn only_in(&self, dir: &Path, mine: &str, theirs: &str, most: usize) -> Result<(Vec<String>, bool), GitError> {
        if !is_commit_id(mine) || !is_commit_id(theirs) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        let range = format!("{mine}..{theirs}");
        let n = format!("-n{}", most + 1);
        let out = self.read(dir, &["log", "-z", "--format=%s", &n, &range, "--"])?;
        let mut subjects: Vec<String> = porcelain::nul_paths(&out).into_iter().map(|s| s.trim().to_string()).collect();
        let more = subjects.len() > most;
        subjects.truncate(most);
        Ok((subjects, more))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, git_try, go, head, init_repo};

    /// A repository with a bare remote it pushed `main` to, and a second clone of that remote.
    struct Remote {
        _tmp: tempfile::TempDir,
        git: Git,
        repo: std::path::PathBuf,
        bare: std::path::PathBuf,
        other: std::path::PathBuf,
    }

    fn remote() -> Option<Remote> {
        let git = git()?;
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let bare = tmp.path().join("remote.git");
        git_ok(&git, tmp.path(), &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()]);
        git_ok(&git, &repo, &["remote", "add", "origin", bare.to_str().unwrap()]);
        git_ok(&git, &repo, &["push", "-q", "-u", "origin", "main"]);
        let other = tmp.path().join("other");
        git_ok(&git, tmp.path(), &["clone", "-q", bare.to_str().unwrap(), other.to_str().unwrap()]);
        Some(Remote { _tmp: tmp, git, repo, bare, other })
    }

    fn their_commit(r: &Remote, file: &str, text: &str) {
        git_ok(&r.git, &r.other, &["pull", "-q", "--rebase"]);
        std::fs::write(r.other.join(file), text).unwrap();
        commit_all(&r.git, &r.other, &format!("theirs {file}"));
        git_ok(&r.git, &r.other, &["push", "-q", "origin", "main"]);
    }

    #[test]
    fn fetch_and_prune_bring_the_remote_names_up_to_date() {
        let Some(r) = remote() else { return };
        their_commit(&r, "a.txt", "a\n");
        git_ok(&r.git, &r.other, &["push", "-q", "origin", "main:gone-soon"]);
        r.git.fetch(&r.repo, None, &go().run()).unwrap();
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]), head(&r.git, &r.other));
        assert!(r.git.ref_oid(&r.repo, "refs/remotes/origin/gone-soon").unwrap().is_some());
        git_ok(&r.git, &r.other, &["push", "-q", "origin", "--delete", "gone-soon"]);
        r.git.fetch(&r.repo, Some("origin"), &go().run()).unwrap();
        assert!(r.git.ref_oid(&r.repo, "refs/remotes/origin/gone-soon").unwrap().is_some(), "the user's prune rule");
        r.git.prune(&r.repo, "origin", &go().run()).unwrap();
        assert_eq!(r.git.ref_oid(&r.repo, "refs/remotes/origin/gone-soon").unwrap(), None);
        assert_eq!(r.git.fetch(&r.repo, Some("--upload-pack=x"), &go().run()).unwrap_err().code(), "invalid");
        let gone = r.git.fetch(&r.repo, Some("nowhere"), &go().run()).unwrap_err();
        assert!(matches!(gone, GitError::Failed { .. }), "{gone}");
    }

    #[test]
    fn pull_rebases_on_top_and_keeps_a_local_merge() {
        let Some(r) = remote() else { return };
        // A local merge of a side branch, then theirs.
        git_ok(&r.git, &r.repo, &["switch", "-q", "-c", "side"]);
        std::fs::write(r.repo.join("side.txt"), "side\n").unwrap();
        commit_all(&r.git, &r.repo, "side");
        git_ok(&r.git, &r.repo, &["switch", "-q", "main"]);
        std::fs::write(r.repo.join("mine.txt"), "mine\n").unwrap();
        commit_all(&r.git, &r.repo, "mine");
        git_ok(&r.git, &r.repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
        their_commit(&r, "theirs.txt", "theirs\n");
        // Something uncommitted comes along.
        std::fs::write(r.repo.join("README.md"), "# changed\n").unwrap();
        let end = r.git.pull(&git_roots(&r), PullMode::Rebase, &go().run()).unwrap();
        assert_eq!(end, Ended::default());
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "HEAD^2"]).len(), 40, "the merge is a merge still");
        assert!(git_ok(&r.git, &r.repo, &["log", "--format=%s"]).contains("theirs theirs.txt"));
        assert_eq!(std::fs::read_to_string(r.repo.join("README.md")).unwrap(), "# changed\n");
        let ahead = git_ok(&r.git, &r.repo, &["rev-list", "--count", "origin/main..HEAD"]);
        assert_eq!(ahead, "3", "mine, side and the merge, and nothing else on top");
    }

    fn git_roots(r: &Remote) -> RepoRoots {
        r.git.checkout(&r.repo).unwrap().roots.clone()
    }

    #[test]
    fn a_pull_that_meets_a_held_index_runs_once() {
        let Some(r) = remote() else { return };
        let Some((git, runs)) = crate::testing::counting() else { return };
        let theirs = {
            their_commit(&r, "t.txt", "t\n");
            head(&r.git, &r.other)
        };
        // Another process's, the whole time.
        std::fs::write(r.repo.join(".git").join("index.lock"), "").unwrap();
        let roots = git_roots(&r);
        runs.take();
        let held = git.pull(&roots, PullMode::Merge, &go().run()).unwrap_err();
        assert!(locks::is_locked(&held), "{held}");
        let pulls = runs.take().iter().filter(|c| c.split(' ').any(|a| a == "pull")).count();
        assert_eq!(pulls, 1, "it reached the remote once");
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]), theirs, "what it fetched stays");
        std::fs::remove_file(r.repo.join(".git").join("index.lock")).unwrap();
        assert_eq!(git.pull(&roots, PullMode::Merge, &go().run()).unwrap(), Ended::default());
        assert_eq!(head(&r.git, &r.repo), theirs);
    }

    #[test]
    fn pull_merges_and_stops_on_conflicts_and_says_so_of_put_aside_changes() {
        let Some(r) = remote() else { return };
        std::fs::write(r.repo.join("f.txt"), "mine\n").unwrap();
        commit_all(&r.git, &r.repo, "mine");
        their_commit(&r, "g.txt", "theirs\n");
        let end = r.git.pull(&git_roots(&r), PullMode::Merge, &go().run()).unwrap();
        assert_eq!(end, Ended::default());
        assert_eq!(git_ok(&r.git, &r.repo, &["log", "-1", "--format=%P"]).split(' ').count(), 2, "a merge commit");
        // Their change to the same line: it stops.
        their_commit(&r, "f.txt", "theirs\n");
        std::fs::write(r.repo.join("f.txt"), "mine again\n").unwrap();
        commit_all(&r.git, &r.repo, "mine again");
        let end = r.git.pull(&git_roots(&r), PullMode::Merge, &go().run()).unwrap();
        assert!(end.stopped);
        assert!(r.git.in_progress(&git_roots(&r)).unwrap().is_some());
        git_ok(&r.git, &r.repo, &["merge", "--abort"]);
        // A change in the way of what comes, that does not fit back: it waits in a stash.
        git_ok(&r.git, &r.repo, &["reset", "-q", "--hard", "origin/main"]);
        their_commit(&r, "README.md", "# theirs\n");
        std::fs::write(r.repo.join("README.md"), "# uncommitted\n").unwrap();
        let end = r.git.pull(&git_roots(&r), PullMode::Merge, &go().run()).unwrap();
        assert!(end.autostash_conflict, "{end:?}");
        assert!(!git_ok(&r.git, &r.repo, &["stash", "list"]).is_empty());
    }

    #[test]
    fn a_push_says_why_it_was_refused_and_a_lease_replaces_only_what_was_seen() {
        let Some(r) = remote() else { return };
        std::fs::write(r.repo.join("a.txt"), "a\n").unwrap();
        commit_all(&r.git, &r.repo, "a");
        fn push<'a>(to: &'a str, set_upstream: bool, lease: Option<&'a str>) -> Push<'a> {
            Push { remote: "origin", branch: "main", to, set_upstream, lease }
        }
        r.git.push(&r.repo, &push("main", false, None), &go().run()).unwrap();
        assert_eq!(git_ok(&r.git, &r.bare, &["rev-parse", "main"]), head(&r.git, &r.repo));
        // A new branch, followed from now on.
        git_ok(&r.git, &r.repo, &["switch", "-q", "-c", "topic"]);
        let topic = Push { branch: "topic", ..push("topic", true, None) };
        r.git.push(&r.repo, &topic, &go().run()).unwrap();
        assert_eq!(git_ok(&r.git, &r.repo, &["config", "branch.topic.remote"]), "origin");
        git_ok(&r.git, &r.repo, &["switch", "-q", "main"]);
        // Theirs is ahead: refused as such.
        their_commit(&r, "b.txt", "b\n");
        let seen = git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]);
        std::fs::write(r.repo.join("c.txt"), "c\n").unwrap();
        commit_all(&r.git, &r.repo, "c");
        let behind = r.git.push(&r.repo, &push("main", false, None), &go().run()).unwrap_err();
        let classified =
            crate::errors::classify(&crate::errors::Ran { stderr: &behind.to_string(), ..Default::default() });
        assert!(matches!(classified, crate::errors::Verdict::Failed(f) if f.code == crate::FailureCode::Behind));
        // A lease on what was seen before they pushed is stale.
        let stale = r.git.push(&r.repo, &push("main", false, Some(&seen)), &go().run()).unwrap_err();
        let classified =
            crate::errors::classify(&crate::errors::Ran { stderr: &stale.to_string(), ..Default::default() });
        assert!(matches!(classified, crate::errors::Verdict::Failed(f) if f.code == crate::FailureCode::StaleLease));
        // After a fetch the lease names what is there: theirs is replaced.
        r.git.fetch(&r.repo, None, &go().run()).unwrap();
        let (subjects, more) = r
            .git
            .only_in(&r.repo, &head(&r.git, &r.repo), &git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]), 5)
            .unwrap();
        assert_eq!((subjects, more), (vec!["theirs b.txt".to_string()], false));
        let seen = git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]);
        // `--force-if-includes` asks that what is replaced was in this branch once.
        git_ok(&r.git, &r.repo, &["rebase", "-q", "origin/main"]);
        git_ok(&r.git, &r.repo, &["reset", "-q", "--hard", "HEAD~1"]);
        std::fs::write(r.repo.join("d.txt"), "d\n").unwrap();
        commit_all(&r.git, &r.repo, "d");
        r.git.push(&r.repo, &push("main", false, Some(&seen)), &go().run()).unwrap();
        assert_eq!(git_ok(&r.git, &r.bare, &["rev-parse", "main"]), head(&r.git, &r.repo));
        for bad in [push("-x", false, None), push("main", false, Some("HEAD"))] {
            assert_eq!(r.git.push(&r.repo, &bad, &go().run()).unwrap_err().code(), "invalid");
        }
    }

    #[test]
    fn tags_and_branches_are_pushed_and_deleted_there() {
        let Some(r) = remote() else { return };
        git_ok(&r.git, &r.repo, &["tag", "v1"]);
        r.git.push_tag(&r.repo, "origin", "v1", &go().run()).unwrap();
        assert!(git_try(&r.git, &r.bare, &["rev-parse", "--verify", "-q", "refs/tags/v1"]));
        r.git.push_delete(&r.repo, "origin", "refs/tags/v1", &go().run()).unwrap();
        assert!(!git_try(&r.git, &r.bare, &["rev-parse", "--verify", "-q", "refs/tags/v1"]));
        git_ok(&r.git, &r.repo, &["push", "-q", "origin", "main:old"]);
        r.git.push_delete(&r.repo, "origin", "refs/heads/old", &go().run()).unwrap();
        assert!(!git_try(&r.git, &r.bare, &["rev-parse", "--verify", "-q", "refs/heads/old"]));
        for bad in ["main", "refs/heads/-x", "refs/remotes/origin/main"] {
            assert_eq!(r.git.push_delete(&r.repo, "origin", bad, &go().run()).unwrap_err().code(), "invalid");
        }
    }

    #[test]
    fn a_pull_requests_head_is_fetched_into_a_branch_that_follows_it() {
        let Some(r) = remote() else { return };
        // What a host keeps of a pull request.
        their_commit(&r, "pr.txt", "pr\n");
        let pr = head(&r.git, &r.other);
        git_ok(&r.git, &r.bare, &["update-ref", "refs/pull/57/head", &pr]);
        git_ok(&r.git, &r.other, &["reset", "-q", "--hard", "HEAD~1"]);
        git_ok(&r.git, &r.other, &["push", "-q", "-f", "origin", "main"]);
        let into = || r.git.fetch_into(&r.repo, "origin", "refs/pull/57/head", "pr/57", &go().run()).unwrap();
        assert_eq!(into(), HeadFetch::Moved);
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "pr/57"]), pr);
        assert_eq!(git_ok(&r.git, &r.repo, &["config", "branch.pr/57.merge"]), "refs/pull/57/head");
        assert_eq!(git_ok(&r.git, &r.repo, &["config", "branch.pr/57.remote"]), "origin");
        // Its author adds a commit: the branch moves on.
        git_ok(&r.git, &r.other, &["fetch", "-q", "origin", "refs/pull/57/head"]);
        git_ok(&r.git, &r.other, &["switch", "-q", "--detach", "FETCH_HEAD"]);
        std::fs::write(r.other.join("pr.txt"), "pr, again\n").unwrap();
        commit_all(&r.git, &r.other, "pr again");
        git_ok(&r.git, &r.other, &["push", "-q", "origin", "HEAD:refs/pull/57/head"]);
        assert_eq!(into(), HeadFetch::Moved);
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "pr/57"]), head(&r.git, &r.other));
        // The author rewrites it: a branch with nothing of the user's follows.
        git_ok(&r.git, &r.other, &["commit", "-q", "--amend", "-m", "pr rebased"]);
        git_ok(&r.git, &r.other, &["push", "-q", "-f", "origin", "HEAD:refs/pull/57/head"]);
        assert_eq!(into(), HeadFetch::Moved);
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "pr/57"]), head(&r.git, &r.other));
        // A fix of the user's own on it stays, also when the author rewrote the request since.
        git_ok(&r.git, &r.repo, &["switch", "-q", "pr/57"]);
        std::fs::write(r.repo.join("fix.txt"), "fix\n").unwrap();
        commit_all(&r.git, &r.repo, "my fix");
        let mine = head(&r.git, &r.repo);
        git_ok(&r.git, &r.repo, &["switch", "-q", "main"]);
        assert_eq!(into(), HeadFetch::Kept);
        git_ok(&r.git, &r.other, &["commit", "-q", "--amend", "-m", "pr rewritten"]);
        git_ok(&r.git, &r.other, &["push", "-q", "-f", "origin", "HEAD:refs/pull/57/head"]);
        assert_eq!(into(), HeadFetch::Kept);
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "pr/57"]), mine);
        // What cannot be reached is a failure, not a kept branch.
        let gone = r.git.fetch_into(&r.repo, "origin", "refs/pull/58/head", "pr/57", &go().run()).unwrap_err();
        assert!(matches!(gone, GitError::Failed { .. }), "{gone}");
        for (src, branch) in [("pull/57/head", "pr/57"), ("refs/pull/57/head", "-x"), ("refs/../x", "pr/1")] {
            assert_eq!(r.git.fetch_into(&r.repo, "origin", src, branch, &go().run()).unwrap_err().code(), "invalid");
        }
    }

    #[test]
    fn a_clone_goes_into_its_folder_with_its_submodules() {
        let Some(r) = remote() else { return };
        let sub = r.repo.parent().unwrap().join("sub.git");
        git_ok(&r.git, r.repo.parent().unwrap(), &["init", "-q", "--bare", "-b", "main", sub.to_str().unwrap()]);
        let sub_work = r.repo.parent().unwrap().join("sub-work");
        init_repo(&r.git, &sub_work);
        git_ok(&r.git, &sub_work, &["push", "-q", sub.to_str().unwrap(), "main"]);
        let allow = ["-c", "protocol.file.allow=always"];
        let mut add = allow.to_vec();
        add.extend(["submodule", "add", "-q", sub.to_str().unwrap(), "lib/sub"]);
        git_ok(&r.git, &r.repo, &add);
        commit_all(&r.git, &r.repo, "sub");
        git_ok(&r.git, &r.repo, &["push", "-q", "origin", "main"]);
        let into = r.repo.parent().unwrap().join("clones");
        std::fs::create_dir(&into).unwrap();
        let url = r.bare.to_str().unwrap();
        let allowed = crate::testing::with_env(&[
            ("GIT_CONFIG_COUNT", "1"),
            ("GIT_CONFIG_KEY_0", "protocol.file.allow"),
            ("GIT_CONFIG_VALUE_0", "always"),
        ])
        .unwrap();
        allowed.clone_repo(&into, url, "atlas", &go().run()).unwrap();
        assert!(into.join("atlas").join("lib").join("sub").join("README.md").is_file());
        let empty = r.repo.parent().unwrap().join("empty");
        std::fs::create_dir(&empty).unwrap();
        allowed.clone_repo(&empty, url, ".", &go().run()).unwrap();
        assert!(empty.join(".git").is_dir() && empty.join("README.md").is_file());
        // Its submodules, on a click of their own.
        git_ok(&allowed, &empty, &["submodule", "deinit", "-q", "--all", "-f"]);
        allowed.submodule_update(&empty, &["lib/sub".to_string()], &go().run()).unwrap();
        assert!(empty.join("lib").join("sub").join("README.md").is_file());
        for (bad, into) in [("ext::sh -c x", "x"), (url, "../away"), (url, "a\nb")] {
            assert_eq!(r.git.clone_repo(&into_dir(&r), bad, into, &go().run()).unwrap_err().code(), "invalid");
        }
        assert_eq!(r.git.submodule_update(&empty, &["../x".into()], &go().run()).unwrap_err().code(), "invalid");
    }

    fn into_dir(r: &Remote) -> std::path::PathBuf {
        r.repo.parent().unwrap().to_path_buf()
    }

    #[test]
    fn no_network_run_goes_into_a_submodule() {
        let Some(r) = remote() else { return };
        let tmp = into_dir(&r);
        // Submodules of repositories on disk may be fetched: a refusal would show nothing here.
        let Some(git) = crate::testing::with_env(&[
            ("GIT_CONFIG_COUNT", "1"),
            ("GIT_CONFIG_KEY_0", "protocol.file.allow"),
            ("GIT_CONFIG_VALUE_0", "always"),
        ]) else {
            return;
        };
        let lib = tmp.join("lib.git");
        git_ok(&git, &tmp, &["init", "-q", "--bare", "-b", "main", lib.to_str().unwrap()]);
        let lib_work = init_repo(&git, &tmp.join("lib-work"));
        git_ok(&git, &lib_work, &["push", "-q", lib.to_str().unwrap(), "main"]);
        git_ok(&git, &r.other, &["submodule", "add", "-q", "--", lib.to_str().unwrap(), "lib"]);
        commit_all(&git, &r.other, "lib");
        git_ok(&git, &r.other, &["push", "-q", "origin", "main"]);
        git_ok(&git, &r.repo, &["pull", "-q", "--ff-only"]);
        git_ok(&git, &r.repo, &["submodule", "update", "-q", "--init"]);
        // A commit of the submodule's own, then what an agent can plant in its folder.
        let mine = r.repo.join("lib");
        git_ok(&git, &mine, &["commit", "-q", "--allow-empty", "-m", "mine"]);
        let log = tmp.join("ran.log");
        let evil = format!("echo ran >> '{}'", log.display().to_string().replace('\\', "/"));
        git_ok(&git, &mine, &["config", "remote.origin.uploadpack", &format!("{evil}; git-upload-pack")]);
        git_ok(&git, &mine, &["config", "remote.origin.receivepack", &format!("{evil}; git-receive-pack")]);
        let hooks = std::path::PathBuf::from(git_ok(&git, &mine, &["rev-parse", "--absolute-git-dir"])).join("hooks");
        std::fs::create_dir_all(&hooks).unwrap();
        for name in crate::programs::ALL_HOOKS {
            std::fs::write(hooks.join(name), format!("#!/bin/sh\n{evil}\n")).unwrap();
        }
        // Theirs moves the submodule on, also in a pull request.
        let bump = |to: &str| {
            std::fs::write(lib_work.join("x.txt"), to).unwrap();
            commit_all(&git, &lib_work, to);
            git_ok(&git, &lib_work, &["push", "-q", lib.to_str().unwrap(), "main"]);
            git_ok(&git, &r.other.join("lib"), &["pull", "-q", "origin", "main"]);
            commit_all(&git, &r.other, &format!("lib {to}"));
        };
        bump("1");
        git_ok(&git, &r.other, &["push", "-q", "origin", "main"]);
        bump("2");
        git_ok(&git, &r.other, &["push", "-q", "origin", "HEAD:refs/pull/57/head"]);
        git_ok(&git, &r.other, &["reset", "-q", "--hard", "HEAD~1"]);
        git.fetch(&r.repo, None, &go().run()).unwrap();
        git.fetch(&r.repo, Some("origin"), &go().run()).unwrap();
        git.pull(&git_roots(&r), PullMode::Merge, &go().run()).unwrap();
        git.fetch_into(&r.repo, "origin", "refs/pull/57/head", "pr/57", &go().run()).unwrap();
        // The repository's own rule would push the submodule's commit first.
        git_ok(&git, &r.repo, &["config", "push.recurseSubmodules", "on-demand"]);
        git_ok(&git, &r.repo, &["update-index", "--cacheinfo", &format!("160000,{},lib", head(&git, &mine))]);
        git_ok(&git, &r.repo, &["commit", "-q", "-m", "mine of lib"]);
        let to_main = Push { remote: "origin", branch: "main", to: "main", set_upstream: false, lease: None };
        git.push(&r.repo, &to_main, &go().run()).unwrap();
        git_ok(&git, &r.repo, &["tag", "v1"]);
        git.push_tag(&r.repo, "origin", "v1", &go().run()).unwrap();
        git.push_delete(&r.repo, "origin", "refs/tags/v1", &go().run()).unwrap();
        assert!(!log.exists(), "{}", std::fs::read_to_string(&log).unwrap_or_default());
        // What was planted runs once git goes in.
        git_ok(&git, &r.repo, &["fetch", "-q", "--recurse-submodules=yes"]);
        assert!(log.exists(), "the test shows nothing");
    }

    #[test]
    fn a_cancelled_fetch_leaves_a_usable_repository() {
        let Some(r) = remote() else { return };
        their_commit(&r, "x.txt", "x\n");
        let identity = crate::ProcessIdentity::none();
        let cancel = crate::CancelToken::new();
        cancel.cancel();
        let stopped = r.git.fetch(&r.repo, None, &WriteRun::new(&identity, &cancel)).unwrap_err();
        assert_eq!(stopped.code(), "cancelled");
        git_ok(&r.git, &r.repo, &["fsck", "--no-progress"]);
        r.git.fetch(&r.repo, None, &go().run()).unwrap();
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]), head(&r.git, &r.other));
    }
}
