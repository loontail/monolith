//! Decision hooks: held open until `answer`, the timeout, a revocation, shutdown or the
//! client going away; observation hooks are never held behind them.

use std::time::{Duration, Instant};

use monolith_bridge::{BridgeConfig, BridgeError, BridgeMessage, DecisionResponse};
use monolith_core::{RequestId, SessionId};
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::task::JoinHandle;

use crate::client::{Harness, JSON_CT, Response, hook_body, post, send_raw};

fn permission_request() -> Value {
    hook_body(
        "PermissionRequest",
        json!({ "tool_name": "Write", "tool_input": { "file_path": "a.txt", "content": "x" }, "permission_suggestions": [] }),
    )
}

fn allow_body() -> Value {
    json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } } })
}

/// Starts a decision hook request in the background.
fn spawn_post(h: &Harness, path: &str, body: &Value) -> JoinHandle<Response> {
    let port = h.port;
    let req = post(path, &h.host(), &[("Authorization", &h.hook_auth()), JSON_CT], body.to_string().as_bytes());
    tokio::spawn(async move { send_raw(port, &req).await.expect("a response") })
}

/// Waits for the `Decision` message of a held request and checks it.
async fn held(h: &mut Harness, event: &str, body: &Value) -> RequestId {
    match h.next().await {
        BridgeMessage::Decision { session, request, event: got, body: got_body } => {
            assert_eq!(session, h.session);
            assert_eq!(got, event);
            assert_eq!(&got_body, body);
            request
        }
        other => panic!("expected Decision, got {other:?}"),
    }
}

async fn finished(task: JoinHandle<Response>) -> Response {
    tokio::time::timeout(Duration::from_secs(10), task).await.expect("answered in time").expect("the task ran")
}

#[tokio::test(flavor = "multi_thread")]
async fn answer_body_is_returned() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    assert!(!task.is_finished());
    h.bridge.answer(&request, DecisionResponse::Body(allow_body())).expect("answered");
    let r = finished(task).await;
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-type"), Some("application/json"));
    assert_eq!(r.json(), Some(allow_body()));
    h.quiet_for(Duration::from_millis(200)).await;
    assert!(matches!(h.bridge.answer(&request, DecisionResponse::HandBack), Err(BridgeError::NoSuchRequest(_))));
}

#[tokio::test(flavor = "multi_thread")]
async fn hand_back_is_an_empty_200() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    h.bridge.answer(&request, DecisionResponse::HandBack).expect("answered");
    let r = finished(task).await;
    assert!(r.is_empty_status(200));
    assert_eq!(r.header("content-type"), None);
    h.quiet_for(Duration::from_millis(200)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn timeout_hands_back_and_reports_closed() {
    let timeout = Duration::from_millis(300);
    let mut h = Harness::with_config(BridgeConfig { decision_timeout: timeout, ..BridgeConfig::default() }).await;
    let body = permission_request();
    let started = Instant::now();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    let r = finished(task).await;
    assert!(started.elapsed() >= timeout);
    assert!(r.is_empty_status(200));
    assert_eq!(h.next().await, BridgeMessage::DecisionClosed { session: h.session.clone(), request: request.clone() });
    assert!(matches!(h.bridge.answer(&request, DecisionResponse::HandBack), Err(BridgeError::NoSuchRequest(_))));
}

#[tokio::test(flavor = "multi_thread")]
async fn unregister_hands_back_and_reports_closed() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    h.bridge.unregister_session(&h.session);
    let r = finished(task).await;
    assert!(r.is_empty_status(200));
    assert_eq!(h.next().await, BridgeMessage::DecisionClosed { session: h.session.clone(), request: request.clone() });
    assert!(matches!(
        h.bridge.answer(&request, DecisionResponse::Body(allow_body())),
        Err(BridgeError::NoSuchRequest(_))
    ));
}

#[tokio::test(flavor = "multi_thread")]
async fn registering_again_hands_back_the_old_launch() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    h.creds = h.bridge.register_session(&h.session).expect("registers again");
    assert!(finished(task).await.is_empty_status(200));
    assert_eq!(h.next().await, BridgeMessage::DecisionClosed { session: h.session.clone(), request });
}

#[tokio::test(flavor = "multi_thread")]
async fn shutdown_hands_back_and_reports_closed() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    let session = h.session.clone();
    let Harness { bridge, mut rx, .. } = h;
    let started = Instant::now();
    bridge.shutdown().await;
    assert!(started.elapsed() < Duration::from_secs(2), "shutdown waited for the held request");
    assert!(finished(task).await.is_empty_status(200));
    let m = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.expect("in time");
    assert_eq!(m, Some(BridgeMessage::DecisionClosed { session, request }));
}

#[tokio::test(flavor = "multi_thread")]
async fn client_disconnect_reports_closed() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
    let req = post(
        "/hooks/PermissionRequest",
        &h.host(),
        &[("Authorization", &h.hook_auth()), JSON_CT],
        body.to_string().as_bytes(),
    );
    stream.write_all(&req).await.expect("written");
    let request = held(&mut h, "PermissionRequest", &body).await;
    drop(stream);
    assert_eq!(h.next().await, BridgeMessage::DecisionClosed { session: h.session.clone(), request: request.clone() });
    assert!(matches!(h.bridge.answer(&request, DecisionResponse::HandBack), Err(BridgeError::NoSuchRequest(_))));
}

#[tokio::test(flavor = "multi_thread")]
async fn observation_hooks_are_answered_while_a_decision_is_open() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    for (event, extra) in [
        ("MessageDisplay", json!({ "turn_id": "t", "message_id": "m", "index": 0, "final": false, "delta": "hi\n" })),
        ("Notification", json!({ "notification_type": "permission_prompt", "message": "m" })),
        ("PreToolUse", json!({ "tool_name": "Read", "tool_input": {} })),
        ("SessionEnd", json!({ "reason": "other" })),
    ] {
        let started = Instant::now();
        let r = h.post_json(&format!("/hooks/{event}"), &hook_body(event, extra)).await;
        assert!(r.is_empty_status(200), "{event}");
        assert!(started.elapsed() < Duration::from_millis(500), "{event} took {:?}", started.elapsed());
        match h.next().await {
            BridgeMessage::Hook { event: got, session, .. } => {
                assert_eq!(got, event);
                assert_eq!(session, h.session);
            }
            other => panic!("expected Hook, got {other:?}"),
        }
    }
    assert!(!task.is_finished());
    h.bridge.answer(&request, DecisionResponse::Body(allow_body())).expect("answered");
    assert_eq!(finished(task).await.json(), Some(allow_body()));
}

#[tokio::test(flavor = "multi_thread")]
async fn decision_events_are_configurable() {
    let config = BridgeConfig { decision_events: vec!["Elicitation".into()], ..BridgeConfig::default() };
    assert!(config.is_decision_event("Elicitation"));
    assert!(!config.is_decision_event("PermissionRequest"));
    assert!(BridgeConfig::default().is_decision_event("PermissionRequest"));
    assert!(BridgeConfig::default().is_decision_event("Elicitation"));
    let mut h = Harness::with_config(config).await;
    let r = h.post_json("/hooks/PermissionRequest", &permission_request()).await;
    assert!(r.is_empty_status(200));
    assert!(matches!(h.next().await, BridgeMessage::Hook { event, .. } if event == "PermissionRequest"));
    let body = hook_body("Elicitation", json!({ "mcp_server_name": "x", "message": "m", "mode": "form" }));
    let task = spawn_post(&h, "/hooks/Elicitation", &body);
    let request = held(&mut h, "Elicitation", &body).await;
    let answer = json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "decline" } });
    h.bridge.answer(&request, DecisionResponse::Body(answer.clone())).expect("answered");
    assert_eq!(finished(task).await.json(), Some(answer));
}

#[tokio::test(flavor = "multi_thread")]
async fn decisions_are_handed_back_when_nobody_listens() {
    let h = Harness::start().await;
    let Harness { bridge, rx, port, creds, .. } = h;
    drop(rx);
    let req = post(
        "/hooks/PermissionRequest",
        &format!("127.0.0.1:{port}"),
        &[("Authorization", &format!("Bearer {}", creds.hook_token.expose())), JSON_CT],
        permission_request().to_string().as_bytes(),
    );
    let r =
        tokio::time::timeout(Duration::from_secs(2), send_raw(port, &req)).await.expect("in time").expect("a response");
    assert!(r.is_empty_status(200));
    bridge.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn answers_reach_their_own_request() {
    let mut h = Harness::start().await;
    let other = SessionId::new("session-b");
    let b = h.bridge.register_session(&other).expect("registers");
    let body_a = permission_request();
    let task_a = spawn_post(&h, "/hooks/PermissionRequest", &body_a);
    let request_a = held(&mut h, "PermissionRequest", &body_a).await;
    let body_b = hook_body("PermissionRequest", json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } }));
    let req_b = post(
        "/hooks/PermissionRequest",
        &h.host(),
        &[("Authorization", &format!("Bearer {}", b.hook_token.expose())), JSON_CT],
        body_b.to_string().as_bytes(),
    );
    let port = h.port;
    let task_b = tokio::spawn(async move { send_raw(port, &req_b).await.expect("a response") });
    let request_b = match h.next().await {
        BridgeMessage::Decision { session, request, .. } => {
            assert_eq!(session, other);
            request
        }
        m => panic!("expected Decision, got {m:?}"),
    };
    assert_ne!(request_a, request_b);
    let deny = json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "deny", "message": "no", "interrupt": false } } });
    h.bridge.answer(&request_b, DecisionResponse::Body(deny.clone())).expect("answered");
    assert_eq!(finished(task_b).await.json(), Some(deny));
    assert!(!task_a.is_finished());
    h.bridge.answer(&request_a, DecisionResponse::Body(allow_body())).expect("answered");
    assert_eq!(finished(task_a).await.json(), Some(allow_body()));
    assert!(matches!(
        h.bridge.answer(&RequestId::new("no-such-request"), DecisionResponse::HandBack),
        Err(BridgeError::NoSuchRequest(_))
    ));
}

#[tokio::test(flavor = "multi_thread")]
async fn elicitation_is_held_by_default() {
    let mut h = Harness::start().await;
    let body = hook_body("Elicitation", json!({ "mcp_server_name": "x", "message": "m", "mode": "form" }));
    let task = spawn_post(&h, "/hooks/Elicitation", &body);
    let request = held(&mut h, "Elicitation", &body).await;
    let answer = json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "decline" } });
    h.bridge.answer(&request, DecisionResponse::Body(answer.clone())).expect("answered");
    assert_eq!(finished(task).await.json(), Some(answer));
}

#[tokio::test(flavor = "multi_thread")]
async fn answers_that_do_not_fit_the_request_are_refused_and_it_stays_held() {
    let mut h = Harness::start().await;
    let body = permission_request();
    let task = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let request = held(&mut h, "PermissionRequest", &body).await;
    for bad in [
        json!("allow"),
        json!(["allow"]),
        json!({ "decision": { "behavior": "allow" } }),
        json!({ "hookSpecificOutput": "PermissionRequest" }),
        json!({ "hookSpecificOutput": { "decision": { "behavior": "allow" } } }),
        json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "accept" } }),
        json!({ "hookSpecificOutput": { "hookEventName": "permissionrequest", "decision": { "behavior": "allow" } } }),
    ] {
        let refused = h.bridge.answer(&request, DecisionResponse::Body(bad.clone()));
        assert!(matches!(refused, Err(BridgeError::InvalidAnswer { .. })), "{bad}: {refused:?}");
    }
    h.quiet_for(Duration::from_millis(200)).await;
    assert!(!task.is_finished(), "a refused answer ended the request");
    h.bridge.answer(&request, DecisionResponse::Body(allow_body())).expect("answered");
    assert_eq!(finished(task).await.json(), Some(allow_body()));
    h.quiet_for(Duration::from_millis(100)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn held_decisions_are_capped_per_session() {
    let mut h = Harness::with_config(BridgeConfig { max_session_decisions: 2, ..BridgeConfig::default() }).await;
    let body = permission_request();
    let t1 = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let r1 = held(&mut h, "PermissionRequest", &body).await;
    let t2 = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let r2 = held(&mut h, "PermissionRequest", &body).await;
    // One more is handed back to the terminal at once and reported.
    let started = Instant::now();
    assert!(h.post_json("/hooks/PermissionRequest", &body).await.is_empty_status(200));
    assert!(started.elapsed() < Duration::from_secs(2));
    assert_eq!(
        h.next().await,
        BridgeMessage::Rejected { reason: "too-many-decisions".into(), session: Some(h.session.clone()) }
    );
    // Another session has its own allowance.
    let other = SessionId::new("session-b");
    let b = h.bridge.register_session(&other).expect("registers");
    let req_b = post(
        "/hooks/PermissionRequest",
        &h.host(),
        &[("Authorization", &format!("Bearer {}", b.hook_token.expose())), JSON_CT],
        body.to_string().as_bytes(),
    );
    let port = h.port;
    let tb = tokio::spawn(async move { send_raw(port, &req_b).await.expect("a response") });
    let rb = match h.next().await {
        BridgeMessage::Decision { session, request, .. } if session == other => request,
        m => panic!("expected the other session's Decision, got {m:?}"),
    };
    // Answering one makes room again.
    h.bridge.answer(&r1, DecisionResponse::HandBack).expect("answered");
    assert!(finished(t1).await.is_empty_status(200));
    let t3 = spawn_post(&h, "/hooks/PermissionRequest", &body);
    let r3 = held(&mut h, "PermissionRequest", &body).await;
    for (r, t) in [(r2, t2), (r3, t3), (rb, tb)] {
        h.bridge.answer(&r, DecisionResponse::HandBack).expect("answered");
        assert!(finished(t).await.is_empty_status(200));
    }
    h.quiet_for(Duration::from_millis(100)).await;
}

/// Collects messages until a `Decision` arrives; `DecisionClosed` seen meanwhile go to
/// `closed`.
async fn next_decision(h: &mut Harness, closed: &mut Vec<RequestId>) -> RequestId {
    loop {
        match h.next().await {
            BridgeMessage::Decision { request, .. } => return request,
            BridgeMessage::DecisionClosed { request, .. } => closed.push(request),
            other => panic!("expected Decision, got {other:?}"),
        }
    }
}

/// Waits until `closed` holds as many entries as unanswered requests in `results`, makes
/// sure no further message follows, and checks that every unanswered request was closed
/// exactly once and no answered one at all.
async fn exactly_once(h: &mut Harness, results: &[(RequestId, bool)], closed: &mut Vec<RequestId>) {
    let expected = results.iter().filter(|(_, answered)| !answered).count();
    while closed.len() < expected {
        match h.next().await {
            BridgeMessage::DecisionClosed { request, .. } => closed.push(request),
            other => panic!("expected DecisionClosed, got {other:?}"),
        }
    }
    h.quiet_for(Duration::from_millis(300)).await;
    for (request, answered) in results {
        let n = closed.iter().filter(|c| *c == request).count();
        assert_eq!(n, usize::from(!answered), "{request:?} (answered: {answered}) closed {n} times");
    }
}

const ROUNDS: usize = 24;

/// Busy-waits for `micros` (tokio's timer only has millisecond resolution).
fn spin(micros: u64) {
    let until = Instant::now() + Duration::from_micros(micros);
    while Instant::now() < until {
        std::hint::spin_loop();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_answer_racing_a_disconnect_closes_exactly_once() {
    let mut h = Harness::start().await;
    let (mut results, mut closed) = (Vec::new(), Vec::new());
    for round in 0..ROUNDS {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
        stream.write_all(&h.hook_request("/hooks/PermissionRequest", &permission_request())).await.expect("written");
        let request = next_decision(&mut h, &mut closed).await;
        let dropper = tokio::spawn(async move { drop(stream) });
        spin((round as u64 % 6) * 100);
        let answered = h.bridge.answer(&request, DecisionResponse::Body(allow_body())).is_ok();
        dropper.await.expect("dropped");
        results.push((request, answered));
    }
    exactly_once(&mut h, &results, &mut closed).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_answer_racing_the_timeout_closes_exactly_once() {
    let timeout = Duration::from_millis(40);
    let mut h = Harness::with_config(BridgeConfig { decision_timeout: timeout, ..BridgeConfig::default() }).await;
    let (mut results, mut closed) = (Vec::new(), Vec::new());
    for round in 0..ROUNDS {
        let task = spawn_post(&h, "/hooks/PermissionRequest", &permission_request());
        let request = next_decision(&mut h, &mut closed).await;
        // Around the deadline: before it, at it and after it.
        spin(30_000 + (round as u64 % 6) * 4_000);
        let answered = h.bridge.answer(&request, DecisionResponse::Body(allow_body())).is_ok();
        let r = finished(task).await;
        assert_eq!(r.json() == Some(allow_body()), answered, "the response matches the outcome");
        assert!(answered || r.is_empty_status(200));
        results.push((request, answered));
    }
    exactly_once(&mut h, &results, &mut closed).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unregister_racing_an_answer_or_a_disconnect_closes_exactly_once() {
    let mut h = Harness::start().await;
    let (mut results, mut closed) = (Vec::new(), Vec::new());
    for round in 0..ROUNDS {
        h.creds = h.bridge.register_session(&h.session).expect("registers");
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
        stream.write_all(&h.hook_request("/hooks/PermissionRequest", &permission_request())).await.expect("written");
        let request = next_decision(&mut h, &mut closed).await;
        let answered = if round % 2 == 0 {
            // Against the answer, on two threads.
            let bridge = &h.bridge;
            let session = &h.session;
            std::thread::scope(|scope| {
                let answer = scope.spawn(|| bridge.answer(&request, DecisionResponse::Body(allow_body())).is_ok());
                spin((round as u64 % 5) * 20);
                bridge.unregister_session(session);
                answer.join().unwrap_or(false)
            })
        } else {
            // Against the client going away.
            let dropper = tokio::spawn(async move { drop(stream) });
            spin((round as u64 % 5) * 100);
            h.bridge.unregister_session(&h.session);
            dropper.await.expect("dropped");
            false
        };
        results.push((request, answered));
    }
    exactly_once(&mut h, &results, &mut closed).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_shutdown_racing_a_disconnect_closes_exactly_once() {
    for round in 0..6u64 {
        let mut h = Harness::start().await;
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
        stream.write_all(&h.hook_request("/hooks/PermissionRequest", &permission_request())).await.expect("written");
        let request = next_decision(&mut h, &mut Vec::new()).await;
        let Harness { bridge, mut rx, session, .. } = h;
        let dropper = tokio::spawn(async move { drop(stream) });
        spin(round * 150);
        bridge.shutdown().await;
        dropper.await.expect("dropped");
        let mut closed = 0;
        while let Some(m) = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.expect("the stream ends") {
            match m {
                BridgeMessage::DecisionClosed { session: s, request: r } if s == session && r == request => closed += 1,
                other => panic!("unexpected {other:?}"),
            }
        }
        assert_eq!(closed, 1, "round {round}");
    }
}
