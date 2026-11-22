//! The loopback bridge server (brief §9.3).
//!
//! Routes (POST only): `/hooks/{event}`, `/relay/{kind}`, `/mod/batch`, `/v1/metrics`,
//! `/v1/logs`. Every request goes through one dispatcher, in this order:
//!
//! 1. no query string, origin-form target, method POST;
//! 2. exactly one `Host`, equal to `127.0.0.1:<port>` or `localhost:<port>`;
//! 3. no `Origin` header at all (recorded; brief §9.3 asks S2 to confirm the CLI sends
//!    none, and the IDE bridge had CVE-2025-52882 for missing Origin checks, brief §9.7);
//! 4. a known route;
//! 5. `Authorization: Bearer <token>` compared in constant time, with the bridge token
//!    for hooks/relay/mod and the separate OTLP token for `/v1/*`;
//!
//! Any failure of 1-5 is answered 404 with an empty body, so an unauthenticated caller
//! learns nothing, not even which routes exist (no 405, no CORS headers, no GET data
//! routes). After authentication: exact Content-Type (`application/json`, optionally
//! `; charset=utf-8`; `application/x-protobuf` for OTLP) else 415, identity
//! Content-Encoding else 415, body caps else 413.
//!
//! Same-user rule (brief §3.11): nothing that arrives here can approve anything, write
//! to a PTY or change settings. The only answer with content is the spike's scripted
//! PermissionRequest policy for `-p` runs, which brief §10.1 allows in a spike harness.

use std::net::SocketAddr;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use anyhow::{Context, Result};
use axum::Router;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use opentelemetry_proto::tonic::collector::logs::v1::{
    ExportLogsServiceRequest, ExportLogsServiceResponse,
};
use opentelemetry_proto::tonic::collector::metrics::v1::{
    ExportMetricsServiceRequest, ExportMetricsServiceResponse,
};
use prost::Message;
use serde_json::{Value, json};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

use crate::otlp;
use crate::record::{HeaderInfo, Recorder, Source, clip};
use crate::secret::Token;

/// Body caps in bytes. B2 HOOK-54: request sizes are undocumented and a 413 drops the
/// event silently, so the JSON caps are generous (Write content, Read/Bash output and
/// PostToolBatch arrays travel in hook bodies); the summary records the largest seen.
#[derive(Debug, Clone, Copy)]
pub struct Caps {
    pub json: usize,
    pub mod_batch: usize,
    pub otlp: usize,
}

impl Caps {
    pub const DEFAULT: Caps = Caps {
        json: 32 * 1024 * 1024,
        mod_batch: 8 * 1024 * 1024,
        otlp: 16 * 1024 * 1024,
    };
}

/// How PermissionRequest hooks are answered.
#[derive(Debug, Clone, Copy)]
pub enum Policy {
    /// `-p` runs only (brief §10.1): first request allow, second deny, later ones an
    /// empty 2xx (no decision).
    AllowThenDeny,
    /// Interactive runs: never decide (brief §3.4, §10.1). Optionally hold the request
    /// open for a while to observe what the TUI shows meanwhile, then answer empty 2xx
    /// ("Answer in terminal", hooks.md:1078 "2xx with an empty body: success").
    NoDecision { hold: Duration },
}

pub struct Config {
    pub caps: Caps,
    pub policy: Policy,
}

pub struct Shared {
    pub port: u16,
    bridge: Token,
    otlp: Token,
    cfg: Config,
    rec: Mutex<Recorder>,
    permission_n: AtomicU32,
}

impl Shared {
    /// The recorder; a poisoned lock still yields the data.
    pub fn rec(&self) -> MutexGuard<'_, Recorder> {
        self.rec.lock().unwrap_or_else(|p| p.into_inner())
    }
}

pub struct Running {
    pub port: u16,
    pub shared: Arc<Shared>,
    stop: Option<oneshot::Sender<()>>,
    task: JoinHandle<()>,
}

/// Binds 127.0.0.1:0 (brief §9.3: loopback only, port 0) and starts serving.
pub async fn start(
    bridge: Token,
    otlp_token: Token,
    cfg: Config,
    rec: Recorder,
) -> Result<Running> {
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
        .await
        .context("binding 127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let shared = Arc::new(Shared {
        port,
        bridge,
        otlp: otlp_token,
        cfg,
        rec: Mutex::new(rec),
        permission_n: AtomicU32::new(0),
    });
    let app = Router::new().fallback(dispatch).with_state(shared.clone());
    let (tx, rx) = oneshot::channel::<()>();
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async {
                let _ = rx.await;
            })
            .await;
    });
    Ok(Running {
        port,
        shared,
        stop: Some(tx),
        task,
    })
}

impl Running {
    /// Stops accepting requests; after this the tokens are useless (brief §9.3:
    /// "rejected after the session ends").
    pub async fn stop(mut self) -> Arc<Shared> {
        if let Some(tx) = self.stop.take() {
            let _ = tx.send(());
        }
        if tokio::time::timeout(Duration::from_secs(3), &mut self.task)
            .await
            .is_err()
        {
            self.task.abort();
        }
        self.shared
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Route {
    Hook(String),
    Relay(String),
    ModBatch,
    Metrics,
    Logs,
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
            return bridge_probe::is_event_name(e).then(|| Route::Hook(e.to_string()));
        }
        if let Some(k) = path.strip_prefix("/relay/") {
            return bridge_probe::is_event_name(k).then(|| Route::Relay(k.to_string()));
        }
        None
    }

    fn is_otlp(&self) -> bool {
        matches!(self, Route::Metrics | Route::Logs)
    }

    fn key(&self) -> String {
        match self {
            Route::Hook(e) => format!("hooks/{e}"),
            Route::Relay(k) => format!("relay/{k}"),
            Route::ModBatch => "mod/batch".into(),
            Route::Metrics => "v1/metrics".into(),
            Route::Logs => "v1/logs".into(),
        }
    }

    fn fixture_label(&self) -> String {
        self.key().replace('/', "-")
    }

    fn cap(&self, caps: &Caps) -> usize {
        match self {
            Route::Hook(_) | Route::Relay(_) => caps.json,
            Route::ModBatch => caps.mod_batch,
            Route::Metrics | Route::Logs => caps.otlp,
        }
    }
}

fn empty(status: StatusCode) -> Response {
    (status, Body::empty()).into_response()
}

fn not_found() -> Response {
    empty(StatusCode::NOT_FOUND)
}

/// Exact media type check. JSON may carry `charset=utf-8` (whether the CLI appends a
/// charset is undocumented, B2 HOOK-51); OTLP takes no parameters.
pub fn content_type_ok(value: &str, want: &str, allow_charset: bool) -> bool {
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

/// Checks `Authorization: Bearer <token>`. Err carries the rejection reason. An empty
/// bearer is reported on its own: it is what the CLI sends when the token variable is
/// not interpolated (hooks.md:509 "References to unlisted variables are replaced with
/// empty strings"; B2 HOOK-50 for the merged `httpHookAllowedEnvVars` list).
fn check_auth(headers: &HeaderMap, token: &Token) -> std::result::Result<(), &'static str> {
    let mut values = headers.get_all(header::AUTHORIZATION).iter();
    let Some(v) = values.next() else {
        return Err("no-auth");
    };
    if values.next().is_some() {
        return Err("multiple-auth");
    }
    let b = v.as_bytes();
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
    if token.matches(cred) {
        Ok(())
    } else {
        Err("wrong-token")
    }
}

fn single_header<'a>(
    headers: &'a HeaderMap,
    name: &header::HeaderName,
) -> std::result::Result<Option<&'a str>, ()> {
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

fn header_info(h: &HeaderMap) -> HeaderInfo {
    let get = |n: &header::HeaderName| h.get(n).and_then(|v| v.to_str().ok()).map(str::to_string);
    let mut names: Vec<String> = h.keys().map(|k| k.as_str().to_string()).collect();
    names.sort();
    names.dedup();
    let extra = h
        .iter()
        .filter(|(k, _)| k.as_str().starts_with("x-"))
        .map(|(k, v)| {
            format!(
                "{}: {}",
                k.as_str(),
                clip(v.to_str().unwrap_or("<non-ascii>"), 80)
            )
        })
        .collect();
    HeaderInfo {
        names,
        content_type: get(&header::CONTENT_TYPE),
        content_encoding: get(&header::CONTENT_ENCODING),
        user_agent: get(&header::USER_AGENT),
        accept: get(&header::ACCEPT),
        extra,
    }
}

async fn dispatch(State(sh): State<Arc<Shared>>, req: Request) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let headers = req.headers().clone();
    let reject = |reason: &str, detail: &str| {
        sh.rec().reject(reason, method.as_str(), &path, detail);
        not_found()
    };

    // 1. Target and method.
    if req.uri().query().is_some() {
        return reject("query", "");
    }
    if req.uri().authority().is_some() {
        return reject("absolute-target", "");
    }
    if method != Method::POST {
        return reject("method", "");
    }
    // 2. Host.
    let host_ok = match single_header(&headers, &header::HOST) {
        Ok(Some(h)) => {
            let ok = h.eq_ignore_ascii_case(&format!("127.0.0.1:{}", sh.port))
                || h.eq_ignore_ascii_case(&format!("localhost:{}", sh.port));
            if !ok {
                sh.rec().note_rejected_host(h);
            }
            ok
        }
        Ok(None) => {
            sh.rec().note_rejected_host("<missing>");
            false
        }
        Err(()) => {
            sh.rec().note_rejected_host("<several or non-ASCII>");
            false
        }
    };
    if !host_ok {
        return reject("host", "");
    }
    // 3. Origin: any value, even "null", is refused.
    if let Some(origin) = headers.get(header::ORIGIN) {
        let v = origin.to_str().unwrap_or("<non-ascii>").to_string();
        sh.rec().note_origin(&v);
        return reject("origin", &v);
    }
    // 4. Route.
    let Some(route) = Route::parse(&path) else {
        return reject("path", "");
    };
    // 5. Token: bridge token for hooks/relay/mod, OTLP token for /v1/* (one per server
    // role, brief §9.3).
    let token = if route.is_otlp() {
        &sh.otlp
    } else {
        &sh.bridge
    };
    if let Err(reason) = check_auth(&headers, token) {
        return reject(reason, "");
    }

    // Authenticated from here on.
    let info = header_info(&headers);
    let (want, charset) = if route.is_otlp() {
        ("application/x-protobuf", false)
    } else {
        ("application/json", true)
    };
    match single_header(&headers, &header::CONTENT_TYPE) {
        Ok(Some(ct)) if content_type_ok(ct, want, charset) => {}
        Ok(ct) => {
            let ct = ct.unwrap_or("<missing>").to_string();
            sh.rec().reject("content-type", method.as_str(), &path, &ct);
            return empty(StatusCode::UNSUPPORTED_MEDIA_TYPE);
        }
        Err(()) => {
            sh.rec()
                .reject("content-type", method.as_str(), &path, "<several>");
            return empty(StatusCode::UNSUPPORTED_MEDIA_TYPE);
        }
    }
    if let Some(enc) = info
        .content_encoding
        .as_deref()
        .filter(|e| !e.eq_ignore_ascii_case("identity"))
    {
        // B2 OTEL-27: compression is pinned off in the settings env; gzip would show here.
        sh.rec()
            .reject("content-encoding", method.as_str(), &path, enc);
        return empty(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let cap = route.cap(&sh.cfg.caps);
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|n| n > cap as u64) {
        sh.rec().reject(
            "too-large",
            method.as_str(),
            &path,
            &format!("declared {} > cap {cap}", declared.unwrap_or(0)),
        );
        return empty(StatusCode::PAYLOAD_TOO_LARGE);
    }
    let body = match axum::body::to_bytes(req.into_body(), cap).await {
        Ok(b) => b,
        Err(_) => {
            sh.rec().reject(
                "too-large",
                method.as_str(),
                &path,
                &format!("body over cap {cap} or unreadable"),
            );
            return empty(StatusCode::PAYLOAD_TOO_LARGE);
        }
    };

    match &route {
        Route::Hook(event) => handle_hook(&sh, &route, event, &info, &body).await,
        Route::Relay(kind) => handle_relay(&sh, &route, kind, &info, &body),
        Route::ModBatch => handle_mod(&sh, &route, &info, &body),
        Route::Metrics | Route::Logs => handle_otlp(&sh, &route, &info, &body),
    }
}

fn parse_json(sh: &Shared, route: &Route, body: &[u8]) -> Option<Value> {
    match serde_json::from_slice::<Value>(body) {
        Ok(v) => Some(v),
        Err(e) => {
            sh.rec()
                .anomaly(format!("{}: body is not JSON ({e})", route.key()));
            None
        }
    }
}

/// Saves the raw JSON body (or `.bin` if it is not JSON).
fn save_raw(sh: &Shared, route: &Route, parsed: &Option<Value>, body: &[u8]) {
    let ext = if parsed.is_some() { "json" } else { "bin" };
    sh.rec().save_fixture(&route.fixture_label(), ext, body);
}

/// PermissionRequest answers (brief A.2; hooks.md:2204-2232): `hookEventName` is
/// required; no `updatedInput` (brief §3.9), no `updatedPermissions`.
pub fn allow_body() -> Value {
    json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } } })
}

pub fn deny_body() -> Value {
    json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": {
        "behavior": "deny",
        "message": "Denied by the Dardanus S2 spike harness (scripted test of a hook deny).",
        "interrupt": false
    } } })
}

async fn handle_hook(
    sh: &Arc<Shared>,
    route: &Route,
    event: &str,
    info: &HeaderInfo,
    body: &[u8],
) -> Response {
    let parsed = parse_json(sh, route, body);
    {
        let mut rec = sh.rec();
        rec.accept(&route.key(), info, body.len());
        if let Some(v) = &parsed {
            rec.note_hook(event, v, Source::Hook);
        }
    }
    save_raw(sh, route, &parsed, body);
    if event != "PermissionRequest" {
        // Observation events: empty 2xx at once (B2 HOOK-53; MessageDisplay without
        // displayContent, brief A.3; UserPromptSubmit must not hold the prompt, HOOK-13).
        return empty(StatusCode::OK);
    }
    let n = sh.permission_n.fetch_add(1, Ordering::SeqCst) + 1;
    let tool = parsed
        .as_ref()
        .and_then(|v| v.get("tool_name"))
        .and_then(Value::as_str)
        .unwrap_or("<none>")
        .to_string();
    let (decision, answer) = match sh.cfg.policy {
        Policy::AllowThenDeny => match n {
            1 => ("allow", Some(allow_body())),
            2 => ("deny", Some(deny_body())),
            _ => ("none (empty 2xx)", None),
        },
        Policy::NoDecision { hold } => {
            if !hold.is_zero() {
                tokio::time::sleep(hold).await;
            }
            ("none (empty 2xx, answered in the terminal)", None)
        }
    };
    sh.rec().note_permission(n, &tool, decision);
    match answer {
        Some(v) => ([(header::CONTENT_TYPE, "application/json")], v.to_string()).into_response(),
        None => empty(StatusCode::OK),
    }
}

fn handle_relay(
    sh: &Arc<Shared>,
    route: &Route,
    kind: &str,
    info: &HeaderInfo,
    body: &[u8],
) -> Response {
    let parsed = parse_json(sh, route, body);
    {
        let mut rec = sh.rec();
        rec.accept(&route.key(), info, body.len());
        if let Some(v) = &parsed {
            if kind == "statusline" {
                rec.note_statusline(v);
            } else {
                rec.note_hook(kind, v, Source::Relay);
            }
        }
    }
    save_raw(sh, route, &parsed, body);
    empty(StatusCode::OK)
}

fn handle_mod(sh: &Arc<Shared>, route: &Route, info: &HeaderInfo, body: &[u8]) -> Response {
    let parsed = parse_json(sh, route, body);
    {
        let mut rec = sh.rec();
        rec.accept(&route.key(), info, body.len());
        if let Some(v) = &parsed {
            rec.note_mod_batch(v);
        }
    }
    save_raw(sh, route, &parsed, body);
    empty(StatusCode::OK)
}

/// Decodes the export request, stores only the filtered digest (never the raw body,
/// which carries identity attributes) and replies 200 with an empty export response
/// (brief A.6 bullet 4).
fn handle_otlp(sh: &Arc<Shared>, route: &Route, info: &HeaderInfo, body: &[u8]) -> Response {
    let logs = matches!(route, Route::Logs);
    let digest = if logs {
        ExportLogsServiceRequest::decode(body).map(|r| otlp::digest_logs(&r))
    } else {
        ExportMetricsServiceRequest::decode(body).map(|r| otlp::digest_metrics(&r))
    };
    let mut rec = sh.rec();
    rec.accept(&route.key(), info, body.len());
    let digest = match digest {
        Ok(d) => d,
        Err(e) => {
            rec.anomaly(format!("{}: protobuf decode failed ({e})", route.key()));
            return empty(StatusCode::BAD_REQUEST);
        }
    };
    rec.note_otlp(logs, &digest);
    let text = serde_json::to_vec_pretty(&digest.json).unwrap_or_default();
    rec.save_fixture(&format!("{}-digest", route.fixture_label()), "json", &text);
    drop(rec);
    let reply = if logs {
        ExportLogsServiceResponse::default().encode_to_vec()
    } else {
        ExportMetricsServiceResponse::default().encode_to_vec()
    };
    ([(header::CONTENT_TYPE, "application/x-protobuf")], reply).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes_and_content_types() {
        assert_eq!(
            Route::parse("/hooks/PreToolUse"),
            Some(Route::Hook("PreToolUse".into()))
        );
        assert_eq!(Route::parse("/hooks/Pre-ToolUse"), None);
        assert_eq!(Route::parse("/hooks/"), None);
        assert_eq!(
            Route::parse("/relay/statusline"),
            Some(Route::Relay("statusline".into()))
        );
        assert_eq!(Route::parse("/v1/traces"), None);
        assert!(content_type_ok(
            "application/json",
            "application/json",
            true
        ));
        assert!(content_type_ok(
            "application/json; charset=UTF-8",
            "application/json",
            true
        ));
        assert!(!content_type_ok(
            "application/json; charset=latin1",
            "application/json",
            true
        ));
        assert!(!content_type_ok("text/plain", "application/json", true));
        assert!(content_type_ok(
            "application/x-protobuf",
            "application/x-protobuf",
            false
        ));
        assert!(!content_type_ok(
            "application/x-protobuf; charset=utf-8",
            "application/x-protobuf",
            false
        ));
    }
}
