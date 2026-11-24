//! The vendor-neutral domain model (brief 6.3). No secrets are ever part of it.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::capabilities::TransportKind;
use crate::ids::{ItemId, ProfileId, ProjectId, ProviderId, SessionId, TaskId, Timestamp, TurnId, WorktreeId};

/// One signed-in vendor identity with its own config folder (brief 5.1).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: ProfileId,
    pub provider_id: ProviderId,
    pub label: String,
    /// A CSS colour such as "#4f9fd5".
    pub color: String,
    /// The vendor config folder (CLAUDE_CONFIG_DIR); `None` for the adopted default login,
    /// which spawns with the variable unset (brief 5.1).
    pub home_dir: Option<PathBuf>,
    /// Non-secret variables the user added for this profile (Appendix B.3).
    pub env_allowlist: Vec<(String, String)>,
    pub identity_pin: Option<IdentityPin>,
    pub policy_flags: PolicyFlags,
    pub created_at: Timestamp,
}

/// What a profile's login looked like when it was added (brief 5.3).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct IdentityPin {
    pub auth_method: String,
    pub config_directory: PathBuf,
    pub organization_id: Option<String>,
    /// Salted hash of the account e-mail, only if the CLI reports one.
    pub email_hash: Option<String>,
    pub pinned_at: Timestamp,
}

/// Effects of managed policy on a profile (brief A.10); features are off when set.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PolicyFlags {
    /// Managed keys that limit Dardanus features, by name only.
    pub managed_keys: Vec<String>,
    pub no_sideload_flags: bool,
    pub no_mods: bool,
    pub no_http_hooks: bool,
    pub terminal_only: bool,
    pub no_otel: bool,
    pub no_bypass: bool,
    pub no_agent_view: bool,
    /// Retention imposed by the organization, in days.
    pub retention_days: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: ProjectId,
    /// The name shown in the UI. New projects start with the folder name; an empty name
    /// (rows written before names existed) shows the folder name.
    #[serde(default)]
    pub name: String,
    pub path: PathBuf,
    pub repo: Option<RepoInfo>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub root: PathBuf,
    pub branch: Option<String>,
    pub head: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub id: WorktreeId,
    pub project_id: ProjectId,
    pub path: PathBuf,
    pub branch: String,
    pub base: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BlockKind {
    Permission,
    Question,
    Auth,
    Dialog,
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "state", content = "kind")]
pub enum SessionStatus {
    /// Process started; the vendor has not confirmed the session yet (pre-SessionStart).
    Starting,
    /// At the prompt.
    Idle,
    Working,
    /// Waiting on the user (dialog, approval, question).
    Blocked(BlockKind),
    /// Running in the vendor's background supervisor.
    Background,
    Exited,
    Failed,
}

/// One vendor conversation hosted by a Dardanus session; the TUI can switch
/// conversations inside one process (brief A.9).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct VendorSessionRef {
    pub vendor_session_id: String,
    pub transcript_path: Option<PathBuf>,
    pub started_at: Timestamp,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: SessionId,
    pub provider_id: ProviderId,
    pub profile_id: ProfileId,
    pub project_id: ProjectId,
    pub worktree_id: Option<WorktreeId>,
    pub transport: TransportKind,
    pub vendor_sessions: Vec<VendorSessionRef>,
    pub title: String,
    pub status: SessionStatus,
    pub parent_session_id: Option<SessionId>,
    pub created_at: Timestamp,
    pub archived: bool,
    /// The fingerprint of the profile's identity pin when the chat first launched (method,
    /// organization id and e-mail hash, hashed; never the e-mail). A launch under a pin with
    /// another fingerprint is refused (`chatIdentityChanged`, profiles.md T10). `None` for
    /// chats stored before it existed, until their profile's stored pin fills it in.
    #[serde(default)]
    pub started_identity: Option<String>,
}

impl Session {
    /// The vendor conversation the session currently follows (the latest one, A.9).
    pub fn current_vendor_session(&self) -> Option<&VendorSessionRef> {
        self.vendor_sessions.last()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum TurnStatus {
    Running,
    Completed,
    Interrupted,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: TurnId,
    pub session_id: SessionId,
    pub seq: u64,
    pub status: TurnStatus,
    pub usage: Option<Usage>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum ItemKind {
    UserMessage,
    AgentMessage,
    Reasoning,
    Plan,
    ToolCall,
    FileChange,
    McpCall,
    Subagent,
    Notice,
    Other(String),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: ItemId,
    pub turn_id: Option<TurnId>,
    pub kind: ItemKind,
    /// Tolerant, vendor-shaped content (brief 12.3).
    pub payload: serde_json::Value,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum BackgroundTaskKind {
    Shell,
    Subagent,
    Workflow,
    Monitor,
    Teammate,
    McpTask,
    Other(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum TaskState {
    Running,
    RequiresAction,
    Idle,
    Done,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTask {
    pub id: TaskId,
    pub session_id: SessionId,
    pub kind: BackgroundTaskKind,
    pub title: String,
    pub state: TaskState,
    /// Only where the transport reports it (brief 8.5).
    pub can_cancel: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    pub run_id: String,
    pub session_id: SessionId,
    pub name: String,
    pub status: String,
    /// Only when a documented source carries them (brief 8.5).
    pub phases: Option<Vec<String>>,
    pub agent_count: u32,
    pub tokens: Option<u64>,
}

/// Token and cost counters. Cost is an API-equivalent estimate, not billed on a
/// subscription (brief 8.6).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub cost_estimate_usd: Option<f64>,
    pub context_used_pct: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RateWindow {
    FiveHour,
    SevenDay,
    Other,
}

/// Account-level plan usage, stored per profile; the latest value wins (brief 8.6).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    pub profile_id: ProfileId,
    pub window: RateWindow,
    pub used_pct: f64,
    pub resets_at: Option<Timestamp>,
    pub observed_at: Timestamp,
}

/// The result of the vendor CLI's own status command (never read from credential files).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub logged_in: bool,
    /// e.g. "claude.ai", "api_key", "none".
    pub method: Option<String>,
    pub config_directory: Option<PathBuf>,
    pub expires_at: Option<Timestamp>,
    pub organization: Option<String>,
}

/// One vendor CLI install found on the machine (brief A.12).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InstallCandidate {
    pub path: PathBuf,
    pub version: Option<String>,
    pub source: String,
    pub meets_gate: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Installation {
    pub candidates: Vec<InstallCandidate>,
    /// The install Dardanus launches: the first one at or above the gate.
    pub selected: Option<PathBuf>,
    pub gate: String,
}

/// A resumable vendor conversation found in a profile (history, sidebar import).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub vendor_session_id: String,
    pub profile_id: ProfileId,
    pub cwd: Option<PathBuf>,
    pub title: Option<String>,
    pub transcript_path: Option<PathBuf>,
    pub updated_at: Option<Timestamp>,
}
