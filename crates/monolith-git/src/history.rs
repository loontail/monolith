//! One commit, and the commits of one file.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::checks::{is_commit_id, tree_path};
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

/// Somebody a commit's message names as one of its authors.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoAuthor {
    pub name: String,
    /// Empty where the trailer names none.
    pub email: String,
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
    /// What its `Co-authored-by` trailers name, as git reads trailers: each once, the author not.
    pub co_authors: Vec<CoAuthor>,
    /// Seconds since 1970.
    pub at: i64,
    pub committer: String,
    pub committer_email: String,
    pub committed_at: i64,
    /// Full ref names at the commit.
    pub refs: Vec<String>,
    pub files: Vec<CommitFile>,
    pub files_truncated: bool,
    /// Of a merge: the commits it brought in, that its other parents reach and its first does not;
    /// `None` for a commit of one parent, or where that could not be counted (a parent not here).
    pub brought_in: Option<u32>,
    /// HEAD contains it.
    pub in_head: bool,
}

/// One commit of a file's history.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HistoryCommit {
    pub id: String,
    /// The commits of the history it comes after: its parents, past those that did not change the
    /// file. A graph of the file's commits is drawn with them.
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    /// Author time: when it was written.
    pub at: i64,
    /// Commit time: when it entered the history, the time the order goes by.
    pub committed: i64,
    pub subject: String,
    /// The file's path in that commit.
    pub path: String,
    /// The path it had before, where that commit renamed or copied it.
    pub from: Option<String>,
    pub letter: char,
}

/// The names of a file's past that its history reads at most.
const MAX_NAMES: usize = 64;

/// Git's own reading of the trailers (the key in any case), one a `\x01` apart.
const COMMIT_FORMAT: &str = "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%D%x00\
                             %(trailers:key=Co-authored-by,valueonly,separator=%x01)%x00%B";
const COMMIT_FIELDS: usize = 11;
/// The message's field.
const MESSAGE: usize = 10;
/// Co-authors a commit lists at most.
const MAX_CO_AUTHORS: usize = 20;

/// `Name <email>` values, each once (by e-mail, else by name), without the author's.
fn co_authors(values: &str, author_email: &str) -> Vec<CoAuthor> {
    let mut out: Vec<CoAuthor> = Vec::new();
    for value in values.split('\u{1}').map(str::trim).filter(|v| !v.is_empty()) {
        let (name, email) = match value.strip_suffix('>').and_then(|v| v.rsplit_once('<')) {
            Some((name, email)) => (name.trim(), email.trim()),
            None => (value, ""),
        };
        let name = if name.is_empty() { email } else { name };
        let same = |c: &CoAuthor| {
            if email.is_empty() { c.email.is_empty() && c.name == name } else { c.email.eq_ignore_ascii_case(email) }
        };
        if name.is_empty() || (!email.is_empty() && email.eq_ignore_ascii_case(author_email)) || out.iter().any(same) {
            continue;
        }
        out.push(CoAuthor { name: cut(name, MAX_NAME), email: cut(email, MAX_NAME) });
        if out.len() == MAX_CO_AUTHORS {
            break;
        }
    }
    out
}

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
                    .map(|r| split_message(&r[MESSAGE]).0)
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
        let (list, files_truncated) = self.listed(dir, list)?;
        let brought_in = match parents.split_first() {
            Some((first, others)) if !others.is_empty() && known(&first) && others.iter().all(|p| known(&p)) => {
                self.brought_in(dir, &first.id, others).ok()
            }
            _ => None,
        };
        let (subject, body) = split_message(&own[MESSAGE]);
        let time = |text: &str| text.trim().parse().unwrap_or(0);
        let in_head = self.run(dir, &["merge-base", "--is-ancestor", id, "HEAD"], Kind::Read)?.success();
        Ok(CommitRead {
            id: id.to_string(),
            parents,
            subject,
            body,
            author: cut(&own[2], MAX_NAME),
            email: cut(&own[3], MAX_NAME),
            co_authors: co_authors(&own[9], &own[3]),
            at: time(&own[4]),
            committer: cut(&own[5], MAX_NAME),
            committer_email: cut(&own[6], MAX_NAME),
            committed_at: time(&own[7]),
            refs: decorations(&own[8]),
            files: list,
            files_truncated,
            brought_in,
            in_head,
        })
    }

    /// How many commits a merge brought in: those its other parents reach and its first does not.
    fn brought_in(&self, dir: &Path, first: &str, others: &[ParentCommit]) -> Result<u32, GitError> {
        let not = format!("^{first}");
        let mut args = vec!["rev-list", "--count", not.as_str()];
        args.extend(others.iter().map(|p| p.id.as_str()));
        args.push("--");
        let out = self.read(dir, &args)?;
        let text = String::from_utf8_lossy(&out);
        text.trim().parse().map_err(|_| GitError::Parse { command: "rev-list".into(), detail: text.trim().to_string() })
    }

    /// The files a run of commits changed together: `newest` against the first parent of
    /// `oldest`, as [`crate::diff::Source::Range`] shows each of them (all added where `oldest`
    /// has no parent here). Whether the list was cut.
    pub fn range_read(&self, dir: &Path, oldest: &str, newest: &str) -> Result<(Vec<CommitFile>, bool), GitError> {
        if !is_commit_id(oldest) || !is_commit_id(newest) {
            return Err(GitError::Invalid("not commit ids".into()));
        }
        let base = self.base_of(dir, oldest)?;
        let list = files(self.files_between(dir, Some(&base), newest)?, false).collect();
        self.listed(dir, list)
    }

    /// A commit's files as they are handed on: [`MAX_FILES`] of them, and whether there were more.
    fn listed(&self, dir: &Path, mut list: Vec<CommitFile>) -> Result<(Vec<CommitFile>, bool), GitError> {
        let truncated = list.len() > MAX_FILES;
        list.truncate(MAX_FILES);
        // Git has no lines of what Git LFS keeps.
        let paths: Vec<&str> = list.iter().filter(|f| !f.submodule).map(|f| f.path.as_str()).collect();
        let kept = self.kept_by_lfs(self.checkout(dir)?.as_ref(), &paths)?;
        for f in list.iter_mut().filter(|f| kept.contains(&f.path)) {
            (f.added, f.removed) = (None, None);
        }
        Ok((list, truncated))
    }

    /// The commits that changed a file, newest first, through its renames, with the commits of
    /// the history each comes after (git's history of the file's paths, its parents rewritten);
    /// from `rev`, else HEAD. Up to [`HISTORY_PAGE`], and whether there are more. Only git's objects
    /// are read, so a name no folder here could hold has its history too ([`tree_path`]).
    pub fn file_history(
        &self,
        dir: &Path,
        path: &str,
        rev: Option<&str>,
        skip: u32,
    ) -> Result<(Vec<HistoryCommit>, bool), GitError> {
        if !tree_path(path) || rev.is_some_and(|r| !is_commit_id(r)) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        if rev.is_none() && !self.born(dir)? {
            return Ok((Vec::new(), false));
        }
        let start = rev.unwrap_or("HEAD");
        // Read from the start each time, as many commits as the page needs; more only where some
        // of them were another file's under one of its names.
        let want = u64::from(skip) + u64::from(HISTORY_PAGE) + 1;
        let mut count = want;
        loop {
            let renames = self.file_renames(dir, path, start, count)?;
            let logged = self.file_log(dir, path, &renames, start, count)?;
            let whole = (logged.len() as u64) < count;
            let commits = follow(logged, path, &renames);
            if whole || commits.len() as u64 >= want {
                let mut commits: Vec<HistoryCommit> = commits.into_iter().skip(skip as usize).collect();
                let more = commits.len() > HISTORY_PAGE as usize;
                commits.truncate(HISTORY_PAGE as usize);
                return Ok((commits, more));
            }
            count = count.saturating_mul(2);
        }
    }

    /// The renames of a file's past, newest first, as `--follow` finds them in its first `count`
    /// commits; up to one fewer than [`MAX_NAMES`].
    fn file_renames(&self, dir: &Path, path: &str, start: &str, count: u64) -> Result<Vec<Rename>, GitError> {
        let count = format!("--max-count={count}");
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
            "--format=%x01%H",
            &count,
            start,
            "--",
            path,
        ];
        let out = self.execute(self.read_spec(dir, &args).long())?.ok()?;
        let mut renames = Vec::new();
        for (id, files) in id_files(&out.stdout) {
            for (letter, to, from) in files {
                if let Some(from) = from.filter(|f| letter == 'R' && tree_path(f)) {
                    renames.push(Rename { id: id.clone(), from, to });
                }
            }
        }
        renames.truncate(MAX_NAMES - 1);
        Ok(renames)
    }

    /// The first `count` commits of git's history of the file's paths, each before its parents,
    /// which are rewritten past the commits that changed none. Git's simplification passes over a
    /// merge that took one side's version of them, and follows that side only, so neither a branch
    /// that never touched the file nor what came before the file is in it; a merge it keeps (it
    /// differs from each parent there) is compared with its first parent, so it says what it
    /// brought to the file.
    fn file_log(
        &self,
        dir: &Path,
        path: &str,
        renames: &[Rename],
        start: &str,
        count: u64,
    ) -> Result<Vec<Logged>, GitError> {
        let count = format!("--max-count={count}");
        let mut paths = vec![path];
        for rename in renames {
            if !paths.contains(&rename.from.as_str()) {
                paths.push(&rename.from);
            }
        }
        // No `--diff-merges`: with it git 2.51 walks every merge of the range, each with an empty
        // list. `--root`: a first commit lists what it added, whatever `log.showRoot` says.
        let mut args = vec![
            "--literal-pathspecs",
            "log",
            "--parents",
            "--date-order",
            "--root",
            "-z",
            "-M",
            "--name-status",
            "--no-decorate",
            "--no-notes",
            "--no-ext-diff",
            "--no-textconv",
            "--format=%x01%H%x00%P%x00%an%x00%ae%x00%at%x00%ct%x00%s%x00",
            &count,
            start,
            "--",
        ];
        args.extend(&paths);
        let out = self.execute(self.read_spec(dir, &args).long())?.ok()?;
        let mut logged = parse_log(&out.stdout);
        // Git lists no files of a merge.
        let bare: Vec<&str> = logged.iter().filter(|c| c.files.is_empty()).map(|c| c.id.as_str()).collect();
        if !bare.is_empty() {
            let mut lists = self.first_parent_files(dir, &paths, &bare)?;
            for c in logged.iter_mut().filter(|c| c.files.is_empty()) {
                c.files = lists.remove(&c.id).unwrap_or_default();
            }
        }
        Ok(logged)
    }

    /// What each of `ids` changed of `paths` against its first parent.
    fn first_parent_files(
        &self,
        dir: &Path,
        paths: &[&str],
        ids: &[&str],
    ) -> Result<HashMap<String, Vec<Entry>>, GitError> {
        let mut args = vec![
            "--literal-pathspecs",
            "log",
            "--no-walk=unsorted",
            "--stdin",
            "--diff-merges=first-parent",
            "-z",
            "-M",
            "--name-status",
            "--no-decorate",
            "--no-notes",
            "--no-ext-diff",
            "--no-textconv",
            "--format=%x01%H",
            "--",
        ];
        args.extend(paths);
        let stdin = ids.iter().flat_map(|id| [id.as_bytes(), b"\n"]).flatten().copied().collect();
        let out = self.execute(self.read_spec(dir, &args).long().stdin(stdin))?.ok()?;
        Ok(id_files(&out.stdout).into_iter().collect())
    }
}

/// `\x01 id`, then its files, for each commit.
fn id_files(bytes: &[u8]) -> Vec<(String, Vec<Entry>)> {
    let text = String::from_utf8_lossy(bytes);
    let mut fields = text.split('\0').map(|f| f.trim_start_matches('\n')).peekable();
    let mut out = Vec::new();
    while let Some(field) = fields.next() {
        let Some(id) = field.strip_prefix('\u{1}').filter(|id| is_commit_id(id)) else { continue };
        let mut files = Vec::new();
        status_entries(&mut fields, &mut files);
        out.push((id.to_string(), files));
    }
    out
}

/// A rename of a file's past: the commit, and the file's path before and after it.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Rename {
    id: String,
    from: String,
    to: String,
}

/// A file of a commit: its letter, path, and the path before a rename or a copy.
type Entry = (char, String, Option<String>);

/// A commit of the log of a file's paths, before it is known to be the file's.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Logged {
    id: String,
    parents: Vec<String>,
    author: String,
    email: String,
    at: i64,
    committed: i64,
    subject: String,
    files: Vec<Entry>,
}

/// The commits of `logged` (each before its parents) that changed the file. Each of its names is
/// its own in the commits after the rename that gave it that name, where `renames` has that one,
/// and not in those after the rename that took it away: a path a rename freed and that was made
/// again is another file, and so is one that had the name before. The others are dropped, their
/// children taking their parents.
fn follow(logged: Vec<Logged>, path: &str, renames: &[Rename]) -> Vec<HistoryCommit> {
    // `names[i]` came with `renames[i]` and went with `renames[i - 1]`.
    let names: Vec<&str> = std::iter::once(path).chain(renames.iter().map(|r| r.from.as_str())).collect();
    let listed: HashSet<&str> = logged.iter().map(|c| c.id.as_str()).collect();
    let bit = |i: usize| 1u64 << i;
    // The renames that were read; one that was not is older than all that was.
    let read = (0..renames.len()).filter(|&i| listed.contains(renames[i].id.as_str())).fold(0, |a, i| a | bit(i));
    let owns = |after: u64, i: usize| {
        let came = i >= renames.len() || read & bit(i) == 0 || after & bit(i) != 0;
        came && !(i > 0 && after & bit(i - 1) != 0)
    };
    // The renames each commit is or comes after, oldest first so that its parents' are known; and
    // the parents a dropped one leaves its children.
    let mut after: HashMap<String, u64> = HashMap::new();
    let mut gone: HashMap<String, Vec<String>> = HashMap::new();
    let mut out = Vec::new();
    for c in logged.into_iter().rev() {
        let mut mine = c.parents.iter().filter_map(|p| after.get(p)).fold(0, |a, b| a | b);
        for (i, rename) in renames.iter().enumerate() {
            if rename.id == c.id {
                mine |= bit(i);
            }
        }
        after.insert(c.id.clone(), mine);
        let mut parents: Vec<String> = Vec::new();
        for p in c.parents.iter().flat_map(|p| gone.get(p).cloned().unwrap_or_else(|| vec![p.clone()])) {
            if !parents.contains(&p) {
                parents.push(p);
            }
        }
        let rank = |p: &str| (0..names.len()).find(|&i| names[i] == p && owns(mine, i));
        let file = c.files.iter().filter_map(|f| rank(&f.1).map(|i| (i, f))).min_by_key(|(i, _)| *i);
        // One that changed none of the file's names (or nothing that was told) is passed over:
        // its diff would be empty.
        let Some((_, (letter, path, from))) = file else {
            gone.insert(c.id, parents);
            continue;
        };
        let (letter, path, from) = (*letter, path.clone(), from.clone());
        out.push(HistoryCommit {
            id: c.id,
            parents,
            author: c.author,
            email: c.email,
            at: c.at,
            committed: c.committed,
            subject: c.subject,
            path,
            from,
            letter,
        });
    }
    out.reverse();
    out
}

/// Reads entries up to the next commit's `\x01`.
fn status_entries<'a>(fields: &mut std::iter::Peekable<impl Iterator<Item = &'a str>>, out: &mut Vec<Entry>) {
    while let Some(status) = fields.next_if(|f| !f.starts_with('\u{1}')) {
        let Some(letter) = status.chars().next() else { continue };
        let from = matches!(letter, 'R' | 'C').then(|| fields.next().unwrap_or_default().to_string());
        let Some(path) = fields.next() else { break };
        out.push((letter, path.to_string(), from));
    }
}

/// `\x01 id, parents, name, e-mail, author time, commit time, subject`, then its files. Read field by field, so no
/// name and no subject can pass for a commit.
fn parse_log(bytes: &[u8]) -> Vec<Logged> {
    let text = String::from_utf8_lossy(bytes);
    let mut fields = text.split('\0').map(|f| f.trim_start_matches('\n')).peekable();
    let mut out = Vec::new();
    while let Some(field) = fields.next() {
        let Some(id) = field.strip_prefix('\u{1}').filter(|id| is_commit_id(id)) else { continue };
        let mut next = || fields.next().unwrap_or_default().to_string();
        let (parents, author, email, at, committed, subject) = (next(), next(), next(), next(), next(), next());
        let mut files = Vec::new();
        status_entries(&mut fields, &mut files);
        out.push(Logged {
            id: id.to_string(),
            parents: parents.split(' ').filter(|p| is_commit_id(p)).map(str::to_string).collect(),
            author: cut(&author, MAX_NAME),
            email: cut(&email, MAX_NAME),
            at: at.trim().parse().unwrap_or(0),
            committed: committed.trim().parse().unwrap_or(0),
            subject: cut(&subject, MAX_SUBJECT),
            files,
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
        let tmp = crate::testing::tempdir();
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
    fn co_authors_are_the_trailers_git_reads() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        assert!(git.commit_read(&repo, &head(&git, &repo)).unwrap().co_authors.is_empty());
        let message = "Pair on it\n\nCo-authored-by: not a trailer <in@the.body>\n\nMore words.\n\n\
                       co-authored-by: Ann Bee <ann@x.invalid>\nCO-AUTHORED-BY: Cy <CY@x.invalid>\n\
                       Signed-off-by: Dee <dee@x.invalid>\nCo-authored-by: Cy again <cy@x.invalid>\n\
                       Co-authored-by: Test <test@example.invalid>\nCo-authored-by: Just a name\n";
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "-m", message]);
        let d = git.commit_read(&repo, &head(&git, &repo)).unwrap();
        let got: Vec<(&str, &str)> = d.co_authors.iter().map(|c| (c.name.as_str(), c.email.as_str())).collect();
        assert_eq!(got, [("Ann Bee", "ann@x.invalid"), ("Cy", "CY@x.invalid"), ("Just a name", "")]);
        // The message shows them still.
        assert!(d.body.ends_with("Co-authored-by: Just a name"), "{}", d.body);
        assert_eq!(co_authors("<only@mail>\u{1} \u{1}Bo <bo@x>", "a@x").len(), 2);
    }

    #[test]
    fn a_merge_names_both_parents_and_is_compared_with_the_first() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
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
        // It brought in the side's one commit; a commit of one parent brought in nothing.
        assert_eq!(d.brought_in, Some(1));
        assert_eq!(git.commit_read(&repo, &side).unwrap().brought_in, None);
    }

    #[test]
    fn a_merge_counts_what_it_brought_in_past_what_was_merged_before() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["branch", "side"]);
        let merged = |commits: std::ops::RangeInclusive<u32>| {
            git_ok(&git, &repo, &["switch", "-q", "side"]);
            for n in commits {
                std::fs::write(repo.join("s.txt"), n.to_string()).unwrap();
                commit_all(&git, &repo, &format!("side {n}"));
            }
            git_ok(&git, &repo, &["switch", "-q", "main"]);
            git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "Merge branch 'side': more", "side"]);
            git.commit_read(&repo, &head(&git, &repo)).unwrap().brought_in
        };
        assert_eq!(merged(1..=3), Some(3));
        // Merged again: only what came since.
        assert_eq!(merged(4..=5), Some(2));
    }

    #[test]
    fn a_stash_lists_its_tracked_and_untracked_files() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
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
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("one.txt"), "a\nb\nc\n").unwrap();
        commit_all(&git, &repo, "first");
        git_ok(&git, &repo, &["mv", "one.txt", "two file.txt"]);
        commit_all(&git, &repo, "renamed");
        std::fs::write(repo.join("two file.txt"), "a\nB\nc\n").unwrap();
        commit_all(&git, &repo, "third");
        let (list, more) = git.file_history(&repo, "two file.txt", None, 0).unwrap();
        let got: Vec<(&str, char, &str, Option<&str>)> =
            list.iter().map(|c| (c.subject.as_str(), c.letter, c.path.as_str(), c.from.as_deref())).collect();
        assert_eq!(
            got,
            [
                ("third", 'M', "two file.txt", None),
                ("renamed", 'R', "two file.txt", Some("one.txt")),
                ("first", 'A', "one.txt", None)
            ]
        );
        assert!(!more && list.iter().all(|c| c.at > 0 && c.email == "test@example.invalid"));
        // Each comes after the one under it; the first one after none (`init` did not have it).
        assert_eq!(list[0].parents, [list[1].id.clone()]);
        assert_eq!(list[1].parents, [list[2].id.clone()]);
        assert!(list[2].parents.is_empty());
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
    fn a_files_history_leaves_out_its_old_path_made_again_and_its_name_before() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("b.txt"), "an older b\n").unwrap();
        commit_all(&git, &repo, "older b");
        git_ok(&git, &repo, &["rm", "-q", "b.txt"]);
        commit_all(&git, &repo, "older b gone");
        std::fs::write(repo.join("a.txt"), "a\nb\nc\n").unwrap();
        commit_all(&git, &repo, "add a");
        git_ok(&git, &repo, &["mv", "a.txt", "b.txt"]);
        commit_all(&git, &repo, "rename a to b");
        std::fs::write(repo.join("a.txt"), "x\ny\n").unwrap();
        commit_all(&git, &repo, "new a.txt (unrelated)");
        std::fs::write(repo.join("a.txt"), "x\ny\nz\n").unwrap();
        commit_all(&git, &repo, "edit unrelated a.txt");
        std::fs::write(repo.join("b.txt"), "a\nb\nC\n").unwrap();
        commit_all(&git, &repo, "edit b");
        let (list, more) = git.file_history(&repo, "b.txt", None, 0).unwrap();
        let got: Vec<(&str, char, &str)> =
            list.iter().map(|c| (c.subject.as_str(), c.letter, c.path.as_str())).collect();
        assert_eq!(got, [("edit b", 'M', "b.txt"), ("rename a to b", 'R', "b.txt"), ("add a", 'A', "a.txt")]);
        assert!(!more);
        assert_eq!(list[0].parents, [list[1].id.clone()]);
        assert_eq!(list[1].parents, [list[2].id.clone()]);
        assert!(list[2].parents.is_empty());
        // The new a.txt has its own history, then that of the path before it, as git has it.
        let (other, _) = git.file_history(&repo, "a.txt", None, 0).unwrap();
        let subjects: Vec<&str> = other.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects, ["edit unrelated a.txt", "new a.txt (unrelated)", "rename a to b", "add a"]);
    }

    #[test]
    fn a_files_history_keeps_what_a_branch_did_to_its_old_name() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("a.txt"), "a\nb\nc\nd\ne\n").unwrap();
        commit_all(&git, &repo, "add a");
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        std::fs::write(repo.join("a.txt"), "a\nb\nc\nd\nE\n").unwrap();
        commit_all(&git, &repo, "side edits a");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        git_ok(&git, &repo, &["mv", "a.txt", "b.txt"]);
        commit_all(&git, &repo, "rename a to b");
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
        let (list, _) = git.file_history(&repo, "b.txt", None, 0).unwrap();
        let by = |subject: &str| list.iter().find(|c| c.subject == subject).unwrap();
        assert_eq!(list.len(), 4, "{list:?}");
        assert_eq!(list[0].subject, "Merge side");
        assert_eq!(by("Merge side").parents, [by("rename a to b").id.clone(), by("side edits a").id.clone()]);
        assert_eq!(
            (by("side edits a").path.as_str(), by("side edits a").parents.clone()),
            ("a.txt", vec![by("add a").id.clone()])
        );
        assert_eq!(by("rename a to b").parents, [by("add a").id.clone()]);
    }

    #[test]
    fn a_files_history_is_a_graph_through_merges_and_renames() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("one.txt"), "a\nb\nc\n").unwrap();
        commit_all(&git, &repo, "first");
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        std::fs::write(repo.join("s.txt"), "s\n").unwrap();
        commit_all(&git, &repo, "side elsewhere");
        std::fs::write(repo.join("one.txt"), "a\nb\nC\n").unwrap();
        commit_all(&git, &repo, "side edits");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        std::fs::write(repo.join("m.txt"), "m\n").unwrap();
        commit_all(&git, &repo, "main elsewhere");
        std::fs::write(repo.join("one.txt"), "A\nb\nc\n").unwrap();
        commit_all(&git, &repo, "main edits");
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
        git_ok(&git, &repo, &["mv", "one.txt", "two.txt"]);
        commit_all(&git, &repo, "renamed");
        let before = snapshot(&repo.join(".git"));
        let (list, _) = git.file_history(&repo, "two.txt", None, 0).unwrap();
        let by = |subject: &str| list.iter().find(|c| c.subject == subject).unwrap();
        let subjects: Vec<&str> = list.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects.len(), 5, "{subjects:?}");
        assert_eq!((subjects[0], subjects[1], subjects[4]), ("renamed", "Merge side", "first"));
        // Made in the same second, the two lines' commits come in either order.
        let mut edits = [subjects[2], subjects[3]];
        edits.sort_unstable();
        assert_eq!(edits, ["main edits", "side edits"]);
        // The merge takes both lines in, each of which goes on to the first commit; the commits
        // that did not change the file are passed over.
        assert_eq!(by("renamed").parents, [by("Merge side").id.clone()]);
        assert_eq!(by("Merge side").parents, [by("main edits").id.clone(), by("side edits").id.clone()]);
        assert_eq!(by("main edits").parents, [by("first").id.clone()]);
        assert_eq!(by("side edits").parents, [by("first").id.clone()]);
        // The merge brought the side's change to the file as it was named then.
        assert_eq!((by("Merge side").letter, by("Merge side").path.as_str()), ('M', "one.txt"));
        assert_eq!(snapshot(&repo.join(".git")), before);
    }

    #[test]
    fn a_files_history_passes_over_merges_that_did_not_change_it_and_what_came_before_it() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let write = |name: &str, text: &str| std::fs::write(repo.join(name), text).unwrap();
        let merge = |branch: &str| {
            git_ok(&git, &repo, &["switch", "-q", "main"]);
            git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", &format!("Merge {branch}"), branch]);
        };
        // Before the file: a branch and its merge.
        git_ok(&git, &repo, &["switch", "-q", "-c", "early"]);
        write("e.txt", "e\n");
        commit_all(&git, &repo, "early work");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        write("m0.txt", "m\n");
        commit_all(&git, &repo, "main before");
        merge("early");
        write("f.txt", "a\nb\nc\n");
        commit_all(&git, &repo, "add f");
        // A branch that never touched it.
        git_ok(&git, &repo, &["switch", "-q", "-c", "other"]);
        write("o.txt", "o\n");
        commit_all(&git, &repo, "other work");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        write("f.txt", "a\nB\nc\n");
        commit_all(&git, &repo, "edit f");
        merge("other");
        // A branch that changed it while the main line did not: its merge took that version.
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        write("f.txt", "a\nB\nC\n");
        commit_all(&git, &repo, "side edits f");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        write("m1.txt", "m\n");
        commit_all(&git, &repo, "main elsewhere");
        merge("side");
        // A rename, then one more branch that never touched it.
        git_ok(&git, &repo, &["mv", "f.txt", "g.txt"]);
        commit_all(&git, &repo, "rename f to g");
        git_ok(&git, &repo, &["switch", "-q", "-c", "late"]);
        write("l.txt", "l\n");
        commit_all(&git, &repo, "late work");
        merge("late");

        let (list, more) = git.file_history(&repo, "g.txt", None, 0).unwrap();
        let got: Vec<(&str, char, &str)> =
            list.iter().map(|c| (c.subject.as_str(), c.letter, c.path.as_str())).collect();
        assert_eq!(
            got,
            [
                ("rename f to g", 'R', "g.txt"),
                ("side edits f", 'M', "f.txt"),
                ("edit f", 'M', "f.txt"),
                ("add f", 'A', "f.txt")
            ]
        );
        assert!(!more);
        for pair in list.windows(2) {
            assert_eq!(pair[0].parents, [pair[1].id.clone()], "{list:?}");
        }
        assert!(list[3].parents.is_empty());
        // Every row has something to show.
        for c in &list {
            let d = git.commit_read(&repo, &c.id).unwrap();
            assert!(d.files.iter().any(|f| f.path == c.path), "{} lists {:?}", c.subject, d.files);
        }
    }

    #[test]
    fn no_name_and_no_subject_passes_for_a_commit() {
        let (id, other) = ("a".repeat(40), "b".repeat(40));
        let first =
            format!("\u{1}{id}\0{other}\0\u{1}{other}\0me@x\x007\x0070\0\u{1}{other}\0\0R100\0\u{1}{other}\0new.txt\0");
        let merge = format!("\u{1}{id}\0{other} {id}\0A\0a@x\x001\x0010\0merge\0\0");
        let both = format!("\u{1}{other}\0\0An\0a@x\x006\x0060\0second\0\0\nM\0old.txt\0M\0new.txt\0");
        let list = parse_log(format!("{first}{merge}{both}").as_bytes());
        let got: Vec<(&str, usize, &str, &str, i64, i64, usize)> = list
            .iter()
            .map(|c| {
                let subject = c.subject.trim_start_matches('\u{1}');
                (c.id.as_str(), c.parents.len(), c.author.as_str(), subject, c.at, c.committed, c.files.len())
            })
            .collect();
        let named = format!("\u{1}{other}");
        let want = [
            (id.as_str(), 1, named.as_str(), other.as_str(), 7, 70, 1),
            (id.as_str(), 2, "A", "merge", 1, 10, 0),
            (other.as_str(), 0, "An", "second", 6, 60, 2),
        ];
        assert_eq!(got, want);
        let renamed = ('R', "new.txt".to_string(), Some(format!("\u{1}{other}")));
        assert_eq!(list[0].files, [renamed]);
    }

    #[test]
    fn a_name_is_the_files_between_the_renames_that_gave_and_took_it() {
        let id = |n: u8| char::from(b'0' + n).to_string().repeat(40);
        let logged = |n: u8, parents: &[u8], files: &[(char, &str, Option<&str>)]| Logged {
            id: id(n),
            parents: parents.iter().map(|&p| id(p)).collect(),
            author: "A".into(),
            email: String::new(),
            at: i64::from(n),
            committed: i64::from(n),
            subject: format!("c{n}"),
            files: files.iter().map(|&(l, p, f)| (l, p.to_string(), f.map(str::to_string))).collect(),
        };
        // a.txt was renamed b.txt in 3 and made again in 4; a b.txt was there before, in 1 and 2.
        let list = vec![
            logged(6, &[5], &[('M', "b.txt", None)]),
            logged(5, &[4], &[('M', "a.txt", None)]),
            logged(4, &[3], &[('A', "a.txt", None)]),
            logged(3, &[2], &[('R', "b.txt", Some("a.txt"))]),
            logged(2, &[1], &[('D', "b.txt", None), ('M', "a.txt", None)]),
            logged(1, &[], &[('A', "b.txt", None), ('A', "a.txt", None)]),
        ];
        let renames = [Rename { id: id(3), from: "a.txt".into(), to: "b.txt".into() }];
        let got: Vec<(String, Vec<String>, char, String)> = follow(list.clone(), "b.txt", &renames)
            .into_iter()
            .map(|c| (c.subject, c.parents, c.letter, c.path))
            .collect();
        let want = [
            // 5 and 4 were another file's: 6 comes after the rename.
            ("c6".to_string(), vec![id(3)], 'M', "b.txt".to_string()),
            ("c3".into(), vec![id(2)], 'R', "b.txt".into()),
            ("c2".into(), vec![id(1)], 'M', "a.txt".into()),
            ("c1".into(), vec![], 'A', "a.txt".into()),
        ];
        assert_eq!(got, want);
        // Without the rename read (it is older than what was), a name is the file's all along.
        let late = follow(list[..2].to_vec(), "b.txt", &renames);
        assert_eq!(late.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["c6", "c5"]);
        // One that lists nothing of the file is passed over, merge or not.
        let bare = vec![
            logged(4, &[3], &[('M', "b.txt", None)]),
            logged(3, &[2, 1], &[]),
            logged(2, &[1], &[('M', "b.txt", None)]),
            logged(1, &[], &[('A', "b.txt", None)]),
        ];
        let got: Vec<(String, Vec<String>)> =
            follow(bare, "b.txt", &[]).into_iter().map(|c| (c.subject, c.parents)).collect();
        assert_eq!(got, [("c4".into(), vec![id(2), id(1)]), ("c2".into(), vec![id(1)]), ("c1".into(), vec![])]);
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
