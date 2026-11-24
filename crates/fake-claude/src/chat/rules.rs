//! `list_permission_rules` (W3-07): the session's live rules, as `/permissions` lists them.
//! fake-claude reads no user, project or local settings, so its rules are the command line's
//! and the host's answers: `--settings` `permissions` (source `flagSettings`, read-only),
//! `--disallowedTools` (`cliArg`, this session), and the rules and folders the host granted
//! on `can_use_tool` answers (`updatedPermissions`: `session` grants live in the process,
//! other destinations count as saved). `--add-dir` folders are the workspace folders
//! (`cliArg`).
//!
//! `FAKE_CLAUDE_PERMISSION_RULES` adds what a real profile may show: `managed` (policy rules
//! and `managedOnly`, the other files' rules not in effect), `errors` (a skipped settings
//! file), `withheld` (the cut answer of a connection that stores its answers), `hidden` (a
//! rule with a bidi control), `many` (600 rules), or `refuse` (an error response).
// shape: sdk.d.ts:5125-5137, 5350-5373, 6141-6175 (@anthropic-ai/claude-agent-sdk 0.3.330);
// V2 confirms the real CLI's answer with session grants present (cli-features §9 item 9).

use serde_json::{Value, json};

use crate::chat::Chat;
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_PERMISSION_RULES", "<item,...>: managed, errors, withheld, hidden, many, refuse", "none", "structured mode: what list_permission_rules adds to the command line's and the host's rules (policy rules with managedOnly, a skipped settings file, the withheld cut, a rule with a bidi control, 600 rules), or an error response (refuse)"),
];

/// A rule string from an `updatedPermissions` rule value (`{toolName, ruleContent?}`).
fn rule_text(r: &Value) -> Option<String> {
    let tool = r.get("toolName").and_then(Value::as_str)?;
    Some(match r.get("ruleContent").and_then(Value::as_str) {
        Some(c) => format!("{tool}({c})"),
        None => tool.to_string(),
    })
}

/// The CLI's plain-language reading of a Bash rule: `Bash(<prefix>:*)` (2.1.331 writes
/// `Bash(<prefix> *)`) and `Bash(<command>)`. The prefix ends with its space (V1, b1-main:148).
fn description(rule: &str) -> Value {
    let Some(content) = rule.strip_prefix("Bash(").and_then(|r| r.strip_suffix(')')) else { return Value::Null };
    match content.strip_suffix(":*").or_else(|| content.strip_suffix(" *")) {
        Some(prefix) => json!({ "prefix": "Any Bash command starting with ", "emphasis": prefix }),
        None => json!({ "prefix": "The Bash command ", "emphasis": content }),
    }
}

fn entry(behavior: &str, source: &str, rule: &str, editability: &str) -> Value {
    let mut e = json!({ "behavior": behavior, "source": source, "rule": rule, "editability": editability });
    let d = description(rule);
    if !d.is_null() {
        e["description"] = d;
    }
    e
}

fn editability(destination: &str) -> &'static str {
    match destination {
        "userSettings" | "projectSettings" | "localSettings" => "persistent",
        "session" | "cliArg" => "session",
        _ => "readonly",
    }
}

impl Chat {
    /// Keeps what an allowed `can_use_tool` answer granted (`updatedPermissions`).
    pub(super) fn record_grants(&mut self, permissions: &[Value]) {
        for p in permissions {
            let destination = p.get("destination").and_then(Value::as_str).unwrap_or("session").to_string();
            match p.get("type").and_then(Value::as_str) {
                Some("addRules") => {
                    let behavior = p.get("behavior").and_then(Value::as_str).unwrap_or("allow").to_string();
                    for r in p.get("rules").and_then(Value::as_array).into_iter().flatten() {
                        if let Some(rule) = rule_text(r) {
                            self.granted.push(entry(&behavior, &destination, &rule, editability(&destination)));
                        }
                    }
                }
                Some("addDirectories") => {
                    for d in p.get("directories").and_then(Value::as_array).into_iter().flatten() {
                        if let Some(path) = d.as_str() {
                            self.granted_dirs.push(json!({ "path": path, "source": destination }));
                        }
                    }
                }
                _ => {}
            }
        }
    }

    /// The answer to `list_permission_rules`.
    pub(super) fn permission_rules_reply(&self) -> Result<Value, String> {
        let knob = std::env::var("FAKE_CLAUDE_PERMISSION_RULES").unwrap_or_default();
        let has = |item: &str| knob.split(',').map(str::trim).any(|i| i == item);
        log("list_permission_rules", json!({ "knob": knob, "granted": self.granted.len() }));
        if has("refuse") {
            return Err("fake-claude: list_permission_rules is not available".into());
        }
        let managed = has("managed");
        let mut rules: Vec<Value> = Vec::new();
        if managed {
            rules.push(entry("allow", "policySettings", "WebFetch(domain:docs.example.com)", "readonly"));
            rules.push(entry("deny", "policySettings", "Bash(curl:*)", "readonly"));
        }
        let perms = self.s.settings.get("permissions").and_then(Value::as_object);
        for behavior in ["allow", "ask", "deny"] {
            for r in perms.and_then(|p| p.get(behavior)).and_then(Value::as_array).into_iter().flatten() {
                if let Some(rule) = r.as_str() {
                    rules.push(entry(behavior, "flagSettings", rule, "readonly"));
                }
            }
        }
        for rule in &self.s.disallowed_tools {
            rules.push(entry("deny", "cliArg", rule, "session"));
        }
        for g in &self.granted {
            let mut g = g.clone();
            if managed && g["editability"] == "persistent" {
                g["notInEffect"] = json!(true);
            }
            rules.push(g);
        }
        if has("hidden") {
            rules.push(entry("allow", "localSettings", "Bash(echo safe\u{202e}txt.exe)", "persistent"));
        }
        if has("many") {
            for i in 0..600 {
                rules.push(entry("allow", "userSettings", &format!("Bash(task-{i}:*)"), "persistent"));
            }
        }
        let mut dirs: Vec<Value> = self.add_dirs.iter().map(|d| json!({ "path": d, "source": "cliArg" })).collect();
        dirs.extend(self.granted_dirs.iter().cloned());
        let withheld = has("withheld");
        let mut state = json!({
            "rules": rules,
            "workspaceDirectories": if withheld { json!([]) } else { json!(dirs) },
            "originalCwd": if withheld { String::new() } else { self.s.cwd.to_string_lossy().into_owned() },
            "managedOnly": managed,
        });
        if has("errors") {
            let file = self.s.cwd.join(".claude").join("settings.json");
            state["errors"] = json!([{ "file": file.to_string_lossy(), "path": "permissions.allow", "message": "Expected array, received string" }]);
        }
        if withheld {
            state["withheld"] = json!(true);
        }
        Ok(json!({ "state": state }))
    }
}
