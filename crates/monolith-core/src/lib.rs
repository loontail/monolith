//! monolith-core: the vendor-neutral heart of Monolith (docs/brief.md 6.2-6.4).
//!
//! Domain model, normalized events, interaction requests, the session handle, paths and log
//! redaction. No IO: callers pass in environment values, time and randomness.

pub mod adapter;
pub mod context;
pub mod error;
pub mod events;
pub mod extensions;
pub mod git_profile;
pub mod ids;
pub mod interaction;
pub mod library;
pub mod mcp_library;
pub mod model;
pub mod paths;
pub mod permissions;
pub mod policy;
pub mod preview;
pub mod redact;
pub mod search;
pub mod workspace;

pub use adapter::{CommandSpec, EventStream, SendOutcome, SessionHandle, StartSession};
pub use context::{
    ContextFiles, ContextHook, FileProblem, FileProblemCode, HookKind, NamedScope, PluginInfo, ToolScope, ToolScopeKind,
};
pub use error::{CoreError, Result};
pub use events::{Event, EventKind, EventSource, Persistence};
pub use extensions::{ExtensionChange, ExtensionChoices};
pub use git_profile::{HostKind, IdentityDrift, IdentitySource, RemoteProtocol, RepoIdentity, RepoRemote, SignInNeed};
pub use ids::{
    GitHostId, GitProfileId, ItemId, ProfileId, ProjectId, ProviderId, RequestId, RootId, SessionId, TaskId, Timestamp,
    TurnId, WorktreeId,
};
pub use interaction::{InteractionAnswer, InteractionKind, InteractionOption, InteractionRequest, OptionKind};
pub use model::*;
pub use paths::Paths;
pub use permissions::{
    PermissionRule, PermissionRules, RuleBehavior, RuleDescription, RuleEditability, SettingsError, WorkspaceDirectory,
};
pub use policy::{PolicyEffect, PolicyKey, PolicyNote, PolicyProblem, PolicySource, PolicySourceKind, PolicyView};
