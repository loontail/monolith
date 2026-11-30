//! Git identities: the profiles a user commits and pushes as, the hosts they sign in to, who
//! commits and pushes in one repository, and what a chat's or a terminal's programs get of it.
//! Nothing here is secret: no password and no token is in any of these types.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::ids::{GitHostId, GitProfileId, Timestamp};

/// The colours of the profiles' rings, in the order new profiles take them.
pub const RING_COLORS: [&str; 8] =
    ["#8457c9", "#2f6fd0", "#12877d", "#b03f8e", "#5a5fd0", "#4a7193", "#b4552d", "#6b7230"];
/// Profiles at most.
pub const MAX_GIT_PROFILES: usize = 20;

/// Who the user commits and pushes as.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct GitProfile {
    pub id: GitProfileId,
    pub label: String,
    /// One of [`RING_COLORS`].
    pub color: String,
    pub author_name: String,
    pub author_email: String,
    pub signing: Signing,
    /// The user's own git identity, imported once: git's own sign-ins, the default `gh` and
    /// `glab` folders, the user's own SSH setup.
    pub machine: bool,
    pub position: u32,
    pub created_at: Timestamp,
}

/// Whether and how a profile signs its commits.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Signing {
    pub on: bool,
    /// Without one, git chooses.
    pub key: Option<SigningKey>,
}

/// A key git signs with, as its settings name it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SigningKey {
    pub format: SigningFormat,
    /// The path of a public key, a public key, a fingerprint or an id.
    pub value: String,
    pub label: String,
}

/// `gpg.format`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum SigningFormat {
    Ssh,
    Openpgp,
    X509,
}

impl SigningFormat {
    const ALL: [SigningFormat; 3] = [SigningFormat::Ssh, SigningFormat::Openpgp, SigningFormat::X509];

    /// As `gpg.format` spells it.
    pub fn as_str(self) -> &'static str {
        match self {
            SigningFormat::Ssh => "ssh",
            SigningFormat::Openpgp => "openpgp",
            SigningFormat::X509 => "x509",
        }
    }

    pub fn parse(text: &str) -> Option<SigningFormat> {
        SigningFormat::ALL.into_iter().find(|f| f.as_str() == text)
    }
}

/// How a profile signs in to a host.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SignInMethod {
    CredentialManager,
    GithubCli,
    GitlabCli,
    SshKey,
    Token,
}

/// What a sign-in may do besides git.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ApiAccess {
    Full,
    GitOnly,
    #[default]
    Unknown,
    /// The host has no API Monolith knows.
    None,
}

/// What the last look at a sign-in found.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum HostState {
    #[default]
    Connected,
    SignedOut,
    Unreachable,
}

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

/// A host a profile signs in to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct GitHost {
    pub id: GitHostId,
    pub profile_id: GitProfileId,
    pub kind: HostKind,
    /// What the server calls itself (`Forgejo`).
    pub flavour: Option<String>,
    /// `github.com`, `git.example.com:3000`, `dev.azure.com/org`.
    pub address: String,
    pub method: SignInMethod,
    /// It is the sign-in the user's other tools use (the default namespace or folder).
    pub machine_sign_in: bool,
    pub username: Option<String>,
    pub user_id: Option<String>,
    /// The name a credential helper keys by (a login, `oauth2`).
    pub credential_user: Option<String>,
    /// The address commits to this host carry instead of the profile's.
    pub commit_email: Option<String>,
    /// The address the host gives for the account, when it said one; for a Bitbucket Cloud API
    /// token, the account's e-mail the token is shown with (the host tells none).
    #[serde(default)]
    pub account_email: Option<String>,
    /// The address of the account's picture the host gave at the last look, on the host.
    #[serde(default)]
    pub avatar: Option<String>,
    pub ssh: Option<SshAuth>,
    pub api: ApiAccess,
    pub state: HostState,
    pub checked_at: Option<Timestamp>,
    pub position: u32,
}

/// How a host is reached over SSH.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SshAuth {
    pub user: String,
    pub port: Option<u16>,
    /// Without one, SSH chooses.
    pub key: Option<SshKeyRef>,
}

/// An SSH key on this computer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SshKeyRef {
    /// The private half, which is never opened here.
    pub path: String,
    pub fingerprint: String,
}

impl GitHost {
    /// What the host is called: the server's own word, else its kind's, else its address.
    pub fn name(&self) -> String {
        self.flavour.clone().unwrap_or_else(|| host_name(self.kind, &self.address))
    }

    /// The sign-in is the profile's own: no other tool uses it.
    pub fn own_sign_in(&self) -> bool {
        !self.machine_sign_in && self.method != SignInMethod::SshKey
    }

    /// The no-reply addresses the host gives this account, as far as they are known.
    pub fn no_reply(&self) -> Vec<String> {
        let host = self.address.split(['/', ':']).next().unwrap_or_default();
        match (self.kind, &self.username, &self.user_id) {
            (HostKind::Github, Some(login), Some(id)) => vec![format!("{id}+{login}@users.noreply.{host}")],
            (HostKind::Gitlab, Some(login), Some(id)) => vec![format!("{id}-{login}@users.noreply.{host}")],
            _ => Vec::new(),
        }
    }
}

/// What a host of a kind is called.
pub fn host_name(kind: HostKind, address: &str) -> String {
    match kind {
        HostKind::Github => "GitHub".to_string(),
        HostKind::Gitlab => "GitLab".to_string(),
        HostKind::Bitbucket => "Bitbucket".to_string(),
        HostKind::Gitea => "Gitea".to_string(),
        HostKind::AzureDevops => "Azure DevOps".to_string(),
        HostKind::Ssh => "SSH".to_string(),
        HostKind::Https => address.to_string(),
    }
}

/// What a host says of the account a sign-in is of. Nothing here is secret.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct HostUser {
    /// The account's name on the host, as shown (cleaned).
    pub login: String,
    pub id: Option<String>,
    /// The address the host gives for the account, when it says one.
    pub email: Option<String>,
    pub api: ApiAccess,
    /// What the server calls itself (`Forgejo`), when it is not its kind's word.
    pub flavour: Option<String>,
    /// The address of the account's picture, when the host gave one of its own.
    #[serde(default)]
    pub avatar: Option<String>,
}

/// A name a host answered, as it may be shown: no control or bidi characters, 100 at most.
pub fn clean_name(text: &str) -> String {
    text.trim().chars().filter(|c| !hidden(*c)).take(100).collect()
}

/// The hosts a profile may have.
pub const MAX_GIT_HOSTS: usize = 20;

/// A host's address as Monolith keeps it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostAddress {
    /// `github.com`, `git.example.com:3000`, `dev.azure.com/org`: lower case, without a scheme,
    /// a user or a path (but Azure's organization).
    pub address: String,
    /// The user an SSH address named (`git` of `git@host`).
    pub ssh_user: Option<String>,
    /// The port of an SSH address, when it is not 22.
    pub ssh_port: Option<u16>,
}

/// Why an address somebody typed for a host is not taken.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddressError {
    /// Not a host's address.
    Invalid,
    /// `http://`: only https, or SSH.
    HttpsOnly,
    /// An AI vendor's host (`net::banned_host`), which no request of Monolith reaches.
    Banned,
}

impl AddressError {
    pub fn code(self) -> &'static str {
        match self {
            AddressError::Invalid => "addressInvalid",
            AddressError::HttpsOnly => "httpsOnly",
            AddressError::Banned => "bannedHost",
        }
    }
}

/// A host name, with a port after a colon: letters, digits, dots, dashes and underscores.
fn plain_host(host: &str) -> bool {
    let (name, port) = match host.rsplit_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (host, None),
    };
    let label = |l: &str| {
        !l.is_empty() && !l.starts_with('-') && l.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    };
    !name.is_empty()
        && name.len() <= 253
        && name.split('.').all(label)
        && port.is_none_or(|p| p.parse::<u16>().is_ok_and(|p| p > 0))
}

/// Takes what somebody typed for a host of a kind: `https://` and paths are cut off, the host is
/// lower case, a port stays, a user only for SSH.
pub fn host_address(kind: HostKind, input: &str) -> Result<HostAddress, AddressError> {
    let text = input.trim();
    if text.is_empty()
        || text.len() > 300
        || text.starts_with('-')
        || text.chars().any(|c| hidden(c) || c.is_whitespace())
    {
        return Err(AddressError::Invalid);
    }
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("http://") {
        return Err(AddressError::HttpsOnly);
    }
    let (rest, ssh) = match lower.split_once("://") {
        Some(("https", rest)) => (&text[text.len() - rest.len()..], false),
        Some(("ssh", rest)) => (&text[text.len() - rest.len()..], true),
        Some(_) => return Err(AddressError::Invalid),
        None => (text, kind == HostKind::Ssh),
    };
    // `git@host:owner/repo`: what follows the colon is a path when it is no port.
    let scp = rest.split_once(':').filter(|(before, after)| {
        !lower.contains("://")
            && before.contains('@')
            && !before.contains('/')
            && after.split('/').next().is_none_or(|p| p.parse::<u16>().is_err())
    });
    let (authority, path) = match (scp, rest.find('/')) {
        (Some(parts), _) => parts,
        (None, Some(at)) => (&rest[..at], &rest[at + 1..]),
        (None, None) => (rest, ""),
    };
    let (user, host) = match authority.rsplit_once('@') {
        Some((user, host)) => (Some(user), host),
        None => (None, authority),
    };
    if user.is_some_and(|u| u.is_empty() || u.starts_with('-') || u.contains(':')) {
        return Err(AddressError::Invalid);
    }
    let host = host.to_ascii_lowercase();
    if !plain_host(&host) {
        return Err(AddressError::Invalid);
    }
    if crate::net::banned_host(&host) {
        return Err(AddressError::Banned);
    }
    if kind == HostKind::Ssh || ssh && user.is_some() {
        let (name, port) = match host.rsplit_once(':') {
            Some((name, port)) => (name.to_string(), port.parse::<u16>().ok().filter(|p| *p != 22)),
            None => (host.clone(), None),
        };
        let user = user.unwrap_or("git").to_string();
        return Ok(HostAddress { address: name, ssh_user: Some(user), ssh_port: port });
    }
    let host = host.strip_suffix(":443").unwrap_or(&host).to_string();
    if kind != HostKind::AzureDevops {
        return Ok(HostAddress { address: host, ssh_user: None, ssh_port: None });
    }
    // Azure DevOps: the organization is part of the address.
    let org = match host.strip_suffix(".visualstudio.com") {
        Some(org) => Some(org.to_string()),
        None if host == "dev.azure.com" => path.split('/').find(|p| !p.is_empty()).map(str::to_string),
        None => None,
    };
    let plain_org =
        |o: &String| o.len() <= 100 && o.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    match org.filter(plain_org) {
        Some(org) => Ok(HostAddress {
            address: format!("dev.azure.com/{}", org.to_ascii_lowercase()),
            ssh_user: None,
            ssh_port: None,
        }),
        None => Err(AddressError::Invalid),
    }
}

/// Where the host makes an access token with what Monolith needs; `None` for a kind without
/// one.
pub fn token_page(kind: HostKind, address: &str) -> Option<String> {
    let (host, org) = address.split_once('/').map_or((address, None), |(h, o)| (h, Some(o)));
    match kind {
        HostKind::Github => {
            Some(format!("https://{host}/settings/tokens/new?scopes=repo,workflow&description=Monolith"))
        }
        HostKind::Gitlab => Some(format!(
            "https://{host}/-/user_settings/personal_access_tokens?name=Monolith&scopes=read_api,read_user,read_repository,write_repository"
        )),
        HostKind::Bitbucket if host == "bitbucket.org" => {
            Some("https://id.atlassian.com/manage-profile/security/api-tokens".to_string())
        }
        HostKind::Bitbucket => Some(format!("https://{host}/plugins/servlet/access-tokens/manage")),
        HostKind::Gitea => Some(format!("https://{host}/user/settings/applications")),
        HostKind::AzureDevops => org.map(|org| format!("https://dev.azure.com/{org}/_usersSettings/tokens")),
        HostKind::Ssh | HostKind::Https => None,
    }
}

/// Where the host takes a public SSH key; `None` where Monolith knows no such page.
pub fn keys_page(kind: HostKind, address: &str) -> Option<String> {
    let (host, org) = address.split_once('/').map_or((address, None), |(h, o)| (h, Some(o)));
    match kind {
        HostKind::Github => Some(format!("https://{host}/settings/ssh/new")),
        HostKind::Gitlab => Some(format!("https://{host}/-/user_settings/ssh_keys")),
        HostKind::Bitbucket if host == "bitbucket.org" => {
            Some("https://bitbucket.org/account/settings/ssh-keys/".to_string())
        }
        HostKind::Bitbucket => Some(format!("https://{host}/plugins/servlet/ssh/account/keys")),
        HostKind::Gitea => Some(format!("https://{host}/user/settings/keys")),
        HostKind::AzureDevops => org.map(|org| format!("https://dev.azure.com/{org}/_usersSettings/keys")),
        HostKind::Ssh | HostKind::Https => None,
    }
}

/// A character nobody may put into a name: it is not seen, or turns the text around.
fn hidden(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

/// A profile's label: 1 to 40 characters, trimmed. `None` when it is none.
pub fn check_label(label: &str) -> Option<String> {
    let label = label.trim();
    let plain = !label.is_empty() && label.chars().count() <= 40 && !label.chars().any(hidden);
    plain.then(|| label.to_string())
}

/// What git drops around a name.
fn crud(c: char) -> bool {
    c <= ' ' || matches!(c, '.' | ',' | ':' | ';' | '<' | '>' | '"' | '\\' | '\'')
}

/// An author's name: 1 to 100 characters, of which git keeps something. `None` when it is none.
pub fn check_author_name(name: &str) -> Option<String> {
    let name = name.trim();
    let plain = name.chars().count() <= 100
        && !name.chars().any(|c| hidden(c) || matches!(c, '<' | '>'))
        && !name.trim_matches(crud).is_empty();
    plain.then(|| name.to_string())
}

/// An author's e-mail address: 3 to 254 characters, something on both sides of an `@`. `None`
/// when it is none.
pub fn check_author_email(email: &str) -> Option<String> {
    let email = email.trim();
    let plain = (3..=254).contains(&email.len())
        && !email.chars().any(|c| hidden(c) || c.is_whitespace() || matches!(c, '<' | '>'))
        && email.split_once('@').is_some_and(|(a, b)| !a.is_empty() && !b.is_empty());
    plain.then(|| email.to_string())
}

/// The letters in a profile's ring: of two or more words the first letter of the first two, of
/// one word its first two characters.
pub fn ring_letters(label: &str) -> String {
    let upper = |c: char| c.to_uppercase().collect::<String>();
    let first = |word: &str| word.chars().next().map(upper).unwrap_or_default();
    let mut words = label.split([' ', '.', '_', '-']).filter(|w| !w.is_empty());
    match (words.next(), words.next()) {
        (None, _) => "?".to_string(),
        (Some(word), None) => {
            let second = word.chars().nth(1).map(|c| c.to_lowercase().collect::<String>()).unwrap_or_default();
            first(word) + &second
        }
        (Some(a), Some(b)) => first(a) + &first(b),
    }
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
    /// Git's own name and e-mail: no profile has them, or the user chose git's own settings for
    /// the repository.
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
    /// The host of the repository's profile that it is on.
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
    /// The key that was changed, or why it could not be written (an error code).
    pub drift_detail: Option<String>,
    pub remote: Option<RepoRemote>,
    pub sign_in: Option<SignInNeed>,
}

/// What the user chose for a repository.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "kind", content = "id")]
pub enum IdentityChoice {
    Profile(GitProfileId),
    /// "Git's own settings".
    Own,
}

/// A key of a repository's settings with every value it has there, in order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyValues {
    pub key: String,
    pub values: Vec<String>,
}

impl KeyValues {
    pub fn one(key: impl Into<String>, value: impl Into<String>) -> KeyValues {
        KeyValues { key: key.into(), values: vec![value.into()] }
    }
}

/// What Monolith has in a repository's settings, and what was there before.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Written {
    pub applied: Vec<KeyValues>,
    /// Of every applied key; no values: it was not there.
    pub previous: Vec<KeyValues>,
    /// What the write of a key put in the place of which text: an undo gives the text back with
    /// the comment and the spacing it had.
    pub lines: Vec<KeyLines>,
}

/// The lines of one key before and after it was written (before: empty when it was not there).
/// Bytes, since nothing says in which encoding somebody wrote them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyLines {
    pub key: String,
    pub old: Vec<u8>,
    pub new: Vec<u8>,
}

/// Who gave a repository its profile.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "of")]
pub enum AssignmentSource {
    /// The user, for this repository.
    User,
    /// The user, for the repository with this key, which this one is a submodule of.
    Superproject(String),
    /// The first commit, push, pull or fetch in a repository whose e-mail is a profile's.
    Commit,
    /// The repository was cloned or made here.
    Clone,
}

/// What is kept for a repository that has a profile.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAssignment {
    pub common_dir: PathBuf,
    /// The checkout it was chosen in.
    pub top_level: PathBuf,
    pub source: AssignmentSource,
    pub written: Written,
    /// What is being written, while it is: after a crash either this or `written` is there.
    pub next: Option<Written>,
    /// Why it could not be written: an error code.
    pub problem: Option<String>,
}

/// How far a repository's profile is in its settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssignmentState {
    /// Nothing is assigned: git's own e-mail is the profile's, and the repository was listed.
    Seen,
    /// Nothing is assigned, and nothing ever is but by the user's pick: the user chose git's own
    /// settings, whichever profile its e-mail is.
    Own,
    Applied,
    /// Not written yet.
    Pending,
    /// It was being written when the app ended.
    Writing,
}

impl AssignmentState {
    const ALL: [AssignmentState; 5] = [
        AssignmentState::Seen,
        AssignmentState::Own,
        AssignmentState::Applied,
        AssignmentState::Pending,
        AssignmentState::Writing,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            AssignmentState::Seen => "seen",
            AssignmentState::Own => "own",
            AssignmentState::Applied => "applied",
            AssignmentState::Pending => "pending",
            AssignmentState::Writing => "writing",
        }
    }

    pub fn parse(text: &str) -> Option<AssignmentState> {
        AssignmentState::ALL.into_iter().find(|s| s.as_str() == text)
    }

    /// The repository has the profile, whether it could be written or not.
    pub fn assigned(self) -> bool {
        !matches!(self, AssignmentState::Seen | AssignmentState::Own)
    }
}

/// What the Git profile of a folder changes in the environment of the programs that run there
/// for a chat or a terminal.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ToolEnvChange {
    /// Names of [`TOOL_ENV_SET`] only.
    pub set: Vec<(String, String)>,
    /// Names of [`TOOL_ENV_UNSET`] only.
    pub unset: Vec<String>,
}

/// Where that comes from. Asked at every start of a chat or a terminal, so it starts no process.
pub trait ToolEnv: Send + Sync {
    fn for_folder(&self, cwd: &Path) -> ToolEnvChange;
}

/// The only names a Git profile sets: where `gh` and `glab` keep what they know. Never a token,
/// never git's own configuration.
pub const TOOL_ENV_SET: &[&str] = &["GH_CONFIG_DIR", "GLAB_CONFIG_DIR"];
/// The only names it takes away: they would win over the repository's settings.
pub const TOOL_ENV_UNSET: &[&str] =
    &["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_names_and_addresses_are_checked() {
        assert_eq!(check_label("  Open source ").as_deref(), Some("Open source"));
        assert_eq!(check_label(&"x".repeat(40)).map(|l| l.len()), Some(40));
        for bad in ["", "  ", "a\nb", "a\u{202e}b", "a\u{200b}", &"x".repeat(41)] {
            assert_eq!(check_label(bad), None, "{bad:?}");
        }
        for good in ["Sam", "Dr. Sam O'Hara, MSc", "\u{c6}lfr\u{113}d", "-x"] {
            assert_eq!(check_author_name(good).as_deref(), Some(good));
        }
        for bad in ["", " ", "Sam <x>", "a\tb", ".,:;", "''", "a\u{2066}b", &"x".repeat(101)] {
            assert_eq!(check_author_name(bad), None, "{bad:?}");
        }
        for good in ["a@b", " sam@example.com ", "1+sam@users.noreply.github.com", "a@b@c"] {
            assert_eq!(check_author_email(good).as_deref(), Some(good.trim()));
        }
        for bad in ["", "ab", "a@", "@b", "a b@c", "<a@b>", "a@b\nc", &format!("{}@b.c", "x".repeat(251))] {
            assert_eq!(check_author_email(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_ring_has_two_letters() {
        for (label, letters) in [
            ("Personal", "Pe"),
            ("Open source", "OS"),
            ("work_laptop.old", "WL"),
            ("x", "X"),
            ("\u{e9}COLE", "\u{c9}c"),
            ("", "?"),
            (" - ", "?"),
            ("a  b", "AB"),
        ] {
            assert_eq!(ring_letters(label), letters, "{label:?}");
        }
    }

    fn host(kind: HostKind, address: &str) -> GitHost {
        GitHost {
            id: GitHostId::new("h1"),
            profile_id: GitProfileId::new("p1"),
            kind,
            flavour: None,
            address: address.into(),
            method: SignInMethod::CredentialManager,
            machine_sign_in: false,
            username: Some("sam".into()),
            user_id: Some("42".into()),
            credential_user: None,
            commit_email: None,
            account_email: None,
            avatar: None,
            ssh: None,
            api: ApiAccess::Unknown,
            state: HostState::Connected,
            checked_at: None,
            position: 0,
        }
    }

    #[test]
    fn hosts_know_their_name_and_their_addresses() {
        assert_eq!(host(HostKind::Github, "github.com").no_reply(), ["42+sam@users.noreply.github.com"]);
        assert_eq!(host(HostKind::Gitlab, "git.example.com:8443").no_reply(), ["42-sam@users.noreply.git.example.com"]);
        assert!(host(HostKind::Gitea, "codeberg.org").no_reply().is_empty());
        let mut h = host(HostKind::Gitea, "codeberg.org");
        assert_eq!(h.name(), "Gitea");
        h.flavour = Some("Forgejo".into());
        assert_eq!(h.name(), "Forgejo");
        assert_eq!(host(HostKind::Https, "git.example.com").name(), "git.example.com");
        assert!(h.own_sign_in());
        h.machine_sign_in = true;
        assert!(!h.own_sign_in());
        let mut ssh = host(HostKind::Ssh, "git.example.com");
        ssh.method = SignInMethod::SshKey;
        assert!(!ssh.own_sign_in(), "the key is the user's");
    }

    #[test]
    fn addresses_are_taken_as_hosts() {
        let ok = |kind, input: &str| host_address(kind, input).map(|a| (a.address, a.ssh_user, a.ssh_port));
        let plain = |a: &str| Ok((a.to_string(), None, None));
        let ssh = |a: &str, u: &str, p: Option<u16>| Ok((a.to_string(), Some(u.to_string()), p));
        assert_eq!(ok(HostKind::Github, "github.com"), plain("github.com"));
        assert_eq!(ok(HostKind::Github, " https://GitHub.com/o/r.git "), plain("github.com"));
        assert_eq!(ok(HostKind::Gitea, "https://Git.Example.com:3000/x"), plain("git.example.com:3000"));
        assert_eq!(ok(HostKind::Gitlab, "https://gitlab.com:443"), plain("gitlab.com"));
        assert_eq!(ok(HostKind::Github, "https://sam@github.com/o"), plain("github.com"), "a user is no part of it");
        assert_eq!(ok(HostKind::AzureDevops, "https://dev.azure.com/Acme/p/_git/r"), plain("dev.azure.com/acme"));
        assert_eq!(ok(HostKind::AzureDevops, "acme.visualstudio.com"), plain("dev.azure.com/acme"));
        assert_eq!(ok(HostKind::Ssh, "git@Git.Example.com"), ssh("git.example.com", "git", None));
        assert_eq!(ok(HostKind::Ssh, "ssh://me@host.example:2222/o/r"), ssh("host.example", "me", Some(2222)));
        assert_eq!(ok(HostKind::Ssh, "host.example:22"), ssh("host.example", "git", None));
        assert_eq!(ok(HostKind::Ssh, "git@host.example:o/r.git"), ssh("host.example", "git", None));
        for (kind, bad, why) in [
            (HostKind::Github, "http://github.com", AddressError::HttpsOnly),
            (HostKind::Github, "", AddressError::Invalid),
            (HostKind::Github, "-oProxyCommand=x", AddressError::Invalid),
            (HostKind::Github, "git hub.com", AddressError::Invalid),
            (HostKind::Github, "git\u{202e}hub.com", AddressError::Invalid),
            (HostKind::Github, "ftp://github.com", AddressError::Invalid),
            (HostKind::Github, "https://u:p@github.com", AddressError::Invalid),
            (HostKind::Github, "github.com:99999", AddressError::Invalid),
            (HostKind::Github, "https://api.anthropic.com", AddressError::Banned),
            (HostKind::Gitea, "chatgpt.com:3000", AddressError::Banned),
            (HostKind::AzureDevops, "dev.azure.com", AddressError::Invalid),
            (HostKind::Ssh, "-x@host", AddressError::Invalid),
            (HostKind::Ssh, "x@-host", AddressError::Invalid),
        ] {
            assert_eq!(host_address(kind, bad).err(), Some(why), "{bad:?}");
        }
        assert_eq!(AddressError::Banned.code(), "bannedHost");
    }

    #[test]
    fn pages_of_a_host_are_on_that_host() {
        assert_eq!(
            token_page(HostKind::Github, "code.example.com").as_deref(),
            Some("https://code.example.com/settings/tokens/new?scopes=repo,workflow&description=Monolith")
        );
        assert_eq!(
            token_page(HostKind::AzureDevops, "dev.azure.com/acme").as_deref(),
            Some("https://dev.azure.com/acme/_usersSettings/tokens")
        );
        assert!(token_page(HostKind::Ssh, "x").is_none() && keys_page(HostKind::Https, "x").is_none());
        assert_eq!(
            keys_page(HostKind::Gitea, "codeberg.org").as_deref(),
            Some("https://codeberg.org/user/settings/keys")
        );
        assert_eq!(clean_name(" sam\u{202e}\n "), "sam");
        assert_eq!(clean_name(&"x".repeat(150)).len(), 100);
    }

    #[test]
    fn what_is_stored_has_stable_words() -> Result<(), serde_json::Error> {
        for state in AssignmentState::ALL {
            assert_eq!(AssignmentState::parse(state.as_str()), Some(state));
        }
        assert_eq!(AssignmentState::parse("x"), None);
        assert!(!AssignmentState::Seen.assigned() && AssignmentState::Writing.assigned());
        assert!(!AssignmentState::Own.assigned() && AssignmentState::Pending.assigned());
        assert_eq!(SigningFormat::parse("x509"), Some(SigningFormat::X509));
        assert_eq!(SigningFormat::parse("pgp"), None);
        let source = AssignmentSource::Superproject("k".into());
        let json = serde_json::to_value(&source)?;
        assert_eq!(json, serde_json::json!({ "kind": "superproject", "of": "k" }));
        assert_eq!(serde_json::from_value::<AssignmentSource>(json)?, source);
        assert_eq!(
            serde_json::to_value(IdentityChoice::Profile(GitProfileId::new("p")))?,
            serde_json::json!({ "kind": "profile", "id": "p" })
        );
        assert_eq!(serde_json::to_value(IdentityChoice::Own)?, serde_json::json!({ "kind": "own" }));
        assert_eq!(serde_json::from_str::<Written>("{}")?, Written::default());
        Ok(())
    }
}
