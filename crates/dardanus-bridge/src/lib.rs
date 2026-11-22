//! dardanus-bridge: Dardanus's loopback endpoints for the vendor CLI (brief 9.3, A.1-A.6).
//!
//! CONTRACT (owned by the lead; bodies implemented in Phase 2, porting
//! spikes/bridge-probe/src/server.rs and otlp.rs):
//! - One HTTP server per app on 127.0.0.1:0. Routes: POST /hooks/{event}, POST
//!   /relay/{kind} (exec-form SessionStart hook and statusline from dardanus-relay), POST
//!   /mod/batch, POST /v1/metrics and /v1/logs (OTLP http/protobuf).
//! - Every request: exact Host `127.0.0.1:<port>` or `localhost:<port>`; any Origin header
//!   is rejected; bearer token compared in constant time; exact Content-Type; body-size
//!   caps; anything unauthenticated gets 404; no GET data routes; no CORS.
//! - Tokens: 256-bit from the OS CSPRNG, one hook token and one OTLP token per session,
//!   regenerated each launch, rejected after `unregister_session`. They exist only in
//!   memory and in the child environment; `SecretToken` never prints its value.
//! - Same-user rule (hard constraint 11): everything arriving here is observation. The
//!   only thing that leaves is the HTTP response to an open PermissionRequest (or other
//!   decision hook), produced by `answer` after a user click; the default answer on
//!   timeout or shutdown is an empty 2xx (hand back to the terminal).
//! - The OTLP receiver keeps an allowlist of attributes and never stores identity values.
//!
//! IMPLEMENTATION NOTES
//! - The request checks and their order are documented in `server.rs`. Rejections before
//!   authentication are 404; after it 415 (Content-Type, Content-Encoding other than
//!   identity), 413 (declared or streamed body over the cap), 400 (not JSON, not the
//!   expected protobuf message), 408 (body slower than 30 s). Each rejection is reported as
//!   `BridgeMessage::Rejected` with a stable reason code, at most 20 per second; the first
//!   one after a suppressed burst is preceded by `Rejected { reason: "suppressed:<n>" }`.
//!   Reason codes: query, absolute-target, method, host, origin, upgrade, path, no-auth,
//!   multiple-auth, not-bearer, empty-bearer, wrong-token, revoked, content-type,
//!   content-encoding, too-large, body-read, body-timeout, bad-json, bad-protobuf.
//! - Attribution is by token only: the hook token authorizes /hooks, /relay and /mod, the
//!   OTLP token only /v1/*. A request whose session is unregistered (or registered again)
//!   while its body is still arriving gets 404 and no message.
//! - Decision hooks (`BridgeConfig::decision_events`, default `PermissionRequest`) are held:
//!   `Decision` is emitted with a fresh `RequestId`; `answer(Body)` returns that JSON with
//!   `Content-Type: application/json`, `answer(HandBack)` an empty 200. The timeout,
//!   `unregister_session`, `register_session` again, `shutdown`, dropping the `Bridge` and
//!   the client disconnecting end it with an empty 200 (when the client is still there)
//!   and `DecisionClosed`. If the message receiver is gone, decisions are handed back at
//!   once. Every other hook gets an empty 200 at once and `Hook`.
//! - OTLP: `Otlp { signal: "metrics" | "logs", digest }`; the digest format, its item cap
//!   and the allowlist are documented in `otlp.rs`. The reply is 200 with an empty export
//!   response and `Content-Type: application/x-protobuf`. The body cap is 2 MiB: real
//!   export sizes are unverified until spike S2 (the CLI exports logs every 2 s and
//!   metrics every 10 s, A.6; the SDK batches at most 512 log records), so a batch over
//!   it is refused with 413 and lost; raise `max_otlp_body` if S2 shows larger ones.
//! - Nothing here logs a body, a header value or a token; tracing events carry counts,
//!   session ids and reason codes only.

#![forbid(unsafe_code)]

mod limiter;
mod otlp;
mod server;
mod token;

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use dardanus_core::{RequestId, SessionId};

pub use otlp::{OTLP_MAX_ITEMS, PRESENT};

/// Environment variable that carries the session's hook token into the child (brief 9.3).
pub const ENV_BRIDGE_TOKEN: &str = "DARDANUS_BRIDGE_TOKEN";
/// Environment variable that carries the bridge port into the child (not secret).
pub const ENV_BRIDGE_PORT: &str = "DARDANUS_BRIDGE_PORT";

/// How long `shutdown` waits for in-flight requests before it aborts the server task.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(2);

#[derive(Debug, thiserror::Error)]
pub enum BridgeError {
    #[error("bind failed: {0}")]
    Bind(String),
    #[error("unknown session")]
    UnknownSession,
    #[error("no open request {0}")]
    NoSuchRequest(String),
    #[error("the bridge is shut down")]
    Closed,
    /// The OS random number generator failed while generating a token.
    #[error("the OS random number generator failed: {0}")]
    Random(String),
}

pub type Result<T> = std::result::Result<T, BridgeError>;

/// A per-session secret. Its value is only handed to the child environment builder.
pub struct SecretToken(String);

impl SecretToken {
    pub fn new(value: String) -> SecretToken {
        SecretToken(value)
    }

    /// For the spawn environment only (DARDANUS_BRIDGE_TOKEN, OTEL_EXPORTER_OTLP_HEADERS).
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for SecretToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretToken([redacted])")
    }
}

#[derive(Debug)]
pub struct SessionCredentials {
    pub hook_token: SecretToken,
    pub otlp_token: SecretToken,
}

#[derive(Clone, Debug)]
pub struct BridgeConfig {
    pub max_hook_body: usize,
    pub max_otlp_body: usize,
    /// How long a decision hook (PermissionRequest) is held open before the empty
    /// hand-back answer; the CLI's own default handler timeout is 600 s.
    pub decision_timeout: Duration,
    /// Hook event names that are held open for `answer` (exact, case-sensitive match).
    /// Every other `/hooks/{event}` is answered at once.
    pub decision_events: Vec<String>,
}

impl BridgeConfig {
    /// True when `/hooks/{event}` is held open for an answer.
    pub fn is_decision_event(&self, event: &str) -> bool {
        self.decision_events.iter().any(|e| e == event)
    }
}

impl Default for BridgeConfig {
    fn default() -> Self {
        BridgeConfig {
            max_hook_body: 4 << 20,
            max_otlp_body: 2 << 20,
            decision_timeout: Duration::from_secs(590),
            decision_events: vec!["PermissionRequest".to_string()],
        }
    }
}

/// What arrived, attributed to a session by its token (never by ids in the body).
#[derive(Clone, Debug, PartialEq)]
pub enum BridgeMessage {
    /// A hook event that needs no answer (answered 2xx with an empty body at once).
    Hook {
        session: SessionId,
        event: String,
        body: serde_json::Value,
    },
    /// A decision hook held open until `answer` or the timeout.
    Decision {
        session: SessionId,
        request: RequestId,
        event: String,
        body: serde_json::Value,
    },
    /// A decision hook ended without an answer (timeout, disconnect, shutdown).
    DecisionClosed {
        session: SessionId,
        request: RequestId,
    },
    Relay {
        session: SessionId,
        kind: String,
        body: serde_json::Value,
    },
    ModBatch {
        session: SessionId,
        body: serde_json::Value,
    },
    /// Allowlisted OTLP attributes and values (no identity values).
    Otlp {
        session: SessionId,
        signal: String,
        digest: serde_json::Value,
    },
    /// Rejected requests are counted, never logged with their bodies.
    Rejected {
        reason: String,
    },
}

/// The answer to an open decision hook; built only from a user click (brief 8.4, A.2).
#[derive(Clone, Debug, PartialEq)]
pub enum DecisionResponse {
    /// Empty 2xx: the terminal answers ("Answer in terminal").
    HandBack,
    /// A complete `hookSpecificOutput` JSON body produced by the adapter's mapper.
    Body(serde_json::Value),
}

pub struct Bridge {
    shared: Arc<server::Shared>,
    stop: Option<tokio::sync::oneshot::Sender<()>>,
    task: Option<tokio::task::JoinHandle<()>>,
}

impl Bridge {
    /// Binds 127.0.0.1:0 and starts serving; messages go to `tx`.
    pub async fn start(config: BridgeConfig, tx: tokio::sync::mpsc::UnboundedSender<BridgeMessage>) -> Result<Bridge> {
        let listener = tokio::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .await
            .map_err(|e| BridgeError::Bind(e.to_string()))?;
        let port = listener.local_addr().map_err(|e| BridgeError::Bind(e.to_string()))?.port();
        let shared = Arc::new(server::Shared::new(port, config, tx));
        let app = axum::Router::new().fallback(server::dispatch).with_state(shared.clone());
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        let task = tokio::spawn(async move {
            let served = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = stopped.await;
                })
                .await;
            if let Err(e) = served {
                tracing::warn!(error = %e, "bridge server stopped with an error");
            }
        });
        tracing::debug!(port, "bridge listening on 127.0.0.1");
        Ok(Bridge { shared, stop: Some(stop), task: Some(task) })
    }

    pub fn port(&self) -> u16 {
        self.shared.port
    }

    pub fn register_session(&self, session: &SessionId) -> Result<SessionCredentials> {
        self.shared.register(session)
    }

    /// Revokes the session's tokens and hands back its open decisions.
    pub fn unregister_session(&self, session: &SessionId) {
        self.shared.unregister(session);
    }

    pub fn answer(&self, request: &RequestId, response: DecisionResponse) -> Result<()> {
        self.shared.answer(request, response)
    }

    /// Every rejected request since start, including those whose `Rejected` message the
    /// rate limit suppressed.
    pub fn rejected_total(&self) -> u64 {
        self.shared.rejected_total()
    }

    pub async fn shutdown(mut self) {
        self.shared.close();
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(mut task) = self.task.take()
            && tokio::time::timeout(SHUTDOWN_GRACE, &mut task).await.is_err()
        {
            tracing::warn!("bridge shutdown timed out; aborting the server task");
            task.abort();
        }
    }
}

impl Drop for Bridge {
    /// Without `shutdown`: tokens are revoked, open decisions handed back and the server
    /// stops accepting; in-flight requests finish on their own.
    fn drop(&mut self) {
        self.shared.close();
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
    }
}
