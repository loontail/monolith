//! What takes commits from elsewhere or moves a branch: merge,
//! rebase, cherry-pick, revert and how they go on, reset. On the user's click.
//!
//! Stopping on conflicts is a state, not an error: git leaves what is in progress in its folder.

use std::path::Path;

use crate::checkout::Checkout;
use crate::checks::{is_commit_id, plain_path};
use crate::invocation::Kind;
use crate::locks;
use crate::porcelain;
use crate::run::{Git, GitError, LONG_READ_TIMEOUT, RunOut, WriteRun};
use crate::state::InProgress;
use crate::{RepoRoots, native_path};

/// Commits one pick or revert of several takes at most.
pub const MOST_APPLIED: usize = 100;

/// How a run of these ended.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Ended {
    /// On conflicts; it goes on once they are resolved.
    pub stopped: bool,
    /// The changes that were put aside did not fit back and wait in a stash.
    pub autostash_conflict: bool,
}

/// What becomes of what differs when HEAD moves.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reset {
    /// Index and files stay.
    Soft,
    /// The files stay.
    Mixed,
    /// Nothing stays: the caller kept it.
    Hard,
    /// Files that differ between here and there go along, all others stay; git refuses where
    /// somebody worked on one of the first.
    Keep,
}

impl Reset {
    fn flag(self) -> &'static str {
        match self {
            Reset::Soft => "--soft",
            Reset::Mixed => "--mixed",
            Reset::Hard => "--hard",
            Reset::Keep => "--keep",
        }
    }
}

/// Where a rebase in progress keeps the changes put aside for its end; `None` without one
/// (patches being applied have no such place).
fn rebase_aside(roots: &RepoRoots) -> Option<std::path::PathBuf> {
    let merging = roots.git_dir.join("rebase-merge");
    if merging.is_dir() {
        return Some(merging.join("autostash"));
    }
    let applying = roots.git_dir.join("rebase-apply");
    (applying.is_dir() && !applying.join("applying").exists()).then(|| applying.join("autostash"))
}

/// Where a path that would have to be written is taken by something git does not know.
fn taken(top: &Path, path: &str) -> Option<String> {
    let mut at = top.to_path_buf();
    let mut walked: Vec<&str> = Vec::new();
    let parts: Vec<&str> = path.split('/').collect();
    for (n, part) in parts.iter().enumerate() {
        at.push(part);
        walked.push(part);
        let Ok(meta) = std::fs::symlink_metadata(&at) else { return None };
        let last = n + 1 == parts.len();
        let plain_folder = meta.is_dir() && !meta.file_type().is_symlink();
        if !last && !plain_folder {
            return Some(walked.join("/"));
        }
        if last {
            // An empty folder is in nobody's way.
            let empty = plain_folder && std::fs::read_dir(&at).is_ok_and(|mut d| d.next().is_none());
            return (!empty).then(|| path.to_string());
        }
    }
    None
}

impl Git {
    /// Paths in conflict.
    pub fn unmerged(&self, dir: &Path) -> Result<Vec<String>, GitError> {
        let out = self.execute(self.read_spec(dir, &["ls-files", "-u", "-z"]).limit(LONG_READ_TIMEOUT))?.ok()?;
        let mut paths: Vec<String> = porcelain::nul_paths(&out.stdout)
            .into_iter()
            .filter_map(|e| e.split_once('\t').map(|(_, path)| path.to_string()))
            .collect();
        paths.dedup();
        Ok(paths)
    }

    /// Paths that were in conflict and are staged since.
    pub fn resolved(&self, dir: &Path) -> Result<Vec<String>, GitError> {
        let out = self.read(dir, &["ls-files", "--resolve-undo", "-z"])?;
        let mut paths: Vec<String> = porcelain::nul_paths(&out)
            .into_iter()
            .filter_map(|e| e.split_once('\t').map(|(_, path)| path.to_string()))
            .collect();
        paths.dedup();
        Ok(paths)
    }

    /// How a run that can stop on conflicts ended.
    pub(crate) fn ended(&self, dir: &Path, out: RunOut) -> Result<Ended, GitError> {
        let autostash_conflict = out.said().contains("autostash resulted in conflicts");
        if out.success() {
            return Ok(Ended { stopped: false, autostash_conflict });
        }
        // A hook or a signature that failed leaves something in progress too, without conflicts.
        if self.unmerged(dir)?.is_empty() {
            return Err(out.refusal());
        }
        Ok(Ended { stopped: true, autostash_conflict })
    }

    /// Runs one of these; waits for another process's index only while nothing began.
    pub(crate) fn sequence(&self, roots: &RepoRoots, args: &[&str], run: &WriteRun<'_>) -> Result<Ended, GitError> {
        let dir = &roots.top_level;
        let head = self.commit_of(dir, "HEAD")?;
        let began = self.in_progress(roots)?;
        let out = locks::retry(run.cancel, || {
            let out = self.act(dir, args, None, run)?;
            if out.success() || !locks::is_locked(&out.refusal()) {
                return Ok(out);
            }
            let untouched = self.commit_of(dir, "HEAD")? == head && self.in_progress(roots)? == began;
            if untouched { Err(out.refusal()) } else { Ok(out) }
        })?;
        self.ended(dir, out)
    }

    /// Merges a branch (its whole name) into HEAD. Git's autostash takes nothing, whatever the
    /// settings say: what is changed stays where it is, or the caller put it aside.
    pub fn merge(&self, roots: &RepoRoots, full: &str, run: &WriteRun<'_>) -> Result<Ended, GitError> {
        if !full.starts_with("refs/") {
            return Err(GitError::Invalid("not the whole name of a branch".into()));
        }
        let name = self.spoken(&roots.top_level, full)?;
        let args = ["merge", "--no-edit", "--ff", "--no-stat", "--no-squash", "--commit", "--no-autostash", name];
        self.sequence(roots, &args, run)
    }

    /// A ref as people call it, where that means the same: it gets into messages.
    fn spoken<'a>(&self, dir: &Path, full: &'a str) -> Result<&'a str, GitError> {
        let kinds = ["refs/heads/", "refs/remotes/", "refs/tags/"];
        let Some(short) = kinds.iter().find_map(|kind| full.strip_prefix(kind)) else { return Ok(full) };
        let meant = self.run(dir, &["rev-parse", "--symbolic-full-name", short, "--"], Kind::Read)?;
        let same = meant.success() && meant.text().lines().next() == Some(full);
        Ok(if same { short } else { full })
    }

    /// Puts HEAD's own commits onto a branch or a tag (its whole name) or onto a commit (its whole
    /// id). Changed tracked files refuse it: the caller puts them aside first (git's autostash
    /// takes nothing, whatever the settings say).
    pub fn rebase(&self, roots: &RepoRoots, onto: &str, run: &WriteRun<'_>) -> Result<Ended, GitError> {
        let name = if is_commit_id(onto) {
            onto
        } else if onto.starts_with("refs/") {
            self.spoken(&roots.top_level, onto)?
        } else {
            return Err(GitError::Invalid("not the whole name of a branch or a commit id".into()));
        };
        self.sequence(roots, &["rebase", "--no-autostash", "--rebase-merges", "--no-stat", name], run)
    }

    /// Applies a commit here; `mainline` is the parent a merge is compared with.
    pub fn cherry_pick(
        &self,
        roots: &RepoRoots,
        oid: &str,
        mainline: Option<u32>,
        run: &WriteRun<'_>,
    ) -> Result<Ended, GitError> {
        self.apply_commit(roots, &["cherry-pick"], oid, mainline, run)
    }

    /// Takes a commit back with a new one.
    pub fn revert(
        &self,
        roots: &RepoRoots,
        oid: &str,
        mainline: Option<u32>,
        run: &WriteRun<'_>,
    ) -> Result<Ended, GitError> {
        self.apply_commit(roots, &["revert", "--no-edit"], oid, mainline, run)
    }

    /// Applies commits here, one after the other in the order given (oldest first, as they were
    /// made). None of them is a merge (the caller looked). A conflict stops it; Continue goes on
    /// with the rest.
    pub fn cherry_pick_all(&self, roots: &RepoRoots, oids: &[String], run: &WriteRun<'_>) -> Result<Ended, GitError> {
        self.apply_commits(roots, &["cherry-pick"], oids, run)
    }

    /// Takes commits back, one new commit each, in the order given (newest first, so that each
    /// is taken back from what came after it).
    pub fn revert_all(&self, roots: &RepoRoots, oids: &[String], run: &WriteRun<'_>) -> Result<Ended, GitError> {
        self.apply_commits(roots, &["revert", "--no-edit"], oids, run)
    }

    fn apply_commits(
        &self,
        roots: &RepoRoots,
        command: &[&str],
        oids: &[String],
        run: &WriteRun<'_>,
    ) -> Result<Ended, GitError> {
        if oids.is_empty() || oids.len() > MOST_APPLIED || !oids.iter().all(|o| is_commit_id(o)) {
            return Err(GitError::Invalid("not commit ids".into()));
        }
        let mut args = command.to_vec();
        args.extend(oids.iter().map(String::as_str));
        let (head, began) = (self.commit_of(&roots.top_level, "HEAD")?, self.in_progress(roots)?);
        let refused = match self.sequence(roots, &args, run) {
            Err(e) => e,
            ended => return ended,
        };
        // Git writes down the list of several commits before it applies the first: refused at once
        // (changes in the way), it stopped at none of them, and nothing is to be in progress.
        let git_dir = &roots.git_dir;
        let stopped = ["CHERRY_PICK_HEAD", "REVERT_HEAD"].iter().any(|f| git_dir.join(f).exists());
        if began.is_none()
            && !stopped
            && git_dir.join("sequencer").is_dir()
            && self.commit_of(&roots.top_level, "HEAD")? == head
        {
            let quit = [command[0], "--quit"];
            if let Err(e) = self.write(&roots.top_level, &quit, None, run) {
                tracing::warn!(code = e.code(), "the list of commits git kept stays");
            }
        }
        Err(refused)
    }

    fn apply_commit(
        &self,
        roots: &RepoRoots,
        command: &[&str],
        oid: &str,
        mainline: Option<u32>,
        run: &WriteRun<'_>,
    ) -> Result<Ended, GitError> {
        if !is_commit_id(oid) || mainline == Some(0) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        let parent = mainline.map(|n| n.to_string());
        let mut args = command.to_vec();
        if let Some(n) = &parent {
            args.extend(["-m", n]);
        }
        args.push(oid);
        self.sequence(roots, &args, run)
    }

    /// Goes on with what is in progress.
    pub fn proceed(&self, roots: &RepoRoots, state: &InProgress, run: &WriteRun<'_>) -> Result<Ended, GitError> {
        let command = match state {
            InProgress::Rebase { .. } => "rebase",
            InProgress::CherryPick { .. } => "cherry-pick",
            InProgress::Revert { .. } => "revert",
            InProgress::Merge { squash: false, .. } => "merge",
            InProgress::Am { .. } => "am",
            InProgress::Merge { squash: true, .. } | InProgress::Bisect => return Err(not_that()),
        };
        self.go_on(roots, command, "--continue", run)
    }

    /// Leaves the commit it stopped at out and goes on.
    pub fn skip(&self, roots: &RepoRoots, state: &InProgress, run: &WriteRun<'_>) -> Result<Ended, GitError> {
        let command = match state {
            InProgress::Rebase { .. } => "rebase",
            InProgress::CherryPick { .. } => "cherry-pick",
            InProgress::Revert { .. } => "revert",
            InProgress::Am { .. } => "am",
            InProgress::Merge { .. } | InProgress::Bisect => return Err(not_that()),
        };
        self.go_on(roots, command, "--skip", run)
    }

    /// Ends what is in progress as if it had not begun.
    pub fn abort(&self, roots: &RepoRoots, state: &InProgress, run: &WriteRun<'_>) -> Result<Ended, GitError> {
        let (command, flag) = match state {
            InProgress::Rebase { .. } => ("rebase", "--abort"),
            InProgress::CherryPick { .. } => ("cherry-pick", "--abort"),
            InProgress::Revert { .. } => ("revert", "--abort"),
            InProgress::Merge { squash: false, .. } => ("merge", "--abort"),
            InProgress::Am { .. } => ("am", "--abort"),
            InProgress::Bisect => ("bisect", "reset"),
            InProgress::Merge { squash: true, .. } => return Err(not_that()),
        };
        self.go_on(roots, command, flag, run)
    }

    fn go_on(&self, roots: &RepoRoots, command: &str, flag: &str, run: &WriteRun<'_>) -> Result<Ended, GitError> {
        // A commit that is made has the repository's own hooks; only conflicts stop it.
        let out = self.act(&roots.top_level, &[command, flag], None, run)?;
        self.ended(&roots.top_level, out)
    }

    /// Forgets a squash merge that waits for its commit. Index and files stay as they are.
    pub fn forget_squash(&self, roots: &RepoRoots) -> Result<(), GitError> {
        std::fs::remove_file(roots.git_dir.join("SQUASH_MSG")).map_err(GitError::Io)
    }

    /// The stash commit git keeps for the end of the rebase or merge in progress (a rebase's
    /// `autostash`, `MERGE_AUTOSTASH`): git brings it back when that is over, continued, committed
    /// or aborted, here or anywhere else.
    pub fn kept_aside(&self, roots: &RepoRoots) -> Result<Option<String>, GitError> {
        if let Some(file) = rebase_aside(roots) {
            return Ok(crate::state::small(&file).map(|t| t.trim().to_string()).filter(|o| is_commit_id(o)));
        }
        let args = ["rev-parse", "--verify", "--quiet", "--end-of-options", "MERGE_AUTOSTASH"];
        let out = self.run(&roots.top_level, &args, Kind::Read)?;
        Ok(out.success().then(|| out.text()).filter(|id| is_commit_id(id)))
    }

    /// Gives git the stash commit `oid` to bring back at the end of the rebase or merge that
    /// stopped. False: what is in progress has no such place (a pick, a revert), or it holds
    /// another one.
    pub fn put_aside(&self, roots: &RepoRoots, oid: &str, run: &WriteRun<'_>) -> Result<bool, GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        if self.kept_aside(roots)?.is_some() {
            return Ok(false);
        }
        if let Some(file) = rebase_aside(roots) {
            std::fs::write(file, format!("{oid}\n")).map_err(GitError::Io)?;
            return Ok(true);
        }
        if !roots.git_dir.join("MERGE_HEAD").is_file() {
            return Ok(false);
        }
        self.write(&roots.top_level, &["update-ref", "MERGE_AUTOSTASH", oid], None, run)?;
        Ok(true)
    }

    /// Takes `oid` back from git's place for what is in progress: git brings nothing back at its
    /// end.
    pub fn take_aside(&self, roots: &RepoRoots, oid: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        if let Some(file) = rebase_aside(roots) {
            return std::fs::remove_file(file).map_err(GitError::Io);
        }
        self.write(&roots.top_level, &["update-ref", "-d", "MERGE_AUTOSTASH", oid], None, run).map(drop)
    }

    /// Moves HEAD (and its branch) to a commit.
    pub fn reset(&self, dir: &Path, how: Reset, oid: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        self.write_locked(dir, &["reset", "-q", how.flag(), oid], None, run).map(drop)
    }

    /// Takes the very first commit of a branch back: index and files stay.
    pub fn unborn_again(&self, dir: &Path, oid: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        self.write_locked(dir, &["update-ref", "-d", "HEAD", oid], None, run).map(drop)
    }

    /// What git does not know and `target` would be written over: files (ignored ones too, which
    /// git itself does not ask about), folders and links. Paths.
    pub fn in_the_way(&self, checkout: &Checkout, target: &str) -> Result<Vec<String>, GitError> {
        let top = &checkout.roots.top_level;
        let mut found: Vec<String> = Vec::new();
        for path in self.new_paths(top, target)? {
            if let Some(at) = taken(top, &path)
                && !found.contains(&at)
            {
                found.push(at);
            }
        }
        Ok(found)
    }

    /// Paths `target` has and the index does not.
    fn new_paths(&self, top: &Path, target: &str) -> Result<Vec<String>, GitError> {
        if !is_commit_id(target) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        let args = [
            "diff-index",
            "--cached",
            "--name-only",
            "-z",
            "--no-renames",
            "--diff-filter=D",
            "--ita-invisible-in-index",
            target,
            "--",
        ];
        let out = self.execute(self.read_spec(top, &args).limit(LONG_READ_TIMEOUT))?.ok()?;
        Ok(porcelain::nul_paths(&out.stdout))
    }

    // ---- Conflicts ----

    /// A file in conflict takes one side's version.
    pub fn take_side(&self, dir: &Path, path: &str, current: bool, run: &WriteRun<'_>) -> Result<(), GitError> {
        self.checkout_file(dir, if current { "--ours" } else { "--theirs" }, path, run)
    }

    /// A file takes its conflict back, with its markers.
    pub fn conflict_again(&self, dir: &Path, path: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        self.checkout_file(dir, "--merge", path, run)
    }

    fn checkout_file(&self, dir: &Path, flag: &str, path: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !plain_path(path) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        self.write_locked(dir, &["--literal-pathspecs", "checkout", flag, "--", path], None, run).map(drop)
    }

    /// Conflict markers are left in what the index holds of a file, or, with `work`, in the file.
    pub fn has_markers(&self, dir: &Path, path: &str, work: bool) -> Result<bool, GitError> {
        if !plain_path(path) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        let bytes = if work {
            let file = dir.join(native_path(path));
            match std::fs::symlink_metadata(&file) {
                Ok(m) if m.is_file() && m.len() <= MAX_MARKED => std::fs::read(&file)?,
                _ => return Ok(false),
            }
        } else {
            let name = format!(":0:{path}");
            let out = self.run(dir, &["cat-file", "blob", &name], Kind::Read)?;
            if !out.success() {
                return Ok(false);
            }
            out.stdout
        };
        Ok(markers(&bytes))
    }
}

/// The largest file looked through for conflict markers.
const MAX_MARKED: u64 = 16 << 20;

/// A conflict's first and last marker, in their order.
pub fn markers(bytes: &[u8]) -> bool {
    let mut opened = false;
    for line in bytes.split(|b| *b == b'\n') {
        opened |= line.starts_with(b"<<<<<<<");
        if opened && line.starts_with(b">>>>>>>") {
            return true;
        }
    }
    false
}

fn not_that() -> GitError {
    GitError::Invalid("what is in progress cannot do that".into())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;
    use crate::errors::{FailureCode, Ran, Verdict, classify};
    use crate::testing::{commit_all, conflict, git, git_ok, git_try, go, head, init_repo};

    fn roots(git: &Git, repo: &Path) -> RepoRoots {
        git.checkout(repo).unwrap().roots.clone()
    }

    fn state(git: &Git, repo: &Path) -> Option<InProgress> {
        git.in_progress(&roots(git, repo)).unwrap()
    }

    fn write(repo: &Path, name: &str, text: &str) {
        std::fs::write(repo.join(name), text).unwrap();
    }

    fn read(repo: &Path, name: &str) -> String {
        std::fs::read_to_string(repo.join(name)).unwrap()
    }

    /// `side` adds `s.txt`, `main` adds `m.txt`.
    fn apart(git: &Git, dir: &Path) -> std::path::PathBuf {
        let repo = init_repo(git, dir);
        git_ok(git, &repo, &["switch", "-q", "-c", "side"]);
        write(&repo, "s.txt", "s\n");
        commit_all(git, &repo, "side");
        git_ok(git, &repo, &["switch", "-q", "main"]);
        write(&repo, "m.txt", "m\n");
        commit_all(git, &repo, "main");
        repo
    }

    #[test]
    fn a_merge_is_made_or_forwarded_or_there_already() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = apart(&git, &tmp.path().join("repo"));
        // `merge.ff=only` and a squash the settings ask for do not change what the click means.
        git_ok(&git, &repo, &["config", "merge.ff", "only"]);
        git_ok(&git, &repo, &["config", "branch.main.mergeOptions", "--squash"]);
        let r = roots(&git, &repo);
        assert_eq!(git.merge(&r, "refs/heads/side", &go().run()).unwrap(), Ended::default());
        assert_eq!(git_ok(&git, &repo, &["log", "-1", "--format=%s"]), "Merge branch 'side'");
        let at = head(&git, &repo);
        git.merge(&r, "refs/heads/side", &go().run()).unwrap();
        assert_eq!(head(&git, &repo), at, "already there");
        // A tag of the same name is not meant.
        git_ok(&git, &repo, &["tag", "side", "main~1"]);
        git_ok(&git, &repo, &["switch", "-q", "side"]);
        git.merge(&r, "refs/heads/main", &go().run()).unwrap();
        assert_eq!(head(&git, &repo), at, "forwarded");
        assert!(git.merge(&r, "side", &go().run()).is_err(), "the whole name only");
        let gone = git.merge(&r, "refs/heads/none", &go().run()).unwrap_err();
        assert_eq!(gone.code(), "gone", "{gone}");
        git_ok(&git, &repo, &["switch", "-q", "--orphan", "other"]);
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", "other"]);
        let unrelated = git.merge(&r, "refs/heads/main", &go().run()).unwrap_err();
        assert_eq!(unrelated.cause(), Some(FailureCode::Unrelated));
    }

    #[test]
    fn a_merge_that_stops_goes_on_or_ends_as_if_it_had_not_begun() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = conflict(&git, &tmp.path().join("repo"));
        let r = roots(&git, &repo);
        let at = head(&git, &repo);
        let stopped = git.merge(&r, "refs/heads/side", &go().run()).unwrap();
        assert!(stopped.stopped);
        assert_eq!(git.unmerged(&repo).unwrap(), ["f.txt"]);
        assert!(git.has_markers(&repo, "f.txt", true).unwrap());
        let merging = state(&git, &repo).unwrap();
        assert!(git.skip(&r, &merging, &go().run()).is_err(), "a merge has nothing to skip");
        let early = git.proceed(&r, &merging, &go().run()).unwrap();
        assert!(early.stopped, "conflicts are left");
        assert_eq!(git.abort(&r, &merging, &go().run()).unwrap(), Ended::default());
        assert_eq!((head(&git, &repo), state(&git, &repo)), (at, None));
        assert_eq!(read(&repo, "f.txt"), "a\nMAIN\nc\n");

        git.merge(&r, "refs/heads/side", &go().run()).unwrap();
        git.take_side(&repo, "f.txt", false, &go().run()).unwrap();
        assert_eq!(read(&repo, "f.txt"), "a\nSIDE\nc\n");
        git.take_side(&repo, "f.txt", true, &go().run()).unwrap();
        assert_eq!(read(&repo, "f.txt"), "a\nMAIN\nc\n");
        git.stage(&repo, &["f.txt".into()], &go().run()).unwrap();
        assert_eq!(git.resolved(&repo).unwrap(), ["f.txt"]);
        assert!(!git.has_markers(&repo, "f.txt", false).unwrap());
        git.conflict_again(&repo, "f.txt", &go().run()).unwrap();
        assert!(git.has_markers(&repo, "f.txt", true).unwrap() && git.unmerged(&repo).unwrap() == ["f.txt"]);
        git.stage(&repo, &["f.txt".into()], &go().run()).unwrap();
        assert!(git.has_markers(&repo, "f.txt", false).unwrap(), "staged with its markers");
        write(&repo, "f.txt", "a\nBOTH\nc\n");
        git.stage(&repo, &["f.txt".into()], &go().run()).unwrap();
        assert_eq!(git.proceed(&r, &merging, &go().run()).unwrap(), Ended::default());
        assert_eq!(git_ok(&git, &repo, &["rev-list", "--count", "--merges", "HEAD"]), "1");
    }

    #[test]
    fn a_rebase_stops_skips_goes_on_and_ends() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = conflict(&git, &tmp.path().join("repo"));
        write(&repo, "more.txt", "more\n");
        commit_all(&git, &repo, "more");
        let r = roots(&git, &repo);
        let at = head(&git, &repo);
        // An untracked file stays where it is.
        write(&repo, "notes.txt", "mine\n");
        assert!(git.rebase(&r, "refs/heads/side", &go().run()).unwrap().stopped);
        let rebasing = state(&git, &repo).unwrap();
        assert!(matches!(&rebasing, InProgress::Rebase { branch, onto, .. } if branch == "main" && onto == "side"));
        git.abort(&r, &rebasing, &go().run()).unwrap();
        assert_eq!((head(&git, &repo), read(&repo, "notes.txt")), (at, "mine\n".into()));

        git.rebase(&r, "refs/heads/side", &go().run()).unwrap();
        git.skip(&r, &state(&git, &repo).unwrap(), &go().run()).unwrap();
        assert_eq!(state(&git, &repo), None);
        let log = git_ok(&git, &repo, &["log", "--format=%s", "-n", "2"]);
        assert_eq!(log, "more\nside change", "one commit was left out");
        assert_eq!(read(&repo, "notes.txt"), "mine\n");

        git_ok(&git, &repo, &["reset", "-q", "--hard", "ORIG_HEAD"]);
        git_ok(&git, &repo, &["rebase", "--quit"].map(|a| if a == "rebase" { "status" } else { "--short" }));
    }

    #[test]
    fn what_waits_for_a_stop_comes_back_however_it_ends() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = conflict(&git, &tmp.path().join("repo"));
        let r = roots(&git, &repo);
        assert!(!git.put_aside(&r, &head(&git, &repo), &go().run()).unwrap(), "nothing is in progress");
        let aside = |text: &str| {
            write(&repo, "README.md", text);
            git_ok(&git, &repo, &["stash", "push", "-q", "--", "README.md"]);
            git_ok(&git, &repo, &["rev-parse", "refs/stash"])
        };
        // A rebase that is given up.
        let oid = aside("# rebase\n");
        assert!(git.rebase(&r, "refs/heads/side", &go().run()).unwrap().stopped);
        assert!(git.put_aside(&r, &oid, &go().run()).unwrap());
        assert_eq!(git.kept_aside(&r).unwrap().as_ref(), Some(&oid));
        assert!(!git.put_aside(&r, &oid, &go().run()).unwrap(), "the place holds one");
        git_ok(&git, &repo, &["stash", "drop", "-q"]);
        git.abort(&r, &state(&git, &repo).unwrap(), &go().run()).unwrap();
        assert_eq!(read(&repo, "README.md"), "# rebase\n");
        // A merge that is committed, after it was taken back once.
        git_ok(&git, &repo, &["checkout", "--", "README.md"]);
        let oid = aside("# merge\n");
        assert!(git.merge(&r, "refs/heads/side", &go().run()).unwrap().stopped);
        assert!(git.put_aside(&r, &oid, &go().run()).unwrap());
        git.take_aside(&r, &oid, &go().run()).unwrap();
        assert_eq!(git.kept_aside(&r).unwrap(), None);
        assert!(git.put_aside(&r, &oid, &go().run()).unwrap());
        git_ok(&git, &repo, &["stash", "drop", "-q"]);
        write(&repo, "f.txt", "a\nboth\nc\n");
        git_ok(&git, &repo, &["add", "f.txt"]);
        git_ok(&git, &repo, &["commit", "-q", "--no-edit"]);
        assert_eq!((read(&repo, "README.md"), git.kept_aside(&r).unwrap()), ("# merge\n".into(), None));
        assert!(git.stashes(&r).unwrap().is_empty());
        // A pick has no such place.
        git_ok(&git, &repo, &["checkout", "--", "README.md"]);
        git_ok(&git, &repo, &["switch", "-q", "-c", "other", "side~1"]);
        write(&repo, "f.txt", "a\nOTHER\nc\n");
        commit_all(&git, &repo, "other");
        let oid = aside("# pick\n");
        assert!(git.cherry_pick(&r, &git_ok(&git, &repo, &["rev-parse", "side"]), None, &go().run()).unwrap().stopped);
        assert!(!git.put_aside(&r, &oid, &go().run()).unwrap());
    }

    #[test]
    fn a_rebase_keeps_merges_and_says_when_changes_do_not_fit_back() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = apart(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "-c", "topic", "main~1"]);
        write(&repo, "t.txt", "t\n");
        commit_all(&git, &repo, "topic");
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "with side", "side"]);
        let r = roots(&git, &repo);
        assert_eq!(git.rebase(&r, "refs/heads/main", &go().run()).unwrap(), Ended::default());
        assert_eq!(git_ok(&git, &repo, &["rev-list", "--count", "--merges", "main..HEAD"]), "1");

        // A change of a tracked file refuses it: git's autostash takes nothing, whatever the
        // settings say.
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        write(&repo, "m.txt", "theirs\n");
        write(&repo, "k.txt", "k, theirs\n");
        commit_all(&git, &repo, "theirs");
        git_ok(&git, &repo, &["switch", "-q", "-c", "mine", "main~1"]);
        write(&repo, "k.txt", "k, mine\n");
        commit_all(&git, &repo, "k");
        write(&repo, "m.txt", "mine\n");
        git_ok(&git, &repo, &["config", "rebase.autoStash", "true"]);
        let refused = git.rebase(&r, "refs/heads/main", &go().run()).unwrap_err();
        assert!(matches!(refused, GitError::Failed { .. }), "{refused}");
        assert!(git.stashes(&r).unwrap().is_empty(), "nothing was put aside");
        assert_eq!(read(&repo, "m.txt"), "mine\n");

        // A rebase begun elsewhere with git's autostash says at its end that the changes git put
        // aside did not fit back: they wait in a stash.
        assert!(!git_try(&git, &repo, &["rebase", "--autostash", "main"]), "it stops on k.txt");
        let state = git.in_progress(&r).unwrap().unwrap();
        write(&repo, "k.txt", "k\n");
        git_ok(&git, &repo, &["add", "k.txt"]);
        let ended = git.proceed(&r, &state, &go().run()).unwrap();
        assert!(ended.autostash_conflict && !ended.stopped, "{ended:?}");
        assert_eq!(git.stashes(&r).unwrap().len(), 1);
    }

    #[test]
    fn a_rebase_goes_onto_a_commit_by_its_id_and_takes_nothing_else() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = apart(&git, &tmp.path().join("repo"));
        let r = roots(&git, &repo);
        let side = git_ok(&git, &repo, &["rev-parse", "side"]);
        let at = head(&git, &repo);
        // Only a whole id or a whole ref name: a short id, a name, an expression or an option is
        // refused before git runs.
        for onto in ["-i", "--onto=side", "side", "HEAD~1", &side[..7], &side[..39]] {
            let refused = git.rebase(&r, onto, &go().run()).unwrap_err();
            assert!(matches!(refused, GitError::Invalid(_)), "{onto}: {refused}");
        }
        assert_eq!(head(&git, &repo), at);
        // No name is at the commit: the side branch moves on first, its id stays.
        git_ok(&git, &repo, &["switch", "-q", "side"]);
        write(&repo, "later.txt", "later\n");
        commit_all(&git, &repo, "later");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        assert_eq!(git.rebase(&r, &side, &go().run()).unwrap(), Ended::default());
        assert_eq!(git_ok(&git, &repo, &["rev-parse", "HEAD~1"]), side);
        assert_eq!(git_ok(&git, &repo, &["log", "-1", "--format=%s"]), "main");
        assert!(!repo.join("later.txt").exists());
        // An id no commit has: git refuses it.
        let gone = git.rebase(&r, &"0".repeat(40), &go().run()).unwrap_err();
        assert!(matches!(gone, GitError::Failed { .. }), "{gone}");
        assert_eq!(state(&git, &repo), None);
    }

    #[test]
    fn commits_are_picked_and_taken_back() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = apart(&git, &tmp.path().join("repo"));
        let r = roots(&git, &repo);
        let side = git_ok(&git, &repo, &["rev-parse", "side"]);
        git.cherry_pick(&r, &side, None, &go().run()).unwrap();
        assert_eq!(read(&repo, "s.txt"), "s\n");
        let empty = git.cherry_pick(&r, &side, None, &go().run()).unwrap_err();
        assert_eq!(empty.cause(), Some(FailureCode::EmptyPick), "{empty}");
        let picking = state(&git, &repo).unwrap();
        assert!(matches!(picking, InProgress::CherryPick { .. }));
        git.skip(&r, &picking, &go().run()).unwrap();
        assert_eq!(state(&git, &repo), None);
        git.revert(&r, &head(&git, &repo), None, &go().run()).unwrap();
        assert!(!repo.join("s.txt").exists());
        // A merge needs the parent to compare with.
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "merge", "side", "-X", "theirs"]);
        let merge = head(&git, &repo);
        assert!(git.revert(&r, &merge, None, &go().run()).is_err());
        git.revert(&r, &merge, Some(1), &go().run()).unwrap();
        assert!(git.cherry_pick(&r, "HEAD", None, &go().run()).is_err());

        // A conflict, resolved.
        let repo = conflict(&git, &tmp.path().join("other"));
        let r = roots(&git, &repo);
        let side = git_ok(&git, &repo, &["rev-parse", "side"]);
        assert!(git.cherry_pick(&r, &side, None, &go().run()).unwrap().stopped);
        write(&repo, "f.txt", "a\nBOTH\nc\n");
        git.stage(&repo, &["f.txt".into()], &go().run()).unwrap();
        git.proceed(&r, &state(&git, &repo).unwrap(), &go().run()).unwrap();
        assert_eq!(git_ok(&git, &repo, &["log", "-1", "--format=%s"]), "side change");
    }

    #[test]
    fn several_commits_are_picked_and_taken_back_in_their_order() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        let mut side = Vec::new();
        for text in ["one\n", "one\ntwo\n", "one\ntwo\nthree\n"] {
            write(&repo, "n.txt", text);
            commit_all(&git, &repo, text.lines().last().unwrap());
            side.push(head(&git, &repo));
        }
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        let r = roots(&git, &repo);
        let at = head(&git, &repo);
        // A staged change refuses them before the first: nothing is left in progress.
        write(&repo, "README.md", "# staged\n");
        git_ok(&git, &repo, &["add", "README.md"]);
        assert!(git.cherry_pick_all(&r, &side, &go().run()).is_err());
        assert!(git.revert_all(&r, std::slice::from_ref(&at), &go().run()).is_err());
        assert_eq!((state(&git, &repo), head(&git, &repo)), (None, at.clone()));
        git_ok(&git, &repo, &["reset", "-q", "--hard"]);
        assert_eq!(git.cherry_pick_all(&r, &side, &go().run()).unwrap(), Ended::default());
        assert_eq!(git_ok(&git, &repo, &["log", "--format=%s", "-n", "3"]), "three\ntwo\none");
        assert_eq!(read(&repo, "n.txt"), "one\ntwo\nthree\n");
        // Newest first: each is taken back from what came after it.
        let picked: Vec<String> =
            git_ok(&git, &repo, &["rev-list", "-n", "2", "HEAD"]).lines().map(str::to_string).collect();
        assert_eq!(git.revert_all(&r, &picked, &go().run()).unwrap(), Ended::default());
        assert_eq!(read(&repo, "n.txt"), "one\n");
        assert_eq!(git_ok(&git, &repo, &["log", "--format=%s", "-n", "1"]), "Revert \"two\"");
        assert!(git.cherry_pick_all(&r, &[], &go().run()).is_err());
        assert!(git.cherry_pick_all(&r, &["HEAD".to_string()], &go().run()).is_err(), "ids only");

        // A conflict stops it; Continue goes on with the rest.
        git_ok(&git, &repo, &["reset", "-q", "--hard", &at]);
        write(&repo, "n.txt", "mine\n");
        commit_all(&git, &repo, "mine");
        let stopped = git.cherry_pick_all(&r, &side, &go().run()).unwrap();
        assert!(stopped.stopped);
        write(&repo, "n.txt", "one\n");
        git.stage(&repo, &["n.txt".into()], &go().run()).unwrap();
        let picking = state(&git, &repo).unwrap();
        assert!(matches!(picking, InProgress::CherryPick { .. }));
        assert_eq!(git.proceed(&r, &picking, &go().run()).unwrap(), Ended::default());
        assert_eq!((state(&git, &repo), read(&repo, "n.txt")), (None, "one\ntwo\nthree\n".into()));
    }

    #[test]
    fn changes_in_the_way_are_named_and_nothing_began() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = apart(&git, &tmp.path().join("repo"));
        let r = roots(&git, &repo);
        write(&repo, "s.txt", "mine\n");
        let side = git_ok(&git, &repo, &["rev-parse", "side"]);
        let refusals = [
            git.merge(&r, "refs/heads/side", &go().run()),
            git.rebase(&r, "refs/heads/side", &go().run()),
            git.cherry_pick(&r, &side, None, &go().run()),
        ];
        for refused in refusals {
            let Err(GitError::Failed { stderr, .. }) = refused else { panic!("not refused") };
            let verdict = classify(&Ran { stderr: &stderr, ..Ran::default() });
            assert!(
                matches!(&verdict, Verdict::Overwritten { untracked, .. } if *untracked == ["s.txt"]),
                "{verdict:?}: {stderr}"
            );
            assert_eq!((state(&git, &repo), read(&repo, "s.txt").as_str()), (None, "mine\n"));
        }
    }

    #[test]
    fn what_git_does_not_know_is_found_where_a_commit_would_be_written() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let first = head(&git, &repo);
        for name in ["plain.txt", "dir.txt", "deep/file.txt"] {
            std::fs::create_dir_all(repo.join(name).parent().unwrap()).unwrap();
            write(&repo, name, "x\n");
        }
        std::fs::write(repo.join("secret.local"), "tracked\n").unwrap();
        git_ok(&git, &repo, &["add", "-f", "-A", "secret.local"]);
        commit_all(&git, &repo, "more");
        let second = head(&git, &repo);
        git_ok(&git, &repo, &["reset", "-q", "--hard", &first]);
        let c = git.checkout(&repo).unwrap();
        assert!(git.in_the_way(&c, &second).unwrap().is_empty());
        write(&repo, "plain.txt", "mine\n");
        std::fs::create_dir_all(repo.join("dir.txt")).unwrap();
        write(&repo, "dir.txt/mine", "mine\n");
        write(&repo, "deep", "mine\n");
        // Ignored, so git would write over it without a word.
        write(&repo, "secret.local", "mine\n");
        let mut found = git.in_the_way(&c, &second).unwrap();
        found.sort();
        assert_eq!(found, ["deep", "dir.txt", "plain.txt", "secret.local"]);
        std::fs::remove_file(repo.join("dir.txt/mine")).unwrap();
        assert_eq!(git.in_the_way(&c, &second).unwrap().len(), 3, "an empty folder is in nobody's way");
    }

    #[test]
    fn a_reset_keeps_what_its_kind_says() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let first = head(&git, &repo);
        write(&repo, "a.txt", "a\n");
        commit_all(&git, &repo, "second");
        let second = head(&git, &repo);
        let code = || {
            let s = git.status(&repo).unwrap();
            let all = s.changed.iter().map(|c| format!("{} {}", c.code, c.path));
            all.chain(s.untracked.iter().map(|p| format!("?? {p}"))).collect::<Vec<_>>()
        };
        git.reset(&repo, Reset::Soft, &first, &go().run()).unwrap();
        assert_eq!(code(), ["A. a.txt"]);
        git.reset(&repo, Reset::Soft, &second, &go().run()).unwrap();
        git.reset(&repo, Reset::Mixed, &first, &go().run()).unwrap();
        assert_eq!(code(), ["?? a.txt"]);
        git.reset(&repo, Reset::Mixed, &second, &go().run()).unwrap();
        write(&repo, "README.md", "# mine\n");
        git.reset(&repo, Reset::Keep, &first, &go().run()).unwrap();
        assert_eq!(code(), [".M README.md"]);
        git.reset(&repo, Reset::Hard, &second, &go().run()).unwrap();
        assert!(code().is_empty());
        assert!(git.reset(&repo, Reset::Hard, "HEAD~1", &go().run()).is_err(), "an id only");
        git.unborn_again(&repo, &second, &go().run()).unwrap();
        assert_eq!((git.born(&repo).unwrap(), repo.join("a.txt").exists()), (false, true));
        git.reset(&repo, Reset::Soft, &second, &go().run()).unwrap();
        assert!(code().is_empty() && head(&git, &repo) == second, "and back");
    }
}
