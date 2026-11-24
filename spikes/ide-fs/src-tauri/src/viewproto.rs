//! `monolith-view` (ide §5.4): serves the bundled viewer pages in `view/`, each response
//! with the frame CSP. `?csp=` picks a variant so the probe can compare:
//! `frame` (ide §5.4 as written), `self-connect` (the same with `connect-src 'self'`),
//! `none` (no CSP header: the control).
//!
//! Two transports share `serve`: Tauri's registered scheme (`http://monolith-view.localhost`)
//! and a raw WebView2 handler (`http://monolith-view2.localhost`, see rawview.rs) that
//! Tauri does not know about.

use std::borrow::Cow;
use std::time::Instant;

use tauri::http::{Request, Response};

use crate::{ReqLog, Shared};

/// `(module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))`
pub const TINY_WASM: [u8; 41] = [
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x03, 0x02,
    0x01, 0x00, 0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20,
    0x01, 0x6a, 0x0b,
];

const FRAME_CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; \
style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; media-src blob:; \
connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

const FRAME_CSP_SELF_CONNECT: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; \
worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; \
font-src 'self' blob: data:; media-src blob:; connect-src 'self'; frame-src 'none'; base-uri 'none'; \
form-action 'none'";

pub struct Served {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

fn csp_for(query: &str) -> Option<&'static str> {
    let v = query.split('&').find_map(|kv| kv.strip_prefix("csp=")).unwrap_or("frame");
    match v {
        "none" => None,
        "self-connect" => Some(FRAME_CSP_SELF_CONNECT),
        _ => Some(FRAME_CSP),
    }
}

pub fn serve(s: &Shared, method: &str, path: &str, query: &str) -> Served {
    let not_found = || Served { status: 404, headers: vec![], body: vec![] };
    if method != "GET" && method != "HEAD" {
        return Served { status: 405, headers: vec![], body: vec![] };
    }
    let name = path.trim_start_matches('/');
    let name = if name.is_empty() { "probe.html" } else { name };
    if name.contains(['/', '\\', ':']) || name.starts_with('.') {
        return not_found();
    }
    let body = if name == "tiny.wasm" {
        TINY_WASM.to_vec()
    } else {
        match std::fs::read(s.view_root.join(name)) {
            Ok(b) => b,
            Err(_) => return not_found(),
        }
    };
    let ctype = match name.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("wasm") => "application/wasm",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    };
    let mut headers = vec![
        ("Content-Type", ctype.to_owned()),
        ("X-Content-Type-Options", "nosniff".to_owned()),
        ("Cache-Control", "no-store".to_owned()),
        // Bundled, public files: an opaque-origin frame (sandbox without
        // allow-same-origin) needs CORS to load its module scripts.
        ("Access-Control-Allow-Origin", "*".to_owned()),
    ];
    if let Some(csp) = csp_for(query) {
        headers.push(("Content-Security-Policy", csp.to_owned()));
    }
    let body = if method == "HEAD" { vec![] } else { body };
    Served { status: 200, headers, body }
}

#[allow(clippy::too_many_arguments)]
pub fn record(
    s: &Shared,
    proto: &'static str,
    label: &str,
    method: &str,
    path: &str,
    origin: Option<String>,
    dest: Option<String>,
    served: &Served,
    start: Instant,
    t_ms: f64,
) {
    s.record(ReqLog {
        t_ms,
        proto,
        label: label.to_owned(),
        method: method.to_owned(),
        path: path.to_owned(),
        range: None,
        origin,
        dest,
        status: served.status,
        bytes: served.body.len() as u64,
        handler_ms: start.elapsed().as_secs_f64() * 1000.0,
    });
}

pub fn handle_tauri(s: &Shared, label: &str, req: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let start = Instant::now();
    let t_ms = s.now_ms();
    let method = req.method().as_str().to_owned();
    let path = req.uri().path().to_owned();
    let query = req.uri().query().unwrap_or("").to_owned();
    let h = |k: &str| req.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let served = serve(s, &method, &path, &query);
    let full = if query.is_empty() { path.clone() } else { format!("{path}?{query}") };
    record(s, "view", label, &method, &full, h("origin"), h("sec-fetch-dest"), &served, start, t_ms);
    let mut b = Response::builder().status(served.status);
    for (k, v) in &served.headers {
        b = b.header(*k, v.as_str());
    }
    b.body(Cow::Owned(served.body)).unwrap()
}
