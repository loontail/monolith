//! A file's bytes on one side of a diff: the index, HEAD, a commit or a stash. For pictures, as
//! they would stand in the work tree.

use crate::checkout::Checkout;
use crate::checks::{is_commit_id, path_refusal, plain_path};
use crate::invocation::Kind;
use crate::run::{Git, GitError};

/// The largest file handed out.
pub const MAX_BLOB: usize = 16 << 20;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BlobSide<'a> {
    Index { path: &'a str },
    Head { path: &'a str },
    Commit { id: &'a str, path: &'a str },
    Stash { oid: &'a str, path: &'a str },
}

impl<'a> BlobSide<'a> {
    pub fn path(&self) -> &'a str {
        match self {
            BlobSide::Index { path }
            | BlobSide::Head { path }
            | BlobSide::Commit { path, .. }
            | BlobSide::Stash { path, .. } => path,
        }
    }

    /// A commit's or a stash's: its path is never a file's on disk (see [`crate::checks::tree_path`]).
    pub fn of_objects(&self) -> bool {
        matches!(self, BlobSide::Commit { .. } | BlobSide::Stash { .. })
    }
}

impl Git {
    /// HEAD holds a file at `path`: it has a commit, so it has a history and a blame. A new file
    /// (staged or not), an ignored one, a folder or a submodule does not; neither does any file
    /// before the first commit.
    pub fn in_head(&self, checkout: &Checkout, path: &str) -> Result<bool, GitError> {
        if !plain_path(path) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        let out = self.run(&checkout.roots.top_level, &["cat-file", "-t", &format!("HEAD:{path}")], Kind::Read)?;
        Ok(out.success() && out.text() == "blob")
    }

    /// The bytes of one side: git's line end and filter settings applied, as in the work tree. What
    /// Git LFS keeps comes from what is here ([`crate::lfs`]).
    pub fn blob(&self, checkout: &Checkout, side: &BlobSide<'_>) -> Result<Vec<u8>, GitError> {
        let path = side.path();
        if let Some(why) = path_refusal(path, side.of_objects()) {
            return Err(GitError::Invalid(why.into()));
        }
        let names = match side {
            // Stage 0 named: `:1:x.md` alone would be stage 1 of `x.md`, not the file `1:x.md`.
            BlobSide::Index { .. } => vec![format!(":0:{path}")],
            BlobSide::Head { .. } => vec![format!("HEAD:{path}")],
            BlobSide::Commit { id, .. } if is_commit_id(id) => vec![format!("{id}:{path}")],
            // Untracked files of a stash are in a commit of their own.
            BlobSide::Stash { oid, .. } if is_commit_id(oid) => {
                vec![format!("{oid}:{path}"), format!("{oid}^3:{path}")]
            }
            BlobSide::Commit { .. } | BlobSide::Stash { .. } => {
                return Err(GitError::Invalid("not a commit id".into()));
            }
        };
        let top = &checkout.roots.top_level;
        let mut found = None;
        for name in names {
            let out = self.run(top, &["rev-parse", "--verify", "--quiet", "--end-of-options", &name], Kind::Read)?;
            if out.success() && is_commit_id(&out.text()) {
                found = Some(name);
                break;
            }
        }
        let gone = |command: &str| GitError::Failed {
            command: command.into(),
            code: "1".into(),
            stderr: format!("bad object {path}"),
        };
        let name = found.ok_or_else(|| gone("rev-parse"))?;
        // A folder is no file. What is not downloaded has no type here; the read says so.
        let kind = self.run(top, &["cat-file", "-t", &name], Kind::Read)?;
        if kind.success() && kind.text() != "blob" {
            return Err(gone("cat-file"));
        }
        let out = self.execute(self.read_spec(top, &["cat-file", "--filters", &name]).max_stdout(MAX_BLOB))?;
        let unread = ["bad file", "cannot read object"].iter().any(|p| out.stderr.contains(p));
        if !out.success() && unread && checkout.config.has_promisor() {
            return Err(GitError::Failed {
                command: "cat-file".into(),
                code: "128".into(),
                stderr: format!("missing blob: {path}"),
            });
        }
        self.lfs_content(checkout, path, out.ok()?.stdout, MAX_BLOB)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, head, init_repo, snapshot, with_env};

    #[test]
    fn every_side_of_a_picture() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("pic.png"), [0u8, 1]).unwrap();
        commit_all(&git, &repo, "one");
        let first = head(&git, &repo);
        std::fs::write(repo.join("pic.png"), [0u8, 2, 2]).unwrap();
        commit_all(&git, &repo, "two");
        std::fs::write(repo.join("pic.png"), [0u8, 3, 3, 3]).unwrap();
        git_ok(&git, &repo, &["add", "pic.png"]);
        let before = snapshot(&repo.join(".git"));
        let c = git.checkout(&repo).unwrap();
        assert_eq!(git.blob(&c, &BlobSide::Index { path: "pic.png" }).unwrap(), [0, 3, 3, 3]);
        assert_eq!(git.blob(&c, &BlobSide::Head { path: "pic.png" }).unwrap(), [0, 2, 2]);
        assert_eq!(git.blob(&c, &BlobSide::Commit { id: &first, path: "pic.png" }).unwrap(), [0, 1]);
        for bad in [
            BlobSide::Head { path: "../x" },
            BlobSide::Commit { id: "HEAD", path: "pic.png" },
            BlobSide::Stash { oid: "stash@{0}", path: "pic.png" },
        ] {
            assert!(matches!(git.blob(&c, &bad), Err(GitError::Invalid(_))), "{bad:?}");
        }
        assert_eq!(git.blob(&c, &BlobSide::Head { path: "nope.png" }).unwrap_err().code(), "gone");
        assert_eq!(git.blob(&c, &BlobSide::Head { path: "src" }).unwrap_err().code(), "gone", "a folder");
        assert_eq!(snapshot(&repo.join(".git")), before);
        std::fs::write(repo.join("new.png"), [9u8]).unwrap();
        git_ok(&git, &repo, &["stash", "push", "-q", "-u"]);
        let oid = git_ok(&git, &repo, &["rev-parse", "stash@{0}"]);
        assert_eq!(git.blob(&c, &BlobSide::Stash { oid: &oid, path: "pic.png" }).unwrap(), [0, 3, 3, 3]);
        assert_eq!(git.blob(&c, &BlobSide::Stash { oid: &oid, path: "new.png" }).unwrap(), [9]);
    }

    #[test]
    fn a_file_is_in_head_once_it_was_committed() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = tmp.path().join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        git_ok(&git, &repo, &["init", "-q"]);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        let c = git.checkout(&repo).unwrap();
        // Before the first commit nothing is.
        assert!(!git.in_head(&c, "a.txt").unwrap());
        git_ok(&git, &repo, &["add", "a.txt"]);
        assert!(!git.in_head(&c, "a.txt").unwrap(), "staged only");
        commit_all(&git, &repo, "one");
        assert!(git.in_head(&c, "a.txt").unwrap());
        std::fs::create_dir_all(repo.join("src")).unwrap();
        std::fs::write(repo.join("src/new.rs"), "new\n").unwrap();
        std::fs::write(repo.join(".gitignore"), "*.log\n").unwrap();
        std::fs::write(repo.join("out.log"), "log\n").unwrap();
        for (path, why) in [("src/new.rs", "untracked"), ("out.log", "ignored"), ("src", "a folder"), ("nope", "gone")]
        {
            assert!(!git.in_head(&c, path).unwrap(), "{why}");
        }
        git_ok(&git, &repo, &["add", "src/new.rs"]);
        assert!(!git.in_head(&c, "src/new.rs").unwrap(), "staged only");
        commit_all(&git, &repo, "two");
        assert!(git.in_head(&c, "src/new.rs").unwrap());
        assert!(matches!(git.in_head(&c, "../x"), Err(GitError::Invalid(_))));
    }

    #[test]
    fn a_picture_that_is_not_downloaded_or_too_large() {
        let Some(git) = with_env(&[]) else { return };
        let tmp = crate::testing::tempdir();
        let src = init_repo(&git, &tmp.path().join("src"));
        git_ok(&git, &src, &["config", "uploadpack.allowFilter", "true"]);
        std::fs::write(src.join("README.md"), "# two\n").unwrap();
        commit_all(&git, &src, "two");
        let url = format!("file://{}", src.display().to_string().replace('\\', "/"));
        git_ok(&git, tmp.path(), &["clone", "-q", "--filter=blob:none", &url, "part"]);
        let part = tmp.path().join("part");
        let id = git_ok(&git, &part, &["rev-parse", "HEAD~1"]);
        let c = git.checkout(&part).unwrap();
        let err = git.blob(&c, &BlobSide::Commit { id: &id, path: "README.md" }).unwrap_err();
        assert_eq!(err.code(), "notDownloaded", "{err}");
        std::fs::write(src.join("big.bin"), vec![1u8; MAX_BLOB + 1]).unwrap();
        commit_all(&git, &src, "big");
        let c = git.checkout(&src).unwrap();
        let err = git.blob(&c, &BlobSide::Head { path: "big.bin" }).unwrap_err();
        assert_eq!(err.code(), "tooMuchOutput");
    }
}
