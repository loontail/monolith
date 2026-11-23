//! `elicit`: an MCP elicitation through the Elicitation hook (no stream frames).

use serde_json::{Value, json};

use crate::chat::Chat;
use crate::log::log;

impl Chat {
    pub(super) fn elicit(&mut self, notes: &mut Vec<String>) {
        let outs = self.s.fire(
            "Elicitation",
            json!({ "mcp_server_name": "fake-mcp", "message": "Pick a color", "mode": "form", "requested_schema": { "type": "object", "properties": { "color": { "type": "string" } } } }),
        );
        let action = outs
            .iter()
            .filter_map(|o| serde_json::from_str::<Value>(o.stdout.trim()).ok())
            .find_map(|v| {
                v.get("hookSpecificOutput").and_then(|h| h.get("action")).and_then(Value::as_str).map(str::to_string)
            })
            .unwrap_or_else(|| "cancel".into());
        log("elicitation_answer", json!({ "action": action }));
        notes.push(format!("The elicitation was answered with {action}."));
    }
}
