//! What the CLI tells the host besides the conversation (W2-04): `notify` (a
//! `system/notification`), `refusal` (the model refuses, the CLI retries on a fallback
//! model and retracts the refused message: `system/model_refusal_fallback`), `declined`
//! (`system/model_refusal_no_fallback`) and `diskfull` (`system/session_writes_lost`).

use serde_json::json;

use crate::chat::turn::Acc;
use crate::chat::{Chat, emit};

impl Chat {
    /// `notify`: one notification of the REPL queue.
    // shape: DTS:6053-6063 `{key, text, priority, color, timeout_ms}`; the text is the fake's.
    pub(super) fn notify(&mut self) {
        emit(&json!({
            "type": "system", "subtype": "notification", "key": "fake-notice",
            "text": "Background indexing finished", "priority": "medium", "color": "suggestion", "timeout_ms": 8000,
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        }));
    }

    /// `refusal`: a refused answer, then the fallback notice that retracts it; the closing
    /// reply is the fallback model's.
    // shape: protocol.md §1.4 names the fields (`original_model`, `fallback_model`, `scope`,
    // `retracted_message_uuids`, `refused_user_message_uuid`, `content`); the order (the
    // refused message, then the notice, then the fallback's answer) and the texts are the
    // fake's.
    pub(super) fn refuse(&mut self, notes: &mut Vec<String>) {
        let refused = self.s.uuid();
        let id = format!("msg_fake_{}", self.s.rng.hex(20));
        emit(&json!({
            "type": "assistant", "uuid": refused, "session_id": self.s.session_id, "parent_tool_use_id": null,
            "message": { "id": id, "type": "message", "role": "assistant", "model": self.s.model, "stop_reason": null,
                "content": [{ "type": "text", "text": "I can't help with that request." }] }
        }));
        let original = self.s.model.clone();
        let fallback = "claude-sonnet-5-5".to_string();
        let mut frame = json!({
            "type": "system", "subtype": "model_refusal_fallback", "original_model": original, "fallback_model": fallback,
            "scope": "turn", "retracted_message_uuids": [refused],
            "content": format!("{original} declined this request; {fallback} answers it instead."),
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        });
        if let Some(u) = &self.answering {
            frame["refused_user_message_uuid"] = json!(u);
        }
        emit(&frame);
        notes.push(format!("(answered by {fallback} after a refusal)"));
    }

    /// `declined`: the model refused and no fallback model answers.
    // shape: protocol.md §1.4 (`original_model`, `content`, …); the text is the fake's.
    pub(super) fn decline(&mut self) {
        emit(&json!({
            "type": "system", "subtype": "model_refusal_no_fallback", "original_model": self.s.model,
            "content": "The model declined this request and no fallback model is set.",
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        }));
    }

    /// `diskfull`: transcript lines could not be written (ENOSPC).
    // shape: protocol.md §1.4 `{error_code, lost[], transcript_session_ids[]}`; the items
    // of `lost` are the fake's guess.
    pub(super) fn disk_full(&mut self, _acc: &mut Acc) {
        emit(&json!({
            "type": "system", "subtype": "session_writes_lost", "error_code": "ENOSPC",
            "lost": [{ "type": "assistant" }, { "type": "user" }, { "type": "assistant" }],
            "transcript_session_ids": [self.s.session_id],
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        }));
    }
}
