//! The open pull requests of a repository (docs/design/redesign/git.md 6.13): 50 at most, the one
//! updated last first, with the one word of how each stands.
//!
//! | Host | Asked | How it stands |
//! |---|---|---|
//! | GitHub | `POST /graphql` (`/api/graphql` on a server of one's own) | draft; changes requested; conflicting; checks failed; approved; else review |
//! | GitLab | `GET /projects/<path>/merge_requests` | draft; `detailed_merge_status` requested_changes, conflict, ci_must_pass (failed), mergeable (approved) |
//! | Bitbucket | `GET /repositories/<w>/<r>/pullrequests` (Data Center: `/projects/<p>/repos/<r>/pull-requests`) | draft; a participant's changes requested, approved |
//! | Gitea, Forgejo | `GET /repos/<o>/<r>/pulls`, the reviews of the first 10 | draft; REQUEST_CHANGES; APPROVED |
//! | Azure DevOps | `GET /<project>/_apis/git/repositories/<r>/pullrequests` (by when they were made: it says nothing of a later change) | draft; a vote of -10 (changes), conflicts, 10 or 5 (approved) |
//!
//! Everything a host says is text: the caller shows it as such. Nothing here is asked without a
//! sign-in.

use monolith_core::HostKind;
use serde_json::{Value, json};

use crate::client::{Answer, Auth, Client, HostError};
use crate::user::api_base;

/// Pull requests asked for.
pub const MOST: usize = 50;
/// Gitea and Forgejo: the pull requests whose reviews are read.
const REVIEWED: usize = 10;
/// The longest title, author or branch kept, in characters.
const MAX_TEXT: usize = 400;

/// A repository as a host's interface names it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Repo {
    /// The owner, workspace, group path, project key or (Azure DevOps) project.
    pub owner: String,
    pub name: String,
}

impl Repo {
    /// `owner/name`.
    pub fn full(&self) -> String {
        format!("{}/{}", self.owner, self.name)
    }
}

/// The repository a remote's path names on a host of `kind`; `None` for a path of another shape.
pub fn repo_of(kind: HostKind, path: &str) -> Option<Repo> {
    let path = path.trim().trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    let plain = |p: &&str| !p.chars().any(|c| c.is_control() || c.is_whitespace() || matches!(c, '?' | '#' | '\\'));
    if parts.is_empty() || !parts.iter().all(plain) || parts.iter().any(|p| *p == "." || *p == "..") {
        return None;
    }
    let repo = |owner: &str, name: &str| Some(Repo { owner: owner.to_string(), name: name.to_string() });
    match kind {
        HostKind::Github | HostKind::Gitea => match parts.as_slice() {
            [owner, name] => repo(owner, name),
            _ => None,
        },
        HostKind::Gitlab => match parts.as_slice() {
            [owner @ .., name] if !owner.is_empty() => repo(&owner.join("/"), name),
            _ => None,
        },
        // Data Center: `scm/<project>/<repo>` over https, `<project>/<repo>` over SSH.
        HostKind::Bitbucket => match parts.as_slice() {
            ["scm", project, name] | [project, name] => repo(project, name),
            _ => None,
        },
        // `<org>/<project>/_git/<repo>`, `<project>/_git/<repo>` on `<org>.visualstudio.com`,
        // `v3/<org>/<project>/<repo>` over SSH.
        HostKind::AzureDevops => match parts.as_slice() {
            ["v3", _, project, name] => repo(project, name),
            [.., project, "_git", name] => repo(project, name),
            _ => None,
        },
        HostKind::Ssh | HostKind::Https => None,
    }
}

/// How a pull request stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullState {
    Review,
    Approved,
    Changes,
    Failed,
    Draft,
    Conflict,
}

/// An open pull request.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pull {
    pub number: u32,
    pub title: String,
    /// Its page.
    pub url: String,
    pub author: String,
    pub state: PullState,
    /// The branch it would merge.
    pub branch: String,
    /// That branch is in the same repository (not a fork).
    pub same_repository: bool,
    /// When it changed last, milliseconds since 1970.
    pub updated: i64,
}

/// What is asked of a host for them: a path below its interface's base, and the body of a POST.
#[derive(Clone, Debug, PartialEq)]
pub struct Request {
    pub path: String,
    pub body: Option<Value>,
}

/// One path segment, encoded.
pub fn segment(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(b).to_string(),
            b => format!("%{b:02X}"),
        })
        .collect()
}

const GITHUB_QUERY: &str = "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { \
    pullRequests(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { \
    number title url isDraft reviewDecision mergeable headRefName updatedAt isCrossRepository \
    author { login } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } } } }";

/// The request for the open pull requests of `repo` on a host of `kind`.
pub fn request(kind: HostKind, address: &str, repo: &Repo) -> Option<Request> {
    let (owner, name) = (segment(&repo.owner), segment(&repo.name));
    let get = |path: String| Some(Request { path, body: None });
    match kind {
        HostKind::Github => Some(Request {
            path: "graphql".into(),
            body: Some(json!({ "query": GITHUB_QUERY, "variables": { "owner": repo.owner, "name": repo.name } })),
        }),
        HostKind::Gitlab => get(format!(
            "projects/{}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page={MOST}",
            segment(&repo.full())
        )),
        HostKind::Bitbucket if is_bitbucket_cloud(address) => {
            get(format!("repositories/{owner}/{name}/pullrequests?state=OPEN&pagelen={MOST}&sort=-updated_on"))
        }
        HostKind::Bitbucket => {
            get(format!("projects/{owner}/repos/{name}/pull-requests?state=OPEN&limit={MOST}&order=NEWEST"))
        }
        HostKind::Gitea => get(format!("repos/{owner}/{name}/pulls?state=open&sort=recentupdate&limit={MOST}")),
        HostKind::AzureDevops => get(format!(
            "{owner}/_apis/git/repositories/{name}/pullrequests?searchCriteria.status=active&$top={MOST}&api-version=7.1"
        )),
        HostKind::Ssh | HostKind::Https => None,
    }
}

fn is_bitbucket_cloud(address: &str) -> bool {
    address.split('/').next().is_some_and(|h| h.eq_ignore_ascii_case("bitbucket.org"))
}

/// The address of a request: GitHub's GraphQL lies beside its REST base on a server of one's own.
pub fn url_of(kind: HostKind, address: &str, request: &Request) -> Option<String> {
    let base = api_base(kind, address)?;
    if kind == HostKind::Github && request.path == "graphql" {
        return Some(match base.strip_suffix("/v3") {
            Some(own) => format!("{own}/graphql"),
            None => format!("{base}/graphql"),
        });
    }
    Some(format!("{base}/{}", request.path))
}

fn text(v: &Value, pointer: &str) -> String {
    let s = match v.pointer(pointer) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    };
    s.chars().filter(|c| !c.is_control()).take(MAX_TEXT).collect()
}

fn number(v: &Value, pointer: &str) -> Option<u32> {
    v.pointer(pointer).and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).filter(|n| *n > 0)
}

fn flag(v: &Value, pointer: &str) -> bool {
    v.pointer(pointer).and_then(Value::as_bool).unwrap_or(false)
}

/// A page's address the host gave: https only.
fn page(v: &Value, pointer: &str) -> String {
    let url = text(v, pointer);
    if url.starts_with("https://") && !url.contains(char::is_whitespace) { url } else { String::new() }
}

/// Days since 1970 of a date of the proleptic Gregorian calendar.
fn days(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let m = (month + 9) % 12;
    let doy = (153 * m + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `2026-11-25T10:20:30.123Z` or with an offset, in milliseconds since 1970; 0 when it is none.
pub fn iso_ms(text: &str) -> i64 {
    let parse = || -> Option<i64> {
        let b = text.as_bytes();
        let n = |from: usize, len: usize| -> Option<i64> { text.get(from..from + len)?.parse().ok() };
        if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || !matches!(b[10], b'T' | b' ') {
            return None;
        }
        let (year, month, day, hour, min, sec) = (n(0, 4)?, n(5, 2)?, n(8, 2)?, n(11, 2)?, n(14, 2)?, n(17, 2)?);
        let mut at = 19;
        let mut ms = 0;
        if b.get(at) == Some(&b'.') {
            let digits = b[at + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
            let frac = &text[at + 1..at + 1 + digits];
            ms = format!("{frac:0<3}")[..3].parse().ok()?;
            at += 1 + digits;
        }
        let offset = match b.get(at) {
            None | Some(b'Z' | b'z') => 0,
            Some(sign @ (b'+' | b'-')) => {
                let (h, m) = (n(at + 1, 2)?, n(at + 4, 2).or_else(|| n(at + 3, 2))?);
                let minutes = h * 60 + m;
                if *sign == b'+' { minutes } else { -minutes }
            }
            _ => return None,
        };
        let secs = days(year, month, day) * 86_400 + hour * 3600 + min * 60 + sec - offset * 60;
        Some(secs * 1000 + ms)
    };
    parse().unwrap_or(0)
}

fn items<'a>(v: &'a Value, pointer: &str) -> Result<&'a Vec<Value>, HostError> {
    v.pointer(pointer).and_then(Value::as_array).ok_or(HostError::Answer)
}

fn github(v: &Value) -> Result<Vec<Pull>, HostError> {
    if v.pointer("/data/repository").is_some_and(Value::is_null) {
        return Err(HostError::NotFound);
    }
    let nodes = items(v, "/data/repository/pullRequests/nodes")?;
    Ok(nodes
        .iter()
        .filter_map(|n| {
            let checks = text(n, "/commits/nodes/0/commit/statusCheckRollup/state");
            let state = if flag(n, "/isDraft") {
                PullState::Draft
            } else if text(n, "/reviewDecision") == "CHANGES_REQUESTED" {
                PullState::Changes
            } else if text(n, "/mergeable") == "CONFLICTING" {
                PullState::Conflict
            } else if matches!(checks.as_str(), "FAILURE" | "ERROR") {
                PullState::Failed
            } else if text(n, "/reviewDecision") == "APPROVED" {
                PullState::Approved
            } else {
                PullState::Review
            };
            Some(Pull {
                number: number(n, "/number")?,
                title: text(n, "/title"),
                url: page(n, "/url"),
                author: text(n, "/author/login"),
                state,
                branch: text(n, "/headRefName"),
                same_repository: !flag(n, "/isCrossRepository"),
                updated: iso_ms(&text(n, "/updatedAt")),
            })
        })
        .collect())
}

fn gitlab(v: &Value) -> Result<Vec<Pull>, HostError> {
    let list = v.as_array().ok_or(HostError::Answer)?;
    Ok(list
        .iter()
        .filter_map(|m| {
            let status = text(m, "/detailed_merge_status");
            let state = if flag(m, "/draft") || flag(m, "/work_in_progress") {
                PullState::Draft
            } else if status == "requested_changes" {
                PullState::Changes
            } else if status == "conflict" || flag(m, "/has_conflicts") {
                PullState::Conflict
            } else if status == "ci_must_pass" {
                PullState::Failed
            } else if status == "mergeable" {
                PullState::Approved
            } else {
                PullState::Review
            };
            let same = m.get("source_project_id").is_some() && m.get("source_project_id") == m.get("target_project_id");
            Some(Pull {
                number: number(m, "/iid")?,
                title: text(m, "/title"),
                url: page(m, "/web_url"),
                author: text(m, "/author/username"),
                state,
                branch: text(m, "/source_branch"),
                same_repository: same,
                updated: iso_ms(&text(m, "/updated_at")),
            })
        })
        .collect())
}

fn bitbucket(v: &Value) -> Result<Vec<Pull>, HostError> {
    let list = items(v, "/values")?;
    Ok(list
        .iter()
        .filter_map(|p| {
            let said = |what: &str| {
                p.get("participants").and_then(Value::as_array).is_some_and(|all| {
                    all.iter().any(|x| text(x, "/state") == what || (what == "approved" && flag(x, "/approved")))
                })
            };
            let state = if flag(p, "/draft") {
                PullState::Draft
            } else if said("changes_requested") {
                PullState::Changes
            } else if said("approved") {
                PullState::Approved
            } else {
                PullState::Review
            };
            let from = text(p, "/source/repository/full_name");
            Some(Pull {
                number: number(p, "/id")?,
                title: text(p, "/title"),
                url: page(p, "/links/html/href"),
                author: {
                    let nick = text(p, "/author/nickname");
                    if nick.is_empty() { text(p, "/author/display_name") } else { nick }
                },
                state,
                branch: text(p, "/source/branch/name"),
                same_repository: !from.is_empty() && from == text(p, "/destination/repository/full_name"),
                updated: iso_ms(&text(p, "/updated_on")),
            })
        })
        .collect())
}

fn bitbucket_server(v: &Value) -> Result<Vec<Pull>, HostError> {
    let list = items(v, "/values")?;
    Ok(list
        .iter()
        .filter_map(|p| {
            let reviewed = |what: &str| {
                p.get("reviewers")
                    .and_then(Value::as_array)
                    .is_some_and(|all| all.iter().any(|r| text(r, "/status") == what))
            };
            let state = if flag(p, "/draft") {
                PullState::Draft
            } else if reviewed("NEEDS_WORK") {
                PullState::Changes
            } else if reviewed("APPROVED") {
                PullState::Approved
            } else {
                PullState::Review
            };
            let repo = |side: &str| {
                (text(p, &format!("/{side}/repository/project/key")), text(p, &format!("/{side}/repository/slug")))
            };
            Some(Pull {
                number: number(p, "/id")?,
                title: text(p, "/title"),
                url: page(p, "/links/self/0/href"),
                author: text(p, "/author/user/slug"),
                state,
                branch: text(p, "/fromRef/displayId"),
                same_repository: repo("fromRef") == repo("toRef"),
                updated: p.pointer("/updatedDate").and_then(Value::as_i64).unwrap_or(0),
            })
        })
        .collect())
}

fn gitea(v: &Value) -> Result<Vec<Pull>, HostError> {
    let list = v.as_array().ok_or(HostError::Answer)?;
    Ok(list
        .iter()
        .filter_map(|p| {
            let title = text(p, "/title");
            let draft = flag(p, "/draft") || ["WIP:", "[WIP]", "Draft:"].iter().any(|w| title.starts_with(w));
            let state = if draft {
                PullState::Draft
            } else if p.pointer("/mergeable").and_then(Value::as_bool) == Some(false) {
                PullState::Conflict
            } else {
                PullState::Review
            };
            let from = text(p, "/head/repo/full_name");
            Some(Pull {
                number: number(p, "/number")?,
                url: page(p, "/html_url"),
                author: text(p, "/user/login"),
                state,
                branch: text(p, "/head/ref"),
                same_repository: !from.is_empty() && from == text(p, "/base/repo/full_name"),
                updated: iso_ms(&text(p, "/updated_at")),
                title,
            })
        })
        .collect())
}

/// What the reviews of a Gitea pull request say of it.
fn reviewed(state: PullState, reviews: &Value) -> PullState {
    if !matches!(state, PullState::Review | PullState::Conflict) {
        return state;
    }
    let said = |what: &str| reviews.as_array().is_some_and(|all| all.iter().any(|r| text(r, "/state") == what));
    if said("REQUEST_CHANGES") {
        PullState::Changes
    } else if state == PullState::Conflict {
        state
    } else if said("APPROVED") {
        PullState::Approved
    } else {
        state
    }
}

fn azure(v: &Value, address: &str, repo: &Repo) -> Result<Vec<Pull>, HostError> {
    let list = items(v, "/value")?;
    // A connected host's address is always `dev.azure.com/<organization>`: the pages lie below
    // the base its interface has.
    let base = api_base(HostKind::AzureDevops, address);
    Ok(list
        .iter()
        .filter_map(|p| {
            let id = number(p, "/pullRequestId")?;
            let votes: Vec<i64> = p
                .get("reviewers")
                .and_then(Value::as_array)
                .map(|all| all.iter().filter_map(|r| r.get("vote").and_then(Value::as_i64)).collect())
                .unwrap_or_default();
            let state = if flag(p, "/isDraft") {
                PullState::Draft
            } else if votes.contains(&-10) {
                PullState::Changes
            } else if text(p, "/mergeStatus") == "conflicts" {
                PullState::Conflict
            } else if votes.iter().any(|v| *v == 10 || *v == 5) {
                PullState::Approved
            } else {
                PullState::Review
            };
            let branch = text(p, "/sourceRefName");
            let url = base.as_ref().map_or_else(String::new, |base| {
                format!("{base}/{}/_git/{}/pullrequest/{id}", segment(&repo.owner), segment(&repo.name))
            });
            Some(Pull {
                number: id,
                title: text(p, "/title"),
                url,
                author: text(p, "/createdBy/displayName"),
                state,
                branch: branch.strip_prefix("refs/heads/").unwrap_or(&branch).to_string(),
                same_repository: p.get("forkSource").is_none_or(Value::is_null),
                // Its answer says when a request was made, not when it changed last: these
                // stand in the order they were made.
                updated: iso_ms(&text(p, "/creationDate")),
            })
        })
        .collect())
}

/// Reads the answer to [`request`].
pub fn parse(kind: HostKind, address: &str, repo: &Repo, answer: &Value) -> Result<Vec<Pull>, HostError> {
    let mut pulls = match kind {
        HostKind::Github => github(answer)?,
        HostKind::Gitlab => gitlab(answer)?,
        HostKind::Bitbucket if is_bitbucket_cloud(address) => bitbucket(answer)?,
        HostKind::Bitbucket => bitbucket_server(answer)?,
        HostKind::Gitea => gitea(answer)?,
        HostKind::AzureDevops => azure(answer, address, repo)?,
        HostKind::Ssh | HostKind::Https => return Err(HostError::Invalid),
    };
    pulls.sort_by_key(|p| std::cmp::Reverse(p.updated));
    pulls.truncate(MOST);
    Ok(pulls)
}

/// The open pull requests of `repo` on the host at `address`, as `auth`.
pub fn pulls(
    client: &Client,
    kind: HostKind,
    address: &str,
    repo: &Repo,
    auth: &Auth<'_>,
) -> Result<Vec<Pull>, HostError> {
    let request = request(kind, address, repo).ok_or(HostError::Invalid)?;
    let url = url_of(kind, address, &request).ok_or(HostError::Invalid)?;
    let answer: Answer = match &request.body {
        Some(body) => client.post(&url, auth, body)?,
        None => client.get(&url, auth)?,
    };
    if !(200..300).contains(&answer.status) {
        return Err(HostError::Status(answer.status));
    }
    let mut pulls = parse(kind, address, repo, &answer.json()?)?;
    if kind == HostKind::Gitea {
        let base = api_base(kind, address).ok_or(HostError::Invalid)?;
        for pull in pulls.iter_mut().take(REVIEWED) {
            let at =
                format!("{base}/repos/{}/{}/pulls/{}/reviews", segment(&repo.owner), segment(&repo.name), pull.number);
            // A pull request whose reviews cannot be read stands as it does.
            if let Ok(reviews) = client.get(&at, auth).and_then(|a| a.json()) {
                pull.state = reviewed(pull.state, &reviews);
            }
        }
    }
    Ok(pulls)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn a_remotes_path_names_the_repository_as_each_host_does() {
        let r = |owner: &str, name: &str| Some(Repo { owner: owner.into(), name: name.into() });
        for (kind, path, repo) in [
            (HostKind::Github, "sreed/atlas.git", r("sreed", "atlas")),
            (HostKind::Github, "sreed/atlas/", r("sreed", "atlas")),
            (HostKind::Github, "a/b/c", None),
            (HostKind::Gitlab, "group/sub/proj.git", r("group/sub", "proj")),
            (HostKind::Gitlab, "proj", None),
            (HostKind::Bitbucket, "ws/repo.git", r("ws", "repo")),
            (HostKind::Bitbucket, "scm/PROJ/repo.git", r("PROJ", "repo")),
            (HostKind::Gitea, "o/r", r("o", "r")),
            (HostKind::AzureDevops, "acme/web/_git/site", r("web", "site")),
            (HostKind::AzureDevops, "DefaultCollection/web/_git/site", r("web", "site")),
            (HostKind::AzureDevops, "v3/acme/web/site", r("web", "site")),
            (HostKind::Https, "o/r", None),
            (HostKind::Github, "../r", None),
            (HostKind::Github, "o/r?x=1", None),
        ] {
            assert_eq!(repo_of(kind, path), repo, "{kind:?} {path}");
        }
    }

    #[test]
    fn requests_name_their_repository_encoded() {
        let repo = Repo { owner: "group/sub".into(), name: "proj x".into() };
        let gl = request(HostKind::Gitlab, "gitlab.com", &repo).unwrap();
        assert!(gl.path.starts_with("projects/group%2Fsub%2Fproj%20x/merge_requests?state=opened"), "{}", gl.path);
        assert_eq!(
            url_of(HostKind::Gitlab, "gitlab.com", &gl).unwrap().split('?').next(),
            Some("https://gitlab.com/api/v4/projects/group%2Fsub%2Fproj%20x/merge_requests")
        );
        let gh = request(HostKind::Github, "github.com", &Repo { owner: "o".into(), name: "r".into() }).unwrap();
        assert_eq!(url_of(HostKind::Github, "github.com", &gh).unwrap(), "https://api.github.com/graphql");
        assert_eq!(url_of(HostKind::Github, "code.example.com", &gh).unwrap(), "https://code.example.com/api/graphql");
        assert_eq!(gh.body.unwrap()["variables"], json!({ "owner": "o", "name": "r" }));
        let dc =
            request(HostKind::Bitbucket, "git.example.com", &Repo { owner: "P".into(), name: "r".into() }).unwrap();
        assert!(dc.path.starts_with("projects/P/repos/r/pull-requests"));
        assert_eq!(request(HostKind::Ssh, "h", &repo), None);
    }

    #[test]
    fn dates_are_read_with_their_offsets() {
        assert_eq!(iso_ms("1970-01-01T00:00:00Z"), 0);
        assert_eq!(iso_ms("2026-11-25T10:20:30Z"), 1_795_602_030_000);
        assert_eq!(iso_ms("2026-11-25T10:20:30.5Z"), 1_795_602_030_500);
        assert_eq!(iso_ms("2026-11-25T12:20:30.1234567+02:00"), 1_795_602_030_123);
        assert_eq!(iso_ms("2026-11-25T10:20:30.123456+00:00"), 1_795_602_030_123);
        assert_eq!(iso_ms("2026-11-25T05:20:30-05:00"), 1_795_602_030_000);
        assert_eq!(iso_ms("yesterday"), 0);
    }

    #[test]
    fn what_a_host_says_is_text_and_an_address_is_https() {
        let answer = json!([{ "iid": 3, "title": "Fix\u{1b}[31m it\n", "web_url": "javascript:alert(1)",
            "author": { "username": "sam" }, "source_branch": "fix", "updated_at": "x" }]);
        let repo = Repo { owner: "g".into(), name: "p".into() };
        let pulls = parse(HostKind::Gitlab, "gitlab.com", &repo, &answer).unwrap();
        assert_eq!(pulls[0].title, "Fix[31m it");
        assert_eq!(pulls[0].url, "");
        assert!(parse(HostKind::Gitlab, "gitlab.com", &repo, &json!({ "message": "x" })).is_err());
        // Without a number it is no pull request.
        let none = parse(HostKind::Gitlab, "gitlab.com", &repo, &json!([{ "title": "x" }])).unwrap();
        assert!(none.is_empty());
    }
}
