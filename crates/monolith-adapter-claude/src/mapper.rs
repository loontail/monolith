//! Pure mappers from Claude Code hook and statusline payloads to Monolith's normalized
//! events and interaction cards (brief §4.3, §8.4-§8.6, A.2-A.5, corrected by B2
//! hooks.md). Input is tolerant `serde_json::Value`: missing or mistyped fields become
//! absent, unknown fields are ignored, unknown events map to `EventKind::Other`.
//!
//! Interaction answers echo only what the vendor offered: an "always" option is exactly
//! one `permission_suggestions` entry with its own destination as the scope; nothing is
//! synthesized; the only change ever made to a suggestion is the destination of a rule
//! the user re-scoped on the card themselves ([`DecisionContext::choose_scope`], structured
//! chats, user decision 2026-11-23); `updatedInput` only carries the user's own AskUserQuestion
//! answers or the unchanged ExitPlanMode input; no answer ever carries `displayContent`,
//! `additionalContext` or rewritten tool arguments (hard constraint 9). A hand-back
//! produces no body (the terminal answers).

use std::fmt;

use monolith_bridge::DecisionResponse;
use monolith_core::{
    BackgroundTaskKind, Event, EventKind, EventSource, InteractionAnswer, InteractionKind, InteractionOption,
    InteractionRequest, OptionKind, ProfileId, RateLimit, RateWindow, RequestId, SessionId, Timestamp, Usage,
};
use serde_json::{Map, Value, json};

/// The hook schema the mappers were written against (fixtures are tagged with it).
pub const MAPPER_SCHEMA: &str = "claude-hooks/2.1.330";

/// Where and when a payload arrived.
#[derive(Clone, Copy, Debug)]
pub struct MapContext<'a> {
    pub session: &'a SessionId,
    pub ts: Timestamp,
    /// The CLI version of the session, when known (events are tagged with it).
    pub cli_version: Option<&'a str>,
}

fn s<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    v.get(key).and_then(Value::as_str)
}

fn put(m: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(v) = value
        && !v.is_null()
    {
        m.insert(key.to_string(), v);
    }
}

fn put_str(m: &mut Map<String, Value>, key: &str, value: Option<&str>) {
    put(m, key, value.map(|v| Value::String(v.to_string())));
}

fn field(v: &Value, key: &str) -> Option<Value> {
    v.get(key).cloned()
}

/// The universal and conditional input fields every event carries (hooks.md common fields;
/// B2 HOOK-70: `permission_mode` `default` means Manual, `effort` is an object).
fn common(body: &Value, event: &str, ctx: &MapContext<'_>) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("hookEvent".into(), Value::String(event.to_string()));
    put_str(&mut m, "vendorSessionId", s(body, "session_id"));
    put_str(&mut m, "transcriptPath", s(body, "transcript_path"));
    put_str(&mut m, "cwd", s(body, "cwd"));
    put_str(&mut m, "agentId", s(body, "agent_id"));
    put_str(&mut m, "agentType", s(body, "agent_type"));
    put_str(&mut m, "permissionMode", s(body, "permission_mode"));
    put_str(&mut m, "promptId", s(body, "prompt_id"));
    put_str(&mut m, "effort", body.get("effort").and_then(|e| e.get("level")).and_then(Value::as_str));
    put_str(&mut m, "cliVersion", ctx.cli_version);
    m
}

fn event(ctx: &MapContext<'_>, kind: EventKind, source: EventSource, payload: Map<String, Value>) -> Event {
    Event::new(ctx.session.clone(), ctx.ts, kind, source, Value::Object(payload))
}

/// How a Notification type affects the session (brief §4.2, §8.6, §8.8; B2 HOOK-02,
/// HOOK-05, GAP-HOOK-01..19).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotificationClass {
    /// A dialog is open in the terminal (lagging: ~6 s after the dialog appeared).
    DialogOpen,
    /// An MCP elicitation finished.
    DialogClosed,
    /// `quota_auto_resume_fired`: the CLI continued after a usage limit on its own.
    UsageLimitContinued,
    /// `quota_auto_resume_stale`: the limit reset; the user presses Enter in the terminal.
    UsageLimitResetWaiting,
    /// `quota_auto_resume_disabled`: the wait ended without continuing.
    UsageLimitEnded,
    /// `auth_storage_failure`.
    LoginProblem,
    AuthSuccess,
    /// `idle_prompt`: not an Idle signal (B2 GAP-HOOK-09).
    IdleReminder,
    AgentCompleted,
    Plugin,
    Other,
}

impl NotificationClass {
    pub fn classify(notification_type: &str) -> NotificationClass {
        match notification_type {
            "permission_prompt" | "elicitation_dialog" | "elicitation_url_dialog" | "agent_needs_input" => {
                NotificationClass::DialogOpen
            }
            "elicitation_complete" | "elicitation_response" => NotificationClass::DialogClosed,
            "quota_auto_resume_fired" => NotificationClass::UsageLimitContinued,
            "quota_auto_resume_stale" => NotificationClass::UsageLimitResetWaiting,
            "quota_auto_resume_disabled" => NotificationClass::UsageLimitEnded,
            "auth_storage_failure" => NotificationClass::LoginProblem,
            "auth_success" => NotificationClass::AuthSuccess,
            "idle_prompt" => NotificationClass::IdleReminder,
            "agent_completed" => NotificationClass::AgentCompleted,
            "plugin_notification" => NotificationClass::Plugin,
            _ => NotificationClass::Other,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            NotificationClass::DialogOpen => "dialogOpen",
            NotificationClass::DialogClosed => "dialogClosed",
            NotificationClass::UsageLimitContinued => "usageLimitContinued",
            NotificationClass::UsageLimitResetWaiting => "usageLimitResetWaiting",
            NotificationClass::UsageLimitEnded => "usageLimitEnded",
            NotificationClass::LoginProblem => "loginProblem",
            NotificationClass::AuthSuccess => "authSuccess",
            NotificationClass::IdleReminder => "idleReminder",
            NotificationClass::AgentCompleted => "agentCompleted",
            NotificationClass::Plugin => "plugin",
            NotificationClass::Other => "other",
        }
    }
}

/// `StopFailure.error` (11 documented values, B2 HOOK-82).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StopError {
    RateLimit,
    AuthenticationFailed,
    OauthOrgNotAllowed,
    AccountOnHold,
    BillingError,
    InvalidRequest,
    ModelNotFound,
    ServerError,
    MaxOutputTokens,
    CloudCredentialError,
    Unknown(String),
}

impl StopError {
    pub fn parse(value: &str) -> StopError {
        match value {
            "rate_limit" => StopError::RateLimit,
            "authentication_failed" => StopError::AuthenticationFailed,
            "oauth_org_not_allowed" => StopError::OauthOrgNotAllowed,
            "account_on_hold" => StopError::AccountOnHold,
            "billing_error" => StopError::BillingError,
            "invalid_request" => StopError::InvalidRequest,
            "model_not_found" => StopError::ModelNotFound,
            "server_error" => StopError::ServerError,
            "max_output_tokens" => StopError::MaxOutputTokens,
            "cloud_credential_error" => StopError::CloudCredentialError,
            other => StopError::Unknown(other.to_string()),
        }
    }

    pub fn as_str(&self) -> &str {
        match self {
            StopError::RateLimit => "rateLimit",
            StopError::AuthenticationFailed => "authenticationFailed",
            StopError::OauthOrgNotAllowed => "oauthOrgNotAllowed",
            StopError::AccountOnHold => "accountOnHold",
            StopError::BillingError => "billingError",
            StopError::InvalidRequest => "invalidRequest",
            StopError::ModelNotFound => "modelNotFound",
            StopError::ServerError => "serverError",
            StopError::MaxOutputTokens => "maxOutputTokens",
            StopError::CloudCredentialError => "cloudCredentialError",
            StopError::Unknown(_) => "unknown",
        }
    }

    /// Usage-limit and billing stops close the input gate until the next prompt (B2 POL-27).
    pub fn blocks_input(&self) -> bool {
        matches!(self, StopError::RateLimit | StopError::BillingError)
    }

    /// Sign-in problems (shown as a login problem, never as a reason to switch accounts).
    pub fn is_login_problem(&self) -> bool {
        matches!(self, StopError::AuthenticationFailed | StopError::OauthOrgNotAllowed | StopError::AccountOnHold)
    }
}

/// One `background_tasks` entry of Stop / SubagentStop (hooks.md Stop input).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BackgroundTaskEntry {
    pub id: String,
    pub kind: BackgroundTaskKind,
    pub status: Option<String>,
    pub description: Option<String>,
    pub name: Option<String>,
}

pub fn task_kind(label: &str) -> BackgroundTaskKind {
    match label {
        "shell" => BackgroundTaskKind::Shell,
        "subagent" => BackgroundTaskKind::Subagent,
        "workflow" => BackgroundTaskKind::Workflow,
        "monitor" => BackgroundTaskKind::Monitor,
        "teammate" => BackgroundTaskKind::Teammate,
        "MCP task" => BackgroundTaskKind::McpTask,
        other => BackgroundTaskKind::Other(other.to_string()),
    }
}

/// Parses `background_tasks`, skipping entries without an id.
pub fn parse_background_tasks(body: &Value) -> Vec<BackgroundTaskEntry> {
    body.get("background_tasks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|t| {
            Some(BackgroundTaskEntry {
                id: s(t, "id")?.to_string(),
                kind: task_kind(s(t, "type").unwrap_or("")),
                status: s(t, "status").map(str::to_string),
                description: s(t, "description").map(str::to_string),
                name: s(t, "name").map(str::to_string),
            })
        })
        .collect()
}

fn tasks_payload(body: &Value) -> Option<Map<String, Value>> {
    let tasks = body.get("background_tasks").and_then(Value::as_array)?;
    let mut m = Map::new();
    let list: Vec<Value> = tasks
        .iter()
        .filter(|t| s(t, "id").is_some())
        .map(|t| {
            let mut e = Map::new();
            put_str(&mut e, "id", s(t, "id"));
            e.insert("kind".into(), serde_json::to_value(task_kind(s(t, "type").unwrap_or(""))).unwrap_or(Value::Null));
            for (from, to) in [
                ("type", "typeLabel"),
                ("status", "status"),
                ("description", "description"),
                ("command", "command"),
                ("agent_type", "agentType"),
                ("server", "server"),
                ("tool", "tool"),
                ("name", "name"),
            ] {
                put_str(&mut e, to, s(t, from));
            }
            Value::Object(e)
        })
        .collect();
    m.insert("backgroundTasks".into(), Value::Array(list));
    let crons: Vec<Value> = body
        .get("session_crons")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|c| {
            let mut e = Map::new();
            put_str(&mut e, "id", s(c, "id"));
            put_str(&mut e, "schedule", s(c, "schedule"));
            put(&mut e, "recurring", c.get("recurring").filter(|v| v.is_boolean()).cloned());
            put_str(&mut e, "prompt", s(c, "prompt"));
            Value::Object(e)
        })
        .collect();
    m.insert("sessionCrons".into(), Value::Array(crons));
    Some(m)
}

/// Maps one observation hook (everything except the decision hooks, see [`map_decision`])
/// to zero or more events with `EventSource::Hook`.
pub fn map_hook(event_name: &str, body: &Value, ctx: &MapContext<'_>) -> Vec<Event> {
    let mut p = common(body, event_name, ctx);
    let hook = |kind: EventKind, payload: Map<String, Value>| event(ctx, kind, EventSource::Hook, payload);
    match event_name {
        "UserPromptSubmit" => {
            // Also fires for turns the CLI starts itself (/loop, background reports,
            // usage-limit continuation): attribution is the delivery check's job (B2 HOOK-10).
            put_str(&mut p, "prompt", s(body, "prompt"));
            put_str(&mut p, "sessionTitle", s(body, "session_title"));
            vec![hook(EventKind::UserPrompt, p)]
        }
        "MessageDisplay" => {
            put_str(&mut p, "turnId", s(body, "turn_id"));
            put_str(&mut p, "messageId", s(body, "message_id"));
            put(&mut p, "index", body.get("index").filter(|v| v.is_u64()).cloned());
            p.insert("final".into(), Value::Bool(body.get("final").and_then(Value::as_bool).unwrap_or(false)));
            p.insert("delta".into(), Value::String(s(body, "delta").unwrap_or("").to_string()));
            vec![hook(EventKind::AgentText, p)]
        }
        "PreToolUse" => {
            tool_fields(&mut p, body);
            vec![hook(EventKind::ToolCallStarted, p)]
        }
        "PostToolUse" => {
            tool_fields(&mut p, body);
            put(&mut p, "toolResponse", field(body, "tool_response"));
            put(&mut p, "durationMs", body.get("duration_ms").filter(|v| v.is_number()).cloned());
            vec![hook(EventKind::ToolCallFinished, p)]
        }
        "PostToolUseFailure" => {
            tool_fields(&mut p, body);
            put_str(&mut p, "error", s(body, "error"));
            p.insert(
                "isInterrupt".into(),
                Value::Bool(body.get("is_interrupt").and_then(Value::as_bool).unwrap_or(false)),
            );
            put(&mut p, "durationMs", body.get("duration_ms").filter(|v| v.is_number()).cloned());
            vec![hook(EventKind::ToolCallFailed, p)]
        }
        "PermissionDenied" => {
            // Fires only for auto-mode denials (B2 HOOK-76).
            tool_fields(&mut p, body);
            p.insert("deniedByAutoMode".into(), Value::Bool(true));
            put_str(&mut p, "reason", s(body, "reason"));
            vec![hook(EventKind::ToolCallFailed, p)]
        }
        "PostToolBatch" => {
            let ids: Vec<Value> = body
                .get("tool_calls")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|c| s(c, "tool_use_id").map(|id| Value::String(id.to_string())))
                .collect();
            p.insert("toolUseIds".into(), Value::Array(ids));
            vec![hook(EventKind::Other("ToolBatchCompleted".into()), p)]
        }
        "SubagentStart" => vec![hook(EventKind::SubagentStarted, p)],
        "SubagentStop" => {
            put_str(&mut p, "agentTranscriptPath", s(body, "agent_transcript_path"));
            put_str(&mut p, "lastAssistantMessage", s(body, "last_assistant_message"));
            // Internal agents (prompt suggestions, /btw) report an empty agent_type.
            p.insert("internal".into(), Value::Bool(s(body, "agent_type").is_none_or(str::is_empty)));
            let mut out = vec![hook(EventKind::SubagentStopped, p)];
            if let Some(tasks) = tasks_payload(body) {
                out.push(hook(EventKind::BackgroundTasksChanged, with_common(tasks, body, event_name, ctx)));
            }
            out
        }
        "Stop" => {
            put_str(&mut p, "lastAssistantMessage", s(body, "last_assistant_message"));
            put(&mut p, "stopHookActive", body.get("stop_hook_active").filter(|v| v.is_boolean()).cloned());
            let tasks = tasks_payload(body);
            if let Some(t) = &tasks {
                p.extend(t.clone());
            }
            let mut out = vec![hook(EventKind::TurnCompleted, p)];
            if let Some(t) = tasks {
                out.push(hook(EventKind::BackgroundTasksChanged, with_common(t, body, event_name, ctx)));
            }
            out
        }
        "StopFailure" => {
            let raw = s(body, "error").unwrap_or("unknown");
            let error = StopError::parse(raw);
            p.insert("error".into(), Value::String(error.as_str().to_string()));
            p.insert("errorRaw".into(), Value::String(raw.to_string()));
            p.insert("blocksInput".into(), Value::Bool(error.blocks_input()));
            p.insert("loginProblem".into(), Value::Bool(error.is_login_problem()));
            put_str(&mut p, "errorDetails", s(body, "error_details"));
            // For StopFailure this is the API error string, not Claude's output.
            put_str(&mut p, "message", s(body, "last_assistant_message"));
            vec![hook(EventKind::TurnFailed, p)]
        }
        "Notification" => {
            let kind = s(body, "notification_type").unwrap_or("");
            p.insert("notificationType".into(), Value::String(kind.to_string()));
            p.insert("class".into(), Value::String(NotificationClass::classify(kind).as_str().to_string()));
            put_str(&mut p, "message", s(body, "message"));
            put_str(&mut p, "title", s(body, "title"));
            vec![hook(EventKind::Notification, p)]
        }
        "PreCompact" => {
            put_str(&mut p, "trigger", s(body, "trigger"));
            put_str(&mut p, "customInstructions", s(body, "custom_instructions"));
            vec![hook(EventKind::CompactionStarted, p)]
        }
        "PostCompact" => {
            put_str(&mut p, "trigger", s(body, "trigger"));
            put_str(&mut p, "compactSummary", s(body, "compact_summary"));
            vec![hook(EventKind::CompactionFinished, p)]
        }
        "SessionStart" => {
            put_str(&mut p, "source", s(body, "source"));
            put_str(&mut p, "model", s(body, "model"));
            put_str(&mut p, "sessionTitle", s(body, "session_title"));
            // Only a SessionStart without agent_id is the main session's (B2 CLN-80).
            p.insert("main".into(), Value::Bool(s(body, "agent_id").is_none()));
            for (from, to) in [
                ("seconds_since_last_response", "secondsSinceLastResponse"),
                ("context_tokens", "contextTokens"),
                ("estimated_cache_write_usd", "estimatedCacheWriteUsd"),
            ] {
                put(&mut p, to, body.get(from).filter(|v| v.is_number()).cloned());
            }
            put(
                &mut p,
                "promptCacheLikelyExpired",
                body.get("prompt_cache_likely_expired").filter(|v| v.is_boolean()).cloned(),
            );
            vec![hook(EventKind::VendorSessionStarted, p)]
        }
        "SessionEnd" => {
            put_str(&mut p, "reason", s(body, "reason"));
            vec![hook(EventKind::VendorSessionEnded, p)]
        }
        "TaskCreated" | "TaskCompleted" => {
            p.insert(
                "change".into(),
                Value::String(if event_name == "TaskCreated" { "created" } else { "completed" }.into()),
            );
            put_str(&mut p, "taskId", s(body, "task_id"));
            put_str(&mut p, "taskSubject", s(body, "task_subject"));
            put_str(&mut p, "taskDescription", s(body, "task_description"));
            put_str(&mut p, "teammateName", s(body, "teammate_name"));
            vec![hook(EventKind::TaskListChanged, p)]
        }
        "CwdChanged" => {
            put_str(&mut p, "oldCwd", s(body, "old_cwd"));
            put_str(&mut p, "newCwd", s(body, "new_cwd"));
            vec![hook(EventKind::Other("CwdChanged".into()), p)]
        }
        "ElicitationResult" => {
            put_str(&mut p, "mcpServerName", s(body, "mcp_server_name"));
            put_str(&mut p, "elicitationId", s(body, "elicitation_id"));
            put_str(&mut p, "mode", s(body, "mode"));
            put_str(&mut p, "action", s(body, "action"));
            vec![hook(EventKind::Other("ElicitationResult".into()), p)]
        }
        "PermissionRequest" | "Elicitation" => {
            // Decision hooks normally arrive through `map_decision`; as an observation
            // only the tool name is kept.
            put_str(&mut p, "toolName", s(body, "tool_name"));
            put_str(&mut p, "mcpServerName", s(body, "mcp_server_name"));
            vec![hook(EventKind::Other(event_name.to_string()), p)]
        }
        other => vec![hook(EventKind::Other(other.to_string()), p)],
    }
}

fn with_common(
    mut extra: Map<String, Value>,
    body: &Value,
    event_name: &str,
    ctx: &MapContext<'_>,
) -> Map<String, Value> {
    let mut m = common(body, event_name, ctx);
    m.append(&mut extra);
    m
}

fn tool_fields(p: &mut Map<String, Value>, body: &Value) {
    put_str(p, "toolUseId", s(body, "tool_use_id"));
    put_str(p, "toolName", s(body, "tool_name"));
    put(p, "toolInput", field(body, "tool_input"));
    put(p, "mcpServer", body.get("mcp_server").filter(|v| v.is_object()).cloned());
}

// ---------------------------------------------------------------------------------------
// Statusline
// ---------------------------------------------------------------------------------------

/// What one statusline payload tells (brief A.5, §8.6).
#[derive(Clone, Debug, PartialEq)]
pub struct StatuslineUpdate {
    pub vendor_session_id: Option<String>,
    pub cli_version: Option<String>,
    pub model: Option<String>,
    /// `vim.mode` when vim editor mode is on (input gate).
    pub vim_mode: Option<String>,
    pub usage: Option<Usage>,
    /// Account-level plan usage, stored per profile (latest wins).
    pub rate_limits: Vec<RateLimit>,
    /// `UsageUpdated` and `RateLimitUpdated` events (`EventSource::Statusline`).
    pub events: Vec<Event>,
}

fn f64_at(v: &Value, path: &[&str]) -> Option<f64> {
    let mut cur = v;
    for key in path {
        cur = cur.get(*key)?;
    }
    cur.as_f64().filter(|f| f.is_finite())
}

fn u64_at(v: &Value, path: &[&str]) -> Option<u64> {
    f64_at(v, path).filter(|f| *f >= 0.0).map(|f| f as u64)
}

/// Maps the statusline JSON the relay forwards.
pub fn map_statusline(body: &Value, ctx: &MapContext<'_>, profile: &ProfileId) -> StatuslineUpdate {
    let model = body.get("model").and_then(|m| s(m, "id").or_else(|| s(m, "display_name"))).map(str::to_string);
    let vim_mode = body.get("vim").and_then(|v| s(v, "mode")).map(str::to_string);
    let usage = if body.get("context_window").is_some() || body.get("cost").is_some() {
        Some(Usage {
            input_tokens: u64_at(body, &["context_window", "total_input_tokens"]).unwrap_or(0),
            output_tokens: u64_at(body, &["context_window", "total_output_tokens"]).unwrap_or(0),
            cache_read_tokens: u64_at(body, &["context_window", "current_usage", "cache_read_input_tokens"])
                .unwrap_or(0),
            cache_write_tokens: u64_at(body, &["context_window", "current_usage", "cache_creation_input_tokens"])
                .unwrap_or(0),
            cost_estimate_usd: f64_at(body, &["cost", "total_cost_usd"]),
            context_used_pct: f64_at(body, &["context_window", "used_percentage"]),
        })
    } else {
        None
    };
    let mut rate_limits = Vec::new();
    if let Some(limits) = body.get("rate_limits").and_then(Value::as_object) {
        for (key, window) in [
            ("five_hour", RateWindow::FiveHour),
            ("seven_day", RateWindow::SevenDay),
            ("spend_limit", RateWindow::Other),
        ] {
            let Some(w) = limits.get(key) else { continue };
            let Some(used) = f64_at(w, &["used_percentage"]) else { continue };
            let resets_at =
                f64_at(w, &["resets_at"]).filter(|f| *f > 0.0).map(|f| Timestamp::from_unix_seconds(f as i64));
            rate_limits.push(RateLimit {
                profile_id: profile.clone(),
                window,
                used_pct: used,
                resets_at,
                observed_at: ctx.ts,
            });
        }
    }
    let mut events = Vec::new();
    let mut base = Map::new();
    put_str(&mut base, "vendorSessionId", s(body, "session_id"));
    put_str(&mut base, "cliVersion", s(body, "version").or(ctx.cli_version));
    if let Some(u) = &usage {
        let mut p = base.clone();
        p.insert("usage".into(), serde_json::to_value(u).unwrap_or(Value::Null));
        put_str(&mut p, "model", model.as_deref());
        events.push(event(ctx, EventKind::UsageUpdated, EventSource::Statusline, p));
    }
    if !rate_limits.is_empty() {
        let mut p = base;
        p.insert("rateLimits".into(), serde_json::to_value(&rate_limits).unwrap_or(Value::Null));
        events.push(event(ctx, EventKind::RateLimitUpdated, EventSource::Statusline, p));
    }
    StatuslineUpdate {
        vendor_session_id: s(body, "session_id").map(str::to_string),
        cli_version: s(body, "version").map(str::to_string),
        model,
        vim_mode,
        usage,
        rate_limits,
        events,
    }
}

// ---------------------------------------------------------------------------------------
// Interaction cards (decision hooks)
// ---------------------------------------------------------------------------------------

/// Inputs for turning a decision hook into a card.
#[derive(Clone, Copy, Debug)]
pub struct DecisionContext<'a> {
    pub map: MapContext<'a>,
    /// The bridge's id of the open request.
    pub request: &'a RequestId,
    /// When the hook request times out (the card turns read-only).
    pub expires_at: Option<Timestamp>,
    /// Managed `allowManagedPermissionRulesOnly`: no rule-saving "always" options (B2 HOOK-37).
    pub managed_rules_only: bool,
    /// The user enabled bypass for this session and policy allows it (brief A.2).
    pub bypass_available: bool,
    /// The card lets the user pick where an "allow" rule suggestion is saved (structured
    /// chats, docs/design/chat-structured.md §3): such options list the other rule
    /// destinations in `scopes`, and an answer may name one of them.
    pub choose_scope: bool,
    /// A question may be answered in the user's own words ("Other…"). V1 saw it on the stdio
    /// permission host (spike-v1.md, b1-main:67); the hook route keeps the offered labels.
    pub question_free_text: bool,
}

/// The longest answer in the user's own words (characters).
pub const MAX_FREE_TEXT: usize = 4000;

#[derive(Clone, Debug, PartialEq)]
struct QuestionSpec {
    question: String,
    labels: Vec<String>,
    multi: bool,
}

#[derive(Clone, Debug, PartialEq)]
enum Origin {
    Permission { suggestions: Vec<(String, Value)> },
    Question { questions_raw: Value, questions: Vec<QuestionSpec>, free_text: bool },
    Plan { tool_input: Value, mode_options: Vec<(String, Value)> },
    Elicitation { url: Option<String>, keys: Option<Vec<String>> },
}

/// An open card and what is needed to answer it.
#[derive(Clone, Debug, PartialEq)]
pub struct PendingInteraction {
    pub request: InteractionRequest,
    origin: Origin,
}

impl PendingInteraction {
    /// For a URL-mode elicitation: the URL the app opens in the system browser after the
    /// user's click, before answering (B2 HOOK-101).
    pub fn url_to_open(&self) -> Option<&str> {
        match &self.origin {
            Origin::Elicitation { url, .. } => url.as_deref(),
            _ => None,
        }
    }

    /// The `InteractionOpened` event for the timeline.
    pub fn opened_event(&self, ctx: &MapContext<'_>) -> Event {
        let mut p = Map::new();
        p.insert("request".into(), serde_json::to_value(&self.request).unwrap_or(Value::Null));
        event(ctx, EventKind::InteractionOpened, EventSource::Hook, p)
    }
}

fn option(id: &str, label: String, kind: OptionKind, scope: Option<&str>, detail: Option<String>) -> InteractionOption {
    InteractionOption { id: id.to_string(), label, kind, scope: scope.map(str::to_string), detail, scopes: vec![] }
}

/// The rule destinations a user may pick on a card, in the order the picker lists them.
pub const RULE_DESTINATIONS: &[&str] = &["session", "localSettings", "projectSettings", "userSettings"];

/// Where a rule saved to `dest` applies, as the end of an option label. `cliArg` and
/// unknown destinations are not offered.
fn destination_phrase(dest: &str) -> Option<&'static str> {
    match dest {
        "session" => Some("for this chat"),
        "localSettings" => Some("in this project (for you)"),
        "projectSettings" => Some("in this project, for everyone"),
        "userSettings" => Some("in all your projects"),
        _ => None,
    }
}

/// A permission mode as the UI names it.
fn mode_label(mode: &str) -> &str {
    match mode {
        "default" => "Manual",
        "acceptEdits" => "Accept edits",
        "plan" => "Plan",
        "auto" => "Auto",
        "dontAsk" => "Don't ask",
        "bypassPermissions" => "Bypass permissions",
        other => other,
    }
}

fn rules_text(sugg: &Value) -> String {
    sugg.get("rules")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let tool = s(r, "toolName")?;
            Some(match s(r, "ruleContent") {
                Some(c) => format!("{tool}({c})"),
                None => tool.to_string(),
            })
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// An "allow" rule suggestion the user may re-scope on the card.
fn is_allow_rule(sugg: &Value) -> bool {
    s(sugg, "type") == Some("addRules") && s(sugg, "behavior") == Some("allow")
}

/// A label for one permission suggestion, or `None` when it must not be offered. The label
/// names where the CLI suggested to save it (the card's picker may change that).
fn suggestion_option(index: usize, sugg: &Value, ctx: &DecisionContext<'_>) -> Option<InteractionOption> {
    let kind = s(sugg, "type")?;
    let dest = s(sugg, "destination")?;
    let phrase = destination_phrase(dest)?;
    let text = match kind {
        "addRules" | "replaceRules" | "removeRules" => {
            if ctx.managed_rules_only {
                return None;
            }
            let rules = rules_text(sugg);
            if rules.is_empty() {
                return None;
            }
            match (kind, s(sugg, "behavior")) {
                ("addRules", Some("allow")) if dest == "session" => format!("Allow {rules} {phrase}"),
                ("addRules", Some("allow")) => format!("Always allow {rules} {phrase}"),
                (_, Some(behavior)) => {
                    format!("Allow, and {} {behavior} rules {rules} {phrase}", &kind[..kind.len() - 5].to_lowercase())
                }
                _ => return None,
            }
        }
        "setMode" => {
            let mode = s(sugg, "mode")?;
            if mode == "bypassPermissions" && !ctx.bypass_available {
                return None;
            }
            format!("Allow, and switch to {} {phrase}", mode_label(mode))
        }
        "addDirectories" | "removeDirectories" => {
            let dirs: Vec<&str> =
                sugg.get("directories").and_then(Value::as_array)?.iter().filter_map(Value::as_str).collect();
            if dirs.is_empty() {
                return None;
            }
            match (kind, dest, ctx.choose_scope) {
                // A chat keeps it in its Folders list and passes it as `--add-dir` from the
                // next start on (docs/design/chat-structured.md §3); the card shows the path.
                ("addDirectories", "session", true) if dirs.len() == 1 => {
                    "Allow, and add this folder to the chat".into()
                }
                ("addDirectories", "session", true) => "Allow, and add these folders to the chat".into(),
                _ => {
                    let verb = if kind == "addDirectories" { "add" } else { "remove" };
                    format!("Allow, and {verb} {} {phrase}", dirs.join(", "))
                }
            }
        }
        _ => return None,
    };
    let option_kind = if dest == "session" { OptionKind::AllowSession } else { OptionKind::AllowAlways };
    let mut opt = option(
        &format!("always-{index}"),
        text,
        option_kind,
        Some(dest),
        Some(serde_json::to_string(sugg).unwrap_or_default()),
    );
    if ctx.choose_scope && is_allow_rule(sugg) {
        opt.scopes = std::iter::once(dest)
            .chain(RULE_DESTINATIONS.iter().copied().filter(|d| *d != dest))
            .map(str::to_string)
            .collect();
    }
    Some(opt)
}

fn parse_questions(input: &Value) -> Option<Vec<QuestionSpec>> {
    let list = input.get("questions")?.as_array()?;
    if list.is_empty() {
        return None;
    }
    list.iter()
        .map(|q| {
            let labels: Vec<String> =
                q.get("options")?.as_array()?.iter().filter_map(|o| s(o, "label").map(str::to_string)).collect();
            if labels.is_empty() {
                return None;
            }
            Some(QuestionSpec {
                question: s(q, "question")?.to_string(),
                labels,
                multi: q.get("multiSelect").and_then(Value::as_bool).unwrap_or(false),
            })
        })
        .collect()
}

/// The JSON Schema form of an AskUserQuestion card: one property `q<i>` per question,
/// restricted to the offered labels, or, with `free_text`, one of them or the user's own
/// words (`anyOf` of the label enum and a bounded string).
fn question_form(input: &Value, questions: &[QuestionSpec], free_text: bool) -> Value {
    let raw = input.get("questions").and_then(Value::as_array);
    let mut props = Map::new();
    let mut required = Vec::new();
    for (i, q) in questions.iter().enumerate() {
        let raw_q = raw.and_then(|r| r.get(i));
        let descriptions: Vec<Value> = raw_q
            .and_then(|r| r.get("options"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|o| Value::String(s(o, "description").unwrap_or("").to_string()))
            .collect();
        let labels = json!({ "type": "string", "enum": q.labels });
        let choice = if free_text {
            json!({ "anyOf": [labels, { "type": "string", "minLength": 1, "maxLength": MAX_FREE_TEXT }] })
        } else {
            labels
        };
        let mut prop = if q.multi {
            json!({ "type": "array", "items": choice, "uniqueItems": true, "minItems": 1 })
        } else {
            choice
        };
        prop["title"] = Value::String(q.question.clone());
        if let Some(header) = raw_q.and_then(|r| s(r, "header")) {
            prop["description"] = Value::String(header.to_string());
        }
        prop["x-optionDescriptions"] = Value::Array(descriptions);
        props.insert(format!("q{i}"), prop);
        required.push(Value::String(format!("q{i}")));
    }
    json!({ "type": "object", "properties": props, "required": required, "additionalProperties": false })
}

/// Maps a decision hook (`PermissionRequest`, `Elicitation`) to a card. Returns `None`
/// for other events or payloads too broken to show in full.
pub fn map_decision(event_name: &str, body: &Value, ctx: &DecisionContext<'_>) -> Option<PendingInteraction> {
    match event_name {
        "PermissionRequest" => map_permission(body, ctx),
        "Elicitation" => map_elicitation(body, ctx),
        _ => None,
    }
}

fn request(ctx: &DecisionContext<'_>, kind: InteractionKind, title: String, payload: Value) -> InteractionRequest {
    InteractionRequest {
        id: ctx.request.clone(),
        session_id: ctx.map.session.clone(),
        item_id: None,
        kind,
        title,
        payload,
        options: Vec::new(),
        form: None,
        expires_at: ctx.expires_at,
    }
}

fn map_permission(body: &Value, ctx: &DecisionContext<'_>) -> Option<PendingInteraction> {
    let tool = s(body, "tool_name")?.to_string();
    let input = body.get("tool_input").cloned().unwrap_or_else(|| json!({}));
    let suggestions: Vec<Value> =
        body.get("permission_suggestions").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut payload = common(body, "PermissionRequest", &ctx.map);
    payload.insert("toolName".into(), Value::String(tool.clone()));
    payload.insert("toolInput".into(), input.clone());
    put(&mut payload, "mcpServer", body.get("mcp_server").filter(|v| v.is_object()).cloned());
    payload.insert("permissionSuggestions".into(), Value::Array(suggestions.clone()));

    match tool.as_str() {
        "AskUserQuestion" => {
            let questions = parse_questions(&input);
            let mut req = request(ctx, InteractionKind::Question, tool, Value::Object(payload));
            if let Some(q) = &questions {
                req.form = Some(question_form(&input, q, ctx.question_free_text));
                req.options.push(option("submit", "Submit answers".into(), OptionKind::AllowOnce, None, None));
            }
            req.options.push(option("decline", "Decline".into(), OptionKind::Deny, None, None));
            Some(PendingInteraction {
                request: req,
                origin: Origin::Question {
                    questions_raw: input.get("questions").cloned().unwrap_or(Value::Null),
                    questions: questions.unwrap_or_default(),
                    free_text: ctx.question_free_text,
                },
            })
        }
        "ExitPlanMode" => {
            let mut req = request(ctx, InteractionKind::PlanApproval, tool, Value::Object(payload));
            req.options.push(option(
                "approve",
                "Approve".into(),
                OptionKind::AllowOnce,
                None,
                Some("Leaves plan mode for the mode that was active before it".into()),
            ));
            let mut mode_options = Vec::new();
            for (i, sugg) in suggestions.iter().enumerate() {
                let (Some("setMode"), Some("session"), Some(mode)) =
                    (s(sugg, "type"), s(sugg, "destination"), s(sugg, "mode"))
                else {
                    continue;
                };
                if mode == "plan" || (mode == "bypassPermissions" && !ctx.bypass_available) {
                    continue;
                }
                let id = format!("approve-mode-{i}");
                let label = match mode {
                    "acceptEdits" => "Approve and accept edits".to_string(),
                    "auto" => "Approve and switch to Auto".to_string(),
                    _ => format!("Approve and switch to {}", mode_label(mode)),
                };
                req.options.push(option(
                    &id,
                    label,
                    OptionKind::AllowSession,
                    Some("session"),
                    Some(serde_json::to_string(sugg).unwrap_or_default()),
                ));
                mode_options.push((id, sugg.clone()));
            }
            req.options.push(option(
                "keep-planning",
                "Keep planning".into(),
                OptionKind::Deny,
                None,
                Some("Sends your feedback to Claude and stays in plan mode".into()),
            ));
            Some(PendingInteraction { request: req, origin: Origin::Plan { tool_input: input, mode_options } })
        }
        _ => {
            let mut req = request(ctx, InteractionKind::Permission, tool, Value::Object(payload));
            req.options.push(option("allow-once", "Allow once".into(), OptionKind::AllowOnce, None, None));
            let mut offered: Vec<(String, Value)> = Vec::new();
            for (i, sugg) in suggestions.iter().enumerate() {
                // With the scope picker, one option per rule set: the same rules suggested
                // for another destination are a scope the picker already offers.
                let same_rules = |o: &Value| {
                    is_allow_rule(o) && o.get("rules") == sugg.get("rules") && o.get("behavior") == sugg.get("behavior")
                };
                if ctx.choose_scope && is_allow_rule(sugg) && offered.iter().any(|(_, o)| same_rules(o)) {
                    continue;
                }
                if let Some(opt) = suggestion_option(i, sugg, ctx) {
                    offered.push((opt.id.clone(), sugg.clone()));
                    req.options.push(opt);
                }
            }
            req.options.push(option("deny", "Deny".into(), OptionKind::Deny, None, None));
            Some(PendingInteraction { request: req, origin: Origin::Permission { suggestions: offered } })
        }
    }
}

fn map_elicitation(body: &Value, ctx: &DecisionContext<'_>) -> Option<PendingInteraction> {
    let server = s(body, "mcp_server_name").unwrap_or("").to_string();
    let mode = s(body, "mode").unwrap_or("form");
    let mut payload = common(body, "Elicitation", &ctx.map);
    payload.insert("mcpServerName".into(), Value::String(server.clone()));
    put_str(&mut payload, "message", s(body, "message"));
    payload.insert("mode".into(), Value::String(mode.to_string()));
    put_str(&mut payload, "url", s(body, "url"));
    put_str(&mut payload, "elicitationId", s(body, "elicitation_id"));
    let mut req = request(ctx, InteractionKind::Elicitation, server, Value::Object(payload));
    let url = if mode == "url" { s(body, "url").map(str::to_string) } else { None };
    let mut keys = None;
    if let Some(u) = &url {
        req.options.push(option(
            "open-url",
            "Open in browser".into(),
            OptionKind::Custom,
            None,
            Some(format!("Opens {u} in the system browser, then continues")),
        ));
    } else if mode == "url" {
        // A URL-mode request without a URL cannot be shown in full: terminal only.
    } else {
        let schema = body
            .get("requested_schema")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({ "type": "object" }));
        keys = schema.get("properties").and_then(Value::as_object).map(|p| p.keys().cloned().collect());
        req.form = Some(schema);
        req.options.push(option("accept", "Submit".into(), OptionKind::AllowOnce, None, None));
    }
    req.options.push(option("decline", "Decline".into(), OptionKind::Deny, None, None));
    req.options.push(option("cancel", "Cancel".into(), OptionKind::Cancel, None, None));
    Some(PendingInteraction { request: req, origin: Origin::Elicitation { url, keys } })
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum AnswerError {
    #[error("the card has no option {0:?}")]
    UnknownOption(String),
    #[error("this answer needs form values")]
    MissingFormValues,
    #[error("invalid answer: {0}")]
    Invalid(String),
}

fn permission_output(decision: Value) -> Value {
    json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } })
}

fn deny_decision(message: Option<&str>, fallback: &str) -> Value {
    let message = message.map(str::trim).filter(|m| !m.is_empty()).unwrap_or(fallback);
    permission_output(json!({ "behavior": "deny", "message": message, "interrupt": false }))
}

fn elicitation_output(action: &str, content: Option<Value>) -> Value {
    let mut out = json!({ "hookEventName": "Elicitation", "action": action });
    if let Some(c) = content {
        out["content"] = c;
    }
    json!({ "hookSpecificOutput": out })
}

/// The hook response body for the user's answer, or `None` to hand back to the terminal.
pub fn answer_body(pending: &PendingInteraction, answer: &InteractionAnswer) -> Result<Option<Value>, AnswerError> {
    if answer.is_hand_back() {
        return Ok(None);
    }
    let option_id = answer.option_id.as_deref().ok_or(AnswerError::UnknownOption(String::new()))?;
    if !pending.request.options.iter().any(|o| o.id == option_id) {
        return Err(AnswerError::UnknownOption(option_id.to_string()));
    }
    let body = match &pending.origin {
        Origin::Permission { suggestions } => match option_id {
            "allow-once" => permission_output(json!({ "behavior": "allow" })),
            "deny" => deny_decision(answer.message.as_deref(), "Denied by the user in Monolith."),
            id => {
                let mut sugg = suggestions
                    .iter()
                    .find(|(o, _)| o == id)
                    .map(|(_, s)| s.clone())
                    .ok_or_else(|| AnswerError::UnknownOption(id.to_string()))?;
                if let Some(dest) = answer.destination.as_deref()
                    && Some(dest) != s(&sugg, "destination")
                {
                    // Only a scope the card offered for this option, picked by the user.
                    let offered = pending
                        .request
                        .options
                        .iter()
                        .find(|o| o.id == id)
                        .is_some_and(|o| o.scopes.iter().any(|d| d == dest));
                    if !offered {
                        return Err(AnswerError::Invalid(format!("{dest:?} is not a scope offered for {id}")));
                    }
                    sugg["destination"] = Value::String(dest.to_string());
                }
                permission_output(json!({ "behavior": "allow", "updatedPermissions": [sugg] }))
            }
        },
        Origin::Question { questions_raw, questions, free_text } => match option_id {
            "submit" => {
                let values =
                    answer.form_values.as_ref().and_then(Value::as_object).ok_or(AnswerError::MissingFormValues)?;
                let mut answers = Map::new();
                for (i, q) in questions.iter().enumerate() {
                    let v = values.get(&format!("q{i}")).ok_or(AnswerError::MissingFormValues)?;
                    let chosen: Vec<&str> = match (q.multi, v) {
                        (false, Value::String(one)) => vec![one.as_str()],
                        (true, Value::Array(many)) => many.iter().filter_map(Value::as_str).collect(),
                        (true, Value::String(one)) => vec![one.as_str()],
                        _ => return Err(AnswerError::Invalid(format!("q{i} has the wrong type"))),
                    };
                    if chosen.is_empty() {
                        return Err(AnswerError::Invalid(format!("q{i} has no answer")));
                    }
                    for c in chosen.iter().filter(|c| !q.labels.iter().any(|l| l == **c)) {
                        if !*free_text {
                            return Err(AnswerError::Invalid(format!("{c:?} is not an offered option of q{i}")));
                        }
                        if c.trim().is_empty() || c.chars().count() > MAX_FREE_TEXT {
                            return Err(AnswerError::Invalid(format!("the answer to q{i} is empty or too long")));
                        }
                    }
                    // Multi-select answers join labels with commas (hooks.md AskUserQuestion).
                    answers.insert(q.question.clone(), Value::String(chosen.join(", ")));
                }
                permission_output(json!({
                    "behavior": "allow",
                    "updatedInput": { "questions": questions_raw, "answers": answers }
                }))
            }
            _ => deny_decision(answer.message.as_deref(), "The user declined to answer."),
        },
        Origin::Plan { tool_input, mode_options } => match option_id {
            "approve" => permission_output(json!({ "behavior": "allow", "updatedInput": tool_input })),
            "keep-planning" => deny_decision(answer.message.as_deref(), "Keep planning."),
            id => {
                let sugg = mode_options
                    .iter()
                    .find(|(o, _)| o == id)
                    .map(|(_, s)| s.clone())
                    .ok_or_else(|| AnswerError::UnknownOption(id.to_string()))?;
                permission_output(
                    json!({ "behavior": "allow", "updatedInput": tool_input, "updatedPermissions": [sugg] }),
                )
            }
        },
        Origin::Elicitation { keys, .. } => match option_id {
            "accept" => {
                let values =
                    answer.form_values.as_ref().and_then(Value::as_object).ok_or(AnswerError::MissingFormValues)?;
                let content: Map<String, Value> = match keys {
                    Some(keys) => {
                        values.iter().filter(|(k, _)| keys.contains(k)).map(|(k, v)| (k.clone(), v.clone())).collect()
                    }
                    None => values.clone(),
                };
                elicitation_output("accept", Some(Value::Object(content)))
            }
            "open-url" => elicitation_output("accept", None),
            "decline" => elicitation_output("decline", None),
            _ => elicitation_output("cancel", None),
        },
    };
    Ok(Some(body))
}

/// The bridge response for an answer body (`None` = empty 2xx, the terminal answers).
pub fn decision_response(body: Option<Value>) -> DecisionResponse {
    match body {
        Some(b) => DecisionResponse::Body(b),
        None => DecisionResponse::HandBack,
    }
}

/// Fields no Monolith hook response may ever contain (B2 CLN-53, CLO-13).
pub const FORBIDDEN_RESPONSE_FIELDS: &[&str] = &[
    "displayContent",
    "additionalContext",
    "updatedToolOutput",
    "updatedMCPToolOutput",
    "classifierContext",
    "initialUserMessage",
    "sessionTitle",
    "watchPaths",
    "reloadSkills",
    "systemMessage",
    "terminalSequence",
    "continue",
    "retry",
    "permissionDecision",
];

/// Problems in a response body: forbidden fields anywhere, or a shape other than the
/// documented PermissionRequest / Elicitation outputs.
pub fn check_response_body(body: &Value) -> Vec<String> {
    let mut problems = Vec::new();
    fn walk(v: &Value, path: &str, out: &mut Vec<String>) {
        match v {
            Value::Object(m) => {
                for (k, child) in m {
                    if FORBIDDEN_RESPONSE_FIELDS.contains(&k.as_str()) && !path.contains("updatedInput") {
                        out.push(format!("{path}.{k} is forbidden"));
                    }
                    if !path.contains("updatedInput")
                        && !path.contains("updatedPermissions")
                        && !path.contains("content")
                    {
                        walk(child, &format!("{path}.{k}"), out);
                    }
                }
            }
            Value::Array(a) => {
                for (i, child) in a.iter().enumerate() {
                    walk(child, &format!("{path}[{i}]"), out);
                }
            }
            _ => {}
        }
    }
    walk(body, "", &mut problems);
    let Some(out) = body.get("hookSpecificOutput").and_then(Value::as_object) else {
        problems.push("no hookSpecificOutput".into());
        return problems;
    };
    if body.as_object().is_some_and(|m| m.len() != 1) {
        problems.push("top-level keys other than hookSpecificOutput".into());
    }
    match out.get("hookEventName").and_then(Value::as_str) {
        Some("PermissionRequest") => {
            let Some(d) = out.get("decision").and_then(Value::as_object) else {
                problems.push("no decision".into());
                return problems;
            };
            match d.get("behavior").and_then(Value::as_str) {
                Some("allow") => {
                    if d.keys().any(|k| !["behavior", "updatedInput", "updatedPermissions"].contains(&k.as_str())) {
                        problems.push("allow carries deny-only or unknown fields".into());
                    }
                }
                Some("deny") => {
                    if d.keys().any(|k| !["behavior", "message", "interrupt"].contains(&k.as_str())) {
                        problems.push("deny carries allow-only or unknown fields".into());
                    }
                    if d.get("interrupt") != Some(&Value::Bool(false)) {
                        problems.push("deny must set interrupt false".into());
                    }
                }
                _ => problems.push("unknown behavior".into()),
            }
        }
        Some("Elicitation") => {
            if !matches!(out.get("action").and_then(Value::as_str), Some("accept" | "decline" | "cancel")) {
                problems.push("unknown elicitation action".into());
            }
        }
        _ => problems.push("unknown hookEventName".into()),
    }
    problems
}

impl fmt::Display for NotificationClass {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn ctx(session: &SessionId) -> MapContext<'_> {
        MapContext { session, ts: Timestamp(1000), cli_version: Some("2.1.330") }
    }

    #[test]
    fn notification_classes_and_stop_errors() {
        assert_eq!(NotificationClass::classify("permission_prompt"), NotificationClass::DialogOpen);
        assert_eq!(NotificationClass::classify("elicitation_url_dialog"), NotificationClass::DialogOpen);
        assert_eq!(NotificationClass::classify("elicitation_response"), NotificationClass::DialogClosed);
        assert_eq!(NotificationClass::classify("quota_auto_resume_stale"), NotificationClass::UsageLimitResetWaiting);
        assert_eq!(NotificationClass::classify("new_kind"), NotificationClass::Other);
        for (raw, blocks) in [("rate_limit", true), ("billing_error", true), ("server_error", false), ("x", false)] {
            assert_eq!(StopError::parse(raw).blocks_input(), blocks);
        }
        assert!(StopError::parse("authentication_failed").is_login_problem());
        assert_eq!(StopError::parse("weird"), StopError::Unknown("weird".into()));
    }

    #[test]
    fn unknown_events_keep_only_common_fields() {
        let sid = SessionId::new("s1");
        let ev = map_hook("FutureEvent", &json!({ "session_id": "v1", "secret_field": "x" }), &ctx(&sid));
        assert_eq!(ev.len(), 1);
        assert_eq!(ev[0].kind, EventKind::Other("FutureEvent".into()));
        assert_eq!(ev[0].payload["vendorSessionId"], "v1");
        assert!(ev[0].payload.get("secret_field").is_none());
        assert_eq!(ev[0].source, EventSource::Hook);
        // Tolerant: garbage in, still one event.
        assert_eq!(map_hook("Stop", &json!("not an object"), &ctx(&sid)).len(), 1);
    }

    #[test]
    fn hand_back_produces_no_body() {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let d = DecisionContext {
            map: ctx(&sid),
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
            choose_scope: false,
            question_free_text: false,
        };
        let p =
            map_decision("PermissionRequest", &json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } }), &d)
                .unwrap();
        assert_eq!(answer_body(&p, &InteractionAnswer::hand_back()), Ok(None));
        assert_eq!(decision_response(None), DecisionResponse::HandBack);
        assert!(map_decision("Stop", &json!({}), &d).is_none());
        assert!(map_decision("PermissionRequest", &json!({}), &d).is_none());
    }
}
