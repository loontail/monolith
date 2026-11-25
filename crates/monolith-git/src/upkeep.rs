//! What keeps a repository in shape (docs/design/redesign/git.md 6.2): no operation stops for
//! git's housekeeping, so it runs after one, in the background.

use std::path::Path;
use std::time::Duration;

use crate::identity::ProcessIdentity;
use crate::invocation::Kind;
use crate::run::{CancelToken, Git, GitError, RunSpec};

/// How long the housekeeping may take; what it did by then stays done.
const LIMIT: Duration = Duration::from_secs(30 * 60);

impl Git {
    /// `git maintenance run --auto` at below-normal priority: does nothing while nothing is due.
    pub fn upkeep(&self, dir: &Path, cancel: &CancelToken) -> Result<(), GitError> {
        let args = ["maintenance", "run", "--auto", "--quiet"];
        let invocation = self.invocation(dir, &args, Kind::Upkeep, &ProcessIdentity::none());
        self.execute(RunSpec::new(invocation, Kind::Upkeep).limit(LIMIT).cancel(cancel))?.ok().map(drop)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, init_repo};

    #[test]
    fn housekeeping_runs_when_it_is_due() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let graph = repo.join(".git").join("objects").join("info").join("commit-graphs");
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "second");
        git.upkeep(&repo, &CancelToken::new()).unwrap();
        assert!(!graph.exists(), "nothing was due");
        git_ok(&git, &repo, &["config", "maintenance.commit-graph.enabled", "true"]);
        git_ok(&git, &repo, &["config", "maintenance.commit-graph.auto", "-1"]);
        std::fs::write(repo.join("a.txt"), "b\n").unwrap();
        commit_all(&git, &repo, "third");
        assert!(!graph.exists(), "a commit never runs the housekeeping itself");
        git.upkeep(&repo, &CancelToken::new()).unwrap();
        assert!(graph.exists());
    }
}
