//! Taking operations back (docs/design/redesign/git.md 6.7): HEAD moved without touching anybody's
//! work, and what HEAD's reflog says was done outside.
//!
//! Never `--hard`, never `clean`. Git itself refuses where somebody worked on a file that would
//! change; what it would write over without a word (ignored files) is looked for here.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::checkout::Checkout;
use crate::checks::{is_commit_id, plain_ref_name};
use crate::index::IndexEntry;
use crate::invocation::Kind;
use crate::run::{Git, GitError, WriteRun};
use crate::sequence::Reset;
use crate::state::ReflogLine;

/// Where HEAD stands: on a branch (unborn without a commit), or on a commit alone.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Head {
    pub branch: Option<String>,
    pub oid: Option<String>,
}

/// What moved HEAD outside, as its reflog says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OutsideKind {
    Commit,
    Amend,
    Merge,
    Pull,
    Rebase,
    CherryPick,
    Revert,
    Reset,
    Switch,
}

/// HEAD's last move, made by something else than Monolith.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outside {
    pub kind: OutsideKind,
    pub before: Head,
    /// What it is called: the commit's subject, what was merged or moved to, the branch left.
    pub label: String,
}

/// What a reflog line names: after its colon, or for a merge the merged name.
fn label_of(kind: OutsideKind, message: &str, from: Option<&str>) -> String {
    let (action, said) = message.split_once(": ").unwrap_or((message, ""));
    match kind {
        OutsideKind::Switch => from.unwrap_or_default().to_string(),
        OutsideKind::Merge if action.starts_with("merge ") => action["merge ".len()..].to_string(),
        OutsideKind::Reset => said.strip_prefix("moving to ").unwrap_or(said).to_string(),
        OutsideKind::Pull | OutsideKind::Rebase => action.split(" (").next().unwrap_or(action).to_string(),
        _ => said.to_string(),
    }
}

fn nothing(oid: &str) -> bool {
    oid.bytes().all(|b| b == b'0')
}

/// The kind a reflog message names, and, for a checkout, where it came from.
fn named(message: &str) -> Option<(OutsideKind, Option<&str>)> {
    let action = message.split_once(": ").map_or(message, |(action, _)| action);
    if let Some(moved) = message.strip_prefix("checkout: moving from ") {
        return Some((OutsideKind::Switch, moved.split_once(" to ").map(|(from, _)| from)));
    }
    let kind = match action.split(' ').next()? {
        "commit" => match action {
            "commit" | "commit (initial)" => OutsideKind::Commit,
            "commit (amend)" => OutsideKind::Amend,
            "commit (merge)" => OutsideKind::Merge,
            "commit (cherry-pick)" => OutsideKind::CherryPick,
            _ => return None,
        },
        "merge" => OutsideKind::Merge,
        "rebase" if action.ends_with("(finish)") => OutsideKind::Rebase,
        "pull" if action.ends_with("(finish)") => OutsideKind::Rebase,
        // Any other step of one: it is not over, or it left no line of its end.
        "rebase" => return None,
        "pull" if action.ends_with(')') => return None,
        "pull" => OutsideKind::Pull,
        "cherry-pick" => OutsideKind::CherryPick,
        "revert" => OutsideKind::Revert,
        "reset" if message.starts_with("reset: moving to ") => OutsideKind::Reset,
        _ => return None,
    };
    Some((kind, None))
}

impl Git {
    /// Where HEAD stands now.
    pub fn head_of(&self, dir: &Path) -> Result<Head, GitError> {
        Ok(Head { branch: self.current_branch(dir)?, oid: self.commit_of(dir, "HEAD")? })
    }

    /// What was done last that moved HEAD to where it is, when that can be taken back.
    pub fn outside(&self, checkout: &Checkout, head: &Head) -> Result<Option<Outside>, GitError> {
        let Some(oid) = &head.oid else { return Ok(None) };
        let lines = self.head_reflog(&checkout.roots)?;
        // A stash writes one that moves nothing.
        let moves = |l: &&ReflogLine| l.before != l.after || !l.message.starts_with("reset: moving to ");
        let Some(last) = lines.iter().find(moves).filter(|l| l.after == *oid) else { return Ok(None) };
        let Some((kind, from)) = named(&last.message) else { return Ok(None) };
        let dir = &checkout.roots.top_level;
        let before = match kind {
            OutsideKind::Switch => match from {
                Some(from) if is_commit_id(from) => Head { branch: None, oid: Some(from.to_string()) },
                Some(from) if plain_ref_name(from) && self.branch_exists(dir, from)? => {
                    Head { branch: Some(from.to_string()), oid: self.ref_oid(dir, &format!("refs/heads/{from}"))? }
                }
                _ => return Ok(None),
            },
            OutsideKind::Rebase => {
                // HEAD went through every step; the branch moved once.
                let Some(branch) = &head.branch else { return Ok(None) };
                let name = format!("refs/heads/{branch}@{{1}}");
                let args = ["rev-parse", "--verify", "--quiet", "--end-of-options", &name];
                let out = self.run(dir, &args, Kind::Read)?;
                let was = Some(out.text()).filter(|id| out.success() && is_commit_id(id));
                let Some(was) = was else { return Ok(None) };
                Head { branch: head.branch.clone(), oid: Some(was) }
            }
            _ => {
                let was = Some(last.before.clone()).filter(|id| !nothing(id));
                if was.is_none() && kind != OutsideKind::Commit {
                    return Ok(None);
                }
                Head { branch: head.branch.clone(), oid: was }
            }
        };
        let label = label_of(kind, &last.message, from);
        Ok(Some(Outside { kind, before, label }))
    }

    /// Moves HEAD to a commit; files that differ between here and there go along, all others stay,
    /// staged ones staged. `Err` with git's words where somebody worked on one of the first;
    /// `Ok(paths)` where something git does not know is in the way: nothing happened then.
    pub fn keep_move(&self, checkout: &Checkout, oid: &str, run: &WriteRun<'_>) -> Result<Vec<String>, GitError> {
        let dir = &checkout.roots.top_level;
        let blocked = self.in_the_way(checkout, oid)?;
        if !blocked.is_empty() {
            return Ok(blocked);
        }
        let Some(head) = self.commit_of(dir, "HEAD")? else {
            return Err(GitError::Invalid("there is no commit yet".into()));
        };
        let staged: Vec<(String, Option<IndexEntry>)> =
            self.index_differences(dir, &head)?.into_iter().map(|d| (d.path, d.index)).collect();
        self.reset(dir, Reset::Keep, oid, run)?;
        // The reset unstages everything.
        self.put_index(dir, &staged, run)?;
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;
    use crate::testing::{commit_all, conflict, git, git_ok, git_try, go, head, init_repo};

    fn write(repo: &Path, name: &str, text: &str) {
        std::fs::create_dir_all(repo.join(name).parent().unwrap()).unwrap();
        std::fs::write(repo.join(name), text).unwrap();
    }

    fn read(repo: &Path, name: &str) -> String {
        std::fs::read_to_string(repo.join(name)).unwrap()
    }

    fn codes(git: &Git, repo: &Path) -> Vec<String> {
        let s = git.status(repo).unwrap();
        let all = s.changed.iter().map(|c| format!("{} {}", c.code, c.path));
        all.chain(s.untracked.iter().map(|p| format!("?? {p}"))).collect()
    }

    #[test]
    fn head_moves_and_nothing_of_anybody_moves_with_it() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        write(&repo, "other.txt", "1\n2\n3\n");
        write(&repo, "gone.txt", "gone\n");
        commit_all(&git, &repo, "base");
        let before = head(&git, &repo);
        write(&repo, "README.md", "# second\n");
        write(&repo, "second.txt", "second\n");
        commit_all(&git, &repo, "second");
        let after = head(&git, &repo);
        // Staged, partly staged, staged new, staged as deleted, only in the work tree, untracked.
        write(&repo, "other.txt", "staged\n2\n3\n");
        write(&repo, "staged-new.txt", "new\n");
        git_ok(&git, &repo, &["add", "other.txt", "staged-new.txt"]);
        git_ok(&git, &repo, &["rm", "-q", "gone.txt"]);
        write(&repo, "other.txt", "staged\n2\nwork\n");
        write(&repo, "src/lib.rs", "work\n");
        write(&repo, "untracked.txt", "u\n");
        let mine = codes(&git, &repo);
        let index = git_ok(&git, &repo, &["ls-files", "--stage", "other.txt", "staged-new.txt", "gone.txt"]);
        let c = git.checkout(&repo).unwrap();
        assert!(git.keep_move(&c, &before, &go().run()).unwrap().is_empty());
        assert_eq!((head(&git, &repo), codes(&git, &repo)), (before.clone(), mine.clone()));
        assert_eq!(git_ok(&git, &repo, &["ls-files", "--stage", "other.txt", "staged-new.txt", "gone.txt"]), index);
        assert!(!repo.join("second.txt").exists() && read(&repo, "README.md") == "# test\n");
        // And forward again.
        assert!(git.keep_move(&c, &after, &go().run()).unwrap().is_empty());
        assert_eq!((head(&git, &repo), codes(&git, &repo)), (after.clone(), mine));
        assert_eq!(read(&repo, "other.txt"), "staged\n2\nwork\n");
        // Where somebody worked on a file that would change git refuses.
        write(&repo, "README.md", "# mine\n");
        let refused = git.keep_move(&c, &before, &go().run()).unwrap_err();
        assert!(matches!(&refused, GitError::Failed { stderr, .. } if stderr.contains("not uptodate")), "{refused}");
        assert_eq!((head(&git, &repo), read(&repo, "README.md").as_str()), (after, "# mine\n"));
    }

    #[test]
    fn an_ignored_file_in_the_way_is_not_written_over() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        write(&repo, "app.local", "tracked once\n");
        git_ok(&git, &repo, &["add", "-f", "app.local"]);
        git_ok(&git, &repo, &["commit", "-q", "-m", "tracked"]);
        let before = head(&git, &repo);
        git_ok(&git, &repo, &["rm", "-q", "app.local"]);
        git_ok(&git, &repo, &["commit", "-q", "-m", "not any more"]);
        write(&repo, "app.local", "mine, and nowhere else\n");
        let c = git.checkout(&repo).unwrap();
        assert_eq!(git.keep_move(&c, &before, &go().run()).unwrap(), ["app.local"]);
        assert_eq!(read(&repo, "app.local"), "mine, and nowhere else\n");
        // Git alone would have lost it.
        assert!(git_try(&git, &repo, &["reset", "-q", "--keep", &before]));
        assert_eq!(read(&repo, "app.local"), "tracked once\n");
    }

    #[test]
    fn what_was_done_outside_is_read_from_the_reflog() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = conflict(&git, &tmp.path().join("repo"));
        let last = || {
            let c = git.checkout(&repo).unwrap();
            git.outside(&c, &git.head_of(&repo).unwrap()).unwrap()
        };
        let on = |oid: &str| Head { branch: Some("main".into()), oid: Some(oid.into()) };
        let check = |kind: OutsideKind, before: Head| {
            let found = last().unwrap();
            assert_eq!((found.kind, found.before), (kind, before));
        };
        let parent = git_ok(&git, &repo, &["rev-parse", "HEAD~1"]);
        check(OutsideKind::Commit, on(&parent));
        let at = head(&git, &repo);
        git_ok(&git, &repo, &["commit", "-q", "--amend", "-m", "another"]);
        check(OutsideKind::Amend, on(&at));
        let at = head(&git, &repo);
        // A stash leaves a line that moves nothing.
        write(&repo, "README.md", "# stash\n");
        git_ok(&git, &repo, &["stash", "-q"]);
        check(OutsideKind::Amend, on(&git_ok(&git, &repo, &["rev-parse", "HEAD@{2}"])));
        git_ok(&git, &repo, &["stash", "drop", "-q"]);
        git_ok(&git, &repo, &["merge", "-q", "-X", "ours", "--no-ff", "-m", "m", "side"]);
        check(OutsideKind::Merge, on(&at));
        assert_eq!(last().unwrap().label, "side");
        git_ok(&git, &repo, &["reset", "-q", "--hard", &at]);
        check(OutsideKind::Reset, on(&git_ok(&git, &repo, &["rev-parse", "HEAD@{1}"])));
        git_ok(&git, &repo, &["switch", "-q", "side"]);
        check(OutsideKind::Switch, on(&at));
        assert_eq!(last().unwrap().label, "main");
        git_ok(&git, &repo, &["switch", "-q", "--detach", "main"]);
        let side = git_ok(&git, &repo, &["rev-parse", "side"]);
        check(OutsideKind::Switch, Head { branch: Some("side".into()), oid: Some(side) });
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        check(OutsideKind::Switch, Head { branch: None, oid: Some(at.clone()) });
        // A merge that is concluded by hand.
        assert!(!git_try(&git, &repo, &["merge", "-q", "side"]));
        write(&repo, "f.txt", "both\n");
        git_ok(&git, &repo, &["add", "-A"]);
        git_ok(&git, &repo, &["commit", "-q", "-m", "merged"]);
        check(OutsideKind::Merge, on(&at));
        git_ok(&git, &repo, &["reset", "-q", "--hard", &at]);
        // A rebase of two commits is one move of the branch.
        write(&repo, "x.txt", "x\n");
        commit_all(&git, &repo, "x");
        let tip = head(&git, &repo);
        assert!(git_try(&git, &repo, &["rebase", "-q", "-X", "theirs", "side"]));
        check(OutsideKind::Rebase, on(&tip));
        let at = head(&git, &repo);
        git_ok(&git, &repo, &["revert", "--no-edit", "HEAD"]);
        check(OutsideKind::Revert, on(&at));
        let at = head(&git, &repo);
        git_ok(&git, &repo, &["cherry-pick", "HEAD~1"]);
        check(OutsideKind::CherryPick, on(&at));
        // What is not over, or is nothing of these, is nothing to take back.
        assert!(!git_try(&git, &repo, &["rebase", "--exec", "exit 1", "HEAD~1"]));
        assert_eq!(last(), None);
        git_ok(&git, &repo, &["rebase", "--abort"]);
        git_ok(&git, &repo, &["update-ref", "-m", "somehow", "HEAD", &tip]);
        assert_eq!(last(), None);
        // The very first commit.
        let fresh = tmp.path().join("fresh");
        std::fs::create_dir_all(&fresh).unwrap();
        git_ok(&git, &fresh, &["init", "-q", "-b", "main"]);
        let c = git.checkout(&fresh).unwrap();
        assert_eq!(git.outside(&c, &git.head_of(&fresh).unwrap()).unwrap(), None);
        git_ok(&git, &fresh, &["commit", "-q", "--allow-empty", "-m", "first"]);
        let c = git.checkout(&fresh).unwrap();
        let first = git.outside(&c, &git.head_of(&fresh).unwrap()).unwrap().unwrap();
        let unborn = Head { branch: Some("main".into()), oid: None };
        assert_eq!(first, Outside { kind: OutsideKind::Commit, before: unborn, label: "first".into() });
    }
}
