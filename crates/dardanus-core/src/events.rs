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
    Hook,
    Mod,
    Otel,
    Statusline,
    Osc,
    Stream,
    Transcript,
    Pty,
    /// Produced by Dardanus itself (user actions, lifecycle).
    App,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum EventKind {
    SessionCreated,
    ProcessStarted,
    VendorSessionStarted,
    VendorSessionEnded,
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
    Other(String),
}

impl EventKind {
    /// Transient events go to the live channel only and are never stored in the event log
    /// (docs/design/chat-structured.md §2): the streamed deltas, whose final text arrives
    /// as `AgentText` / `AgentThinking`, and the live token counters, whose totals arrive
    /// with `TurnCompleted`.
    pub fn is_transient(&self) -> bool {
        matches!(
            self,
            EventKind::AgentTextDelta
                | EventKind::AgentThinkingDelta
                | EventKind::AgentThinkingProgress
                | EventKind::OutputProgress
        )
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
    /// The vendor payload, only where keeping it is allowed (never PTY bytes, brief 3.2).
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
}
