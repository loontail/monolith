//! A raw HTTP/1.1 client over a tokio `TcpStream` (port of spikes/bridge-probe/src/http1.rs)
//! and a test harness around a real `Bridge`. Requests are built by hand so tests can send
//! what a normal client library would refuse to: wrong Host, Origin, duplicate headers,
//! absolute targets, chunked bodies.

use std::io;
use std::time::Duration;

use monolith_bridge::{Bridge, BridgeConfig, BridgeMessage, BridgeReceiver, DecisionResponse, SessionCredentials};
use monolith_core::{RequestId, SessionId};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

pub const JSON_CT: (&str, &str) = ("Content-Type", "application/json");
/// The only event the default configuration holds, and its route.
pub const EVENT: &str = "Elicitation";
pub const PATH: &str = "/hooks/Elicitation";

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

/// A POST without `Connection: close`, for keep-alive connections.
pub fn post_keep_alive(path: &str, host: &str, headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
    let mut req = format!("POST {path} HTTP/1.1\r\nHost: {host}\r\n").into_bytes();
    for (k, v) in headers {
        req.extend_from_slice(format!("{k}: {v}\r\n").as_bytes());
    }
    req.extend_from_slice(format!("Content-Length: {}\r\n\r\n", body.len()).as_bytes());
    req.extend_from_slice(body);
    req
}

/// Reads exactly one response (empty or `Content-Length` body) from an open connection.
pub async fn read_one(stream: &mut TcpStream) -> io::Result<Response> {
    let mut raw = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        if let Some(end) = find(&raw, b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&raw[..end]).to_ascii_lowercase();
            let len = head
                .lines()
                .find_map(|l| l.strip_prefix("content-length:"))
                .and_then(|v| v.trim().parse::<usize>().ok())
                .unwrap_or(0);
            if raw.len() >= end + 4 + len {
                return parse_response(&raw[..end + 4 + len]);
            }
        }
        let n = tokio::time::timeout(WAIT, stream.read(&mut buf))
            .await
            .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "no response"))??;
        if n == 0 {
            return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "closed before a response"));
        }
        raw.extend_from_slice(&buf[..n]);
    }
}

/// Reads until the peer closes the connection (end of stream or reset) and returns what
/// arrived; `None` if it is still open after `limit`.
pub async fn read_until_closed(stream: &mut TcpStream, limit: Duration) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    let deadline = tokio::time::Instant::now() + limit;
    loop {
        match tokio::time::timeout_at(deadline, stream.read(&mut buf)).await {
            Err(_) => return None,
            Ok(Ok(0)) | Ok(Err(_)) => return Some(out),
            Ok(Ok(n)) => out.extend_from_slice(&buf[..n]),
        }
    }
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
    pub rx: BridgeReceiver,
    pub port: u16,
    pub session: SessionId,
    pub creds: SessionCredentials,
}

impl Harness {
    pub async fn start() -> Harness {
        Harness::with_config(BridgeConfig::default()).await
    }

    pub async fn with_config(config: BridgeConfig) -> Harness {
        let (bridge, rx) = Bridge::start(config).await.expect("bridge starts");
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

    pub async fn send(&self, request: &[u8]) -> Response {
        send_raw(self.port, request).await.expect("a response")
    }

    /// Sends `request` and hands its decision back as soon as it is held: the response, and
    /// the session and body of the decision.
    pub async fn hand_back(&mut self, request: &[u8]) -> (Response, SessionId, Value) {
        let (port, request) = (self.port, request.to_vec());
        let sent = tokio::spawn(async move { send_raw(port, &request).await.expect("a response") });
        let (session, id, body) = self.held().await;
        self.bridge.answer(&id, DecisionResponse::HandBack).expect("answered");
        (sent.await.expect("sent"), session, body)
    }

    /// The next message, which must be a held decision.
    pub async fn held(&mut self) -> (SessionId, RequestId, Value) {
        match self.next().await {
            BridgeMessage::Decision { session, request, event, body } => {
                assert_eq!(event, EVENT);
                (session, request, body)
            }
            other => panic!("expected Decision, got {other:?}"),
        }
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
        std::iter::from_fn(|| self.rx.try_recv().ok()).collect()
    }

    /// An authenticated JSON POST request for `path` with the session's hook token.
    pub fn hook_request(&self, path: &str, body: &Value) -> Vec<u8> {
        post(path, &self.host(), &[("Authorization", &self.hook_auth()), JSON_CT], body.to_string().as_bytes())
    }

    /// The same without `Connection: close`.
    pub fn hook_request_keep_alive(&self, path: &str, body: &Value) -> Vec<u8> {
        post_keep_alive(
            path,
            &self.host(),
            &[("Authorization", &self.hook_auth()), JSON_CT],
            body.to_string().as_bytes(),
        )
    }

    /// A connection whose authenticated JSON POST head (with `Expect: 100-continue`) was
    /// written and whose body the handler is now reading: hyper sends `100 Continue`
    /// exactly when the handler first polls the body, which is after every check before
    /// it and after the session's body slot was taken. The body is returned for later.
    pub async fn partial(&self, path: &str, body: &Value) -> (TcpStream, Vec<u8>) {
        let body = body.to_string().into_bytes();
        let headers = [("Authorization", self.hook_auth()), ("Content-Type", JSON_CT.1.to_string())];
        let mut head = format!("POST {path} HTTP/1.1\r\nHost: {}\r\n", self.host());
        for (k, v) in &headers {
            head.push_str(&format!("{k}: {v}\r\n"));
        }
        head.push_str(&format!("Expect: 100-continue\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()));
        let mut stream = TcpStream::connect(("127.0.0.1", self.port)).await.expect("connects");
        stream.write_all(head.as_bytes()).await.expect("written");
        let mut got = Vec::new();
        let mut buf = [0u8; 256];
        while find(&got, b"\r\n\r\n").is_none() {
            let n =
                tokio::time::timeout(WAIT, stream.read(&mut buf)).await.expect("100 Continue in time").expect("read");
            assert!(n > 0, "closed before 100 Continue: {}", String::from_utf8_lossy(&got));
            got.extend_from_slice(&buf[..n]);
        }
        assert!(got.starts_with(b"HTTP/1.1 100"), "{}", String::from_utf8_lossy(&got));
        (stream, body)
    }

    /// Opens a connection and waits until the server has served one request on it, so it
    /// is accepted and idle when this returns.
    pub async fn idle_connection(&mut self) -> TcpStream {
        let mut stream = TcpStream::connect(("127.0.0.1", self.port)).await.expect("connects");
        stream.write_all(&self.hook_request_keep_alive(PATH, &elicitation(0))).await.expect("written");
        self.answered(&mut stream).await;
        stream
    }

    /// Hands back the decision of the request that was written to `stream` and reads its
    /// response.
    pub async fn answered(&mut self, stream: &mut TcpStream) -> Value {
        let (_, request, body) = self.held().await;
        self.bridge.answer(&request, DecisionResponse::HandBack).expect("answered");
        assert!(read_one(stream).await.expect("a response").is_empty_status(200));
        body
    }
}

/// The body of a decision hook, told apart by `n`.
pub fn elicitation(n: u64) -> Value {
    hook_body(EVENT, serde_json::json!({ "mcp_server_name": "x", "message": "m", "mode": "form", "n": n }))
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
