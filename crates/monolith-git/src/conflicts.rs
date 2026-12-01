//! A file in conflict: its sides, what they are called, and their bytes for the merge tool
//! ([`crate::merge_text`] cuts the work file by them).

use crate::checkout::Checkout;
use crate::checks::plain_path;
use crate::invocation::Kind;
use crate::run::{Git, GitError};
use crate::state::{InProgress, short};
use crate::status::ConflictKind;

/// One side of a conflict.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Side {
    pub exists: bool,
    pub binary: bool,
    pub size: u64,
    /// A file of its own: not a link, not a submodule.
    pub plain: bool,
    /// Its blob.
    pub id: Option<String>,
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

const NO_SIDE: Side = Side { exists: false, binary: false, size: 0, plain: false, id: None };

/// Git's mode of a file of its own (`100644`, `100755`).
fn plain_mode(mode: &str) -> bool {
    mode.starts_with("100")
}

/// What the sides are called: `(current, incoming)`, a branch or a commit's first digits. In a
/// rebase the current side is the branch rebased onto and the incoming one the commit being
/// applied. With nothing in progress it is a stash that did not fit; `stash` is its message.
pub fn side_names(branch: &str, state: Option<&InProgress>, stash: Option<&str>) -> (String, String) {
    let quoted = |s: &str| format!("\u{201c}{s}\u{201d}");
    let commit = |id: &Option<String>, subject: Option<&str>| match (id, subject) {
        (Some(id), _) => short(id),
        (None, subject) => subject.map(quoted).unwrap_or_default(),
    };
    let (current, incoming) = match state {
        Some(InProgress::Merge { from, .. }) => (branch, from.clone()),
        Some(InProgress::Rebase { onto, id, subject, .. }) => (onto.as_str(), commit(id, subject.as_deref())),
        Some(InProgress::CherryPick { id, subject, .. } | InProgress::Revert { id, subject, .. }) => {
            (branch, commit(id, Some(subject)))
        }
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
        let mut stages: [Option<(String, String)>; 3] = [None, None, None];
        for entry in out.split(|b| *b == 0) {
            let text = String::from_utf8_lossy(entry);
            let Some((facts, named)) = text.split_once('\t') else { continue };
            let mut facts = facts.split(' ');
            if let (Some(mode), Some(id), Some(Ok(stage))) =
                (facts.next(), facts.next(), facts.next().map(str::parse::<usize>))
                && named == path
                && (1..=3).contains(&stage)
            {
                stages[stage - 1] = Some((mode.to_string(), id.to_string()));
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
        let side = |stage: &Option<(String, String)>| -> Result<Option<Side>, GitError> {
            match stage {
                Some((mode, id)) if plain_mode(mode) => self.side(checkout, id).map(Some),
                // A link or a submodule is no text to merge: its side is taken whole.
                Some((_, id)) => {
                    Ok(Some(Side { exists: true, binary: true, size: 0, plain: false, id: Some(id.clone()) }))
                }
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
        let blob = Some(id.to_string());
        if size > MAX_SIDE {
            return Ok(Side { exists: true, binary: true, size, plain: true, id: blob });
        }
        let bytes = self.read(top, &["cat-file", "blob", id])?;
        Ok(Side { exists: true, binary: bytes[..bytes.len().min(SNIFF)].contains(&0), size, plain: true, id: blob })
    }

    /// One side of a file in conflict as it would stand in the work tree (git's line end and filter
    /// settings applied, what Git LFS keeps from here); `None` for a side that is not there, no file
    /// of its own, or larger than `most` bytes.
    pub fn side_bytes(
        &self,
        checkout: &Checkout,
        path: &str,
        side: &Side,
        most: usize,
    ) -> Result<Option<Vec<u8>>, GitError> {
        if !plain_path(path) {
            return Err(GitError::Invalid("not a file of the repository".into()));
        }
        let Some(id) = side.id.as_deref().filter(|_| side.exists && side.plain) else { return Ok(None) };
        if side.size > most as u64 {
            return Ok(None);
        }
        let named = format!("--path={path}");
        let spec = self.read_spec(&checkout.roots.top_level, &["cat-file", "--filters", &named, id]).max_stdout(most);
        let out = match self.execute(spec) {
            Err(GitError::TooMuchOutput(_)) => return Ok(None),
            out => out?.ok()?,
        };
        match self.lfs_content(checkout, path, out.stdout, most) {
            Err(GitError::TooMuchOutput(_)) => Ok(None),
            bytes => bytes.map(Some),
        }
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
        let id = "a1b2c3d4".repeat(5);
        assert_eq!(names(Some(InProgress::Merge { from: "side".into(), squash: false })), pair("main", "side"));
        let rebase = |id: Option<String>| InProgress::Rebase {
            branch: "side".into(),
            onto: "origin/main".into(),
            step: 1,
            total: 2,
            subject: Some("Add x".into()),
            id,
        };
        assert_eq!(names(Some(rebase(Some(id.clone())))), pair("origin/main", "a1b2c3d"), "a rebase swaps the sides");
        assert_eq!(names(Some(rebase(None))), pair("origin/main", "\u{201c}Add x\u{201d}"));
        assert_eq!(
            names(Some(InProgress::Revert { subject: "Add x".into(), remaining: 1, id: Some(id.clone()) })),
            pair("main", "a1b2c3d")
        );
        assert_eq!(
            names(Some(InProgress::CherryPick { subject: "Add x".into(), remaining: 1, id: None })),
            pair("main", "\u{201c}Add x\u{201d}")
        );
        assert_eq!(names(None), pair("Your branch", "The stash"));
        assert_eq!(side_names("main", None, Some("WIP on main")), pair("Your branch", "WIP on main"));
        assert_eq!(names(Some(InProgress::Am { step: 1, total: 1 })), pair("main", "The patch"));
    }

    /// `main` and `side` change three places of `s.rs` apart, and `side` one more that merges. Git
    /// makes one conflict of two that three lines or fewer keep apart: these are further.
    fn three_places(git: &Git, dir: &std::path::Path) -> std::path::PathBuf {
        let repo = init_repo(git, dir);
        let text = |lines: &[&str]| lines.iter().map(|l| format!("{l}\n")).collect::<String>();
        let function = |name: &'static str| [name, "    let a = 1;", "    let b = 2;", "    0", "}", ""];
        let base: Vec<&str> = std::iter::once("use a;")
            .chain(["fn one() {", "fn two() {", "fn three() {"].into_iter().flat_map(function))
            .collect();
        let (mut main, mut side) = (base.clone(), base.clone());
        (main[4], main[10], main[16]) = ("    1", "    2", "    3");
        (side[4], side[10], side[16]) = ("    one", "    two", "    three");
        side[0] = "use b;";
        std::fs::write(repo.join("s.rs"), text(&base)).unwrap();
        commit_all(git, &repo, "base");
        git_ok(git, &repo, &["switch", "-q", "-c", "side"]);
        std::fs::write(repo.join("s.rs"), text(&side)).unwrap();
        commit_all(git, &repo, "side");
        git_ok(git, &repo, &["switch", "-q", "main"]);
        std::fs::write(repo.join("s.rs"), text(&main)).unwrap();
        commit_all(git, &repo, "main");
        repo
    }

    /// The merge tool's cut of a file git left in conflict: its sides from the index, its work text.
    fn cut_of(git: &Git, repo: &std::path::Path, path: &str) -> crate::merge_text::Cut {
        let c = git.checkout(repo).unwrap();
        let found = git.conflict(&c, path).unwrap().unwrap();
        let bytes = |side: &Side| String::from_utf8(git.side_bytes(&c, path, side, 1 << 20).unwrap().unwrap()).unwrap();
        let work = std::fs::read_to_string(repo.join(path)).unwrap();
        crate::merge_text::cut(&work, &bytes(&found.current), &bytes(&found.incoming))
    }

    /// The merged file with every conflict taken from one side.
    fn taken(cut: &crate::merge_text::Cut, current: bool) -> String {
        use crate::merge_text::{Piece, lines};
        let text = if current { &cut.current } else { &cut.incoming };
        let all = lines(text);
        let part = |p: &Piece| match p {
            Piece::Clean(t) => t.clone(),
            Piece::Conflict { current: c, incoming: i } => {
                let s = if current { c } else { i };
                all[s.from..s.to].concat()
            }
        };
        cut.pieces.iter().map(part).collect()
    }

    #[test]
    fn a_merge_of_three_places_is_cut_as_git_would_take_either_side() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        for style in ["merge", "diff3", "zdiff3"] {
            let repo = three_places(&git, &tmp.path().join(style));
            git_ok(&git, &repo, &["config", "merge.conflictStyle", style]);
            assert!(!git_try(&git, &repo, &["merge", "side"]));
            let cut = cut_of(&git, &repo, "s.rs");
            assert!(!cut.rebuilt, "{style}");
            assert_eq!(cut.conflicts().count(), 3, "{style}");
            // As git resolves every conflict to one side; what merged (`use b;`) stays.
            let either = |favour: &str| {
                git_ok(&git, &repo, &["merge", "--abort"]);
                git_ok(&git, &repo, &["merge", "-q", "--no-commit", "-X", favour, "side"]);
                let text = std::fs::read_to_string(repo.join("s.rs")).unwrap();
                git_ok(&git, &repo, &["merge", "--abort"]);
                assert!(!git_try(&git, &repo, &["merge", "side"]));
                text
            };
            assert_eq!(taken(&cut, true), either("ours"), "{style}");
            assert_eq!(taken(&cut, false), either("theirs"), "{style}");
            assert!(taken(&cut, true).starts_with("use b;\n"));
        }
    }

    #[test]
    fn sides_come_as_they_stand_in_the_work_tree() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = three_places(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["config", "core.autocrlf", "true"]);
        git_ok(&git, &repo, &["checkout", "--", "."]);
        std::fs::remove_file(repo.join("s.rs")).unwrap();
        git_ok(&git, &repo, &["checkout", "--", "s.rs"]);
        assert!(!git_try(&git, &repo, &["merge", "side"]));
        let work = std::fs::read_to_string(repo.join("s.rs")).unwrap();
        assert!(work.contains("\r\n<<<<<<<"), "the work file has Windows line ends");
        let cut = cut_of(&git, &repo, "s.rs");
        assert!(!cut.rebuilt && cut.current.contains("    1\r\n") && cut.incoming.contains("use b;\r\n"));
        assert_eq!(cut.conflicts().count(), 3);
        // A side too large for the tool is none; a side that is not there is none.
        let c = git.checkout(&repo).unwrap();
        let found = git.conflict(&c, "s.rs").unwrap().unwrap();
        assert_eq!(git.side_bytes(&c, "s.rs", &found.current, 4).unwrap(), None);
        assert_eq!(git.side_bytes(&c, "s.rs", &NO_SIDE, 1 << 20).unwrap(), None);
        assert!(git.side_bytes(&c, "../s.rs", &found.current, 1 << 20).is_err());
    }

    #[test]
    fn links_that_point_elsewhere_are_no_text_of_either_side() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        // A link as git keeps it, without the file system making one.
        let link = |to: &str| {
            std::fs::write(repo.join("target"), to).unwrap();
            let blob = git_ok(&git, &repo, &["hash-object", "-w", "target"]);
            git_ok(&git, &repo, &["update-index", "--add", "--cacheinfo", &format!("120000,{blob},l")]);
            git_ok(&git, &repo, &["commit", "-qm", to]);
            git_ok(&git, &repo, &["reset", "-q", "--hard"]);
        };
        link("a");
        git_ok(&git, &repo, &["switch", "-q", "-c", "side"]);
        link("b");
        git_ok(&git, &repo, &["switch", "-q", "-f", "main"]);
        link("c");
        assert!(!git_try(&git, &repo, &["merge", "side"]));
        let c = git.checkout(&repo).unwrap();
        let found = git.conflict(&c, "l").unwrap().unwrap();
        assert!(!found.current.plain && !found.incoming.plain && found.incoming.binary, "{found:?}");
        assert_eq!(git.side_bytes(&c, "l", &found.incoming, 1 << 20).unwrap(), None);
    }
}
