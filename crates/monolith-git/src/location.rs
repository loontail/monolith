//! Where Monolith worktrees go, and their names (roadmap L6; brief §6.7).
//!
//! Two locations, chosen in one place ([`LOCATION`], [`worktree_dir`]):
//!
//! - [`Location::MonolithHome`], the default until V1 part C (S3) runs:
//!   `<MONOLITH_HOME>\worktrees\<repo-hash>\<name>`, outside the repository, so it cannot
//!   be mistaken for a nested repository and needs no ignore line.
//! - [`Location::InRepo`], the brief's default if S3 confirms that the CLI's folder trust
//!   carries over and the worktree is not treated as nested:
//!   `<repo>\.monolith\worktrees\<name>`, excluded through `.git\info\exclude`
//!   ([`ensure_excluded`]; the exclude file of the repository's common folder).
//!
//! A new branch is called `monolith/<name>`, a tree name and three hex digits, unless the user
//! calls it otherwise; the folder is called after the branch ([`slug`]).

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::run::{Git, GitError};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Location {
    MonolithHome,
    InRepo,
}

/// The location new worktrees use. After S3 confirms trust carry-over and no nested-repo
/// problem (L6), switch this to [`Location::InRepo`]; nothing else changes.
pub const LOCATION: Location = Location::MonolithHome;

/// The branch prefix of every Monolith worktree (L6).
pub const BRANCH_PREFIX: &str = "monolith/";

/// The `.git\info\exclude` line of the in-repository location.
pub const EXCLUDE_LINE: &str = "/.monolith/";

impl Location {
    pub fn code(self) -> &'static str {
        match self {
            Location::MonolithHome => "monolithHome",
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
        Location::MonolithHome => worktrees_root.join(repo_hash(checkout)).join(name),
        Location::InRepo => checkout.join(".monolith").join("worktrees").join(name),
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

/// True for a name Monolith made or accepts: 1-40 of `a-z 0-9 -`, not starting or ending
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

/// The longest folder name made from a branch.
const MAX_SLUG: usize = 40;

/// Names Windows keeps for devices.
fn device(name: &str) -> bool {
    matches!(name, "con" | "prn" | "aux" | "nul")
        || ["com", "lpt"]
            .iter()
            .any(|d| name.strip_prefix(d).is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit()))
}

/// A folder name ([`valid_name`]) for a branch: its name without [`BRANCH_PREFIX`].
pub fn slug(branch: &str) -> String {
    let name = branch.strip_prefix(BRANCH_PREFIX).unwrap_or(branch).to_lowercase();
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(MAX_SLUG);
    let out = out.trim_end_matches('-');
    match out {
        "" => "worktree".to_string(),
        out if device(out) => format!("wt-{out}"),
        out => out.to_string(),
    }
}

/// `slug` with a number behind it (`feature-2`), still a [`valid_name`].
pub fn numbered(slug: &str, n: u32) -> String {
    let tail = format!("-{n}");
    let head: String = slug.chars().take(MAX_SLUG - tail.len()).collect();
    format!("{}{tail}", head.trim_end_matches('-'))
}

/// Adds [`EXCLUDE_LINE`] to the repository's `info/exclude` unless a line already
/// excludes `.monolith` (the in-repository location only; on the create click).
pub fn ensure_excluded(git: &Git, checkout: &Path) -> Result<bool, GitError> {
    let file = git.git_path(checkout, "info/exclude")?;
    let current = match std::fs::read_to_string(&file) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e.into()),
    };
    let present =
        current.lines().map(str::trim).any(|l| matches!(l, "/.monolith/" | ".monolith/" | "/.monolith" | ".monolith"));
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
    text.push_str("# Monolith worktrees (brief 6.7)\n");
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
        assert_eq!(LOCATION, Location::MonolithHome, "flip only after S3 (roadmap L6)");
        let root = Path::new(r"D:\dh\worktrees");
        let repo = Path::new(r"C:\src\Repo");
        let home = worktree_dir(Location::MonolithHome, root, repo, "cedar-3f2");
        assert_eq!(home, root.join(repo_hash(repo)).join("cedar-3f2"));
        assert_eq!(repo_hash(Path::new(r"c:\src\repo\")), repo_hash(repo), "case and trailing separator");
        assert_eq!(repo_hash(repo).len(), 12);
        let inside = worktree_dir(Location::InRepo, root, repo, "cedar-3f2");
        assert_eq!(inside, PathBuf::from(r"C:\src\Repo\.monolith\worktrees\cedar-3f2"));
        assert!(Location::InRepo.needs_exclude() && !Location::MonolithHome.needs_exclude());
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
        assert_eq!(branch_for("cedar-3f2"), "monolith/cedar-3f2");
    }

    #[test]
    fn folders_are_called_after_their_branches() {
        for (branch, name) in [
            ("monolith/cedar-3f2", "cedar-3f2"),
            ("feature/Terminal Resize", "feature-terminal-resize"),
            ("fix/ünï--x/", "fix-n-x"),
            ("...", "worktree"),
            ("con", "wt-con"),
            ("monolith/com1", "wt-com1"),
            ("com10", "com10"),
        ] {
            assert_eq!(slug(branch), name, "{branch}");
            assert!(valid_name(&slug(branch)), "{branch}");
        }
        let long = slug(&"abc-".repeat(30));
        assert!(valid_name(&long) && long.len() <= 40, "{long}");
        assert_eq!(numbered("feature", 2), "feature-2");
        for name in [numbered(&"a".repeat(40), 12), numbered(&format!("{}-b", "a".repeat(37)), 3)] {
            assert!(valid_name(&name), "{name}");
        }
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
        std::fs::create_dir_all(repo.join(".monolith").join("worktrees").join("x")).unwrap();
        std::fs::write(repo.join(".monolith").join("worktrees").join("x").join("f"), "f").unwrap();
        assert!(git.status(&repo).unwrap().untracked.is_empty());
    }
}
