//! The Git view's writes (W4-04), each on the user's click (hard constraint 4): stage,
//! unstage, commit (and amend), switch branch, create a branch. Each can be cancelled; none
//! reaches a remote.
//!
//! Each write names the hooks git may run for it ([`WriteOp::hooks`]). A write runs only
//! with a [`HookConsent`]: either the caller found none of those hooks, or the folder has
//! its Monolith trust and the user confirmed the hooks by name (hard constraint 10). Hooks
//! are never skipped or redirected (`--no-verify` and `core.hooksPath` overrides are not
//! used): they are the user's.

use std::ffi::OsString;
use std::path::Path;

use crate::checkout::Probe;
use crate::checks::{is_commit_id, plain_path};
use crate::invocation::Kind;
use crate::locks;
use crate::run::{Git, GitError, HookConsent, WriteRun};
use crate::{HookFile, native_path};

/// A write the Git view offers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum WriteOp {
    Stage,
    Unstage,
    Commit,
    Amend,
    Switch,
    BranchCreate,
}

impl WriteOp {
    pub const ALL: [WriteOp; 6] =
        [WriteOp::Stage, WriteOp::Unstage, WriteOp::Commit, WriteOp::Amend, WriteOp::Switch, WriteOp::BranchCreate];

    /// The hooks git may run for this write, in the order it runs them. Every write that
    /// writes the index can run `post-index-change`; a commit may start `git gc --auto`
    /// (`pre-auto-gc`); switching runs `post-checkout`; every ref update runs
    /// `reference-transaction`.
    pub fn hooks(self) -> &'static [&'static str] {
        match self {
            WriteOp::Stage | WriteOp::Unstage => &["post-index-change"],
            WriteOp::Commit => &[
                "pre-commit",
                "prepare-commit-msg",
                "commit-msg",
                "reference-transaction",
                "post-commit",
                "post-index-change",
                "pre-auto-gc",
            ],
            WriteOp::Amend => &[
                "pre-commit",
                "prepare-commit-msg",
                "commit-msg",
                "reference-transaction",
                "post-commit",
                "post-rewrite",
                "post-index-change",
                "pre-auto-gc",
            ],
            WriteOp::Switch => &["reference-transaction", "post-checkout", "post-index-change"],
            // Creating a branch and, when asked, switching to it.
            WriteOp::BranchCreate => &["reference-transaction", "post-checkout", "post-index-change"],
        }
    }

    /// It holds the locks it takes until it is done, so those a stopped one leaves are its own. A
    /// commit of the index lets go of it before its hooks run.
    pub fn own_locks(self) -> bool {
        !matches!(self, WriteOp::Commit | WriteOp::Amend)
    }

    pub fn code(self) -> &'static str {
        match self {
            WriteOp::Stage => "stage",
            WriteOp::Unstage => "unstage",
            WriteOp::Commit => "commit",
            WriteOp::Amend => "amend",
            WriteOp::Switch => "switch",
            WriteOp::BranchCreate => "branchCreate",
        }
    }
}

fn os(args: &[&str]) -> Vec<OsString> {
    args.iter().map(OsString::from).collect()
}

impl Git {
    /// Of `names`, the hooks present in the repository's hooks folder (`core.hooksPath`
    /// resolved; on Windows git also runs `<name>.exe`).
    pub fn hooks_present(&self, dir: &Path, names: &[&str]) -> Result<(std::path::PathBuf, Vec<HookFile>), GitError> {
        let hooks = self.git_path(dir, "hooks")?;
        if let Probe::Checkout(c) = self.probe(dir)?
            && c.config.names_far_file("core.hookspath", &c.roots.top_level, self.home().as_deref())
        {
            return Err(GitError::Invalid("the repository's hooks are on another computer".into()));
        }
        let mut found = Vec::new();
        for name in names {
            let mut candidates = vec![hooks.join(name)];
            if cfg!(windows) {
                candidates.push(hooks.join(format!("{name}.exe")));
            }
            if let Some(path) = candidates.into_iter().find(|p| p.is_file()) {
                found.push(HookFile { name: (*name).to_string(), path });
            }
        }
        Ok((hooks, found))
    }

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

    /// Stages files (`add -A`: a deleted file is staged as deleted).
    pub fn stage(
        &self,
        dir: &Path,
        paths: &[String],
        _consent: &HookConsent,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        check_paths(paths)?;
        for chunk in paths.chunks(256) {
            let mut args = os(&["--literal-pathspecs", "add", "-A", "--"]);
            args.extend(chunk.iter().map(OsString::from));
            locks::retry(|| self.write(dir, &args, None, run))?;
        }
        Ok(())
    }

    /// Stages the removal of files whose names are folders now (`add` would take what is in the
    /// folders).
    pub fn stage_removed(
        &self,
        dir: &Path,
        paths: &[String],
        _consent: &HookConsent,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        check_paths(paths)?;
        let input: Vec<u8> = paths.iter().flat_map(|p| p.bytes().chain(std::iter::once(0))).collect();
        let args = ["update-index", "--force-remove", "-z", "--stdin"];
        locks::retry(|| self.write(dir, &args, Some(&input), run))
    }

    /// Unstages files: the index takes HEAD's version back (`restore --staged`), or, before
    /// the first commit, forgets them (`rm --cached`). The work tree is never touched.
    pub fn unstage(
        &self,
        dir: &Path,
        paths: &[String],
        _consent: &HookConsent,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        check_paths(paths)?;
        let unborn = !self.run(dir, &["rev-parse", "--verify", "--quiet", "HEAD"], Kind::Read)?.success();
        for chunk in paths.chunks(256) {
            let mut args = if unborn {
                os(&["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--ignore-unmatch", "--"])
            } else {
                os(&["--literal-pathspecs", "restore", "--staged", "--"])
            };
            args.extend(chunk.iter().map(OsString::from));
            locks::retry(|| self.write(dir, &args, None, run))?;
        }
        Ok(())
    }

    /// Commits the index with `message` (or amends HEAD with it) and returns the new HEAD.
    /// The message goes through stdin: never the command line, never a file.
    pub fn commit(
        &self,
        dir: &Path,
        message: &str,
        amend: bool,
        _consent: &HookConsent,
        run: &WriteRun<'_>,
    ) -> Result<String, GitError> {
        if message.trim().is_empty() {
            return Err(GitError::Invalid("a commit needs a message".into()));
        }
        if message.len() > 1 << 20 || message.contains('\0') {
            return Err(GitError::Invalid("the commit message is too long or not text".into()));
        }
        let mut args = os(&["-c", "i18n.commitEncoding=UTF-8", "commit", "--quiet", "--cleanup=whitespace"]);
        if amend {
            args.push("--amend".into());
        }
        args.extend(os(&["-F", "-"]));
        locks::retry(|| self.write(dir, &args, Some(message.as_bytes()), run))?;
        let head = self.read(dir, &["rev-parse", "HEAD"])?;
        Ok(String::from_utf8_lossy(&head).trim().to_string())
    }

    /// Switches to a local branch (`switch --no-guess`: never makes one from a remote).
    pub fn switch_branch(
        &self,
        dir: &Path,
        branch: &str,
        _consent: &HookConsent,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if !self.branch_exists(dir, branch)? || branch.starts_with('-') {
            return Err(GitError::Invalid(format!("no local branch {branch:?}")));
        }
        locks::retry(|| self.write(dir, &["switch", "--no-guess", "--quiet", branch], None, run))
    }

    /// Creates branch `name` at `start` (a commit id), and switches to it when asked.
    /// No upstream is set.
    pub fn create_branch(
        &self,
        dir: &Path,
        name: &str,
        start: &str,
        switch: bool,
        _consent: &HookConsent,
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if !self.valid_branch_name(dir, name)? {
            return Err(GitError::Invalid(format!("not a valid branch name: {name:?}")));
        }
        if !is_commit_id(start) {
            return Err(GitError::Invalid("a branch starts at a commit id".into()));
        }
        if self.branch_exists(dir, name)? {
            return Err(GitError::Invalid(format!("a branch {name:?} exists already")));
        }
        let args = if switch {
            os(&["switch", "--quiet", "--no-track", "-c", name, start])
        } else {
            os(&["branch", "--no-track", name, start])
        };
        locks::retry(|| self.write(dir, &args, None, run))
    }

    /// The folder git keeps a worktree's or the main checkout's index in (`--absolute-git-dir`).
    pub fn git_dir(&self, dir: &Path) -> Result<std::path::PathBuf, GitError> {
        let out = self.read(dir, &["rev-parse", "--absolute-git-dir"])?;
        Ok(native_path(String::from_utf8_lossy(&out).trim()))
    }
}

fn check_paths(paths: &[String]) -> Result<(), GitError> {
    if paths.is_empty() {
        return Err(GitError::Invalid("no files given".into()));
    }
    if let Some(bad) = paths.iter().find(|p| !plain_path(p)) {
        return Err(GitError::Invalid(format!("not a file of the repository: {bad:?}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::identity::ProcessIdentity;
    use crate::run::CancelToken;
    use crate::testing::{git, git_ok, go, init_repo};

    fn none() -> HookConsent {
        HookConsent::none_present()
    }

    #[test]
    fn stage_unstage_and_commit_on_a_temp_repository() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("src").join("lib.rs"), "pub fn g() {}\n").unwrap();
        std::fs::write(repo.join("new file.txt"), "n\n").unwrap();
        std::fs::remove_file(repo.join("README.md")).unwrap();

        git.stage(&repo, &["new file.txt".into(), "README.md".into()], &none(), &go().run()).unwrap();
        let s = git.status(&repo).unwrap();
        let code = |p: &str| s.changed.iter().find(|c| c.path == p).map(|c| c.code.clone());
        assert_eq!(code("new file.txt").as_deref(), Some("A."));
        assert_eq!(code("README.md").as_deref(), Some("D."), "a deleted file stages as deleted");
        assert_eq!(code("src/lib.rs").as_deref(), Some(".M"), "only what was asked");

        git.unstage(&repo, &["README.md".into()], &none(), &go().run()).unwrap();
        let s = git.status(&repo).unwrap();
        assert_eq!(s.changed.iter().find(|c| c.path == "README.md").unwrap().code, ".D");
        assert!(!repo.join("README.md").exists(), "unstaging never touches the work tree");

        let head = git.commit(&repo, "add a file\n\nwith a body", false, &none(), &go().run()).unwrap();
        assert_eq!(git_ok(&git, &repo, &["rev-parse", "HEAD"]), head);
        let commit = git.commit_read(&repo, &head).unwrap();
        assert_eq!((commit.subject.as_str(), commit.body.as_str()), ("add a file", "with a body"));
        assert_eq!(commit.files.len(), 1);
        let s = git.status(&repo).unwrap();
        assert!(s.changed.iter().all(|c| c.code.starts_with('.')), "nothing staged is left: {s:?}");

        // Amend keeps the parent and replaces the message.
        let amended = git.commit(&repo, "add one file", true, &none(), &go().run()).unwrap();
        let commit = git.commit_read(&repo, &amended).unwrap();
        assert_eq!((commit.subject.as_str(), commit.parents.len()), ("add one file", 1));
        assert_eq!(git_ok(&git, &repo, &["rev-list", "--count", "HEAD"]), "2");

        assert!(git.commit(&repo, "  \n", false, &none(), &go().run()).is_err(), "an empty message is refused");
        assert!(git.stage(&repo, &["../outside".into()], &none(), &go().run()).is_err());
        assert!(git.stage(&repo, &[], &none(), &go().run()).is_err());
    }

    #[test]
    fn unstage_works_before_the_first_commit() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("fresh");
        std::fs::create_dir_all(&repo).unwrap();
        git_ok(&git, &repo, &["init", "-q", "-b", "main"]);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        git.stage(&repo, &["a.txt".into()], &none(), &go().run()).unwrap();
        git.unstage(&repo, &["a.txt".into()], &none(), &go().run()).unwrap();
        let s = git.status(&repo).unwrap();
        assert_eq!(s.untracked, ["a.txt"]);
        assert!(repo.join("a.txt").is_file());
    }

    #[test]
    fn branches_are_created_and_switched_to_with_checked_names() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let head = git.commit_of(&repo, "HEAD").unwrap().unwrap();
        for bad in ["", "-x", "a..b", "a b", "x.lock", "@", "a\nb"] {
            assert!(!git.valid_branch_name(&repo, bad).unwrap(), "{bad:?}");
        }
        assert!(git.valid_branch_name(&repo, "feature/x-1").unwrap());

        git.create_branch(&repo, "feature/x", &head, false, &none(), &go().run()).unwrap();
        assert!(git.branch_exists(&repo, "feature/x").unwrap());
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("main"), "not switched");
        assert!(git.create_branch(&repo, "feature/x", &head, false, &none(), &go().run()).is_err(), "exists");
        assert!(git.create_branch(&repo, "y", "main", false, &none(), &go().run()).is_err(), "a commit id only");

        git.create_branch(&repo, "topic", &head, true, &none(), &go().run()).unwrap();
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("topic"));
        git.switch_branch(&repo, "feature/x", &none(), &go().run()).unwrap();
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("feature/x"));
        assert!(git.switch_branch(&repo, "nope", &none(), &go().run()).is_err());
        assert!(git.switch_branch(&repo, "--orphan", &none(), &go().run()).is_err());
        let refs = git.refs_read(&git.checkout(&repo).unwrap()).unwrap();
        assert!(refs.locals.iter().all(|b| b.upstream.is_none()));
    }

    #[test]
    fn hooks_are_found_per_write_and_run_when_present() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let (_, none_found) = git.hooks_present(&repo, WriteOp::Commit.hooks()).unwrap();
        assert!(none_found.is_empty());
        std::fs::create_dir_all(repo.join(".githooks")).unwrap();
        let log = tmp.path().join("hook.log");
        let hook = format!("#!/bin/sh\necho pre-commit >> '{}'\n", log.display().to_string().replace('\\', "/"));
        std::fs::write(repo.join(".githooks").join("pre-commit"), hook).unwrap();
        git_ok(&git, &repo, &["config", "core.hooksPath", ".githooks"]);
        let (dir, found) = git.hooks_present(&repo, WriteOp::Commit.hooks()).unwrap();
        assert!(crate::same_path(&dir, &repo.join(".githooks")));
        assert_eq!(found.iter().map(|h| h.name.as_str()).collect::<Vec<_>>(), ["pre-commit"]);
        assert!(git.hooks_present(&repo, WriteOp::Switch.hooks()).unwrap().1.is_empty());
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        git.stage(&repo, &["x.txt".into()], &none(), &go().run()).unwrap();
        git.commit(&repo, "with a hook", false, &HookConsent::after_trust_and_click(), &go().run()).unwrap();
        assert_eq!(std::fs::read_to_string(&log).unwrap().trim(), "pre-commit", "the user's hook ran once");
    }

    #[test]
    fn a_cancelled_write_leaves_the_branch_as_it_was() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let head = git.commit_of(&repo, "HEAD").unwrap();
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        git.stage(&repo, &["x.txt".into()], &none(), &go().run()).unwrap();
        std::fs::create_dir_all(repo.join(".git/hooks")).unwrap();
        std::fs::write(repo.join(".git/hooks/pre-commit"), "#!/bin/sh\nsleep 30\n").unwrap();
        let token = CancelToken::new();
        let other = token.clone();
        let stopper = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(500));
            other.cancel();
        });
        let started = std::time::Instant::now();
        let consent = HookConsent::after_trust_and_click();
        let run = WriteRun { identity: &ProcessIdentity::none(), cancel: &token };
        let err = git.commit(&repo, "never made", false, &consent, &run).unwrap_err();
        stopper.join().unwrap();
        assert_eq!(err.code(), "cancelled");
        assert!(started.elapsed() < std::time::Duration::from_secs(20));
        assert_eq!(git.commit_of(&repo, "HEAD").unwrap(), head);
    }

    #[test]
    fn a_commit_is_made_by_whom_its_run_says() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["config", "user.name", "Of the repository"]);
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        git.stage(&repo, &["x.txt".into()], &none(), &go().run()).unwrap();
        let who = |role: &str| {
            [(format!("GIT_{role}_NAME"), "Sam".to_string()), (format!("GIT_{role}_EMAIL"), "sam@x.invalid".into())]
        };
        let identity = ProcessIdentity {
            env: who("AUTHOR").into_iter().chain(who("COMMITTER")).collect(),
            ..ProcessIdentity::none()
        };
        let run = WriteRun { identity: &identity, cancel: &CancelToken::new() };
        let id = git.commit(&repo, "as Sam", false, &none(), &run).unwrap();
        let commit = git.commit_read(&repo, &id).unwrap();
        assert_eq!((commit.author.as_str(), commit.email.as_str()), ("Sam", "sam@x.invalid"));
        assert_eq!(commit.committer, "Sam");
    }

    #[test]
    fn a_held_index_lock_reads_as_busy() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        let lock = git.git_dir(&repo).unwrap().join("index.lock");
        std::fs::write(&lock, "").unwrap();
        let err = git.stage(&repo, &["x.txt".into()], &none(), &go().run()).unwrap_err();
        assert!(locks::is_locked(&err), "{err}");
        std::fs::remove_file(&lock).unwrap();
        git.stage(&repo, &["x.txt".into()], &none(), &go().run()).unwrap();
    }
}
