//! The `system/init` frame and the `initialize` control response, with what the chat
//! loaded: MCP servers (`mcp.rs`), plugins, skills (the launch folder's
//! `.claude/skills/<name>/SKILL.md` names), agents, commands and output styles;
//! `FAKE_CLAUDE_EXTENSIONS=rich` (`mcp.rs`) lists more of them. The per-chat choices of
//! `extensions.rs` filter every list: an unloaded plugin's items, skills turned `off`,
//! denied agents; the output style is the chosen one.

use std::path::Path;

use serde_json::{Value, json};

use super::control::supports_ultracode;
use super::{Chat, emit};
use crate::knobs::{Knob, knob};

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_CAPABILITIES", "<a,b,...> (empty: none)", "the 23 of 2.1.331", "structured mode: replaces the `capabilities` of system/init (interrupt receipts, cancel_queued and command_lifecycle follow it)"),
    knob("FAKE_CLAUDE_PLAN", "<plan word> (empty: none)", "max", "structured mode: the plan of initialize's `account.subscriptionType`, sent as its display name (max: `Claude Max`; claude.ai sign-in only)"),
    knob("FAKE_CLAUDE_COMMANDS_CHANGED", "same|grow|none", "same", "structured mode: the three system/commands_changed after initialize (2.1.331, as the account's skills load): the same list (same), each with one more account skill (grow), or none"),
    knob("FAKE_CLAUDE_INITIALIZE_DELAY_MS", "<ms>", "0", "structured mode: wait this long before answering `initialize` (a slow start; at most 30 s)"),
];

/// The `capabilities` of 2.1.331's init (V1, b1-main:7).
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
    "mcp_call_soft_error_result_v1",
    "mcp_call_check_permissions_v1",
    "voice_call_talk_line_v1",
    "withdrawn_files_note_v2",
    "withdrawn_tools_v1",
    "ui_pane_widget_v1",
    "reload_plugins_refuse_if_busy_v1",
    "get_usage_detached_v1",
    "silent_resend_files_v1",
];

/// The `capabilities` of 2.1.331's `initialize` response (V1, a1-control:2): only these, so a
/// host still needs the profile's last init list before the first init.
const INITIALIZE_CAPABILITIES: &[&str] = &[
    "ui_surface_v1",
    "mcp_call_result_not_for_model_v1",
    "mcp_call_soft_error_result_v1",
    "mcp_call_check_permissions_v1",
    "voice_call_talk_line_v1",
    "ui_pane_widget_v1",
    "reload_plugins_refuse_if_busy_v1",
    "get_usage_detached_v1",
];

/// The built-in tools of 2.1.331's init (V1, b1-main:7; MCP tools omitted): no `TodoWrite`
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
    "McpTaskCheck",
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

/// At most this many project skills are listed.
const PROJECT_SKILLS_CAP: usize = 50;

/// `FAKE_CLAUDE_EXTENSIONS=rich`: skills of the user, the plugins and the account (a
/// plugin's skill is listed while its plugin is loaded: `lint-kit:lint` only when the
/// chat turns lint-kit on).
const RICH_SKILLS: &[&str] = &["release-notes", "triage", "issue-kit:triage-plus", "pr-summary", "lint-kit:lint"];
/// Rich: a plugin's agent and a user agent (`initialize` rows: name, description, model).
const RICH_AGENTS: &[(&str, &str, Option<&str>)] =
    &[("issue-kit:triager", "Triages issues", Some("sonnet")), ("reviewer", "Reviews diffs", None)];
/// Rich: a custom, a plugin, an MCP-prompt and an account command (init `slash_commands`).
const RICH_SLASH_COMMANDS: &[&str] =
    &["release-notes", "issue-kit:triage", "mcp__issues__summarize", "anthropic-skills:pdf"];
/// Built-ins that need the terminal (init `terminal_slash_commands`, sent always).
// shape: the list is the fake's; 2.1.330's own is longer (protocol.md §1.2).
const TERMINAL_SLASH_COMMANDS: &[&str] = &["config", "login", "theme", "vim"];

/// The launch folder's skills: the names of the `.claude/skills/<name>/` folders that
/// hold a `SKILL.md` (entry names only, never contents), sorted, at most 50.
pub(super) fn project_skills(cwd: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(cwd.join(".claude").join("skills"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().join("SKILL.md").is_file())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names.truncate(PROJECT_SKILLS_CAP);
    names
}

/// `FAKE_CLAUDE_CAPABILITIES`: unset gives the default list; a value gives its
/// comma-separated items, trimmed, with empty items dropped (an empty value gives `[]`).
pub(super) fn capabilities(var: Option<&str>) -> Vec<String> {
    match var {
        None => DEFAULT_CAPABILITIES.iter().map(|c| (*c).to_string()).collect(),
        Some(list) => list.split(',').map(str::trim).filter(|c| !c.is_empty()).map(str::to_string).collect(),
    }
}

/// `FAKE_CLAUDE_PLAN`: unset gives `max`, an empty value none. The real `initialize` names
/// the plan by its display name (V1, a1-control:2: "Claude" and the plan's words).
fn plan(var: Option<&str>) -> Option<String> {
    let word = match var.map(str::trim) {
        None => "max",
        Some("") => return None,
        Some(p) => p,
    };
    let words = word.split('_').map(|w| {
        let mut c = w.chars();
        c.next().map(|f| f.to_ascii_uppercase().to_string() + c.as_str()).unwrap_or_default()
    });
    Some(format!("Claude {}", words.collect::<Vec<_>>().join(" ")))
}

/// The model catalog `initialize` reports: the rows of V1 (a1-control:2) the fake needs, with
/// their values, levels and flags. `supportsFastMode` and the effort fields are absent where
/// the model has none.
fn catalog(default_model: &str) -> Value {
    let all = json!(["low", "medium", "high", "xhigh", "max"]);
    let row = |value: &str, resolved: &str, name: &str, description: &str, fast: bool| {
        let mut m = json!({
            "value": value, "resolvedModel": resolved, "displayName": name, "description": description,
            "supportsEffort": true, "supportedEffortLevels": all, "supportsAdaptiveThinking": true,
            "supportsAutoMode": true, "supportsThinkingOff": false
        });
        if fast {
            m["supportsFastMode"] = json!(true);
        }
        m
    };
    json!([
        row("default", default_model, "Default (recommended)", "Opus 5.5 · Best for everyday, complex tasks", true),
        row("opus", "claude-opus-5-5", "Opus 5.5", "For complex work and everyday tasks", true),
        row("fable", "claude-fable-5-2", "Fable 5.2", "For your toughest challenges", true),
        row("sonnet", "claude-sonnet-5-5", "Sonnet 5.5", "Most efficient for simpler tasks", false),
        row("haiku", "claude-haiku-5-5", "Haiku 5.5", "Fastest for quick answers", false),
        { "value": "claude-haiku-4-5-20251001", "resolvedModel": "claude-haiku-4-5-20251001", "displayName": "Haiku 4.5",
          "description": "Fastest for quick answers", "supportsThinkingOff": true }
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

    /// The loaded installs, in install order.
    fn loaded_installs(&self) -> impl Iterator<Item = &'static crate::plugins::Install> + '_ {
        self.ext.installs.iter().filter(|i| self.ext.plugins.loaded.contains(&i.name))
    }

    /// init `plugins`: the `--plugin-dir` ones, then the loaded installs (installed plugins
    /// load after inline ones).
    fn init_plugins(&self) -> Vec<Value> {
        let inline = self.s.plugins.iter().map(
            |p| json!({ "name": p.name, "path": p.root.to_string_lossy(), "source": format!("{}@inline", p.name) }),
        );
        let installed = self
            .loaded_installs()
            .map(|i| json!({ "name": i.name, "path": i.path(&self.s.config_dir).to_string_lossy(), "source": i.id }));
        inline.chain(installed).collect()
    }

    /// `reload_plugins`' `plugins`: init's rows with `version` (an inline plugin's from its
    /// manifest, when it names one).
    pub(super) fn plugin_rows(&self) -> Vec<Value> {
        let inline = self.s.plugins.iter().map(|p| {
            let mut r =
                json!({ "name": p.name, "path": p.root.to_string_lossy(), "source": format!("{}@inline", p.name) });
            if let Some(v) = &p.version {
                r["version"] = json!(v);
            }
            r
        });
        let installed = self.loaded_installs().map(
            |i| json!({ "name": i.name, "path": i.path(&self.s.config_dir).to_string_lossy(), "source": i.id, "version": i.version }),
        );
        inline.chain(installed).collect()
    }

    /// init `plugin_errors`: one entry per load error of an enabled plugin that failed.
    // shape: `plugin_errors[{plugin, type, message, path?}]` (protocol.md §1.2; the type and
    // message are the fake's, and the fake's only failing plugin fails on its hooks file).
    pub(super) fn plugin_errors(&self) -> Vec<Value> {
        let failed = self.ext.installs.iter().filter(|i| self.ext.plugins.failed.contains(&i.name));
        failed
            .flat_map(|i| {
                let path = i.path(&self.s.config_dir).join("hooks").join("hooks.json");
                i.errors.iter().map(move |e| {
                    json!({ "plugin": i.name, "type": "hooks-invalid", "message": e, "path": path.to_string_lossy() })
                })
            })
            .collect()
    }

    /// init `skills`: the launch folder's, then (rich) the user's, the loaded plugins' and
    /// the account's; none that `skillOverrides` turns off.
    pub(super) fn init_skills(&self) -> Vec<String> {
        let mut skills = project_skills(&self.s.cwd);
        if self.rich {
            for skill in RICH_SKILLS {
                if !skills.iter().any(|s| s == skill) {
                    skills.push((*skill).to_string());
                }
            }
        }
        skills.retain(|s| !self.ext.hides(s) && !self.ext.skill_off(s));
        skills
    }

    /// init `agents`: the built-in ones, then (rich) the loaded plugins' and the user's;
    /// none that an `Agent(<name>)` deny rule names.
    pub(super) fn init_agents(&self) -> Vec<&'static str> {
        self.agent_list().map(|a| a.0).collect()
    }

    fn agent_list(&self) -> impl Iterator<Item = &'static (&'static str, &'static str, Option<&'static str>)> + '_ {
        let rich: &'static [(&str, &str, Option<&str>)] = if self.rich { RICH_AGENTS } else { &[] };
        AGENTS.iter().chain(rich).filter(|a| !self.ext.hides(a.0) && !self.ext.agent_denied(a.0))
    }

    /// init `slash_commands`, without unloaded plugins' commands and skills turned off.
    fn init_slash_commands(&self) -> Vec<&'static str> {
        let mut commands = vec!["clear", "compact", "context", "cost"];
        if self.rich {
            commands.extend(RICH_SLASH_COMMANDS);
        }
        commands.retain(|c| !self.ext.hides(c) && !self.ext.skill_off(c));
        commands
    }

    /// `initialize` `commands` (also `reload_plugins` and `reload_skills`), filtered as init's.
    pub(super) fn command_rows(&self) -> Vec<Value> {
        let mut commands = vec![
            json!({ "name": "clear", "description": "Clear the conversation", "argumentHint": "", "aliases": ["reset", "new"], "builtin": true }),
            json!({ "name": "compact", "description": "Compact the conversation", "argumentHint": "[instructions]", "builtin": true }),
            json!({ "name": "review", "description": "Review a pull request", "argumentHint": "<pr>" }),
        ];
        if self.rich {
            // A custom command, a plugin's, an MCP prompt and an account skill.
            commands.extend([
                json!({ "name": "release-notes", "description": "Draft release notes", "argumentHint": "[version]" }),
                json!({ "name": "issue-kit:triage", "description": "Triage open issues", "argumentHint": "" }),
                json!({ "name": "mcp__issues__summarize", "description": "Summarize an issue (MCP)", "argumentHint": "<id>" }),
                json!({ "name": "anthropic-skills:pdf", "description": "Work with PDF files" }),
            ]);
        }
        commands.retain(|c| {
            let name = c["name"].as_str().unwrap_or("");
            !self.ext.hides(name) && !self.ext.skill_off(name)
        });
        commands
    }

    /// `system/commands_changed`, three times after the `initialize` reply: the account's
    /// skills load meanwhile, and each frame holds the whole list (V1, a1-control:60-62).
    pub(super) fn commands_changed(&mut self) {
        let mode = std::env::var("FAKE_CLAUDE_COMMANDS_CHANGED").unwrap_or_default();
        let grow = match mode.trim() {
            "none" => return,
            "grow" => true,
            _ => false,
        };
        let mut commands = self.command_rows();
        for n in 1..=3 {
            if grow {
                commands
                    .push(json!({ "name": format!("anthropic-skills:skill-{n}"), "description": "A synced skill" }));
            }
            self.system(json!({ "subtype": "commands_changed", "commands": commands }));
        }
    }

    /// `initialize` `agents` (`AgentInfo` rows; also `reload_plugins`'): `[]` with
    /// `FAKE_CLAUDE_LEGACY=initialize`.
    pub(super) fn agent_rows(&self) -> Vec<Value> {
        if self.legacy.initialize {
            return vec![];
        }
        self.agent_list()
            .map(|(name, description, model)| {
                let mut a = json!({ "name": name, "description": description });
                if let Some(m) = model {
                    a["model"] = json!(m);
                }
                a
            })
            .collect()
    }

    /// `available_output_styles` (`initialize`, `reload_output_styles`): one with
    /// `FAKE_CLAUDE_LEGACY=initialize`; rich adds the plugin's while it is loaded.
    pub(super) fn output_styles(&self) -> Vec<&'static str> {
        if self.legacy.initialize {
            return vec!["default"];
        }
        let mut styles = vec!["default", "Explanatory", "Learning"];
        if self.rich {
            styles.push("issue-kit:Terse");
        }
        styles.retain(|s| !self.ext.hides(s));
        styles
    }

    pub(super) fn emit_init(&mut self) {
        self.init_sent = true;
        let plugin_errors = self.plugin_errors();
        let mut init = json!({
            "type": "system",
            "subtype": "init",
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id,
            "apiKeySource": self.api_key_source,
            "claude_code_version": self.s.version,
            "cwd": self.s.cwd.to_string_lossy(),
            "tools": self.chat_tools(),
            "mcp_servers": self.mcp.init_list(),
            "model": self.s.model,
            "permissionMode": self.s.permission_mode,
            "slash_commands": self.init_slash_commands(),
            "terminal_slash_commands": TERMINAL_SLASH_COMMANDS,
            "output_style": self.ext.output_style(),
            "agents": self.init_agents(),
            "skills": self.init_skills(),
            "plugins": self.init_plugins(),
            "fast_mode_state": "off",
            "fast_mode_disabled_reason": "sdk_opt_in_required",
            "capabilities": self.capabilities,
            // 2.1.331 (V1, b1-main:7).
            "additional_directories": self.add_dirs,
            "analytics_disabled": false,
            "memory_paths": { "auto": self.s.config_dir.join("projects").to_string_lossy() },
            "original_cwd": self.s.cwd.to_string_lossy(),
            "per_turn_effort_active": supports_ultracode(&self.s.model),
            "powershell_path": null,
            "product_feedback_disabled": false,
            "sandbox_enabled": false,
            "served_by_anthropic": true,
            "ultrathink_available": false,
            "ultrathink_typed_raises": false,
            "view_mode": "default"
        });
        // The messages the turn answers (none for a turn the CLI started itself).
        if let Some(uuid) = &self.answering {
            init["user_message_uuids"] = json!([uuid]);
        }
        // shape: without a failed plugin the key is absent: whether 2.1.330 then sends `[]`
        // is unverified.
        if !plugin_errors.is_empty() {
            init["plugin_errors"] = json!(plugin_errors);
        }
        emit(&init);
    }

    /// The `response` of a successful `initialize` control request (`SDKControlInitializeResponse`, TS:884-927).
    pub(super) fn initialize_response(&self) -> Value {
        let legacy = self.legacy.initialize;
        // The e-mail and the organization's name, as the real CLI may send them: Monolith
        // must never keep either (profiles.md T12; runtime-tests `secrets.rs`).
        let mut account = json!({
            "email": "someone@example.invalid",
            "organization": "Example Org (fake)",
            "apiProvider": "firstParty"
        });
        // V1 (a1-control:2): no `apiKeySource` here; init has it. The earlier shape keeps it.
        if legacy {
            account["apiKeySource"] = json!(self.api_key_source);
        }
        let plan = if legacy { Some("max".into()) } else { plan(std::env::var("FAKE_CLAUDE_PLAN").ok().as_deref()) };
        if let Some(plan) = plan.filter(|_| legacy || self.s.auth.subscription()) {
            account["subscriptionType"] = json!(plan);
        }
        json!({
            "commands": self.command_rows(),
            "agents": self.agent_rows(),
            "output_style": self.ext.output_style(),
            "available_output_styles": self.output_styles(),
            // The default row is the account's default model, whatever `--model` chose.
            "models": catalog(&crate::session::default_model()),
            "account": account,
            "fast_mode_state": "off",
            "fast_mode_disabled_reason": "sdk_opt_in_required",
            "claude_code_version": self.s.version,
            // 2.1.331 (V1, a1-control:2).
            "user_output_styles_dir": self.s.config_dir.join("output-styles").to_string_lossy(),
            "current_permission_mode": self.s.permission_mode,
            "hook_on_failure_supported": true,
            "hooks_when_unanswered_kept": 0,
            "other_hook_ask_outranks_host": true,
            "feedback_mode": { "kind": "post" },
            "analytics_disabled": false,
            "sandbox_enabled": false,
            "remote_control_auto_enable": false,
            "remote_control_auto_connect_default": false,
            "remote_control_available": true,
            "remote_control_auto_on_by_default": false,
            "ide_rc_auto_enable_gate": true,
            "session_state": "idle",
            "capabilities": INITIALIZE_CAPABILITIES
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
    #![allow(clippy::unwrap_used)]

    use serde_json::json;

    use super::{DEFAULT_CAPABILITIES, TOOLS, capabilities, plan, project_skills, task_tools, with_task_tools};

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
    fn project_skills_are_folders_with_a_skill_md() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(project_skills(tmp.path()).is_empty(), "no .claude/skills");
        let skills = tmp.path().join(".claude").join("skills");
        for name in ["zeta", "alpha", "no-file", "mid"] {
            std::fs::create_dir_all(skills.join(name)).unwrap();
            if name != "no-file" {
                std::fs::write(skills.join(name).join("SKILL.md"), "---\nname: x\n---\n").unwrap();
            }
        }
        std::fs::write(skills.join("loose.md"), "not a folder").unwrap();
        assert_eq!(project_skills(tmp.path()), ["alpha", "mid", "zeta"]);
        for i in 0..60 {
            let dir = skills.join(format!("s{i:02}"));
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("SKILL.md"), "").unwrap();
        }
        let many = project_skills(tmp.path());
        assert_eq!(many.len(), 50);
        assert_eq!(
            (many[0].as_str(), many[2].as_str(), many[49].as_str()),
            ("alpha", "s00", "s47"),
            "sorted, then capped"
        );
    }

    #[test]
    fn capabilities_knob_replaces_the_init_list() {
        assert_eq!(capabilities(None).len(), 23);
        assert!(capabilities(Some("")).is_empty());
        assert!(capabilities(Some(" , ,")).is_empty());
        assert_eq!(capabilities(Some("mcp_resources_v1")), ["mcp_resources_v1"]);
        assert_eq!(
            capabilities(Some(" interrupt_receipt_v1 ,, mcp_resources_v1 ,")),
            ["interrupt_receipt_v1", "mcp_resources_v1"]
        );
    }

    /// F4: the 23 capabilities of 2.1.331 (V1), with the two the fake's behaviour follows.
    #[test]
    fn f4_default_capabilities_are_the_23_of_2_1_331() {
        let caps = capabilities(None);
        assert_eq!(caps.len(), 23);
        let unique: std::collections::BTreeSet<&String> = caps.iter().collect();
        assert_eq!(unique.len(), 23, "no duplicates");
        for c in ["interrupt_receipt_v1", "interrupt_cancel_queued_v1", "msg_lifecycle_v1", "mcp_read_resource_v1"] {
            assert!(DEFAULT_CAPABILITIES.contains(&c), "{c}");
        }
    }

    /// F11: the 33 built-in tools of 2.1.331 (V1), no TodoWrite or Task* tools, the subagent
    /// tool `Task`.
    #[test]
    fn f11_tools_are_those_of_2_1_331() {
        assert_eq!(TOOLS.len(), 33);
        assert!(TOOLS.contains(&"Task") && !TOOLS.contains(&"Agent"));
        for gone in ["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"] {
            assert!(!TOOLS.contains(&gone), "{gone}");
        }
    }

    #[test]
    fn plan_knob_defaults_to_max() {
        assert_eq!(plan(None).as_deref(), Some("Claude Max"));
        assert_eq!(plan(Some(" pro ")).as_deref(), Some("Claude Pro"));
        assert_eq!(plan(Some("team_premium")).as_deref(), Some("Claude Team Premium"));
        assert_eq!(plan(Some("")), None);
    }
}
