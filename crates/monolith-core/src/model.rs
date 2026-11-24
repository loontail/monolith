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
    /// Managed keys that limit Monolith features, by name only.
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

/// A git worktree Monolith created for chats (brief §6.7; W2-11, docs/design/worktrees.md).
/// Worktrees the CLI made itself (`.claude\worktrees\*`) are never one of these.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub id: WorktreeId,
    pub project_id: ProjectId,
    /// The worktree's root folder (what `git worktree add` made).
    pub path: PathBuf,
    /// `monolith/<name>`.
    pub branch: String,
    /// The branch (or commit) the user picked to start from.
    pub base: String,
    /// The commit `base` named at creation: commits past the base count from it.
    #[serde(default)]
    pub base_commit: Option<String>,
    /// The checkout the project lives in (its git top level). Chats in the worktree may
    /// not edit it (deny rules, BG-57).
    pub main_checkout: PathBuf,
    /// The project folder relative to `main_checkout` (empty at the top level): chats run
    /// in the same place inside the worktree ([`Worktree::chat_dir`]).
    #[serde(default)]
    pub subdir: String,
    /// The worktree's own port range, passed to its chats as `PORT` (BG-55).
    #[serde(default)]
    pub ports: Option<PortRange>,
    #[serde(default = "epoch")]
    pub created_at: Timestamp,
    /// When "Remove worktree…" removed the folder; its chats stay readable.
    #[serde(default)]
    pub removed_at: Option<Timestamp>,
}

fn epoch() -> Timestamp {
    Timestamp(0)
}

impl Worktree {
    /// The folder chats in this worktree run in: the project's place inside it.
    pub fn chat_dir(&self) -> PathBuf {
        let mut dir = self.path.clone();
        for part in self.subdir.split(['\\', '/']).filter(|p| !p.is_empty() && *p != "." && *p != "..") {
            dir.push(part);
        }
        dir
    }

    pub fn is_removed(&self) -> bool {
        self.removed_at.is_some()
    }
}

/// Ports `start ..= start + count - 1`, reserved for one worktree's dev servers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PortRange {
    pub start: u16,
    pub count: u16,
}

impl PortRange {
    /// The last port of the range.
    pub fn end(&self) -> u16 {
        self.start.saturating_add(self.count.saturating_sub(1))
    }

    pub fn overlaps(&self, other: &PortRange) -> bool {
        self.start <= other.end() && other.start <= self.end()
    }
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

/// One vendor conversation hosted by a Monolith session; the TUI can switch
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
    /// Where this chat continues another one from (W3-12 "Branch chat"; W4-09 adds copies
    /// into another account). `None` for every other chat and for rows stored before it
    /// existed. `parent_session_id` names the same parent.
    #[serde(default)]
    pub fork: Option<ForkOrigin>,
}

/// How a chat came from another one (profiles.md §4.1).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ForkKind {
    /// "Branch chat": a new chat of the same account (W3-12).
    Branch,
    /// "Continue in another account…" (W4-09).
    Account,
}

/// The parent a chat continues from (W3-12; profiles.md §3.5, §4.1). The new chat's first
/// launch forks the parent's Claude Code conversation (`--resume <parent conversation>
/// --fork-session --session-id <own>`), and its view shows the parent's stored events up to
/// `fork_point_seq` by reference, never copied (the parent's retention still applies).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ForkOrigin {
    pub parent: SessionId,
    pub parent_profile: ProfileId,
    /// The parent's Claude Code conversation the fork starts from (a canonical UUID).
    pub parent_vendor_session: String,
    /// The parent's last stored event when the fork was taken (its latest fork launch).
    pub fork_point_seq: u64,
    /// The parent's title then: the divider still names it after the parent was deleted.
    pub parent_title: String,
    pub kind: ForkKind,
    pub at: Timestamp,
    /// The CLI did not fork (its init kept the parent's id): the chat was stopped before it
    /// could continue the parent's conversation, and its launches are refused from then on.
    #[serde(default)]
    pub failed: bool,
}

impl Session {
    /// The fork the next launch still has to make: this chat continues another one and has
    /// not run its own conversation yet (it still follows the id Monolith assigned, and the
    /// fork did not fail). Whether that conversation has a transcript is the caller's check.
    pub fn pending_fork(&self) -> Option<&ForkOrigin> {
        let fork = self.fork.as_ref().filter(|f| !f.failed)?;
        let first = self.vendor_sessions.first()?;
        let current = self.current_vendor_session()?;
        (first.vendor_session_id == current.vendor_session_id).then_some(fork)
    }

    /// The vendor conversation the session currently follows (the latest one, A.9).
    pub fn current_vendor_session(&self) -> Option<&VendorSessionRef> {
        self.vendor_sessions.last()
    }

    /// Records a vendor conversation the CLI reported, keeping every transcript path seen
    /// (amendments §A.11, BG-02: a conversation's folder moves with `/cd` and the CLI's own
    /// worktree tools). A new id, or a known id with a transcript path other than the
    /// latest one recorded for it, is appended, so the latest path wins and the earlier
    /// ones stay. Returns whether anything changed. `id` must already be checked.
    pub fn record_vendor_session(&mut self, id: &str, transcript_path: Option<PathBuf>, ts: Timestamp) -> bool {
        let same_id = self.current_vendor_session().is_some_and(|v| v.vendor_session_id == id);
        if same_id {
            let latest_path = self
                .vendor_sessions
                .iter()
                .rev()
                .filter(|v| v.vendor_session_id == id)
                .find_map(|v| v.transcript_path.as_ref());
            match &transcript_path {
                None => return false,
                Some(p) if latest_path == Some(p) => return false,
                Some(_) => {}
            }
        }
        self.vendor_sessions.push(VendorSessionRef {
            vendor_session_id: id.to_string(),
            transcript_path,
            started_at: ts,
        });
        true
    }

    /// The latest transcript path recorded for the current conversation (A.11).
    pub fn latest_transcript_path(&self) -> Option<&PathBuf> {
        let id = &self.current_vendor_session()?.vendor_session_id;
        self.vendor_sessions
            .iter()
            .rev()
            .filter(|v| &v.vendor_session_id == id)
            .find_map(|v| v.transcript_path.as_ref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session() -> Session {
        Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: ProfileId::new("ab12cd34"),
            project_id: ProjectId::new("p1"),
            worktree_id: None,
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: "a".into(),
                transcript_path: None,
                started_at: Timestamp(1),
            }],
            title: String::new(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
        }
    }

    fn origin() -> ForkOrigin {
        ForkOrigin {
            parent: SessionId::new("s0"),
            parent_profile: ProfileId::new("ab12cd34"),
            parent_vendor_session: "0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e".into(),
            fork_point_seq: 12,
            parent_title: "Fix login bug".into(),
            kind: ForkKind::Branch,
            at: Timestamp(5),
            failed: false,
        }
    }

    #[test]
    fn a_fork_is_pending_until_the_chat_runs_a_conversation_of_its_own() {
        let mut s = session();
        assert!(s.pending_fork().is_none(), "not a branch");
        s.fork = Some(origin());
        assert_eq!(s.pending_fork().map(|f| f.fork_point_seq), Some(12));
        // A path for the assigned conversation changes nothing.
        s.record_vendor_session("a", Some(PathBuf::from(r"C:\c\projects\x\a.jsonl")), Timestamp(6));
        assert!(s.pending_fork().is_some());
        // The CLI moved on to another conversation (`/clear`, or an id it chose itself).
        s.record_vendor_session("b", None, Timestamp(7));
        assert!(s.pending_fork().is_none());
        let mut failed = session();
        failed.fork = Some(ForkOrigin { failed: true, ..origin() });
        assert!(failed.pending_fork().is_none(), "a failed fork is never made again");
    }

    #[test]
    #[allow(clippy::unwrap_used)]
    fn sessions_stored_before_the_fork_field_read_without_one() {
        let mut v = serde_json::to_value(session()).unwrap();
        v.as_object_mut().unwrap().remove("fork");
        let s: Session = serde_json::from_value(v).unwrap();
        assert_eq!(s.fork, None);
        let mut o = serde_json::to_value(origin()).unwrap();
        o.as_object_mut().unwrap().remove("failed");
        let o: ForkOrigin = serde_json::from_value(o).unwrap();
        assert!(!o.failed);
        assert_eq!(serde_json::to_value(ForkKind::Branch).unwrap(), "branch");
    }

    #[test]
    fn every_transcript_path_is_kept_and_the_latest_wins() {
        let mut s = session();
        assert!(!s.record_vendor_session("a", None, Timestamp(2)), "the same id without a path changes nothing");
        let first = PathBuf::from(r"C:\c\projects\C--repo\a.jsonl");
        let moved = PathBuf::from(r"C:\c\projects\C--repo--claude-worktrees-x\a.jsonl");
        assert!(s.record_vendor_session("a", Some(first.clone()), Timestamp(3)));
        assert!(!s.record_vendor_session("a", Some(first.clone()), Timestamp(4)), "seen already");
        assert!(s.record_vendor_session("a", Some(moved.clone()), Timestamp(5)));
        assert_eq!(s.latest_transcript_path(), Some(&moved));
        // Moving back is a change again; both paths stay recorded.
        assert!(s.record_vendor_session("a", Some(first.clone()), Timestamp(6)));
        assert_eq!(s.latest_transcript_path(), Some(&first));
        let paths: Vec<_> = s.vendor_sessions.iter().filter_map(|v| v.transcript_path.clone()).collect();
        assert_eq!(paths, vec![first.clone(), moved, first]);
        // A new conversation follows, without a path yet.
        assert!(s.record_vendor_session("b", None, Timestamp(7)));
        assert_eq!(s.current_vendor_session().map(|v| v.vendor_session_id.as_str()), Some("b"));
        assert_eq!(s.latest_transcript_path(), None);
    }

    #[test]
    fn worktree_chats_run_at_the_projects_place_and_ports_overlap() {
        let w = Worktree {
            id: WorktreeId::new("w1"),
            project_id: ProjectId::new("p1"),
            path: PathBuf::from(r"D:\dh\worktrees\abc\cedar-3f2"),
            branch: "monolith/cedar-3f2".into(),
            base: "main".into(),
            base_commit: None,
            main_checkout: PathBuf::from(r"C:\src\repo"),
            subdir: r"packages\app".into(),
            ports: Some(PortRange { start: 41000, count: 10 }),
            created_at: Timestamp(1),
            removed_at: None,
        };
        assert_eq!(w.chat_dir(), PathBuf::from(r"D:\dh\worktrees\abc\cedar-3f2\packages\app"));
        let top = Worktree { subdir: String::new(), ..w.clone() };
        assert_eq!(top.chat_dir(), top.path);
        let sneaky = Worktree { subdir: r"..\..\elsewhere".into(), ..w };
        assert_eq!(sneaky.chat_dir(), PathBuf::from(r"D:\dh\worktrees\abc\cedar-3f2\elsewhere"));
        let a = PortRange { start: 41000, count: 10 };
        assert_eq!(a.end(), 41009);
        assert!(a.overlaps(&PortRange { start: 41009, count: 10 }));
        assert!(!a.overlaps(&PortRange { start: 41010, count: 10 }));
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
    /// The install Monolith launches: the first one at or above the gate.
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
