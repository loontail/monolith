//! The hosts of a profile: what a
//! host offers on this computer, a host row's changes, a look at its sign-in, disconnecting it,
//! the client of the hosts' interfaces, and the one way to them for pull requests. Each change is
//! the user's click.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use monolith_adapter_claude::session::now;
use monolith_adapter_claude::structured::UserAction;
use monolith_core::git_profile::{check_author_email, host_address, keys_page, token_page};
use monolith_core::{
    ApiAccess, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, HostState, HostUser, ProfilePicture,
    SignInMethod, SshAuth, SshKeyRef,
};
use monolith_git::credential::{CredentialAsk, chain};
use monolith_git::hosts::helper_chain;
use monolith_git::signin::{self, SignedOut, Target, Verifier, VerifyAuth};
use monolith_git::ssh::Ssh;
use monolith_git::tools::{is_credential_manager, keeps_in_keychain, keeps_tokens};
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
    /// An SSH key, by its fingerprint; empty for the one SSH chooses itself.
    pub key_id: Option<String>,
    /// GitHub on the machine's sign-in: the account of the user's other tools this sign-in is.
    pub account: Option<String>,
}

/// What disconnecting a host does to its sign-in (the Disconnect question's words).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HostSignOut {
    /// The profile's own sign-in ends on this computer.
    SignOut,
    /// Monolith forgets it: the user's other Git tools, or another profile whose gh folder has
    /// the same login, stay signed in.
    Forget,
    /// An SSH key: Monolith forgets it, the key file stays.
    KeyStays,
}

fn refused(code: &str, words: &str) -> CommandError {
    CommandError::refused(code, words)
}

/// What Git Credential Manager keeps for a host in a profile's own namespace beyond its own
/// `erase` (Bitbucket's renewal token) goes, by name. A debug build never touches the system's
/// store; its stand-in keeps no such thing.
fn forget_entries(namespace: &str, address: &str) {
    if cfg!(debug_assertions) {
        return;
    }
    match crate::platform::delete_host_credentials(namespace, address) {
        Ok(gone) => tracing::info!(entries = gone, "what a host's sign-in left in Credential Manager went"),
        Err(e) => tracing::warn!(error = %e, "what a host's sign-in left in Credential Manager could not go"),
    }
}

/// A host as a profile would have it, before anything signed in.
pub(super) fn draft_host(act: &ActAs, kind: HostKind, address: &str, method: SignInMethod) -> GitHost {
    GitHost {
        id: GitHostId::new("draft"),
        profile_id: act.profile.id.clone(),
        kind,
        address: address.to_string(),
        method,
        machine_sign_in: act.profile.machine,
        username: None,
        user_id: None,
        credential_user: None,
        commit_email: None,
        account_email: None,
        avatar: None,
        ssh: None,
        api: ApiAccess::Unknown,
        state: HostState::SignedOut,
        checked_at: None,
        position: act.hosts.iter().map(|h| h.position.saturating_add(1)).max().unwrap_or(0),
    }
}

/// The account of a host is another one now: an address of the account before (the host's own
/// for it, its no-reply one) is no commit e-mail of this one.
pub(super) fn drop_account_emails(row: &mut GitHost, before: &GitHost) {
    let same = match (&row.username, &before.username) {
        (Some(now), Some(was)) => now.eq_ignore_ascii_case(was),
        _ => false,
    };
    let of_before = GitHostView::of(before, None).commit_emails;
    if !same && row.commit_email.as_ref().is_some_and(|e| of_before.iter().any(|b| b.eq_ignore_ascii_case(e))) {
        row.commit_email = None;
    }
}

/// Two copies of a host row are of the same sign-in: what a look at one found holds for the
/// other. A sign-in that ran meanwhile changed when it was looked at.
fn same_sign_in(a: &GitHost, b: &GitHost) -> bool {
    a.method == b.method
        && a.credential_user == b.credential_user
        && a.machine_sign_in == b.machine_sign_in
        && a.ssh == b.ssh
        && a.checked_at == b.checked_at
}

/// The host signed in another way: signed out until that way signs in; the account it was
/// stays the hint and the one it is compared with.
pub(super) fn switched(act: &ActAs, host: &GitHost, method: SignInMethod) -> GitHost {
    let mut h = host.clone();
    h.method = method;
    h.state = HostState::SignedOut;
    h.credential_user.clone_from(&host.username);
    h.machine_sign_in = act.profile.machine;
    h.api = ApiAccess::Unknown;
    h.checked_at = None;
    h.ssh = (method == SignInMethod::SshKey)
        .then(|| host.ssh.clone().unwrap_or(SshAuth { user: "git".into(), port: None, key: None }));
    h
}

/// Monolith's git folder, the SSH home, the passphrase window, and the other profiles' folders
/// (gh may share a token with theirs).
pub(super) struct Places {
    pub cwd: PathBuf,
    pub home: Option<PathBuf>,
    pub askpass: Option<PathBuf>,
    pub others: Vec<PathBuf>,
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

/// What a way to a host's interface hands its caller (pull requests, a new repository).
pub enum HostApi<'a> {
    /// The interface over HTTPS, with the sign-in for this one call.
    Https { client: &'a Client, auth: Auth<'a> },
    /// The user's own command line, signed in as the profile's folder.
    Cli { cli: monolith_git::clis::Cli<'a>, host: String },
}

impl GitIdentities {
    /// The client of the hosts' interfaces: the hosts themselves, or (a debug build with the
    /// stand-ins) the stand-in hosts.
    pub(crate) fn client(&self, git: &Git) -> Result<Arc<Client>, CommandError> {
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
                Arc::new(Client::new(crate::VERSION, proxy))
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
        places: &'a Places,
    ) -> Target<'a> {
        Target {
            git,
            tools,
            act,
            host,
            user,
            cwd: &places.cwd,
            home: places.home.as_deref(),
            parent: None,
            askpass: places.askpass.as_deref(),
            others: &places.others,
            forget: Some(forget_entries),
        }
    }

    /// Where `act`'s sign-ins run.
    pub(super) fn places(&self, git: &Git, act: &ActAs) -> Places {
        let others = self.known().into_iter().filter(|a| a.profile.id != act.profile.id).map(|a| a.dir).collect();
        Places { cwd: self.paths.git(), home: self.ssh_home(git), askpass: self.askpass(git), others }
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
        let checked = host_address(address).map_err(address_error)?;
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
        let stores = |h: &&str| keeps_tokens(h) && (manager || !is_credential_manager(h, &tools));
        let keeps = manager || helper_chain(&user, &url).iter().any(stores);
        // A debug build without the stand-ins hands no token to the real Credential Manager.
        let token_host = draft_host(&act, kind, &checked.address, SignInMethod::Token);
        let keeps = keeps && !self.reaches_real_manager(&user, &act, &token_host, &tools);
        let glab = view.gitlab_cli.is_some() && !self.glab_taken(git, &act, &name);
        // Monolith's own browser sign-in: its app in this build, and a helper that keeps git's
        // copy of the token in the system's key store. The profile's own sign-in goes to that one
        // helper alone, pinned; the user's own sign-in (the machine profile's) to every helper of
        // their chain, as git hands every sign-in that works to all of them: each has to keep it
        // in the key store, or in memory (`cache`), never in a file.
        let chain = helper_chain(&user, &url);
        let in_memory = |h: &&str| h.trim().split(' ').next() == Some("cache");
        let in_keychain = if act.profile.machine {
            !chain.is_empty() && chain.iter().all(|h| keeps_in_keychain(h, &tools) || in_memory(h))
        } else {
            manager || chain.iter().any(|h| keeps_in_keychain(h, &tools))
        };
        let browser_host = draft_host(&act, kind, &checked.address, SignInMethod::Browser);
        let browser = self.browser_app(kind, &checked.address).is_some()
            && in_keychain
            && !self.reaches_real_manager(&user, &act, &browser_host, &tools)
            && !self.browser_taken(&act, kind, &checked.address, manager);
        use SignInMethod as M;
        let mut methods: Vec<SignInMethod> = match kind {
            HostKind::Github => vec![M::Browser, M::CredentialManager, M::GithubCli, M::SshKey, M::Token],
            HostKind::Gitlab if name == "gitlab.com" => {
                vec![M::Browser, M::CredentialManager, M::GitlabCli, M::SshKey, M::Token]
            }
            HostKind::Gitlab => vec![M::Token, M::GitlabCli, M::SshKey],
            HostKind::Bitbucket if name == "bitbucket.org" => {
                vec![M::Browser, M::CredentialManager, M::SshKey, M::Token]
            }
            HostKind::Bitbucket => vec![M::Token, M::SshKey],
        };
        methods.retain(|m| match m {
            M::CredentialManager => manager,
            M::GithubCli => gh,
            M::GitlabCli => glab,
            M::SshKey => ssh,
            M::Token => keeps,
            M::Browser => browser,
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
            token_url: Some(token_page(kind, &checked.address)),
            keys_url: Some(keys_page(kind, &checked.address)),
            address: checked.address,
        })
    }

    /// A helper without namespaces keeps one GitLab or Bitbucket browser sign-in per host (its
    /// name is the same for every account): another profile's holds it.
    pub(super) fn browser_taken(&self, act: &ActAs, kind: HostKind, address: &str, manager: bool) -> bool {
        if manager || kind == HostKind::Github {
            return false;
        }
        let others = self.known().into_iter().filter(|a| a.profile.id != act.profile.id);
        others
            .flat_map(|a| a.hosts)
            .any(|h| h.method == SignInMethod::Browser && h.kind == kind && h.address.eq_ignore_ascii_case(address))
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
        let (act, host) = self.host_of(id)?;
        let method = patch.method.filter(|m| *m != host.method);
        if let Some(method) = method {
            let options = self.host_options(Some(git), &act.profile.id, host.kind, &host.address)?;
            if !options.methods.contains(&method) {
                return Err(refused("methodUnavailable", "this way to sign in is not on this computer"));
            }
            // Another way is another sign-in, which the user starts with "Sign in again": the
            // way before ends now where the profile kept it on its own, else nothing would.
            // A browser sign-in's tokens are of no other way.
            self.forget_browser(&host);
            if host.own_sign_in() {
                let gone = self.sign_out_host(git, &act, &host);
                gone.map_err(|e| {
                    refused("signOutFailed", &format!("the sign-in before could not end: {}", e.message))
                })?;
            }
        }
        let commit_email = match patch.commit_email.as_deref().map(str::trim) {
            None => None,
            Some("") => Some(None),
            Some(text) => Some(Some(check_author_email(text).ok_or_else(|| {
                CommandError::new(CommandErrorKind::InvalidValue, Some("emailInvalid"), "enter an email")
            })?)),
        };
        // Empty: the key SSH chooses itself ("Default key").
        let key = match patch.key_id.as_deref() {
            Some("") => Some(None),
            Some(key) => {
                let home = self.ssh_home(git).ok_or_else(|| refused("sshFailed", "no home folder"))?;
                let tools = self.tools(git);
                let ssh = Ssh { git, tools: &tools, home: &home, cwd: &self.paths.git() };
                let found = ssh.keys().map_err(git_error)?.into_iter().find(|k| k.fingerprint == *key);
                let found = found.ok_or_else(|| CommandError::not_found("no such SSH key"))?;
                let path = found.path.ok_or_else(|| refused("keyInAgent", "the agent alone holds this key"))?;
                Some(Some(SshKeyRef { path: path.to_string_lossy().into_owned(), fingerprint: found.fingerprint }))
            }
            None => None,
        };
        if let Some(account) = &patch.account {
            // The accounts listed are those of the user's other tools: only a host that signs in
            // with their sign-in has them.
            let usual = act.profile.machine || host.machine_sign_in;
            let options = self.host_options(Some(git), &act.profile.id, host.kind, &host.address)?;
            let known = options.accounts.iter().chain(host.credential_user.iter()).any(|a| a == account);
            if host.kind != HostKind::Github || host.method != SignInMethod::CredentialManager || !usual || !known {
                return Err(refused("accountUnknown", "no such account is signed in"));
            }
        }
        let changed = self.store.database()?.update_git_host(id, |row| {
            if let Some(method) = method {
                *row = switched(&act, row, method);
            }
            if let Some(email) = &commit_email {
                row.commit_email.clone_from(email);
            }
            if let Some(key) = &key {
                let mut auth = row.ssh.clone().unwrap_or(SshAuth { user: "git".into(), port: None, key: None });
                auth.key.clone_from(key);
                row.ssh = Some(auth);
                row.checked_at = None;
            }
            if let Some(account) = &patch.account {
                // Who the account is, the host says at the look below; nothing of the one
                // before stays (its number would make another's no-reply address).
                let before = row.clone();
                row.credential_user = Some(account.clone());
                row.username = Some(account.clone());
                row.user_id = None;
                row.account_email = None;
                row.avatar = None;
                row.api = ApiAccess::Unknown;
                row.checked_at = None;
                drop_account_emails(row, &before);
            }
        })?;
        let changed = changed.ok_or_else(|| CommandError::not_found(format!("no Git host {id}")))?;
        if patch.account.is_some()
            && let Err(e) = self.check_host(git, id)
        {
            tracing::warn!(error = %e.message, "the account a Git host was given could not be looked at");
        }
        let pending = self.hosts_changed(git, view, &act, &act.profile.id)?;
        tracing::info!(profile = %act.profile.id, host = %changed.id, "a Git host was changed");
        self.saved(&act.profile.id, pending, Some((git, &*view.ws)))
    }

    /// Looks at a host's sign-in, at most every five minutes. Only what the look is about is
    /// kept, and only while the row is the sign-in that was looked at: a change made meanwhile
    /// stays.
    pub(super) fn check_host(&self, git: &Git, id: &GitHostId) -> Result<GitHostView, CommandError> {
        let (act, host) = self.host_of(id)?;
        let fresh = host.checked_at.is_some_and(|at| now().0.saturating_sub(at.0) < CHECK_AGAIN.as_millis() as i64);
        if fresh {
            return Ok(self.host_view(&host));
        }
        let tools = self.tools(git);
        let user = self.user_config(git)?;
        if self.reaches_real_manager(&user, &act, &host, &tools) {
            return Ok(self.host_view(&host));
        }
        let places = self.places(git, &act);
        let client = self.client(git)?;
        let looked = match host.method {
            SignInMethod::Browser => self.browser_check(git, &act, &host),
            _ => {
                let t = self.target(git, &tools, &user, &act, &host, &places);
                signin::check(&t, &Hosts(Arc::clone(&client))).host
            }
        };
        let kept = self.store.database()?.update_git_host(id, |row| {
            if same_sign_in(row, &host) {
                row.state = looked.state;
                row.username.clone_from(&looked.username);
                row.user_id.clone_from(&looked.user_id);
                row.account_email.clone_from(&looked.account_email);
                row.avatar.clone_from(&looked.avatar);
                row.api = looked.api;
                row.checked_at = Some(now());
            }
        })?;
        let kept = kept.ok_or_else(|| CommandError::not_found(format!("no Git host {id}")))?;
        // The row was opened: the account's picture is read too, when it is not kept.
        let picture = self.account_picture(Some(&client), &kept);
        if kept.state != host.state || picture != self.account_picture(None, &host) {
            self.changed(true, Touched::none());
        }
        Ok(GitHostView::of(&kept, picture))
    }

    /// What disconnecting a host would do to its sign-in, before the question is asked.
    pub(super) fn disconnect_plan(&self, git: Option<&Git>, id: &GitHostId) -> Result<HostSignOut, CommandError> {
        let (act, host) = self.host_of(id)?;
        if host.method == SignInMethod::SshKey {
            return Ok(HostSignOut::KeyStays);
        }
        let Some(git) = git.filter(|_| host.own_sign_in() && !act.profile.machine) else {
            return Ok(HostSignOut::Forget);
        };
        let tools = self.tools(git);
        let user = self.user_config(git)?;
        if self.reaches_real_manager(&user, &act, &host, &tools) {
            return Ok(HostSignOut::Forget);
        }
        let places = self.places(git, &act);
        let t = self.target(git, &tools, &user, &act, &host, &places);
        Ok(match signin::sign_out_plan(&t) {
            SignedOut::Done => HostSignOut::SignOut,
            SignedOut::FolderOnly | SignedOut::Forgotten => HostSignOut::Forget,
        })
    }

    /// Signs a host out where the profile kept it, and forgets it.
    pub(super) fn disconnect(
        &self,
        git: Option<&Git>,
        view: &GitView,
        id: &GitHostId,
    ) -> Result<ProfileSaved, CommandError> {
        let (act, host) = self.host_of(id)?;
        self.forget_browser(&host);
        if let Some(git) = git {
            match self.sign_out_host(git, &act, &host) {
                Ok(how) => tracing::info!(profile = %act.profile.id, ?how, "a Git host was disconnected"),
                // Forgotten anyway: the row is the user's.
                Err(e) => tracing::warn!(code = e.code.as_str(), "a Git host could not be signed out"),
            }
        }
        let db = self.store.database()?;
        db.delete_git_host(id)?;
        // The picture of an account that went is no choice any more.
        if act.profile.picture == ProfilePicture::Host(id.clone()) {
            db.upsert_git_profile(&GitProfile { picture: ProfilePicture::Auto, ..act.profile.clone() })?;
        }
        let pending = match git {
            Some(git) => self.hosts_changed(git, view, &act, &act.profile.id)?,
            None => Vec::new(),
        };
        self.saved(&act.profile.id, pending, git.map(|g| (g, &*view.ws)))
    }

    /// Signs one host out, never another folder's sign-in or the user's own. A debug build
    /// without the stand-ins leaves what the real Credential Manager keeps alone.
    /// A browser sign-in's keychain entry stays: the caller that ends the host deletes it
    /// ([`GitIdentities::forget_browser`]), one that signs it in again under the same id keeps it.
    pub(super) fn sign_out_host(&self, git: &Git, act: &ActAs, host: &GitHost) -> Result<SignedOut, signin::FlowError> {
        let tools = self.tools(git);
        let user = self.user_config(git).map_err(|e| signin::FlowError::new("signOutFailed", e.message))?;
        if self.reaches_real_manager(&user, act, host, &tools) {
            tracing::warn!(host = %host.id, "a debug build forgets a sign-in of the real Credential Manager");
            return Ok(SignedOut::Forgotten);
        }
        let places = self.places(git, act);
        let t = self.target(git, &tools, &user, act, host, &places);
        signin::sign_out(&t)
    }

    /// Ends every sign-in a profile keeps on its own (its removal with "Sign out of"): each
    /// host's, then what Git Credential Manager still keeps in its namespace. A debug build never
    /// touches the system's store.
    pub(super) fn sign_out_all(&self, git: Option<&Git>, act: &ActAs) {
        for host in &act.hosts {
            self.forget_browser(host);
        }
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
                let exe = exe.ok_or_else(|| refused("methodUnavailable", "the command line is not installed"))?;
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
            SignInMethod::Browser => {
                if host.api == ApiAccess::GitOnly {
                    return Err(refused("hostScope", "this sign-in cannot list pull requests"));
                }
                let token = self.browser_token(git, &act, &host, monolith_hosts::oauth::RENEW_BEFORE)?;
                let client = self.client(git)?;
                Ok(f(HostApi::Https { client: &client, auth: Auth::Bearer(&token) }))
            }
            SignInMethod::CredentialManager | SignInMethod::Token => {
                if host.api == ApiAccess::GitOnly {
                    return Err(refused("hostScope", "this sign-in cannot list pull requests"));
                }
                let user = self.user_config(git)?;
                if self.reaches_real_manager(&user, &act, &host, &tools) {
                    return Err(refused("noCredentialManager", "a debug build never asks the real Credential Manager"));
                }
                let identity = chain(&user, &act, &host, &tools, false);
                let found = git.credential_fill(&cwd, &CredentialAsk::for_host(&host), &identity).map_err(git_error)?;
                let credential = found.ok_or_else(|| refused("authNeeded", "sign in to the host"))?;
                let client = self.client(git)?;
                let auth = match signin::kept_auth(&host, &credential) {
                    VerifyAuth::Basic(user, secret) => Auth::Basic(user, secret),
                    VerifyAuth::Bearer(secret) => Auth::Bearer(secret),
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

/// What disconnecting a host would do to its sign-in: the words of the question before it.
#[tauri::command]
#[specta::specta]
pub async fn git_host_disconnect_plan(
    rt: State<'_, Arc<Runtime>>,
    host_id: GitHostId,
) -> Result<HostSignOut, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).ok();
        rt.git_identities.disconnect_plan(git.as_deref(), &host_id)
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
