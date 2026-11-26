//! Every kind of host against the HTTPS fixture: who a sign-in is, what a refusal is, and that no
//! token reaches an error or a log line.

#![allow(clippy::unwrap_used)]

use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use fake_git_tools::host::{HostFixture, Route};
use monolith_core::{ApiAccess, HostKind};
use monolith_git::credential::Secret;
use monolith_hosts::{Auth, Client, HostError, current_user};

fn client(f: &HostFixture) -> Client {
    Client::with_test_root("0.0.0-test", &f.ca_der, &f.origin())
}

fn token(text: &str) -> Secret {
    Secret::from_typed(text.to_string())
}

/// What the client logged while `f` ran.
fn logged(f: impl FnOnce()) -> String {
    #[derive(Clone, Default)]
    struct Sink(Arc<Mutex<Vec<u8>>>);
    impl Write for Sink {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let sink = Sink::default();
    let writer = sink.clone();
    let subscriber =
        tracing_subscriber::fmt().with_max_level(tracing::Level::TRACE).with_writer(move || writer.clone()).finish();
    tracing::subscriber::with_default(subscriber, f);
    String::from_utf8_lossy(&sink.0.lock().unwrap()).into_owned()
}

#[test]
fn every_kind_says_who_a_sign_in_is() {
    let f = HostFixture::with_fakes();
    let c = client(&f);
    let sam = token("fake-sam-1");
    for (kind, address, login, email, api) in [
        (HostKind::Github, "github.com", "sam", None, ApiAccess::Full),
        (HostKind::Github, "code.example.com", "sam", None, ApiAccess::Full),
        (HostKind::Gitlab, "gitlab.com", "sam", Some("sam@example.com"), ApiAccess::Full),
        (HostKind::Bitbucket, "bitbucket.org", "sam", None, ApiAccess::Full),
        (HostKind::Bitbucket, "git.example.com", "sam", None, ApiAccess::Full),
        (HostKind::Gitea, "codeberg.org", "sam", Some("sam@noreply.127.0.0.1"), ApiAccess::Full),
        (HostKind::AzureDevops, "dev.azure.com/acme", "sam@example.com", Some("sam@example.com"), ApiAccess::Full),
    ] {
        let found = current_user(&c, kind, address, &Auth::Bearer(&sam)).unwrap();
        assert_eq!(
            (found.login.as_str(), found.email.as_deref(), found.api),
            (login, email, api),
            "{kind:?} {address}"
        );
        if kind != HostKind::Bitbucket || address == "bitbucket.org" {
            assert!(found.id.is_some(), "{kind:?}");
        }
    }
    let basic = current_user(&c, HostKind::Bitbucket, "bitbucket.org", &Auth::Basic("sam@example.com", &sam)).unwrap();
    assert_eq!(basic.login, "sam");
    // GitLab's browser sign-in reads repositories only: it is found through the token's record.
    let oauth = token("fakeoauth-sam-2");
    let found = current_user(&c, HostKind::Gitlab, "gitlab.com", &Auth::Bearer(&oauth)).unwrap();
    assert_eq!(found.api, ApiAccess::GitOnly);
    assert!(found.login.starts_with("user-") && found.id.is_some(), "{found:?}");
    for seen in f.seen() {
        assert_eq!(seen.user_agent.as_deref(), Some("Monolith/0.0.0-test"));
        if seen.path.starts_with("/api/v4/users/") || seen.path == "/api/forgejo/v1/version" {
            assert_eq!(seen.authorization, None, "a public page gets no sign-in: {}", seen.path);
        }
    }
    let expected = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode("sam@example.com:fake-sam-1"));
    assert!(f.seen().iter().any(|s| s.authorization.as_deref() == Some(expected.as_str())));
    // A token nobody handed out.
    let nobody = token("ghp_nobody");
    assert_eq!(current_user(&c, HostKind::Github, "github.com", &Auth::Bearer(&nobody)), Err(HostError::Unauthorized));
}

#[test]
fn refusals_are_codes_and_nothing_else() {
    let f = HostFixture::start();
    let c = client(&f).with_time(Duration::from_secs(2));
    let secret = token("ghp_0123456789abcdefSECRET");
    let auth = Auth::Bearer(&secret);
    let ask = |path: &str| c.get(&format!("https://git.example.com{path}"), &auth);
    f.route("/401", Route::Answer { status: 401, body: "bad ghp_0123456789abcdefSECRET".into(), headers: Vec::new() });
    f.route(
        "/403",
        Route::Answer { status: 403, body: r#"{"error":"insufficient_scope"}"#.into(), headers: Vec::new() },
    );
    f.route("/away", Route::Redirect("https://evil.example/steal".into()));
    f.route("/plain", Route::Redirect("http://git.example.com/x".into()));
    f.route("/here", Route::Redirect("/there".into()));
    f.route("/there", Route::json("{}"));
    f.route("/loop", Route::Redirect("/loop".into()));
    f.route("/big", Route::Big(5 << 20));
    f.route("/slow", Route::Slow(Duration::from_secs(5)));
    let log = logged(|| {
        assert_eq!(ask("/401").unwrap_err(), HostError::Unauthorized);
        assert_eq!(ask("/403").unwrap_err(), HostError::Forbidden { scope: true });
        assert_eq!(ask("/none").unwrap_err(), HostError::NotFound);
        assert_eq!(ask("/away").unwrap_err(), HostError::Redirect);
        assert_eq!(ask("/plain").unwrap_err(), HostError::Redirect);
        assert_eq!(ask("/here").unwrap().status, 200);
        assert_eq!(ask("/loop").unwrap_err(), HostError::Redirect);
        assert_eq!(ask("/big").unwrap_err(), HostError::TooLarge);
        assert_eq!(ask("/slow").unwrap_err(), HostError::Timeout);
    });
    assert!(!f.seen().iter().any(|s| s.path == "/steal"), "the sign-in went to another host");
    assert!(log.contains("git host: request"), "{log}");
    assert!(!log.contains("SECRET") && !log.contains("Bearer"), "{log}");
    for e in [HostError::Unauthorized, HostError::Forbidden { scope: true }, HostError::Redirect, HostError::TooLarge] {
        assert!(!format!("{e} {e:?}").contains("SECRET"));
    }
    // A vendor's host is never asked, whatever the address.
    let before = f.requests();
    assert_eq!(c.get("https://api.anthropic.com/user", &auth).unwrap_err(), HostError::Banned);
    assert_eq!(c.get("http://git.example.com/x", &auth).unwrap_err(), HostError::Invalid);
    assert_eq!(f.requests(), before);
    // An answer that says nothing of the sign-in refused it.
    f.route(
        "/acme/_apis/connectionData",
        Route::Answer { status: 203, body: "<html>sign in</html>".into(), headers: Vec::new() },
    );
    assert_eq!(
        current_user(&c, HostKind::AzureDevops, "dev.azure.com/acme", &auth).unwrap_err(),
        HostError::Unauthorized
    );
}
