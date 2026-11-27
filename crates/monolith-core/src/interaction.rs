//! Interaction requests: approvals, questions, plan approvals, elicitations (brief 6.3, 8.4).
//!
//! An answer leaves Monolith only after an explicit user click on the full card (hard
//! constraints 9 and 11). `option_id = None` denies.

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
    /// The option the user picked; without one the request is denied.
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
    /// Neither an option nor form values: the card was closed without an answer.
    pub fn is_unanswered(&self) -> bool {
        self.option_id.is_none() && self.form_values.is_none()
    }
}

/// What the user answered on a card, as the conversation keeps it (docs/design/redesign/chat.md
/// 6.1): stored with the `interactionAnswered` event, shown in the transcript and written by the
/// export. The adapter builds it from the card and the answer; texts are cleaned and capped, and an
/// elicitation's form values are never in it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum AnswerRecord {
    /// A permission card: how it was answered, what an "always" answer saved and where (its rules
    /// or folders as `rule`, or the permission `mode` it switched to), the reason a deny gave.
    #[serde(rename_all = "camelCase")]
    Permission {
        outcome: PermissionOutcome,
        rule: Option<String>,
        mode: Option<String>,
        scope: Option<String>,
        note: Option<String>,
    },
    /// A question card: each question with what was chosen (none: skipped); `skipped` when none
    /// was answered.
    #[serde(rename_all = "camelCase")]
    Question { answers: Vec<QuestionAnswer>, skipped: bool, note: Option<String> },
    /// A plan card: approved (and the mode it continued in), or kept with the user's feedback.
    #[serde(rename_all = "camelCase")]
    Plan { approved: bool, mode: Option<String>, note: Option<String> },
    /// An MCP server's request: how it ended, never what was typed into it.
    #[serde(rename_all = "camelCase")]
    Elicitation { outcome: ElicitationOutcome, server: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct QuestionAnswer {
    pub question: String,
    pub header: Option<String>,
    /// Empty: the question was skipped.
    pub chosen: Vec<ChosenAnswer>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ChosenAnswer {
    pub text: String,
    /// The user's own words, not one of the offered labels.
    pub own: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PermissionOutcome {
    AllowOnce,
    AllowSession,
    AllowAlways,
    Deny,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ElicitationOutcome {
    Accepted,
    Opened,
    Declined,
    Cancelled,
}

impl AnswerRecord {
    /// Its kind, the only part of it that may be logged.
    pub fn kind(&self) -> &'static str {
        match self {
            AnswerRecord::Permission { .. } => "permission",
            AnswerRecord::Question { .. } => "question",
            AnswerRecord::Plan { .. } => "plan",
            AnswerRecord::Elicitation { .. } => "elicitation",
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn records_serialize_with_their_kind_in_camel_case() {
        let r = AnswerRecord::Permission {
            outcome: PermissionOutcome::AllowAlways,
            rule: Some("Bash(npm test:*)".into()),
            mode: None,
            scope: Some("localSettings".into()),
            note: None,
        };
        assert_eq!(
            serde_json::to_value(&r).unwrap(),
            serde_json::json!({ "kind": "permission", "outcome": "allowAlways", "rule": "Bash(npm test:*)", "mode": null, "scope": "localSettings", "note": null })
        );
        let q = AnswerRecord::Question {
            answers: vec![QuestionAnswer {
                question: "Which?".into(),
                header: None,
                chosen: vec![ChosenAnswer { text: "Mine".into(), own: true }],
            }],
            skipped: false,
            note: None,
        };
        let v = serde_json::to_value(&q).unwrap();
        assert_eq!(v["answers"][0]["chosen"][0], serde_json::json!({ "text": "Mine", "own": true }));
        assert_eq!(serde_json::from_value::<AnswerRecord>(v).unwrap(), q);
        let e = AnswerRecord::Elicitation { outcome: ElicitationOutcome::Opened, server: "tracker".into() };
        assert_eq!(serde_json::to_value(&e).unwrap()["outcome"], "opened");
        assert_eq!(e.kind(), "elicitation");
    }
}
