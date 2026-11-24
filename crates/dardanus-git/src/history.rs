//! Reads for the Git view (W4-04; docs/design/ide-layout.md §6): the status with its branch
//! header, the log for the commit graph, the refs, one commit's details and file diffs.
//! Every read runs as [`Kind::Read`] (no index refresh, a deadline) and never runs an
//! external diff or a textconv program (`--no-ext-diff --no-textconv`): those are programs
//! a configuration names.

use std::path::Path;

use crate::porcelain::{self, BranchHeader, ChangedFile, LogCommit, RefEntry, Status};
use crate::run::{Git, GitError, Kind};

/// Which refs the log walks from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LogScope {
    /// Local branches, remote-tracking branches, tags and HEAD.
    All,
    /// Local branches and HEAD.
    Local,
    /// HEAD only.
    Head,
}

/// A commit's details (the Git view's details pane).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommitDetails {
    pub id: String,
    pub parents: Vec<String>,
    pub author: String,
    pub author_email: String,
    pub author_time: i64,
    pub committer: String,
    pub committer_email: String,
    pub committer_time: i64,
    /// The whole message.
    pub message: String,
    /// The files it changed against its first parent (none for a root commit's parent).
    pub files: Vec<ChangedFile>,
    /// More files than [`MAX_FILES`] changed; the rest are left out.
    pub files_truncated: bool,
}

/// Files a commit's details list.
pub const MAX_FILES: usize = 3000;
/// The largest diff text handed back; the rest is cut (`truncated`).
pub const MAX_DIFF: usize = 4 << 20;

/// A diff as text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiffText {
    pub text: String,
    pub truncated: bool,
}

/// True for a 40- or 64-digit commit id.
pub fn is_commit_id(id: &str) -> bool {
    (id.len() == 40 || id.len() == 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A relative path git printed: no drive, no leading slash, no `..`, no control
/// characters. The only paths diffs and writes take.
pub fn plain_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4096
        && !path.starts_with(['/', '\\', '-'])
        && !path.contains(':')
        && !path.chars().any(char::is_control)
        && path.split(['/', '\\']).all(|part| part != ".." && !part.is_empty())
}

fn cut(bytes: Vec<u8>) -> DiffText {
    let truncated = bytes.len() > MAX_DIFF;
    let mut text = String::from_utf8_lossy(&bytes[..bytes.len().min(MAX_DIFF)]).into_owned();
    if truncated {
        // Drop the last, partial line.
        if let Some(at) = text.rfind('\n') {
            text.truncate(at + 1);
        }
    }
    DiffText { text, truncated }
}

const DIFF_FLAGS: &[&str] = &["--no-color", "--no-ext-diff", "--no-textconv", "-M"];

impl Git {
    /// `status --porcelain=v2 -z --branch --untracked-files=all`: the branch header and the
    /// entries, from one run.
    pub fn status_with_branch(&self, dir: &Path) -> Result<(BranchHeader, Status), GitError> {
        let out = self.read(
            dir,
            &["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--ignore-submodules=none"],
        )?;
        let status = porcelain::status_v2(&out).map_err(|d| GitError::Parse { command: "status".into(), detail: d })?;
        Ok((porcelain::branch_header(&out), status))
    }

    /// Up to `max` commits from the scope's refs, newest first in date order (parents always
    /// after their children), and whether there were more.
    pub fn log(&self, dir: &Path, scope: LogScope, max: u32) -> Result<(Vec<LogCommit>, bool), GitError> {
        let count = format!("--max-count={}", u64::from(max) + 1);
        let mut args = vec!["log", "-z", porcelain::LOG_FORMAT, "--date-order", &count];
        match scope {
            LogScope::All => args.extend(["--branches", "--remotes", "--tags", "HEAD"]),
            LogScope::Local => args.extend(["--branches", "HEAD"]),
            LogScope::Head => args.push("HEAD"),
        }
        args.push("--");
        let out = self.run(dir, &args, Kind::Read)?;
        if !out.success {
            // A repository without a commit has nothing to show.
            if out.stderr.contains("does not have any commits") || out.stderr.contains("bad revision 'HEAD'") {
                return Ok((Vec::new(), false));
            }
            return Err(crate::run::failed(&args, out));
        }
        let mut commits =
            porcelain::log(&out.stdout).map_err(|d| GitError::Parse { command: "log".into(), detail: d })?;
        let more = commits.len() > max as usize;
        commits.truncate(max as usize);
        Ok((commits, more))
    }

    /// Local branches, remote-tracking branches and tags.
    pub fn refs(&self, dir: &Path) -> Result<Vec<RefEntry>, GitError> {
        let out =
            self.read(dir, &["for-each-ref", porcelain::REF_FORMAT, "refs/heads", "refs/remotes", "refs/tags"])?;
        Ok(porcelain::refs(&out))
    }

    /// One commit's message, people, dates and files.
    pub fn commit_details(&self, dir: &Path, id: &str) -> Result<CommitDetails, GitError> {
        if !is_commit_id(id) {
            return Err(GitError::Invalid(format!("not a commit id: {id:?}")));
        }
        let out = self.read(
            dir,
            &[
                "show",
                "-s",
                "--no-color",
                "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%B",
                id,
                "--",
            ],
        )?;
        let text = String::from_utf8_lossy(&out).into_owned();
        let f: Vec<&str> = text.splitn(9, '\0').collect();
        if f.len() != 9 {
            return Err(GitError::Parse { command: "show".into(), detail: "expected nine fields".into() });
        }
        let parents: Vec<String> = f[1].split(' ').filter(|p| !p.is_empty()).map(str::to_string).collect();
        let mut args = vec!["diff-tree", "-r", "-z", "-M", "--raw", "--numstat", "--no-commit-id"];
        match parents.first() {
            Some(p) => args.extend([p.as_str(), id]),
            None => args.extend(["--root", id]),
        }
        let raw = self.read(dir, &args)?;
        let mut files =
            porcelain::changed_files(&raw).map_err(|d| GitError::Parse { command: "diff-tree".into(), detail: d })?;
        let files_truncated = files.len() > MAX_FILES;
        files.truncate(MAX_FILES);
        Ok(CommitDetails {
            id: f[0].trim().to_string(),
            parents,
            author: f[2].to_string(),
            author_email: f[3].to_string(),
            author_time: f[4].trim().parse().unwrap_or(0),
            committer: f[5].to_string(),
            committer_email: f[6].to_string(),
            committer_time: f[7].trim().parse().unwrap_or(0),
            message: f[8].trim_end().to_string(),
            files,
            files_truncated,
        })
    }

    /// The patch of one file of a commit against its first parent (`from`: a rename's old
    /// path, so the rename is shown as one).
    pub fn commit_file_diff(&self, dir: &Path, id: &str, path: &str, from: Option<&str>) -> Result<DiffText, GitError> {
        if !is_commit_id(id) || !plain_path(path) || from.is_some_and(|f| !plain_path(f)) {
            return Err(GitError::Invalid("not a commit and a file of it".into()));
        }
        let parent = self.read(dir, &["rev-parse", "--verify", "--quiet", &format!("{id}^1^{{commit}}")]).ok();
        let parent = parent.map(|p| String::from_utf8_lossy(&p).trim().to_string()).filter(|p| is_commit_id(p));
        let mut args = vec!["--literal-pathspecs", "diff-tree", "-r", "-p"];
        args.extend(DIFF_FLAGS);
        match parent.as_deref() {
            Some(p) => args.extend([p, id]),
            None => args.extend(["--root", id]),
        }
        args.push("--");
        args.extend(from);
        args.push(path);
        Ok(cut(self.read(dir, &args)?))
    }

    /// The working tree's change to a tracked file: unstaged (work tree against the index)
    /// or staged (index against HEAD).
    pub fn worktree_file_diff(
        &self,
        dir: &Path,
        path: &str,
        from: Option<&str>,
        staged: bool,
    ) -> Result<DiffText, GitError> {
        if !plain_path(path) || from.is_some_and(|f| !plain_path(f)) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        let mut args = vec!["--literal-pathspecs", "diff"];
        args.extend(DIFF_FLAGS);
        if staged {
            args.push("--cached");
        }
        args.push("--");
        args.extend(from);
        args.push(path);
        Ok(cut(self.read(dir, &args)?))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, init_repo};

    #[test]
    fn plain_paths_refuse_options_drives_and_parent_steps() {
        for ok in ["a.rs", "src/a b.rs", "dir/.hidden", "ünï/cödé.txt"] {
            assert!(plain_path(ok), "{ok}");
        }
        for bad in ["", "-x", "/abs", "C:/x", "a/../b", "..", "a//b", "a\nb", "\\\\server\\x"] {
            assert!(!plain_path(bad), "{bad:?}");
        }
        assert!(is_commit_id(&"a".repeat(40)) && !is_commit_id("abc") && !is_commit_id(&"g".repeat(40)));
    }

    #[test]
    fn the_log_reads_branches_merges_and_tags_in_date_order() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "-c", "feature"]);
        std::fs::write(repo.join("f.txt"), "f\n").unwrap();
        commit_all(&git, &repo, "feature work");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        std::fs::write(repo.join("m.txt"), "m\n").unwrap();
        commit_all(&git, &repo, "main work");
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "Merge feature", "feature"]);
        git_ok(&git, &repo, &["tag", "-a", "v1", "-m", "release"]);

        let (commits, more) = git.log(&repo, LogScope::All, 100).unwrap();
        assert!(!more);
        assert_eq!(commits.len(), 4);
        assert_eq!(commits[0].subject, "Merge feature");
        assert_eq!(commits[0].parents.len(), 2);
        assert_eq!(commits.last().unwrap().subject, "init");
        // Every parent comes after its child.
        for (i, c) in commits.iter().enumerate() {
            for p in &c.parents {
                let at = commits.iter().position(|x| &x.id == p).unwrap();
                assert!(at > i);
            }
        }
        let (two, more) = git.log(&repo, LogScope::Head, 2).unwrap();
        assert_eq!(two.len(), 2);
        assert!(more);

        let refs = git.refs(&repo).unwrap();
        let tag = refs.iter().find(|r| r.short == "v1").unwrap();
        assert_eq!(tag.commit, commits[0].id, "the annotated tag is peeled to its commit");
        let main = refs.iter().find(|r| r.short == "main").unwrap();
        assert!(main.head);
        assert!(refs.iter().any(|r| r.short == "feature" && !r.head));

        let (header, status) = git.status_with_branch(&repo).unwrap();
        assert_eq!(header.head.as_deref(), Some("main"));
        assert_eq!(header.oid.as_deref(), Some(commits[0].id.as_str()));
        assert!(status.is_clean());
    }

    #[test]
    fn an_empty_repository_has_an_empty_log() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("empty");
        std::fs::create_dir_all(&repo).unwrap();
        git_ok(&git, &repo, &["init", "-q", "-b", "main"]);
        assert_eq!(git.log(&repo, LogScope::All, 10).unwrap(), (Vec::new(), false));
        let (header, _) = git.status_with_branch(&repo).unwrap();
        assert_eq!((header.oid, header.head.as_deref()), (None, Some("main")));
    }

    #[test]
    fn details_and_diffs_of_commits_and_of_the_work_tree() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let (root, _) = git.log(&repo, LogScope::Head, 1).unwrap();
        let root = &root[0];
        let d = git.commit_details(&repo, &root.id).unwrap();
        assert!(d.parents.is_empty());
        assert_eq!(d.message, "init");
        assert_eq!(d.author, "Test");
        assert_eq!(d.files.len(), 3, "a root commit lists what it added: {:?}", d.files);
        assert!(d.files.iter().all(|f| f.status == 'A'));
        let diff = git.commit_file_diff(&repo, &root.id, "src/lib.rs", None).unwrap();
        assert!(diff.text.contains("+pub fn f() {}"), "{}", diff.text);

        std::fs::rename(repo.join("README.md"), repo.join("READ ME.md")).unwrap();
        std::fs::write(repo.join("src").join("lib.rs"), "pub fn f() {}\npub fn g() {}\n").unwrap();
        commit_all(&git, &repo, "rename and grow\n\nThe body.");
        let (head, _) = git.log(&repo, LogScope::Head, 1).unwrap();
        let d = git.commit_details(&repo, &head[0].id).unwrap();
        assert_eq!(d.message, "rename and grow\n\nThe body.");
        assert_eq!(d.parents, std::slice::from_ref(&root.id));
        let renamed = d.files.iter().find(|f| f.status == 'R').unwrap();
        assert_eq!((renamed.path.as_str(), renamed.from.as_deref()), ("READ ME.md", Some("README.md")));
        let grown = d.files.iter().find(|f| f.path == "src/lib.rs").unwrap();
        assert_eq!((grown.added, grown.removed), (Some(1), Some(0)));
        let diff = git.commit_file_diff(&repo, &head[0].id, "READ ME.md", Some("README.md")).unwrap();
        assert!(diff.text.contains("rename from README.md"), "{}", diff.text);

        // The work tree: an unstaged change, then the same change staged.
        std::fs::write(repo.join("src").join("lib.rs"), "pub fn h() {}\n").unwrap();
        let unstaged = git.worktree_file_diff(&repo, "src/lib.rs", None, false).unwrap();
        assert!(unstaged.text.contains("+pub fn h() {}"));
        assert!(git.worktree_file_diff(&repo, "src/lib.rs", None, true).unwrap().text.is_empty());
        git_ok(&git, &repo, &["add", "src/lib.rs"]);
        assert!(git.worktree_file_diff(&repo, "src/lib.rs", None, true).unwrap().text.contains("-pub fn g() {}"));
        assert!(git.worktree_file_diff(&repo, "../x", None, true).is_err());
        assert!(git.commit_details(&repo, "HEAD").is_err(), "only commit ids");
    }
}
