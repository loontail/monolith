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
