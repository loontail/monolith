//! Per-session limits: body slots, held decisions (see decisions.rs), and no message from a
//! registration that was replaced while its request was in flight.

use std::time::Duration;

use monolith_bridge::{BridgeConfig, BridgeMessage, DecisionResponse};
use monolith_core::SessionId;
use tokio::io::AsyncWriteExt;

use crate::client::{Harness, JSON_CT, PATH, WAIT, elicitation, post, read_until_closed, send_raw};

/// The final status in `bytes` (past any `100 Continue`).
fn status_of(bytes: &[u8]) -> Option<u16> {
    let text = std::str::from_utf8(bytes).ok()?;
    let last = text.rmatch_indices("HTTP/1.1 ").map(|(i, _)| i).next()?;
    text[last + 9..].get(..3)?.parse().ok()
}

#[tokio::test(flavor = "multi_thread")]
async fn bodies_wait_for_a_slot_of_their_own_session() {
    let mut h = Harness::with_config(BridgeConfig { max_session_bodies: 1, ..BridgeConfig::default() }).await;
    // The only slot is taken by a body that is still arriving.
    let (mut slow, rest) = h.partial(PATH, &elicitation(1)).await;
    let port = h.port;
    let req = h.hook_request(PATH, &elicitation(2));
    let waiting = tokio::spawn(async move { send_raw(port, &req).await.expect("a response") });
    h.quiet_for(Duration::from_millis(300)).await;
    assert!(!waiting.is_finished(), "a second body was read while the slot was taken");
    // Another session is not held up.
    let other = SessionId::new("session-b");
    let b = h.bridge.register_session(&other).expect("registers");
    let auth = format!("Bearer {}", b.hook_token.expose());
    let req = post(PATH, &h.host(), &[("Authorization", &auth), JSON_CT], elicitation(3).to_string().as_bytes());
    let (r, session, body) = h.hand_back(&req).await;
    assert!(r.is_empty_status(200));
    assert_eq!((session, body), (other, elicitation(3)));
    // Finishing the slow body frees the slot: a held decision takes none.
    slow.write_all(&rest).await.expect("written");
    let (_, first, body) = h.held().await;
    assert_eq!(body, elicitation(1));
    let (_, second, body) = h.held().await;
    assert_eq!(body, elicitation(2));
    for request in [first, second] {
        h.bridge.answer(&request, DecisionResponse::HandBack).expect("answered");
    }
    let answer = read_until_closed(&mut slow, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&answer), Some(200));
    assert!(tokio::time::timeout(WAIT, waiting).await.expect("in time").expect("ran").is_empty_status(200));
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
    let (mut slow, _rest) = h.partial(PATH, &elicitation(1)).await;
    // Deadlines in the same timer tick would expire together, and the waiter would get
    // 503 "busy" just as the slot frees up; keep them apart.
    tokio::time::sleep(Duration::from_millis(100)).await;
    let port = h.port;
    let req = h.hook_request(PATH, &elicitation(2));
    let waiting = tokio::spawn(async move { send_raw(port, &req).await.expect("a response") });
    let slow_answer = read_until_closed(&mut slow, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&slow_answer), Some(408));
    // The slot is free before the holder's rejection is reported: either order.
    let mut got = [h.next().await, h.next().await];
    got.sort_by_key(|m| matches!(m, BridgeMessage::Decision { .. }));
    assert_eq!(got[0], BridgeMessage::Rejected { reason: "body-timeout".into(), session: Some(h.session.clone()) });
    let BridgeMessage::Decision { request, body, .. } = &got[1] else { panic!("expected Decision, got {:?}", got[1]) };
    assert_eq!(*body, elicitation(2));
    h.bridge.answer(request, DecisionResponse::HandBack).expect("answered");
    assert!(tokio::time::timeout(WAIT, waiting).await.expect("in time").expect("ran").is_empty_status(200));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_replaced_registration_holds_nothing() {
    let mut h = Harness::start().await;
    // Re-registered while the body is arriving.
    let (mut stream, rest) = h.partial(PATH, &elicitation(1)).await;
    h.creds = h.bridge.register_session(&h.session).expect("registers again");
    stream.write_all(&rest).await.expect("written");
    let answer = read_until_closed(&mut stream, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&answer), Some(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "revoked".into(), session: Some(h.session.clone()) });
    // Unregistered while the body is arriving.
    let (mut stream, rest) = h.partial(PATH, &elicitation(2)).await;
    h.bridge.unregister_session(&h.session);
    stream.write_all(&rest).await.expect("written");
    let answer = read_until_closed(&mut stream, WAIT).await.expect("answered and closed");
    assert_eq!(status_of(&answer), Some(404));
    assert_eq!(h.next().await, BridgeMessage::Rejected { reason: "revoked".into(), session: Some(h.session.clone()) });
    h.quiet_for(Duration::from_millis(200)).await;
    assert!(matches!(
        h.bridge.answer(&monolith_core::RequestId::new("x"), DecisionResponse::HandBack),
        Err(monolith_bridge::BridgeError::NoSuchRequest(_))
    ));
}
