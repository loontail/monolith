//! Local pages (spike-s8 §6; ADR 0003 T41): "Open in browser" for an HTML file of a project.
//!
//! A local page is served by the engine's own request handler from a [`LocalFiles`] source
//! (the desktop's is the workspace guard, ADR 0012), never through a folder mapping and never
//! as `file:`. It runs scripts, and it is offline:
//!
//! - its own random `https://<32 hex>.dardanus.test` host per opened folder and run, so nothing
//!   carries over and two folders cannot read each other;
//! - GET and HEAD only, one strict percent-decoding, no separator or drive letter that appears
//!   only after decoding; the source checks the rest;
//! - [`csp`] and the other headers on every answer, refusals included;
//! - every other request of the tab is refused ([`crate::guard`], [`crate::policy::TabScope`]),
//!   and nothing resolves in its environment;
//! - [`START_SCRIPT`] removes WebRTC in every document, which no header or switch stops;
//! - the [`crate::identity::Identity::LocalPages`] identity: InPrivate, no account's cookies.
//!
//! **"Load from the web"** ([`LocalSite::with_web`]) opens the same page again with the web
//! hosts the user named for it: scripts, styles, images, media, fonts and connections from
//! exactly these, over `https` and `wss` on the default port, in an environment of its own that
//! resolves nothing else ([`crate::identity::Identity::LocalWeb`]). Loopback, private and
//! vendor hosts and the app's own cannot be named. Pages, frames, forms and windows stay off.
//!
//! What the CSP stopped is reported to [`REPORT_PATH`], which the handler answers itself, so the
//! user can be told which hosts the page asked for. A report changes nothing.

use std::collections::BTreeSet;
use std::sync::Arc;

use url::Url;

use crate::policy::{BlockReason, LOCAL_PAGE_DOMAIN, UrlPolicy};

/// The largest file served whole.
pub const MAX_FILE: u64 = 32 << 20;

/// Where a page's blocked loads are reported (on its own host; nothing leaves).
pub const REPORT_PATH: &str = "/.dardanus-blocked";
/// The largest report read.
pub const MAX_REPORT: usize = 16 * 1024;
/// The most web hosts one page may be given.
pub const MAX_WEB: usize = 32;

/// Everything from the page's own origin and, for what it loads, the `web` hosts; inline
/// scripts and styles run (a report is often one file); no form target, plugin, base or
/// embedding elsewhere.
pub fn csp(web: &[String]) -> String {
    let https: String = web.iter().map(|h| format!(" https://{h}")).collect();
    let wss: String = web.iter().map(|h| format!(" wss://{h}")).collect();
    format!(
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:{https}; \
         style-src 'self' 'unsafe-inline'{https}; img-src 'self' data: blob:{https}; \
         media-src 'self' data: blob:{https}; font-src 'self' data:{https}; \
         connect-src 'self' data: blob:{https}{wss}; frame-src 'self' data: blob:; \
         worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; \
         form-action 'none'; frame-ancestors 'self'; webrtc 'block'; report-uri {REPORT_PATH}"
    )
}

/// The host a blocked load asked for, from a CSP report's body.
pub fn reported_host(body: &[u8]) -> Option<String> {
    let report: serde_json::Value = serde_json::from_slice(body.get(..MAX_REPORT.min(body.len()))?).ok()?;
    let url = Url::parse(report.get("csp-report")?.get("blocked-uri")?.as_str()?).ok()?;
    matches!(url.scheme(), "http" | "https" | "ws" | "wss").then(|| url.host_str().map(str::to_string))?
}

/// Powerful features are refused before the engine would even ask (all permissions are denied
/// anyway).
pub const PERMISSIONS_POLICY: &str = "camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), \
    serial=(), hid=(), bluetooth=(), midi=(), clipboard-read=(), payment=(), publickey-credentials-get=(), \
    screen-wake-lock=(), local-fonts=()";

/// Runs in every document of the tab before its own scripts, frames included. WebRTC sends
/// packets past the CSP, the request filter and the resolver (spike-s8 §6).
pub const START_SCRIPT: &str = "(() => { for (const n of ['RTCPeerConnection', 'webkitRTCPeerConnection', \
    'RTCDataChannel', 'RTCIceTransport', 'WebTransport', 'RTCIceGatherer', 'RTCQuicTransport']) { \
    try { delete globalThis[n]; } catch {} \
    try { Object.defineProperty(globalThis, n, { value: undefined, writable: false, configurable: false, \
    enumerable: false }); } catch {} } })();";

/// A file read for a page.
#[derive(Debug)]
pub struct LocalFile {
    pub bytes: Vec<u8>,
    /// The media type, with a charset for text.
    pub mime: String,
}

/// Where a page's files come from. Called off the UI thread.
pub trait LocalFiles: Send + Sync {
    /// The file at `path` (decoded, `/`-separated, no leading slash), or `None` for anything
    /// missing, refused or larger than [`MAX_FILE`].
    fn read(&self, path: &str) -> Option<LocalFile>;
}

/// One opened folder: its host and its files.
#[derive(Clone)]
pub struct LocalSite {
    host: Arc<str>,
    files: Arc<dyn LocalFiles>,
    web: Arc<[String]>,
}

impl std::fmt::Debug for LocalSite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LocalSite").finish_non_exhaustive()
    }
}

/// An answer to one request of a local page.
#[derive(Debug, PartialEq, Eq)]
pub struct LocalAnswer {
    pub status: u16,
    pub reason: &'static str,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl LocalAnswer {
    /// The header block (`Name: value` lines).
    pub fn header_block(&self) -> String {
        self.headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect()
    }
}

fn answer(web: &[String], status: u16, reason: &'static str, mime: &str, body: Vec<u8>) -> LocalAnswer {
    let headers = vec![
        ("Content-Type", mime.to_string()),
        ("Content-Security-Policy", csp(web)),
        ("Permissions-Policy", PERMISSIONS_POLICY.to_string()),
        ("X-Content-Type-Options", "nosniff".to_string()),
        ("Cross-Origin-Resource-Policy", "same-origin".to_string()),
        ("Cross-Origin-Opener-Policy", "same-origin".to_string()),
        ("Referrer-Policy", "no-referrer".to_string()),
        ("X-DNS-Prefetch-Control", "off".to_string()),
        ("Cache-Control", "no-store".to_string()),
    ];
    LocalAnswer { status, reason, headers, body }
}

/// A refusal: the same headers, no body, no reason a page could tell apart.
pub fn not_found() -> LocalAnswer {
    answer(&[], 404, "Not Found", "text/plain; charset=utf-8", Vec::new())
}

impl LocalSite {
    /// A new site with a random host.
    pub fn new(files: Arc<dyn LocalFiles>) -> Option<LocalSite> {
        let mut raw = [0u8; 16];
        getrandom::fill(&mut raw).ok()?;
        let hex: String = raw.iter().map(|b| format!("{b:02x}")).collect();
        Some(LocalSite { host: format!("{hex}.{LOCAL_PAGE_DOMAIN}").into(), files, web: Arc::default() })
    }

    /// The same site with the web hosts the user named ("Load from the web"); none: offline
    /// again. `None` when one may not be named.
    pub fn with_web(&self, policy: &UrlPolicy, hosts: &[String]) -> Result<LocalSite, BlockReason> {
        let hosts: BTreeSet<&String> = hosts.iter().collect();
        if hosts.len() > MAX_WEB {
            return Err(BlockReason::Invalid);
        }
        for host in &hosts {
            policy.allows_local_web(host)?;
        }
        Ok(LocalSite { web: hosts.into_iter().cloned().collect(), ..self.clone() })
    }

    /// The web hosts this site's pages may load from.
    pub fn web(&self) -> &[String] {
        &self.web
    }

    /// A report of a blocked load (the handler reads it and answers with nothing).
    pub fn is_report(&self, method: &str, url: &Url) -> bool {
        method == "POST" && url.path() == REPORT_PATH && self.owns(url)
    }

    fn owns(&self, url: &Url) -> bool {
        url.host_str() == Some(&self.host) && url.scheme() == "https" && url.port().is_none()
    }

    pub fn host(&self) -> &str {
        &self.host
    }

    /// The address of a file in the folder (`path` with `/`, no leading slash).
    pub fn url(&self, path: &str) -> Option<Url> {
        let mut url = Url::parse(&format!("https://{}/", self.host)).ok()?;
        url.path_segments_mut().ok()?.clear().extend(path.split('/'));
        Some(url)
    }

    /// Answers one request (blocking: file IO).
    pub fn answer(&self, method: &str, url: &Url) -> LocalAnswer {
        let web = &self.web;
        if !self.owns(url) {
            return not_found();
        }
        if self.is_report(method, url) {
            return answer(web, 204, "No Content", "text/plain; charset=utf-8", Vec::new());
        }
        if method != "GET" && method != "HEAD" {
            let mut a = answer(web, 405, "Method Not Allowed", "text/plain; charset=utf-8", Vec::new());
            a.headers.push(("Allow", "GET, HEAD".to_string()));
            return a;
        }
        let Some(path) = file_path(url.path()) else { return not_found() };
        let Some(file) = self.files.read(&path) else { return not_found() };
        if file.bytes.len() as u64 > MAX_FILE {
            return not_found();
        }
        let body = if method == "HEAD" { Vec::new() } else { file.bytes };
        answer(web, 200, "OK", &file.mime, body)
    }
}

/// A URL path as a relative file path: decoded once and strictly, segment by segment; `None`
/// for a segment that would mean something else than its text (a separator, a colon, a dot
/// segment, a control character). A path ending in `/` names its `index.html`.
pub fn file_path(url_path: &str) -> Option<String> {
    let rest = url_path.strip_prefix('/')?;
    let mut out: Vec<String> = Vec::new();
    let segments: Vec<&str> = rest.split('/').collect();
    for (i, raw) in segments.iter().enumerate() {
        if raw.is_empty() {
            // Only the last one may be empty (a folder).
            if i + 1 != segments.len() {
                return None;
            }
            out.push("index.html".to_string());
            continue;
        }
        let segment = percent_decode(raw)?;
        let bad = segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment
                .chars()
                .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'));
        if bad {
            return None;
        }
        out.push(segment);
    }
    Some(out.join("/"))
}

/// Strict percent-decoding to UTF-8.
fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let pair = b.get(i + 1..i + 3)?;
            if !pair.iter().all(u8::is_ascii_hexdigit) {
                return None;
            }
            out.push(u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::collections::HashMap;

    use super::*;

    /// Files in memory.
    pub(crate) struct Fake(pub HashMap<&'static str, &'static str>);

    impl LocalFiles for Fake {
        fn read(&self, path: &str) -> Option<LocalFile> {
            let text = self.0.get(path)?;
            let mime = match path.rsplit('.').next() {
                Some("html") => "text/html; charset=utf-8",
                Some("js") => "text/javascript; charset=utf-8",
                _ => "text/plain; charset=utf-8",
            };
            Some(LocalFile { bytes: text.as_bytes().to_vec(), mime: mime.to_string() })
        }
    }

    fn site() -> LocalSite {
        let files = HashMap::from([
            ("index.html", "<h1>x</h1>"),
            ("sub/index.html", "sub"),
            ("a b.html", "spaces"),
            ("\u{444}.html", "\u{444}"),
        ]);
        LocalSite::new(Arc::new(Fake(files))).unwrap()
    }

    #[test]
    fn every_site_has_its_own_random_host() {
        let (a, b) = (site(), site());
        assert_ne!(a.host(), b.host());
        let label = a.host().strip_suffix(".dardanus.test").unwrap();
        assert_eq!(label.len(), 32);
        assert!(label.bytes().all(|c| c.is_ascii_hexdigit()));
        assert!(!format!("{a:?}").contains(a.host()), "the host is not logged");
    }

    #[test]
    fn files_are_served_with_the_guarding_headers() {
        let s = site();
        for (path, body) in [
            ("index.html", "<h1>x</h1>"),
            ("sub/index.html", "sub"),
            ("a b.html", "spaces"),
            ("\u{444}.html", "\u{444}"),
        ] {
            let url = s.url(path).unwrap();
            assert_eq!(file_path(url.path()).as_deref(), Some(path));
            let a = s.answer("GET", &url);
            assert_eq!((a.status, a.body.as_slice()), (200, body.as_bytes()), "{path}");
        }
        let root = s.url("").unwrap();
        for (url, status) in [(root.clone(), 200), (root.join("sub/").unwrap(), 200), (root.join("nope").unwrap(), 404)]
        {
            assert_eq!(s.answer("GET", &url).status, status, "{url}");
        }
        let answers = [
            s.answer("GET", &root),
            s.answer("HEAD", &root),
            s.answer("POST", &root),
            s.answer("GET", &s.url("no").unwrap()),
        ];
        assert_eq!(answers.iter().map(|a| a.status).collect::<Vec<_>>(), [200, 200, 405, 404]);
        assert!(answers[1].body.is_empty() && answers[2].body.is_empty() && answers[3].body.is_empty());
        for a in &answers {
            let block = a.header_block();
            for header in [
                "Content-Security-Policy: default-src 'self'",
                "X-Content-Type-Options: nosniff",
                "Cross-Origin-Resource-Policy: same-origin",
                "Cache-Control: no-store",
                "Referrer-Policy: no-referrer",
            ] {
                assert!(block.contains(header), "{header}");
            }
            assert!(!block.contains("Access-Control-Allow-Origin"));
        }
        // Another host, scheme or port is not this site.
        for other in
            ["https://other.dardanus.test/", &format!("http://{}/", s.host()), &format!("https://{}:1/", s.host())]
        {
            assert_eq!(s.answer("GET", &Url::parse(other).unwrap()).status, 404, "{other}");
        }
    }

    #[test]
    fn paths_cannot_leave_the_folder() {
        for bad in [
            "",
            "x",
            "/..",
            "/%2e%2e/x",
            "/a/../../x",
            "/..%2f..%2fx",
            "/..%5cx",
            "/a%2fb",
            "/a%5cb",
            "/a\\b",
            "/C:/Windows/win.ini",
            "/C%3A/x",
            "/index.html::$DATA",
            "//server/share/x",
            "/a//b",
            "/%00",
            "/a%0d%0ab",
            "/%zz",
            "/%e2%82",
            "/./x",
            "/a?b|c",
        ] {
            assert_eq!(file_path(bad), None, "{bad:?}");
        }
        assert_eq!(file_path("/").as_deref(), Some("index.html"));
        assert_eq!(file_path("/a/b/").as_deref(), Some("a/b/index.html"));
        // Decoded once: the second layer stays text.
        assert_eq!(file_path("/a%252e%252e").as_deref(), Some("a%2e%2e"));
    }

    #[test]
    fn the_csp_names_no_other_origin_and_no_eval() {
        let offline = csp(&[]);
        for source in offline.split(['\u{20}', ';']) {
            assert!(!source.contains("://") && source != "*" && source != "http:" && source != "https:", "{source}");
        }
        assert!(!offline.contains("'unsafe-eval'"));
        for d in ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "connect-src 'self'"] {
            assert!(offline.contains(d), "{d}");
        }
        assert!(!offline.contains('\n') && !PERMISSIONS_POLICY.contains('\n') && !START_SCRIPT.contains('\n'));
    }

    #[test]
    fn load_from_the_web_names_exactly_the_hosts() {
        let s = site();
        let policy = UrlPolicy::default();
        let hosts = ["fonts.example".to_string(), "cdn.example".to_string(), "cdn.example".to_string()];
        let web = s.with_web(&policy, &hosts).unwrap();
        assert_eq!((web.host(), web.web()), (s.host(), &["cdn.example".to_string(), "fonts.example".to_string()][..]));
        assert!(s.web().is_empty(), "the offline site stays offline");
        let policy_of = |s: &LocalSite| {
            let a = s.answer("GET", &s.url("index.html").unwrap());
            a.headers.into_iter().find(|(k, _)| *k == "Content-Security-Policy").unwrap().1
        };
        let directives: Vec<String> = policy_of(&web).split("; ").map(str::to_string).collect();
        let of = |name: &str| directives.iter().find(|d| d.starts_with(name)).unwrap().as_str();
        for name in ["script-src", "style-src", "img-src", "media-src", "font-src", "connect-src"] {
            assert!(of(name).contains(" https://cdn.example https://fonts.example"), "{name}: {}", of(name));
        }
        assert!(of("connect-src").ends_with(" wss://cdn.example wss://fonts.example"));
        for name in ["default-src", "frame-src", "worker-src", "manifest-src", "object-src", "form-action", "base-uri"]
        {
            assert!(!of(name).contains("example"), "{}", of(name));
        }
        assert_eq!(policy_of(&s), csp(&[]));
        assert_eq!(policy_of(&web.with_web(&policy, &[]).unwrap()), csp(&[]), "off again");
        for bad in ["localhost", "127.0.0.1", "claude.ai", "x.example; script-src *", "nas.local", "X.example"] {
            assert!(s.with_web(&policy, &[bad.to_string()]).is_err(), "{bad}");
        }
        let many: Vec<String> = (0..=MAX_WEB).map(|n| format!("h{n}.example")).collect();
        assert!(s.with_web(&policy, &many).is_err());
    }

    #[test]
    fn reports_name_a_host_and_nothing_else() {
        let body = |uri: &str| format!(r#"{{"csp-report":{{"blocked-uri":"{uri}","document-uri":"x"}}}}"#);
        let host = |uri: &str| reported_host(body(uri).as_bytes());
        assert_eq!(host("https://cdn.example/a/b.js?x=1").as_deref(), Some("cdn.example"));
        assert_eq!(host("wss://live.example/s").as_deref(), Some("live.example"));
        for none in ["inline", "eval", "data", "blob", "about:blank", "file:///C:/x", ""] {
            assert_eq!(host(none), None, "{none:?}");
        }
        for junk in ["", "{", "[]", r#"{"csp-report":1}"#] {
            assert_eq!(reported_host(junk.as_bytes()), None);
        }
        assert_eq!(reported_host(body(&format!("https://cdn.example/{}", "a".repeat(MAX_REPORT))).as_bytes()), None);
        let s = site();
        let report = s.url(".dardanus-blocked").unwrap();
        assert_eq!(report.path(), REPORT_PATH);
        assert!(s.is_report("POST", &report) && !s.is_report("GET", &report));
        assert_eq!(s.answer("POST", &report).status, 204);
        assert_eq!(s.answer("GET", &report).status, 404, "and no file of that name");
        assert!(!s.is_report("POST", &Url::parse("https://other.dardanus.test/.dardanus-blocked").unwrap()));
    }
}
