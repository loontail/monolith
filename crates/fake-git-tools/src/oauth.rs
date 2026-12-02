//! The stand-in hosts' OAuth: the pages a browser opens and the token endpoints of github.com,
//! gitlab.com and bitbucket.org, for Monolith's own browser sign-in.
//!
//! - [`authorize_target`]: where the host's page sends the browser once the user authorized the
//!   app: the callback with a code of the account (`FAKE_OAUTH_LOGIN`, else the store's
//!   `answer`, else `sam`) and the state; with `FAKE_OAUTH_DENY=1` the user said no.
//! - [`token_answer`]: the token endpoints. A code, a refresh token or a device code of the
//!   stand-ins gives a new access token (`fake-<login>-<n>`, which the stand-in hosts know) and a
//!   new refresh token (`fakerefresh-<login>-<n>`); anything else is `invalid_grant`. GitHub's
//!   device code is answered once with `authorization_pending`, then with tokens.

use url::form_urlencoded;

use crate::host::{Route, Seen};
use crate::store;

/// The device codes asked about once already.
static ASKED: std::sync::Mutex<std::collections::BTreeSet<String>> =
    std::sync::Mutex::new(std::collections::BTreeSet::new());

/// Codes and tokens of this process, each a new number (the stand-in hosts read `fake-<login>-<n>`
/// whatever `n` is).
static MINTED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1000);

fn next() -> u64 {
    MINTED.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1
}

/// Where Bitbucket sends the browser: its consumer's callback.
const BITBUCKET_CALLBACK: &str = "http://127.0.0.1:47218/callback";

/// The account that authorizes the app.
fn login() -> String {
    std::env::var("FAKE_OAUTH_LOGIN")
        .ok()
        .filter(|l| !l.is_empty())
        .or_else(|| store::answer().map(|(user, _)| user))
        .unwrap_or_else(|| "sam".to_string())
}

fn pairs(text: &str) -> Vec<(String, String)> {
    form_urlencoded::parse(text.as_bytes()).map(|(k, v)| (k.into_owned(), v.into_owned())).collect()
}

fn value<'a>(pairs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    pairs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

/// The callback the host's page sends the browser to, for an address of its page (any host:
/// the path says which). `None`: not a page of an authorization.
pub fn authorize_target(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://")?;
    let path_at = rest.find('/')?;
    let (path, query) = rest[path_at..].split_once('?')?;
    let bitbucket = match path {
        "/login/oauth/authorize" | "/oauth/authorize" => false,
        "/site/oauth2/authorize" => true,
        _ => return None,
    };
    let asked = pairs(query);
    value(&asked, "client_id").filter(|c| !c.is_empty())?;
    let state = value(&asked, "state").unwrap_or_default();
    let redirect = match value(&asked, "redirect_uri") {
        Some(r) => r.to_string(),
        None if bitbucket => BITBUCKET_CALLBACK.to_string(),
        None => return None,
    };
    let mut back = form_urlencoded::Serializer::new(String::new());
    if std::env::var("FAKE_OAUTH_DENY").is_ok_and(|v| v == "1") {
        back.append_pair("error", "access_denied");
    } else {
        back.append_pair("code", &format!("fakecode-{}-{}", login(), next()));
    }
    back.append_pair("state", state);
    Some(format!("{redirect}?{}", back.finish()))
}

/// The login a stand-in code, refresh token or device code is of.
fn login_of(word: &str, prefix: &str) -> Option<String> {
    let rest = word.strip_prefix(prefix)?;
    let (login, n) = rest.rsplit_once('-')?;
    (!login.is_empty() && n.parse::<u64>().is_ok()).then(|| login.to_string())
}

fn json(status: u16, body: String) -> Route {
    Route::Answer { status, body, headers: vec!["Content-Type: application/json".into()] }
}

fn refused(status: u16, error: &str) -> Route {
    json(status, format!(r#"{{"error":"{error}"}}"#))
}

/// What a token endpoint of the stand-in hosts answers; `None`: not one of them.
pub fn token_answer(seen: &Seen) -> Option<Route> {
    if seen.method != "POST" {
        return None;
    }
    let path = seen.path.split('?').next().unwrap_or(&seen.path);
    let (expires, scope_key, scope) = match path {
        "/login/oauth/access_token" => (28_800, "scope", "repo,read:org,workflow"),
        "/oauth/token" => (7_200, "scope", "api read_user write_repository"),
        "/site/oauth2/access_token" => (3_600, "scopes", "account pullrequest:write repository:admin"),
        "/login/device/code" => {
            let code = format!("fakedevice-{}-{}", login(), next());
            return Some(json(
                200,
                format!(
                    r#"{{"device_code":"{code}","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","expires_in":900,"interval":1}}"#
                ),
            ));
        }
        _ => return None,
    };
    let form = pairs(&seen.body);
    let grant = value(&form, "grant_type").unwrap_or_default();
    // Bitbucket knows its consumer by a basic pair, the others by the form.
    let client = match path {
        "/site/oauth2/access_token" => seen.authorization.as_deref().is_some_and(|a| a.starts_with("Basic ")),
        _ => value(&form, "client_id").is_some_and(|c| !c.is_empty()),
    };
    if !client {
        return Some(refused(401, "invalid_client"));
    }
    let login = match grant {
        "authorization_code" => value(&form, "code").and_then(|c| login_of(c, "fakecode-")),
        "refresh_token" => value(&form, "refresh_token").and_then(|r| login_of(r, "fakerefresh-")),
        "urn:ietf:params:oauth:grant-type:device_code" => {
            let code = value(&form, "device_code").unwrap_or_default();
            let first = ASKED.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(code.to_string());
            if first {
                return Some(json(200, r#"{"error":"authorization_pending"}"#.into()));
            }
            login_of(code, "fakedevice-")
        }
        _ => return Some(refused(400, "unsupported_grant_type")),
    };
    // GitHub words its refusals with 200.
    let status = if path == "/login/oauth/access_token" { 200 } else { 400 };
    let Some(login) = login else { return Some(refused(status, "invalid_grant")) };
    let (access, refresh) = (format!("fake-{login}-{}", next()), format!("fakerefresh-{login}-{}", next()));
    Some(json(
        200,
        format!(
            r#"{{"access_token":"{access}","token_type":"bearer","refresh_token":"{refresh}","expires_in":{expires},"{scope_key}":"{scope}"}}"#
        ),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn post(path: &str, body: &str, authorization: Option<&str>) -> Option<Route> {
        token_answer(&Seen {
            method: "POST".into(),
            path: path.into(),
            authorization: authorization.map(str::to_string),
            user_agent: None,
            body: body.into(),
        })
    }

    fn body(route: Option<Route>) -> String {
        match route {
            Some(Route::Answer { body, .. }) => body,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn the_page_sends_the_browser_back_with_a_code_and_the_state() {
        let back = authorize_target(
            "https://github.com/login/oauth/authorize?client_id=x&redirect_uri=http%3A%2F%2F127.0.0.1%3A5%2Fcallback&state=s%2B1",
        )
        .unwrap_or_default();
        assert!(back.starts_with("http://127.0.0.1:5/callback?code=fakecode-"), "{back}");
        assert!(back.ends_with("&state=s%2B1"), "{back}");
        let bb =
            authorize_target("https://bitbucket.org/site/oauth2/authorize?client_id=k&state=s").unwrap_or_default();
        assert!(bb.starts_with("http://127.0.0.1:47218/callback?code="), "{bb}");
        assert_eq!(authorize_target("https://github.com/login/oauth/authorize?state=s"), None, "no app");
        assert_eq!(authorize_target("https://github.com/other?client_id=x"), None);
    }

    #[test]
    fn codes_and_refresh_tokens_become_tokens_of_their_account() {
        let gh = body(post(
            "/login/oauth/access_token",
            "grant_type=authorization_code&code=fakecode-sam-3&client_id=x",
            None,
        ));
        assert!(gh.contains(r#""access_token":"fake-sam-"#) && gh.contains("fakerefresh-sam-"), "{gh}");
        let lab =
            body(post("/oauth/token", "grant_type=refresh_token&refresh_token=fakerefresh-kim-9&client_id=x", None));
        assert!(lab.contains("fake-kim-") && lab.contains(r#""expires_in":7200"#), "{lab}");
        let bad = body(post("/oauth/token", "grant_type=refresh_token&refresh_token=gone&client_id=x", None));
        assert!(bad.contains("invalid_grant"));
        let anonymous =
            body(post("/site/oauth2/access_token", "grant_type=authorization_code&code=fakecode-sam-1", None));
        assert!(anonymous.contains("invalid_client"));
        let bb = body(post(
            "/site/oauth2/access_token",
            "grant_type=authorization_code&code=fakecode-sam-1",
            Some("Basic a2V5OnM="),
        ));
        assert!(bb.contains(r#""scopes":"#), "{bb}");
        assert!(post("/user", "", None).is_none());
    }
}
