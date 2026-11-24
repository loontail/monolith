//! `bridge-probe selftest`: exercises the server, the relay and the generated files
//! without launching claude. Everything is written under the system temp folder and
//! removed again when every check passes.

use std::fs;
use std::io::{self, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::{ExitCode, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use bridge_probe::http1::{self, Response, Timeouts};
use opentelemetry_proto::tonic::collector::logs::v1::ExportLogsServiceRequest;
use opentelemetry_proto::tonic::collector::metrics::v1::{
    ExportMetricsServiceRequest, ExportMetricsServiceResponse,
};
use opentelemetry_proto::tonic::common::v1::{AnyValue, KeyValue, any_value};
use opentelemetry_proto::tonic::logs::v1::{LogRecord, ResourceLogs, ScopeLogs};
use opentelemetry_proto::tonic::metrics::v1::{
    Metric, NumberDataPoint, ResourceMetrics, ScopeMetrics, Sum, metric, number_data_point,
};
use opentelemetry_proto::tonic::resource::v1::Resource;
use prost::Message;
use serde_json::{Value, json};

use crate::generate::{
    self, HTTP_HOOK_EVENTS, Layout, MOD_TEMPLATE, PLUGIN_NAME, RELAY_HOOK_EVENTS,
};
use crate::launch::{ENV_DEV_SETTINGS, files_leaking, short_id};
use crate::record::Recorder;
use crate::secret::Token;
use crate::server::{self, Caps, Config, Policy, Shared, allow_body, deny_body};

const SESSION: &str = "selftest-session-0001";
const FAKE_EMAIL: &str = "selftest-user@example.invalid";
const FAKE_ORG: &str = "0f0f0f0f-1111-4222-8333-944444444444";
const FAKE_PROMPT: &str = "selftest prompt text that must not be stored";

struct Checks {
    items: Vec<(String, bool, String)>,
}

impl Checks {
    fn check(&mut self, name: &str, ok: bool, detail: impl Into<String>) {
        self.items.push((name.to_string(), ok, detail.into()));
    }
}

/// The sample guard used when the harness runs outside clean-env (same shape as
/// scripts/lib/MonolithDev.psm1 New-DevSettingsGuardJson).
fn sample_guard() -> Value {
    let mut env = serde_json::Map::new();
    for n in [
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_BASE_URL",
        "ANTHROPIC_CUSTOM_HEADERS",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
        "CLAUDE_CODE_USE_ANTHROPIC_AWS",
        "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
        "CLAUDE_CODE_USE_MANTLE",
    ] {
        env.insert(n.into(), Value::String(String::new()));
    }
    json!({ "env": Value::Object(env), "cleanupPeriodDays": 3650 })
}

struct Ctx {
    port: u16,
    small_port: u16,
    bridge: String,
    otlp: String,
    layout: Layout,
    guard: Value,
}

impl Ctx {
    fn host(&self) -> String {
        format!("127.0.0.1:{}", self.port)
    }
    fn send(&self, port: u16, raw: &[u8]) -> io::Result<Response> {
        http1::send_raw(http1::loopback(port), raw, Timeouts::TEST)
    }
    fn post(
        &self,
        path: &str,
        host: &str,
        headers: &[(&str, &str)],
        body: &[u8],
    ) -> io::Result<Response> {
        self.send(self.port, &http1::build_post(path, host, headers, body))
    }
    /// An authenticated JSON POST to a hook-style route.
    fn post_json(&self, path: &str, body: &Value) -> io::Result<Response> {
        let auth = format!("Bearer {}", self.bridge);
        self.post(
            path,
            &self.host(),
            &[
                ("Authorization", &auth),
                ("Content-Type", "application/json"),
            ],
            body.to_string().as_bytes(),
        )
    }
}

fn status(r: &io::Result<Response>) -> String {
    match r {
        Ok(r) => r.status.to_string(),
        Err(e) => format!("error: {e}"),
    }
}

fn is(r: &io::Result<Response>, code: u16) -> bool {
    r.as_ref().is_ok_and(|r| r.status == code)
}

fn is_empty_status(r: &io::Result<Response>, code: u16) -> bool {
    r.as_ref()
        .is_ok_and(|r| r.status == code && r.body.is_empty())
}

fn kv(k: &str, v: &str) -> KeyValue {
    KeyValue {
        key: k.into(),
        value: Some(AnyValue {
            value: Some(any_value::Value::StringValue(v.into())),
        }),
        ..Default::default()
    }
}

fn metrics_request() -> Vec<u8> {
    ExportMetricsServiceRequest {
        resource_metrics: vec![ResourceMetrics {
            resource: Some(Resource {
                attributes: vec![
                    kv("service.name", "claude-code"),
                    kv("service.version", "0.0.0-selftest"),
                    kv("user.email", FAKE_EMAIL),
                ],
                ..Default::default()
            }),
            scope_metrics: vec![ScopeMetrics {
                metrics: vec![Metric {
                    name: "claude_code.session.count".into(),
                    data: Some(metric::Data::Sum(Sum {
                        data_points: vec![NumberDataPoint {
                            attributes: vec![
                                kv("session.id", SESSION),
                                kv("app.entrypoint", "cli"),
                                kv("terminal.type", "Monolith"),
                                kv("organization.id", FAKE_ORG),
                                kv("user.account_uuid", FAKE_ORG),
                            ],
                            value: Some(number_data_point::Value::AsInt(1)),
                            ..Default::default()
                        }],
                        ..Default::default()
                    })),
                    ..Default::default()
                }],
                ..Default::default()
            }],
            ..Default::default()
        }],
    }
    .encode_to_vec()
}

fn logs_request() -> Vec<u8> {
    ExportLogsServiceRequest {
        resource_logs: vec![ResourceLogs {
            resource: Some(Resource {
                attributes: vec![kv("service.name", "claude-code")],
                ..Default::default()
            }),
            scope_logs: vec![ScopeLogs {
                log_records: vec![LogRecord {
                    body: Some(AnyValue {
                        value: Some(any_value::Value::StringValue(
                            "claude_code.user_prompt".into(),
                        )),
                    }),
                    attributes: vec![
                        kv("event.name", "user_prompt"),
                        kv("session.id", SESSION),
                        kv("prompt", FAKE_PROMPT),
                        kv("user.email", FAKE_EMAIL),
                    ],
                    ..Default::default()
                }],
                ..Default::default()
            }],
            ..Default::default()
        }],
    }
    .encode_to_vec()
}

/// Runs the relay with exactly the given MONOLITH_* variables. Returns (exit code,
/// stdout, duration).
fn run_relay(
    relay: &Path,
    args: &[&str],
    env: &[(&str, String)],
    stdin: &[u8],
) -> io::Result<(Option<i32>, Vec<u8>, Duration)> {
    let mut cmd = std::process::Command::new(relay);
    cmd.args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("MONOLITH_")
        {
            cmd.env_remove(k);
        }
    }
    for (k, v) in env {
        cmd.env(k, v);
    }
    let started = Instant::now();
    let mut child = cmd.spawn()?;
    if let Some(mut input) = child.stdin.take() {
        let _ = input.write_all(stdin);
    }
    let deadline = started + Duration::from_secs(10);
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break Some(s);
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            break None;
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    let elapsed = started.elapsed();
    let mut out = Vec::new();
    if let Some(mut so) = child.stdout.take() {
        let _ = so.read_to_end(&mut out);
    }
    let _ = child.wait();
    Ok((status.and_then(|s| s.code()), out, elapsed))
}

fn http_checks(c: &mut Checks, x: &Ctx) {
    let host = x.host();
    let ok_auth = format!("Bearer {}", x.bridge);
    let json_ct = ("Content-Type", "application/json");
    let pre = json!({ "hook_event_name": "PreToolUse", "session_id": SESSION, "tool_name": "Read", "tool_input": {} });
    let pre_b = pre.to_string();
    let pre_b = pre_b.as_bytes();

    let r = x.post("/hooks/PreToolUse", &host, &[json_ct], pre_b);
    c.check(
        "no token -> 404, empty body",
        is_empty_status(&r, 404),
        status(&r),
    );
    let wrong = format!("Bearer {}", "0".repeat(64));
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[("Authorization", &wrong), json_ct],
        pre_b,
    );
    c.check("wrong token -> 404", is_empty_status(&r, 404), status(&r));
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[("Authorization", "Bearer "), json_ct],
        pre_b,
    );
    c.check(
        "empty bearer (uninterpolated variable) -> 404",
        is_empty_status(&r, 404),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[("Authorization", &format!("Basic {}", x.bridge)), json_ct],
        pre_b,
    );
    c.check(
        "non-bearer scheme -> 404",
        is_empty_status(&r, 404),
        status(&r),
    );
    let evil = format!("evil.example:{}", x.port);
    let r = x.post(
        "/hooks/PreToolUse",
        &evil,
        &[("Authorization", &ok_auth), json_ct],
        pre_b,
    );
    c.check("wrong Host -> 404", is_empty_status(&r, 404), status(&r));
    let r = x.post(
        "/hooks/PreToolUse",
        "127.0.0.1",
        &[("Authorization", &ok_auth), json_ct],
        pre_b,
    );
    c.check(
        "Host without port -> 404",
        is_empty_status(&r, 404),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse",
        &format!("localhost:{}", x.port),
        &[("Authorization", &ok_auth), json_ct],
        pre_b,
    );
    c.check(
        "Host localhost:<port> -> 200",
        is_empty_status(&r, 200),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[
            ("Authorization", &ok_auth),
            json_ct,
            ("Origin", "http://evil.example"),
        ],
        pre_b,
    );
    c.check(
        "Origin header (valid token) -> 404",
        is_empty_status(&r, 404),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[("Authorization", &ok_auth), json_ct, ("Origin", "null")],
        pre_b,
    );
    c.check("Origin: null -> 404", is_empty_status(&r, 404), status(&r));
    let get = format!(
        "GET /hooks/PreToolUse HTTP/1.1\r\nHost: {host}\r\nAuthorization: {ok_auth}\r\nConnection: close\r\n\r\n"
    );
    let r = x.send(x.port, get.as_bytes());
    c.check(
        "GET on a route (valid token) -> 404, no 405",
        is_empty_status(&r, 404),
        status(&r),
    );
    let opts = format!(
        "OPTIONS /hooks/PreToolUse HTTP/1.1\r\nHost: {host}\r\nOrigin: http://evil.example\r\nAccess-Control-Request-Method: POST\r\nConnection: close\r\n\r\n"
    );
    let r = x.send(x.port, opts.as_bytes());
    let no_cors = r.as_ref().is_ok_and(|r| {
        r.status == 404
            && !r
                .headers
                .iter()
                .any(|(k, _)| k.starts_with("access-control-"))
    });
    c.check(
        "CORS preflight -> 404 without Access-Control headers",
        no_cors,
        status(&r),
    );
    let r = x.post(
        "/admin",
        &host,
        &[("Authorization", &ok_auth), json_ct],
        b"{}",
    );
    c.check(
        "unknown path (valid token) -> 404",
        is_empty_status(&r, 404),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse?x=1",
        &host,
        &[("Authorization", &ok_auth), json_ct],
        pre_b,
    );
    c.check("query string -> 404", is_empty_status(&r, 404), status(&r));
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[("Authorization", &ok_auth), ("Content-Type", "text/plain")],
        pre_b,
    );
    c.check(
        "wrong Content-Type -> 415",
        is_empty_status(&r, 415),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[("Authorization", &ok_auth)],
        pre_b,
    );
    c.check(
        "missing Content-Type -> 415",
        is_empty_status(&r, 415),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[
            ("Authorization", &ok_auth),
            ("Content-Type", "application/json; charset=utf-8"),
        ],
        pre_b,
    );
    c.check(
        "application/json; charset=utf-8 -> 200",
        is_empty_status(&r, 200),
        status(&r),
    );
    let big = format!(
        "POST /hooks/PostToolBatch HTTP/1.1\r\nHost: {host}\r\nAuthorization: {ok_auth}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{{}}",
        Caps::DEFAULT.json + 1
    );
    let r = x.send(x.port, big.as_bytes());
    c.check("declared body over the cap -> 413", is(&r, 413), status(&r));
    let chunk = "a".repeat(4096);
    let chunked = format!(
        "POST /hooks/PostToolBatch HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: {ok_auth}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{chunk}\r\n0\r\n\r\n",
        x.small_port,
        chunk.len()
    );
    let r = x.send(x.small_port, chunked.as_bytes());
    c.check(
        "chunked body over the cap (1 KiB server) -> 413",
        is(&r, 413),
        status(&r),
    );

    let r = x.post_json("/hooks/PreToolUse", &pre);
    c.check(
        "valid PreToolUse -> 200 with an empty body",
        is_empty_status(&r, 200),
        status(&r),
    );
    let md = json!({ "hook_event_name": "MessageDisplay", "session_id": SESSION, "turn_id": "t", "message_id": "m", "index": 0, "final": true, "delta": "hi\n" });
    let r = x.post_json("/hooks/MessageDisplay", &md);
    c.check(
        "MessageDisplay -> 200 empty (no displayContent)",
        is_empty_status(&r, 200),
        status(&r),
    );
    let perm = json!({ "hook_event_name": "PermissionRequest", "session_id": SESSION, "tool_name": "Write", "tool_input": { "file_path": "a.txt", "content": "x" } });
    let parse = |r: &io::Result<Response>| {
        r.as_ref()
            .ok()
            .and_then(|r| serde_json::from_slice::<Value>(&r.body).ok())
    };
    let ct_json = |r: &io::Result<Response>| {
        r.as_ref()
            .is_ok_and(|r| r.header("content-type") == Some("application/json"))
    };
    let r1 = x.post_json("/hooks/PermissionRequest", &perm);
    c.check(
        "PermissionRequest #1 -> allow decision",
        is(&r1, 200) && ct_json(&r1) && parse(&r1) == Some(allow_body()),
        status(&r1),
    );
    let r2 = x.post_json("/hooks/PermissionRequest", &perm);
    c.check(
        "PermissionRequest #2 -> deny decision",
        is(&r2, 200) && ct_json(&r2) && parse(&r2) == Some(deny_body()),
        status(&r2),
    );
    let r3 = x.post_json("/hooks/PermissionRequest", &perm);
    c.check(
        "PermissionRequest #3 -> empty 2xx (no decision)",
        is_empty_status(&r3, 200),
        status(&r3),
    );
    let note = json!({ "hook_event_name": "Notification", "session_id": SESSION, "notification_type": "permission_prompt", "message": "m" });
    let r = x.post_json("/hooks/Notification", &note);
    c.check("Notification -> 200", is_empty_status(&r, 200), status(&r));

    let batch = json!({ "instance": "selftest", "seq": 1, "recorded": 1, "dropped": 0, "failures": 0,
        "events": [{ "n": 1, "name": "turn.step", "at": 0, "e": {}, "extra": { "usage": { "input_tokens": 1 } } }] });
    let r = x.post_json("/mod/batch", &batch);
    c.check("mod batch -> 200", is_empty_status(&r, 200), status(&r));

    let otlp_auth = format!("Bearer {}", x.otlp);
    let pb = ("Content-Type", "application/x-protobuf");
    let metrics = metrics_request();
    let r = x.post(
        "/v1/metrics",
        &host,
        &[("Authorization", &ok_auth), pb],
        &metrics,
    );
    c.check(
        "OTLP with the bridge token -> 404 (tokens are per role)",
        is_empty_status(&r, 404),
        status(&r),
    );
    let r = x.post(
        "/hooks/PreToolUse",
        &host,
        &[("Authorization", &otlp_auth), json_ct],
        pre_b,
    );
    c.check(
        "hook with the OTLP token -> 404",
        is_empty_status(&r, 404),
        status(&r),
    );
    let r = x.post(
        "/v1/metrics",
        &host,
        &[("Authorization", &otlp_auth), json_ct],
        &metrics,
    );
    c.check(
        "OTLP with application/json -> 415",
        is_empty_status(&r, 415),
        status(&r),
    );
    let r = x.post(
        "/v1/metrics",
        &host,
        &[
            ("Authorization", &otlp_auth),
            pb,
            ("Content-Encoding", "gzip"),
        ],
        &metrics,
    );
    c.check(
        "OTLP with Content-Encoding gzip -> 415",
        is_empty_status(&r, 415),
        status(&r),
    );
    let r = x.post(
        "/v1/metrics",
        &host,
        &[("Authorization", &otlp_auth), pb],
        &metrics,
    );
    let decoded = r.as_ref().ok().is_some_and(|r| {
        r.header("content-type") == Some("application/x-protobuf")
            && ExportMetricsServiceResponse::decode(r.body.as_slice()).is_ok()
    });
    c.check(
        "OTLP metrics -> 200 with an empty protobuf export response",
        is(&r, 200) && decoded,
        status(&r),
    );
    let r = x.post(
        "/v1/logs",
        &host,
        &[("Authorization", &otlp_auth), pb],
        &logs_request(),
    );
    c.check("OTLP logs -> 200", is(&r, 200), status(&r));
    let r = x.post(
        "/v1/traces",
        &host,
        &[("Authorization", &otlp_auth), pb],
        &metrics,
    );
    c.check(
        "OTLP traces (not served) -> 404",
        is_empty_status(&r, 404),
        status(&r),
    );
}

fn relay_checks(c: &mut Checks, x: &Ctx) {
    let relay = &x.layout.relay;
    let good = [
        ("MONOLITH_BRIDGE_PORT", x.port.to_string()),
        ("MONOLITH_BRIDGE_TOKEN", x.bridge.clone()),
    ];
    let start =
        json!({ "hook_event_name": "SessionStart", "session_id": SESSION, "source": "startup" })
            .to_string();
    let r = run_relay(relay, &["hook", "SessionStart"], &good, start.as_bytes());
    let ok = r
        .as_ref()
        .is_ok_and(|(code, out, _)| *code == Some(0) && out.is_empty());
    c.check(
        "relay hook SessionStart: exit 0, empty stdout",
        ok,
        format!("{:?}", r.as_ref().map(|(c, o, d)| (c, o.len(), d))),
    );

    let sl = json!({ "session_id": SESSION, "version": "0.0.0-selftest", "model": { "id": "selftest" } }).to_string();
    let r = run_relay(relay, &["statusline"], &good, sl.as_bytes());
    let ok = r.as_ref().is_ok_and(|(code, out, _)| {
        *code == Some(0) && String::from_utf8_lossy(out).trim_end() == "monolith bridge"
    });
    c.check(
        "relay statusline: exit 0, prints 'monolith bridge'",
        ok,
        format!(
            "{:?}",
            r.as_ref()
                .map(|(c, o, _)| (c, String::from_utf8_lossy(o).to_string()))
        ),
    );

    let bad = [
        ("MONOLITH_BRIDGE_PORT", x.port.to_string()),
        ("MONOLITH_BRIDGE_TOKEN", "f".repeat(64)),
    ];
    let r = run_relay(relay, &["hook", "SessionStart"], &bad, start.as_bytes());
    let ok = r
        .as_ref()
        .is_ok_and(|(code, out, _)| *code == Some(0) && out.is_empty());
    c.check(
        "relay with a wrong token: exit 0, empty stdout",
        ok,
        format!("{:?}", r.as_ref().map(|(c, o, _)| (c, o.len()))),
    );

    let closed_port = TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|l| l.local_addr().ok())
        .map(|a| a.port())
        .unwrap_or(9);
    let down = [
        ("MONOLITH_BRIDGE_PORT", closed_port.to_string()),
        ("MONOLITH_BRIDGE_TOKEN", x.bridge.clone()),
    ];
    let r = run_relay(relay, &["statusline"], &down, sl.as_bytes());
    let ok = r.as_ref().is_ok_and(|(code, out, d)| {
        *code == Some(0)
            && String::from_utf8_lossy(out).trim_end() == "monolith bridge (offline)"
            && *d < Duration::from_secs(3)
    });
    c.check(
        "relay statusline with the server down: exit 0 in < 3 s, offline line",
        ok,
        format!(
            "{:?}",
            r.as_ref()
                .map(|(c, o, d)| (c, String::from_utf8_lossy(o).to_string(), d))
        ),
    );
    let r = run_relay(relay, &["hook", "SessionStart"], &down, start.as_bytes());
    let ok = r.as_ref().is_ok_and(|(code, out, d)| {
        *code == Some(0) && out.is_empty() && *d < Duration::from_secs(3)
    });
    c.check(
        "relay hook with the server down: exit 0 in < 3 s, empty stdout",
        ok,
        format!("{:?}", r.as_ref().map(|(c, o, d)| (c, o.len(), d))),
    );

    let r = run_relay(relay, &["hook", "SessionStart"], &[], start.as_bytes());
    let ok = r
        .as_ref()
        .is_ok_and(|(code, out, _)| *code == Some(0) && out.is_empty());
    c.check(
        "relay without bridge variables: exit 0, empty stdout",
        ok,
        format!("{:?}", r.as_ref().map(|(c, o, _)| (c, o.len()))),
    );
    let r = run_relay(relay, &["bogus", "../x"], &good, b"{}");
    let ok = r
        .as_ref()
        .is_ok_and(|(code, out, _)| *code == Some(0) && out.is_empty());
    c.check(
        "relay with unknown arguments: exit 0, empty stdout",
        ok,
        format!("{:?}", r.as_ref().map(|(c, o, _)| (c, o.len()))),
    );
}

fn read_json(p: &Path) -> Option<Value> {
    fs::read(p)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
}

fn file_checks(c: &mut Checks, x: &Ctx) {
    let l = &x.layout;
    let hooks = read_json(&l.hooks_json);
    c.check(
        "hooks.json parses",
        hooks.is_some(),
        l.hooks_json.display().to_string(),
    );
    let hooks = hooks.unwrap_or(Value::Null);
    let events: Vec<String> = hooks["hooks"]
        .as_object()
        .map(|o| o.keys().cloned().collect())
        .unwrap_or_default();
    let mut want: Vec<String> = HTTP_HOOK_EVENTS
        .iter()
        .chain(RELAY_HOOK_EVENTS)
        .map(|s| s.to_string())
        .collect();
    want.sort();
    let mut got = events.clone();
    got.sort();
    c.check(
        "hooks.json registers exactly the planned events",
        got == want,
        format!("{} events", got.len()),
    );
    let ss = &hooks["hooks"]["SessionStart"][0]["hooks"][0];
    let ss_ok = ss["type"] == "command"
        && ss["args"] == json!(["hook", "SessionStart"])
        && ss["command"]
            .as_str()
            .is_some_and(|p| Path::new(p) == l.relay.as_path() && Path::new(p).is_absolute())
        && l.relay.is_file();
    c.check(
        "SessionStart is an exec-form command hook running the copied relay",
        ss_ok,
        ss.to_string(),
    );
    let mut http_ok = true;
    let mut detail = String::new();
    for e in HTTP_HOOK_EVENTS {
        let h = &hooks["hooks"][*e][0]["hooks"][0];
        let url_ok = h["url"] == format!("http://127.0.0.1:{}/hooks/{e}", x.port);
        let hdr_ok = h["headers"] == json!({ "Authorization": "Bearer $MONOLITH_BRIDGE_TOKEN" });
        let env_ok = h["allowedEnvVars"] == json!(["MONOLITH_BRIDGE_TOKEN"]);
        let t = h["timeout"].as_u64().unwrap_or(0);
        let t_ok = match *e {
            "MessageDisplay" | "SessionEnd" => t == 1,
            "PermissionRequest" => (1..=600).contains(&t),
            _ => (1..=10).contains(&t),
        };
        let no_block = h.get("onFailure").is_none() && h["type"] == "http";
        if !(url_ok && hdr_ok && env_ok && t_ok && no_block) {
            http_ok = false;
            detail.push_str(e);
            detail.push(' ');
        }
    }
    c.check("HTTP hooks: loopback URL per event, token header by reference, allowedEnvVars, short timeouts, no onFailure", http_ok, detail);
    let modules_ok = hooks["modules"] == json!(["./register.js"])
        && l.register_js.parent() == l.hooks_json.parent()
        && fs::read_to_string(&l.register_js).is_ok_and(|s| s == MOD_TEMPLATE);
    c.check(
        "modules ./register.js resolves next to hooks.json and is the embedded template",
        modules_ok,
        l.register_js.display().to_string(),
    );
    let manifest = read_json(&l.manifest).unwrap_or(Value::Null);
    let name = manifest["name"].as_str().unwrap_or_default();
    let name_ok = name == PLUGIN_NAME
        && !["claude-", "anthropic-", "anthropics-", "cc-plugin-"]
            .iter()
            .any(|p| name.starts_with(p))
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && manifest.get("userConfig").is_none();
    c.check(
        "plugin.json: valid kebab-case name, no reserved prefix, no userConfig",
        name_ok,
        name.to_string(),
    );

    let settings = read_json(&l.settings);
    c.check(
        "settings.json parses",
        settings.is_some(),
        l.settings.display().to_string(),
    );
    let s = settings.unwrap_or(Value::Null);
    let problems = generate::check_settings(&s, &x.guard);
    c.check(
        "settings keep every guard key and carry no forbidden or foreign key",
        problems.is_empty(),
        problems.join("; "),
    );
    let env = &s["env"];
    let pins_ok = s["enabledPlugins"][format!("{PLUGIN_NAME}@inline")] == true
        && s["disableAllHooks"] == false
        && s["preferredNotifChannel"] == "terminal_bell"
        && s["allowedHttpHookUrls"]
            .as_array()
            .is_some_and(|a| a.contains(&json!(format!("http://127.0.0.1:{}/hooks/*", x.port))))
        && s["httpHookAllowedEnvVars"]
            .as_array()
            .is_some_and(|a| a.contains(&json!("MONOLITH_BRIDGE_TOKEN")));
    c.check("settings pin enabledPlugins, disableAllHooks false, terminal_bell, hook URL and env allowlists", pins_ok, "");
    let otel_ok = env["CLAUDE_CODE_ENABLE_TELEMETRY"] == "1"
        && env["OTEL_EXPORTER_OTLP_ENDPOINT"] == format!("http://127.0.0.1:{}", x.port)
        && env["OTEL_EXPORTER_OTLP_PROTOCOL"] == "http/protobuf"
        && env["OTEL_METRICS_INCLUDE_ENTRYPOINT"] == "true"
        && env["OTEL_LOG_MANAGED_SETTINGS"] == "1"
        && env.get("OTEL_EXPORTER_OTLP_HEADERS").is_none();
    c.check(
        "settings env: OTEL to the loopback base URL, entrypoint on, content flags 0, no headers",
        otel_ok,
        "",
    );
    let sl = s["statusLine"]["command"].as_str().unwrap_or_default();
    let sl_ok = s["statusLine"]["type"] == "command"
        && sl.ends_with(".exe statusline")
        && !sl.contains('\\')
        && !sl.contains('"');
    c.check(
        "statusLine runs the relay by a forward-slash, unquoted path",
        sl_ok,
        "",
    );
    let lint = generate::lint_mod(MOD_TEMPLATE);
    c.check(
        "mod template hooks and calls only allowlisted names and MONOLITH_* variables",
        lint.is_empty(),
        lint.join("; "),
    );
    let forbidden = [
        "tool.call",
        "tool.run",
        "tool.check",
        "prompt.submit",
        "agent.spawn",
        "http.fetch'",
        "'*'",
        "classic.",
    ];
    let hooked: Vec<&str> = forbidden
        .iter()
        .copied()
        .filter(|f| MOD_TEMPLATE.contains(&format!("on('{}", f.trim_matches('\''))))
        .collect();
    c.check(
        "mod template hooks no gating event, no http.fetch, no wildcard",
        hooked.is_empty(),
        hooked.join(", "),
    );
}

fn post_checks(c: &mut Checks, rec: &Recorder, runtime: &Path) {
    let leaks = files_leaking(runtime, rec);
    c.check(
        "no generated file contains a token",
        leaks.is_empty(),
        format!("{leaks:?}"),
    );
    if let Some(dir) = rec.fixtures_dir() {
        let leaks = files_leaking(dir, rec);
        c.check(
            "no fixture file contains a token",
            leaks.is_empty(),
            format!("{leaks:?}"),
        );
        let mut identity_hits = Vec::new();
        let mut stack = vec![dir.to_path_buf()];
        while let Some(d) = stack.pop() {
            for e in fs::read_dir(&d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else if let Ok(text) = fs::read_to_string(&p) {
                    let is_otlp = p
                        .file_name()
                        .is_some_and(|n| n.to_string_lossy().contains("v1-"));
                    if is_otlp
                        && (text.contains(FAKE_EMAIL)
                            || text.contains(FAKE_ORG)
                            || text.contains(FAKE_PROMPT))
                    {
                        identity_hits.push(p);
                    }
                }
            }
        }
        c.check(
            "OTLP fixtures hold no identity or prompt values",
            identity_hits.is_empty(),
            format!("{identity_hits:?}"),
        );
        c.check(
            "fixtures were written",
            rec.fixture_files >= 10,
            format!("{} files", rec.fixture_files),
        );
    }
    let summary = rec.summary(HTTP_HOOK_EVENTS);
    c.check(
        "the summary contains no token",
        !rec.leaks_secret(summary.as_bytes()),
        "",
    );
    c.check(
        "the summary contains no identity values",
        !summary.contains(FAKE_EMAIL)
            && !summary.contains(FAKE_ORG)
            && !summary.contains(FAKE_PROMPT),
        "",
    );
    let decisions: Vec<&str> = rec.permissions.iter().map(|p| p.decision).collect();
    c.check(
        "permission decisions recorded as allow, deny, none",
        decisions.len() == 3
            && decisions[0] == "allow"
            && decisions[1] == "deny"
            && decisions[2].starts_with("none"),
        format!("{decisions:?}"),
    );
    c.check(
        "Origin rejections recorded",
        rec.rejections.get("origin") == Some(&2) && rec.origins.len() == 2,
        format!("{:?}", rec.origins),
    );
    c.check(
        "Host anomalies recorded",
        rec.rejections.get("host") == Some(&2),
        format!("{:?}", rec.rejected_hosts),
    );
    c.check(
        "empty-bearer recorded separately",
        rec.rejections.get("empty-bearer") == Some(&1),
        format!("{:?}", rec.rejections),
    );
    let ids: Vec<&String> = rec.session_ids.values().flatten().collect();
    c.check(
        "session ids from hooks, relay, statusline and OTLP are consistent",
        rec.session_ids.len() == 4 && ids.iter().all(|i| i.as_str() == SESSION),
        format!("{:?}", rec.session_ids),
    );
    c.check(
        "relay SessionStart and statusline recorded",
        rec.hook_events.get("SessionStart (relay)") == Some(&1) && rec.statusline.count == 1,
        format!("{:?}", rec.hook_events),
    );
    c.check(
        "OTLP digest kept app.entrypoint=cli and terminal.type, counted identity keys",
        rec.otlp
            .kept
            .get("app.entrypoint")
            .is_some_and(|s| s.contains("cli"))
            && rec
                .otlp
                .kept
                .get("terminal.type")
                .is_some_and(|s| s.contains("Monolith"))
            && rec.otlp.identity.get("organization.id") == Some(&1)
            && rec.otlp.identity.get("user.email") == Some(&2),
        format!(
            "{:?} {:?}",
            rec.otlp.kept.get("app.entrypoint"),
            rec.otlp.identity
        ),
    );
    c.check(
        "mod batch recorded with turn.step usage",
        rec.mod_stats.batches == 1 && rec.mod_stats.turn_step_with_usage == 1,
        format!("{:?}", rec.mod_stats.events),
    );
    c.check(
        "Notification type recorded",
        rec.notifications.get("permission_prompt") == Some(&1),
        format!("{:?}", rec.notifications),
    );
}

pub async fn run(verbose: bool, keep: bool) -> Result<ExitCode> {
    let relay_source = std::env::current_exe()?.with_file_name("relay.exe");
    let tmp = std::env::temp_dir().join(format!("monolith-s2-selftest-{}", short_id()?));
    let fixtures = tmp.join("fixtures");
    fs::create_dir_all(&fixtures).with_context(|| format!("creating {}", fixtures.display()))?;
    let bridge = Token::generate()?;
    let otlp_token = Token::generate()?;
    let secrets = vec![bridge.clone(), otlp_token.clone()];

    let srv = server::start(
        bridge.clone(),
        otlp_token.clone(),
        Config {
            caps: Caps::DEFAULT,
            policy: Policy::AllowThenDeny,
        },
        Recorder::new(secrets.clone(), Some(fixtures)),
    )
    .await?;
    let small = server::start(
        bridge.clone(),
        otlp_token.clone(),
        Config {
            caps: Caps {
                json: 1024,
                mod_batch: 1024,
                otlp: 1024,
            },
            policy: Policy::AllowThenDeny,
        },
        Recorder::new(secrets, None),
    )
    .await?;

    let guard = match std::env::var(ENV_DEV_SETTINGS)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    {
        Some(g) if g.is_object() => g,
        _ => sample_guard(),
    };
    let runtime = tmp.join("runtime");
    let mut c = Checks { items: Vec::new() };
    let generated = if relay_source.is_file() {
        generate::generate(
            &runtime,
            &generate::Options {
                port: srv.port,
                relay_source: &relay_source,
                guard: &guard,
                hook_allowlist: true,
                permission_timeout_s: 30,
            },
        )
    } else {
        Err(anyhow::anyhow!(
            "relay.exe not found next to bridge-probe.exe; build both with cargo build --release"
        ))
    };
    match generated {
        Err(e) => c.check("plugin and settings generated", false, format!("{e:#}")),
        Ok(layout) => {
            c.check("plugin and settings generated", true, "");
            let x = Arc::new(Ctx {
                port: srv.port,
                small_port: small.port,
                bridge: bridge.expose().to_string(),
                otlp: otlp_token.expose().to_string(),
                layout,
                guard,
            });
            let x2 = x.clone();
            let items = tokio::task::spawn_blocking(move || {
                let mut c = Checks { items: Vec::new() };
                file_checks(&mut c, &x2);
                http_checks(&mut c, &x2);
                relay_checks(&mut c, &x2);
                c.items
            })
            .await
            .context("the check thread failed")?;
            c.items.extend(items);
        }
    }
    let shared: Arc<Shared> = srv.stop().await;
    let _ = small.stop().await;
    {
        let rec = shared.rec();
        post_checks(&mut c, &rec, &runtime);
        if verbose {
            println!("{}", rec.summary(HTTP_HOOK_EVENTS));
        }
    }

    let failed = c.items.iter().filter(|(_, ok, _)| !ok).count();
    for (name, ok, detail) in &c.items {
        if *ok {
            println!("PASS  {name}");
        } else {
            println!("FAIL  {name}: {detail}");
        }
    }
    println!(
        "\n{} checks, {} passed, {} failed",
        c.items.len(),
        c.items.len() - failed,
        failed
    );
    if failed == 0 && !keep {
        let _ = fs::remove_dir_all(&tmp);
        Ok(ExitCode::SUCCESS)
    } else if failed == 0 {
        println!("kept {}", tmp.display());
        Ok(ExitCode::SUCCESS)
    } else {
        println!("kept {} for inspection", tmp.display());
        Ok(ExitCode::FAILURE)
    }
}
