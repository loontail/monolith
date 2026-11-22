//! The app-wide bridge and its dispatcher (brief §9.3, hard constraint 11).
//!
//! One [`dardanus_bridge::Bridge`] serves every session. The hub owns its message
//! receiver and routes each message to the session its token names. Sessions come and
//! go: [`BridgeHub::subscribe`] adds the route before the tokens exist (so nothing can
//! arrive unrouted), [`BridgeHub::unsubscribe`] revokes the tokens before the route goes.
//! Messages for sessions without a route are dropped (counted in the log, never their
//! content). Rejected requests carry no session and go to the fault channel.
//!
//! Nothing that arrives here writes to a PTY, answers a decision or changes settings: the
//! messages are observations handed to the session runtime.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use dardanus_bridge::{Bridge, BridgeConfig, BridgeError, BridgeMessage, DecisionResponse, SessionCredentials};
use dardanus_core::{RequestId, SessionId};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

use crate::plugin::DECISION_EVENTS;

/// A request the bridge refused, or messages it dropped under load (reason codes and
/// counts only; brief §9.3 "log 401/404/413 as bridge faults").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BridgeFault {
    /// A rejection reason code, or `dropped:<n>`.
    pub reason: String,
    /// The session a rejected request's token named, if any.
    pub session: Option<SessionId>,
}

type Routes = Arc<Mutex<HashMap<SessionId, UnboundedSender<BridgeMessage>>>>;

fn route_map(r: &Routes) -> MutexGuard<'_, HashMap<SessionId, UnboundedSender<BridgeMessage>>> {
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
                    Some(t) if t.send(msg).is_ok() => {}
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
    /// same id are revoked) and the receiver of its messages.
    pub fn subscribe(
        &self,
        session: &SessionId,
    ) -> Result<(SessionCredentials, UnboundedReceiver<BridgeMessage>), BridgeError> {
        let (tx, rx) = unbounded_channel();
        route_map(&self.routes).insert(session.clone(), tx);
        match self.bridge.register_session(session) {
            Ok(creds) => Ok((creds, rx)),
            Err(e) => {
                route_map(&self.routes).remove(session);
                Err(e)
            }
        }
    }

    /// Revokes the session's tokens (open decisions are handed back by the bridge), then
    /// removes the route.
    pub fn unsubscribe(&self, session: &SessionId) {
        self.bridge.unregister_session(session);
        route_map(&self.routes).remove(session);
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
        write!(
            s,
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn routes_by_token_and_drops_after_unsubscribe() {
        let hub = BridgeHub::start(bridge_config()).await.unwrap();
        let port = hub.port();
        let a = SessionId::new("s-a");
        let b = SessionId::new("s-b");
        let (ca, mut ra) = hub.subscribe(&a).unwrap();
        let (_cb, mut rb) = hub.subscribe(&b).unwrap();
        assert!(hub.has_session(&a));
        let token = ca.hook_token.expose().to_string();
        let code =
            tokio::task::spawn_blocking(move || post(port, "/hooks/Stop", Some(&token), "{\"x\":1}")).await.unwrap();
        assert_eq!(code, 200);
        let msg = tokio::time::timeout(std::time::Duration::from_secs(5), ra.recv()).await.unwrap().unwrap();
        assert!(matches!(msg, BridgeMessage::Hook { ref event, .. } if event == "Stop"));
        assert!(rb.try_recv().is_err());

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
