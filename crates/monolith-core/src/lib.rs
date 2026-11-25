//! monolith-core: the vendor-neutral heart of Monolith (docs/brief.md 6.2-6.4).
//!
//! Domain model, normalized events, interaction requests, adapter traits, capability
//! flags, paths and log redaction. No IO: callers pass in environment values, time and
//! randomness. UI and other crates branch on capabilities, never on vendor names (6.2).

pub mod adapter;
pub mod capabilities;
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

pub use adapter::{
    AgentAdapter, CommandSpec, EventStream, ForkSession, LoginFlow, OutputStream, PtyHandle, PtyIo, ResumeSession,
    SendOutcome, SessionHandle, StartSession, UserInput,
};
pub use capabilities::{
    AuthOwner, BillingSurface, Capabilities, CredentialAccess, LiveChannels, ProviderInfo, ProviderPolicy,
    TransportKind,
};
pub use error::{CoreError, Result};
pub use events::{Event, EventKind, EventSource, Persistence};
pub use extensions::{ExtensionChange, ExtensionChoices, SkillState};
pub use git_profile::{
    ApiAccess, AssignmentSource, AssignmentState, GitAssignment, GitHost, GitProfile, HostKind, HostState,
    IdentityChoice, IdentityDrift, IdentitySource, KeyLines, KeyValues, RemoteProtocol, RepoIdentity, RepoRemote,
    SignInMethod, SignInNeed, Signing, SigningFormat, SigningKey, SshAuth, SshKeyRef, ToolEnv, ToolEnvChange, Written,
};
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
