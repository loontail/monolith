//! "Open in browser" for local HTML, option 2: our own `WebResourceRequested` handler for a
//! synthetic https host per folder. The guard decodes the path once, refuses anything that
//! could leave the folder (`..`, `.`, backslashes, drive letters, NUL, empty segments), every
//! reparse point on the way (junctions, symlinks) and hard-linked files, and answers with a
//! CSP that keeps the page's loads on its own origin.

use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};

const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

/// The CSP sent with every file: scripts run (it is a browser, not the static preview), but
/// every fetch, frame, form and subresource stays on the folder's own origin.
pub const CSP: &str = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

pub struct Served {
    pub status: u16,
    pub reason: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

fn refuse(status: u16, reason: &str) -> Served {
    Served {
        status,
        reason: reason.into(),
        headers: vec![("Content-Type".into(), "text/plain".into())],
        body: reason.as_bytes().to_vec(),
    }
}

fn decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let v = u8::from_str_radix(s.get(i + 1..i + 3)?, 16).ok()?;
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn is_reparse(p: &Path) -> bool {
    std::fs::symlink_metadata(p)
        .is_ok_and(|m| m.file_type().is_symlink() || m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
}

fn link_count(p: &Path) -> Option<u32> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};
    let f = std::fs::File::open(p).ok()?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(windows::Win32::Foundation::HANDLE(f.as_raw_handle()), &mut info) }.ok()?;
    Some(info.nNumberOfLinks)
}

/// Resolves a URL path under `root`, or says why not.
pub fn resolve(root: &Path, url_path: &str) -> Result<PathBuf, &'static str> {
    let path = url_path.split(['?', '#']).next().unwrap_or("");
    let decoded = decode(path).ok_or("bad encoding")?;
    let rel = decoded.strip_prefix('/').ok_or("not absolute")?;
    let rel = if rel.is_empty() { "index.html" } else { rel };
    if rel.contains(['\\', ':', '\0']) {
        return Err("backslash, colon or NUL");
    }
    let mut p = root.to_path_buf();
    for seg in rel.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err("empty, . or .. segment");
        }
        if seg.ends_with('.') || seg.ends_with(' ') {
            return Err("trailing dot or space");
        }
        p.push(seg);
        if is_reparse(&p) {
            return Err("reparse point (junction or symlink)");
        }
    }
    Ok(p)
}

fn content_type(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript",
        Some("css") => "text/css",
        Some("png") => "image/png",
        Some("svg") => "image/svg+xml",
        Some("json") => "application/json",
        _ => "text/plain; charset=utf-8",
    }
}

pub fn serve(root: &Path, method: &str, url_path: &str) -> Served {
    if method != "GET" && method != "HEAD" {
        return refuse(405, "method");
    }
    let p = match resolve(root, url_path) {
        Ok(p) => p,
        Err(why) => return refuse(404, why),
    };
    if !p.is_file() {
        return refuse(404, "not a file");
    }
    if link_count(&p).is_none_or(|n| n != 1) {
        return refuse(404, "hard-linked file");
    }
    match std::fs::read(&p) {
        Ok(body) if body.len() <= 32 << 20 => Served {
            status: 200,
            reason: "OK".into(),
            headers: vec![
                ("Content-Type".into(), content_type(&p).into()),
                ("Content-Security-Policy".into(), CSP.into()),
                ("X-Content-Type-Options".into(), "nosniff".into()),
                ("Cross-Origin-Resource-Policy".into(), "same-origin".into()),
                ("Cache-Control".into(), "no-store".into()),
            ],
            body,
        },
        Ok(_) => refuse(413, "too large"),
        Err(_) => refuse(404, "unreadable"),
    }
}
