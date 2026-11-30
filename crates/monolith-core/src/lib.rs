//! monolith-core: the vendor-neutral heart of Monolith.
//!
//! Domain model, normalized events, interaction requests, the session handle, paths and log
//! redaction. No IO: callers pass in environment values, time and randomness.

pub mod adapter;
pub mod archive;
pub mod browser_profile;
pub mod context;
pub mod error;
pub mod events;
pub mod extensions;
pub mod git_profile;
pub mod ids;
pub mod interaction;
pub mod library;
pub mod mark;
pub mod mcp_library;
pub mod model;
pub mod net;
pub mod paths;
pub mod permissions;
pub mod policy;
pub mod preview;
pub mod redact;
pub mod search;
pub mod tools;
pub mod workspace;

pub use adapter::{CommandSpec, EventStream, SendOutcome, SessionHandle, StartSession};
pub use browser_profile::BrowserProfile;
pub use context::{ContextFileProblem, ContextFiles, ContextHook, FileProblemCode, HookKind, NamedScope, PluginInfo};
pub use error::{CoreError, Result};
pub use events::{Event, EventKind, EventSource, Persistence};
pub use extensions::{ExtensionChange, ExtensionChoices};
pub use git_profile::{
    AddressError, ApiAccess, AssignmentSource, AssignmentState, GitAssignment, GitHost, GitProfile, HostAddress,
    HostKind, HostState, HostUser, IdentityChoice, IdentityDrift, IdentitySource, KeyLines, KeyValues, ProfilePicture,
    RemoteProtocol, RepoIdentity, RepoRemote, SignInMethod, SignInNeed, Signing, SigningFormat, SigningKey, SshAuth,
    SshKeyRef, ToolEnv, ToolEnvChange, Written,
};
pub use ids::{
    BrowserProfileId, GitHostId, GitProfileId, ItemId, ProfileId, ProjectId, ProviderId, RequestId, RootId, SessionId,
    TaskId, Timestamp, TurnId, WorktreeId,
};
pub use interaction::{
    AnswerRecord, ChosenAnswer, ElicitationOutcome, InteractionAnswer, InteractionKind, InteractionOption,
    InteractionRequest, OptionKind, PermissionOutcome, QuestionAnswer,
};
pub use model::*;
pub use paths::Paths;
pub use permissions::{RuleBehavior, RuleRef, RuleRow, RulesView};
pub use policy::{PolicyEffect, PolicyKey, PolicyNote, PolicyProblem, PolicySource, PolicySourceKind, PolicyView};
pub use tools::{
    FileProblem, HookDraft, HookFacts, ServerDraft, ServerKind, SettingsPlace, ToolGroup, ToolLock, ToolMenu, ToolRow,
    ToolScope, ToolScopeKind, ToolsView,
};
