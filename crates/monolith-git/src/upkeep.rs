//! What keeps a repository in shape (docs/design/redesign/git.md 6.2): no operation stops for
//! git's housekeeping, so it runs after one, in the background.
//!
//! It is never stopped: git would leave `objects/maintenance.lock` behind, and with that its
//! housekeeping is off for good, the user's own git's too. It goes on when the app ends.

use std::path::Path;
use std::time::{Duration, SystemTime};

use crate::identity::ProcessIdentity;
use crate::invocation::Kind;
use crate::locks;
use crate::run::{Git, GitError, RunSpec};

impl Git {
    /// `git maintenance run --auto` at below-normal priority: does nothing while nothing is due.
    /// It reaches no remote.
    pub fn upkeep(&self, dir: &Path) -> Result<(), GitError> {
        let common = self.checkout(dir)?.roots.common_dir.clone();
        let args = ["maintenance", "run", "--auto", "--quiet"];
        let invocation = self.invocation(dir, &args, Kind::Upkeep, &ProcessIdentity::none());
        // File times have coarse steps on some file systems.
        let since = SystemTime::now() - Duration::from_millis(50);
        let ran = self.execute(RunSpec::new(invocation, Kind::Upkeep)).and_then(|out| out.ok().map(drop));
        if ran.is_err() {
            // Somebody else ended it.
            locks::remove(&common.join("objects").join("maintenance.lock"), since);
        }
        ran
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::path::PathBuf;

    use super::*;
    use crate::launch::{Launcher, Proc, ProcSpec, StdLauncher};
    use crate::testing::{commit_all, git, git_ok, init_repo};

    #[test]
    fn housekeeping_runs_when_it_is_due() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let graph = repo.join(".git").join("objects").join("info").join("commit-graphs");
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "second");
        git.upkeep(&repo).unwrap();
        assert!(!graph.exists(), "nothing was due");
        git_ok(&git, &repo, &["config", "maintenance.commit-graph.enabled", "true"]);
        git_ok(&git, &repo, &["config", "maintenance.commit-graph.auto", "-1"]);
        std::fs::write(repo.join("a.txt"), "b\n").unwrap();
        commit_all(&git, &repo, "third");
        assert!(!graph.exists(), "a commit never runs the housekeeping itself");
        git.upkeep(&repo).unwrap();
        assert!(graph.exists());
    }

    /// Writes the lock and fails, as a run that somebody ended.
    struct Ended(PathBuf);

    impl Launcher for Ended {
        fn spawn(&self, spec: &ProcSpec) -> std::io::Result<Box<dyn Proc>> {
            let mut spec = spec.clone();
            if spec.args.iter().any(|a| a == "maintenance") {
                std::fs::write(&self.0, "")?;
                spec.args = vec!["rev-parse".into(), "--verify".into(), "nothing".into()];
            }
            StdLauncher.spawn(&spec)
        }

        fn others_run(&self) -> Option<bool> {
            None
        }
    }

    #[test]
    fn housekeeping_that_somebody_ended_leaves_no_lock() {
        let Some(own) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&own, &tmp.path().join("repo"));
        let lock = repo.join(".git").join("objects").join("maintenance.lock");
        let git = Git::with_launcher(own.exe().to_path_buf(), own.base_env().to_vec(), Box::new(Ended(lock.clone())));
        assert!(git.unwrap().upkeep(&repo).is_err());
        assert!(!lock.exists());
        // One that was there before is not touched; git does nothing then.
        std::fs::write(&lock, "").unwrap();
        own.upkeep(&repo).unwrap();
        assert!(lock.exists());
    }
}
