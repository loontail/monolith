//! Add a remote: the hosts of a repository's Git profile, the repositories each sign-in reaches
//! there, the repository its remote was forked from, and Check access of an address. Clone a
//! repository lists the same of a profile picked by its id, before there is a repository
//! (`git_profile_*`).
//!
//! The hosts are the profile's own rows; nothing is asked for them. A host's repositories are read
//! when the dialog asks for them (as it opens), through the sign-in the profile has there
//! ([`GitIdentities::api`]), and kept two minutes for this run, as the pull requests are. A search
//! on a host is asked as the user types. These are queries of a host's interface, not Git
//! operations. Check access is one (`git ls-remote`, with SSH's questions), so it runs only on the
//! user's click. Nothing here makes, adds or pushes anything: Create and add is an operation
//! ([`super::net`]).
//!
//! [`GitIdentities::api`]: crate::git_profiles::GitIdentities::api

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use monolith_core::{ApiAccess, GitHost, GitHostId, GitProfileId, HostState, SignInMethod, Timestamp};
use monolith_git::Git;
use monolith_git::keys::ActAs;
use monolith_git::remote_url::RemoteUrl;
use monolith_hosts::HostError;
use monolith_hosts::create;
use monolith_hosts::pulls;
use monolith_hosts::repos::{self, HostedRepo, Listed, Visibility};
use monolith_store::path_key;
use serde_json::Value;
use tauri::State;
use tauri::ipc::Channel;

use super::prompts::Sink;
use super::registry::{GitView, Opened};
use super::views::{
    AccessCheck, ForkParent, HostAccess, HostRepos, HostedRepoView, OpEvent, RemoteHostView, RemoteHosts,
    RepoVisibility,
};
use super::{blocking, invalid, lock};
use crate::git_profiles::hosts::HostApi;
use crate::runtime::{CommandError, Runtime};

/// A list is asked for again after this long.
const FRESH: Duration = Duration::from_secs(120);
/// The longest search text.
const MAX_SEARCH: usize = 100;

/// What the hosts said for Add a remote in this run: each host's list, each repository's parent.
#[derive(Default)]
pub struct HostedCache {
    lists: Mutex<HashMap<GitHostId, (Instant, HostRepos)>>,
    parents: Mutex<HashMap<String, (Instant, Option<ForkParent>)>>,
}

fn visibility(v: Visibility) -> RepoVisibility {
    match v {
        Visibility::Public => RepoVisibility::Public,
        Visibility::Private => RepoVisibility::Private,
        Visibility::Internal => RepoVisibility::Internal,
    }
}

fn view_of(r: HostedRepo) -> HostedRepoView {
    HostedRepoView {
        owner: r.owner,
        name: r.name,
        description: r.description,
        visibility: visibility(r.visibility),
        fork: r.fork,
        parent: r.parent,
        https: r.https,
        ssh: r.ssh,
        pushed: Timestamp(r.pushed),
        push: r.push,
    }
}

/// What can be done with a host here.
fn access_of(host: &GitHost) -> HostAccess {
    if host.method == SignInMethod::SshKey || host.api == ApiAccess::GitOnly {
        HostAccess::GitOnly
    } else if host.state == HostState::SignedOut {
        HostAccess::SignedOut
    } else {
        HostAccess::Ready
    }
}

/// The hosts of the repository's Git profile, as the dialog lists them; nothing is asked.
pub fn hosts(rt: &Runtime, o: &Opened) -> RemoteHosts {
    hosts_of(rt, rt.git_identities.who(&o.git, &o.checkout).act.as_ref())
}

/// A profile with its hosts, by its id, for what is made before there is a repository (Clone).
fn profile_act(rt: &Runtime, id: &GitProfileId) -> Result<ActAs, CommandError> {
    let found = rt.git_identities.acts()?.into_iter().find(|a| a.profile.id == *id);
    found.ok_or_else(|| CommandError::not_found(format!("no Git profile {id}")))
}

/// The hosts of `act`, as the dialogs list them; nothing is asked.
fn hosts_of(rt: &Runtime, act: Option<&ActAs>) -> RemoteHosts {
    let Some(act) = act else {
        return RemoteHosts { profile_id: None, profile: None, hosts: Vec::new() };
    };
    let keyed = |h: &GitHost| {
        act.hosts.iter().any(|k| k.method == SignInMethod::SshKey && k.address.eq_ignore_ascii_case(&h.address))
    };
    let hosts = act
        .hosts
        .iter()
        .map(|h| {
            let access = access_of(h);
            RemoteHostView {
                host_id: h.id.clone(),
                kind: h.kind,
                name: h.name(),
                address: h.address.clone(),
                login: h.username.clone().unwrap_or_default(),
                access,
                can_create: access == HostAccess::Ready,
                visibilities: create::visibilities(h.kind).iter().map(|v| visibility(*v)).collect(),
                ssh: keyed(h),
                picture: super::avatars::account(rt, None, h, None),
            }
        })
        .collect();
    RemoteHosts { profile_id: Some(act.profile.id.clone()), profile: Some(act.profile.label.clone()), hosts }
}

/// A host of the repository's Git profile; no other is asked.
fn host_in(rt: &Runtime, o: &Opened, id: &GitHostId) -> Result<GitHost, CommandError> {
    let act = rt.git_identities.who(&o.git, &o.checkout).act;
    let act = act.ok_or_else(|| CommandError::refused("noIdentity", "choose a Git profile first"))?;
    let host = act.hosts.into_iter().find(|h| h.id == *id);
    host.ok_or_else(|| invalid("not a host of the repository's Git profile"))
}

/// A host of the profile `profile` that can list what its sign-in reaches; no other is asked.
fn host_of(rt: &Runtime, profile: &GitProfileId, id: &GitHostId) -> Result<GitHost, CommandError> {
    let host = profile_act(rt, profile)?.hosts.into_iter().find(|h| h.id == *id);
    let host = host.ok_or_else(|| invalid("not a host of that Git profile"))?;
    match access_of(&host) {
        HostAccess::Ready => Ok(host),
        _ => Err(CommandError::refused("unauthorized", "the profile's sign-in there cannot list repositories")),
    }
}

/// A host's refusal as the dialog knows it.
fn host_error(e: &HostError) -> CommandError {
    CommandError::refused(e.code(), e.to_string())
}

/// Asks a host through the profile's sign-in there: over HTTPS, or through gh or glab. `f` gets
/// the way that takes a path below the interface's base and gives the answer's JSON.
fn ask_host<T>(
    rt: &Runtime,
    git: &Git,
    host: &GitHost,
    f: impl FnOnce(&mut dyn FnMut(&str) -> Result<Value, HostError>) -> Result<T, HostError>,
) -> Result<T, CommandError> {
    let asked = rt.git_identities.api(git, &host.id, |api| match api {
        HostApi::Https { client, auth } => {
            let mut ask = repos::over_https(client, host.kind, &host.address, &auth);
            f(&mut ask)
        }
        HostApi::Cli { cli, host: at } => {
            let mut ask = |path: &str| -> Result<Value, HostError> {
                let body = cli.api(&at, path).map_err(|e| {
                    tracing::info!(code = e.code(), "a host's command line did not answer");
                    HostError::Unreachable
                })?;
                serde_json::from_slice(&body).map_err(|_| HostError::Answer)
            };
            f(&mut ask)
        }
    })?;
    asked.map_err(|e| host_error(&e))
}

/// Who may own a new repository there, the account first; a host that does not say (Bitbucket)
/// names the owners of what it listed, else the account.
fn owners_of(rt: &Runtime, git: &Git, host: &GitHost, repos: &[HostedRepo]) -> Vec<String> {
    let login = host.username.clone().unwrap_or_default();
    if let Some(path) = create::owners_request(host.kind) {
        let found = ask_host(rt, git, host, |ask| ask(&path));
        return match found {
            Ok(json) => create::parse_owners(host.kind, &login, &json),
            Err(e) => {
                tracing::info!(host = %host.id, code = e.code.as_deref().unwrap_or(""), "who may own a repository was not read");
                create::parse_owners(host.kind, &login, &Value::Null)
            }
        };
    }
    let mut owners: Vec<String> = Vec::new();
    for r in repos {
        if !owners.iter().any(|o| o.eq_ignore_ascii_case(&r.owner)) {
            owners.push(r.owner.clone());
        }
    }
    if owners.is_empty() && !login.is_empty() {
        owners.push(login);
    }
    owners
}

/// The account's picture: as the sign-in found it, else as its list names its own repositories'
/// owner.
fn picture(rt: &Runtime, git: &Git, host: &GitHost, repos: &[HostedRepo]) -> Option<String> {
    let login = host.username.as_deref().unwrap_or_default();
    let seen = repos.iter().find(|r| r.owner.eq_ignore_ascii_case(login)).and_then(|r| r.owner_picture.as_deref());
    let client = rt.git_identities.client(git).ok();
    super::avatars::account(rt, client.as_deref(), host, seen)
}

fn found(rt: &Runtime, git: &Git, host: &GitHost, listed: Listed) -> HostRepos {
    let owners = owners_of(rt, git, host, &listed.repos);
    let picture = picture(rt, git, host, &listed.repos);
    HostRepos {
        host_id: host.id.clone(),
        owners,
        repos: listed.repos.into_iter().map(view_of).collect(),
        truncated: listed.truncated,
        picture,
    }
}

/// A host's repositories: kept, or read again when older than two minutes or `refresh`.
pub fn repos(rt: &Runtime, o: &Opened, id: &GitHostId, refresh: bool) -> Result<HostRepos, CommandError> {
    repos_on(rt, &o.git, &host_in(rt, o, id)?, refresh)
}

fn repos_on(rt: &Runtime, git: &Git, host: &GitHost, refresh: bool) -> Result<HostRepos, CommandError> {
    if !refresh
        && let Some((at, kept)) = lock(&rt.git.hosted().lists).get(&host.id)
        && at.elapsed() < FRESH
    {
        return Ok(kept.clone());
    }
    let listed = ask_host(rt, git, host, |ask| repos::list_with(host.kind, &host.address, ask))?;
    let answer = found(rt, git, host, listed);
    lock(&rt.git.hosted().lists).insert(host.id.clone(), (Instant::now(), answer.clone()));
    tracing::info!(host = %host.id, repos = answer.repos.len(), "a host's repositories were read");
    Ok(answer)
}

/// What the host finds for `text` among what the sign-in reaches.
pub fn search(rt: &Runtime, o: &Opened, id: &GitHostId, text: &str) -> Result<HostRepos, CommandError> {
    let text = search_text(text)?;
    search_on(rt, &o.git, &host_in(rt, o, id)?, text)
}

fn search_text(text: &str) -> Result<&str, CommandError> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > MAX_SEARCH || text.chars().any(char::is_control) {
        return Err(invalid("not a search"));
    }
    Ok(text)
}

fn search_on(rt: &Runtime, git: &Git, host: &GitHost, text: &str) -> Result<HostRepos, CommandError> {
    // GitHub searches the owners it knows of: those of the list, or the account.
    let owners: Vec<String> = match lock(&rt.git.hosted().lists).get(&host.id) {
        Some((_, kept)) => kept.owners.clone(),
        None => host.username.iter().cloned().collect(),
    };
    let listed = ask_host(rt, git, host, |ask| repos::search_with(host.kind, &host.address, &owners, text, ask))?;
    let mut answer = found(rt, git, host, listed);
    // The owners stay those of the whole list.
    answer.owners = owners;
    Ok(answer)
}

/// The repository the first remote was forked from, on a host of the profile: one request,
/// kept two minutes.
pub fn parent(rt: &Runtime, o: &Opened) -> Result<Option<ForkParent>, CommandError> {
    let key = path_key(&o.checkout.roots.common_dir);
    if let Some((at, kept)) = lock(&rt.git.hosted().parents).get(&key)
        && at.elapsed() < FRESH
    {
        return Ok(kept.clone());
    }
    let found = read_parent(rt, o);
    if let Ok(found) = &found {
        lock(&rt.git.hosted().parents).insert(key, (Instant::now(), found.clone()));
    }
    found
}

fn read_parent(rt: &Runtime, o: &Opened) -> Result<Option<ForkParent>, CommandError> {
    let Some(source) = super::prs::sources(rt, &o.git, &o.checkout).into_iter().next() else { return Ok(None) };
    let Some(id) = source.host.as_ref() else { return Ok(None) };
    let Ok(host) = host_in(rt, o, id) else { return Ok(None) };
    if access_of(&host) != HostAccess::Ready {
        return Ok(None);
    }
    let Some(repo) = pulls::repo_of(host.kind, &source.url.path) else { return Ok(None) };
    let found = ask_host(rt, &o.git, &host, |ask| repos::parent_with(host.kind, &host.address, &repo, ask))?;
    Ok(found.map(|p| ForkParent {
        host_id: host.id.clone(),
        remote: source.name.clone(),
        fork: repo.full(),
        repo: view_of(p),
    }))
}

/// The hosts of a repository's Git profile, for Add a remote; nothing is asked of them.
#[tauri::command]
#[specta::specta]
pub async fn git_remote_hosts(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<RemoteHosts, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        Ok(hosts(&rt, &o))
    })
    .await
}

/// The repositories a host of the repository's profile reaches: kept two minutes unless
/// `refresh`. Asked when Add a remote opens or the user refreshes it.
#[tauri::command]
#[specta::specta]
pub async fn git_remote_repos(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    host_id: GitHostId,
    refresh: bool,
) -> Result<HostRepos, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        repos(&rt, &o, &host_id, refresh)
    })
    .await
}

/// Searches a host of the repository's profile, as the user types in Add a remote.
#[tauri::command]
#[specta::specta]
pub async fn git_remote_search(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    host_id: GitHostId,
    text: String,
) -> Result<HostRepos, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        search(&rt, &o, &host_id, &text)
    })
    .await
}

/// The repository the repository's remote was forked from, when it is a fork on a host of its
/// profile. Asked when Add a remote opens.
#[tauri::command]
#[specta::specta]
pub async fn git_remote_parent(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<Option<ForkParent>, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        parent(&rt, &o)
    })
    .await
}

/// The hosts of a Git profile, for Clone a repository's list before there is a repository;
/// nothing is asked of them.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_hosts(
    rt: State<'_, Arc<Runtime>>,
    profile: GitProfileId,
) -> Result<RemoteHosts, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || Ok(hosts_of(&rt, Some(&profile_act(&rt, &profile)?)))).await
}

/// The repositories a host of the profile reaches: kept two minutes unless `refresh`, as Add a
/// remote's. Asked when Clone a repository shows the profile's list (its opening or a pick of the
/// profile) or the user refreshes it.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_repos(
    rt: State<'_, Arc<Runtime>>,
    profile: GitProfileId,
    host_id: GitHostId,
    refresh: bool,
) -> Result<HostRepos, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let host = host_of(&rt, &profile, &host_id)?;
        let git = rt.git.git(&rt)?;
        repos_on(&rt, &git, &host, refresh)
    })
    .await
}

/// Searches a host of the profile, as the user types in Clone a repository.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_search(
    rt: State<'_, Arc<Runtime>>,
    profile: GitProfileId,
    host_id: GitHostId,
    text: String,
) -> Result<HostRepos, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let text = search_text(&text)?;
        let host = host_of(&rt, &profile, &host_id)?;
        let git = rt.git.git(&rt)?;
        search_on(&rt, &git, &host, text)
    })
    .await
}

/// Check access of Add a remote: `git ls-remote` of an address as the repository's Git profile,
/// on the user's click, with Monolith's prompt for what SSH asks.
#[tauri::command]
#[specta::specta]
pub async fn git_check_access(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    address: String,
    on_event: Channel<OpEvent>,
) -> Result<AccessCheck, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    let events: Sink = Arc::new(move |event: OpEvent| drop(on_event.send(event)));
    blocking(move || {
        super::ops::address(&address)?;
        if RemoteUrl::parse(address.trim()).protocol == monolith_core::RemoteProtocol::Local {
            return Err(invalid("a folder is no address of a host"));
        }
        super::net::check_access(&rt, &view, &repo, address.trim(), &events)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::HostKind;

    fn host(kind: HostKind, method: SignInMethod, api: ApiAccess, state: HostState) -> GitHost {
        GitHost {
            id: GitHostId::new("h1"),
            profile_id: monolith_core::GitProfileId::new("p1"),
            kind,
            address: "github.com".into(),
            method,
            machine_sign_in: false,
            username: Some("sreed".into()),
            user_id: None,
            credential_user: None,
            commit_email: None,
            account_email: None,
            avatar: None,
            ssh: None,
            api,
            state,
            checked_at: None,
            position: 0,
        }
    }

    #[test]
    fn a_host_lists_only_with_a_sign_in_that_reads_its_interface() {
        use {ApiAccess as A, HostState as S, SignInMethod as M};
        let gh = |m, a, s| access_of(&host(HostKind::Github, m, a, s));
        assert_eq!(gh(M::CredentialManager, A::Full, S::Connected), HostAccess::Ready);
        assert_eq!(gh(M::GithubCli, A::Unknown, S::Unreachable), HostAccess::Ready);
        assert_eq!(gh(M::CredentialManager, A::Full, S::SignedOut), HostAccess::SignedOut);
        assert_eq!(gh(M::SshKey, A::GitOnly, S::Connected), HostAccess::GitOnly);
        assert_eq!(gh(M::Token, A::GitOnly, S::SignedOut), HostAccess::GitOnly);
    }

    #[test]
    fn a_listed_repository_keeps_what_the_host_said() {
        let r = HostedRepo {
            owner: "atlas-dev".into(),
            name: "atlas".into(),
            description: "Desktop cockpit".into(),
            visibility: Visibility::Internal,
            fork: false,
            parent: None,
            https: Some("https://github.com/atlas-dev/atlas.git".into()),
            ssh: None,
            pushed: 42,
            push: Some(true),
            owner_picture: Some("https://avatars.githubusercontent.com/u/1".into()),
        };
        let v = view_of(r);
        assert_eq!((v.visibility, v.pushed, v.push), (RepoVisibility::Internal, Timestamp(42), Some(true)));
        assert_eq!(v.https.as_deref(), Some("https://github.com/atlas-dev/atlas.git"));
    }
}
