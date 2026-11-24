//! The `system/init` frame and the `initialize` control response.

use serde_json::{Value, json};

use super::{Chat, emit};
use crate::knobs::{Knob, knob};

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_CAPABILITIES", "<a,b,...> (empty: none)", "the 22 of 2.1.330", "structured mode: replaces the `capabilities` of system/init (interrupt receipts, cancel_queued and command_lifecycle follow it)"),
    knob("FAKE_CLAUDE_PLAN", "<subscriptionType> (empty: none)", "max", "structured mode: initialize `account.subscriptionType` (claude.ai sign-in only)"),
    knob("FAKE_CLAUDE_INITIALIZE_DELAY_MS", "<ms>", "0", "structured mode: wait this long before answering `initialize` (a slow start; at most 30 s)"),
];

/// The `capabilities` 2.1.330 reported in REAL's init (protocol.md §1.9).
const DEFAULT_CAPABILITIES: &[&str] = &[
    "interrupt_receipt_v1",
    "interrupt_cancel_queued_v1",
    "interrupt_send_now_v1",
    "interrupt_requeue_taken_v1",
    "msg_lifecycle_v1",
    "request_marker_lists_v1",
    "ask_user_question_unanswered_v1",
    "lifecycle_wakeup_source_v1",
    "sdk_mcp_tools_list_changed",
    "sdk_mcp_manifests",
    "mcp_read_resource_v1",
    "mcp_tool_ui_meta_v1",
    "ui_surface_v1",
    "mcp_call_result_not_for_model_v1",
    "mcp_call_check_permissions_v1",
    "voice_call_talk_line_v1",
    "withdrawn_files_note_v2",
    "withdrawn_tools_v1",
    "ui_pane_widget_v1",
    "reload_plugins_refuse_if_busy_v1",
    "get_usage_detached_v1",
    "silent_resend_files_v1",
];

/// The built-in tools of REAL's init (protocol.md §1.2; MCP tools omitted): no `TodoWrite`
/// or Task* tools on Opus 5.5 by default (TD:13-30), and the subagent tool is listed as
/// `Task` (its `tool_use` blocks name it `Agent`). AskUserQuestion and ExitPlanMode only
/// with the stdio permission host (the fake's rule; REAL ran with it).
const TOOLS: &[&str] = &[
    "Task",
    "AskUserQuestion",
    "Bash",
    "CronCreate",
    "CronDelete",
    "CronList",
    "DesignSync",
    "Edit",
    "EnterPlanMode",
    "EnterWorktree",
    "ExitPlanMode",
    "ExitWorktree",
    "Glob",
    "Grep",
    "ListAgents",
    "Monitor",
    "NotebookEdit",
    "PowerShell",
    "PushNotification",
    "Read",
    "RemoteTrigger",
    "ReportFindings",
    "ScheduleWakeup",
    "SendMessage",
    "SendToProject",
    "SendToProjectContext",
    "Skill",
    "TaskStop",
    "ToolSearch",
    "WebSearch",
    "Workflow",
    "Write",
];

/// The task tools 2.1.330 adds on Opus 5.5 only with `CLAUDE_CODE_ENABLE_TODO_TOOLS`
/// (TD:13-30; W3-01c's checklist switch).
const TASK_TOOLS: &[&str] = &["TaskCreate", "TaskGet", "TaskList", "TaskUpdate"];

/// The value that turns `CLAUDE_CODE_ENABLE_TODO_TOOLS` on.
fn truthy(v: &str) -> bool {
    matches!(v.trim(), "1" | "true")
}

/// Whether the task tools are on, and where the switch came from: the `env` block of
/// `--settings` wins over the process env, as the CLI applies the settings env over its
/// own (a settings value other than `1` or `true` turns them off). Non-string settings
/// values read as their JSON text, as the hook env reads them (`session.rs`).
pub(super) fn task_tools(settings_env: Option<&Value>, process: Option<&str>) -> (bool, Option<&'static str>) {
    const NAME: &str = "CLAUDE_CODE_ENABLE_TODO_TOOLS";
    if let Some(v) = settings_env.and_then(|e| e.get(NAME)) {
        let text = match v {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        };
        return (truthy(&text), Some("settings"));
    }
    match process {
        Some(v) => (truthy(v), Some("env")),
        None => (false, None),
    }
}

/// `tools` with the task tools inserted in name order (the first entry, `Task`, stays first).
fn with_task_tools(mut tools: Vec<String>) -> Vec<String> {
    for t in TASK_TOOLS {
        if tools.iter().any(|x| x == t) {
            continue;
        }
        let at = tools.iter().skip(1).position(|x| x.as_str() > *t).map_or(tools.len(), |i| i + 1);
        tools.insert(at, (*t).to_string());
    }
    tools
}

/// The subagents: `AgentInfo` rows of `initialize` and the names in init's `agents`.
const AGENTS: &[(&str, &str, Option<&str>)] = &[
    ("general-purpose", "General-purpose agent for multi-step tasks and open-ended searches", None),
    (
        "Explore",
        "Fast agent for exploring a codebase: finds files, searches code, answers questions about it",
        Some("haiku"),
    ),
    ("Plan", "Software architect agent that designs implementation plans", Some("inherit")),
];

/// `FAKE_CLAUDE_CAPABILITIES`: unset gives the default list; a value gives its
/// comma-separated items, trimmed, with empty items dropped (an empty value gives `[]`).
pub(super) fn capabilities(var: Option<&str>) -> Vec<String> {
    match var {
        None => DEFAULT_CAPABILITIES.iter().map(|c| (*c).to_string()).collect(),
        Some(list) => list.split(',').map(str::trim).filter(|c| !c.is_empty()).map(str::to_string).collect(),
    }
}

/// `FAKE_CLAUDE_PLAN`: unset gives `max`, an empty value none.
fn plan(var: Option<&str>) -> Option<String> {
    match var.map(str::trim) {
        None => Some("max".into()),
        Some("") => None,
        Some(p) => Some(p.to_string()),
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
    /// `FAKE_CLAUDE_INITIALIZE_DELAY_MS`: a CLI slow to answer `initialize` (the process
    /// is not ready meanwhile).
    pub(super) fn initialize_delay(&self) {
        let ms = std::env::var("FAKE_CLAUDE_INITIALIZE_DELAY_MS").ok().and_then(|v| v.trim().parse::<u64>().ok());
        if let Some(ms) = ms.filter(|ms| *ms > 0) {
            std::thread::sleep(std::time::Duration::from_millis(ms.min(30_000)));
        }
    }

    /// The tool names of init, minus bare `--disallowedTools` names; with the task tools
    /// switched on (`CLAUDE_CODE_ENABLE_TODO_TOOLS`), TaskCreate, TaskGet, TaskList and
    /// TaskUpdate too (not with `FAKE_CLAUDE_LEGACY=tools`, which keeps the TodoWrite list).
    pub(super) fn chat_tools(&self) -> Vec<String> {
        if self.legacy.tools {
            let mut tools = self.s.tools();
            if self.stdio_host {
                tools.extend(["AskUserQuestion".to_string(), "ExitPlanMode".to_string()]);
            }
            return tools;
        }
        let tools: Vec<String> = TOOLS
            .iter()
            .filter(|t| self.stdio_host || !matches!(**t, "AskUserQuestion" | "ExitPlanMode"))
            .map(|t| (*t).to_string())
            .collect();
        let tools = if self.task_tools { with_task_tools(tools) } else { tools };
        tools.into_iter().filter(|t| !self.s.disallowed_tools.contains(t)).collect()
    }

    pub(super) fn emit_init(&mut self) {
        self.init_sent = true;
        let plugins: Vec<Value> =
            self.s.plugins.iter().map(|p| json!({ "name": p.name, "path": p.root.to_string_lossy() })).collect();
        emit(&json!({
            "type": "system",
            "subtype": "init",
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id,
            "apiKeySource": self.api_key_source,
            "claude_code_version": self.s.version,
            "cwd": self.s.cwd.to_string_lossy(),
            "tools": self.chat_tools(),
            "mcp_servers": [{ "name": "fake-mcp", "status": "connected" }],
            "model": self.s.model,
            "permissionMode": self.s.permission_mode,
            "slash_commands": ["clear", "compact", "context", "cost"],
            "output_style": "default",
            "agents": AGENTS.iter().map(|a| a.0).collect::<Vec<_>>(),
            "skills": [],
            "plugins": plugins,
            "fast_mode_state": "off",
            "fast_mode_disabled_reason": "sdk_opt_in_required",
            "capabilities": self.capabilities
        }));
    }

    /// The `response` of a successful `initialize` control request (`SDKControlInitializeResponse`, TS:884-927).
    pub(super) fn initialize_response(&self) -> Value {
        let legacy = self.legacy.initialize;
        let agents: Vec<Value> = if legacy {
            vec![]
        } else {
            AGENTS
                .iter()
                .map(|(name, description, model)| {
                    let mut a = json!({ "name": name, "description": description });
                    if let Some(m) = model {
                        a["model"] = json!(m);
                    }
                    a
                })
                .collect()
        };
        let styles = if legacy { json!(["default"]) } else { json!(["default", "Explanatory", "Learning"]) };
        // The e-mail and the organization's name, as the real CLI may send them: Dardanus
        // must never keep either (profiles.md T12; runtime-tests `secrets.rs`).
        let mut account = json!({
            "email": "someone@example.invalid",
            "organization": "Example Org (fake)",
            "apiKeySource": self.api_key_source
        });
        let plan = if legacy { Some("max".into()) } else { plan(std::env::var("FAKE_CLAUDE_PLAN").ok().as_deref()) };
        if let Some(plan) = plan.filter(|_| legacy || self.s.auth.subscription()) {
            account["subscriptionType"] = json!(plan);
        }
        json!({
            "commands": [
                { "name": "clear", "description": "Clear the conversation", "argumentHint": "", "aliases": ["reset", "new"], "builtin": true },
                { "name": "compact", "description": "Compact the conversation", "argumentHint": "[instructions]", "builtin": true },
                { "name": "review", "description": "Review a pull request", "argumentHint": "<pr>" }
            ],
            "agents": agents,
            "output_style": "default",
            "available_output_styles": styles,
            // The default row is the account's default model, whatever `--model` chose.
            "models": catalog(&crate::session::default_model()),
            "account": account,
            "fast_mode_state": "off",
            "fast_mode_disabled_reason": "sdk_opt_in_required",
            "claude_code_version": self.s.version
        })
    }

    /// The success `control_response` to `initialize`. Its wrapper (beside `request_id`)
    /// carries the requests still waiting for the host (TS:929-933: always present since
    /// 2.1.268 for permission and dialog requests; protocol.md §1.6). The fake has no
    /// dialog or elicitation requests, so `pending_elicitation_requests` never appears.
    // shape: protocol.md §1.6 places the arrays on the success wrapper, not in its payload.
    pub(super) fn initialize_reply(&self, request_id: &Value) -> Value {
        let mut response =
            json!({ "subtype": "success", "request_id": request_id, "response": self.initialize_response() });
        if !self.legacy.initialize {
            response["pending_permission_requests"] = json!(self.open_request.iter().cloned().collect::<Vec<_>>());
            response["pending_user_dialog_requests"] = json!([]);
        }
        json!({ "type": "control_response", "response": response })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{DEFAULT_CAPABILITIES, TOOLS, capabilities, plan, task_tools, with_task_tools};

    /// `CLAUDE_CODE_ENABLE_TODO_TOOLS`: `1` or `true`; the `--settings` env wins over the
    /// process env, also when it turns them off.
    #[test]
    fn task_tools_switch_reads_the_settings_env_before_the_process_env() {
        assert_eq!(task_tools(None, None), (false, None));
        assert_eq!(task_tools(None, Some("1")), (true, Some("env")));
        assert_eq!(task_tools(None, Some(" true ")), (true, Some("env")));
        assert_eq!(task_tools(None, Some("0")), (false, Some("env")));
        assert_eq!(task_tools(None, Some("yes")), (false, Some("env")));
        let on = json!({ "CLAUDE_CODE_ENABLE_TODO_TOOLS": "1" });
        assert_eq!(task_tools(Some(&on), None), (true, Some("settings")));
        let off = json!({ "CLAUDE_CODE_ENABLE_TODO_TOOLS": "0" });
        assert_eq!(task_tools(Some(&off), Some("1")), (false, Some("settings")), "the settings env wins");
        assert_eq!(task_tools(Some(&on), Some("0")), (true, Some("settings")));
        assert_eq!(task_tools(Some(&json!({ "CLAUDE_CODE_ENABLE_TODO_TOOLS": true })), None), (true, Some("settings")));
        assert_eq!(task_tools(Some(&json!({ "CLAUDE_CODE_ENABLE_TODO_TOOLS": 1 })), None), (true, Some("settings")));
        assert_eq!(
            task_tools(Some(&json!({ "CLAUDE_CODE_ENABLE_TODO_TOOLS": null })), Some("1")),
            (false, Some("settings"))
        );
        assert_eq!(task_tools(Some(&json!({ "OTHER": "1" })), Some("1")), (true, Some("env")));
    }

    #[test]
    fn task_tools_join_the_list_in_name_order() {
        let base: Vec<String> = TOOLS.iter().map(|t| (*t).to_string()).collect();
        let tools = with_task_tools(base);
        assert_eq!(tools.len(), TOOLS.len() + 4);
        assert_eq!(tools[0], "Task", "the subagent tool stays first");
        let at = |name: &str| tools.iter().position(|t| t == name).unwrap_or(usize::MAX);
        assert!(at("Skill") < at("TaskCreate") && at("TaskCreate") < at("TaskGet"));
        assert!(
            at("TaskList") < at("TaskStop") && at("TaskStop") < at("TaskUpdate") && at("TaskUpdate") < at("ToolSearch")
        );
        assert_eq!(with_task_tools(tools.clone()), tools, "added once");
    }

    #[test]
    fn capabilities_knob_replaces_the_init_list() {
        assert_eq!(capabilities(None).len(), 22);
        assert!(capabilities(Some("")).is_empty());
        assert!(capabilities(Some(" , ,")).is_empty());
        assert_eq!(capabilities(Some("mcp_resources_v1")), ["mcp_resources_v1"]);
        assert_eq!(
            capabilities(Some(" interrupt_receipt_v1 ,, mcp_resources_v1 ,")),
            ["interrupt_receipt_v1", "mcp_resources_v1"]
        );
    }

    /// F4: the 22 capabilities of REAL, with the two the fake's behaviour follows.
    #[test]
    fn f4_default_capabilities_are_the_22_of_2_1_330() {
        let caps = capabilities(None);
        assert_eq!(caps.len(), 22);
        let unique: std::collections::BTreeSet<&String> = caps.iter().collect();
        assert_eq!(unique.len(), 22, "no duplicates");
        for c in ["interrupt_receipt_v1", "interrupt_cancel_queued_v1", "msg_lifecycle_v1", "mcp_read_resource_v1"] {
            assert!(DEFAULT_CAPABILITIES.contains(&c), "{c}");
        }
    }

    /// F11: REAL's 32 built-in tools, no TodoWrite or Task* tools, the subagent tool `Task`.
    #[test]
    fn f11_tools_are_those_of_2_1_330() {
        assert_eq!(TOOLS.len(), 32);
        assert!(TOOLS.contains(&"Task") && !TOOLS.contains(&"Agent"));
        for gone in ["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"] {
            assert!(!TOOLS.contains(&gone), "{gone}");
        }
    }

    #[test]
    fn plan_knob_defaults_to_max() {
        assert_eq!(plan(None).as_deref(), Some("max"));
        assert_eq!(plan(Some(" pro ")).as_deref(), Some("pro"));
        assert_eq!(plan(Some("")), None);
    }
}
