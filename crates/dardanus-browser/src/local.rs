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
//! - [`CSP`] and the other headers on every answer, refusals included;
//! - every other request of the tab is refused ([`crate::guard`], [`crate::policy::TabScope`]),
//!   and nothing resolves in its environment;
//! - [`START_SCRIPT`] removes WebRTC in every document, which no header or switch stops;
//! - the [`crate::identity::Identity::LocalPages`] identity: InPrivate, no account's cookies.

use std::sync::Arc;

use url::Url;

use crate::policy::LOCAL_PAGE_DOMAIN;

/// The largest file served whole.
pub const MAX_FILE: u64 = 32 << 20;

/// Everything from the page's own origin; inline scripts and styles run (a report is often
/// one file); no form target, plugin, base or embedding elsewhere.
pub const CSP: &str = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; \
    style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; \
    font-src 'self' data:; connect-src 'self' data: blob:; frame-src 'self' data: blob:; \
    worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; \
    form-action 'none'; frame-ancestors 'self'; webrtc 'block'";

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

fn answer(status: u16, reason: &'static str, mime: &str, body: Vec<u8>) -> LocalAnswer {
    let headers = vec![
        ("Content-Type", mime.to_string()),
        ("Content-Security-Policy", CSP.to_string()),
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
    answer(404, "Not Found", "text/plain; charset=utf-8", Vec::new())
}

impl LocalSite {
    /// A new site with a random host.
    pub fn new(files: Arc<dyn LocalFiles>) -> Option<LocalSite> {
        let mut raw = [0u8; 16];
        getrandom::fill(&mut raw).ok()?;
        let hex: String = raw.iter().map(|b| format!("{b:02x}")).collect();
        Some(LocalSite { host: format!("{hex}.{LOCAL_PAGE_DOMAIN}").into(), files })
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
        if url.host_str() != Some(&self.host) || url.scheme() != "https" || url.port().is_some() {
            return not_found();
        }
        if method != "GET" && method != "HEAD" {
            let mut a = answer(405, "Method Not Allowed", "text/plain; charset=utf-8", Vec::new());
            a.headers.push(("Allow", "GET, HEAD".to_string()));
            return a;
        }
        let Some(path) = file_path(url.path()) else { return not_found() };
        let Some(file) = self.files.read(&path) else { return not_found() };
        if file.bytes.len() as u64 > MAX_FILE {
            return not_found();
        }
        let body = if method == "HEAD" { Vec::new() } else { file.bytes };
        answer(200, "OK", &file.mime, body)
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
        for source in CSP.split(['\u{20}', ';']) {
            assert!(!source.contains("://") && source != "*" && source != "http:" && source != "https:", "{source}");
        }
        assert!(!CSP.contains("'unsafe-eval'"));
        for d in ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "connect-src 'self'"] {
            assert!(CSP.contains(d), "{d}");
        }
        assert!(!CSP.contains('\n') && !PERMISSIONS_POLICY.contains('\n') && !START_SCRIPT.contains('\n'));
    }
}
