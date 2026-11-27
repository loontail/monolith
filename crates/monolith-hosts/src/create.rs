//! A new repository on a host, for Publish (docs/design/redesign/git.md 2.9, 6.13), and who may own
//! it there.
//!
//! | Host | Owners | Made by |
//! |---|---|---|
//! | GitHub | the account, `/user/orgs` | `POST /user/repos`, `/orgs/<o>/repos` |
//! | GitLab | the account, `/groups?min_access_level=30` | `POST /projects` (in a group: its namespace) |
//! | Gitea, Forgejo | the account, `/user/orgs` | `POST /user/repos`, `/orgs/<o>/repos` |
//! | Azure DevOps | `/_apis/projects` (no account of its own) | `POST /<project>/_apis/git/repositories` |
//!
//! Bitbucket's sign-ins may not make repositories. The addresses the host answers with are taken
//! only when they are on that host.

use monolith_core::{HostKind, RemoteProtocol};
use monolith_git::remote_url::check_address;
use serde_json::{Value, json};

use crate::client::{Answer, Auth, Client, HostError, https_authority};
use crate::pulls::{Request, segment};
use crate::user::api_base;

/// Owners listed at most.
const MOST_OWNERS: usize = 100;

/// Why no repository was made.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum CreateError {
    #[error("there is already a repository with this name")]
    NameTaken,
    #[error("this sign-in cannot create repositories")]
    CannotCreate,
    #[error("{0}")]
    Host(HostError),
}

impl CreateError {
    pub fn code(&self) -> &'static str {
        match self {
            CreateError::NameTaken => "repoExists",
            CreateError::CannotCreate => "cannotCreate",
            CreateError::Host(e) => e.code(),
        }
    }
}

impl From<HostError> for CreateError {
    fn from(e: HostError) -> CreateError {
        match e {
            HostError::Forbidden { .. } => CreateError::CannotCreate,
            e => CreateError::Host(e),
        }
    }
}

/// A repository that was made: where git reaches it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Created {
    pub https: String,
    pub ssh: Option<String>,
}

/// The host may make repositories.
pub fn can_create(kind: HostKind) -> bool {
    matches!(kind, HostKind::Github | HostKind::Gitlab | HostKind::Gitea | HostKind::AzureDevops)
}

/// What lists the owners besides the account: a path below the interface's base.
pub fn owners_request(kind: HostKind) -> Option<String> {
    match kind {
        HostKind::Github | HostKind::Gitea => Some(format!("user/orgs?per_page={MOST_OWNERS}&limit=50")),
        HostKind::Gitlab => Some(format!("groups?min_access_level=30&per_page={MOST_OWNERS}")),
        HostKind::AzureDevops => Some(format!("_apis/projects?$top={MOST_OWNERS}&api-version=7.1")),
        HostKind::Bitbucket | HostKind::Ssh | HostKind::Https => None,
    }
}

fn plain(text: &str) -> Option<String> {
    let text = text.trim();
    let ok = !text.is_empty() && text.len() <= 255 && !text.chars().any(|c| c.is_control() || c.is_whitespace());
    ok.then(|| text.to_string())
}

/// The owners in the answer to [`owners_request`], after the account itself (`login`; Azure
/// DevOps has none).
pub fn parse_owners(kind: HostKind, login: &str, answer: &Value) -> Vec<String> {
    let names: Vec<String> = match kind {
        HostKind::Github => answer
            .as_array()
            .map(|l| l.iter().filter_map(|o| plain(o.get("login")?.as_str()?)).collect())
            .unwrap_or_default(),
        HostKind::Gitea => answer
            .as_array()
            .map(|l| l.iter().filter_map(|o| plain(o.get("username").or_else(|| o.get("name"))?.as_str()?)).collect())
            .unwrap_or_default(),
        HostKind::Gitlab => answer
            .as_array()
            .map(|l| l.iter().filter_map(|g| plain(g.get("full_path")?.as_str()?)).collect())
            .unwrap_or_default(),
        HostKind::AzureDevops => answer
            .get("value")
            .and_then(Value::as_array)
            .map(|l| l.iter().filter_map(|p| plain(p.get("name")?.as_str()?)).collect())
            .unwrap_or_default(),
        HostKind::Bitbucket | HostKind::Ssh | HostKind::Https => Vec::new(),
    };
    let mut out: Vec<String> = Vec::new();
    if kind != HostKind::AzureDevops
        && let Some(me) = plain(login)
    {
        out.push(me);
    }
    for n in names {
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&n)) {
            out.push(n);
        }
    }
    out.truncate(MOST_OWNERS);
    out
}

/// Who may own a new repository on the host: the account first.
pub fn owners(
    client: &Client,
    kind: HostKind,
    address: &str,
    login: &str,
    auth: &Auth<'_>,
) -> Result<Vec<String>, HostError> {
    let base = api_base(kind, address).ok_or(HostError::Invalid)?;
    let path = owners_request(kind).ok_or(HostError::Invalid)?;
    let answer = client.get(&format!("{base}/{path}"), auth)?;
    Ok(parse_owners(kind, login, &answer.json()?))
}

/// A new repository's name: what the hosts take in common.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with(['.', '-'])
        && !name.ends_with(".git")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// The request that makes `name` for `owner`. GitLab's group is named by its namespace's number:
/// `namespace` is it, looked up first ([`namespace_request`]).
pub fn create_request(
    kind: HostKind,
    login: &str,
    owner: &str,
    name: &str,
    private: bool,
    namespace: Option<u64>,
) -> Option<Request> {
    let mine = owner.eq_ignore_ascii_case(login);
    let path = match kind {
        HostKind::Github | HostKind::Gitea if mine => "user/repos".to_string(),
        HostKind::Github | HostKind::Gitea => format!("orgs/{}/repos", segment(owner)),
        HostKind::Gitlab => "projects".to_string(),
        HostKind::AzureDevops => format!("{}/_apis/git/repositories?api-version=7.1", segment(owner)),
        HostKind::Bitbucket | HostKind::Ssh | HostKind::Https => return None,
    };
    let body = match kind {
        HostKind::Gitlab => {
            let mut body =
                json!({ "name": name, "path": name, "visibility": if private { "private" } else { "public" } });
            if let Some(id) = namespace.filter(|_| !mine) {
                body["namespace_id"] = json!(id);
            }
            body
        }
        HostKind::AzureDevops => json!({ "name": name }),
        _ => json!({ "name": name, "private": private }),
    };
    Some(Request { path, body: Some(body) })
}

/// GitLab: where a group's namespace number is read.
pub fn namespace_request(owner: &str) -> String {
    format!("namespaces/{}", segment(owner))
}

/// The host refused the name because it is taken.
pub fn name_taken(kind: HostKind, status: Option<u16>, said: &str) -> bool {
    let said = said.to_ascii_lowercase();
    match kind {
        HostKind::Github => said.contains("already exists"),
        HostKind::Gitlab => said.contains("has already been taken"),
        HostKind::Gitea => status == Some(409) || said.contains("already exists"),
        HostKind::AzureDevops => status == Some(409) || said.contains("tf400948") || said.contains("already exists"),
        HostKind::Bitbucket | HostKind::Ssh | HostKind::Https => false,
    }
}

/// The host of an https address, without its port.
fn host_of(url: &str) -> Option<String> {
    let authority = https_authority(url)?;
    Some(authority.split(':').next().unwrap_or(&authority).to_string())
}

/// The addresses of the new repository in the host's answer, when they are on that host.
pub fn parse_created(kind: HostKind, address: &str, answer: &Value) -> Result<Created, HostError> {
    let field = |key: &str| answer.get(key).and_then(Value::as_str).map(str::to_string);
    let (https, ssh) = match kind {
        HostKind::Github | HostKind::Gitea => (field("clone_url"), field("ssh_url")),
        HostKind::Gitlab => (field("http_url_to_repo"), field("ssh_url_to_repo")),
        HostKind::AzureDevops => (field("remoteUrl"), field("sshUrl")),
        HostKind::Bitbucket | HostKind::Ssh | HostKind::Https => return Err(HostError::Invalid),
    };
    let home = address.split('/').next().unwrap_or(address).split(':').next().unwrap_or_default().to_ascii_lowercase();
    // GitHub's interface lives on another name than its repositories.
    let on_host =
        |host: &str| host == home || host.ends_with(&format!(".{home}")) || home.ends_with(&format!(".{host}"));
    // A user in the address (Azure DevOps names the organization so) is not kept.
    let https = https
        .and_then(|u| check_address(&u).ok())
        .filter(|p| p.protocol == RemoteProtocol::Https && !p.insecure)
        .map(|p| p.shown())
        .filter(|u| host_of(u).is_some_and(|h| on_host(&h)))
        .ok_or(HostError::Answer)?;
    let ssh = ssh.filter(|u| {
        check_address(u).is_ok_and(|p| {
            p.protocol == RemoteProtocol::Ssh
                && p.host.as_deref().is_some_and(|h| on_host(h.split(':').next().unwrap_or(h)))
        })
    });
    Ok(Created { https, ssh })
}

fn post(client: &Client, base: &str, request: &Request, auth: &Auth<'_>) -> Result<Answer, HostError> {
    client.post(&format!("{base}/{}", request.path), auth, request.body.as_ref().unwrap_or(&Value::Null))
}

/// A repository to make.
#[derive(Clone, Copy, Debug)]
pub struct NewRepo<'a> {
    pub owner: &'a str,
    pub name: &'a str,
    pub private: bool,
}

/// Makes `new` on the host at `address`, as `auth` (signed in as `login`).
pub fn create(
    client: &Client,
    kind: HostKind,
    address: &str,
    login: &str,
    new: &NewRepo<'_>,
    auth: &Auth<'_>,
) -> Result<Created, CreateError> {
    let NewRepo { owner, name, private } = *new;
    if !can_create(kind) {
        return Err(CreateError::CannotCreate);
    }
    if !valid_name(name) {
        return Err(CreateError::Host(HostError::Invalid));
    }
    let base = api_base(kind, address).ok_or(HostError::Invalid)?;
    let namespace = if kind == HostKind::Gitlab && !owner.eq_ignore_ascii_case(login) {
        let found = client.get(&format!("{base}/{}", namespace_request(owner)), auth)?.json()?;
        Some(found.get("id").and_then(Value::as_u64).ok_or(HostError::Answer)?)
    } else {
        None
    };
    let request = create_request(kind, login, owner, name, private, namespace).ok_or(CreateError::CannotCreate)?;
    let answer = post(client, &base, &request, auth)?;
    if !(200..300).contains(&answer.status) {
        let said = String::from_utf8_lossy(&answer.body);
        if name_taken(kind, Some(answer.status), &said) {
            return Err(CreateError::NameTaken);
        }
        return Err(CreateError::Host(HostError::Status(answer.status)));
    }
    Ok(parse_created(kind, address, &answer.json()?)?)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn the_account_comes_first_and_every_owner_once() {
        let orgs = json!([{ "login": "acme" }, { "login": "Sreed" }, { "login": "bad name" }]);
        assert_eq!(parse_owners(HostKind::Github, "sreed", &orgs), ["sreed", "acme"]);
        let groups = json!([{ "full_path": "acme/web" }, { "id": 1 }]);
        assert_eq!(parse_owners(HostKind::Gitlab, "sam", &groups), ["sam", "acme/web"]);
        let projects = json!({ "value": [{ "name": "web" }, { "name": "infra" }] });
        assert_eq!(parse_owners(HostKind::AzureDevops, "sam@example.com", &projects), ["web", "infra"]);
        assert_eq!(parse_owners(HostKind::Gitea, "sam", &json!([{ "username": "org" }])), ["sam", "org"]);
        assert!(parse_owners(HostKind::Github, "", &json!({})).is_empty());
    }

    #[test]
    fn a_repository_is_made_where_its_owner_is() {
        let gh = create_request(HostKind::Github, "sreed", "sreed", "atlas", true, None).unwrap();
        assert_eq!((gh.path.as_str(), gh.body.unwrap()), ("user/repos", json!({ "name": "atlas", "private": true })));
        let org = create_request(HostKind::Gitea, "sam", "my org", "atlas", false, None).unwrap();
        assert_eq!(org.path, "orgs/my%20org/repos");
        let gl = create_request(HostKind::Gitlab, "sam", "acme/web", "atlas", true, Some(42)).unwrap();
        assert_eq!(gl.body.unwrap()["namespace_id"], json!(42));
        let az = create_request(HostKind::AzureDevops, "", "web", "atlas", true, None).unwrap();
        assert_eq!(az.path, "web/_apis/git/repositories?api-version=7.1");
        assert_eq!(create_request(HostKind::Bitbucket, "s", "s", "a", true, None), None);
        for bad in ["", ".x", "-x", "a b", "a/b", "x.git", &"x".repeat(101)] {
            assert!(!valid_name(bad), "{bad}");
        }
        assert!(valid_name("atlas-2.0_x"));
    }

    #[test]
    fn a_taken_name_is_told_apart() {
        assert!(name_taken(
            HostKind::Github,
            Some(422),
            r#"{"errors":[{"message":"name already exists on this account"}]}"#
        ));
        assert!(!name_taken(HostKind::Github, Some(422), r#"{"message":"Validation Failed"}"#));
        assert!(name_taken(HostKind::Gitlab, Some(400), r#"{"message":{"name":["has already been taken"]}}"#));
        assert!(name_taken(HostKind::Gitea, Some(409), ""));
        assert!(name_taken(
            HostKind::AzureDevops,
            Some(409),
            "TF400948: A Git repository with the name atlas already exists."
        ));
    }

    #[test]
    fn only_addresses_on_the_host_are_taken() {
        let answer =
            json!({ "clone_url": "https://github.com/sreed/atlas.git", "ssh_url": "git@github.com:sreed/atlas.git" });
        let made = parse_created(HostKind::Github, "github.com", &answer).unwrap();
        assert_eq!(
            made,
            Created {
                https: "https://github.com/sreed/atlas.git".into(),
                ssh: Some("git@github.com:sreed/atlas.git".into())
            }
        );
        let away = json!({ "clone_url": "https://evil.example/x.git", "ssh_url": "git@evil.example:x.git" });
        assert_eq!(parse_created(HostKind::Github, "github.com", &away), Err(HostError::Answer));
        let ssh_away = json!({ "clone_url": "https://github.com/s/a.git", "ssh_url": "git@evil.example:x.git" });
        assert_eq!(parse_created(HostKind::Github, "github.com", &ssh_away).unwrap().ssh, None);
        let az = json!({ "remoteUrl": "https://acme@dev.azure.com/acme/web/_git/atlas", "sshUrl": "git@ssh.dev.azure.com:v3/acme/web/atlas" });
        let made = parse_created(HostKind::AzureDevops, "dev.azure.com/acme", &az).unwrap();
        assert_eq!(made.https, "https://dev.azure.com/acme/web/_git/atlas");
        assert_eq!(made.ssh.as_deref(), Some("git@ssh.dev.azure.com:v3/acme/web/atlas"));
        let secret = json!({ "clone_url": "https://me:token@github.com/s/a.git" });
        assert_eq!(parse_created(HostKind::Github, "github.com", &secret), Err(HostError::Answer));
    }
}
