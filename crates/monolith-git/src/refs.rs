//! Branches, remote branches, tags, worktrees and stashes, in the order they are shown
//! (docs/design/redesign/git.md 2.5, 6.5).

use std::cmp::Ordering;
use std::collections::HashMap;
use std::path::PathBuf;

use crate::checkout::Checkout;
use crate::porcelain::{self, WorktreeEntry};
use crate::remote_url;
use crate::run::{Git, GitError};
use crate::{RepoRoots, native_path, same_path};

/// Branches whose distance to their upstream is computed; above that nobody reads the arrows.
pub const TRACKED_BRANCHES: usize = 200;
/// Tags listed, newest first.
pub const MAX_TAGS: usize = 2_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalBranch {
    pub name: String,
    pub oid: String,
    /// Checked out here.
    pub current: bool,
    /// `origin/main`.
    pub upstream: Option<String>,
    /// `None` when it was not computed or has no upstream.
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    /// The upstream is configured and its ref is gone.
    pub gone: bool,
    /// The checkout that has it checked out (here too).
    pub worktree: Option<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteBranch {
    /// Without the remote's name.
    pub name: String,
    /// `refs/remotes/origin/main`.
    pub full: String,
    pub oid: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteBranches {
    pub name: String,
    /// The branch its `HEAD` names.
    pub head: Option<String>,
    pub branches: Vec<RemoteBranch>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tag {
    pub name: String,
    /// The commit it names (an annotated tag peeled).
    pub oid: String,
    pub annotated: bool,
    /// Seconds since 1970.
    pub at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stash {
    pub index: u32,
    pub oid: String,
    /// `WIP on main`, or the message it was given.
    pub message: String,
    pub branch: Option<String>,
    pub at: i64,
}

/// Every ref of a repository.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RefsRead {
    pub locals: Vec<LocalBranch>,
    pub remotes: Vec<RemoteBranches>,
    pub tags: Vec<Tag>,
    /// More tags than [`MAX_TAGS`].
    pub tags_more: bool,
    /// The branch work goes into: the remote's default, as a local name.
    pub default_branch: Option<String>,
}

/// Names the way people sort them: digits as numbers, case aside.
pub fn natural(a: &str, b: &str) -> Ordering {
    let (mut x, mut y) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (x.peek().copied(), y.peek().copied()) {
            (None, None) => return a.cmp(b),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(p), Some(q)) if p.is_ascii_digit() && q.is_ascii_digit() => {
                let number = |it: &mut std::iter::Peekable<std::str::Chars<'_>>| {
                    let mut digits = String::new();
                    while let Some(d) = it.next_if(char::is_ascii_digit) {
                        digits.push(d);
                    }
                    digits.trim_start_matches('0').to_string()
                };
                let (m, n) = (number(&mut x), number(&mut y));
                let order = m.len().cmp(&n.len()).then_with(|| m.cmp(&n));
                if order != Ordering::Equal {
                    return order;
                }
            }
            (Some(p), Some(q)) => {
                let order = p.to_lowercase().cmp(q.to_lowercase());
                if order != Ordering::Equal {
                    return order;
                }
                x.next();
                y.next();
            }
        }
    }
}

const FORMAT: &str = "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)%00%(HEAD)%00%(upstream:short)%00%(worktreepath)%00%(symref)%00%(creatordate:unix)";
const FIELDS: usize = 10;
const TRACK_FORMAT: &str = "--format=%(refname)%00%(upstream:track,nobracket)";

/// `ahead 1, behind 2`, `gone`, or nothing.
fn track(text: &str) -> (Option<u32>, Option<u32>, bool) {
    let (mut ahead, mut behind, mut gone) = (0, 0, false);
    for part in text.split(',').map(str::trim) {
        if let Some(n) = part.strip_prefix("ahead ") {
            ahead = n.parse().unwrap_or(0);
        } else if let Some(n) = part.strip_prefix("behind ") {
            behind = n.parse().unwrap_or(0);
        } else if part == "gone" {
            gone = true;
        }
    }
    if gone { (None, None, true) } else { (Some(ahead), Some(behind), false) }
}

/// Splits `origin/feature/x` by the remotes' names (which may hold slashes).
fn split_remote(short: &str, remotes: &[String]) -> Option<(String, String)> {
    let known = remotes
        .iter()
        .filter(|r| short.strip_prefix(r.as_str()).is_some_and(|rest| rest.starts_with('/')))
        .max_by_key(|r| r.len());
    match known {
        Some(r) => Some((r.clone(), short[r.len() + 1..].to_string())),
        None => short.split_once('/').map(|(r, b)| (r.to_string(), b.to_string())),
    }
}

fn parse_refs(bytes: &[u8], remotes: &[String]) -> RefsRead {
    let mut out = RefsRead::default();
    let mut groups: Vec<RemoteBranches> =
        remotes.iter().map(|r| RemoteBranches { name: r.clone(), head: None, branches: Vec::new() }).collect();
    for line in String::from_utf8_lossy(bytes).lines() {
        let f: Vec<&str> = line.split('\0').collect();
        if f.len() < FIELDS {
            continue;
        }
        let (full, oid) = (f[0], f[1]);
        if let Some(name) = full.strip_prefix("refs/heads/") {
            if !f[8].is_empty() || oid.is_empty() {
                continue;
            }
            out.locals.push(LocalBranch {
                name: name.to_string(),
                oid: oid.to_string(),
                current: f[5].trim() == "*",
                upstream: Some(f[6]).filter(|u| !u.is_empty()).map(str::to_string),
                ahead: None,
                behind: None,
                gone: false,
                worktree: Some(f[7]).filter(|w| !w.is_empty()).map(native_path),
            });
        } else if let Some(short) = full.strip_prefix("refs/remotes/") {
            let Some((remote, name)) = split_remote(short, remotes) else { continue };
            let at = match groups.iter().position(|g| g.name == remote) {
                Some(at) => at,
                None => {
                    groups.push(RemoteBranches { name: remote.clone(), head: None, branches: Vec::new() });
                    groups.len() - 1
                }
            };
            if name == "HEAD" {
                let target = f[8].strip_prefix(&format!("refs/remotes/{remote}/"));
                groups[at].head = target.map(str::to_string);
            } else if f[8].is_empty() && !oid.is_empty() {
                groups[at].branches.push(RemoteBranch { name, full: full.to_string(), oid: oid.to_string() });
            }
        } else if let Some(name) = full.strip_prefix("refs/tags/") {
            let annotated = !f[3].is_empty();
            let (target, kind) = if annotated { (f[3], f[4]) } else { (oid, f[2]) };
            // A tag may name a tree or a file: there is no commit to show.
            if kind == "commit" {
                out.tags.push(Tag {
                    name: name.to_string(),
                    oid: target.to_string(),
                    annotated,
                    at: f[9].trim().parse().ok(),
                });
            }
        }
    }
    for group in &mut groups {
        let head = group.head.clone();
        let first = |b: &RemoteBranch| Some(&b.name) != head.as_ref();
        group.branches.sort_by(|a, b| first(a).cmp(&first(b)).then_with(|| natural(&a.name, &b.name)));
    }
    out.tags.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| natural(&b.name, &a.name)));
    out.tags_more = out.tags.len() > MAX_TAGS;
    out.tags.truncate(MAX_TAGS);
    out.remotes = groups;
    out
}

/// `WIP on main: 9f31c0a Subject` or `On main: message`.
fn stash_message(subject: &str) -> (String, Option<String>) {
    let branch = |b: &str| Some(b.to_string()).filter(|b| b != "(no branch)");
    if let Some(rest) = subject.strip_prefix("WIP on ")
        && let Some((on, _)) = rest.split_once(": ")
    {
        return (format!("WIP on {on}"), branch(on));
    }
    if let Some(rest) = subject.strip_prefix("On ")
        && let Some((on, message)) = rest.split_once(": ")
    {
        return (message.to_string(), branch(on));
    }
    (subject.to_string(), None)
}

fn parse_stashes(bytes: &[u8]) -> Vec<Stash> {
    let fields: Vec<String> = bytes.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned()).collect();
    fields
        .chunks(4)
        .filter(|c| c.len() == 4)
        .filter_map(|c| {
            let index = c[0].trim().strip_prefix("stash@{")?.strip_suffix('}')?.parse().ok()?;
            let (message, branch) = stash_message(&c[3]);
            Some(Stash { index, oid: c[1].clone(), message, branch, at: c[2].trim().parse().unwrap_or(0) })
        })
        .collect()
}

impl Git {
    /// Local branches, remote branches and tags, sorted as shown.
    pub fn refs_read(&self, checkout: &Checkout) -> Result<RefsRead, GitError> {
        let dir = &checkout.roots.top_level;
        let names: Vec<String> = remote_url::remotes(&checkout.config).into_iter().map(|r| r.name).collect();
        let out = self.read(dir, &["for-each-ref", FORMAT, "refs/heads", "refs/remotes", "refs/tags"])?;
        let mut refs = parse_refs(&out, &names);
        let tracking = refs.locals.iter().filter(|b| b.upstream.is_some()).count();
        if (1..=TRACKED_BRANCHES).contains(&tracking) {
            let out = self.read(dir, &["for-each-ref", TRACK_FORMAT, "refs/heads"])?;
            let text = String::from_utf8_lossy(&out).into_owned();
            let tracks: HashMap<&str, &str> = text.lines().filter_map(|l| l.split_once('\0')).collect();
            for b in refs.locals.iter_mut().filter(|b| b.upstream.is_some()) {
                if let Some(t) = tracks.get(format!("refs/heads/{}", b.name).as_str()) {
                    (b.ahead, b.behind, b.gone) = track(t);
                }
            }
        }
        let local = |name: &str| refs.locals.iter().any(|b| b.name == name);
        let of_remote = refs.remotes.iter().find(|r| r.name == "origin").or(refs.remotes.first());
        refs.default_branch = of_remote
            .and_then(|r| r.head.clone())
            .or_else(|| checkout.config.get("init.defaultbranch").filter(|n| local(n)).map(str::to_string))
            .or_else(|| ["main", "master"].into_iter().find(|n| local(n)).map(str::to_string));
        let default = refs.default_branch.clone();
        let rank = |b: &LocalBranch| match b {
            b if b.current => 0,
            b if Some(&b.name) == default.as_ref() => 1,
            _ => 2,
        };
        refs.locals.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| natural(&a.name, &b.name)));
        Ok(refs)
    }

    /// Every checkout of the repository, the main one first. Without linked worktrees git is
    /// not asked.
    pub fn worktree_list(&self, checkout: &Checkout) -> Result<Vec<WorktreeEntry>, GitError> {
        let roots = &checkout.roots;
        let linked = std::fs::read_dir(roots.common_dir.join("worktrees")).is_ok_and(|mut d| d.next().is_some());
        if !linked && same_path(&roots.git_dir, &roots.common_dir) {
            return Ok(vec![WorktreeEntry { path: roots.top_level.clone(), ..WorktreeEntry::default() }]);
        }
        let out = self.read(&roots.top_level, &["worktree", "list", "--porcelain", "-z"])?;
        Ok(porcelain::worktree_list(&out))
    }

    /// The stash, newest first. Without a stash git is not asked.
    pub fn stashes(&self, roots: &RepoRoots) -> Result<Vec<Stash>, GitError> {
        let reflog = roots.common_dir.join("logs").join("refs").join("stash");
        let reftable = roots.common_dir.join("reftable").is_dir();
        if !reftable && !std::fs::metadata(reflog).is_ok_and(|m| m.len() > 0) {
            return Ok(Vec::new());
        }
        let out = self.read(&roots.top_level, &["stash", "list", "-z", "--format=%gd%x00%H%x00%ct%x00%gs"])?;
        Ok(parse_stashes(&out))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{commit_all, counting, git, git_ok, head, init_repo, snapshot};

    #[test]
    fn names_sort_as_people_read_them() {
        let mut names = vec!["v10", "v9", "Beta", "alpha", "v9.10", "v9.2", "a1b2", "a1b10", "a01b2"];
        names.sort_by(|a, b| natural(a, b));
        assert_eq!(names, ["a01b2", "a1b2", "a1b10", "alpha", "Beta", "v9", "v9.2", "v9.10", "v10"]);
        assert_eq!(natural("x", "x"), Ordering::Equal);
        assert_ne!(natural("X", "x"), Ordering::Equal, "two names never compare equal");
    }

    #[test]
    fn branches_remotes_and_tags_come_in_their_order() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let first = head(&git, &repo);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "second");
        let second = head(&git, &repo);
        for args in [
            &["remote", "add", "origin", "https://h/o"][..],
            &["remote", "add", "team/fork", "https://h/f"],
            &["update-ref", "refs/remotes/origin/main", &first],
            &["update-ref", "refs/remotes/origin/v10", &first],
            &["update-ref", "refs/remotes/origin/v9", &first],
            &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"],
            &["update-ref", "refs/remotes/team/fork/x/y", &first],
            &["update-ref", "refs/remotes/old/left", &first],
            &["branch", "-q", "-u", "origin/main", "main"],
            &["branch", "-q", "task/b10", &first],
            &["branch", "-q", "task/b9", &first],
            &["config", "branch.task/b9.remote", "origin"],
            &["config", "branch.task/b9.merge", "refs/heads/deleted"],
            &["tag", "v0.1", &first],
            &["tag", "a-file", &format!("{first}:README.md")],
        ] {
            git_ok(&git, &repo, args);
        }
        git_ok(&git, &repo, &["tag", "-a", "v0.2", "-m", "release", &second]);
        let before = snapshot(&repo.join(".git"));
        let c = git.checkout(&repo).unwrap();
        let refs = git.refs_read(&c).unwrap();
        assert_eq!(refs.locals.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(), ["main", "task/b9", "task/b10"]);
        let main = &refs.locals[0];
        assert!(main.current && main.worktree.as_ref().is_some_and(|w| same_path(w, &repo)));
        assert_eq!((main.upstream.as_deref(), main.ahead, main.behind), (Some("origin/main"), Some(1), Some(0)));
        assert!(refs.locals[1].gone && refs.locals[1].ahead.is_none());
        assert_eq!(refs.default_branch.as_deref(), Some("main"));
        let names = |r: &RemoteBranches| r.branches.iter().map(|b| b.name.clone()).collect::<Vec<_>>();
        assert_eq!(refs.remotes.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["origin", "team/fork", "old"]);
        assert_eq!(names(&refs.remotes[0]), ["main", "v9", "v10"], "the default branch, then by name");
        assert_eq!(names(&refs.remotes[1]), ["x/y"]);
        assert_eq!(refs.remotes[0].head.as_deref(), Some("main"));
        assert_eq!(refs.tags.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), ["v0.2", "v0.1"], "newest first");
        assert!(refs.tags[0].annotated && refs.tags[0].oid == second && !refs.tags[1].annotated);
        assert!(!refs.tags_more && refs.tags[1].at.is_some());
        assert!(git.stashes(&c.roots).unwrap().is_empty());
        assert_eq!(snapshot(&repo.join(".git")), before);
    }

    #[test]
    fn stashes_have_their_message_and_branch() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("README.md"), "one\n").unwrap();
        git_ok(&git, &repo, &["stash", "push", "-q"]);
        std::fs::write(repo.join("README.md"), "two\n").unwrap();
        git_ok(&git, &repo, &["stash", "push", "-q", "-m", "half: done"]);
        git_ok(&git, &repo, &["switch", "-q", "--detach"]);
        std::fs::write(repo.join("README.md"), "three\n").unwrap();
        git_ok(&git, &repo, &["stash", "push", "-q"]);
        let before = snapshot(&repo.join(".git"));
        let list = git.stashes(&git.checkout(&repo).unwrap().roots).unwrap();
        let got: Vec<(u32, &str, Option<&str>)> =
            list.iter().map(|s| (s.index, s.message.as_str(), s.branch.as_deref())).collect();
        assert_eq!(
            got,
            [(0, "WIP on (no branch)", None), (1, "half: done", Some("main")), (2, "WIP on main", Some("main"))]
        );
        assert!(list.iter().all(|s| s.oid.len() == 40 && s.at > 0));
        assert_eq!(snapshot(&repo.join(".git")), before);
    }

    #[test]
    fn worktrees_are_asked_for_only_when_there_are_linked_ones() {
        let Some((git, runs)) = counting() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let c = git.checkout(&repo).unwrap();
        let before = runs.count();
        let list = git.worktree_list(&c).unwrap();
        assert_eq!((list.len(), runs.count() - before), (1, 0));
        assert!(same_path(&list[0].path, &repo));
        let wt = tmp.path().join("wt");
        git_ok(&git, &repo, &["worktree", "add", "-q", "-b", "side", &wt.display().to_string()]);
        for dir in [&repo, &wt] {
            let list = git.worktree_list(&git.checkout(dir).unwrap()).unwrap();
            assert_eq!(list.len(), 2, "{dir:?}");
            assert!(same_path(&list[0].path, &repo) && same_path(&list[1].path, &wt));
        }
    }

    #[test]
    fn an_unborn_repository_has_no_refs() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("new");
        std::fs::create_dir_all(&repo).unwrap();
        git_ok(&git, &repo, &["init", "-q", "-b", "main"]);
        let refs = git.refs_read(&git.checkout(&repo).unwrap()).unwrap();
        assert_eq!(refs, RefsRead::default());
    }
}
