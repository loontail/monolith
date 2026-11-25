//! The session handle every provider's chat implements, and what starts one. The provider
//! traits themselves are the kit's (`monolith-agent`).

use std::path::PathBuf;
use std::pin::Pin;

use futures_core::Stream;
use serde::{Deserialize, Serialize};

use crate::capabilities::TransportKind;
use crate::error::Result;
use crate::events::Event;
use crate::ids::{ProfileId, RequestId, SessionId};
use crate::interaction::InteractionAnswer;
use crate::model::{Profile, Project, Session, Worktree};

/// A process to run in a visible terminal, e.g. the vendor's own sign-in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CommandSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    /// The complete environment of the process.
    pub env: Vec<(String, String)>,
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
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum SendOutcome {
    Sent,
    /// The session is working: the vendor queues the message (no automatic sending by
    /// Monolith either way).
    Queued,
    /// Nothing was sent (the draft stays).
    Held(String),
}

pub type EventStream = Pin<Box<dyn Stream<Item = Event> + Send>>;

#[async_trait::async_trait]
pub trait SessionHandle: Send + Sync {
    fn session_id(&self) -> &SessionId;
    fn profile_id(&self) -> &ProfileId;
    fn transport(&self) -> TransportKind;
    /// Normalized core events; each call returns a new subscription.
    fn events(&self) -> EventStream;
    async fn answer(&self, id: RequestId, answer: InteractionAnswer) -> Result<()>;
    /// The transport's interrupt.
    async fn interrupt(&self) -> Result<()>;
    /// Graceful stop on a user action (brief 6.5): the vendor's own exit sequence, sent
    /// once, then a bounded wait.
    async fn stop(&self) -> Result<()>;
    /// Ends the process tree at once (the second click after a graceful stop that did not
    /// finish, B2 CLN-92). Defaults to `stop`.
    async fn terminate(&self) -> Result<()> {
        self.stop().await
    }
}
