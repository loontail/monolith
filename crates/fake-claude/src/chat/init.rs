//! The `system/init` frame and the `initialize` control response.

use serde_json::{Value, json};

use super::{Chat, emit};
use crate::knobs::{Knob, knob};

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_CAPABILITIES", "<a,b,...> (empty: none)", "interrupt_receipt_v1", "structured mode: replaces the `capabilities` list of system/init"),
];

/// The `capabilities` of `system/init` when `FAKE_CLAUDE_CAPABILITIES` is unset.
const DEFAULT_CAPABILITIES: &[&str] = &["interrupt_receipt_v1"];

/// `FAKE_CLAUDE_CAPABILITIES`: unset gives the default list; a value gives its
/// comma-separated items, trimmed, with empty items dropped (an empty value gives `[]`).
fn capabilities(var: Option<&str>) -> Vec<String> {
    match var {
        None => DEFAULT_CAPABILITIES.iter().map(|c| (*c).to_string()).collect(),
        Some(list) => list.split(',').map(str::trim).filter(|c| !c.is_empty()).map(str::to_string).collect(),
    }
}

/// The model catalog `initialize` reports (shapes of `ModelInfo`, sdk.d.ts 0.3.330).
fn catalog(default_model: &str) -> Value {
    let all = json!(["low", "medium", "high", "xhigh", "max"]);
    json!([
        { "value": "default", "resolvedModel": default_model, "displayName": "Default (recommended)",
          "description": "Your account's default model", "supportsEffort": true, "supportedEffortLevels": all,
          "supportsAdaptiveThinking": true, "supportsFastMode": false, "supportsAutoMode": true },
        { "value": "fable", "resolvedModel": "claude-fable-5-2", "displayName": "Fable 5.2",
          "description": "For the hardest, longest-running tasks · may use usage credits", "supportsEffort": true,
          "supportedEffortLevels": all, "supportsAdaptiveThinking": true, "supportsFastMode": true, "supportsAutoMode": true },
        { "value": "opus", "resolvedModel": "claude-opus-5-5", "displayName": "Opus 5.5",
          "description": "Complex reasoning and coding", "supportsEffort": true, "supportedEffortLevels": all,
          "supportsAdaptiveThinking": true, "supportsFastMode": true, "supportsAutoMode": true },
        { "value": "sonnet", "resolvedModel": "claude-sonnet-5-5", "displayName": "Sonnet 5.5",
          "description": "Everyday coding", "supportsEffort": true, "supportedEffortLevels": all,
          "supportsAdaptiveThinking": true, "supportsFastMode": false, "supportsAutoMode": true },
        { "value": "haiku", "resolvedModel": "claude-haiku-5-5", "displayName": "Haiku 5.5",
          "description": "Quick, simple tasks", "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high"],
          "supportsAdaptiveThinking": true, "supportsFastMode": false, "supportsAutoMode": false }
    ])
}

impl Chat {
    pub(super) fn emit_init(&mut self) {
        self.init_sent = true;
        let plugins: Vec<Value> =
            self.s.plugins.iter().map(|p| json!({ "name": p.name, "path": p.root.to_string_lossy() })).collect();
        let mut tools = self.s.tools();
        if self.stdio_host {
            tools.extend(["AskUserQuestion".to_string(), "ExitPlanMode".to_string()]);
        }
        emit(&json!({
            "type": "system",
            "subtype": "init",
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id,
            "apiKeySource": self.api_key_source,
            "claude_code_version": self.s.version,
            "cwd": self.s.cwd.to_string_lossy(),
            "tools": tools,
            "mcp_servers": [{ "name": "fake-mcp", "status": "connected" }],
            "model": self.s.model,
            "permissionMode": self.s.permission_mode,
            "slash_commands": ["clear", "compact", "context", "cost"],
            "output_style": "default",
            "agents": ["general-purpose", "Explore"],
            "skills": [],
            "plugins": plugins,
            "capabilities": capabilities(std::env::var("FAKE_CLAUDE_CAPABILITIES").ok().as_deref())
        }));
    }

    /// The `response` of a successful `initialize` control request.
    pub(super) fn initialize_response(&self) -> Value {
        json!({
            "commands": [
                { "name": "clear", "description": "Clear the conversation", "argumentHint": "" },
                { "name": "compact", "description": "Compact the conversation", "argumentHint": "[instructions]" },
                { "name": "review", "description": "Review a pull request", "argumentHint": "<pr>" }
            ],
            "agents": [],
            "output_style": "default",
            "available_output_styles": ["default"],
            "models": catalog(&self.s.model),
            "account": { "email": "someone@example.invalid", "subscriptionType": "max", "apiKeySource": self.api_key_source },
            "fast_mode_state": "off",
            "fast_mode_disabled_reason": "sdk_opt_in_required",
            "claude_code_version": self.s.version
        })
    }
}

#[cfg(test)]
mod tests {
    use super::capabilities;

    #[test]
    fn capabilities_knob_replaces_the_init_list() {
        assert_eq!(capabilities(None), ["interrupt_receipt_v1"]);
        assert!(capabilities(Some("")).is_empty());
        assert!(capabilities(Some(" , ,")).is_empty());
        assert_eq!(capabilities(Some("mcp_resources_v1")), ["mcp_resources_v1"]);
        assert_eq!(
            capabilities(Some(" interrupt_receipt_v1 ,, mcp_resources_v1 ,")),
            ["interrupt_receipt_v1", "mcp_resources_v1"]
        );
    }
}
