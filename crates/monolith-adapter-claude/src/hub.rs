//! The app-wide bridge and its dispatcher (brief §9.3, hard constraint 11).
//!
//! One [`monolith_bridge::Bridge`] serves every session. The hub owns its message
//! receiver and routes each message to the session its token names. Sessions come and
//! go: [`BridgeHub::subscribe`] adds the route before the tokens exist (so nothing can
//! arrive unrouted), [`BridgeHub::unsubscribe`] revokes the tokens before the route goes.
//! Messages for sessions without a route are dropped (counted in the log, never their
//! content). Rejected requests carry no session and go to the fault channel.
//!
//! Each route is one channel, in the bridge's order. Nothing in it is dropped: the bridge caps
//! the open decisions of a session itself.
//!
//! Nothing that arrives here prompts, answers a decision or changes settings: the messages
//! are handed to the session runtime, which shows a card.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use monolith_bridge::{Bridge, BridgeConfig, BridgeError, BridgeMessage, DecisionResponse, SessionCredentials};
use monolith_core::{RequestId, SessionId};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

use crate::plugin::HOOK_EVENTS;

/// The messages of one session; it ends when the session is unsubscribed (what is queued can
/// still be read).
pub type SessionMessages = UnboundedReceiver<BridgeMessage>;

/// A request the bridge refused (a reason code only; brief §9.3 "log 401/404/413 as bridge
/// faults").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BridgeFault {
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

/// The bridge configuration the runtime uses: the defaults, with a route for the events the
/// generated plugin registers ([`HOOK_EVENTS`]), held open for the user's decision.
pub fn bridge_config() -> BridgeConfig {
    BridgeConfig { decision_events: HOOK_EVENTS.iter().map(|e| (*e).to_string()).collect(), ..BridgeConfig::default() }
}

impl BridgeHub {
    /// Binds the loopback bridge and starts the dispatcher (call inside a tokio runtime).
    pub async fn start(config: BridgeConfig) -> Result<Arc<BridgeHub>, BridgeError> {
        let (bridge, mut rx) = Bridge::start(config).await?;
        let routes: Routes = Arc::default();
        let (fault_tx, fault_rx) = unbounded_channel();
        let task_routes = Arc::clone(&routes);
        let task = tokio::spawn(async move {
            let mut unrouted: u64 = 0;
            while let Some(msg) = rx.recv().await {
                let session = match &msg {
                    BridgeMessage::Decision { session, .. } | BridgeMessage::DecisionClosed { session, .. } => session,
                    BridgeMessage::Rejected { reason, session } => {
                        tracing::warn!(%reason, session = ?session, "bridge rejected a request");
                        let _ = fault_tx.send(BridgeFault { reason: reason.clone(), session: session.clone() });
                        continue;
                    }
                };
                let session = session.clone();
                let route = route_map(&task_routes).get(&session).cloned();
                if route.is_none_or(|r| r.send(msg).is_err()) {
                    unrouted += 1;
                    tracing::debug!(%session, unrouted, "bridge message for a session without a route dropped");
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
    /// same id are revoked) and its messages.
    pub fn subscribe(&self, session: &SessionId) -> Result<(SessionCredentials, SessionMessages), BridgeError> {
        let (route, messages) = unbounded_channel();
        route_map(&self.routes).insert(session.clone(), route);
        match self.bridge.register_session(session) {
            Ok(creds) => Ok((creds, messages)),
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

    /// Posts in the background: a decision hook is held until it is answered.
    fn post_async(port: u16, path: &'static str, token: Option<&str>) -> tokio::task::JoinHandle<u16> {
        let token = token.map(str::to_string);
        tokio::task::spawn_blocking(move || post(port, path, token.as_deref(), "{\"x\":1}"))
    }

    async fn next(messages: &mut SessionMessages) -> BridgeMessage {
        tokio::time::timeout(std::time::Duration::from_secs(5), messages.recv()).await.unwrap().unwrap()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn routes_by_token_and_drops_after_unsubscribe() {
        assert_eq!(bridge_config().decision_events, ["Elicitation"], "no other hook has a route");
        let hub = BridgeHub::start(bridge_config()).await.unwrap();
        let port = hub.port();
        let a = SessionId::new("s-a");
        let b = SessionId::new("s-b");
        let (ca, mut ra) = hub.subscribe(&a).unwrap();
        let (_cb, mut rb) = hub.subscribe(&b).unwrap();
        assert!(hub.has_session(&a));
        let token = ca.hook_token.expose().to_string();
        let first = post_async(port, "/hooks/Elicitation", Some(&token));
        let BridgeMessage::Decision { session, request, event, .. } = next(&mut ra).await else {
            panic!("expected a decision")
        };
        assert_eq!((session, event.as_str()), (a.clone(), "Elicitation"));
        assert!(rb.try_recv().is_err(), "another session's message");
        hub.answer(&request, DecisionResponse::HandBack).unwrap();
        assert_eq!(first.await.unwrap(), 200);

        // A missing token and an event no plugin registers are refused and reported as faults
        // (never routed).
        let mut faults = hub.take_faults().unwrap();
        assert!(hub.take_faults().is_none());
        for (path, token, reason) in [
            ("/hooks/Elicitation", None, "no-auth"),
            ("/hooks/PreToolUse", Some(token.as_str()), "path"),
            ("/hooks/PermissionRequest", Some(token.as_str()), "path"),
        ] {
            assert_eq!(post_async(port, path, token).await.unwrap(), 404, "{path}");
            let fault = tokio::time::timeout(std::time::Duration::from_secs(5), faults.recv()).await.unwrap().unwrap();
            assert_eq!(fault, BridgeFault { reason: reason.into(), session: None });
        }
        assert!(ra.try_recv().is_err());

        // After unsubscribe the open decision is handed back and the old token is revoked; what
        // was queued can still be read.
        let second = post_async(port, "/hooks/Elicitation", Some(&token));
        while ra.is_empty() {
            tokio::task::yield_now().await;
        }
        hub.unsubscribe(&a);
        assert!(!hub.has_session(&a));
        assert_eq!(second.await.unwrap(), 200);
        assert!(matches!(next(&mut ra).await, BridgeMessage::Decision { .. }));
        assert_eq!(post_async(port, "/hooks/Elicitation", Some(&token)).await.unwrap(), 404);
        // Its close may have come before the route went; then the messages end.
        while let Some(m) = ra.recv().await {
            assert!(matches!(m, BridgeMessage::DecisionClosed { .. }), "{m:?}");
        }
    }
}
