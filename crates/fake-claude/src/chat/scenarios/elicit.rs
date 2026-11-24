//! `elicit`: an MCP server asks the user (form mode; with `link` in the prompt, URL mode).
//! As in Claude Code (protocol.md §1.5, P22; sdk.d.ts:4217-4243): an Elicitation hook
//! answers first; when no hook settles it and a stdio host is present, the CLI sends an
//! `elicitation` control request and waits for `{action, content?}`; without either it
//! declines. A URL-mode request the host accepted is confirmed later by
//! `system/elicitation_complete` (sdk.d.ts:5706-5713). An interrupt or the end of input
//! withdraws an open request (`control_cancel_request`).
//!
//! `FAKE_CLAUDE_ELICIT_COMPLETE=early` sends the URL request's `elicitation_complete` while
//! the request is still open (the user finished in the browser before answering) and stops
//! waiting for the host: the request is settled by the server.
// shape: whether the real CLI settles an open request itself on `elicitation_complete`
// (the TS SDK lets a handler send no response at all, sdk.mjs `suppressControlResponse`)
// is a V2 question (W3-09, Q17).

use std::sync::mpsc::RecvTimeoutError;
use std::time::Duration;

use serde_json::{Value, json};

use crate::chat::{Chat, Stop, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_ELICIT_COMPLETE", "after|early", "after", "structured mode: a URL-mode `elicit link` sends system/elicitation_complete after the host accepts (after), or while the request is still open, settling it (early)"),
];

/// The server the fake's elicitations come from.
const SERVER: &str = "fake-mcp";

impl Chat {
    pub(super) fn elicit(&mut self, lower: &str, notes: &mut Vec<String>) -> Result<(), Stop> {
        let url_mode = lower.contains("link");
        let id = format!("elic-{}", self.s.uuid());
        let mut hook = json!({ "mcp_server_name": SERVER, "message": "Pick a color", "mode": "form",
            "requested_schema": schema() });
        if url_mode {
            hook = json!({ "mcp_server_name": SERVER, "message": "Connect your fake tracker account", "mode": "url",
                "url": "https://tracker.example.com/connect?state=fake-state", "elicitation_id": id });
        }
        // An Elicitation hook first (the bridge's, when the host registered it).
        let outs = self.s.fire("Elicitation", hook.clone());
        let hooked = outs.iter().filter_map(|o| serde_json::from_str::<Value>(o.stdout.trim()).ok()).find_map(|v| {
            v.get("hookSpecificOutput").and_then(|h| h.get("action")).and_then(Value::as_str).map(str::to_string)
        });
        let action = match hooked {
            Some(action) => {
                log("elicitation_answer", json!({ "action": action, "route": "hook" }));
                action
            }
            None if self.stdio_host => self.elicit_stdio(&id, hook, url_mode)?,
            None => {
                log("elicitation_answer", json!({ "action": "decline", "route": "none" }));
                "decline".to_string()
            }
        };
        if url_mode && action == "accept" && std::env::var("FAKE_CLAUDE_ELICIT_COMPLETE").as_deref() != Ok("early") {
            self.pause(self.delay.max(Duration::from_millis(30)))?;
            emit(&complete(&id, &self.s.session_id));
            log("elicitation_complete", json!({ "early": false }));
        }
        notes.push(format!("The elicitation was answered with {action}."));
        Ok(())
    }

    /// The `elicitation` control request to the stdio host, and its answer.
    fn elicit_stdio(&mut self, elicitation_id: &str, hook: Value, url_mode: bool) -> Result<String, Stop> {
        let id = format!("elicit-{}", self.s.uuid());
        let mut request = hook;
        request["subtype"] = json!("elicitation");
        if url_mode {
            request["title"] = json!("Connect Fake Tracker");
            request["display_name"] = json!("Fake Tracker");
            request["description"] = json!("Opens the tracker's sign-in page");
        } else {
            // The server's own order (the schema's keys come sorted).
            request["property_order"] = json!(["shade", "color"]);
        }
        self.session_state("requires_action");
        emit(&json!({ "type": "control_request", "request_id": id, "request": request }));
        let early = url_mode && std::env::var("FAKE_CLAUDE_ELICIT_COMPLETE").as_deref() == Ok("early");
        if early {
            self.pause(self.delay.max(Duration::from_millis(30)))?;
            emit(&complete(elicitation_id, &self.s.session_id));
            log("elicitation_complete", json!({ "early": true }));
            log("elicitation_answer", json!({ "action": "completed", "route": "stdio" }));
            self.session_state("running");
            return Ok("completed".into());
        }
        let answer = self.wait_elicitation(&id);
        self.session_state("running");
        let r = answer?;
        let resp = r.get("response").cloned().unwrap_or(Value::Null);
        let action = resp.get("action").and_then(Value::as_str).unwrap_or("").to_string();
        let content = resp.get("content").and_then(Value::as_object);
        log(
            "elicitation_answer",
            json!({
                "action": action,
                "route": "stdio",
                "subtype": r.get("subtype"),
                "keys": resp.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                "content_keys": content.map(|c| c.keys().cloned().collect::<Vec<_>>()),
                "content": content.cloned(),
            }),
        );
        Ok(if action.is_empty() { "cancel".into() } else { action })
    }

    /// Waits for the host's `control_response` to `id`; an interrupt or the end of input
    /// withdraws the request.
    fn wait_elicitation(&mut self, id: &str) -> Result<Value, Stop> {
        loop {
            if let Some(r) = self.responses.remove(id) {
                return Ok(r);
            }
            if self.interrupted || self.eof {
                emit(&json!({ "type": "control_cancel_request", "request_id": id }));
                log("elicitation_cancelled", json!({}));
                return Err(if self.interrupted { Stop::Interrupted } else { Stop::Eof });
            }
            match self.rx.recv_timeout(Duration::from_millis(20)) {
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => self.eof = true,
            }
        }
    }
}

/// The form: a free-text color and a shade from a list.
fn schema() -> Value {
    json!({ "type": "object", "properties": {
        "color": { "type": "string", "title": "Color" },
        "shade": { "type": "string", "title": "Shade", "enum": ["light", "dark"] }
    } })
}

fn complete(elicitation_id: &str, session_id: &str) -> Value {
    json!({ "type": "system", "subtype": "elicitation_complete", "mcp_server_name": SERVER,
        "elicitation_id": elicitation_id, "uuid": format!("{elicitation_id}-done"), "session_id": session_id })
}
