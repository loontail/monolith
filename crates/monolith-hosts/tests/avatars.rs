//! The authors' pictures against the HTTPS fixture: what each kind of host is asked, with the
//! sign-in, and that the picture itself is read without one, from the host only, and not when it
//! is too large.

#![allow(clippy::unwrap_used)]

use fake_git_tools::host::{HostFixture, Route};
use monolith_core::HostKind;
use monolith_git::credential::Secret;
use monolith_hosts::avatars::{Ask, Found, image_type, pictures};
use monolith_hosts::pulls::Repo;
use monolith_hosts::{Auth, Client, HostError};

const A: &str = "9f31c0a000000000000000000000000000000000";
const B: &str = "4be2d17000000000000000000000000000000000";

fn client(f: &HostFixture) -> Client {
    Client::with_test_root("0.0.0-test", &f.ca_der, &f.origin())
}

fn repo() -> Repo {
    Repo { owner: "sreed".into(), name: "atlas".into() }
}

fn asks() -> Vec<Ask> {
    vec![
        Ask { email: "sam@home.example".into(), commit: A.into() },
        Ask { email: "k.kim@work.example".into(), commit: B.into() },
    ]
}

/// A picture's bytes that are text too, as the fixture answers text.
const GIF: &str = "GIF89a\u{1}\u{0}\u{1}\u{0}picture";

#[test]
fn github_names_each_author_s_picture_in_one_question() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t0k3n".into());
    let auth = Auth::Bearer(&token);
    f.route(
        "/graphql",
        Route::json(
            r#"{"data":{"repository":{
                "c0":{"author":{"user":{"avatarUrl":"https://avatars.githubusercontent.com/u/7?v=4&s=64"}}},
                "c1":{"author":{"user":null}}}}}"#,
        ),
    );
    f.route(
        "/u/7?v=4&s=64",
        Route::Answer { status: 200, body: GIF.into(), headers: vec!["Content-Type: image/gif".into()] },
    );
    let found = pictures(&c, HostKind::Github, "github.com", &repo(), &asks(), &auth).unwrap();
    let url = "https://avatars.githubusercontent.com/u/7?v=4&s=64";
    assert_eq!(found, [Found::Picture(url.into()), Found::Nobody]);
    let seen = f.seen();
    let question = seen.iter().find(|s| s.path == "/graphql").unwrap();
    assert_eq!((question.method.as_str(), question.authorization.as_deref()), ("POST", Some("Bearer t0k3n")));
    assert_eq!(seen.len(), 1, "one question for both");

    let bytes = c.image(url).unwrap();
    assert_eq!(image_type(&bytes), Some("image/gif"));
    let picture = f.seen().into_iter().find(|s| s.path.starts_with("/u/7")).unwrap();
    assert_eq!(picture.authorization, None, "a picture is read without the sign-in");
}

#[test]
fn gitlab_is_asked_one_address_at_a_time() {
    let f = HostFixture::start();
    let c = client(&f);
    let token = Secret::from_typed("t0k3n".into());
    let auth = Auth::Bearer(&token);
    f.route(
        "/api/v4/avatar?email=sam%40home.example&size=64",
        Route::json(r#"{"avatar_url":"https://gitlab.example.com/uploads/-/system/user/avatar/3/avatar.png"}"#),
    );
    f.route(
        "/api/v4/avatar?email=k.kim%40work.example&size=64",
        Route::json(r#"{"avatar_url":"https://secure.gravatar.com/avatar/abc?s=64&d=identicon"}"#),
    );
    let found = pictures(&c, HostKind::Gitlab, "gitlab.example.com", &repo(), &asks(), &auth).unwrap();
    assert_eq!(
        found,
        [Found::Picture("https://gitlab.example.com/uploads/-/system/user/avatar/3/avatar.png".into()), Found::Nobody]
    );
    f.route("/api/v4/avatar?email=sam%40home.example&size=64", Route::status(401));
    let refused = pictures(&c, HostKind::Gitlab, "gitlab.example.com", &repo(), &asks(), &auth);
    assert_eq!(refused, Err(HostError::Unauthorized));
}

#[test]
fn a_picture_comes_from_its_host_only_and_is_small() {
    let f = HostFixture::start();
    let c = client(&f);
    f.route("/elsewhere.png", Route::Redirect("https://cdn.example.net/a.png".into()));
    assert_eq!(c.image("https://gitlab.example.com/elsewhere.png"), Err(HostError::Redirect));
    f.route("/big.png", Route::Big(600 << 10));
    assert_eq!(c.image("https://gitlab.example.com/big.png"), Err(HostError::TooLarge));
    assert_eq!(c.image("http://gitlab.example.com/a.png"), Err(HostError::Invalid));
}
