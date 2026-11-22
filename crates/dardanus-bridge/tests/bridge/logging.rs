//! Brief 9.5, ADR 0003 T9: the bridge's log output (every tracing event, at TRACE) never
//! carries a token, a body or a header value. The subscriber is global for this test
//! binary, so the other tests running meanwhile log into the same buffer and are covered
//! too. It also fails on any event from another crate: if hyper's (or anything else's)
//! own tracing were ever compiled in (feature unification across the workspace included,
//! since the gate runs `cargo test --workspace`), its events would bypass the bridge's
//! own redaction, and this test must not pass silently.

use std::io::Write;
use std::sync::{Arc, Mutex};

use dardanus_bridge::{BridgeConfig, BridgeMessage, DecisionResponse};
use serde_json::json;
use tracing_subscriber::filter::LevelFilter;

use crate::client::{Harness, JSON_CT, PROTOBUF_CT, hook_body, post, send_raw};

#[derive(Clone)]
struct Buffer(Arc<Mutex<Vec<u8>>>);

impl Write for Buffer {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).extend_from_slice(data);
        Ok(data.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn logs_never_carry_tokens_bodies_or_header_values() {
    let buffer = Buffer(Arc::new(Mutex::new(Vec::new())));
    let writer = buffer.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(LevelFilter::TRACE)
        .with_ansi(false)
        .with_writer(move || writer.clone())
        .finish();
    tracing::subscriber::set_global_default(subscriber).expect("the only global subscriber in this binary");

    let config = BridgeConfig { max_hook_body: 64, ..BridgeConfig::default() };
    let mut h = Harness::with_config(config).await;
    let host = h.host();
    let auth = h.hook_auth();
    let small = hook_body("Stop", json!({}));
    assert!(small.to_string().len() > 64, "the test body must exceed the small cap");
    // Accepted, rejected before and after authentication, oversized, a held decision.
    let canary_header = ("X-Canary", "canary-header-value");
    let _ = h
        .send(&post("/hooks/Stop", &host, &[("Authorization", &auth), JSON_CT, canary_header], b"{\"c\":\"canary-a\"}"))
        .await;
    let _ =
        h.send(&post("/hooks/Stop", &host, &[("Authorization", "Bearer canary-wrong-token"), JSON_CT], b"{}")).await;
    let _ = h.send(&post("/hooks/Stop", "canary-host.example:1", &[("Authorization", &auth), JSON_CT], b"{}")).await;
    let _ = h
        .send(&post(
            "/hooks/Stop",
            &host,
            &[("Authorization", &auth), JSON_CT, ("Origin", "http://canary-origin")],
            b"{}",
        ))
        .await;
    let _ =
        h.send(&post("/hooks/Stop", &host, &[("Authorization", &auth), ("Content-Type", "text/canary")], b"{}")).await;
    let _ = h
        .send(&post("/hooks/Stop", &host, &[("Authorization", &auth), JSON_CT, ("Content-Encoding", "canary")], b"{}"))
        .await;
    let _ =
        h.send(&post("/hooks/Stop", &host, &[("Authorization", &auth), JSON_CT], small.to_string().as_bytes())).await;
    let _ = h.send(&post("/hooks/Stop", &host, &[("Authorization", &auth), JSON_CT], b"canary not json")).await;
    let _ = h.send(&post("/v1/logs", &host, &[("Authorization", &h.otlp_auth()), PROTOBUF_CT], b"canary")).await;
    let port = h.port;
    let req = post("/hooks/PermissionRequest", &host, &[("Authorization", &auth), JSON_CT], b"{\"c\":\"canary-b\"}");
    let task = tokio::spawn(async move { send_raw(port, &req).await });
    let request = loop {
        if let BridgeMessage::Decision { request, .. } = h.next().await {
            break request;
        }
    };
    let answer = json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "deny", "message": "canary-answer", "interrupt": false } } });
    h.bridge.answer(&request, DecisionResponse::Body(answer)).expect("answered");
    let _ = task.await;
    let tokens = [h.creds.hook_token.expose().to_string(), h.creds.otlp_token.expose().to_string()];
    h.bridge.unregister_session(&h.session);
    h.bridge.shutdown().await;

    let text = String::from_utf8_lossy(&buffer.0.lock().unwrap_or_else(|p| p.into_inner())).into_owned();
    assert!(text.contains("bridge request rejected"), "the rejections were logged: {text}");
    assert!(text.contains("authenticated bridge request rejected"), "{text}");
    assert!(text.contains("decision hook held"), "{text}");
    assert!(!text.contains("canary"), "a value reached the log: {text}");
    for t in &tokens {
        assert!(!text.contains(t.as_str()), "a token reached the log");
    }
    // Every line is an event of this crate (the fmt layer prints the target after the level).
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        let target = line.split_whitespace().nth(2).unwrap_or_default();
        assert!(target.starts_with("dardanus_bridge:"), "an event from another crate reached the log: {line}");
    }
}
