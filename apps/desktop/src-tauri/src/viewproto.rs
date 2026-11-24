//! The viewer frames' origin, `http://dardanus-view.localhost` (W4-01; ADR 0020; ADR 0003
//! T17, T24; spike-ide recommendations 1-10).
//!
//! Hostile files (PDF, static HTML; later office, 3D) are parsed in frames inside the main
//! webview. On Windows every frame gets Tauri's `__TAURI_INTERNALS__` and the invoke key
//! (wry ignores `for_main_frame_only`), and Tauri counts any host it serves as a custom
//! protocol as a local IPC origin, with every command `main` has (S-IDE-1 2.1, 2.2). So the
//! viewer pages come from a host Tauri does **not** register: this module answers it from our
//! own WebView2 `WebResourceRequested` handler on the main webview, and Tauri classifies IPC
//! from it as remote, which the ACL refuses (no capability lists remote URLs; pinned by the
//! tests in `ipc/acl.rs`). Nothing here is a Tauri protocol, and nothing may ever make it one.
//!
//! What it serves: only the files the viewers' own Vite build left in `src-viewers/dist/`,
//! embedded by build.rs, under `/pdf/` and `/html/`. Each page has its own CSP, sent on
//! **every** response (documents, module scripts, the pdf.js worker, wasm, fonts, errors),
//! because a dedicated worker takes its policy from its own script response (S-IDE-1 2.4):
//!
//! - no `ipc:` or `http://ipc.localhost` anywhere, so neither a page nor a worker can reach
//!   the IPC transport;
//! - sources name the page's own folder (`http://dardanus-view.localhost/pdf/`), never
//!   `'self'`, which would also allow `ws:`, `wss:` and `https:` on the same host, and those
//!   go past this handler to whatever listens on 127.0.0.1;
//! - `'wasm-unsafe-eval'` only on the PDF page (pdf.js's image decoders), and
//!   `http://dardanus-fs.localhost/c/` (capability URLs, one file each) only there;
//! - `frame-ancestors` names the app origins, so only the UI can frame a viewer.
//!
//! GET and HEAD only; a service worker script is refused, so no page can install one.
//! `https://` on the view and file hosts is answered here with a bare 404 (a CSP host
//! source for `http:` also matches `https:`, and nothing else answers those URLs).

use std::borrow::Cow;
use std::sync::{Arc, OnceLock};

use dardanus_workspace::FS_ORIGIN;
use serde::Serialize;

use crate::fsproto;

/// The viewer origin (the main CSP's only `frame-src`).
pub const ORIGIN: &str = fsproto::VIEW_ORIGIN;
/// Hosts answered with a 404 only: `https:` matches a CSP `http:` source, and nothing else
/// handles these URLs, so without an answer the request would go to 127.0.0.1:443.
pub const SINKS: [&str; 2] = ["https://dardanus-view.localhost", "https://dardanus-fs.localhost"];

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
}

impl Page {
    pub const ALL: [Page; 2] = [Page::Pdf, Page::Html];

    pub fn folder(self) -> &'static str {
        match self {
            Page::Pdf => "pdf",
            Page::Html => "html",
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
    /// The viewer origin (`http://dardanus-view.localhost`).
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

fn nothing(status: u16) -> Served {
    answer(status, NOTHING_CSP, None, Cow::Borrowed(&[]))
}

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
        tracing::warn!("the viewer pages are not built; PDF and HTML previews are off");
        host.set(Err(ViewerUnavailable::NotBuilt));
        return;
    }
    match platform::install(webview, pages) {
        Ok(()) => {
            tracing::debug!("viewer frames: handler installed for {ORIGIN}");
            host.set(Ok(()));
        }
        Err(e) => {
            tracing::warn!(error = %e, "viewer frames: cannot install the handler; PDF and HTML previews are off");
            host.set(Err(ViewerUnavailable::NoHandler));
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::sync::Arc;

    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL, ICoreWebView2_22,
        ICoreWebView2Environment, ICoreWebView2WebResourceRequestedEventArgs,
    };
    use webview2_com::{NavigationStartingEventHandler, WebResourceRequestedEventHandler, take_pwstr};
    use windows::Win32::UI::Shell::SHCreateMemStream;
    use windows::core::{HSTRING, Interface, PWSTR};

    use super::{ORIGIN, Pages, SINKS, Served};

    pub fn install(webview: &tauri::webview::PlatformWebview, pages: Arc<Pages>) -> windows::core::Result<()> {
        // SAFETY: COM calls on the WebView2 objects tauri hands us, on the thread that owns
        // them (with_webview runs on the UI thread); the handler runs there too.
        unsafe {
            let core = webview.controller().CoreWebView2()?;
            // Frames, dedicated, shared and service workers: only the source-kinds filter
            // covers them all; without it a request from a shared worker would go to the
            // network (127.0.0.1), so there is no fallback to the old filter.
            let core22 = core.cast::<ICoreWebView2_22>()?;
            for origin in std::iter::once(ORIGIN).chain(SINKS) {
                core22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    &HSTRING::from(format!("{origin}/*")),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?;
            }
            let env = webview.environment();
            let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                respond(&env, &args, &pages);
                Ok(())
            }));
            let mut token = 0i64;
            core.add_WebResourceRequested(&handler, &mut token)?;

            // Frames go nowhere but the viewer origin, whatever the page's CSP says (the dev
            // page has none: `tauri dev` loads the Vite server directly).
            let guard = NavigationStartingEventHandler::create(Box::new(|_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                if !super::frame_may_navigate(&uri) {
                    args.SetCancel(true)?;
                    let scheme = uri.split(':').next().unwrap_or("");
                    tracing::warn!(scheme, "viewer frames: a frame navigation was blocked");
                }
                Ok(())
            }));
            let mut token = 0i64;
            core.add_FrameNavigationStarting(&guard, &mut token)?;
        }
        Ok(())
    }

    /// Answers a request for a claimed URI; every claimed URI gets an answer (a 404 at
    /// worst), because one without an answer would go to the network.
    unsafe fn respond(
        env: &ICoreWebView2Environment,
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        pages: &Pages,
    ) {
        // SAFETY: see `install`.
        unsafe {
            let Ok(request) = args.Request() else { return };
            let mut uri = PWSTR::null();
            if request.Uri(&mut uri).is_err() {
                return;
            }
            let uri = take_pwstr(uri);
            if !Pages::claims(&uri) {
                return;
            }
            let served = served_for(&request, &uri, pages);
            if set(env, args, &served).is_err() {
                // A 404 with no body, the simplest answer there is.
                let _ = set(env, args, &super::nothing(404));
                tracing::warn!("viewer frames: an answer failed; sent a 404");
            }
        }
    }

    unsafe fn served_for(
        request: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2WebResourceRequest,
        uri: &str,
        pages: &Pages,
    ) -> Served {
        // SAFETY: see `install`.
        unsafe {
            let mut method = PWSTR::null();
            let method = if request.Method(&mut method).is_ok() { take_pwstr(method) } else { String::new() };
            let service_worker = request
                .Headers()
                .ok()
                .and_then(|h| {
                    let mut v = PWSTR::null();
                    h.GetHeader(&HSTRING::from("Service-Worker"), &mut v).ok()?;
                    Some(take_pwstr(v))
                })
                .is_some_and(|v| !v.is_empty());
            pages.serve(&method, uri, service_worker)
        }
    }

    unsafe fn set(
        env: &ICoreWebView2Environment,
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        served: &Served,
    ) -> windows::core::Result<()> {
        // SAFETY: see `install`.
        unsafe {
            let mut headers = String::new();
            for (k, v) in &served.headers {
                headers.push_str(k);
                headers.push_str(": ");
                headers.push_str(v);
                headers.push_str("\r\n");
            }
            let stream = if served.body.is_empty() { None } else { SHCreateMemStream(Some(&served.body)) };
            let response = env.CreateWebResourceResponse(
                stream.as_ref(),
                i32::from(served.status),
                &HSTRING::from(served.reason()),
                &HSTRING::from(headers),
            )?;
            args.SetResponse(&response)
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use std::sync::Arc;

    use super::Pages;

    pub fn install(_webview: &tauri::webview::PlatformWebview, _pages: Arc<Pages>) -> Result<(), String> {
        Err("viewer frames are Windows-only".to_owned())
    }
}

/// Whether PDF and HTML previews can open: the pages are built and the handler is installed.
#[tauri::command]
#[specta::specta]
pub async fn viewer_status(host: tauri::State<'_, Arc<ViewerHost>>) -> Result<ViewerStatus, crate::ipc::IpcError> {
    Ok(host.status())
}

#[cfg(test)]
mod tests;
