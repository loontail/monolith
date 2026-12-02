//! Monolith's own sign-in to github.com, gitlab.com and bitbucket.org: the host's OAuth
//! authorization in the system browser, with Monolith's own OAuth apps. Servers of one's own
//! (GitHub Enterprise, GitLab self-managed, Bitbucket Data Center) have no app of Monolith's.
//!
//! | Host | Grant | Secret | Redirect | Expires |
//! |---|---|---|---|---|
//! | github.com | authorization code with PKCE (S256), or the device flow | needed by the code's exchange and a refresh, compiled in when the build has it; the device flow needs none | `http://127.0.0.1:<any port>/callback` (the port is not compared) | 8 h with a refresh token, or never (the app's choice) |
//! | gitlab.com | authorization code with PKCE (S256), a public app | none | `http://127.0.0.1:<any port>/callback` (the port of a loopback address is not compared) | 2 h with a refresh token |
//! | bitbucket.org | authorization code | needed, compiled in when the build has it | the consumer's own, `http://127.0.0.1:`[`BITBUCKET_PORT`]`/callback` | 1 to 2 h with a refresh token |
//!
//! Refresh tokens are rotated by every host: the new one replaces the old one at once.
//!
//! - [`App`]: the app a host has in this build. Its client id is a constant here, its secret
//!   comes from the build's environment (`MONOLITH_GITHUB_OAUTH_SECRET`,
//!   `MONOLITH_BITBUCKET_OAUTH_SECRET`). A host whose app is not configured has none:
//!   [`App::of`] answers `None` and the browser sign-in is not offered.
//! - [`Pkce`], [`new_state`]: the proof key and the state of one authorization.
//! - [`App::authorize_url`], [`exchange`], [`refresh`], [`device_start`], [`device_wait`]: the
//!   steps, each one request of the one [`Client`].
//! - [`Tokens`]: what a sign-in keeps, in the OS keychain only ([`Tokens::to_secret`]).
//! - [`callback`]: the loopback listener the browser comes back to.
//!
//! Every token, code, verifier and the app's secret lives in a [`Secret`]; an answer's body is
//! zeroed once read. Nothing here logs more than the host's name.

pub mod callback;

use std::time::{Duration, Instant};

use base64::Engine as _;
use monolith_core::{ApiAccess, HostKind};
use monolith_git::CancelToken;
use monolith_git::credential::Secret;
use serde::{Deserialize, Serialize};
use url::form_urlencoded;
use zeroize::Zeroize as _;

use crate::client::{Answer, Auth, Client, HostError};

/// Monolith's OAuth app on github.com: its client id. Empty until the app is registered; then
/// the browser sign-in to github.com is offered.
pub const GITHUB_CLIENT_ID: &str = "";
/// Monolith's application on gitlab.com (not confidential): its Application ID. Empty until it is
/// registered.
pub const GITLAB_CLIENT_ID: &str = "";
/// Monolith's OAuth consumer on bitbucket.org: its Key. Empty until it is registered.
pub const BITBUCKET_CLIENT_ID: &str = "";

/// The secrets the release build is given (repository secrets of the same names); a build
/// without them has none.
const GITHUB_CLIENT_SECRET: Option<&str> = option_env!("MONOLITH_GITHUB_OAUTH_SECRET");
const BITBUCKET_CLIENT_SECRET: Option<&str> = option_env!("MONOLITH_BITBUCKET_OAUTH_SECRET");

/// The path the browser comes back to.
pub const CALLBACK_PATH: &str = "/callback";
/// The port of the Bitbucket consumer's callback, `http://127.0.0.1:47218/callback`: Bitbucket
/// sends the browser to the address its consumer names. GitHub and GitLab take any port of a
/// loopback address registered without one (`http://127.0.0.1/callback`).
pub const BITBUCKET_PORT: u16 = 47_218;

/// What Monolith asks GitHub for: private repositories, pull requests, new repositories and
/// forks (`repo`), the organizations one may own a repository in (`read:org`), pushes of
/// workflow files (`workflow`).
pub const GITHUB_SCOPES: &str = "repo read:org workflow";
/// What Monolith asks gitlab.com for: the interface, which lists, creates and forks projects and
/// merge requests (`api`), the account (`read_user`), and git over HTTPS (`write_repository`).
pub const GITLAB_SCOPES: &str = "api read_user write_repository";

/// How long before its end an access token is renewed.
pub const RENEW_BEFORE: Duration = Duration::from_secs(5 * 60);
/// The device flow's pause between two questions when the host names none.
const DEVICE_INTERVAL: Duration = Duration::from_secs(5);
/// The longest pause the device flow takes between two questions.
const MAX_INTERVAL: Duration = Duration::from_secs(60);
/// The largest token kept (Windows Credential Manager takes 2560 bytes for all of them).
const MAX_TOKEN: usize = 1024;

/// Why an authorization did not end with tokens.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum OauthError {
    /// The user did not authorize the app (the host's page, or the device code's).
    #[error("the authorization was refused")]
    Denied,
    /// The host does not take the code or the refresh token (any more): the sign-in is over.
    #[error("the host does not take this sign-in any more")]
    InvalidGrant,
    /// The host does not take Monolith's app (its id or its secret).
    #[error("the host does not take Monolith's app")]
    Client,
    /// The device code ran out before it was entered.
    #[error("the code ran out")]
    Expired,
    /// The browser came back with another state than the one sent.
    #[error("the browser came back from another sign-in")]
    State,
    #[error("the sign-in was cancelled")]
    Cancelled,
    #[error("the sign-in took too long")]
    Timeout,
    /// The callback's port is taken by another program.
    #[error("the port the browser comes back to is in use")]
    Port,
    #[error("{0}")]
    Host(HostError),
    /// An answer without what it has to hold.
    #[error("the host's answer cannot be read")]
    Answer,
}

impl OauthError {
    /// A stable code for the UI (the Connect dialog's words).
    pub fn code(&self) -> &'static str {
        match self {
            OauthError::Denied => "authorizationDenied",
            OauthError::InvalidGrant => "signInRefused",
            OauthError::Client => "oauthAppRefused",
            OauthError::Expired => "codeExpired",
            OauthError::State => "stateMismatch",
            OauthError::Cancelled => "cancelled",
            OauthError::Timeout => "signInTimeout",
            OauthError::Port => "callbackPortTaken",
            OauthError::Host(e) => e.code(),
            OauthError::Answer => "badAnswer",
        }
    }
}

impl From<HostError> for OauthError {
    fn from(e: HostError) -> OauthError {
        OauthError::Host(e)
    }
}

/// What the host's endpoints are.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Endpoints {
    authorize: &'static str,
    token: &'static str,
    /// GitHub's device flow: where the code is asked for, and the page it is entered on.
    device: Option<(&'static str, &'static str)>,
}

fn endpoints(kind: HostKind) -> Endpoints {
    match kind {
        HostKind::Github => Endpoints {
            authorize: "https://github.com/login/oauth/authorize",
            token: "https://github.com/login/oauth/access_token",
            device: Some(("https://github.com/login/device/code", "https://github.com/login/device")),
        },
        HostKind::Gitlab => Endpoints {
            authorize: "https://gitlab.com/oauth/authorize",
            token: "https://gitlab.com/oauth/token",
            device: None,
        },
        HostKind::Bitbucket => Endpoints {
            authorize: "https://bitbucket.org/site/oauth2/authorize",
            token: "https://bitbucket.org/site/oauth2/access_token",
            device: None,
        },
    }
}

/// The one address a kind's app signs in to.
pub fn cloud_address(kind: HostKind) -> &'static str {
    match kind {
        HostKind::Github => "github.com",
        HostKind::Gitlab => "gitlab.com",
        HostKind::Bitbucket => "bitbucket.org",
    }
}

/// Monolith's OAuth app of one host, as this build has it.
#[derive(Clone)]
pub struct App {
    pub kind: HostKind,
    pub client_id: String,
    secret: Option<String>,
}

impl std::fmt::Debug for App {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("App")
            .field("kind", &self.kind)
            .field("client_id", &self.client_id)
            .field("secret", &self.secret.is_some())
            .finish()
    }
}

impl App {
    /// The app of `kind` at `address` in this build: only github.com, gitlab.com and
    /// bitbucket.org, only with a client id, and Bitbucket only with its secret.
    pub fn of(kind: HostKind, address: &str) -> Option<App> {
        if !address.eq_ignore_ascii_case(cloud_address(kind)) {
            return None;
        }
        let (id, secret) = match kind {
            HostKind::Github => (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET),
            HostKind::Gitlab => (GITLAB_CLIENT_ID, None),
            HostKind::Bitbucket => (BITBUCKET_CLIENT_ID, BITBUCKET_CLIENT_SECRET),
        };
        App::with_client(kind, id, secret)
    }

    /// An app by its id and secret (a development run's stand-in hosts, tests): `None` without an
    /// id, and for Bitbucket without a secret.
    pub fn with_client(kind: HostKind, id: &str, secret: Option<&str>) -> Option<App> {
        let secret = secret.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        let id = id.trim();
        if id.is_empty() || kind == HostKind::Bitbucket && secret.is_none() {
            return None;
        }
        let secret = if kind == HostKind::Gitlab { None } else { secret };
        Some(App { kind, client_id: id.to_string(), secret })
    }

    /// The address it signs in to.
    pub fn address(&self) -> &'static str {
        cloud_address(self.kind)
    }

    /// The sign-in goes through a code shown in Monolith, entered on the host's page: GitHub when
    /// the user asks for it, or when this build has no secret for the browser's code.
    pub fn uses_device(&self, asked: bool) -> bool {
        self.kind == HostKind::Github && (asked || self.secret.is_none())
    }

    /// The port the browser comes back to; `None`: any free one.
    pub fn port(&self) -> Option<u16> {
        (self.kind == HostKind::Bitbucket).then_some(BITBUCKET_PORT)
    }

    /// The host takes the proof key (S256).
    pub fn pkce(&self) -> bool {
        self.kind != HostKind::Bitbucket
    }

    /// The scopes asked for; Bitbucket's are the consumer's own permissions.
    pub fn scopes(&self) -> Option<&'static str> {
        match self.kind {
            HostKind::Github => Some(GITHUB_SCOPES),
            HostKind::Gitlab => Some(GITLAB_SCOPES),
            HostKind::Bitbucket => None,
        }
    }

    /// The host's page the browser opens: the app, the scopes, where to come back, the state
    /// and the proof key's challenge.
    pub fn authorize_url(&self, redirect_uri: &str, state: &str, challenge: Option<&str>) -> String {
        let mut query = form_urlencoded::Serializer::new(String::new());
        query.append_pair("client_id", &self.client_id);
        query.append_pair("response_type", "code");
        if self.kind != HostKind::Bitbucket {
            query.append_pair("redirect_uri", redirect_uri);
        }
        if let Some(scopes) = self.scopes() {
            query.append_pair("scope", scopes);
        }
        query.append_pair("state", state);
        if let Some(challenge) = challenge.filter(|_| self.pkce()) {
            query.append_pair("code_challenge", challenge);
            query.append_pair("code_challenge_method", "S256");
        }
        if self.kind == HostKind::Github {
            // Another account than the browser's may sign in.
            query.append_pair("prompt", "select_account");
        }
        format!("{}?{}", endpoints(self.kind).authorize, query.finish())
    }

    /// How the token endpoint knows the app: Bitbucket by a basic pair, the others in the form.
    fn client_auth(&self) -> Option<(String, Secret)> {
        match (&self.secret, self.kind) {
            (Some(secret), HostKind::Bitbucket) => Some((self.client_id.clone(), Secret::from_typed(secret.clone()))),
            _ => None,
        }
    }

    /// A token request's form: `pairs`, then the app's id and (GitHub) its secret. Built in a
    /// buffer as large as it gets, which a secret takes over.
    fn form(&self, pairs: &[(&str, &str)]) -> Secret {
        let size = pairs.iter().map(|(k, v)| k.len() + 3 * v.len() + 2).sum::<usize>() + 3 * 256;
        let mut form = form_urlencoded::Serializer::new(String::with_capacity(size));
        for (key, value) in pairs {
            form.append_pair(key, value);
        }
        if self.kind != HostKind::Bitbucket {
            form.append_pair("client_id", &self.client_id);
        }
        if let (HostKind::Github, Some(secret)) = (self.kind, &self.secret) {
            form.append_pair("client_secret", secret);
        }
        Secret::from_typed(form.finish())
    }

    /// One request to the token endpoint, its answer read into tokens.
    fn token_request(&self, client: &Client, url: &str, form: &Secret, now: i64) -> Result<Tokens, OauthError> {
        let pair = self.client_auth();
        let auth = match &pair {
            Some((user, secret)) => Auth::Basic(user, secret),
            None => Auth::None,
        };
        let answer = client.post_form(url, &auth, form)?;
        read_tokens(answer, now)
    }
}

/// The proof key of one authorization: the verifier stays in Monolith, the challenge goes to
/// the host's page.
pub struct Pkce {
    pub verifier: Secret,
    pub challenge: String,
}

impl Pkce {
    /// 32 random bytes as the verifier (43 characters), its SHA-256 as the challenge.
    pub fn new() -> Result<Pkce, OauthError> {
        let mut raw = [0u8; 32];
        getrandom::fill(&mut raw).map_err(|_| OauthError::Answer)?;
        let verifier = Secret::from_typed(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw));
        raw.zeroize();
        Ok(Pkce { challenge: challenge_of(&verifier), verifier })
    }
}

/// A verifier's S256 challenge.
pub fn challenge_of(verifier: &Secret) -> String {
    use sha2::{Digest as _, Sha256};
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.reveal().as_bytes()))
}

/// A new state: 16 random bytes, 22 characters.
pub fn new_state() -> Result<String, OauthError> {
    let mut raw = [0u8; 16];
    getrandom::fill(&mut raw).map_err(|_| OauthError::Answer)?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw))
}

/// What a sign-in keeps: its access token, its refresh token where the host gives one, when the
/// access token ends (seconds since 1970) and what it may do.
pub struct Tokens {
    pub access: Secret,
    pub refresh: Option<Secret>,
    pub expires_at: Option<i64>,
    /// As the host said them (GitHub's by commas, the others' by spaces).
    pub scopes: Option<String>,
}

impl std::fmt::Debug for Tokens {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Tokens")
            .field("access", &self.access)
            .field("refresh", &self.refresh)
            .field("expires_at", &self.expires_at)
            .field("scopes", &self.scopes)
            .finish()
    }
}

/// The form tokens are kept in.
#[derive(Serialize)]
struct Keep<'a> {
    v: u8,
    access: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    refresh: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scopes: Option<&'a str>,
}

#[derive(Deserialize)]
struct Kept {
    v: u8,
    access: String,
    #[serde(default)]
    refresh: Option<String>,
    #[serde(default)]
    expires: Option<i64>,
    #[serde(default)]
    scopes: Option<String>,
}

impl Tokens {
    /// As the keychain keeps them: one JSON text in a buffer as large as it gets.
    pub fn to_secret(&self) -> Secret {
        let keep = Keep {
            v: 1,
            access: self.access.reveal(),
            refresh: self.refresh.as_ref().map(Secret::reveal),
            expires: self.expires_at,
            scopes: self.scopes.as_deref(),
        };
        let size = 96 + self.access.len() + self.refresh.as_ref().map_or(0, Secret::len) * 2 + 2 * 256;
        let mut out = Vec::with_capacity(size + self.scopes.as_ref().map_or(0, String::len) * 2);
        // Writing JSON into a vector does not fail; an empty secret is no sign-in.
        if serde_json::to_writer(&mut out, &keep).is_err() {
            out.zeroize();
        }
        Secret::from_typed(String::from_utf8(out).unwrap_or_default())
    }

    /// What the keychain gave back; `None` for anything else.
    pub fn from_secret(kept: &Secret) -> Option<Tokens> {
        let mut read: Kept = serde_json::from_str(kept.reveal()).ok()?;
        if read.v != 1 || read.access.is_empty() {
            read.access.zeroize();
            if let Some(r) = read.refresh.as_mut() {
                r.zeroize();
            }
            return None;
        }
        Some(Tokens {
            access: Secret::from_typed(read.access),
            refresh: read.refresh.filter(|r| !r.is_empty()).map(Secret::from_typed),
            expires_at: read.expires,
            scopes: read.scopes,
        })
    }

    /// The access token ends within [`RENEW_BEFORE`] of `now` (or has ended).
    pub fn ends_soon(&self, now: i64) -> bool {
        self.expires_at.is_some_and(|at| at - now <= RENEW_BEFORE.as_secs() as i64)
    }

    /// It can be renewed.
    pub fn renewable(&self) -> bool {
        self.refresh.is_some()
    }
}

/// The user name git signs in with over HTTPS, the access token as its password: GitHub takes
/// any (the account's login keeps the sign-ins of two accounts apart in a helper without
/// namespaces), GitLab `oauth2`, Bitbucket Cloud `x-token-auth`.
pub fn git_user(kind: HostKind, login: &str) -> String {
    match kind {
        HostKind::Github if !login.is_empty() => login.to_string(),
        HostKind::Github => "x-access-token".to_string(),
        HostKind::Gitlab => "oauth2".to_string(),
        HostKind::Bitbucket => "x-token-auth".to_string(),
    }
}

/// What the scopes a host granted let Monolith do besides git.
pub fn api_access(kind: HostKind, scopes: Option<&str>) -> ApiAccess {
    let Some(scopes) = scopes else { return ApiAccess::Full };
    let has = |name: &str| scopes.split([',', ' ']).map(str::trim).any(|s| s == name);
    let full = match kind {
        HostKind::Github => has("repo"),
        HostKind::Gitlab => has("api"),
        HostKind::Bitbucket => has("pullrequest") || has("pullrequest:write"),
    };
    if full { ApiAccess::Full } else { ApiAccess::GitOnly }
}

/// A token request's answer.
#[derive(Deserialize)]
struct TokenAnswer {
    #[serde(default)]
    access_token: Option<String>,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<serde_json::Value>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    scopes: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

/// What an `error` of a token endpoint means.
fn error_of(code: &str) -> OauthError {
    match code {
        "invalid_grant"
        | "bad_verification_code"
        | "bad_refresh_token"
        | "invalid_token"
        | "unsupported_grant_type"
        | "incorrect_device_code" => OauthError::InvalidGrant,
        "access_denied" => OauthError::Denied,
        "expired_token" | "token_expired" => OauthError::Expired,
        "invalid_client"
        | "incorrect_client_credentials"
        | "unauthorized_client"
        | "redirect_uri_mismatch"
        | "device_flow_disabled"
        | "unverified_user_email" => OauthError::Client,
        _ => OauthError::Answer,
    }
}

/// Seconds an answer gives as a number or as text.
fn seconds(value: Option<&serde_json::Value>) -> Option<i64> {
    match value? {
        serde_json::Value::Number(n) => n.as_i64(),
        serde_json::Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
    .filter(|s| *s > 0)
}

/// Reads a token endpoint's answer; its body is zeroed. GitHub words its refusals with 200.
fn read_tokens(mut answer: Answer, now: i64) -> Result<Tokens, OauthError> {
    let read: Result<TokenAnswer, _> = serde_json::from_slice(&answer.body);
    answer.body.zeroize();
    let Ok(mut read) = read else {
        return Err(if answer.status == 401 { OauthError::Client } else { OauthError::Answer });
    };
    let access = read.access_token.take().filter(|t| !t.is_empty());
    let refresh = read.refresh_token.take().filter(|t| !t.is_empty());
    let too_long =
        access.as_ref().is_some_and(|t| t.len() > MAX_TOKEN) || refresh.as_ref().is_some_and(|t| t.len() > MAX_TOKEN);
    let plain = |t: &String| t.chars().all(|c| c.is_ascii_graphic());
    let (Some(access), None, true, false) =
        (access, read.error.as_deref(), (200..300).contains(&answer.status), too_long)
    else {
        return Err(match read.error.as_deref() {
            Some(code) => error_of(code),
            None if answer.status == 401 => OauthError::Client,
            None => OauthError::Answer,
        });
    };
    if !plain(&access) || refresh.as_ref().is_some_and(|r| !plain(r)) {
        return Err(OauthError::Answer);
    }
    Ok(Tokens {
        access: Secret::from_typed(access),
        refresh: refresh.map(Secret::from_typed),
        expires_at: seconds(read.expires_in.as_ref()).map(|s| now.saturating_add(s)),
        scopes: read.scope.or(read.scopes).map(|s| s.chars().filter(|c| !c.is_control()).take(500).collect()),
    })
}

/// The code the browser came back with, for tokens. `verifier`: the proof key's, where the host
/// takes one; `redirect_uri`: the one the page was opened with.
pub fn exchange(
    client: &Client,
    app: &App,
    code: &Secret,
    verifier: Option<&Secret>,
    redirect_uri: &str,
    now: i64,
) -> Result<Tokens, OauthError> {
    let mut pairs = vec![("grant_type", "authorization_code"), ("code", code.reveal())];
    if app.kind != HostKind::Bitbucket {
        pairs.push(("redirect_uri", redirect_uri));
    }
    if let Some(verifier) = verifier.filter(|_| app.pkce()) {
        pairs.push(("code_verifier", verifier.reveal()));
    }
    let form = app.form(&pairs);
    app.token_request(client, endpoints(app.kind).token, &form, now)
}

/// New tokens for a refresh token. A host that rotates them gives a new refresh token too; one
/// that does not leaves the old one, which the caller keeps.
pub fn refresh(client: &Client, app: &App, refresh: &Secret, now: i64) -> Result<Tokens, OauthError> {
    let form = app.form(&[("grant_type", "refresh_token"), ("refresh_token", refresh.reveal())]);
    app.token_request(client, endpoints(app.kind).token, &form, now)
}

/// A code the user enters on the host's page (GitHub's device flow).
pub struct DeviceCode {
    device_code: Secret,
    /// What the user types.
    pub user_code: String,
    /// The page it is typed on.
    pub verification_uri: String,
    pub expires_at: Instant,
    pub interval: Duration,
}

impl std::fmt::Debug for DeviceCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DeviceCode")
            .field("user_code", &self.user_code)
            .field("verification_uri", &self.verification_uri)
            .finish_non_exhaustive()
    }
}

#[derive(Deserialize)]
struct DeviceAnswer {
    device_code: String,
    user_code: String,
    verification_uri: String,
    #[serde(default)]
    expires_in: Option<serde_json::Value>,
    #[serde(default)]
    interval: Option<serde_json::Value>,
}

/// Asks the host for a code (GitHub's device flow). The page is always the host's own.
pub fn device_start(client: &Client, app: &App) -> Result<DeviceCode, OauthError> {
    let Some((url, page)) = endpoints(app.kind).device else { return Err(OauthError::Client) };
    let mut pairs = vec![("client_id", app.client_id.as_str())];
    if let Some(scopes) = app.scopes() {
        pairs.push(("scope", scopes));
    }
    let mut form = form_urlencoded::Serializer::new(String::new());
    form.extend_pairs(pairs);
    let mut answer = client.post_form(url, &Auth::None, &Secret::from_typed(form.finish()))?;
    let read: Result<DeviceAnswer, _> = serde_json::from_slice(&answer.body);
    let error = serde_json::from_slice::<TokenAnswer>(&answer.body).ok().and_then(|a| a.error);
    answer.body.zeroize();
    let read = match read {
        Ok(read) if (200..300).contains(&answer.status) => read,
        _ => return Err(error.as_deref().map_or(OauthError::Answer, error_of)),
    };
    let code_plain = |c: char| c.is_ascii_alphanumeric() || c == '-';
    if read.user_code.is_empty() || read.user_code.len() > 32 || !read.user_code.chars().all(code_plain) {
        return Err(OauthError::Answer);
    }
    // The page a code is entered on is the host's own, whatever the answer names.
    let expires = seconds(read.expires_in.as_ref()).unwrap_or(900).min(1800);
    let interval = seconds(read.interval.as_ref()).map_or(DEVICE_INTERVAL, |s| Duration::from_secs(s.unsigned_abs()));
    let _ = read.verification_uri;
    Ok(DeviceCode {
        device_code: Secret::from_typed(read.device_code),
        user_code: read.user_code,
        verification_uri: page.to_string(),
        expires_at: Instant::now() + Duration::from_secs(expires.unsigned_abs()),
        interval: interval.min(MAX_INTERVAL),
    })
}

/// One question whether the code was entered.
enum Poll {
    Pending,
    SlowDown,
    Done(Tokens),
}

/// Waits until the user entered the code (asking at the host's pace), the code ran out, or the
/// sign-in was cancelled. `now` gives the time to stamp the tokens with.
pub fn device_wait(
    client: &Client,
    app: &App,
    code: &DeviceCode,
    cancel: &CancelToken,
    now: &dyn Fn() -> i64,
) -> Result<Tokens, OauthError> {
    let mut interval = code.interval;
    loop {
        let until = Instant::now() + interval;
        while Instant::now() < until {
            if cancel.is_cancelled() {
                return Err(OauthError::Cancelled);
            }
            std::thread::sleep(Duration::from_millis(50).min(interval));
        }
        if cancel.is_cancelled() {
            return Err(OauthError::Cancelled);
        }
        if Instant::now() >= code.expires_at {
            return Err(OauthError::Expired);
        }
        match device_step(client, app, code, now())? {
            Poll::Done(tokens) => return Ok(tokens),
            Poll::Pending => {}
            Poll::SlowDown => interval = (interval + DEVICE_INTERVAL).min(MAX_INTERVAL),
        }
    }
}

/// A question of the device flow, its "not yet" and "slower" told apart.
fn device_step(client: &Client, app: &App, code: &DeviceCode, now: i64) -> Result<Poll, OauthError> {
    let form = app.form(&[
        ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ("device_code", code.device_code.reveal()),
    ]);
    let mut answer = client.post_form(endpoints(app.kind).token, &Auth::None, &form)?;
    let error = serde_json::from_slice::<ErrorOnly>(&answer.body).ok().and_then(|a| a.error);
    match error.as_deref() {
        Some("authorization_pending") => {
            answer.body.zeroize();
            Ok(Poll::Pending)
        }
        Some("slow_down") => {
            answer.body.zeroize();
            Ok(Poll::SlowDown)
        }
        _ => read_tokens(answer, now).map(Poll::Done),
    }
}

#[derive(Deserialize)]
struct ErrorOnly {
    #[serde(default)]
    error: Option<String>,
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn app(kind: HostKind) -> App {
        App::with_client(kind, "id-1", Some("s3cret")).unwrap()
    }

    #[test]
    fn only_the_cloud_hosts_with_a_configured_app_have_one() {
        assert!(App::of(HostKind::Github, "git.example.com").is_none());
        assert!(App::of(HostKind::Gitlab, "gitlab.example.com").is_none());
        assert!(App::with_client(HostKind::Github, " ", None).is_none(), "no id: no app");
        assert!(App::with_client(HostKind::Bitbucket, "key", None).is_none(), "Bitbucket needs its secret");
        let lab = App::with_client(HostKind::Gitlab, "id", Some("ignored")).unwrap();
        assert!(lab.secret.is_none(), "gitlab.com's app is public");
        assert!(!format!("{:?}", app(HostKind::Github)).contains("s3cret"));
        // The build's own: an empty id is no app.
        if GITHUB_CLIENT_ID.is_empty() {
            assert!(App::of(HostKind::Github, "github.com").is_none());
        }
        if BITBUCKET_CLIENT_ID.is_empty() || BITBUCKET_CLIENT_SECRET.is_none() {
            assert!(App::of(HostKind::Bitbucket, "bitbucket.org").is_none());
        }
    }

    #[test]
    fn github_without_a_secret_signs_in_with_a_code() {
        let public = App::with_client(HostKind::Github, "id", None).unwrap();
        assert!(public.uses_device(false));
        let full = app(HostKind::Github);
        assert!(!full.uses_device(false) && full.uses_device(true));
        assert!(!app(HostKind::Gitlab).uses_device(true));
        assert_eq!((full.port(), app(HostKind::Gitlab).port()), (None, None));
        assert_eq!(app(HostKind::Bitbucket).port(), Some(BITBUCKET_PORT));
    }

    #[test]
    fn the_proof_key_is_s256_of_its_verifier() {
        // RFC 7636, appendix B.
        let verifier = Secret::from_typed("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into());
        assert_eq!(challenge_of(&verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let a = Pkce::new().unwrap();
        let b = Pkce::new().unwrap();
        assert_eq!(a.verifier.len(), 43);
        assert!(a.verifier.reveal().chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_ne!(a.verifier.reveal(), b.verifier.reveal());
        assert_eq!(a.challenge, challenge_of(&a.verifier));
        let (s, t) = (new_state().unwrap(), new_state().unwrap());
        assert_eq!(s.len(), 22);
        assert_ne!(s, t);
    }

    #[test]
    fn the_pages_ask_for_what_monolith_needs() {
        let redirect = "http://127.0.0.1:50123/callback";
        let gh = app(HostKind::Github).authorize_url(redirect, "st4te", Some("ch"));
        assert_eq!(
            gh,
            "https://github.com/login/oauth/authorize?client_id=id-1&response_type=code\
             &redirect_uri=http%3A%2F%2F127.0.0.1%3A50123%2Fcallback&scope=repo+read%3Aorg+workflow\
             &state=st4te&code_challenge=ch&code_challenge_method=S256&prompt=select_account"
        );
        let lab = app(HostKind::Gitlab).authorize_url("http://127.0.0.1:50124/callback", "s", Some("c"));
        assert!(lab.starts_with("https://gitlab.com/oauth/authorize?client_id=id-1&response_type=code"), "{lab}");
        assert!(
            lab.contains("&scope=api+read_user+write_repository&state=s&code_challenge=c&code_challenge_method=S256"),
            "{lab}"
        );
        let bb = app(HostKind::Bitbucket).authorize_url("http://127.0.0.1:47218/callback", "s", Some("c"));
        assert_eq!(bb, "https://bitbucket.org/site/oauth2/authorize?client_id=id-1&response_type=code&state=s");
    }

    #[test]
    fn forms_carry_the_app_as_each_host_takes_it() {
        let gh = app(HostKind::Github).form(&[("grant_type", "refresh_token"), ("refresh_token", "r+1")]);
        assert_eq!(gh.reveal(), "grant_type=refresh_token&refresh_token=r%2B1&client_id=id-1&client_secret=s3cret");
        let lab = app(HostKind::Gitlab).form(&[("code", "c")]);
        assert_eq!(lab.reveal(), "code=c&client_id=id-1");
        let bb = app(HostKind::Bitbucket);
        assert_eq!(bb.form(&[("code", "c")]).reveal(), "code=c");
        let (user, secret) = bb.client_auth().unwrap();
        assert_eq!((user.as_str(), secret.reveal()), ("id-1", "s3cret"));
        assert!(app(HostKind::Github).client_auth().is_none());
    }

    #[test]
    fn answers_become_tokens_or_reasons() {
        let answer = |status, body: &str| Answer { status, body: body.as_bytes().to_vec(), scopes: None };
        let t = read_tokens(
            answer(200, r#"{"access_token":"a1","refresh_token":"r1","expires_in":7200,"scope":"api read_user"}"#),
            1000,
        )
        .unwrap();
        assert_eq!((t.access.reveal(), t.refresh.as_ref().unwrap().reveal()), ("a1", "r1"));
        assert_eq!((t.expires_at, t.scopes.as_deref()), (Some(8200), Some("api read_user")));
        let gh =
            read_tokens(answer(200, r#"{"access_token":"gho_1","token_type":"bearer","scope":"repo,workflow"}"#), 0)
                .unwrap();
        assert!(gh.refresh.is_none() && gh.expires_at.is_none());
        let bb = read_tokens(answer(200, r#"{"access_token":"b","scopes":"repository:write","expires_in":"3600"}"#), 0)
            .unwrap();
        assert_eq!((bb.expires_at, bb.scopes.as_deref()), (Some(3600), Some("repository:write")));
        for (status, body, error) in [
            (200, r#"{"error":"bad_verification_code"}"#, OauthError::InvalidGrant),
            (400, r#"{"error":"invalid_grant","error_description":"x"}"#, OauthError::InvalidGrant),
            (400, r#"{"error":"access_denied"}"#, OauthError::Denied),
            (401, r#"{"error":"invalid_client"}"#, OauthError::Client),
            (401, "", OauthError::Client),
            (200, "{}", OauthError::Answer),
            (200, r#"{"access_token":"a b"}"#, OauthError::Answer),
            (500, r#"{"access_token":"a"}"#, OauthError::Answer),
        ] {
            assert_eq!(read_tokens(answer(status, body), 0).unwrap_err(), error, "{body}");
        }
        let long = format!(r#"{{"access_token":"{}"}}"#, "a".repeat(MAX_TOKEN + 1));
        assert_eq!(read_tokens(answer(200, &long), 0).unwrap_err(), OauthError::Answer);
    }

    #[test]
    fn tokens_are_kept_and_read_back_and_say_when_they_end() {
        let tokens = Tokens {
            access: Secret::from_typed("a\"1".into()),
            refresh: Some(Secret::from_typed("r1".into())),
            expires_at: Some(10_000),
            scopes: Some("api".into()),
        };
        let kept = tokens.to_secret();
        assert!(!format!("{tokens:?}").contains("r1"));
        let back = Tokens::from_secret(&kept).unwrap();
        assert_eq!((back.access.reveal(), back.refresh.as_ref().unwrap().reveal()), ("a\"1", "r1"));
        assert_eq!((back.expires_at, back.scopes.as_deref()), (Some(10_000), Some("api")));
        assert!(!back.ends_soon(10_000 - 301) && back.ends_soon(10_000 - 300) && back.ends_soon(20_000));
        assert!(back.renewable());
        let forever = Tokens { access: Secret::from_typed("x".into()), refresh: None, expires_at: None, scopes: None };
        assert!(!forever.ends_soon(i64::MAX) && !forever.renewable());
        assert!(Tokens::from_secret(&forever.to_secret()).is_some());
        for bad in ["", "{}", r#"{"v":2,"access":"a"}"#, r#"{"v":1,"access":""}"#, "not json"] {
            assert!(Tokens::from_secret(&Secret::from_typed(bad.into())).is_none(), "{bad}");
        }
    }

    #[test]
    fn git_signs_in_as_each_host_takes_a_token() {
        assert_eq!(git_user(HostKind::Github, "sam"), "sam");
        assert_eq!(git_user(HostKind::Github, ""), "x-access-token");
        assert_eq!(git_user(HostKind::Gitlab, "sam"), "oauth2");
        assert_eq!(git_user(HostKind::Bitbucket, "sam"), "x-token-auth");
        assert_eq!(api_access(HostKind::Github, Some("repo,read:org")), ApiAccess::Full);
        assert_eq!(api_access(HostKind::Github, Some("public_repo")), ApiAccess::GitOnly);
        assert_eq!(api_access(HostKind::Gitlab, Some("read_repository api")), ApiAccess::Full);
        assert_eq!(api_access(HostKind::Bitbucket, Some("repository:write pullrequest:write")), ApiAccess::Full);
        assert_eq!(api_access(HostKind::Bitbucket, None), ApiAccess::Full);
    }
}
