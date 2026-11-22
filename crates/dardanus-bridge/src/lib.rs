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

use std::time::Duration;

use dardanus_core::{RequestId, SessionId};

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
}

impl Default for BridgeConfig {
    fn default() -> Self {
        BridgeConfig { max_hook_body: 4 << 20, max_otlp_body: 8 << 20, decision_timeout: Duration::from_secs(590) }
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
    _private: (),
}

impl Bridge {
    /// Binds 127.0.0.1:0 and starts serving; messages go to `tx`.
    pub async fn start(config: BridgeConfig, tx: tokio::sync::mpsc::UnboundedSender<BridgeMessage>) -> Result<Bridge> {
        let _ = (config, tx);
        Err(BridgeError::Bind("dardanus-bridge: implemented in Phase 2".into()))
    }

    pub fn port(&self) -> u16 {
        0
    }

    pub fn register_session(&self, session: &SessionId) -> Result<SessionCredentials> {
        let _ = session;
        Err(BridgeError::Closed)
    }

    /// Revokes the session's tokens and hands back its open decisions.
    pub fn unregister_session(&self, session: &SessionId) {
        let _ = session;
    }

    pub fn answer(&self, request: &RequestId, response: DecisionResponse) -> Result<()> {
        let _ = (request, response);
        Err(BridgeError::NoSuchRequest(request.to_string()))
    }

    pub async fn shutdown(self) {}
}
