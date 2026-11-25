//! Context and plan usage (W3-05): the replies to `get_context_usage` and `get_usage`, the
//! effort cap of `get_settings`, the `limits` scenario (`rate_limit_event`s near a limit)
//! and the answers to a typed `/context` or `/usage` (an assistant message with the report
//! as text and its structured copy, `context_usage` or `usage_report`).
//!
//! Shapes: `get_context_usage` and `context_usage` from TS:962-1102 and TS:2332-2420,
//! `usage_report` from TS:2420-2480, `get_usage` from protocol.md §1.8 (sdk.d.ts
//! 4610-4680), `rate_limit_event` from protocol.md §1.4. The numbers are the fake's own.

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_EFFORT_CAP", "low|medium|high|xhigh|max", "none", "structured mode: get_settings reports the applied effort capped at this level (as a model or policy cap would)"),
    knob("FAKE_CLAUDE_CONTEXT_USAGE", "refuse", "answers", "structured mode: get_context_usage gets an error response"),
];

/// The context window of the fake's models (`modelUsage.contextWindow`).
const WINDOW: u64 = 200_000;
/// The auto-compact reserve: the threshold is the window less this.
const BUFFER: u64 = 33_000;
/// What the context holds besides the messages (system prompt, tools, MCP, memory, skills,
/// agents), each category's tokens.
const FIXED: &[(&str, &str, u64)] = &[
    ("system_prompt", "System prompt", 3_100),
    ("system_tools", "System tools", 11_800),
    ("mcp_tools", "MCP tools", 410),
    ("memory_files", "Memory files", 812),
    ("skills", "Skills", 600),
    ("custom_agents", "Custom agents", 120),
];

const LEVELS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

/// `level` capped at `FAKE_CLAUDE_EFFORT_CAP` (the effort order of `LEVELS`).
pub(in crate::chat) fn capped(level: String) -> String {
    cap_at(level, std::env::var("FAKE_CLAUDE_EFFORT_CAP").ok().as_deref())
}

fn cap_at(level: String, cap: Option<&str>) -> String {
    let rank = |l: &str| LEVELS.iter().position(|x| *x == l);
    match (cap.map(str::trim).and_then(rank), rank(&level)) {
        (Some(c), Some(l)) if l > c => LEVELS[c].to_string(),
        _ => level,
    }
}

/// An RFC 3339 time `secs` from now (UTC).
fn iso_in(secs: i64) -> String {
    crate::time::iso_from_unix_ms(crate::time::unix_ms() + secs * 1000)
}

impl Chat {
    /// The tokens of the messages so far: the last model call's input, cache and output,
    /// less the fixed prompt the cache holds before them.
    fn message_tokens(&self) -> u64 {
        self.last_context.saturating_sub(FIXED.iter().map(|(_, _, t)| t).sum()).max(1_200)
    }

    /// The `get_context_usage` reply (TS:962-1102): `summary` answers from the last call's
    /// usage; the display fields (`color`, `gridRows`) and `apiUsage` are there for a host
    /// to drop. `detail` is logged.
    pub(in crate::chat) fn context_usage_reply(&self, req: &Value) -> Result<Value, String> {
        log("get_context_usage", json!({ "detail": req.get("detail") }));
        if std::env::var("FAKE_CLAUDE_CONTEXT_USAGE").ok().as_deref().map(str::trim) == Some("refuse") {
            return Err("fake-claude: get_context_usage is not available".into());
        }
        let messages = self.message_tokens();
        let fixed: u64 = FIXED.iter().map(|(_, _, t)| t).sum();
        let total = fixed + messages;
        let mut categories: Vec<Value> = FIXED
            .iter()
            .map(|(id, name, tokens)| json!({ "id": id, "name": name, "tokens": tokens, "color": "#8a8a8a", "kind": "used" }))
            .collect();
        categories.push(
            json!({ "id": "messages", "name": "Messages", "tokens": messages, "color": "#7aa2f7", "kind": "used" }),
        );
        categories.push(json!({ "id": "autocompact_buffer", "name": "Autocompact buffer", "tokens": BUFFER, "color": "#444", "kind": "buffer" }));
        categories.push(json!({ "id": "free_space", "name": "Free space", "tokens": WINDOW.saturating_sub(total + BUFFER), "color": "#222", "kind": "free" }));
        let project = self.s.cwd.join("CLAUDE.md").display().to_string();
        let user = self.s.config_dir.join("CLAUDE.md").display().to_string();
        let claude = self.s.cwd.join(".claude");
        let agent = claude.join("agents").join("reviewer.md").display().to_string();
        let skill = claude.join("skills").join("release-notes").join("SKILL.md").display().to_string();
        Ok(json!({
            "categories": categories,
            "totalTokens": total,
            "maxTokens": WINDOW,
            "rawMaxTokens": WINDOW,
            "percentage": (total * 100 + WINDOW / 2) / WINDOW,
            "gridRows": [[{ "color": "#8a8a8a", "isFilled": true, "categoryName": "System prompt", "tokens": 3_100, "percentage": 1.5, "squareFullness": 1 }]],
            "model": self.s.model,
            "memoryFiles": [
                { "path": project, "type": "Project", "tokens": 612 },
                { "path": user, "type": "User", "tokens": 200 }
            ],
            "mcpTools": [
                { "name": "mcp__issues__search_issues", "serverName": "issues", "tokens": 260, "isLoaded": true },
                { "name": "mcp__issues__create_issue", "serverName": "issues", "tokens": 150, "isLoaded": false }
            ],
            "mcpInstructions": [{ "serverName": "issues", "tokens": 40 }],
            "agents": [{ "agentType": "reviewer", "source": "projectSettings", "path": agent, "tokens": 120 }],
            "skills": {
                "totalSkills": 3, "includedSkills": 2, "tokens": 600,
                "skillFrontmatter": [
                    { "name": "release-notes", "source": "projectSettings", "path": skill, "tokens": 340 },
                    { "name": "issue-kit:triage-plus", "source": "plugin", "pluginName": "issue-kit", "pluginId": "issue-kit@market", "tokens": 260 }
                ]
            },
            "autoCompactThreshold": WINDOW - BUFFER,
            "isAutoCompactEnabled": true,
            "messageBreakdown": { "toolCallTokens": 0, "toolResultTokens": 0, "attachmentTokens": 0, "assistantMessageTokens": messages / 2, "userMessageTokens": messages / 2, "redirectedContextTokens": 0, "unattributedTokens": 0, "toolCallsByType": [], "attachmentsByType": [] },
            "apiUsage": { "input_tokens": 100, "output_tokens": 20, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 40 }
        }))
    }

    /// The `get_usage` reply (protocol.md §1.8): the CLI would call the plan-usage endpoint;
    /// the fake answers from fixed numbers. Logged with `skip_behaviors`.
    pub(in crate::chat) fn usage_reply(&self, req: &Value) -> Value {
        log("get_usage", json!({ "skip_behaviors": req.get("skip_behaviors") }));
        json!({
            "session": { "total_cost_usd": (self.cost_total * 1_000_000.0).round() / 1_000_000.0, "total_api_duration_ms": 900, "total_duration_ms": 1_800, "total_lines_added": 12, "total_lines_removed": 3, "model_usage": {} },
            "subscription_type": "max",
            "rate_limits_available": true,
            "rate_limits": {
                "five_hour": { "utilization": 34.0, "resets_at": iso_in(2 * 3_600) },
                "seven_day": { "utilization": 91.0, "resets_at": iso_in(3 * 86_400) },
                "seven_day_opus": null,
                "model_scoped": [{ "display_name": "Fable", "utilization": 12.0, "resets_at": iso_in(3 * 86_400) }],
                "extra_usage": { "is_enabled": false, "monthly_limit": null, "used_credits": null, "utilization": null }
            },
            "behaviors": { "fake": true }
        })
    }

    /// `limits`: the plan's windows near a limit, one `rate_limit_event` each (protocol.md
    /// §1.4: `resetsAt` in seconds, `utilization` a fraction, absent while allowed). Every
    /// event carries all windows in `unifiedWindows` (V1).
    pub(in crate::chat) fn plan_limits(&mut self, notes: &mut Vec<String>) {
        let now = crate::time::unix_ms() / 1000;
        let windows = json!({
            "five_hour": { "utilization": 0.34, "resetsAt": now + 2 * 3_600, "status": "allowed" },
            "seven_day": { "utilization": 0.91, "resetsAt": now + 3 * 86_400, "status": "allowed_warning" }
        });
        let frames = [
            json!({ "status": "allowed", "resetsAt": now + 2 * 3_600, "rateLimitType": "five_hour", "unifiedWindows": windows }),
            json!({ "status": "allowed_warning", "resetsAt": now + 3 * 86_400, "rateLimitType": "seven_day", "utilization": 0.91, "surpassedThreshold": 0.9, "isUsingOverage": false, "unifiedWindows": windows }),
        ];
        for info in frames {
            let uuid = self.s.uuid();
            emit(
                &json!({ "type": "rate_limit_event", "rate_limit_info": info, "uuid": uuid, "session_id": self.s.session_id }),
            );
        }
        log("rate_limits", json!({ "windows": 2 }));
        notes.push("The plan's limits were reported.".into());
    }

    /// `loginsoon`: the turn's result says the login ends in two days
    /// (`credential_expires_at`, 2.1.318+; W3-11's sign-in expiry warning).
    pub(in crate::chat) fn login_soon(&mut self, acc: &mut Acc, notes: &mut Vec<String>) {
        let hour = 3_600_000;
        let at = (crate::time::unix_ms() + 2 * 24 * hour) / hour * hour;
        acc.credential_expires_ms = Some(at);
        log("login_soon", json!({ "at": at }));
        notes.push("The sign-in ends soon.".into());
    }

    /// The answer to a typed `/context` or `/usage`: one assistant message (the report as
    /// text, its structured copy beside it), then the turn's result. `None` for any other
    /// prompt.
    pub(in crate::chat) fn local_report(&mut self, prompt: &str) -> Option<String> {
        let (text, field, value) = match prompt.trim() {
            "/context" => {
                let reply = self.context_usage_reply(&json!({ "detail": "full" })).ok()?;
                let rows: Vec<String> = reply["categories"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|c| format!("| {} | {} |", c["name"].as_str().unwrap_or(""), c["tokens"]))
                    .collect();
                let text = format!("## Context Usage\n\n| Category | Tokens |\n| --- | --- |\n{}", rows.join("\n"));
                let field = json!({
                    "model": self.s.model,
                    "total_tokens": reply["totalTokens"],
                    "raw_max_tokens": WINDOW,
                    "percentage": reply["percentage"],
                    "categories": reply["categories"].as_array().into_iter().flatten().map(|c| json!({ "name": c["name"], "tokens": c["tokens"], "kind": c["kind"] })).collect::<Vec<_>>(),
                    "mcp_tools": [{ "name": "mcp__issues__search_issues", "server_name": "issues", "tokens": 260 }],
                    "memory_files": reply["memoryFiles"],
                    "agents": [{ "agent_type": "reviewer", "source": "projectSettings", "tokens": 120 }],
                    "skills": [{ "name": "release-notes", "source": "projectSettings", "tokens": 340 }]
                });
                (text, "context_usage", field)
            }
            "/usage" => {
                log("usage_command", json!({}));
                let text = "Current session: 34% used (resets in 2h)\nCurrent week (all models): 91% used".to_string();
                let field = json!({
                    "session": { "total_cost_usd": (self.cost_total * 1_000_000.0).round() / 1_000_000.0, "total_api_duration_ms": 900, "total_duration_ms": 1_800, "total_lines_added": 12, "total_lines_removed": 3, "model_usage": {} },
                    "rate_limits": {
                        "limits": [
                            { "kind": "session", "group": "session", "percent": 34, "resets_at": iso_in(2 * 3_600), "severity": "normal", "is_active": true },
                            { "kind": "weekly_all", "group": "weekly", "percent": 91, "resets_at": iso_in(3 * 86_400), "severity": "warning", "is_active": false },
                            { "kind": "weekly_scoped", "group": "weekly", "percent": 12, "resets_at": null, "scope": { "model": { "display_name": "Fable" } }, "severity": "normal", "is_active": false }
                        ],
                        "extra_usage": null
                    }
                });
                (text, "usage_report", field)
            }
            _ => return None,
        };
        let mut message = self.s.assistant_message(json!([{ "type": "text", "text": text }]), "end_turn", 0);
        // The CLI's own text: no API call, no usage.
        message["model"] = json!("<synthetic>");
        message["usage"] = json!({ "input_tokens": 0, "output_tokens": 0, "cache_creation_input_tokens": 0,
                                   "cache_read_input_tokens": 0 });
        let mut v = json!({ "type": "assistant", "message": message, "parent_tool_use_id": null, "session_id": self.s.session_id, "uuid": self.s.uuid() });
        v[field] = value;
        self.echo(&mut v);
        emit(&v);
        Some(text)
    }
}

#[cfg(test)]
mod tests {
    use super::{FIXED, cap_at};

    #[test]
    fn the_cached_prompt_is_the_fixed_categories() {
        assert_eq!(FIXED.iter().map(|(_, _, t)| t).sum::<u64>(), crate::chat::turn::CACHE_START);
    }

    #[test]
    fn the_effort_cap_lowers_only_higher_levels() {
        assert_eq!(cap_at("max".into(), Some("high")), "high");
        assert_eq!(cap_at("xhigh".into(), Some(" high ")), "high");
        assert_eq!(cap_at("low".into(), Some("high")), "low");
        assert_eq!(cap_at("high".into(), Some("high")), "high");
        assert_eq!(cap_at("max".into(), None), "max");
        assert_eq!(cap_at("max".into(), Some("turbo")), "max", "an unknown cap changes nothing");
    }
}
