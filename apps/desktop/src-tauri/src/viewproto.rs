//! The viewer frames' origin, `http://monolith-view.localhost`.
//!
//! Hostile files (PDF, static HTML, 3D models; later office) are parsed in frames inside the main
//! webview. On Windows every frame gets Tauri's `__TAURI_INTERNALS__` and the invoke key
//! (wry ignores `for_main_frame_only`), and Tauri counts any host it serves as a custom
//! protocol as a local IPC origin, with every command `main` has. So the
//! viewer pages come from a host Tauri does **not** register: this module answers it from our
//! own WebView2 `WebResourceRequested` handler on the main webview, and Tauri classifies IPC
//! from it as remote, which the ACL refuses (no capability lists remote URLs; pinned by the
//! tests in `ipc/acl.rs`). Nothing here is a Tauri protocol, and nothing may ever make it one.
//!
//! What it serves: only the files the viewers' own Vite build left in `src-viewers/dist/`,
//! embedded by build.rs, under `/pdf/`, `/html/` and `/model/`. Each page has its own CSP, sent on
//! **every** response (documents, module scripts, the pages' workers, wasm, fonts, errors),
//! because a dedicated worker takes its policy from its own script response:
//!
//! - no `ipc:` or `http://ipc.localhost` anywhere, so neither a page nor a worker can reach
//!   the IPC transport;
//! - sources name the page's own folder (`http://monolith-view.localhost/pdf/`), never
//!   `'self'`, which would also allow `ws:`, `wss:` and `https:` on the same host, and those
//!   go past this handler to whatever listens on 127.0.0.1;
//! - `'wasm-unsafe-eval'` only on the PDF page (pdf.js's image decoders) and the 3D page (Draco,
//!   meshopt, Basis), and `http://monolith-fs.localhost/c/` (capability URLs, one file each)
//!   only there;
//! - `frame-ancestors` names the app origins, so only the UI can frame a viewer.
//!
//! GET and HEAD only; a service worker script is refused, so no page can install one.
//! The WebView2 calls are in window.rs; this file only says what
//! is served and where a frame may go. `https://` on the view and file hosts is answered here with a bare 404 (a CSP host
//! source for `http:` also matches `https:`, and nothing else answers those URLs).
//!
//! **On macOS** the origin is `monolith-view://localhost`, and it *is* a Tauri protocol
//! ([`register`]): WKWebView serves a scheme only through a handler set on its configuration before
//! the webview exists, which wry owns. What keeps frames from the IPC there is what WebKit does
//! and WebView2 does not: Tauri's scripts, and with them the invoke key, run in the main frame
//! only (WKUserScript `forMainFrameOnly`, which wry honours on macOS), and a request without the
//! key is dropped before the ACL is asked. The pages' policies still name no `ipc:`, and the
//! protocol answers the `main` webview only.

use std::borrow::Cow;
use std::sync::{Arc, OnceLock};

use monolith_workspace::FS_ORIGIN;
use serde::Serialize;

use crate::fsproto;

/// The viewer origin (the main CSP's only `frame-src`).
pub const ORIGIN: &str = fsproto::VIEW_ORIGIN;
/// Hosts answered with a 404 only: `https:` matches a CSP `http:` source, and nothing else
/// handles these URLs, so without an answer the request would go to 127.0.0.1:443.
#[cfg_attr(not(windows), allow(dead_code))]
pub const SINKS: [&str; 2] = ["https://monolith-view.localhost", "https://monolith-fs.localhost"];

mod bundle {
    include!(concat!(env!("OUT_DIR"), "/viewer_bundle.rs"));
}

/// The pages, each in its own folder with its own policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    /// pdf.js: wasm decoders, its worker, cmaps and fonts from its folder; capability URLs.
    Pdf,
    /// The static HTML view: no wasm, no connections; the document itself shows in a nested
    /// frame without scripts.
    Html,
    /// The 3D model view: three.js and the wasm decoders in a worker from its folder;
    /// capability URLs. No images by URL (textures are decoded from bytes), no fonts.
    Model,
}

impl Page {
    pub const ALL: [Page; 3] = [Page::Pdf, Page::Html, Page::Model];

    pub fn folder(self) -> &'static str {
        match self {
            Page::Pdf => "pdf",
            Page::Html => "html",
            Page::Model => "model",
        }
    }

    fn of(path: &str) -> Option<Page> {
        let first = path.split('/').next()?;
        Page::ALL.into_iter().find(|p| p.folder() == first)
    }

    /// The page's policy. `ancestors` is the `frame-ancestors` source list.
    pub fn csp(self, ancestors: &str) -> String {
        let own = format!("{ORIGIN}/{}/", self.folder());
        let common = format!(
            "default-src 'none'; style-src {own} 'unsafe-inline'; object-src 'none'; base-uri 'none'; \
             form-action 'none'; manifest-src 'none'; frame-ancestors {ancestors}"
        );
        match self {
            Page::Pdf => format!(
                "{common}; script-src {own} 'wasm-unsafe-eval'; worker-src {own}; \
                 connect-src {own} {FS_ORIGIN}/c/; img-src {own} blob: data:; font-src {own} blob: data:; \
                 media-src 'none'; frame-src 'none'"
            ),
            // The nested document (`srcdoc`, sandboxed without scripts) inherits this policy.
            Page::Html => format!(
                "{common}; script-src {own}; worker-src 'none'; connect-src 'none'; img-src blob: data:; \
                 font-src blob: data:; media-src blob: data:"
            ),
            Page::Model => format!(
                "{common}; script-src {own} 'wasm-unsafe-eval'; worker-src {own}; \
                 connect-src {own} {FS_ORIGIN}/c/; img-src 'none'; font-src 'none'; media-src 'none'; \
                 frame-src 'none'"
            ),
        }
    }
}

/// For a request that matched no page (errors, the sinks): nothing at all.
const NOTHING_CSP: &str = "default-src 'none'; frame-ancestors 'none'; sandbox";

/// Why the viewers are unavailable (`viewer_status`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ViewerUnavailable {
    /// The viewers' build was not embedded (a development build without
    /// `pnpm -C apps/desktop/src-viewers build`).
    NotBuilt,
    /// The handler could not be installed (WebView2 without `ICoreWebView2_22`, or a COM error).
    NoHandler,
}

/// What the UI asks before it makes a viewer frame. Without the handler the view host would
/// resolve to 127.0.0.1, so no frame is made then.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ViewerStatus {
    pub available: bool,
    pub reason: Option<ViewerUnavailable>,
    /// The viewer origin (`http://monolith-view.localhost`).
    pub origin: String,
}

/// One answer.
#[derive(Debug)]
pub struct Served {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Cow<'static, [u8]>,
}

impl Served {
    #[cfg(test)]
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn reason(&self) -> &'static str {
        match self.status {
            200 => "OK",
            404 => "Not Found",
            405 => "Method Not Allowed",
            _ => "Error",
        }
    }
}

/// The pages and the origins that may frame them.
pub struct Pages {
    files: &'static [(&'static str, &'static [u8])],
    ancestors: String,
}

impl Pages {
    /// The embedded build (build.rs), framed only by `app_origins` (the app origin, and the
    /// dev server in `tauri dev`).
    pub fn embedded(app_origins: &[String]) -> Self {
        Self::new(bundle::FILES, app_origins)
    }

    /// `files` must be sorted by path (build.rs sorts them).
    pub fn new(files: &'static [(&'static str, &'static [u8])], app_origins: &[String]) -> Self {
        let ancestors = if app_origins.is_empty() { "'none'".to_owned() } else { app_origins.join(" ") };
        Self { files, ancestors }
    }

    pub fn is_built(&self) -> bool {
        Page::ALL.into_iter().all(|p| self.file(&format!("{}/index.html", p.folder())).is_some())
    }

    #[cfg(test)]
    pub fn files(&self) -> impl Iterator<Item = &'static str> + '_ {
        self.files.iter().map(|(p, _)| *p)
    }

    fn file(&self, path: &str) -> Option<&'static [u8]> {
        self.files.binary_search_by(|(p, _)| (*p).cmp(path)).ok().map(|i| self.files[i].1)
    }

    /// Whether `uri` belongs to this handler (the view origin or a sink); everything else is
    /// left to wry.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn claims(uri: &str) -> bool {
        std::iter::once(ORIGIN).chain(SINKS).any(|origin| {
            uri.strip_prefix(origin).is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?', '#']))
        })
    }

    /// Answers one request. `service_worker` is true when the request carries the
    /// `Service-Worker: script` header (a registration).
    pub fn serve(&self, method: &str, uri: &str, service_worker: bool) -> Served {
        let Some(rest) = uri.strip_prefix(ORIGIN) else { return nothing(404) };
        if !(rest.is_empty() || rest.starts_with(['/', '?', '#'])) {
            return nothing(404);
        }
        let path = rest.split(['?', '#']).next().unwrap_or("");
        let path = path.strip_prefix('/').unwrap_or(path);
        let Some(page) = Page::of(path) else { return nothing(404) };
        let csp = page.csp(&self.ancestors);
        if method != "GET" && method != "HEAD" {
            let mut s = answer(405, &csp, None, Cow::Borrowed(&[]));
            s.headers.push(("Allow", "GET, HEAD".to_owned()));
            return s;
        }
        if service_worker || !plain(path) {
            return answer(404, &csp, None, Cow::Borrowed(&[]));
        }
        let path = if path.ends_with('/') { format!("{path}index.html") } else { path.to_owned() };
        let Some(body) = self.file(&path) else { return answer(404, &csp, None, Cow::Borrowed(&[])) };
        let body = if method == "HEAD" { Cow::Borrowed(&[][..]) } else { Cow::Borrowed(body) };
        answer(200, &csp, Some(content_type(&path)), body)
    }
}

/// A path the bundle can hold: no escapes, backslashes or colons; no empty segment, and none
/// that starts with a dot (`.`, `..`, hidden names). One trailing `/` names a folder's index.
fn plain(path: &str) -> bool {
    let trimmed = path.strip_suffix('/').unwrap_or(path);
    !path.contains(['%', '\\', ':', '\0', ' '])
        && trimmed.split('/').all(|seg| !seg.is_empty() && !seg.starts_with('.'))
}

fn content_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "wasm" => "application/wasm",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "gif" => "image/gif",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ if path.rsplit('/').next().is_some_and(|n| n.starts_with("LICENSE")) => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn answer(status: u16, csp: &str, ctype: Option<&'static str>, body: Cow<'static, [u8]>) -> Served {
    let mut headers = vec![
        ("Content-Security-Policy", csp.to_owned()),
        ("X-Content-Type-Options", "nosniff".to_owned()),
        ("Cache-Control", "no-store".to_owned()),
        ("Referrer-Policy", "no-referrer".to_owned()),
        ("Cross-Origin-Resource-Policy", "same-origin".to_owned()),
        ("Origin-Agent-Cluster", "?1".to_owned()),
        ("X-DNS-Prefetch-Control", "off".to_owned()),
        (
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), hid=(), \
             bluetooth=(), payment=(), clipboard-read=(), clipboard-write=(), publickey-credentials-get=(), \
             screen-wake-lock=(), fullscreen=()"
                .to_owned(),
        ),
    ];
    if let Some(ctype) = ctype {
        headers.push(("Content-Type", ctype.to_owned()));
    }
    Served { status, headers, body }
}

pub fn nothing(status: u16) -> Served {
    answer(status, NOTHING_CSP, None, Cow::Borrowed(&[]))
}

/// The viewer origin as a Tauri protocol, macOS only (see the module header): the embedded pages,
/// for the `main` webview, with the same answers as Windows' own handler.
#[cfg(target_os = "macos")]
pub fn register<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    let pages: Arc<OnceLock<Pages>> = Arc::default();
    builder.register_asynchronous_uri_scheme_protocol(SCHEME, move |ctx, request, responder| {
        let served = if ctx.webview_label() == crate::window::MAIN_LABEL {
            let pages = pages.get_or_init(|| {
                Pages::embedded(&fsproto::origins(ctx.app_handle().config().build.dev_url.as_ref()))
            });
            let service_worker = request.headers().get("Service-Worker").is_some_and(|v| v == "script");
            pages.serve(request.method().as_str(), &request.uri().to_string(), service_worker)
        } else {
            nothing(404)
        };
        let mut response = tauri::http::Response::builder().status(served.status);
        for (name, value) in &served.headers {
            response = response.header(*name, value);
        }
        responder.respond(
            response.body(served.body.into_owned()).unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
        );
    })
}

/// The scheme of the viewer origin.
#[cfg(target_os = "macos")]
const SCHEME: &str = "monolith-view";

/// Where a frame in the main webview may go (`FrameNavigationStarting`): a page of the viewer
/// origin, or `about:blank` and `about:srcdoc` (the static HTML view's nested document). The
/// main CSP's `frame-src` says the same; this check also holds where that CSP is absent (the
/// dev page) and if a Tauri change ever dropped it. A later frame of another origin must be
/// added here and to `frame-src` together.
pub fn frame_may_navigate(uri: &str) -> bool {
    uri == "about:blank" || uri == "about:srcdoc" || uri.strip_prefix(ORIGIN).is_some_and(|rest| rest.starts_with('/'))
}

/// The handler's state, for `viewer_status`.
#[derive(Default)]
pub struct ViewerHost {
    installed: OnceLock<Result<(), ViewerUnavailable>>,
}

impl ViewerHost {
    pub fn status(&self) -> ViewerStatus {
        let reason = match self.installed.get() {
            Some(Ok(())) => None,
            Some(Err(r)) => Some(*r),
            None => Some(ViewerUnavailable::NoHandler),
        };
        ViewerStatus { available: reason.is_none(), reason, origin: ORIGIN.to_owned() }
    }

    fn set(&self, result: Result<(), ViewerUnavailable>) {
        let _ = self.installed.set(result);
    }
}

/// Installs the handler on the main webview (runs on the UI thread, from
/// `WebviewWindow::with_webview`). Only the main webview gets it, so no other webview can
/// load a viewer page; that replaces the label check for this origin.
pub fn install(webview: &tauri::webview::PlatformWebview, pages: Arc<Pages>, host: &ViewerHost) {
    if !pages.is_built() {
        tracing::warn!("the viewer pages are not built; PDF, HTML and 3D previews are off");
        host.set(Err(ViewerUnavailable::NotBuilt));
        return;
    }
    match crate::window::install_viewer_handler(webview, pages) {
        Ok(()) => {
            tracing::debug!("viewer frames: handler installed for {ORIGIN}");
            host.set(Ok(()));
        }
        Err(e) => {
            tracing::warn!(error = %e, "viewer frames: cannot install the handler; PDF, HTML and 3D previews are off");
            host.set(Err(ViewerUnavailable::NoHandler));
        }
    }
}

/// Whether PDF, HTML and 3D previews can open: the pages are built and the handler is installed.
#[tauri::command]
#[specta::specta]
pub async fn viewer_status(host: tauri::State<'_, Arc<ViewerHost>>) -> Result<ViewerStatus, crate::ipc::IpcError> {
    Ok(host.status())
}

#[cfg(test)]
mod tests;
