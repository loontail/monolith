//! A profile signs in to a host, on the user's click.
//! One method at a time, each as the program that keeps the sign-in does it: Git
//! Credential Manager (GitHub by its own accounts, other hosts by `get` and `store`), an access
//! token handed to git's helpers, the GitHub or GitLab command line, an SSH key.
//!
//! What the user sees comes as [`FlowEvent`]s; what the user answers as [`FlowAnswer`]s. Who the
//! sign-in is comes from the host afterwards ([`Verifier`]), never from what was typed, and on
//! "Sign in again" another account than before is named before it is kept. A sign-in that does
//! not end signed in leaves what was there before: what it added goes again, what it replaced
//! comes back. Nothing here keeps a secret: a token lives inside one call, in a [`Secret`].

use std::path::{Path, PathBuf};

use monolith_core::{ApiAccess, GitHost, HostKind, HostState, HostUser, SignInMethod, SshAuth, SshKeyRef};

use crate::clis::{Cli, CliKind, Logins};
use crate::config::Config;
use crate::credential::{Credential, CredentialAsk, GithubLogin, Manager, Secret, chain};
use crate::errors::FailureCode;
use crate::keys::{ActAs, SshProgram, provider};
use crate::run::{CancelToken, Git, GitError};
use crate::ssh::{HostKey, Ssh};
use crate::tools::{Tools, quoted, slashed};

/// What the user sees while a sign-in runs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FlowEvent {
    /// The sign-in goes on in the browser.
    Browser,
    /// In a window of Git Credential Manager.
    Window,
    /// A one-time code to enter on a page.
    Code { code: String, url: String },
    /// Several accounts are signed in: which one.
    ChooseAccount { accounts: Vec<String> },
    /// A host key nobody trusted yet.
    HostKey { algorithm: String, fingerprint: String, published: bool },
    /// The host is asked who the sign-in is.
    Checking,
    /// "Sign in again" signed another account in.
    OtherAccount { expected: String, actual: String },
}

/// What the user answers to a question of a [`FlowEvent`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FlowAnswer {
    Account(String),
    TrustHostKey,
    UseActual,
}

/// Where the user is.
pub trait FlowIo {
    fn event(&self, event: FlowEvent);
    /// Waits for the answer to the last question; `None` when the sign-in was cancelled.
    fn answer(&self) -> Option<FlowAnswer>;
    fn cancel(&self) -> &CancelToken;
}

/// How a token is shown to a host.
pub enum VerifyAuth<'a> {
    Bearer(&'a Secret),
    Basic(&'a str, &'a Secret),
}

/// Asks the host who a sign-in is. Codes: `unauthorized`, `hostScope`, `hostUnreachable`,
/// `tlsFailed`, `bannedHost`, …
pub trait Verifier {
    fn verify(&self, host: &GitHost, auth: VerifyAuth<'_>) -> Result<HostUser, String>;
}

/// Why a sign-in did not end signed in. `cancelled` is shown as nothing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FlowError {
    pub code: String,
    /// The program's or the host's words, cleaned; may be empty.
    pub message: String,
}

impl FlowError {
    pub fn new(code: &str, message: impl Into<String>) -> FlowError {
        FlowError { code: code.to_string(), message: message.into() }
    }

    fn cancelled() -> FlowError {
        FlowError::new("cancelled", "")
    }

    fn of(code: &str, e: &GitError) -> FlowError {
        if matches!(e, GitError::Cancelled { .. }) {
            return FlowError::cancelled();
        }
        if matches!(e, GitError::Timeout(_)) {
            return FlowError::new("signInTimeout", "");
        }
        FlowError::new(code, e.line())
    }

    /// A repository of the host could not be read with a sign-in: `refused` when the host said
    /// no to it, else what kept git from asking.
    fn of_probe(refused: &str, e: &GitError) -> FlowError {
        match e {
            GitError::Cancelled { .. } => FlowError::cancelled(),
            GitError::Timeout(_) => FlowError::new("hostUnreachable", ""),
            e => match e.cause() {
                Some(FailureCode::AuthNeeded | FailureCode::AuthDenied | FailureCode::RepoNotFound) => {
                    FlowError::new(refused, e.line())
                }
                Some(FailureCode::TlsFailed) => FlowError::new("tlsFailed", e.line()),
                Some(FailureCode::HostUnreachable) => FlowError::new("hostUnreachable", e.line()),
                _ => FlowError::new(refused, e.line()),
            },
        }
    }
}

/// A code of the hosts' client as the dialog words it (6.19): a host that is no such host, or
/// answers what nobody can read, refused the sign-in; one that took too long could not be reached.
pub fn flow_code(code: &str) -> &str {
    match code {
        "unauthorized" | "forbidden" | "notFound" | "httpStatus" | "badAnswer" | "redirectRefused" | "tooLarge"
        | "invalid" => "signInRefused",
        "timeout" => "hostUnreachable",
        other => other,
    }
}

/// What is signed in to.
pub struct Target<'a> {
    pub git: &'a Git,
    pub tools: &'a Tools,
    /// The profile, with `host` among its hosts.
    pub act: &'a ActAs,
    /// The host as it will be kept: its kind, address, method, and (signing in again) who it was.
    pub host: &'a GitHost,
    /// The user's own settings.
    pub user: &'a Config,
    /// A folder no repository's settings apply to.
    pub cwd: &'a Path,
    /// The folder `.ssh` is in.
    pub home: Option<&'a Path>,
    /// The window Git Credential Manager's windows belong to.
    pub parent: Option<String>,
    /// Where an SSH passphrase is asked.
    pub askpass: Option<&'a Path>,
    /// The folders of the other profiles (with their `gh` and `glab`): gh keys a token by its
    /// login alone, so a login of this profile's may be theirs too.
    pub others: &'a [PathBuf],
    /// A repository of the host's, read to check a sign-in where Monolith knows no interface
    /// (kind Https).
    pub probe: Option<&'a str>,
    /// Takes from the profile's own namespace, by name only, what Git Credential Manager keeps
    /// there beyond what its `erase` takes (Bitbucket's renewal token): `(namespace, address)`.
    pub forget: Option<fn(&str, &str)>,
}

/// How the sign-in starts.
pub enum Start {
    /// A new host.
    Connect {
        /// An access token the user typed.
        token: Option<Secret>,
        /// The user name that goes with it (a host of unknown kind; the e-mail of a Bitbucket
        /// API token).
        user: Option<String>,
        /// A GitHub account the user's other tools are signed in with, to use as it is.
        account: Option<String>,
        /// With a one-time code instead of the browser.
        device: bool,
        /// The SSH key, by its private half; `None`: SSH chooses.
        key: Option<(PathBuf, String)>,
    },
    /// "Sign in again" (a new token for "Replace token"; `user` as for a new host, when it is
    /// another than before).
    Again { token: Option<Secret>, user: Option<String>, device: bool },
}

/// The host, signed in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignedIn {
    pub host: GitHost,
}

/// The user name Bitbucket Cloud's git takes with an API token (its interface takes the
/// account's e-mail with it).
pub const BITBUCKET_API_TOKEN_USER: &str = "x-bitbucket-api-token-auth";
/// The user name Bitbucket Cloud takes with an access token of a repository, a project or a
/// workspace (its interface takes it as a bearer).
const BITBUCKET_ACCESS_TOKEN_USER: &str = "x-token-auth";

impl Target<'_> {
    /// The profile keeps this sign-in in its own namespace and folders.
    fn own(&self) -> bool {
        !self.act.profile.machine && !self.host.machine_sign_in
    }

    fn name(&self) -> &str {
        self.host.address.split('/').next().unwrap_or(&self.host.address)
    }

    fn manager<'s>(&'s self, io: &'s dyn FlowIo) -> Result<Manager<'s>, FlowError> {
        let exe = self.tools.credential_manager.as_deref().ok_or_else(|| FlowError::new("noCredentialManager", ""))?;
        Ok(Manager {
            git: self.git,
            exe,
            cwd: self.cwd,
            namespace: self.own().then_some(self.act.namespace.as_str()),
            provider: provider(self.host.kind, self.name()),
            parent: self.parent.clone(),
            cancel: Some(io.cancel()),
        })
    }

    /// The manager for what must happen whether or not the user cancelled: putting a sign-in
    /// back, signing out what a cancelled sign-in added.
    fn manager_without_cancel(&self) -> Result<Manager<'_>, FlowError> {
        let exe = self.tools.credential_manager.as_deref().ok_or_else(|| FlowError::new("noCredentialManager", ""))?;
        Ok(Manager {
            git: self.git,
            exe,
            cwd: self.cwd,
            namespace: self.own().then_some(self.act.namespace.as_str()),
            provider: provider(self.host.kind, self.name()),
            parent: None,
            cancel: None,
        })
    }

    /// The profile, as it signs in with `host`.
    fn with(&self, host: &GitHost) -> ActAs {
        let mut act = self.act.clone();
        act.hosts.retain(|h| h.id != host.id);
        act.hosts.push(host.clone());
        act
    }

    /// The sign-in git's helpers keep for `host`, asked without a question.
    fn kept(&self, host: &GitHost) -> Result<Option<Credential>, FlowError> {
        let act = self.with(host);
        let identity = chain(self.user, &act, host, self.tools, false);
        let ask = CredentialAsk::for_host(host);
        self.git.credential_fill(self.cwd, &ask, &identity).map_err(|e| FlowError::of("signInRefused", &e))
    }

    fn verify(&self, io: &dyn FlowIo, verify: &dyn Verifier, auth: VerifyAuth<'_>) -> Result<HostUser, FlowError> {
        io.event(FlowEvent::Checking);
        verify.verify(self.host, auth).map_err(|code| FlowError::new(flow_code(&code), ""))
    }

    /// Another host of the profile keeps its sign-in under the same address: what this one
    /// leaves behind may be that one's.
    fn shares_address(&self) -> bool {
        let name = self.name();
        self.act.hosts.iter().any(|h| {
            h.id != self.host.id
                && matches!(h.method, SignInMethod::CredentialManager | SignInMethod::Token)
                && h.address.split('/').next().is_some_and(|n| n.eq_ignore_ascii_case(name))
        })
    }

    /// What Git Credential Manager keeps for a Bitbucket host in the profile's own namespace
    /// beyond its `erase` goes too.
    fn forget_renewal(&self) {
        if self.own()
            && self.host.kind == HostKind::Bitbucket
            && self.host.method == SignInMethod::CredentialManager
            && let Some(forget) = self.forget
        {
            forget(&self.act.namespace, &CredentialAsk::for_host(self.host).url());
        }
    }

    /// The config folders of a command line whose logins may share a token with this one's:
    /// the user's own (`None`) and the other profiles'.
    fn cli_others(&self, kind: CliKind) -> Vec<Option<PathBuf>> {
        let name = folder_name(kind);
        let mut out: Vec<Option<PathBuf>> = Vec::new();
        if self.own() {
            out.push(None);
        }
        out.extend(self.others.iter().map(|d| Some(d.join(name))));
        out
    }

    /// Another config folder has this login of a host: gh keeps one token for both.
    fn login_shared(&self, kind: CliKind, exe: &Path, host: &str, login: &str) -> bool {
        kind == CliKind::Github
            && self.cli_others(kind).iter().any(|o| {
                let other = Cli { git: self.git, kind, exe, cwd: self.cwd, folder: o.as_deref(), cancel: None };
                other.logins(host).is_ok_and(|l| l.has(login))
            })
    }
}

/// The folder of a profile's that a command line keeps its sign-ins in.
fn folder_name(kind: CliKind) -> &'static str {
    match kind {
        CliKind::Github => "gh",
        CliKind::Gitlab => "glab",
    }
}

/// Signs in. Returns the host as it is kept from now on.
pub fn sign_in(t: &Target<'_>, start: Start, io: &dyn FlowIo, verify: &dyn Verifier) -> Result<SignedIn, FlowError> {
    let done = match (t.host.method, t.host.kind) {
        (SignInMethod::CredentialManager, HostKind::Github) => github_manager(t, start, io, verify),
        (SignInMethod::CredentialManager, _) => manager(t, start, io, verify),
        (SignInMethod::Token, _) => token(t, start, io, verify),
        (SignInMethod::GithubCli, _) => cli(t, CliKind::Github, start, io),
        (SignInMethod::GitlabCli, _) => cli(t, CliKind::Gitlab, start, io),
        (SignInMethod::SshKey, _) => ssh(t, start, io),
    };
    if io.cancel().is_cancelled() {
        return Err(FlowError::cancelled());
    }
    done
}

/// What the host said of the account, kept on the host.
fn apply_found(host: &mut GitHost, found: &HostUser) {
    // A look that tells no picture (a command line's) keeps the one of the same account.
    let same = host.username.as_deref().is_some_and(|u| u.eq_ignore_ascii_case(&found.login));
    host.avatar = found.avatar.clone().or_else(|| if same { host.avatar.take() } else { None });
    if !found.login.is_empty() {
        host.username = Some(found.login.clone());
    }
    host.user_id.clone_from(&found.id);
    host.flavour = found.flavour.clone().or(host.flavour.take());
    // A Bitbucket Cloud API token goes with the e-mail the user gave; the host tells none.
    let api_token = host.credential_user.as_deref() == Some(BITBUCKET_API_TOKEN_USER);
    if found.email.is_some() || !api_token {
        host.account_email.clone_from(&found.email);
    }
    host.api = found.api;
    // A browser sign-in to Bitbucket may not read private pull requests.
    if host.kind == HostKind::Bitbucket && host.method == SignInMethod::CredentialManager && host.api == ApiAccess::Full
    {
        host.api = ApiAccess::GitOnly;
    }
}

/// What the host said, kept.
fn signed_in(t: &Target<'_>, found: &HostUser, credential_user: Option<String>) -> SignedIn {
    let mut host = t.host.clone();
    host.credential_user = credential_user;
    host.username = None;
    apply_found(&mut host, found);
    host.state = HostState::Connected;
    SignedIn { host }
}

/// "Sign in again" signed another account in than the host had: `(expected, actual)`. A host
/// whose account had no name yet has nothing to compare with.
fn other_account(before: &GitHost, found: &HostUser) -> Option<(String, String)> {
    let expected = before.username.clone().filter(|u| !u.is_empty())?;
    if !found.login.is_empty() {
        return (!expected.eq_ignore_ascii_case(&found.login)).then(|| (expected, found.login.clone()));
    }
    // A host that keeps the name private still tells its number.
    match (&before.user_id, &found.id) {
        (Some(was), Some(is)) if was != is => Some((expected, is.clone())),
        _ => None,
    }
}

/// Asks whether another account than before is the one to keep.
fn take_other(io: &dyn FlowIo, expected: String, actual: String) -> Result<(), FlowError> {
    io.event(FlowEvent::OtherAccount { expected, actual });
    match io.answer() {
        Some(FlowAnswer::UseActual) => Ok(()),
        Some(_) => Err(FlowError::new("otherAccount", "")),
        None => Err(FlowError::cancelled()),
    }
}

/// GitHub through Git Credential Manager: by its own list of accounts.
fn github_manager(t: &Target<'_>, start: Start, io: &dyn FlowIo, verify: &dyn Verifier) -> Result<SignedIn, FlowError> {
    let m = t.manager(io)?;
    let url = Some(t.name()).filter(|h| *h != "github.com");
    let list = |m: &Manager<'_>| m.github_list(url).map_err(|e| FlowError::of("signInRefused", &e));
    let (device, again, existing) = match start {
        Start::Connect { account, device, .. } => (device, None, account),
        Start::Again { device, .. } => (device, t.host.credential_user.clone(), None),
    };
    let machine_account = existing.is_some();
    // The accounts this sign-in added: those not chosen go again, whatever happens.
    let mut added: Vec<String> = Vec::new();
    let forget = |added: &[String], keep: Option<&str>| {
        let Ok(quiet) = t.manager_without_cancel() else { return };
        for account in added.iter().filter(|a| Some(a.as_str()) != keep) {
            if let Err(e) = quiet.github_logout(url, account) {
                tracing::warn!(code = e.code(), "an account this sign-in added could not be signed out");
            }
        }
    };
    let chosen = match existing {
        // An account of the user's other tools: no sign-in, only a look.
        Some(account) => {
            let usual = Manager { namespace: None, ..t.manager(io)? };
            if !list(&usual)?.iter().any(|a| a.eq_ignore_ascii_case(&account)) {
                return Err(FlowError::new("signInRefused", ""));
            }
            account
        }
        None => {
            let before = list(&m)?;
            io.event(if device { FlowEvent::Window } else { FlowEvent::Browser });
            let how = if device { GithubLogin::Device } else { GithubLogin::Browser };
            m.github_login(url, how, again.as_deref()).map_err(|e| FlowError::of("signInRefused", &e))?;
            let after = list(&m)?;
            added = after.iter().filter(|a| !before.contains(a)).cloned().collect();
            let picked = match (added.as_slice(), after.as_slice()) {
                ([one], _) => Ok(one.clone()),
                ([], [one]) => Ok(one.clone()),
                ([], []) => Err(FlowError::new("signInRefused", "")),
                _ => {
                    io.event(FlowEvent::ChooseAccount { accounts: after.clone() });
                    match io.answer() {
                        Some(FlowAnswer::Account(a)) if after.contains(&a) => Ok(a),
                        Some(_) => Err(FlowError::new("signInRefused", "")),
                        None => Err(FlowError::cancelled()),
                    }
                }
            };
            match picked {
                Ok(a) => a,
                Err(e) => {
                    forget(&added, None);
                    return Err(e);
                }
            }
        }
    };
    let result = (|| {
        if let Some(expected) = again.as_ref().filter(|e| !e.eq_ignore_ascii_case(&chosen)) {
            take_other(io, expected.clone(), chosen.clone())?;
        }
        let mut host = t.host.clone();
        host.credential_user = Some(chosen.clone());
        let usual = !t.own() || machine_account;
        host.machine_sign_in = usual;
        let target = Target { host: &host, ..clone_target(t) };
        let credential = target.kept(&host)?.ok_or_else(|| FlowError::new("signInRefused", ""))?;
        let found = target.verify(io, verify, VerifyAuth::Bearer(&credential.password))?;
        let mut done = signed_in(&target, &found, Some(chosen.clone()));
        done.host.machine_sign_in = usual;
        go_on(io)?;
        Ok(done)
    })();
    match &result {
        Ok(_) => forget(&added, Some(&chosen)),
        Err(_) => forget(&added, None),
    }
    result
}

/// The user did not cancel: what comes next may be kept.
fn go_on(io: &dyn FlowIo) -> Result<(), FlowError> {
    if io.cancel().is_cancelled() { Err(FlowError::cancelled()) } else { Ok(()) }
}

/// A copy of the target's borrows.
fn clone_target<'a>(t: &Target<'a>) -> Target<'a> {
    Target {
        git: t.git,
        tools: t.tools,
        act: t.act,
        host: t.host,
        user: t.user,
        cwd: t.cwd,
        home: t.home,
        parent: t.parent.clone(),
        askpass: t.askpass,
        others: t.others,
        probe: t.probe,
        forget: t.forget,
    }
}

/// How a host takes a token: Bitbucket Cloud's API tokens and Azure DevOps' personal tokens by a
/// pair, every other one as a bearer.
fn auth_for<'s>(kind: HostKind, address: &str, user: &'s str, token: &'s Secret) -> VerifyAuth<'s> {
    match kind {
        HostKind::Bitbucket if address == "bitbucket.org" && user.contains('@') => VerifyAuth::Basic(user, token),
        HostKind::AzureDevops => VerifyAuth::Basic(user, token),
        _ => VerifyAuth::Bearer(token),
    }
}

/// How a sign-in a helper keeps for `host` is shown to its interface: a Bitbucket Cloud API
/// token with the account's e-mail, which git's helpers do not keep.
pub fn kept_auth<'s>(host: &'s GitHost, credential: &'s Credential) -> VerifyAuth<'s> {
    if credential.username == BITBUCKET_API_TOKEN_USER
        && let Some(email) = host.account_email.as_deref()
    {
        return VerifyAuth::Basic(email, &credential.password);
    }
    auth_for(host.kind, &host.address, &credential.username, &credential.password)
}

/// Every other host through Git Credential Manager: `get`, which signs in when it has nothing,
/// then `store`. "Sign in again": what it keeps is read, erased, asked anew, and put back when the
/// new sign-in does not come. A new host that does not end signed in leaves nothing in the
/// profile's namespace (GitLab's browser sign-in is kept by the manager while it is asked).
fn manager(t: &Target<'_>, start: Start, io: &dyn FlowIo, verify: &dyn Verifier) -> Result<SignedIn, FlowError> {
    let m = t.manager(io)?;
    let quiet = t.manager_without_cancel()?;
    if t.host.kind == HostKind::Https && t.probe.is_none() {
        return Err(FlowError::new("repoUnknown", ""));
    }
    let mut ask = CredentialAsk::for_host(t.host);
    ask.username = None;
    // The host's own sign-in, by the name it is kept under.
    let mut own_ask = ask.clone();
    own_ask.username = t.host.credential_user.clone();
    let again = matches!(start, Start::Again { .. });
    // A failed look is no reason to take away what may be there.
    let old = if again { quiet.get(&own_ask, false).map_err(|e| FlowError::of("signInRefused", &e))? } else { None };
    if old.is_some() {
        quiet.erase(&own_ask).map_err(|e| FlowError::of("signInRefused", &e))?;
    }
    if again {
        // Else the manager renews the old one without asking.
        t.forget_renewal();
    }
    // What this sign-in leaves goes (in the user's own namespace only what Monolith stored):
    // what it replaced comes back.
    let undo = |stored: Option<&str>| {
        let alone = t.own() && !t.shares_address();
        if alone || stored.is_some() {
            let mut gone = ask.clone();
            gone.username = stored.map(str::to_string);
            if let Err(e) = quiet.erase(&gone) {
                tracing::warn!(code = e.code(), "what a sign-in left could not be taken away");
            }
        }
        if alone {
            t.forget_renewal();
        }
        if let Some(old) = &old
            && let Err(e) = quiet.store(&own_ask, old)
        {
            tracing::warn!(code = e.code(), "the sign-in before could not be kept again");
        }
    };
    io.event(FlowEvent::Window);
    let credential = match m.get(&ask, true) {
        Ok(Some(c)) => c,
        Ok(None) => {
            undo(None);
            return Err(FlowError::new("signInRefused", ""));
        }
        Err(e) => {
            undo(None);
            return Err(FlowError::of("signInRefused", &e));
        }
    };
    let mut stored = None;
    let result = (|| {
        let found = match t.host.kind {
            // No interface Monolith knows: a repository of the host is read with it below.
            HostKind::Https => HostUser {
                login: credential.username.clone(),
                id: None,
                email: None,
                api: ApiAccess::None,
                flavour: None,
                avatar: None,
            },
            kind => {
                let first =
                    t.verify(io, verify, auth_for(kind, &t.host.address, &credential.username, &credential.password));
                match first {
                    Err(e) if e.code == "signInRefused" && kind != HostKind::Gitlab => {
                        t.verify(io, verify, VerifyAuth::Basic(&credential.username, &credential.password))
                    }
                    other => other,
                }?
            }
        };
        if again && let Some((expected, actual)) = other_account(t.host, &found) {
            take_other(io, expected, actual)?;
        }
        go_on(io)?;
        quiet.store(&ask, &credential).map_err(|e| FlowError::of("noHelper", &e))?;
        stored = Some(credential.username.clone());
        if t.host.kind == HostKind::Https
            && let Some(url) = t.probe
        {
            io.event(FlowEvent::Checking);
            let mut host = t.host.clone();
            host.credential_user = Some(credential.username.clone());
            let identity = chain(t.user, &t.with(&host), &host, t.tools, false);
            t.git
                .ls_remote_as(t.cwd, url, &identity, Some(io.cancel()))
                .map_err(|e| FlowError::of_probe("signInRefused", &e))?;
        }
        let user = Some(credential.username.clone()).filter(|u| !u.is_empty());
        let mut done = signed_in(t, &found, user);
        done.host.machine_sign_in = !t.own();
        Ok(done)
    })();
    if result.is_err() {
        undo(stored.as_deref());
    }
    result
}

/// An access token: checked with the host, handed to git's helpers through the pinned chain,
/// and read back without a question to prove that one keeps it. What the helpers kept before
/// under the same name comes back when the new one does not hold.
fn token(t: &Target<'_>, start: Start, io: &dyn FlowIo, verify: &dyn Verifier) -> Result<SignedIn, FlowError> {
    let again = matches!(start, Start::Again { .. });
    let address = t.host.address.as_str();
    let bitbucket_cloud = t.host.kind == HostKind::Bitbucket && address == "bitbucket.org";
    let (token, typed_user) = match start {
        Start::Connect { token, user, .. } => (token, user),
        Start::Again { token, user, .. } => {
            let before = match t.host.kind {
                HostKind::Bitbucket => t.host.account_email.clone(),
                _ => t.host.credential_user.clone(),
            };
            (token, user.or(before))
        }
    };
    let token = token.filter(|s| !s.is_empty()).ok_or_else(|| FlowError::new("tokenRefused", ""))?;
    if t.host.kind == HostKind::Https && t.probe.is_none() {
        return Err(FlowError::new("repoUnknown", ""));
    }
    let found = match t.host.kind {
        HostKind::Https => None,
        kind => {
            let user = typed_user.clone().unwrap_or_default();
            let auth = auth_for(kind, address, &user, &token);
            Some(t.verify(io, verify, auth).map_err(|e| match e.code.as_str() {
                "signInRefused" => FlowError::new("tokenRefused", ""),
                _ => e,
            })?)
        }
    };
    let api_token = bitbucket_cloud && typed_user.as_deref().is_some_and(|u| u.contains('@'));
    let username = match (t.host.kind, &found) {
        (HostKind::Bitbucket, _) if api_token => BITBUCKET_API_TOKEN_USER.to_string(),
        (HostKind::Bitbucket, _) if bitbucket_cloud => BITBUCKET_ACCESS_TOKEN_USER.to_string(),
        (HostKind::AzureDevops, _) => "pat".to_string(),
        (HostKind::Https, _) => {
            typed_user.clone().filter(|u| !u.is_empty()).ok_or_else(|| FlowError::new("nameInvalid", ""))?
        }
        (_, Some(found)) if !found.login.is_empty() => found.login.clone(),
        _ => typed_user.clone().unwrap_or_else(|| "x-access-token".into()),
    };
    let found = found.unwrap_or_else(|| HostUser {
        login: username.clone(),
        id: None,
        email: None,
        api: ApiAccess::None,
        flavour: None,
        avatar: None,
    });
    if again && let Some((expected, actual)) = other_account(t.host, &found) {
        take_other(io, expected, actual)?;
    }
    let mut host = t.host.clone();
    host.credential_user = Some(username.clone());
    host.machine_sign_in = !t.own();
    if api_token {
        host.account_email.clone_from(&typed_user);
    }
    let act = t.with(&host);
    let identity = chain(t.user, &act, &host, t.tools, false);
    let ask = CredentialAsk::for_host(&host);
    let credential = Credential { username, password: token };
    go_on(io)?;
    // Kept under the same name before: put back if this one does not hold.
    let before = t.git.credential_fill(t.cwd, &ask, &identity).ok().flatten();
    let undo = || {
        if let Err(e) = t.git.credential_reject(t.cwd, &ask, &identity) {
            tracing::warn!(code = e.code(), "a token that did not hold could not be taken away");
        }
        if let Some(before) = &before
            && let Err(e) = t.git.credential_approve(t.cwd, &ask, before, &identity)
        {
            tracing::warn!(code = e.code(), "the sign-in before could not be kept again");
        }
    };
    t.git.credential_approve(t.cwd, &ask, &credential, &identity).map_err(|e| FlowError::of("noHelper", &e))?;
    let result = (|| {
        let kept = t.git.credential_fill(t.cwd, &ask, &identity).map_err(|e| FlowError::of("noHelper", &e))?;
        if kept.is_none_or(|k| k.password.reveal() != credential.password.reveal()) {
            return Err(FlowError::new("noHelper", ""));
        }
        // A host of unknown kind is checked by reading one of its repositories.
        if t.host.kind == HostKind::Https
            && let Some(url) = t.probe
        {
            io.event(FlowEvent::Checking);
            t.git
                .ls_remote_as(t.cwd, url, &identity, Some(io.cancel()))
                .map_err(|e| FlowError::of_probe("tokenRefused", &e))?;
        }
        go_on(io)
    })();
    if let Err(e) = result {
        undo();
        return Err(e);
    }
    let target = Target { host: &host, ..clone_target(t) };
    let mut done = signed_in(&target, &found, Some(credential.username.clone()));
    done.host.machine_sign_in = host.machine_sign_in;
    Ok(done)
}

/// The GitHub or GitLab command line, in the profile's own folder (the user's own for a sign-in
/// the user's other tools use). A sign-in that is not kept (another account than before that the
/// user did not take, a cancel, a token gh could only keep in plain text) is undone in the folder.
fn cli(t: &Target<'_>, kind: CliKind, start: Start, io: &dyn FlowIo) -> Result<SignedIn, FlowError> {
    let exe = match kind {
        CliKind::Github => t.tools.gh.as_deref(),
        CliKind::Gitlab => t.tools.glab.as_deref(),
    }
    .ok_or_else(|| FlowError::new("methodUnavailable", ""))?;
    let folder = t.act.dir.join(folder_name(kind));
    if t.own() {
        std::fs::create_dir_all(&folder).map_err(|e| FlowError::new("configReadOnly", e.to_string()))?;
    }
    let place = t.own().then_some(folder.as_path());
    let c = Cli { git: t.git, kind, exe, cwd: t.cwd, folder: place, cancel: Some(io.cancel()) };
    let quiet = Cli { git: t.git, kind, exe, cwd: t.cwd, folder: place, cancel: None };
    let host = t.name();
    let (device, again) = match start {
        Start::Connect { device, .. } => (device, None),
        Start::Again { device, .. } => (device, t.host.credential_user.clone()),
    };
    if kind == CliKind::Gitlab && t.own() {
        // glab keeps one sign-in per host on this computer: the user's own one holds it.
        let usual = Cli { git: t.git, kind, exe, cwd: t.cwd, folder: None, cancel: None };
        if usual.status(host).ok().flatten().is_some() {
            return Err(FlowError::new("glabTaken", ""));
        }
    }
    let before = quiet.logins(host).map_err(|e| FlowError::of("signInRefused", &e))?;
    let mut on_code = |code: crate::clis::Code| {
        io.event(FlowEvent::Code { code: code.code, url: code.url });
    };
    if kind == CliKind::Gitlab && !device {
        io.event(FlowEvent::Browser);
    }
    let mut plain_text = false;
    let result = (|| {
        let out = c.login(host, device, &mut on_code).map_err(|e| FlowError::of("signInRefused", &e))?;
        plain_text = out.plain_text;
        let login = quiet.status(host).map_err(|e| FlowError::of("signInRefused", &e))?;
        let login = login.ok_or_else(|| FlowError::new("signInRefused", ""))?;
        if out.plain_text {
            return Err(FlowError::new("noKeyring", ""));
        }
        if let Some(expected) = again.as_ref().filter(|e| !e.eq_ignore_ascii_case(&login)) {
            take_other(io, expected.clone(), login.clone())?;
        }
        go_on(io)?;
        Ok(login)
    })();
    let login = match result {
        Ok(login) => login,
        Err(e) => {
            undo_cli(t, kind, exe, &quiet, host, &before, plain_text);
            return Err(e);
        }
    };
    let found =
        HostUser { login: login.clone(), id: None, email: None, api: ApiAccess::Full, flavour: None, avatar: None };
    let same = t.host.username.as_deref().is_some_and(|u| u.eq_ignore_ascii_case(&login));
    let mut done = signed_in(t, &found, Some(login));
    // The command line tells no number; the account's stays when it is the same account.
    if same {
        done.host.user_id.clone_from(&t.host.user_id);
    }
    done.host.machine_sign_in = !t.own();
    Ok(done)
}

/// Puts a command line's folder back as it was before a sign-in that is not kept. glab keeps one
/// sign-in per host, which the sign-in replaced: it goes. gh: the login it added goes (unless
/// another folder shares its token, or the folder had it before; a token in plain text goes
/// always), and the login the folder used before is used again.
fn undo_cli(t: &Target<'_>, kind: CliKind, exe: &Path, quiet: &Cli<'_>, host: &str, before: &Logins, plain_text: bool) {
    let warn = |e: GitError| tracing::warn!(code = e.code(), "a sign-in that was not kept could not be undone");
    let now = match quiet.logins(host) {
        Ok(now) => now,
        Err(e) => return warn(e),
    };
    let Some(added) = now.active.clone() else { return };
    if before.active.as_deref().is_some_and(|b| b.eq_ignore_ascii_case(&added)) && !plain_text {
        return;
    }
    match kind {
        CliKind::Gitlab => {
            if let Err(e) = quiet.logout(host, None) {
                warn(e);
            }
        }
        CliKind::Github => {
            let new = !before.has(&added);
            let shared = new && t.login_shared(kind, exe, host, &added);
            // A folder that had nothing goes back to nothing; a token in the key store that
            // another folder uses stays there.
            if before.active.is_none()
                && (shared || plain_text)
                && let Some(folder) = quiet.folder
            {
                if let Err(e) = forget_folder(folder) {
                    tracing::warn!(error = %e, "a sign-in that was not kept could not be undone");
                }
                return;
            }
            if (plain_text || new && !shared)
                && let Err(e) = quiet.logout(host, Some(&added))
            {
                return warn(e);
            }
            if let Some(was) = before.active.as_deref()
                && quiet.status(host).ok().flatten().is_none_or(|n| !n.eq_ignore_ascii_case(was))
                && let Err(e) = quiet.switch(host, was)
            {
                warn(e);
            }
        }
    }
}

/// The SSH command git runs: the user's own, else git's SSH.
fn ssh_base(t: &Target<'_>) -> SshProgram {
    SshProgram::configured(t.git, t.user).unwrap_or_else(|| SshProgram {
        command: t.tools.ssh.as_deref().and_then(|p| quoted(&slashed(p))).unwrap_or_else(|| "ssh".to_string()),
        open_ssh: true,
    })
}

/// The program's name of a command line, for a message.
fn program_name(command: &str) -> String {
    let command = command.trim();
    let program = match command.chars().next() {
        Some(q @ ('"' | '\'')) => command[1..].split(q).next().unwrap_or_default(),
        _ => command.split(' ').next().unwrap_or_default(),
    };
    program.rsplit(['/', '\\']).next().unwrap_or_default().chars().take(60).collect()
}

/// The host's SSH name and port.
fn ssh_address(t: &Target<'_>, auth: &SshAuth) -> (String, Option<u16>) {
    match (t.host.kind, t.name()) {
        (HostKind::AzureDevops, _) => ("ssh.dev.azure.com".to_string(), auth.port),
        (_, name) => (name.split(':').next().unwrap_or(name).to_string(), auth.port),
    }
}

/// An SSH key: the host's key first (trusted only on the user's word, never a changed one),
/// then a test of the sign-in, which may ask the key's passphrase. Nothing is kept but the key's
/// path and fingerprint. Monolith checks with OpenSSH only: another program of the user's
/// (PuTTY's plink) is named instead of a check it cannot do.
fn ssh(t: &Target<'_>, start: Start, io: &dyn FlowIo) -> Result<SignedIn, FlowError> {
    let home = t.home.ok_or_else(|| FlowError::new("sshFailed", "no home folder"))?;
    let base = ssh_base(t);
    if !base.open_ssh {
        return Err(FlowError::new("sshUnchecked", program_name(&base.command)));
    }
    let s = Ssh { git: t.git, tools: t.tools, home, cwd: t.cwd };
    let auth = t.host.ssh.clone().unwrap_or(SshAuth { user: "git".into(), port: None, key: None });
    let (name, port) = ssh_address(t, &auth);
    let key = match start {
        Start::Connect { key, .. } => key,
        Start::Again { .. } => auth.key.as_ref().map(|k| (PathBuf::from(&k.path), k.fingerprint.clone())),
    };
    let known = s.known(&name, port).map_err(|e| FlowError::of("sshFailed", &e))?;
    if known.is_empty() {
        let keys = s.scan(&name, port).map_err(|e| FlowError::of("hostUnreachable", &e))?;
        let Some(best) = keys.into_iter().next() else { return Err(FlowError::new("hostUnreachable", "")) };
        let HostKey { algorithm, fingerprint, published, .. } = best.clone();
        io.event(FlowEvent::HostKey { algorithm, fingerprint, published });
        match io.answer() {
            Some(FlowAnswer::TrustHostKey) => {
                go_on(io)?;
                s.trust(&best).map_err(|e| FlowError::of("sshFailed", &e))?;
            }
            Some(_) => return Err(FlowError::new("hostKeyUnknown", "")),
            None => return Err(FlowError::cancelled()),
        }
    }
    io.event(FlowEvent::Checking);
    let path = key.as_ref().map(|(p, _)| p.as_path());
    let test = s
        .test(&base.command, &auth.user, &name, port, path, t.askpass, Some(io.cancel()))
        .map_err(|f| FlowError::new(f.code, f.message))?;
    let mut host = t.host.clone();
    host.ssh = Some(SshAuth {
        user: auth.user,
        port,
        key: key.map(|(path, fingerprint)| SshKeyRef { path: path.to_string_lossy().into_owned(), fingerprint }),
    });
    host.username = test.user.or(host.username);
    host.api = ApiAccess::GitOnly;
    host.state = HostState::Connected;
    host.machine_sign_in = false;
    Ok(SignedIn { host })
}

impl Git {
    /// `git ls-remote` of an address as `identity`, which asks nobody: whether a sign-in reads it.
    pub fn ls_remote_as(
        &self,
        dir: &Path,
        url: &str,
        identity: &crate::identity::ProcessIdentity,
        cancel: Option<&CancelToken>,
    ) -> Result<(), GitError> {
        let checked = crate::remote_url::check_address(url).map_err(|_| GitError::Invalid("not an address".into()))?;
        if checked.protocol != monolith_core::RemoteProtocol::Https {
            return Err(GitError::Invalid("not an https address".into()));
        }
        let args = ["ls-remote", "--heads", "--", url];
        let invocation = self.invocation(dir, &args, crate::invocation::Kind::Net, identity);
        let mut spec = crate::run::RunSpec::new(invocation, crate::invocation::Kind::Net)
            .limit(std::time::Duration::from_secs(60));
        if let Some(cancel) = cancel {
            spec = spec.cancel(cancel);
        }
        let out = self.execute(spec)?;
        if out.success() { Ok(()) } else { Err(crate::credential::failed("ls-remote", &out)) }
    }
}

/// What a sign-out did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SignedOut {
    /// The sign-in is gone from where it was kept.
    Done,
    /// The profile's folder forgot it; the key store keeps the token another folder uses too.
    FolderOnly,
    /// It was the user's own (or an SSH key): Monolith forgets it, nothing else changes.
    Forgotten,
}

/// What [`sign_out`] would do, asked before (the words of the Disconnect question). gh's shared
/// logins are looked up; nothing changes.
pub fn sign_out_plan(t: &Target<'_>) -> SignedOut {
    if !t.own() || t.host.method == SignInMethod::SshKey {
        return SignedOut::Forgotten;
    }
    let Some(exe) = t.tools.gh.as_deref().filter(|_| t.host.method == SignInMethod::GithubCli) else {
        return SignedOut::Done;
    };
    let folder = t.act.dir.join(folder_name(CliKind::Github));
    let mine = Cli { git: t.git, kind: CliKind::Github, exe, cwd: t.cwd, folder: Some(&folder), cancel: None };
    let host = t.name();
    match cli_login(&mine, host, t.host) {
        Some(login) if t.login_shared(CliKind::Github, exe, host, &login) => SignedOut::FolderOnly,
        _ => SignedOut::Done,
    }
}

/// The login of a folder that a host is: its own one when the folder has it, else the one the
/// folder uses.
fn cli_login(cli: &Cli<'_>, host: &str, of: &GitHost) -> Option<String> {
    let logins = cli.logins(host).ok()?;
    match of.credential_user.as_deref() {
        Some(login) if logins.has(login) => Some(login.to_string()),
        Some(_) => None,
        None => logins.active,
    }
}

/// Signs a host of a profile out. The other profiles' folders ([`Target::others`]) may share a
/// token of gh's.
pub fn sign_out(t: &Target<'_>) -> Result<SignedOut, FlowError> {
    if !t.own() || t.host.method == SignInMethod::SshKey {
        return Ok(SignedOut::Forgotten);
    }
    let fail = |e: GitError| FlowError::of("signOutFailed", &e);
    match t.host.method {
        SignInMethod::CredentialManager if t.host.kind == HostKind::Github => {
            let never = CancelToken::new();
            let m = Manager {
                git: t.git,
                exe: t.tools.credential_manager.as_deref().ok_or_else(|| FlowError::new("noCredentialManager", ""))?,
                cwd: t.cwd,
                namespace: Some(t.act.namespace.as_str()),
                provider: None,
                parent: None,
                cancel: Some(&never),
            };
            let url = Some(t.name()).filter(|h| *h != "github.com");
            match t.host.credential_user.as_deref() {
                Some(account) if m.github_list(url).map_err(fail)?.iter().any(|a| a == account) => {
                    m.github_logout(url, account).map_err(fail)?;
                }
                _ => {}
            }
            Ok(SignedOut::Done)
        }
        SignInMethod::CredentialManager | SignInMethod::Token => {
            let identity = chain(t.user, t.act, t.host, t.tools, false);
            t.git.credential_reject(t.cwd, &CredentialAsk::to_forget(t.host), &identity).map_err(fail)?;
            t.forget_renewal();
            Ok(SignedOut::Done)
        }
        SignInMethod::GithubCli | SignInMethod::GitlabCli => {
            let kind = if t.host.method == SignInMethod::GithubCli { CliKind::Github } else { CliKind::Gitlab };
            let exe = match kind {
                CliKind::Github => t.tools.gh.as_deref(),
                CliKind::Gitlab => t.tools.glab.as_deref(),
            };
            let exe = exe.ok_or_else(|| FlowError::new("methodUnavailable", ""))?;
            let folder = t.act.dir.join(folder_name(kind));
            let mine = Cli { git: t.git, kind, exe, cwd: t.cwd, folder: Some(&folder), cancel: None };
            let host = t.name();
            let Some(login) = cli_login(&mine, host, t.host) else {
                return Ok(SignedOut::Done);
            };
            // gh keys its token by host and login alone: another folder with the login keeps it.
            if t.login_shared(kind, exe, host, &login) {
                forget_folder(&folder).map_err(|e| FlowError::new("signOutFailed", e.to_string()))?;
                return Ok(SignedOut::FolderOnly);
            }
            mine.logout(host, Some(&login)).map_err(fail)?;
            Ok(SignedOut::Done)
        }
        SignInMethod::SshKey => Ok(SignedOut::Forgotten),
    }
}

/// Two sign-ins of one host of a profile are kept in the same place: signing one out would end
/// the other too.
pub fn same_place(a: &GitHost, b: &GitHost) -> bool {
    use SignInMethod as M;
    let same_user = match (&a.credential_user, &b.credential_user) {
        (Some(x), Some(y)) => x.eq_ignore_ascii_case(y),
        (None, None) => true,
        _ => false,
    };
    if a.machine_sign_in != b.machine_sign_in {
        return false;
    }
    match (a.method, b.method) {
        (M::SshKey, M::SshKey) | (M::GitlabCli, M::GitlabCli) => true,
        (M::GithubCli, M::GithubCli) => same_user,
        (M::CredentialManager | M::Token, M::CredentialManager | M::Token) => {
            let (x, y) = (CredentialAsk::to_forget(a), CredentialAsk::to_forget(b));
            (x.host.as_str(), &x.path) == (y.host.as_str(), &y.path) && same_user
        }
        _ => false,
    }
}

/// Empties a profile's config folder of a command line: what it knew of its sign-ins goes.
fn forget_folder(folder: &Path) -> std::io::Result<()> {
    if folder.is_dir() {
        std::fs::remove_dir_all(folder)?;
    }
    std::fs::create_dir_all(folder)
}

/// What a look at a sign-in found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Checked {
    pub state: HostState,
    /// The host with what the host said now (its user name).
    pub host: GitHost,
}

/// Looks whether a host of a profile is still signed in, asking nobody anything. What cannot
/// be told without a question (a key's passphrase, a host of unknown kind with no repository to
/// read, an SSH program that is not OpenSSH) keeps the state it had.
pub fn check(t: &Target<'_>, verify: &dyn Verifier) -> Checked {
    let mut host = t.host.clone();
    let state = match t.host.method {
        SignInMethod::CredentialManager | SignInMethod::Token => match t.kept(t.host) {
            Ok(Some(credential)) if t.host.kind == HostKind::Https => match t.probe {
                Some(url) => {
                    let identity = chain(t.user, &t.with(t.host), t.host, t.tools, false);
                    match t.git.ls_remote_as(t.cwd, url, &identity, None) {
                        Ok(()) => {
                            host.username = host.username.or(Some(credential.username.clone()));
                            HostState::Connected
                        }
                        Err(e) => match FlowError::of_probe("signInRefused", &e).code.as_str() {
                            "signInRefused" => HostState::SignedOut,
                            _ => HostState::Unreachable,
                        },
                    }
                }
                None => t.host.state,
            },
            Ok(Some(credential)) => {
                let mut answer = verify.verify(t.host, kept_auth(t.host, &credential));
                if matches!(&answer, Err(code) if code == "unauthorized")
                    && t.host.kind != HostKind::Gitlab
                    && credential.username != BITBUCKET_API_TOKEN_USER
                {
                    answer = verify.verify(t.host, VerifyAuth::Basic(&credential.username, &credential.password));
                }
                match answer {
                    Ok(found) => {
                        apply_found(&mut host, &found);
                        HostState::Connected
                    }
                    Err(code) if matches!(code.as_str(), "unauthorized" | "forbidden") => HostState::SignedOut,
                    Err(code) if code == "hostScope" => HostState::Connected,
                    Err(_) => HostState::Unreachable,
                }
            }
            Ok(None) => HostState::SignedOut,
            Err(_) => HostState::Unreachable,
        },
        SignInMethod::GithubCli | SignInMethod::GitlabCli => {
            let kind = if t.host.method == SignInMethod::GithubCli { CliKind::Github } else { CliKind::Gitlab };
            let exe = match kind {
                CliKind::Github => t.tools.gh.as_deref(),
                CliKind::Gitlab => t.tools.glab.as_deref(),
            };
            let folder = t.act.dir.join(folder_name(kind));
            match exe {
                Some(exe) => {
                    let own = t.own().then_some(folder.as_path());
                    let cli = Cli { git: t.git, kind, exe, cwd: t.cwd, folder: own, cancel: None };
                    match cli.status(t.name()) {
                        Ok(Some(login)) => {
                            host.username = Some(login);
                            HostState::Connected
                        }
                        Ok(None) => HostState::SignedOut,
                        Err(_) => HostState::Unreachable,
                    }
                }
                None => HostState::SignedOut,
            }
        }
        SignInMethod::SshKey => match t.home {
            Some(home) => {
                let base = ssh_base(t);
                if base.open_ssh {
                    let s = Ssh { git: t.git, tools: t.tools, home, cwd: t.cwd };
                    let auth = t.host.ssh.clone().unwrap_or(SshAuth { user: "git".into(), port: None, key: None });
                    let (name, port) = ssh_address(t, &auth);
                    let key = auth.key.as_ref().map(|k| PathBuf::from(&k.path));
                    match s.test(&base.command, &auth.user, &name, port, key.as_deref(), None, None) {
                        Ok(test) => {
                            host.username = test.user.or(host.username);
                            HostState::Connected
                        }
                        Err(f) => match f.code {
                            "hostUnreachable" => HostState::Unreachable,
                            "sshDenied" | "hostKeyUnknown" | "hostKeyChanged" => HostState::SignedOut,
                            // The program did not run: nothing was learnt of the sign-in.
                            _ => t.host.state,
                        },
                    }
                } else {
                    t.host.state
                }
            }
            None => HostState::Unreachable,
        },
    };
    host.state = state;
    Checked { state, host }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::tests::host;

    #[test]
    fn the_hosts_codes_are_the_dialogs() {
        for (code, shown) in [
            ("unauthorized", "signInRefused"),
            ("notFound", "signInRefused"),
            ("httpStatus", "signInRefused"),
            ("badAnswer", "signInRefused"),
            ("redirectRefused", "signInRefused"),
            ("tooLarge", "signInRefused"),
            ("invalid", "signInRefused"),
            ("timeout", "hostUnreachable"),
            ("hostUnreachable", "hostUnreachable"),
            ("tlsFailed", "tlsFailed"),
            ("bannedHost", "bannedHost"),
            ("hostScope", "hostScope"),
        ] {
            assert_eq!(flow_code(code), shown, "{code}");
        }
        assert_eq!(program_name("'C:/Program Files/PuTTY/plink.exe' -batch"), "plink.exe");
        assert_eq!(program_name("plink -batch"), "plink");
    }

    #[test]
    fn another_account_is_told_by_its_name_or_its_number() {
        let mut before = host(HostKind::Gitlab, "gitlab.com", SignInMethod::CredentialManager);
        before.user_id = Some("1".into());
        let found = |login: &str, id: Option<&str>| HostUser {
            login: login.into(),
            id: id.map(str::to_string),
            email: None,
            api: ApiAccess::Full,
            flavour: None,
            avatar: None,
        };
        assert_eq!(other_account(&before, &found("SAM", Some("1"))), None);
        assert_eq!(other_account(&before, &found("alex", Some("2"))), Some(("sam".into(), "alex".into())));
        // A private profile: the number says it.
        assert_eq!(other_account(&before, &found("", Some("2"))), Some(("sam".into(), "2".into())));
        assert_eq!(other_account(&before, &found("", Some("1"))), None);
        before.username = None;
        assert_eq!(other_account(&before, &found("alex", None)), None, "nothing to tell it from");
    }

    #[test]
    fn sign_ins_kept_in_one_place_are_told() {
        use SignInMethod as M;
        let of = |kind, method, user: Option<&str>| {
            let mut h = host(kind, "github.com", method);
            h.credential_user = user.map(str::to_string);
            h
        };
        let k = HostKind::Github;
        // The same login through the manager and as a token: one entry.
        assert!(same_place(&of(k, M::CredentialManager, Some("sam")), &of(k, M::Token, Some("Sam"))));
        assert!(!same_place(&of(k, M::Token, Some("sam")), &of(k, M::Token, Some("alex"))));
        assert!(!same_place(&of(k, M::CredentialManager, Some("sam")), &of(k, M::GithubCli, Some("sam"))));
        assert!(same_place(&of(k, M::GithubCli, Some("sam")), &of(k, M::GithubCli, Some("sam"))));
        assert!(!same_place(&of(k, M::GithubCli, Some("sam")), &of(k, M::GithubCli, Some("alex"))));
        let lab = HostKind::Gitlab;
        assert!(same_place(&of(lab, M::GitlabCli, Some("sam")), &of(lab, M::GitlabCli, Some("alex"))), "one per host");
        // GitLab's browser sign-in is `oauth2`, a token its login.
        assert!(!same_place(&of(lab, M::CredentialManager, Some("oauth2")), &of(lab, M::Token, Some("sam"))));
        let mut usual = of(k, M::Token, Some("sam"));
        usual.machine_sign_in = true;
        assert!(!same_place(&usual, &of(k, M::Token, Some("sam"))), "another namespace");
    }

    #[test]
    fn a_bitbucket_api_token_shows_its_email() {
        let mut bitbucket = host(HostKind::Bitbucket, "bitbucket.org", SignInMethod::Token);
        bitbucket.account_email = Some("sam@example.com".into());
        let kept = Credential { username: BITBUCKET_API_TOKEN_USER.into(), password: Secret::from_typed("t".into()) };
        assert!(matches!(kept_auth(&bitbucket, &kept), VerifyAuth::Basic("sam@example.com", _)));
        let access =
            Credential { username: BITBUCKET_ACCESS_TOKEN_USER.into(), password: Secret::from_typed("t".into()) };
        assert!(matches!(kept_auth(&bitbucket, &access), VerifyAuth::Bearer(_)));
        let azure = host(HostKind::AzureDevops, "dev.azure.com/acme", SignInMethod::Token);
        let pat = Credential { username: "pat".into(), password: Secret::from_typed("t".into()) };
        assert!(matches!(kept_auth(&azure, &pat), VerifyAuth::Basic("pat", _)));
    }
}
