//! A raw HTTP/1.1 client over a tokio `TcpStream` (port of spikes/bridge-probe/src/http1.rs)
//! and a test harness around a real `Bridge`. Requests are built by hand so tests can send
//! what a normal client library would refuse to: wrong Host, Origin, duplicate headers,
//! absolute targets, chunked bodies.

use std::io;
use std::time::Duration;

use dardanus_bridge::{Bridge, BridgeConfig, BridgeMessage, SessionCredentials};
use dardanus_core::SessionId;
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

pub const JSON_CT: (&str, &str) = ("Content-Type", "application/json");
pub const PROTOBUF_CT: (&str, &str) = ("Content-Type", "application/x-protobuf");

/// How long a test waits for a message or a response before it fails.
pub const WAIT: Duration = Duration::from_secs(10);

#[derive(Debug, Default)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    pub fn is_empty_status(&self, status: u16) -> bool {
        self.status == status && self.body.is_empty()
    }

    pub fn json(&self) -> Option<Value> {
        serde_json::from_slice(&self.body).ok()
    }
}

/// A POST with the given headers. `Host` is written exactly as given; `Content-Length`
/// and `Connection: close` are always added.
pub fn post(path: &str, host: &str, headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
    let mut req = format!("POST {path} HTTP/1.1\r\nHost: {host}\r\n").into_bytes();
    for (k, v) in headers {
        req.extend_from_slice(format!("{k}: {v}\r\n").as_bytes());
    }
    req.extend_from_slice(format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes());
    req.extend_from_slice(body);
    req
}

/// Sends raw request bytes and reads the whole response (`Connection: close`). A write
/// error is not fatal: a server that rejects early may stop reading, and the response it
/// already sent is still worth reading.
pub async fn send_raw(port: u16, request: &[u8]) -> io::Result<Response> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await?;
    stream.set_nodelay(true)?;
    let written = stream.write_all(request).await;
    let mut raw = Vec::new();
    let read = tokio::time::timeout(WAIT, stream.read_to_end(&mut raw))
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "no response"))?;
    if raw.is_empty() {
        written?;
        read?;
        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "empty response"));
    }
    parse_response(&raw)
}

pub fn parse_response(raw: &[u8]) -> io::Result<Response> {
    let bad = |m: &str| io::Error::new(io::ErrorKind::InvalidData, m.to_string());
    let head_end = find(raw, b"\r\n\r\n").ok_or_else(|| bad("no header terminator"))?;
    let head = std::str::from_utf8(&raw[..head_end]).map_err(|_| bad("non-UTF-8 header"))?;
    let mut lines = head.split("\r\n");
    let status_line = lines.next().ok_or_else(|| bad("no status line"))?;
    let mut parts = status_line.splitn(3, ' ');
    if !parts.next().unwrap_or_default().starts_with("HTTP/1.") {
        return Err(bad("not an HTTP/1.x response"));
    }
    let status: u16 = parts.next().and_then(|s| s.parse().ok()).ok_or_else(|| bad("bad status code"))?;
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    let rest = &raw[head_end + 4..];
    let mut resp = Response { status, headers, body: Vec::new() };
    if resp.header("transfer-encoding").is_some_and(|v| v.eq_ignore_ascii_case("chunked")) {
        resp.body = dechunk(rest).ok_or_else(|| bad("bad chunked body"))?;
    } else if let Some(len) = resp.header("content-length").and_then(|v| v.parse::<usize>().ok()) {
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

pub fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// A real bridge, its message receiver and one registered session.
pub struct Harness {
    pub bridge: Bridge,
    pub rx: UnboundedReceiver<BridgeMessage>,
    pub port: u16,
    pub session: SessionId,
    pub creds: SessionCredentials,
}

impl Harness {
    pub async fn start() -> Harness {
        Harness::with_config(BridgeConfig::default()).await
    }

    pub async fn with_config(config: BridgeConfig) -> Harness {
        let (tx, rx) = unbounded_channel();
        let bridge = Bridge::start(config, tx).await.expect("bridge starts");
        let port = bridge.port();
        let session = SessionId::new("session-a");
        let creds = bridge.register_session(&session).expect("session registers");
        Harness { bridge, rx, port, session, creds }
    }

    pub fn host(&self) -> String {
        format!("127.0.0.1:{}", self.port)
    }

    pub fn hook_auth(&self) -> String {
        format!("Bearer {}", self.creds.hook_token.expose())
    }

    pub fn otlp_auth(&self) -> String {
        format!("Bearer {}", self.creds.otlp_token.expose())
    }

    pub async fn send(&self, request: &[u8]) -> Response {
        send_raw(self.port, request).await.expect("a response")
    }

    /// An authenticated JSON POST with the session's hook token.
    pub async fn post_json(&self, path: &str, body: &Value) -> Response {
        let auth = self.hook_auth();
        self.send(&post(path, &self.host(), &[("Authorization", &auth), JSON_CT], body.to_string().as_bytes())).await
    }

    /// An authenticated protobuf POST with the session's OTLP token.
    pub async fn post_otlp(&self, path: &str, body: &[u8]) -> Response {
        let auth = self.otlp_auth();
        self.send(&post(path, &self.host(), &[("Authorization", &auth), PROTOBUF_CT], body)).await
    }

    /// The next message; fails the test after `WAIT`.
    pub async fn next(&mut self) -> BridgeMessage {
        tokio::time::timeout(WAIT, self.rx.recv()).await.expect("a message in time").expect("the channel is open")
    }

    /// Asserts that no message arrives within `d`.
    pub async fn quiet_for(&mut self, d: Duration) {
        if let Ok(Some(m)) = tokio::time::timeout(d, self.rx.recv()).await {
            panic!("unexpected message: {m:?}");
        }
    }

    /// Every message already queued.
    pub fn drain(&mut self) -> Vec<BridgeMessage> {
        let mut out = Vec::new();
        while let Ok(m) = self.rx.try_recv() {
            out.push(m);
        }
        out
    }
}

/// A hook body of the shape the CLI sends.
pub fn hook_body(event: &str, extra: Value) -> Value {
    let mut v = serde_json::json!({
        "session_id": "vendor-session-1",
        "transcript_path": "C:/scratch/transcript.jsonl",
        "cwd": "C:/scratch",
        "hook_event_name": event,
    });
    if let (Some(obj), Value::Object(extra)) = (v.as_object_mut(), extra) {
        obj.extend(extra);
    }
    v
}
