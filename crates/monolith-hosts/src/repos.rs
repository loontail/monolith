//! The repositories a sign-in reaches, for Add a remote: every one of them a page at a time, a
//! search on the host for a list that was cut, and the repository a fork was made of.
//!
//! | Host | Listed | Searched | A fork's parent |
//! |---|---|---|---|
//! | GitHub | `GET /user/repos?affiliation=owner,collaborator,organization_member` | `GET /search/repositories?q=<text> in:name fork:true user:<owner>…` | `parent` of `GET /repos/<o>/<r>` |
//! | GitLab | `GET /projects?membership=true` | the same with `search=<text>` | `forked_from_project` of `GET /projects/<path>` |
//! | Gitea, Forgejo | `GET /user/repos` (the account's, its organizations', its collaborations) | `GET /repos/search?q=<text>&uid=<account>` | `parent` of `GET /repos/<o>/<r>` |
//! | Bitbucket Cloud | `GET /repositories?role=member` | the same with `q=name~"<text>"` | `parent` of `GET /repositories/<w>/<r>` |
//! | Bitbucket Data Center | `GET /repos` | `GET /repos?name=<text>` | `origin` of `GET /projects/<p>/repos/<r>` |
//! | Azure DevOps | `GET /_apis/git/repositories` (every project's, at once) | not asked: the list is whole | `parentRepository` of `GET /<project>/_apis/git/repositories/<r>` |
//!
//! At most [`MOST_PAGES`] pages are read; a list that goes on is `truncated`. Every name and
//! description is text, an address is kept only when it is on the host, and a picture only when
//! it is the host's own.

use monolith_core::git_profile::clean_name;
use monolith_core::{HostKind, RemoteProtocol};
use monolith_git::remote_url::check_address;
use serde_json::Value;

use crate::avatars::on_host;
use crate::client::{Auth, Client, HostError, https_authority};
use crate::pulls::{Repo, iso_ms, segment};
use crate::user::api_base;

/// Repositories a page holds (Gitea and Forgejo give 50 at most).
pub const PAGE: usize = 100;
/// Gitea's and Forgejo's page.
const GITEA_PAGE: usize = 50;
/// Pages read of one sign-in at most.
pub const MOST_PAGES: usize = 10;
/// The longest description kept, in characters.
const MAX_DESCRIPTION: usize = 300;
/// The longest search text sent.
const MAX_SEARCH: usize = 100;

/// Who may see a repository.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Visibility {
    Public,
    Private,
    /// Everybody signed in to the host (GitLab, GitHub Enterprise, Gitea).
    Internal,
}

impl Visibility {
    pub fn as_str(self) -> &'static str {
        match self {
            Visibility::Public => "public",
            Visibility::Private => "private",
            Visibility::Internal => "internal",
        }
    }

    fn parse(text: &str) -> Option<Visibility> {
        match text.to_ascii_lowercase().as_str() {
            "public" => Some(Visibility::Public),
            "private" => Some(Visibility::Private),
            "internal" => Some(Visibility::Internal),
            _ => None,
        }
    }
}

/// A repository on a host, as its interface lists it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostedRepo {
    /// The owner, group path, workspace, project key or (Azure DevOps) project.
    pub owner: String,
    pub name: String,
    pub description: String,
    pub visibility: Visibility,
    pub fork: bool,
    /// `owner/name` of the repository it is a fork of, when the host said.
    pub parent: Option<String>,
    pub https: Option<String>,
    pub ssh: Option<String>,
    /// When it changed last, milliseconds since 1970; 0 when the host does not say.
    pub pushed: i64,
    /// The sign-in may push to it; `None` where the host does not say.
    pub push: Option<bool>,
    /// The picture of its owner, on the host.
    pub owner_picture: Option<String>,
}

impl HostedRepo {
    /// `owner/name`.
    pub fn full(&self) -> String {
        format!("{}/{}", self.owner, self.name)
    }
}

/// What a sign-in's list holds.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Listed {
    pub repos: Vec<HostedRepo>,
    /// The host has more than were read.
    pub truncated: bool,
}

/// One page of a list, and whether it was the last.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Page {
    pub repos: Vec<HostedRepo>,
    pub last: bool,
}

fn bitbucket_cloud(address: &str) -> bool {
    address.split('/').next().is_some_and(|h| h.eq_ignore_ascii_case("bitbucket.org"))
}

/// The request for page `page` (from 1) of the repositories, below the interface's base. Its
/// characters are those gh and glab take in a path (a comma is encoded).
pub fn list_request(kind: HostKind, address: &str, page: usize) -> Option<String> {
    let page = page.max(1);
    match kind {
        HostKind::Github => Some(format!(
            "user/repos?affiliation=owner%2Ccollaborator%2Corganization_member&sort=pushed&per_page={PAGE}&page={page}"
        )),
        HostKind::Gitlab => {
            Some(format!("projects?membership=true&order_by=last_activity_at&sort=desc&per_page={PAGE}&page={page}"))
        }
        HostKind::Gitea => Some(format!("user/repos?limit={GITEA_PAGE}&page={page}")),
        HostKind::Bitbucket if bitbucket_cloud(address) => {
            Some(format!("repositories?role=member&sort=-updated_on&pagelen={PAGE}&page={page}"))
        }
        HostKind::Bitbucket => Some(format!("repos?limit={PAGE}&start={}", (page - 1) * PAGE)),
        // Azure DevOps lists every repository at once.
        HostKind::AzureDevops if page == 1 => Some("_apis/git/repositories?api-version=7.1".to_string()),
        HostKind::AzureDevops | HostKind::Ssh | HostKind::Https => None,
    }
}

/// The search text as it is sent: one line, without what would end a query.
fn search_text(text: &str) -> Option<String> {
    let text: String = text.chars().filter(|c| !c.is_control() && *c != '"').take(MAX_SEARCH).collect();
    let text = text.trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// The request that searches the host for `text` among what the sign-in reaches: of `owners`
/// (GitHub), of the account `user_id` (Gitea). `None` where the host is not searched.
pub fn search_request(
    kind: HostKind,
    address: &str,
    owners: &[String],
    user_id: Option<&str>,
    text: &str,
) -> Option<String> {
    let text = search_text(text)?;
    match kind {
        HostKind::Github => {
            let mut q = format!("{text} in:name fork:true");
            for owner in owners.iter().take(20) {
                q.push_str(&format!(" user:{owner}"));
            }
            Some(format!("search/repositories?q={}&per_page={PAGE}", segment(&q)))
        }
        HostKind::Gitlab => Some(format!(
            "projects?membership=true&search={}&order_by=last_activity_at&sort=desc&per_page={PAGE}",
            segment(&text)
        )),
        HostKind::Gitea => {
            let of = user_id.filter(|id| id.bytes().all(|b| b.is_ascii_digit()) && !id.is_empty());
            let uid = of.map(|id| format!("&uid={id}")).unwrap_or_default();
            Some(format!("repos/search?q={}&limit={GITEA_PAGE}{uid}", segment(&text)))
        }
        HostKind::Bitbucket if bitbucket_cloud(address) => Some(format!(
            "repositories?role=member&q={}&sort=-updated_on&pagelen={PAGE}",
            segment(&format!("name~\"{text}\""))
        )),
        HostKind::Bitbucket => Some(format!("repos?name={}&limit={PAGE}", segment(&text))),
        HostKind::AzureDevops | HostKind::Ssh | HostKind::Https => None,
    }
}

/// The request for one repository, whose answer names what it is a fork of.
pub fn repo_request(kind: HostKind, address: &str, repo: &Repo) -> Option<String> {
    let (owner, name) = (segment(&repo.owner), segment(&repo.name));
    match kind {
        HostKind::Github | HostKind::Gitea => Some(format!("repos/{owner}/{name}")),
        HostKind::Gitlab => Some(format!("projects/{}", segment(&repo.full()))),
        HostKind::Bitbucket if bitbucket_cloud(address) => Some(format!("repositories/{owner}/{name}")),
        HostKind::Bitbucket => Some(format!("projects/{owner}/repos/{name}")),
        HostKind::AzureDevops => Some(format!("{owner}/_apis/git/repositories/{name}?api-version=7.1")),
        HostKind::Ssh | HostKind::Https => None,
    }
}

fn text(v: &Value, pointer: &str) -> String {
    match v.pointer(pointer) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn flag(v: &Value, pointer: &str) -> Option<bool> {
    v.pointer(pointer).and_then(Value::as_bool)
}

/// A name as it may be shown and asked for: no control, bidi or path characters.
fn name(text: &str) -> Option<String> {
    let cleaned = clean_name(text);
    let plain = !cleaned.is_empty() && !cleaned.chars().any(|c| c.is_whitespace() || matches!(c, '?' | '#' | '\\'));
    plain.then_some(cleaned)
}

/// An owner's path: names between slashes (GitLab's groups nest).
fn owner(text: &str) -> Option<String> {
    let parts: Vec<String> = text.split('/').map(name).collect::<Option<_>>()?;
    let ok = !parts.is_empty() && parts.iter().all(|p| p != "." && p != "..");
    ok.then(|| parts.join("/"))
}

/// A description as one line of text: each word of it once spaced, without the characters that
/// would hide or turn what follows, [`MAX_DESCRIPTION`] characters at most.
fn description(v: &Value, pointer: &str) -> String {
    let said = text(v, pointer);
    let words = said.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty());
    let line = words.collect::<Vec<_>>().join(" ");
    let hidden = |c: char| matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}');
    line.chars().filter(|c| !hidden(*c)).take(MAX_DESCRIPTION).collect()
}

/// The address of a repository's home host, without a port: `github.com` of `github.com`,
/// `dev.azure.com` of `dev.azure.com/acme`.
fn home(address: &str) -> String {
    address.split('/').next().unwrap_or(address).split(':').next().unwrap_or_default().to_ascii_lowercase()
}

/// The host or a name above or below it: GitHub's interface lives on another name than its
/// repositories, Azure DevOps' SSH on `ssh.dev.azure.com`.
fn near(host: &str, home: &str) -> bool {
    host == home || host.ends_with(&format!(".{home}")) || home.ends_with(&format!(".{host}"))
}

/// The https and SSH addresses a host gave, each only when it is on that host; an https address
/// without the user in it (Azure DevOps and Bitbucket name one so).
pub fn addresses(address: &str, https: Option<String>, ssh: Option<String>) -> (Option<String>, Option<String>) {
    let home = home(address);
    let https = https
        .and_then(|u| check_address(&u).ok())
        .filter(|p| p.protocol == RemoteProtocol::Https && !p.insecure)
        .map(|p| p.shown())
        .filter(|u| https_authority(u).is_some_and(|a| near(a.split(':').next().unwrap_or(&a), &home)));
    let ssh = ssh.filter(|u| {
        check_address(u).is_ok_and(|p| {
            p.protocol == RemoteProtocol::Ssh
                && p.host
                    .as_deref()
                    .is_some_and(|h| near(&h.split(':').next().unwrap_or(h).to_ascii_lowercase(), &home))
        })
    });
    (https, ssh)
}

/// A picture of an owner, when it is the host's own.
fn picture(kind: HostKind, address: &str, url: &str) -> Option<String> {
    (!url.is_empty() && url.len() <= 2048 && on_host(url, kind, address)).then(|| url.to_string())
}

fn some(text: String) -> Option<String> {
    (!text.is_empty()).then_some(text)
}

fn github(v: &Value, address: &str) -> Option<HostedRepo> {
    let kind = HostKind::Github;
    let visibility = Visibility::parse(&text(v, "/visibility")).unwrap_or(if flag(v, "/private").unwrap_or(true) {
        Visibility::Private
    } else {
        Visibility::Public
    });
    let (https, ssh) = addresses(address, some(text(v, "/clone_url")), some(text(v, "/ssh_url")));
    let push = ["/permissions/push", "/permissions/maintain", "/permissions/admin"]
        .iter()
        .filter_map(|p| flag(v, p))
        .reduce(|a, b| a || b);
    let pushed = iso_ms(&text(v, "/pushed_at")).max(iso_ms(&text(v, "/updated_at")));
    Some(HostedRepo {
        owner: owner(&text(v, "/owner/login"))?,
        name: name(&text(v, "/name"))?,
        description: description(v, "/description"),
        visibility,
        fork: flag(v, "/fork").unwrap_or(false),
        parent: owner(&text(v, "/parent/full_name")),
        https,
        ssh,
        pushed,
        push,
        owner_picture: picture(kind, address, &text(v, "/owner/avatar_url")),
    })
}

fn gitlab(v: &Value, address: &str) -> Option<HostedRepo> {
    let kind = HostKind::Gitlab;
    let full = text(v, "/path_with_namespace");
    let (from_full, slug) = full.rsplit_once('/').unwrap_or_default();
    let namespace = some(text(v, "/namespace/full_path")).unwrap_or_else(|| from_full.to_string());
    let path = some(text(v, "/path")).unwrap_or_else(|| slug.to_string());
    let levels: Vec<i64> = ["/permissions/project_access/access_level", "/permissions/group_access/access_level"]
        .iter()
        .filter_map(|p| v.pointer(p).and_then(Value::as_i64))
        .collect();
    let push = v.get("permissions").filter(|p| p.is_object()).map(|_| levels.iter().any(|l| *l >= 30));
    let (https, ssh) = addresses(address, some(text(v, "/http_url_to_repo")), some(text(v, "/ssh_url_to_repo")));
    let parent = owner(&text(v, "/forked_from_project/path_with_namespace"));
    let picture_at = some(text(v, "/owner/avatar_url")).unwrap_or_else(|| text(v, "/namespace/avatar_url"));
    Some(HostedRepo {
        owner: owner(&namespace)?,
        name: name(&path)?,
        description: description(v, "/description"),
        visibility: Visibility::parse(&text(v, "/visibility")).unwrap_or(Visibility::Private),
        fork: parent.is_some(),
        parent,
        https,
        ssh,
        pushed: iso_ms(&text(v, "/last_activity_at")),
        push,
        owner_picture: picture(kind, address, &picture_at),
    })
}

fn gitea(v: &Value, address: &str) -> Option<HostedRepo> {
    let kind = HostKind::Gitea;
    let visibility = if flag(v, "/private").unwrap_or(false) {
        Visibility::Private
    } else if flag(v, "/internal").unwrap_or(false) {
        Visibility::Internal
    } else {
        Visibility::Public
    };
    let login = some(text(v, "/owner/login")).unwrap_or_else(|| text(v, "/owner/username"));
    let (https, ssh) = addresses(address, some(text(v, "/clone_url")), some(text(v, "/ssh_url")));
    let push = ["/permissions/push", "/permissions/admin"].iter().filter_map(|p| flag(v, p)).reduce(|a, b| a || b);
    Some(HostedRepo {
        owner: owner(&login)?,
        name: name(&text(v, "/name"))?,
        description: description(v, "/description"),
        visibility,
        fork: flag(v, "/fork").unwrap_or(false),
        parent: owner(&text(v, "/parent/full_name")),
        https,
        ssh,
        pushed: iso_ms(&text(v, "/updated_at")),
        push,
        owner_picture: picture(kind, address, &text(v, "/owner/avatar_url")),
    })
}

/// A clone address of Bitbucket's `links.clone` by its name.
fn clone_link(v: &Value, names: &[&str]) -> Option<String> {
    let links = v.pointer("/links/clone")?.as_array()?;
    links
        .iter()
        .find(|l| names.contains(&text(l, "/name").as_str()))
        .map(|l| text(l, "/href"))
        .filter(|h| !h.is_empty())
}

fn bitbucket(v: &Value, address: &str) -> Option<HostedRepo> {
    let kind = HostKind::Bitbucket;
    let full = text(v, "/full_name");
    let (workspace, slug) = full.split_once('/')?;
    let host = home(address);
    let https = clone_link(v, &["https"]).or_else(|| Some(format!("https://{host}/{full}.git")));
    let ssh = clone_link(v, &["ssh"]).or_else(|| Some(format!("git@{host}:{full}.git")));
    let (https, ssh) = addresses(address, https, ssh);
    let parent = owner(&text(v, "/parent/full_name"));
    Some(HostedRepo {
        owner: owner(workspace)?,
        name: name(slug)?,
        description: description(v, "/description"),
        visibility: if flag(v, "/is_private").unwrap_or(true) { Visibility::Private } else { Visibility::Public },
        fork: parent.is_some(),
        parent,
        https,
        ssh,
        pushed: iso_ms(&text(v, "/updated_on")),
        push: None,
        owner_picture: picture(kind, address, &text(v, "/owner/links/avatar/href")),
    })
}

fn bitbucket_server(v: &Value, address: &str) -> Option<HostedRepo> {
    let (https, ssh) = addresses(address, clone_link(v, &["http", "https"]), clone_link(v, &["ssh"]));
    let parent = v.get("origin").filter(|o| o.is_object()).and_then(|o| {
        let (project, slug) = (text(o, "/project/key"), text(o, "/slug"));
        owner(&format!("{project}/{slug}"))
    });
    Some(HostedRepo {
        owner: owner(&text(v, "/project/key"))?,
        name: name(&text(v, "/slug"))?,
        description: description(v, "/description"),
        visibility: if flag(v, "/public").unwrap_or(false) { Visibility::Public } else { Visibility::Private },
        fork: parent.is_some(),
        parent,
        https,
        ssh,
        pushed: 0,
        push: None,
        owner_picture: None,
    })
}

fn azure(v: &Value, address: &str) -> Option<HostedRepo> {
    let (https, ssh) = addresses(address, some(text(v, "/remoteUrl")), some(text(v, "/sshUrl")));
    let parent = v.get("parentRepository").filter(|p| p.is_object()).and_then(|p| {
        let (project, repo) = (text(p, "/project/name"), text(p, "/name"));
        owner(&format!("{project}/{repo}"))
    });
    Some(HostedRepo {
        owner: owner(&text(v, "/project/name"))?,
        name: name(&text(v, "/name"))?,
        description: String::new(),
        visibility: Visibility::parse(&text(v, "/project/visibility")).unwrap_or(Visibility::Private),
        fork: flag(v, "/isFork").unwrap_or(false) || parent.is_some(),
        parent,
        https,
        ssh,
        pushed: 0,
        push: None,
        owner_picture: None,
    })
}

/// One repository of a host's answer; `None` for what is no repository of the host.
pub fn parse_repo(kind: HostKind, address: &str, v: &Value) -> Option<HostedRepo> {
    match kind {
        HostKind::Github => github(v, address),
        HostKind::Gitlab => gitlab(v, address),
        HostKind::Gitea => gitea(v, address),
        HostKind::Bitbucket if bitbucket_cloud(address) => bitbucket(v, address),
        HostKind::Bitbucket => bitbucket_server(v, address),
        HostKind::AzureDevops => azure(v, address),
        HostKind::Ssh | HostKind::Https => None,
    }
}

/// The repositories of an answer: a list, or the list in it (`values`, `value`, `items`, `data`).
fn items(answer: &Value) -> Result<&Vec<Value>, HostError> {
    if let Some(list) = answer.as_array() {
        return Ok(list);
    }
    ["values", "value", "items", "data"]
        .iter()
        .find_map(|k| answer.get(*k).and_then(Value::as_array))
        .ok_or(HostError::Answer)
}

/// Reads one page of [`list_request`] or the answer of [`search_request`].
pub fn parse_page(kind: HostKind, address: &str, answer: &Value) -> Result<Page, HostError> {
    let list = items(answer)?;
    let repos: Vec<HostedRepo> = list.iter().filter_map(|v| parse_repo(kind, address, v)).collect();
    let last = match kind {
        HostKind::Bitbucket if bitbucket_cloud(address) => answer.get("next").is_none_or(Value::is_null),
        HostKind::Bitbucket => flag(answer, "/isLastPage").unwrap_or(true),
        HostKind::AzureDevops => true,
        HostKind::Gitea => list.len() < GITEA_PAGE,
        _ => list.len() < PAGE,
    };
    Ok(Page { repos, last })
}

/// What one repository's answer ([`repo_request`]) says it is a fork of.
pub fn parse_parent(kind: HostKind, address: &str, answer: &Value) -> Option<HostedRepo> {
    let parent = match kind {
        HostKind::Github | HostKind::Gitea => answer.get("parent"),
        HostKind::Gitlab => answer.get("forked_from_project"),
        HostKind::Bitbucket if bitbucket_cloud(address) => answer.get("parent"),
        HostKind::Bitbucket => answer.get("origin"),
        HostKind::AzureDevops => answer.get("parentRepository"),
        HostKind::Ssh | HostKind::Https => None,
    }?;
    parse_repo(kind, address, parent.as_object().map(|_| parent)?)
}

/// Each repository once, the one that changed last first.
fn tidy(mut repos: Vec<HostedRepo>) -> Vec<HostedRepo> {
    let mut seen = std::collections::HashSet::new();
    repos.retain(|r| seen.insert(r.full().to_ascii_lowercase()));
    repos.sort_by_key(|r| std::cmp::Reverse(r.pushed));
    repos
}

/// Every repository the sign-in reaches, [`MOST_PAGES`] pages at most, with `ask` as the way to
/// the host: it gets a request below the interface's base and gives the answer's JSON.
pub fn list_with(
    kind: HostKind,
    address: &str,
    ask: &mut dyn FnMut(&str) -> Result<Value, HostError>,
) -> Result<Listed, HostError> {
    let mut repos = Vec::new();
    for page in 1..=MOST_PAGES {
        let request = list_request(kind, address, page).ok_or(HostError::Invalid)?;
        let found = parse_page(kind, address, &ask(&request)?)?;
        repos.extend(found.repos);
        if found.last {
            return Ok(Listed { repos: tidy(repos), truncated: false });
        }
    }
    Ok(Listed { repos: tidy(repos), truncated: true })
}

/// What the host finds for `text` ([`search_request`]).
pub fn search_with(
    kind: HostKind,
    address: &str,
    owners: &[String],
    user_id: Option<&str>,
    text: &str,
    ask: &mut dyn FnMut(&str) -> Result<Value, HostError>,
) -> Result<Listed, HostError> {
    let request = search_request(kind, address, owners, user_id, text).ok_or(HostError::Invalid)?;
    let found = parse_page(kind, address, &ask(&request)?)?;
    Ok(Listed { repos: tidy(found.repos), truncated: !found.last })
}

/// The repository `repo` is a fork of, when it is one.
pub fn parent_with(
    kind: HostKind,
    address: &str,
    repo: &Repo,
    ask: &mut dyn FnMut(&str) -> Result<Value, HostError>,
) -> Result<Option<HostedRepo>, HostError> {
    let request = repo_request(kind, address, repo).ok_or(HostError::Invalid)?;
    Ok(parse_parent(kind, address, &ask(&request)?))
}

/// The way to a host over HTTPS for the `_with` functions.
pub fn over_https<'a>(
    client: &'a Client,
    kind: HostKind,
    address: &str,
    auth: &'a Auth<'a>,
) -> Result<impl FnMut(&str) -> Result<Value, HostError> + 'a, HostError> {
    let base = api_base(kind, address).ok_or(HostError::Invalid)?;
    Ok(move |path: &str| client.get(&format!("{base}/{path}"), auth)?.json())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use serde_json::json;

    use super::*;

    fn gh_repo(owner: &str, name: &str, pushed: &str) -> Value {
        json!({
            "name": name, "full_name": format!("{owner}/{name}"), "owner": { "login": owner,
            "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4" },
            "private": true, "visibility": "private", "fork": false, "description": "Desktop cockpit",
            "clone_url": format!("https://github.com/{owner}/{name}.git"),
            "ssh_url": format!("git@github.com:{owner}/{name}.git"),
            "pushed_at": pushed, "updated_at": "2026-01-01T00:00:00Z",
            "permissions": { "admin": false, "maintain": false, "push": true, "pull": true }
        })
    }

    #[test]
    fn every_kind_lists_a_page_at_a_time() {
        assert_eq!(
            list_request(HostKind::Github, "github.com", 2).unwrap(),
            "user/repos?affiliation=owner%2Ccollaborator%2Corganization_member&sort=pushed&per_page=100&page=2"
        );
        assert!(list_request(HostKind::Gitlab, "gitlab.com", 1).unwrap().starts_with("projects?membership=true&"));
        assert_eq!(list_request(HostKind::Gitea, "codeberg.org", 3).unwrap(), "user/repos?limit=50&page=3");
        assert!(list_request(HostKind::Bitbucket, "bitbucket.org", 1).unwrap().starts_with("repositories?role=member"));
        assert_eq!(list_request(HostKind::Bitbucket, "git.example.com", 3).unwrap(), "repos?limit=100&start=200");
        assert_eq!(
            list_request(HostKind::AzureDevops, "dev.azure.com/acme", 1).unwrap(),
            "_apis/git/repositories?api-version=7.1"
        );
        assert_eq!(list_request(HostKind::AzureDevops, "dev.azure.com/acme", 2), None);
        assert_eq!(list_request(HostKind::Ssh, "h", 1), None);
    }

    #[test]
    fn github_says_who_owns_it_who_may_push_and_where_it_is() {
        let page = json!([gh_repo("sreed", "atlas", "2026-11-25T10:20:30Z"), { "name": "no owner" }]);
        let found = parse_page(HostKind::Github, "github.com", &page).unwrap();
        assert!(found.last, "fewer than a page is the last");
        assert_eq!(found.repos.len(), 1);
        let r = &found.repos[0];
        assert_eq!((r.owner.as_str(), r.name.as_str(), r.full()), ("sreed", "atlas", "sreed/atlas".to_string()));
        assert_eq!(r.visibility, Visibility::Private);
        assert_eq!(r.https.as_deref(), Some("https://github.com/sreed/atlas.git"));
        assert_eq!(r.ssh.as_deref(), Some("git@github.com:sreed/atlas.git"));
        assert_eq!((r.push, r.pushed), (Some(true), 1_795_602_030_000));
        assert_eq!(r.owner_picture.as_deref(), Some("https://avatars.githubusercontent.com/u/1?v=4"));
        assert_eq!(r.description, "Desktop cockpit");
    }

    #[test]
    fn a_full_page_asks_for_the_next_and_ten_are_the_most() {
        let full: Vec<Value> = (0..PAGE).map(|i| gh_repo("sreed", &format!("r{i}"), "2026-11-25T10:20:30Z")).collect();
        let mut asked = Vec::new();
        let listed = list_with(HostKind::Github, "github.com", &mut |path| {
            asked.push(path.to_string());
            // Every page names the same repositories: each is kept once.
            Ok(Value::Array(full.clone()))
        })
        .unwrap();
        assert_eq!(asked.len(), MOST_PAGES);
        assert!(asked[9].ends_with("&page=10"));
        assert!(listed.truncated);
        assert_eq!(listed.repos.len(), PAGE);
        let mut pages = 0;
        let short = list_with(HostKind::Github, "github.com", &mut |_| {
            pages += 1;
            Ok(if pages == 1 { Value::Array(full.clone()) } else { json!([]) })
        })
        .unwrap();
        assert_eq!((pages, short.truncated), (2, false));
    }

    #[test]
    fn the_newest_comes_first() {
        let page = json!([
            gh_repo("sreed", "old", "2025-01-01T00:00:00Z"),
            gh_repo("atlas-dev", "new", "2026-11-01T00:00:00Z"),
        ]);
        let listed = list_with(HostKind::Github, "github.com", &mut |_| Ok(page.clone())).unwrap();
        assert_eq!(listed.repos.iter().map(HostedRepo::full).collect::<Vec<_>>(), ["atlas-dev/new", "sreed/old"]);
    }

    #[test]
    fn gitlab_names_the_group_path_and_the_fork() {
        let answer = json!([{
            "path": "atlas-runtime", "name": "Atlas Runtime", "path_with_namespace": "atlas-dev/platform/atlas-runtime",
            "namespace": { "full_path": "atlas-dev/platform", "avatar_url": null },
            "visibility": "internal", "description": "Runtime\u{1b}[31m",
            "http_url_to_repo": "https://gitlab.com/atlas-dev/platform/atlas-runtime.git",
            "ssh_url_to_repo": "git@gitlab.com:atlas-dev/platform/atlas-runtime.git",
            "last_activity_at": "2026-11-25T10:20:30.000Z",
            "forked_from_project": { "path_with_namespace": "upstream/atlas-runtime" },
            "permissions": { "project_access": { "access_level": 20 }, "group_access": { "access_level": 40 } }
        }]);
        let r = &parse_page(HostKind::Gitlab, "gitlab.com", &answer).unwrap().repos[0];
        assert_eq!((r.owner.as_str(), r.name.as_str()), ("atlas-dev/platform", "atlas-runtime"));
        assert_eq!(r.visibility, Visibility::Internal);
        assert_eq!((r.fork, r.parent.as_deref()), (true, Some("upstream/atlas-runtime")));
        assert_eq!(r.push, Some(true));
        assert!(!r.description.contains('\u{1b}'));
        let no_rights = json!([{ "path": "p", "path_with_namespace": "g/p", "namespace": { "full_path": "g" } }]);
        assert_eq!(parse_page(HostKind::Gitlab, "gitlab.com", &no_rights).unwrap().repos[0].push, None);
    }

    #[test]
    fn gitea_forgejo_bitbucket_and_azure_are_read_as_they_answer() {
        let gitea = json!([{ "name": "atlas", "owner": { "login": "sam", "avatar_url": "https://git.loontail.dev/avatars/1" },
            "private": false, "internal": true, "fork": true, "parent": { "full_name": "loontail/atlas" },
            "clone_url": "https://git.loontail.dev/sam/atlas.git", "ssh_url": "git@git.loontail.dev:sam/atlas.git",
            "updated_at": "2026-11-25T10:20:30Z", "permissions": { "push": false, "admin": false } }]);
        let r = &parse_page(HostKind::Gitea, "git.loontail.dev", &gitea).unwrap().repos[0];
        assert_eq!(
            (r.visibility, r.parent.as_deref(), r.push),
            (Visibility::Internal, Some("loontail/atlas"), Some(false))
        );
        assert!(r.owner_picture.is_some());

        let cloud = json!({ "values": [{ "full_name": "sreed/atlas-archive", "is_private": true,
            "links": { "clone": [
                { "name": "https", "href": "https://sreed@bitbucket.org/sreed/atlas-archive.git" },
                { "name": "ssh", "href": "git@bitbucket.org:sreed/atlas-archive.git" }] },
            "updated_on": "2026-03-01T00:00:00Z" }], "next": "https://api.bitbucket.org/2.0/repositories?page=2" });
        let page = parse_page(HostKind::Bitbucket, "bitbucket.org", &cloud).unwrap();
        assert!(!page.last, "a next page is named");
        assert_eq!(page.repos[0].https.as_deref(), Some("https://bitbucket.org/sreed/atlas-archive.git"));

        let server = json!({ "values": [{ "slug": "web", "project": { "key": "PROJ" }, "public": false,
            "links": { "clone": [{ "name": "http", "href": "https://git.example.com/scm/proj/web.git" },
                { "name": "ssh", "href": "ssh://git@git.example.com:7999/proj/web.git" }] } }], "isLastPage": true });
        let page = parse_page(HostKind::Bitbucket, "git.example.com", &server).unwrap();
        assert!(page.last);
        assert_eq!((page.repos[0].owner.as_str(), page.repos[0].name.as_str()), ("PROJ", "web"));
        assert_eq!(page.repos[0].ssh.as_deref(), Some("ssh://git@git.example.com:7999/proj/web.git"));

        let azure = json!({ "value": [{ "name": "billing", "project": { "name": "Billing", "visibility": "private" },
            "remoteUrl": "https://loontail@dev.azure.com/loontail/Billing/_git/billing",
            "sshUrl": "git@ssh.dev.azure.com:v3/loontail/Billing/billing", "isFork": false }], "count": 1 });
        let page = parse_page(HostKind::AzureDevops, "dev.azure.com/loontail", &azure).unwrap();
        let r = &page.repos[0];
        assert_eq!(
            (r.owner.as_str(), r.https.as_deref()),
            ("Billing", Some("https://dev.azure.com/loontail/Billing/_git/billing"))
        );
        assert_eq!(r.ssh.as_deref(), Some("git@ssh.dev.azure.com:v3/loontail/Billing/billing"));
        assert!(page.last);
    }

    #[test]
    fn addresses_and_pictures_off_the_host_are_dropped() {
        let mut evil = gh_repo("sreed", "atlas", "2026-11-25T10:20:30Z");
        evil["clone_url"] = json!("https://evil.example/sreed/atlas.git");
        evil["ssh_url"] = json!("git@evil.example:sreed/atlas.git");
        evil["owner"]["avatar_url"] = json!("https://secure.gravatar.com/avatar/x");
        let r = &parse_page(HostKind::Github, "github.com", &json!([evil])).unwrap().repos[0];
        assert_eq!((&r.https, &r.ssh, &r.owner_picture), (&None, &None, &None));
        let secret = addresses("github.com", Some("https://me:token@github.com/s/a.git".into()), None);
        assert_eq!(secret.0, None, "an address with a password is no address");
        assert!(parse_page(HostKind::Github, "github.com", &json!({ "message": "Bad credentials" })).is_err());
        let odd =
            json!([{ "name": "a b", "owner": { "login": "sreed" } }, { "name": "x", "owner": { "login": ".." } }]);
        assert!(parse_page(HostKind::Github, "github.com", &odd).unwrap().repos.is_empty());
    }

    #[test]
    fn a_search_names_its_text_encoded_and_its_owners() {
        let owners = ["sreed".to_string(), "atlas-dev".to_string()];
        let gh = search_request(HostKind::Github, "github.com", &owners, None, "atlas \"x\"").unwrap();
        assert_eq!(
            gh,
            "search/repositories?q=atlas%20x%20in%3Aname%20fork%3Atrue%20user%3Asreed%20user%3Aatlas-dev&per_page=100"
        );
        assert!(
            search_request(HostKind::Gitlab, "gitlab.com", &[], None, "at las").unwrap().contains("search=at%20las")
        );
        assert_eq!(
            search_request(HostKind::Gitea, "codeberg.org", &[], Some("42"), "atlas").unwrap(),
            "repos/search?q=atlas&limit=50&uid=42"
        );
        assert!(!search_request(HostKind::Gitea, "codeberg.org", &[], Some("4 2"), "atlas").unwrap().contains("uid"));
        assert!(
            search_request(HostKind::Bitbucket, "bitbucket.org", &[], None, "atlas")
                .unwrap()
                .contains("q=name~%22atlas%22")
        );
        assert_eq!(search_request(HostKind::AzureDevops, "dev.azure.com/a", &[], None, "atlas"), None);
        assert_eq!(search_request(HostKind::Github, "github.com", &[], None, "  \n"), None);
        let found = search_with(HostKind::Gitea, "codeberg.org", &[], None, "atlas", &mut |_| {
            Ok(json!({ "ok": true, "data": [{ "name": "atlas", "owner": { "login": "sam" } }] }))
        })
        .unwrap();
        assert_eq!(found.repos.len(), 1);
        let items = search_with(HostKind::Github, "github.com", &owners, None, "atlas", &mut |_| {
            Ok(json!({ "total_count": 1, "items": [gh_repo("atlas-dev", "atlas", "2026-11-25T10:20:30Z")] }))
        })
        .unwrap();
        assert_eq!(items.repos[0].full(), "atlas-dev/atlas");
    }

    #[test]
    fn a_fork_names_its_parent_with_the_parents_addresses() {
        let repo = Repo { owner: "sreed".into(), name: "atlas".into() };
        assert_eq!(repo_request(HostKind::Github, "github.com", &repo).unwrap(), "repos/sreed/atlas");
        assert_eq!(repo_request(HostKind::Gitlab, "gitlab.com", &repo).unwrap(), "projects/sreed%2Fatlas");
        let mut answer = gh_repo("sreed", "atlas", "2026-11-25T10:20:30Z");
        answer["fork"] = json!(true);
        answer["parent"] = gh_repo("atlas-dev", "atlas", "2026-11-25T05:20:30Z");
        let parent = parent_with(HostKind::Github, "github.com", &repo, &mut |_| Ok(answer.clone())).unwrap().unwrap();
        assert_eq!(parent.full(), "atlas-dev/atlas");
        assert_eq!(parent.ssh.as_deref(), Some("git@github.com:atlas-dev/atlas.git"));
        let none = parent_with(HostKind::Github, "github.com", &repo, &mut |_| {
            Ok(gh_repo("sreed", "atlas", "2026-11-25T10:20:30Z"))
        })
        .unwrap();
        assert_eq!(none, None);
        let gl = json!({ "path_with_namespace": "sam/atlas", "forked_from_project": {
            "path_with_namespace": "atlas-dev/atlas", "path": "atlas", "namespace": { "full_path": "atlas-dev" },
            "http_url_to_repo": "https://gitlab.com/atlas-dev/atlas.git", "ssh_url_to_repo": "git@gitlab.com:atlas-dev/atlas.git" } });
        let p = parse_parent(HostKind::Gitlab, "gitlab.com", &gl).unwrap();
        assert_eq!(
            (p.full(), p.https.as_deref()),
            ("atlas-dev/atlas".to_string(), Some("https://gitlab.com/atlas-dev/atlas.git"))
        );
        let bb = json!({ "full_name": "sreed/atlas", "parent": { "full_name": "loontail/atlas" } });
        let p = parse_parent(HostKind::Bitbucket, "bitbucket.org", &bb).unwrap();
        assert_eq!(p.ssh.as_deref(), Some("git@bitbucket.org:loontail/atlas.git"));
    }

    #[test]
    fn what_gh_and_glab_are_asked_is_a_path_they_take() {
        // The characters `Cli::api` lets through.
        let plain =
            |c: char| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.' | '?' | '=' | '&' | '%' | ':');
        let repo = Repo { owner: "group/sub".into(), name: "p".into() };
        let owners = ["sreed".to_string()];
        for (kind, address) in [(HostKind::Github, "github.com"), (HostKind::Gitlab, "gitlab.com")] {
            let paths = [
                list_request(kind, address, 3),
                search_request(kind, address, &owners, None, "at las"),
                repo_request(kind, address, &repo),
            ];
            for path in paths.into_iter().map(Option::unwrap) {
                assert!(path.chars().all(plain), "{path}");
            }
        }
    }
}
