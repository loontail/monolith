//! Brief 9.3 request checks against the real server (port of the spike selftest's HTTP
//! checks). Every case runs on its own bridge, so the rejection rate limit never hides a
//! reason, and checks the status, the empty body, the absence of CORS headers and the
//! `Rejected` reason.

use std::time::Duration;

use monolith_bridge::{BridgeConfig, BridgeMessage};
use monolith_core::SessionId;
use serde_json::json;

use crate::client::{Harness, JSON_CT, PROTOBUF_CT, Response, hook_body, post, send_raw};

/// What a case may use to build its request.
struct Ctx {
    port: u16,
    host: String,
    hook: String,
    otlp: String,
}

fn pre_tool_use() -> Vec<u8> {
    hook_body("PreToolUse", json!({ "tool_name": "Read", "tool_input": {} })).to_string().into_bytes()
}

fn assert_no_cors(r: &Response, name: &str) {
    assert!(!r.headers.iter().any(|(k, _)| k.starts_with("access-control-")), "{name}: CORS header in {:?}", r.headers);
}

/// Runs one request on a fresh bridge and checks the answer and the reported reason.
async fn case(name: &str, config: BridgeConfig, build: impl Fn(&Ctx) -> Vec<u8>, status: u16, reason: &str) {
    let mut h = Harness::with_config(config).await;
    let ctx = Ctx { port: h.port, host: h.host(), hook: h.hook_auth(), otlp: h.otlp_auth() };
    let r = h.send(&build(&ctx)).await;
    assert!(r.is_empty_status(status), "{name}: got {} with {} body bytes, want {status}", r.status, r.body.len());
    assert_no_cors(&r, name);
    let session = if status == 404 && reason != "revoked" { None } else { Some(h.session.clone()) };
    match h.next().await {
        BridgeMessage::Rejected { reason: got, session: got_session } => {
            assert_eq!(got, reason, "{name}");
            assert_eq!(got_session, session, "{name}: the session is reported after authentication only");
        }
        other => panic!("{name}: expected Rejected, got {other:?}"),
    }
    h.quiet_for(Duration::from_millis(50)).await;
}

async fn reject(name: &str, build: impl Fn(&Ctx) -> Vec<u8>, status: u16, reason: &str) {
    case(name, BridgeConfig::default(), build, status, reason).await;
}

/// Runs one request that must pass and produce exactly one `Hook` message.
async fn accept(name: &str, build: impl Fn(&Ctx) -> Vec<u8>) {
    let mut h = Harness::start().await;
    let ctx = Ctx { port: h.port, host: h.host(), hook: h.hook_auth(), otlp: h.otlp_auth() };
    let r = h.send(&build(&ctx)).await;
    assert!(r.is_empty_status(200), "{name}: got {} with {} body bytes", r.status, r.body.len());
    assert_no_cors(&r, name);
    match h.next().await {
        BridgeMessage::Hook { session, event, .. } => {
            assert_eq!(session, h.session, "{name}");
            assert_eq!(event, "PreToolUse", "{name}");
        }
        other => panic!("{name}: expected Hook, got {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn authentication_failures_are_404() {
    reject("no token", |c| post("/hooks/PreToolUse", &c.host, &[JSON_CT], &pre_tool_use()), 404, "no-auth").await;
    reject(
        "wrong token",
        |c| {
            post(
                "/hooks/PreToolUse",
                &c.host,
                &[("Authorization", &format!("Bearer {}", "0".repeat(64))), JSON_CT],
                &pre_tool_use(),
            )
        },
        404,
        "wrong-token",
    )
    .await;
    reject(
        "token prefix",
        |c| {
            post(
                "/hooks/PreToolUse",
                &c.host,
                &[("Authorization", &c.hook[..c.hook.len() - 1]), JSON_CT],
                &pre_tool_use(),
            )
        },
        404,
        "wrong-token",
    )
    .await;
    reject(
        "empty bearer (uninterpolated variable)",
        |c| post("/hooks/PreToolUse", &c.host, &[("Authorization", "Bearer "), JSON_CT], &pre_tool_use()),
        404,
        "empty-bearer",
    )
    .await;
    reject(
        "non-bearer scheme",
        |c| {
            let basic = c.hook.replacen("Bearer", "Basic", 1);
            post("/hooks/PreToolUse", &c.host, &[("Authorization", &basic), JSON_CT], &pre_tool_use())
        },
        404,
        "not-bearer",
    )
    .await;
    reject(
        "two Authorization headers",
        |c| {
            post(
                "/hooks/PreToolUse",
                &c.host,
                &[("Authorization", &c.hook), ("Authorization", &c.hook), JSON_CT],
                &pre_tool_use(),
            )
        },
        404,
        "multiple-auth",
    )
    .await;
    reject(
        "OTLP token on a hook route",
        |c| post("/hooks/PreToolUse", &c.host, &[("Authorization", &c.otlp), JSON_CT], &pre_tool_use()),
        404,
        "wrong-token",
    )
    .await;
    reject(
        "OTLP token on the relay route",
        |c| post("/relay/statusline", &c.host, &[("Authorization", &c.otlp), JSON_CT], b"{}"),
        404,
        "wrong-token",
    )
    .await;
    reject(
        "OTLP token on the mod route",
        |c| post("/mod/batch", &c.host, &[("Authorization", &c.otlp), JSON_CT], b"{}"),
        404,
        "wrong-token",
    )
    .await;
    reject(
        "hook token on /v1/metrics",
        |c| post("/v1/metrics", &c.host, &[("Authorization", &c.hook), PROTOBUF_CT], b""),
        404,
        "wrong-token",
    )
    .await;
    reject(
        "hook token on /v1/logs",
        |c| post("/v1/logs", &c.host, &[("Authorization", &c.hook), PROTOBUF_CT], b""),
        404,
        "wrong-token",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn host_origin_and_upgrade_are_404() {
    let req = |host: &str, c: &Ctx, extra: &[(&str, &str)]| {
        let mut headers = vec![("Authorization", c.hook.as_str()), JSON_CT];
        headers.extend_from_slice(extra);
        post("/hooks/PreToolUse", host, &headers, &pre_tool_use())
    };
    reject("wrong Host", |c| req(&format!("evil.example:{}", c.port), c, &[]), 404, "host").await;
    reject("Host without a port", |c| req("127.0.0.1", c, &[]), 404, "host").await;
    reject("Host with another port", |c| req(&format!("127.0.0.1:{}", c.port.wrapping_add(1)), c, &[]), 404, "host")
        .await;
    reject("Host [::1]", |c| req(&format!("[::1]:{}", c.port), c, &[]), 404, "host").await;
    reject("Host with a suffix", |c| req(&format!("127.0.0.1:{}.evil.example", c.port), c, &[]), 404, "host").await;
    reject(
        "two Host headers",
        |c| {
            let mut r = format!("POST /hooks/PreToolUse HTTP/1.1\r\nHost: {0}\r\nHost: {0}\r\n", c.host).into_bytes();
            r.extend_from_slice(
                format!("Authorization: {}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}", c.hook)
                    .as_bytes(),
            );
            r
        },
        404,
        "host",
    )
    .await;
    reject(
        "no Host",
        |c| {
            format!(
                "POST /hooks/PreToolUse HTTP/1.1\r\nAuthorization: {}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}",
                c.hook
            )
            .into_bytes()
        },
        404,
        "host",
    )
    .await;
    reject("Origin header (valid token)", |c| req(&c.host, c, &[("Origin", "http://evil.example")]), 404, "origin")
        .await;
    reject("Origin: null", |c| req(&c.host, c, &[("Origin", "null")]), 404, "origin").await;
    reject(
        "Origin of the bridge itself",
        |c| req(&c.host, c, &[("Origin", &format!("http://{}", c.host))]),
        404,
        "origin",
    )
    .await;
    reject(
        "Origin on OTLP",
        |c| post("/v1/metrics", &c.host, &[("Authorization", &c.otlp), PROTOBUF_CT, ("Origin", "null")], b""),
        404,
        "origin",
    )
    .await;
    reject(
        "Upgrade header",
        |c| req(&c.host, c, &[("Upgrade", "websocket"), ("Connection", "Upgrade")]),
        404,
        "upgrade",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn methods_paths_and_targets_are_404() {
    reject(
        "GET on a route (valid token)",
        |c| {
            format!(
                "GET /hooks/PreToolUse HTTP/1.1\r\nHost: {}\r\nAuthorization: {}\r\nConnection: close\r\n\r\n",
                c.host, c.hook
            )
            .into_bytes()
        },
        404,
        "method",
    )
    .await;
    reject(
        "GET /",
        |c| format!("GET / HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n", c.host).into_bytes(),
        404,
        "method",
    )
    .await;
    reject(
        "CORS preflight",
        |c| {
            format!(
                "OPTIONS /hooks/PreToolUse HTTP/1.1\r\nHost: {}\r\nOrigin: http://evil.example\r\nAccess-Control-Request-Method: POST\r\nConnection: close\r\n\r\n",
                c.host
            )
            .into_bytes()
        },
        404,
        "method",
    )
    .await;
    reject(
        "PUT with a valid token",
        |c| {
            format!(
                "PUT /hooks/PreToolUse HTTP/1.1\r\nHost: {}\r\nAuthorization: {}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}",
                c.host, c.hook
            )
            .into_bytes()
        },
        404,
        "method",
    )
    .await;
    let authed = |path: &str, c: &Ctx| post(path, &c.host, &[("Authorization", &c.hook), JSON_CT], b"{}");
    reject("unknown path (valid token)", |c| authed("/admin", c), 404, "path").await;
    reject("root path", |c| authed("/", c), 404, "path").await;
    reject("empty event", |c| authed("/hooks/", c), 404, "path").await;
    reject("event with a dash", |c| authed("/hooks/Pre-ToolUse", c), 404, "path").await;
    reject("dot segments", |c| authed("/hooks/../mod/batch", c), 404, "path").await;
    reject("percent-encoded event", |c| authed("/hooks/Pre%54oolUse", c), 404, "path").await;
    reject("trailing slash", |c| authed("/mod/batch/", c), 404, "path").await;
    reject(
        "traces are not served",
        |c| post("/v1/traces", &c.host, &[("Authorization", &c.otlp), PROTOBUF_CT], b""),
        404,
        "path",
    )
    .await;
    reject("query string", |c| authed("/hooks/PreToolUse?x=1", c), 404, "query").await;
    reject("empty query string", |c| authed("/hooks/PreToolUse?", c), 404, "query").await;
    reject(
        "absolute-form target",
        |c| {
            post(&format!("http://{}/hooks/PreToolUse", c.host), &c.host, &[("Authorization", &c.hook), JSON_CT], b"{}")
        },
        404,
        "absolute-target",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn content_type_and_encoding_are_415() {
    let with = |c: &Ctx, headers: &[(&str, &str)]| {
        let mut all = vec![("Authorization", c.hook.as_str())];
        all.extend_from_slice(headers);
        post("/hooks/PreToolUse", &c.host, &all, &pre_tool_use())
    };
    reject("wrong Content-Type", |c| with(c, &[("Content-Type", "text/plain")]), 415, "content-type").await;
    reject("missing Content-Type", |c| with(c, &[]), 415, "content-type").await;
    reject(
        "JSON with another charset",
        |c| with(c, &[("Content-Type", "application/json; charset=latin1")]),
        415,
        "content-type",
    )
    .await;
    reject("two Content-Type headers", |c| with(c, &[JSON_CT, JSON_CT]), 415, "content-type").await;
    reject("protobuf on a hook route", |c| with(c, &[PROTOBUF_CT]), 415, "content-type").await;
    reject("gzip on a hook route", |c| with(c, &[JSON_CT, ("Content-Encoding", "gzip")]), 415, "content-encoding")
        .await;
    reject(
        "two Content-Encoding headers",
        |c| with(c, &[JSON_CT, ("Content-Encoding", "identity"), ("Content-Encoding", "identity")]),
        415,
        "content-encoding",
    )
    .await;
    let otlp = |c: &Ctx, headers: &[(&str, &str)]| {
        let mut all = vec![("Authorization", c.otlp.as_str())];
        all.extend_from_slice(headers);
        post("/v1/metrics", &c.host, &all, b"")
    };
    reject("OTLP with application/json", |c| otlp(c, &[JSON_CT]), 415, "content-type").await;
    reject(
        "OTLP with a charset",
        |c| otlp(c, &[("Content-Type", "application/x-protobuf; charset=utf-8")]),
        415,
        "content-type",
    )
    .await;
    reject(
        "OTLP with application/protobuf",
        |c| otlp(c, &[("Content-Type", "application/protobuf")]),
        415,
        "content-type",
    )
    .await;
    reject("OTLP with gzip", |c| otlp(c, &[PROTOBUF_CT, ("Content-Encoding", "gzip")]), 415, "content-encoding").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn bodies_over_the_cap_are_413_and_bad_bodies_400() {
    reject(
        "declared body over the cap",
        |c| {
            format!(
                "POST /hooks/PostToolBatch HTTP/1.1\r\nHost: {}\r\nAuthorization: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{{}}",
                c.host,
                c.hook,
                BridgeConfig::default().max_hook_body + 1
            )
            .into_bytes()
        },
        413,
        "too-large",
    )
    .await;
    let small =
        BridgeConfig { max_hook_body: 1024, max_mod_body: 1024, max_otlp_body: 1024, ..BridgeConfig::default() };
    let chunked = |path: &str, auth: &str, ct: &str, host: &str, chunks: &[usize]| {
        let mut r = format!(
            "POST {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: {auth}\r\nContent-Type: {ct}\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
        )
        .into_bytes();
        for n in chunks {
            r.extend_from_slice(format!("{n:x}\r\n{}\r\n", "a".repeat(*n)).as_bytes());
        }
        r.extend_from_slice(b"0\r\n\r\n");
        r
    };
    case(
        "chunked body over the cap",
        small.clone(),
        |c| chunked("/hooks/PostToolBatch", &c.hook, "application/json", &c.host, &[600, 600]),
        413,
        "too-large",
    )
    .await;
    case(
        "chunked OTLP body over the cap",
        small.clone(),
        |c| chunked("/v1/logs", &c.otlp, "application/x-protobuf", &c.host, &[4096]),
        413,
        "too-large",
    )
    .await;
    case(
        "declared mod batch over the cap",
        small.clone(),
        |c| post("/mod/batch", &c.host, &[("Authorization", &c.hook), JSON_CT], &[b' '; 1025]),
        413,
        "too-large",
    )
    .await;
    case(
        "declared relay body over the hook cap",
        small,
        |c| post("/relay/statusline", &c.host, &[("Authorization", &c.hook), JSON_CT], &[b' '; 1025]),
        413,
        "too-large",
    )
    .await;
    // The mod route keeps its own, smaller cap.
    case(
        "mod batch over the mod cap but under the hook cap",
        BridgeConfig { max_mod_body: 1024, ..BridgeConfig::default() },
        |c| post("/mod/batch", &c.host, &[("Authorization", &c.hook), JSON_CT], &[b' '; 1025]),
        413,
        "too-large",
    )
    .await;
    reject(
        "body that is not JSON",
        |c| post("/hooks/Stop", &c.host, &[("Authorization", &c.hook), JSON_CT], b"{not json"),
        400,
        "bad-json",
    )
    .await;
    reject(
        "relay body that is not JSON",
        |c| post("/relay/statusline", &c.host, &[("Authorization", &c.hook), JSON_CT], b""),
        400,
        "bad-json",
    )
    .await;
    reject(
        "body that is not an OTLP message",
        |c| post("/v1/metrics", &c.host, &[("Authorization", &c.otlp), PROTOBUF_CT], b"\xff\xff\xff\xff"),
        400,
        "bad-protobuf",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn accepted_variants() {
    let with = |host: &str, c: &Ctx, headers: &[(&str, &str)]| {
        let mut all = vec![("Authorization", c.hook.as_str())];
        all.extend_from_slice(headers);
        post("/hooks/PreToolUse", host, &all, &pre_tool_use())
    };
    accept("plain", |c| with(&c.host, c, &[JSON_CT])).await;
    accept("Host localhost:<port>", |c| with(&format!("localhost:{}", c.port), c, &[JSON_CT])).await;
    accept("Host in upper case", |c| with(&format!("LOCALHOST:{}", c.port), c, &[JSON_CT])).await;
    accept("charset=utf-8", |c| with(&c.host, c, &[("Content-Type", "application/json; charset=utf-8")])).await;
    accept("lower-case bearer scheme", |c| {
        let lower = c.hook.replacen("Bearer", "bearer", 1);
        post("/hooks/PreToolUse", &c.host, &[("Authorization", &lower), JSON_CT], &pre_tool_use())
    })
    .await;
    accept("Content-Encoding identity", |c| with(&c.host, c, &[JSON_CT, ("Content-Encoding", "identity")])).await;
    accept("chunked body under the cap", |c| {
        let body = pre_tool_use();
        let mut r = format!(
            "POST /hooks/PreToolUse HTTP/1.1\r\nHost: {}\r\nAuthorization: {}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
            c.host, c.hook
        )
        .into_bytes();
        let (a, b) = body.split_at(body.len() / 2);
        for part in [a, b] {
            r.extend_from_slice(format!("{:x}\r\n", part.len()).as_bytes());
            r.extend_from_slice(part);
            r.extend_from_slice(b"\r\n");
        }
        r.extend_from_slice(b"0\r\n\r\n");
        r
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn revoked_and_replaced_tokens_are_404() {
    let mut h = Harness::start().await;
    let body = hook_body("Stop", json!({}));
    assert!(h.post_json("/hooks/Stop", &body).await.is_empty_status(200));
    assert!(matches!(h.next().await, BridgeMessage::Hook { .. }));

    // Registering the same session again replaces both tokens.
    let old = h.hook_auth();
    let old_otlp = h.otlp_auth();
    h.creds = h.bridge.register_session(&h.session).expect("registers again");
    assert_ne!(old, h.hook_auth());
    let r = h.send(&post("/hooks/Stop", &h.host(), &[("Authorization", &old), JSON_CT], b"{}")).await;
    assert!(r.is_empty_status(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "wrong-token".into(), session: None });
    let r = h.send(&post("/v1/logs", &h.host(), &[("Authorization", &old_otlp), PROTOBUF_CT], b"")).await;
    assert!(r.is_empty_status(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "wrong-token".into(), session: None });
    assert!(h.post_json("/hooks/Stop", &body).await.is_empty_status(200));
    assert!(matches!(h.next().await, BridgeMessage::Hook { .. }));

    // Unregistering revokes them.
    h.bridge.unregister_session(&h.session);
    let r = h.post_json("/hooks/Stop", &body).await;
    assert!(r.is_empty_status(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "wrong-token".into(), session: None });
    let r = h.post_otlp("/v1/metrics", b"").await;
    assert!(r.is_empty_status(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "wrong-token".into(), session: None });

    // Unregistering an unknown session is a no-op.
    h.bridge.unregister_session(&SessionId::new("never-registered"));
}

#[tokio::test(flavor = "multi_thread")]
async fn shutdown_closes_the_port() {
    let h = Harness::start().await;
    let port = h.port;
    assert!(h.post_json("/hooks/Stop", &hook_body("Stop", json!({}))).await.is_empty_status(200));
    let started = std::time::Instant::now();
    h.bridge.shutdown().await;
    assert!(started.elapsed() < Duration::from_secs(3));
    assert!(send_raw(port, &post("/hooks/Stop", &format!("127.0.0.1:{port}"), &[], b"{}")).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn ipv6_loopback_is_not_served() {
    let h = Harness::start().await;
    assert!(tokio::net::TcpStream::connect(("::1", h.port)).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn tokens_are_fresh_and_never_in_messages() {
    let mut h = Harness::start().await;
    let other = SessionId::new("session-b");
    let b = h.bridge.register_session(&other).expect("registers");
    let tokens = [
        h.creds.hook_token.expose().to_string(),
        h.creds.otlp_token.expose().to_string(),
        b.hook_token.expose().to_string(),
        b.otlp_token.expose().to_string(),
    ];
    for t in &tokens {
        assert_eq!(t.len(), 64);
        assert!(t.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)));
    }
    let mut unique = tokens.to_vec();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), 4);
    assert_eq!(
        format!("{:?}", h.creds),
        "SessionCredentials { hook_token: SecretToken([redacted]), otlp_token: SecretToken([redacted]) }"
    );

    // A body that quotes a token is passed on as-is (it is the sender's own data), but
    // nothing the bridge adds carries one: the Rejected reasons below never do.
    for t in &tokens {
        let r = h
            .send(&post("/hooks/Stop", &h.host(), &[("Authorization", &format!("Bearer {t}x")), JSON_CT], b"{}"))
            .await;
        assert!(r.is_empty_status(404));
    }
    let messages = h.drain();
    assert!(!messages.is_empty());
    let text = format!("{messages:?}");
    for t in &tokens {
        assert!(!text.contains(t.as_str()));
    }
}
