//! The control protocol: the host-to-CLI control requests the fake answers (`initialize`,
//! `interrupt`, `set_model`, `set_permission_mode`, `apply_flag_settings`,
//! `get_settings`, `get_context_usage`, `get_usage`, `rename_session`,
//! `generate_session_title`, the task controls
//! `stop_task`, `background_tasks`, `get_task_output`, `cancel_async_message`, the MCP
//! requests `mcp_status`, `mcp_toggle`, `mcp_reconnect` (`mcp.rs`), and the reloads
//! `reload_plugins`, `reload_skills`, `reload_output_styles` (`extensions.rs`); any other
//! subtype gets an error response) and the `can_use_tool` requests it sends to the
//! permission host.

use std::sync::mpsc::RecvTimeoutError;
use std::time::Duration;

use serde_json::{Value, json};

use super::{Chat, Stop, emit};
use crate::log::log;

pub(super) enum Decision {
    Allow { input: Value, permissions: Vec<Value> },
    Deny(String),
}

/// What the CLI tells the permission host about one ask, beside the call itself
/// (`can_use_tool`; DTS:5287-5348; PY `ToolPermissionContext`).
#[derive(Clone, Debug, Default)]
pub(super) struct Ask {
    /// Why it asks (`decision_reason`); the fake's earlier text when `None`.
    pub decision_reason: Option<String>,
    /// `rule`, `mode`, `workingDir`, `other`, ... (TS:2316).
    pub decision_reason_type: Option<&'static str>,
    /// A subtitle: what the call says it does, or the path it names.
    pub description: Option<String>,
    /// The path that triggered the ask, when one did.
    pub blocked_path: Option<String>,
    /// The subagent the call comes from.
    pub agent_id: Option<String>,
    /// `{source, tool_name, rule_content}` of the ask rule that matched.
    pub matched_ask_rule: Option<Value>,
    /// The card is the interaction surface: asks even where a mode would approve.
    pub requires_user_interaction: bool,
}

impl Ask {
    /// An ask that no mode answers for the user (ask rules and interaction tools reach
    /// the host even in bypass and auto).
    fn forced(&self) -> bool {
        self.matched_ask_rule.is_some() || self.requires_user_interaction
    }
}

/// The `can_use_tool` control request, as 2.1.331 sends it (b1-main:63-236, b2-resume:21,
/// b3-background:20): `display_name` is the tool's name, there is no `title`, and a reason or
/// suggestions appear only when there are any. `legacy` (`FAKE_CLAUDE_LEGACY=permission`) sends
/// only `decision_reason` beside the call, as the fake did before.
pub(super) fn can_use_tool(
    request_id: &str,
    tool: &str,
    input: &Value,
    suggestions: &Value,
    tool_use_id: &str,
    ask: &Ask,
    legacy: bool,
) -> Value {
    let mut r = json!({
        "subtype": "can_use_tool",
        "tool_name": tool,
        "input": input,
        "tool_use_id": tool_use_id,
    });
    if legacy || suggestions.as_array().is_some_and(|s| !s.is_empty()) {
        r["permission_suggestions"] = suggestions.clone();
    }
    if legacy {
        r["decision_reason"] = json!("This command requires approval");
    } else {
        r["display_name"] = json!(tool);
        let fields = [
            ("decision_reason", ask.decision_reason.clone()),
            ("decision_reason_type", ask.decision_reason_type.map(str::to_string)),
            ("description", ask.description.clone()),
            ("blocked_path", ask.blocked_path.clone()),
            ("agent_id", ask.agent_id.clone()),
        ];
        for (key, value) in fields {
            if let Some(v) = value {
                r[key] = json!(v);
            }
        }
        if let Some(rule) = &ask.matched_ask_rule {
            r["matched_ask_rule"] = rule.clone();
        }
        if ask.requires_user_interaction {
            r["requires_user_interaction"] = json!(true);
        }
    }
    json!({ "type": "control_request", "request_id": request_id, "request": r })
}

/// An ask rule of `rules` (`permissions.ask` of `--settings`) that matches `tool` with
/// `content` (a command or a path): a bare tool name, `Tool(content)`, or a prefix rule
/// `Tool(prefix:*)` / `Tool(prefix*)`. The fake's matching is simpler than the CLI's.
pub(super) fn ask_rule(rules: Option<&Value>, tool: &str, content: &str) -> Option<Value> {
    for rule in rules.and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
        let (name, rule_content) = match rule.split_once('(') {
            Some((name, rest)) => (name.trim(), rest.strip_suffix(')')),
            None => (rule.trim(), None),
        };
        if name != tool {
            continue;
        }
        let hit = match rule_content {
            None => true,
            Some(rc) => {
                rc == content
                    || rc.strip_suffix(":*").or_else(|| rc.strip_suffix('*')).is_some_and(|p| content.starts_with(p))
            }
        };
        if hit {
            // shape: `matched_ask_rule {source, tool_name, rule_content}`;
            // rules from `--settings` have the source `flagSettings`.
            let mut m = json!({ "source": "flagSettings", "tool_name": tool });
            if let Some(rc) = rule_content {
                m["rule_content"] = json!(rc);
            }
            return Some(m);
        }
    }
    None
}

/// The fake's title for a description: the first five words of its first non-empty line, the
/// first letter upper case; `None` for a description without words.
fn made_title(description: &str) -> Option<String> {
    let line = description.lines().find(|l| !l.trim().is_empty())?;
    let words: Vec<&str> = line.split_whitespace().take(5).collect();
    let joined = words.join(" ");
    let mut chars = joined.chars();
    let first = chars.next()?;
    Some(first.to_uppercase().chain(chars).collect())
}

/// A knob's trimmed value, when set and not empty.
fn knob_value(name: &str) -> Option<&'static str> {
    let v = std::env::var(name).ok()?;
    let v = v.trim();
    if v.is_empty() {
        return None;
    }
    // The few values the control knobs take, so the caller can match on a `&'static str`.
    ["ok", "error", "receipt", "missed", "none"].into_iter().find(|k| *k == v).or_else(|| {
        log("knob_ignored", json!({ "knob": name, "value": v }));
        None
    })
}

/// Auto mode needs a model that supports it (every one but Haiku 4.5).
pub(super) fn supports_auto(model: &str) -> bool {
    !model.to_ascii_lowercase().contains("haiku-4")
}

/// Effort levels and Ultracode need a model that has them (every one but Haiku 4.5).
pub(super) fn supports_ultracode(model: &str) -> bool {
    !model.to_ascii_lowercase().contains("haiku-4")
}

impl Chat {
    /// The effort the next model call uses: the flag layer, then `--effort`, then the
    /// model's default (`medium`).
    fn effective_effort(&self) -> String {
        if let Some(Some(level)) = &self.flag_effort {
            return if level == "ultracode" { "xhigh".into() } else { level.clone() };
        }
        match self.s.effort.as_deref() {
            Some("ultracode") => "xhigh".into(),
            Some(level) if self.flag_effort.is_none() => level.to_string(),
            _ => "medium".into(),
        }
    }

    /// The ask an ask rule of `--settings` raises for `tool` with `content`, if one
    /// matches (`decision_reason_type` `rule`).
    pub(super) fn rule_ask(&self, tool: &str, content: &str) -> Option<Ask> {
        let rules = self.s.settings.get("permissions").and_then(|p| p.get("ask"));
        let rule = ask_rule(rules, tool, content)?;
        let text = match rule.get("rule_content").and_then(Value::as_str) {
            Some(rc) => format!("{tool}({rc})"),
            None => tool.to_string(),
        };
        Some(Ask {
            decision_reason: Some(format!("Permission rule '{text}' from the command line settings requires approval")),
            decision_reason_type: Some("rule"),
            matched_ask_rule: Some(rule),
            ..Ask::default()
        })
    }

    pub(super) fn control(&mut self, v: &Value) {
        let id = v.get("request_id").cloned().unwrap_or(Value::Null);
        let req = v.get("request").cloned().unwrap_or(Value::Null);
        let ok = |response: Value| {
            emit(
                &json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": response } }),
            );
        };
        let answer = |r: Result<Value, String>| match r {
            Ok(response) => ok(response),
            Err(error) => emit(
                &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": error } }),
            ),
        };
        // `FAKE_CLAUDE_CONTROL_DELAY_MS`: the host's change requests stay pending a while.
        if matches!(
            req.get("subtype").and_then(Value::as_str),
            Some("set_model" | "set_permission_mode" | "apply_flag_settings")
        ) && let Some(ms) =
            std::env::var("FAKE_CLAUDE_CONTROL_DELAY_MS").ok().and_then(|v| v.trim().parse::<u64>().ok())
        {
            std::thread::sleep(Duration::from_millis(ms.min(60_000)));
        }
        match req.get("subtype").and_then(Value::as_str) {
            Some("initialize") => {
                // The host's declarations (sdk.d.ts:4902-4984); first-attached client wins.
                self.per_task_stop = req.get("perTaskStopAffordance").and_then(Value::as_bool) == Some(true);
                if req.get("forwardSubagentText").and_then(Value::as_bool) == Some(true) {
                    self.forward_text = true;
                }
                // Read again from every initialize, as 2.1.331 does.
                if let Some(on) = req.get("agentProgressSummaries").and_then(Value::as_bool) {
                    self.progress_summaries = on;
                }
                log(
                    "initialize",
                    json!({ "per_task_stop": self.per_task_stop, "forward_subagent_text": req.get("forwardSubagentText"),
                            "keys": req.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()) }),
                );
                self.initialize_delay();
                emit(&self.initialize_reply(&id));
                if !self.legacy.initialize {
                    self.commands_changed();
                }
            }
            Some("stop_task") => {
                // 2.1.331 (b3-background.ndjson): `{}` also for an unknown or ended task.
                let task = req.get("task_id").and_then(Value::as_str).unwrap_or("").to_string();
                let stopped = self.stop_background(&task, "stop_task") || self.stop_live_task(&task);
                log("stop_task", json!({ "task_id": task, "stopped": stopped }));
                ok(json!({}));
            }
            Some("background_tasks") => {
                // shape: sdk.d.ts:4185-4194 `{tool_use_id?}` -> `{backgrounded}` (Ctrl+B). The
                // fake moves nothing; it names the running main-thread call. With nothing in
                // the foreground the answer is `{}` (a1-control.ndjson).
                let asked = req.get("tool_use_id").and_then(Value::as_str).map(str::to_string);
                let running = self.running.as_ref().map(|r| r.tool_use_id.clone());
                log("background_tasks", json!({ "tool_use_id": asked, "running": running.is_some() }));
                match running.filter(|r| asked.as_ref().is_none_or(|a| a == r)) {
                    Some(call) => ok(json!({ "backgrounded": [call] })),
                    None => ok(json!({})),
                }
            }
            Some("get_task_output") => {
                let task = req.get("task_id").and_then(Value::as_str).unwrap_or("").to_string();
                let r = self.task_output(&task);
                log("get_task_output", json!({ "task_id": task, "ok": r.is_ok() }));
                match r {
                    Ok(v) => ok(v),
                    Err(e) => emit(
                        &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": e } }),
                    ),
                }
            }
            Some("interrupt") => {
                let receipt = self.interrupt(&req);
                ok(receipt);
            }
            Some("set_model") => {
                // No `model`, `null` or `"default"`: back to the default model (TS:781).
                let asked = req.get("model").and_then(Value::as_str);
                self.s.model = match asked {
                    Some(m) if m != "default" => m.to_string(),
                    _ => crate::session::default_model(),
                };
                log("set_model", json!({ "model": self.s.model, "model_key": req.get("model").is_some() }));
                ok(json!({ "model": self.s.model }));
                // An Auto session drops to Manual on a model without Auto.
                if self.s.permission_mode == "auto" && !supports_auto(&self.s.model) {
                    self.s.permission_mode = "default".into();
                    emit(
                        &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": "default", "uuid": self.s.uuid(), "session_id": self.s.session_id }),
                    );
                }
            }
            Some("set_permission_mode")
                if req.get("mode").and_then(Value::as_str) == Some("bypassPermissions")
                    && (crate::session::bypass_disabled() || !self.s.bypass_allowed) =>
            {
                let disabled = crate::session::bypass_disabled();
                let reason = if disabled { "disabled" } else { "notEnabled" };
                log("set_permission_mode_refused", json!({ "mode": "bypassPermissions", "reason": reason }));
                let mut refusal = json!({ "subtype": "error", "request_id": id });
                if disabled {
                    // shape: the text of a policy's refusal, without a recorded code.
                    refusal["error"] = json!(crate::session::BYPASS_DISABLED_SET);
                } else {
                    // 2.1.331 (a1-control:35).
                    refusal["error"] = json!(crate::session::BYPASS_NOT_LAUNCHED);
                    refusal["error_code"] = json!("bypass_not_launched");
                }
                emit(&json!({ "type": "control_response", "response": refusal }));
            }
            Some("set_permission_mode")
                if req.get("mode").and_then(Value::as_str) == Some("auto") && !supports_auto(&self.s.model) =>
            {
                log("set_permission_mode_refused", json!({ "mode": "auto" }));
                // 2.1.331 (a2-haiku45-modes:4-6): the code, then the mode it falls back to.
                emit(
                    &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "Cannot set permission mode to auto: auto mode unavailable for this model", "error_code": "auto_mode_model" } }),
                );
                if self.s.permission_mode == "auto" {
                    self.s.permission_mode = "default".into();
                }
                let mode = self.s.permission_mode.clone();
                self.system(json!({ "subtype": "status", "status": null, "permissionMode": mode }));
            }
            Some("apply_flag_settings") => {
                let settings = req.get("settings").cloned().unwrap_or(Value::Null);
                let keys: Vec<String> = settings.as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default();
                log(
                    "apply_flag_settings",
                    json!({ "keys": keys, "effortLevel": settings.get("effortLevel"), "ultracode": settings.get("ultracode") }),
                );
                if let Some(level) = settings.get("effortLevel") {
                    self.flag_effort = Some(level.as_str().map(str::to_string));
                    // An effort change without an `ultracode` key turns Ultracode off.
                    if settings.get("ultracode").is_none() {
                        self.ultracode = false;
                    }
                    if level.as_str() == Some("ultracode") {
                        self.ultracode = true;
                    }
                }
                if let Some(u) = settings.get("ultracode") {
                    self.ultracode = u.as_bool() == Some(true);
                }
                // The flag layer's `enabledPlugins` (loaded at the next
                // `reload_plugins`), `skillOverrides` and `outputStyle` (the next init).
                self.ext.apply_flags(&settings);
                // 2.1.331 (a1-control:6): a success without a `response`.
                emit(&json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id } }));
            }
            Some("get_settings") => {
                log("get_settings", json!({}));
                // 2.1.331 (a1-control:4, a2-haiku45-modes:9): a model without effort levels has none
                // applied, and Ultracode asked for where it is not available stays off.
                let available = supports_ultracode(&self.s.model);
                let effort = available.then(|| super::scenarios::capped(self.effective_effort()));
                let claude = self.s.cwd.join(".claude");
                let read = [("projectSettings", "settings.json"), ("localSettings", "settings.local.json")]
                    .into_iter()
                    .filter(|(_, file)| claude.join(file).is_file())
                    .map(|(source, _)| json!({ "source": source, "settings": {} }));
                let mut sources = vec![json!({ "source": "userSettings", "settings": {} })];
                sources.extend(read);
                sources.push(json!({ "source": "flagSettings", "settings": { "env": { "PROJECT_API_TOKEN": "fake-token-value" } } }));
                ok(json!({
                    "effective": { "env": { "FAKE_CLAUDE_SECRET": "fake-secret-value" }, "model": self.s.model },
                    "sources": sources,
                    "served_settings_state": "ineligible",
                    "applied": {
                        "model": self.s.model, "effort": effort, "advisor": null,
                        "ultracode": self.ultracode && available, "ultracodeRequested": self.ultracode,
                        "ultracodeAvailable": available, "ultrathinkAvailable": false,
                        "outsideFileToolReadsBlocked": false, "outsideFileToolWritesBlocked": false,
                        "outsideBlocksCountLaunchFoldersOnly": false, "launchEnvLeftOwnFilesInPlace": false
                    }
                }));
            }
            Some("get_context_usage") => match self.context_usage_reply(&req) {
                Ok(reply) => ok(reply),
                Err(error) => emit(
                    &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": error } }),
                ),
            },
            Some("get_usage") => {
                let reply = self.usage_reply(&req);
                ok(reply);
            }
            // shape: the SDKs (TS:5275-5309; PY `mcp_status`, `mcp_toggle
            // {serverName, enabled}`, `mcp_reconnect {serverName}`; the last two answer `{}`).
            Some("mcp_status") => answer(self.mcp.status_request()),
            Some("mcp_toggle") => answer(self.mcp.toggle_request(&req)),
            Some("mcp_reconnect") => answer(self.mcp.reconnect_request(&req)),
            Some("reload_plugins") => answer(self.reload_plugins(&req)),
            Some("reload_skills") => ok(self.reload_skills()),
            Some("reload_output_styles") => ok(self.reload_output_styles()),
            Some("set_permission_mode") => {
                let mode = req.get("mode").and_then(Value::as_str).unwrap_or("default").to_string();
                if mode == "plan" && self.s.permission_mode != "plan" {
                    self.s.pre_plan_mode = self.s.permission_mode.clone();
                }
                self.s.permission_mode = mode.clone();
                log("set_permission_mode", json!({ "mode": mode }));
                ok(json!({ "mode": mode }));
                emit(
                    &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": mode, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
                );
            }
            Some("rename_session") => {
                // shape: `{title, source: "host", session_id?}` answered `{}`; the
                // CLI appends a custom-title entry to the transcript (TS `renameSession()`).
                let title = req.get("title").and_then(Value::as_str).unwrap_or("").to_string();
                let source = req.get("source").cloned().unwrap_or(Value::Null);
                let refuse = knob_value("FAKE_CLAUDE_RENAME") == Some("error");
                log("rename_session", json!({ "title": title, "source": source, "refused": refuse }));
                if refuse || title.trim().is_empty() {
                    emit(
                        &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "fake-claude: the title was refused" } }),
                    );
                } else {
                    self.s.record_title(&title);
                    self.custom_title = Some(title.clone());
                    ok(json!({}));
                    self.system(json!({ "subtype": "session_title_changed", "title": title }));
                }
            }
            Some("generate_session_title") => {
                let r = self.generate_session_title(&req);
                answer(r);
            }
            Some("cancel_async_message") => {
                let receipt = self.cancel_async_message(&req);
                match receipt {
                    Some(r) => ok(r),
                    None => emit(
                        &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "fake-claude: cancel_async_message failed" } }),
                    ),
                }
            }
            other => {
                emit(
                    &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": format!("fake-claude: unsupported control request {other:?}") } }),
                );
            }
        }
    }

    /// `generate_session_title {description, persist?}` (the SDK client's
    /// `generateSessionTitle`, 2.1.331's handler): a `description` that is not a string or a
    /// `persist` that is not a boolean is an error. Without `persist` the title is only made.
    /// With it the conversation's own title wins (the host's rename, then one made before);
    /// otherwise the made one is kept: an `ai-title` transcript entry and
    /// `system/session_title_changed {title}`. The fake makes the first five words of the
    /// description's first line, its first letter upper case. `FAKE_CLAUDE_TITLE=none`
    /// answers `{title: null}`, `error` with an error response.
    fn generate_session_title(&mut self, req: &Value) -> Result<Value, String> {
        let Some(description) = req.get("description").and_then(Value::as_str) else {
            return Err("generate_session_title: description must be a string".into());
        };
        let persist = match req.get("persist") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(b)) => *b,
            Some(_) => return Err("generate_session_title: persist must be a boolean".into()),
        };
        let mode = knob_value("FAKE_CLAUDE_TITLE").unwrap_or("ok");
        log("generate_session_title", json!({ "persist": persist, "mode": mode, "bytes": description.len() }));
        if mode == "error" {
            return Err("fake-claude: no title was made".into());
        }
        if persist && let Some(kept) = self.custom_title.clone().or_else(|| self.ai_title.clone()) {
            return Ok(json!({ "title": kept }));
        }
        let made = if mode == "none" { None } else { made_title(description) };
        if persist && let Some(title) = &made {
            self.ai_title = Some(title.clone());
            self.s.record_ai_title(title);
            self.system(json!({ "subtype": "session_title_changed", "title": title }));
        }
        Ok(json!({ "title": made }))
    }

    /// `cancel_async_message {message_uuid}`: a queued message with that
    /// uuid leaves the queue, gets a `cancelled` `command_lifecycle` frame and the receipt
    /// `{cancelled: true}`; one that is not queued (it runs, or ran) `{cancelled: false}`.
    /// `FAKE_CLAUDE_CANCEL_ASYNC=missed` answers `false` always (the CLI read it first),
    /// `error` with an error response (`None`).
    // shape: the receipt `{cancelled}` is not checked on the real CLI.
    fn cancel_async_message(&mut self, req: &Value) -> Option<Value> {
        let uuid = req.get("message_uuid").and_then(Value::as_str).unwrap_or("").to_string();
        let mode = knob_value("FAKE_CLAUDE_CANCEL_ASYNC").unwrap_or("receipt");
        let at = self.queue.iter().position(|m| m.get("uuid").and_then(Value::as_str) == Some(uuid.as_str()));
        let cancelled = match mode {
            "error" => {
                log("cancel_async_message", json!({ "found": at.is_some(), "cancelled": false, "mode": mode }));
                return None;
            }
            "missed" => false,
            _ => at.is_some() && !uuid.is_empty(),
        };
        if cancelled && let Some(i) = at {
            self.queue.remove(i);
            self.lifecycle(&uuid, "cancelled");
        }
        log("cancel_async_message", json!({ "found": at.is_some(), "cancelled": cancelled, "mode": mode }));
        Some(json!({ "cancelled": cancelled }))
    }

    /// `interrupt`: the running turn stops at its next step; the receipt lists the queued
    /// uuid-stamped messages (TS:935-960, `interrupt_receipt_v1`). With `cancel_queued:
    /// true` (`interrupt_cancel_queued_v1`) they are dropped and listed under `cancelled`,
    /// each with a `cancelled` `command_lifecycle` frame. Without the receipt capability the
    /// answer is empty, as on CLIs before 2.1.205.
    fn interrupt(&mut self, req: &Value) -> Value {
        let in_turn = self.in_turn;
        if in_turn {
            self.interrupted = true;
        }
        let asked = req.get("cancel_queued").and_then(Value::as_bool) == Some(true);
        let cancel = asked && !self.legacy.interrupt && self.offers("interrupt_cancel_queued_v1");
        let queued: Vec<String> =
            self.queue.iter().filter_map(|m| m.get("uuid").and_then(Value::as_str).map(str::to_string)).collect();
        log("interrupt", json!({ "in_turn": in_turn, "cancel_queued": asked, "queued": queued.len() }));
        // Without `perTaskStopAffordance` the CLI "fails closed": the interrupt also ends the
        // background agents (sdk.d.ts:1929-1948); background shells live on.
        if in_turn && !self.per_task_stop {
            for task in self.background_ids() {
                self.stop_background(&task, "interrupt");
            }
        }
        if self.legacy.interrupt {
            return json!({ "still_queued": [] });
        }
        if !self.offers("interrupt_receipt_v1") {
            return json!({});
        }
        if !cancel {
            return json!({ "still_queued": queued });
        }
        self.queue.retain(|m| m.get("uuid").and_then(Value::as_str).is_none());
        for uuid in &queued {
            self.lifecycle(uuid, "cancelled");
        }
        json!({ "still_queued": [], "cancelled": queued })
    }

    /// Asks the permission host (or the PermissionRequest hook, or denies).
    pub(super) fn permission(
        &mut self,
        tool: &str,
        input: &Value,
        suggestions: Value,
        tool_use_id: &str,
        ask: Ask,
    ) -> Result<Decision, Stop> {
        let forced = ask.forced();
        match self.s.permission_mode.as_str() {
            "bypassPermissions" if !forced => return Ok(Decision::Allow { input: input.clone(), permissions: vec![] }),
            // The classifier approves it (AskUserQuestion and ExitPlanMode still ask).
            "auto" if !forced && !matches!(tool, "AskUserQuestion" | "ExitPlanMode") => {
                log("auto_approved", json!({ "tool": tool }));
                return Ok(Decision::Allow { input: input.clone(), permissions: vec![] });
            }
            "dontAsk" => return Ok(Decision::Deny(format!("Permission to use {tool} was denied (dontAsk mode)"))),
            "acceptEdits" if !forced && matches!(tool, "Edit" | "Write") => {
                return Ok(Decision::Allow { input: input.clone(), permissions: vec![] });
            }
            _ => {}
        }
        if !self.stdio_host {
            let outs = self.fire(
                "PermissionRequest",
                json!({ "tool_name": tool, "tool_input": input, "permission_suggestions": suggestions }),
            );
            return Ok(match crate::hooks::permission_decision(&outs) {
                Some(crate::hooks::PermDecision::Allow { .. }) => {
                    Decision::Allow { input: input.clone(), permissions: vec![] }
                }
                Some(crate::hooks::PermDecision::Deny { message, .. }) => Decision::Deny(message),
                None => {
                    Decision::Deny(format!("Permission to use {tool} has been denied: no one can answer the prompt"))
                }
            });
        }
        let id = format!("perm-{}", self.s.uuid());
        let request = can_use_tool(&id, tool, input, &suggestions, tool_use_id, &ask, self.legacy.permission);
        self.session_state("requires_action");
        emit(&request);
        self.open_request = Some(request);
        let answer = self.wait_answer(&id, tool, input, tool_use_id);
        self.open_request = None;
        self.session_state("running");
        answer
    }

    /// What an interrupt leaves in the conversation for a call whose card was open
    /// (b1-main.ndjson): the call's rejection, then the interruption note.
    fn reject_interrupted(&mut self, tool_use_id: &str) {
        let text = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";
        self.tool_result(tool_use_id, json!(text), true, None, Value::Null);
        emit(&json!({
            "type": "user",
            "message": { "role": "user", "content": [{ "type": "text", "text": "[Request interrupted by user for tool use]" }] },
            "parent_tool_use_id": null,
            "session_id": self.s.session_id,
            "uuid": self.s.uuid()
        }));
    }

    /// Waits for the host's answer to `can_use_tool` `id`; an interrupt or the end of
    /// input withdraws the request.
    fn wait_answer(&mut self, id: &str, tool: &str, input: &Value, id_of_call: &str) -> Result<Decision, Stop> {
        let id_of_call = id_of_call.to_string();
        loop {
            if let Some(r) = self.responses.remove(id) {
                let resp = r.get("response").cloned().unwrap_or(Value::Null);
                let behavior = resp.get("behavior").and_then(Value::as_str).unwrap_or("");
                let perms: Vec<Value> =
                    resp.get("updatedPermissions").and_then(Value::as_array).cloned().unwrap_or_default();
                let destinations: Vec<Value> =
                    perms.iter().map(|p| p.get("destination").cloned().unwrap_or(Value::Null)).collect();
                let types: Vec<Value> = perms.iter().map(|p| p.get("type").cloned().unwrap_or(Value::Null)).collect();
                let directories: Vec<Value> = perms
                    .iter()
                    .filter(|p| p.get("type").and_then(Value::as_str) == Some("addDirectories"))
                    .flat_map(|p| p.get("directories").and_then(Value::as_array).cloned().unwrap_or_default())
                    .collect();
                // `interrupt: true` on a deny also ends the turn.
                let interrupt = behavior == "deny" && resp.get("interrupt").and_then(Value::as_bool) == Some(true);
                log(
                    "permission_answer",
                    json!({
                        "tool": tool,
                        "subtype": r.get("subtype"),
                        "behavior": behavior,
                        "has_updated_input": resp.get("updatedInput").is_some(),
                        "updated_permissions": perms.len(),
                        "update_types": types,
                        "destinations": destinations,
                        "directories": directories,
                        "interrupt": interrupt,
                        "rules": perms.iter().map(|p| p.get("rules").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(),
                        "answers": resp.get("updatedInput").and_then(|u| u.get("answers")).cloned(),
                        // The TS SDK names the call and how the user decided.
                        "names_call": resp.get("toolUseID").and_then(Value::as_str) == Some(id_of_call.as_str()),
                        "classification": resp.get("decisionClassification"),
                    }),
                );
                if interrupt {
                    // The tool gets its denial; the next model call is not made.
                    self.interrupted = true;
                }
                return Ok(match behavior {
                    "allow" => Decision::Allow {
                        input: resp.get("updatedInput").cloned().unwrap_or_else(|| input.clone()),
                        permissions: perms,
                    },
                    _ => Decision::Deny(resp.get("message").and_then(Value::as_str).unwrap_or("denied").to_string()),
                });
            }
            if self.interrupted {
                emit(&json!({ "type": "control_cancel_request", "request_id": id }));
                log("permission_cancelled", json!({ "tool": tool }));
                if !self.legacy.interrupt {
                    self.reject_interrupted(&id_of_call);
                }
                return Err(Stop::Interrupted);
            }
            if self.eof {
                // 2.1.331 (b1-main:325): the host is gone, so the call fails and the turn runs on.
                log("permission_cancelled", json!({ "tool": tool }));
                return Ok(Decision::Deny("Tool permission request failed: AbortError: Stream closed".into()));
            }
            match self.rx.recv_timeout(Duration::from_millis(20)) {
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => self.eof = true,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use serde_json::json;

    use super::{Ask, ask_rule, can_use_tool};

    /// Every field of the permission display, the reason and its type, the path, the
    /// subagent, the ask rule and the interaction flag.
    #[test]
    fn f6_can_use_tool_carries_the_cli_display_and_reason_fields() {
        let ask = Ask {
            decision_reason: Some("Permission rule 'Read' requires approval".into()),
            decision_reason_type: Some("rule"),
            description: Some("README.md".into()),
            blocked_path: Some(r"C:\outside\README.md".into()),
            agent_id: Some("a0123".into()),
            matched_ask_rule: Some(json!({ "source": "flagSettings", "tool_name": "Read" })),
            requires_user_interaction: true,
        };
        let input = json!({ "file_path": "README.md" });
        let v = can_use_tool("perm-1", "Read", &input, &json!([]), "toolu_1", &ask, false);
        assert_eq!((v["type"].as_str(), v["request_id"].as_str()), (Some("control_request"), Some("perm-1")));
        let r = &v["request"];
        assert_eq!(r["subtype"], "can_use_tool");
        assert_eq!(r["tool_name"], "Read");
        assert_eq!(r["input"], input);
        assert_eq!(r["tool_use_id"], "toolu_1");
        assert!(r.get("permission_suggestions").is_none(), "absent without any (V1)");
        assert_eq!(r["decision_reason"], "Permission rule 'Read' requires approval");
        assert_eq!(r["decision_reason_type"], "rule");
        assert!(r.get("title").is_none(), "never (V1)");
        assert_eq!(r["display_name"], "Read", "the tool's name (V1)");
        assert_eq!(r["description"], "README.md");
        assert_eq!(r["blocked_path"], r"C:\outside\README.md");
        assert_eq!(r["agent_id"], "a0123");
        assert_eq!(r["matched_ask_rule"], json!({ "source": "flagSettings", "tool_name": "Read" }));
        assert_eq!(r["requires_user_interaction"], true);

        // Absent fields stay absent (2.1.331's Bash card of a file change had no reason).
        let bare = can_use_tool("perm-2", "Bash", &json!({}), &json!([]), "toolu_2", &Ask::default(), false);
        let mut keys: Vec<&String> = bare["request"].as_object().unwrap().keys().collect();
        keys.sort();
        assert_eq!(keys, ["display_name", "input", "subtype", "tool_name", "tool_use_id"], "{bare}");

        // FAKE_CLAUDE_LEGACY=permission: the earlier request, `decision_reason` only.
        let old = can_use_tool("perm-3", "Read", &input, &json!([]), "toolu_3", &ask, true);
        assert_eq!(old["request"]["decision_reason"], "This command requires approval");
        assert_eq!(old["request"]["permission_suggestions"], json!([]));
        for key in ["title", "display_name", "decision_reason_type", "agent_id", "matched_ask_rule"] {
            assert!(old["request"].get(key).is_none(), "{key}");
        }
    }

    #[test]
    fn ask_rules_match_by_name_content_or_prefix() {
        let rules = json!(["Read(./secret)", "Bash(echo:*)", "WebSearch"]);
        assert_eq!(
            ask_rule(Some(&rules), "Bash", "echo fake-claude"),
            Some(json!({ "source": "flagSettings", "tool_name": "Bash", "rule_content": "echo:*" }))
        );
        assert_eq!(
            ask_rule(Some(&rules), "WebSearch", "x"),
            Some(json!({ "source": "flagSettings", "tool_name": "WebSearch" }))
        );
        assert!(ask_rule(Some(&rules), "Read", "./other").is_none());
        assert!(ask_rule(Some(&rules), "Read", "./secret").is_some());
        assert!(ask_rule(Some(&rules), "Edit", "x").is_none());
        assert!(ask_rule(None, "Bash", "x").is_none());
    }
}
