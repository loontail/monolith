//! Where Dardanus worktrees go, and their names (roadmap L6; brief §6.7).
//!
//! Two locations, chosen in one place ([`LOCATION`], [`worktree_dir`]):
//!
//! - [`Location::DardanusHome`], the default until V1 part C (S3) runs:
//!   `<DARDANUS_HOME>\worktrees\<repo-hash>\<name>`, outside the repository, so it cannot
//!   be mistaken for a nested repository and needs no ignore line.
//! - [`Location::InRepo`], the brief's default if S3 confirms that the CLI's folder trust
//!   carries over and the worktree is not treated as nested:
//!   `<repo>\.dardanus\worktrees\<name>`, excluded through `.git\info\exclude`
//!   ([`ensure_excluded`]; the exclude file of the repository's common folder).
//!
//! Branches are `dardanus/<name>`; `<name>` is a tree name and three hex digits.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::run::{Git, GitError};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Location {
    DardanusHome,
    InRepo,
}

/// The location new worktrees use. After S3 confirms trust carry-over and no nested-repo
/// problem (L6), switch this to [`Location::InRepo`]; nothing else changes.
pub const LOCATION: Location = Location::DardanusHome;

/// The branch prefix of every Dardanus worktree (L6).
pub const BRANCH_PREFIX: &str = "dardanus/";

/// The `.git\info\exclude` line of the in-repository location.
pub const EXCLUDE_LINE: &str = "/.dardanus/";

impl Location {
    pub fn code(self) -> &'static str {
        match self {
            Location::DardanusHome => "dardanusHome",
            Location::InRepo => "inRepo",
        }
    }

    /// The in-repository location needs the exclude line.
    pub fn needs_exclude(self) -> bool {
        self == Location::InRepo
    }
}

/// A short, stable name for a checkout folder: 12 hex digits of SHA-256 over its
/// lowercase path with backslashes and no trailing separator.
pub fn repo_hash(checkout: &Path) -> String {
    let mut text = checkout.to_string_lossy().replace('/', "\\");
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        text = rest.to_string();
    }
    let text = text.trim_end_matches('\\').to_lowercase();
    let digest = Sha256::digest(text.as_bytes());
    digest.iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// The folder of worktree `name` of `checkout` (the location's single definition).
/// `worktrees_root` is `Paths::worktrees()`.
pub fn worktree_dir(location: Location, worktrees_root: &Path, checkout: &Path, name: &str) -> PathBuf {
    match location {
        Location::DardanusHome => worktrees_root.join(repo_hash(checkout)).join(name),
        Location::InRepo => checkout.join(".dardanus").join("worktrees").join(name),
    }
}

const TREES: &[&str] = &[
    "alder", "aspen", "birch", "cedar", "cypress", "elm", "fir", "hazel", "juniper", "larch", "linden", "maple", "oak",
    "olive", "pine", "rowan", "spruce", "willow", "yew", "acacia", "laurel", "myrtle", "poplar", "sequoia", "banyan",
    "baobab", "ginkgo", "hemlock", "holly", "magnolia", "sumac", "tamarack",
];

/// A worktree name from three random bytes: `<tree>-<3 hex>` (`cedar-3f2`).
pub fn name_from(random: [u8; 3]) -> String {
    let tree = TREES[usize::from(random[0]) % TREES.len()];
    let hex = (u16::from(random[1]) << 4 | u16::from(random[2] >> 4)) & 0xfff;
    format!("{tree}-{hex:03x}")
}

/// A new random name.
pub fn new_name() -> Result<String, GitError> {
    let mut b = [0u8; 3];
    getrandom::fill(&mut b).map_err(|e| GitError::Invalid(format!("no randomness: {e}")))?;
    Ok(name_from(b))
}

/// True for a name Dardanus made or accepts: 1-40 of `a-z 0-9 -`, not starting or ending
/// with `-`.
pub fn valid_name(name: &str) -> bool {
    (1..=40).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !name.starts_with('-')
        && !name.ends_with('-')
}

pub fn branch_for(name: &str) -> String {
    format!("{BRANCH_PREFIX}{name}")
}

/// Adds [`EXCLUDE_LINE`] to the repository's `info/exclude` unless a line already
/// excludes `.dardanus` (the in-repository location only; on the create click).
pub fn ensure_excluded(git: &Git, checkout: &Path) -> Result<bool, GitError> {
    let file = git.git_path(checkout, "info/exclude")?;
    let current = match std::fs::read_to_string(&file) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e.into()),
    };
    let present =
        current.lines().map(str::trim).any(|l| matches!(l, "/.dardanus/" | ".dardanus/" | "/.dardanus" | ".dardanus"));
    if present {
        return Ok(false);
    }
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut text = current;
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str("# Dardanus worktrees (brief 6.7)\n");
    text.push_str(EXCLUDE_LINE);
    text.push('\n');
    std::fs::write(&file, text)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn the_location_is_chosen_in_one_place() {
        assert_eq!(LOCATION, Location::DardanusHome, "flip only after S3 (roadmap L6)");
        let root = Path::new(r"D:\dh\worktrees");
        let repo = Path::new(r"C:\src\Repo");
        let home = worktree_dir(Location::DardanusHome, root, repo, "cedar-3f2");
        assert_eq!(home, root.join(repo_hash(repo)).join("cedar-3f2"));
        assert_eq!(repo_hash(Path::new(r"c:\src\repo\")), repo_hash(repo), "case and trailing separator");
        assert_eq!(repo_hash(repo).len(), 12);
        let inside = worktree_dir(Location::InRepo, root, repo, "cedar-3f2");
        assert_eq!(inside, PathBuf::from(r"C:\src\Repo\.dardanus\worktrees\cedar-3f2"));
        assert!(Location::InRepo.needs_exclude() && !Location::DardanusHome.needs_exclude());
    }

    #[test]
    fn names_are_short_and_valid() {
        assert_eq!(name_from([3, 0x3f, 0x20]), "cedar-3f2");
        for b in [[0, 0, 0], [255, 255, 255], [31, 1, 2]] {
            let n = name_from(b);
            assert!(valid_name(&n), "{n}");
        }
        assert!(valid_name(&new_name().unwrap()));
        for bad in ["", "-a", "a-", "A", "a b", "a/b", "..", &"a".repeat(41)] {
            assert!(!valid_name(bad), "{bad}");
        }
        assert_eq!(branch_for("cedar-3f2"), "dardanus/cedar-3f2");
    }

    #[test]
    fn the_in_repo_location_adds_its_exclude_line_once() {
        let Some(git) = crate::testing::git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = crate::testing::init_repo(&git, &tmp.path().join("repo"));
        assert!(ensure_excluded(&git, &repo).unwrap());
        assert!(!ensure_excluded(&git, &repo).unwrap(), "only once");
        let text = std::fs::read_to_string(repo.join(".git").join("info").join("exclude")).unwrap();
        assert_eq!(text.lines().filter(|l| *l == EXCLUDE_LINE).count(), 1);
        // The folder is now ignored: a worktree there does not show as untracked.
        std::fs::create_dir_all(repo.join(".dardanus").join("worktrees").join("x")).unwrap();
        std::fs::write(repo.join(".dardanus").join("worktrees").join("x").join("f"), "f").unwrap();
        assert!(git.status(&repo).unwrap().untracked.is_empty());
    }
}
