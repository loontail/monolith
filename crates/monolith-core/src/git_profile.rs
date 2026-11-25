//! Git identities as the Git views see them: who commits and pushes in one repository, and the
//! hosts its remotes name (docs/design/redesign/git-profiles.md 6.2). Nothing here is secret.

use serde::{Deserialize, Serialize};

use crate::ids::{GitHostId, GitProfileId};

/// What kind of service a Git host is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum HostKind {
    Github,
    Gitlab,
    Bitbucket,
    /// Gitea and Forgejo.
    Gitea,
    AzureDevops,
    /// Any other host, reached over SSH only.
    Ssh,
    /// Any other host, reached over HTTPS.
    Https,
}

/// Where a repository's identity comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum IdentitySource {
    /// The user gave the repository a profile.
    Assigned,
    /// The repository is a submodule of one that has a profile.
    Inherited,
    /// Git's own e-mail here is a profile's.
    Matched,
    /// Git's own name and e-mail, which no profile has.
    Own,
    /// Git has no identity here.
    None,
}

/// How a repository's settings differ from the profile it has.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum IdentityDrift {
    /// Something else changed what Monolith wrote.
    Changed,
    /// The profile could not be written yet.
    NotWritten,
}

/// How a remote is reached.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RemoteProtocol {
    Https,
    Ssh,
    /// A folder or a `file:` address.
    Local,
    Other,
}

/// The remote a repository pushes to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RepoRemote {
    pub name: String,
    pub protocol: RemoteProtocol,
    pub host: Option<String>,
    /// The host a push goes to, when it is another one.
    pub push_host: Option<String>,
    /// A rule of the repository's own settings rewrote the address.
    pub rewritten: bool,
    pub host_id: Option<GitHostId>,
}

/// A sign-in the repository's remote is missing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SignInNeed {
    pub host_name: String,
    pub address: String,
    pub kind: HostKind,
}

/// Who commits and pushes in one repository.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RepoIdentity {
    pub profile_id: Option<GitProfileId>,
    pub source: IdentitySource,
    pub name: String,
    pub email: String,
    pub signing: bool,
    pub drift: Option<IdentityDrift>,
    pub drift_detail: Option<String>,
    pub remote: Option<RepoRemote>,
    pub sign_in: Option<SignInNeed>,
}
