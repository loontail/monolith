//! Monolith's own browser sign-in against the stand-in hosts: the page, the browser's way back
//! to the loopback callback, the code's exchange as each host takes it, the refresh, GitHub's
//! device flow, and the refusals. No real host or browser is reached.

#![allow(clippy::unwrap_used)]

use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::{Duration, Instant};

use fake_git_tools::host::{HostFixture, Route};
use monolith_core::HostKind;
use monolith_git::CancelToken;
use monolith_git::credential::Secret;
use monolith_hosts::oauth::callback::Callback;
use monolith_hosts::oauth::{self, App, OauthError, Pkce};
use monolith_hosts::{Auth, Client, current_user};

fn client(f: &HostFixture) -> Client {
    Client::with_test_root("0.0.0-test", &f.ca_der, &f.origin())
}

/// What the browser does with the host's page: the stand-in host's answer, then the callback.
fn browse(page: &str) {
    let target = fake_git_tools::oauth::authorize_target(page).unwrap();
    let rest = target.strip_prefix("http://").unwrap();
    let (authority, path) = rest.split_at(rest.find('/').unwrap());
    let mut stream = TcpStream::connect(authority).unwrap();
    write!(stream, "GET {path} HTTP/1.1\r\nHost: {authority}\r\n\r\n").unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    assert!(answer.contains("You can close this tab and return to Monolith."), "{answer}");
}

/// The authorization of `app` up to its code, with a free port.
fn authorize(app: &App) -> (Secret, Pkce, String) {
    let callback = Callback::bind(None).unwrap();
    let redirect = callback.redirect_uri();
    let pkce = Pkce::new().unwrap();
    let state = oauth::new_state().unwrap();
    let page = app.authorize_url(&redirect, &state, Some(&pkce.challenge));
    let browser = std::thread::spawn(move || browse(&page));
    let code = callback.wait(&state, &CancelToken::new(), Instant::now() + Duration::from_secs(20)).unwrap();
    browser.join().unwrap();
    (code, pkce, redirect)
}

#[test]
fn github_gives_tokens_for_the_code_with_its_secret_and_the_proof_key() {
    let f = HostFixture::with_fakes();
    let c = client(&f);
    let app = App::with_client(HostKind::Github, "gh-id", Some("gh-secret")).unwrap();
    let (code, pkce, redirect) = authorize(&app);
    assert!(code.reveal().starts_with("fakecode-sam-"));
    let tokens = oauth::exchange(&c, &app, &code, Some(&pkce.verifier), &redirect, 1_000).unwrap();
    assert!(tokens.access.reveal().starts_with("fake-sam-"));
    assert_eq!(tokens.expires_at, Some(1_000 + 28_800));
    assert!(tokens.renewable());
    let seen = f.seen();
    let asked = seen.iter().find(|s| s.path == "/login/oauth/access_token").unwrap();
    assert!(asked.authorization.is_none());
    for part in ["client_id=gh-id", "client_secret=gh-secret", "grant_type=authorization_code", "code_verifier="] {
        assert!(asked.body.contains(part), "{part} in {}", asked.body);
    }
    // The access token is the account's.
    let found = current_user(&c, HostKind::Github, "github.com", &Auth::Bearer(&tokens.access)).unwrap();
    assert_eq!(found.login, "sam");
    assert_eq!(oauth::api_access(HostKind::Github, tokens.scopes.as_deref()), monolith_core::ApiAccess::Full);
}

#[test]
fn bitbucket_knows_its_consumer_by_a_pair_and_takes_no_proof_key() {
    let f = HostFixture::with_fakes();
    let c = client(&f);
    let app = App::with_client(HostKind::Bitbucket, "bb-key", Some("bb-secret")).unwrap();
    let page = app.authorize_url("http://127.0.0.1:47218/callback", "s", Some("ch"));
    assert!(!page.contains("redirect_uri") && !page.contains("code_challenge"), "{page}");
    let code = Secret::from_typed("fakecode-kim-4".into());
    let tokens = oauth::exchange(&c, &app, &code, None, "unused", 0).unwrap();
    assert!(tokens.access.reveal().starts_with("fake-kim-"));
    let asked = f.seen().into_iter().find(|s| s.path == "/site/oauth2/access_token").unwrap();
    assert_eq!(asked.authorization.as_deref(), Some("Basic YmIta2V5OmJiLXNlY3JldA=="));
    assert!(!asked.body.contains("client_id") && !asked.body.contains("bb-secret"), "{}", asked.body);
}

#[test]
fn a_refresh_gives_new_tokens_and_a_refused_one_ends_the_sign_in() {
    let f = HostFixture::with_fakes();
    let c = client(&f);
    let app = App::with_client(HostKind::Gitlab, "lab-id", None).unwrap();
    let old = Secret::from_typed("fakerefresh-sam-7".into());
    let fresh = oauth::refresh(&c, &app, &old, 50).unwrap();
    assert!(fresh.access.reveal().starts_with("fake-sam-"));
    assert_eq!(fresh.expires_at, Some(50 + 7_200));
    let rotated = fresh.refresh.as_ref().unwrap().reveal().to_string();
    assert_ne!(rotated, old.reveal(), "the host hands a new refresh token");
    let asked = f.seen().into_iter().find(|s| s.path == "/oauth/token").unwrap();
    assert!(asked.body.contains("client_id=lab-id") && !asked.body.contains("client_secret"), "{}", asked.body);

    f.route(
        "/oauth/token",
        Route::Answer {
            status: 400,
            body: r#"{"error":"invalid_grant","error_description":"revoked"}"#.into(),
            headers: Vec::new(),
        },
    );
    assert_eq!(oauth::refresh(&c, &app, &old, 0).unwrap_err(), OauthError::InvalidGrant);
    f.route("/oauth/token", Route::status(503));
    assert!(matches!(oauth::refresh(&c, &app, &old, 0).unwrap_err(), OauthError::Host(_)), "no answer: no verdict");
}

#[test]
fn github_without_a_secret_signs_in_with_a_code_on_its_page() {
    let f = HostFixture::with_fakes();
    let c = client(&f);
    let app = App::with_client(HostKind::Github, "gh-id", None).unwrap();
    assert!(app.uses_device(false));
    let code = oauth::device_start(&c, &app).unwrap();
    assert_eq!(
        (code.user_code.as_str(), code.verification_uri.as_str()),
        ("WDJB-MJHT", "https://github.com/login/device")
    );
    let tokens = oauth::device_wait(&c, &app, &code, &CancelToken::new(), &|| 0).unwrap();
    assert!(tokens.access.reveal().starts_with("fake-sam-"));
    let polls = f.seen().into_iter().filter(|s| s.path == "/login/oauth/access_token").count();
    assert_eq!(polls, 2, "pending once, then the tokens");
    assert!(!format!("{code:?}").contains("fakedevice"));

    // The user cancels while the code waits.
    let code = oauth::device_start(&c, &app).unwrap();
    let cancel = CancelToken::new();
    cancel.cancel();
    assert_eq!(oauth::device_wait(&c, &app, &code, &cancel, &|| 0).unwrap_err(), OauthError::Cancelled);
    // A refusal of the user on the host's page.
    f.route("/login/oauth/access_token", Route::json(r#"{"error":"access_denied"}"#));
    let code = oauth::device_start(&c, &app).unwrap();
    assert_eq!(oauth::device_wait(&c, &app, &code, &CancelToken::new(), &|| 0).unwrap_err(), OauthError::Denied);
}
