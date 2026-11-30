//! The repositories of a sign-in against the HTTPS fixture: pages asked one after another with the
//! sign-in, a refusal that ends the list, a search, and a fork's parent.

#![allow(clippy::unwrap_used)]

use fake_git_tools::host::{HostFixture, Route};
use monolith_core::HostKind;
use monolith_git::credential::Secret;
use monolith_hosts::pulls::Repo;
use monolith_hosts::repos::{self, PAGE, Visibility};
use monolith_hosts::{Auth, Client, HostError};

fn client(f: &HostFixture) -> Client {
    Client::with_test_root("0.0.0-test", &f.ca_der, &f.origin())
}

fn gitlab_project(n: usize) -> String {
    format!(
        r#"{{"path":"p{n}","path_with_namespace":"acme/web/p{n}","namespace":{{"full_path":"acme/web"}},
        "visibility":"private","last_activity_at":"2026-11-{:02}T10:00:00Z",
        "http_url_to_repo":"https://gitlab.example.com/acme/web/p{n}.git",
        "ssh_url_to_repo":"git@gitlab.example.com:acme/web/p{n}.git"}}"#,
        1 + n % 28
    )
}

#[test]
fn pages_are_asked_with_the_sign_in_until_one_is_short() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t0k3n".into());
    let auth = Auth::Bearer(&token);
    let full: Vec<String> = (0..PAGE).map(gitlab_project).collect();
    let base = "/api/v4/projects?membership=true&order_by=last_activity_at&sort=desc&per_page=100";
    f.route(&format!("{base}&page=1"), Route::json(&format!("[{}]", full.join(","))));
    f.route(&format!("{base}&page=2"), Route::json(&format!("[{}]", gitlab_project(500))));
    let mut ask = repos::over_https(&c, HostKind::Gitlab, "gitlab.example.com", &auth).unwrap();
    let listed = repos::list_with(HostKind::Gitlab, "gitlab.example.com", &mut ask).unwrap();
    assert_eq!((listed.repos.len(), listed.truncated), (PAGE + 1, false));
    assert!(listed.repos.iter().all(|r| r.owner == "acme/web" && r.visibility == Visibility::Private));
    assert_eq!(listed.repos[0].pushed, listed.repos.iter().map(|r| r.pushed).max().unwrap());
    let seen = f.seen();
    assert_eq!(seen.len(), 2);
    assert!(seen.iter().all(|s| s.authorization.as_deref() == Some("Bearer t0k3n") && s.method == "GET"));
}

#[test]
fn a_refused_sign_in_ends_the_list_with_its_code() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t".into());
    let auth = Auth::Bearer(&token);
    f.route(
        "/user/repos?affiliation=owner%2Ccollaborator%2Corganization_member&sort=pushed&per_page=100&page=1",
        Route::status(401),
    );
    let mut ask = repos::over_https(&c, HostKind::Github, "github.com", &auth).unwrap();
    assert_eq!(repos::list_with(HostKind::Github, "github.com", &mut ask), Err(HostError::Unauthorized));
    assert!(repos::over_https(&c, HostKind::Ssh, "h", &auth).is_err());
}

#[test]
fn a_search_and_a_forks_parent_are_one_request_each() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t".into());
    let auth = Auth::Bearer(&token);
    f.route(
        "/api/v1/repos/search?q=atlas&limit=50&uid=7",
        Route::json(
            r#"{"ok":true,"data":[{"name":"atlas","owner":{"login":"sam"},"private":true,
            "clone_url":"https://codeberg.org/sam/atlas.git","ssh_url":"git@codeberg.org:sam/atlas.git"}]}"#,
        ),
    );
    let mut ask = repos::over_https(&c, HostKind::Gitea, "codeberg.org", &auth).unwrap();
    let found = repos::search_with(HostKind::Gitea, "codeberg.org", &[], Some("7"), "atlas", &mut ask).unwrap();
    assert_eq!(found.repos[0].ssh.as_deref(), Some("git@codeberg.org:sam/atlas.git"));
    f.route(
        "/api/v1/repos/sam/atlas",
        Route::json(
            r#"{"name":"atlas","owner":{"login":"sam"},"fork":true,"parent":{"name":"atlas","owner":{"login":"loontail"},
            "clone_url":"https://codeberg.org/loontail/atlas.git","ssh_url":"git@codeberg.org:loontail/atlas.git"}}"#,
        ),
    );
    let repo = Repo { owner: "sam".into(), name: "atlas".into() };
    let parent = repos::parent_with(HostKind::Gitea, "codeberg.org", &repo, &mut ask).unwrap().unwrap();
    assert_eq!(parent.full(), "loontail/atlas");
    assert_eq!(parent.https.as_deref(), Some("https://codeberg.org/loontail/atlas.git"));
    assert_eq!(f.seen().len(), 2);
}
