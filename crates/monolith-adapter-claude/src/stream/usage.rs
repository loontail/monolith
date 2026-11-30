//! The CLI's usage reports as bounded projections: the context breakdown
//! (`get_context_usage {detail:"summary"}` and the
//! `context_usage` of a `/context` answer), the `/usage` answer's `usage_report`, and the
//! plan usage of `get_usage`.
//!
//! Each projection keeps the fields the Context panel and the report tables show, cleaned and
//! capped, and drops the rest unread: display fields (`color`, `gridRows`), `apiUsage`, the
//! usage-credits spend (`extra_usage`) and anything new. The two context shapes (camelCase
//! from the control request, snake_case on the assistant message) map to one; only the
//! control request's carries the message breakdown.

use serde_json::{Map, Value, json};

use super::{clean_text, truncate};

/// Rows kept per list (categories, files, tools, agents, skills, limits).
pub const MAX_ROWS: usize = 200;
/// Bytes kept of a name or label.
const MAX_NAME: usize = 200;
/// Bytes kept of a path.
const MAX_PATH: usize = 1024;

/// The first key of `keys` that `v` has (camelCase, then snake_case).
fn pick<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter().find_map(|k| v.get(*k)).filter(|x| !x.is_null())
}

fn text(v: &Value, keys: &[&str], max: usize) -> Option<String> {
    pick(v, keys).and_then(Value::as_str).map(|s| clean_text(truncate(s, max).0))
}

fn count(v: &Value, keys: &[&str]) -> Option<u64> {
    pick(v, keys)
        .and_then(|x| x.as_u64().or_else(|| x.as_f64().filter(|f| f.is_finite() && *f >= 0.0).map(|f| f as u64)))
}

fn number(v: &Value, keys: &[&str]) -> Option<f64> {
    pick(v, keys).and_then(Value::as_f64).filter(|f| f.is_finite())
}

fn rows<'a>(v: &'a Value, keys: &[&str]) -> impl Iterator<Item = &'a Value> {
    pick(v, keys).and_then(Value::as_array).into_iter().flatten().filter(|r| r.is_object()).take(MAX_ROWS)
}

/// Sets `key` when `value` is not null.
fn put(m: &mut Map<String, Value>, key: &str, value: Value) {
    if !value.is_null() {
        m.insert(key.to_string(), value);
    }
}

/// A time the CLI reports: Unix seconds or milliseconds, or an RFC 3339 string; Unix
/// milliseconds, or `None`.
pub fn time_ms(v: Option<&Value>) -> Option<i64> {
    match v? {
        Value::Number(n) => n
            .as_f64()
            .filter(|f| f.is_finite() && *f > 0.0)
            .map(|f| if f < 1e11 { (f * 1000.0) as i64 } else { f as i64 }),
        Value::String(s) => crate::auth::parse_rfc3339(s).map(|t| t.0),
        _ => None,
    }
}

const CATEGORY_KINDS: &[&str] = &["used", "free", "buffer", "deferred"];

/// The context breakdown (`contextUsageReported`, and the `contextReport` of an
/// `agentText`): `{model, totalTokens, maxTokens, percentage, autoCompactThreshold?,
/// autoCompactEnabled?, overLimit?, categories[{id?, name, tokens, kind}],
/// memoryFiles[{path, type, tokens}], mcpTools[{name, serverName, tokens, loaded?}],
/// mcpInstructions[{serverName, tokens}], agents[{agentType, source, pluginId?, path?, tokens}],
/// skills{total?, included?, tokens?, items[{name, source, pluginName?, pluginId?, path?,
/// tokens}]}, messageBreakdown?}` ([`message_breakdown`]).
pub fn context_usage(v: &Value) -> Value {
    let mut m = Map::new();
    put(&mut m, "model", json!(text(v, &["model"], MAX_NAME)));
    m.insert("totalTokens".into(), json!(count(v, &["totalTokens", "total_tokens"]).unwrap_or(0)));
    put(&mut m, "maxTokens", json!(count(v, &["maxTokens", "rawMaxTokens", "raw_max_tokens"])));
    put(&mut m, "percentage", json!(number(v, &["percentage"])));
    put(&mut m, "autoCompactThreshold", json!(count(v, &["autoCompactThreshold"])));
    put(&mut m, "autoCompactEnabled", json!(pick(v, &["isAutoCompactEnabled"]).and_then(Value::as_bool)));
    if pick(v, &["over_limit", "overLimit"]).is_some_and(Value::is_object) {
        m.insert("overLimit".into(), Value::Bool(true));
    }
    let categories: Vec<Value> = rows(v, &["categories"])
        .map(|c| {
            let kind = text(c, &["kind"], 16).filter(|k| CATEGORY_KINDS.contains(&k.as_str()));
            let mut r = Map::new();
            put(&mut r, "id", json!(text(c, &["id"], 64)));
            r.insert("name".into(), json!(text(c, &["name"], MAX_NAME).unwrap_or_default()));
            r.insert("tokens".into(), json!(count(c, &["tokens"]).unwrap_or(0)));
            r.insert("kind".into(), json!(kind.unwrap_or_else(|| "used".into())));
            Value::Object(r)
        })
        .collect();
    m.insert("categories".into(), Value::Array(categories));
    let files: Vec<Value> = rows(v, &["memoryFiles", "memory_files"])
        .map(|f| {
            json!({
                "path": text(f, &["path"], MAX_PATH).unwrap_or_default(),
                "type": text(f, &["type"], 64).unwrap_or_default(),
                "tokens": count(f, &["tokens"]).unwrap_or(0),
            })
        })
        .collect();
    m.insert("memoryFiles".into(), Value::Array(files));
    let tools: Vec<Value> = rows(v, &["mcpTools", "mcp_tools"])
        .map(|t| {
            let mut r = Map::new();
            r.insert("name".into(), json!(text(t, &["name"], MAX_NAME).unwrap_or_default()));
            r.insert("serverName".into(), json!(text(t, &["serverName", "server_name"], MAX_NAME).unwrap_or_default()));
            r.insert("tokens".into(), json!(count(t, &["tokens"]).unwrap_or(0)));
            put(&mut r, "loaded", json!(pick(t, &["isLoaded"]).and_then(Value::as_bool)));
            Value::Object(r)
        })
        .collect();
    m.insert("mcpTools".into(), Value::Array(tools));
    let instructions: Vec<Value> = rows(v, &["mcpInstructions"])
        .map(|i| {
            json!({
                "serverName": text(i, &["serverName", "server_name"], MAX_NAME).unwrap_or_default(),
                "tokens": count(i, &["tokens"]).unwrap_or(0),
            })
        })
        .collect();
    if !instructions.is_empty() {
        m.insert("mcpInstructions".into(), Value::Array(instructions));
    }
    let origin = |r: &mut Map<String, Value>, v: &Value| {
        put(r, "pluginId", json!(text(v, &["pluginId", "plugin_id"], MAX_NAME)));
        put(r, "path", json!(text(v, &["path"], MAX_PATH)));
    };
    let agents: Vec<Value> = rows(v, &["agents"])
        .map(|a| {
            let mut r = Map::new();
            r.insert("agentType".into(), json!(text(a, &["agentType", "agent_type"], MAX_NAME).unwrap_or_default()));
            r.insert("source".into(), json!(text(a, &["source"], 64).unwrap_or_default()));
            origin(&mut r, a);
            r.insert("tokens".into(), json!(count(a, &["tokens"]).unwrap_or(0)));
            Value::Object(r)
        })
        .collect();
    m.insert("agents".into(), Value::Array(agents));
    // `get_context_usage`: `skills{totalSkills, includedSkills, tokens, skillFrontmatter[]}`;
    // `context_usage`: `skills[]`.
    let skills = pick(v, &["skills"]);
    let (items, mut s) = match skills {
        Some(Value::Array(_)) => (rows(v, &["skills"]).collect::<Vec<_>>(), Map::new()),
        Some(o @ Value::Object(_)) => {
            let mut s = Map::new();
            put(&mut s, "total", json!(count(o, &["totalSkills"])));
            put(&mut s, "included", json!(count(o, &["includedSkills"])));
            put(&mut s, "tokens", json!(count(o, &["tokens"])));
            (rows(o, &["skillFrontmatter"]).collect(), s)
        }
        _ => (Vec::new(), Map::new()),
    };
    let items: Vec<Value> = items
        .into_iter()
        .map(|k| {
            let mut r = Map::new();
            r.insert("name".into(), json!(text(k, &["name"], MAX_NAME).unwrap_or_default()));
            r.insert("source".into(), json!(text(k, &["source"], 64).unwrap_or_default()));
            put(&mut r, "pluginName", json!(text(k, &["pluginName", "plugin_name"], MAX_NAME)));
            origin(&mut r, k);
            r.insert("tokens".into(), json!(count(k, &["tokens"]).unwrap_or(0)));
            Value::Object(r)
        })
        .collect();
    s.insert("items".into(), Value::Array(items));
    m.insert("skills".into(), Value::Object(s));
    if let Some(b) = pick(v, &["messageBreakdown", "message_breakdown"]).filter(|b| b.is_object()) {
        m.insert("messageBreakdown".into(), message_breakdown(b));
    }
    Value::Object(m)
}

/// The kinds of the conversation's own tokens (`messageBreakdown` of `get_context_usage`), as
/// the CLI estimates them apart from the total: `{toolCallTokens, toolResultTokens,
/// attachmentTokens, assistantMessageTokens, userMessageTokens, redirectedContextTokens,
/// unattributedTokens, toolCallsByType[{name, callTokens, resultTokens}],
/// attachmentsByType[{name, tokens}]}`. The attachments' names are the CLI's own words
/// (`skill_listing`, `prompt_snapshot`…).
fn message_breakdown(b: &Value) -> Value {
    let mut m = Map::new();
    for (key, snake) in [
        ("toolCallTokens", "tool_call_tokens"),
        ("toolResultTokens", "tool_result_tokens"),
        ("attachmentTokens", "attachment_tokens"),
        ("assistantMessageTokens", "assistant_message_tokens"),
        ("userMessageTokens", "user_message_tokens"),
        ("redirectedContextTokens", "redirected_context_tokens"),
        ("unattributedTokens", "unattributed_tokens"),
    ] {
        m.insert(key.into(), json!(count(b, &[key, snake]).unwrap_or(0)));
    }
    let tools: Vec<Value> = rows(b, &["toolCallsByType", "tool_calls_by_type"])
        .map(|t| {
            json!({
                "name": text(t, &["name"], MAX_NAME).unwrap_or_default(),
                "callTokens": count(t, &["callTokens", "call_tokens"]).unwrap_or(0),
                "resultTokens": count(t, &["resultTokens", "result_tokens"]).unwrap_or(0),
            })
        })
        .collect();
    m.insert("toolCallsByType".into(), Value::Array(tools));
    let attachments: Vec<Value> = rows(b, &["attachmentsByType", "attachments_by_type"])
        .map(|a| {
            json!({
                "name": text(a, &["name"], MAX_NAME).unwrap_or_default(),
                "tokens": count(a, &["tokens"]).unwrap_or(0),
            })
        })
        .collect();
    m.insert("attachmentsByType".into(), Value::Array(attachments));
    Value::Object(m)
}

/// The `/usage` answer's `usage_report` (experimental in the SDK): `{session{costUsd?,
/// apiDurationMs?, durationMs?, linesAdded?, linesRemoved?}, limits: [{kind, group,
/// percent?, resetsAt?, scope?, severity?, active}] | null}`. The rows are the server's,
/// in its order; the usage-credits spend is dropped.
pub fn usage_report(v: &Value) -> Value {
    let session = v.get("session").unwrap_or(&Value::Null);
    let mut s = Map::new();
    put(&mut s, "costUsd", json!(number(session, &["total_cost_usd"])));
    put(&mut s, "apiDurationMs", json!(count(session, &["total_api_duration_ms"])));
    put(&mut s, "durationMs", json!(count(session, &["total_duration_ms"])));
    put(&mut s, "linesAdded", json!(count(session, &["total_lines_added"])));
    put(&mut s, "linesRemoved", json!(count(session, &["total_lines_removed"])));
    let limits = v.get("rate_limits").and_then(|r| r.get("limits")).and_then(Value::as_array).map(|list| {
        list.iter()
            .filter(|r| r.is_object())
            .take(MAX_ROWS)
            .map(|r| {
                let scope = r.get("scope").filter(|x| x.is_object()).and_then(|sc| {
                    ["model", "surface"].iter().find_map(|k| {
                        sc.get(*k).and_then(|x| x.get("display_name")).and_then(Value::as_str).map(str::to_string)
                    })
                });
                let mut row = Map::new();
                row.insert("kind".into(), json!(text(r, &["kind"], 64).unwrap_or_default()));
                row.insert("group".into(), json!(text(r, &["group"], 64).unwrap_or_default()));
                put(&mut row, "percent", json!(number(r, &["percent"])));
                put(&mut row, "resetsAt", json!(time_ms(r.get("resets_at"))));
                put(&mut row, "scope", json!(scope.map(|x| clean_text(truncate(&x, MAX_NAME).0))));
                put(&mut row, "severity", json!(text(r, &["severity"], 32)));
                row.insert("active".into(), json!(r.get("is_active").and_then(Value::as_bool).unwrap_or(false)));
                Value::Object(row)
            })
            .collect::<Vec<_>>()
    });
    json!({ "session": s, "limits": limits })
}

/// The windows `get_usage` names in `rate_limits` (2.1.331's schema; `extra_usage` is dropped).
const PLAN_WINDOWS: &[&str] = &["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "seven_day_oauth_apps"];

/// The plan usage of a `get_usage` reply (`planUsageReported`): `{available,
/// windows[{window, label?, utilization?, resetsAt?}]}`; `utilization` 0-100 as the reply has it
/// (2.1.331's schema: "Percentage of the window used, 0-100", `resets_at` an ISO 8601 string or
/// null; a `rate_limit_event`'s is a fraction instead). No reply was recorded yet.
/// `subscription_type`, the session totals, the behaviors and the usage-credits spend
/// are dropped.
pub fn plan_usage(v: &Value) -> Value {
    let limits = v.get("rate_limits").filter(|r| r.is_object());
    let mut windows = Vec::new();
    if let Some(l) = limits {
        for name in PLAN_WINDOWS {
            if let Some(w) = l.get(*name).filter(|w| w.is_object()) {
                let mut row = Map::new();
                row.insert("window".into(), json!(name));
                put(&mut row, "utilization", json!(number(w, &["utilization"])));
                put(&mut row, "resetsAt", json!(time_ms(w.get("resets_at"))));
                windows.push(Value::Object(row));
            }
        }
        for w in rows(l, &["model_scoped"]).take(20) {
            let mut row = Map::new();
            row.insert("window".into(), json!("model_scoped"));
            put(&mut row, "label", json!(text(w, &["display_name"], MAX_NAME)));
            put(&mut row, "utilization", json!(number(w, &["utilization"])));
            put(&mut row, "resetsAt", json!(time_ms(w.get("resets_at"))));
            windows.push(Value::Object(row));
        }
    }
    let available = v.get("rate_limits_available").and_then(Value::as_bool).unwrap_or(limits.is_some());
    json!({ "available": available, "windows": windows })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// TS:962-1102: the `get_context_usage` reply, display fields and diagnostics dropped.
    #[test]
    fn the_control_reply_keeps_the_breakdown_and_drops_display_fields() {
        let reply = json!({
            "categories": [
                { "id": "system_prompt", "name": "System prompt", "tokens": 3100, "color": "#999", "kind": "used" },
                { "id": "messages", "name": "Messages", "tokens": 38_000, "color": "#0af", "kind": "used" },
                { "id": "free_space", "name": "Free space", "tokens": 120_000, "color": "#333", "kind": "free" },
                { "name": "Odd\u{202e}row", "tokens": -3, "kind": "sideways" }
            ],
            "totalTokens": 42_000, "maxTokens": 200_000, "rawMaxTokens": 200_000, "percentage": 21,
            "gridRows": [[{ "color": "#fff", "isFilled": true }]],
            "model": "claude-opus-5-5",
            "memoryFiles": [{ "path": "C:\\src\\app\\CLAUDE.md", "type": "Project", "tokens": 812 }],
            "mcpTools": [{ "name": "mcp__issues__search", "serverName": "issues", "tokens": 410, "isLoaded": true }],
            "mcpInstructions": [{ "serverName": "issues", "tokens": 90 }],
            "agents": [{ "agentType": "reviewer", "source": "projectSettings", "pluginId": "p", "path": "x", "tokens": 120 }],
            "skills": { "totalSkills": 4, "includedSkills": 3, "tokens": 600,
                "skillFrontmatter": [{ "name": "release", "source": "plugin", "pluginName": "ship", "pluginId": "ship@m", "path": "y", "tokens": 200 }] },
            "autoCompactThreshold": 167_000, "isAutoCompactEnabled": true,
            "messageBreakdown": { "toolCallTokens": 49, "toolResultTokens": -2, "assistantMessageTokens": 354,
                "toolCallsByType": [{ "name": "Read", "callTokens": 49, "resultTokens": 29, "color": "x" }, "odd"],
                "attachmentsByType": [{ "name": "skill_listing\u{202e}", "tokens": 4743 }] },
            "apiUsage": { "input_tokens": 5, "output_tokens": 6, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0 },
            "env": { "SECRET": "value" }
        });
        let p = context_usage(&reply);
        assert_eq!(p["totalTokens"], 42_000);
        assert_eq!(p["maxTokens"], 200_000);
        assert_eq!(p["percentage"], 21.0);
        assert_eq!(p["autoCompactThreshold"], 167_000);
        assert_eq!(p["autoCompactEnabled"], true);
        assert_eq!(
            p["categories"][0],
            json!({ "id": "system_prompt", "name": "System prompt", "tokens": 3100, "kind": "used" })
        );
        assert_eq!(p["categories"][2]["kind"], "free");
        assert_eq!(p["categories"][3], json!({ "name": "Oddrow", "tokens": 0, "kind": "used" }), "cleaned, tolerant");
        assert_eq!(p["memoryFiles"], json!([{ "path": "C:\\src\\app\\CLAUDE.md", "type": "Project", "tokens": 812 }]));
        assert_eq!(
            p["mcpTools"],
            json!([{ "name": "mcp__issues__search", "serverName": "issues", "tokens": 410, "loaded": true }])
        );
        assert_eq!(p["mcpInstructions"], json!([{ "serverName": "issues", "tokens": 90 }]));
        assert_eq!(
            p["agents"],
            json!([{ "agentType": "reviewer", "source": "projectSettings", "pluginId": "p", "path": "x", "tokens": 120 }])
        );
        assert_eq!(
            p["skills"],
            json!({ "total": 4, "included": 3, "tokens": 600, "items": [
                { "name": "release", "source": "plugin", "pluginName": "ship", "pluginId": "ship@m", "path": "y", "tokens": 200 }
            ] })
        );
        // The kinds of the conversation's tokens: every count, 0 where it is missing or wrong;
        // the rows cleaned, a row that is no object skipped.
        assert_eq!(
            p["messageBreakdown"],
            json!({
                "toolCallTokens": 49, "toolResultTokens": 0, "attachmentTokens": 0, "assistantMessageTokens": 354,
                "userMessageTokens": 0, "redirectedContextTokens": 0, "unattributedTokens": 0,
                "toolCallsByType": [{ "name": "Read", "callTokens": 49, "resultTokens": 29 }],
                "attachmentsByType": [{ "name": "skill_listing", "tokens": 4743 }]
            })
        );
        let text = p.to_string();
        for dropped in ["gridRows", "color", "apiUsage", "SECRET"] {
            assert!(!text.contains(dropped), "{dropped} in {text}");
        }
    }

    /// TS:2332-2420: the `/context` answer's `context_usage` maps to the same shape.
    #[test]
    fn the_context_answer_maps_to_the_same_shape() {
        let field = json!({
            "model": "claude-opus-5-5", "total_tokens": 210_500, "raw_max_tokens": 200_000, "percentage": 105,
            "over_limit": { "tokens_over": 10_500, "kind": "compaction_window" },
            "categories": [{ "name": "Messages", "tokens": 190_000, "kind": "used" }],
            "mcp_tools": [{ "name": "mcp__a__b", "server_name": "a", "tokens": 30 }],
            "memory_files": [{ "path": "C:\\Users\\<user>\\.claude\\CLAUDE.md", "type": "User", "tokens": 50 }],
            "agents": [{ "agent_type": "explorer", "source": "plugin", "tokens": 70 }],
            "skills": [{ "name": "notes", "source": "userSettings", "tokens": 9 }]
        });
        let p = context_usage(&field);
        assert_eq!((p["totalTokens"].as_u64(), p["maxTokens"].as_u64()), (Some(210_500), Some(200_000)));
        assert_eq!(p["overLimit"], true);
        assert_eq!(p["mcpTools"][0]["serverName"], "a");
        assert_eq!(p["agents"][0]["agentType"], "explorer");
        assert_eq!(p["skills"], json!({ "items": [{ "name": "notes", "source": "userSettings", "tokens": 9 }] }));
        assert!(p.get("autoCompactThreshold").is_none());
        assert!(p.get("messageBreakdown").is_none(), "the answer's copy carries none");
        // Lists are capped.
        let many: Vec<Value> =
            (0..500).map(|i| json!({ "name": format!("t{i}"), "server_name": "s", "tokens": 1 })).collect();
        assert_eq!(context_usage(&json!({ "mcp_tools": many }))["mcpTools"].as_array().unwrap().len(), MAX_ROWS);
        assert_eq!(context_usage(&json!("nonsense"))["totalTokens"], 0);
    }

    /// TS:2420-2480: the `/usage` answer's rows, in the server's order; no credits spend.
    #[test]
    fn the_usage_report_keeps_the_servers_rows() {
        let report = json!({
            "session": { "total_cost_usd": 1.25, "total_api_duration_ms": 9000, "total_duration_ms": 12_000,
                "total_lines_added": 40, "total_lines_removed": 3, "model_usage": { "m": {} } },
            "rate_limits": {
                "limits": [
                    { "kind": "session", "group": "session", "percent": 34, "resets_at": "2026-11-24T18:00:00Z", "severity": "normal", "is_active": true },
                    { "kind": "weekly_scoped", "group": "weekly", "percent": 91, "resets_at": null,
                      "scope": { "model": { "display_name": "Opus" } }, "severity": "warning", "is_active": false }
                ],
                "extra_usage": { "is_enabled": true, "monthly_limit": 5000, "used_credits": 1200, "utilization": 24, "currency": "USD" }
            }
        });
        let p = usage_report(&report);
        assert_eq!(
            p["session"],
            json!({ "costUsd": 1.25, "apiDurationMs": 9000, "durationMs": 12_000, "linesAdded": 40, "linesRemoved": 3 })
        );
        assert_eq!(p["limits"][0]["kind"], "session");
        assert_eq!(p["limits"][0]["resetsAt"], 1_795_543_200_000_i64);
        assert_eq!(p["limits"][0]["active"], true);
        assert_eq!(
            p["limits"][1],
            json!({ "kind": "weekly_scoped", "group": "weekly", "percent": 91.0, "scope": "Opus", "severity": "warning", "active": false })
        );
        let text = p.to_string();
        assert!(!text.contains("credits") && !text.contains("extra") && !text.contains("currency"), "{text}");
        // Without the plan's rows (an API-key session): `null`.
        assert!(usage_report(&json!({ "session": {}, "rate_limits": null }))["limits"].is_null());
    }

    /// `get_usage` windows (utilization 0-100), the scoped ones by label.
    #[test]
    fn plan_usage_keeps_the_windows_only() {
        let reply = json!({
            "session": { "total_cost_usd": 3.0 }, "subscription_type": "max", "rate_limits_available": true,
            "rate_limits": {
                "five_hour": { "utilization": 34.5, "resets_at": 1_795_975_200 },
                "seven_day": { "utilization": 91, "resets_at": "2026-11-27T10:00:00Z" },
                "seven_day_opus": null,
                "model_scoped": [{ "display_name": "Fable", "utilization": 12 }],
                "extra_usage": { "used_credits": 77 }
            },
            "behaviors": { "x": 1 }
        });
        let p = plan_usage(&reply);
        assert_eq!(p["available"], true);
        assert_eq!(
            p["windows"],
            json!([
                { "window": "five_hour", "utilization": 34.5, "resetsAt": 1_795_975_200_000_i64 },
                { "window": "seven_day", "utilization": 91.0, "resetsAt": 1_795_773_600_000_i64 },
                { "window": "model_scoped", "label": "Fable", "utilization": 12.0 }
            ])
        );
        let text = p.to_string();
        for dropped in ["subscription", "\"max\"", "credits", "extra", "behaviors", "session"] {
            assert!(!text.contains(dropped), "{dropped} in {text}");
        }
        assert_eq!(
            plan_usage(&json!({ "rate_limits_available": false })),
            json!({ "available": false, "windows": [] })
        );
        // 2.1.331's schema: `utilization` and `resets_at` may each be null, a time is
        // `toISOString()`'s; a percentage stays one (no fraction is read as 0-1).
        let reply = json!({ "rate_limits_available": true, "rate_limits": {
            "five_hour": { "utilization": null, "resets_at": null },
            "seven_day": { "utilization": 0.5, "resets_at": "2026-11-27T10:00:00.000Z" },
            "seven_day_sonnet": { "utilization": 100, "resets_at": null },
            "model_scoped": []
        } });
        assert_eq!(
            plan_usage(&reply)["windows"],
            json!([
                { "window": "five_hour" },
                { "window": "seven_day", "utilization": 0.5, "resetsAt": 1_795_773_600_000_i64 },
                { "window": "seven_day_sonnet", "utilization": 100.0 }
            ])
        );
    }

    #[test]
    fn times_read_seconds_milliseconds_and_rfc3339() {
        assert_eq!(time_ms(Some(&json!(1_795_975_200))), Some(1_795_975_200_000));
        assert_eq!(time_ms(Some(&json!(1_795_975_200_000_i64))), Some(1_795_975_200_000));
        assert_eq!(time_ms(Some(&json!("2026-11-24T18:00:00Z"))), Some(1_795_543_200_000));
        assert_eq!(time_ms(Some(&json!("soon"))), None);
        assert_eq!(time_ms(Some(&json!(-5))), None);
        assert_eq!(time_ms(None), None);
    }
}
