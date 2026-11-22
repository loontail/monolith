//! What a simulated turn does, decided from the prompt text (case-insensitive):
//!
//! - contains `tool`: one Bash call (`echo fake-claude`) with PreToolUse / PostToolUse;
//! - contains `perm`: the same call needs permission (PermissionRequest + dialog);
//! - contains `apierror`: the turn fails with an API error (StopFailure, no Stop);
//! - anything else: a plain text reply.
//!
//! Reply text is deterministic for a given seed.

use serde_json::{Value, json};

use crate::rng::Rng;

#[derive(Debug, Clone)]
pub struct ToolPlan {
    pub name: String,
    pub input: Value,
    pub needs_permission: bool,
    pub output: String,
    pub tool_use_id: String,
}

impl ToolPlan {
    pub fn label(&self) -> String {
        let cmd = self.input.get("command").and_then(Value::as_str).unwrap_or("");
        format!("{}({cmd})", self.name)
    }

    pub fn response(&self) -> Value {
        json!({ "stdout": format!("{}\n", self.output), "stderr": "", "interrupted": false, "isImage": false })
    }

    /// The suggestion the CLI would attach to PermissionRequest for this call.
    pub fn suggestions(&self) -> Value {
        let cmd = self.input.get("command").and_then(Value::as_str).unwrap_or("");
        json!([{
            "type": "addRules",
            "rules": [{ "toolName": self.name, "ruleContent": cmd }],
            "behavior": "allow",
            "destination": "localSettings"
        }])
    }
}

#[derive(Debug, Clone)]
pub struct Plan {
    /// Text of the assistant message that carries the tool call.
    pub intro: Option<String>,
    pub tool: Option<ToolPlan>,
    /// The closing reply when the tool ran (or no tool was used).
    pub reply: String,
    pub api_error: bool,
}

pub const API_ERROR_TEXT: &str = "API Error: 500 {\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"fake-claude simulated failure\"}}";

const WORDS: &[&str] = &[
    "amber", "binary", "canvas", "delta", "ember", "fabric", "garden", "harbor", "island", "jigsaw", "kernel",
    "lantern", "meadow", "needle", "orbit", "pepper", "quartz", "ribbon", "saddle", "timber", "umbrella", "velvet",
    "window", "yonder", "zephyr", "anchor", "bridge", "cobalt", "domain", "engine", "falcon", "glacier",
];

pub fn plan(prompt: &str, rng: &mut Rng) -> Plan {
    let lower = prompt.to_lowercase();
    let tool = (lower.contains("tool") || lower.contains("perm")).then(|| ToolPlan {
        name: "Bash".into(),
        input: json!({ "command": "echo fake-claude", "description": "Print a test line" }),
        needs_permission: lower.contains("perm"),
        output: "fake-claude".into(),
        tool_use_id: format!("toolu_fake_{}", rng.hex(20)),
    });
    let intro = tool.as_ref().map(|_| "I'll run a quick command to check.".to_string());
    let reply = reply_text(prompt, tool.is_some(), rng);
    Plan { intro, tool, reply, api_error: lower.contains("apierror") }
}

fn reply_text(prompt: &str, used_tool: bool, rng: &mut Rng) -> String {
    let short: String = prompt.chars().take(60).map(|c| if c.is_control() { ' ' } else { c }).collect();
    let mut lines = vec![format!("Fake reply to: \"{}\"", short.trim())];
    if used_tool {
        lines.push("The command printed `fake-claude`.".into());
    }
    lines.push(sentence(rng));
    lines.push(sentence(rng));
    lines.join("\n")
}

pub fn denied_text(tool: &ToolPlan, message: &str) -> String {
    let why = if message.trim().is_empty() { "no reason given".to_string() } else { message.trim().to_string() };
    format!("The {} call was denied: {why}\nI'll stop here and wait for further instructions.", tool.name)
}

/// A sentence of 6-10 filler words.
pub fn sentence(rng: &mut Rng) -> String {
    let n = 6 + rng.below(5) as usize;
    let mut words: Vec<String> = (0..n).map(|_| WORDS[rng.below(WORDS.len() as u64) as usize].to_string()).collect();
    if let Some(first) = words.first_mut() {
        let mut c = first.chars();
        if let Some(f) = c.next() {
            *first = f.to_uppercase().collect::<String>() + c.as_str();
        }
    }
    words.join(" ") + "."
}

/// Rough token count used for the simulated usage numbers.
pub fn tokens(text: &str) -> u64 {
    text.len() as u64 / 4 + 1
}
