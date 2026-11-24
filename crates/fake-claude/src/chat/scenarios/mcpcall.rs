//! `mcpcall`: a call of the plugin MCP server's tool `mcp__plugin_issue-kit_tracker__search`
//! (W3-02a: the host names the call's server from `mcp_status`'s tool lists, which a
//! first-segment split gets wrong for `plugin:<plugin>:<server>`). It runs when the server
//! `plugin:issue-kit:tracker` is connected (`FAKE_CLAUDE_MCP=mixed`, or `pending` once it
//! settled); disabled, pending or absent, the call gets the CLI's unknown-tool error.
//!
//! shape: the error text "No such tool available: <name>" is the CLI's for a tool it does
//! not offer (unverified for a disabled or pending server, V2); the result's
//! `tool_use_result` follows the MCP shape of `screenshot` (`{content}`).

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

/// The tool as the model calls it: `mcp__<server, [A-Za-z0-9_-] kept>__<tool>`.
const TOOL: &str = "mcp__plugin_issue-kit_tracker__search";
const SERVER: &str = "plugin:issue-kit:tracker";

impl Chat {
    pub(super) fn mcp_call(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "query": "bridge" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": TOOL, "input": input })],
            "tool_use",
            1,
        )?;
        if !self.mcp.connected(SERVER) {
            self.tool_result(&id, json!(format!("No such tool available: {TOOL}")), true, None, Value::Null);
            notes.push("The tracker's search tool was not available.".into());
            return Ok(());
        }
        self.tool_started(&id, TOOL);
        self.pause(self.delay)?;
        let content = json!([{ "type": "text", "text": "2 results" }]);
        self.tool_result(&id, content.clone(), false, None, json!({ "content": content }));
        notes.push("The tracker found 2 results for \"bridge\".".into());
        Ok(())
    }
}
