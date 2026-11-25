//! Valid traffic: attribution by token, keep-alive, many sessions at
//! once, and the rejection rate limit under a flood.

use std::collections::HashMap;
use std::time::Duration;

use monolith_bridge::{BridgeConfig, BridgeMessage, DecisionResponse};
use monolith_core::SessionId;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::client::{Harness, JSON_CT, PATH, elicitation, find, hook_body, parse_response, post, send_raw};

#[tokio::test(flavor = "multi_thread")]
async fn attribution_is_by_token_not_by_body() {
    let mut h = Harness::start().await;
    let other = SessionId::new("session-b");
    let _b = h.bridge.register_session(&other).expect("registers");
    // The body claims to be session-b; the token says session-a.
    let body = json!({ "session_id": "session-b", "hook_event_name": "Elicitation" });
    let (r, session, got) = h.hand_back(&h.hook_request(PATH, &body)).await;
    assert!(r.is_empty_status(200));
    assert_eq!((session, got), (h.session.clone(), body));
}

#[tokio::test(flavor = "multi_thread")]
async fn keep_alive_connections_serve_several_requests() {
    let mut h = Harness::start().await;
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
    for i in 0..3 {
        stream.write_all(&h.hook_request_keep_alive(PATH, &elicitation(i))).await.expect("written");
        let (_, request, body) = h.held().await;
        assert_eq!(body, elicitation(i));
        h.bridge.answer(&request, DecisionResponse::HandBack).expect("answered");
        let mut raw = Vec::new();
        let mut buf = [0u8; 1024];
        while find(&raw, b"\r\n\r\n").is_none() {
            let n = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf))
                .await
                .expect("in time")
                .expect("read");
            assert!(n > 0, "connection closed after request {i}");
            raw.extend_from_slice(&buf[..n]);
        }
        let r = parse_response(&raw).expect("parses");
        assert!(r.is_empty_status(200), "request {i}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn many_sessions_at_once() {
    const SESSIONS: usize = 16;
    const REQUESTS: usize = 20;
    let config = BridgeConfig { max_session_decisions: REQUESTS, ..BridgeConfig::default() };
    let mut h = Harness::with_config(config).await;
    let host = h.host();
    let port = h.port;
    let mut tasks = Vec::new();
    for s in 0..SESSIONS {
        let id = SessionId::new(format!("concurrent-{s}"));
        let creds = h.bridge.register_session(&id).expect("registers");
        let auth = format!("Bearer {}", creds.hook_token.expose());
        for n in 0..REQUESTS {
            let body = hook_body("Elicitation", json!({ "s": s, "n": n })).to_string();
            let req = post(PATH, &host, &[("Authorization", &auth), JSON_CT], body.as_bytes());
            tasks.push(tokio::spawn(async move { send_raw(port, &req).await.map(|r| r.status) }));
        }
    }
    let mut per_session: HashMap<String, Vec<u64>> = HashMap::new();
    for _ in 0..SESSIONS * REQUESTS {
        let (session, request, body) = h.held().await;
        assert_eq!(session.as_str(), format!("concurrent-{}", body["s"]), "attributed to the token's session");
        per_session.entry(session.0).or_default().push(body["n"].as_u64().unwrap_or(u64::MAX));
        h.bridge.answer(&request, DecisionResponse::HandBack).expect("answered");
    }
    for t in tasks {
        assert_eq!(t.await.expect("task").expect("response"), 200);
    }
    assert_eq!(per_session.len(), SESSIONS);
    for (session, mut ns) in per_session {
        ns.sort_unstable();
        assert_eq!(ns, (0..REQUESTS as u64).collect::<Vec<_>>(), "{session}");
    }
    h.quiet_for(Duration::from_millis(100)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_flood_of_rejections_is_rate_limited() {
    const FLOOD: usize = 300;
    let mut h = Harness::start().await;
    let host = h.host();
    let port = h.port;
    let mut tasks = Vec::new();
    for _ in 0..FLOOD {
        let req = post(PATH, &host, &[JSON_CT], b"{}");
        tasks.push(tokio::spawn(async move { send_raw(port, &req).await.map(|r| r.status) }));
    }
    for t in tasks {
        assert_eq!(t.await.expect("task").expect("response"), 404);
    }
    assert_eq!(h.bridge.rejected_total(), FLOOD as u64);
    let first = h.drain();
    assert!(!first.is_empty());
    assert!(first.len() <= 2 * 21, "{} Rejected messages for {FLOOD} requests", first.len());
    assert!(first.iter().all(|m| matches!(m, BridgeMessage::Rejected { .. })));
    // A later rejection reports how many were suppressed, then itself.
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let r = h.send(&post(PATH, &host, &[("Authorization", "Bearer x"), JSON_CT], b"{}")).await;
    assert_eq!(r.status, 404);
    let later = h.drain();
    let suppressed: usize = first
        .iter()
        .chain(&later)
        .filter_map(|m| match m {
            BridgeMessage::Rejected { reason, .. } => {
                reason.strip_prefix("suppressed:").and_then(|n| n.parse::<usize>().ok())
            }
            _ => None,
        })
        .sum();
    let reasons = first
        .iter()
        .chain(&later)
        .filter(|m| matches!(m, BridgeMessage::Rejected { reason, .. } if !reason.starts_with("suppressed:")))
        .count();
    assert_eq!(reasons + suppressed, FLOOD + 1);
    assert_eq!(later.last(), Some(&BridgeMessage::Rejected { reason: "wrong-token".into(), session: None }));
}

/// Finding 6: unauthenticated rejections and a session's own share no rate limit, so a
/// flood of 404s from another process cannot hide what the session's token sent.
#[tokio::test(flavor = "multi_thread")]
async fn a_flood_before_authentication_cannot_hide_a_sessions_rejections() {
    const FLOOD: usize = 100;
    let mut h = Harness::start().await;
    let host = h.host();
    let port = h.port;
    let tasks: Vec<_> = (0..FLOOD)
        .map(|_| {
            let req = post(PATH, &host, &[JSON_CT], b"{}");
            tokio::spawn(async move { send_raw(port, &req).await.map(|r| r.status) })
        })
        .collect();
    for t in tasks {
        assert_eq!(t.await.expect("task").expect("response"), 404);
    }
    let r = h.send(&post(PATH, &host, &[("Authorization", &h.hook_auth()), JSON_CT], b"{not json")).await;
    assert_eq!(r.status, 400);
    let messages = h.drain();
    let anonymous = messages.iter().filter(|m| matches!(m, BridgeMessage::Rejected { session: None, .. })).count();
    assert!(anonymous < FLOOD, "the flood was not rate-limited ({anonymous} messages)");
    assert_eq!(
        messages.last(),
        Some(&BridgeMessage::Rejected { reason: "bad-json".into(), session: Some(h.session.clone()) }),
        "the session's own rejection was suppressed"
    );
    assert_eq!(h.bridge.rejected_total(), FLOOD as u64 + 1);
}
