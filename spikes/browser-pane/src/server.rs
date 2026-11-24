//! A loopback HTTP/1.1 server for the test pages (127.0.0.1 only, a free port). Hosts are
//! told apart by the Host header: `127.0.0.1`, `localhost` and `*.localhost` all resolve to
//! loopback inside Chromium. Every request is logged with its Host and Cookie header.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;

use crate::Shared;

pub fn start(shared: Arc<Shared>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1");
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let s = shared.clone();
            std::thread::spawn(move || {
                let _ = handle(&s, conn);
            });
        }
    });
    port
}

fn pages_dir() -> PathBuf {
    PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/pages"))
}

fn query<'a>(q: &'a str, key: &str) -> Option<&'a str> {
    q.split('&').find_map(|kv| kv.strip_prefix(key).and_then(|r| r.strip_prefix('=')))
}

fn handle(s: &Shared, mut conn: TcpStream) -> std::io::Result<()> {
    conn.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut reader = BufReader::new(conn.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let mut headers = Vec::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h)? == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.trim_end().split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    let get = |k: &str| headers.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
    if let Some(len) = get("content-length").and_then(|v| v.parse::<usize>().ok()) {
        let mut body = vec![0u8; len.min(1 << 20)];
        reader.read_exact(&mut body)?;
    }
    let host = get("host").unwrap_or_default();
    let cookie = get("cookie");
    let (path, q) = target.split_once('?').unwrap_or((&target, ""));
    s.http_log.lock().unwrap().push(json!({
        "t": s.ms(), "method": method, "host": host, "path": path, "query": q, "upgrade": get("upgrade"), "cookie": cookie, "origin": get("origin"),
        "secFetchSite": get("sec-fetch-site"),
    }));

    let host_name = host.split(':').next().unwrap_or("").to_string();
    let (status, ctype, extra, body): (u16, &str, Vec<String>, Vec<u8>) = match path {
        "/api/data" => (200, "application/json", vec![], br#"{"ok":true,"items":[1,2,3]}"#.to_vec()),
        "/set-cookies" => {
            // Host-only and domain cookies set by a response, persistent for an hour.
            let extra = vec![
                "Set-Cookie: pg_host=1; Path=/; Max-Age=3600".to_string(),
                format!("Set-Cookie: pg_dom=1; Domain={host_name}; Path=/; Max-Age=3600"),
            ];
            (200, "text/html", extra, b"<!doctype html><title>cookies set</title>set".to_vec())
        }
        "/echo-cookies" => {
            let b = json!({ "host": host, "cookie": cookie }).to_string().into_bytes();
            (200, "application/json", vec![], b)
        }
        "/authorize" => {
            // The identity provider: sets its own session cookie and redirects back.
            let redirect = query(q, "redirect_uri").map(decode).unwrap_or_default();
            let state = query(q, "state").unwrap_or("");
            let loc = format!("{redirect}?code=c0de42&state={state}");
            let extra =
                vec![format!("Location: {loc}"), "Set-Cookie: idp_session=1; Path=/; Max-Age=3600; HttpOnly".into()];
            (302, "text/plain", extra, b"redirect".to_vec())
        }
        "/slow" => {
            let ms = query(q, "ms").and_then(|v| v.parse::<u64>().ok()).unwrap_or(500).min(10_000);
            std::thread::sleep(Duration::from_millis(ms));
            (200, "text/plain", vec![], b"slow".to_vec())
        }
        _ => {
            let name = path.trim_start_matches('/');
            let name = if name.is_empty() { "probe.html" } else { name };
            let ok = name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
                && !name.starts_with('.');
            match ok.then(|| std::fs::read(pages_dir().join(name)).ok()).flatten() {
                Some(b) => {
                    let ct = if name.ends_with(".js") {
                        "text/javascript"
                    } else if name.ends_with(".css") {
                        "text/css"
                    } else {
                        "text/html; charset=utf-8"
                    };
                    (200, ct, vec![], b)
                }
                None => (404, "text/plain", vec![], b"not found".to_vec()),
            }
        }
    };
    let reason = match status {
        200 => "OK",
        302 => "Found",
        _ => "Not Found",
    };
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n",
        body.len()
    );
    for e in extra {
        head.push_str(&e);
        head.push_str("\r\n");
    }
    head.push_str("\r\n");
    conn.write_all(head.as_bytes())?;
    if method != "HEAD" {
        conn.write_all(&body)?;
    }
    conn.flush()
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
