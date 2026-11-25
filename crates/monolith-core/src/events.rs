//! The normalized event envelope (brief 6.3). Every session has an append-only event
//! log; UI projections are derived from it, and vendor files are never the app schema.

use serde::{Deserialize, Serialize};

use crate::ids::{ItemId, SessionId, Timestamp, TurnId};

/// Where an event came from; data from bridge sources is untrusted and never authorizes
/// anything (hard constraint 11).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum EventSource {
    /// A request for a decision: the stdio permission host's or the bridge's hook.
    Hook,
    /// The chat's own stream.
    Stream,
    /// Produced by Monolith itself (user actions, lifecycle).
    App,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum EventKind {
    SessionCreated,
    ProcessStarted,
    VendorSessionStarted,
    StatusChanged,
    UserPrompt,
    /// A streamed piece of assistant text (*transient*: live channel only).
    AgentTextDelta,
    AgentText,
    /// A streamed piece of a thinking block (*transient*: live channel only).
    AgentThinkingDelta,
    AgentThinking,
    /// Live progress of a thinking block: its start, then the CLI's running token
    /// estimate (`system/thinking_tokens`) (*transient*: live channel only).
    AgentThinkingProgress,
    /// The output tokens of the API response being streamed (`message_delta.usage`)
    /// (*transient*: live channel only).
    OutputProgress,
    ToolCallStarted,
    ToolCallFinished,
    ToolCallFailed,
    InteractionOpened,
    InteractionAnswered,
    InteractionClosed,
    SubagentStarted,
    SubagentStopped,
    TaskListChanged,
    BackgroundTasksChanged,
    CompactionStarted,
    CompactionFinished,
    UsageUpdated,
    RateLimitUpdated,
    Notification,
    TurnCompleted,
    TurnFailed,
    ProcessExited,
    Warning,
    // -- Reserved for waves 2-3 (roadmap §2.2, W2-00a). Nothing emits these yet but
    // `TaskEnded` (W2-13); the owning work package documents the payload in its area's
    // design doc (docs/design/<area>.md) and starts emitting it.
    /// A background task started (`system/task_started`; W2-10, docs/design/activity.md).
    TaskStarted,
    /// A background task changed (`system/task_updated`; W2-10).
    TaskUpdated,
    /// A background task ended (`system/task_notification`; emitted since W2-13,
    /// docs/design/activity.md; W2-10 extends it).
    TaskEnded,
    /// Progress of a background task (`system/task_progress`; W2-10) (*transient*).
    TaskProgress,
    /// A tool heartbeat (`tool_progress`; W2-10) (*transient*).
    ToolProgress,
    /// The input of a tool call while it streams (W2-04, E3) (*transient*).
    ToolInputProgress,
    /// The CLI's session state (`system/session_state_changed`; W2-10).
    SessionStateChanged,
    /// The MCP servers' status (`mcp_status`; W3-02a, docs/design/extensions.md).
    McpStatusChanged,
    /// The context window's use and where it goes, the latest kept (`get_context_usage
    /// {detail:"summary"}` of an open Usage view; W3-05, docs/design/chat-structured.md §14).
    ContextUsageReported,
    /// What the chat loaded: agents, output styles, skills (`initialize`; W3-02a).
    SessionCatalogChanged,
    /// Scheduled work: wakeups and crons (W2-10, docs/design/activity.md).
    ScheduleChanged,
    /// A tool call the CLI denied (today `other` `permissionDenied`; W2-05).
    PermissionDenied,
    /// The managed policy that applies to a chat (W2-12, docs/design/policy.md).
    PolicyViewChanged,
    /// The CLI's version changed between launches (W3-11).
    CliVersionChanged,
    // -- Added by W2-04 (not reserved by W2-00a).
    /// A `system/init` identical to the process's previous one: the same payload as
    /// `VendorSessionStarted`, which is stored only for a process's first init and when an
    /// init changes (E11 = protocol.md P8) (*transient*).
    SessionInfo,
    /// The CLI sent an API request and waits for its answer (`system/status`
    /// `requesting`; P26) (*transient*).
    Requesting,
    /// A hook of the user's setup ran: what it is and how it ended, never its output
    /// (`system/hook_response`; CT-2, docs/design/chat-structured.md §2).
    HookRun,
    /// Why a hook run failed or blocked a call: one line of its own output, masked (CT-2)
    /// (*transient*: live channel only, never logged).
    HookProblem,
    Other(String),
}

/// Whether events of a kind are kept in the event log or go to the live channel only.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Persistence {
    /// Appended to the event log and replayed.
    Stored,
    /// Live channel only, never stored, `seq` 0.
    Transient,
}

impl EventKind {
    /// The persistence of every kind, one row each (docs/design/chat-structured.md §2 and
    /// the per-area design docs). Transient kinds are the streamed deltas, whose final text
    /// arrives as `AgentText` / `AgentThinking`, and the live counters and progress frames,
    /// whose totals or outcomes arrive in stored events. A new kind picks its row here.
    pub fn persistence(&self) -> Persistence {
        use Persistence::{Stored, Transient};
        match self {
            EventKind::SessionCreated => Stored,
            EventKind::ProcessStarted => Stored,
            EventKind::VendorSessionStarted => Stored,
            EventKind::StatusChanged => Stored,
            EventKind::UserPrompt => Stored,
            EventKind::AgentTextDelta => Transient,
            EventKind::AgentText => Stored,
            EventKind::AgentThinkingDelta => Transient,
            EventKind::AgentThinking => Stored,
            EventKind::AgentThinkingProgress => Transient,
            EventKind::OutputProgress => Transient,
            EventKind::ToolCallStarted => Stored,
            EventKind::ToolCallFinished => Stored,
            EventKind::ToolCallFailed => Stored,
            EventKind::InteractionOpened => Stored,
            EventKind::InteractionAnswered => Stored,
            EventKind::InteractionClosed => Stored,
            EventKind::SubagentStarted => Stored,
            EventKind::SubagentStopped => Stored,
            EventKind::TaskListChanged => Stored,
            EventKind::BackgroundTasksChanged => Stored,
            EventKind::CompactionStarted => Stored,
            EventKind::CompactionFinished => Stored,
            EventKind::UsageUpdated => Stored,
            EventKind::RateLimitUpdated => Stored,
            EventKind::Notification => Stored,
            EventKind::TurnCompleted => Stored,
            EventKind::TurnFailed => Stored,
            EventKind::ProcessExited => Stored,
            EventKind::Warning => Stored,
            EventKind::TaskStarted => Stored,
            EventKind::TaskUpdated => Stored,
            EventKind::TaskEnded => Stored,
            EventKind::TaskProgress => Transient,
            EventKind::ToolProgress => Transient,
            EventKind::ToolInputProgress => Transient,
            EventKind::SessionStateChanged => Stored,
            EventKind::McpStatusChanged => Stored,
            EventKind::ContextUsageReported => Stored,
            EventKind::SessionCatalogChanged => Stored,
            EventKind::ScheduleChanged => Stored,
            EventKind::PermissionDenied => Stored,
            EventKind::PolicyViewChanged => Stored,
            EventKind::CliVersionChanged => Stored,
            EventKind::SessionInfo => Transient,
            EventKind::Requesting => Transient,
            EventKind::HookRun => Stored,
            EventKind::HookProblem => Transient,
            EventKind::Other(_) => Stored,
        }
    }

    /// Transient events go to the live channel only and are never stored in the event log
    /// ([`EventKind::persistence`]).
    pub fn is_transient(&self) -> bool {
        self.persistence() == Persistence::Transient
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Event {
    /// Per-session sequence number assigned by the store (0 until stored).
    pub seq: u64,
    pub ts: Timestamp,
    pub session_id: SessionId,
    pub turn_id: Option<TurnId>,
    pub item_id: Option<ItemId>,
    pub kind: EventKind,
    pub payload: serde_json::Value,
    pub source: EventSource,
    /// The vendor payload, only where keeping it is allowed.
    pub raw: Option<serde_json::Value>,
}

impl Event {
    pub fn new(
        session_id: SessionId,
        ts: Timestamp,
        kind: EventKind,
        source: EventSource,
        payload: serde_json::Value,
    ) -> Event {
        Event { seq: 0, ts, session_id, turn_id: None, item_id: None, kind, payload, source, raw: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_deltas_are_transient() {
        assert!(EventKind::AgentTextDelta.is_transient());
        assert!(EventKind::AgentThinkingDelta.is_transient());
        assert!(EventKind::AgentThinkingProgress.is_transient());
        assert!(EventKind::OutputProgress.is_transient());
        for k in [EventKind::AgentText, EventKind::AgentThinking, EventKind::Warning, EventKind::Other("x".into())] {
            assert!(!k.is_transient(), "{k:?}");
        }
        let v = serde_json::to_value(EventKind::AgentThinkingDelta).unwrap_or_default();
        assert_eq!(v, serde_json::json!({ "type": "agentThinkingDelta" }));
    }

    #[test]
    fn reserved_kinds_have_their_wire_names_and_rows() {
        let rows = [
            (EventKind::TaskStarted, "taskStarted", Persistence::Stored),
            (EventKind::TaskUpdated, "taskUpdated", Persistence::Stored),
            (EventKind::TaskEnded, "taskEnded", Persistence::Stored),
            (EventKind::TaskProgress, "taskProgress", Persistence::Transient),
            (EventKind::ToolProgress, "toolProgress", Persistence::Transient),
            (EventKind::ToolInputProgress, "toolInputProgress", Persistence::Transient),
            (EventKind::SessionStateChanged, "sessionStateChanged", Persistence::Stored),
            (EventKind::McpStatusChanged, "mcpStatusChanged", Persistence::Stored),
            (EventKind::ContextUsageReported, "contextUsageReported", Persistence::Stored),
            (EventKind::SessionCatalogChanged, "sessionCatalogChanged", Persistence::Stored),
            (EventKind::ScheduleChanged, "scheduleChanged", Persistence::Stored),
            (EventKind::PermissionDenied, "permissionDenied", Persistence::Stored),
            (EventKind::PolicyViewChanged, "policyViewChanged", Persistence::Stored),
            (EventKind::CliVersionChanged, "cliVersionChanged", Persistence::Stored),
            (EventKind::SessionInfo, "sessionInfo", Persistence::Transient),
            (EventKind::Requesting, "requesting", Persistence::Transient),
            (EventKind::HookRun, "hookRun", Persistence::Stored),
            (EventKind::HookProblem, "hookProblem", Persistence::Transient),
        ];
        for (kind, name, row) in rows {
            assert_eq!(kind.persistence(), row, "{kind:?}");
            let v = serde_json::to_value(&kind).unwrap_or_default();
            assert_eq!(v, serde_json::json!({ "type": name }));
        }
        // A reserved kind never captures a stored `other` event of the same name.
        let other = serde_json::to_value(EventKind::Other("permissionDenied".into())).unwrap_or_default();
        assert_eq!(other, serde_json::json!({ "type": "other", "value": "permissionDenied" }));
    }
}
