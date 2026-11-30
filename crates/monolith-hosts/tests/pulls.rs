//! Pull requests and new repositories against the HTTPS fixture, with the answers of each kind of
//! host (fixtures/pulls/*.json): how each request stands, what is asked, and refusals.

#![allow(clippy::unwrap_used)]

use fake_git_tools::host::{HostFixture, Route};
use monolith_core::HostKind;
use monolith_git::credential::Secret;
use monolith_hosts::create::{self, CreateError, NewRepo, Visibility};
use monolith_hosts::pulls::{Pull, PullState, Repo, pulls};
use monolith_hosts::{Auth, Client, HostError};

fn client(f: &HostFixture) -> Client {
    Client::with_test_root("0.0.0-test", &f.ca_der, &f.origin())
}

fn repo(owner: &str, name: &str) -> Repo {
    Repo { owner: owner.into(), name: name.into() }
}

fn states(list: &[Pull]) -> Vec<(u32, PullState, bool)> {
    list.iter().map(|p| (p.number, p.state, p.same_repository)).collect()
}

use PullState::{Approved, Changes, Conflict, Draft, Failed, Review};

#[test]
fn every_kind_of_host_says_how_its_pull_requests_stand() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t0k3n".into());
    let auth = Auth::Bearer(&token);
    f.route("/graphql", Route::json(include_str!("fixtures/pulls/github.json")));
    f.route("/api/graphql", Route::json(include_str!("fixtures/pulls/github.json")));
    f.route(
        "/api/v4/projects/acme%2Fatlas/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=50",
        Route::json(include_str!("fixtures/pulls/gitlab.json")),
    );
    f.route(
        "/2.0/repositories/acme/atlas/pullrequests?state=OPEN&pagelen=50&sort=-updated_on",
        Route::json(include_str!("fixtures/pulls/bitbucket.json")),
    );
    f.route(
        "/api/v1/repos/acme/atlas/pulls?state=open&sort=recentupdate&limit=50",
        Route::json(include_str!("fixtures/pulls/gitea.json")),
    );
    f.route(
        "/api/v1/repos/acme/atlas/pulls/57/reviews",
        Route::json(r#"[{"state":"COMMENT"},{"state":"REQUEST_CHANGES"}]"#),
    );
    f.route("/api/v1/repos/acme/atlas/pulls/55/reviews", Route::json(r#"[{"state":"APPROVED"}]"#));
    f.route(
        "/acme/web/_apis/git/repositories/atlas/pullrequests?searchCriteria.status=active&$top=50&api-version=7.1",
        Route::json(include_str!("fixtures/pulls/azure.json")),
    );
    let github = pulls(&c, HostKind::Github, "github.com", &repo("sreed", "atlas"), &auth).unwrap();
    assert_eq!(
        states(&github),
        [
            (57, Review, true),
            (55, Approved, true),
            (54, Draft, true),
            (53, Changes, false),
            (52, Conflict, true),
            (51, Failed, true),
        ]
    );
    assert_eq!(github[0].url, "https://github.com/sreed/atlas/pull/57");
    assert_eq!((github[0].author.as_str(), github[0].branch.as_str()), ("kim", "task/git-hunks"));
    assert_eq!(github[5].author, "", "a deleted account");
    // The GraphQL query names the repository in its variables, and goes beside a server's own REST.
    let asked = f.seen().into_iter().find(|s| s.path == "/graphql").unwrap();
    assert_eq!(asked.method, "POST");
    assert!(asked.body.contains(r#""owner":"sreed""#) && asked.body.contains("pullRequests"), "{}", asked.body);
    assert_eq!(asked.authorization.as_deref(), Some("Bearer t0k3n"));
    let own = pulls(&c, HostKind::Github, "code.example.com", &repo("sreed", "atlas"), &auth).unwrap();
    assert_eq!(own.len(), 6);

    let gitlab = pulls(&c, HostKind::Gitlab, "gitlab.example.com", &repo("acme", "atlas"), &auth).unwrap();
    assert_eq!(
        states(&gitlab),
        [
            (57, Review, true),
            (55, Approved, true),
            (54, Draft, true),
            (53, Changes, false),
            (52, Conflict, true),
            (51, Failed, true),
        ]
    );
    let bitbucket = pulls(&c, HostKind::Bitbucket, "bitbucket.org", &repo("acme", "atlas"), &auth).unwrap();
    assert_eq!(states(&bitbucket), [(57, Review, true), (55, Approved, true), (54, Draft, true), (53, Changes, false)]);
    assert_eq!(bitbucket[1].author, "Sam Reed", "an account without a nickname");
    let gitea = pulls(&c, HostKind::Gitea, "codeberg.org", &repo("acme", "atlas"), &auth).unwrap();
    assert_eq!(
        states(&gitea),
        [(57, Changes, true), (55, Approved, true), (54, Draft, true), (53, Review, false), (52, Conflict, true),]
    );
    let azure = pulls(&c, HostKind::AzureDevops, "dev.azure.com/acme", &repo("web", "atlas"), &auth).unwrap();
    assert_eq!(
        states(&azure),
        [(57, Review, true), (55, Approved, true), (54, Draft, true), (53, Changes, false), (52, Conflict, true),]
    );
    assert_eq!(azure[0].url, "https://dev.azure.com/acme/web/_git/atlas/pullrequest/57");
    assert_eq!(azure[0].branch, "task/git-hunks");
    for seen in f.seen() {
        assert_eq!(seen.authorization.as_deref(), Some("Bearer t0k3n"), "{}", seen.path);
    }
}

#[test]
fn a_refusal_is_a_code_and_a_repository_that_is_not_there_too() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t".into());
    let auth = Auth::Bearer(&token);
    f.route("/graphql", Route::json(r#"{"data":{"repository":null},"errors":[{"type":"NOT_FOUND"}]}"#));
    assert_eq!(pulls(&c, HostKind::Github, "github.com", &repo("o", "r"), &auth), Err(HostError::NotFound));
    f.route(
        "/api/v1/repos/o/r/pulls?state=open&sort=recentupdate&limit=50",
        Route::Answer { status: 403, body: r#"{"message":"insufficient scope"}"#.into(), headers: Vec::new() },
    );
    assert_eq!(
        pulls(&c, HostKind::Gitea, "codeberg.org", &repo("o", "r"), &auth),
        Err(HostError::Forbidden { scope: true })
    );
    f.route("/2.0/repositories/o/r/pullrequests?state=OPEN&pagelen=50&sort=-updated_on", Route::status(401));
    assert_eq!(pulls(&c, HostKind::Bitbucket, "bitbucket.org", &repo("o", "r"), &auth), Err(HostError::Unauthorized));
    f.route(
        "/api/v4/projects/o%2Fr/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=50",
        Route::json("{}"),
    );
    assert_eq!(pulls(&c, HostKind::Gitlab, "gitlab.com", &repo("o", "r"), &auth), Err(HostError::Answer));
    assert_eq!(pulls(&c, HostKind::Ssh, "h", &repo("o", "r"), &auth), Err(HostError::Invalid));
}

#[test]
fn a_repository_is_made_for_its_owner_and_a_taken_name_is_said() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t".into());
    let auth = Auth::Bearer(&token);
    f.route("/user/orgs?per_page=100&limit=50", Route::json(r#"[{"login":"acme"}]"#));
    assert_eq!(create::owners(&c, HostKind::Github, "github.com", "sreed", &auth).unwrap(), ["sreed", "acme"]);
    let made = r#"{"clone_url":"https://github.com/acme/atlas.git","ssh_url":"git@github.com:acme/atlas.git"}"#;
    f.route("/orgs/acme/repos", Route::Answer { status: 201, body: made.into(), headers: Vec::new() });
    let created = create::create(
        &c,
        HostKind::Github,
        "github.com",
        "sreed",
        &NewRepo { owner: "acme", name: "atlas", visibility: Visibility::Private, description: "" },
        &auth,
    )
    .unwrap();
    assert_eq!(created.https, "https://github.com/acme/atlas.git");
    let asked = f.seen().into_iter().find(|s| s.path == "/orgs/acme/repos").unwrap();
    assert_eq!((asked.method.as_str(), asked.body.as_str()), ("POST", r#"{"name":"atlas","private":true}"#));
    let taken = r#"{"message":"Repository creation failed.","errors":[{"resource":"Repository","code":"custom","field":"name","message":"name already exists on this account"}]}"#;
    f.route("/user/repos", Route::Answer { status: 422, body: taken.into(), headers: Vec::new() });
    let again = create::create(
        &c,
        HostKind::Github,
        "github.com",
        "sreed",
        &NewRepo { owner: "sreed", name: "atlas", visibility: Visibility::Private, description: "" },
        &auth,
    );
    assert_eq!(again, Err(CreateError::NameTaken));
    // GitLab: in a group, by its namespace.
    f.route("/api/v4/namespaces/acme%2Fweb", Route::json(r#"{"id":42,"full_path":"acme/web"}"#));
    let gl = r#"{"http_url_to_repo":"https://gitlab.example.com/acme/web/atlas.git","ssh_url_to_repo":"git@gitlab.example.com:acme/web/atlas.git"}"#;
    f.route("/api/v4/projects", Route::Answer { status: 201, body: gl.into(), headers: Vec::new() });
    let made = create::create(
        &c,
        HostKind::Gitlab,
        "gitlab.example.com",
        "sam",
        &NewRepo { owner: "acme/web", name: "atlas", visibility: Visibility::Public, description: "" },
        &auth,
    )
    .unwrap();
    assert_eq!(made.ssh.as_deref(), Some("git@gitlab.example.com:acme/web/atlas.git"));
    let asked = f.seen().into_iter().find(|s| s.path == "/api/v4/projects").unwrap();
    assert!(
        asked.body.contains(r#""namespace_id":42"#) && asked.body.contains(r#""visibility":"public""#),
        "{}",
        asked.body
    );
    // A sign-in that may not make repositories.
    f.route("/api/v1/user/repos", Route::status(403));
    let refused = create::create(
        &c,
        HostKind::Gitea,
        "codeberg.org",
        "sam",
        &NewRepo { owner: "sam", name: "atlas", visibility: Visibility::Private, description: "" },
        &auth,
    );
    assert_eq!(refused, Err(CreateError::CannotCreate));
    // Bitbucket: in a workspace, under its slug; a token that may not administer repositories is
    // refused.
    let bb = r#"{"links":{"clone":[{"name":"https","href":"https://sam@bitbucket.org/acme/atlas.git"}]}}"#;
    f.route("/2.0/repositories/acme/atlas", Route::Answer { status: 200, body: bb.into(), headers: Vec::new() });
    let made = create::create(
        &c,
        HostKind::Bitbucket,
        "bitbucket.org",
        "sam",
        &NewRepo { owner: "acme", name: "Atlas", visibility: Visibility::Private, description: "" },
        &auth,
    )
    .unwrap();
    assert_eq!(made.https, "https://bitbucket.org/acme/atlas.git");
    let asked = f.seen().into_iter().find(|s| s.path == "/2.0/repositories/acme/atlas").unwrap();
    assert!(asked.body.contains(r#""is_private":true"#) && asked.body.contains(r#""scm":"git""#), "{}", asked.body);
    f.route("/2.0/repositories/sam/atlas", Route::status(403));
    assert_eq!(
        create::create(
            &c,
            HostKind::Bitbucket,
            "bitbucket.org",
            "sam",
            &NewRepo { owner: "sam", name: "atlas", visibility: Visibility::Private, description: "" },
            &auth
        ),
        Err(CreateError::CannotCreate)
    );
    // An answer that names another host is not taken.
    let away = r#"{"clone_url":"https://evil.example/x.git"}"#;
    f.route("/api/v1/orgs/acme/repos", Route::Answer { status: 201, body: away.into(), headers: Vec::new() });
    let away = create::create(
        &c,
        HostKind::Gitea,
        "codeberg.org",
        "sam",
        &NewRepo { owner: "acme", name: "atlas", visibility: Visibility::Private, description: "" },
        &auth,
    );
    assert_eq!(away, Err(CreateError::Host(HostError::Answer)));
}
