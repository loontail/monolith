//! A minimal blocking HTTP/1.1 client for HTTP hooks (adapted from
//! `spikes/bridge-probe/src/http1.rs`). Plain `http://` only, one POST per connection
//! (`Connection: close`), with an overall timeout and a cancel flag that is polled while
//! waiting for the response (a PermissionRequest answered in the terminal cancels the
//! pending hook request).

use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Url {
    pub host: String,
    pub port: u16,
    pub path: String,
}

pub fn parse_url(s: &str) -> Result<Url, String> {
    let rest = if let Some(r) = s.strip_prefix("http://") {
        r
    } else if s.starts_with("https://") {
        return Err("https hook URLs are not simulated by fake-claude".into());
    } else {
        return Err(format!("not an http URL: {s}"));
    };
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    // No IPv6 literals: hook URLs Dardanus generates use 127.0.0.1.
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().map_err(|_| format!("bad port in {s}"))?),
        None => (authority.to_string(), 80),
    };
    if host.is_empty() {
        return Err(format!("no host in {s}"));
    }
    Ok(Url { host, port, path: path.to_string() })
}

#[derive(Debug, Default)]
pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

#[derive(Debug)]
pub enum HttpError {
    Connect(String),
    Io(String),
    Timeout,
    Cancelled,
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HttpError::Connect(e) => write!(f, "connection failed: {e}"),
            HttpError::Io(e) => write!(f, "I/O error: {e}"),
            HttpError::Timeout => write!(f, "timed out"),
            HttpError::Cancelled => write!(f, "cancelled"),
        }
    }
}

/// POSTs `body` as `application/json` with the given extra headers.
pub fn post_json(
    url: &Url,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<Response, HttpError> {
    let deadline = Instant::now() + timeout;
    let addr = (url.host.as_str(), url.port)
        .to_socket_addrs()
        .map_err(|e| HttpError::Connect(e.to_string()))?
        .next()
        .ok_or_else(|| HttpError::Connect(format!("cannot resolve {}", url.host)))?;
    let mut stream = TcpStream::connect_timeout(&addr, timeout.min(Duration::from_secs(5)))
        .map_err(|e| HttpError::Connect(e.to_string()))?;
    let _ = stream.set_nodelay(true);
    stream.set_write_timeout(Some(timeout.max(Duration::from_millis(1)))).map_err(io_err)?;

    let mut req = Vec::with_capacity(256 + body.len());
    let host = if url.port == 80 { url.host.clone() } else { format!("{}:{}", url.host, url.port) };
    req.extend_from_slice(format!("POST {} HTTP/1.1\r\nHost: {host}\r\n", url.path).as_bytes());
    req.extend_from_slice(b"Content-Type: application/json\r\n");
    for (k, v) in headers {
        // 2.1.326: the CLI ignores Content-Length and Transfer-Encoding set in `headers`.
        let lower = k.to_ascii_lowercase();
        if matches!(lower.as_str(), "content-length" | "transfer-encoding" | "host" | "connection" | "content-type") {
            continue;
        }
        if k.contains(['\r', '\n', ':']) || v.contains(['\r', '\n']) {
            continue;
        }
        req.extend_from_slice(format!("{k}: {v}\r\n").as_bytes());
    }
    req.extend_from_slice(format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes());
    req.extend_from_slice(body);
    stream.write_all(&req).and_then(|_| stream.flush()).map_err(io_err)?;

    stream.set_read_timeout(Some(Duration::from_millis(25))).map_err(io_err)?;
    let mut raw = Vec::new();
    let mut buf = [0u8; 16 * 1024];
    loop {
        if let Some(resp) = complete_response(&raw) {
            return Ok(resp);
        }
        if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
            let _ = stream.shutdown(std::net::Shutdown::Both);
            return Err(HttpError::Cancelled);
        }
        if Instant::now() >= deadline {
            let _ = stream.shutdown(std::net::Shutdown::Both);
            return Err(HttpError::Timeout);
        }
        match stream.read(&mut buf) {
            Ok(0) => {
                return parse_response(&raw, true).ok_or_else(|| HttpError::Io("connection closed early".into()));
            }
            Ok(n) => {
                raw.extend_from_slice(&buf[..n]);
                if raw.len() > 16 * 1024 * 1024 {
                    return Err(HttpError::Io("response too large".into()));
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::Interrupted
                ) => {}
            Err(e) => {
                return parse_response(&raw, true).ok_or_else(|| HttpError::Io(e.to_string()));
            }
        }
    }
}

fn io_err(e: io::Error) -> HttpError {
    HttpError::Io(e.to_string())
}

/// A response that is complete without waiting for the connection to close.
fn complete_response(raw: &[u8]) -> Option<Response> {
    parse_response(raw, false)
}

/// Parses a response. With `eof`, a body without length ends at the end of `raw`.
fn parse_response(raw: &[u8], eof: bool) -> Option<Response> {
    let head_end = find(raw, b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..head_end]).ok()?;
    let mut lines = head.split("\r\n");
    let mut parts = lines.next()?.splitn(3, ' ');
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    let status: u16 = parts.next()?.parse().ok()?;
    let mut content_length = None;
    let mut chunked = false;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let k = k.trim();
            if k.eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().ok();
            } else if k.eq_ignore_ascii_case("transfer-encoding") && v.trim().eq_ignore_ascii_case("chunked") {
                chunked = true;
            }
        }
    }
    let rest = &raw[head_end + 4..];
    let body = if chunked {
        dechunk(rest)?
    } else if let Some(len) = content_length {
        rest.get(..len)?.to_vec()
    } else if status == 204 || status == 304 || (100..200).contains(&status) {
        Vec::new()
    } else if eof {
        rest.to_vec()
    } else {
        return None;
    };
    Some(Response { status, body })
}

fn dechunk(mut data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let line_end = find(data, b"\r\n")?;
        let size_text = std::str::from_utf8(&data[..line_end]).ok()?;
        let size = usize::from_str_radix(size_text.split(';').next()?.trim(), 16).ok()?;
        data = &data[line_end + 2..];
        if size == 0 {
            return Some(out);
        }
        out.extend_from_slice(data.get(..size)?);
        data = data.get(size + 2..)?;
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn parses_urls() {
        assert_eq!(
            parse_url("http://127.0.0.1:4242/hooks/Stop").unwrap(),
            Url { host: "127.0.0.1".into(), port: 4242, path: "/hooks/Stop".into() }
        );
        assert_eq!(parse_url("http://localhost").unwrap().port, 80);
        assert!(parse_url("https://x").is_err());
    }

    #[test]
    fn parses_responses() {
        let r = parse_response(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}", false).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"{}"[..]));
        assert!(parse_response(b"HTTP/1.1 200 OK\r\n\r\npartial", false).is_none());
        let r = parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\r\n", false)
            .unwrap();
        assert_eq!(r.body, b"ok");
    }
}
