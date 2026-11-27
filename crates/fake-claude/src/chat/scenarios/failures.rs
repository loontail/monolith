//! Turns the API refuses: `limit-hit` (the five-hour window), `limit-hit-weekly` (the
//! weekly window), `auth-error` and `overloaded`. The CLI says it in a message of its own (model
//! `<synthetic>`, no usage, flagged with `error`), then the turn ends with a `success` result that
//! `is_error`. The scenarios the prompt names besides run first.

use serde_json::json;

use crate::chat::turn::{ApiError, limit_window};
use crate::chat::{Chat, emit};

impl Chat {
    /// The failure a word of the prompt names.
    // shape: pages/errors.md and hooks.md (`StopFailure` `error` values); `<synthetic>` and the zero
    // usage as in the real CLI's own texts; the sentences are the fake's.
    pub(in crate::chat) fn api_failure(&mut self, lower: &str) -> Option<ApiError> {
        let (code, status, text) = if lower.contains("limit-hit") {
            let weekly = lower.contains("limit-hit-weekly");
            let (window, seconds) = if weekly { ("seven_day", 3 * 86_400) } else { ("five_hour", 2 * 3_600) };
            let uuid = self.s.uuid();
            let resets = crate::time::unix_ms() / 1000 + seconds;
            emit(&limit_window("rejected", window, 1.0, resets, &uuid, &self.s.session_id));
            let which = if weekly { "weekly limit" } else { "session limit" };
            ("rate_limit", 429, format!("You have hit your {which}"))
        } else if lower.contains("auth-error") {
            ("authentication_failed", 401, "Please run /login · API Error: 401 Invalid bearer token".into())
        } else if lower.contains("overloaded") {
            ("server_error", 529, "API Error: 529 Overloaded".into())
        } else {
            return None;
        };
        let id = self.s.uuid();
        emit(&json!({
            "type": "assistant", "uuid": self.s.uuid(), "session_id": self.s.session_id, "parent_tool_use_id": null,
            "error": code,
            "message": {
                "id": id, "type": "message", "role": "assistant", "model": "<synthetic>",
                "stop_reason": "stop_sequence", "content": [{ "type": "text", "text": text }],
                "usage": { "input_tokens": 0, "output_tokens": 0, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0 }
            }
        }));
        Some(ApiError { status, text })
    }
}
