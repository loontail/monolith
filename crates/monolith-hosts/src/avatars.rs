//! The pictures of commits' authors, as a connected host has them: the account each commit's
//! author is there, and that account's picture.
//!
//! | Host | Asked |
//! |---|---|
//! | GitHub | `POST /graphql` (`/api/graphql` on a server of one's own): the account of each commit's author and its `avatarUrl`, [`MOST`] commits in one question |
//! | GitLab | `GET /avatar?email=<address>&size=64`, one address a request; only a picture the account uploaded |
//! | Gitea, Forgejo | `GET /repos/<o>/<r>/git/commits/<sha>`: its author's account's `avatar_url` |
//! | Bitbucket, Azure DevOps | not asked: their authors keep their letters |
//!
//! A picture's address counts only on the host itself or a name below it (and GitHub's
//! `avatars.githubusercontent.com` for github.com): a host that sends an author without a picture
//! of their own to another service (Gravatar) names none. The picture is read without a sign-in
//! ([`Client::image`]), and only as PNG, JPEG, GIF or WebP ([`image_type`]).

use monolith_core::HostKind;
use serde_json::{Map, Value, json};

use crate::client::{Answer, Auth, Client, HostError, https_authority};
use crate::pulls::{Repo, Request, segment, url_of};

/// Commits asked of a host at once.
pub const MOST: usize = 50;
/// The pictures' side, px: twice the graph's, for a screen of twice the pixels.
pub const SIZE: u32 = 64;

/// A commit whose author's picture is wanted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ask {
    pub email: String,
    /// The full hash of one of the author's commits.
    pub commit: String,
}

/// What a host said of an author.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Found {
    /// The address of their account's picture.
    Picture(String),
    /// The host has no account of theirs, or no picture of the account's own.
    Nobody,
    /// The host could not tell (the commit is not there yet).
    Unknown,
}

/// Whether a host of `kind` is asked for pictures at all.
pub fn asked(kind: HostKind) -> bool {
    matches!(kind, HostKind::Github | HostKind::Gitlab | HostKind::Gitea)
}

fn is_hash(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// GitHub's one question for the authors of the first [`MOST`] of `asks`.
pub fn github_request(repo: &Repo, asks: &[Ask]) -> Request {
    let mut params = String::from("$owner: String!, $name: String!");
    let mut fields = String::new();
    let mut variables = Map::new();
    variables.insert("owner".into(), json!(repo.owner));
    variables.insert("name".into(), json!(repo.name));
    for (i, ask) in asks.iter().take(MOST).enumerate() {
        params.push_str(&format!(", $c{i}: GitObjectID!"));
        fields.push_str(&format!(
            " c{i}: object(oid: $c{i}) {{ ... on Commit {{ author {{ user {{ avatarUrl(size: {SIZE}) }} }} }} }}"
        ));
        variables.insert(format!("c{i}"), json!(ask.commit));
    }
    let query = format!("query({params}) {{ repository(owner: $owner, name: $name) {{{fields} }} }}");
    Request { path: "graphql".into(), body: Some(json!({ "query": query, "variables": variables })) }
}

/// What GitHub answered of the authors of `asks`, in their order.
pub fn github_parse(json: &Value, address: &str, asks: usize) -> Result<Vec<Found>, HostError> {
    let repository = json.pointer("/data/repository").filter(|r| r.is_object()).ok_or(HostError::NotFound)?;
    Ok((0..asks.min(MOST))
        .map(|i| match repository.get(format!("c{i}")) {
            Some(Value::Object(commit)) => {
                let url = commit.get("author").and_then(|a| a.pointer("/user/avatarUrl")).and_then(Value::as_str);
                picture(url, HostKind::Github, address)
            }
            _ => Found::Unknown,
        })
        .collect())
}

/// GitLab's question for one address.
pub fn gitlab_path(email: &str) -> String {
    format!("avatar?email={}&size={SIZE}", segment(email))
}

/// What GitLab answered of one address.
pub fn gitlab_parse(json: &Value, address: &str) -> Found {
    let url = json.get("avatar_url").and_then(Value::as_str);
    // Not a picture the account uploaded: GitLab's own blank one, or another service's.
    if url.is_some_and(|u| !u.contains("/uploads/")) {
        return Found::Nobody;
    }
    picture(url, HostKind::Gitlab, address)
}

/// Gitea's question for one commit.
pub fn gitea_path(repo: &Repo, commit: &str) -> String {
    format!(
        "repos/{}/{}/git/commits/{}?stat=false&verification=false&files=false",
        segment(&repo.owner),
        segment(&repo.name),
        segment(commit)
    )
}

/// What Gitea answered of one commit.
pub fn gitea_parse(json: &Value, address: &str) -> Found {
    picture(json.pointer("/author/avatar_url").and_then(Value::as_str), HostKind::Gitea, address)
}

/// A picture's address, when it is on the host.
fn picture(url: Option<&str>, kind: HostKind, address: &str) -> Found {
    match url {
        Some(url) if on_host(url, kind, address) => Found::Picture(url.to_string()),
        _ => Found::Nobody,
    }
}

/// The address is the host's own, or of a name below it.
pub fn on_host(url: &str, kind: HostKind, address: &str) -> bool {
    let Some(at) = https_authority(url) else { return false };
    let Some(host) = https_authority(&format!("https://{}/", address.split('/').next().unwrap_or(address))) else {
        return false;
    };
    if at == host {
        return true;
    }
    if kind == HostKind::Github && host == "github.com" {
        return at == "avatars.githubusercontent.com";
    }
    let name = |a: &str| a.split(':').next().unwrap_or(a).to_string();
    name(&at).ends_with(&format!(".{}", name(&host)))
}

/// The authors' pictures of `asks`, in their order, with `ask` as the way to the host: it gets a
/// request below the host's interface and gives the answer's JSON. A refused sign-in ends it, as
/// does a host that cannot be reached; another error leaves that author unknown.
pub fn pictures_with(
    kind: HostKind,
    address: &str,
    repo: &Repo,
    asks: &[Ask],
    ask: &mut dyn FnMut(&Request) -> Result<Value, HostError>,
) -> Result<Vec<Found>, HostError> {
    let asks = &asks[..asks.len().min(MOST)];
    let one = |found: Result<Value, HostError>, parse: &dyn Fn(&Value) -> Found| match found {
        Ok(json) => Ok(parse(&json)),
        // What would refuse or fail the next request as well.
        Err(
            e @ (HostError::Unauthorized
            | HostError::Forbidden { .. }
            | HostError::Banned
            | HostError::Invalid
            | HostError::Unreachable
            | HostError::Timeout
            | HostError::Tls),
        ) => Err(e),
        Err(_) => Ok(Found::Unknown),
    };
    match kind {
        HostKind::Github => {
            let wanted: Vec<Ask> = asks.iter().filter(|a| is_hash(&a.commit)).cloned().collect();
            let mut found = if wanted.is_empty() {
                Vec::new()
            } else {
                github_parse(&ask(&github_request(repo, &wanted))?, address, wanted.len())?
            }
            .into_iter();
            Ok(asks
                .iter()
                .map(|a| if is_hash(&a.commit) { found.next().unwrap_or(Found::Unknown) } else { Found::Unknown })
                .collect())
        }
        HostKind::Gitlab => asks
            .iter()
            .map(|a| {
                let request = Request { path: gitlab_path(&a.email), body: None };
                one(ask(&request), &|json| gitlab_parse(json, address))
            })
            .collect(),
        HostKind::Gitea => asks
            .iter()
            .map(|a| {
                if !is_hash(&a.commit) {
                    return Ok(Found::Unknown);
                }
                let request = Request { path: gitea_path(repo, &a.commit), body: None };
                one(ask(&request), &|json| gitea_parse(json, address))
            })
            .collect(),
        HostKind::Bitbucket | HostKind::AzureDevops | HostKind::Ssh | HostKind::Https => {
            Ok(asks.iter().map(|_| Found::Unknown).collect())
        }
    }
}

/// The authors' pictures of `asks` over HTTPS as `auth`.
pub fn pictures(
    client: &Client,
    kind: HostKind,
    address: &str,
    repo: &Repo,
    asks: &[Ask],
    auth: &Auth<'_>,
) -> Result<Vec<Found>, HostError> {
    pictures_with(kind, address, repo, asks, &mut |request| {
        let url = url_of(kind, address, request).ok_or(HostError::Invalid)?;
        let answer: Answer = match &request.body {
            Some(body) => client.post(&url, auth, body)?,
            None => client.get(&url, auth)?,
        };
        if !(200..300).contains(&answer.status) {
            return Err(HostError::Status(answer.status));
        }
        answer.json()
    })
}

/// What a picture is, by its first bytes: PNG, JPEG, GIF or WebP; else it is not taken.
pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const A: &str = "9f31c0a000000000000000000000000000000000";
    const B: &str = "4be2d17000000000000000000000000000000000";

    fn ask(email: &str, commit: &str) -> Ask {
        Ask { email: email.into(), commit: commit.into() }
    }

    #[test]
    fn a_picture_counts_only_on_the_host() {
        use HostKind::{Github, Gitlab};
        for (url, kind, address, on) in [
            ("https://avatars.githubusercontent.com/u/1?v=4&s=64", Github, "github.com", true),
            ("https://secure.gravatar.com/avatar/x", Github, "github.com", false),
            ("https://code.example.com/avatars/u/1", Github, "code.example.com", true),
            ("https://avatars.code.example.com/u/1", Github, "code.example.com", true),
            ("https://avatars.githubusercontent.com/u/1", Github, "code.example.com", false),
            (
                "https://gitlab.example.com:8443/uploads/-/system/user/avatar/1/a.png",
                Gitlab,
                "gitlab.example.com:8443",
                true,
            ),
            ("https://gitlab.example.com/uploads/a.png", Gitlab, "gitlab.example.com:8443", false),
            ("https://evilgitlab.example.com/uploads/a.png", Gitlab, "gitlab.example.com", false),
            ("http://gitlab.example.com/uploads/a.png", Gitlab, "gitlab.example.com", false),
        ] {
            assert_eq!(on_host(url, kind, address), on, "{url} on {address}");
        }
    }

    #[test]
    fn github_is_asked_once_for_every_commit() {
        let repo = Repo { owner: "sreed".into(), name: "atlas".into() };
        let request = github_request(&repo, &[ask("sam@home.example", A), ask("k.kim@work.example", B)]);
        let body = request.body.unwrap();
        let query = body["query"].as_str().unwrap();
        assert!(query.starts_with("query($owner: String!, $name: String!, $c0: GitObjectID!, $c1: GitObjectID!)"));
        assert!(query.contains("c1: object(oid: $c1) { ... on Commit { author { user { avatarUrl(size: 64) } } } }"));
        assert_eq!((body["variables"]["c0"].as_str(), body["variables"]["name"].as_str()), (Some(A), Some("atlas")));
        assert!(!query.contains(A), "the commits are variables, not part of the query");

        let answer = json!({ "data": { "repository": {
            "c0": { "author": { "user": { "avatarUrl": "https://avatars.githubusercontent.com/u/7?v=4&s=64" } } },
            "c1": { "author": { "user": null } },
            "c2": null,
        } } });
        assert_eq!(
            github_parse(&answer, "github.com", 3).unwrap(),
            [
                Found::Picture("https://avatars.githubusercontent.com/u/7?v=4&s=64".into()),
                Found::Nobody,
                Found::Unknown
            ]
        );
        let refused = json!({ "data": { "repository": null }, "errors": [{ "type": "NOT_FOUND" }] });
        assert_eq!(github_parse(&refused, "github.com", 1), Err(HostError::NotFound));
    }

    #[test]
    fn gitlab_and_gitea_say_it_of_one_at_a_time() {
        assert_eq!(gitlab_path("sam+git@home.example"), "avatar?email=sam%2Bgit%40home.example&size=64");
        let uploaded = json!({ "avatar_url": "https://gitlab.example.com/uploads/-/system/user/avatar/3/avatar.png" });
        assert!(matches!(gitlab_parse(&uploaded, "gitlab.example.com"), Found::Picture(_)));
        for other in [
            json!({ "avatar_url": "https://secure.gravatar.com/avatar/abc?s=64&d=identicon" }),
            json!({ "avatar_url": "https://gitlab.example.com/assets/no_avatar-1.png" }),
            json!({ "avatar_url": null }),
        ] {
            assert_eq!(gitlab_parse(&other, "gitlab.example.com"), Found::Nobody, "{other}");
        }
        let repo = Repo { owner: "acme".into(), name: "atlas".into() };
        assert_eq!(
            gitea_path(&repo, A),
            format!("repos/acme/atlas/git/commits/{A}?stat=false&verification=false&files=false")
        );
        let linked = json!({ "author": { "avatar_url": "https://codeberg.org/avatars/5c1e" } });
        assert_eq!(gitea_parse(&linked, "codeberg.org"), Found::Picture("https://codeberg.org/avatars/5c1e".into()));
        assert_eq!(gitea_parse(&json!({ "author": null }), "codeberg.org"), Found::Nobody);
    }

    #[test]
    fn a_refused_sign_in_ends_the_asking_and_a_missing_commit_is_unknown() {
        let repo = Repo { owner: "acme".into(), name: "atlas".into() };
        let asks = [ask("a@x.example", A), ask("b@x.example", B), ask("c@x.example", "HEAD")];
        let mut asked = Vec::new();
        let found = pictures_with(HostKind::Gitea, "codeberg.org", &repo, &asks, &mut |r| {
            asked.push(r.path.clone());
            if r.path.contains(A) { Err(HostError::NotFound) } else { Ok(json!({ "author": null })) }
        })
        .unwrap();
        assert_eq!(found, [Found::Unknown, Found::Nobody, Found::Unknown]);
        assert_eq!(asked.len(), 2, "not a commit's hash: not asked");
        let refused =
            pictures_with(HostKind::Gitlab, "gitlab.example.com", &repo, &asks, &mut |_| Err(HostError::Unauthorized));
        assert_eq!(refused, Err(HostError::Unauthorized));
        let none = pictures_with(HostKind::Bitbucket, "bitbucket.org", &repo, &asks, &mut |_| unreachable!());
        assert_eq!(none.unwrap(), [Found::Unknown, Found::Unknown, Found::Unknown]);
        // GitHub: one question, of the commits that are hashes only.
        let mut questions = 0;
        let github = pictures_with(HostKind::Github, "github.com", &repo, &asks, &mut |r| {
            questions += 1;
            assert_eq!(r.body.as_ref().unwrap()["variables"]["c1"].as_str(), Some(B));
            Ok(json!({ "data": { "repository": { "c0": { "author": { "user": null } }, "c1": null } } }))
        })
        .unwrap();
        assert_eq!((questions, github), (1, vec![Found::Nobody, Found::Unknown, Found::Unknown]));
    }

    #[test]
    fn a_picture_is_what_its_bytes_say() {
        assert_eq!(image_type(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
        assert_eq!(image_type(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(image_type(b"GIF89a.."), Some("image/gif"));
        assert_eq!(image_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        for not in [&b"<svg xmlns='http://www.w3.org/2000/svg'/>"[..], b"", b"RIFF\0\0\0\0WAVE", b"<html>"] {
            assert_eq!(image_type(not), None);
        }
    }
}
