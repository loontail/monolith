//! Request handling (brief 9.3), ported from spikes/bridge-probe/src/server.rs.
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
//! body slot of the session (`max_session_bodies`) and the whole body within
//! `body_timeout`, else 503 or 408; a body that is not JSON or not the expected protobuf
//! message gets 400. A session unregistered while its request was in flight gets 404.
//!
//! Same-user rule (brief 3.11): everything that arrives is observation and is passed on as
//! a `BridgeMessage`. The only answer with content is the body `Bridge::answer` hands to
//! an open decision hook. Observation hooks are answered at once with an empty 200, so
//! `MessageDisplay` (which holds the CLI's output until the hook returns) and `SessionEnd`
//! (1.5 s budget) never wait on Monolith.
//!
//! Locking: the session table's lock is taken before the queue's (messages of a session
//! are queued under the table lock, so a registration change is ordered with them), never
//! the other way round. An open decision is removed from the table exactly once, under
//! the lock, and whoever removes it puts the outcome in its channel before releasing the
//! lock; that is what makes `DecisionClosed` exactly-once (see `DecisionGuard`).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::http::request::Parts;
use hyper::{Method, Request, Response, StatusCode};
use monolith_core::{RequestId, SessionId};
use serde_json::Value;
use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot, watch};

use crate::limiter::{Admit, RejectLimiter};
use crate::queue::{Push, Queue};
use crate::token::{self, Token};
use crate::{BridgeConfig, BridgeError, BridgeMessage, DecisionResponse, Result, SessionCredentials, otlp};

const JSON: &str = "application/json";
const PROTOBUF: &str = "application/x-protobuf";

/// Weight counted per OTLP digest item in the message queue.
const OTLP_ITEM_WEIGHT: usize = 128;

pub(crate) type HttpResponse = Response<Full<Bytes>>;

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
        match self {
            Route::Hook(_) | Route::Relay(_) => config.max_hook_body,
            Route::ModBatch => config.max_mod_body,
            Route::Metrics | Route::Logs => config.max_otlp_body,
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

fn response(status: StatusCode, content_type: Option<&'static str>, body: Bytes) -> HttpResponse {
    let mut r = Response::new(Full::new(body));
    *r.status_mut() = status;
    if let Some(ct) = content_type {
        r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(ct));
    }
    r
}

fn empty(status: StatusCode) -> HttpResponse {
    response(status, None, Bytes::new())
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
    /// Body slots (`max_session_bodies`).
    bodies: Arc<Semaphore>,
    /// The session's own `Rejected` rate limit.
    rejections: RejectLimiter,
}

/// An authenticated request's session, as of its authentication.
struct Auth {
    session: SessionId,
    generation: u64,
    bodies: Arc<Semaphore>,
}

struct Pending {
    session: SessionId,
    event: String,
    tx: oneshot::Sender<Outcome>,
}

#[derive(Default)]
struct Table {
    closed: bool,
    sessions: HashMap<SessionId, Registration>,
    pending: HashMap<RequestId, Pending>,
}

impl Table {
    /// True while `auth`'s registration is the session's current one.
    fn is_current(&self, auth: &Auth) -> bool {
        !self.closed && self.sessions.get(&auth.session).is_some_and(|r| r.generation == auth.generation)
    }

    /// Hands back the session's open decisions; the outcome is sent under the lock.
    fn revoke_pending_of(&mut self, session: &SessionId) -> usize {
        let ids: Vec<RequestId> =
            self.pending.iter().filter(|(_, p)| &p.session == session).map(|(id, _)| id.clone()).collect();
        for id in &ids {
            if let Some(p) = self.pending.remove(id) {
                let _ = p.tx.send(Outcome::Revoked);
            }
        }
        ids.len()
    }
}

/// What `hold` did with a decision hook.
enum Hold {
    Held,
    /// Shut down or nobody listens: an empty 200 at once.
    HandBack,
    /// The registration changed: 404.
    Stale,
    /// `max_session_decisions` reached.
    TooMany,
}

/// The `answer` body check: an object whose `hookSpecificOutput.hookEventName` is the
/// held request's event (brief A.2; `monolith_adapter_claude::mapper::answer_body`).
fn check_answer(body: &Value, event: &str) -> std::result::Result<(), &'static str> {
    let out = body
        .as_object()
        .ok_or("the answer is not a JSON object")?
        .get("hookSpecificOutput")
        .and_then(Value::as_object)
        .ok_or("the answer has no hookSpecificOutput object")?;
    match out.get("hookEventName").and_then(Value::as_str) {
        Some(e) if e == event => Ok(()),
        _ => Err("hookSpecificOutput.hookEventName does not name the held request's event"),
    }
}

/// State shared by the `Bridge` handle and the request handlers.
pub(crate) struct Shared {
    pub(crate) port: u16,
    config: BridgeConfig,
    queue: Arc<Queue>,
    table: Mutex<Table>,
    /// The `Rejected` rate limit for everything without a current session.
    limiter: Mutex<RejectLimiter>,
    rejected: AtomicU64,
    generation: AtomicU64,
    /// Becomes true on `close`; ends body reads in progress.
    closing: watch::Sender<bool>,
    host_ip: String,
    host_name: String,
}

impl Drop for Shared {
    fn drop(&mut self) {
        self.queue.close_senders();
    }
}

impl Shared {
    pub(crate) fn new(port: u16, config: BridgeConfig, queue: Arc<Queue>) -> Shared {
        Shared {
            port,
            config,
            queue,
            table: Mutex::new(Table::default()),
            limiter: Mutex::new(RejectLimiter::new(Instant::now())),
            rejected: AtomicU64::new(0),
            generation: AtomicU64::new(1),
            closing: watch::Sender::new(false),
            host_ip: format!("127.0.0.1:{port}"),
            host_name: format!("localhost:{port}"),
        }
    }

    pub(crate) fn config(&self) -> &BridgeConfig {
        &self.config
    }

    /// The table; a poisoned lock still yields the data (no code path panics while
    /// holding it, and a stuck bridge would be worse than a stale entry).
    fn table(&self) -> MutexGuard<'_, Table> {
        self.table.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Resolves once `close` was called.
    async fn closed(&self) {
        let mut rx = self.closing.subscribe();
        let _ = rx.wait_for(|c| *c).await;
    }

    pub(crate) fn register(&self, session: &SessionId) -> Result<SessionCredentials> {
        let hook = Token::generate().map_err(|e| BridgeError::Random(e.to_string()))?;
        let otlp = Token::generate().map_err(|e| BridgeError::Random(e.to_string()))?;
        let credentials = SessionCredentials { hook_token: hook.to_secret(), otlp_token: otlp.to_secret() };
        let registration = Registration {
            hook,
            otlp,
            generation: self.generation.fetch_add(1, Ordering::Relaxed),
            bodies: Arc::new(Semaphore::new(self.config.max_session_bodies.max(1))),
            rejections: RejectLimiter::new(Instant::now()),
        };
        let handed_back = {
            let mut t = self.table();
            let replaced = t.sessions.insert(session.clone(), registration).is_some();
            if replaced { t.revoke_pending_of(session) } else { 0 }
        };
        tracing::debug!(session = %session, handed_back, "bridge session registered");
        Ok(credentials)
    }

    pub(crate) fn unregister(&self, session: &SessionId) {
        let (known, handed_back) = {
            let mut t = self.table();
            let known = t.sessions.remove(session).is_some();
            (known, t.revoke_pending_of(session))
        };
        if known {
            tracing::debug!(session = %session, handed_back, "bridge session unregistered");
        }
    }

    pub(crate) fn answer(&self, request: &RequestId, response: DecisionResponse) -> Result<()> {
        let mut t = self.table();
        let no_such = || BridgeError::NoSuchRequest(request.to_string());
        let pending = t.pending.get(request).ok_or_else(no_such)?;
        if let DecisionResponse::Body(body) = &response {
            check_answer(body, &pending.event)
                .map_err(|reason| BridgeError::InvalidAnswer { request: request.to_string(), reason })?;
        }
        let pending = t.pending.remove(request).ok_or_else(no_such)?;
        // Sent under the lock (the handler's receiver lives while the entry exists).
        pending.tx.send(Outcome::Answer(response)).map_err(|_| no_such())
    }

    /// Stops accepting sessions, hands back every open decision and ends body reads in
    /// progress.
    pub(crate) fn close(&self) {
        let handed_back = {
            let mut t = self.table();
            if t.closed {
                return;
            }
            t.closed = true;
            t.sessions.clear();
            let n = t.pending.len();
            for (_, p) in t.pending.drain() {
                let _ = p.tx.send(Outcome::Revoked);
            }
            n
        };
        self.closing.send_replace(true);
        tracing::debug!(handed_back, "bridge closed");
    }

    pub(crate) fn rejected_total(&self) -> u64 {
        self.rejected.load(Ordering::Relaxed)
    }

    pub(crate) fn dropped_total(&self) -> u64 {
        self.queue.dropped_total()
    }

    /// Reports a rejected request, rate-limited per bucket: the session's own after
    /// authentication (while it is current), the shared one otherwise. Only the reason
    /// and the session id are reported or logged. Rejections of authenticated requests
    /// (anything but 404) are logged as warnings: the CLI shows them as hook errors and
    /// drops the event (B2 HOOK-53, HOOK-54).
    fn reject(&self, r: &Reject, auth: Option<&Auth>) {
        self.rejected.fetch_add(1, Ordering::Relaxed);
        let now = Instant::now();
        let own = auth.and_then(|a| {
            let mut t = self.table();
            t.sessions
                .get_mut(&a.session)
                .filter(|reg| reg.generation == a.generation)
                .map(|reg| reg.rejections.admit(now))
        });
        // The suppressed count belongs to the bucket that admitted this one.
        let (admit, bucket) = match own {
            Some(admit) => (admit, auth.map(|a| a.session.clone())),
            None => (self.limiter.lock().unwrap_or_else(|p| p.into_inner()).admit(now), None),
        };
        let Admit::Emit { suppressed } = admit else {
            return;
        };
        let session = auth.map(|a| a.session.clone());
        if suppressed > 0 {
            tracing::warn!(suppressed, "bridge rejections suppressed by the rate limit");
            self.queue.push_observation(
                BridgeMessage::Rejected { reason: format!("suppressed:{suppressed}"), session: bucket },
                0,
            );
        }
        match &session {
            Some(s) if r.status != StatusCode::NOT_FOUND => {
                tracing::warn!(reason = r.reason, status = r.status.as_u16(), session = %s, "authenticated bridge request rejected");
            }
            _ => tracing::debug!(reason = r.reason, "bridge request rejected"),
        }
        self.queue.push_observation(BridgeMessage::Rejected { reason: r.reason.to_string(), session }, 0);
    }

    /// The session whose token for `role` equals `presented`. Every registration is
    /// compared, each in constant time.
    fn authenticate(&self, role: Role, presented: &[u8]) -> Option<Auth> {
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
                found = Some(Auth { session: session.clone(), generation: reg.generation, bodies: reg.bodies.clone() });
            }
        }
        found
    }

    /// Queues an observation message of `auth`'s session, checking under the table lock
    /// that the registration is still current: a message of an old registration is never
    /// queued after `unregister` or a new `register` (they take the same lock).
    fn emit(&self, auth: &Auth, message: BridgeMessage, weight: usize) -> std::result::Result<(), Reject> {
        let t = self.table();
        if !t.is_current(auth) {
            return Err(Reject::hidden("revoked"));
        }
        let pushed = self.queue.push_observation(message, weight);
        drop(t);
        if pushed == Push::Dropped {
            tracing::debug!(session = %auth.session, "bridge message dropped: the receiver is behind");
        }
        Ok(())
    }

    /// Opens a decision: checks the registration and the session's decision cap, queues
    /// `Decision` and records the entry, all under the table lock, so `Decision` always
    /// precedes its `DecisionClosed` and never follows a revocation.
    fn hold(&self, auth: &Auth, request: &RequestId, event: String, body: Value, tx: oneshot::Sender<Outcome>) -> Hold {
        let mut t = self.table();
        if t.closed {
            return Hold::HandBack;
        }
        if !t.is_current(auth) {
            return Hold::Stale;
        }
        let open = t.pending.values().filter(|p| p.session == auth.session).count();
        if open >= self.config.max_session_decisions.max(1) {
            return Hold::TooMany;
        }
        let message = BridgeMessage::Decision {
            session: auth.session.clone(),
            request: request.clone(),
            event: event.clone(),
            body,
        };
        if !self.queue.push_decision(message) {
            return Hold::HandBack;
        }
        t.pending.insert(request.clone(), Pending { session: auth.session.clone(), event, tx });
        Hold::Held
    }

    /// The decision timed out: removes its entry, or, when someone removed it first,
    /// takes the outcome they left in the channel.
    fn expire(&self, request: &RequestId, rx: &mut oneshot::Receiver<Outcome>) -> Outcome {
        let mut t = self.table();
        if t.pending.remove(request).is_some() { Outcome::TimedOut } else { rx.try_recv().unwrap_or(Outcome::Revoked) }
    }

    fn host_ok(&self, headers: &HeaderMap) -> bool {
        match single_header(headers, &header::HOST) {
            Ok(Some(h)) => h.eq_ignore_ascii_case(&self.host_ip) || h.eq_ignore_ascii_case(&self.host_name),
            _ => false,
        }
    }
}

/// The service: every request, every method, every path.
pub(crate) async fn dispatch(sh: &Arc<Shared>, req: Request<Incoming>) -> HttpResponse {
    let (parts, body) = req.into_parts();
    let (route, auth) = match admit(sh, &parts) {
        Ok(admitted) => admitted,
        Err(r) => {
            sh.reject(&r, None);
            return empty(r.status);
        }
    };
    match serve(sh, &parts, body, route, &auth).await {
        Ok(response) => response,
        Err(r) => {
            sh.reject(&r, Some(&auth));
            empty(r.status)
        }
    }
}

/// Checks 1-5: everything before authentication.
fn admit(sh: &Shared, parts: &Parts) -> std::result::Result<(Route, Auth), Reject> {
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
    let auth = sh.authenticate(route.role(), presented).ok_or(Reject::hidden("wrong-token"))?;
    Ok((route, auth))
}

/// Everything after authentication.
async fn serve(
    sh: &Arc<Shared>,
    parts: &Parts,
    body: Incoming,
    route: Route,
    auth: &Auth,
) -> std::result::Result<HttpResponse, Reject> {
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
    let deadline = tokio::time::Instant::now() + sh.config.body_timeout;
    let (bytes, slot) = tokio::select! {
        biased;
        () = sh.closed() => return Err(Reject::hidden("revoked")),
        read = read_body(auth, body, cap, initial, deadline) => read?,
    };
    // Cheap early check; `emit` and `hold` check again under the lock.
    if !sh.table().is_current(auth) {
        return Err(Reject::hidden("revoked"));
    }
    let weight = bytes.len();

    let response = match route {
        Route::Hook(event) => {
            let body = parse_json(&bytes)?;
            drop(bytes);
            if sh.config.is_decision_event(&event) {
                return Ok(decision(sh, auth, event, body, slot).await);
            }
            sh.emit(auth, BridgeMessage::Hook { session: auth.session.clone(), event, body }, weight)?;
            empty(StatusCode::OK)
        }
        Route::Relay(kind) => {
            let body = parse_json(&bytes)?;
            sh.emit(auth, BridgeMessage::Relay { session: auth.session.clone(), kind, body }, weight)?;
            empty(StatusCode::OK)
        }
        Route::ModBatch => {
            let body = parse_json(&bytes)?;
            sh.emit(auth, BridgeMessage::ModBatch { session: auth.session.clone(), body }, weight)?;
            empty(StatusCode::OK)
        }
        Route::Metrics | Route::Logs => {
            let (signal, digested) = match route {
                Route::Metrics => ("metrics", otlp::digest_metrics(&bytes)),
                _ => ("logs", otlp::digest_logs(&bytes)),
            };
            let (digest, items) = digested.map_err(|_| Reject::new(StatusCode::BAD_REQUEST, "bad-protobuf"))?;
            let message = BridgeMessage::Otlp { session: auth.session.clone(), signal: signal.into(), digest };
            sh.emit(auth, message, weight.saturating_add(items.saturating_mul(OTLP_ITEM_WEIGHT)))?;
            // An empty Export*ServiceResponse encodes to zero bytes.
            response(StatusCode::OK, Some(PROTOBUF), Bytes::new())
        }
    };
    drop(slot);
    Ok(response)
}

/// Takes one of the session's body slots and reads the whole body, chunked or not,
/// refusing it as soon as it passes `cap`; both before `deadline`. The slot is handed
/// back with the body and held until the message is queued.
async fn read_body(
    auth: &Auth,
    mut body: Incoming,
    cap: usize,
    initial: usize,
    deadline: tokio::time::Instant,
) -> std::result::Result<(Vec<u8>, OwnedSemaphorePermit), Reject> {
    let slot = match tokio::time::timeout_at(deadline, auth.bodies.clone().acquire_owned()).await {
        Ok(Ok(slot)) => slot,
        Ok(Err(_)) => return Err(Reject::hidden("revoked")),
        Err(_) => return Err(Reject::new(StatusCode::SERVICE_UNAVAILABLE, "busy")),
    };
    let read = async {
        let mut out = Vec::with_capacity(initial.min(1 << 20));
        while let Some(frame) = body.frame().await {
            let frame = frame.map_err(|_| Reject::new(StatusCode::BAD_REQUEST, "body-read"))?;
            if let Ok(chunk) = frame.into_data() {
                if out.len().saturating_add(chunk.len()) > cap {
                    return Err(Reject::new(StatusCode::PAYLOAD_TOO_LARGE, "too-large"));
                }
                out.extend_from_slice(&chunk);
            }
        }
        Ok(out)
    };
    match tokio::time::timeout_at(deadline, read).await {
        Ok(read) => read.map(|bytes| (bytes, slot)),
        Err(_) => Err(Reject::new(StatusCode::REQUEST_TIMEOUT, "body-timeout")),
    }
}

fn parse_json(body: &[u8]) -> std::result::Result<Value, Reject> {
    serde_json::from_slice(body).map_err(|_| Reject::new(StatusCode::BAD_REQUEST, "bad-json"))
}

/// Holds a decision hook open until `Bridge::answer`, the timeout, a revocation or the
/// client going away, and builds the HTTP answer. The body slot is released once the
/// decision is queued.
async fn decision(
    sh: &Arc<Shared>,
    auth: &Auth,
    event: String,
    body: Value,
    slot: OwnedSemaphorePermit,
) -> HttpResponse {
    let request = match token::request_id() {
        Ok(id) => RequestId::new(id),
        Err(_) => {
            tracing::error!("the OS random number generator failed; decision handed back");
            return empty(StatusCode::OK);
        }
    };
    let (tx, rx) = oneshot::channel();
    let held = sh.hold(auth, &request, event, body, tx);
    drop(slot);
    match held {
        Hold::Held => {}
        Hold::HandBack => return empty(StatusCode::OK),
        Hold::Stale => {
            let r = Reject::hidden("revoked");
            sh.reject(&r, Some(auth));
            return empty(r.status);
        }
        Hold::TooMany => {
            // Handed back to the terminal, and reported.
            sh.reject(&Reject::new(StatusCode::OK, "too-many-decisions"), Some(auth));
            return empty(StatusCode::OK);
        }
    }
    // No await point between `hold` and the guard: from here on, the guard owns the entry.
    let mut guard = DecisionGuard { shared: sh.clone(), session: auth.session.clone(), request, rx, settled: false };
    tracing::debug!(session = %auth.session, "decision hook held");
    match guard.wait(sh.config.decision_timeout).await {
        Some(DecisionResponse::Body(v)) => response(StatusCode::OK, Some(JSON), Bytes::from(v.to_string())),
        Some(DecisionResponse::HandBack) | None => empty(StatusCode::OK),
    }
}

/// Owns an open decision while its handler runs, and reports `DecisionClosed` exactly
/// once unless the app answered:
///
/// - the entry is removed exactly once, under the table lock: by `answer` (outcome
///   `Answer`), a revocation (`Revoked`), `expire` (timed out) or the guard's drop
///   (client gone), and the remover sends the outcome before releasing the lock;
/// - `wait` reports `DecisionClosed` for every outcome but `Answer`;
/// - if the handler future is dropped first (hyper drops it when the client disconnects,
///   or the connection is aborted), the guard removes the entry itself and reports it,
///   or finds the outcome already sent and reports it unless it is `Answer`.
struct DecisionGuard {
    shared: Arc<Shared>,
    session: SessionId,
    request: RequestId,
    rx: oneshot::Receiver<Outcome>,
    settled: bool,
}

impl DecisionGuard {
    /// The app's answer, or `None` when the decision closed without one (reported).
    async fn wait(&mut self, timeout: Duration) -> Option<DecisionResponse> {
        let outcome = match tokio::time::timeout(timeout, &mut self.rx).await {
            Ok(Ok(outcome)) => outcome,
            Ok(Err(_)) => Outcome::Revoked,
            Err(_) => self.shared.expire(&self.request, &mut self.rx),
        };
        self.settled = true;
        match outcome {
            Outcome::Answer(response) => Some(response),
            Outcome::Revoked | Outcome::TimedOut => {
                self.closed();
                None
            }
        }
    }

    fn closed(&self) {
        tracing::debug!(session = %self.session, "decision hook closed without an answer");
        self.shared.queue.push_decision(BridgeMessage::DecisionClosed {
            session: self.session.clone(),
            request: self.request.clone(),
        });
    }
}

impl Drop for DecisionGuard {
    fn drop(&mut self) {
        if self.settled {
            return;
        }
        let answered = {
            let mut t = self.shared.table();
            t.pending.remove(&self.request).is_none() && matches!(self.rx.try_recv(), Ok(Outcome::Answer(_)))
        };
        if !answered {
            self.closed();
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use crate::queue;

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
        let c = BridgeConfig::default();
        assert_eq!(Route::Hook("Stop".into()).cap(&c), 32 << 20);
        assert_eq!(Route::Relay("statusline".into()).cap(&c), 32 << 20);
        assert_eq!(Route::ModBatch.cap(&c), 4 << 20);
        assert_eq!(Route::Logs.cap(&c), 2 << 20);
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

    #[test]
    fn answers_must_name_the_held_event() {
        let ok = serde_json::json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "decline" } });
        assert_eq!(check_answer(&ok, "Elicitation"), Ok(()));
        assert!(check_answer(&ok, "PermissionRequest").is_err());
        assert!(check_answer(&serde_json::json!([]), "Elicitation").is_err());
        assert!(check_answer(&serde_json::json!({ "hookSpecificOutput": "x" }), "Elicitation").is_err());
        assert!(check_answer(&serde_json::json!({ "hookSpecificOutput": {} }), "Elicitation").is_err());
    }

    /// The emit-time check: a message of an old registration is never queued, even when
    /// the request authenticated (and passed the early check) before the change.
    #[test]
    fn stale_registrations_never_emit() {
        let (q, mut rx) = queue::channel(16, usize::MAX);
        let sh = Shared::new(1, BridgeConfig::default(), q);
        let session = SessionId::new("s");
        let creds = sh.register(&session).unwrap();
        let old = sh.authenticate(Role::Hook, creds.hook_token.expose().as_bytes()).unwrap();
        let message = || BridgeMessage::Hook { session: session.clone(), event: "Stop".into(), body: Value::Null };
        assert_eq!(sh.emit(&old, message(), 0), Ok(()));
        sh.register(&session).unwrap();
        assert_eq!(sh.emit(&old, message(), 0), Err(Reject::hidden("revoked")));
        let (tx, _rx) = oneshot::channel();
        assert!(matches!(
            sh.hold(&old, &RequestId::new("r"), "PermissionRequest".into(), Value::Null, tx),
            Hold::Stale
        ));
        sh.unregister(&session);
        assert_eq!(sh.emit(&old, message(), 0), Err(Reject::hidden("revoked")));
        assert_eq!(rx.try_recv(), Some(message()));
        assert_eq!(rx.try_recv(), None);
    }
}
