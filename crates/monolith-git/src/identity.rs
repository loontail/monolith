//! Who git acts as, for the processes the app itself starts (docs/design/redesign/git.md 6.3,
//! git-profiles.md 6.7). [`Git::invocation`](crate::Git::invocation) takes a
//! [`ProcessIdentity`]; reads take [`ProcessIdentity::none`], writes and network runs ask a
//! [`ProcessIdentities`].

use monolith_core::GitProfileId;

use crate::RepoRoots;

/// What one git run gets on top of the user's default environment block.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProcessIdentity {
    /// Set, after `unset`.
    pub env: Vec<(String, String)>,
    /// Names taken out of the user's block.
    pub unset: Vec<String>,
    /// Configuration in the command scope, after the user's own `GIT_CONFIG_COUNT` pairs.
    pub config: Vec<(String, String)>,
    /// The profile the run acts as.
    pub profile: Option<GitProfileId>,
}

impl ProcessIdentity {
    /// Git's own answer: nothing added, nothing taken away.
    pub fn none() -> ProcessIdentity {
        ProcessIdentity::default()
    }
}

/// What the identity is asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ProcessUse {
    /// A write in the repository (a commit, a merge).
    Write,
    /// A network run the user started.
    Network,
    /// A network run nobody started: it never asks for anything.
    Background,
    /// A sign-in the user started.
    SignIn,
}

/// Why a run must not start.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum IdentityRefusal {
    /// Git has nobody to commit as.
    #[error("no Git identity")]
    NoIdentity,
    /// The profile is not signed in to the host.
    #[error("{host} is not connected")]
    HostNotConnected { host: String },
}

/// The identity of a repository's runs.
pub trait ProcessIdentities: Send + Sync {
    fn process(&self, repo: &RepoRoots, use_: ProcessUse) -> Result<ProcessIdentity, IdentityRefusal>;
}

/// Git's own identity everywhere.
#[derive(Clone, Copy, Debug, Default)]
pub struct NoIdentities;

impl ProcessIdentities for NoIdentities {
    fn process(&self, _repo: &RepoRoots, _use: ProcessUse) -> Result<ProcessIdentity, IdentityRefusal> {
        Ok(ProcessIdentity::none())
    }
}
