//! `dardanus-fs` (ide §5.3, reduced): `/r/<rootToken>/<path>` and `/c/<capToken>`, GET,
//! HEAD and OPTIONS from the `main` webview only, Range parts of at most 1 MiB, whole
//! bodies capped at 32 MiB, CORS to the app origin. The path check here is a stand-in for
//! the product guard (no `..`, canonical containment); the spike does not test the guard.

use std::borrow::Cow;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::time::{Instant, UNIX_EPOCH};

use tauri::http::{Request, Response, StatusCode};

use crate::{APP_ORIGIN, ReqLog, Shared};

const PART_MAX: u64 = 1 << 20;
const WHOLE_MAX: u64 = 32 << 20;
const VIEW_ORIGINS: [&str; 2] = ["http://dardanus-view.localhost", "http://dardanus-view2.localhost"];

type Resp = Response<Cow<'static, [u8]>>;

fn header(req: &Request<Vec<u8>>, name: &str) -> Option<String> {
    req.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_owned)
}

pub fn handle(s: &Shared, label: &str, req: Request<Vec<u8>>) -> Resp {
    let start = Instant::now();
    let t_ms = s.now_ms();
    let method = req.method().as_str().to_owned();
    let path = req.uri().path().to_owned();
    let query = req.uri().query().unwrap_or("").to_owned();
    let range = header(&req, "range");
    let origin = header(&req, "origin");
    let dest = header(&req, "sec-fetch-dest");
    let inm = header(&req, "if-none-match");
    let (resp, bytes) = respond(s, label, &method, &path, &query, range.as_deref(), origin.as_deref(), inm.as_deref());
    let full = if query.is_empty() { path } else { format!("{path}?{query}") };
    s.record(ReqLog {
        t_ms,
        proto: "fs",
        label: label.to_owned(),
        method,
        // The spike's file names are synthetic; tokens are cut so logs stay short.
        path: redact(&full),
        range,
        origin,
        dest,
        status: resp.status().as_u16(),
        bytes,
        handler_ms: start.elapsed().as_secs_f64() * 1000.0,
    });
    resp
}

fn redact(path: &str) -> String {
    let mut parts: Vec<String> = path.split('/').map(str::to_owned).collect();
    for p in parts.iter_mut() {
        if p.len() == 32 && p.bytes().all(|b| b.is_ascii_hexdigit()) {
            *p = format!("{}..", &p[..4]);
        }
    }
    parts.join("/")
}

fn empty(status: StatusCode) -> Resp {
    Response::builder().status(status).body(Cow::Borrowed(&[][..])).unwrap()
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn resolve(s: &Shared, path: &str) -> Option<PathBuf> {
    let mut seg = path.trim_start_matches('/').splitn(3, '/');
    let rel = match (seg.next()?, seg.next()?) {
        ("r", tok) if tok == s.root_token => percent_decode(seg.next()?)?,
        ("c", tok) => s.caps.lock().unwrap().get(tok)?.to_string_lossy().into_owned(),
        _ => return None,
    };
    for c in rel.split('/') {
        if c.is_empty() || c == "." || c == ".." || c.contains([':', '\\', '\0']) {
            return None;
        }
    }
    let full = s.files_root.join(&rel).canonicalize().ok()?;
    full.starts_with(&s.files_root).then_some(full)
}

fn content_type(p: &std::path::Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("svg") => "image/svg+xml",
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("pdf") => "application/pdf",
        Some("txt" | "log") => "text/plain; charset=utf-8",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

/// Parses the first range of a `bytes=` header into an inclusive [start, end].
fn parse_range(h: &str, len: u64) -> Result<(u64, u64), ()> {
    let spec = h.strip_prefix("bytes=").ok_or(())?.split(',').next().ok_or(())?.trim();
    let (a, b) = spec.split_once('-').ok_or(())?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.parse().map_err(|_| ())?;
        let end = if b.is_empty() { len - 1 } else { b.parse::<u64>().map_err(|_| ())?.min(len - 1) };
        (start, end)
    };
    if len == 0 || start >= len || start > end {
        return Err(());
    }
    Ok((start, end.min(start + PART_MAX - 1)))
}

#[allow(clippy::too_many_arguments)]
fn respond(
    s: &Shared,
    label: &str,
    method: &str,
    path: &str,
    query: &str,
    range: Option<&str>,
    origin: Option<&str>,
    inm: Option<&str>,
) -> (Resp, u64) {
    // The webview label check (I12): the browser pane or any other webview gets nothing.
    if label != "main" {
        return (empty(StatusCode::NOT_FOUND), 0);
    }
    let nocors = query.split('&').any(|kv| kv == "nocors=1");
    let is_cap = path.starts_with("/c/");
    let acao = match origin {
        _ if nocors => None,
        Some(o) if o == APP_ORIGIN => Some(o.to_owned()),
        Some(o) if is_cap && VIEW_ORIGINS.contains(&o) => Some(o.to_owned()),
        None => Some(APP_ORIGIN.to_owned()),
        _ => None,
    };
    let base = |b: tauri::http::response::Builder| {
        let mut b = b
            .header("X-Content-Type-Options", "nosniff")
            .header("Cross-Origin-Resource-Policy", "same-site")
            .header("Cache-Control", "no-cache")
            .header("Vary", "Origin");
        if let Some(o) = &acao {
            b = b.header("Access-Control-Allow-Origin", o.as_str());
        }
        b
    };
    match method {
        "GET" | "HEAD" => {}
        "OPTIONS" => {
            let r = base(Response::builder().status(StatusCode::NO_CONTENT))
                .header("Access-Control-Allow-Methods", "GET, HEAD")
                .header("Access-Control-Allow-Headers", "Range")
                .body(Cow::Borrowed(&[][..]))
                .unwrap();
            return (r, 0);
        }
        _ => return (empty(StatusCode::METHOD_NOT_ALLOWED), 0),
    }
    let Some(file) = resolve(s, path) else {
        return (empty(StatusCode::NOT_FOUND), 0);
    };
    let Ok(mut f) = File::open(&file) else {
        return (empty(StatusCode::NOT_FOUND), 0);
    };
    let Ok(meta) = f.metadata() else {
        return (empty(StatusCode::NOT_FOUND), 0);
    };
    let len = meta.len();
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
    let etag = format!("\"{len:x}-{mtime:x}\"");
    let ctype = content_type(&file);
    let mut b = base(Response::builder())
        .header("Content-Type", ctype)
        .header("ETag", etag.as_str())
        .header("Accept-Ranges", "bytes");
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if matches!(ext.as_str(), "html" | "htm" | "svg" | "xml" | "pdf") {
        b = b
            .header("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    }
    if range.is_none() && inm == Some(etag.as_str()) {
        return (b.status(StatusCode::NOT_MODIFIED).body(Cow::Borrowed(&[][..])).unwrap(), 0);
    }
    let (status, start, end) = match range {
        Some(h) => match parse_range(h, len) {
            Ok((a, z)) => (StatusCode::PARTIAL_CONTENT, a, z),
            Err(()) => {
                let r = b
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header("Content-Range", format!("bytes */{len}"))
                    .body(Cow::Borrowed(&[][..]))
                    .unwrap();
                return (r, 0);
            }
        },
        None if len > WHOLE_MAX && method != "HEAD" => return (empty(StatusCode::PAYLOAD_TOO_LARGE), 0),
        None => (StatusCode::OK, 0, len.saturating_sub(1)),
    };
    let n = if len == 0 { 0 } else { end - start + 1 };
    if status == StatusCode::PARTIAL_CONTENT {
        b = b.header("Content-Range", format!("bytes {start}-{end}/{len}"));
    }
    // `?nolen=1` drops Content-Length on HEAD (S-IDE-1 checks how WebView2 treats a HEAD
    // answer whose Content-Length does not match its empty body).
    if !(method == "HEAD" && query.split('&').any(|kv| kv == "nolen=1")) {
        b = b.header("Content-Length", n.to_string());
    }
    b = b.status(status);
    if method == "HEAD" {
        return (b.body(Cow::Borrowed(&[][..])).unwrap(), 0);
    }
    let mut buf = vec![0u8; n as usize];
    if f.seek(SeekFrom::Start(start)).is_err() || f.read_exact(&mut buf).is_err() {
        return (empty(StatusCode::NOT_FOUND), 0);
    }
    (b.body(Cow::Owned(buf)).unwrap(), n)
}
