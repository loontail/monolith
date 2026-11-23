//! The `system/init` frame and the `initialize` control response.

use serde_json::{Value, json};

use super::{Chat, emit};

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
            "capabilities": ["interrupt_receipt_v1"]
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
