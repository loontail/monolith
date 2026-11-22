//! Adapter traits (brief 6.3). Each vendor implements `AgentAdapter`; the core and the UI
//! only see these traits and the normalized model.

use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;

use futures_core::Stream;
use serde::{Deserialize, Serialize};

use crate::capabilities::{ProviderInfo, TransportKind};
use crate::error::Result;
use crate::events::Event;
use crate::ids::{ProfileId, RequestId, SessionId};
use crate::interaction::InteractionAnswer;
use crate::model::{AuthStatus, Installation, Profile, Project, Session, SessionSummary, Worktree};

/// A process to run in a visible terminal, e.g. the vendor's own sign-in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CommandSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    /// Profile-specific variables on top of the clean spawn environment.
    pub env: Vec<(String, String)>,
}

/// How a profile signs in: always through the vendor's own flow (hard constraint 2).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum LoginFlow {
    /// Run this in an embedded terminal; it is never recorded or parsed (3.2).
    Terminal(CommandSpec),
    /// A protocol-level login method (ACP and similar, Appendix C).
    Protocol { method_id: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StartSession {
    pub session: Session,
    pub profile: Profile,
    pub project: Project,
    pub worktree: Option<Worktree>,
    pub permission_mode: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ResumeSession {
    pub start: StartSession,
    /// The vendor conversation to resume (an id or an absolute transcript path).
    pub vendor_session: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ForkSession {
    /// Starts under the target profile (e.g. "move to another account", brief 5.5).
    pub start: StartSession,
    pub source_transcript: PathBuf,
}

/// Text from the input box. Text the user did not type goes as a paste (brief 4.2).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum UserInput {
    Typed(String),
    Paste(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum SendOutcome {
    Sent,
    /// The session is working. Depending on the adapter's queue policy the text was
    /// written and the vendor queues it, or nothing was written and the draft stays for
    /// the user to send after the turn (no automatic sending either way).
    Queued,
    /// The input gate held it: nothing was written (the draft stays, brief 4.2).
    Held(String),
}

/// Raw terminal access for the PTY transport. Writes must come from a user action in the
/// window (hard constraint 4), except fixed protocol replies to terminal queries (ADR 0003 T7).
pub trait PtyIo: Send + Sync {
    fn write_user_bytes(&self, bytes: &[u8]) -> Result<()>;
    fn resize(&self, cols: u16, rows: u16) -> Result<()>;
}

#[derive(Clone)]
pub struct PtyHandle(pub Arc<dyn PtyIo>);

impl std::fmt::Debug for PtyHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("PtyHandle")
    }
}

pub type EventStream = Pin<Box<dyn Stream<Item = Event> + Send>>;

/// Raw terminal output of a PTY session, in frames for the terminal emulator. Never
/// persisted and never logged (brief 3.2); the terminal view keeps its own bounded
/// scrollback.
pub type OutputStream = Pin<Box<dyn Stream<Item = Vec<u8>> + Send>>;

#[async_trait::async_trait]
pub trait AgentAdapter: Send + Sync {
    /// id, name, transports, capabilities, policy.
    fn provider(&self) -> ProviderInfo;
    /// Binaries, versions, gates.
    async fn detect(&self) -> Result<Installation>;
    /// Through the vendor CLI only, with the profile's exact spawn environment.
    async fn auth_status(&self, profile: &Profile) -> Result<AuthStatus>;
    fn login_flow(&self, profile: &Profile) -> Result<LoginFlow>;
    async fn list_sessions(&self, profile: &Profile) -> Result<Vec<SessionSummary>>;
    async fn start(&self, req: StartSession) -> Result<Box<dyn SessionHandle>>;
    async fn resume(&self, req: ResumeSession) -> Result<Box<dyn SessionHandle>>;
    /// e.g. "move to another account" (brief 5.5).
    async fn fork_into(&self, req: ForkSession) -> Result<Box<dyn SessionHandle>>;
}

#[async_trait::async_trait]
pub trait SessionHandle: Send + Sync {
    fn session_id(&self) -> &SessionId;
    fn profile_id(&self) -> &ProfileId;
    fn transport(&self) -> TransportKind;
    /// Normalized core events; each call returns a new subscription.
    fn events(&self) -> EventStream;
    /// Present for the PTY transport.
    fn pty(&self) -> Option<PtyHandle>;
    /// Additive: the PTY transport's terminal output, taken once by the terminal view
    /// (`None` afterwards and for transports without a terminal). Output produced before
    /// it is taken is kept for the taker.
    fn take_output(&self) -> Option<OutputStream> {
        None
    }
    /// PTY: through the input gate.
    async fn send_input(&self, input: UserInput) -> Result<SendOutcome>;
    async fn answer(&self, id: RequestId, answer: InteractionAnswer) -> Result<()>;
    /// Esc while working (PTY) or the transport's interrupt.
    async fn interrupt(&self) -> Result<()>;
    /// Graceful stop on a user action (brief 6.5): the vendor's own exit sequence, sent
    /// once, then a bounded wait. A process that does not exit is left running; ending it
    /// is a second, explicit user action ([`SessionHandle::terminate`]).
    async fn stop(&self) -> Result<()>;
    /// Additive: ends the process tree at once (the second click after a graceful stop
    /// that did not finish, B2 CLN-92). Defaults to `stop`.
    async fn terminate(&self) -> Result<()> {
        self.stop().await
    }
}
