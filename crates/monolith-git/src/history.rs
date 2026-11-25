//! One commit, and the commits of one file (docs/design/redesign/git.md 2.6, 2.7, 6.5).

use std::path::Path;

use crate::checks::{is_commit_id, plain_path};
use crate::graph::{MAX_NAME, MAX_SUBJECT, cut};
use crate::invocation::Kind;
use crate::porcelain::{self, ChangedFile};
use crate::run::{Git, GitError, LONG_READ_TIMEOUT};

/// Files a commit lists.
pub const MAX_FILES: usize = 3_000;
/// Commits of a file per page.
pub const HISTORY_PAGE: u32 = 200;
/// The longest body handed on, in characters.
const MAX_BODY: usize = 64 << 10;

/// A parent, with its subject when it is here (a shallow clone may not have it).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParentCommit {
    pub id: String,
    pub subject: String,
}

/// A file a commit changed against its first parent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommitFile {
    pub path: String,
    /// The old path of a rename or copy.
    pub from: Option<String>,
    /// `A`, `M`, `D`, `R`, `C` or `T`.
    pub letter: char,
    /// Lines; `None` for a binary file.
    pub added: Option<u32>,
    pub removed: Option<u32>,
    /// Of a stash: the file was not tracked.
    pub untracked: bool,
    /// The entry is a submodule.
    pub submodule: bool,
}

/// A commit, whole.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommitRead {
    pub id: String,
    pub parents: Vec<ParentCommit>,
    pub subject: String,
    /// The message after its subject.
    pub body: String,
    pub author: String,
    pub email: String,
    /// Seconds since 1970.
    pub at: i64,
    pub committer: String,
    pub committer_email: String,
    pub committed_at: i64,
    /// Full ref names at the commit.
    pub refs: Vec<String>,
    pub files: Vec<CommitFile>,
    pub files_truncated: bool,
    /// HEAD contains it.
    pub in_head: bool,
}

/// One commit of a file's history.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HistoryCommit {
    pub id: String,
    pub author: String,
    pub email: String,
    pub at: i64,
    pub subject: String,
    /// The file's path in that commit.
    pub path: String,
    pub letter: char,
}

const COMMIT_FORMAT: &str = "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%D%x00%B";
const COMMIT_FIELDS: usize = 10;

/// `tag: refs/tags/v1, refs/heads/main, HEAD -> refs/heads/x`.
fn decorations(text: &str) -> Vec<String> {
    text.split(", ")
        .map(|d| d.trim())
        .map(|d| d.strip_prefix("HEAD -> ").unwrap_or(d))
        .map(|d| d.strip_prefix("tag: ").unwrap_or(d))
        .filter(|d| d.starts_with("refs/"))
        .map(str::to_string)
        .collect()
}

/// The subject (its first lines up to a blank one, joined) and the rest, each up to its limit. Some
/// programs commit Windows line ends; here lines end with a line feed.
fn split_message(message: &str) -> (String, String) {
    let mut lines = message.trim().lines();
    let subject: Vec<&str> = lines.by_ref().map(str::trim).take_while(|l| !l.is_empty()).collect();
    let body: Vec<&str> = lines.collect();
    (cut(&subject.join(" "), MAX_SUBJECT), cut(body.join("\n").trim_matches('\n').trim_end(), MAX_BODY))
}

fn files(raw: Vec<ChangedFile>, untracked: bool) -> impl Iterator<Item = CommitFile> {
    raw.into_iter().map(move |f| CommitFile {
        path: f.path,
        from: f.from,
        letter: f.status,
        added: f.added,
        removed: f.removed,
        untracked,
        submodule: f.submodule,
    })
}

impl Git {
    fn files_between(&self, dir: &Path, old: Option<&str>, new: &str) -> Result<Vec<ChangedFile>, GitError> {
        let mut args = vec![
            "diff-tree",
            "-r",
            "-z",
            "-M",
            "--raw",
            "--numstat",
            "--no-commit-id",
            "--no-ext-diff",
            "--no-textconv",
        ];
        match old {
            Some(old) => args.extend([old, new]),
            None => args.extend(["--root", new]),
        }
        let spec = self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT);
        let out = self.execute(spec)?.ok()?;
        porcelain::changed_files(&out.stdout).map_err(|detail| GitError::Parse { command: "diff-tree".into(), detail })
    }

    /// One commit: its message, people, parents, refs and files. A stash is a commit whose
    /// untracked files are in a third parent: they are listed with its own.
    pub fn commit_read(&self, dir: &Path, id: &str) -> Result<CommitRead, GitError> {
        if !is_commit_id(id) {
            return Err(GitError::Invalid(format!("not a commit id: {id:?}")));
        }
        let parents = format!("{id}^@");
        let out = self.read(
            dir,
            &[
                "log",
                "-z",
                "--no-walk=unsorted",
                "--ignore-missing",
                "--no-notes",
                "--decorate=full",
                "--decorate-refs=refs/heads/",
                "--decorate-refs=refs/remotes/",
                "--decorate-refs=refs/tags/",
                COMMIT_FORMAT,
                id,
                &parents,
                "--",
            ],
        )?;
        let fields: Vec<String> = out.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned()).collect();
        let records: Vec<&[String]> = fields.chunks(COMMIT_FIELDS).filter(|c| c.len() == COMMIT_FIELDS).collect();
        let own = records.first().filter(|r| r[0].trim() == id).ok_or_else(|| GitError::Failed {
            command: "log".into(),
            code: "0".into(),
            stderr: format!("bad object {id}"),
        })?;
        let parents: Vec<ParentCommit> = own[1]
            .split(' ')
            .filter(|p| !p.is_empty())
            .map(|p| ParentCommit {
                id: p.to_string(),
                subject: records
                    .iter()
                    .skip(1)
                    .find(|r| r[0].trim() == p)
                    .map(|r| split_message(&r[9]).0)
                    .unwrap_or_default(),
            })
            .collect();
        let known = |p: &&ParentCommit| records.iter().skip(1).any(|r| r[0].trim() == p.id);
        // A parent a shallow clone does not have: everything counts as added.
        let first = parents.first().filter(known).map(|p| p.id.clone());
        let mut list: Vec<CommitFile> = files(self.files_between(dir, first.as_deref(), id)?, false).collect();
        if let Some(third) = parents.get(2)
            && third.subject.starts_with("untracked files on ")
        {
            list.extend(files(self.files_between(dir, None, &third.id)?, true));
        }
        let files_truncated = list.len() > MAX_FILES;
        list.truncate(MAX_FILES);
        // Git has no lines of what Git LFS keeps.
        let paths: Vec<&str> = list.iter().filter(|f| !f.submodule).map(|f| f.path.as_str()).collect();
        let kept = self.kept_by_lfs(self.checkout(dir)?.as_ref(), &paths)?;
        for f in list.iter_mut().filter(|f| kept.contains(&f.path)) {
            (f.added, f.removed) = (None, None);
        }
        let (subject, body) = split_message(&own[9]);
        let time = |text: &str| text.trim().parse().unwrap_or(0);
        let in_head = self.run(dir, &["merge-base", "--is-ancestor", id, "HEAD"], Kind::Read)?.success();
        Ok(CommitRead {
            id: id.to_string(),
            parents,
            subject,
            body,
            author: cut(&own[2], MAX_NAME),
            email: cut(&own[3], MAX_NAME),
            at: time(&own[4]),
            committer: cut(&own[5], MAX_NAME),
            committer_email: cut(&own[6], MAX_NAME),
            committed_at: time(&own[7]),
            refs: decorations(&own[8]),
            files: list,
            files_truncated,
            in_head,
        })
    }

    /// The commits that changed a file, newest first, through its renames; from `rev`, else
    /// HEAD. Up to [`HISTORY_PAGE`], and whether there are more.
    pub fn file_history(
        &self,
        dir: &Path,
        path: &str,
        rev: Option<&str>,
        skip: u32,
    ) -> Result<(Vec<HistoryCommit>, bool), GitError> {
        if !plain_path(path) || rev.is_some_and(|r| !is_commit_id(r)) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        if rev.is_none() && !self.born(dir)? {
            return Ok((Vec::new(), false));
        }
        // `--follow` drops commits after `--skip` counted them: the first ones are dropped here.
        let count = format!("--max-count={}", u64::from(skip) + u64::from(HISTORY_PAGE) + 1);
        let args = [
            "--literal-pathspecs",
            "log",
            "--follow",
            "-z",
            "-M",
            "--name-status",
            "--no-decorate",
            "--no-notes",
            "--no-ext-diff",
            "--no-textconv",
            "--format=%x01%H%x00%an%x00%ae%x00%at%x00%s%x00",
            &count,
            rev.unwrap_or("HEAD"),
            "--",
            path,
        ];
        let out = self.execute(self.read_spec(dir, &args).long())?.ok()?;
        let mut commits: Vec<HistoryCommit> =
            parse_history(&out.stdout, path).into_iter().skip(skip as usize).collect();
        let more = commits.len() > HISTORY_PAGE as usize;
        commits.truncate(HISTORY_PAGE as usize);
        Ok((commits, more))
    }
}

/// `\x01 id, name, e-mail, time, subject`, then the file: a letter and one path, or two for a
/// rename. Read field by field, so no name and no subject can pass for a commit.
fn parse_history(bytes: &[u8], asked: &str) -> Vec<HistoryCommit> {
    let text = String::from_utf8_lossy(bytes);
    let mut fields = text.split('\0').map(|f| f.trim_start_matches('\n')).peekable();
    let mut out = Vec::new();
    while let Some(field) = fields.next() {
        let Some(id) = field.strip_prefix('\u{1}').filter(|id| is_commit_id(id)) else { continue };
        let mut next = || fields.next().unwrap_or_default().to_string();
        let (author, email, at, subject) = (next(), next(), next(), next());
        let (mut letter, mut path) = ('M', None);
        // A merge lists no file.
        while let Some(status) = fields.next_if(|f| !f.starts_with('\u{1}')) {
            let Some(first) = status.chars().next() else { continue };
            letter = first;
            if matches!(first, 'R' | 'C') {
                fields.next();
            }
            path = fields.next().map(str::to_string);
        }
        let at = at.trim().parse().unwrap_or(0);
        let path = path.unwrap_or_else(|| asked.to_string());
        let (author, email) = (cut(&author, MAX_NAME), cut(&email, MAX_NAME));
        out.push(HistoryCommit {
            id: id.to_string(),
            author,
            email,
            at,
            subject: cut(&subject, MAX_SUBJECT),
            path,
            letter,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, git_try, head, init_repo, snapshot};

    #[test]
    fn a_commit_has_its_message_people_parents_refs_and_files() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let root = head(&git, &repo);
        let d = git.commit_read(&repo, &root).unwrap();
        assert!(d.parents.is_empty() && d.in_head);
        assert_eq!((d.subject.as_str(), d.body.as_str()), ("init", ""));
        assert_eq!(d.files.len(), 3, "a root commit lists what it added: {:?}", d.files);
        assert!(d.files.iter().all(|f| f.letter == 'A' && !f.untracked));

        std::fs::rename(repo.join("README.md"), repo.join("READ ME.md")).unwrap();
        std::fs::write(repo.join("src").join("lib.rs"), "pub fn f() {}\npub fn g() {}\n").unwrap();
        std::fs::write(repo.join("pic.bin"), [0u8, 1]).unwrap();
        git_ok(&git, &repo, &["add", "-A"]);
        git_ok(
            &git,
            &repo,
            &["commit", "-q", "--author=Ann <ann@x.invalid>", "-m", "rename\nand grow\n\nThe body.\n\nMore."],
        );
        let id = head(&git, &repo);
        for args in [
            &["tag", "-a", "v1", "-m", "release"][..],
            &["update-ref", "refs/remotes/origin/main", &id],
            &["update-ref", "refs/notes/commits", &root],
        ] {
            git_ok(&git, &repo, args);
        }
        let before = snapshot(&repo.join(".git"));
        let d = git.commit_read(&repo, &id).unwrap();
        assert_eq!((d.subject.as_str(), d.body.as_str()), ("rename and grow", "The body.\n\nMore."));
        assert_eq!((d.author.as_str(), d.email.as_str(), d.committer.as_str()), ("Ann", "ann@x.invalid", "Test"));
        assert_eq!(d.parents, [ParentCommit { id: root.clone(), subject: "init".into() }]);
        let mut refs = d.refs.clone();
        refs.sort();
        assert_eq!(refs, ["refs/heads/main", "refs/remotes/origin/main", "refs/tags/v1"]);
        let renamed = d.files.iter().find(|f| f.letter == 'R').unwrap();
        assert_eq!((renamed.path.as_str(), renamed.from.as_deref()), ("READ ME.md", Some("README.md")));
        let grown = d.files.iter().find(|f| f.path == "src/lib.rs").unwrap();
        assert_eq!((grown.added, grown.removed), (Some(1), Some(0)));
        assert_eq!(d.files.iter().find(|f| f.path == "pic.bin").unwrap().added, None);
        assert!(!d.files_truncated && d.at > 0);
        assert_eq!(snapshot(&repo.join(".git")), before);
        // A name is not an id; an id that is not here is gone.
        assert!(git.commit_read(&repo, "HEAD").is_err());
        assert_eq!(git.commit_read(&repo, &"1".repeat(40)).unwrap_err().code(), "gone");
    }

    #[test]
    fn a_merge_names_both_parents_and_is_compared_with_the_first() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        std::fs::write(repo.join("s.txt"), "s\n").unwrap();
        commit_all(&git, &repo, "side work");
        let side = head(&git, &repo);
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        std::fs::write(repo.join("m.txt"), "m\n").unwrap();
        commit_all(&git, &repo, "main work");
        assert!(!git.commit_read(&repo, &side).unwrap().in_head);
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
        let d = git.commit_read(&repo, &head(&git, &repo)).unwrap();
        assert_eq!(d.parents.iter().map(|p| p.subject.as_str()).collect::<Vec<_>>(), ["main work", "side work"]);
        assert_eq!(d.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["s.txt"]);
    }

    #[test]
    fn a_stash_lists_its_tracked_and_untracked_files() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("README.md"), "# test\nmore\n").unwrap();
        std::fs::write(repo.join("new.txt"), "a\nb\n").unwrap();
        git_ok(&git, &repo, &["stash", "push", "-q", "-u", "-m", "half done"]);
        let oid = git_ok(&git, &repo, &["rev-parse", "stash@{0}"]);
        let d = git.commit_read(&repo, &oid).unwrap();
        let got: Vec<(&str, char, bool)> = d.files.iter().map(|f| (f.path.as_str(), f.letter, f.untracked)).collect();
        assert_eq!(got, [("README.md", 'M', false), ("new.txt", 'A', true)]);
        assert_eq!(d.subject, "On main: half done");
    }

    #[test]
    fn a_files_history_follows_its_renames_in_pages() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("one.txt"), "a\nb\nc\n").unwrap();
        commit_all(&git, &repo, "first");
        git_ok(&git, &repo, &["mv", "one.txt", "two file.txt"]);
        commit_all(&git, &repo, "renamed");
        std::fs::write(repo.join("two file.txt"), "a\nB\nc\n").unwrap();
        commit_all(&git, &repo, "third");
        let (list, more) = git.file_history(&repo, "two file.txt", None, 0).unwrap();
        let got: Vec<(&str, char, &str)> =
            list.iter().map(|c| (c.subject.as_str(), c.letter, c.path.as_str())).collect();
        assert_eq!(got, [("third", 'M', "two file.txt"), ("renamed", 'R', "two file.txt"), ("first", 'A', "one.txt")]);
        assert!(!more && list.iter().all(|c| c.at > 0 && c.email == "test@example.invalid"));
        let (rest, _) = git.file_history(&repo, "two file.txt", None, 2).unwrap();
        assert_eq!(rest.len(), 1);
        let (from, _) = git.file_history(&repo, "two file.txt", Some(&list[1].id), 0).unwrap();
        assert_eq!(from.len(), 2);
        assert!(git.file_history(&repo, "nope.txt", None, 0).unwrap().0.is_empty());
        assert!(git.file_history(&repo, "../x", None, 0).is_err());
        // A name that looks like a pattern is a name.
        assert!(git.file_history(&repo, "*.txt", None, 0).unwrap().0.is_empty());
        let fresh = tmp.path().join("fresh");
        std::fs::create_dir_all(&fresh).unwrap();
        git_ok(&git, &fresh, &["init", "-q"]);
        assert!(git.file_history(&fresh, "x", None, 0).unwrap().0.is_empty());
        assert!(git_try(&git, &repo, &["status"]));
    }

    #[test]
    fn no_name_and_no_subject_passes_for_a_commit() {
        let (id, other) = ("a".repeat(40), "b".repeat(40));
        let first = format!("\u{1}{id}\0\u{1}{other}\0me@x\x007\0\u{1}{other}\0\0R100\0\u{1}{other}\0new.txt\0");
        let merge = format!("\u{1}{id}\0A\0a@x\x001\0merge\0\0");
        let last = format!("\u{1}{other}\0An\0a@x\x006\0second\0\0\nM\0new.txt\0");
        let list = parse_history(format!("{first}{merge}{last}").as_bytes(), "asked.txt");
        let got: Vec<(&str, char, &str, &str, i64)> = list
            .iter()
            .map(|c| (c.id.as_str(), c.letter, c.path.as_str(), c.subject.trim_start_matches('\u{1}'), c.at))
            .collect();
        let want = [
            (id.as_str(), 'R', "new.txt", other.as_str(), 7),
            (id.as_str(), 'M', "asked.txt", "merge", 1),
            (other.as_str(), 'M', "new.txt", "second", 6),
        ];
        assert_eq!(got, want);
    }

    #[test]
    fn messages_split_as_git_does() {
        assert_eq!(split_message("a\nb\n\nc\n\nd\n"), ("a b".into(), "c\n\nd".into()));
        assert_eq!(split_message("\n\nonly\n"), ("only".into(), String::new()));
        assert_eq!(split_message("a\r\n\r\n b\r\nc\r\n"), ("a".into(), " b\nc".into()));
        assert_eq!(split_message("a\n \t\nb\n\n\nc"), ("a".into(), "b\n\n\nc".into()));
        assert_eq!(split_message(""), (String::new(), String::new()));
        assert_eq!(decorations("HEAD -> refs/heads/x, tag: refs/tags/v1, HEAD"), ["refs/heads/x", "refs/tags/v1"]);
        assert!(decorations("").is_empty());
    }
}
