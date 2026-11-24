//! The app-wide bridge and its dispatcher (brief §9.3, hard constraint 11).
//!
//! One [`monolith_bridge::Bridge`] serves every session. The hub owns its message
//! receiver and routes each message to the session its token names. Sessions come and
//! go: [`BridgeHub::subscribe`] adds the route before the tokens exist (so nothing can
//! arrive unrouted), [`BridgeHub::unsubscribe`] revokes the tokens before the route goes.
//! Messages for sessions without a route are dropped (counted in the log, never their
//! content). Rejected requests carry no session and go to the fault channel.
//!
//! Each route is a [`SessionQueue`]: bounded for observations ([`ROUTE_OBSERVATIONS`]
//! queued at most; more are dropped and counted, and the session reports the count as a
//! `bridgeDropped` warning), unbounded for decisions and their closes, which are never
//! dropped (the bridge caps open decisions itself). One queue keeps the bridge's order.
//!
//! Nothing that arrives here writes to a PTY, answers a decision or changes settings: the
//! messages are observations handed to the session runtime.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard};

use monolith_bridge::{Bridge, BridgeConfig, BridgeError, BridgeMessage, DecisionResponse, SessionCredentials};
use monolith_core::{RequestId, SessionId};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

use crate::plugin::DECISION_EVENTS;

/// Observation messages one session's route holds before it drops new ones.
pub const ROUTE_OBSERVATIONS: usize = 4096;

/// One session's route: the bridge's messages in order, observations bounded.
#[derive(Debug)]
pub struct SessionQueue {
    inner: Mutex<QueueInner>,
    notify: tokio::sync::Notify,
    capacity: usize,
}

#[derive(Debug, Default)]
struct QueueInner {
    items: VecDeque<BridgeMessage>,
    observations: usize,
    dropped: u64,
    closed: bool,
}

fn is_decision(msg: &BridgeMessage) -> bool {
    matches!(msg, BridgeMessage::Decision { .. } | BridgeMessage::DecisionClosed { .. })
}

impl SessionQueue {
    pub fn new(capacity: usize) -> SessionQueue {
        SessionQueue { inner: Mutex::new(QueueInner::default()), notify: tokio::sync::Notify::new(), capacity }
    }

    fn lock(&self) -> MutexGuard<'_, QueueInner> {
        self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Queues `msg`; an observation beyond the capacity is dropped and counted. Returns
    /// false once the queue is closed.
    pub fn push(&self, msg: BridgeMessage) -> bool {
        let mut q = self.lock();
        if q.closed {
            return false;
        }
        if is_decision(&msg) {
            q.items.push_back(msg);
        } else if q.observations >= self.capacity {
            q.dropped += 1;
            return true;
        } else {
            q.observations += 1;
            q.items.push_back(msg);
        }
        drop(q);
        self.notify.notify_one();
        true
    }

    /// The next message, if one is queued.
    pub fn try_recv(&self) -> Option<BridgeMessage> {
        let mut q = self.lock();
        let msg = q.items.pop_front()?;
        if !is_decision(&msg) {
            q.observations -= 1;
        }
        Some(msg)
    }

    /// Waits for the next message; `None` once the queue is closed and empty.
    pub async fn recv(&self) -> Option<BridgeMessage> {
        loop {
            if let Some(msg) = self.try_recv() {
                return Some(msg);
            }
            if self.lock().closed {
                return None;
            }
            self.notify.notified().await;
        }
    }

    /// Observations dropped since the last call.
    pub fn take_dropped(&self) -> u64 {
        std::mem::take(&mut self.lock().dropped)
    }

    pub fn close(&self) {
        self.lock().closed = true;
        self.notify.notify_one();
    }
}

/// A request the bridge refused, or messages it dropped under load (reason codes and
/// counts only; brief §9.3 "log 401/404/413 as bridge faults").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BridgeFault {
    /// A rejection reason code, or `dropped:<n>`.
    pub reason: String,
    /// The session a rejected request's token named, if any.
    pub session: Option<SessionId>,
}

type Routes = Arc<Mutex<HashMap<SessionId, Arc<SessionQueue>>>>;

fn route_map(r: &Routes) -> MutexGuard<'_, HashMap<SessionId, Arc<SessionQueue>>> {
    r.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub struct BridgeHub {
    bridge: Bridge,
    routes: Routes,
    faults: Mutex<Option<UnboundedReceiver<BridgeFault>>>,
    task: tokio::task::JoinHandle<()>,
}

impl std::fmt::Debug for BridgeHub {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BridgeHub").field("port", &self.bridge.port()).finish()
    }
}

/// The bridge configuration the runtime uses: the defaults, with every decision event the
/// generated plugin registers held (PermissionRequest and Elicitation).
pub fn bridge_config() -> BridgeConfig {
    BridgeConfig {
        decision_events: DECISION_EVENTS.iter().map(|e| (*e).to_string()).collect(),
        ..BridgeConfig::default()
    }
}

/// The session a message is attributed to (by its token); `None` for rejections and
/// drop counts, which go to the fault channel.
fn session_of(msg: &BridgeMessage) -> Option<&SessionId> {
    match msg {
        BridgeMessage::Hook { session, .. }
        | BridgeMessage::Decision { session, .. }
        | BridgeMessage::DecisionClosed { session, .. }
        | BridgeMessage::Relay { session, .. }
        | BridgeMessage::ModBatch { session, .. }
        | BridgeMessage::Otlp { session, .. } => Some(session),
        BridgeMessage::Rejected { .. } | BridgeMessage::Dropped { .. } => None,
    }
}

impl BridgeHub {
    /// Binds the loopback bridge and starts the dispatcher (call inside a tokio runtime).
    pub async fn start(config: BridgeConfig) -> Result<Arc<BridgeHub>, BridgeError> {
        let (bridge, mut rx) = Bridge::start(config).await?;
        let routes: Routes = Arc::default();
        let (fault_tx, fault_rx) = unbounded_channel();
        let task_routes = Arc::clone(&routes);
        let task = tokio::spawn(async move {
            let mut dropped: u64 = 0;
            while let Some(msg) = rx.recv().await {
                let Some(session) = session_of(&msg).cloned() else {
                    match msg {
                        BridgeMessage::Rejected { reason, session } => {
                            tracing::warn!(%reason, session = ?session, "bridge rejected a request");
                            let _ = fault_tx.send(BridgeFault { reason, session });
                        }
                        BridgeMessage::Dropped { count } => {
                            tracing::warn!(count, "bridge dropped observation messages under load");
                            let _ = fault_tx.send(BridgeFault { reason: format!("dropped:{count}"), session: None });
                        }
                        _ => {}
                    }
                    continue;
                };
                let target = route_map(&task_routes).get(&session).cloned();
                match target {
                    Some(t) if t.push(msg) => {}
                    _ => {
                        dropped += 1;
                        tracing::debug!(%session, dropped, "bridge message for a session without a route dropped");
                    }
                }
            }
        });
        tracing::info!(port = bridge.port(), "bridge started");
        Ok(Arc::new(BridgeHub { bridge, routes, faults: Mutex::new(Some(fault_rx)), task }))
    }

    pub fn port(&self) -> u16 {
        self.bridge.port()
    }

    /// Adds the route, then registers the session: fresh tokens (the previous ones of the
    /// same id are revoked) and the queue of its messages.
    pub fn subscribe(&self, session: &SessionId) -> Result<(SessionCredentials, Arc<SessionQueue>), BridgeError> {
        let queue = Arc::new(SessionQueue::new(ROUTE_OBSERVATIONS));
        route_map(&self.routes).insert(session.clone(), Arc::clone(&queue));
        match self.bridge.register_session(session) {
            Ok(creds) => Ok((creds, queue)),
            Err(e) => {
                route_map(&self.routes).remove(session);
                Err(e)
            }
        }
    }

    /// Revokes the session's tokens (open decisions are handed back by the bridge), then
    /// removes the route and closes its queue (what is queued can still be read).
    pub fn unsubscribe(&self, session: &SessionId) {
        self.bridge.unregister_session(session);
        if let Some(q) = route_map(&self.routes).remove(session) {
            q.close();
        }
    }

    /// Whether a route exists (diagnostics and tests).
    pub fn has_session(&self, session: &SessionId) -> bool {
        route_map(&self.routes).contains_key(session)
    }

    /// The hook response to an open decision; only ever called from a user's answer.
    pub fn answer(&self, request: &RequestId, response: DecisionResponse) -> Result<(), BridgeError> {
        self.bridge.answer(request, response)
    }

    /// Rejected requests, for the app's warnings (taken once).
    pub fn take_faults(&self) -> Option<UnboundedReceiver<BridgeFault>> {
        self.faults.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take()
    }

    pub fn rejected_total(&self) -> u64 {
        self.bridge.rejected_total()
    }
}

impl Drop for BridgeHub {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::{Read, Write};

    use super::*;

    fn post(port: u16, path: &str, token: Option<&str>, body: &str) -> u16 {
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        let auth = token.map(|t| format!("Authorization: Bearer {t}\r\n")).unwrap_or_default();
        // One write: `write!` sends each formatted piece separately, and under load the body
        // could arrive after the server answered an unauthenticated head with 404 and closed,
        // which resets the connection and loses that answer (Windows discards it on reset).
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        s.write_all(request.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
    }

    fn hook(n: usize) -> BridgeMessage {
        BridgeMessage::Hook { session: SessionId::new("s"), event: format!("e{n}"), body: serde_json::json!({}) }
    }

    /// Review finding 10: a route holds a bounded number of observations, counts what it
    /// drops, never drops a decision and keeps the order.
    #[tokio::test]
    async fn session_queues_are_bounded_but_never_drop_decisions() {
        let q = SessionQueue::new(3);
        for n in 0..5 {
            assert!(q.push(hook(n)));
        }
        let decision = BridgeMessage::Decision {
            session: SessionId::new("s"),
            request: RequestId::new("r"),
            event: "PermissionRequest".into(),
            body: serde_json::json!({}),
        };
        assert!(q.push(decision));
        assert!(q.push(BridgeMessage::DecisionClosed { session: SessionId::new("s"), request: RequestId::new("r") }));
        assert_eq!(q.take_dropped(), 2);
        assert_eq!(q.take_dropped(), 0);
        let mut seen = Vec::new();
        while let Some(m) = q.try_recv() {
            seen.push(match m {
                BridgeMessage::Hook { event, .. } => event,
                BridgeMessage::Decision { .. } => "decision".into(),
                BridgeMessage::DecisionClosed { .. } => "closed".into(),
                _ => "other".into(),
            });
        }
        assert_eq!(seen, ["e0", "e1", "e2", "decision", "closed"]);
        // Room again after reading.
        assert!(q.push(hook(9)));
        assert_eq!(q.recv().await.map(|m| matches!(m, BridgeMessage::Hook { .. })), Some(true));
        q.close();
        assert!(!q.push(hook(10)));
        assert!(q.recv().await.is_none());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn routes_by_token_and_drops_after_unsubscribe() {
        let hub = BridgeHub::start(bridge_config()).await.unwrap();
        let port = hub.port();
        let a = SessionId::new("s-a");
        let b = SessionId::new("s-b");
        let (ca, ra) = hub.subscribe(&a).unwrap();
        let (_cb, rb) = hub.subscribe(&b).unwrap();
        assert!(hub.has_session(&a));
        let token = ca.hook_token.expose().to_string();
        let code =
            tokio::task::spawn_blocking(move || post(port, "/hooks/Stop", Some(&token), "{\"x\":1}")).await.unwrap();
        assert_eq!(code, 200);
        let msg = tokio::time::timeout(std::time::Duration::from_secs(5), ra.recv()).await.unwrap().unwrap();
        assert!(matches!(msg, BridgeMessage::Hook { ref event, .. } if event == "Stop"));
        assert!(rb.try_recv().is_none());

        // A missing token is refused and reported as a fault (never routed).
        let mut faults = hub.take_faults().unwrap();
        assert!(hub.take_faults().is_none());
        let code = tokio::task::spawn_blocking(move || post(port, "/hooks/Stop", None, "{}")).await.unwrap();
        assert_eq!(code, 404);
        let fault = tokio::time::timeout(std::time::Duration::from_secs(5), faults.recv()).await.unwrap().unwrap();
        assert_eq!(fault.reason, "no-auth");

        // After unsubscribe the old token is revoked.
        hub.unsubscribe(&a);
        assert!(!hub.has_session(&a));
        let token = ca.hook_token.expose().to_string();
        let code = tokio::task::spawn_blocking(move || post(port, "/hooks/Stop", Some(&token), "{}")).await.unwrap();
        assert_eq!(code, 404);
        assert!(bridge_config().is_decision_event("Elicitation"));
    }
}
