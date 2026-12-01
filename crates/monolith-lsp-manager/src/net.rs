//! The manager's only network client. The MCP registry client shares it
//! ([`Fetcher::for_registries`]): the same checks, plus plain `http://` to this computer.
//!
//! - HTTPS only, over the OS TLS stack through native-tls (SChannel on Windows, Security.framework
//!   on macOS) with the system's roots;
//!   no cookies, no compression, a plain `Monolith/<version>` user agent, no other headers
//!   besides `Accept`.
//! - Redirects are followed here, not by the client: at most [`MAX_REDIRECTS`] hops, each
//!   target checked like the first URL (https, a host of the entry's list, never a banned
//!   host). A redirect to `http://` or to another host is refused before it is requested.
//! - Size caps (the catalog's exact size, or a cap for metadata) and a time cap per fetch.
//! - Every call takes a [`Grant`]: a click or the opt-in scheduled check (grant.rs).
//!
//! Nothing here logs a URL: GitHub's asset redirects carry signed query strings.
//! Logs name the host and the grant only.

use std::io::{Read, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use ureq::Agent;
use ureq::tls::{Certificate, RootCerts, TlsConfig, TlsProvider};

use crate::catalog::{authority_host, banned_host, https_host};
use crate::grant::Grant;

/// Redirect hops per fetch (GitHub's release downloads need one).
pub const MAX_REDIRECTS: usize = 5;
/// The time cap of one metadata request (API records, checksum files, signatures).
pub const METADATA_TIME: Duration = Duration::from_secs(60);
/// The size cap of one metadata response.
pub const METADATA_BYTES: u64 = 4 << 20;
/// The time cap of one download.
pub const DOWNLOAD_TIME: Duration = Duration::from_secs(30 * 60);

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum NetError {
    #[error("only https:// URLs are fetched")]
    NotHttps,
    #[error("{0} is not one of this server's hosts")]
    HostNotAllowed(String),
    #[error("{0} is never contacted")]
    Banned(String),
    #[error("the server sent a redirect that cannot be followed")]
    BadRedirect,
    #[error("too many redirects")]
    TooManyRedirects,
    #[error("the server answered HTTP {0}")]
    Status(u16),
    #[error("the download is larger than {0} bytes")]
    TooLarge(u64),
    #[error("the download ended early ({got} of {expected} bytes)")]
    Truncated { got: u64, expected: u64 },
    #[error("the download took too long")]
    Timeout,
    #[error("cancelled")]
    Cancelled,
    #[error("the connection failed: {0}")]
    Transport(String),
    #[error("cannot write the download: {0}")]
    Io(String),
}

impl NetError {
    /// A stable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            NetError::NotHttps => "notHttps",
            NetError::HostNotAllowed(_) => "hostNotAllowed",
            NetError::Banned(_) => "bannedHost",
            NetError::BadRedirect => "badRedirect",
            NetError::TooManyRedirects => "tooManyRedirects",
            NetError::Status(_) => "httpStatus",
            NetError::TooLarge(_) => "tooLarge",
            NetError::Truncated { .. } => "truncated",
            NetError::Timeout => "timeout",
            NetError::Cancelled => "cancelled",
            NetError::Transport(_) => "network",
            NetError::Io(_) => "io",
        }
    }
}

/// Caps of one fetch.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// More bytes than this fail the fetch.
    pub max_bytes: u64,
    /// The exact size the body must have (the catalog's size), when known.
    pub expected: Option<u64>,
    /// The whole fetch, redirects included.
    pub total: Duration,
}

impl Limits {
    pub fn metadata() -> Limits {
        Limits { max_bytes: METADATA_BYTES, expected: None, total: METADATA_TIME }
    }

    pub fn download(size: u64) -> Limits {
        Limits { max_bytes: size, expected: Some(size), total: DOWNLOAD_TIME }
    }
}

/// Checks a URL before any request: https, a host of `hosts`, never a banned host.
pub fn check_url(url: &str, hosts: &[String]) -> Result<String, NetError> {
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(NetError::BadRedirect);
    }
    let host = https_host(url).ok_or(NetError::NotHttps)?;
    if banned_host(&host) {
        return Err(NetError::Banned(host));
    }
    if !hosts.iter().any(|h| h.eq_ignore_ascii_case(&host)) {
        return Err(NetError::HostNotAllowed(host));
    }
    Ok(host)
}

/// The hosts a plain `http://` request may name (with any port): this computer only.
pub fn is_loopback(host: &str) -> bool {
    let name = match host.strip_prefix('[') {
        Some(v6) => v6.split(']').next().unwrap_or(v6),
        None => host.split(':').next().unwrap_or(host),
    };
    matches!(name, "localhost" | "127.0.0.1" | "::1")
}

/// [`check_url`] for a client that may also use plain `http://` on this computer.
pub fn check_registry_url(url: &str, hosts: &[String]) -> Result<String, NetError> {
    let Some(rest) = url.strip_prefix("http://") else { return check_url(url, hosts) };
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(NetError::BadRedirect);
    }
    let host = authority_host(rest, "80").ok_or(NetError::NotHttps)?;
    if !is_loopback(&host) {
        return Err(NetError::NotHttps);
    }
    if !hosts.iter().any(|h| h.eq_ignore_ascii_case(&host)) {
        return Err(NetError::HostNotAllowed(host));
    }
    Ok(host)
}

/// Where a redirect from `from` to `location` goes, if it is a URL at all. A plain `http://`
/// target is checked by the caller's URL check (it passes only on this computer).
fn redirect_target(from: &str, location: &str) -> Result<String, NetError> {
    let location = location.trim();
    if location.starts_with("https://") {
        return Ok(location.to_string());
    }
    let plain = from.starts_with("http://");
    if location.starts_with("http://") {
        return if plain { Ok(location.to_string()) } else { Err(NetError::NotHttps) };
    }
    let scheme = if plain { "http://" } else { "https://" };
    if let Some(rest) = location.strip_prefix("//") {
        return Ok(format!("{scheme}{rest}"));
    }
    if location.starts_with('/') {
        let rest = from.strip_prefix(scheme).ok_or(NetError::NotHttps)?;
        let authority = rest.split(['/', '?', '#']).next().unwrap_or(rest);
        return Ok(format!("{scheme}{authority}{location}"));
    }
    Err(if location.contains("://") { NetError::NotHttps } else { NetError::BadRedirect })
}

/// The HTTP client. Creating one makes no request.
pub struct Fetcher {
    agent: Agent,
    /// For plain `http://` on this computer (registries only): no proxy.
    loopback: Option<Agent>,
    /// Who asks, in log lines.
    what: &'static str,
    requests: Arc<AtomicU64>,
}

impl std::fmt::Debug for Fetcher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Fetcher").field("requests", &self.requests()).finish()
    }
}

impl Fetcher {
    /// The client with the system's root certificates. `version` goes into the user agent.
    pub fn new(version: &str) -> Fetcher {
        Fetcher::build(version, RootCerts::PlatformVerifier, true)
    }

    /// Tests only: trusts exactly `ca_der` (the fixture server's test CA) and ignores proxy
    /// variables. Nothing else differs from [`Fetcher::new`]: https only, the same checks.
    #[doc(hidden)]
    pub fn with_test_root(version: &str, ca_der: &[u8]) -> Fetcher {
        let root = Certificate::from_der(ca_der).to_owned();
        Fetcher::build(version, RootCerts::Specific(Arc::new(vec![root])), false)
    }

    /// The MCP registry client: as [`Fetcher::new`], and plain `http://` to this
    /// computer for a registry the user runs on it. Nothing else differs.
    pub fn for_registries(version: &str) -> Fetcher {
        let mut f = Fetcher::new(version);
        f.what = "mcp registries";
        f.loopback = Some(
            Agent::config_builder()
                .https_only(false)
                .max_redirects(0)
                .http_status_as_error(false)
                .proxy(None)
                .user_agent(format!("Monolith/{version}"))
                .max_response_header_size(64 << 10)
                .timeout_connect(Some(Duration::from_secs(10)))
                .timeout_recv_response(Some(Duration::from_secs(60)))
                .build()
                .new_agent(),
        );
        f
    }

    fn build(version: &str, roots: RootCerts, env_proxy: bool) -> Fetcher {
        let tls = TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(roots).build();
        let builder = Agent::config_builder()
            .tls_config(tls)
            .https_only(true)
            .max_redirects(0)
            .http_status_as_error(false)
            .user_agent(format!("Monolith/{version}"))
            .max_response_header_size(64 << 10)
            .timeout_connect(Some(Duration::from_secs(30)))
            .timeout_recv_response(Some(Duration::from_secs(60)));
        let builder = if env_proxy { builder } else { builder.proxy(None) };
        Fetcher {
            agent: builder.build().new_agent(),
            loopback: None,
            what: "language servers",
            requests: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Requests made so far (each redirect hop counts).
    pub fn requests(&self) -> u64 {
        self.requests.load(Ordering::Relaxed)
    }

    /// Fetches `url` into `out`, following redirects within `hosts`. `progress` gets the bytes
    /// so far and the expected total; `cancel` stops the fetch between reads. Returns the
    /// number of bytes written.
    #[allow(clippy::too_many_arguments)]
    pub fn get(
        &self,
        grant: &dyn Grant,
        url: &str,
        hosts: &[String],
        limits: &Limits,
        out: &mut dyn Write,
        progress: &mut dyn FnMut(u64, Option<u64>),
        cancel: &AtomicBool,
    ) -> Result<u64, NetError> {
        let started = Instant::now();
        let mut current = url.to_string();
        for _hop in 0..=MAX_REDIRECTS {
            let (host, agent) = match &self.loopback {
                Some(plain) => {
                    let host = check_registry_url(&current, hosts)?;
                    (host, if current.starts_with("http://") { plain } else { &self.agent })
                }
                None => (check_url(&current, hosts)?, &self.agent),
            };
            if cancel.load(Ordering::Relaxed) {
                return Err(NetError::Cancelled);
            }
            let remaining = limits.total.checked_sub(started.elapsed()).ok_or(NetError::Timeout)?;
            self.requests.fetch_add(1, Ordering::Relaxed);
            tracing::info!(host = %host, grant = grant.label(), "{}: request", self.what);
            let response = agent
                .get(&current)
                .header("Accept", "*/*")
                .config()
                .timeout_global(Some(remaining))
                .build()
                .call()
                .map_err(transport)?;
            let status = response.status().as_u16();
            match status {
                200 => return read_body(response, limits, started, out, progress, cancel),
                301 | 302 | 303 | 307 | 308 => {
                    let location = response
                        .headers()
                        .get("location")
                        .and_then(|v| v.to_str().ok())
                        .ok_or(NetError::BadRedirect)?
                        .to_string();
                    current = redirect_target(&current, &location)?;
                }
                code => return Err(NetError::Status(code)),
            }
        }
        Err(NetError::TooManyRedirects)
    }

    /// A small response in memory (API records, checksum files, signatures).
    pub fn get_bytes(&self, grant: &dyn Grant, url: &str, hosts: &[String]) -> Result<Vec<u8>, NetError> {
        let mut buf = Vec::new();
        let never = AtomicBool::new(false);
        self.get(grant, url, hosts, &Limits::metadata(), &mut buf, &mut |_, _| {}, &never)?;
        Ok(buf)
    }
}

fn transport(e: ureq::Error) -> NetError {
    match e {
        ureq::Error::Timeout(_) => NetError::Timeout,
        ureq::Error::RequireHttpsOnly(_) => NetError::NotHttps,
        ureq::Error::BodyExceedsLimit(n) => NetError::TooLarge(n),
        // The message names the failure, never the URL (ureq's errors carry none here).
        e => NetError::Transport(e.to_string()),
    }
}

fn read_body(
    response: ureq::http::Response<ureq::Body>,
    limits: &Limits,
    started: Instant,
    out: &mut dyn Write,
    progress: &mut dyn FnMut(u64, Option<u64>),
    cancel: &AtomicBool,
) -> Result<u64, NetError> {
    let declared = response.body().content_length();
    if let Some(n) = declared {
        if n > limits.max_bytes {
            return Err(NetError::TooLarge(limits.max_bytes));
        }
        if let Some(e) = limits.expected
            && n != e
        {
            return Err(if n > e { NetError::TooLarge(e) } else { NetError::Truncated { got: n, expected: e } });
        }
    }
    let total = limits.expected.or(declared);
    let mut reader = response.into_body().into_reader();
    let mut buf = vec![0u8; 64 << 10];
    let mut got: u64 = 0;
    progress(0, total);
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(NetError::Cancelled);
        }
        if started.elapsed() > limits.total {
            return Err(NetError::Timeout);
        }
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) if e.kind() == std::io::ErrorKind::TimedOut => return Err(NetError::Timeout),
            Err(_) => {
                return Err(NetError::Truncated { got, expected: total.unwrap_or(got) });
            }
        };
        got += n as u64;
        if got > limits.max_bytes {
            return Err(NetError::TooLarge(limits.max_bytes));
        }
        out.write_all(&buf[..n]).map_err(|e| NetError::Io(e.to_string()))?;
        progress(got, total);
    }
    if let Some(e) = total
        && got != e
    {
        return Err(if got < e { NetError::Truncated { got, expected: e } } else { NetError::TooLarge(e) });
    }
    Ok(got)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn hosts(list: &[&str]) -> Vec<String> {
        list.iter().map(|h| (*h).to_string()).collect()
    }

    #[test]
    fn urls_are_checked_before_any_request() {
        let gh = hosts(&["github.com", "release-assets.githubusercontent.com"]);
        assert_eq!(check_url("https://github.com/a/b/releases/download/x/y.zip", &gh), Ok("github.com".into()));
        assert_eq!(check_url("https://GitHub.com:443/a", &gh), Ok("github.com".into()));
        assert_eq!(check_url("http://github.com/a", &gh), Err(NetError::NotHttps));
        assert_eq!(check_url("ftp://github.com/a", &gh), Err(NetError::NotHttps));
        assert_eq!(check_url("https://evil.example/a", &gh), Err(NetError::HostNotAllowed("evil.example".into())));
        assert_eq!(
            check_url("https://github.com:8443/a", &gh),
            Err(NetError::HostNotAllowed("github.com:8443".into()))
        );
        assert_eq!(check_url("https://user@github.com/a", &gh), Err(NetError::NotHttps));
        assert_eq!(check_url("https://github.com/a b", &gh), Err(NetError::BadRedirect));
        // The AI vendors' hosts are banned whatever the list says.
        let bad = hosts(&["api.anthropic.com", "claude.ai", "api.openai.com"]);
        for url in
            ["https://api.anthropic.com/v1", "https://claude.ai/x", "https://api.openai.com/v1", "https://chatgpt.com/"]
        {
            assert!(
                matches!(check_url(url, &bad), Err(NetError::Banned(_)) | Err(NetError::HostNotAllowed(_))),
                "{url}"
            );
        }
        assert!(matches!(check_url("https://api.anthropic.com/v1", &bad), Err(NetError::Banned(_))));
    }

    #[test]
    fn redirects_resolve_only_to_https() {
        let from = "https://github.com/o/r/releases/download/t/a.zip";
        assert_eq!(
            redirect_target(from, "https://release-assets.githubusercontent.com/x?sig=1").unwrap(),
            "https://release-assets.githubusercontent.com/x?sig=1"
        );
        assert_eq!(redirect_target(from, "/o/r/other").unwrap(), "https://github.com/o/r/other");
        assert_eq!(
            redirect_target(from, "//objects.githubusercontent.com/y").unwrap(),
            "https://objects.githubusercontent.com/y"
        );
        assert_eq!(redirect_target(from, "http://release-assets.githubusercontent.com/x"), Err(NetError::NotHttps));
        assert_eq!(redirect_target(from, "file:///C:/x"), Err(NetError::NotHttps));
        assert_eq!(redirect_target(from, "relative/path"), Err(NetError::BadRedirect));
        // From plain http on this computer, a redirect keeps its scheme; the URL check decides.
        let local = "http://127.0.0.1:9000/v0.1/servers";
        assert_eq!(redirect_target(local, "/other").unwrap(), "http://127.0.0.1:9000/other");
        assert_eq!(redirect_target(local, "http://evil.example/x").unwrap(), "http://evil.example/x");
    }

    /// The registry client's URL check: https as ever, plain http on this computer only.
    #[test]
    fn plain_http_reaches_only_this_computer() {
        let list = hosts(&["127.0.0.1:9000", "localhost:9000", "[::1]:9000", "registry.example", "evil.example"]);
        for ok in ["http://127.0.0.1:9000/v0.1/servers?x=1", "http://localhost:9000/", "http://[::1]:9000/"] {
            assert!(check_registry_url(ok, &list).is_ok(), "{ok}");
            assert_eq!(check_url(ok, &list), Err(NetError::NotHttps), "the other clients stay https-only");
        }
        assert_eq!(check_registry_url("https://registry.example/v0.1", &list), Ok("registry.example".into()));
        for bad in [
            "http://registry.example/",
            "http://127.0.0.1.evil.example/",
            "http://evil.example/",
            "http://u@127.0.0.1:9000/",
            "ftp://127.0.0.1:9000/",
        ] {
            assert_eq!(check_registry_url(bad, &list), Err(NetError::NotHttps), "{bad}");
        }
        assert_eq!(
            check_registry_url("http://127.0.0.1:9001/", &list),
            Err(NetError::HostNotAllowed("127.0.0.1:9001".into()))
        );
        assert!(matches!(
            check_registry_url("https://api.anthropic.com/mcp-registry", &list),
            Err(NetError::Banned(_))
        ));
        assert!(Fetcher::new("0").loopback.is_none() && Fetcher::for_registries("0").loopback.is_some());
        assert_eq!(Fetcher::for_registries("0").requests(), 0, "creating a client makes no request");
    }
}
