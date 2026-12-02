//! The one HTTPS client for Git hosts' interfaces.
//!
//! - HTTPS only, over the system's TLS stack and roots; no cookies, no compression, the user
//!   agent `Monolith/<version>`, the headers `Accept` and, for a sign-in, `Authorization`. A
//!   picture is read without a sign-in.
//! - At most [`MAX_REDIRECTS`] redirects, each to the same host and port: the sign-in goes
//!   nowhere else.
//! - [`MAX_BODY`] and [`TIME`] per request; a host of the vendors (`banned_host`) is never asked.
//! - The user's own proxy (`http.proxy` of their settings), else the proxy variables.
//!
//! The `Authorization` value is built in a [`Secret`] and never logged. Errors carry a status and
//! a code, never a body or a header; log lines name the host only.

use std::io::Read;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine as _;
use monolith_core::net::banned_host;
use monolith_git::credential::Secret;
use ureq::Agent;
use ureq::tls::{Certificate, RootCerts, TlsConfig, TlsProvider};

/// Redirects followed at most.
pub const MAX_REDIRECTS: usize = 3;
/// The largest answer read.
pub const MAX_BODY: u64 = 4 << 20;
/// The largest picture read.
pub const MAX_IMAGE: u64 = 512 << 10;
/// The time one request may take, redirects included.
pub const TIME: Duration = Duration::from_secs(20);

/// Why a request did not answer as hoped.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum HostError {
    #[error("the host refused the sign-in (HTTP 401)")]
    Unauthorized,
    #[error("the sign-in may not do this (HTTP 403)")]
    Forbidden {
        /// The host said the sign-in lacks a scope.
        scope: bool,
    },
    #[error("the host does not know this (HTTP 404)")]
    NotFound,
    #[error("the host answered HTTP {0}")]
    Status(u16),
    #[error("the host sent the request elsewhere")]
    Redirect,
    #[error("the answer is larger than Monolith reads")]
    TooLarge,
    #[error("the host took too long")]
    Timeout,
    #[error("the host's certificate is not trusted")]
    Tls,
    #[error("the host could not be reached")]
    Unreachable,
    #[error("Monolith does not connect to this host")]
    Banned,
    #[error("not an address of a host's interface")]
    Invalid,
    #[error("the host's answer cannot be read")]
    Answer,
}

impl HostError {
    /// A stable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            HostError::Unauthorized => "unauthorized",
            HostError::Forbidden { scope: true } => "hostScope",
            HostError::Forbidden { scope: false } => "forbidden",
            HostError::NotFound => "notFound",
            HostError::Status(_) => "httpStatus",
            HostError::Redirect => "redirectRefused",
            HostError::TooLarge => "tooLarge",
            HostError::Timeout => "timeout",
            HostError::Tls => "tlsFailed",
            HostError::Unreachable => "hostUnreachable",
            HostError::Banned => "bannedHost",
            HostError::Invalid => "invalid",
            HostError::Answer => "badAnswer",
        }
    }

    /// The HTTP status, where the host answered with one.
    pub fn status(&self) -> Option<u16> {
        match self {
            HostError::Unauthorized => Some(401),
            HostError::Forbidden { .. } => Some(403),
            HostError::NotFound => Some(404),
            HostError::Status(s) => Some(*s),
            _ => None,
        }
    }
}

/// How a request signs in.
pub enum Auth<'a> {
    None,
    Bearer(&'a Secret),
    /// A user name and a password or token.
    Basic(&'a str, &'a Secret),
}

impl Auth<'_> {
    /// The header's value, in a buffer that is zeroed when it goes.
    fn header(&self) -> Option<Secret> {
        match self {
            Auth::None => None,
            Auth::Bearer(token) => {
                let mut value = String::with_capacity(7 + token.len());
                value.push_str("Bearer ");
                value.push_str(token.reveal());
                Some(Secret::from_typed(value))
            }
            Auth::Basic(user, token) => {
                // Each buffer is as large as it gets at once: none is moved, leaving a copy.
                let mut pair = String::with_capacity(user.len() + 1 + token.len());
                pair.push_str(user);
                pair.push(':');
                pair.push_str(token.reveal());
                let pair = Secret::from_typed(pair);
                let mut value = String::with_capacity(6 + pair.len().div_ceil(3) * 4);
                value.push_str("Basic ");
                base64::engine::general_purpose::STANDARD.encode_string(pair.reveal().as_bytes(), &mut value);
                Some(Secret::from_typed(value))
            }
        }
    }
}

/// An answer of the host.
#[derive(Debug)]
pub struct Answer {
    pub status: u16,
    pub body: Vec<u8>,
    /// GitHub's `X-OAuth-Scopes`, when it sent them.
    pub scopes: Option<String>,
}

impl Answer {
    pub fn json(&self) -> Result<serde_json::Value, HostError> {
        serde_json::from_slice(&self.body).map_err(|_| HostError::Answer)
    }
}

/// `host[:port]` of an https address, lower case, without the default port; `None` for any
/// other address or one with a user in it.
pub fn https_authority(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.is_empty() || authority.contains('@') || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let lower = authority.to_ascii_lowercase();
    Some(lower.strip_suffix(":443").map(str::to_string).unwrap_or(lower))
}

/// The client. Making one asks nothing.
pub struct Client {
    agent: Agent,
    /// Tests and development runs only: every request goes to this origin instead.
    origin: Option<String>,
    /// The time one request may take.
    time: Duration,
}

impl std::fmt::Debug for Client {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Client").field("origin", &self.origin).finish_non_exhaustive()
    }
}

impl Client {
    /// With the system's roots. `proxy`: the user's `http.proxy`, else the proxy variables.
    pub fn new(version: &str, proxy: Option<&str>) -> Client {
        let proxy = proxy.and_then(|p| ureq::Proxy::new(p).ok());
        Client::build(version, RootCerts::PlatformVerifier, proxy, true, None)
    }

    /// Tests and development runs: trusts exactly `ca_der` and sends every request to `origin`
    /// (`https://127.0.0.1:<port>`), with its path and query; the checks are those of the
    /// address asked for.
    #[doc(hidden)]
    pub fn with_test_root(version: &str, ca_der: &[u8], origin: &str) -> Client {
        let root = Certificate::from_der(ca_der).to_owned();
        Client::build(version, RootCerts::Specific(Arc::new(vec![root])), None, false, Some(origin.to_string()))
    }

    fn build(
        version: &str,
        roots: RootCerts,
        proxy: Option<ureq::Proxy>,
        env_proxy: bool,
        origin: Option<String>,
    ) -> Client {
        let tls = TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(roots).build();
        let builder = Agent::config_builder()
            .tls_config(tls)
            .https_only(true)
            .max_redirects(0)
            .http_status_as_error(false)
            .user_agent(format!("Monolith/{version}"))
            .max_response_header_size(64 << 10)
            .timeout_connect(Some(Duration::from_secs(10)))
            .timeout_global(Some(TIME));
        let builder = match proxy {
            Some(proxy) => builder.proxy(Some(proxy)),
            None if env_proxy => builder,
            None => builder.proxy(None),
        };
        Client { agent: builder.build().new_agent(), origin, time: TIME }
    }

    /// Tests only: a shorter time per request.
    #[doc(hidden)]
    pub fn with_time(mut self, time: Duration) -> Client {
        self.time = time;
        self
    }

    /// Where a request for `url` goes.
    fn target(&self, url: &str) -> String {
        match &self.origin {
            Some(origin) => {
                let rest = url.strip_prefix("https://").unwrap_or(url);
                let path = rest.find('/').map_or("/", |at| &rest[at..]);
                format!("{origin}{path}")
            }
            None => url.to_string(),
        }
    }

    /// `GET url` as `auth`: the answer of any status but the redirects it follows.
    pub fn get(&self, url: &str, auth: &Auth<'_>) -> Result<Answer, HostError> {
        self.fetch(url, auth, "application/json", MAX_BODY)
    }

    /// `GET url` of a picture, without a sign-in: its bytes, at most [`MAX_IMAGE`]. What they are
    /// is told by the bytes themselves ([`crate::avatars::image_type`]), not by the host's word.
    pub fn image(&self, url: &str) -> Result<Vec<u8>, HostError> {
        let answer = self.fetch(url, &Auth::None, "image/png, image/jpeg, image/gif, image/webp", MAX_IMAGE)?;
        Ok(answer.body)
    }

    fn fetch(&self, url: &str, auth: &Auth<'_>, accept: &str, most: u64) -> Result<Answer, HostError> {
        let started = Instant::now();
        let host = https_authority(url).ok_or(HostError::Invalid)?;
        if banned_host(&host) {
            return Err(HostError::Banned);
        }
        let header = auth.header();
        let mut current = url.to_string();
        for _ in 0..=MAX_REDIRECTS {
            let left = self.time.checked_sub(started.elapsed()).ok_or(HostError::Timeout)?;
            tracing::info!(host = %host, "git host: request");
            let mut request = self.agent.get(&self.target(&current)).header("Accept", accept);
            if let Some(value) = &header {
                request = request.header("Authorization", value.reveal());
            }
            let response = request.config().timeout_global(Some(left)).build().call().map_err(transport)?;
            let status = response.status().as_u16();
            match status {
                301 | 302 | 303 | 307 | 308 => {
                    let location =
                        response.headers().get("location").and_then(|v| v.to_str().ok()).ok_or(HostError::Redirect)?;
                    current = same_host(&current, location, &host)?;
                }
                _ => {
                    let scopes =
                        response.headers().get("x-oauth-scopes").and_then(|v| v.to_str().ok()).map(str::to_string);
                    let challenge =
                        response.headers().get("www-authenticate").and_then(|v| v.to_str().ok()).map(str::to_string);
                    let body = read_body(response, most)?;
                    return answer(status, body, scopes, challenge.as_deref());
                }
            }
        }
        Err(HostError::Redirect)
    }

    /// `POST url` with a JSON body as `auth`. A refusal of what was sent (400, 409, 422) is an
    /// answer, whose body says why (a name that is taken); other statuses are errors as for
    /// [`Client::get`]. A redirect is not followed: what a host sends elsewhere is not sent again.
    pub fn post(&self, url: &str, auth: &Auth<'_>, body: &serde_json::Value) -> Result<Answer, HostError> {
        let host = https_authority(url).ok_or(HostError::Invalid)?;
        if banned_host(&host) {
            return Err(HostError::Banned);
        }
        let header = auth.header();
        let body = serde_json::to_vec(body).map_err(|_| HostError::Invalid)?;
        tracing::info!(host = %host, "git host: request");
        let mut request = self
            .agent
            .post(&self.target(url))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json");
        if let Some(value) = &header {
            request = request.header("Authorization", value.reveal());
        }
        let response = request.config().timeout_global(Some(self.time)).build().send(&body[..]).map_err(transport)?;
        let status = response.status().as_u16();
        if (300..400).contains(&status) {
            return Err(HostError::Redirect);
        }
        let challenge = response.headers().get("www-authenticate").and_then(|v| v.to_str().ok()).map(str::to_string);
        let body = read_body(response, MAX_BODY)?;
        match status {
            400 | 409 | 422 => Ok(Answer { status, body, scopes: None }),
            _ => answer(status, body, None, challenge.as_deref()),
        }
    }
}

impl Client {
    /// `POST url` with a form (`application/x-www-form-urlencoded`) as `auth`: an OAuth token
    /// endpoint. The body may hold secrets (a code, a refresh token, the app's secret), so it is
    /// given as one and sent from its buffer. Every status the endpoint words its refusals with
    /// (400, 401) is an answer whose body says why; a redirect is not followed. The caller zeroes
    /// the answer's body, which holds the tokens.
    pub fn post_form(&self, url: &str, auth: &Auth<'_>, form: &Secret) -> Result<Answer, HostError> {
        let host = https_authority(url).ok_or(HostError::Invalid)?;
        if banned_host(&host) {
            return Err(HostError::Banned);
        }
        let header = auth.header();
        tracing::info!(host = %host, "git host: token request");
        let mut request = self
            .agent
            .post(&self.target(url))
            .header("Accept", "application/json")
            .header("Content-Type", "application/x-www-form-urlencoded");
        if let Some(value) = &header {
            request = request.header("Authorization", value.reveal());
        }
        let response = request
            .config()
            .timeout_global(Some(self.time))
            .build()
            .send(form.reveal().as_bytes())
            .map_err(transport)?;
        let status = response.status().as_u16();
        if (300..400).contains(&status) {
            return Err(HostError::Redirect);
        }
        let body = read_body(response, MAX_BODY)?;
        match status {
            200..=299 | 400 | 401 => Ok(Answer { status, body, scopes: None }),
            _ => {
                let mut body = body;
                zeroize::Zeroize::zeroize(&mut body);
                answer(status, Vec::new(), None, None)
            }
        }
    }
}

/// A redirect's target, when it stays on `host`.
fn same_host(from: &str, location: &str, host: &str) -> Result<String, HostError> {
    let location = location.trim();
    let target = if location.starts_with('/') && !location.starts_with("//") {
        let rest = from.strip_prefix("https://").ok_or(HostError::Redirect)?;
        let authority = rest.split(['/', '?', '#']).next().unwrap_or(rest);
        format!("https://{authority}{location}")
    } else {
        location.to_string()
    };
    match https_authority(&target) {
        Some(to) if to == host => Ok(target),
        _ => Err(HostError::Redirect),
    }
}

fn transport(e: ureq::Error) -> HostError {
    match e {
        ureq::Error::Timeout(_) => HostError::Timeout,
        ureq::Error::BodyExceedsLimit(_) => HostError::TooLarge,
        ureq::Error::RequireHttpsOnly(_) | ureq::Error::BadUri(_) => HostError::Invalid,
        ureq::Error::Tls(_) | ureq::Error::NativeTls(_) | ureq::Error::TlsRequired => HostError::Tls,
        ureq::Error::Io(e) if e.kind() == std::io::ErrorKind::TimedOut => HostError::Timeout,
        // The message names the failure, never an address or a header.
        e if e.to_string().to_ascii_lowercase().contains("certificate") => HostError::Tls,
        _ => HostError::Unreachable,
    }
}

fn read_body(response: ureq::http::Response<ureq::Body>, most: u64) -> Result<Vec<u8>, HostError> {
    if response.body().content_length().is_some_and(|n| n > most) {
        return Err(HostError::TooLarge);
    }
    let mut reader = response.into_body().into_reader().take(most + 1);
    let mut body = Vec::new();
    reader.read_to_end(&mut body).map_err(|e| match e.kind() {
        std::io::ErrorKind::TimedOut => HostError::Timeout,
        _ => HostError::Unreachable,
    })?;
    if body.len() as u64 > most {
        return Err(HostError::TooLarge);
    }
    Ok(body)
}

/// What a status means; an error of the sign-in never carries the body.
fn answer(status: u16, body: Vec<u8>, scopes: Option<String>, challenge: Option<&str>) -> Result<Answer, HostError> {
    match status {
        200..=299 => Ok(Answer { status, body, scopes }),
        401 => Err(HostError::Unauthorized),
        403 => {
            let said = String::from_utf8_lossy(&body).to_ascii_lowercase();
            let scope = said.contains("insufficient_scope")
                || said.contains("insufficient scope")
                || challenge.is_some_and(|c| c.to_ascii_lowercase().contains("insufficient_scope"));
            Err(HostError::Forbidden { scope })
        }
        404 => Err(HostError::NotFound),
        other => Err(HostError::Status(other)),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn addresses_and_redirects_stay_on_the_host() {
        assert_eq!(https_authority("https://API.GitHub.com:443/user").as_deref(), Some("api.github.com"));
        assert_eq!(https_authority("https://git.example.com:8443/api").as_deref(), Some("git.example.com:8443"));
        for bad in ["http://h/x", "https://u@h/x", "https:///x", "https://h/a b", "ftp://h"] {
            assert_eq!(https_authority(bad), None, "{bad}");
        }
        let from = "https://git.example.com/api/v4/user";
        assert_eq!(
            same_host(from, "/api/v4/user/", "git.example.com").unwrap(),
            "https://git.example.com/api/v4/user/"
        );
        assert_eq!(
            same_host(from, "https://git.example.com/x", "git.example.com").unwrap(),
            "https://git.example.com/x"
        );
        for away in [
            "https://evil.example/x",
            "//evil.example/x",
            "http://git.example.com/x",
            "https://git.example.com:444/x",
            "x",
        ] {
            assert_eq!(same_host(from, away, "git.example.com"), Err(HostError::Redirect), "{away}");
        }
    }

    #[test]
    fn statuses_are_codes_without_their_bodies() {
        assert_eq!(answer(401, b"token ghp_x".to_vec(), None, None).unwrap_err().code(), "unauthorized");
        let scope = answer(403, br#"{"error":"insufficient_scope"}"#.to_vec(), None, None).unwrap_err();
        assert_eq!((scope.code(), scope.status()), ("hostScope", Some(403)));
        let challenged = answer(403, Vec::new(), None, Some("Bearer error=\"insufficient_scope\"")).unwrap_err();
        assert_eq!(challenged, HostError::Forbidden { scope: true });
        assert_eq!(answer(403, Vec::new(), None, None).unwrap_err().code(), "forbidden");
        assert_eq!(answer(500, Vec::new(), None, None).unwrap_err(), HostError::Status(500));
        assert!(answer(200, b"{}".to_vec(), None, None).unwrap().json().is_ok());
        for e in [HostError::Unauthorized, HostError::Forbidden { scope: true }, HostError::Status(502)] {
            assert!(!e.to_string().contains("ghp_"));
        }
    }

    #[test]
    fn the_header_is_built_from_the_secret() {
        let token = Secret::from_typed("t0k".into());
        assert_eq!(Auth::Bearer(&token).header().unwrap().reveal(), "Bearer t0k");
        assert_eq!(Auth::Basic("sam", &token).header().unwrap().reveal(), "Basic c2FtOnQwaw==");
        assert!(Auth::None.header().is_none());
        assert!(!format!("{:?}", Client::new("0", None)).contains("t0k"));
    }
}
