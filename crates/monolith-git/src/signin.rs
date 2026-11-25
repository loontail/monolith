//! A profile signs in to a host, on the user's click (docs/design/redesign/git-profiles.md 6.9,
//! 6.10). One method at a time, each as the program that keeps the sign-in does it: Git
//! Credential Manager (GitHub by its own accounts, other hosts by `get` and `store`), an access
//! token handed to git's helpers, the GitHub or GitLab command line, an SSH key.
//!
//! What the user sees comes as [`FlowEvent`]s; what the user answers as [`FlowAnswer`]s. Who the
//! sign-in is comes from the host afterwards ([`Verifier`]), never from what was typed. Nothing
//! here keeps a secret: a token lives inside one call, in a [`Secret`].

use std::path::{Path, PathBuf};

use monolith_core::{ApiAccess, GitHost, HostKind, HostState, HostUser, SignInMethod, SshAuth, SshKeyRef};

use crate::clis::{Cli, CliKind};
use crate::config::Config;
use crate::credential::{Credential, CredentialAsk, GithubLogin, Manager, Secret, chain};
use crate::keys::{ActAs, provider};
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
}

/// How the sign-in starts.
pub enum Start {
    /// A new host.
    Connect {
        /// An access token the user typed.
        token: Option<Secret>,
        /// The user name that goes with it (a host of unknown kind; the e-mail of a Bitbucket
        /// token).
        user: Option<String>,
        /// A GitHub account the user's other tools are signed in with, to use as it is.
        account: Option<String>,
        /// With a one-time code instead of the browser.
        device: bool,
        /// The SSH key, by its private half; `None`: SSH chooses.
        key: Option<(PathBuf, String)>,
        /// An address of the host's to check a sign-in with (a host of unknown kind).
        check: Option<String>,
    },
    /// "Sign in again" (a new token for "Replace token").
    Again { token: Option<Secret>, device: bool },
}

/// The host, signed in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignedIn {
    pub host: GitHost,
}

/// The user name Bitbucket Cloud takes with an API token.
const BITBUCKET_TOKEN_USER: &str = "x-bitbucket-api-token-auth";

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
        verify.verify(self.host, auth).map_err(|code| {
            let code = match code.as_str() {
                "unauthorized" | "forbidden" => "signInRefused",
                other => other,
            };
            FlowError::new(code, "")
        })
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

/// What the host said, kept.
fn signed_in(t: &Target<'_>, found: &HostUser, credential_user: Option<String>) -> SignedIn {
    let mut host = t.host.clone();
    host.username = Some(found.login.clone()).filter(|l| !l.is_empty());
    host.user_id.clone_from(&found.id);
    host.credential_user = credential_user;
    host.api = found.api;
    host.flavour = found.flavour.clone().or(host.flavour);
    host.account_email.clone_from(&found.email);
    host.state = HostState::Connected;
    SignedIn { host }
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
            io.event(FlowEvent::OtherAccount { expected: expected.clone(), actual: chosen.clone() });
            match io.answer() {
                Some(FlowAnswer::UseActual) => {}
                Some(_) => return Err(FlowError::new("otherAccount", "")),
                None => return Err(FlowError::cancelled()),
            }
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

/// Every other host through Git Credential Manager: `get`, which signs in when it has nothing,
/// then `store`. "Sign in again": what it keeps is read, erased, asked anew, and put back when the
/// new sign-in does not come.
fn manager(t: &Target<'_>, start: Start, io: &dyn FlowIo, verify: &dyn Verifier) -> Result<SignedIn, FlowError> {
    let m = t.manager(io)?;
    let mut ask = CredentialAsk::for_host(t.host);
    ask.username = None;
    let again = matches!(start, Start::Again { .. });
    let old = if again { m.get(&ask, false).ok().flatten() } else { None };
    if again {
        m.erase(&ask).map_err(|e| FlowError::of("signInRefused", &e))?;
    }
    let put_back = |_: &Manager<'_>| {
        if let Some(old) = &old
            && let Ok(quiet) = t.manager_without_cancel()
            && let Err(e) = quiet.store(&ask, old)
        {
            tracing::warn!(code = e.code(), "the sign-in before could not be kept again");
        }
    };
    io.event(FlowEvent::Window);
    let credential = match m.get(&ask, true) {
        Ok(Some(c)) => c,
        Ok(None) => {
            put_back(&m);
            return Err(FlowError::new("signInRefused", ""));
        }
        Err(e) => {
            put_back(&m);
            return Err(FlowError::of("signInRefused", &e));
        }
    };
    let found = match t.host.kind {
        // No interface Monolith knows: the sign-in is the user's word for it.
        HostKind::Https => Ok(HostUser {
            login: credential.username.clone(),
            id: None,
            email: None,
            api: ApiAccess::None,
            flavour: None,
        }),
        kind => {
            let first =
                t.verify(io, verify, auth_for(kind, &t.host.address, &credential.username, &credential.password));
            match first {
                Err(e) if e.code == "signInRefused" && kind != HostKind::Gitlab => {
                    t.verify(io, verify, VerifyAuth::Basic(&credential.username, &credential.password))
                }
                other => other,
            }
        }
    };
    let mut found = match found {
        Ok(found) => found,
        Err(e) => {
            put_back(&m);
            return Err(e);
        }
    };
    if let Err(e) = go_on(io).and_then(|()| m.store(&ask, &credential).map_err(|e| FlowError::of("noHelper", &e))) {
        put_back(&m);
        return Err(e);
    }
    // A browser sign-in to Bitbucket may not read private pull requests.
    if t.host.kind == HostKind::Bitbucket && found.api == ApiAccess::Full {
        found.api = ApiAccess::GitOnly;
    }
    let user = Some(credential.username.clone()).filter(|u| !u.is_empty());
    let mut done = signed_in(t, &found, user);
    done.host.machine_sign_in = !t.own();
    Ok(done)
}

/// An access token: checked with the host, handed to git's helpers through the pinned chain,
/// and read back without a question to prove that one keeps it.
fn token(t: &Target<'_>, start: Start, io: &dyn FlowIo, verify: &dyn Verifier) -> Result<SignedIn, FlowError> {
    let (token, typed_user, check) = match start {
        Start::Connect { token, user, check, .. } => (token, user, check),
        Start::Again { token, .. } => (token, t.host.credential_user.clone(), None),
    };
    let token = token.filter(|s| !s.is_empty()).ok_or_else(|| FlowError::new("tokenRefused", ""))?;
    let address = t.host.address.as_str();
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
    let username = match (t.host.kind, &found) {
        (HostKind::Bitbucket, _) if address == "bitbucket.org" => BITBUCKET_TOKEN_USER.to_string(),
        (HostKind::AzureDevops, _) => "pat".to_string(),
        (HostKind::Https, _) => {
            typed_user.clone().filter(|u| !u.is_empty()).ok_or_else(|| FlowError::new("nameInvalid", ""))?
        }
        (_, Some(found)) if !found.login.is_empty() => found.login.clone(),
        _ => typed_user.clone().unwrap_or_else(|| "x-access-token".into()),
    };
    let mut host = t.host.clone();
    host.credential_user = Some(username.clone());
    host.machine_sign_in = !t.own();
    let act = t.with(&host);
    let identity = chain(t.user, &act, &host, t.tools, false);
    let ask = CredentialAsk::for_host(&host);
    let credential = Credential { username, password: token };
    go_on(io)?;
    t.git.credential_approve(t.cwd, &ask, &credential, &identity).map_err(|e| FlowError::of("noHelper", &e))?;
    let kept = t.git.credential_fill(t.cwd, &ask, &identity).map_err(|e| FlowError::of("noHelper", &e))?;
    if kept.is_none_or(|k| k.password.reveal() != credential.password.reveal()) {
        return Err(FlowError::new("noHelper", ""));
    }
    let found = match found {
        Some(found) => found,
        None => {
            // A host of unknown kind is checked by reading one of its repositories.
            if let Some(url) = check {
                io.event(FlowEvent::Checking);
                if let Err(e) = t.git.ls_remote_as(t.cwd, &url, &identity) {
                    let _ = t.git.credential_reject(t.cwd, &ask, &identity);
                    return Err(FlowError::of("tokenRefused", &e));
                }
            }
            HostUser { login: credential.username.clone(), id: None, email: None, api: ApiAccess::None, flavour: None }
        }
    };
    let target = Target { host: &host, ..clone_target(t) };
    let mut done = signed_in(&target, &found, Some(credential.username.clone()));
    done.host.machine_sign_in = host.machine_sign_in;
    Ok(done)
}

/// The GitHub or GitLab command line, in the profile's own folder (the user's own for a sign-in
/// the user's other tools use).
fn cli(t: &Target<'_>, kind: CliKind, start: Start, io: &dyn FlowIo) -> Result<SignedIn, FlowError> {
    let exe = match kind {
        CliKind::Github => t.tools.gh.as_deref(),
        CliKind::Gitlab => t.tools.glab.as_deref(),
    }
    .ok_or_else(|| FlowError::new("noCli", ""))?;
    let folder = t.act.dir.join(match kind {
        CliKind::Github => "gh",
        CliKind::Gitlab => "glab",
    });
    if t.own() {
        std::fs::create_dir_all(&folder).map_err(|e| FlowError::new("configReadOnly", e.to_string()))?;
    }
    let c = Cli {
        git: t.git,
        kind,
        exe,
        cwd: t.cwd,
        folder: t.own().then_some(folder.as_path()),
        cancel: Some(io.cancel()),
    };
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
    let mut told = false;
    let mut on_code = |code: crate::clis::Code| {
        told = true;
        io.event(FlowEvent::Code { code: code.code, url: code.url });
    };
    if kind == CliKind::Gitlab && !device {
        io.event(FlowEvent::Browser);
    }
    let out = c.login(host, device, &mut on_code).map_err(|e| FlowError::of("signInRefused", &e))?;
    let login = c.status(host).map_err(|e| FlowError::of("signInRefused", &e))?;
    let login = login.ok_or_else(|| FlowError::new("signInRefused", ""))?;
    if out.plain_text {
        let _ = c.logout(host, Some(&login));
        return Err(FlowError::new("noKeyring", ""));
    }
    if let Some(expected) = again.as_ref().filter(|e| !e.eq_ignore_ascii_case(&login)) {
        io.event(FlowEvent::OtherAccount { expected: expected.clone(), actual: login.clone() });
        match io.answer() {
            Some(FlowAnswer::UseActual) => {}
            Some(_) => return Err(FlowError::new("otherAccount", "")),
            None => return Err(FlowError::cancelled()),
        }
    }
    let found = HostUser { login: login.clone(), id: None, email: None, api: ApiAccess::Full, flavour: None };
    let mut done = signed_in(t, &found, Some(login));
    done.host.user_id.clone_from(&t.host.user_id);
    done.host.machine_sign_in = !t.own();
    Ok(done)
}

/// The SSH command git runs: the user's own, else git's SSH.
fn ssh_base(t: &Target<'_>) -> String {
    let own = t.git.variable("GIT_SSH_COMMAND").or_else(|| t.user.protected("core.sshCommand")).map(str::to_string);
    let program = || t.tools.ssh.as_deref().and_then(|p| quoted(&slashed(p)));
    own.or_else(program).unwrap_or_else(|| "ssh".to_string())
}

/// An SSH key: the host's key first (trusted only on the user's word, never a changed one),
/// then a test of the sign-in. Nothing is kept but the key's path and fingerprint.
fn ssh(t: &Target<'_>, start: Start, io: &dyn FlowIo) -> Result<SignedIn, FlowError> {
    let home = t.home.ok_or_else(|| FlowError::new("sshFailed", "no home folder"))?;
    let s = Ssh { git: t.git, tools: t.tools, home, cwd: t.cwd };
    let auth = t.host.ssh.clone().unwrap_or(SshAuth { user: "git".into(), port: None, key: None });
    let (name, port) = match (t.host.kind, t.name()) {
        (HostKind::AzureDevops, _) => ("ssh.dev.azure.com".to_string(), auth.port),
        (_, name) => (name.split(':').next().unwrap_or(name).to_string(), auth.port),
    };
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
    let test = s
        .test(&ssh_base(t), &auth.user, &name, port, key.as_ref().map(|(p, _)| p.as_path()))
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
    ) -> Result<(), GitError> {
        let checked = crate::remote_url::check_address(url).map_err(|_| GitError::Invalid("not an address".into()))?;
        if checked.protocol != monolith_core::RemoteProtocol::Https {
            return Err(GitError::Invalid("not an https address".into()));
        }
        let args = ["ls-remote", "--heads", "--", url];
        let invocation = self.invocation(dir, &args, crate::invocation::Kind::Net, identity);
        let spec = crate::run::RunSpec::new(invocation, crate::invocation::Kind::Net)
            .limit(std::time::Duration::from_secs(60));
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

/// Signs a host of a profile out. `others`: the config folders of the same command line that
/// may share its token (the user's own as `None`, other profiles' by path).
pub fn sign_out(t: &Target<'_>, others: &[Option<PathBuf>]) -> Result<SignedOut, FlowError> {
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
            let mut ask = CredentialAsk::for_host(t.host);
            if t.host.kind == HostKind::Gitlab {
                ask.username = None;
            }
            t.git.credential_reject(t.cwd, &ask, &identity).map_err(fail)?;
            Ok(SignedOut::Done)
        }
        SignInMethod::GithubCli | SignInMethod::GitlabCli => {
            let kind = if t.host.method == SignInMethod::GithubCli { CliKind::Github } else { CliKind::Gitlab };
            let (exe, name) = match kind {
                CliKind::Github => (t.tools.gh.as_deref(), "gh"),
                CliKind::Gitlab => (t.tools.glab.as_deref(), "glab"),
            };
            let exe = exe.ok_or_else(|| FlowError::new("noCli", ""))?;
            let folder = t.act.dir.join(name);
            fn cli<'b>(git: &'b Git, kind: CliKind, exe: &'b Path, cwd: &'b Path, folder: Option<&'b Path>) -> Cli<'b> {
                Cli { git, kind, exe, cwd, folder, cancel: None }
            }
            let host = t.name();
            let Some(login) = cli(t.git, kind, exe, t.cwd, Some(&folder)).status(host).map_err(fail)? else {
                return Ok(SignedOut::Done);
            };
            // gh keys its token by host and login alone: another folder with the login keeps it.
            let shared = kind == CliKind::Github
                && others.iter().any(|o| {
                    cli(t.git, kind, exe, t.cwd, o.as_deref())
                        .status(host)
                        .ok()
                        .flatten()
                        .is_some_and(|l| l.eq_ignore_ascii_case(&login))
                });
            if shared {
                forget_folder(&folder).map_err(|e| FlowError::new("signOutFailed", e.to_string()))?;
                return Ok(SignedOut::FolderOnly);
            }
            cli(t.git, kind, exe, t.cwd, Some(&folder)).logout(host, Some(&login)).map_err(fail)?;
            Ok(SignedOut::Done)
        }
        SignInMethod::SshKey => Ok(SignedOut::Forgotten),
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

/// Looks whether a host of a profile is still signed in, asking nobody anything.
pub fn check(t: &Target<'_>, verify: &dyn Verifier) -> Checked {
    let mut host = t.host.clone();
    let state = match t.host.method {
        SignInMethod::CredentialManager | SignInMethod::Token => match t.kept(t.host) {
            Ok(Some(credential)) if t.host.kind == HostKind::Https => {
                host.username = host.username.or(Some(credential.username.clone()));
                HostState::Connected
            }
            Ok(Some(credential)) => {
                let user = credential.username.clone();
                let auth = auth_for(t.host.kind, &t.host.address, &user, &credential.password);
                let mut answer = verify.verify(t.host, auth);
                if matches!(&answer, Err(code) if code == "unauthorized") && t.host.kind != HostKind::Gitlab {
                    answer = verify.verify(t.host, VerifyAuth::Basic(&user, &credential.password));
                }
                match answer {
                    Ok(found) => {
                        host.username = Some(found.login).filter(|l| !l.is_empty()).or(host.username);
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
            let folder = t.act.dir.join(if kind == CliKind::Github { "gh" } else { "glab" });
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
                let s = Ssh { git: t.git, tools: t.tools, home, cwd: t.cwd };
                let auth = t.host.ssh.clone().unwrap_or(SshAuth { user: "git".into(), port: None, key: None });
                let name = match t.host.kind {
                    HostKind::AzureDevops => "ssh.dev.azure.com".to_string(),
                    _ => t.name().split(':').next().unwrap_or_default().to_string(),
                };
                let key = auth.key.as_ref().map(|k| PathBuf::from(&k.path));
                match s.test(&ssh_base(t), &auth.user, &name, auth.port, key.as_deref()) {
                    Ok(test) => {
                        host.username = test.user.or(host.username);
                        HostState::Connected
                    }
                    Err(f) if f.code == "hostUnreachable" => HostState::Unreachable,
                    Err(_) => HostState::SignedOut,
                }
            }
            None => HostState::Unreachable,
        },
    };
    host.state = state;
    Checked { state, host }
}
