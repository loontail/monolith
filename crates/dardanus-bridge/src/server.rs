//! The loopback server (brief 9.3), ported from spikes/bridge-probe/src/server.rs.
//!
//! Every request goes through one dispatcher, in this order:
//!
//! 1. origin-form target without a query string, method POST;
//! 2. exactly one `Host`, equal to `127.0.0.1:<port>` or `localhost:<port>`;
//! 3. no `Origin` header at all, not even `null` (the IDE bridge had CVE-2025-52882 for
//!    missing Origin checks, brief 9.7), and no `Upgrade`;
//! 4. a known route;
//! 5. `Authorization: Bearer <token>` matched in constant time against every registered
//!    session's token for the route's role: the hook token for `/hooks`, `/relay` and
//!    `/mod`, the OTLP token for `/v1/*`. The matching token names the session; ids in
//!    the body are never used for attribution.
//!
//! Any failure of 1-5 is answered 404 with an empty body, so an unauthenticated caller
//! learns nothing, not even which routes exist (no 405, no CORS headers, no GET routes).
//! After authentication: exactly one Content-Type, `application/json` (optionally
//! `; charset=utf-8`) or exactly `application/x-protobuf` for OTLP, else 415; identity
//! Content-Encoding else 415; the body cap, declared or streamed (chunked), else 413; a
//! body that is not JSON or not the expected protobuf message gets 400. A session
//! unregistered while its request was in flight gets 404.
//!
//! Same-user rule (brief 3.11): everything that arrives is observation and is passed on as
//! a `BridgeMessage`. The only answer with content is the body `Bridge::answer` hands to
//! an open decision hook. Observation hooks are answered at once with an empty 200, so
//! `MessageDisplay` (which holds the CLI's output until the hook returns) and `SessionEnd`
//! (1.5 s budget) never wait on Dardanus.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use dardanus_core::{RequestId, SessionId};
use futures_util::StreamExt;
use opentelemetry_proto::tonic::collector::logs::v1::{ExportLogsServiceRequest, ExportLogsServiceResponse};
use opentelemetry_proto::tonic::collector::metrics::v1::{ExportMetricsServiceRequest, ExportMetricsServiceResponse};
use prost::Message;
use serde_json::Value;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::oneshot;

use crate::limiter::{Admit, RejectLimiter};
use crate::token::{self, Token};
use crate::{BridgeConfig, BridgeError, BridgeMessage, DecisionResponse, Result, SessionCredentials, otlp};

/// How long a client may take to send its body once the headers are in.
const BODY_TIMEOUT: Duration = Duration::from_secs(30);

const JSON: &str = "application/json";
const PROTOBUF: &str = "application/x-protobuf";

/// Which token a route takes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Role {
    Hook,
    Otlp,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Route {
    Hook(String),
    Relay(String),
    ModBatch,
    Metrics,
    Logs,
}

/// True for names accepted as a path segment: ASCII letters only, 1 to 64 characters
/// (hook event names such as `SessionStart`, and `statusline`).
fn is_event_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphabetic())
}

impl Route {
    fn parse(path: &str) -> Option<Route> {
        match path {
            "/mod/batch" => return Some(Route::ModBatch),
            "/v1/metrics" => return Some(Route::Metrics),
            "/v1/logs" => return Some(Route::Logs),
            _ => {}
        }
        if let Some(e) = path.strip_prefix("/hooks/") {
            return is_event_name(e).then(|| Route::Hook(e.to_string()));
        }
        if let Some(k) = path.strip_prefix("/relay/") {
            return is_event_name(k).then(|| Route::Relay(k.to_string()));
        }
        None
    }

    fn role(&self) -> Role {
        match self {
            Route::Metrics | Route::Logs => Role::Otlp,
            _ => Role::Hook,
        }
    }

    fn cap(&self, config: &BridgeConfig) -> usize {
        match self.role() {
            Role::Hook => config.max_hook_body,
            Role::Otlp => config.max_otlp_body,
        }
    }
}

/// Exact media type check. JSON may carry `charset=utf-8` (whether the CLI appends a
/// charset is undocumented, B2 HOOK-51); OTLP takes no parameters.
fn content_type_ok(value: &str, want: &str, allow_charset: bool) -> bool {
    let mut parts = value.split(';');
    let media = parts.next().unwrap_or_default().trim();
    if !media.eq_ignore_ascii_case(want) {
        return false;
    }
    parts.all(|p| {
        let p = p.trim();
        p.is_empty() || (allow_charset && p.replace(' ', "").eq_ignore_ascii_case("charset=utf-8"))
    })
}

/// The value of a header that may appear at most once. Err when it appears several times
/// or is not visible ASCII.
fn single_header<'a>(headers: &'a HeaderMap, name: &HeaderName) -> std::result::Result<Option<&'a str>, ()> {
    let mut it = headers.get_all(name).iter();
    let first = it.next();
    if it.next().is_some() {
        return Err(());
    }
    match first {
        None => Ok(None),
        Some(v) => v.to_str().map(Some).map_err(|_| ()),
    }
}

/// The presented bearer credential. Err carries the rejection reason. An empty bearer is
/// reported on its own: it is what the CLI sends when the token variable is not
/// interpolated (hooks.md:509; B2 HOOK-50).
fn bearer(headers: &HeaderMap) -> std::result::Result<&[u8], &'static str> {
    let mut values = headers.get_all(header::AUTHORIZATION).iter();
    let Some(v) = values.next() else {
        return Err("no-auth");
    };
    if values.next().is_some() {
        return Err("multiple-auth");
    }
    let b = v.as_bytes().trim_ascii();
    if b.eq_ignore_ascii_case(b"bearer") {
        return Err("empty-bearer");
    }
    if b.len() < 7 || !b[..7].eq_ignore_ascii_case(b"bearer ") {
        return Err("not-bearer");
    }
    let cred = b[7..].trim_ascii();
    if cred.is_empty() {
        return Err("empty-bearer");
    }
    Ok(cred)
}

/// A rejected request: the status to answer (always with an empty body) and the reason
/// reported in `BridgeMessage::Rejected`.
#[derive(Debug, PartialEq, Eq)]
struct Reject {
    status: StatusCode,
    reason: &'static str,
}

impl Reject {
    fn new(status: StatusCode, reason: &'static str) -> Reject {
        Reject { status, reason }
    }

    fn hidden(reason: &'static str) -> Reject {
        Reject::new(StatusCode::NOT_FOUND, reason)
    }
}

fn empty(status: StatusCode) -> Response {
    (status, Body::empty()).into_response()
}

fn with_type(content_type: &'static str, body: impl Into<Body>) -> Response {
    ([(header::CONTENT_TYPE, HeaderValue::from_static(content_type))], body.into()).into_response()
}

/// How an open decision ended.
enum Outcome {
    Answer(DecisionResponse),
    /// Unregistered, re-registered or shut down.
    Revoked,
    TimedOut,
}

struct Registration {
    hook: Token,
    otlp: Token,
    generation: u64,
}

struct Pending {
    session: SessionId,
    tx: oneshot::Sender<Outcome>,
}

#[derive(Default)]
struct Table {
    closed: bool,
    sessions: HashMap<SessionId, Registration>,
    pending: HashMap<RequestId, Pending>,
}

impl Table {
    /// Removes the session's open decisions; the caller resolves them as revoked.
    fn take_pending_of(&mut self, session: &SessionId) -> Vec<Pending> {
        let ids: Vec<RequestId> =
            self.pending.iter().filter(|(_, p)| &p.session == session).map(|(id, _)| id.clone()).collect();
        ids.into_iter().filter_map(|id| self.pending.remove(&id)).collect()
    }
}

fn revoke(pending: Vec<Pending>) {
    for p in pending {
        let _ = p.tx.send(Outcome::Revoked);
    }
}

enum Hold {
    Held,
    Closed,
    Revoked,
}

/// State shared by the `Bridge` handle and the request handlers.
pub(crate) struct Shared {
    pub(crate) port: u16,
    config: BridgeConfig,
    tx: UnboundedSender<BridgeMessage>,
    table: Mutex<Table>,
    limiter: Mutex<RejectLimiter>,
    generation: AtomicU64,
    host_ip: String,
    host_name: String,
}

impl Shared {
    pub(crate) fn new(port: u16, config: BridgeConfig, tx: UnboundedSender<BridgeMessage>) -> Shared {
        Shared {
            port,
            config,
            tx,
            table: Mutex::new(Table::default()),
            limiter: Mutex::new(RejectLimiter::new(Instant::now())),
            generation: AtomicU64::new(1),
            host_ip: format!("127.0.0.1:{port}"),
            host_name: format!("localhost:{port}"),
        }
    }

    /// The table; a poisoned lock still yields the data (no code path panics while
    /// holding it, and a stuck bridge would be worse than a stale entry).
    fn table(&self) -> MutexGuard<'_, Table> {
        self.table.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn emit(&self, message: BridgeMessage) -> bool {
        self.tx.send(message).is_ok()
    }

    pub(crate) fn register(&self, session: &SessionId) -> Result<SessionCredentials> {
        let hook = Token::generate().map_err(|e| BridgeError::Random(e.to_string()))?;
        let otlp = Token::generate().map_err(|e| BridgeError::Random(e.to_string()))?;
        let credentials = SessionCredentials { hook_token: hook.to_secret(), otlp_token: otlp.to_secret() };
        let generation = self.generation.fetch_add(1, Ordering::Relaxed);
        let revoked = {
            let mut t = self.table();
            if t.closed {
                return Err(BridgeError::Closed);
            }
            let replaced = t.sessions.insert(session.clone(), Registration { hook, otlp, generation }).is_some();
            if replaced { t.take_pending_of(session) } else { Vec::new() }
        };
        tracing::debug!(session = %session, handed_back = revoked.len(), "bridge session registered");
        revoke(revoked);
        Ok(credentials)
    }

    pub(crate) fn unregister(&self, session: &SessionId) {
        let (known, revoked) = {
            let mut t = self.table();
            let known = t.sessions.remove(session).is_some();
            (known, t.take_pending_of(session))
        };
        if known {
            tracing::debug!(session = %session, handed_back = revoked.len(), "bridge session unregistered");
        }
        revoke(revoked);
    }

    pub(crate) fn answer(&self, request: &RequestId, response: DecisionResponse) -> Result<()> {
        let mut t = self.table();
        if t.closed {
            return Err(BridgeError::Closed);
        }
        let pending = t.pending.remove(request).ok_or_else(|| BridgeError::NoSuchRequest(request.to_string()))?;
        // Sent under the lock, so a handler that finds its entry gone knows the outcome
        // is already in its channel.
        pending.tx.send(Outcome::Answer(response)).map_err(|_| BridgeError::NoSuchRequest(request.to_string()))
    }

    /// Stops accepting sessions and hands back every open decision.
    pub(crate) fn close(&self) {
        let revoked: Vec<Pending> = {
            let mut t = self.table();
            if t.closed {
                return;
            }
            t.closed = true;
            t.sessions.clear();
            t.pending.drain().map(|(_, p)| p).collect()
        };
        tracing::debug!(handed_back = revoked.len(), "bridge closed");
        revoke(revoked);
    }

    pub(crate) fn rejected_total(&self) -> u64 {
        self.limiter.lock().unwrap_or_else(|p| p.into_inner()).total()
    }

    /// Reports a rejected request, rate-limited. Only the reason is reported or logged.
    /// Rejections of authenticated requests (anything but 404) are logged as warnings:
    /// the CLI shows them as hook errors and drops the event (B2 HOOK-53, HOOK-54).
    fn reject(&self, r: &Reject) {
        let admit = self.limiter.lock().unwrap_or_else(|p| p.into_inner()).admit(Instant::now());
        if let Admit::Emit { suppressed } = admit {
            if suppressed > 0 {
                tracing::warn!(suppressed, "bridge rejections suppressed by the rate limit");
                self.emit(BridgeMessage::Rejected { reason: format!("suppressed:{suppressed}") });
            }
            if r.status == StatusCode::NOT_FOUND {
                tracing::debug!(reason = r.reason, "bridge request rejected");
            } else {
                tracing::warn!(reason = r.reason, status = r.status.as_u16(), "authenticated bridge request rejected");
            }
            self.emit(BridgeMessage::Rejected { reason: r.reason.to_string() });
        }
    }

    /// The session whose token for `role` equals `presented`. Every registration is
    /// compared, each in constant time.
    fn authenticate(&self, role: Role, presented: &[u8]) -> Option<(SessionId, u64)> {
        let t = self.table();
        if t.closed {
            return None;
        }
        let mut found = None;
        for (session, reg) in &t.sessions {
            let token = match role {
                Role::Hook => &reg.hook,
                Role::Otlp => &reg.otlp,
            };
            if token.matches(presented) {
                found = Some((session.clone(), reg.generation));
            }
        }
        found
    }

    fn is_current(&self, session: &SessionId, generation: u64) -> bool {
        let t = self.table();
        !t.closed && t.sessions.get(session).is_some_and(|r| r.generation == generation)
    }

    fn hold(&self, session: &SessionId, generation: u64, request: &RequestId, tx: oneshot::Sender<Outcome>) -> Hold {
        let mut t = self.table();
        if t.closed {
            return Hold::Closed;
        }
        if t.sessions.get(session).is_none_or(|r| r.generation != generation) {
            return Hold::Revoked;
        }
        t.pending.insert(request.clone(), Pending { session: session.clone(), tx });
        Hold::Held
    }

    fn remove_pending(&self, request: &RequestId) -> bool {
        self.table().pending.remove(request).is_some()
    }

    fn host_ok(&self, headers: &HeaderMap) -> bool {
        match single_header(headers, &header::HOST) {
            Ok(Some(h)) => h.eq_ignore_ascii_case(&self.host_ip) || h.eq_ignore_ascii_case(&self.host_name),
            _ => false,
        }
    }
}

/// The axum fallback handler: every request, every method, every path.
pub(crate) async fn dispatch(State(sh): State<Arc<Shared>>, req: Request) -> Response {
    match handle(&sh, req).await {
        Ok(response) => response,
        Err(r) => {
            sh.reject(&r);
            empty(r.status)
        }
    }
}

async fn handle(sh: &Arc<Shared>, req: Request) -> std::result::Result<Response, Reject> {
    let (parts, body) = req.into_parts();
    // 1. Target and method.
    if parts.uri.query().is_some() {
        return Err(Reject::hidden("query"));
    }
    if parts.uri.scheme().is_some() || parts.uri.authority().is_some() {
        return Err(Reject::hidden("absolute-target"));
    }
    if parts.method != Method::POST {
        return Err(Reject::hidden("method"));
    }
    // 2. Host.
    if !sh.host_ok(&parts.headers) {
        return Err(Reject::hidden("host"));
    }
    // 3. Origin (any value, "null" included) and upgrades.
    if parts.headers.contains_key(header::ORIGIN) {
        return Err(Reject::hidden("origin"));
    }
    if parts.headers.contains_key(header::UPGRADE) {
        return Err(Reject::hidden("upgrade"));
    }
    // 4. Route.
    let route = Route::parse(parts.uri.path()).ok_or(Reject::hidden("path"))?;
    // 5. Token: names the session.
    let presented = bearer(&parts.headers).map_err(Reject::hidden)?;
    let (session, generation) = sh.authenticate(route.role(), presented).ok_or(Reject::hidden("wrong-token"))?;

    // Authenticated from here on.
    let (want, charset) = match route.role() {
        Role::Hook => (JSON, true),
        Role::Otlp => (PROTOBUF, false),
    };
    match single_header(&parts.headers, &header::CONTENT_TYPE) {
        Ok(Some(ct)) if content_type_ok(ct, want, charset) => {}
        _ => return Err(Reject::new(StatusCode::UNSUPPORTED_MEDIA_TYPE, "content-type")),
    }
    match single_header(&parts.headers, &header::CONTENT_ENCODING) {
        Ok(None) => {}
        Ok(Some(e)) if e.trim().eq_ignore_ascii_case("identity") => {}
        _ => return Err(Reject::new(StatusCode::UNSUPPORTED_MEDIA_TYPE, "content-encoding")),
    }
    let cap = route.cap(&sh.config);
    let declared = parts.headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()?.parse::<u64>().ok());
    if declared.is_some_and(|n| n > cap as u64) {
        return Err(Reject::new(StatusCode::PAYLOAD_TOO_LARGE, "too-large"));
    }
    let initial = declared.map_or(0, |n| usize::try_from(n).unwrap_or(cap)).min(cap);
    let body = match tokio::time::timeout(BODY_TIMEOUT, read_body(body, cap, initial)).await {
        Ok(result) => result?,
        Err(_) => return Err(Reject::new(StatusCode::REQUEST_TIMEOUT, "body-timeout")),
    };
    if !sh.is_current(&session, generation) {
        return Err(Reject::hidden("revoked"));
    }

    match route {
        Route::Hook(event) => {
            let body = parse_json(&body)?;
            if sh.config.is_decision_event(&event) {
                Ok(decision(sh, session, generation, event, body).await)
            } else {
                sh.emit(BridgeMessage::Hook { session, event, body });
                Ok(empty(StatusCode::OK))
            }
        }
        Route::Relay(kind) => {
            let body = parse_json(&body)?;
            sh.emit(BridgeMessage::Relay { session, kind, body });
            Ok(empty(StatusCode::OK))
        }
        Route::ModBatch => {
            let body = parse_json(&body)?;
            sh.emit(BridgeMessage::ModBatch { session, body });
            Ok(empty(StatusCode::OK))
        }
        Route::Metrics => {
            let req = ExportMetricsServiceRequest::decode(body.as_slice())
                .map_err(|_| Reject::new(StatusCode::BAD_REQUEST, "bad-protobuf"))?;
            sh.emit(BridgeMessage::Otlp { session, signal: "metrics".into(), digest: otlp::digest_metrics(&req) });
            Ok(with_type(PROTOBUF, ExportMetricsServiceResponse::default().encode_to_vec()))
        }
        Route::Logs => {
            let req = ExportLogsServiceRequest::decode(body.as_slice())
                .map_err(|_| Reject::new(StatusCode::BAD_REQUEST, "bad-protobuf"))?;
            sh.emit(BridgeMessage::Otlp { session, signal: "logs".into(), digest: otlp::digest_logs(&req) });
            Ok(with_type(PROTOBUF, ExportLogsServiceResponse::default().encode_to_vec()))
        }
    }
}

/// Reads the whole body, chunked or not, refusing it as soon as it passes `cap`.
async fn read_body(body: Body, cap: usize, initial: usize) -> std::result::Result<Vec<u8>, Reject> {
    let mut stream = body.into_data_stream();
    let mut out = Vec::with_capacity(initial.min(1 << 20));
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| Reject::new(StatusCode::BAD_REQUEST, "body-read"))?;
        if out.len().saturating_add(chunk.len()) > cap {
            return Err(Reject::new(StatusCode::PAYLOAD_TOO_LARGE, "too-large"));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

fn parse_json(body: &[u8]) -> std::result::Result<Value, Reject> {
    serde_json::from_slice(body).map_err(|_| Reject::new(StatusCode::BAD_REQUEST, "bad-json"))
}

/// Holds a decision hook open until `Bridge::answer`, the timeout, a revocation or the
/// client going away, and builds the HTTP answer.
async fn decision(sh: &Arc<Shared>, session: SessionId, generation: u64, event: String, body: Value) -> Response {
    let request = match token::request_id() {
        Ok(id) => RequestId::new(id),
        Err(_) => {
            tracing::error!("the OS random number generator failed; decision handed back");
            return empty(StatusCode::OK);
        }
    };
    let (tx, rx) = oneshot::channel();
    match sh.hold(&session, generation, &request, tx) {
        Hold::Held => {}
        Hold::Closed => return empty(StatusCode::OK),
        Hold::Revoked => {
            let r = Reject::hidden("revoked");
            sh.reject(&r);
            return empty(r.status);
        }
    }
    let mut guard =
        DecisionGuard { shared: sh.clone(), session: session.clone(), request: request.clone(), rx, settled: false };
    tracing::debug!(session = %session, event = %event, "decision hook held");
    if !sh.emit(BridgeMessage::Decision { session, request, event, body }) {
        // Nobody can answer: hand back to the terminal at once.
        sh.remove_pending(&guard.request);
        guard.settled = true;
        return empty(StatusCode::OK);
    }
    match guard.wait(sh.config.decision_timeout).await {
        Outcome::Answer(DecisionResponse::Body(v)) => with_type(JSON, v.to_string()),
        Outcome::Answer(DecisionResponse::HandBack) => empty(StatusCode::OK),
        Outcome::Revoked | Outcome::TimedOut => {
            guard.closed();
            empty(StatusCode::OK)
        }
    }
}

/// Owns an open decision while its handler runs. If the handler future is dropped first
/// (hyper drops it when the client disconnects), the guard removes the entry and reports
/// `DecisionClosed`.
struct DecisionGuard {
    shared: Arc<Shared>,
    session: SessionId,
    request: RequestId,
    rx: oneshot::Receiver<Outcome>,
    settled: bool,
}

impl DecisionGuard {
    async fn wait(&mut self, timeout: Duration) -> Outcome {
        let outcome = match tokio::time::timeout(timeout, &mut self.rx).await {
            Ok(Ok(outcome)) => outcome,
            Ok(Err(_)) => Outcome::Revoked,
            Err(_) => {
                if self.shared.remove_pending(&self.request) {
                    Outcome::TimedOut
                } else {
                    // Answered or revoked just now: the outcome is already in the channel.
                    self.rx.try_recv().unwrap_or(Outcome::Revoked)
                }
            }
        };
        self.settled = true;
        outcome
    }

    fn closed(&self) {
        tracing::debug!(session = %self.session, "decision hook closed without an answer");
        self.shared
            .emit(BridgeMessage::DecisionClosed { session: self.session.clone(), request: self.request.clone() });
    }
}

impl Drop for DecisionGuard {
    fn drop(&mut self) {
        if self.settled {
            return;
        }
        let removed = self.shared.remove_pending(&self.request);
        let undelivered = self.rx.try_recv().is_ok();
        if removed || undelivered {
            self.closed();
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn routes() {
        assert_eq!(Route::parse("/hooks/PreToolUse"), Some(Route::Hook("PreToolUse".into())));
        assert_eq!(Route::parse("/hooks/Pre-ToolUse"), None);
        assert_eq!(Route::parse("/hooks/"), None);
        assert_eq!(Route::parse("/hooks/a/b"), None);
        assert_eq!(Route::parse("/hooks/.."), None);
        assert_eq!(Route::parse(&format!("/hooks/{}", "a".repeat(65))), None);
        assert_eq!(Route::parse("/relay/statusline"), Some(Route::Relay("statusline".into())));
        assert_eq!(Route::parse("/mod/batch"), Some(Route::ModBatch));
        assert_eq!(Route::parse("/mod/batch/"), None);
        assert_eq!(Route::parse("/v1/metrics").map(|r| r.role()), Some(Role::Otlp));
        assert_eq!(Route::parse("/v1/logs").map(|r| r.role()), Some(Role::Otlp));
        assert_eq!(Route::parse("/v1/traces"), None);
        assert_eq!(Route::parse("/"), None);
    }

    #[test]
    fn content_types() {
        assert!(content_type_ok("application/json", JSON, true));
        assert!(content_type_ok("Application/JSON; charset=UTF-8", JSON, true));
        assert!(content_type_ok("application/json;charset=utf-8", JSON, true));
        assert!(!content_type_ok("application/json; charset=latin1", JSON, true));
        assert!(!content_type_ok("application/json; boundary=x", JSON, true));
        assert!(!content_type_ok("text/plain", JSON, true));
        assert!(!content_type_ok("application/jsonx", JSON, true));
        assert!(content_type_ok("application/x-protobuf", PROTOBUF, false));
        assert!(!content_type_ok("application/x-protobuf; charset=utf-8", PROTOBUF, false));
        assert!(!content_type_ok("application/protobuf", PROTOBUF, false));
    }

    #[test]
    fn bearer_parsing() {
        let h = |v: &str| {
            let mut m = HeaderMap::new();
            m.insert(header::AUTHORIZATION, HeaderValue::from_str(v).unwrap());
            m
        };
        assert_eq!(bearer(&HeaderMap::new()), Err("no-auth"));
        assert_eq!(bearer(&h("Bearer")), Err("empty-bearer"));
        assert_eq!(bearer(&h("Bearer ")), Err("empty-bearer"));
        assert_eq!(bearer(&h("Basic abc")), Err("not-bearer"));
        assert_eq!(bearer(&h("bearer abc")), Ok(&b"abc"[..]));
        assert_eq!(bearer(&h("Bearer  abc ")), Ok(&b"abc"[..]));
        let mut two = h("Bearer a");
        two.append(header::AUTHORIZATION, HeaderValue::from_static("Bearer b"));
        assert_eq!(bearer(&two), Err("multiple-auth"));
    }
}
