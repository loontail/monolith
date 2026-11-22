//! A minimal blocking HTTP/1.1 client over `std::net::TcpStream`.
//!
//! Used by the relay (one POST to the loopback bridge, then exit) and by the selftest
//! (hand-built requests with wrong Host, Origin or Content-Type headers, which a normal
//! client library would not send). Every request uses `Connection: close`, so the
//! response ends when the server closes the connection. Nothing here logs: callers
//! decide what to print, and the relay prints nothing (brief A.1, B2 HOOK-64).

use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream};
use std::time::Duration;

/// Timeouts for one request.
#[derive(Clone, Copy, Debug)]
pub struct Timeouts {
    pub connect: Duration,
    pub io: Duration,
}

impl Timeouts {
    /// Short timeouts for the relay: a hook must never hold up the CLI.
    pub const RELAY: Timeouts = Timeouts {
        connect: Duration::from_millis(500),
        io: Duration::from_millis(1500),
    };
    /// Generous timeouts for the selftest.
    pub const TEST: Timeouts = Timeouts {
        connect: Duration::from_secs(2),
        io: Duration::from_secs(10),
    };
}

/// A parsed response: status code, lower-cased header pairs and the body.
#[derive(Debug, Default)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

/// Loopback address of the bridge server.
pub fn loopback(port: u16) -> SocketAddr {
    SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port))
}

/// Builds a POST request with the given extra headers. `Host` is written exactly as
/// given (the selftest passes wrong values on purpose); `Content-Length` and
/// `Connection: close` are always added.
pub fn build_post(path: &str, host: &str, extra_headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
    let mut req = Vec::with_capacity(256 + body.len());
    req.extend_from_slice(format!("POST {path} HTTP/1.1\r\nHost: {host}\r\n").as_bytes());
    for (k, v) in extra_headers {
        req.extend_from_slice(format!("{k}: {v}\r\n").as_bytes());
    }
    req.extend_from_slice(
        format!(
            "Content-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .as_bytes(),
    );
    req.extend_from_slice(body);
    req
}

/// Sends raw request bytes and reads the whole response (the server closes the
/// connection because the request says `Connection: close`). A write error is not
/// fatal: a server that rejects a request early may close its read side, and the
/// response it already sent is still worth reading.
pub fn send_raw(addr: SocketAddr, request: &[u8], t: Timeouts) -> io::Result<Response> {
    let mut stream = TcpStream::connect_timeout(&addr, t.connect)?;
    stream.set_read_timeout(Some(t.io))?;
    stream.set_write_timeout(Some(t.io))?;
    stream.set_nodelay(true)?;
    let write_result = stream.write_all(request).and_then(|_| stream.flush());
    let mut raw = Vec::new();
    let read_result = read_to_end_capped(&mut stream, &mut raw, 64 * 1024 * 1024);
    if raw.is_empty() {
        write_result?;
        read_result?;
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "empty response",
        ));
    }
    parse_response(&raw)
}

fn read_to_end_capped(stream: &mut TcpStream, out: &mut Vec<u8>, cap: usize) -> io::Result<()> {
    let mut buf = [0u8; 16 * 1024];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => return Ok(()),
            Ok(n) => {
                out.extend_from_slice(&buf[..n]);
                if out.len() > cap {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "response too large",
                    ));
                }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
}

/// Parses a `Connection: close` response. Supports `Content-Length` bodies, chunked
/// bodies and bodies that end with the connection.
pub fn parse_response(raw: &[u8]) -> io::Result<Response> {
    let bad = |m: &str| io::Error::new(io::ErrorKind::InvalidData, m.to_string());
    let head_end = find(raw, b"\r\n\r\n").ok_or_else(|| bad("no header terminator"))?;
    let head = std::str::from_utf8(&raw[..head_end]).map_err(|_| bad("non-UTF-8 header"))?;
    let mut lines = head.split("\r\n");
    let status_line = lines.next().ok_or_else(|| bad("no status line"))?;
    let mut parts = status_line.splitn(3, ' ');
    let version = parts.next().unwrap_or_default();
    if !version.starts_with("HTTP/1.") {
        return Err(bad("not an HTTP/1.x response"));
    }
    let status: u16 = parts
        .next()
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| bad("bad status code"))?;
    let mut headers = Vec::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    let rest = &raw[head_end + 4..];
    let mut resp = Response {
        status,
        headers,
        body: Vec::new(),
    };
    let chunked = resp
        .header("transfer-encoding")
        .is_some_and(|v| v.eq_ignore_ascii_case("chunked"));
    if chunked {
        resp.body = dechunk(rest).ok_or_else(|| bad("bad chunked body"))?;
    } else if let Some(len) = resp
        .header("content-length")
        .and_then(|v| v.parse::<usize>().ok())
    {
        resp.body = rest.get(..len).ok_or_else(|| bad("short body"))?.to_vec();
    } else {
        resp.body = rest.to_vec();
    }
    Ok(resp)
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

/// One authenticated JSON POST to the loopback bridge, as the relay sends it. Returns
/// the status code. The token goes only into the `Authorization` header.
pub fn post_json(port: u16, path: &str, token: &str, body: &[u8], t: Timeouts) -> io::Result<u16> {
    let host = format!("127.0.0.1:{port}");
    let auth = format!("Bearer {token}");
    let req = build_post(
        path,
        &host,
        &[
            ("Authorization", &auth),
            ("Content-Type", "application/json"),
        ],
        body,
    );
    send_raw(loopback(port), &req, t).map(|r| r.status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_content_length_and_chunked() {
        let r = parse_response(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok").unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"ok"[..]));
        let r = parse_response(
            b"HTTP/1.1 404 Not Found\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n",
        )
        .unwrap();
        assert_eq!((r.status, r.body.as_slice()), (404, &b"abc"[..]));
    }

    #[test]
    fn build_post_has_no_extra_headers() {
        let req = build_post("/x", "127.0.0.1:1", &[], b"{}");
        let text = String::from_utf8(req).unwrap();
        assert!(text.starts_with("POST /x HTTP/1.1\r\nHost: 127.0.0.1:1\r\n"));
        assert!(text.ends_with("Content-Length: 2\r\nConnection: close\r\n\r\n{}"));
    }
}
