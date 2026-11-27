//! Commits (docs/design/redesign/git.md 6.4), on the user's click.

use std::path::Path;

use crate::checks::is_commit_id;
use crate::graph::cut;
use crate::invocation::Kind;
use crate::run::{Git, GitError, WriteRun};

/// The longest message taken.
const MAX_MESSAGE: usize = 1 << 20;
/// The longest subject handed on, in characters.
const MAX_SUBJECT: usize = 400;

/// A commit to make.
#[derive(Clone, Copy, Debug)]
pub struct NewCommit<'a> {
    /// Empty only with `amend`: HEAD's message stays.
    pub message: &'a str,
    /// Replaces HEAD.
    pub amend: bool,
    /// Without the hooks that could refuse it ("Commit anyway").
    pub skip_hooks: bool,
}

impl Git {
    /// Commits the index and returns the new HEAD. A merge that waits for its commit is concluded.
    /// The message goes through stdin: never the command line, never a file.
    pub fn commit(&self, dir: &Path, new: &NewCommit<'_>, run: &WriteRun<'_>) -> Result<String, GitError> {
        let kept = new.message.trim().is_empty();
        if kept && !new.amend {
            return Err(GitError::Invalid("a commit needs a message".into()));
        }
        if new.message.len() > MAX_MESSAGE || new.message.contains('\0') {
            return Err(GitError::Invalid("the commit message is too long or not text".into()));
        }
        let mut args = vec!["-c", "i18n.commitEncoding=UTF-8", "commit", "--quiet", "--cleanup=whitespace"];
        if new.amend {
            args.push("--amend");
        }
        if new.skip_hooks {
            args.push("--no-verify");
        }
        if kept {
            args.push("--no-edit");
            self.write_locked(dir, &args, None, run)?;
        } else {
            args.extend(["-F", "-"]);
            self.write_locked(dir, &args, Some(new.message.as_bytes()), run)?;
        }
        let head = self.read(dir, &["rev-parse", "HEAD"])?;
        Ok(String::from_utf8_lossy(&head).trim().to_string())
    }

    /// The whole message of a commit; `None` when it is gone or too long to be edited here.
    pub fn message_of(&self, dir: &Path, oid: &str) -> Result<Option<String>, GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        let args = ["log", "--no-walk", "--no-decorate", "--format=%B", "--end-of-options", oid, "--"];
        let out = self.execute(self.read_spec(dir, &args).max_stdout(MAX_MESSAGE))?;
        // Some programs commit Windows line ends.
        Ok(out.success().then(|| String::from_utf8_lossy(&out.stdout).trim_end().replace("\r\n", "\n")))
    }

    /// The subject of a commit, or `None` when it is gone.
    pub fn subject(&self, dir: &Path, oid: &str) -> Result<Option<String>, GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        let args = ["log", "--no-walk", "--no-decorate", "--format=%s", "--end-of-options", oid, "--"];
        let out = self.run(dir, &args, Kind::Read)?;
        Ok(out.success().then(|| cut(&out.text(), MAX_SUBJECT)))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, git_ok, go, head, init_repo};

    fn new(message: &str, amend: bool, skip_hooks: bool) -> NewCommit<'_> {
        NewCommit { message, amend, skip_hooks }
    }

    #[test]
    fn a_commit_takes_its_message_from_stdin_and_amend_keeps_one_without() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        git_ok(&git, &repo, &["add", "a.txt"]);
        let id = git.commit(&repo, &new("Add a\r\n\r\n  with a body  \n\n\n", false, false), &go().run()).unwrap();
        assert_eq!(id, head(&git, &repo));
        assert_eq!(git.message_of(&repo, &id).unwrap().as_deref(), Some("Add a\n\n  with a body"));
        assert_eq!(git.subject(&repo, &id).unwrap().as_deref(), Some("Add a"));
        std::fs::write(
            repo.join("b.txt"),
            "b
",
        )
        .unwrap();
        git_ok(&git, &repo, &["add", "b.txt"]);
        let amended = git.commit(&repo, &new("", true, false), &go().run()).unwrap();
        assert_ne!(amended, id);
        assert_eq!(git.subject(&repo, &amended).unwrap().as_deref(), Some("Add a"), "an empty message keeps HEAD's");
        assert_eq!(git_ok(&git, &repo, &["rev-list", "--count", "HEAD"]), "2");
        for refused in [new("", false, false), new(" \n", false, false), new("a\0b", false, false)] {
            assert_eq!(git.commit(&repo, &refused, &go().run()).unwrap_err().code(), "invalid");
        }
        assert_eq!(git.subject(&repo, &"0".repeat(40)).unwrap(), None);
        assert!(git.message_of(&repo, "HEAD").is_err(), "an id only");
    }

    #[test]
    fn commit_anyway_runs_none_of_the_hooks_that_could_refuse_it() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::create_dir_all(repo.join(".git/hooks")).unwrap();
        std::fs::write(repo.join(".git/hooks/pre-commit"), "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::write(repo.join(".git/hooks/commit-msg"), "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        git_ok(&git, &repo, &["add", "a.txt"]);
        let refused = git.commit(&repo, &new("refused", false, false), &go().run()).unwrap_err();
        assert!(matches!(refused, GitError::Failed { .. }), "{refused}");
        git.commit(&repo, &new("anyway", false, true), &go().run()).unwrap();
        assert_eq!(git_ok(&git, &repo, &["log", "-1", "--format=%s"]), "anyway");
    }

    /// A hook's own git prints what it says of the work tree (husky and lint-staged run `git
    /// status`): a commit that went through is no failure for it.
    #[test]
    fn what_a_hook_prints_is_no_failure_of_a_commit_that_was_made() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::create_dir_all(repo.join(".git/hooks")).unwrap();
        let said = "echo \"warning: could not open directory 'a/b/': Filename too long\" >&2\n\
                    echo 'a/b/c.txt: Filename too long' >&2\necho 'fatal: Unable to process path a/b/c.txt' >&2\n";
        for hook in ["pre-commit", "post-commit"] {
            std::fs::write(repo.join(".git/hooks").join(hook), format!("#!/bin/sh\n{said}exit 0\n")).unwrap();
        }
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        git_ok(&git, &repo, &["add", "a.txt"]);
        let id = git.commit(&repo, &new("Add a", false, false), &go().run()).unwrap();
        assert_eq!(id, head(&git, &repo));
        assert_eq!(git.subject(&repo, &id).unwrap().as_deref(), Some("Add a"));
    }
}
