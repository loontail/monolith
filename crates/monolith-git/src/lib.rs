//! monolith-git: the user's own `git.exe`.
//!
//! **Running git.**
//! - [`locate`] finds `git.exe` once, as an absolute path: the first `git.exe` in the
//!   absolute `PATH` entries of the user's default environment block, then the standard
//!   Git for Windows install folders of that block (on macOS Homebrew's, MacPorts' and the
//!   Command Line Tools' `/usr/bin/git`, which counts only when the tools are installed: it would
//!   ask to install them instead of running). Relative `PATH` entries are skipped,
//!   so a repository cannot plant a `git.exe` through the current folder. [`Git::new`]
//!   checks `git --version` against [`MIN_VERSION`].
//! - [`Git::invocation`] ([`invocation`]) is the only place that builds arguments and
//!   environment: that block without [`SCRUBBED_VARIABLES`], the run's [`ProcessIdentity`],
//!   English messages, no prompt, no editor, no pager. Nothing goes through a shell.
//! - [`Git::execute`] and [`Git::stream`] run it through the app's [`launch::Launcher`], with
//!   limits, caps, progress and cancel. [`errors`] says what a failure means, [`locks`]
//!   removes what a killed run left.
//! - Writes happen on the user's click only (hard constraint 4). What a repository would run for
//!   one (hooks, programs its settings name) is [`programs`]'s to say and the caller's to have
//!   accepted before it starts.
//!
//! **Reading.** A read changes no byte of the git folder, asks no remote and never runs a program
//! the repository's own settings name; where these or its links lead to another computer, git is
//! not started ([`reach`]).
//! - [`Git::probe`] ([`checkout`]): what git says of a folder, remembered until something it
//!   depends on changes; [`config`] its settings; [`lfs`] files Git LFS keeps, without running it.
//! - [`status`], [`state`], [`refs`], [`graph`] (and [`filter`]), [`history`], [`diff`], [`blame`], [`blob`],
//!   [`conflicts`], [`submodule`]: the views' reads. Their output formats are git's porcelain
//!   ones; nothing is decoded that line picks need as bytes. [`merge_text`] cuts a file in conflict
//!   for the merge tool, pure.
//! - [`watch`]: what changes in a set of checkouts; [`discover`]: the repositories of a folder,
//!   a walk with no git process; [`remote_url`]: addresses, pure.
//!
//! **Operations.** Each is one or a few git commands that
//! change nothing when they refuse.
//! - [`index`] (stage, unstage, restore), [`patch`] (lines), [`commit`], [`branch`] (and tags),
//!   [`sequence`] (merge, rebase, cherry-pick, revert, reset, conflicts), [`squash`] (a run of a
//!   branch's own commits made one, the work tree untouched), [`stash`], [`remotes`],
//!   [`worktree`]; [`net`] what reaches a remote (fetch, pull, push, clone, submodules).
//! - [`snapshot`] keeps files as they are before something replaces them; [`undo`] takes
//!   operations back.
//!
//! **Identity.**
//! - [`keys`]: what a Git profile writes into a repository's own settings, pure;
//!   [`settings_file`] writes it there and takes it out again, byte for byte.
//! - [`identity`]: what the app's own runs get, whatever those settings say; [`risky`]: what the
//!   settings would make git run or where they would send a push.
//! - [`hosts`]: which of a profile's hosts a remote is on; [`tools`]: the programs that sign in,
//!   connect and sign.
//! - [`signin`]: a profile signs in to a host, through git's helpers ([`credential`]), the
//!   GitHub and GitLab command lines ([`clis`]) or SSH ([`ssh`]); [`signing`]: the keys its
//!   commits are signed with.
//!
//! **Worktrees.** Their folder and names ([`location`]), the `.worktreeinclude` copies
//! ([`includes`]), ports ([`ports`]). Removal ([`Git::worktree_remove`]) follows the checks the
//! caller ran first; junctions and directory symlinks inside the worktree are removed as links
//! first and never followed ([`links`]).
//!
//! Nothing here knows about vendors; names that are never copied or shown come from the caller.

pub mod blame;
pub mod blob;
pub mod branch;
pub mod checkout;
pub mod checks;
pub mod clis;
pub mod commit;
pub mod config;
pub mod conflicts;
pub mod credential;
pub mod diff;
pub mod discover;
pub mod errors;
mod exclude;
pub mod filter;
pub mod graph;
pub mod history;
pub mod hosts;
pub mod identity;
pub mod includes;
pub mod index;
pub mod invocation;
pub mod keys;
pub mod launch;
pub mod lfs;
pub mod links;
pub mod location;
pub mod locks;
pub mod merge_text;
pub mod net;
pub mod patch;
pub mod porcelain;
pub mod ports;
pub mod programs;
pub mod progress;
pub mod reach;
pub mod refs;
pub mod remote_url;
pub mod remotes;
mod repo;
pub mod risky;
mod run;
pub mod sequence;
pub mod settings_file;
pub mod signin;
pub mod signing;
pub mod snapshot;
pub mod squash;
pub mod ssh;
pub mod stash;
pub mod state;
pub mod status;
pub mod submodule;
#[cfg(test)]
pub(crate) mod testing;
pub mod text;
pub mod tools;
pub mod undo;
mod upkeep;
#[cfg(feature = "watch")]
pub mod watch;
pub mod worktree;

use std::path::{Path, PathBuf};

pub use checkout::{Checkout, Probe};
pub use config::{Config, ConfigEntry, ConfigScope};
pub use errors::{FailureCode, GitError};
pub use hosts::RemoteHost;
pub use identity::{IdentityRefusal, NoIdentities, ProcessIdentities, ProcessIdentity, ProcessUse};
pub use invocation::{Invocation, Kind, SCRUBBED_VARIABLES};
pub use keys::ActAs;
pub use porcelain::{Branch, BranchHeader, ChangedFile, FileChange, Status, SubmoduleState, WorktreeEntry};
pub use risky::{RiskUse, RiskyKey};
pub use run::{
    CancelToken, FolderRules, Git, GitVersion, LONG_READ_TIMEOUT, Listener, MAX_STDOUT, MIN_VERSION, READ_TIMEOUT,
    RunOut, RunSpec, WriteRun, locate, locate_in,
};
pub use settings_file::{SettingsEdit, SettingsError};
pub use tools::Tools;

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

/// The file systems a desktop of this system starts with tell names apart without their case:
/// NTFS on Windows, APFS and HFS+ on macOS.
pub(crate) const FOLDS_CASE: bool = cfg!(any(windows, target_os = "macos"));

/// A folder of this system holds a name with a `:` as it is. On Windows a `:` joined to a folder
/// makes a drive-relative path (`C:x`) or names a stream of another file (`a:b`).
pub(crate) const HOLDS_COLON: bool = cfg!(not(windows));

/// What two spellings of one local path have in common (case aside where [`FOLDS_CASE`];
/// separators and a trailing separator ignored). No IO.
pub(crate) fn path_text(p: &Path) -> String {
    let s = p.to_string_lossy().replace('/', "\\");
    let s = s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s);
    let s = s.trim_end_matches('\\').to_string();
    if FOLDS_CASE { s.to_lowercase() } else { s }
}

/// True when two local paths name the same folder (case aside where [`FOLDS_CASE`],
/// separators and a trailing separator ignored). No IO.
pub fn same_path(a: &Path, b: &Path) -> bool {
    path_text(a) == path_text(b)
}

/// [`same_path`], or two spellings of one folder that is there (git prints the real path of what
/// it was pointed at).
pub fn same_folder(a: &Path, b: &Path) -> bool {
    let real = |p: &Path| std::fs::canonicalize(p).ok();
    same_path(a, b) || real(a).is_some_and(|a| real(b).is_some_and(|b| same_path(&a, &b)))
}

/// True when `path` is `root` or inside it (the same normalization as [`same_path`]).
pub fn path_within(path: &Path, root: &Path) -> bool {
    let (p, r) = (path_text(path), path_text(root));
    p == r || p.strip_prefix(&r).is_some_and(|rest| rest.starts_with('\\'))
}

/// [`path_within`], also by another spelling of a folder that is there (a link on the way).
pub fn folder_within(path: &Path, root: &Path) -> bool {
    path_within(path, root) || path_within(&reach::real(path), &reach::real(root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_compare_like_the_file_system_does() {
        assert!(same_path(Path::new(r"C:\Src\Repo\"), Path::new("c:/src/repo")) == FOLDS_CASE);
        assert_eq!(same_path(Path::new("/Users/sam/Src"), Path::new("/users/sam/src/")), FOLDS_CASE);
        assert!(path_within(Path::new(r"C:\src\repo\.git"), Path::new(r"C:\src\repo")));
        assert!(path_within(Path::new(r"C:\src\repo"), Path::new(r"C:\src\repo\")));
        assert!(!path_within(Path::new(r"C:\src\repository"), Path::new(r"C:\src\repo")));
        assert_eq!(native_path("C:/a/b"), if cfg!(windows) { PathBuf::from(r"C:\a\b") } else { "C:/a/b".into() });
    }
}
