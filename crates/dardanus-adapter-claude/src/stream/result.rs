//! The end of a turn (`result`) and rate limits (`rate_limit_event`).

use dardanus_core::{Event, EventKind, EventSource, Timestamp};
use serde_json::{Value, json};

use super::{MAX_RESULT_BYTES, Mapped, Signal, StreamMapper, clean_text, s, truncate, u, usage};

impl StreamMapper {
    pub(super) fn result(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let subtype = s(v, "subtype").unwrap_or("success");
        let is_error = v.get("is_error").and_then(Value::as_bool).unwrap_or(false);
        let total = v.get("total_cost_usd").and_then(Value::as_f64);
        let failed = subtype != "success" || is_error;
        if failed {
            let errors: Vec<String> = v
                .get("errors")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(clean_text)
                .collect();
            let message = if errors.is_empty() {
                s(v, "result").map(|r| clean_text(truncate(r, MAX_RESULT_BYTES).0)).unwrap_or_default()
            } else {
                errors.join("; ")
            };
            let subtype = if subtype == "success" { "api_error" } else { subtype };
            let mut p = json!({ "subtype": subtype, "message": message, "durationMs": v.get("duration_ms"), "numTurns": v.get("num_turns") });
            if let Some(reason) = s(v, "startup_failure_reason") {
                p["startupFailureReason"] = Value::String(reason.to_string());
            }
            if let Some(status) = v.get("api_error_status").filter(|x| !x.is_null()) {
                p["apiErrorStatus"] = status.clone();
            }
            out.events.push(self.event(ts, EventKind::TurnFailed, p));
        } else {
            let text = s(v, "result").unwrap_or("");
            let (kept, _) = truncate(text, MAX_RESULT_BYTES);
            let mut p = json!({
                "durationMs": v.get("duration_ms").and_then(Value::as_u64).unwrap_or(0),
                "numTurns": v.get("num_turns").and_then(Value::as_u64).unwrap_or(0),
                "usage": usage(v.get("usage").unwrap_or(&Value::Null)),
                "lastAssistantMessage": clean_text(kept),
                "stopReason": s(v, "stop_reason"),
                "permissionDenials": v.get("permission_denials").and_then(Value::as_array).map_or(0, Vec::len),
            });
            if let Some(t) = total {
                p["totalCostUsd"] = json!(t);
            }
            // Of the output, the thinking tokens (main loop only; 0 without a breakdown).
            p["usage"]["thinking"] = json!(
                v.get("usage").and_then(|us| us.get("output_tokens_details")).map_or(0, |d| u(d, "thinking_tokens"))
            );
            if let Some(c) = self.context_tokens {
                p["contextTokens"] = json!(c);
            }
            out.events.push(self.event(ts, EventKind::TurnCompleted, p));
        }
        self.blocks.clear();
        self.stream_message = None;
        self.open_thinking = None;
        out.signals.push(Signal::TurnEnded { failed, total_cost_usd: total });
    }

    pub(super) fn rate_limit(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let info = v.get("rate_limit_info").cloned().unwrap_or(Value::Null);
        let resets = info.get("resetsAt").or_else(|| info.get("resets_at")).and_then(Value::as_f64);
        // Seconds or milliseconds since the epoch, tolerantly (B2 SDK-49).
        let resets_ms = resets.map(|r| if r < 1e11 { (r * 1000.0) as i64 } else { r as i64 });
        out.events.push(self.event(
            ts,
            EventKind::RateLimitUpdated,
            json!({
                "status": s(&info, "status"),
                "resetsAt": resets_ms,
                "utilization": info.get("utilization"),
                "rateLimitType": s(&info, "rateLimitType").or_else(|| s(&info, "rate_limit_type")),
                "errorCode": s(&info, "errorCode"),
                "rateLimits": [],
            }),
        ));
        if s(&info, "errorCode") == Some("credits_required") {
            out.events.push(Event::new(
                self.session.clone(),
                ts,
                EventKind::Warning,
                EventSource::Stream,
                json!({ "code": "creditsRequired", "message": "The plan's included usage is used up." }),
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    #[test]
    fn results_end_turns() {
        let mut m = mapper();
        m.map(&json!({ "type": "assistant", "message": { "id": "m", "content": [], "usage": { "input_tokens": 5, "cache_read_input_tokens": 100, "output_tokens": 7 } } }), Timestamp(1));
        let ok = m.map(&json!({ "type": "result", "subtype": "success", "is_error": false, "duration_ms": 900, "num_turns": 2, "result": "Done", "total_cost_usd": 0.01, "usage": { "input_tokens": 5, "output_tokens": 7, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 3 }, "permission_denials": [] }), Timestamp(2));
        assert_eq!(kinds(&ok), vec![EventKind::TurnCompleted]);
        let p = &ok.events[0].payload;
        assert_eq!(p["usage"], json!({ "input": 5, "output": 7, "cacheRead": 100, "cacheWrite": 3, "thinking": 0 }));
        assert_eq!(p["contextTokens"], 112);
        assert_eq!(p["lastAssistantMessage"], "Done");
        assert_eq!(ok.signals, vec![Signal::TurnEnded { failed: false, total_cost_usd: Some(0.01) }]);
        let bad = m.map(&json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["boom"], "startup_failure_reason": "org_pin_mismatch" }), Timestamp(3));
        assert_eq!(kinds(&bad), vec![EventKind::TurnFailed]);
        assert_eq!(bad.events[0].payload["subtype"], "error_during_execution");
        assert_eq!(bad.events[0].payload["message"], "boom");
        assert_eq!(bad.events[0].payload["startupFailureReason"], "org_pin_mismatch");
        let api = m.map(
            &json!({ "type": "result", "subtype": "success", "is_error": true, "result": "API Error: 500" }),
            Timestamp(4),
        );
        assert_eq!(api.events[0].payload["subtype"], "api_error");
    }
}
