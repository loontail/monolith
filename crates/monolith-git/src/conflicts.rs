//! A file in conflict: its sides, and what they are called (docs/design/redesign/git.md 6.9).

use crate::checkout::Checkout;
use crate::checks::plain_path;
use crate::invocation::Kind;
use crate::run::{Git, GitError};
use crate::state::InProgress;
use crate::status::ConflictKind;

/// One side of a conflict.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Side {
    pub exists: bool,
    pub binary: bool,
    pub size: u64,
}

/// A path in conflict.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Conflict {
    pub kind: ConflictKind,
    pub base: Option<Side>,
    pub current: Side,
    pub incoming: Side,
}

/// The largest side looked into for zero bytes; a larger one counts as binary.
const MAX_SIDE: u64 = 16 << 20;
/// Where git looks for zero bytes.
const SNIFF: usize = 8_000;

const NO_SIDE: Side = Side { exists: false, binary: false, size: 0 };

/// What the sides are called: `(current, incoming)`. In a rebase the current side is the branch
/// rebased onto and the incoming one the commit being applied. With nothing in progress it is a
/// stash that did not fit; `stash` is its message.
pub fn side_names(branch: &str, state: Option<&InProgress>, stash: Option<&str>) -> (String, String) {
    let quoted = |s: &str| format!("\u{201c}{s}\u{201d}");
    let (current, incoming) = match state {
        Some(InProgress::Merge { from, .. }) => (branch, from.clone()),
        Some(InProgress::Rebase { onto, subject, .. }) => {
            (onto.as_str(), subject.as_deref().map(quoted).unwrap_or_default())
        }
        Some(InProgress::CherryPick { subject, .. } | InProgress::Revert { subject, .. }) => (branch, quoted(subject)),
        Some(InProgress::Am { .. }) => (branch, "The patch".to_string()),
        Some(InProgress::Bisect) | None => ("Your branch", stash.unwrap_or("The stash").to_string()),
    };
    (current.to_string(), incoming)
}

impl Git {
    /// The sides of a path in conflict, or `None` when it is in none.
    pub fn conflict(&self, checkout: &Checkout, path: &str) -> Result<Option<Conflict>, GitError> {
        if !plain_path(path) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        let top = &checkout.roots.top_level;
        let out = self.read(top, &["--literal-pathspecs", "ls-files", "-u", "-z", "--", path])?;
        // `mode id stage<TAB>path`.
        let mut stages: [Option<String>; 3] = [None, None, None];
        for entry in out.split(|b| *b == 0) {
            let text = String::from_utf8_lossy(entry);
            let Some((facts, named)) = text.split_once('\t') else { continue };
            let mut facts = facts.split(' ');
            if let (Some(id), Some(Ok(stage))) = (facts.nth(1), facts.next().map(str::parse::<usize>))
                && named == path
                && (1..=3).contains(&stage)
            {
                stages[stage - 1] = Some(id.to_string());
            }
        }
        let kind = match (stages[0].is_some(), stages[1].is_some(), stages[2].is_some()) {
            (true, true, true) => ConflictKind::BothChanged,
            (false, true, true) => ConflictKind::BothAdded,
            (true, false, false) => ConflictKind::BothDeleted,
            (true, false, true) => ConflictKind::DeletedByUs,
            (true, true, false) => ConflictKind::DeletedByThem,
            (false, true, false) => ConflictKind::AddedByUs,
            (false, false, true) => ConflictKind::AddedByThem,
            (false, false, false) => return Ok(None),
        };
        let side = |id: &Option<String>| -> Result<Option<Side>, GitError> {
            match id {
                Some(id) => self.side(checkout, id).map(Some),
                None => Ok(None),
            }
        };
        Ok(Some(Conflict {
            kind,
            base: side(&stages[0])?,
            current: side(&stages[1])?.unwrap_or(NO_SIDE),
            incoming: side(&stages[2])?.unwrap_or(NO_SIDE),
        }))
    }

    fn side(&self, checkout: &Checkout, id: &str) -> Result<Side, GitError> {
        let top = &checkout.roots.top_level;
        let size = self.run(top, &["cat-file", "-s", id], Kind::Read)?.ok()?.text();
        let size: u64 = size
            .trim()
            .parse()
            .map_err(|_| GitError::Parse { command: "cat-file".into(), detail: "not a size".into() })?;
        if size > MAX_SIDE {
            return Ok(Side { exists: true, binary: true, size });
        }
        let bytes = self.read(top, &["cat-file", "blob", id])?;
        Ok(Side { exists: true, binary: bytes[..bytes.len().min(SNIFF)].contains(&0), size })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{commit_all, conflict, git, git_ok, git_try, init_repo, snapshot};

    #[test]
    fn the_sides_of_a_merge() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = conflict(&git, &tmp.path().join("repo"));
        assert!(!git_try(&git, &repo, &["merge", "side"]));
        let c = git.checkout(&repo).unwrap();
        let before = snapshot(&repo.join(".git"));
        let found = git.conflict(&c, "f.txt").unwrap().unwrap();
        assert_eq!(found.kind, ConflictKind::BothChanged);
        assert_eq!((found.base.unwrap().size, found.current.size, found.incoming.size), (6, 9, 9));
        assert!(found.current.exists && !found.current.binary);
        assert_eq!(git.conflict(&c, "README.md").unwrap(), None);
        assert!(git.conflict(&c, "../x").is_err());
        assert_eq!(snapshot(&repo.join(".git")), before);
    }

    #[test]
    fn deleted_and_binary_sides() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("pic.bin"), [0u8, 1]).unwrap();
        commit_all(&git, &repo, "base");
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        std::fs::write(repo.join("pic.bin"), [0u8, 2, 2]).unwrap();
        std::fs::remove_file(repo.join("README.md")).unwrap();
        commit_all(&git, &repo, "side");
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        std::fs::write(repo.join("pic.bin"), [0u8, 3, 3, 3]).unwrap();
        std::fs::write(repo.join("README.md"), "# mine\n").unwrap();
        commit_all(&git, &repo, "main");
        assert!(!git_try(&git, &repo, &["merge", "side"]));
        let c = git.checkout(&repo).unwrap();
        let pic = git.conflict(&c, "pic.bin").unwrap().unwrap();
        assert!(pic.current.binary && pic.incoming.binary && pic.incoming.size == 3);
        let gone = git.conflict(&c, "README.md").unwrap().unwrap();
        assert_eq!((gone.kind, gone.incoming.exists, gone.current.exists), (ConflictKind::DeletedByThem, false, true));
    }

    #[test]
    fn the_names_of_the_sides_follow_what_is_in_progress() {
        let names = |state: Option<InProgress>| side_names("main", state.as_ref(), None);
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(names(Some(InProgress::Merge { from: "side".into(), squash: false })), pair("main", "side"));
        assert_eq!(
            names(Some(InProgress::Rebase {
                branch: "side".into(),
                onto: "origin/main".into(),
                step: 1,
                total: 2,
                subject: Some("Add x".into()),
            })),
            pair("origin/main", "\u{201c}Add x\u{201d}"),
            "a rebase swaps the sides"
        );
        assert_eq!(
            names(Some(InProgress::Revert { subject: "Add x".into(), remaining: 1 })),
            pair("main", "\u{201c}Add x\u{201d}")
        );
        assert_eq!(names(None), pair("Your branch", "The stash"));
        assert_eq!(side_names("main", None, Some("WIP on main")), pair("Your branch", "WIP on main"));
        assert_eq!(names(Some(InProgress::Am { step: 1, total: 1 })), pair("main", "The patch"));
    }
}
