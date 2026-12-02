//! Git profiles: who the user commits and pushes as.
//!
//! - [`GitIdentities`]: what is known of profiles, hosts and repositories; who commits in a
//!   repository; what git acts as there ([`ProcessIdentities`]); what a chat's and a terminal's
//!   programs get ([`ToolEnv`]).
//! - [`assign`]: a profile in a repository's own settings, written on the user's click and taken
//!   out again.
//! - [`import`]: the user's own git identity as the first profile.
//! - [`profiles`], [`repos`]: the commands of the Git profiles page and of the commit button.
//! - [`hosts`], [`signin`], [`keys`]: a profile's hosts and their sign-ins (the Connect
//!   dialog's flows), its signing, and the SSH keys of this computer.
//! - [`browser`], [`keychain`]: Monolith's own sign-in in the browser to github.com, gitlab.com
//!   and bitbucket.org, whose tokens are kept in Monolith's own keychain entries.
//!
//! The database is the only store of profiles: without it there are none, and git's own answer
//! counts everywhere. No password and no token is kept in it, shown or logged here; the browser
//! sign-in's tokens are in the OS keychain only. Nothing here is reachable from a bridge endpoint
//! or an agent: a repository gets a profile on a click alone.

pub mod assign;
pub mod browser;
#[cfg(test)]
mod host_tests;
pub mod hosts;
mod import;
pub(crate) mod keychain;
pub mod keys;
pub mod profiles;
pub mod repos;
pub mod signin;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use monolith_adapter_claude::adapter::ClaudeAdapter;
use monolith_core::git_profile::{TOOL_ENV_UNSET, host_name};
use monolith_core::{
    AssignmentSource, AssignmentState, GitHost, GitHostId, GitProfile, GitProfileId, HostState, IdentityDrift,
    IdentitySource, Paths, RemoteProtocol, RepoIdentity, RepoRemote, SignInNeed, ToolEnv, ToolEnvChange, Written,
};
use monolith_git::identity::{Run, branch_of, push_host};
use monolith_git::remote_url::{self, RemoteUrl};
use monolith_git::settings_file::sweep_drafts;
use monolith_git::{
    ActAs, Checkout, Config, FailureCode, Git, IdentityRefusal, ProcessIdentities, ProcessIdentity, ProcessUse,
    RemoteHost, RepoRoots, Tools, discover,
};
use monolith_store::{GitRepoRow, StoreError, path_key};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_specta::Event as _;

use crate::git::state::Held;
use crate::git::views::RepoId;
use crate::git::{GitState, GitView, lock};
use crate::runtime::Runtime;
use crate::store::StoreHandle;

/// Set once the user's own git identity became a profile: it never does again.
const IMPORTED: &str = "git.profiles.imported";
/// The profile chosen last, for new repositories and clones.
const LAST: &str = "git.profiles.last";
/// How long the programs beside git are taken to be where they were.
const TOOLS_KEPT: Duration = Duration::from_secs(60);

/// Sent (event name `git-profiles-changed`) after a change: what to read again.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct GitProfilesChanged {
    /// Profiles, their hosts, or what is pending.
    pub profiles: bool,
    /// The repositories that commit as somebody else now.
    pub repos: Vec<RepoId>,
}

/// The repositories a change is about.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Touched {
    /// Any may be: their e-mail is a profile's or is none any more.
    All,
    /// Those with these keys, with their worktrees.
    Keys(Vec<String>),
}

impl Touched {
    pub fn none() -> Touched {
        Touched::Keys(Vec::new())
    }
}

/// A change, as it is found out.
struct Change {
    profiles: bool,
    repos: Touched,
}

type Sink = Box<dyn Fn(Change) + Send + Sync>;

/// Profiles, their hosts, and who commits and pushes in which repository.
pub struct GitIdentities {
    paths: Paths,
    store: Arc<StoreHandle>,
    held: Arc<Held>,
    /// Debug builds: a folder of stand-ins for the programs beside git.
    stand_ins: Option<PathBuf>,
    tools: Mutex<Option<(Instant, Arc<Tools>)>>,
    ssh_names: Mutex<HashMap<String, Option<String>>>,
    /// The sign-ins that were missing last, by repository.
    needs: Mutex<HashMap<String, SignInNeed>>,
    importing: AtomicBool,
    import_began: AtomicBool,
    sink: RwLock<Option<Sink>>,
    /// The client of the hosts' interfaces, once made.
    client: Mutex<Option<Arc<monolith_hosts::Client>>>,
    /// A development run's stand-in hosts.
    fake_host: Mutex<Option<hosts::FakeHost>>,
    /// The sign-ins of this run.
    flows: signin::Flows,
    /// The main window, which Git Credential Manager's windows belong to.
    window: Mutex<Option<isize>>,
    /// Monolith's own prompt for SSH's questions, when it is installed.
    prompt: Mutex<Option<PathBuf>>,
    /// Where the browser sign-in's tokens are kept.
    keychain: Arc<dyn keychain::Keychain>,
    /// What the browser sign-ins of this run share.
    browser: browser::Browser,
    /// Git, once it was found: a renewal in the background hands it the new token.
    git: Mutex<Option<Arc<Git>>>,
}

/// The app's git and who it acts as; the adapter's chats get what their folder's profile changes.
pub fn with_git(paths: &Paths, store: &Arc<StoreHandle>, adapter: &ClaudeAdapter) -> (GitState, Arc<GitIdentities>) {
    let git = GitState::default();
    let identities = Arc::new(GitIdentities::new(paths, Arc::clone(store), git.held()));
    identities.hold_self();
    git.set_identities(Arc::clone(&identities) as Arc<dyn ProcessIdentities>);
    adapter.set_tool_env(Arc::clone(&identities) as Arc<dyn ToolEnv>);
    (git, identities)
}

/// What a click changed for the programs of chats (`GH_CONFIG_DIR`, `GLAB_CONFIG_DIR`): idle
/// chats follow at once, a working one after its turn.
pub(crate) fn follow_chats(rt: &Arc<Runtime>, by: monolith_adapter_claude::structured::UserAction) {
    let chats = rt.sessions.all();
    // A chat that is starting lets this wait.
    tauri::async_runtime::spawn(async move {
        for live in chats {
            live.chat.follow_tool_env(&by).await;
        }
    });
}

/// From now on changes reach the window.
pub fn tell(app: &AppHandle, rt: &Arc<Runtime>, view: &Arc<GitView>) {
    if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
        let handle = crate::ipc::folders::window_handle(&window);
        *lock(&rt.git_identities.window) = Some(handle).filter(|h| *h != 0);
    }
    let (app, weak, view) = (app.clone(), Arc::downgrade(rt), Arc::downgrade(view));
    rt.git_identities.on_change(Box::new(move |change| {
        let (Some(rt), Some(view)) = (weak.upgrade(), view.upgrade()) else { return };
        let repos = view.identity_changed(&rt, &change.repos);
        if let Err(e) = (GitProfilesChanged { profiles: change.profiles, repos }).emit(&app) {
            tracing::warn!(error = %e, "a change of the Git profiles could not be sent");
        }
    }));
}

/// Debug builds started through scripts/clean-env.mjs with `MONOLITH_DEV_GIT_TOOLS`.
fn stand_ins() -> Option<PathBuf> {
    if cfg!(test) || !cfg!(debug_assertions) {
        return None;
    }
    std::env::var_os("MONOLITH_DEV_GIT_TOOLS").map(PathBuf::from).filter(|p| p.is_absolute() && p.is_dir())
}

/// Who commits and pushes in a repository, with what is kept of it.
pub(crate) struct Who {
    pub source: IdentitySource,
    pub act: Option<ActAs>,
    pub row: Option<GitRepoRow>,
}

impl Who {
    /// The repository has the profile; git's own settings do not merely name it.
    fn assigned(&self) -> bool {
        matches!(self.source, IdentitySource::Assigned | IdentitySource::Inherited)
    }
}

/// What Monolith has in a repository's settings.
fn written_in(row: Option<&GitRepoRow>, c: &Checkout) -> Written {
    let of = |r: &GitRepoRow| c.config.written_now(&c.roots, &r.data.written, r.data.next.as_ref()).clone();
    row.map(of).unwrap_or_default()
}

/// Name and e-mail git itself would commit with: the user's block first, then the settings.
pub(crate) fn own_author(git: &Git, config: &Config) -> (String, String) {
    let value = |variable: &str, keys: &[&str]| -> String {
        git.variable(variable)
            .or_else(|| keys.iter().find_map(|k| config.get(k).filter(|v| !v.is_empty())))
            .unwrap_or_default()
            .to_string()
    };
    let name = value("GIT_AUTHOR_NAME", &["author.name", "user.name"]);
    let mut email = value("GIT_AUTHOR_EMAIL", &["author.email", "user.email"]);
    if email.is_empty() {
        email = git.variable("EMAIL").unwrap_or_default().to_string();
    }
    (name, email)
}

/// The first profile an e-mail address is of.
pub(super) fn match_email<'a>(acts: &'a [ActAs], email: &str) -> Option<&'a ActAs> {
    let same = |a: &str| a.eq_ignore_ascii_case(email);
    acts.iter().find(|a| {
        same(&a.profile.author_email)
            || a.hosts
                .iter()
                .any(|h| h.commit_email.as_deref().is_some_and(same) || h.no_reply().iter().any(|n| same(n)))
    })
}

/// Where a push goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PushPlan {
    pub remote: String,
    /// Without a user and a password.
    pub address: String,
    pub host: Option<String>,
    /// Where a fetch comes from.
    pub fetch_host: Option<String>,
    /// A rule of the repository's own settings moved it.
    pub rewritten: bool,
    /// The profile signs in there.
    pub connected: bool,
}

impl PushPlan {
    /// Why the push must not start.
    pub fn refusal(&self) -> Option<IdentityRefusal> {
        let host = self.host.clone().unwrap_or_default();
        (!self.connected).then_some(IdentityRefusal::HostNotConnected { host })
    }

    /// It goes somewhere else than fetches come from.
    pub fn differs(&self) -> bool {
        self.host != self.fetch_host
    }
}

impl GitIdentities {
    pub fn new(paths: &Paths, store: Arc<StoreHandle>, held: Arc<Held>) -> GitIdentities {
        sweep_drafts(&paths.git());
        GitIdentities {
            paths: paths.clone(),
            store,
            held,
            stand_ins: stand_ins(),
            tools: Mutex::default(),
            ssh_names: Mutex::default(),
            needs: Mutex::default(),
            importing: AtomicBool::new(false),
            import_began: AtomicBool::new(false),
            sink: RwLock::new(None),
            client: Mutex::default(),
            fake_host: Mutex::default(),
            flows: signin::Flows::default(),
            window: Mutex::default(),
            prompt: Mutex::default(),
            keychain: keychain::for_this_build(),
            browser: browser::Browser::default(),
            git: Mutex::default(),
        }
    }

    fn on_change(&self, sink: Sink) {
        *self.sink.write().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(sink);
    }

    /// Something changed; whoever shows it reads it again.
    pub(crate) fn changed(&self, profiles: bool, repos: Touched) {
        if let Some(sink) = self.sink.read().unwrap_or_else(std::sync::PoisonError::into_inner).as_ref() {
            sink(Change { profiles, repos });
        }
    }

    /// With stand-ins for the programs beside git, the user's own settings are kept out too:
    /// git's global settings, and the home folder git's SSH tools see (`~/.ssh`).
    pub fn prepare_env(&self, env: &mut Vec<(String, String)>) {
        if self.stand_ins.is_none() {
            return;
        }
        env.retain(|(k, _)| {
            !["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_SYSTEM", "HOME"]
                .iter()
                .any(|n| n.eq_ignore_ascii_case(k))
        });
        let home = self.paths.root.join("dev-home");
        if let Err(e) = std::fs::create_dir_all(&home) {
            tracing::warn!(error = %e, "the home folder of a development run cannot be made");
        }
        env.push(("HOME".into(), home.to_string_lossy().into_owned()));
        let own = self.paths.root.join("dev-gitconfig");
        env.push(("GIT_CONFIG_GLOBAL".into(), own.to_string_lossy().into_owned()));
        env.push(("GIT_CONFIG_NOSYSTEM".into(), "1".into()));
        let store = self.paths.root.join("dev-git-tools.json");
        env.push(("FAKE_GIT_TOOLS_STORE".into(), store.to_string_lossy().into_owned()));
    }

    /// The programs beside git.
    pub(crate) fn tools(&self, git: &Git) -> Arc<Tools> {
        let mut kept = lock(&self.tools);
        if let Some((at, tools)) = kept.as_ref()
            && at.elapsed() < TOOLS_KEPT
        {
            return Arc::clone(tools);
        }
        let mut found = Tools::find(git, self.stand_ins.as_deref());
        found.prompt = lock(&self.prompt).clone();
        let tools = Arc::new(found);
        *kept = Some((Instant::now(), Arc::clone(&tools)));
        tools
    }

    /// Where SSH asks what an operation the user started needs: Monolith's own prompt, or none.
    pub fn set_prompt(&self, program: Option<PathBuf>) {
        *lock(&self.prompt) = program;
        *lock(&self.tools) = None;
    }

    /// Git Credential Manager may be asked something. A debug build never asks the real one.
    fn may_ask_manager(&self) -> bool {
        !cfg!(debug_assertions) || self.stand_ins.is_some()
    }

    /// A sign-in of `host` would ask the real Git Credential Manager although it may not be
    /// asked: through it, or as the helper git hands a token to (the user's own chain or the
    /// profile's own one).
    pub(crate) fn reaches_real_manager(&self, user: &Config, act: &ActAs, host: &GitHost, tools: &Tools) -> bool {
        if self.may_ask_manager() {
            return false;
        }
        match host.method {
            monolith_core::SignInMethod::CredentialManager => true,
            monolith_core::SignInMethod::Token | monolith_core::SignInMethod::Browser => {
                let mut act = act.clone();
                act.hosts.retain(|h| h.id != host.id);
                act.hosts.push(host.clone());
                let identity = monolith_git::credential::chain(user, &act, host, tools, false);
                identity.config.iter().any(|(key, value)| {
                    let helper = key.starts_with("credential.") && key.ends_with(".helper");
                    helper && monolith_git::tools::is_credential_manager(value, tools)
                })
            }
            _ => false,
        }
    }

    /// The profiles with their hosts, in the order the user sees them.
    pub(crate) fn acts(&self) -> Result<Vec<ActAs>, StoreError> {
        let db = self.store.database()?;
        let mut hosts: HashMap<GitProfileId, Vec<GitHost>> = HashMap::new();
        for host in db.git_hosts()? {
            hosts.entry(host.profile_id.clone()).or_default().push(host);
        }
        let act = |profile: GitProfile| ActAs {
            hosts: hosts.remove(&profile.id).unwrap_or_default(),
            dir: self.paths.git_profile_dir(&profile.id),
            namespace: monolith_git::keys::namespace(&profile.id, cfg!(debug_assertions)),
            profile,
        };
        Ok(db.git_profiles()?.into_iter().map(act).collect())
    }

    /// [`GitIdentities::acts`]; none when they cannot be read.
    fn known(&self) -> Vec<ActAs> {
        self.acts().unwrap_or_else(|e| {
            if self.store.database().is_ok() {
                tracing::warn!(error = %e, "the Git profiles cannot be read");
            }
            Vec::new()
        })
    }

    fn row(&self, key: &str) -> Option<GitRepoRow> {
        self.store.database().ok()?.git_repo(key).unwrap_or_else(|e| {
            tracing::warn!(error = %e, "the profile of a repository cannot be read");
            None
        })
    }

    /// What an SSH name without a dot stands for, for profiles that sign in over SSH.
    pub(crate) fn resolve<'a>(&'a self, git: &'a Git, acts: &'a [ActAs]) -> impl Fn(&str) -> Option<String> + 'a {
        let needed = acts.iter().flat_map(|a| &a.hosts).any(|h| h.ssh.is_some());
        move |name| {
            if !needed {
                return None;
            }
            let known = lock(&self.ssh_names).get(name).cloned();
            known.unwrap_or_else(|| {
                let ssh = self.tools(git).ssh.clone();
                let host = ssh.and_then(|ssh| git.ssh_host_of(&ssh, &self.paths.git(), name));
                lock(&self.ssh_names).insert(name.to_string(), host.clone());
                host
            })
        }
    }

    /// What Monolith has in a checkout's settings itself.
    pub(crate) fn written(&self, c: &Checkout) -> Written {
        self.written_at(&c.roots, &c.config)
    }

    /// The same of the repository at `roots` whose settings are `config`: also a git folder a
    /// superproject keeps for a submodule that is not checked out.
    pub(crate) fn written_at(&self, roots: &RepoRoots, config: &Config) -> Written {
        let row = self.row(&path_key(&roots.common_dir));
        row.map(|r| config.written_now(roots, &r.data.written, r.data.next.as_ref()).clone()).unwrap_or_default()
    }

    /// Who commits and pushes in a checkout.
    pub(crate) fn who(&self, git: &Git, c: &Checkout) -> Who {
        let acts = self.known();
        let row = self.row(&path_key(&c.roots.common_dir));
        if let Some(r) = row.as_ref().filter(|r| r.state.assigned())
            && let Some(act) = acts.iter().find(|a| r.profile_id.as_ref() == Some(&a.profile.id))
        {
            let source = match r.data.source {
                AssignmentSource::Superproject(_) => IdentitySource::Inherited,
                _ => IdentitySource::Assigned,
            };
            return Who { source, act: Some(act.clone()), row };
        }
        let (_, email) = own_author(git, &c.config);
        // The user chose git's own settings: whose e-mail it is does not count.
        let chosen = row.as_ref().is_some_and(|r| r.state == AssignmentState::Own);
        match match_email(&acts, &email).filter(|_| !chosen) {
            Some(act) => Who { source: IdentitySource::Matched, act: Some(act.clone()), row },
            None if email.is_empty() => Who { source: IdentitySource::None, act: None, row },
            None => Who { source: IdentitySource::Own, act: None, row },
        }
    }

    /// Who commits and pushes in a checkout on `branch`, as it is shown. Starts no process but
    /// for an SSH name without a dot.
    pub fn identity(&self, git: &Git, c: &Checkout, branch: Option<&str>) -> RepoIdentity {
        let who = self.who(git, c);
        let hosts: &[GitHost] = who.act.as_ref().map(|a| a.hosts.as_slice()).unwrap_or_default();
        let acts: Vec<ActAs> = who.act.iter().cloned().collect();
        let resolve = self.resolve(git, &acts);
        let remote = self.remote(&c.config, branch, hosts, &resolve);
        let (mut name, mut email) = own_author(git, &c.config);
        let mut signing = c.config.bool("commit.gpgsign").unwrap_or(false);
        let (mut drift, mut detail) = (None, None);
        if let Some(act) = who.act.as_ref().filter(|_| who.assigned()) {
            name.clone_from(&act.profile.author_name);
            email = act.email(push_host(&c.config, branch, &resolve).as_ref());
            signing = act.profile.signing.on;
            (drift, detail) = drifted(who.row.as_ref(), c);
        }
        RepoIdentity {
            profile_id: who.act.as_ref().map(|a| a.profile.id.clone()),
            source: who.source,
            name,
            email,
            signing,
            drift,
            drift_detail: detail,
            remote,
            sign_in: lock(&self.needs).get(&path_key(&c.roots.common_dir)).cloned(),
        }
    }

    /// The remote a branch pushes to.
    fn remote(
        &self,
        config: &Config,
        branch: Option<&str>,
        hosts: &[GitHost],
        resolve: &dyn Fn(&str) -> Option<String>,
    ) -> Option<RepoRemote> {
        let name = remote_url::push_remote(config, branch)?;
        let remote = remote_url::remotes(config).into_iter().find(|r| r.name == name)?;
        let (fetch, push) = (RemoteUrl::parse(&remote.fetch.url), RemoteUrl::parse(&remote.push.url));
        let host = RemoteHost::of(&push, resolve);
        Some(RepoRemote {
            name,
            protocol: fetch.protocol,
            push_host: push.host.clone().filter(|_| push.host != fetch.host),
            host: fetch.host,
            rewritten: remote.fetch.by_repository || remote.push.by_repository,
            host_id: host.and_then(|h| h.find(hosts).map(|h| h.id.clone())),
        })
    }

    /// The hosts of the repository's profile that remotes' addresses are on.
    pub fn hosts_of(&self, git: &Git, c: &Checkout, urls: &[RemoteUrl]) -> Vec<Option<GitHostId>> {
        let acts: Vec<ActAs> = self.who(git, c).act.into_iter().collect();
        let resolve = self.resolve(git, &acts);
        let hosts = acts.first().map(|a| a.hosts.as_slice()).unwrap_or_default();
        let of = |url: &RemoteUrl| RemoteHost::of(url, &resolve)?.find(hosts).map(|h| h.id.clone());
        urls.iter().map(of).collect()
    }

    /// Remembers a listed repository whose e-mail is a profile's, so that a change of the profile
    /// reaches it; and forgets one whose e-mail is none any more. One with a profile or with git's
    /// own settings by the user's choice stays as it is.
    pub fn note_seen(&self, c: &Checkout, identity: &RepoIdentity) {
        let key = path_key(&c.roots.common_dir);
        let row = self.row(&key);
        if row.as_ref().is_some_and(|r| r.state != AssignmentState::Seen) {
            return;
        }
        let matched = identity.profile_id.clone().filter(|_| identity.source == IdentitySource::Matched);
        if row.as_ref().and_then(|r| r.profile_id.clone()) == matched {
            return;
        }
        let Ok(db) = self.store.database() else { return };
        let noted = match matched {
            Some(profile) => db.upsert_git_repo(&GitRepoRow {
                state: AssignmentState::Seen,
                ..assign::new_row(&c.roots, profile, AssignmentSource::Commit)
            }),
            None => db.delete_git_repo(&key),
        };
        if let Err(e) = noted {
            tracing::warn!(error = %e, "a repository of a Git profile cannot be noted");
        }
    }

    /// A project went: the repositories only seen in its folder are nobody's any more. What was
    /// written into repositories stays there, and stays known, as does the user's choice of git's
    /// own settings.
    pub fn forget_seen(&self, folder: &Path) {
        let Ok(db) = self.store.database() else { return };
        let others = self.store.list_projects().unwrap_or_default();
        let only_there = |r: &GitRepoRow| {
            r.state == AssignmentState::Seen
                && monolith_git::path_within(&r.data.top_level, folder)
                && !others.iter().any(|p| monolith_git::path_within(&r.data.top_level, &p.path))
        };
        for row in db.git_repo_rows().unwrap_or_default().iter().filter(|r| only_there(r)) {
            if let Err(e) = db.delete_git_repo(&row.key) {
                tracing::warn!(error = %e, "a repository of a Git profile cannot be forgotten");
            }
        }
    }

    /// Where a push of the branch goes, after every rule that moves it. `None`: there is no
    /// remote.
    #[cfg(test)]
    pub fn push_plan(&self, git: &Git, c: &Checkout, branch: Option<&str>) -> Option<PushPlan> {
        let name = remote_url::push_remote(&c.config, branch)?;
        self.push_plan_to(git, c, &name)
    }

    /// [`GitIdentities::push_plan`] of a push to the remote `name`, which the user chose.
    pub fn push_plan_to(&self, git: &Git, c: &Checkout, name: &str) -> Option<PushPlan> {
        let name = name.to_string();
        let remote = remote_url::remotes(&c.config).into_iter().find(|r| r.name == name)?;
        let (fetch, push) = (RemoteUrl::parse(&remote.fetch.url), RemoteUrl::parse(&remote.push.url));
        let who = self.who(git, c);
        let acts: Vec<ActAs> = who.act.into_iter().collect();
        let own = acts.first().filter(|a| a.own_mode());
        let reaches_a_host = matches!(push.protocol, RemoteProtocol::Https | RemoteProtocol::Ssh);
        let connected = match own {
            Some(act) if reaches_a_host => {
                RemoteHost::of(&push, &self.resolve(git, &acts)).is_some_and(|host| host.sign_in(&act.hosts).is_some())
            }
            _ => true,
        };
        Some(PushPlan {
            remote: name,
            address: push.shown(),
            host: push.host,
            fetch_host: fetch.host,
            rewritten: remote.push.by_repository || remote.fetch.by_repository,
            connected,
        })
    }

    /// A run could not sign in: the repository says so, and the host counts as signed out.
    pub fn note_failure(&self, git: &Git, c: &Checkout, branch: Option<&str>, code: FailureCode) {
        if !matches!(code, FailureCode::AuthNeeded | FailureCode::AuthDenied | FailureCode::SshDenied) {
            return;
        }
        let acts: Vec<ActAs> = self.who(git, c).act.into_iter().collect();
        let Some(remote) = push_host(&c.config, branch, &self.resolve(git, &acts)) else { return };
        let host = acts.first().and_then(|a| remote.find(&a.hosts));
        let need = match host {
            Some(h) => SignInNeed { host_name: h.name(), address: h.address.clone(), kind: h.kind },
            None => {
                // A host of no integration has nothing to sign in to.
                let Some(kind) = remote_url::kind_of_host(&remote.name) else { return };
                let port = remote.port.map(|p| format!(":{p}")).unwrap_or_default();
                SignInNeed { host_name: host_name(kind).to_string(), address: format!("{}{port}", remote.name), kind }
            }
        };
        lock(&self.needs).insert(path_key(&c.roots.common_dir), need);
        let host = host.map(|h| h.id.clone());
        self.set_host_state(host, HostState::SignedOut);
        self.changed(true, Touched::Keys(vec![path_key(&c.roots.common_dir)]));
    }

    /// Who a clone of `url` runs as, before there is a repository: `act`'s sign-in for the host of
    /// `url` (or git's own answer without one), over the user's own settings only.
    pub(crate) fn for_clone(
        &self,
        git: &Git,
        act: Option<&ActAs>,
        url: &str,
    ) -> Result<ProcessIdentity, crate::runtime::CommandError> {
        if let Some(act) = act {
            self.renew_browser(git, act, monolith_hosts::oauth::RENEW_BEFORE);
        }
        let user = self.user_config(git)?.with_remote("origin", url);
        let dir = self.paths.git();
        let roots = RepoRoots { top_level: dir.clone(), git_dir: dir.join(".git"), common_dir: dir.join(".git") };
        let acts: Vec<ActAs> = act.into_iter().cloned().collect();
        let resolve = self.resolve(git, &acts);
        let run = Run {
            git,
            roots: &roots,
            config: &user,
            written: &Written::default(),
            branch: None,
            tools: &self.tools(git),
            programs: &BTreeMap::new(),
            resolve: &resolve,
        };
        let mut identity = run.identity(act, ProcessUse::Network);
        identity.profile = act.map(|a| a.profile.id.clone());
        Ok(identity)
    }

    /// A run signed in.
    pub fn note_success(&self, git: &Git, c: &Checkout, branch: Option<&str>) {
        let key = path_key(&c.roots.common_dir);
        if lock(&self.needs).remove(&key).is_none() {
            return;
        }
        let acts: Vec<ActAs> = self.who(git, c).act.into_iter().collect();
        let remote = push_host(&c.config, branch, &self.resolve(git, &acts));
        let host = remote.and_then(|r| acts.first().and_then(|a| r.sign_in(&a.hosts)).map(|h| h.id.clone()));
        self.set_host_state(host, HostState::Connected);
        self.changed(true, Touched::Keys(vec![key]));
    }

    fn set_host_state(&self, id: Option<GitHostId>, state: HostState) {
        let (Some(id), Ok(db)) = (id, self.store.database()) else { return };
        if let Err(e) = db.update_git_host(&id, |host| host.state = state) {
            tracing::warn!(error = %e, "the state of a Git host cannot be kept");
        }
    }

    /// The programs of a repository the user accepted.
    fn programs(&self, key: &str) -> BTreeMap<String, String> {
        let folder = self.store.git_folder(key).ok().flatten();
        folder.and_then(|f| f.programs).unwrap_or_default()
    }

    /// The profile chosen last.
    fn last(&self) -> Option<GitProfileId> {
        let stored = self.store.setting_get(LAST).ok().flatten()?;
        stored.as_str().map(GitProfileId::new)
    }
}

/// How a repository's settings differ from the profile it has.
fn drifted(row: Option<&GitRepoRow>, c: &Checkout) -> (Option<IdentityDrift>, Option<String>) {
    let Some(row) = row else { return (None, None) };
    match row.state {
        AssignmentState::Seen | AssignmentState::Own => (None, None),
        AssignmentState::Pending => (Some(IdentityDrift::NotWritten), row.data.problem.clone()),
        AssignmentState::Writing => match &row.data.next {
            Some(next) if written_in(Some(row), c) == *next && c.config.holds(&c.roots, next) => (None, None),
            _ => (Some(IdentityDrift::NotWritten), None),
        },
        AssignmentState::Applied => match c.config.drift(&c.roots, &row.data.written) {
            Some(key) => (Some(IdentityDrift::Changed), Some(key)),
            None => (None, None),
        },
    }
}

impl ProcessIdentities for GitIdentities {
    fn process(&self, git: &Git, roots: &RepoRoots, use_: ProcessUse) -> Result<ProcessIdentity, IdentityRefusal> {
        let open = || git.checkout(&roots.top_level).map_err(|e| IdentityRefusal::Unreadable { detail: e.line() });
        let mut c = match open() {
            Ok(c) => c,
            // A write that needs nobody's name may run where git can say nothing of the folder:
            // git's record of a worktree whose folder went is pruned from the main checkout.
            Err(refusal) if use_ == ProcessUse::Write => {
                tracing::info!(code = refusal.code(), "a write runs as git's own");
                return Ok(ProcessIdentity::none());
            }
            Err(refusal) => return Err(refusal),
        };
        let mut who = self.who(git, &c);
        if who.source == IdentitySource::None && use_ == ProcessUse::Commit {
            return Err(IdentityRefusal::NoIdentity);
        }
        // The first step of a commit and of a network run is that the settings say who it is.
        // What cannot be written does not keep the run from being the profile's.
        let mut acts_as = who.assigned();
        if matches!(use_, ProcessUse::Commit | ProcessUse::Network)
            && let Some(act) = who.act.clone()
        {
            if acts_as {
                self.follow(git, &c, &act, who.row.as_ref());
            } else if act.own_mode() {
                self.adopt(git, &c, &act, AssignmentSource::Commit);
                acts_as = true;
            }
            c = open()?;
            who.row = self.row(&path_key(&c.roots.common_dir));
        }
        // A browser sign-in's token that ends soon is renewed before git reaches the host.
        if matches!(use_, ProcessUse::Network | ProcessUse::Background)
            && let Some(act) = who.act.as_ref().filter(|_| acts_as)
        {
            self.renew_browser(git, act, monolith_hosts::oauth::RENEW_BEFORE);
        }
        let acts: Vec<ActAs> = who.act.iter().cloned().collect();
        let resolve = self.resolve(git, &acts);
        let branch = branch_of(&c.roots);
        let run = Run {
            git,
            roots: &c.roots,
            config: &c.config,
            written: &written_in(who.row.as_ref(), &c),
            branch: branch.as_deref(),
            tools: &self.tools(git),
            programs: &self.programs(&path_key(&c.roots.common_dir)),
            resolve: &resolve,
        };
        let mut identity = run.identity(who.act.as_ref().filter(|_| acts_as), use_);
        identity.profile = who.act.map(|a| a.profile.id);
        Ok(identity)
    }
}

impl ToolEnv for GitIdentities {
    fn for_folder(&self, cwd: &Path) -> ToolEnvChange {
        let none = ToolEnvChange::default();
        let Some(common) = discover::nearest(cwd).and_then(discover::common_dir) else { return none };
        let mut keys = vec![path_key(&common)];
        // Git prints the real path of what it was pointed at.
        keys.extend(std::fs::canonicalize(&common).ok().map(|real| path_key(&real)));
        let row = keys.iter().find_map(|k| self.row(k)).filter(|r| r.state.assigned());
        let Some(id) = row.and_then(|r| r.profile_id) else { return none };
        let Some(act) = self.known().into_iter().find(|a| a.profile.id == id) else { return none };
        // Its git may push with a browser sign-in a while later.
        self.renew_for_tools(&act);
        ToolEnvChange {
            set: act
                .tool_folders()
                .into_iter()
                .map(|(name, folder)| (name.to_string(), folder.to_string_lossy().into_owned()))
                .collect(),
            unset: TOOL_ENV_UNSET.iter().map(|n| (*n).to_string()).collect(),
        }
    }
}

impl GitIdentities {
    /// The import of the user's own identity goes on.
    pub fn importing(&self) -> bool {
        self.importing.load(Ordering::SeqCst)
    }

    /// Git was found: it is kept for the browser sign-ins' renewals, and the first time the
    /// user's own identity becomes the first profile.
    pub fn git_found(self: &Arc<Self>, git: &Arc<Git>) {
        *lock(&self.git) = Some(Arc::clone(git));
        if self.import_began.swap(true, Ordering::SeqCst) || !self.import_due() {
            return;
        }
        self.importing.store(true, Ordering::SeqCst);
        let (me, git) = (Arc::clone(self), Arc::clone(git));
        let spawned = std::thread::Builder::new().name("git-import".into()).spawn(move || {
            if let Err(e) = me.import(&git) {
                tracing::warn!(error = %e, "the user's git identity could not become a profile");
            }
            me.importing.store(false, Ordering::SeqCst);
            me.changed(true, Touched::All);
        });
        if let Err(e) = spawned {
            tracing::warn!(error = %e, "the import of the user's git identity could not start");
            self.importing.store(false, Ordering::SeqCst);
        }
    }
}
