//! monolith-git: the user's own `git.exe`, for the worktrees Monolith creates for chats
//! (brief §6.7; roadmap W2-11; docs/design/worktrees.md).
//!
//! - [`locate`] finds `git.exe` once, as an absolute path: the first `git.exe` in the
//!   absolute `PATH` entries of the user's default environment block, then the standard
//!   Git for Windows install folders of that block. Relative `PATH` entries are skipped,
//!   so a repository cannot plant a `git.exe` through the current folder. [`Git::new`]
//!   checks `git --version` against [`MIN_VERSION`].
//! - Every command runs with that environment block (minus the variables that point git
//!   at another repository, [`REPOSITORY_VARIABLES`]), no console window, no stdin,
//!   `GIT_TERMINAL_PROMPT=0` and `-c core.fsmonitor=false` (an fsmonitor hook is a
//!   program the repository's config names). Reads also set `GIT_OPTIONAL_LOCKS=0`, so
//!   they never refresh the index, and are stopped after [`READ_TIMEOUT`].
//! - Output is porcelain only ([`porcelain`]): `worktree list --porcelain -z`,
//!   `status --porcelain=v2 -z`, `for-each-ref` with NUL-separated fields.
//! - Monolith never fetches, pulls or pushes (hard constraint 12), and writes only on the
//!   user's click (hard constraint 4): `worktree add` and `worktree remove` (W2-11), the
//!   `.git\info\exclude` line of the in-repository location ([`location`]), the
//!   `.worktreeinclude` copies ([`includes`]), and the Git view's stage, unstage, commit,
//!   switch and branch creation (W4-04, [`write`]). A write that may run the repository's
//!   hooks (`core.hooksPath` may point into the repository) takes a [`HookConsent`]: the
//!   caller found none of its hooks, or the folder has its Monolith trust (hard
//!   constraint 10) and the user clicked in a dialog that named them ([`Git::hooks_for_add`],
//!   [`Git::hooks_present`]).
//! - The Git view's reads ([`history`]) and the repositories of a project folder
//!   ([`discover`], a walk with no git process).
//! - Removal ([`Git::worktree_remove`]) follows the checks the caller ran first
//!   ([`Git::status`], commits past the base, unpushed commits, locks); junctions and
//!   directory symlinks inside the worktree are removed as links first and never followed
//!   ([`links`]).
//!
//! Nothing here knows about vendors; the §3.2 file names never copied come from the
//! caller ([`includes::copy`]).

pub mod discover;
mod exclude;
pub mod history;
pub mod includes;
pub mod links;
pub mod location;
pub mod porcelain;
pub mod ports;
mod repo;
mod run;
#[cfg(test)]
pub(crate) mod testing;
pub mod write;

use std::path::{Path, PathBuf};

pub use history::{CommitDetails, DiffText, LogScope};
pub use porcelain::{
    Branch, BranchHeader, ChangedFile, FileChange, LogCommit, RefEntry, RefKind, Status, SubmoduleState, WorktreeEntry,
};
pub use run::{
    Git, GitError, GitVersion, HookConsent, MIN_VERSION, READ_TIMEOUT, REPOSITORY_VARIABLES, locate, locate_in,
};
pub use write::WriteOp;

/// The hooks `git worktree add -b <branch> <path> <commit>` can run, in the order git
/// runs them: creating the branch runs `reference-transaction`, the checkout runs
/// `post-checkout`.
pub const ADD_HOOKS: &[&str] = &["reference-transaction", "post-checkout"];

/// A hook `git worktree add` would run: its name and the file git would execute.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HookFile {
    pub name: String,
    pub path: PathBuf,
}

/// A repository as seen from one folder inside it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RepoRoots {
    /// `--show-toplevel`: the checkout the folder is in (backslashes).
    pub top_level: PathBuf,
    /// `--git-dir`, absolute: this checkout's own git folder (HEAD, the index).
    pub git_dir: PathBuf,
    /// `--git-common-dir`, absolute: shared by every worktree of the repository.
    pub common_dir: PathBuf,
}

/// Commits on a worktree's branch that no remote has.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Unpushed {
    /// Commits past the upstream when the branch has one, else commits past the base that
    /// no remote-tracking branch contains.
    pub count: u32,
    /// The branch's upstream (`origin/x`), if any.
    pub upstream: Option<String>,
    /// The repository has no remote at all (nothing could have been pushed).
    pub no_remote: bool,
}

/// A path git printed (forward slashes on Windows) as a native path.
pub fn native_path(text: &str) -> PathBuf {
    if cfg!(windows) { PathBuf::from(text.replace('/', "\\")) } else { PathBuf::from(text) }
}

/// True when two local paths name the same folder (case-insensitive on Windows,
/// separators and a trailing separator ignored). No IO.
pub fn same_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| {
        let s = p.to_string_lossy().replace('/', "\\");
        let s = s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s);
        let s = s.trim_end_matches('\\').to_string();
        if cfg!(windows) { s.to_lowercase() } else { s }
    };
    norm(a) == norm(b)
}

/// True when `path` is `root` or inside it (the same normalization as [`same_path`]).
pub fn path_within(path: &Path, root: &Path) -> bool {
    let norm = |p: &Path| {
        let s = p.to_string_lossy().replace('/', "\\");
        let s = s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s);
        let s = s.trim_end_matches('\\').to_string();
        if cfg!(windows) { s.to_lowercase() } else { s }
    };
    let (p, r) = (norm(path), norm(root));
    p == r || p.strip_prefix(&r).is_some_and(|rest| rest.starts_with('\\'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_compare_like_windows_does() {
        assert!(same_path(Path::new(r"C:\Src\Repo\"), Path::new("c:/src/repo")) == cfg!(windows));
        assert!(path_within(Path::new(r"C:\src\repo\.git"), Path::new(r"C:\src\repo")));
        assert!(path_within(Path::new(r"C:\src\repo"), Path::new(r"C:\src\repo\")));
        assert!(!path_within(Path::new(r"C:\src\repository"), Path::new(r"C:\src\repo")));
        assert_eq!(native_path("C:/a/b"), if cfg!(windows) { PathBuf::from(r"C:\a\b") } else { "C:/a/b".into() });
    }
}
