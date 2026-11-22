//! Per-session limits and the bounded message queue: body slots, held decisions (see
//! decisions.rs), observations dropped while decisions always pass, and no message from a
//! registration that was replaced while its request was in flight.

use std::time::Duration;

use dardanus_bridge::{BridgeConfig, BridgeMessage, DecisionResponse};
use dardanus_core::SessionId;
use serde_json::json;
use tokio::io::AsyncWriteExt;

use crate::client::{Harness, JSON_CT, WAIT, hook_body, post, read_until_closed, send_raw};

fn stop(n: u64) -> serde_json::Value {
    hook_body("Stop", json!({ "n": n }))
}

/// The final status in `bytes` (past any `100 Continue`).
fn status_of(bytes: &[u8]) -> Option<u16> {
    let text = std::str::from_utf8(bytes).ok()?;
    let last = text.rmatch_indices("HTTP/1.1 ").map(|(i, _)| i).next()?;
    text[last + 9..].get(..3)?.parse().ok()
}

fn kind(m: &BridgeMessage) -> String {
    match m {
        BridgeMessage::Hook { body, .. } => format!("hook:{}", body["n"]),
        BridgeMessage::Dropped { count } => format!("dropped:{count}"),
        BridgeMessage::Decision { .. } => "decision".into(),
        BridgeMessage::DecisionClosed { .. } => "closed".into(),
        other => format!("{other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn observations_are_dropped_when_the_receiver_lags_but_decisions_never_are() {
    let mut h = Harness::with_config(BridgeConfig { message_capacity: 4, ..BridgeConfig::default() }).await;
    for n in 0..10 {
        assert!(h.post_json("/hooks/Stop", &stop(n)).await.is_empty_status(200), "dropping is not an error");
    }
    assert_eq!(h.bridge.dropped_total(), 6);
    // The queue is full of observations; a decision still gets in.
    let port = h.port;
    let req =
        h.hook_request("/hooks/PermissionRequest", &hook_body("PermissionRequest", json!({ "tool_name": "Read" })));
    let task = tokio::spawn(async move { send_raw(port, &req).await.expect("a response") });
    let mut seen = Vec::new();
    while seen.last().is_none_or(|k: &String| k != "decision") {
        seen.push(kind(&h.next().await));
    }
    assert_eq!(seen, ["hook:0", "hook:1", "hook:2", "hook:3", "dropped:6", "decision"]);
    // Full again; the DecisionClosed of its revocation still gets in.
    for n in 10..20 {
        assert!(h.post_json("/hooks/Stop", &stop(n)).await.is_empty_status(200));
    }
    h.bridge.unregister_session(&h.session);
    assert!(tokio::time::timeout(WAIT, task).await.expect("in time").expect("ran").is_empty_status(200));
    let rest: Vec<String> = h.drain().iter().map(kind).collect();
    assert_eq!(rest, ["hook:10", "hook:11", "hook:12", "hook:13", "dropped:6", "closed"]);
    assert_eq!(h.bridge.dropped_total(), 12);
}

#[tokio::test(flavor = "multi_thread")]
async fn large_observations_are_dropped_by_the_byte_budget() {
    let mut h = Harness::with_config(BridgeConfig { message_bytes: 64 << 10, ..BridgeConfig::default() }).await;
    let big = hook_body("PostToolUse", json!({ "tool_response": "x".repeat(40 << 10) }));
    assert!(h.post_json("/hooks/PostToolUse", &big).await.is_empty_status(200));
    assert!(h.post_json("/hooks/PostToolUse", &big).await.is_empty_status(200));
    assert!(h.post_json("/hooks/Stop", &stop(1)).await.is_empty_status(200));
    let messages = h.drain();
    assert!(matches!(&messages[0], BridgeMessage::Hook { event, .. } if event == "PostToolUse"));
    assert_eq!(messages[1], BridgeMessage::Dropped { count: 1 });
    assert!(matches!(&messages[2], BridgeMessage::Hook { event, .. } if event == "Stop"));
    assert_eq!(messages.len(), 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn bodies_wait_for_a_slot_of_their_own_session() {
    let mut h = Harness::with_config(BridgeConfig { max_session_bodies: 1, ..BridgeConfig::default() }).await;
    // The only slot is taken by a body that is still arriving.
    let (mut slow, rest) = h.partial("/hooks/Stop", &stop(1)).await;
    let port = h.port;
    let req = h.hook_request("/hooks/Stop", &stop(2));
    let waiting = tokio::spawn(async move { send_raw(port, &req).await.expect("a response") });
    h.quiet_for(Duration::from_millis(300)).await;
    assert!(!waiting.is_finished(), "a second body was read while the slot was taken");
    // Another session is not held up.
    let other = SessionId::new("session-b");
    let b = h.bridge.register_session(&other).expect("registers");
    let auth = format!("Bearer {}", b.hook_token.expose());
    let r = send_raw(
        h.port,
        &post("/hooks/Stop", &h.host(), &[("Authorization", &auth), JSON_CT], stop(3).to_string().as_bytes()),
    )
    .await
    .expect("a response");
    assert!(r.is_empty_status(200));
    assert!(matches!(h.next().await, BridgeMessage::Hook { session, .. } if session == other));
    // Finishing the slow body frees the slot.
    slow.write_all(&rest).await.expect("written");
    let first = read_until_closed(&mut slow, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&first), Some(200));
    assert!(tokio::time::timeout(WAIT, waiting).await.expect("in time").expect("ran").is_empty_status(200));
    let mut ns: Vec<u64> = (0..2)
        .map(|_| match h.rx.try_recv() {
            Some(BridgeMessage::Hook { body, .. }) => body["n"].as_u64().unwrap_or_default(),
            other => panic!("expected Hook, got {other:?}"),
        })
        .collect();
    ns.sort_unstable();
    assert_eq!(ns, [1, 2]);
}

/// A body that never completes holds its slot only until `body_timeout`. (Slots are
/// handed out in order and every deadline is the same length, so a waiter behind it is
/// served, not refused; 503 "busy" is left for holders still parsing at the deadline.)
#[tokio::test(flavor = "multi_thread")]
async fn a_slot_is_released_when_its_body_times_out() {
    let timeout = Duration::from_millis(300);
    let mut h =
        Harness::with_config(BridgeConfig { max_session_bodies: 1, body_timeout: timeout, ..BridgeConfig::default() })
            .await;
    let (mut slow, _rest) = h.partial("/hooks/Stop", &stop(1)).await;
    // Deadlines in the same timer tick would expire together, and the waiter would get
    // 503 "busy" just as the slot frees up; keep them apart.
    tokio::time::sleep(Duration::from_millis(100)).await;
    let r = h.post_json("/hooks/Stop", &stop(2)).await;
    assert!(r.is_empty_status(200), "got {}", r.status);
    let slow_answer = read_until_closed(&mut slow, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&slow_answer), Some(408));
    // The slot is free before the holder's rejection is reported: either order.
    let mut got = [h.next().await, h.next().await];
    got.sort_by_key(|m| matches!(m, BridgeMessage::Hook { .. }));
    assert_eq!(got[0], BridgeMessage::Rejected { reason: "body-timeout".into(), session: Some(h.session.clone()) });
    assert!(matches!(&got[1], BridgeMessage::Hook { body, .. } if body["n"] == 2));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_replaced_registration_emits_nothing() {
    let mut h = Harness::start().await;
    // Re-registered while the body is arriving.
    let (mut stream, rest) = h.partial("/hooks/Stop", &stop(1)).await;
    h.creds = h.bridge.register_session(&h.session).expect("registers again");
    stream.write_all(&rest).await.expect("written");
    let answer = read_until_closed(&mut stream, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&answer), Some(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "revoked".into(), session: Some(h.session.clone()) });
    // A decision of the old registration is not held either.
    let (mut stream, rest) =
        h.partial("/hooks/PermissionRequest", &hook_body("PermissionRequest", json!({ "tool_name": "Read" }))).await;
    h.bridge.unregister_session(&h.session);
    stream.write_all(&rest).await.expect("written");
    let answer = read_until_closed(&mut stream, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&answer), Some(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "revoked".into(), session: Some(h.session.clone()) });
    h.quiet_for(Duration::from_millis(200)).await;
    assert!(matches!(
        h.bridge.answer(&dardanus_core::RequestId::new("x"), DecisionResponse::HandBack),
        Err(dardanus_bridge::BridgeError::NoSuchRequest(_))
    ));
}
