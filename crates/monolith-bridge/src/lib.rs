//! monolith-bridge: Monolith's loopback endpoints for the vendor CLI (brief 9.3, A.1-A.6).
//!
//! CONTRACT (owned by the lead; implemented in Phase 2 from spikes/bridge-probe):
//! - One HTTP/1.1 server per app on 127.0.0.1:0. Routes: POST /hooks/{event}, POST
//!   /relay/{kind} (exec-form SessionStart hook and statusline from monolith-relay), POST
//!   /mod/batch, POST /v1/metrics and /v1/logs (OTLP http/protobuf).
//! - Every request: exact Host `127.0.0.1:<port>` or `localhost:<port>`; any Origin header
//!   is rejected; bearer token compared in constant time; exact Content-Type; body-size
//!   caps; anything unauthenticated gets 404; no GET data routes; no CORS.
//! - Tokens: 256-bit from the OS CSPRNG, one hook token and one OTLP token per session,
//!   regenerated each launch, rejected after `unregister_session`. They exist only in
//!   memory and in the child environment; `SecretToken` never prints its value.
//! - Same-user rule (hard constraint 11): everything arriving here is observation. The
//!   only thing that leaves is the HTTP response to an open decision hook
//!   (`PermissionRequest`, `Elicitation`), produced by `answer` after a user click; the
//!   default answer on timeout or shutdown is an empty 2xx (hand back to the terminal).
//! - The OTLP receiver keeps an allowlist of attributes and never stores identity values.
//! - Messages reach the app through a bounded queue ([`BridgeReceiver`]); observations are
//!   dropped (and reported as `Dropped`) when the app falls behind, decisions never are.
//!
//! IMPLEMENTATION NOTES
//! - Connections (`listener.rs`): at most `max_connections` at once (the next ones wait in
//!   the OS backlog until one closes); request heads must arrive within
//!   `header_read_timeout`, which is also how long an idle keep-alive connection stays
//!   open; heads are capped at 16 KiB and 32 header fields (hyper answers 431 or closes).
//!   `shutdown` stops accepting at once, lets requests that are already being handled
//!   finish within `shutdown_grace` (open decisions are handed back first) and then
//!   closes every connection; idle connections close at once. Dropping the `Bridge`
//!   closes the listener and every connection at once, without answers.
//! - The request checks and their order are documented in `server.rs`. Rejections before
//!   authentication are 404; after it 415 (Content-Type, Content-Encoding other than
//!   identity), 413 (declared or streamed body over the cap), 400 (not JSON, not the
//!   expected protobuf message), 408 (body slower than `body_timeout`), 503 (more than
//!   `max_session_bodies` bodies of one session in flight for longer than
//!   `body_timeout`). Each rejection is reported as `BridgeMessage::Rejected` with a
//!   stable reason code and, after authentication, the session; at most 20 per second
//!   for unauthenticated requests together and 20 per second per session after it. The
//!   first one after a suppressed burst is preceded by `Rejected { reason:
//!   "suppressed:<n>" }` for the same bucket. Reason codes: query, absolute-target,
//!   method, host, origin, upgrade, path, no-auth, multiple-auth, not-bearer,
//!   empty-bearer, wrong-token, revoked, content-type, content-encoding, too-large,
//!   body-read, body-timeout, busy, bad-json, bad-protobuf, too-many-decisions.
//! - Body caps: `/hooks` and `/relay` take `max_hook_body` (32 MiB: decision and tool
//!   hooks carry whole tool inputs and a 413 silently loses the event; the relay's stdin
//!   cap is the same), `/mod/batch` `max_mod_body` (4 MiB, the mod's own `$.http.fetch`
//!   limit), OTLP `max_otlp_body` (2 MiB). Real export sizes are unverified until spike
//!   S2: the CLI exports logs every 2 s and metrics every 10 s (A.6) and the OTel JS SDK
//!   batches at most 512 log records, so 2 MiB leaves room; a batch over it is refused
//!   with 413 and lost, so raise the cap if S2 shows larger ones.
//! - Attribution is by token only: the hook token authorizes /hooks, /relay and /mod, the
//!   OTLP token only /v1/*. A request whose session is unregistered (or registered again)
//!   before its message is queued gets 404 and only `Rejected { reason: "revoked" }`: the
//!   registration is checked again under the session table's lock when the message is
//!   queued, so no message of an old registration follows `unregister_session` or a new
//!   `register_session`.
//! - Decision hooks (`BridgeConfig::decision_events`, default `PermissionRequest` and
//!   `Elicitation`) are held: `Decision` is emitted with a fresh `RequestId`;
//!   `answer(Body)` returns that JSON with `Content-Type: application/json` after checking
//!   that it is an object whose `hookSpecificOutput.hookEventName` names the held event
//!   (else `InvalidAnswer`, and the request stays held); `answer(HandBack)` an empty 200.
//!   The timeout, `unregister_session`, `register_session` again, `shutdown`, dropping
//!   the `Bridge` and the client disconnecting end it with an empty 200 (when the client
//!   is still there) and exactly one `DecisionClosed`; a decision the app answered never
//!   gets one. At most `max_session_decisions` are held per session; one more is answered
//!   with an empty 200 at once and reported as `Rejected { reason: "too-many-decisions" }`.
//!   If the message receiver is gone, decisions are handed back at once. Every other hook
//!   gets an empty 200 at once and `Hook`.
//! - OTLP: `Otlp { signal: "metrics" | "logs", digest }`; the digest format, its item cap
//!   and the allowlist are documented in `otlp.rs`. The reply is 200 with an empty export
//!   response and `Content-Type: application/x-protobuf`.
//! - Nothing here logs a body, a header value or a token; tracing events carry counts,
//!   session ids and reason codes only. hyper's own (unstable) tracing is refused at
//!   compile time, and tests/bridge/logging.rs fails on any event from another crate.

#![forbid(unsafe_code)]

// hyper logs request heads when built with its unstable `tracing` feature, which needs
// this cfg (brief 9.5: never log header values).
#[cfg(hyper_unstable_tracing)]
compile_error!("monolith-bridge must not be built with hyper_unstable_tracing: hyper would log request heads");

mod limiter;
mod listener;
mod otlp;
mod queue;
mod server;
mod token;

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use monolith_core::{RequestId, SessionId};

pub use otlp::{OTLP_MAX_ITEMS, PRESENT};
pub use queue::BridgeReceiver;

/// Environment variable that carries the session's hook token into the child (brief 9.3).
pub const ENV_BRIDGE_TOKEN: &str = "MONOLITH_BRIDGE_TOKEN";
/// Environment variable that carries the bridge port into the child (not secret). The
/// relay takes its port from its command line and refuses a different value here.
pub const ENV_BRIDGE_PORT: &str = "MONOLITH_BRIDGE_PORT";

/// Extra time `shutdown` allows the server task beyond `shutdown_grace` before it aborts
/// it outright.
const SHUTDOWN_SLACK: Duration = Duration::from_secs(1);

#[derive(Debug, thiserror::Error)]
pub enum BridgeError {
    #[error("bind failed: {0}")]
    Bind(String),
    #[error("no open request {0}")]
    NoSuchRequest(String),
    /// The answer does not fit the held request, which stays open.
    #[error("invalid answer for request {request}: {reason}")]
    InvalidAnswer { request: String, reason: &'static str },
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

    /// For the spawn environment only (MONOLITH_BRIDGE_TOKEN, OTEL_EXPORTER_OTLP_HEADERS).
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
    /// Body cap of `/hooks/{event}` and `/relay/{kind}`; monolith-relay's stdin cap is the
    /// same value.
    pub max_hook_body: usize,
    /// Body cap of `/mod/batch` (the mod's `$.http.fetch` limit, brief A.4).
    pub max_mod_body: usize,
    /// Body cap of `/v1/metrics` and `/v1/logs` (2 MiB; unverified against real exports
    /// until spike S2, see the crate notes).
    pub max_otlp_body: usize,
    /// How long a decision hook is held open before the empty hand-back answer; it must
    /// stay below the generated hooks' per-handler timeout (600 s, the CLI's default).
    pub decision_timeout: Duration,
    /// Hook event names that are held open for `answer` (exact, case-sensitive match).
    /// Every other `/hooks/{event}` is answered at once.
    pub decision_events: Vec<String>,
    /// Decisions held at once per session; one more is handed back at once.
    pub max_session_decisions: usize,
    /// Authenticated request bodies read (and parsed) at once per session; more wait for
    /// a slot until `body_timeout`, then get 503.
    pub max_session_bodies: usize,
    /// Open connections at once; more wait in the OS backlog.
    pub max_connections: usize,
    /// Time for a request head to arrive, counted from the connection's start or from the
    /// end of the previous response (so it is also the keep-alive idle timeout).
    pub header_read_timeout: Duration,
    /// Time for an authenticated body to arrive once its head is in, waiting for a body
    /// slot included.
    pub body_timeout: Duration,
    /// How long `shutdown` lets requests already being handled finish.
    pub shutdown_grace: Duration,
    /// Observation messages queued for the receiver at most.
    pub message_capacity: usize,
    /// Total request bytes (plus 512 per message) of the queued observation messages at
    /// most.
    pub message_bytes: usize,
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
            max_hook_body: 32 << 20,
            max_mod_body: 4 << 20,
            max_otlp_body: 2 << 20,
            decision_timeout: Duration::from_secs(590),
            decision_events: vec!["PermissionRequest".to_string(), "Elicitation".to_string()],
            max_session_decisions: 16,
            max_session_bodies: 8,
            max_connections: 256,
            header_read_timeout: Duration::from_secs(5),
            body_timeout: Duration::from_secs(30),
            shutdown_grace: Duration::from_secs(2),
            message_capacity: 1024,
            message_bytes: 128 << 20,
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
    /// A decision hook held open until `answer` or the timeout. Never dropped.
    Decision {
        session: SessionId,
        request: RequestId,
        event: String,
        body: serde_json::Value,
    },
    /// A decision hook ended without an answer from the app (timeout, disconnect,
    /// unregister, re-register, shutdown). Exactly one per such decision; never dropped.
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
    /// Rejected requests are counted, never logged with their bodies. `session` is the
    /// token's session for rejections after authentication, `None` before it.
    Rejected {
        reason: String,
        session: Option<SessionId>,
    },
    /// `count` observation messages were dropped at this point of the stream because the
    /// receiver fell behind (`message_capacity`, `message_bytes`).
    Dropped {
        count: u64,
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
    /// Binds 127.0.0.1:0 and starts serving. The receiver gets every message.
    pub async fn start(config: BridgeConfig) -> Result<(Bridge, BridgeReceiver)> {
        let listener = tokio::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .await
            .map_err(|e| BridgeError::Bind(e.to_string()))?;
        let port = listener.local_addr().map_err(|e| BridgeError::Bind(e.to_string()))?.port();
        let (queue, receiver) = queue::channel(config.message_capacity, config.message_bytes);
        let shared = Arc::new(server::Shared::new(port, config, queue));
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        let task = tokio::spawn(listener::serve(listener, shared.clone(), stopped));
        tracing::debug!(port, "bridge listening on 127.0.0.1");
        Ok((Bridge { shared, stop: Some(stop), task: Some(task) }, receiver))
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

    /// Answers an open decision. `NoSuchRequest` when it is not open (any more);
    /// `InvalidAnswer` when a `Body` is not an object whose
    /// `hookSpecificOutput.hookEventName` is the held event (the request stays open).
    pub fn answer(&self, request: &RequestId, response: DecisionResponse) -> Result<()> {
        self.shared.answer(request, response)
    }

    /// Every rejected request since start, including those whose `Rejected` message the
    /// rate limit suppressed.
    pub fn rejected_total(&self) -> u64 {
        self.shared.rejected_total()
    }

    /// Every observation message dropped since start because the receiver fell behind.
    pub fn dropped_total(&self) -> u64 {
        self.shared.dropped_total()
    }

    /// Revokes every session, hands back open decisions, closes the listener, lets
    /// requests in progress finish within `shutdown_grace` and closes every connection.
    /// When this returns, no connection of this bridge is served any more.
    pub async fn shutdown(mut self) {
        self.shared.close();
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(mut task) = self.task.take() {
            let limit = self.shared.config().shutdown_grace + SHUTDOWN_SLACK;
            if tokio::time::timeout(limit, &mut task).await.is_err() {
                tracing::warn!("bridge shutdown timed out; aborting the server task");
                task.abort();
                let _ = task.await;
            }
        }
    }
}

impl Drop for Bridge {
    /// Without `shutdown`: tokens are revoked, open decisions handed back, and the
    /// listener and every connection are closed at once (in-flight requests get no
    /// answer, which the CLI treats like an empty one).
    fn drop(&mut self) {
        self.shared.close();
        self.stop.take();
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}
