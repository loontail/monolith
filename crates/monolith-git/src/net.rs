//! What reaches a remote: fetch, prune, pull, push (also with a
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
use crate::config::Config;
use crate::errors::{FailureCode, Ran, Verdict, classify};
use crate::invocation::Kind;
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

/// What a pull does with what it fetched, as `git pull` decides it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullHow {
    /// HEAD's own commits go on top; with `merges` the user's merges stay merges.
    Rebase { merges: bool },
    /// A merge, with the flag that says when it is a fast-forward (`--ff`, `--ff-only`,
    /// `--no-ff`), or as the settings say.
    Merge { ff: Option<&'static str> },
}

impl PullHow {
    /// It needs every tracked file as committed while it runs.
    pub fn rebases(self) -> bool {
        matches!(self, PullHow::Rebase { .. })
    }
}

impl PullMode {
    /// What `git pull` would do on `branch` in this mode, by `config`: the branch's own rule as
    /// git reads it (`pull.ff=only` wins over a rebase it names), or the mode the user chose.
    pub fn how(self, config: &Config, branch: &str) -> Result<PullHow, GitError> {
        match self {
            PullMode::Rebase => Ok(PullHow::Rebase { merges: true }),
            PullMode::Merge => Ok(PullHow::Merge { ff: Some("--ff") }),
            PullMode::Branch => {
                let ff = match (config.bool("pull.ff"), config.get("pull.ff")) {
                    (Some(true), _) => Some("--ff"),
                    (Some(false), _) => Some("--no-ff"),
                    (None, Some(v)) if v.eq_ignore_ascii_case("only") => Some("--ff-only"),
                    (None, Some(_)) => return Err(GitError::Invalid("pull.ff is not a value git knows".into())),
                    (None, None) => None,
                };
                if ff == Some("--ff-only") {
                    return Ok(PullHow::Merge { ff });
                }
                let key = format!("branch.{branch}.rebase");
                match (config.bool(&key), config.get(&key).map(str::to_ascii_lowercase).as_deref()) {
                    (Some(false), _) | (None, None) => Ok(PullHow::Merge { ff }),
                    (Some(true), _) | (None, Some("interactive" | "i")) => Ok(PullHow::Rebase { merges: false }),
                    (None, Some("merges" | "m")) => Ok(PullHow::Rebase { merges: true }),
                    (None, Some(_)) => Err(GitError::Invalid(format!("{key} is not a value git knows"))),
                }
            }
        }
    }
}

/// What a pull's fetch brought for HEAD's branch: the commits it brings in (the lines of
/// `FETCH_HEAD` that are for the merge), and the remote's branch here that keeps them, when the
/// remote's settings name one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fetched {
    pub heads: Vec<String>,
    pub tracking: Option<String>,
}

/// The commits of `FETCH_HEAD` that are for the merge.
fn merge_heads(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.split('\t');
            let (oid, mark) = (fields.next()?, fields.next()?);
            (mark.is_empty() && is_commit_id(oid)).then(|| oid.to_string())
        })
        .collect()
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

/// How long Check access may take.
const LS_REMOTE_LIMIT: std::time::Duration = std::time::Duration::from_secs(60);

/// What `git ls-remote` read of a repository.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RemoteHeads {
    /// Its branches.
    pub branches: usize,
    /// The branch its HEAD names, its default.
    pub head: Option<String>,
}

/// The lines of `git ls-remote --symref -- <url> HEAD refs/heads/*`.
fn heads_of(text: &str) -> RemoteHeads {
    let mut heads = RemoteHeads::default();
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("ref: ") {
            if let Some((target, "HEAD")) = rest.split_once('\t') {
                heads.head = target.strip_prefix("refs/heads/").filter(|b| plain_ref_name(b)).map(str::to_string);
            }
        } else if line.split_once('\t').is_some_and(|(_, name)| name.starts_with("refs/heads/")) {
            heads.branches += 1;
        }
    }
    heads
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

    /// The first half of a pull: fetches from `remote`, HEAD's branch's own, what the branch
    /// follows, as `git pull` does. It touches no file of the work tree, so the user's changes
    /// stay where they are while git reaches the remote.
    pub fn pull_fetch(&self, roots: &RepoRoots, remote: &str, run: &WriteRun<'_>) -> Result<Fetched, GitError> {
        name(remote)?;
        let dir = &roots.top_level;
        // Without names on the command line git marks what the branch follows for the merge.
        self.reached(dir, &["fetch", "--progress", "--no-recurse-submodules", remote], run)?;
        let heads = crate::state::small(&roots.git_dir.join("FETCH_HEAD")).map(|t| merge_heads(&t)).unwrap_or_default();
        let upstream = self.run(dir, &["rev-parse", "--symbolic-full-name", "@{upstream}", "--"], Kind::Read)?;
        let tracking = upstream
            .success()
            .then(|| upstream.text().lines().next().unwrap_or_default().to_string())
            .filter(|full| full.starts_with("refs/remotes/"));
        Ok(Fetched { heads, tracking })
    }

    /// The second half of a pull: brings in what [`Git::pull_fetch`] fetched, as `git pull` does
    /// after its fetch; nothing reaches the remote. A rebase onto the remote's branch here starts
    /// where HEAD's branch left it (`--fork-point`). Git's autostash takes nothing: the caller
    /// puts the changed files aside, and a rebase refuses them. Stopping on conflicts is a state.
    pub fn pull_in(
        &self,
        roots: &RepoRoots,
        how: PullHow,
        fetched: &Fetched,
        run: &WriteRun<'_>,
    ) -> Result<Ended, GitError> {
        let Some(head) = fetched.heads.first() else {
            return Err(crate::branch::gone("the branch it follows was not fetched"));
        };
        let unborn = self.commit_of(&roots.top_level, "HEAD")?.is_none();
        match how {
            PullHow::Rebase { merges } if !unborn => {
                if fetched.heads.len() > 1 {
                    return Err(GitError::Invalid("a rebase goes onto one branch".into()));
                }
                let mut args = vec!["rebase", "--no-autostash", "--no-stat"];
                if merges {
                    args.push("--rebase-merges");
                }
                let tip = match &fetched.tracking {
                    Some(full) => self.ref_oid(&roots.top_level, full)?,
                    None => None,
                };
                match &fetched.tracking {
                    Some(full) if tip.as_ref() == Some(head) => args.extend(["--fork-point", full]),
                    _ => args.push(head),
                }
                self.sequence(roots, &args, run)
            }
            // Into a branch without commits git checks the commit out, as a merge does.
            PullHow::Rebase { .. } | PullHow::Merge { .. } => {
                let mut args = vec!["merge", "--no-edit", "--no-autostash", "--no-stat"];
                if let PullHow::Merge { ff: Some(ff) } = how {
                    args.push(ff);
                }
                // Git's merge reads the lines for the merge itself, and says them as a pull does.
                args.push("FETCH_HEAD");
                self.sequence(roots, &args, run)
            }
        }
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

    /// Pull of a branch that is not checked out: fetches `src` of `remote` (what it follows) into
    /// the local branch `branch`, which only goes forward (`<src>:<dst>`, never `+`); where it
    /// moves, git moves the remote's branch here along with it. One that has commits of its own the
    /// fetched one has not stays as it is (`Kept`: git refuses the fetch, and moves nothing of it),
    /// and so does one that is checked out anywhere (git refuses that too).
    pub fn fetch_forward(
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
        let Some(before) = self.ref_oid(dir, &full)? else {
            return Err(crate::branch::gone(&format!("there is no branch {branch}")));
        };
        let spec = format!("{src}:{full}");
        let out = self.reach(dir, &["fetch", "--progress", "--no-recurse-submodules", remote, &spec], run)?;
        if out.success() {
            return Ok(HeadFetch::Moved);
        }
        let refusal = out.refusal();
        let kept = not_forward(&refusal) && self.ref_oid(dir, &full)?.as_deref() == Some(before.as_str());
        if kept { Ok(HeadFetch::Kept) } else { Err(refusal) }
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
        // Literal: a path such as `:(glob)*` is its own name, not every submodule.
        let mut args: Vec<&str> =
            vec!["--literal-pathspecs", "submodule", "update", "--init", "--recursive", "--progress", "--"];
        args.extend(paths.iter().map(String::as_str));
        self.reached(dir, &args, run).map(drop)
    }

    /// What a repository at `url` has, read with `git ls-remote` (Check access of Add a remote):
    /// nothing here or there changes. A minute at most.
    pub fn ls_remote(&self, dir: &Path, url: &str, run: &WriteRun<'_>) -> Result<RemoteHeads, GitError> {
        crate::remote_url::check_address(url)
            .map_err(|_| GitError::Invalid("not an address of a repository".into()))?;
        let args = ["ls-remote", "--symref", "--", url.trim(), "HEAD", "refs/heads/*"];
        let invocation = self.invocation(dir, &args, Kind::Net, run.identity);
        let spec = RunSpec::new(invocation, Kind::Net).cancel(run.cancel).limit(LS_REMOTE_LIMIT);
        let out = self.execute(spec)?;
        if out.success() { Ok(heads_of(&out.text())) } else { Err(out.refusal()) }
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
    use crate::locks;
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
        let tmp = crate::testing::tempdir();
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
    fn ls_remote_counts_the_branches_and_names_the_default() {
        let Some(r) = remote() else { return };
        git_ok(&r.git, &r.other, &["push", "-q", "origin", "main:task/x"]);
        let bare = r.bare.to_str().unwrap();
        let heads = r.git.ls_remote(&r.repo, bare, &go().run()).unwrap();
        assert_eq!(heads, RemoteHeads { branches: 2, head: Some("main".into()) });
        let nowhere = r.bare.with_file_name("nowhere.git");
        assert!(matches!(
            r.git.ls_remote(&r.repo, nowhere.to_str().unwrap(), &go().run()),
            Err(GitError::Failed { .. })
        ));
        assert_eq!(r.git.ls_remote(&r.repo, "ext::sh -c x", &go().run()).unwrap_err().code(), "invalid");
        let said = "ref: refs/heads/trunk\tHEAD\nabc\tHEAD\nabc\trefs/heads/trunk\nabc\trefs/tags/v1\n";
        assert_eq!(heads_of(said), RemoteHeads { branches: 1, head: Some("trunk".into()) });
    }

    /// A pull in its two halves, from `origin`.
    fn pull(git: &Git, r: &Remote, how: PullHow) -> Result<Ended, GitError> {
        let roots = git_roots(r);
        let fetched = git.pull_fetch(&roots, "origin", &go().run())?;
        git.pull_in(&roots, how, &fetched, &go().run())
    }

    const REBASE: PullHow = PullHow::Rebase { merges: true };
    const MERGE: PullHow = PullHow::Merge { ff: Some("--ff") };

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
        // A changed tracked file refuses the rebase, whatever the settings say; what git fetched
        // stays, and nothing was put aside.
        git_ok(&r.git, &r.repo, &["config", "rebase.autoStash", "true"]);
        std::fs::write(r.repo.join("README.md"), "# changed\n").unwrap();
        assert!(matches!(pull(&r.git, &r, REBASE), Err(GitError::Failed { .. })));
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]), head(&r.git, &r.other));
        assert_eq!(git_ok(&r.git, &r.repo, &["stash", "list"]), "");
        assert_eq!(std::fs::read_to_string(r.repo.join("README.md")).unwrap(), "# changed\n");
        // An untracked file stays where it is.
        git_ok(&r.git, &r.repo, &["checkout", "--", "README.md"]);
        std::fs::write(r.repo.join("notes.txt"), "notes\n").unwrap();
        assert_eq!(pull(&r.git, &r, REBASE).unwrap(), Ended::default());
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "HEAD^2"]).len(), 40, "the merge is a merge still");
        assert!(git_ok(&r.git, &r.repo, &["log", "--format=%s"]).contains("theirs theirs.txt"));
        assert_eq!(std::fs::read_to_string(r.repo.join("notes.txt")).unwrap(), "notes\n");
        let ahead = git_ok(&r.git, &r.repo, &["rev-list", "--count", "origin/main..HEAD"]);
        assert_eq!(ahead, "3", "mine, side and the merge, and nothing else on top");
    }

    #[test]
    fn a_pull_rebases_from_where_the_branch_left_its_rewritten_upstream() {
        let Some(r) = remote() else { return };
        their_commit(&r, "old.txt", "old\n");
        assert_eq!(pull(&r.git, &r, REBASE).unwrap(), Ended::default());
        std::fs::write(r.repo.join("mine.txt"), "mine\n").unwrap();
        commit_all(&r.git, &r.repo, "mine");
        // They replace their commit.
        git_ok(&r.git, &r.other, &["reset", "-q", "--hard", "HEAD~1"]);
        std::fs::write(r.other.join("new.txt"), "new\n").unwrap();
        commit_all(&r.git, &r.other, "theirs new.txt");
        git_ok(&r.git, &r.other, &["push", "-q", "--force", "origin", "main"]);
        assert_eq!(pull(&r.git, &r, PullHow::Rebase { merges: false }).unwrap(), Ended::default());
        assert_eq!(git_ok(&r.git, &r.repo, &["log", "--format=%s", "-2"]), "mine\ntheirs new.txt");
        assert!(!r.repo.join("old.txt").exists(), "what they replaced is not brought back");
    }

    #[test]
    fn a_pull_of_a_pull_request_and_into_a_branch_without_commits() {
        let Some(r) = remote() else { return };
        git_ok(&r.git, &r.other, &["switch", "-q", "-c", "pr"]);
        std::fs::write(r.other.join("pr.txt"), "pr\n").unwrap();
        commit_all(&r.git, &r.other, "pr");
        git_ok(&r.git, &r.other, &["push", "-q", "origin", "HEAD:refs/pull/57/head"]);
        // The head of a pull request has no name of the remote here.
        git_ok(&r.git, &r.repo, &["switch", "-q", "-c", "pr/57"]);
        std::fs::write(r.repo.join("mine.txt"), "mine\n").unwrap();
        commit_all(&r.git, &r.repo, "mine");
        git_ok(&r.git, &r.repo, &["config", "branch.pr/57.remote", "origin"]);
        git_ok(&r.git, &r.repo, &["config", "branch.pr/57.merge", "refs/pull/57/head"]);
        let roots = git_roots(&r);
        let fetched = r.git.pull_fetch(&roots, "origin", &go().run()).unwrap();
        assert_eq!(fetched, Fetched { heads: vec![head(&r.git, &r.other)], tracking: None });
        assert_eq!(r.git.pull_in(&roots, REBASE, &fetched, &go().run()).unwrap(), Ended::default());
        assert_eq!(git_ok(&r.git, &r.repo, &["log", "--format=%s", "-2"]), "mine\npr");
        // A branch without commits takes what it follows.
        git_ok(&r.git, &r.repo, &["switch", "-q", "--orphan", "fresh"]);
        git_ok(&r.git, &r.repo, &["config", "branch.fresh.remote", "origin"]);
        git_ok(&r.git, &r.repo, &["config", "branch.fresh.merge", "refs/heads/main"]);
        assert_eq!(pull(&r.git, &r, REBASE).unwrap(), Ended::default());
        assert_eq!(head(&r.git, &r.repo), git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]));
        // What it follows is gone there: nothing was fetched for it.
        git_ok(&r.git, &r.repo, &["config", "branch.fresh.merge", "refs/heads/gone"]);
        let gone = pull(&r.git, &r, MERGE).unwrap_err();
        assert!(matches!(gone, GitError::Failed { .. }), "{gone}");
    }

    #[test]
    fn the_branch_rule_is_read_as_git_reads_it() {
        let Some(r) = remote() else { return };
        let how = |rule: Option<&str>, ff: Option<&str>| {
            for (key, value) in [("branch.main.rebase", rule), ("pull.ff", ff)] {
                git_try(&r.git, &r.repo, &["config", "--unset", key]);
                if let Some(value) = value {
                    git_ok(&r.git, &r.repo, &["config", key, value]);
                }
            }
            PullMode::Branch.how(&r.git.checkout(&r.repo).unwrap().config, "main")
        };
        assert_eq!(how(Some("merges"), None).unwrap(), PullHow::Rebase { merges: true });
        assert_eq!(how(Some("true"), None).unwrap(), PullHow::Rebase { merges: false });
        assert_eq!(how(Some("interactive"), None).unwrap(), PullHow::Rebase { merges: false });
        assert_eq!(how(Some("false"), Some("false")).unwrap(), PullHow::Merge { ff: Some("--no-ff") });
        assert_eq!(how(Some("no"), None).unwrap(), PullHow::Merge { ff: None });
        assert_eq!(how(Some("merges"), Some("only")).unwrap(), PullHow::Merge { ff: Some("--ff-only") });
        assert_eq!(how(Some("preserve"), None).unwrap_err().code(), "invalid");
        assert_eq!(PullMode::Merge.how(&Config::default(), "main").unwrap(), MERGE);
    }

    fn git_roots(r: &Remote) -> RepoRoots {
        r.git.checkout(&r.repo).unwrap().roots.clone()
    }

    #[test]
    fn a_pull_reaches_the_remote_once_and_brings_it_in_without_it() {
        let Some(r) = remote() else { return };
        let Some((git, runs)) = crate::testing::counting() else { return };
        let theirs = {
            their_commit(&r, "t.txt", "t\n");
            head(&r.git, &r.other)
        };
        // Another process's index, the whole time: the fetch does not need it.
        std::fs::write(r.repo.join(".git").join("index.lock"), "").unwrap();
        let roots = git_roots(&r);
        runs.take();
        let fetched = git.pull_fetch(&roots, "origin", &go().run()).unwrap();
        let held = git.pull_in(&roots, MERGE, &fetched, &go().run()).unwrap_err();
        assert!(locks::is_locked(&held), "{held}");
        assert_eq!(git_ok(&r.git, &r.repo, &["rev-parse", "origin/main"]), theirs, "what it fetched stays");
        std::fs::remove_file(r.repo.join(".git").join("index.lock")).unwrap();
        assert_eq!(git.pull_in(&roots, MERGE, &fetched, &go().run()).unwrap(), Ended::default());
        assert_eq!(head(&r.git, &r.repo), theirs);
        let fetches = runs.take().iter().filter(|c| c.split(' ').any(|a| a == "fetch" || a == "pull")).count();
        assert_eq!(fetches, 1, "it reached the remote once");
    }

    #[test]
    fn pull_merges_and_stops_on_conflicts() {
        let Some(r) = remote() else { return };
        std::fs::write(r.repo.join("f.txt"), "mine\n").unwrap();
        commit_all(&r.git, &r.repo, "mine");
        their_commit(&r, "g.txt", "theirs\n");
        assert_eq!(pull(&r.git, &r, MERGE).unwrap(), Ended::default());
        assert_eq!(git_ok(&r.git, &r.repo, &["log", "-1", "--format=%P"]).split(' ').count(), 2, "a merge commit");
        assert!(git_ok(&r.git, &r.repo, &["log", "-1", "--format=%s"]).starts_with("Merge branch 'main' of "));
        // Their change to the same line: it stops.
        their_commit(&r, "f.txt", "theirs\n");
        std::fs::write(r.repo.join("f.txt"), "mine again\n").unwrap();
        commit_all(&r.git, &r.repo, "mine again");
        assert!(pull(&r.git, &r, MERGE).unwrap().stopped);
        assert!(r.git.in_progress(&git_roots(&r)).unwrap().is_some());
        git_ok(&r.git, &r.repo, &["merge", "--abort"]);
        // A change in the way of what comes stays where it is, whatever the settings say.
        git_ok(&r.git, &r.repo, &["reset", "-q", "--hard", "origin/main"]);
        git_ok(&r.git, &r.repo, &["config", "merge.autoStash", "true"]);
        their_commit(&r, "README.md", "# theirs\n");
        std::fs::write(r.repo.join("README.md"), "# uncommitted\n").unwrap();
        assert!(matches!(pull(&r.git, &r, MERGE), Err(GitError::Failed { .. })));
        assert_eq!(git_ok(&r.git, &r.repo, &["stash", "list"]), "");
        assert_eq!(std::fs::read_to_string(r.repo.join("README.md")).unwrap(), "# uncommitted\n");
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
    fn a_branch_that_is_not_checked_out_is_pulled_only_forward() {
        let Some(r) = remote() else { return };
        git_ok(&r.git, &r.repo, &["branch", "-q", "--track", "topic", "origin/main"]);
        let forward = || r.git.fetch_forward(&r.repo, "origin", "refs/heads/main", "topic", &go().run());
        let at = |rev: &str| git_ok(&r.git, &r.repo, &["rev-parse", rev]);
        their_commit(&r, "t.txt", "t\n");
        let (main, theirs) = (head(&r.git, &r.repo), head(&r.git, &r.other));
        assert_eq!(forward().unwrap(), HeadFetch::Moved);
        assert_eq!((at("topic"), at("origin/main"), at("main")), (theirs.clone(), theirs.clone(), main.clone()));
        // There already: nothing to do.
        assert_eq!(forward().unwrap(), HeadFetch::Moved);
        // A commit of its own: it cannot go forward and stays where it is; nothing is replaced.
        git_ok(&r.git, &r.repo, &["switch", "-q", "topic"]);
        std::fs::write(r.repo.join("mine.txt"), "mine\n").unwrap();
        commit_all(&r.git, &r.repo, "mine");
        let mine = head(&r.git, &r.repo);
        git_ok(&r.git, &r.repo, &["switch", "-q", "main"]);
        their_commit(&r, "u.txt", "u\n");
        assert_eq!(forward().unwrap(), HeadFetch::Kept);
        assert_eq!(at("topic"), mine);
        // A branch checked out (here or in another worktree) is never moved under it.
        let checked_out = r.git.fetch_forward(&r.repo, "origin", "refs/heads/main", "main", &go().run()).unwrap_err();
        eprintln!("checked out: {checked_out}");
        assert!(matches!(checked_out, GitError::Failed { .. }), "{checked_out}");
        assert_eq!(at("main"), main);
        let elsewhere = r.repo.parent().unwrap().join("wt");
        git_ok(&r.git, &r.repo, &["worktree", "add", "-q", elsewhere.to_str().unwrap(), "topic"]);
        let there = r.git.fetch_forward(&r.repo, "origin", "refs/heads/main", "topic", &go().run()).unwrap_err();
        eprintln!("elsewhere: {there}");
        assert_eq!(there.cause(), Some(crate::FailureCode::CheckedOutElsewhere), "{there}");
        assert_eq!(at("topic"), mine);
        // What is not there, and names that are not names.
        let gone = r.git.fetch_forward(&r.repo, "origin", "refs/heads/gone", "main", &go().run()).unwrap_err();
        assert!(matches!(gone, GitError::Failed { .. }), "{gone}");
        let none = r.git.fetch_forward(&r.repo, "origin", "refs/heads/main", "nobody", &go().run()).unwrap_err();
        assert!(matches!(none, GitError::Failed { .. }), "{none}");
        for (remote, src, branch) in
            [("-x", "refs/heads/main", "topic"), ("origin", "main", "topic"), ("origin", "refs/heads/main", "-x")]
        {
            let refused = r.git.fetch_forward(&r.repo, remote, src, branch, &go().run()).unwrap_err();
            assert_eq!(refused.code(), "invalid", "{remote} {src} {branch}");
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
        pull(&git, &r, MERGE).unwrap();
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
