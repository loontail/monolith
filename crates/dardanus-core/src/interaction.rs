//! Interaction requests: approvals, questions, plan approvals, elicitations (brief 6.3, 8.4).
//!
//! An answer leaves Dardanus only after an explicit user click on the full card (hard
//! constraints 9 and 11). `option_id = None` hands the decision back to the vendor's own
//! UI (the terminal).

use serde::{Deserialize, Serialize};

use crate::ids::{ItemId, RequestId, SessionId, Timestamp};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum InteractionKind {
    Permission,
    Question,
    PlanApproval,
    Elicitation,
    Auth,
    Other(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum OptionKind {
    AllowOnce,
    AllowSession,
    AllowAlways,
    Deny,
    Cancel,
    Custom,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InteractionOption {
    pub id: String,
    pub label: String,
    pub kind: OptionKind,
    /// For "always" options: the exact scope the vendor offered (e.g. "session",
    /// "localSettings", "projectSettings", "userSettings").
    pub scope: Option<String>,
    pub detail: Option<String>,
    /// The scopes the user may pick for this "always" option instead of `scope` (the
    /// first is `scope`, the CLI's suggestion). Empty: only `scope`. Structured chats offer
    /// the other rule destinations here on the user's request (docs/design/chat-structured.md
    /// §3); nothing is ever saved to a scope the user did not pick.
    #[serde(default)]
    pub scopes: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InteractionRequest {
    pub id: RequestId,
    pub session_id: SessionId,
    pub item_id: Option<ItemId>,
    pub kind: InteractionKind,
    pub title: String,
    /// Full tool input, plan text, questions, ... (shown in full before any decision).
    pub payload: serde_json::Value,
    /// Supplied by the adapter, from what the vendor offered.
    pub options: Vec<InteractionOption>,
    /// JSON Schema for questions and elicitations.
    pub form: Option<serde_json::Value>,
    /// e.g. the hook timeout; after it the card turns read-only.
    pub expires_at: Option<Timestamp>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InteractionAnswer {
    /// `None` = hand back to the vendor's own UI (the terminal).
    pub option_id: Option<String>,
    pub form_values: Option<serde_json::Value>,
    pub message: Option<String>,
    /// The scope the user picked for an "always" option (one of its `scopes`); `None`
    /// keeps the option's own `scope`.
    #[serde(default)]
    pub destination: Option<String>,
    /// "Deny and stop": a deny that also ends the turn (`interrupt: true` on the
    /// control-protocol deny). Only for a deny on a chat's `can_use_tool` card; any other
    /// answer with it is refused.
    #[serde(default)]
    pub interrupt: bool,
}

impl InteractionAnswer {
    /// "Answer in terminal" (brief 8.4).
    pub fn hand_back() -> InteractionAnswer {
        InteractionAnswer::default()
    }

    pub fn is_hand_back(&self) -> bool {
        self.option_id.is_none() && self.form_values.is_none()
    }
}
