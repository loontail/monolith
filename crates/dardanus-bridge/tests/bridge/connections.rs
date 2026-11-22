//! Connection limits and lifetimes: the header and keep-alive timeouts, the connection
//! cap, and what `shutdown` and dropping the bridge leave behind (no connection task may
//! outlive them and answer later).

use std::time::{Duration, Instant};

use dardanus_bridge::{BridgeConfig, BridgeMessage};
use serde_json::json;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

use crate::client::{Harness, WAIT, hook_body, read_one, read_until_closed};

const SHORT: Duration = Duration::from_millis(300);
/// Tolerance for timers measured from another task.
const SLACK: Duration = Duration::from_millis(30);

fn config() -> BridgeConfig {
    BridgeConfig { header_read_timeout: SHORT, ..BridgeConfig::default() }
}

/// Never times anything out on its own during a test.
fn patient() -> BridgeConfig {
    BridgeConfig {
        header_read_timeout: Duration::from_secs(60),
        body_timeout: Duration::from_secs(60),
        ..BridgeConfig::default()
    }
}

fn stop() -> serde_json::Value {
    hook_body("Stop", json!({ "stop_hook_active": false }))
}

/// True when `bytes` carry no 2xx response (a `100 Continue` is not one).
fn no_success(bytes: &[u8]) -> bool {
    !String::from_utf8_lossy(bytes).contains("HTTP/1.1 2")
}

/// Waits until nothing listens on `port` any more (a connect attempt fails).
async fn port_closes(port: u16) -> bool {
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        match tokio::time::timeout(WAIT, TcpStream::connect(("127.0.0.1", port))).await {
            Ok(Err(_)) => return true,
            _ => tokio::time::sleep(Duration::from_millis(20)).await,
        }
    }
    false
}

#[tokio::test(flavor = "multi_thread")]
async fn slow_heads_are_closed_after_the_header_timeout() {
    let h = Harness::with_config(config()).await;
    // A head that never ends.
    let started = Instant::now();
    let mut stream = TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
    stream.write_all(format!("POST /hooks/Stop HTTP/1.1\r\nHost: {}\r\n", h.host()).as_bytes()).await.expect("written");
    let got = read_until_closed(&mut stream, WAIT).await.expect("closed by the server");
    assert!(started.elapsed() + SLACK >= SHORT, "closed after {:?}", started.elapsed());
    assert!(got.is_empty(), "no response to a head that timed out");

    // A head dribbled one byte at a time is cut at the same deadline.
    let started = Instant::now();
    let stream = TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
    let (mut read, mut write) = stream.into_split();
    let host = h.host();
    let dribble = tokio::spawn(async move {
        let head = format!("POST /hooks/Stop HTTP/1.1\r\nHost: {host}\r\nX-Pad: {}", "a".repeat(1000));
        for b in head.bytes() {
            if write.write_all(&[b]).await.is_err() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    });
    let mut buf = Vec::new();
    let closed = tokio::time::timeout(WAIT, tokio::io::AsyncReadExt::read_to_end(&mut read, &mut buf)).await;
    assert!(closed.is_ok(), "the dribbling connection stays open");
    assert!(started.elapsed() + SLACK >= SHORT);
    assert!(buf.is_empty());
    dribble.abort();
}

#[tokio::test(flavor = "multi_thread")]
async fn idle_keep_alive_connections_are_closed() {
    let mut h = Harness::with_config(config()).await;
    // Measured from before the request: the idle timer starts after its response.
    let started = Instant::now();
    let mut stream = h.idle_connection().await;
    let got = read_until_closed(&mut stream, WAIT).await.expect("closed by the server");
    assert!(started.elapsed() >= SHORT, "closed after {:?}", started.elapsed());
    assert!(got.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_connection_cap_holds_extra_connections_back() {
    let mut h = Harness::with_config(BridgeConfig { max_connections: 3, ..patient() }).await;
    let mut first = h.idle_connection().await;
    let second = h.idle_connection().await;
    let _third = h.idle_connection().await;

    // The fourth is not accepted: its request waits in the OS backlog.
    let mut fourth = TcpStream::connect(("127.0.0.1", h.port)).await.expect("the OS accepts the handshake");
    fourth.write_all(&h.hook_request_keep_alive("/hooks/Stop", &stop())).await.expect("written");
    assert!(tokio::time::timeout(SHORT, read_one(&mut fourth)).await.is_err(), "served past the cap");
    h.quiet_for(Duration::from_millis(50)).await;

    // The earlier ones are still served.
    first.write_all(&h.hook_request_keep_alive("/hooks/Stop", &stop())).await.expect("written");
    assert!(read_one(&mut first).await.expect("a response").is_empty_status(200));
    assert!(matches!(h.next().await, BridgeMessage::Hook { .. }));

    // Closing one lets the fourth in.
    drop(second);
    assert!(read_one(&mut fourth).await.expect("served once a slot is free").is_empty_status(200));
    assert!(matches!(h.next().await, BridgeMessage::Hook { .. }));
}

#[tokio::test(flavor = "multi_thread")]
async fn shutdown_does_not_wait_for_idle_connections() {
    let mut h = Harness::with_config(BridgeConfig { shutdown_grace: Duration::from_secs(20), ..patient() }).await;
    let mut idle = h.idle_connection().await;
    let mut fresh = TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
    // Make sure the fresh connection was accepted: a served request on another one
    // after it proves the accept loop got past it.
    let _later = h.idle_connection().await;
    let port = h.port;
    let started = Instant::now();
    h.bridge.shutdown().await;
    assert!(started.elapsed() < Duration::from_secs(5), "shutdown waited {:?} for idle connections", started.elapsed());
    assert_eq!(read_until_closed(&mut idle, WAIT).await, Some(Vec::new()));
    assert_eq!(read_until_closed(&mut fresh, WAIT).await, Some(Vec::new()));
    assert!(port_closes(port).await);
}

/// What is in flight when `shutdown` is called: an idle keep-alive connection, a head
/// that is still arriving, a body that is still arriving, and a held decision.
struct InFlight {
    idle: TcpStream,
    head: TcpStream,
    head_rest: Vec<u8>,
    body: TcpStream,
    body_rest: Vec<u8>,
    decision: tokio::task::JoinHandle<Vec<u8>>,
}

async fn in_flight(h: &mut Harness) -> InFlight {
    let idle = h.idle_connection().await;
    let req = h.hook_request("/hooks/Stop", &stop());
    let mut head = TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
    head.write_all(&req[..20]).await.expect("written");
    let head_rest = req[20..].to_vec();
    let (body, body_rest) = h.partial("/hooks/Stop", &stop()).await;
    let mut decision = TcpStream::connect(("127.0.0.1", h.port)).await.expect("connects");
    let pr = hook_body("PermissionRequest", json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } }));
    decision.write_all(&h.hook_request("/hooks/PermissionRequest", &pr)).await.expect("written");
    assert!(matches!(h.next().await, BridgeMessage::Decision { .. }));
    let decision = tokio::spawn(async move { read_until_closed(&mut decision, WAIT).await.expect("closed") });
    InFlight { idle, head, head_rest, body, body_rest, decision }
}

/// Writes the rest of a request and returns everything that comes back until the close.
async fn finish(stream: &mut TcpStream, rest: &[u8]) -> Vec<u8> {
    // The write may fail: the connection is gone.
    let _ = stream.write_all(rest).await;
    read_until_closed(stream, WAIT).await.expect("closed")
}

/// After the bridge is gone, finishing any request gets nothing back.
async fn nothing_is_answered(mut f: InFlight) {
    let idle_req = b"POST /hooks/Stop HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}";
    assert_eq!(finish(&mut f.idle, idle_req).await, Vec::<u8>::new(), "the idle connection answered");
    assert_eq!(finish(&mut f.head, &f.head_rest).await, Vec::<u8>::new(), "the arriving head was answered");
    // The body read may have been ended with a 404 during shutdown; never a 2xx.
    assert!(no_success(&finish(&mut f.body, &f.body_rest).await), "the arriving body was accepted");
    let decided = f.decision.await.expect("the reader ran");
    let text = String::from_utf8_lossy(&decided);
    assert!(decided.is_empty() || text.starts_with("HTTP/1.1 200"), "{text}");
    assert!(!text.contains("hookSpecificOutput"));
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_served_after_shutdown() {
    let mut h = Harness::with_config(BridgeConfig { shutdown_grace: SHORT, ..patient() }).await;
    let f = in_flight(&mut h).await;
    let Harness { bridge, mut rx, port, session, .. } = h;
    let started = Instant::now();
    bridge.shutdown().await;
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(port_closes(port).await);
    nothing_is_answered(f).await;
    let mut closed = 0;
    while let Ok(Some(m)) = tokio::time::timeout(WAIT, rx.recv()).await {
        match m {
            BridgeMessage::DecisionClosed { session: s, .. } if s == session => closed += 1,
            BridgeMessage::Rejected { reason, .. } if reason == "revoked" => {}
            other => panic!("unexpected message after shutdown: {other:?}"),
        }
    }
    assert_eq!(closed, 1, "exactly one DecisionClosed for the held decision");
}

#[tokio::test(flavor = "multi_thread")]
async fn dropping_the_bridge_closes_every_connection_at_once() {
    let mut h = Harness::with_config(patient()).await;
    let f = in_flight(&mut h).await;
    let Harness { bridge, mut rx, port, session, .. } = h;
    drop(bridge);
    assert!(port_closes(port).await);
    nothing_is_answered(f).await;
    // Every handler is gone: the stream ends after one DecisionClosed.
    let mut closed = 0;
    loop {
        match tokio::time::timeout(WAIT, rx.recv()).await.expect("the stream ends") {
            None => break,
            Some(BridgeMessage::DecisionClosed { session: s, .. }) if s == session => closed += 1,
            Some(BridgeMessage::Rejected { reason, .. }) if reason == "revoked" => {}
            Some(other) => panic!("unexpected message after drop: {other:?}"),
        }
    }
    assert_eq!(closed, 1, "exactly one DecisionClosed for the held decision");
}
