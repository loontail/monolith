//! What a checkout is in the middle of, and the small facts around HEAD.

use std::io::{Read, Seek, SeekFrom};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::checks::{is_commit_id, plain_rev};
use crate::config::{Config, named_file};
use crate::graph::cut;
use crate::invocation::Kind;
use crate::run::{Git, GitError};
use crate::{RepoRoots, native_path};

/// An operation git has not finished.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InProgress {
    /// A merge, or a squash merge that waits for its commit.
    Merge {
        from: String,
        squash: bool,
    },
    /// `id`: the commit it stopped at, where git says.
    Rebase {
        branch: String,
        onto: String,
        step: u32,
        total: u32,
        subject: Option<String>,
        id: Option<String>,
    },
    /// `remaining` counts the commit it stopped at, `id`.
    CherryPick {
        subject: String,
        remaining: u32,
        id: Option<String>,
    },
    Revert {
        subject: String,
        remaining: u32,
        id: Option<String>,
    },
    /// Patches being applied.
    Am {
        step: u32,
        total: u32,
    },
    Bisect,
}

/// An entry of HEAD's reflog.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReflogLine {
    pub before: String,
    pub after: String,
    pub message: String,
}

/// The largest state file read.
const MAX_STATE: u64 = 64 << 10;
/// How much of the end of a reflog is read, and how much to find where a rebase began; entries
/// where it is a table.
const REFLOG_TAIL: u64 = 64 << 10;
const REBASE_TAIL: u64 = 2 << 20;
const REBASE_ENTRIES: u32 = 10_000;
/// Entries looked through for the branches checked out last, where the reflog is a table.
const RECENT_ENTRIES: u32 = 500;
/// The longest message handed on, in bytes; a longer one is not edited here.
const MAX_MESSAGE: usize = 64 << 10;
/// The longest subject handed on, in characters.
const MAX_SUBJECT: usize = 400;
/// How long "is it on a remote" may take; unknown counts as yes.
pub const PUSHED_LIMIT: Duration = Duration::from_secs(2);
/// Reflog entries looked through for a replaced commit.
const REWRITTEN_DEPTH: &str = "200";

/// A commit id as people read it.
pub fn short(oid: &str) -> String {
    oid.chars().take(7).collect()
}

pub(crate) fn small(path: &Path) -> Option<String> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_STATE {
        return None;
    }
    std::fs::read(path).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

fn word(path: &Path) -> Option<String> {
    small(path).map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
}

fn number(path: &Path) -> u32 {
    word(path).and_then(|t| t.parse().ok()).unwrap_or(0)
}

/// The first line of a message that is not a comment.
fn subject_line(text: &str) -> Option<String> {
    text.lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with('#')).map(|l| cut(l, MAX_SUBJECT))
}

/// The end of a file, from the start of a line.
fn tail(path: &Path, bytes: u64) -> Option<String> {
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(bytes);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::new();
    file.take(bytes).read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf).into_owned();
    Some(if start == 0 { text } else { text.split_once('\n').map(|(_, t)| t.to_string()).unwrap_or_default() })
}

/// The name in a merge message's subject: `Merge branch 'x' into y`.
fn merged_name(subject: &str) -> Option<String> {
    let rest = subject.strip_prefix("Merge ")?;
    let rest = rest.split(" into ").next().unwrap_or(rest);
    let names: Vec<&str> = rest.split('\'').skip(1).step_by(2).filter(|n| !n.is_empty()).collect();
    (!names.is_empty()).then(|| names.join(", "))
}

/// The lines of a sequencer's todo that still do something.
fn todo(text: &str) -> Vec<&str> {
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).collect()
}

impl Git {
    /// What the checkout is in the middle of, from the files git keeps while it is.
    pub fn in_progress(&self, roots: &RepoRoots) -> Result<Option<InProgress>, GitError> {
        let dir = &roots.git_dir;
        // The commit a rebase stopped at.
        let stopped = || word(&dir.join("REBASE_HEAD")).filter(|o| is_commit_id(o));
        let merging = dir.join("rebase-merge");
        if merging.is_dir() {
            let onto = word(&merging.join("onto")).unwrap_or_default();
            return Ok(Some(InProgress::Rebase {
                branch: self.rebased_branch(roots, word(&merging.join("head-name"))),
                onto: self.rebase_target(roots, &onto)?,
                step: number(&merging.join("msgnum")),
                total: number(&merging.join("end")),
                subject: small(&merging.join("message")).and_then(|t| subject_line(&t)),
                id: stopped(),
            }));
        }
        let applying = dir.join("rebase-apply");
        if applying.is_dir() {
            let (step, total) = (number(&applying.join("next")), number(&applying.join("last")));
            if applying.join("applying").exists() {
                return Ok(Some(InProgress::Am { step, total }));
            }
            let onto = word(&applying.join("onto")).unwrap_or_default();
            return Ok(Some(InProgress::Rebase {
                branch: self.rebased_branch(roots, word(&applying.join("head-name"))),
                onto: self.rebase_target(roots, &onto)?,
                step,
                total,
                subject: small(&applying.join("final-commit")).and_then(|t| subject_line(&t)),
                id: stopped(),
            }));
        }
        if let Some(head) = word(&dir.join("MERGE_HEAD")) {
            let named = small(&dir.join("MERGE_MSG")).and_then(|t| merged_name(t.lines().next().unwrap_or("")));
            let from = match named.filter(|n| !is_commit_id(n)) {
                Some(name) => name,
                None => self.name_of(roots, head.lines().next().unwrap_or(""))?,
            };
            return Ok(Some(InProgress::Merge { from, squash: false }));
        }
        let steps = small(&dir.join("sequencer").join("todo")).unwrap_or_default();
        let steps = todo(&steps);
        let remaining = u32::try_from(steps.len()).unwrap_or(u32::MAX).max(1);
        // A sequence whose stop was committed by hand: the next step names the kind.
        let next = steps.first().map(|l| {
            let mut words = l.splitn(3, ' ');
            let command = words.next().unwrap_or("");
            let id = words.next().unwrap_or("").to_string();
            let subject = words.next().unwrap_or("").trim_start_matches("# ").to_string();
            (matches!(command, "revert"), id, subject)
        });
        for (name, revert) in [("CHERRY_PICK_HEAD", false), ("REVERT_HEAD", true)] {
            let (subject, id) = match (word(&dir.join(name)), &next) {
                (Some(oid), _) if is_commit_id(&oid) => (self.subject_of(roots, &oid)?, Some(oid)),
                (None, Some((r, id, subject))) if *r == revert && !dir.join("CHERRY_PICK_HEAD").exists() => {
                    (subject.clone(), self.full_id(roots, id)?)
                }
                _ => continue,
            };
            return Ok(Some(match revert {
                true => InProgress::Revert { subject, remaining, id },
                false => InProgress::CherryPick { subject, remaining, id },
            }));
        }
        if dir.join("BISECT_LOG").exists() {
            return Ok(Some(InProgress::Bisect));
        }
        if let Some(text) = small(&dir.join("SQUASH_MSG")) {
            let from = text.lines().find_map(|l| l.strip_prefix("commit ")).map(short).unwrap_or_default();
            return Ok(Some(InProgress::Merge { from, squash: true }));
        }
        Ok(None)
    }

    fn rebased_branch(&self, roots: &RepoRoots, head_name: Option<String>) -> String {
        match head_name {
            Some(name) if name.starts_with("refs/heads/") => name["refs/heads/".len()..].to_string(),
            _ => word(&roots.git_dir.join("rebase-merge").join("orig-head"))
                .or_else(|| word(&roots.git_dir.join("rebase-apply").join("orig-head")))
                .map_or_else(|| "HEAD".to_string(), |o| short(&o)),
        }
    }

    /// What a rebase goes onto: the name it was given, else a ref there, else the commit.
    fn rebase_target(&self, roots: &RepoRoots, onto: &str) -> Result<String, GitError> {
        let started = tail(&roots.git_dir.join("logs").join("HEAD"), REFLOG_TAIL).and_then(|t| {
            t.lines().rev().find_map(|l| l.split_once(" (start): checkout ").map(|(_, n)| n.trim().to_string()))
        });
        match started {
            Some(name) if !name.is_empty() && !is_commit_id(&name) => {
                let short = ["refs/heads/", "refs/remotes/", "refs/tags/"].iter().find_map(|k| name.strip_prefix(k));
                Ok(short.unwrap_or(&name).to_string())
            }
            _ => self.name_of(roots, onto),
        }
    }

    /// A ref at a commit (a branch first), else the commit's first digits.
    fn name_of(&self, roots: &RepoRoots, oid: &str) -> Result<String, GitError> {
        if !is_commit_id(oid) {
            return Ok(short(oid));
        }
        let at = format!("--points-at={oid}");
        let out = self.run(
            &roots.top_level,
            &[
                "for-each-ref",
                "--count=1",
                "--format=%(refname:lstrip=2)",
                &at,
                "refs/heads",
                "refs/remotes",
                "refs/tags",
            ],
            Kind::Read,
        )?;
        let name = out.text();
        Ok(if out.success() && !name.is_empty() { name } else { short(oid) })
    }

    /// The whole id of a commit a sequencer's todo names, maybe by its first digits.
    fn full_id(&self, roots: &RepoRoots, id: &str) -> Result<Option<String>, GitError> {
        if is_commit_id(id) {
            return Ok(Some(id.to_string()));
        }
        if id.len() < 4 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Ok(None);
        }
        let named = format!("{id}^{{commit}}");
        let out =
            self.run(&roots.top_level, &["rev-parse", "--verify", "--quiet", "--end-of-options", &named], Kind::Read)?;
        Ok(out.success().then(|| out.text()).filter(|o| is_commit_id(o)))
    }

    fn subject_of(&self, roots: &RepoRoots, oid: &str) -> Result<String, GitError> {
        let out = self.run(&roots.top_level, &["log", "-1", "--format=%s", oid, "--"], Kind::Read)?;
        Ok(if out.success() { cut(&out.text(), MAX_SUBJECT) } else { short(oid) })
    }

    /// What to call a detached HEAD: the tag exactly there, else its first digits.
    pub fn detached_label(&self, dir: &Path, oid: &str) -> Result<String, GitError> {
        let out = self.run(dir, &["describe", "--tags", "--exact-match", "HEAD"], Kind::Read)?;
        let name = out.text();
        Ok(if out.success() && !name.is_empty() { name } else { short(oid) })
    }

    /// The whole message of HEAD; `None` when it is too long to be edited here.
    pub fn head_message(&self, dir: &Path) -> Result<Option<String>, GitError> {
        let mut bytes = Vec::new();
        let spec = self.read_spec(dir, &["log", "-1", "--no-decorate", "--format=%B", "HEAD", "--"]);
        let out = self.stream(spec, &mut |chunk| {
            bytes.extend_from_slice(chunk);
            if bytes.len() > MAX_MESSAGE { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
        })?;
        if bytes.len() > MAX_MESSAGE {
            return Ok(None);
        }
        out.ok()?;
        // Some programs commit Windows line ends.
        Ok(Some(String::from_utf8_lossy(&bytes).trim_end().replace("\r\n", "\n")))
    }

    /// The branch had `upstream` (a commit) once and left it: it was amended or rebased after a
    /// push.
    pub fn rewritten(&self, dir: &Path, branch: &str, upstream: &str) -> Result<bool, GitError> {
        let name = format!("refs/heads/{branch}");
        let out = self.run(dir, &["reflog", "show", "--format=%H", "-n", REWRITTEN_DEPTH, &name, "--"], Kind::Read)?;
        Ok(out.success() && out.text().lines().any(|l| l.trim() == upstream))
    }

    /// Commits of HEAD that the ref `other` does not have, and the other way round; `None`
    /// when there is no such ref.
    pub fn compared(&self, dir: &Path, other: &str) -> Result<Option<(u32, u32)>, GitError> {
        if !plain_rev(other) || other.contains("..") {
            return Err(GitError::Invalid("not a ref".into()));
        }
        self.left_right(dir, &format!("HEAD...{other}"))
    }

    /// Commits of `ours` that `theirs` does not have, and the other way round.
    pub fn apart(&self, dir: &Path, ours: &str, theirs: &str) -> Result<(u32, u32), GitError> {
        if !is_commit_id(ours) || !is_commit_id(theirs) {
            return Err(GitError::Invalid("not commit ids".into()));
        }
        let range = format!("{ours}...{theirs}");
        self.left_right(dir, &range)?.ok_or_else(|| crate::branch::gone(&range))
    }

    /// The two counts of a symmetric range; `None` where git knows no side of it.
    fn left_right(&self, dir: &Path, range: &str) -> Result<Option<(u32, u32)>, GitError> {
        let args = ["rev-list", "--left-right", "--count", "--end-of-options", range, "--"];
        let out = self.run(dir, &args, Kind::Read)?;
        if !out.success() {
            return Ok(None);
        }
        let text = out.text();
        let counts = text.split_once('\t').map(|(a, b)| (a.trim().parse(), b.trim().parse()));
        match counts {
            Some((Ok(ours), Ok(theirs))) => Ok(Some((ours, theirs))),
            _ => Err(GitError::Parse { command: "rev-list".into(), detail: "expected two counts".into() }),
        }
    }

    /// A remote branch holds the commit. Unknown (too slow) counts as yes.
    pub fn pushed(&self, dir: &Path, oid: &str) -> Result<bool, GitError> {
        self.pushed_within(dir, oid, PUSHED_LIMIT)
    }

    /// [`Self::pushed`], unknown (yes) after `limit`.
    pub fn pushed_within(&self, dir: &Path, oid: &str, limit: Duration) -> Result<bool, GitError> {
        if !is_commit_id(oid) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        let spec = self
            .read_spec(dir, &["for-each-ref", "--contains", oid, "--count=1", "--format=%(refname)", "refs/remotes"])
            .limit(limit);
        match self.execute(spec) {
            Ok(out) => Ok(!out.success() || !out.text().is_empty()),
            Err(GitError::Timeout(_)) => Ok(true),
            Err(e) => Err(e),
        }
    }

    /// The newest line of HEAD's reflog.
    pub fn last_reflog(&self, roots: &RepoRoots) -> Result<Option<ReflogLine>, GitError> {
        Ok(self.reflog(roots, REFLOG_TAIL, 2)?.into_iter().next())
    }

    /// The last lines of HEAD's reflog, newest first.
    pub(crate) fn head_reflog(&self, roots: &RepoRoots) -> Result<Vec<ReflogLine>, GitError> {
        self.reflog(roots, REFLOG_TAIL, 20)
    }

    /// The names HEAD was moved to and from by a checkout or a switch ("checkout: moving from main
    /// to topic"), newest first, each once, as HEAD's reflog says: branches, and the commits a
    /// detached HEAD was at.
    pub fn recent_checkouts(&self, roots: &RepoRoots) -> Result<Vec<String>, GitError> {
        let lines = self.reflog(roots, REFLOG_TAIL, RECENT_ENTRIES)?;
        Ok(moved_between(lines.iter().map(|l| l.message.as_str())))
    }

    /// The lines of HEAD's reflog, newest first: those in its last `bytes`, or `entries` of them
    /// where it is a table.
    fn reflog(&self, roots: &RepoRoots, bytes: u64, entries: u32) -> Result<Vec<ReflogLine>, GitError> {
        if !roots.common_dir.join("reftable").is_dir() {
            let text = tail(&roots.git_dir.join("logs").join("HEAD"), bytes).unwrap_or_default();
            return Ok(text.lines().rev().filter_map(reflog_line).collect());
        }
        let count = entries.to_string();
        let args = ["log", "-g", "-n", &count, "--format=%H%x00%gs", "HEAD", "--"];
        let out = self.run(&roots.top_level, &args, Kind::Read)?;
        let text = out.text();
        let lines: Vec<(&str, &str)> =
            text.lines().filter(|_| out.success()).filter_map(|l| l.split_once('\0')).collect();
        let before = |at: usize, after: &str| lines.get(at + 1).map_or("0".repeat(after.len()), |l| l.0.to_string());
        Ok(lines
            .iter()
            .enumerate()
            .map(|(at, (after, message))| ReflogLine {
                before: before(at, after),
                after: (*after).to_string(),
                message: (*message).to_string(),
            })
            .collect())
    }

    /// The commit HEAD was at before the last operation; a rebase is one, however often it moved
    /// HEAD.
    pub fn before_last_move(&self, roots: &RepoRoots) -> Result<Option<String>, GitError> {
        let lines = self.reflog(roots, REFLOG_TAIL, 2)?;
        let Some(last) = lines.first() else { return Ok(None) };
        let began = |lines: &[ReflogLine]| {
            let start = lines.iter().find(|l| rebase_step(&l.message) == Some("start"));
            start.map(|l| l.before.clone())
        };
        let before = match rebase_step(&last.message) {
            None => Some(last.before.clone()),
            Some(_) => match began(&lines) {
                None => began(&self.reflog(roots, REBASE_TAIL, REBASE_ENTRIES)?),
                found => found,
            },
        };
        Ok(before.filter(|id| id.bytes().any(|b| b != b'0')))
    }
}

/// Which step of a rebase a reflog message names: `pull --rebase origin main (start): …`,
/// `rebase (pick): …`, `rebase (finish): …`.
fn rebase_step(message: &str) -> Option<&str> {
    let head = message.split_once(": ").map_or(message, |(head, _)| head);
    let (action, step) = head.strip_suffix(')')?.rsplit_once(" (")?;
    matches!(action.split(' ').next(), Some("rebase" | "pull")).then_some(step)
}

/// The names checkouts moved HEAD between, newest first, each once: the one moved to before the
/// one moved from.
fn moved_between<'a>(messages: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for message in messages {
        // A name has no spaces: what stands before " to " is the one HEAD left.
        let Some((from, to)) = message.strip_prefix("checkout: moving from ").and_then(|m| m.split_once(" to ")) else {
            continue;
        };
        for name in [to.trim_end(), from] {
            if !name.is_empty() && !name.contains(' ') && !names.iter().any(|n| n == name) {
                names.push(name.to_string());
            }
        }
    }
    names
}

/// `<before> <after> <who> <time> <zone>\t<message>`.
fn reflog_line(line: &str) -> Option<ReflogLine> {
    let (facts, message) = line.split_once('\t').unwrap_or((line, ""));
    let mut words = facts.split(' ');
    let (before, after) = (words.next()?, words.next()?);
    (is_commit_id(before) && is_commit_id(after)).then(|| ReflogLine {
        before: before.to_string(),
        after: after.to_string(),
        message: message.to_string(),
    })
}

/// What starts a comment line in a message git prepared.
fn comment_start(config: &Config) -> String {
    for key in ["core.commentstring", "core.commentchar"] {
        if let Some(c) = config.get(key).filter(|c| !c.is_empty() && !c.eq_ignore_ascii_case("auto")) {
            return c.to_string();
        }
    }
    "#".to_string()
}

fn without_comments(text: &str, start: &str) -> Option<String> {
    let lines: Vec<&str> = text.lines().filter(|l| !l.starts_with(start)).collect();
    let text = lines.join("\n").trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// The message git prepared for the commit that concludes what is in progress; comment lines
/// are dropped.
pub fn prepared_message(roots: &RepoRoots, config: &Config) -> Option<String> {
    let dir = &roots.git_dir;
    let start = comment_start(config);
    ["rebase-merge/message", "rebase-apply/final-commit", "MERGE_MSG", "SQUASH_MSG"]
        .into_iter()
        .find_map(|name| small(&dir.join(native_path(name))).and_then(|t| without_comments(&t, &start)))
}

/// Where `commit.template` points: a file, resolved as git resolves it (`~`, or from the top
/// level). Not one that the repository's own settings put on another computer.
pub fn template_path(roots: &RepoRoots, config: &Config, home: Option<&Path>) -> Option<PathBuf> {
    if config.names_far_file("commit.template", &roots.top_level, home) {
        return None;
    }
    named_file(config.get("commit.template")?, &roots.top_level, home)
}

/// The text of a template, its comment lines dropped.
pub fn template_text(path: &Path, config: &Config) -> Option<String> {
    without_comments(&small(path)?, &comment_start(config))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::checkout::Probe;
    use crate::testing::{commit_all, conflict, git, git_ok, git_try, head, init_repo};

    fn roots(git: &Git, dir: &Path) -> RepoRoots {
        match git.probe(dir).unwrap() {
            Probe::Checkout(c) => c.roots.clone(),
            p => panic!("{p:?}"),
        }
    }

    fn state(git: &Git, dir: &Path) -> Option<InProgress> {
        git.in_progress(&roots(git, dir)).unwrap()
    }

    fn message(git: &Git, dir: &Path) -> Option<String> {
        let c = git.checkout(dir).unwrap();
        prepared_message(&c.roots, &c.config)
    }

    #[test]
    fn a_merge_is_named_and_brings_its_message() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = conflict(&git, &tmp.path().join("repo"));
        assert_eq!(state(&git, &repo), None);
        assert_eq!(message(&git, &repo), None);
        assert!(!git_try(&git, &repo, &["merge", "side"]));
        assert_eq!(state(&git, &repo), Some(InProgress::Merge { from: "side".into(), squash: false }));
        assert_eq!(message(&git, &repo).as_deref(), Some("Merge branch 'side'"), "without the conflict list");
        git_ok(&git, &repo, &["merge", "--abort"]);
        // A message of one's own: the commit's branch names it.
        assert!(!git_try(&git, &repo, &["merge", "-m", "my words", "side"]));
        assert_eq!(state(&git, &repo), Some(InProgress::Merge { from: "side".into(), squash: false }));
        git_ok(&git, &repo, &["merge", "--abort"]);
        assert!(!git_try(&git, &repo, &["merge", "--squash", "side"]));
        assert!(matches!(state(&git, &repo), Some(InProgress::Merge { squash: true, from }) if from.len() == 7));
        assert!(message(&git, &repo).unwrap().starts_with("Squashed commit of the following"));
    }

    #[test]
    fn a_rebase_says_branch_target_step_and_where_it_stopped() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = conflict(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "side"]);
        std::fs::write(repo.join("g.txt"), "g\n").unwrap();
        commit_all(&git, &repo, "second of side");
        assert!(!git_try(&git, &repo, &["rebase", "main"]));
        assert_eq!(
            state(&git, &repo),
            Some(InProgress::Rebase {
                branch: "side".into(),
                onto: "main".into(),
                step: 1,
                total: 2,
                subject: Some("side change".into()),
                id: Some(git_ok(&git, &repo, &["rev-parse", "side~1"])),
            })
        );
        assert_eq!(message(&git, &repo).as_deref(), Some("side change"));
        git_ok(&git, &repo, &["rebase", "--abort"]);
        // Onto a commit: the ref there names it.
        let main = git_ok(&git, &repo, &["rev-parse", "main"]);
        assert!(!git_try(&git, &repo, &["rebase", &main]));
        assert!(matches!(state(&git, &repo), Some(InProgress::Rebase { onto, .. }) if onto == "main"));
        git_ok(&git, &repo, &["rebase", "--abort"]);
        assert!(!git_try(&git, &repo, &["rebase", "--apply", "main"]));
        assert!(matches!(
            state(&git, &repo),
            Some(InProgress::Rebase { branch, step: 1, total: 2, .. }) if branch == "side"
        ));
        git_ok(&git, &repo, &["rebase", "--abort"]);
        assert_eq!(state(&git, &repo), None);
    }

    #[test]
    fn picks_reverts_patches_and_a_bisect() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = conflict(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["switch", "-q", "side"]);
        std::fs::write(repo.join("g.txt"), "g\n").unwrap();
        commit_all(&git, &repo, "add g");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        assert!(!git_try(&git, &repo, &["cherry-pick", "side~1", "side"]));
        let first = git_ok(&git, &repo, &["rev-parse", "side~1"]);
        assert_eq!(
            state(&git, &repo),
            Some(InProgress::CherryPick { subject: "side change".into(), remaining: 2, id: Some(first.clone()) })
        );
        assert_eq!(message(&git, &repo).as_deref(), Some("side change"));
        // The stop was committed by hand: the rest is still there, the list's first step by its
        // first digits.
        std::fs::write(repo.join("f.txt"), "a\nboth\nc\n").unwrap();
        git_ok(&git, &repo, &["commit", "-qam", "by hand"]);
        assert!(matches!(state(&git, &repo), Some(InProgress::CherryPick { id: Some(id), .. }) if id == first));
        git_ok(&git, &repo, &["cherry-pick", "--abort"]);
        git_ok(&git, &repo, &["reset", "-q", "--hard", "HEAD"]);

        std::fs::write(repo.join("f.txt"), "a\nthird\nc\n").unwrap();
        commit_all(&git, &repo, "third");
        assert!(!git_try(&git, &repo, &["revert", "--no-edit", "HEAD~1"]));
        let reverted = git_ok(&git, &repo, &["rev-parse", "HEAD~1"]);
        assert!(
            matches!(state(&git, &repo), Some(InProgress::Revert { remaining: 1, id: Some(id), .. }) if id == reverted)
        );
        git_ok(&git, &repo, &["revert", "--abort"]);

        let patches = tmp.path().join("patches");
        git_ok(&git, &repo, &["format-patch", "-q", "-o", &patches.display().to_string(), "main..side"]);
        let first = std::fs::read_dir(&patches).unwrap().map(|e| e.unwrap().path()).min().unwrap();
        assert!(!git_try(&git, &repo, &["am", &first.display().to_string()]));
        assert_eq!(state(&git, &repo), Some(InProgress::Am { step: 1, total: 1 }));
        git_ok(&git, &repo, &["am", "--abort"]);
        git_ok(&git, &repo, &["bisect", "start"]);
        assert_eq!(state(&git, &repo), Some(InProgress::Bisect));
        git_ok(&git, &repo, &["bisect", "reset"]);
        assert_eq!(state(&git, &repo), None);
    }

    #[test]
    fn head_is_labelled_by_its_tag_and_its_last_move_is_known() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let first = head(&git, &repo);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "second\n\nThe body.");
        assert_eq!(git.head_message(&repo).unwrap().as_deref(), Some("second\n\nThe body."));
        let line = git.last_reflog(&roots(&git, &repo)).unwrap().unwrap();
        assert_eq!((line.before.as_str(), line.message.as_str()), (first.as_str(), "commit: second"));
        assert_eq!(line.after, head(&git, &repo));
        assert_eq!(git.detached_label(&repo, &line.after).unwrap(), short(&line.after));
        git_ok(&git, &repo, &["tag", "v1.2"]);
        assert_eq!(git.detached_label(&repo, &line.after).unwrap(), "v1.2");
        // Another program's line ends.
        let crlf = "third\r\n\r\nBody\r\nmore\r\n";
        git_ok(&git, &repo, &["commit", "-q", "--allow-empty", "--cleanup=verbatim", "-m", crlf]);
        assert_eq!(git.head_message(&repo).unwrap().as_deref(), Some("third\n\nBody\nmore"));
    }

    #[test]
    fn rewritten_and_pushed_commits() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "pushed");
        let pushed = head(&git, &repo);
        // The answer itself, not the 2 s after which a busy machine's "unknown" counts as yes.
        let on_remote = |oid: &str| git.pushed_within(&repo, oid, crate::READ_TIMEOUT).unwrap();
        assert!(!on_remote(&pushed));
        git_ok(&git, &repo, &["update-ref", "refs/remotes/origin/main", &pushed]);
        assert!(on_remote(&pushed));
        assert!(git.rewritten(&repo, "main", &pushed).unwrap(), "it is in the branch's own reflog");
        git_ok(&git, &repo, &["commit", "-q", "--amend", "-m", "amended"]);
        assert!(git.rewritten(&repo, "main", &pushed).unwrap());
        assert!(!on_remote(&head(&git, &repo)));
        // Somebody else's commit was never this branch's.
        assert!(!git.rewritten(&repo, "main", &"1".repeat(40)).unwrap());
        assert!(!git.rewritten(&repo, "nope", &pushed).unwrap());
    }

    #[test]
    fn head_is_compared_with_any_ref() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let base = head(&git, &repo);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &repo, "theirs");
        git_ok(&git, &repo, &["update-ref", "refs/remotes/origin/topic", "HEAD"]);
        git_ok(&git, &repo, &["reset", "-q", "--hard", &base]);
        for n in 0..2 {
            std::fs::write(repo.join("b.txt"), n.to_string()).unwrap();
            commit_all(&git, &repo, "ours");
        }
        assert_eq!(git.compared(&repo, "refs/remotes/origin/topic").unwrap(), Some((2, 1)));
        assert_eq!(git.compared(&repo, "refs/heads/main").unwrap(), Some((0, 0)));
        assert_eq!(git.compared(&repo, "refs/remotes/origin/none").unwrap(), None);
        for bad in ["", "-x", "a..b"] {
            assert!(git.compared(&repo, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn templates_and_comment_lines() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let c = git.checkout(&repo).unwrap();
        assert_eq!(template_path(&c.roots, &c.config, None), None);
        std::fs::write(repo.join("template.txt"), "# a comment\n\nWhy:\n# more\n").unwrap();
        git_ok(&git, &repo, &["config", "commit.template", "template.txt"]);
        let c = git.checkout(&repo).unwrap();
        let path = template_path(&c.roots, &c.config, None).unwrap();
        assert!(crate::same_path(&path, &repo.join("template.txt")));
        assert_eq!(template_text(&path, &c.config).as_deref(), Some("Why:"));
        git_ok(&git, &repo, &["config", "commit.template", "~/t.txt"]);
        let c = git.checkout(&repo).unwrap();
        assert_eq!(template_path(&c.roots, &c.config, Some(Path::new("H"))), Some(Path::new("H").join("t.txt")));
        git_ok(&git, &repo, &["config", "core.commentChar", ";"]);
        let c = git.checkout(&repo).unwrap();
        assert_eq!(
            template_text(&repo.join("template.txt"), &c.config).as_deref(),
            Some("# a comment\n\nWhy:\n# more")
        );
    }

    #[test]
    fn merge_subjects_name_what_is_merged() {
        for (subject, name) in [
            ("Merge branch 'side'", Some("side")),
            ("Merge branch 'a/b' into main", Some("a/b")),
            ("Merge remote-tracking branch 'origin/x'", Some("origin/x")),
            ("Merge tag 'v1' of https://host/r", Some("v1")),
            ("Merge branches 'a' and 'b'", Some("a, b")),
            ("my words", None),
            ("Merge it", None),
        ] {
            assert_eq!(merged_name(subject).as_deref(), name, "{subject}");
        }
        assert_eq!(reflog_line("nonsense"), None);
    }

    #[test]
    fn checkouts_name_the_branches_moved_between_newest_first() {
        let messages = [
            "checkout: moving from topic to main",
            "commit: work",
            "checkout: moving from main to topic",
            "checkout: moving from 1a2b3c4 to fix",
            "checkout: moving from fix to",
            "rebase (finish): returning to refs/heads/topic",
        ];
        assert_eq!(moved_between(messages.into_iter()), ["main", "topic", "fix", "1a2b3c4"]);

        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        for branch in ["a", "b"] {
            git_ok(&git, &repo, &["branch", branch]);
        }
        for to in ["a", "main", "b"] {
            git_ok(&git, &repo, &["switch", "-q", to]);
        }
        assert_eq!(git.recent_checkouts(&roots(&git, &repo)).unwrap(), ["b", "main", "a"]);
    }
}
