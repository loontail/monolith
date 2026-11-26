//! Sign-ins as git's credential helpers keep them (docs/design/redesign/git-profiles.md 6.7,
//! 6.10, 6.11).
//!
//! - [`Secret`]: a password or a token, inside one call only. It is never cloned, serialized,
//!   logged or shown; its bytes are zeroed when it goes. Only this file makes one.
//! - [`Git::credential_fill`], [`Git::credential_approve`], [`Git::credential_reject`]: git's
//!   own credential protocol, through the helper chain [`chain`] pins (never one a repository
//!   names), and without a question to anybody unless a sign-in asks for one.
//! - [`Manager`]: Git Credential Manager by its absolute path, so that a Cancel ends the program
//!   itself: `get`, `store`, `erase`, and its GitHub accounts (`github list/login/logout`).
//!
//! No value read here reaches a log line, an event, an error text or an argument: errors carry
//! git's or the manager's message after [`monolith_core::redact`], never a sign-in.

use std::path::Path;
use std::time::Duration;

use monolith_core::redact::redact;
use monolith_core::{GitHost, HostKind};

use crate::config::{Config, ConfigScope, key_parts};
use crate::hosts::RemoteHost;
use crate::identity::ProcessIdentity;
use crate::invocation::Kind;
use crate::keys::ActAs;
use crate::remote_url::RemoteUrl;
use crate::run::{CancelToken, Git, GitError, RunOut, RunSpec, zero};
use crate::text;
use crate::tools::Tools;

/// How long a question to a helper that asks nobody may take.
const QUIET_LIMIT: Duration = Duration::from_secs(60);
/// How long a sign-in may take at most (the user is in the browser meanwhile).
pub const SIGN_IN_LIMIT: Duration = Duration::from_secs(10 * 60);
/// Kept of a program's message in an error.
const MESSAGE: usize = 400;

/// A password or a token. Not `Clone`, not `Serialize`, not `Display`; `Debug` says how long it
/// is. Its bytes are zeroed when it is dropped.
pub struct Secret(Vec<u8>);

impl Secret {
    /// What somebody typed: the text's own buffer is taken over, not copied. What the buffer
    /// holds beyond the text (a trimmed end) is zeroed with it.
    pub fn from_typed(text: String) -> Secret {
        Secret(text.into_bytes())
    }

    /// Bytes that came from a helper; `None` (and zeroed) when they are no text.
    fn from_bytes(mut bytes: Vec<u8>) -> Option<Secret> {
        if std::str::from_utf8(&bytes).is_err() {
            zero(&mut bytes);
            return None;
        }
        Some(Secret(bytes))
    }

    /// The text, for the one header or protocol line it goes into.
    pub fn reveal(&self) -> &str {
        // Both constructors keep text only.
        std::str::from_utf8(&self.0).unwrap_or_default()
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// A value a protocol line may carry: no line break, no NUL.
    fn is_plain(&self) -> bool {
        !self.0.iter().any(|b| matches!(b, b'\n' | b'\r' | 0))
    }
}

impl Drop for Secret {
    fn drop(&mut self) {
        // The whole buffer: text that was moved or cut off within it stays there otherwise.
        let room = self.0.capacity();
        self.0.resize(room, 0);
        zero(&mut self.0);
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Secret({} bytes)", self.0.len())
    }
}

/// A sign-in as a helper gives it.
pub struct Credential {
    pub username: String,
    pub password: Secret,
}

impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credential").field("username", &self.username).field("password", &self.password).finish()
    }
}

/// What a sign-in is asked for, in the attributes of git's credential protocol.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CredentialAsk {
    pub protocol: String,
    /// `host` or `host:port`.
    pub host: String,
    pub path: Option<String>,
    pub username: Option<String>,
    /// What the server said when it asked (`Basic realm="Gitea"`).
    pub wwwauth: Vec<String>,
}

/// The sign-in of a host is asked for by its account's name: everywhere but GitLab through Git
/// Credential Manager, whose browser sign-in has one name (`oauth2`) for every account. A token,
/// on GitLab too, is kept by a helper under its login, and must be asked for by it: a helper
/// without namespaces (`store`) would answer with any entry of the host.
pub(crate) fn names_account(host: &GitHost) -> bool {
    !(host.kind == HostKind::Gitlab && host.method == monolith_core::SignInMethod::CredentialManager)
}

/// A value of the protocol: no line break, NUL, control or bidi character.
fn plain_value(text: &str) -> bool {
    !text.chars().any(|c| {
        c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    })
}

impl CredentialAsk {
    /// An HTTPS host, nothing else known.
    pub fn https(host: &str) -> CredentialAsk {
        CredentialAsk {
            protocol: "https".into(),
            host: host.to_ascii_lowercase(),
            path: None,
            username: None,
            wwwauth: Vec::new(),
        }
    }

    /// What git asks for a profile's host: Azure DevOps by its organization, Gitea and Forgejo
    /// with their realm (so that Git Credential Manager knows them by any name), the account by
    /// its name (never for GitLab's browser sign-in, which Git Credential Manager keeps under one
    /// name for every account).
    pub fn for_host(host: &GitHost) -> CredentialAsk {
        let (name, org) = match host.address.split_once('/') {
            Some((name, org)) => (name, Some(org.trim_matches('/').to_string())),
            None => (host.address.as_str(), None),
        };
        let mut ask = CredentialAsk::https(name);
        ask.path = org.filter(|_| host.kind == HostKind::AzureDevops);
        if host.kind == HostKind::Gitea {
            ask.wwwauth.push("Basic realm=\"Gitea\"".to_string());
        }
        ask.username = host.credential_user.clone().filter(|_| names_account(host));
        ask
    }

    /// What signing a host out takes away: exactly its own sign-in, by the name it is kept under
    /// (GitLab's browser sign-in too, so that a token of the same host stays).
    pub fn to_forget(host: &GitHost) -> CredentialAsk {
        let mut ask = CredentialAsk::for_host(host);
        ask.username = host.credential_user.clone();
        ask
    }

    /// The address git's settings name the host by.
    pub fn url(&self) -> String {
        match &self.path {
            Some(path) => format!("{}://{}/{path}", self.protocol, self.host),
            None => format!("{}://{}", self.protocol, self.host),
        }
    }

    /// Nothing here can break the protocol or be read as an option.
    pub fn check(&self) -> Result<(), GitError> {
        let fields = [Some(&self.protocol), Some(&self.host), self.path.as_ref(), self.username.as_ref()];
        let plain = fields.iter().flatten().all(|v| plain_value(v)) && self.wwwauth.iter().all(|v| plain_value(v));
        let host_ok = !self.host.is_empty() && !self.host.starts_with('-') && !self.host.contains(['/', '@', ' ']);
        if plain && host_ok && self.protocol == "https" {
            Ok(())
        } else {
            Err(GitError::Invalid("a sign-in's address holds characters git does not take".into()))
        }
    }

    /// The protocol's lines, and the password when there is one. Zeroed by the run.
    fn lines(&self, credential: Option<&Credential>) -> Vec<u8> {
        let mut out = Vec::with_capacity(256);
        let mut line = |key: &str, value: &str| {
            out.extend_from_slice(key.as_bytes());
            out.push(b'=');
            out.extend_from_slice(value.as_bytes());
            out.push(b'\n');
        };
        line("protocol", &self.protocol);
        line("host", &self.host);
        if let Some(path) = &self.path {
            line("path", path);
        }
        for value in &self.wwwauth {
            line("wwwauth[]", value);
        }
        match credential {
            Some(c) => {
                line("username", &c.username);
                line("password", c.password.reveal());
            }
            None => {
                if let Some(user) = &self.username {
                    line("username", user);
                }
            }
        }
        out.push(b'\n');
        out
    }
}

/// A helper's answer: its user name and password. The bytes are zeroed whatever they hold.
fn read_answer(mut bytes: Vec<u8>) -> Option<Credential> {
    let mut username = None;
    let mut password = None;
    for line in bytes.split(|b| *b == b'\n') {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if let Some(value) = line.strip_prefix(b"username=") {
            username = std::str::from_utf8(value).ok().map(str::to_string);
        } else if let Some(value) = line.strip_prefix(b"password=") {
            password = Secret::from_bytes(value.to_vec());
        }
    }
    zero(&mut bytes);
    let password = password.filter(|p| !p.is_empty())?;
    Some(Credential { username: username.unwrap_or_default(), password })
}

/// A program's message for an error: its first lines, without anything that looks like a secret.
pub fn message(stderr: &str) -> String {
    redact(&text::kept(text::clean(stderr).trim(), MESSAGE)).into_owned()
}

/// No helper had a sign-in, and none may ask for one.
fn nobody_had_one(out: &RunOut) -> bool {
    let said = out.stderr.to_ascii_lowercase();
    [
        "terminal prompts disabled",
        "could not read username",
        "could not read password",
        "interactivity has been disabled",
        "cannot prompt",
        "unable to get password",
    ]
    .iter()
    .any(|n| said.contains(n))
}

/// The helpers git asks for `host` on behalf of `act` (the profile, with the host among its
/// hosts), and nothing else: the user's own chain from the protected scopes for a sign-in the
/// user's other tools use, else the profile's own namespace with Git Credential Manager (or, for
/// a token without it, the user's storing helper). `user` is the user's own setup
/// ([`Git::user_config`]). Without `interactive` nobody is asked anything.
pub fn chain(user: &Config, act: &ActAs, host: &GitHost, tools: &Tools, interactive: bool) -> ProcessIdentity {
    let mut out = ProcessIdentity::none();
    let mut config = |key: String, value: String| out.config.push((key, value));
    let ask = CredentialAsk::for_host(host);
    let remote = RemoteHost::of(&RemoteUrl::parse(&ask.url()), &|_| None);
    config("credential.helper".into(), String::new());
    let own = act.own_mode() && !host.machine_sign_in;
    if let Some(remote) = remote.as_ref() {
        let url = remote.url();
        if own {
            config(format!("credential.{url}.namespace"), act.namespace.clone());
            config("credential.namespace".into(), act.namespace.clone());
            if let Some(helper) = act.helper(remote, user, tools) {
                config(format!("credential.{url}.helper"), helper);
            }
        } else {
            for e in user.entries().iter().filter(|e| e.scope.is_protected() && is_helper(&e.key)) {
                if let Some(value) = &e.value {
                    config(e.key.clone(), value.clone());
                }
            }
            if act.own_mode() {
                config(format!("credential.{url}.namespace"), "git".into());
            }
        }
        for (key, value) in act.account_keys(remote) {
            config(key, value);
        }
    }
    if !interactive {
        config("credential.interactive".into(), "false".into());
    }
    config("core.askPass".into(), String::new());
    // The environment beats every setting.
    out.unset.extend(["GCM_NAMESPACE", "GCM_INTERACTIVE", "GCM_PROVIDER"].map(str::to_string));
    if own {
        out.env.push(("GCM_NAMESPACE".into(), act.namespace.clone()));
    }
    if !interactive {
        out.env.push(("GCM_INTERACTIVE".into(), "never".into()));
    }
    out
}

fn is_helper(key: &str) -> bool {
    key_parts(key).is_some_and(|(section, _, name)| section == "credential" && name == "helper")
}

impl Git {
    fn credential(
        &self,
        dir: &Path,
        action: &str,
        ask: &CredentialAsk,
        credential: Option<&Credential>,
        identity: &ProcessIdentity,
    ) -> Result<RunOut, GitError> {
        ask.check()?;
        if credential.is_some_and(|c| !c.password.is_plain() || !plain_value(&c.username)) {
            return Err(GitError::Invalid("a sign-in holds characters git does not take".into()));
        }
        let invocation = self.invocation(dir, &["credential", action], Kind::Net, identity);
        let spec = RunSpec::new(invocation, Kind::Net).stdin(ask.lines(credential)).limit(QUIET_LIMIT).secret();
        self.execute(spec)
    }

    /// The sign-in a helper of `identity`'s chain keeps for `ask`. `None` when none has one;
    /// nobody is asked.
    pub fn credential_fill(
        &self,
        dir: &Path,
        ask: &CredentialAsk,
        identity: &ProcessIdentity,
    ) -> Result<Option<Credential>, GitError> {
        let mut out = self.credential(dir, "fill", ask, None, identity)?;
        if !out.success() {
            zero(&mut out.stdout);
            return if nobody_had_one(&out) { Ok(None) } else { Err(failed("credential", &out)) };
        }
        Ok(read_answer(std::mem::take(&mut out.stdout)))
    }

    /// Hands a sign-in that works to the helpers of `identity`'s chain, which keep it.
    pub fn credential_approve(
        &self,
        dir: &Path,
        ask: &CredentialAsk,
        credential: &Credential,
        identity: &ProcessIdentity,
    ) -> Result<(), GitError> {
        let out = self.credential(dir, "approve", ask, Some(credential), identity)?;
        if out.success() { Ok(()) } else { Err(failed("credential", &out)) }
    }

    /// Tells the helpers of `identity`'s chain that a sign-in is no more: they forget it.
    pub fn credential_reject(
        &self,
        dir: &Path,
        ask: &CredentialAsk,
        identity: &ProcessIdentity,
    ) -> Result<(), GitError> {
        let out = self.credential(dir, "reject", ask, None, identity)?;
        if out.success() { Ok(()) } else { Err(failed("credential", &out)) }
    }
}

/// A program's failure, with its message cleaned.
pub(crate) fn failed(command: &str, out: &RunOut) -> GitError {
    GitError::Failed {
        command: command.to_string(),
        code: out.code.map_or_else(|| "signal".to_string(), |c| c.to_string()),
        stderr: message(&out.stderr),
    }
}

/// How Git Credential Manager signs in to GitHub.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GithubLogin {
    /// In the browser.
    Browser,
    /// With a one-time code the manager shows in its own window.
    Device,
}

/// Git Credential Manager, started by its absolute path.
pub struct Manager<'a> {
    pub git: &'a Git,
    pub exe: &'a Path,
    /// Where it runs: a folder no repository's settings apply to.
    pub cwd: &'a Path,
    /// `None`: the namespace git's own sign-ins are in.
    pub namespace: Option<&'a str>,
    /// `GCM_PROVIDER`: the kind of a host whose name does not say it.
    pub provider: Option<&'a str>,
    /// The window its own windows belong to (`GCM_MODAL_PARENTHWND`).
    pub parent: Option<String>,
    /// Ends a run that waits for the user.
    pub cancel: Option<&'a CancelToken>,
}

impl Manager<'_> {
    fn run(
        &self,
        args: &[&str],
        stdin: Option<Vec<u8>>,
        interactive: bool,
        on_stderr: Option<crate::run::StderrSink<'_>>,
    ) -> Result<RunOut, GitError> {
        let mut set: Vec<(&str, &str)> = Vec::new();
        if let Some(namespace) = self.namespace {
            set.push(("GCM_NAMESPACE", namespace));
        }
        if let Some(provider) = self.provider {
            set.push(("GCM_PROVIDER", provider));
        }
        if !interactive {
            set.push(("GCM_INTERACTIVE", "never"));
        }
        if let Some(parent) = self.parent.as_deref().filter(|_| interactive) {
            set.push(("GCM_MODAL_PARENTHWND", parent));
        }
        let unset = ["GCM_NAMESPACE", "GCM_PROVIDER", "GCM_INTERACTIVE", "GCM_MODAL_PARENTHWND"];
        let invocation = self.git.tool_invocation(self.exe, self.cwd, args, &set, &unset);
        let mut spec = RunSpec::new(invocation, Kind::Net).secret();
        spec = if interactive { spec.breakaway().limit(SIGN_IN_LIMIT) } else { spec.limit(QUIET_LIMIT) };
        if let Some(cancel) = self.cancel {
            spec = spec.cancel(cancel);
        }
        if let Some(bytes) = stdin {
            spec = spec.stdin(bytes);
        }
        if let Some(sink) = on_stderr {
            spec = spec.on_stderr(sink);
        }
        self.git.execute(spec)
    }

    /// The sign-in it keeps for `ask`. `interactive`: it may ask the user (its window, the
    /// browser) when it has none.
    pub fn get(&self, ask: &CredentialAsk, interactive: bool) -> Result<Option<Credential>, GitError> {
        ask.check()?;
        let mut out = self.run(&["get"], Some(ask.lines(None)), interactive, None)?;
        if !out.success() {
            zero(&mut out.stdout);
            return if nobody_had_one(&out) || !interactive && out.stderr.is_empty() {
                Ok(None)
            } else {
                Err(failed("credential-manager", &out))
            };
        }
        Ok(read_answer(std::mem::take(&mut out.stdout)))
    }

    /// Keeps a sign-in.
    pub fn store(&self, ask: &CredentialAsk, credential: &Credential) -> Result<(), GitError> {
        ask.check()?;
        if !credential.password.is_plain() || !plain_value(&credential.username) {
            return Err(GitError::Invalid("a sign-in holds characters git does not take".into()));
        }
        let out = self.run(&["store"], Some(ask.lines(Some(credential))), false, None)?;
        if out.success() { Ok(()) } else { Err(failed("credential-manager", &out)) }
    }

    /// Forgets the sign-in it keeps for `ask`.
    pub fn erase(&self, ask: &CredentialAsk) -> Result<(), GitError> {
        ask.check()?;
        let out = self.run(&["erase"], Some(ask.lines(None)), false, None)?;
        if out.success() { Ok(()) } else { Err(failed("credential-manager", &out)) }
    }

    /// The GitHub accounts it keeps for a host (`None`: github.com), by their names.
    pub fn github_list(&self, host: Option<&str>) -> Result<Vec<String>, GitError> {
        let url = host.map(|h| format!("https://{h}"));
        let mut args = vec!["github", "list"];
        if let Some(url) = &url {
            args.extend(["--url", url]);
        }
        let out = self.run(&args, None, false, None)?;
        if !out.success() {
            return Err(failed("credential-manager", &out));
        }
        let plain = |l: &&str| !l.is_empty() && l.len() <= 100 && !l.contains(char::is_whitespace);
        Ok(text::clean(&out.text()).lines().map(str::trim).filter(plain).map(str::to_string).collect())
    }

    /// Signs in to GitHub. `again`: the account that has to sign in again (its name is the
    /// hint the sign-in page gets).
    pub fn github_login(&self, host: Option<&str>, how: GithubLogin, again: Option<&str>) -> Result<(), GitError> {
        let url = host.map(|h| format!("https://{h}"));
        let mut args = vec!["github", "login"];
        if let Some(url) = &url {
            args.extend(["--url", url]);
        }
        args.push(match how {
            GithubLogin::Browser => "--browser",
            GithubLogin::Device => "--device",
        });
        if let Some(user) = again {
            if user.starts_with('-') || !plain_value(user) {
                return Err(GitError::Invalid("not an account's name".into()));
            }
            args.extend(["--force", "--username", user]);
        }
        let out = self.run(&args, None, true, None)?;
        if out.success() { Ok(()) } else { Err(failed("credential-manager", &out)) }
    }

    /// Signs a GitHub account out.
    pub fn github_logout(&self, host: Option<&str>, account: &str) -> Result<(), GitError> {
        if account.starts_with('-') || !plain_value(account) {
            return Err(GitError::Invalid("not an account's name".into()));
        }
        let url = host.map(|h| format!("https://{h}"));
        let mut args = vec!["github", "logout", account];
        if let Some(url) = &url {
            args.extend(["--url", url]);
        }
        let out = self.run(&args, None, false, None)?;
        if out.success() { Ok(()) } else { Err(failed("credential-manager", &out)) }
    }
}

/// The user's own settings as they name helpers, per scope: what [`chain`] keeps.
pub fn protected_helpers(user: &Config) -> Vec<(ConfigScope, String, String)> {
    let helper = |e: &crate::config::ConfigEntry| {
        let value = e.value.clone()?;
        (e.scope.is_protected() && is_helper(&e.key)).then(|| (e.scope, e.key.clone(), value))
    };
    user.entries().iter().filter_map(helper).collect()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::config;
    use crate::keys::tests::{act, host};
    use monolith_core::SignInMethod;

    #[test]
    fn a_secret_says_nothing_of_itself_and_is_gone_when_it_goes() {
        let secret = Secret::from_typed("ghp_example-not-real".to_string());
        assert_eq!(format!("{secret:?}"), "Secret(20 bytes)");
        let credential = Credential { username: "sam".into(), password: secret };
        assert!(!format!("{credential:?}").contains("example"));
        assert_eq!(credential.password.reveal(), "ghp_example-not-real");
        assert!(Secret::from_bytes(vec![0xff, 0xfe]).is_none());
        assert!(!Secret::from_typed("a\nb".into()).is_plain());
        // What a trim left in the buffer goes with it.
        let mut typed = String::with_capacity(64);
        typed.push_str("  ghp_example-not-real  ");
        typed.truncate(typed.trim_end().len());
        typed.drain(..2);
        let secret = Secret::from_typed(typed);
        assert_eq!(secret.reveal(), "ghp_example-not-real");
        drop(secret);
    }

    #[test]
    fn the_protocol_is_written_and_read_as_git_does() {
        let mut gitea = host(HostKind::Gitea, "git.example.com:3000", SignInMethod::CredentialManager);
        gitea.credential_user = Some("sam".into());
        let ask = CredentialAsk::for_host(&gitea);
        assert_eq!(
            String::from_utf8(ask.lines(None)).unwrap(),
            "protocol=https\nhost=git.example.com:3000\nwwwauth[]=Basic realm=\"Gitea\"\nusername=sam\n\n"
        );
        let azure = CredentialAsk::for_host(&host(HostKind::AzureDevops, "dev.azure.com/acme", SignInMethod::Token));
        assert_eq!((azure.host.as_str(), azure.path.as_deref()), ("dev.azure.com", Some("acme")));
        assert_eq!(azure.url(), "https://dev.azure.com/acme");
        let mut oauth = host(HostKind::Gitlab, "gitlab.com", SignInMethod::CredentialManager);
        oauth.credential_user = Some("oauth2".into());
        let lab = CredentialAsk::for_host(&oauth);
        assert_eq!(lab.username, None, "GitLab's browser sign-in keeps every account under one name");
        assert_eq!(CredentialAsk::to_forget(&oauth).username.as_deref(), Some("oauth2"), "and is signed out by it");
        let token = CredentialAsk::for_host(&host(HostKind::Gitlab, "gitlab.com", SignInMethod::Token));
        assert_eq!(token.username.as_deref(), Some("sam-user"), "a token is the login's: no other entry answers");
        let with = Credential { username: "sam".into(), password: Secret::from_typed("pw".into()) };
        let text = String::from_utf8(CredentialAsk::https("github.com").lines(Some(&with))).unwrap();
        assert!(text.ends_with("username=sam\npassword=pw\n\n"), "{text}");
        let answer = read_answer(b"protocol=https\r\nhost=h\r\nusername=sam\r\npassword=pw\r\n".to_vec()).unwrap();
        assert_eq!((answer.username.as_str(), answer.password.reveal()), ("sam", "pw"));
        assert!(read_answer(b"username=sam\n".to_vec()).is_none());
        for bad in ["host\nprotocol=file", "-x", "a b", "h\u{202e}"] {
            assert!(CredentialAsk::https(bad).check().is_err(), "{bad:?}");
        }
        let mut odd = CredentialAsk::https("h");
        odd.username = Some("a\nb".into());
        assert!(odd.check().is_err());
    }

    #[test]
    fn the_chain_is_the_profiles_own_or_the_users() {
        let user = {
            let mut raw = Vec::new();
            for (scope, key, value) in [
                ("system", "credential.helper", "manager"),
                ("global", "credential.https://github.com.helper", ""),
                ("global", "credential.https://github.com.helper", "!gh auth git-credential"),
                ("local", "credential.helper", "evil"),
            ] {
                raw.extend_from_slice(format!("{scope}\0file:C:/x\0{key}\n{value}\0").as_bytes());
            }
            config::parse(&raw).unwrap()
        };
        let tools = Tools { credential_manager: Some("C:/x/git-credential-manager.exe".into()), ..Tools::default() };
        let github = host(HostKind::Github, "github.com", SignInMethod::CredentialManager);
        let own = act(false, vec![github.clone()]);
        let pinned = chain(&user, &own, &github, &tools, false);
        let pairs: Vec<String> = pinned.config.iter().map(|(k, v)| format!("{k}={v}")).collect();
        assert_eq!(
            pairs,
            [
                "credential.helper=",
                "credential.https://github.com.namespace=monolith-work",
                "credential.namespace=monolith-work",
                "credential.https://github.com.helper=manager",
                "credential.https://github.com.username=sam-user",
                "credential.interactive=false",
                "core.askPass=",
            ]
        );
        assert!(pinned.env.contains(&("GCM_NAMESPACE".into(), "monolith-work".into())));
        assert!(pinned.env.contains(&("GCM_INTERACTIVE".into(), "never".into())));
        // The user's own: their chain from the protected scopes, never the repository's.
        let machine = act(true, vec![github.clone()]);
        let usual = chain(&user, &machine, &github, &tools, true);
        let pairs: Vec<String> = usual.config.iter().map(|(k, v)| format!("{k}={v}")).collect();
        assert_eq!(
            pairs,
            [
                "credential.helper=",
                "credential.helper=manager",
                "credential.https://github.com.helper=",
                "credential.https://github.com.helper=!gh auth git-credential",
                "credential.https://github.com.username=sam-user",
                "core.askPass=",
            ]
        );
        assert!(usual.env.is_empty() && usual.unset.contains(&"GCM_NAMESPACE".to_string()));
        assert_eq!(protected_helpers(&user).len(), 3);
    }

    #[test]
    fn a_message_holds_no_secret() {
        let said = message("fatal: Authentication failed for 'https://sam:ghp_abcdefghijklmnop@github.com/o/r'\n");
        assert!(!said.contains("ghp_abcdefghijklmnop") && said.contains("Authentication failed"), "{said}");
    }
}
