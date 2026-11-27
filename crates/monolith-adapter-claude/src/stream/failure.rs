//! Why a turn failed (`turnFailed.cause`), in one word the UI has a line for, and the limit it
//! ran into (`limit`). The facts are the CLI's own: the result's subtype and
//! `api_error_status`, the error code of the turn's last `assistant` message, and the turn's
//! latest `rate_limit_event`. Nothing is read from a sentence but that the prompt is too long,
//! which the CLI reports as an `invalid_request` like any other.

use serde_json::{Value, json};

use super::{clean_text, truncate};

/// A window that refused the turn: when it opens again, and its name.
#[derive(Clone, Debug, PartialEq)]
struct Limit {
    resets_at: Option<i64>,
    window: Option<String>,
}

/// What the running turn has run into so far.
#[derive(Debug, Default)]
pub(super) struct Trouble {
    /// The latest `rate_limit_event` was `rejected`.
    limit: Option<Limit>,
    /// The error code of the main conversation's last message that carried one.
    error: Option<String>,
    /// That message said the prompt is too long.
    too_long: bool,
}

/// The result's side of a failure.
pub(super) struct Failed<'a> {
    pub subtype: &'a str,
    /// Nothing ran: the start was refused.
    pub start: bool,
    pub status: Option<i64>,
    pub message: &'a str,
}

/// The window's name of a plan whose included usage is used up.
const CREDITS: &str = "credits";
/// How the CLI's sentence about a prompt over the context window starts.
const TOO_LONG: &str = "Prompt is too long";

impl Trouble {
    /// A `rate_limit_event`: a later one that lets the request through takes a refusal back.
    pub(super) fn rate_limit(&mut self, status: Option<&str>, resets_at: Option<i64>, window: Option<&str>) {
        self.limit = (status == Some("rejected")).then(|| Limit {
            resets_at,
            window: window.filter(|w| !w.is_empty()).map(|w| clean_text(truncate(w, 64).0)),
        });
    }

    /// The plan's included usage is used up (`credits_required`): no window opens again.
    pub(super) fn credits(&mut self) {
        self.limit = Some(Limit { resets_at: None, window: Some(CREDITS.into()) });
    }

    /// A message of the main conversation the CLI flagged as an error, and its text.
    pub(super) fn error(&mut self, code: &str, text: &str) {
        self.error = Some(code.to_string());
        self.too_long = text.trim_start().starts_with(TOO_LONG);
    }

    /// The next turn starts clean.
    pub(super) fn clear(&mut self) {
        *self = Trouble::default();
    }

    /// `{cause, limit}` of a failed turn that nobody interrupted.
    pub(super) fn of(&self, f: &Failed) -> (&'static str, Value) {
        let error = self.error.as_deref();
        let cause = match (f.subtype, f.status, error) {
            _ if f.start => "start",
            ("error_max_turns", ..) => "maxTurns",
            ("error_max_budget_usd", ..) => "budget",
            (_, Some(401 | 403), _) | (_, _, Some("authentication_failed")) => "auth",
            (_, Some(529), _) | (_, _, Some("overloaded" | "overloaded_error")) => "overloaded",
            (_, Some(429), _) | (_, _, Some("rate_limit" | "billing_error")) => "limit",
            _ if self.limit.is_some() => "limit",
            (_, _, Some("context_full" | "context_window_exceeded" | "prompt_too_long")) => "contextFull",
            (_, _, Some("invalid_request")) if self.too_long => "contextFull",
            _ if f.message.starts_with(TOO_LONG) => "contextFull",
            (_, _, Some("model_not_found")) => "modelNotFound",
            ("api_error", None, None | Some("unknown")) => "network",
            _ => "other",
        };
        let limit = match &self.limit {
            Some(l) if cause == "limit" => json!({ "resetsAt": l.resets_at, "window": l.window }),
            None if cause == "limit" && error == Some("billing_error") => {
                json!({ "resetsAt": null, "window": CREDITS })
            }
            _ => Value::Null,
        };
        (cause, limit)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use serde_json::{Value, json};

    use crate::stream::tests::mapper;
    use crate::stream::*;

    /// A turn: its init, then these frames, then a result with these fields. The `turnFailed`.
    fn failed(frames: &[Value], result: Value) -> Value {
        turn(&mut mapper(), frames, result)
    }

    fn turn(m: &mut StreamMapper, frames: &[Value], result: Value) -> Value {
        m.map(&json!({ "type": "system", "subtype": "init", "session_id": "s", "model": "m" }), Timestamp(1));
        for f in frames {
            m.map(f, Timestamp(2));
        }
        let mut r = json!({ "type": "result", "is_error": true, "num_turns": 1, "user_message_uuids": ["u"] });
        for (k, v) in result.as_object().unwrap() {
            r[k] = v.clone();
        }
        m.map(&r, Timestamp(3)).events.into_iter().find(|e| e.kind == EventKind::TurnFailed).unwrap().payload
    }

    fn api(status: Value) -> Value {
        json!({ "subtype": "success", "result": "API Error", "api_error_status": status })
    }

    fn limits(status: &str, window: &str, resets_at: i64) -> Value {
        json!({ "type": "rate_limit_event", "rate_limit_info": {
            "status": status, "rateLimitType": window, "resetsAt": resets_at } })
    }

    fn says(error: &str, text: &str) -> Value {
        json!({ "type": "assistant", "error": error, "message": {
            "id": "e", "content": [{ "type": "text", "text": text }] } })
    }

    #[test]
    fn a_limit_names_the_window_that_refused_the_turn() {
        let p = failed(&[limits("rejected", "five_hour", 1_800_000_000)], api(json!(429)));
        assert_eq!(p["cause"], "limit");
        assert_eq!(p["limit"], json!({ "resetsAt": 1_800_000_000_000_i64, "window": "five_hour" }));
        // Without the event the CLI said no time.
        let p = failed(&[], api(json!(429)));
        assert_eq!((&p["cause"], &p["limit"]), (&json!("limit"), &Value::Null));
        // The sentence alone, and the event alone.
        let p = failed(&[says("rate_limit", "You've hit your limit")], api(Value::Null));
        assert_eq!(p["cause"], "limit");
        let p = failed(&[limits("rejected", "seven_day", 1_800_000_000)], api(Value::Null));
        assert_eq!((&p["cause"], &p["limit"]["window"]), (&json!("limit"), &json!("seven_day")));
        // The latest of two windows; its reset comes from the unified windows.
        let unified = json!({ "type": "rate_limit_event", "rate_limit_info": {
            "status": "rejected", "rateLimitType": "seven_day_opus",
            "unifiedWindows": { "five_hour": { "resetsAt": 1 }, "seven_day_opus": { "resetsAt": 1_800_000_500 } } } });
        let p = failed(&[limits("rejected", "five_hour", 1_800_000_000), unified], api(json!(429)));
        assert_eq!(p["limit"], json!({ "resetsAt": 1_800_000_500_000_i64, "window": "seven_day_opus" }));
        // A later event that lets the request through takes it back.
        let p = failed(
            &[limits("rejected", "five_hour", 1_800_000_000), limits("allowed", "five_hour", 1_800_000_000)],
            api(json!(500)),
        );
        assert_eq!((&p["cause"], &p["limit"]), (&json!("other"), &Value::Null));
    }

    #[test]
    fn used_up_credits_are_a_limit_without_a_time() {
        let credits = json!({ "type": "rate_limit_event", "rate_limit_info": {
            "status": "rejected", "rateLimitType": "seven_day", "resetsAt": 1_800_000_000, "errorCode": "credits_required" } });
        let want = json!({ "resetsAt": null, "window": "credits" });
        assert_eq!(failed(&[credits], api(json!(429)))["limit"], want);
        let p = failed(&[says("billing_error", "Your credit balance is too low")], api(json!(400)));
        assert_eq!((&p["cause"], &p["limit"]), (&json!("limit"), &want));
    }

    #[test]
    fn each_failure_has_one_cause() {
        let long = "Prompt is too long";
        for (frames, result, want) in [
            (vec![], api(json!(401)), "auth"),
            (vec![], api(json!(403)), "auth"),
            (vec![says("authentication_failed", "Please run /login")], api(Value::Null), "auth"),
            (vec![], api(json!(529)), "overloaded"),
            (vec![says("overloaded_error", "Overloaded")], api(Value::Null), "overloaded"),
            (vec![says("invalid_request", long)], api(json!(400)), "contextFull"),
            (vec![says("invalid_request", "Image is too large")], api(json!(400)), "other"),
            (vec![], json!({ "subtype": "success", "result": long, "api_error_status": 400 }), "contextFull"),
            (vec![says("model_not_found", "It may not exist")], api(json!(404)), "modelNotFound"),
            (vec![], api(Value::Null), "network"),
            (vec![says("unknown", "API Error: Connection error.")], api(Value::Null), "network"),
            (vec![says("server_error", "API Error: 500")], api(Value::Null), "other"),
            (vec![], api(json!(500)), "other"),
            (vec![], json!({ "subtype": "error_max_turns", "errors": ["Reached 3"] }), "maxTurns"),
            (vec![], json!({ "subtype": "error_max_budget_usd", "errors": ["Reached $1"] }), "budget"),
            (vec![], json!({ "subtype": "error_during_execution", "errors": ["Disk full"] }), "other"),
        ] {
            let p = failed(&frames, result.clone());
            assert_eq!(p["cause"], want, "{result}");
            assert!(p["limit"].is_null(), "{result}");
        }
        // A start that was refused: no init came, and no message was answered.
        let start = mapper().map(
            &json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["x"] }),
            Timestamp(1),
        );
        assert_eq!(start.events[0].payload["cause"], "start");
    }

    #[test]
    fn an_interrupted_turn_failed_of_nothing_and_the_next_starts_clean() {
        let mut m = mapper();
        let aborted =
            json!({ "subtype": "error_during_execution", "errors": ["x"], "terminal_reason": "aborted_tools" });
        let p = turn(&mut m, &[limits("rejected", "five_hour", 1_800_000_000)], aborted);
        assert_eq!(p["interrupted"], true);
        assert!(p.get("cause").is_none() && p.get("limit").is_none());
        // What that turn ran into is not the next one's.
        assert_eq!(turn(&mut m, &[], api(json!(500)))["cause"], "other");
        let mut later = json!({ "cause": "limit", "limit": { "resetsAt": 1 }, "message": "x" });
        interrupted(&mut later);
        assert_eq!(later, json!({ "interrupted": true, "message": "x" }));
    }

    #[test]
    fn an_error_sentence_is_marked_and_a_subagents_is_not_the_turns() {
        let mut m = mapper();
        let out = m.map(&says("rate_limit", "You've hit your limit"), Timestamp(1));
        let warning = &out.events[0];
        assert_eq!((&warning.kind, &warning.payload["folded"]), (&EventKind::Warning, &json!(true)));
        assert_eq!(out.events[1].kind, EventKind::AgentText);
        assert_eq!(out.events[1].payload["apiError"], "rate_limit");
        let plain = m.map(
            &json!({ "type": "assistant", "message": { "id": "a", "content": [{ "type": "text", "text": "Done" }] } }),
            Timestamp(2),
        );
        assert!(plain.events[0].payload.get("apiError").is_none());
        let mut inside = says("rate_limit", "You've hit your limit");
        inside["parent_tool_use_id"] = json!("t1");
        assert_eq!(failed(&[inside], api(json!(500)))["cause"], "other");
    }
}
