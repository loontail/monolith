//! A repository's open pull requests, and the hosts it can be published to.
//!
//! The list is of the remote the branch follows, else `origin`, else the only remote, and of a
//! second remote called `upstream` on a connected host. It is asked of a host only through the
//! sign-in the repository's Git profile has there ([`GitIdentities::api`]): without one there is
//! no request, and the list says "Sign in". What a host says stays in memory for this run, two
//! minutes before it is asked again unless the user asks.
//!
//! [`GitIdentities::api`]: crate::git_profiles::GitIdentities::api

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use monolith_core::git_profile::host_name;
use monolith_core::{GitHost, GitHostId, HostKind, Timestamp};
use monolith_git::remote_url::{self, RemoteUrl};
use monolith_git::{Checkout, Git};
use monolith_hosts::HostError;
use monolith_hosts::create;
use monolith_hosts::pulls::{self, Pull, PullState, Repo};
use monolith_store::path_key;
use tauri::State;

use super::registry::{GitView, Opened};
use super::views::{PrItem, PrItemState, PrLabel, PrList, PrState, PublishHost, PublishOptions};
use super::{blocking, lock};
use crate::git_profiles::hosts::HostApi;
use crate::runtime::{CommandError, Runtime};

/// A list is asked for again after this long.
const FRESH: Duration = Duration::from_secs(120);
/// The second remote listed.
const UPSTREAM: &str = "upstream";

/// What the hosts said of a repository's pull requests.
struct Listed {
    at: Instant,
    list: PrList,
    /// The kind of host of each listed remote.
    kinds: HashMap<String, HostKind>,
}

/// The lists of this run, by repository.
#[derive(Default)]
pub struct PrCache(Mutex<HashMap<String, Listed>>);

/// A listed pull request of a repository's `remote`, with the kind of its host: each repository
/// numbers its own.
pub fn cached(rt: &Runtime, checkout: &Checkout, remote: &str, number: u32) -> Option<(PrItem, HostKind)> {
    let lists = lock(&rt.git.prs().0);
    let listed = lists.get(&path_key(&checkout.roots.common_dir))?;
    let item = listed.list.items.iter().find(|i| i.remote == remote && i.number == number)?.clone();
    let kind = *listed.kinds.get(&item.remote)?;
    Some((item, kind))
}

/// The ref a host of `kind` keeps of a pull request's head in the repository itself; Bitbucket
/// and Azure DevOps keep none of a request from another repository.
pub fn head_of(kind: HostKind, number: u32) -> Option<String> {
    match kind {
        HostKind::Github | HostKind::Gitea => Some(format!("refs/pull/{number}/head")),
        HostKind::Gitlab => Some(format!("refs/merge-requests/{number}/head")),
        HostKind::Bitbucket | HostKind::AzureDevops | HostKind::Ssh | HostKind::Https => None,
    }
}

/// The local branch a pull request of another repository is checked out as: `pr/<n>` of
/// `origin`'s, `pr/<remote>/<n>` of another remote's, whose numbers are its own.
pub fn branch_for(remote: &str, number: u32) -> String {
    if remote == "origin" { format!("pr/{number}") } else { format!("pr/{remote}/{number}") }
}

fn state_of(state: PullState) -> PrItemState {
    match state {
        PullState::Review => PrItemState::Review,
        PullState::Approved => PrItemState::Approved,
        PullState::Changes => PrItemState::Changes,
        PullState::Failed => PrItemState::Failed,
        PullState::Draft => PrItemState::Draft,
        PullState::Conflict => PrItemState::Conflict,
    }
}

/// A pull request of `remote` (the list's second one: `second`) on a host of `kind`.
fn item(pull: Pull, remote: &str, second: bool, kind: HostKind) -> PrItem {
    PrItem {
        number: pull.number,
        title: pull.title,
        url: pull.url,
        author: pull.author,
        state: state_of(pull.state),
        branch: pull.branch,
        can_check_out: pull.same_repository || head_of(kind, pull.number).is_some(),
        same_repository: pull.same_repository,
        remote: remote.to_string(),
        second,
        updated: Timestamp(pull.updated),
    }
}

/// Why a host gave no list.
enum Missing {
    SignIn,
    Scope,
    Failed(String),
}

fn missing_of(e: &HostError) -> Missing {
    match e {
        HostError::Unauthorized => Missing::SignIn,
        HostError::Forbidden { scope: true } => Missing::Scope,
        e => Missing::Failed(e.to_string()),
    }
}

/// The open pull requests of `repo` through the profile's sign-in at `host`.
fn ask(rt: &Runtime, git: &Git, host: &GitHost, repo: &Repo) -> Result<Vec<Pull>, Missing> {
    let asked = rt.git_identities.api(git, &host.id, |api| match api {
        HostApi::Https { client, auth, .. } => {
            pulls::pulls(client, host.kind, &host.address, repo, &auth).map_err(|e| missing_of(&e))
        }
        HostApi::Cli { cli, host: at } => {
            let request = pulls::request(host.kind, &host.address, repo).ok_or(Missing::Scope)?;
            let body = match &request.body {
                Some(body) => {
                    let sent = serde_json::to_vec(body).map_err(|e| Missing::Failed(e.to_string()))?;
                    let (took, answer) = cli.post(&at, &request.path, &sent).map_err(|e| Missing::Failed(e.line()))?;
                    if !took {
                        return Err(Missing::SignIn);
                    }
                    answer
                }
                None => cli.api(&at, &request.path).map_err(|e| Missing::Failed(e.line()))?,
            };
            let json: serde_json::Value =
                serde_json::from_slice(&body).map_err(|_| Missing::Failed(HostError::Answer.to_string()))?;
            pulls::parse(host.kind, &host.address, repo, &json).map_err(|e| missing_of(&e))
        }
    });
    match asked {
        Ok(found) => found,
        Err(e) if e.code.as_deref() == Some("hostScope") => Err(Missing::Scope),
        Err(e) if e.code.as_deref() == Some("authNeeded") => Err(Missing::SignIn),
        Err(e) => Err(Missing::Failed(e.message)),
    }
}

/// A remote of the list: its name, address and the connected host it is on.
pub(super) struct Source {
    pub(super) name: String,
    pub(super) url: RemoteUrl,
    pub(super) host: Option<GitHostId>,
}

/// The remotes the list is of: the first is the one that says what it is (and whose host the
/// graph's pictures of authors come from).
pub(super) fn sources(rt: &Runtime, git: &Git, c: &Checkout) -> Vec<Source> {
    let remotes = remote_url::remotes(&c.config);
    let names: Vec<&str> = remotes.iter().map(|r| r.name.as_str()).collect();
    let branch = monolith_git::identity::branch_of(&c.roots);
    let followed = branch.and_then(|b| c.config.get(&format!("branch.{b}.remote")).map(str::to_string));
    let main = followed
        .filter(|f| names.contains(&f.as_str()))
        .or_else(|| names.contains(&"origin").then(|| "origin".to_string()))
        .or_else(|| (names.len() == 1).then(|| names[0].to_string()));
    let Some(main) = main else { return Vec::new() };
    let mut wanted = vec![main.clone()];
    if main != UPSTREAM && names.contains(&UPSTREAM) {
        wanted.push(UPSTREAM.to_string());
    }
    let urls: Vec<RemoteUrl> = wanted
        .iter()
        .filter_map(|w| remotes.iter().find(|r| r.name == *w).map(|r| RemoteUrl::parse(&r.fetch.url)))
        .collect();
    let hosts = rt.git_identities.hosts_of(git, c, &urls);
    wanted.into_iter().zip(urls).zip(hosts).map(|((name, url), host)| Source { name, url, host }).collect()
}

/// Reads the list from the hosts.
fn read(rt: &Runtime, git: &Git, c: &Checkout) -> (PrList, HashMap<String, HostKind>) {
    let mut kinds = HashMap::new();
    let mut list = PrList { state: PrState::None, label: PrLabel::PullRequests, host_id: None, items: Vec::new() };
    for (n, source) in sources(rt, git, c).into_iter().enumerate() {
        let host = source.host.as_ref().and_then(|id| rt.git_identities.host(id).ok());
        let kind = host.as_ref().map(|h| h.kind).or_else(|| source.url.kind());
        let Some(kind) = kind.filter(|k| !matches!(k, HostKind::Ssh | HostKind::Https)) else { continue };
        let address =
            host.as_ref().map(|h| h.address.clone()).unwrap_or_else(|| source.url.host.clone().unwrap_or_default());
        let name = host.as_ref().map_or_else(|| host_name(kind, &address), GitHost::name);
        let Some(repo) = pulls::repo_of(kind, &source.url.path) else { continue };
        if n == 0 {
            list.label = if kind == HostKind::Gitlab { PrLabel::MergeRequests } else { PrLabel::PullRequests };
        }
        // No request without the profile's sign-in there.
        let Some(host) = host else {
            if n == 0 {
                list.state = PrState::SignIn { host: name };
            }
            continue;
        };
        kinds.insert(source.name.clone(), kind);
        match ask(rt, git, &host, &repo) {
            Ok(found) => {
                list.items.extend(found.into_iter().map(|p| item(p, &source.name, n > 0, kind)));
                if n == 0 {
                    list.state = PrState::Ok;
                    list.host_id = Some(host.id.clone());
                }
            }
            Err(missing) if n == 0 => {
                list.host_id = Some(host.id.clone());
                list.state = match missing {
                    Missing::SignIn => PrState::SignIn { host: name },
                    Missing::Scope => PrState::Scope { host: name },
                    Missing::Failed(message) => PrState::Failed { message },
                };
            }
            // The second remote's list is a part only.
            Err(_) => tracing::info!(remote = %source.name, "the pull requests of a second remote were not read"),
        }
    }
    list.items.sort_by_key(|i| std::cmp::Reverse(i.updated.0));
    (list, kinds)
}

/// Tests: a pull request in the list as if a host had said it (another remote's comes second).
#[cfg(test)]
pub fn keep_for_tests(
    rt: &Runtime,
    checkout: &Checkout,
    number: u32,
    remote: &str,
    branch: &str,
    same_repository: bool,
    kind: HostKind,
) {
    let pull = Pull {
        number,
        title: format!("#{number}"),
        url: String::new(),
        author: String::new(),
        state: PullState::Review,
        branch: branch.to_string(),
        same_repository,
        updated: 0,
    };
    let key = path_key(&checkout.roots.common_dir);
    let mut lists = lock(&rt.git.prs().0);
    let listed = lists.entry(key).or_insert_with(|| Listed {
        at: Instant::now(),
        list: PrList { state: PrState::Ok, label: PrLabel::PullRequests, host_id: None, items: Vec::new() },
        kinds: HashMap::new(),
    });
    let second = listed.kinds.keys().any(|k| k != remote);
    listed.list.items.push(item(pull, remote, second, kind));
    listed.kinds.insert(remote.to_string(), kind);
}

/// The list of a checkout: kept, or read again when it is older than two minutes or `refresh`.
pub fn list(rt: &Runtime, o: &Opened, refresh: bool) -> PrList {
    let key = path_key(&o.checkout.roots.common_dir);
    if !refresh
        && let Some(kept) = lock(&rt.git.prs().0).get(&key)
        && kept.at.elapsed() < FRESH
    {
        return kept.list.clone();
    }
    let (list, kinds) = read(rt, &o.git, &o.checkout);
    lock(&rt.git.prs().0).insert(key, Listed { at: Instant::now(), list: list.clone(), kinds });
    list
}

/// The open pull requests. Without a connected host there are none to list.
#[tauri::command]
#[specta::specta]
pub async fn git_prs(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    refresh: bool,
) -> Result<PrList, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        Ok(list(&rt, &o, refresh))
    })
    .await
}

// ---- Publish ----

/// The hosts of the repository's profile that may make it, with who may own it there.
fn publish_hosts(rt: &Runtime, git: &Git, c: &Checkout) -> Vec<PublishHost> {
    let hosts = rt.git_identities.who(git, c).act.map(|a| a.hosts).unwrap_or_default();
    let usable = |h: &GitHost| {
        create::can_create(h.kind)
            && h.method != monolith_core::SignInMethod::SshKey
            && h.state == monolith_core::HostState::Connected
            && !matches!(h.api, monolith_core::ApiAccess::GitOnly | monolith_core::ApiAccess::None)
    };
    hosts
        .iter()
        .filter(|h| usable(h))
        .map(|h| {
            let login = h.username.clone().unwrap_or_default();
            let found = rt.git_identities.api(git, &h.id, |api| match api {
                HostApi::Https { client, auth, .. } => {
                    create::owners(client, h.kind, &h.address, &login, &auth).map_err(|e| e.to_string())
                }
                HostApi::Cli { cli, host } => {
                    let path = create::owners_request(h.kind).ok_or_else(|| "no owners".to_string())?;
                    let body = cli.api(&host, &path).map_err(|e| e.line())?;
                    let json = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
                    Ok(create::parse_owners(h.kind, &login, &json))
                }
            });
            let owners = match found {
                Ok(Ok(owners)) => owners,
                // The account itself can own it, whatever else is not known.
                _ => {
                    tracing::info!(host = %h.id, "who may own a new repository was not read");
                    create::parse_owners(h.kind, &login, &serde_json::Value::Null)
                }
            };
            PublishHost { host_id: h.id.clone(), name: h.name(), login, owners }
        })
        .filter(|h| !h.owners.is_empty())
        .collect()
}

/// Where the repository can be published, and its name there.
#[tauri::command]
#[specta::specta]
pub async fn git_publish_options(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<PublishOptions, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        Ok(options(&rt, &o))
    })
    .await
}

/// Where a checkout can be published, and the name a new repository of it gets: its folder's,
/// as the hosts take names.
pub fn options(rt: &Runtime, o: &Opened) -> PublishOptions {
    let name: String = crate::projects::folder_name(o.dir())
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') { c } else { '-' })
        .collect();
    let name = name.trim_matches(['.', '-']).to_string();
    PublishOptions { hosts: publish_hosts(rt, &o.git, &o.checkout), name }
}
