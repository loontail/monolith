//! Squash, on the user's click: a run of commits of the branch's own line made one.
//!
//! The run is commits next to each other on HEAD's first-parent line, none of them a merge. The
//! new commit holds the tree of the run's newest commit, on the parent of its oldest, with the
//! message the user gave; it is a new commit of whoever squashes: its author is the run's
//! identity, as git takes it for any new commit there (the Git profile's, else the user's own
//! settings), at the time it is made. Every commit of the line above the run is made again on it
//! from what it holds: its tree, author, message and other parents stay. The committer is the
//! run's identity, and a branch whose commits are signed has them signed (`commit-tree` asks
//! nobody's settings for that: `-S` says so).
//!
//! Nothing of the work tree or the index is touched: HEAD's new commit has the tree its old one
//! had, so what is staged and what is not stay as they are, and nothing can conflict. The branch
//! moves once at the end, as long as it is still where it was; until then git only made objects
//! nobody names.

use std::path::Path;

use crate::checks::is_commit_id;
use crate::graph::{MAX_SUBJECT, cut};
use crate::identity::ProcessIdentity;
use crate::invocation::Kind;
use crate::run::{Git, GitError, RunSpec, WriteRun};

/// Commits one squash takes at most.
pub const MOST_SQUASHED: usize = 100;
/// Commits above the run made again at most.
pub const MOST_REMADE: usize = 500;
/// The longest message taken.
const MAX_MESSAGE: usize = 1 << 20;

/// What a squash made.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Squashed {
    /// The commit the run became.
    pub made: String,
    /// The branch's new head.
    pub head: String,
}

/// Who made a commit and when, as its object says.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Person {
    name: String,
    email: String,
    /// `<seconds> <zone>`.
    date: String,
}

/// A commit object, as far as it is made again.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Raw {
    tree: String,
    parents: Vec<String>,
    /// `None`: a new commit, whose author is the run's own.
    author: Option<Person>,
    /// The `encoding` header of a message that is not UTF-8.
    encoding: Option<String>,
    /// The message's bytes, as they are.
    message: Vec<u8>,
}

/// `Name <email> 1700000000 +0100`.
fn person(text: &str) -> Option<Person> {
    let open = text.rfind('<')?;
    let close = open + text[open..].find('>')?;
    let date = text[close + 1..].trim();
    let (seconds, zone) = date.split_once(' ')?;
    let zone_ok = zone.len() == 5 && zone.starts_with(['+', '-']) && zone[1..].bytes().all(|b| b.is_ascii_digit());
    if seconds.is_empty() || !seconds.bytes().all(|b| b.is_ascii_digit()) || !zone_ok {
        return None;
    }
    Some(Person {
        name: text[..open].trim_end().to_string(),
        email: text[open + 1..close].to_string(),
        date: date.to_string(),
    })
}

/// A commit object's headers and message; `None` when it is none.
fn raw(object: &[u8]) -> Option<Raw> {
    let end = object.windows(2).position(|w| w == b"\n\n");
    let (head, message) = match end {
        Some(at) => (&object[..at], object[at + 2..].to_vec()),
        None => (object, Vec::new()),
    };
    let head = String::from_utf8_lossy(head);
    let (mut tree, mut parents, mut author, mut encoding) = (None, Vec::new(), None, None);
    // A header that goes on over lines (a signature) goes on with a space.
    for line in head.lines().filter(|l| !l.starts_with(' ')) {
        let (key, value) = line.split_once(' ').unwrap_or((line, ""));
        match key {
            "tree" => tree = Some(value.to_string()),
            "parent" => parents.push(value.to_string()),
            "author" => author = person(value),
            "encoding" => encoding = Some(value.to_string()),
            _ => {}
        }
    }
    let tree = tree.filter(|t| is_commit_id(t))?;
    if !parents.iter().all(|p| is_commit_id(p)) {
        return None;
    }
    Some(Raw { tree, parents, author: Some(author?), encoding, message })
}

/// What `cat-file --batch` printed: each object, in the order asked; `None` for one that is not a
/// commit or not there.
fn batch(out: &[u8]) -> Vec<Option<Raw>> {
    let mut found = Vec::new();
    let mut rest = out;
    while let Some(eol) = rest.iter().position(|b| *b == b'\n') {
        let line = String::from_utf8_lossy(&rest[..eol]).into_owned();
        rest = &rest[eol + 1..];
        let mut parts = line.split(' ');
        let (_, kind, size) = (parts.next(), parts.next(), parts.next().and_then(|s| s.parse::<usize>().ok()));
        let Some(size) = size.filter(|s| *s <= rest.len()) else {
            found.push(None);
            continue;
        };
        found.push((kind == Some("commit")).then(|| raw(&rest[..size])).flatten());
        rest = rest.get(size + 1..).unwrap_or_default();
    }
    found
}

/// A message as `git commit --cleanup=whitespace` leaves it: no blank lines at its ends, none
/// twice, no spaces at a line's end, one line feed at its end.
pub fn tidy(message: &str) -> String {
    let mut lines: Vec<&str> = Vec::new();
    let mut blank = false;
    for line in message.lines().map(str::trim_end) {
        if line.is_empty() {
            blank = !lines.is_empty();
            continue;
        }
        if blank {
            lines.push("");
            blank = false;
        }
        lines.push(line);
    }
    if lines.is_empty() {
        return String::new();
    }
    let mut text = lines.join("\n");
    text.push('\n');
    text
}

/// A name git takes for `i18n.commitEncoding`.
fn plain_encoding(name: &str) -> bool {
    !name.is_empty() && name.len() <= 40 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
}

impl Git {
    /// The commits of `ids` (in any order, at least two) made one with `message`, and the
    /// commits of the branch's line above them made again on it; the branch moves there. HEAD is
    /// on a branch, and nothing is in progress (the caller looked).
    pub fn squash(&self, dir: &Path, ids: &[String], message: &str, run: &WriteRun<'_>) -> Result<Squashed, GitError> {
        let invalid = |why: &str| Err(GitError::Invalid(why.into()));
        let mut wanted: Vec<&str> = ids.iter().map(String::as_str).collect();
        wanted.sort_unstable();
        wanted.dedup();
        if wanted.len() != ids.len() || !(2..=MOST_SQUASHED).contains(&ids.len()) {
            return invalid("between 2 and 100 commits, each once");
        }
        if !ids.iter().all(|id| is_commit_id(id)) {
            return invalid("not a commit id");
        }
        let message = tidy(message);
        if message.is_empty() || message.len() > MAX_MESSAGE || message.contains('\0') {
            return invalid("a message is needed");
        }
        let Some(branch) = self.current_branch(dir)? else { return invalid("HEAD is on no branch") };
        let Some(head) = self.commit_of(dir, "HEAD")? else { return invalid("there is no commit yet") };

        // The branch's own line, newest first, down to the oldest of the run.
        let count = format!("--max-count={}", MOST_REMADE + MOST_SQUASHED);
        let args = ["log", "--first-parent", "--no-decorate", "--format=%H %P", &count, &head, "--"];
        let out = self.execute(self.read_spec(dir, &args).long())?.ok()?;
        let line: Vec<(String, Vec<String>)> = String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|l| {
                let mut ids = l.split(' ').filter(|p| !p.is_empty()).map(str::to_string);
                Some((ids.next()?, ids.collect()))
            })
            .collect();
        let mut at: Vec<usize> = Vec::new();
        for id in ids {
            match line.iter().position(|(c, _)| c == id) {
                Some(i) => at.push(i),
                None => return invalid("the commits are not all on the branch's own line"),
            }
        }
        at.sort_unstable();
        let (top, bottom) = (at[0], at[at.len() - 1]);
        if bottom - top + 1 != at.len() {
            return invalid("the commits are not next to each other");
        }
        if line[top..=bottom].iter().any(|(_, parents)| parents.len() > 1) {
            return invalid("a merge is among them");
        }
        if top > MOST_REMADE {
            return invalid("too many commits above them");
        }
        let base = line[bottom].1.first().cloned();

        // What each commit holds: the run's newest and oldest, and every commit above it.
        let mut asked: Vec<&str> = line[..top].iter().map(|(c, _)| c.as_str()).collect();
        asked.extend([line[top].0.as_str(), line[bottom].0.as_str()]);
        let stdin: Vec<u8> = asked.iter().flat_map(|id| format!("{id}\n").into_bytes()).collect();
        let spec = self.read_spec(dir, &["cat-file", "--batch"]).stdin(stdin).long();
        let objects = batch(&self.execute(spec)?.ok()?.stdout);
        if objects.len() != asked.len() || objects.iter().any(Option::is_none) {
            return Err(GitError::Parse { command: "cat-file".into(), detail: "a commit could not be read".into() });
        }
        let mut objects: Vec<Raw> = objects.into_iter().flatten().collect();
        objects.pop().ok_or_else(|| GitError::Invalid("no commits".into()))?;
        let newest = objects.pop().ok_or_else(|| GitError::Invalid("no commits".into()))?;

        let sign = self.signs(dir, run)?;
        // A new commit: git names its author as for any other.
        let one = Raw {
            tree: newest.tree,
            parents: base.into_iter().collect(),
            author: None,
            encoding: None,
            message: message.clone().into_bytes(),
        };
        let made = self.remade(dir, &one, sign, run)?;
        // Oldest first, each on the one made before it.
        let mut below = made.clone();
        for mut c in objects.into_iter().rev() {
            let Some(first) = c.parents.first_mut() else { return invalid("a commit above them has no parent") };
            *first = below;
            below = self.remade(dir, &c, sign, run)?;
        }
        let subject = message.lines().next().unwrap_or_default();
        let note = format!("squash: {}", cut(subject, MAX_SUBJECT));
        let full = format!("refs/heads/{branch}");
        self.write_locked(dir, &["update-ref", "-m", &note, &full, &below, &head], None, run)?;
        Ok(Squashed { made, head: below })
    }

    /// The run's settings sign commits.
    fn signs(&self, dir: &Path, run: &WriteRun<'_>) -> Result<bool, GitError> {
        let args = ["config", "--type=bool", "--get", "commit.gpgsign"];
        let out = self.execute(RunSpec::new(self.invocation(dir, &args, Kind::Read, run.identity), Kind::Read))?;
        Ok(out.success() && out.text().trim() == "true")
    }

    /// A commit object of what `c` holds, by its author (or the run's, for a new one) and the
    /// run's committer; its id.
    fn remade(&self, dir: &Path, c: &Raw, sign: bool, run: &WriteRun<'_>) -> Result<String, GitError> {
        let encoding = c.encoding.as_deref().unwrap_or("UTF-8");
        if !plain_encoding(encoding) {
            return Err(GitError::Invalid("a message in an encoding git does not name".into()));
        }
        let setting = format!("i18n.commitEncoding={encoding}");
        let mut args: Vec<&str> = vec!["-c", &setting, "commit-tree", &c.tree];
        for parent in &c.parents {
            args.extend(["-p", parent.as_str()]);
        }
        if sign {
            args.push("-S");
        }
        args.extend(["-F", "-"]);
        // After the identity's own: these win.
        let mut identity: ProcessIdentity = run.identity.clone();
        if let Some(author) = &c.author {
            let date = format!("@{}", author.date);
            for (name, value) in
                [("GIT_AUTHOR_NAME", &author.name), ("GIT_AUTHOR_EMAIL", &author.email), ("GIT_AUTHOR_DATE", &date)]
            {
                identity.env.push((name.to_string(), value.clone()));
            }
        }
        let as_author = WriteRun { identity: &identity, ..*run };
        let out = self.write(dir, &args, Some(&c.message), &as_author)?;
        let id = out.text().trim().to_string();
        if is_commit_id(&id) { Ok(id) } else { Err(out.refusal()) }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, go, head, init_repo};

    fn write(repo: &Path, name: &str, text: &str) {
        std::fs::write(repo.join(name), text).unwrap();
    }

    fn subjects(git: &Git, repo: &Path) -> Vec<String> {
        git_ok(git, repo, &["log", "--format=%s"]).lines().map(str::to_string).collect()
    }

    fn status(git: &Git, repo: &Path) -> String {
        git_ok(git, repo, &["status", "--porcelain=v1"])
    }

    /// `init`, then `a`, `b`, `c`, `d` on `main`, each adding its own file.
    fn four(git: &Git, dir: &Path) -> (std::path::PathBuf, Vec<String>) {
        let repo = init_repo(git, dir);
        let mut ids = Vec::new();
        for name in ["a", "b", "c", "d"] {
            write(&repo, &format!("{name}.txt"), &format!("{name}\n"));
            commit_all(git, &repo, name);
            ids.push(head(git, &repo));
        }
        (repo, ids)
    }

    /// The run's own commits made again by others: `c` by Ann long ago, `d` by Bo; their ids.
    fn by_others(git: &Git, repo: &Path, below: &str) -> (String, String) {
        git_ok(git, repo, &["reset", "-q", "--hard", below]);
        let mut made = Vec::new();
        for (name, author) in [("c", "--author=Ann <ann@x.invalid>"), ("d", "--author=Bo <bo@x.invalid>")] {
            write(repo, &format!("{name}.txt"), &format!("{name}\n"));
            git_ok(git, repo, &["add", "-A"]);
            git_ok(git, repo, &["commit", "-q", "-m", name, author, &format!("--date={OLD}")]);
            made.push(head(git, repo));
        }
        (made[0].clone(), made[1].clone())
    }

    /// When the commits of [`by_others`] were written, as git keeps it.
    const OLD: &str = "2001-02-03T04:05:06+07:00";
    const OLD_RAW: &str = "981147906 +0700";

    #[test]
    fn a_run_at_head_becomes_one_commit_and_the_work_stays() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (repo, ids) = four(&git, &tmp.path().join("repo"));
        let (c, d) = by_others(&git, &repo, &ids[1]);
        let tree = git_ok(&git, &repo, &["rev-parse", "HEAD^{tree}"]);
        // Staged, changed, untracked: none of it is touched.
        write(&repo, "a.txt", "staged\n");
        git_ok(&git, &repo, &["add", "a.txt"]);
        write(&repo, "b.txt", "changed\n");
        write(&repo, "new.txt", "new\n");
        let before = status(&git, &repo);

        let done = git.squash(&repo, &[d.clone(), c.clone()], "c and d\n\nboth  \n\n\n", &go().run()).unwrap();
        assert_eq!(done.made, done.head);
        assert_eq!(head(&git, &repo), done.head);
        assert_eq!(subjects(&git, &repo), ["c and d", "b", "a", "init"]);
        assert_eq!(git_ok(&git, &repo, &["rev-parse", "HEAD^{tree}"]), tree);
        assert_eq!(git_ok(&git, &repo, &["rev-parse", "HEAD~1"]), ids[1]);
        assert_eq!(git_ok(&git, &repo, &["log", "-1", "--format=%B"]), "c and d\n\nboth");
        // A new commit of whoever squashed, now: neither the oldest's author nor the newest's.
        assert_eq!(git_ok(&git, &repo, &["log", "-1", "--format=%an <%ae> %cn"]), "Test <test@example.invalid> Test");
        assert_ne!(git_ok(&git, &repo, &["log", "-1", "--format=%ad", "--date=raw"]), OLD_RAW);
        assert_eq!(status(&git, &repo), before);
        assert_eq!(git_ok(&git, &repo, &["diff", "--cached", "--name-only"]), "a.txt");
        for log in ["HEAD", "main"] {
            assert_eq!(git_ok(&git, &repo, &["reflog", "-1", "--format=%gs", log]), "squash: c and d");
        }
    }

    #[test]
    fn a_run_below_head_is_one_commit_and_what_came_after_is_made_again() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (repo, ids) = four(&git, &tmp.path().join("repo"));
        // Above the run: a commit of somebody else, a merge, and one more.
        write(&repo, "e.txt", "e\n");
        git_ok(&git, &repo, &["add", "e.txt"]);
        let body = "e by Bo\n\nWith a body.\n    Indented  \n\nCo-authored-by: Cy <cy@x.invalid>\n";
        git_ok(
            &git,
            &repo,
            &[
                "commit",
                "-q",
                "--cleanup=verbatim",
                "--author=Bo <bo@x.invalid>",
                "--date=2001-02-03T04:05:06+07:00",
                "-m",
                body,
            ],
        );
        let e = head(&git, &repo);
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        write(&repo, "s.txt", "s\n");
        commit_all(&git, &repo, "side");
        let side = head(&git, &repo);
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "merge side", "side"]);
        write(&repo, "f.txt", "f\n");
        commit_all(&git, &repo, "f");
        let old = head(&git, &repo);
        let tree = git_ok(&git, &repo, &["rev-parse", "HEAD^{tree}"]);
        let trees = |rev: &str| git_ok(&git, &repo, &["log", "--first-parent", "--format=%T", rev]);
        let above = trees(&format!("{}..{old}", ids[2]));

        let done = git.squash(&repo, &[ids[1].clone(), ids[2].clone()], "b and c", &go().run()).unwrap();
        assert_ne!(done.made, done.head);
        assert_eq!(head(&git, &repo), done.head);
        let first: Vec<String> =
            git_ok(&git, &repo, &["log", "--first-parent", "--format=%s"]).lines().map(str::to_string).collect();
        assert_eq!(first, ["f", "merge side", "e by Bo", "d", "b and c", "a", "init"]);
        assert_eq!(git_ok(&git, &repo, &["rev-parse", "HEAD^{tree}"]), tree);
        assert_eq!(trees(&format!("{}..HEAD", done.made)), above, "every commit above holds what it held");
        assert_eq!(git_ok(&git, &repo, &["rev-parse", &format!("{}^", done.made)]), ids[0]);
        // What was made again keeps its author, date and message, byte for byte.
        let e2 = git_ok(&git, &repo, &["rev-parse", "HEAD~2"]);
        let said = |rev: &str| git_ok(&git, &repo, &["log", "-1", "--format=%an|%ae|%ad|%B", "--date=raw", rev]);
        assert_eq!(said(&e2), said(&e));
        // The merge keeps its other parent.
        assert_eq!(git_ok(&git, &repo, &["rev-parse", "HEAD~1^2"]), side);
        assert_eq!(status(&git, &repo), "");
    }

    #[test]
    fn the_squashed_commit_is_by_the_git_profile_that_squashes() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (repo, ids) = four(&git, &tmp.path().join("repo"));
        let (c, d) = by_others(&git, &repo, &ids[1]);
        // Above the run, Bo's commit stays Bo's.
        write(&repo, "e.txt", "e\n");
        git_ok(&git, &repo, &["add", "e.txt"]);
        git_ok(&git, &repo, &["commit", "-q", "-m", "e", "--author=Bo <bo@x.invalid>", &format!("--date={OLD}")]);
        // As a Git profile's identity sets it, over the user's own settings.
        let pro = |name: &str, value: &str| (name.to_string(), value.to_string());
        let identity = ProcessIdentity {
            env: vec![
                pro("GIT_AUTHOR_NAME", "Pro"),
                pro("GIT_AUTHOR_EMAIL", "pro@x.invalid"),
                pro("GIT_COMMITTER_NAME", "Pro"),
                pro("GIT_COMMITTER_EMAIL", "pro@x.invalid"),
            ],
            ..ProcessIdentity::none()
        };
        let cancel = crate::CancelToken::new();
        let done = git.squash(&repo, &[c, d], "c and d", &WriteRun::new(&identity, &cancel)).unwrap();
        let said =
            |rev: &str| git_ok(&git, &repo, &["log", "-1", "--format=%an <%ae>|%cn <%ce>|%ad", "--date=raw", rev]);
        let made = said(&done.made);
        assert!(made.starts_with("Pro <pro@x.invalid>|Pro <pro@x.invalid>|"), "{made}");
        assert!(!made.ends_with(OLD_RAW), "{made}");
        assert_eq!(said("HEAD"), format!("Bo <bo@x.invalid>|Pro <pro@x.invalid>|{OLD_RAW}"));
    }

    #[test]
    fn the_first_commit_can_be_in_the_run() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (repo, ids) = four(&git, &tmp.path().join("repo"));
        let root = git_ok(&git, &repo, &["rev-list", "--max-parents=0", "HEAD"]);
        git.squash(&repo, &[root, ids[0].clone()], "start", &go().run()).unwrap();
        assert_eq!(subjects(&git, &repo), ["d", "c", "b", "start"]);
        assert_eq!(git_ok(&git, &repo, &["rev-list", "--count", "--max-parents=0", "HEAD"]), "1");
    }

    #[test]
    fn what_is_no_run_of_the_branchs_line_is_refused_and_nothing_moves() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (repo, ids) = four(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "-c", "side", &ids[0]]);
        write(&repo, "s.txt", "s\n");
        commit_all(&git, &repo, "side");
        let side = head(&git, &repo);
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        git_ok(&git, &repo, &["merge", "-q", "--no-ff", "-m", "merge side", "side"]);
        let merge = head(&git, &repo);
        let at = head(&git, &repo);
        let refused = |ids: &[&String], message: &str| {
            let ids: Vec<String> = ids.iter().map(|s| (*s).clone()).collect();
            let e = git.squash(&repo, &ids, message, &go().run()).unwrap_err();
            assert_eq!(e.code(), "invalid", "{e}");
            assert_eq!(head(&git, &repo), at);
        };
        refused(&[&ids[0], &ids[2]], "apart");
        refused(&[&ids[3], &side], "not on the line");
        refused(&[&ids[3], &merge], "a merge");
        refused(&[&ids[3]], "one");
        refused(&[&ids[2], &ids[3]], " \n\n ");
        refused(&[&ids[3], &ids[3]], "twice");
        git_ok(&git, &repo, &["switch", "-q", "--detach", "HEAD"]);
        refused(&[&ids[2], &ids[3]], "detached");
    }

    #[test]
    fn a_branch_whose_commits_are_signed_has_them_signed_or_nothing_moves() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (repo, ids) = four(&git, &tmp.path().join("repo"));
        let at = head(&git, &repo);
        git_ok(&git, &repo, &["config", "commit.gpgsign", "true"]);
        git_ok(&git, &repo, &["config", "gpg.program", "no-such-signing-program"]);
        let e = git.squash(&repo, &[ids[1].clone(), ids[2].clone()], "b and c", &go().run()).unwrap_err();
        assert!(e.to_string().contains("sign"), "{e}");
        assert_eq!(head(&git, &repo), at);
    }

    #[test]
    fn objects_and_messages_are_read_as_git_writes_them() {
        let id = |c: char| c.to_string().repeat(40);
        let object = format!(
            "tree {}\nparent {}\nparent {}\nauthor A B <a@x> 1700000000 +0100\ncommitter C <c@x> 1 +0000\nencoding ISO-8859-1\ngpgsig -----BEGIN\n line\n -----END\n\nsubject\n\nbody\n",
            id('a'),
            id('b'),
            id('c')
        );
        let r = raw(object.as_bytes()).unwrap();
        assert_eq!(
            (r.tree.as_str(), r.parents.len(), r.encoding.as_deref()),
            (id('a').as_str(), 2, Some("ISO-8859-1"))
        );
        assert_eq!(r.author, Some(Person { name: "A B".into(), email: "a@x".into(), date: "1700000000 +0100".into() }));
        assert_eq!(r.message, b"subject\n\nbody\n");
        let out = format!("{} commit {}\n{object}\n{} missing\n", id('d'), object.len(), id('e'));
        let read = batch(out.as_bytes());
        assert_eq!((read.len(), read[0].as_ref().map(|r| r.parents.len()), read[1].is_none()), (2, Some(2), true));
        assert!(person("A <a@x> soon +0100").is_none() && person("no email 1 +0000").is_none());
        assert_eq!(tidy("\n\n a  \r\n\r\n\r\nb\t\n\n"), " a\n\nb\n");
        assert_eq!(tidy(" \n\t\n"), "");
        assert!(plain_encoding("ISO-8859-1") && !plain_encoding("a b") && !plain_encoding(""));
    }
}
