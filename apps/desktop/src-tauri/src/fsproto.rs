//! The `monolith-fs` protocol, served on Windows
//! as `http://monolith-fs.localhost`:
//!
//! - `/r/<rootToken>/<percent-encoded path>`: a file of a root;
//! - `/t/<rootToken>/<path>?w=<16..1024>`: its PNG thumbnail (images and SVG), and up to 4096
//!   for the pictures the webview does not draw itself (TIFF, TGA, DDS, QOI, PNM, HDR, EXR,
//!   PSD);
//! - `/c/<capability>`: one file minted over IPC (`fs_capability_url`), for viewer frames.
//!
//! Requests: GET, HEAD and OPTIONS, from the `main` webview only (the browser pane or any
//! other webview gets 404 for everything). A frame inside `main` carries its label too,
//! so tokens and capabilities carry that load. Every path goes through the
//! workspace guard; anything refused is a 404 with no reason, and nothing is logged with a
//! path or token.
//!
//! Every response carries `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy:
//! same-site`, `Cache-Control: no-cache` and the sandbox CSP (no scripts, nothing loaded),
//! which matters for HTML, SVG, XML and PDF and costs nothing elsewhere: a Tauri-registered
//! host is a local IPC origin, so no document served from it may run a script. Files
//! get an `ETag` from size and last-write time and `Accept-Ranges: bytes`; ranges are cut to
//! 1 MiB parts, whole bodies over 32 MiB get 413. CORS: the app origin (and
//! the dev server in `tauri dev`) by origin, with `Vary: Origin`; `/c/` also the viewer
//! origin. OPTIONS allows the `Range` header (suffix and multi-part ranges are preflighted).
//! `Sec-Fetch-*` is not used: WebView2 does not pass it.

use std::io::{Seek, SeekFrom};
use std::sync::Arc;

use monolith_core::workspace::FsErrorCode;
use monolith_workspace::{Served, Workspace, thumb};
use tauri::http::{Request, Response, StatusCode, header};

/// The scheme (`http://monolith-fs.localhost` on Windows).
pub const SCHEME: &str = "monolith-fs";
/// Range parts and whole bodies.
pub const PART_MAX: u64 = 1 << 20;
pub const WHOLE_MAX: u64 = 32 << 20;
/// No script, no style sheet, no frame, no connection; inline styles and data images for
/// SVG; `sandbox` makes the document an opaque origin without scripts.
pub const SANDBOX_CSP: &str = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox";
/// The viewer frames' origin, allowed for `/c/` only: how Tauri spells a custom scheme on Windows
/// (`http://<scheme>.localhost`) and on macOS and Linux (`<scheme>://localhost`).
pub const VIEW_ORIGIN: &str =
    if cfg!(windows) { "http://monolith-view.localhost" } else { "monolith-view://localhost" };
/// The app origin on Windows (`tauri://localhost` elsewhere).
pub const APP_ORIGINS: [&str; 2] = ["http://tauri.localhost", "tauri://localhost"];

/// What a request needs besides the workspace: the asking webview and the origins CORS
/// allows.
pub struct Context<'a> {
    pub label: &'a str,
    /// The app origins, plus the dev server's in `tauri dev`.
    pub origins: &'a [String],
}

/// The allowed origins for this app: the app origin, and in development builds the dev
/// server's origin.
pub fn origins(dev_url: Option<&tauri::Url>) -> Vec<String> {
    let mut out: Vec<String> = APP_ORIGINS.iter().map(|s| (*s).to_string()).collect();
    if cfg!(dev)
        && let Some(u) = dev_url
    {
        out.push(u.origin().ascii_serialization());
    }
    out
}

type Resp = Response<Vec<u8>>;

fn base(status: StatusCode) -> tauri::http::response::Builder {
    Response::builder()
        .status(status)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header("Cross-Origin-Resource-Policy", "same-site")
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::CONTENT_SECURITY_POLICY, SANDBOX_CSP)
        .header(header::REFERRER_POLICY, "no-referrer")
        .header(header::VARY, "Origin")
}

fn finish(b: tauri::http::response::Builder, body: Vec<u8>) -> Resp {
    b.body(body).unwrap_or_else(|_| Response::new(Vec::new()))
}

fn empty(status: StatusCode) -> Resp {
    finish(base(status), Vec::new())
}

fn not_found() -> Resp {
    empty(StatusCode::NOT_FOUND)
}

fn header_str<'a>(req: &'a Request<Vec<u8>>, name: &str) -> Option<&'a str> {
    req.headers().get(name).and_then(|v| v.to_str().ok())
}

/// Strict percent-decoding to UTF-8; `None` for a bad escape or bytes that are not UTF-8.
pub fn percent_decode(s: &str) -> Option<String> {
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

/// The first range of a `bytes=` header as an inclusive span, cut to [`PART_MAX`];
/// `Err` when it cannot be satisfied.
pub fn parse_range(h: &str, len: u64) -> Result<(u64, u64), ()> {
    let spec = h.trim().strip_prefix("bytes=").ok_or(())?.split(',').next().ok_or(())?.trim();
    let (a, b) = spec.split_once('-').ok_or(())?;
    if len == 0 {
        return Err(());
    }
    let (start, end) = if a.is_empty() {
        let n: u64 = b.trim().parse().map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.trim().parse().map_err(|_| ())?;
        let end = if b.trim().is_empty() { len - 1 } else { b.trim().parse::<u64>().map_err(|_| ())?.min(len - 1) };
        (start, end)
    };
    if start >= len || start > end {
        return Err(());
    }
    Ok((start, end.min(start + PART_MAX - 1)))
}

enum Route<'a> {
    Raw { token: &'a str, rel: String },
    Thumb { token: &'a str, rel: String, width: u32 },
    Cap { token: &'a str },
}

fn route<'a>(path: &'a str, query: Option<&str>) -> Option<Route<'a>> {
    let rest = path.strip_prefix('/')?;
    let (kind, rest) = rest.split_once('/')?;
    match kind {
        "r" | "t" => {
            let (token, encoded) = rest.split_once('/').unwrap_or((rest, ""));
            let rel = percent_decode(encoded)?;
            if kind == "r" {
                return Some(Route::Raw { token, rel });
            }
            let width = query
                .into_iter()
                .flat_map(|q| q.split('&'))
                .find_map(|kv| kv.strip_prefix("w="))
                .and_then(|w| w.parse::<u32>().ok())
                .unwrap_or(thumb::DEFAULT_WIDTH)
                .clamp(thumb::MIN_WIDTH, thumb::PICTURE_WIDTH);
            Some(Route::Thumb { token, rel, width })
        }
        "c" if !rest.contains('/') => Some(Route::Cap { token: rest }),
        _ => None,
    }
}

/// Answers one request (blocking: file IO). `ctx.label` is the webview that asked.
pub fn handle(ws: &Workspace, ctx: &Context<'_>, req: &Request<Vec<u8>>) -> Resp {
    if ctx.label != crate::window::MAIN_LABEL {
        return not_found();
    }
    let uri = req.uri();
    let Some(route) = route(uri.path(), uri.query()) else { return not_found() };
    let origin = header_str(req, "origin");
    let allowed = origin
        .filter(|o| ctx.origins.iter().any(|a| a == o) || (matches!(route, Route::Cap { .. }) && *o == VIEW_ORIGIN));
    let with_cors = |b: tauri::http::response::Builder| match allowed {
        Some(o) => b.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, o),
        None => b,
    };
    let method = req.method().as_str();
    match method {
        "GET" | "HEAD" => {}
        "OPTIONS" => {
            let b = with_cors(base(StatusCode::NO_CONTENT))
                .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
                .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
                .header(header::ACCESS_CONTROL_MAX_AGE, "600");
            return finish(b, Vec::new());
        }
        _ => {
            return finish(
                base(StatusCode::METHOD_NOT_ALLOWED).header(header::ALLOW, "GET, HEAD, OPTIONS"),
                Vec::new(),
            );
        }
    }
    let opened = match &route {
        Route::Raw { token, rel } | Route::Thumb { token, rel, .. } => ws.open_token(token, rel),
        Route::Cap { token } => ws.open_capability(token),
    };
    let served = match opened {
        Ok(s) => s,
        Err(code) => {
            tracing::trace!(code = %code, "monolith-fs refused a request");
            return not_found();
        }
    };
    let head = method == "HEAD";
    let resp = match route {
        Route::Thumb { width, .. } => thumbnail(served, width, head, req),
        _ => file(served, head, req),
    };
    let (parts, body) = resp.into_parts();
    let mut b = with_cors(Response::builder().status(parts.status));
    for (k, v) in &parts.headers {
        b = b.header(k, v);
    }
    finish(b, body)
}

fn etag_matches(req: &Request<Vec<u8>>, etag: &str) -> bool {
    header_str(req, "if-none-match").is_some_and(|v| v.split(',').any(|t| t.trim() == etag || t.trim() == "*"))
}

fn file(s: Served, head: bool, req: &Request<Vec<u8>>) -> Resp {
    let etag = format!("\"{}\"", s.tag);
    let b = base(StatusCode::OK)
        .header(header::CONTENT_TYPE, s.mime)
        .header(header::ETAG, etag.as_str())
        .header(header::ACCEPT_RANGES, "bytes");
    let range = header_str(req, "range").filter(|_| header_str(req, "if-range").is_none_or(|v| v.trim() == etag));
    if range.is_none() && etag_matches(req, &etag) {
        return finish(b.status(StatusCode::NOT_MODIFIED), Vec::new());
    }
    let len = s.size;
    let (status, start, end) = match range {
        Some(h) => match parse_range(h, len) {
            Ok((a, z)) => (StatusCode::PARTIAL_CONTENT, a, z),
            Err(()) => {
                return finish(
                    b.status(StatusCode::RANGE_NOT_SATISFIABLE).header(header::CONTENT_RANGE, format!("bytes */{len}")),
                    Vec::new(),
                );
            }
        },
        None if len > WHOLE_MAX && !head => return empty(StatusCode::PAYLOAD_TOO_LARGE),
        None => (StatusCode::OK, 0, len.saturating_sub(1)),
    };
    let n = if len == 0 { 0 } else { end - start + 1 };
    let mut b = b.status(status).header(header::CONTENT_LENGTH, n.to_string());
    if status == StatusCode::PARTIAL_CONTENT {
        b = b.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
    }
    if head || n == 0 {
        return finish(b, Vec::new());
    }
    match monolith_workspace::read_at(&s.file, start, n) {
        Ok(body) if body.len() as u64 == n => finish(b, body),
        // The file shrank under the request.
        _ => not_found(),
    }
}

fn thumbnail(mut s: Served, width: u32, head: bool, req: &Request<Vec<u8>>) -> Resp {
    let etag = format!("\"{}-t{width}\"", s.tag);
    let b = base(StatusCode::OK).header(header::CONTENT_TYPE, "image/png").header(header::ETAG, etag.as_str());
    if etag_matches(req, &etag) {
        return finish(b.status(StatusCode::NOT_MODIFIED), Vec::new());
    }
    let name = s.name.clone();
    match rendered(&name, &mut s, width) {
        Ok(png) => {
            let b = b.header(header::CONTENT_LENGTH, png.len().to_string());
            finish(b, if head { Vec::new() } else { png })
        }
        Err(FsErrorCode::TooLarge) => empty(StatusCode::PAYLOAD_TOO_LARGE),
        Err(_) => empty(StatusCode::UNSUPPORTED_MEDIA_TYPE),
    }
}

/// The PNG, smaller when it would pass the body cap.
fn rendered(name: &str, s: &mut Served, width: u32) -> Result<Vec<u8>, FsErrorCode> {
    let png = thumb::render(name, &mut s.file, s.size, width)?;
    if (png.len() as u64) <= WHOLE_MAX {
        return Ok(png);
    }
    s.file.seek(SeekFrom::Start(0)).map_err(|_| FsErrorCode::Unavailable)?;
    let png = thumb::render(name, &mut s.file, s.size, width / 2)?;
    if (png.len() as u64) <= WHOLE_MAX { Ok(png) } else { Err(FsErrorCode::TooLarge) }
}

/// Registers the protocol. Requests are answered on the blocking pool, off the UI thread.
pub fn register<R: tauri::Runtime>(builder: tauri::Builder<R>, ws: Arc<Workspace>) -> tauri::Builder<R> {
    builder.register_asynchronous_uri_scheme_protocol(SCHEME, move |ctx, request, responder| {
        let label = ctx.webview_label().to_string();
        let origins = origins(ctx.app_handle().config().build.dev_url.as_ref());
        let ws = Arc::clone(&ws);
        tauri::async_runtime::spawn_blocking(move || {
            responder.respond(handle(&ws, &Context { label: &label, origins: &origins }, &request));
        });
    })
}

#[cfg(test)]
mod tests;
