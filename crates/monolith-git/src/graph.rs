//! The commits of the graph, streamed while git prints, and finding one of them.

use std::collections::{HashMap, HashSet};
use std::ops::ControlFlow;
use std::path::Path;
use std::time::Duration;

use crate::checks::is_commit_id;
use crate::run::{CancelToken, Git, GitError};

/// One commit of the graph.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GraphCommit {
    pub id: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    /// Author time, seconds since 1970.
    pub at: i64,
    pub subject: String,
}

/// Which commits.
#[derive(Clone, Copy, Debug)]
pub struct GraphQuery<'a> {
    /// Where to start: commits that are gone meanwhile are passed over.
    pub tips: &'a [String],
    pub skip: u32,
    pub limit: u32,
    /// Every parent after all its children. Without it git prints what it finds first, which
    /// is what a huge history without a commit-graph file needs.
    pub date_order: bool,
}

/// How a graph read ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GraphRead {
    pub total: u32,
    /// There are more commits past `limit`.
    pub more: bool,
    /// The order asked for.
    pub ordered: bool,
    /// The read was cancelled, or its consumer had enough.
    pub stopped: bool,
}

const FORMAT: &str = "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%s";
const FIELDS: usize = 6;
/// The tips on stdin are at most this many (a repository with more refs shows the first ones).
const MAX_TIPS: usize = 20_000;
/// The longest subject and name handed on, in characters.
pub(crate) const MAX_SUBJECT: usize = 400;
pub(crate) const MAX_NAME: usize = 200;
/// Commits one search names.
pub const MAX_FOUND: usize = 200;
/// A remote's newest commits looked through for its authors' commits.
pub const REMOTE_AUTHORS_DEPTH: u32 = 5_000;

pub(crate) fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((at, _)) => text[..at].to_string(),
        None => text.to_string(),
    }
}

/// Reads `log -z` records as they arrive.
#[derive(Default)]
struct Records {
    partial: Vec<u8>,
    fields: Vec<String>,
}

impl Records {
    /// Takes bytes; hands every complete record to `each`.
    fn feed(
        &mut self,
        bytes: &[u8],
        each: &mut dyn FnMut(GraphCommit) -> ControlFlow<()>,
    ) -> Result<ControlFlow<()>, String> {
        for piece in bytes.split_inclusive(|b| *b == 0) {
            let Some((0, body)) = piece.split_last().map(|(l, b)| (*l, b)) else {
                self.partial.extend_from_slice(piece);
                continue;
            };
            self.partial.extend_from_slice(body);
            let field = String::from_utf8_lossy(&self.partial).into_owned();
            self.partial.clear();
            self.fields.push(field);
            if self.fields.len() == FIELDS {
                let f: Vec<String> = std::mem::take(&mut self.fields);
                let id = f[0].trim_start_matches('\n').to_string();
                if !is_commit_id(&id) {
                    return Err(format!("not a commit id: {id:?}"));
                }
                let commit = GraphCommit {
                    id,
                    parents: f[1].split(' ').filter(|p| !p.is_empty()).map(str::to_string).collect(),
                    author: cut(&f[2], MAX_NAME),
                    email: cut(&f[3], MAX_NAME),
                    at: f[4].trim().parse().unwrap_or(0),
                    subject: cut(&f[5], MAX_SUBJECT),
                };
                if each(commit).is_break() {
                    return Ok(ControlFlow::Break(()));
                }
            }
        }
        Ok(ControlFlow::Continue(()))
    }
}

pub(crate) fn tips_input(tips: &[String]) -> Result<Vec<u8>, GitError> {
    if let Some(bad) = tips.iter().find(|t| !is_commit_id(t)) {
        return Err(GitError::Invalid(format!("not a commit id: {bad:?}")));
    }
    let mut input = String::new();
    for tip in tips.iter().take(MAX_TIPS) {
        input.push_str(tip);
        input.push('\n');
    }
    Ok(input.into_bytes())
}

impl Git {
    /// Streams the commits of `query`. `first` is how long the first one may take
    /// ([`GitError::Timeout`] then).
    pub fn graph(
        &self,
        dir: &Path,
        query: GraphQuery<'_>,
        cancel: &CancelToken,
        first: Option<Duration>,
        each: &mut dyn FnMut(GraphCommit) -> ControlFlow<()>,
    ) -> Result<GraphRead, GitError> {
        let mut read = GraphRead { total: 0, more: false, ordered: query.date_order, stopped: false };
        if query.tips.is_empty() || query.limit == 0 {
            return Ok(read);
        }
        let input = tips_input(query.tips)?;
        let count = format!("--max-count={}", u64::from(query.limit) + 1);
        let skip = format!("--skip={}", query.skip);
        let mut args = vec!["log", "-z", "--no-decorate", "--no-notes", FORMAT, &count, &skip];
        if query.date_order {
            args.push("--date-order");
        }
        // Read when it is met: what applies to the tips stands before it.
        args.extend(["--ignore-missing", "--stdin"]);
        let mut spec = self.read_spec(dir, &args).stdin(input).long().cancel(cancel);
        if let Some(first) = first {
            spec = spec.first_output(first);
        }
        let mut records = Records::default();
        let mut bad: Option<String> = None;
        let out = self.stream(spec, &mut |bytes| {
            let mut take = |commit: GraphCommit| {
                if read.total == query.limit {
                    read.more = true;
                    return ControlFlow::Break(());
                }
                read.total += 1;
                let next = each(commit);
                read.stopped |= next.is_break();
                next
            };
            match records.feed(bytes, &mut take) {
                Ok(next) => next,
                Err(e) => {
                    bad = Some(e);
                    ControlFlow::Break(())
                }
            }
        });
        if let Some(detail) = bad {
            return Err(GitError::Parse { command: "log".into(), detail });
        }
        match out {
            Ok(out) if out.stopped || out.success() => Ok(read),
            Ok(out) => Err(out.failure()),
            Err(GitError::Cancelled { .. }) => Ok(GraphRead { stopped: true, more: true, ..read }),
            Err(e) => Err(e),
        }
    }

    /// Commits reachable from `tips` whose message or author holds `text` (case aside), newest
    /// first, at most [`MAX_FOUND`].
    pub fn find_commits(&self, dir: &Path, tips: &[String], text: &str) -> Result<Vec<String>, GitError> {
        let text = text.trim();
        if text.is_empty() || text.len() > 400 || text.contains(['\0', '\n']) {
            return Err(GitError::Invalid("not a text to look for".into()));
        }
        if tips.is_empty() {
            return Ok(Vec::new());
        }
        let count = format!("--max-count={MAX_FOUND}");
        let search = |what: String| -> Result<Vec<(i64, String)>, GitError> {
            let args = [
                "log",
                "-z",
                "--no-decorate",
                "--no-notes",
                "-i",
                "--fixed-strings",
                &what,
                &count,
                "--format=%ct %H",
                "--ignore-missing",
                "--stdin",
            ];
            let spec = self.read_spec(dir, &args).stdin(tips_input(tips)?).long();
            let out = self.execute(spec)?.ok()?;
            Ok(String::from_utf8_lossy(&out.stdout)
                .split('\0')
                .filter_map(|r| r.trim().split_once(' '))
                .map(|(t, id)| (t.parse().unwrap_or(0), id.to_string()))
                .collect())
        };
        let mut found = search(format!("--grep={text}"))?;
        found.extend(search(format!("--author={text}"))?);
        found.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
        let mut out: Vec<String> = Vec::new();
        for (_, id) in found {
            if !out.contains(&id) {
                out.push(id);
            }
        }
        out.truncate(MAX_FOUND);
        Ok(out)
    }

    /// The newest commit of each of `emails` (case aside) among the newest `depth` commits of
    /// `remote`'s remote-tracking branches, by lower-case address: one the remote's host has, for
    /// an author whose newest commits are only here. An author with none there is left out.
    pub fn remote_authors(
        &self,
        dir: &Path,
        remote: &str,
        emails: &[String],
        depth: u32,
    ) -> Result<HashMap<String, String>, GitError> {
        // A name, not a pattern of names.
        if remote.is_empty() || remote.len() > 200 || remote.contains(['\0', '\n', '\r', '*', '?', '[']) {
            return Err(GitError::Invalid("not a remote's name".into()));
        }
        let mut wanted: HashSet<String> =
            emails.iter().map(|e| e.trim().to_ascii_lowercase()).filter(|e| !e.is_empty()).collect();
        let mut found = HashMap::new();
        if wanted.is_empty() || depth == 0 {
            return Ok(found);
        }
        let remotes = format!("--remotes={remote}");
        let count = format!("--max-count={depth}");
        let args = ["log", "-z", "--no-decorate", "--no-notes", "--format=%H%x00%ae", &count, &remotes, "--"];
        let out = self.read(dir, &args)?;
        let text = String::from_utf8_lossy(&out);
        let mut fields = text.split('\0');
        while let (Some(id), Some(email)) = (fields.next(), fields.next()) {
            let (id, email) = (id.trim(), email.trim().to_ascii_lowercase());
            if is_commit_id(id) && wanted.remove(&email) {
                found.insert(email, id.to_string());
                if wanted.is_empty() {
                    break;
                }
            }
        }
        Ok(found)
    }

    /// The subjects of up to `max` commits of `to` that `from` does not have, newest first.
    pub fn subjects_between(&self, dir: &Path, from: &str, to: &str, max: u32) -> Result<Vec<String>, GitError> {
        if !is_commit_id(from) || !is_commit_id(to) {
            return Err(GitError::Invalid("not two commit ids".into()));
        }
        let range = format!("{from}..{to}");
        let count = format!("--max-count={max}");
        let out = self.read(dir, &["log", "--no-decorate", "--no-notes", "--format=%s", &count, &range, "--"])?;
        Ok(String::from_utf8_lossy(&out).lines().map(str::to_string).collect())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, head, init_repo, snapshot};

    fn all(git: &Git, dir: &Path, query: GraphQuery<'_>) -> (Vec<GraphCommit>, GraphRead) {
        let mut out = Vec::new();
        let read = git
            .graph(dir, query, &CancelToken::new(), None, &mut |c| {
                out.push(c);
                ControlFlow::Continue(())
            })
            .unwrap();
        (out, read)
    }

    fn query(tips: &[String]) -> GraphQuery<'_> {
        GraphQuery { tips, skip: 0, limit: 1000, date_order: true }
    }

    #[test]
    fn records_survive_any_split_of_the_stream() {
        let (a, b) = ("a".repeat(40), "b".repeat(40));
        let raw = format!("{a}\0{b} {b}\0Ann\0ann@x\x001700000000\0Merge x\0{b}\0\0Bö\0b@x\x00bad\0\0");
        for size in [1, 2, 7, 1000] {
            let mut records = Records::default();
            let mut out = Vec::new();
            for chunk in raw.as_bytes().chunks(size) {
                let r = records.feed(chunk, &mut |c| {
                    out.push(c);
                    ControlFlow::Continue(())
                });
                assert!(r.unwrap().is_continue());
            }
            assert_eq!(out.len(), 2, "{size}");
            assert_eq!((out[0].parents.len(), out[0].at, out[0].email.as_str()), (2, 1_700_000_000, "ann@x"));
            assert_eq!((out[1].author.as_str(), out[1].at, out[1].subject.as_str()), ("Bö", 0, ""));
        }
        let mut records = Records::default();
        assert!(records.feed(b"no\0\0\0\0\0\0", &mut |_| ControlFlow::Continue(())).is_err());
    }

    #[test]
    fn parents_follow_their_children_and_pages_make_the_whole() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "-c", "feature"]);
        std::fs::write(repo.join("f.txt"), "f\n").unwrap();
        commit_all(&git, &repo, "feature work");
        let feature = head(&git, &repo);
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        for i in 0..5 {
            std::fs::write(repo.join("m.txt"), format!("{i}\n")).unwrap();
            commit_all(&git, &repo, &format!("main {i}"));
        }
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "Merge feature", "feature"]);
        let tips = vec![head(&git, &repo), feature, "0123456789".repeat(4)];
        let before = snapshot(&repo.join(".git"));
        let (commits, read) = all(&git, &repo, query(&tips));
        assert_eq!((commits.len(), read.total, read.more, read.stopped), (8, 8, false, false));
        assert_eq!((commits[0].subject.as_str(), commits[0].parents.len()), ("Merge feature", 2));
        assert_eq!((commits[0].author.as_str(), commits[0].email.as_str()), ("Test", "test@example.invalid"));
        for (i, c) in commits.iter().enumerate() {
            for p in &c.parents {
                assert!(commits.iter().position(|x| &x.id == p).unwrap() > i);
            }
        }
        // Pages of three are the same commits.
        let mut paged = Vec::new();
        for skip in [0u32, 3, 6] {
            let (page, read) = all(&git, &repo, GraphQuery { skip, limit: 3, ..query(&tips) });
            assert_eq!(read.more, skip < 6, "{skip}");
            paged.extend(page);
        }
        assert_eq!(paged, commits);
        // Without the order the same commits arrive.
        let (plain, read) = all(&git, &repo, GraphQuery { date_order: false, ..query(&tips) });
        assert_eq!((plain.len(), read.ordered), (8, false));
        // Nothing to start from is nothing to show.
        assert_eq!(all(&git, &repo, query(&[])).1.total, 0);
        assert_eq!(all(&git, &repo, query(&["0123456789".repeat(4)])).1.total, 0, "a tip that is gone");
        assert!(tips_input(&["--all".to_string()]).is_err());
        assert_eq!(snapshot(&repo.join(".git")), before);
    }

    #[test]
    fn a_graph_is_left_early_by_its_reader_or_a_token() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "second");
        let tips = vec![head(&git, &repo)];
        let mut seen = 0;
        let read = git
            .graph(&repo, query(&tips), &CancelToken::new(), None, &mut |_| {
                seen += 1;
                ControlFlow::Break(())
            })
            .unwrap();
        assert!(read.stopped && seen == 1);
        let token = CancelToken::new();
        token.cancel();
        let read = git.graph(&repo, query(&tips), &token, None, &mut |_| ControlFlow::Continue(())).unwrap();
        assert!(read.stopped && read.more);
    }

    #[test]
    fn finding_looks_at_messages_and_authors() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        for (i, message) in ["Fix the Parser", "docs\n\nabout the parser too", "a.*b literally"].iter().enumerate() {
            std::fs::write(repo.join("n.txt"), format!("{i}\n")).unwrap();
            commit_all(&git, &repo, message);
        }
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "--author=Ann Lee <ann@x.invalid>", "-m", "other"]);
        let tips = vec![head(&git, &repo)];
        let subjects = |text: &str| -> Vec<String> {
            let found = git.find_commits(&repo, &tips, text).unwrap();
            found.iter().map(|id| git_ok(&git, &repo, &["log", "-1", "--format=%s", id])).collect()
        };
        let mut parser = subjects("parser");
        parser.sort();
        assert_eq!(parser, ["Fix the Parser", "docs"]);
        assert_eq!(subjects("ann lee"), ["other"]);
        assert_eq!(subjects("a.*b"), ["a.*b literally"], "a text, not a pattern");
        assert!(subjects("nothing like it").is_empty());
        assert!(git.find_commits(&repo, &tips, " ").is_err());
        assert!(git.find_commits(&repo, &[], "x").unwrap().is_empty());
        let first = git_ok(&git, &repo, &["rev-parse", "HEAD~4"]);
        assert_eq!(git.subjects_between(&repo, &first, &tips[0], 2).unwrap(), ["other", "a.*b literally"]);
        assert!(git.subjects_between(&repo, "HEAD", &tips[0], 2).is_err());
    }

    #[test]
    fn an_authors_commit_on_a_remote_is_the_newest_one_it_has() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let by = |who: &str, message: &str| {
            git_ok(&git, &repo, &["commit", "-q", "--allow-empty", &format!("--author={who}"), "-m", message]);
            head(&git, &repo)
        };
        let ann_old = by("Ann Lee <ann@x.invalid>", "ann, old");
        let ann_pushed = by("Ann Lee <Ann@X.invalid>", "ann, pushed");
        let bo_pushed = by("Bo Ek <bo@x.invalid>", "bo, pushed");
        git_ok(&git, &repo, &["update-ref", "refs/remotes/origin/main", &bo_pushed]);
        // Only here: the host has not seen these.
        by("Ann Lee <ann@x.invalid>", "ann, local");
        by("Cy Ng <cy@x.invalid>", "cy, local");

        let emails = ["ANN@x.invalid ".to_string(), "bo@x.invalid".into(), "cy@x.invalid".into()];
        let found = git.remote_authors(&repo, "origin", &emails, 100).unwrap();
        assert_eq!(found.len(), 2, "{found:?}");
        assert_eq!(found["ann@x.invalid"], ann_pushed);
        assert_ne!(found["ann@x.invalid"], ann_old);
        assert_eq!(found["bo@x.invalid"], bo_pushed);

        // A remote with no branches here, or a pattern of names, finds nobody.
        assert!(git.remote_authors(&repo, "upstream", &emails, 100).unwrap().is_empty());
        assert!(git.remote_authors(&repo, "*", &emails, 100).is_err());
        assert!(git.remote_authors(&repo, "origin", &[], 100).unwrap().is_empty());
    }
}
