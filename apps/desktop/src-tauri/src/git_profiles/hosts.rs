//! The hosts of a profile (docs/design/redesign/git-profiles.md 2.1, 6.9, 6.11, 6.17): what a
//! host offers on this computer, a host row's changes, a look at its sign-in, disconnecting it,
//! the client of the hosts' interfaces, and the one way to them for pull requests. Each change is
//! the user's click.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use monolith_adapter_claude::session::now;
use monolith_adapter_claude::structured::UserAction;
use monolith_core::git_profile::{check_author_email, host_address, keys_page, token_page};
use monolith_core::{GitHost, GitHostId, GitProfileId, HostKind, HostState, HostUser, SignInMethod, SshKeyRef};
use monolith_git::credential::{CredentialAsk, chain};
use monolith_git::hosts::helper_chain;
use monolith_git::signin::{self, SignedOut, Target, Verifier, VerifyAuth};
use monolith_git::ssh::Ssh;
use monolith_git::tools::keeps_tokens;
use monolith_git::{ActAs, Config, Git};
use monolith_hosts::{Auth, Client, current_user};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::profiles::{GitHostView, ProfileSaved};
use super::{GitIdentities, Touched, lock};
use crate::git::{GitView, blocking, git_error};
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// A host's sign-in is looked at no more often than this without another click.
const CHECK_AGAIN: Duration = Duration::from_secs(5 * 60);

/// What a host offers on this computer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostOptions {
    /// The address as it is kept.
    pub address: String,
    /// The ways to sign in that work here, the default first.
    pub methods: Vec<SignInMethod>,
    pub default_method: Option<SignInMethod>,
    /// GitHub: the accounts the user's other tools are signed in with.
    pub accounts: Vec<String>,
    /// Where the host makes a token.
    pub token_url: Option<String>,
    /// Where the host takes a public SSH key.
    pub keys_url: Option<String>,
}

/// What the user changes of a host row. `commitEmail`: empty for the profile's own address.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHostPatch {
    pub method: Option<SignInMethod>,
    pub commit_email: Option<String>,
    /// An SSH key, by its fingerprint.
    pub key_id: Option<String>,
    /// GitHub: the account of the user's other tools this sign-in is.
    pub account: Option<String>,
}

fn refused(code: &str, words: &str) -> CommandError {
    CommandError::refused(code, words)
}

/// The words of an address's problem.
pub(super) fn address_error(e: monolith_core::AddressError) -> CommandError {
    let words = match e {
        monolith_core::AddressError::Invalid => "not an address",
        monolith_core::AddressError::HttpsOnly => "only https addresses, or SSH",
        monolith_core::AddressError::Banned => "Monolith does not connect to this host",
    };
    CommandError::new(CommandErrorKind::InvalidValue, Some(e.code()), words)
}

/// The hosts, through monolith-hosts.
pub(super) struct Hosts(pub Arc<Client>);

impl Verifier for Hosts {
    fn verify(&self, host: &GitHost, auth: VerifyAuth<'_>) -> Result<HostUser, String> {
        let auth = match auth {
            VerifyAuth::Bearer(s) => Auth::Bearer(s),
            VerifyAuth::Basic(u, s) => Auth::Basic(u, s),
        };
        current_user(&self.0, host.kind, &host.address, &auth).map_err(|e| e.code().to_string())
    }
}

/// The stand-in hosts of a development run: a server the app started, and how to reach it.
pub(super) struct FakeHost {
    child: std::process::Child,
    client: Arc<Client>,
}

impl Drop for FakeHost {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Deserialize)]
struct FakeHostLine {
    port: u16,
    ca: String,
}

/// What a way to a host's interface hands its caller (GT-3: pull requests, a new repository).
pub enum HostApi<'a> {
    /// The interface over HTTPS, with the sign-in for this one call.
    Https { client: &'a Client, auth: Auth<'a> },
    /// The user's own command line, signed in as the profile's folder.
    Cli { cli: monolith_git::clis::Cli<'a>, host: String },
}

impl GitIdentities {
    /// The client of the hosts' interfaces: the hosts themselves, or (a debug build with the
    /// stand-ins) the stand-in hosts.
    pub(super) fn client(&self, git: &Git) -> Result<Arc<Client>, CommandError> {
        if let Some(client) = lock(&self.client).clone() {
            return Ok(client);
        }
        let client = match &self.stand_ins {
            Some(dir) => {
                let mut fake = lock(&self.fake_host);
                match fake.as_ref() {
                    Some(f) => Arc::clone(&f.client),
                    None => {
                        let started = start_fake_host(dir)?;
                        let client = Arc::clone(&started.client);
                        *fake = Some(started);
                        client
                    }
                }
            }
            None => {
                let user = git.user_config(&self.paths.git()).ok();
                let proxy = user.as_ref().and_then(|c| c.protected("http.proxy")).filter(|p| !p.is_empty());
                Arc::new(Client::new(env!("CARGO_PKG_VERSION"), proxy))
            }
        };
        *lock(&self.client) = Some(Arc::clone(&client));
        Ok(client)
    }

    /// The user's own settings, read in Monolith's git folder.
    pub(super) fn user_config(&self, git: &Git) -> Result<Config, CommandError> {
        let dir = self.paths.git();
        std::fs::create_dir_all(&dir)
            .map_err(|e| refused("configReadOnly", &format!("no folder for Git profiles: {e}")))?;
        git.user_config(&dir).map_err(git_error)
    }

    /// The home folder git's SSH tools see: the user's own, or a development run's.
    pub(super) fn ssh_home(&self, git: &Git) -> Option<PathBuf> {
        match &self.stand_ins {
            Some(_) => Some(self.paths.root.join("dev-home")),
            None => git.home(),
        }
    }

    /// Where an SSH passphrase of a sign-in or a key's check is asked: git's own window, a stand-in
    /// in a development run. (An operation on a repository asks in Monolith's own prompt,
    /// `Tools::prompt`.)
    pub(super) fn askpass(&self, git: &Git) -> Option<PathBuf> {
        let stand_in =
            self.stand_ins.as_ref().map(|d| d.join(if cfg!(windows) { "fake-askpass.exe" } else { "fake-askpass" }));
        stand_in.filter(|p| p.is_file()).or_else(|| self.tools(git).askpass())
    }

    /// A host and its profile.
    pub(super) fn host_of(&self, id: &GitHostId) -> Result<(ActAs, GitHost), CommandError> {
        let acts = self.acts()?;
        for act in acts {
            if let Some(host) = act.hosts.iter().find(|h| h.id == *id).cloned() {
                return Ok((act, host));
            }
        }
        Err(CommandError::not_found(format!("no Git host {id}")))
    }

    /// A host of a profile (it names its profile).
    pub(crate) fn host(&self, id: &GitHostId) -> Result<GitHost, CommandError> {
        self.host_of(id).map(|(_, host)| host)
    }

    /// What signs in, connects and looks.
    pub(super) fn target<'a>(
        &'a self,
        git: &'a Git,
        tools: &'a monolith_git::Tools,
        user: &'a Config,
        act: &'a ActAs,
        host: &'a GitHost,
        places: &'a (PathBuf, Option<PathBuf>, Option<PathBuf>),
    ) -> Target<'a> {
        Target {
            git,
            tools,
            act,
            host,
            user,
            cwd: &places.0,
            home: places.1.as_deref(),
            parent: None,
            askpass: places.2.as_deref(),
        }
    }

    /// Monolith's git folder, the SSH home and the passphrase window.
    pub(super) fn places(&self, git: &Git) -> (PathBuf, Option<PathBuf>, Option<PathBuf>) {
        (self.paths.git(), self.ssh_home(git), self.askpass(git))
    }

    /// The ways to sign in to `kind` at `address` that work on this computer.
    pub(super) fn host_options(
        &self,
        git: Option<&Git>,
        profile: &GitProfileId,
        kind: HostKind,
        address: &str,
    ) -> Result<HostOptions, CommandError> {
        let act = self.acts()?.into_iter().find(|a| a.profile.id == *profile);
        let act = act.ok_or_else(|| CommandError::not_found(format!("no Git profile {profile}")))?;
        let checked = host_address(kind, address).map_err(address_error)?;
        let Some(git) = git else {
            return Ok(HostOptions {
                address: checked.address,
                methods: Vec::new(),
                default_method: None,
                accounts: Vec::new(),
                token_url: None,
                keys_url: None,
            });
        };
        let tools = self.tools(git);
        let view = self.tools_view(git);
        let user = self.user_config(git)?;
        let name = checked.address.split('/').next().unwrap_or(&checked.address).to_string();
        let manager = view.credential_manager.as_ref().is_some_and(|t| t.usable);
        let gh = view.github_cli.as_ref().is_some_and(|t| t.usable);
        let ssh = tools.ssh.is_some() && tools.ssh_keygen.is_some();
        let url = format!("https://{}", checked.address);
        let keeps = manager || helper_chain(&user, &url).iter().any(|h| keeps_tokens(h));
        let glab = view.gitlab_cli.is_some() && !self.glab_taken(git, &act, &name);
        use SignInMethod as M;
        let mut methods: Vec<SignInMethod> = match kind {
            HostKind::Github => vec![M::CredentialManager, M::GithubCli, M::SshKey, M::Token],
            HostKind::Gitlab if name == "gitlab.com" => vec![M::CredentialManager, M::GitlabCli, M::SshKey, M::Token],
            HostKind::Gitlab => vec![M::Token, M::GitlabCli, M::SshKey],
            HostKind::Bitbucket if name == "bitbucket.org" => vec![M::CredentialManager, M::SshKey, M::Token],
            HostKind::Bitbucket => vec![M::Token, M::SshKey],
            HostKind::Gitea | HostKind::AzureDevops => vec![M::CredentialManager, M::SshKey, M::Token],
            HostKind::Ssh => vec![M::SshKey],
            HostKind::Https => vec![M::CredentialManager, M::Token],
        };
        methods.retain(|m| match m {
            M::CredentialManager => manager,
            M::GithubCli => gh,
            M::GitlabCli => glab,
            M::SshKey => ssh,
            M::Token => keeps,
        });
        let accounts = match (kind, tools.credential_manager.as_deref()) {
            (HostKind::Github, Some(exe)) if manager => {
                let m = monolith_git::credential::Manager {
                    git,
                    exe,
                    cwd: &self.paths.git(),
                    namespace: None,
                    provider: None,
                    parent: None,
                    cancel: None,
                };
                m.github_list(Some(name.as_str()).filter(|n| *n != "github.com")).unwrap_or_default()
            }
            _ => Vec::new(),
        };
        Ok(HostOptions {
            default_method: methods.first().copied(),
            methods,
            accounts,
            token_url: token_page(kind, &checked.address),
            keys_url: keys_page(kind, &checked.address),
            address: checked.address,
        })
    }

    /// glab keeps one sign-in per host: it is the user's own one, or another profile's.
    pub(super) fn glab_taken(&self, git: &Git, act: &ActAs, host: &str) -> bool {
        let others = self.known().into_iter().filter(|a| a.profile.id != act.profile.id);
        let by_profile = others
            .flat_map(|a| a.hosts)
            .any(|h| h.method == SignInMethod::GitlabCli && h.address.eq_ignore_ascii_case(host) && !h.machine_sign_in);
        if by_profile || act.profile.machine {
            return by_profile;
        }
        let tools = self.tools(git);
        let Some(exe) = tools.glab.as_deref() else { return false };
        let dir = self.paths.git();
        let usual = monolith_git::clis::Cli {
            git,
            kind: monolith_git::clis::CliKind::Gitlab,
            exe,
            cwd: &dir,
            folder: None,
            cancel: None,
        };
        usual.status(host).ok().flatten().is_some()
    }

    /// Re-applies a profile to its repositories after its hosts changed; returns those it could
    /// not be written into.
    pub(super) fn hosts_changed(
        &self,
        git: &Git,
        view: &GitView,
        before: &ActAs,
        id: &GitProfileId,
    ) -> Result<Vec<super::assign::PendingRepo>, CommandError> {
        let after = self
            .acts()?
            .into_iter()
            .find(|a| a.profile.id == *id)
            .ok_or_else(|| CommandError::not_found("no Git profile"))?;
        let rows = self.store.database()?.git_repos_of(id)?;
        let pending = self.reapply(git, &view.ws, (before, &after), &rows);
        self.changed(true, Touched::All);
        Ok(pending)
    }

    pub(super) fn update_host(
        &self,
        git: &Git,
        view: &GitView,
        id: &GitHostId,
        patch: &GitHostPatch,
    ) -> Result<ProfileSaved, CommandError> {
        let (act, mut host) = self.host_of(id)?;
        if let Some(method) = patch.method.filter(|m| *m != host.method) {
            let options = self.host_options(Some(git), &act.profile.id, host.kind, &host.address)?;
            if !options.methods.contains(&method) {
                return Err(refused("methodUnavailable", "this way to sign in is not on this computer"));
            }
            // Another way is another sign-in, which the user starts with "Sign in again".
            host.method = method;
            host.state = HostState::SignedOut;
            host.credential_user = None;
            host.machine_sign_in = act.profile.machine;
            host.ssh = (method == SignInMethod::SshKey).then(|| {
                host.ssh.clone().unwrap_or(monolith_core::SshAuth { user: "git".into(), port: None, key: None })
            });
        }
        if let Some(email) = &patch.commit_email {
            host.commit_email = match email.trim() {
                "" => None,
                text => Some(check_author_email(text).ok_or_else(|| {
                    CommandError::new(CommandErrorKind::InvalidValue, Some("emailInvalid"), "enter an email")
                })?),
            };
        }
        if let Some(key) = &patch.key_id {
            let home = self.ssh_home(git).ok_or_else(|| refused("sshFailed", "no home folder"))?;
            let tools = self.tools(git);
            let ssh = Ssh { git, tools: &tools, home: &home, cwd: &self.paths.git() };
            let found = ssh.keys().map_err(git_error)?.into_iter().find(|k| k.fingerprint == *key);
            let found = found.ok_or_else(|| CommandError::not_found("no such SSH key"))?;
            let path = found.path.ok_or_else(|| refused("keyInAgent", "the agent alone holds this key"))?;
            let mut auth =
                host.ssh.clone().unwrap_or(monolith_core::SshAuth { user: "git".into(), port: None, key: None });
            auth.key = Some(SshKeyRef { path: path.to_string_lossy().into_owned(), fingerprint: found.fingerprint });
            host.ssh = Some(auth);
        }
        if let Some(account) = &patch.account {
            let options = self.host_options(Some(git), &act.profile.id, host.kind, &host.address)?;
            let known = options.accounts.iter().chain(host.credential_user.iter()).any(|a| a == account);
            if host.kind != HostKind::Github || host.method != SignInMethod::CredentialManager || !known {
                return Err(refused("accountUnknown", "no such account is signed in"));
            }
            host.credential_user = Some(account.clone());
            host.username = Some(account.clone());
        }
        self.store.database()?.upsert_git_host(&host)?;
        let pending = self.hosts_changed(git, view, &act, &act.profile.id)?;
        tracing::info!(profile = %act.profile.id, host = %host.id, "a Git host was changed");
        self.saved(&act.profile.id, pending, Some((git, &*view.ws)))
    }

    /// Looks at a host's sign-in, at most every five minutes.
    pub(super) fn check_host(&self, git: &Git, id: &GitHostId) -> Result<GitHostView, CommandError> {
        let (act, host) = self.host_of(id)?;
        let fresh = host.checked_at.is_some_and(|at| now().0.saturating_sub(at.0) < CHECK_AGAIN.as_millis() as i64);
        if fresh {
            return Ok(GitHostView::of(&host));
        }
        let tools = self.tools(git);
        let user = self.user_config(git)?;
        let places = self.places(git);
        let client = self.client(git)?;
        let t = self.target(git, &tools, &user, &act, &host, &places);
        let mut checked = signin::check(&t, &Hosts(client)).host;
        checked.checked_at = Some(now());
        self.store.database()?.upsert_git_host(&checked)?;
        if checked.state != host.state {
            self.changed(true, Touched::none());
        }
        Ok(GitHostView::of(&checked))
    }

    /// Signs a host out where the profile kept it, and forgets it.
    pub(super) fn disconnect(
        &self,
        git: Option<&Git>,
        view: &GitView,
        id: &GitHostId,
    ) -> Result<ProfileSaved, CommandError> {
        let (act, host) = self.host_of(id)?;
        if let Some(git) = git {
            match self.sign_out_host(git, &act, &host) {
                Ok(how) => tracing::info!(profile = %act.profile.id, ?how, "a Git host was disconnected"),
                // Forgotten anyway: the row is the user's.
                Err(e) => tracing::warn!(code = e.code.as_str(), "a Git host could not be signed out"),
            }
        }
        self.store.database()?.delete_git_host(id)?;
        let pending = match git {
            Some(git) => self.hosts_changed(git, view, &act, &act.profile.id)?,
            None => Vec::new(),
        };
        self.saved(&act.profile.id, pending, git.map(|g| (g, &*view.ws)))
    }

    /// Signs one host out, never another folder's sign-in or the user's own.
    pub(super) fn sign_out_host(&self, git: &Git, act: &ActAs, host: &GitHost) -> Result<SignedOut, signin::FlowError> {
        let tools = self.tools(git);
        let user = self.user_config(git).map_err(|e| signin::FlowError::new("signOutFailed", e.message))?;
        let places = self.places(git);
        let t = self.target(git, &tools, &user, act, host, &places);
        let folder = match host.method {
            SignInMethod::GithubCli => "gh",
            _ => "glab",
        };
        let others: Vec<Option<PathBuf>> = std::iter::once(None)
            .chain(
                self.known().into_iter().filter(|a| a.profile.id != act.profile.id).map(|a| Some(a.dir.join(folder))),
            )
            .collect();
        signin::sign_out(&t, &others)
    }

    /// Ends every sign-in a profile keeps on its own (its removal with "Sign out of"): each
    /// host's, then what Git Credential Manager still keeps in its namespace (Bitbucket's renewal
    /// tokens stay behind a sign-out). A debug build never touches the system's store.
    pub(super) fn sign_out_all(&self, git: Option<&Git>, act: &ActAs) {
        if let Some(git) = git {
            for host in act.hosts.iter().filter(|h| h.own_sign_in()) {
                if let Err(e) = self.sign_out_host(git, act, host) {
                    tracing::warn!(code = e.code.as_str(), "a removed profile's host could not be signed out");
                }
            }
        }
        if cfg!(debug_assertions) {
            return;
        }
        match crate::platform::delete_credentials(&format!("{}:", act.namespace)) {
            Ok(gone) => tracing::info!(entries = gone, "a removed profile's sign-ins left Credential Manager"),
            Err(e) => tracing::warn!(error = %e, "a removed profile's sign-ins could not leave Credential Manager"),
        }
    }

    /// The one way to a host's interface: `f` gets it for one call, with the sign-in the
    /// profile has there (read without a question, nothing kept). Hosts that sign in with gh or
    /// glab are asked through them.
    pub fn api<T>(&self, git: &Git, id: &GitHostId, f: impl FnOnce(HostApi<'_>) -> T) -> Result<T, CommandError> {
        let (act, host) = self.host_of(id)?;
        let tools = self.tools(git);
        let cwd = self.paths.git();
        match host.method {
            SignInMethod::GithubCli | SignInMethod::GitlabCli => {
                let (kind, exe, folder) = match host.method {
                    SignInMethod::GithubCli => (monolith_git::clis::CliKind::Github, tools.gh.clone(), "gh"),
                    _ => (monolith_git::clis::CliKind::Gitlab, tools.glab.clone(), "glab"),
                };
                let exe = exe.ok_or_else(|| refused("noCli", "the command line is not installed"))?;
                let dir = act.dir.join(folder);
                let own = !act.profile.machine && !host.machine_sign_in;
                let cli = monolith_git::clis::Cli {
                    git,
                    kind,
                    exe: &exe,
                    cwd: &cwd,
                    folder: own.then_some(dir.as_path()),
                    cancel: None,
                };
                Ok(f(HostApi::Cli { cli, host: host.address.clone() }))
            }
            SignInMethod::SshKey => Err(refused("hostScope", "this sign-in cannot list pull requests")),
            SignInMethod::CredentialManager | SignInMethod::Token => {
                if matches!(host.api, monolith_core::ApiAccess::GitOnly | monolith_core::ApiAccess::None) {
                    return Err(refused("hostScope", "this sign-in cannot list pull requests"));
                }
                if monolith_hosts::api_base(host.kind, &host.address).is_none() {
                    return Err(refused("hostScope", "this host has no interface Monolith knows"));
                }
                let user = self.user_config(git)?;
                let identity = chain(&user, &act, &host, &tools, false);
                let found = git.credential_fill(&cwd, &CredentialAsk::for_host(&host), &identity).map_err(git_error)?;
                let credential = found.ok_or_else(|| refused("authNeeded", "sign in to the host"))?;
                let client = self.client(git)?;
                let auth = match host.kind {
                    HostKind::AzureDevops => Auth::Basic(&credential.username, &credential.password),
                    HostKind::Bitbucket if credential.username.contains('@') => {
                        Auth::Basic(&credential.username, &credential.password)
                    }
                    _ => Auth::Bearer(&credential.password),
                };
                Ok(f(HostApi::Https { client: &client, auth }))
            }
        }
    }
}

/// Starts the stand-in hosts of a development run and reads where they listen.
fn start_fake_host(dir: &std::path::Path) -> Result<FakeHost, CommandError> {
    use std::io::BufRead;
    let exe = dir.join(if cfg!(windows) { "fake-git-host.exe" } else { "fake-git-host" });
    let unavailable = |why: String| CommandError::new(CommandErrorKind::Unavailable, Some("hostUnreachable"), why);
    let mut child = std::process::Command::new(&exe)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| unavailable(format!("the stand-in hosts did not start: {e}")))?;
    let stdout = child.stdout.take().ok_or_else(|| unavailable("no output of the stand-in hosts".into()))?;
    let mut line = String::new();
    std::io::BufReader::new(stdout).read_line(&mut line).map_err(|e| unavailable(e.to_string()))?;
    let found: FakeHostLine = serde_json::from_str(line.trim()).map_err(|e| unavailable(e.to_string()))?;
    use base64::Engine as _;
    let ca = base64::engine::general_purpose::STANDARD.decode(found.ca).map_err(|e| unavailable(e.to_string()))?;
    let client = Client::with_test_root(env!("CARGO_PKG_VERSION"), &ca, &format!("https://127.0.0.1:{}", found.port));
    tracing::info!(port = found.port, "the stand-in Git hosts run");
    Ok(FakeHost { child, client: Arc::new(client) })
}

/// The ways to sign in to a host that work on this computer.
#[tauri::command]
#[specta::specta]
pub async fn git_host_options(
    rt: State<'_, Arc<Runtime>>,
    profile_id: GitProfileId,
    kind: HostKind,
    address: String,
) -> Result<HostOptions, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).ok();
        rt.git_identities.host_options(git.as_deref(), &profile_id, kind, &address)
    })
    .await
}

/// Changes a host row, on the user's click; its profile's repositories follow.
#[tauri::command]
#[specta::specta]
pub async fn git_host_update(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    host_id: GitHostId,
    patch: GitHostPatch,
) -> Result<ProfileSaved, CommandError> {
    let by = UserAction::clicked("git_host_update");
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let done = blocking(move || {
        crate::workspace::refresh_rules(&held, &view.ws, &held.adapter.config().paths)?;
        let git = held.git.find(&held).map_err(git_error)?;
        held.git_identities.update_host(&git, &view, &host_id, &patch)
    })
    .await;
    super::follow_chats(&rt, by);
    done
}

/// Looks at a host's sign-in (opening its row): at most every five minutes.
#[tauri::command]
#[specta::specta]
pub async fn git_host_check(rt: State<'_, Arc<Runtime>>, host_id: GitHostId) -> Result<GitHostView, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        rt.git_identities.check_host(&git, &host_id)
    })
    .await
}

/// Signs a host out and forgets it, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_host_disconnect(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    host_id: GitHostId,
) -> Result<ProfileSaved, CommandError> {
    let by = UserAction::clicked("git_host_disconnect");
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let done = blocking(move || {
        crate::workspace::refresh_rules(&held, &view.ws, &held.adapter.config().paths)?;
        let git = held.git.find(&held).ok();
        held.git_identities.disconnect(git.as_deref(), &view, &host_id)
    })
    .await;
    super::follow_chats(&rt, by);
    done
}
