//! The end of a turn (`result`) and rate limits (`rate_limit_event`).
//!
//! `rateLimitUpdated` names the window that decided (`rateLimitType`, its `status`,
//! `utilization` and `resetsAt`) and, since 2.1.331, every window the CLI reported
//! (`windows`, from `unifiedWindows`; V1, spike-v1.md F4: `utilization` is only there).
//! Of the extra usage only whether it is in use is kept (`usingExtra`).
//!
//! An empty result (a success without a model call, an answered message, a local command or
//! text) is no turn: the real CLI sends one before the first turn of a conversation resumed
//! after background work (V1, spike-v1.md F6). It gives no event, only
//! [`Signal::EmptyResult`].
//!
//! A failed result before the process's first init is a refused start (nothing ran):
//! `turnFailed` says `startFailed`, and `startupFailureReason` is the CLI's
//! `startup_failure_reason` or, where it sends none (a conversation it does not know, V1
//! F14), [`start_reason`] of the errors.
//!
//! A failed turn nobody interrupted says why in one word, `cause` (`failure.rs`): `limit`, `auth`,
//! `overloaded`, `contextFull`, `modelNotFound`, `network`, `maxTurns`, `budget`, `start` or
//! `other`; and `limit` is `{resetsAt, window}` (ms; each null when the CLI did not say).
//!
//! Both turn events carry what the result says about the turn beyond its outcome:
//! `terminalReason` (`completed`, `aborted_streaming`, `aborted_tools`, …; an `aborted_*`
//! turn was interrupted: `turnFailed` says `interrupted` and has no error text, V1 F5),
//! `queuedTurns` (`queued_turn_count`: messages that wait for turns of their own; the chat
//! stays working while it is above 0, BT-09) and `userMessageIds` (the uuids of the
//! messages the turn answered, which are the `userPrompt` item ids), and `modelUsage`, the
//! CLI's running totals per model (all calls, subagents included; left out when it has
//! none). `turnCompleted` adds `contextWindow`, the window of the main conversation's model
//! (its `modelUsage` row; W3-05: the context ring measures `contextTokens` against it). Both
//! carry `origin` (`{kind, runId?}`: what started the turn, G13: `human`,
//! `task-notification`, `peer`, `channel`, `auto-continuation`; `wakeup` or `cron` when its
//! `command_lifecycle` frame named one, V1), or null when nothing names it.
//! Both carry `credentialExpiresAt` (ms) when the result has `credential_expires_at`
//! (2.1.318+, success and error results): like `auth status`'s `loginExpiresAt`, the
//! latest expected end of the login, which can end up to 3 days earlier (B2 CLN-13; W3-11
//! keeps it as the profile's login expiry). Absent or unreadable, the key is left out.

use monolith_core::{Event, EventKind, EventSource, Timestamp};
use serde_json::{Value, json};

use super::failure::Failed;
use super::{MAX_RESULT_BYTES, Mapped, Signal, StreamMapper, clean_text, s, truncate, u, usage};

/// What starts an internal diagnostic the CLI puts into `errors` (V1, spike-v1.md F5); it is
/// never shown, stored or logged.
const DIAGNOSTIC: &str = "[ede_diagnostic]";

/// Why a start was refused, from the errors of a result without `startup_failure_reason`
/// (V1, a3-resume-missing:2): `conversationNotFound`; `None` for anything else (the errors
/// are the message).
fn start_reason(errors: &[String]) -> Option<&'static str> {
    errors.iter().any(|e| e.starts_with("No conversation found with session ID")).then_some("conversationNotFound")
}

/// Models listed in `modelUsage` at most.
const MAX_MODEL_ROWS: usize = 20;
/// Plan windows listed in one `rateLimitUpdated` at most.
const MAX_WINDOWS: usize = 24;

/// Seconds or milliseconds since the epoch, tolerantly (B2 SDK-49), as milliseconds.
fn resets_ms(v: &Value) -> Option<i64> {
    let at = v.get("resetsAt").or_else(|| v.get("resets_at")).and_then(Value::as_f64)?;
    Some(if at < 1e11 { (at * 1000.0) as i64 } else { at as i64 })
}

/// `rate_limit_info.unifiedWindows.<type>{utilization, resetsAt, status}` as rows `{window,
/// utilization, resetsAt, status}`.
fn unified_windows(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(name, w)| !name.is_empty() && w.is_object())
        .take(MAX_WINDOWS)
        .map(|(name, w)| {
            json!({
                "window": clean_text(truncate(name, 64).0),
                "utilization": w.get("utilization").and_then(Value::as_f64),
                "resetsAt": resets_ms(w),
                "status": s(w, "status").map(|t| clean_text(truncate(t, 32).0)),
            })
        })
        .collect()
}

/// `result.modelUsage` (TS:5355-5382) as rows: `{model, inputTokens, outputTokens,
/// thinkingTokens, cacheReadTokens, cacheWriteTokens, costUsd, contextWindow}`.
fn model_usage(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_object)
        .into_iter()
        .flatten()
        .take(MAX_MODEL_ROWS)
        .filter(|(_, row)| row.is_object())
        .map(|(model, row)| {
            json!({
                "model": clean_text(truncate(model, 100).0),
                "inputTokens": u(row, "inputTokens"),
                "outputTokens": u(row, "outputTokens"),
                "thinkingTokens": u(row, "thinkingTokens"),
                "cacheReadTokens": u(row, "cacheReadInputTokens"),
                "cacheWriteTokens": u(row, "cacheCreationInputTokens"),
                "costUsd": row.get("costUSD").and_then(Value::as_f64),
                "contextWindow": row.get("contextWindow").and_then(Value::as_u64),
            })
        })
        .collect()
}

/// The uuids of the messages a frame answers (`user_message_uuids`, else
/// `user_message_uuid`), cleaned, at most 50.
pub(super) fn user_message_ids(v: &Value) -> Vec<Value> {
    let many = v.get("user_message_uuids").and_then(Value::as_array);
    let one = s(v, "user_message_uuid").map(|u| vec![Value::String(u.to_string())]);
    many.cloned()
        .or(one)
        .unwrap_or_default()
        .iter()
        .filter_map(Value::as_str)
        .filter(|u| !u.is_empty() && u.len() <= 64)
        .take(50)
        .map(|u| Value::String(clean_text(u)))
        .collect()
}

/// `result.origin` as `{kind, runId?}`, cleaned, or null.
fn origin(v: Option<&Value>) -> Value {
    let Some(o) = v.filter(|o| o.is_object()) else { return Value::Null };
    let Some(kind) = s(o, "kind").filter(|k| !k.is_empty()) else { return Value::Null };
    let mut out = json!({ "kind": clean_text(truncate(kind, 64).0) });
    if let Some(run) = s(o, "runId").filter(|r| !r.is_empty() && r.len() <= 128) {
        out["runId"] = Value::String(clean_text(run));
    }
    out
}

impl StreamMapper {
    /// The context window of the main conversation's latest model among `rows` (the
    /// projected `modelUsage`), or of the only row when the model is not known.
    fn context_window(&self, rows: &[Value]) -> Option<u64> {
        let row = match &self.context_model {
            Some(m) => rows.iter().find(|r| r["model"].as_str() == Some(clean_text(truncate(m, 100).0).as_str())),
            None => None,
        }
        .or_else(|| (rows.len() == 1).then(|| &rows[0]))?;
        row["contextWindow"].as_u64().filter(|w| *w > 0)
    }

    pub(super) fn result(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let subtype = s(v, "subtype").unwrap_or("success");
        let is_error = v.get("is_error").and_then(Value::as_bool).unwrap_or(false);
        let total = v.get("total_cost_usd").and_then(Value::as_f64);
        let failed = subtype != "success" || is_error;
        let queued = v.get("queued_turn_count").and_then(Value::as_u64).unwrap_or(0);
        let terminal = s(v, "terminal_reason").map(|r| clean_text(truncate(r, 64).0));
        let answered = user_message_ids(v);
        // A wakeup's or cron's turn: its result names nothing (V1, spike-v1.md F2).
        let woken = self.woken_origin();
        let origin = match (origin(v.get("origin")), woken) {
            (Value::Null, Some(kind)) if answered.is_empty() => json!({ "kind": kind }),
            (o, _) => o,
        };
        let answered_ids: Vec<String> = answered.iter().filter_map(Value::as_str).map(str::to_string).collect();
        // shape: seconds, milliseconds or RFC 3339, as `loginExpiresAt` (V1 records it).
        let credential_expires = v.get("credential_expires_at").and_then(crate::auth::parse_timestamp);
        let empty = !failed
            && v.get("num_turns").and_then(Value::as_u64) == Some(0)
            && answered.is_empty()
            && v.get("local_command").is_none_or(Value::is_null)
            && s(v, "result").is_none_or(str::is_empty);
        if empty {
            self.blocks.clear();
            self.end_stream_message();
            out.signals.push(Signal::EmptyResult { total_cost_usd: total, queued });
            return;
        }
        let rows = model_usage(v.get("modelUsage"));
        if failed {
            // `terminal_reason` says whether it was interrupted, never the text.
            let aborted = terminal.as_deref().is_some_and(|r| r.starts_with("aborted_"));
            let errors: Vec<String> = v
                .get("errors")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|e| !aborted && !e.trim_start().starts_with(DIAGNOSTIC))
                .map(clean_text)
                .collect();
            let message = if aborted {
                String::new()
            } else if errors.is_empty() {
                s(v, "result").map(|r| clean_text(truncate(r, MAX_RESULT_BYTES).0)).unwrap_or_default()
            } else {
                errors.join("; ")
            };
            let subtype = if subtype == "success" { "api_error" } else { subtype };
            let mut p = json!({ "subtype": subtype, "message": message, "durationMs": v.get("duration_ms"), "numTurns": v.get("num_turns") });
            let named = s(v, "startup_failure_reason").map(|r| clean_text(truncate(r, 64).0));
            let start = self.last_init.is_none() && answered.is_empty() && !aborted;
            if let Some(reason) = named.or_else(|| start_reason(&errors).filter(|_| start).map(str::to_string)) {
                p["startupFailureReason"] = Value::String(reason);
            }
            if start {
                p["startFailed"] = Value::Bool(true);
            }
            let status = v.get("api_error_status").filter(|x| !x.is_null());
            if let Some(status) = status {
                p["apiErrorStatus"] = status.clone();
            }
            if aborted {
                p["interrupted"] = Value::Bool(true);
            } else {
                let status = status.and_then(Value::as_i64);
                let (cause, limit) = self.trouble.of(&Failed { subtype, start, status, message: &message });
                p["cause"] = json!(cause);
                p["limit"] = limit;
            }
            p["terminalReason"] = json!(terminal);
            p["queuedTurns"] = json!(queued);
            p["userMessageIds"] = Value::Array(answered);
            p["origin"] = origin.clone();
            if !rows.is_empty() {
                p["modelUsage"] = Value::Array(rows);
            }
            if let Some(at) = credential_expires {
                p["credentialExpiresAt"] = json!(at.0);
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
                "terminalReason": terminal,
                "queuedTurns": queued,
                "userMessageIds": answered,
                "origin": origin,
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
            if let Some(window) = self.context_window(&rows) {
                p["contextWindow"] = json!(window);
            }
            if !rows.is_empty() {
                p["modelUsage"] = Value::Array(rows);
            }
            if let Some(at) = credential_expires {
                p["credentialExpiresAt"] = json!(at.0);
            }
            out.events.push(self.event(ts, EventKind::TurnCompleted, p));
        }
        self.blocks.clear();
        self.trouble.clear();
        self.end_stream_message();
        let kind = v.get("origin").and_then(|o| s(o, "kind"));
        self.schedule_fired(kind, ts, out);
        out.signals.push(Signal::TurnEnded { failed, total_cost_usd: total, queued, answered: answered_ids });
    }

    pub(super) fn rate_limit(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let info = v.get("rate_limit_info").cloned().unwrap_or(Value::Null);
        let window = s(&info, "rateLimitType").or_else(|| s(&info, "rate_limit_type"));
        let windows = unified_windows(info.get("unifiedWindows"));
        let own = windows.iter().find(|w| w["window"].as_str() == window);
        let from_own = |key: &str| own.map_or(Value::Null, |w| w[key].clone());
        let utilization = info.get("utilization").filter(|u| !u.is_null()).cloned();
        let resets_at = resets_ms(&info).or_else(|| from_own("resetsAt").as_i64());
        self.trouble.rate_limit(s(&info, "status"), resets_at, window);
        out.events.push(self.event(
            ts,
            EventKind::RateLimitUpdated,
            json!({
                "status": s(&info, "status"),
                "resetsAt": resets_at,
                "utilization": utilization.unwrap_or_else(|| from_own("utilization")),
                "rateLimitType": window,
                "errorCode": s(&info, "errorCode"),
                "rateLimits": [],
                "windows": windows,
                "usingExtra": info.get("isUsingOverage").and_then(Value::as_bool).unwrap_or(false),
            }),
        ));
        if s(&info, "errorCode") == Some("credits_required") {
            self.trouble.credits();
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
        assert_eq!(
            ok.signals,
            vec![Signal::TurnEnded { failed: false, total_cost_usd: Some(0.01), queued: 0, answered: vec![] }]
        );
        assert!(p["origin"].is_null(), "no origin named");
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

    /// protocol.md §1.4 (`result`: `terminal_reason`, `queued_turn_count`,
    /// `user_message_uuid(s)`, `modelUsage`) and BT-09.
    #[test]
    fn results_carry_the_queue_the_answered_messages_and_the_model_totals() {
        let mut m = mapper();
        let ok = m.map(&json!({
            "type": "result", "subtype": "success", "is_error": false, "duration_ms": 900, "num_turns": 1, "result": "Done",
            "usage": { "input_tokens": 5, "output_tokens": 187 }, "terminal_reason": "completed", "queued_turn_count": 2,
            "user_message_uuid": "u-1", "user_message_uuids": ["u-1"],
            "modelUsage": { "claude-opus-5-5": { "inputTokens": 900, "outputTokens": 1318, "thinkingTokens": 820,
                "cacheReadInputTokens": 40, "cacheCreationInputTokens": 0, "webSearchRequests": 0, "costUSD": 0.0123,
                "contextWindow": 200000, "maxOutputTokens": 64000, "canonicalModel": "claude-opus-5-5" } }
        }), Timestamp(1));
        let p = &ok.events[0].payload;
        assert_eq!(p["terminalReason"], "completed");
        assert_eq!(p["queuedTurns"], 2);
        assert_eq!(p["userMessageIds"], json!(["u-1"]));
        assert_eq!(
            p["modelUsage"],
            json!([{ "model": "claude-opus-5-5", "inputTokens": 900, "outputTokens": 1318, "thinkingTokens": 820,
                "cacheReadTokens": 40, "cacheWriteTokens": 0, "costUsd": 0.0123, "contextWindow": 200000 }])
        );
        assert_eq!(
            ok.signals,
            vec![Signal::TurnEnded { failed: false, total_cost_usd: None, queued: 2, answered: vec!["u-1".into()] }]
        );
        // An interrupted turn: its reason, and what still waits.
        let cut = m.map(&json!({
            "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["Request was aborted."],
            "terminal_reason": "aborted_streaming", "queued_turn_count": 1, "user_message_uuid": "u-2"
        }), Timestamp(2));
        assert_eq!(cut.events[0].payload["interrupted"], true, "the reason says so, not the text");
        assert_eq!(cut.events[0].payload["message"], "");
        assert_eq!(cut.events[0].payload["terminalReason"], "aborted_streaming");
        assert_eq!(cut.events[0].payload["queuedTurns"], 1);
        assert_eq!(cut.events[0].payload["userMessageIds"], json!(["u-2"]));
        assert_eq!(
            cut.signals,
            vec![Signal::TurnEnded { failed: true, total_cost_usd: None, queued: 1, answered: vec!["u-2".into()] }]
        );
        assert!(cut.events[0].payload.get("modelUsage").is_none(), "it had none");
        // G13: what started the turn.
        let note = m.map(
            &json!({ "type": "result", "subtype": "success", "result": "x", "origin": { "kind": "task-notification", "runId": "r\u{202e}1" } }),
            Timestamp(4),
        );
        assert_eq!(note.events[0].payload["origin"], json!({ "kind": "task-notification", "runId": "r1" }));
        // Before 2.1.330's fields: nothing queued, no reason.
        let old = m.map(&json!({ "type": "result", "subtype": "success", "result": "x" }), Timestamp(3));
        assert_eq!(old.events[0].payload["queuedTurns"], 0);
        assert!(old.events[0].payload["terminalReason"].is_null());
        assert!(old.events[0].payload.get("modelUsage").is_none());
    }
    /// V1 (b1-main:158, b3-background:110): an interrupted turn's result has the running totals
    /// too; `/clear`'s result has none (b1-main:170, an empty object).
    #[test]
    fn a_failed_turn_carries_the_model_totals() {
        let totals = |text: &str| {
            let mut m = mapper();
            let mut out = Vec::new();
            for l in text.lines() {
                let r: Value = serde_json::from_str(l).unwrap();
                if r["dir"] == "out" && r["line"]["type"] == "result" {
                    let mapped = m.map(&r["line"], Timestamp(1));
                    out.extend(mapped.events.into_iter().map(|e| (e.kind, e.payload.get("modelUsage").cloned())));
                }
            }
            out
        };
        let b1 = totals(include_str!("../../../../fixtures/claude/2.1.331/stream/b1-main.ndjson"));
        assert_eq!(b1.len(), 5);
        let (kind, rows) = &b1[2];
        assert_eq!(*kind, EventKind::TurnFailed);
        let row = &rows.as_ref().unwrap()[0];
        assert_eq!((&row["inputTokens"], &row["outputTokens"]), (&json!(16), &json!(722)));
        assert_eq!((&row["cacheWriteTokens"], &row["cacheReadTokens"]), (&json!(17_525), &json!(262_510)));
        assert_eq!(b1[3], (EventKind::TurnCompleted, None), "/clear starts over");
        let b3 = totals(include_str!("../../../../fixtures/claude/2.1.331/stream/b3-background.ndjson"));
        assert_eq!(b3[2].0, EventKind::TurnFailed);
        assert_eq!(b3[2].1.as_ref().unwrap()[0]["outputTokens"], 621);
    }

    /// W3-11 (B2 CLN-13): `credential_expires_at` on success and error results becomes
    /// `credentialExpiresAt` in ms; absent or unreadable, the key is left out.
    #[test]
    fn results_carry_the_login_expiry_when_the_cli_sends_it() {
        let mut m = mapper();
        let iso = m.map(
            &json!({ "type": "result", "subtype": "success", "result": "x", "credential_expires_at": "2026-12-01T10:00:00.000Z" }),
            Timestamp(1),
        );
        assert_eq!(iso.events[0].payload["credentialExpiresAt"], 1_796_119_200_000_i64);
        let secs = m.map(
            &json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["x"], "credential_expires_at": 1_796_119_200 }),
            Timestamp(2),
        );
        assert_eq!(secs.events[0].kind, EventKind::TurnFailed);
        assert_eq!(secs.events[0].payload["credentialExpiresAt"], 1_796_119_200_000_i64);
        for absent in [json!(null), json!("soon"), json!(-5)] {
            let r = m.map(
                &json!({ "type": "result", "subtype": "success", "result": "x", "credential_expires_at": absent }),
                Timestamp(3),
            );
            assert!(r.events[0].payload.get("credentialExpiresAt").is_none(), "{absent}");
        }
        let none = m.map(&json!({ "type": "result", "subtype": "success", "result": "x" }), Timestamp(4));
        assert!(none.events[0].payload.get("credentialExpiresAt").is_none());
    }

    /// F14 (spike-v1.md, a3-resume-missing:2): a refused start names no reason; the errors do.
    #[test]
    fn a_refused_start_takes_its_reason_from_the_errors() {
        let text = include_str!("../../../../fixtures/claude/2.1.331/stream/a3-resume-missing.ndjson");
        let frame: Value = serde_json::from_str(text.lines().nth(1).unwrap()).unwrap();
        let mut m = mapper();
        let out = m.map(&frame["line"], Timestamp(1));
        assert_eq!(kinds(&out), vec![EventKind::TurnFailed]);
        let p = &out.events[0].payload;
        assert_eq!(p["startupFailureReason"], "conversationNotFound");
        assert_eq!(p["startFailed"], true);
        assert!(p["message"].as_str().unwrap().starts_with("No conversation found with session ID"));
        // The CLI's own reason wins; other errors are the message only.
        let own = m.map(&json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["x"], "startup_failure_reason": "org_pin_mismatch" }), Timestamp(2));
        assert_eq!(own.events[0].payload["startupFailureReason"], "org_pin_mismatch");
        let other = m.map(&json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["Disk full"] }), Timestamp(3));
        assert!(other.events[0].payload.get("startupFailureReason").is_none());
        assert_eq!(other.events[0].payload["startFailed"], true);
        // After the first init a failed turn is a failed turn, whatever it says.
        m.map(&json!({ "type": "system", "subtype": "init", "session_id": "s", "model": "m" }), Timestamp(4));
        let turn = m.map(&json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["No conversation found with session ID: x"], "user_message_uuids": ["u"] }), Timestamp(5));
        assert!(turn.events[0].payload.get("startFailed").is_none());
        assert!(turn.events[0].payload.get("startupFailureReason").is_none());
    }

    /// F6 (spike-v1.md, b4-fork:8): the empty result of a resumed conversation is no turn; the
    /// real turn after it is. `/clear`'s result (b1-main:170) names its local command.
    #[test]
    fn an_empty_result_is_no_turn() {
        let turns = |text: &str| {
            let mut m = mapper();
            let mut ended = Vec::new();
            let mut empty = Vec::new();
            for l in text.lines() {
                let r: Value = serde_json::from_str(l).unwrap();
                if r["dir"] != "out" || !r["line"].is_object() {
                    continue;
                }
                let out = m.map(&r["line"], Timestamp(1));
                ended.extend(out.events.into_iter().filter(|e| e.kind == EventKind::TurnCompleted));
                empty.extend(out.signals.into_iter().filter(|s| matches!(s, Signal::EmptyResult { .. })));
            }
            (ended, empty)
        };
        let (ended, empty) = turns(include_str!("../../../../fixtures/claude/2.1.331/stream/b4-fork.ndjson"));
        assert!(
            matches!(&empty[..], [Signal::EmptyResult { total_cost_usd: Some(c), queued: 1 }] if *c > 0.0077),
            "{empty:?}"
        );
        assert_eq!(ended.len(), 1, "the user's turn");
        assert_eq!(ended[0].payload["numTurns"], 2);
        let (ended, empty) = turns(include_str!("../../../../fixtures/claude/2.1.331/stream/b1-main.ndjson"));
        assert!(empty.is_empty(), "/clear is a local command");
        assert!(ended.iter().any(|e| e.payload["numTurns"] == 0));
        // A result with an answered message, or with text, is a turn (`/context`).
        let mut m = mapper();
        for frame in [
            json!({ "type": "result", "subtype": "success", "num_turns": 0, "result": "", "user_message_uuids": ["u1"] }),
            json!({ "type": "result", "subtype": "success", "num_turns": 0, "result": "## Context Usage" }),
        ] {
            assert_eq!(kinds(&m.map(&frame, Timestamp(1))), vec![EventKind::TurnCompleted], "{frame}");
        }
        let failed = json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "num_turns": 0, "errors": ["x"] });
        assert_eq!(kinds(&m.map(&failed, Timestamp(1))), vec![EventKind::TurnFailed]);
    }

    /// F5 (spike-v1.md, b1-main:158, b3-background:110): an interrupted turn's `errors` hold an
    /// internal diagnostic. It never reaches an event; `terminal_reason` decides.
    #[test]
    fn an_interrupted_turn_shows_no_diagnostic_text() {
        let mut seen = 0;
        for text in [
            include_str!("../../../../fixtures/claude/2.1.331/stream/b1-main.ndjson"),
            include_str!("../../../../fixtures/claude/2.1.331/stream/b3-background.ndjson"),
        ] {
            let mut m = mapper();
            for l in text.lines() {
                let r: Value = serde_json::from_str(l).unwrap();
                if r["dir"] != "out" || !r["line"].is_object() {
                    continue;
                }
                for e in m.map(&r["line"], Timestamp(1)).events {
                    assert!(!e.payload.to_string().contains("ede_diagnostic"), "{:?}", e.kind);
                    if e.kind == EventKind::TurnFailed {
                        seen += 1;
                        assert_eq!(e.payload["interrupted"], true);
                        assert_eq!(e.payload["terminalReason"], "aborted_tools");
                        assert_eq!(e.payload["message"], "");
                    }
                }
            }
        }
        assert_eq!(seen, 2);
        // Without an aborted reason: not interrupted, and still no diagnostic.
        let mut m = mapper();
        let other = m.map(
            &json!({ "type": "result", "subtype": "error_during_execution", "is_error": true,
                "errors": ["[ede_diagnostic] result_type=user stop_reason=x", "Disk full"], "terminal_reason": "error" }),
            Timestamp(2),
        );
        assert_eq!(other.events[0].payload["message"], "Disk full");
        assert!(other.events[0].payload.get("interrupted").is_none());
    }

    /// F4 (spike-v1.md, b1-main:21): the plan's windows with their use come only in
    /// `unifiedWindows`; there is no top-level `utilization`.
    #[test]
    fn rate_limits_read_the_unified_windows() {
        let text = include_str!("../../../../fixtures/claude/2.1.331/stream/b1-main.ndjson");
        let frame: Value = text
            .lines()
            .map(|l| serde_json::from_str::<Value>(l).unwrap())
            .find(|r| r["line"]["type"] == "rate_limit_event")
            .unwrap();
        let mut m = mapper();
        let real = m.map(&frame["line"], Timestamp(1));
        assert_eq!(kinds(&real), vec![EventKind::RateLimitUpdated]);
        let p = &real.events[0].payload;
        assert_eq!(p["rateLimitType"], "seven_day");
        assert_eq!(p["utilization"], 0.1, "the window's own figure");
        assert_eq!(p["resetsAt"], 1_800_000_000_000_i64);
        assert_eq!(
            p["windows"],
            json!([{ "window": "seven_day", "utilization": 0.1, "resetsAt": 1_800_000_000_000_i64, "status": "allowed" }])
        );
        assert_eq!(p["usingExtra"], false);
        assert!(!p.to_string().to_lowercase().contains("overage"), "nothing else of the extra usage is kept");
        // Several windows; a top-level figure still wins for its own window.
        let many = m.map(
            &json!({ "type": "rate_limit_event", "rate_limit_info": { "status": "allowed_warning", "rateLimitType": "five_hour", "utilization": 0.91,
                "unifiedWindows": { "five_hour": { "utilization": 0.9, "resetsAt": 1_800_000_100 }, "seven_day\u{202e}": { "utilization": 0.4 }, "odd": 3 } } }),
            Timestamp(2),
        );
        let p = &many.events[0].payload;
        assert_eq!((&p["utilization"], &p["resetsAt"]), (&json!(0.91), &json!(1_800_000_100_000_i64)));
        assert_eq!(p["windows"].as_array().unwrap().len(), 2);
        assert_eq!(
            p["windows"][1],
            json!({ "window": "seven_day", "utilization": 0.4, "resetsAt": null, "status": null })
        );
        // Before 2.1.331: the fields it had.
        let old = m.map(
            &json!({ "type": "rate_limit_event", "rate_limit_info": { "status": "allowed", "resetsAt": 1_800_000_000, "rateLimitType": "seven_day" } }),
            Timestamp(3),
        );
        assert!(old.events[0].payload["utilization"].is_null());
        assert_eq!(old.events[0].payload["windows"], json!([]));
    }

    /// W3-05: the window of the main conversation's model, for the context ring.
    #[test]
    fn a_turn_names_the_window_of_the_main_model() {
        let mut m = mapper();
        let row = |w: u64| json!({ "inputTokens": 1, "outputTokens": 1, "contextWindow": w });
        m.map(&json!({ "type": "assistant", "message": { "id": "a", "model": "claude-opus-5-5", "content": [], "usage": { "input_tokens": 9 } } }), Timestamp(1));
        let two = json!({ "type": "result", "subtype": "success", "result": "x",
            "modelUsage": { "claude-haiku-5-5": row(200_000), "claude-opus-5-5": row(1_000_000) } });
        let ok = m.map(&two, Timestamp(2));
        assert_eq!(ok.events[0].payload["contextWindow"], 1_000_000, "the main model's row, not a subagent's");
        // F9 (V1, b1-main:180-347): plan mode on Haiku plans with Sonnet, then answers with
        // Haiku: the window is the last response's model's.
        m.map(&json!({ "type": "assistant", "message": { "id": "b", "model": "claude-haiku-5-5", "content": [], "usage": { "input_tokens": 9 } } }), Timestamp(3));
        assert_eq!(m.map(&two, Timestamp(4)).events[0].payload["contextWindow"], 200_000);
        // Without a known model: the only row, else nothing.
        let mut fresh = mapper();
        let one = fresh
            .map(&json!({ "type": "result", "subtype": "success", "modelUsage": { "m": row(200_000) } }), Timestamp(3));
        assert_eq!(one.events[0].payload["contextWindow"], 200_000);
        let many = fresh.map(&two, Timestamp(4));
        assert!(many.events[0].payload.get("contextWindow").is_none());
    }
}
