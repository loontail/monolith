//! Host-to-CLI control requests (`control_request`) and their responses, and the
//! refusal of CLI requests Monolith does not serve.
//!
//! Every request Monolith writes goes through one [`ControlClient`], and every subtype has
//! a [`ControlClass`] that says when it may be sent (hard constraints 4 and 11):
//! - [`ControlClass::Launch`]: part of the launch the user started (`initialize`).
//! - [`ControlClass::UserAction`]: changes the CLI's state (or calls out); built only as a
//!   [`UserRequest`] and sent only with the [`UserAction`] proof of the user's click.
//! - [`ControlClass::ReadOnly`]: reads, changes nothing, starts no model turn; built only as
//!   a [`ReadRequest`] and sent only with a [`ReadGrant`]: the user's action, the launch's
//!   budget per process ([`super::launch_reads`]), or a view the user opened while it is visible
//!   ([`ViewOpen`]), bounded by the subtype's rate
//!   ([`ControlSubtype::min_interval`]); a Usage view's reads also by the turn: one of
//!   each kind on open and one after each finished turn ([`VIEW_READS`]); a Context
//!   view's `mcp_status` by its schedule (`McpWatch`); an account's limits (`get_usage`) at most
//!   once a minute, for the account menu or the account's page the user opened.
//!
//! A subtype may need a capability from the init `capabilities` or a minimum CLI version
//! ([`ControlSubtype::requirement`]). The client refuses one the running CLI does not offer
//! without writing anything and publishes `controlRequestRefused`; none of the requests
//! sent today has a requirement. Before a process's first init (2.1.330 sends it only after
//! the first message) the capabilities are the profile's last reported ones, when that
//! record names the running CLI's version ([`crate::reports`]); otherwise there are none. A
//! field that needs a capability of its own is left out where it is not offered: Stop's
//! `cancel_queued` (`interrupt_cancel_queued_v1`).
//!
//! Subtypes the SDK bundle has but its public typings do not (`claude_authenticate`,
//! `claude_oauth_*`, `set_cwd`, `submit_feedback`, `remote_control`, …)
//! have no [`ControlSubtype`] variant, so they cannot be built at all. The one exception is
//! `generate_session_title`, the SDK client's `generateSessionTitle`: a chat's name from its
//! first message, asked on the user's send of it ([`UserRequest::GenerateSessionTitle`]).

use std::collections::HashSet;

use super::*;

/// When a control subtype may be sent (module docs).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ControlClass {
    /// Part of the launch the user started: the protocol handshake.
    Launch,
    /// Changes the CLI's state, or makes it call out: only on the user's action.
    UserAction,
    /// Reads without changing anything and starts no model turn: only with a [`ReadGrant`].
    ReadOnly,
}

/// Every host-to-CLI control subtype Monolith can name (public typings
/// only). A subtype gets a variant, a wire name and a class here before anything sends it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ControlSubtype {
    Initialize,
    Interrupt,
    SetPermissionMode,
    SetModel,
    SetMaxThinkingTokens,
    ApplyFlagSettings,
    GetSettings,
    McpStatus,
    McpToggle,
    McpReconnect,
    McpReadResource,
    GetContextUsage,
    GetUsage,
    ReloadPlugins,
    ReloadSkills,
    ReloadOutputStyles,
    RenameSession,
    GenerateSessionTitle,
    StopTask,
    BackgroundTasks,
    GetTaskOutput,
    CancelAsyncMessage,
    RewindFiles,
}

impl ControlSubtype {
    /// Every subtype.
    pub const ALL: &'static [ControlSubtype] = &[
        ControlSubtype::Initialize,
        ControlSubtype::Interrupt,
        ControlSubtype::SetPermissionMode,
        ControlSubtype::SetModel,
        ControlSubtype::SetMaxThinkingTokens,
        ControlSubtype::ApplyFlagSettings,
        ControlSubtype::GetSettings,
        ControlSubtype::McpStatus,
        ControlSubtype::McpToggle,
        ControlSubtype::McpReconnect,
        ControlSubtype::McpReadResource,
        ControlSubtype::GetContextUsage,
        ControlSubtype::GetUsage,
        ControlSubtype::ReloadPlugins,
        ControlSubtype::ReloadSkills,
        ControlSubtype::ReloadOutputStyles,
        ControlSubtype::RenameSession,
        ControlSubtype::GenerateSessionTitle,
        ControlSubtype::StopTask,
        ControlSubtype::BackgroundTasks,
        ControlSubtype::GetTaskOutput,
        ControlSubtype::CancelAsyncMessage,
        ControlSubtype::RewindFiles,
    ];

    /// The `subtype` on the wire.
    pub fn wire(self) -> &'static str {
        match self {
            ControlSubtype::Initialize => "initialize",
            ControlSubtype::Interrupt => "interrupt",
            ControlSubtype::SetPermissionMode => "set_permission_mode",
            ControlSubtype::SetModel => "set_model",
            ControlSubtype::SetMaxThinkingTokens => "set_max_thinking_tokens",
            ControlSubtype::ApplyFlagSettings => "apply_flag_settings",
            ControlSubtype::GetSettings => "get_settings",
            ControlSubtype::McpStatus => "mcp_status",
            ControlSubtype::McpToggle => "mcp_toggle",
            ControlSubtype::McpReconnect => "mcp_reconnect",
            ControlSubtype::McpReadResource => "mcp_read_resource",
            ControlSubtype::GetContextUsage => "get_context_usage",
            ControlSubtype::GetUsage => "get_usage",
            ControlSubtype::ReloadPlugins => "reload_plugins",
            ControlSubtype::ReloadSkills => "reload_skills",
            ControlSubtype::ReloadOutputStyles => "reload_output_styles",
            ControlSubtype::RenameSession => "rename_session",
            ControlSubtype::GenerateSessionTitle => "generate_session_title",
            ControlSubtype::StopTask => "stop_task",
            ControlSubtype::BackgroundTasks => "background_tasks",
            ControlSubtype::GetTaskOutput => "get_task_output",
            ControlSubtype::CancelAsyncMessage => "cancel_async_message",
            ControlSubtype::RewindFiles => "rewind_files",
        }
    }

    /// The class of every subtype, one row each. `get_usage` only reads, but
    /// the CLI calls the plan-usage endpoint for it: a view gets it at most once a minute
    /// ([`ControlSubtype::min_interval`]); `get_context_usage` is read-only in its `summary`
    /// detail (`full` makes token-count API calls and is never built as a [`ReadRequest`]).
    /// `generate_session_title` makes the CLI ask its model and keep the title it gets: a user
    /// action, the send of a chat's first message.
    pub fn class(self) -> ControlClass {
        use ControlClass::{Launch, ReadOnly, UserAction};
        match self {
            ControlSubtype::Initialize => Launch,
            ControlSubtype::Interrupt => UserAction,
            ControlSubtype::SetPermissionMode => UserAction,
            ControlSubtype::SetModel => UserAction,
            ControlSubtype::SetMaxThinkingTokens => UserAction,
            ControlSubtype::ApplyFlagSettings => UserAction,
            ControlSubtype::GetSettings => ReadOnly,
            ControlSubtype::McpStatus => ReadOnly,
            ControlSubtype::McpToggle => UserAction,
            ControlSubtype::McpReconnect => UserAction,
            ControlSubtype::McpReadResource => ReadOnly,
            ControlSubtype::GetContextUsage => ReadOnly,
            ControlSubtype::GetUsage => ReadOnly,
            ControlSubtype::ReloadPlugins => UserAction,
            ControlSubtype::ReloadSkills => UserAction,
            ControlSubtype::ReloadOutputStyles => UserAction,
            ControlSubtype::RenameSession => UserAction,
            ControlSubtype::GenerateSessionTitle => UserAction,
            ControlSubtype::StopTask => UserAction,
            ControlSubtype::BackgroundTasks => UserAction,
            ControlSubtype::GetTaskOutput => ReadOnly,
            ControlSubtype::CancelAsyncMessage => UserAction,
            ControlSubtype::RewindFiles => UserAction,
        }
    }

    /// What the running CLI must offer for the subtype, one row each: a capability its
    /// init lists and a minimum version. `None` rows go to every CLI the
    /// version gate admits. A field that needs a capability of its own (for example
    /// `interrupt`'s `cancel_queued`, `interrupt_cancel_queued_v1`) gets its own check where
    /// the field is built.
    pub fn requirement(self) -> Requirement {
        const NONE: Requirement = Requirement { capability: None, min_version: None };
        match self {
            ControlSubtype::McpReadResource => {
                Requirement { capability: Some("mcp_read_resource_v1"), min_version: None }
            }
            // Both are in the public typings of 2.1.330 (`rename_session`
            // at sdk.d.ts:5506), the oldest CLI the gate admits, and no init capability names
            // them: every gated CLI offers them. The receipts are not yet checked.
            ControlSubtype::RenameSession => NONE,
            ControlSubtype::CancelAsyncMessage => NONE,
            // The host-request switch of 2.1.330 takes it, and no init capability names it.
            ControlSubtype::GenerateSessionTitle => NONE,
            ControlSubtype::Initialize
            | ControlSubtype::Interrupt
            | ControlSubtype::SetPermissionMode
            | ControlSubtype::SetModel
            | ControlSubtype::SetMaxThinkingTokens
            | ControlSubtype::ApplyFlagSettings
            | ControlSubtype::GetSettings
            | ControlSubtype::McpStatus
            | ControlSubtype::McpToggle
            | ControlSubtype::McpReconnect
            | ControlSubtype::GetContextUsage
            | ControlSubtype::GetUsage
            | ControlSubtype::ReloadPlugins
            | ControlSubtype::ReloadSkills
            | ControlSubtype::ReloadOutputStyles
            | ControlSubtype::StopTask
            | ControlSubtype::BackgroundTasks
            | ControlSubtype::GetTaskOutput
            | ControlSubtype::RewindFiles => NONE,
        }
    }
}

/// What a CLI must offer for a control subtype ([`ControlSubtype::requirement`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Requirement {
    /// A capability the process's init lists.
    pub capability: Option<&'static str>,
    /// The lowest CLI version that has it.
    pub min_version: Option<crate::detect::Version>,
}

/// Proof that a control request comes from the user's action in the window (hard
/// constraint 4): a click, or a key on the focused control, that sends it. It is created
/// once per action at the place that action enters the runtime and is never stored:
/// the desktop's `#[tauri::command]` handler of that action, or the chat's own entry point
/// that only such a handler calls (`set_model`, `set_permission_mode`, `apply_settings`,
/// the interrupt, Stop). Nothing that runs on its own (a timer, the stdout or bridge
/// reader) has one. `user_actions_come_only_from_user_entry_points` (here) and the
/// desktop's `user_actions_come_only_from_click_handlers` check the call sites.
#[derive(Debug)]
pub struct UserAction {
    command: &'static str,
}

impl UserAction {
    /// The proof for one user action; `command` names the IPC command it came through.
    pub fn clicked(command: &'static str) -> UserAction {
        UserAction { command }
    }

    /// The IPC command the action came through (logs).
    pub fn command(&self) -> &'static str {
        self.command
    }
}

/// Proof that a view the user opened shows now: a panel, tab,
/// popover or expander the user opened and that is still visible, refreshing what it shows.
/// It is created only in the desktop's `#[tauri::command]` handler that such a view calls
/// (`user_actions_come_only_from_click_handlers` checks it) and is never stored. The reads it
/// grants are bounded by their subtype's rate ([`ControlSubtype::min_interval`]); it never
/// grants a state-changing request.
#[derive(Debug)]
pub struct ViewOpen {
    view: &'static str,
}

impl ViewOpen {
    /// The proof for one refresh of `view` (the IPC command it came through).
    pub fn visible(view: &'static str) -> ViewOpen {
        ViewOpen { view }
    }

    /// The view (logs).
    pub fn view(&self) -> &'static str {
        self.view
    }
}

/// The read-only kinds a Usage view (the panel's Usage pages, the context ring's popover)
/// asks for, each at most once per process before its first finished turn and once after
/// each finished turn ("on open and at most once per turn"),
/// on top of their [`ControlSubtype::min_interval`] floor.
pub const VIEW_READS: &[ControlSubtype] = &[ControlSubtype::GetContextUsage, ControlSubtype::GetSettings];

/// Why a read-only request may be sent now (module docs): the user's action, the launch's
/// budget, or a visible view the user opened.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReadGrant(ReadOrigin);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ReadOrigin {
    User(&'static str),
    Launch,
    View(&'static str),
}

impl From<&UserAction> for ReadGrant {
    fn from(by: &UserAction) -> ReadGrant {
        ReadGrant(ReadOrigin::User(by.command))
    }
}

impl From<&ViewOpen> for ReadGrant {
    fn from(view: &ViewOpen) -> ReadGrant {
        ReadGrant(ReadOrigin::View(view.view))
    }
}

impl ReadGrant {
    /// The launch's reads after `initialize`: `Some` while the process's budget for `subtype`
    /// lasts ([`super::launch_reads::LaunchReads`]).
    pub(super) fn launch(proc: &Proc, subtype: ControlSubtype) -> Option<ReadGrant> {
        lock(&proc.launch_reads).take(subtype).then_some(ReadGrant(ReadOrigin::Launch))
    }
}

/// The turn rate of a Usage view's reads for one process: per kind of
/// [`VIEW_READS`], the count of finished turns at its last read.
#[derive(Debug, Default)]
pub(super) struct ViewLedger {
    turns: u64,
    last: HashMap<ControlSubtype, u64>,
    /// The kinds whose last read Claude Code did not answer.
    failed: HashSet<ControlSubtype>,
}

impl ViewLedger {
    /// The process finished a turn (a `result`): each kind may be read once more.
    pub(super) fn turn_ended(&mut self) {
        self.turns += 1;
    }

    /// Whether a view may read `subtype` now (a kind of [`VIEW_READS`] not read since the
    /// last finished turn, or never); records the read when it may.
    fn take(&mut self, subtype: ControlSubtype) -> bool {
        if !VIEW_READS.contains(&subtype) || self.last.get(&subtype) == Some(&self.turns) {
            return false;
        }
        self.last.insert(subtype, self.turns);
        true
    }

    /// A read [`ViewLedger::take`] allowed was not written (the subtype's floor refused it):
    /// it may go out on the view's next call.
    fn release(&mut self, subtype: ControlSubtype) {
        self.last.remove(&subtype);
    }

    /// How the read of `subtype` went: an unanswered one may go out again on the user's Try again.
    fn answered(&mut self, subtype: ControlSubtype, answered: bool) {
        if answered {
            self.failed.remove(&subtype);
        } else {
            self.failed.insert(subtype);
        }
    }

    /// The user's Try again: the kinds Claude Code did not answer may be read once more this turn.
    fn again(&mut self) {
        for subtype in self.failed.drain() {
            self.last.remove(&subtype);
        }
    }
}

/// What a Usage view's call did ([`ChatSession::view_reads`]).
#[derive(Debug, Default)]
pub struct ViewReads {
    /// The kinds written now (one refused before a write is not).
    pub asked: Vec<ControlSubtype>,
    /// The kinds Claude Code did not answer: refused or timed out after the write, or not
    /// offered by this CLI. The user's Try again may read them once more.
    pub failed: Vec<(ControlSubtype, CoreError)>,
}

/// The keys `apply_flag_settings` may carry. `permissions`, `env`,
/// `hooks` and every other key would replace the generated `--settings` file's own and
/// are refused.
pub const FLAG_SETTINGS_KEYS: &[&str] = &["effortLevel", "ultracode", "fastMode", "skillOverrides", "agent"];

/// The `settings` of an `apply_flag_settings` request, checked against
/// [`FLAG_SETTINGS_KEYS`].
#[derive(Clone, Debug, PartialEq)]
pub struct FlagSettings(serde_json::Map<String, Value>);

impl FlagSettings {
    /// Refuses a key outside [`FLAG_SETTINGS_KEYS`] (the message names it).
    pub fn new(settings: serde_json::Map<String, Value>) -> Result<FlagSettings, String> {
        if let Some(bad) = settings.keys().find(|k| !FLAG_SETTINGS_KEYS.contains(&k.as_str())) {
            return Err(format!("{bad:?} cannot be applied to a running chat"));
        }
        Ok(FlagSettings(settings))
    }

    /// The effort and Ultracode of `session_apply_settings`: always both keys (an effort
    /// change without `ultracode` turns Ultracode off in the CLI); `null` clears.
    pub fn effort(effort: Option<&str>, ultracode: bool) -> FlagSettings {
        let mut m = serde_json::Map::new();
        m.insert("effortLevel".into(), effort.map_or(Value::Null, |e| Value::String(e.to_string())));
        m.insert("ultracode".into(), if ultracode { Value::Bool(true) } else { Value::Null });
        FlagSettings(m)
    }

    /// The skills a chat turned off: the FULL `skillOverrides` map, since the flag layer is
    /// replaced per top-level key (documented live; it applies from the next turn,
    /// `pages/agent-sdk__typescript.md:778`).
    pub fn skills(map: serde_json::Map<String, Value>) -> FlagSettings {
        let mut m = serde_json::Map::new();
        m.insert("skillOverrides".into(), Value::Object(map));
        FlagSettings(m)
    }

    /// The top-level keys it carries (tests and logs).
    pub fn keys(&self) -> Vec<&str> {
        self.0.keys().map(String::as_str).collect()
    }
}

/// The capability `reload_plugins`' `refuse_if_busy` needs (2.1.330's init lists it).
pub const RELOAD_REFUSE_IF_BUSY_CAPABILITY: &str = "reload_plugins_refuse_if_busy_v1";

/// The capability Stop's `cancel_queued` needs.
pub const CANCEL_QUEUED_CAPABILITY: &str = "interrupt_cancel_queued_v1";

/// `initialize.forwardSubagentText`: subagents' text
/// and thinking come with their `parent_tool_use_id` and are folded into their blocks.
pub const FORWARD_SUBAGENT_TEXT: bool = true;

/// `initialize.perTaskStopAffordance`: with it an interrupt spares background agents
/// and workflows. On since the UI has the visible per-task Stop (the Activity tab, each
/// row's Stop, Stop all): Esc then interrupts the turn only, and the UI says what keeps
/// running. Without it the CLI "fails closed" and an interrupt ends background agents too
/// (sdk.d.ts:4982-4984), which an earlier Esc confirm warned about.
pub const PER_TASK_STOP_AFFORDANCE: bool = true;

/// The task id and message uuid shapes the task controls accept (what the CLI reports:
/// agent ids, `bash_1`, uuids).
pub(super) fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

/// A request of class [`ControlClass::UserAction`]; sent only with a [`UserAction`].
#[derive(Clone, Debug, PartialEq)]
pub enum UserRequest {
    /// `cancel_queued` (Stop): the queued messages are dropped too; left out where the CLI
    /// does not offer [`CANCEL_QUEUED_CAPABILITY`].
    Interrupt {
        cancel_queued: bool,
    },
    /// `None` is "Default": the request carries no `model`, which resets it.
    SetModel {
        model: Option<String>,
    },
    SetPermissionMode {
        mode: String,
    },
    ApplyFlagSettings(FlagSettings),
    /// The CLI's own title of the conversation (`/resume`, `claude --resume <name>`), from
    /// the user's rename.
    RenameSession {
        title: String,
    },
    /// A title from the chat's first message, on the user's send of it: the CLI asks its model
    /// and keeps the title as the conversation's own (`persist`, so `/resume` lists it) unless
    /// the conversation has one already, and answers `{title}` with the one it keeps.
    GenerateSessionTitle {
        description: String,
    },
    /// Stops one task (shell, monitor, subagent, workflow, MCP task).
    StopTask {
        task_id: String,
    },
    /// Moves the foreground Bash and Agent calls (or the one named) to the background
    /// (Ctrl+B).
    BackgroundTasks {
        tool_use_id: Option<String>,
    },
    /// Drops a queued user message (cancel; Take back and Send now go
    /// through the same one).
    CancelAsyncMessage {
        message_uuid: String,
    },
    /// Turns on one MCP server that the CLI keeps off for the project (`mcp_toggle`). There is
    /// no request that turns one off: the CLI records it per project, for every chat of it.
    McpEnable {
        server: String,
    },
    /// Connects one MCP server again (Reconnect, Restart, and after a sign-in).
    McpReconnect {
        server: String,
    },
    /// Loads the chat's plugins again (a failed plugin's Reload); `refuse_if_busy` (where
    /// offered) keeps it from landing in a running turn.
    ReloadPlugins {
        refuse_if_busy: bool,
    },
}

impl UserRequest {
    pub fn subtype(&self) -> ControlSubtype {
        match self {
            UserRequest::Interrupt { .. } => ControlSubtype::Interrupt,
            UserRequest::SetModel { .. } => ControlSubtype::SetModel,
            UserRequest::SetPermissionMode { .. } => ControlSubtype::SetPermissionMode,
            UserRequest::ApplyFlagSettings(_) => ControlSubtype::ApplyFlagSettings,
            UserRequest::RenameSession { .. } => ControlSubtype::RenameSession,
            UserRequest::GenerateSessionTitle { .. } => ControlSubtype::GenerateSessionTitle,
            UserRequest::StopTask { .. } => ControlSubtype::StopTask,
            UserRequest::BackgroundTasks { .. } => ControlSubtype::BackgroundTasks,
            UserRequest::CancelAsyncMessage { .. } => ControlSubtype::CancelAsyncMessage,
            UserRequest::McpEnable { .. } => ControlSubtype::McpToggle,
            UserRequest::McpReconnect { .. } => ControlSubtype::McpReconnect,
            UserRequest::ReloadPlugins { .. } => ControlSubtype::ReloadPlugins,
        }
    }

    /// The `request` object on the wire.
    pub fn body(&self) -> Value {
        match self {
            UserRequest::Interrupt { cancel_queued: false } => json!({ "subtype": "interrupt" }),
            UserRequest::Interrupt { cancel_queued: true } => json!({ "subtype": "interrupt", "cancel_queued": true }),
            UserRequest::SetModel { model: Some(model) } => json!({ "subtype": "set_model", "model": model }),
            UserRequest::SetModel { model: None } => json!({ "subtype": "set_model" }),
            UserRequest::SetPermissionMode { mode } => json!({ "subtype": "set_permission_mode", "mode": mode }),
            UserRequest::ApplyFlagSettings(FlagSettings(settings)) => {
                json!({ "subtype": "apply_flag_settings", "settings": settings })
            }
            UserRequest::RenameSession { title } => {
                json!({ "subtype": "rename_session", "title": title, "source": "host" })
            }
            // shape: the SDK client's `generateSessionTitle(description, {persist})`.
            UserRequest::GenerateSessionTitle { description } => {
                json!({ "subtype": "generate_session_title", "description": description, "persist": true })
            }
            // shape: sdk.d.ts:5657 and the Python SDK's `stop_task`.
            UserRequest::StopTask { task_id } => json!({ "subtype": "stop_task", "task_id": task_id }),
            // shape: sdk.d.ts:4185-4194.
            UserRequest::BackgroundTasks { tool_use_id: Some(id) } => {
                json!({ "subtype": "background_tasks", "tool_use_id": id })
            }
            UserRequest::BackgroundTasks { tool_use_id: None } => json!({ "subtype": "background_tasks" }),
            // shape: sdk.d.ts:4196-4199.
            UserRequest::CancelAsyncMessage { message_uuid } => {
                json!({ "subtype": "cancel_async_message", "message_uuid": message_uuid })
            }
            // shape: the Python SDK's `mcp_toggle` / `mcp_reconnect`.
            UserRequest::McpEnable { server } => {
                json!({ "subtype": "mcp_toggle", "serverName": server, "enabled": true })
            }
            UserRequest::McpReconnect { server } => json!({ "subtype": "mcp_reconnect", "serverName": server }),
            // shape: sdk.d.ts `reload_plugins` (`pages/agent-sdk__typescript.md`
            // SDKControlReloadPluginsResponse). Without the hold
            // on cache impact the reload applies.
            UserRequest::ReloadPlugins { refuse_if_busy: true } => {
                json!({ "subtype": "reload_plugins", "refuse_if_busy": true })
            }
            UserRequest::ReloadPlugins { refuse_if_busy: false } => json!({ "subtype": "reload_plugins" }),
        }
    }
}

/// A request of class [`ControlClass::ReadOnly`]; sent only with a [`ReadGrant`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReadRequest {
    GetSettings,
    /// `get_context_usage` with `detail: "summary"`, always: the answer comes from the last
    /// response's usage and local estimates. `full` makes token-count API calls; it has no
    /// variant, so it cannot be built.
    GetContextUsage,
    /// The account's plan windows ([`ChatSession::plan_usage`]).
    GetUsage,
    /// An MCP App resource (`ui://` URIs; MCP Apps widgets, untrusted content).
    McpReadResource {
        server: String,
        uri: String,
    },
    /// The last 8 KiB of a shell or monitor task's output (only where no output
    /// file can be tailed).
    GetTaskOutput {
        task_id: String,
    },
    /// The MCP servers with their status, tools and errors: an open Context view on its
    /// schedule (`McpWatch`), a click's follow-up read, or the launch's watch.
    McpStatus,
}

impl ReadRequest {
    pub fn subtype(&self) -> ControlSubtype {
        match self {
            ReadRequest::GetSettings => ControlSubtype::GetSettings,
            ReadRequest::GetContextUsage => ControlSubtype::GetContextUsage,
            ReadRequest::GetUsage => ControlSubtype::GetUsage,
            ReadRequest::McpReadResource { .. } => ControlSubtype::McpReadResource,
            ReadRequest::GetTaskOutput { .. } => ControlSubtype::GetTaskOutput,
            ReadRequest::McpStatus => ControlSubtype::McpStatus,
        }
    }

    /// What the subtype's rate is counted per (`get_task_output` per task).
    fn rate_key(&self) -> String {
        match self {
            ReadRequest::GetTaskOutput { task_id } => format!("get_task_output:{task_id}"),
            other => other.subtype().wire().to_string(),
        }
    }

    /// The `request` object on the wire.
    pub fn body(&self) -> Value {
        match self {
            ReadRequest::GetSettings => json!({ "subtype": "get_settings" }),
            ReadRequest::GetContextUsage => json!({ "subtype": "get_context_usage", "detail": "summary" }),
            // What Monolith does not show is left out.
            ReadRequest::GetUsage => json!({ "subtype": "get_usage", "skip_behaviors": true }),
            ReadRequest::McpReadResource { server, uri } => {
                json!({ "subtype": "mcp_read_resource", "serverName": server, "uri": uri })
            }
            // shape: sdk.d.ts:4570-4600.
            ReadRequest::GetTaskOutput { task_id } => json!({ "subtype": "get_task_output", "task_id": task_id }),
            // shape: the Python SDK's `mcp_status` (no `liveReply`; its meaning is unverified).
            ReadRequest::McpStatus => json!({ "subtype": "mcp_status" }),
        }
    }
}

impl ControlSubtype {
    /// The shortest time between two read-only requests of a subtype (and key) that a
    /// view's grant allows; `None` for no rate of its own. The user's
    /// click is bounded by the same rate for `get_task_output`.
    pub fn min_interval(self) -> Option<Duration> {
        match self {
            ControlSubtype::GetTaskOutput => Some(Duration::from_secs(2)),
            ControlSubtype::GetSettings | ControlSubtype::GetContextUsage => Some(Duration::from_secs(1)),
            ControlSubtype::McpStatus => Some(Duration::from_secs(2)),
            ControlSubtype::GetUsage => Some(Duration::from_secs(60)),
            _ => None,
        }
    }
}

/// The `request` object of the launch's `initialize` (class [`ControlClass::Launch`]):
/// subagent text forwarded ([`FORWARD_SUBAGENT_TEXT`]) and
/// `perTaskStopAffordance` ([`PER_TASK_STOP_AFFORDANCE`]).
pub fn initialize_body() -> Value {
    let mut body = json!({ "subtype": "initialize" });
    if FORWARD_SUBAGENT_TEXT {
        body["forwardSubagentText"] = Value::Bool(true);
    }
    if PER_TASK_STOP_AFFORDANCE {
        body["perTaskStopAffordance"] = Value::Bool(true);
    }
    body
}

/// Why a control request got no success response.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ControlError {
    /// The line could not be written (the process takes no input).
    NotSent(String),
    /// The process ended before it answered.
    Ended,
    /// No response in time.
    NoResponse,
    /// The CLI answered with an error (its text, and its code where it sends one).
    Refused(stream::Refusal),
    /// The running CLI does not offer the subtype (the missing requirement); nothing was
    /// written.
    NotOffered(String),
    /// A read-only request came sooner than its rate allows; nothing was written.
    TooSoon,
}

impl std::fmt::Display for ControlError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ControlError::NotSent(e) => f.write_str(e),
            ControlError::Refused(e) => f.write_str(&e.message),
            ControlError::Ended => f.write_str("the process ended"),
            ControlError::NoResponse => f.write_str("no response"),
            ControlError::NotOffered(r) => write!(f, "this Claude Code does not offer it ({r})"),
            ControlError::TooSoon => f.write_str("asked again too soon"),
        }
    }
}

/// A mode the running CLI refuses, as the caller's error: by the CLI's code where it sends
/// one (the text is the CLI's to change), else `modeRefused` with its text.
fn mode_refusal(e: &ControlError) -> CoreError {
    let code = match e {
        ControlError::Refused(r) => r.code.as_deref(),
        _ => None,
    };
    match code {
        Some("auto_mode_model") => policy("autoNotForModel", "Auto mode is not available for this model"),
        Some("bypass_not_launched") => policy(
            "bypassNotLaunched",
            "this chat's Claude Code was not started with Bypass allowed; it applies when the chat starts again",
        ),
        _ => policy("modeRefused", stream::clean_text(stream::truncate(&e.to_string(), 500).0)),
    }
}

/// The one writer of host-to-CLI control requests for one process (module docs).
pub(super) struct ControlClient<'a> {
    shared: &'a ChatShared,
    proc: &'a Arc<Proc>,
}

impl ChatShared {
    /// The control client of `proc`.
    pub(super) fn client<'a>(&'a self, proc: &'a Arc<Proc>) -> ControlClient<'a> {
        ControlClient { shared: self, proc }
    }
}

impl ControlClient<'_> {
    /// The launch's `initialize` handshake (the SDK sends the same). Its response is routed
    /// by `initialize_id` to `on_initialized`, so nothing waits here.
    pub(super) async fn send_initialize(&self) {
        let init = stream::control_request(&self.proc.initialize_id, initialize_body());
        if let Err(e) = self.shared.write(self.proc, &init).await {
            tracing::debug!(error = %e, "initialize could not be written");
        }
    }

    /// A state-changing request, on the user's action. A field the CLI does not offer is
    /// left out (Stop's `cancel_queued`).
    pub(super) async fn user(
        &self,
        by: &UserAction,
        request: UserRequest,
        timeout: Duration,
    ) -> Result<Value, ControlError> {
        let request = match request {
            UserRequest::Interrupt { cancel_queued: true } if !self.offers(CANCEL_QUEUED_CAPABILITY) => {
                tracing::debug!(session = %self.shared.id, "cancel_queued is not offered; a plain interrupt");
                UserRequest::Interrupt { cancel_queued: false }
            }
            UserRequest::ReloadPlugins { refuse_if_busy: true } if !self.offers(RELOAD_REFUSE_IF_BUSY_CAPABILITY) => {
                UserRequest::ReloadPlugins { refuse_if_busy: false }
            }
            other => other,
        };
        tracing::debug!(session = %self.shared.id, command = by.command(), subtype = request.subtype().wire(), "control request");
        self.send(request.subtype(), request.body(), timeout, false).await
    }

    /// A read-only request, with its grant. A view's grant, and any `get_task_output`, is
    /// bounded by the subtype's rate: a request sooner than that is refused without a
    /// write.
    pub(super) async fn read(
        &self,
        grant: ReadGrant,
        request: ReadRequest,
        timeout: Duration,
    ) -> Result<Value, ControlError> {
        let subtype = request.subtype();
        let bounded = matches!(grant.0, ReadOrigin::View(_)) || subtype == ControlSubtype::GetTaskOutput;
        if bounded && let Some(every) = subtype.min_interval() {
            let key = request.rate_key();
            let now = now();
            let mut rates = lock(&self.shared.read_rates);
            let ms = i64::try_from(every.as_millis()).unwrap_or(i64::MAX);
            if rates.get(&key).is_some_and(|last| now.0 < last.0.saturating_add(ms)) {
                tracing::debug!(session = %self.shared.id, subtype = subtype.wire(), "read-only request too soon; not sent");
                return Err(ControlError::TooSoon);
            }
            if rates.len() >= 1024 {
                rates.clear();
            }
            rates.insert(key, now);
        }
        tracing::debug!(session = %self.shared.id, ?grant, subtype = subtype.wire(), "control request");
        // The launch's reads are no activity of the chat.
        let quiet = grant.0 == ReadOrigin::Launch;
        self.send(subtype, request.body(), timeout, quiet).await
    }

    /// Whether the running CLI lists `capability`: in this process's latest init, or
    /// before its first one in the profile's last report for the same CLI version
    /// ([`crate::reports`]); never without either.
    fn offers(&self, capability: &str) -> bool {
        if let Some(caps) = lock(&self.proc.capabilities).as_ref() {
            return caps.iter().any(|c| c == capability);
        }
        let profile = lock(&self.shared.state).start.profile.id.clone();
        let version = lock(&self.shared.cli_version).clone();
        self.shared
            .adapter
            .cli_report(&profile)
            .is_some_and(|r| !version.is_empty() && r.cli_version == version && r.offers(capability))
    }

    /// Whether the running CLI offers `subtype` (its capabilities and version); the
    /// missing requirement otherwise.
    fn offered(&self, subtype: ControlSubtype) -> Result<(), String> {
        let req = subtype.requirement();
        if let Some(cap) = req.capability
            && !self.offers(cap)
        {
            return Err(cap.to_string());
        }
        if let Some(min) = req.min_version {
            let version = crate::detect::Version::parse(&lock(&self.shared.cli_version));
            if version.is_none_or(|v| v < min) {
                return Err(format!("Claude Code {min} or later"));
            }
        }
        Ok(())
    }

    /// Writes one request and waits for its response. A subtype the CLI does not offer is
    /// refused before anything is written, with a `controlRequestRefused` event. A `quiet` one
    /// is no activity of the chat.
    async fn send(
        &self,
        subtype: ControlSubtype,
        body: Value,
        timeout: Duration,
        quiet: bool,
    ) -> Result<Value, ControlError> {
        if let Err(requirement) = self.offered(subtype) {
            tracing::info!(session = %self.shared.id, subtype = subtype.wire(), requirement, "control request not offered; not sent");
            self.shared.publish(vec![app_event(
                &self.shared.id,
                EventKind::Other("controlRequestRefused".into()),
                json!({ "subtype": subtype.wire(), "direction": "toCli", "reason": "notOffered", "requirement": requirement }),
            )]);
            return Err(ControlError::NotOffered(requirement));
        }
        let id = self.shared.next_id("req");
        if subtype == ControlSubtype::GetSettings
            && let Some(c) = &self.proc.capture
        {
            c.settings_request(&id);
        }
        let (answer, rx) = oneshot::channel();
        lock(&self.proc.outgoing).insert(id.clone(), Outgoing { answer, quiet });
        let line = stream::control_request(&id, body);
        let written = match self.shared.queue_line(self.proc, &line) {
            Ok(written) => written,
            Err(e) => {
                lock(&self.proc.outgoing).remove(&id);
                return Err(ControlError::NotSent(e.to_string()));
            }
        };
        if !quiet {
            lock(&self.shared.state).last_activity = now();
        }
        // The write and the response share the one bound: a CLI that does not read its input
        // holds up no caller (Stop, app exit). A request whose write had not begun by then is
        // never written ([`super::input`]).
        let answered = tokio::time::timeout(timeout, async {
            match written.await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => return Err(ControlError::NotSent(e.to_string())),
                Err(_) => return Err(ControlError::NotSent("the input closed".into())),
            }
            rx.await.unwrap_or(Err(ControlError::Ended))
        })
        .await;
        match answered {
            Ok(r) => {
                if matches!(r, Err(ControlError::NotSent(_))) {
                    lock(&self.proc.outgoing).remove(&id);
                }
                r
            }
            Err(_) => {
                lock(&self.proc.outgoing).remove(&id);
                Err(ControlError::NoResponse)
            }
        }
    }
}

impl ChatShared {
    pub(super) async fn on_control(self: &Arc<Self>, proc: &Arc<Proc>, control: ControlIn) {
        match control {
            ControlIn::Response { request_id, result } => {
                if request_id == proc.initialize_id {
                    self.on_initialized(proc, result).await;
                    return;
                }
                if let Some(request) = lock(&proc.outgoing).remove(&request_id) {
                    let _ = request.answer.send(result.map_err(ControlError::Refused));
                }
            }
            ControlIn::Cancel { request_id } => {
                let mut out = Vec::new();
                let mut st = lock(&self.state);
                let id = st
                    .pending
                    .iter()
                    .find(|(_, c)| c.route.control_id() == Some(request_id.as_str()))
                    .map(|(k, _)| k.clone());
                if let Some(id) = id {
                    st.pending.remove(&id);
                    out.push(app_event(
                        &self.id,
                        EventKind::InteractionClosed,
                        json!({ "requestId": id, "reason": "cancelled" }),
                    ));
                }
                self.refresh(&mut st, &mut out);
                drop(st);
                self.publish(out);
            }
            ControlIn::Request { request_id, subtype, request } => {
                if subtype == "can_use_tool" {
                    self.on_permission(proc, &request_id, &request).await;
                } else if subtype == "elicitation" {
                    // An MCP elicitation on the chat's own channel.
                    self.on_elicitation(proc, &request_id, &request).await;
                } else {
                    let msg = format!("Monolith does not serve {subtype:?} requests");
                    self.write_detached(proc, &stream::control_error(&request_id, &msg));
                    self.publish(vec![app_event(
                        &self.id,
                        EventKind::Other("controlRequestRefused".into()),
                        json!({ "subtype": stream::clean_text(&subtype) }),
                    )]);
                }
            }
        }
    }

    /// `get_settings` (read-only): the effort and Ultracode the CLI applies now.
    pub(super) async fn read_settings(&self, proc: &Arc<Proc>, grant: ReadGrant) -> Option<EffectiveSettings> {
        let r = self.client(proc).read(grant, ReadRequest::GetSettings, self.options.chat_control_timeout).await;
        r.ok().map(|response| effective_settings(&response))
    }

    /// The process a model, mode or effort change goes to: after a launch that
    /// runs now, and once the process is ready (at most `chat_ready_wait`); `None` when no
    /// process runs, it ended or it was refused (the change applies at the next start).
    pub(super) async fn settled(&self) -> Option<Arc<Proc>> {
        if lock(&self.state).launching {
            // The launch holds the lock until its process exists (a send, also until its
            // message is written); it reads the requested values again just before it
            // builds its arguments.
            drop(self.launch_lock.lock().await);
        }
        let p = self.current()?;
        if !*p.ready.borrow() && !*p.exited.borrow() {
            let mut ready = p.ready.subscribe();
            let mut exited = p.exited.clone();
            let _ = tokio::time::timeout(self.options.chat_ready_wait, async {
                loop {
                    if *ready.borrow() || *exited.borrow() {
                        break;
                    }
                    tokio::select! {
                        r = ready.changed() => if r.is_err() { break },
                        r = exited.changed() => if r.is_err() { break },
                    }
                }
            })
            .await;
        }
        let usable = *p.ready.borrow() && !*p.exited.borrow() && !p.refused.load(Ordering::Acquire);
        usable.then_some(p)
    }

    /// The interrupt, on the user's action; with `cancel_queued` (Stop) the messages that
    /// wait for turns of their own are dropped too, where the CLI offers it. The
    /// receipt's `cancelled` uuids (the `userPrompt` item ids) become `messagesCancelled`.
    pub(super) async fn interrupt(
        &self,
        proc: &Arc<Proc>,
        by: &UserAction,
        cancel_queued: bool,
        timeout: Duration,
    ) -> Result<Value, ControlError> {
        let receipt = self.client(proc).user(by, UserRequest::Interrupt { cancel_queued }, timeout).await?;
        let cancelled: Vec<Value> = receipt
            .get("cancelled")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|u| !u.is_empty() && u.len() <= 64)
            .take(100)
            .map(|u| Value::String(stream::clean_text(u)))
            .collect();
        if !cancelled.is_empty() {
            let cancelled = json!({ "itemIds": cancelled });
            self.publish(vec![app_event(&self.id, EventKind::Other("messagesCancelled".into()), cancelled)]);
        }
        Ok(receipt)
    }
}

/// One `set_permission_mode` call in flight ([`ChatState`] `mode_pending`), counted down
/// however the call ends.
struct ModePending<'a>(&'a ChatShared);

impl Drop for ModePending<'_> {
    fn drop(&mut self) {
        let mut st = lock(&self.0.state);
        st.mode_pending = st.mode_pending.saturating_sub(1);
    }
}

impl ChatSession {
    /// The model for this chat (`None`: "Default"): a control request while a process runs,
    /// also for "Default" (no `model`); otherwise (or when the CLI refuses it) from the
    /// next launch on. During a launch it waits for the process to be ready.
    pub async fn set_model(&self, model: Option<String>) -> Result<Applied, CoreError> {
        let by = UserAction::clicked("session_set_model");
        {
            let st = lock(&self.shared.state);
            let mut probe = st.start.clone();
            probe.model = model.clone();
            check_chat_options(&probe).map_err(AdapterError::into_core)?;
        }
        // At once, in the order of the clicks: a launch that runs now reads it when it builds
        // its arguments; the request waits for the changes before it.
        lock(&self.shared.state).start.model = model.clone();
        let _one = self.shared.options_lock.lock().await;
        let applied = match self.shared.settled().await {
            Some(p) => {
                let request = UserRequest::SetModel { model: model.clone() };
                let r = self.shared.client(&p).user(&by, request, self.shared.options.chat_control_timeout).await;
                if r.is_ok() { Applied::Now } else { Applied::NextStart }
            }
            None => Applied::NextStart,
        };
        let mut out = vec![app_event(
            &self.id,
            EventKind::Other("modelChanged".into()),
            json!({ "model": model, "applied": applied.as_str() }),
        )];
        // Ultracode depends on the model: with it picked, what the CLI applies now is
        // read back as part of the same click (read-only).
        if applied == Applied::Now
            && lock(&self.shared.state).ultracode
            && let Some(p) = self.shared.current()
            && let Some(e) = self.shared.read_settings(&p, ReadGrant::from(&by)).await
        {
            out.push(app_event(&self.id, EventKind::Other("settingsReported".into()), e.payload()));
        }
        self.shared.publish(out);
        Ok(applied)
    }

    /// The permission mode (`default`, `acceptEdits`, `plan`, `auto`, or `bypassPermissions`
    /// for a chat the user opted in, in any folder, where policy allows): a control
    /// request while a process runs, otherwise from the next launch on. A mode the running
    /// CLI refuses (`auto` on a model without it, bypass under a policy Monolith cannot
    /// read) is not kept: the error carries the CLI's text. Bypass before the opt-in is
    /// refused (`bypassNotOptedIn`) without a write, and so is bypass where the place or the
    /// latest launch's policy blocks it (`bypassUnavailable`). A process launched before the
    /// opt-in cannot enter bypass: it restarts on this click while nothing in it may be lost
    /// (`restart_for_bypass`), else once its work is done (restart.rs), in Bypass.
    pub async fn set_permission_mode(&self, mode: &str) -> Result<Applied, CoreError> {
        if mode == crate::bypass::BYPASS_MODE {
            self.shared.bypass_pick_allowed()?;
        } else if !LAUNCH_PERMISSION_MODES.contains(&mode) {
            return Err(invalid(format!("permission mode {mode:?} is not offered")));
        }
        let by = UserAction::clicked("session_set_permission_mode");
        self.change_mode(&by, mode).await
    }

    /// The mode change of a user action ([`ChatSession::set_permission_mode`], or the
    /// opt-in's switch off, which leaves Bypass for Manual on the same click).
    pub(super) async fn change_mode(&self, by: &UserAction, mode: &str) -> Result<Applied, CoreError> {
        // The requested mode, kept apart from what the CLI reports until this call is done:
        // a launch that runs now passes it, and an init meanwhile does not undo it.
        let before = {
            let mut st = lock(&self.shared.state);
            st.mode_pending += 1;
            std::mem::replace(&mut st.mode, mode.to_string())
        };
        let _pending = ModePending(&self.shared);
        // Bypass into a process launched without the opt-in's flag: a restart on this click
        // where nothing in it may be lost (it launches in the requested mode).
        if mode == crate::bypass::BYPASS_MODE {
            let _launch = self.shared.launch_lock.lock().await;
            self.shared.restart_for_bypass(by).await;
        }
        let _one = self.shared.options_lock.lock().await;
        // Bypass goes only to a process launched with the opt-in's flag; one without it
        // cannot enter the mode ("can't be entered from a session started without it"), so
        // the pick waits for the restart (once the work is done, or at the next message).
        let target = self.shared.settled().await.filter(|p| mode != crate::bypass::BYPASS_MODE || p.bypass.flag);
        let applied = match target {
            Some(p) => {
                let request = UserRequest::SetPermissionMode { mode: mode.to_string() };
                let r = self.shared.client(&p).user(by, request, self.shared.options.chat_control_timeout).await;
                match r {
                    Ok(_) => Applied::Now,
                    Err(ControlError::NoResponse | ControlError::Ended) => Applied::NextStart,
                    Err(e) => {
                        let mut st = lock(&self.shared.state);
                        // Unless a later click chose another mode meanwhile.
                        if st.mode == mode {
                            st.mode = before;
                        }
                        drop(st);
                        return Err(mode_refusal(&e));
                    }
                }
            }
            None => Applied::NextStart,
        };
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Other("permissionModeChanged".into()),
            json!({ "permissionMode": mode, "applied": applied.as_str(), "requested": true }),
        )]);
        Ok(applied)
    }

    /// The effort level (`low` … `max`, `None` for the model's default) and the Ultracode
    /// switch, always both (the CLI turns Ultracode off on an effort change that omits it):
    /// an `apply_flag_settings` control request while a process runs, then `get_settings`
    /// for what the CLI applies; otherwise, or when the process cannot take it now, from the
    /// next launch on (`--effort`). A change the running CLI refuses is not kept.
    pub async fn apply_settings(&self, effort: Option<String>, ultracode: bool) -> Result<SettingsApplied, CoreError> {
        if let Some(level) = &effort
            && !stream::EFFORT_LEVELS.contains(&level.as_str())
        {
            return Err(invalid(format!("effort level {level:?} is not offered")));
        }
        let by = UserAction::clicked("session_apply_settings");
        let before = {
            let mut st = lock(&self.shared.state);
            let before = (st.start.effort.clone(), st.ultracode);
            st.start.effort = effort.clone();
            st.ultracode = ultracode;
            before
        };
        let _one = self.shared.options_lock.lock().await;
        let mut effective = None;
        let applied = match self.shared.settled().await {
            Some(p) => {
                // Only these two keys (`FlagSettings` refuses `permissions`, `env`, `hooks`,
                // which would replace the generated settings' own).
                let settings = FlagSettings::effort(effort.as_deref(), ultracode);
                let request = UserRequest::ApplyFlagSettings(settings);
                let r = self.shared.client(&p).user(&by, request, self.shared.options.chat_control_timeout).await;
                match r {
                    Ok(_) => {
                        // Part of the same click: what the CLI applies now (read-only).
                        effective = self.shared.read_settings(&p, ReadGrant::from(&by)).await;
                        Applied::Now
                    }
                    Err(ControlError::NoResponse | ControlError::Ended) => Applied::NextStart,
                    Err(e) => {
                        let mut st = lock(&self.shared.state);
                        if (&st.start.effort, st.ultracode) == (&effort, ultracode) {
                            (st.start.effort, st.ultracode) = before;
                        }
                        drop(st);
                        let message = stream::clean_text(stream::truncate(&e.to_string(), 500).0);
                        return Err(policy("settingsRefused", message));
                    }
                }
            }
            None => Applied::NextStart,
        };
        let mut payload = json!({ "effort": effort, "ultracode": ultracode, "applied": applied.as_str() });
        if let Some(e) = &effective {
            payload["effective"] = e.payload();
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("effortChanged".into()), payload)]);
        Ok(SettingsApplied { applied, effective })
    }

    /// A read-only control request as part of the user's action (class
    /// [`ControlClass::ReadOnly`]; an open view's reads go through [`ChatSession::view_reads`]
    /// instead). Nothing in the app calls it yet: it is the route for later read-only
    /// requests on a click. A subtype the running CLI
    /// does not offer is refused without a write; an error reply from the CLI is refused
    /// too; both publish `controlRequestRefused` and fail with that code.
    pub async fn read(&self, by: &UserAction, request: ReadRequest) -> Result<Value, CoreError> {
        let proc = self
            .shared
            .current()
            .filter(|p| *p.ready.borrow() && !*p.exited.borrow())
            .ok_or_else(|| policy("notRunning", "no process runs"))?;
        let subtype = request.subtype();
        let r = self
            .shared
            .client(&proc)
            .read(ReadGrant::from(by), request, self.shared.options.chat_control_timeout)
            .await;
        r.map_err(|e| self.refusal(subtype, e))
    }

    /// The running process, once it is ready (none while it starts, after it ended, or
    /// when Monolith refused it).
    pub(super) fn ready_proc(&self) -> Option<Arc<Proc>> {
        self.shared.current().filter(|p| *p.ready.borrow() && !*p.exited.borrow() && !p.refused.load(Ordering::Acquire))
    }

    /// A failed host request as the caller's error: the CLI's error reply publishes
    /// `controlRequestRefused` (`cliError`); a subtype it does not offer published its own.
    pub(super) fn refusal(&self, subtype: ControlSubtype, e: ControlError) -> CoreError {
        match e {
            ControlError::Refused(e) => {
                let message = stream::clean_text(stream::truncate(&e.message, 500).0);
                self.shared.publish(vec![app_event(
                    &self.id,
                    EventKind::Other("controlRequestRefused".into()),
                    json!({ "subtype": subtype.wire(), "direction": "toCli", "reason": "cliError", "message": message }),
                )]);
                policy("controlRequestRefused", message)
            }
            e @ ControlError::NotOffered(_) => policy("controlRequestRefused", e),
            e => policy("controlFailed", e),
        }
    }

    /// The reads of a Usage view the user opened and that is on screen:
    /// the context breakdown (`get_context_usage {detail:"summary"}`, published as
    /// `contextUsageReported`) and the effort the CLI applies (`get_settings`, `applied`
    /// only, published as `settingsReported`). Each kind goes out with the view's grant
    /// (`ReadGrant::from(&ViewOpen)`, its [`ControlSubtype::min_interval`] floor) and only
    /// when the process's [`ViewLedger`] allows it: once on open and once after each
    /// finished turn, however often the view calls. Nothing goes out while no process is
    /// ready. `again`: the user's Try again after a read Claude Code did not answer, which may
    /// read those kinds once more this turn. Returns the kinds written now (one refused before a
    /// write is not) and those that were not answered.
    pub async fn view_reads(&self, by: &ViewOpen, again: bool) -> ViewReads {
        let Some(proc) = self.ready_proc() else { return ViewReads::default() };
        let due: Vec<ControlSubtype> = {
            let mut ledger = lock(&proc.view_reads);
            if again {
                ledger.again();
            }
            VIEW_READS.iter().copied().filter(|s| ledger.take(*s)).collect()
        };
        if due.is_empty() {
            return ViewReads::default();
        }
        tracing::debug!(session = %self.id, view = by.view(), ?due, "view reads");
        let timeout = self.shared.options.chat_control_timeout;
        let client = self.shared.client(&proc);
        let read = |request: ReadRequest| {
            let wanted = due.contains(&request.subtype());
            let client = &client;
            async move {
                match wanted {
                    true => Some(client.read(ReadGrant::from(by), request, timeout).await),
                    false => None,
                }
            }
        };
        let (context, settings) = tokio::join!(read(ReadRequest::GetContextUsage), read(ReadRequest::GetSettings));
        let mut out = Vec::new();
        let mut reads = ViewReads::default();
        for (subtype, result) in [(ControlSubtype::GetContextUsage, context), (ControlSubtype::GetSettings, settings)] {
            let answered = match result {
                None => continue,
                Some(Ok(v)) => {
                    reads.asked.push(subtype);
                    out.push(if subtype == ControlSubtype::GetContextUsage {
                        app_event(&self.id, EventKind::ContextUsageReported, stream::usage::context_usage(&v))
                    } else {
                        let e = effective_settings(&v);
                        app_event(&self.id, EventKind::Other("settingsReported".into()), e.payload())
                    });
                    true
                }
                // Refused by the floor before a write: this turn's read may go out later.
                Some(Err(ControlError::TooSoon)) => {
                    lock(&proc.view_reads).release(subtype);
                    continue;
                }
                // Refused before a write; `controlRequestRefused` is out. This CLI never answers it.
                Some(Err(e @ ControlError::NotOffered(_))) => {
                    reads.failed.push((subtype, self.refusal(subtype, e)));
                    false
                }
                Some(Err(e)) => {
                    reads.asked.push(subtype);
                    let e = self.refusal(subtype, e);
                    tracing::debug!(session = %self.id, error = %e, subtype = subtype.wire(), "view read failed");
                    reads.failed.push((subtype, e));
                    false
                }
            };
            lock(&proc.view_reads).answered(subtype, answered);
        }
        self.shared.publish(out);
        reads
    }

    /// The account's plan usage (`get_usage`): on the user's click, or for an account view the
    /// user opened and sees, then at most once a minute ([`ControlSubtype::min_interval`]; sooner
    /// it is `tooSoon` and nothing is written). The CLI calls the plan-usage endpoint for it
    /// (Monolith itself calls nothing). The reply's windows are published as `planUsageReported`
    /// ([`stream::usage::plan_usage`]) and returned; everything else in it is dropped unread.
    pub async fn plan_usage(&self, by: ReadGrant) -> Result<Value, CoreError> {
        let proc = self.ready_proc().ok_or_else(|| policy("notRunning", "no process runs"))?;
        let timeout = self.shared.options.chat_control_timeout;
        let reply = match self.shared.client(&proc).read(by, ReadRequest::GetUsage, timeout).await {
            Ok(reply) => reply,
            Err(ControlError::TooSoon) => return Err(policy("tooSoon", "the plan usage was asked for just now")),
            Err(e) => return Err(self.refusal(ControlSubtype::GetUsage, e)),
        };
        let usage = stream::usage::plan_usage(&reply);
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("planUsageReported".into()), usage.clone())]);
        Ok(usage)
    }

    /// The control-protocol interrupt, only while a turn runs, once per turn.
    pub(super) async fn interrupt_turn(&self) -> monolith_core::Result<()> {
        let by = UserAction::clicked("session_interrupt");
        let proc = self.shared.current().ok_or_else(|| policy("notRunning", "no process runs"))?;
        {
            let mut st = lock(&self.shared.state);
            if !st.turn_running {
                return Err(policy("noTurnRunning", "nothing to interrupt"));
            }
            if st.interrupt_sent {
                return Err(policy("interruptSent", "Interrupt was already sent for this turn"));
            }
            st.interrupt_sent = true;
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("interruptSent".into()), json!({}))]);
        // The turn only: a message queued behind it still runs (Stop drops those too). A CLI that
        // did not answer (or did not even read the request) is `interruptUnanswered`: it may hang,
        // and the window offers to end its process ("Stop now").
        self.shared.interrupt(&proc, &by, false, self.shared.options.chat_control_timeout).await.map(|_| ()).map_err(
            |e| match e {
                ControlError::NoResponse | ControlError::NotSent(_) => policy("interruptUnanswered", e),
                e => policy("interruptFailed", e),
            },
        )
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// a1-control:35, a2-haiku45-modes:4: the CLI's code decides, not its
    /// text; a refusal without one keeps its text.
    #[test]
    fn a_refused_mode_is_mapped_by_the_clis_code() {
        let reply = |file: &str, line: usize| {
            let r: Value = serde_json::from_str(file.lines().nth(line - 1).unwrap()).unwrap();
            let mut m = stream::StreamMapper::new(SessionId::new("s1"));
            match m.map(&r["line"], Timestamp(1)).control {
                Some(stream::ControlIn::Response { result: Err(e), .. }) => ControlError::Refused(e),
                other => panic!("{other:?}"),
            }
        };
        let code = |e: &ControlError| crate::adapter::error_code(&mode_refusal(e)).unwrap_or_default().to_string();
        let auto = reply(&crate::test_fixtures::recording("a2-haiku45-modes"), 4);
        assert_eq!(code(&auto), "autoNotForModel");
        let bypass = reply(&crate::test_fixtures::recording("a1-control"), 35);
        assert_eq!(code(&bypass), "bypassNotLaunched");
        assert!(!mode_refusal(&bypass).to_string().contains("--dangerously"), "not the CLI's text");
        // The same text without a code, and a code Monolith does not know.
        let text = "Cannot set permission mode to auto: auto mode unavailable for this model";
        for code_sent in [None, Some("something_new".to_string())] {
            let e = ControlError::Refused(stream::Refusal { message: text.into(), code: code_sent });
            assert_eq!(code(&e), "modeRefused");
            assert!(mode_refusal(&e).to_string().contains(text));
        }
    }

    #[test]
    fn every_control_subtype_has_a_class() {
        use ControlClass::{Launch, ReadOnly, UserAction as User};
        let table: &[(ControlSubtype, &str, ControlClass)] = &[
            (ControlSubtype::Initialize, "initialize", Launch),
            (ControlSubtype::Interrupt, "interrupt", User),
            (ControlSubtype::SetPermissionMode, "set_permission_mode", User),
            (ControlSubtype::SetModel, "set_model", User),
            (ControlSubtype::SetMaxThinkingTokens, "set_max_thinking_tokens", User),
            (ControlSubtype::ApplyFlagSettings, "apply_flag_settings", User),
            (ControlSubtype::GetSettings, "get_settings", ReadOnly),
            (ControlSubtype::McpStatus, "mcp_status", ReadOnly),
            (ControlSubtype::McpToggle, "mcp_toggle", User),
            (ControlSubtype::McpReconnect, "mcp_reconnect", User),
            (ControlSubtype::McpReadResource, "mcp_read_resource", ReadOnly),
            (ControlSubtype::GetContextUsage, "get_context_usage", ReadOnly),
            (ControlSubtype::GetUsage, "get_usage", ReadOnly),
            (ControlSubtype::ReloadPlugins, "reload_plugins", User),
            (ControlSubtype::ReloadSkills, "reload_skills", User),
            (ControlSubtype::ReloadOutputStyles, "reload_output_styles", User),
            (ControlSubtype::RenameSession, "rename_session", User),
            (ControlSubtype::GenerateSessionTitle, "generate_session_title", User),
            (ControlSubtype::StopTask, "stop_task", User),
            (ControlSubtype::BackgroundTasks, "background_tasks", User),
            (ControlSubtype::GetTaskOutput, "get_task_output", ReadOnly),
            (ControlSubtype::CancelAsyncMessage, "cancel_async_message", User),
            (ControlSubtype::RewindFiles, "rewind_files", User),
        ];
        assert_eq!(table.iter().map(|r| r.0).collect::<Vec<_>>(), ControlSubtype::ALL, "one row per subtype");
        for (subtype, wire, class) in table {
            assert_eq!(subtype.wire(), *wire);
            assert_eq!(subtype.class(), *class, "{wire}");
        }
        let mut names: Vec<&str> = ControlSubtype::ALL.iter().map(|s| s.wire()).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), ControlSubtype::ALL.len(), "wire names are unique");
        // Only `initialize` is a launch request.
        assert_eq!(ControlSubtype::ALL.iter().filter(|s| s.class() == Launch).count(), 1);
    }

    #[test]
    fn typed_requests_carry_their_class_and_internal_subtypes_cannot_be_built() {
        let user = [
            UserRequest::Interrupt { cancel_queued: false },
            UserRequest::Interrupt { cancel_queued: true },
            UserRequest::SetModel { model: Some("opus".into()) },
            UserRequest::SetModel { model: None },
            UserRequest::SetPermissionMode { mode: "plan".into() },
            UserRequest::ApplyFlagSettings(FlagSettings::effort(None, false)),
            UserRequest::RenameSession { title: "Release notes".into() },
            UserRequest::GenerateSessionTitle { description: "fix the build".into() },
            UserRequest::StopTask { task_id: "a1".into() },
            UserRequest::BackgroundTasks { tool_use_id: None },
            UserRequest::BackgroundTasks { tool_use_id: Some("toolu_1".into()) },
            UserRequest::CancelAsyncMessage { message_uuid: "u1".into() },
            UserRequest::McpEnable { server: "docs".into() },
            UserRequest::McpReconnect { server: "docs".into() },
            UserRequest::ApplyFlagSettings(FlagSettings::skills(serde_json::Map::new())),
            UserRequest::ReloadPlugins { refuse_if_busy: true },
        ];
        for r in &user {
            assert_eq!(r.subtype().class(), ControlClass::UserAction, "{r:?}");
            assert_eq!(r.body()["subtype"], r.subtype().wire());
        }
        let read = [
            ReadRequest::GetSettings,
            ReadRequest::GetContextUsage,
            ReadRequest::GetUsage,
            ReadRequest::McpReadResource { server: "s".into(), uri: "ui://s/w".into() },
            ReadRequest::GetTaskOutput { task_id: "bash_1".into() },
            ReadRequest::McpStatus,
        ];
        for r in &read {
            assert_eq!(r.subtype().class(), ControlClass::ReadOnly, "{r:?}");
            assert_eq!(r.body()["subtype"], r.subtype().wire());
        }
        assert_eq!(initialize_body()["subtype"], ControlSubtype::Initialize.wire());
        // In the SDK bundle, not in its public typings (hard constraints 2 and 10).
        let internal = [
            "claude_authenticate",
            "claude_oauth_callback",
            "claude_oauth_wait_for_completion",
            "set_cwd",
            "remote_control",
            "submit_feedback",
            "submit_survey_feedback",
            "message_rated",
            "ultrareview_launch",
            "side_question",
            "export_conversation",
            "get_plan",
            "get_status",
            "get_skills_dialog",
            "get_memory_dialog",
            "get_sandbox_dialog",
            "get_chrome_browsers",
            "select_chrome_browser",
            "set_chrome_browser_hints",
            "get_chrome_dialog",
            "mcp_authenticate",
            "mcp_oauth_callback_url",
            "mcp_clear_auth",
            "set_mcp_permission_mode_override",
            "channel_enable",
            "claim_session",
            "set_prompt_suggestions_paused",
        ];
        for name in internal {
            assert!(ControlSubtype::ALL.iter().all(|s| s.wire() != name), "{name} must not be representable");
        }
    }

    #[test]
    fn todays_requests_need_nothing_and_gated_ones_name_their_capability() {
        let today = [
            ControlSubtype::Initialize,
            ControlSubtype::Interrupt,
            ControlSubtype::SetModel,
            ControlSubtype::SetPermissionMode,
            ControlSubtype::ApplyFlagSettings,
            ControlSubtype::GetSettings,
            ControlSubtype::GetContextUsage,
            ControlSubtype::GetUsage,
        ];
        for s in today {
            assert_eq!(s.requirement(), Requirement { capability: None, min_version: None }, "{s:?}");
        }
        assert_eq!(ControlSubtype::McpReadResource.requirement().capability, Some("mcp_read_resource_v1"));
        // Their own rows, offered by every CLI the gate admits (2.1.330's typings; the title
        // by its host-request switch).
        for s in
            [ControlSubtype::RenameSession, ControlSubtype::CancelAsyncMessage, ControlSubtype::GenerateSessionTitle]
        {
            assert_eq!(s.class(), ControlClass::UserAction, "{s:?}");
            assert_eq!(s.requirement(), Requirement { capability: None, min_version: None }, "{s:?}");
        }
        assert_eq!(
            ControlError::NotOffered("mcp_read_resource_v1".into()).to_string(),
            "this Claude Code does not offer it (mcp_read_resource_v1)"
        );
    }

    #[test]
    fn apply_flag_settings_takes_only_the_allowed_keys() {
        let one = |k: &str| {
            let mut m = serde_json::Map::new();
            m.insert(k.to_string(), json!(true));
            FlagSettings::new(m)
        };
        for k in FLAG_SETTINGS_KEYS {
            assert!(one(k).is_ok(), "{k}");
        }
        for k in [
            "permissions",
            "env",
            "hooks",
            "apiKeyHelper",
            "model",
            "outputStyle",
            "enabledPlugins",
            "enableAllProjectMcpServers",
        ] {
            let e = one(k).unwrap_err();
            assert!(e.contains(k), "{e}");
        }
        let mut mixed = serde_json::Map::new();
        mixed.insert("effortLevel".into(), json!("high"));
        mixed.insert("permissions".into(), json!({ "allow": ["Bash"] }));
        assert!(FlagSettings::new(mixed).is_err(), "one bad key refuses the whole request");
        assert_eq!(FLAG_SETTINGS_KEYS, ["effortLevel", "ultracode", "fastMode", "skillOverrides", "agent"]);
    }

    /// Every control request sent before the ControlClient keeps its bytes on the wire.
    #[test]
    fn todays_control_requests_keep_their_wire_bytes() {
        let wire = |id: &str, body: Value| String::from_utf8(stream::line(&stream::control_request(id, body))).unwrap();
        // (new builder, the request object the code built before, the bytes on the wire)
        let cases: Vec<(Value, Value, &str)> = vec![
            (
                UserRequest::Interrupt { cancel_queued: false }.body(),
                json!({ "subtype": "interrupt" }),
                "{\"request\":{\"subtype\":\"interrupt\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n",
            ),
            (
                UserRequest::SetModel { model: Some("claude-opus-5-5".into()) }.body(),
                json!({ "subtype": "set_model", "model": "claude-opus-5-5" }),
                "{\"request\":{\"model\":\"claude-opus-5-5\",\"subtype\":\"set_model\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n",
            ),
            (
                UserRequest::SetPermissionMode { mode: "acceptEdits".into() }.body(),
                json!({ "subtype": "set_permission_mode", "mode": "acceptEdits" }),
                "{\"request\":{\"mode\":\"acceptEdits\",\"subtype\":\"set_permission_mode\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n",
            ),
            (
                UserRequest::ApplyFlagSettings(FlagSettings::effort(Some("max"), false)).body(),
                json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": Some("max"), "ultracode": Value::Null } }),
                "{\"request\":{\"settings\":{\"effortLevel\":\"max\",\"ultracode\":null},\"subtype\":\"apply_flag_settings\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n",
            ),
            (
                UserRequest::ApplyFlagSettings(FlagSettings::effort(None, true)).body(),
                json!({ "subtype": "apply_flag_settings", "settings": { "effortLevel": None::<String>, "ultracode": Value::Bool(true) } }),
                "{\"request\":{\"settings\":{\"effortLevel\":null,\"ultracode\":true},\"subtype\":\"apply_flag_settings\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n",
            ),
            (
                ReadRequest::GetSettings.body(),
                json!({ "subtype": "get_settings" }),
                "{\"request\":{\"subtype\":\"get_settings\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n",
            ),
        ];
        for (new, old, bytes) in cases {
            assert_eq!(wire("r1", new), bytes);
            assert_eq!(wire("r1", old), bytes);
        }
        // `initialize` is changed on purpose: subagent text is forwarded;
        // `perTaskStopAffordance` comes with its visible Stop.
        const { assert!(PER_TASK_STOP_AFFORDANCE) };
        assert_eq!(
            wire("r1", initialize_body()),
            "{\"request\":{\"forwardSubagentText\":true,\"perTaskStopAffordance\":true,\"subtype\":\"initialize\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        // The task controls (sdk.d.ts:5657, 4185-4199, 4570-4600).
        assert_eq!(
            wire("r1", UserRequest::StopTask { task_id: "a5c2".into() }.body()),
            "{\"request\":{\"subtype\":\"stop_task\",\"task_id\":\"a5c2\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", UserRequest::BackgroundTasks { tool_use_id: Some("toolu_1".into()) }.body()),
            "{\"request\":{\"subtype\":\"background_tasks\",\"tool_use_id\":\"toolu_1\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", UserRequest::CancelAsyncMessage { message_uuid: "u-1".into() }.body()),
            "{\"request\":{\"message_uuid\":\"u-1\",\"subtype\":\"cancel_async_message\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", ReadRequest::GetTaskOutput { task_id: "bash_1".into() }.body()),
            "{\"request\":{\"subtype\":\"get_task_output\",\"task_id\":\"bash_1\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        // The context breakdown in its `summary` detail, and the plan usage.
        assert_eq!(
            wire("r1", ReadRequest::GetContextUsage.body()),
            "{\"request\":{\"detail\":\"summary\",\"subtype\":\"get_context_usage\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", ReadRequest::GetUsage.body()),
            "{\"request\":{\"skip_behaviors\":true,\"subtype\":\"get_usage\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        // The MCP status, and a server on again (the Python SDK's names).
        assert_eq!(
            wire("r1", ReadRequest::McpStatus.body()),
            "{\"request\":{\"subtype\":\"mcp_status\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", UserRequest::McpEnable { server: "docs".into() }.body()),
            "{\"request\":{\"enabled\":true,\"serverName\":\"docs\",\"subtype\":\"mcp_toggle\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", UserRequest::McpReconnect { server: "plugin:issue-kit:tracker".into() }.body()),
            "{\"request\":{\"serverName\":\"plugin:issue-kit:tracker\",\"subtype\":\"mcp_reconnect\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        // "Default" while running resets the model; Stop drops the queued messages.
        assert_eq!(
            wire("r1", UserRequest::SetModel { model: None }.body()),
            "{\"request\":{\"subtype\":\"set_model\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", UserRequest::Interrupt { cancel_queued: true }.body()),
            "{\"request\":{\"cancel_queued\":true,\"subtype\":\"interrupt\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        // A rename names the host as its source.
        assert_eq!(
            wire("r1", UserRequest::RenameSession { title: "Fix the build".into() }.body()),
            "{\"request\":{\"source\":\"host\",\"subtype\":\"rename_session\",\"title\":\"Fix the build\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        // A first message's title, kept by the CLI as the conversation's own.
        assert_eq!(
            wire("r1", UserRequest::GenerateSessionTitle { description: "fix the build".into() }.body()),
            "{\"request\":{\"description\":\"fix the build\",\"persist\":true,\"subtype\":\"generate_session_title\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        // A chat's skills off (the full map), and the reload of its plugins.
        let mut skills = serde_json::Map::new();
        skills.insert("triage".into(), json!("off"));
        assert_eq!(
            wire("r1", UserRequest::ApplyFlagSettings(FlagSettings::skills(skills)).body()),
            "{\"request\":{\"settings\":{\"skillOverrides\":{\"triage\":\"off\"}},\"subtype\":\"apply_flag_settings\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", UserRequest::ReloadPlugins { refuse_if_busy: true }.body()),
            "{\"request\":{\"refuse_if_busy\":true,\"subtype\":\"reload_plugins\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
        assert_eq!(
            wire("r1", UserRequest::ReloadPlugins { refuse_if_busy: false }.body()),
            "{\"request\":{\"subtype\":\"reload_plugins\"},\"request_id\":\"r1\",\"type\":\"control_request\"}\n"
        );
    }

    /// `permissions` is never sent live (it would replace the generated deny rules): every
    /// `apply_flag_settings` the code can build carries only
    /// [`FLAG_SETTINGS_KEYS`], the choices' builders only their one key, and production code
    /// builds the request only through those builders.
    #[test]
    fn permissions_are_never_sent_live() {
        let builders = [FlagSettings::effort(Some("high"), true), FlagSettings::skills(serde_json::Map::new())];
        for f in &builders {
            assert!(f.keys().iter().all(|k| FLAG_SETTINGS_KEYS.contains(k)), "{:?}", f.keys());
            let body = UserRequest::ApplyFlagSettings(f.clone()).body();
            assert!(body["settings"].get("permissions").is_none());
            assert!(body["settings"].get("outputStyle").is_none(), "not a live key");
        }
        assert_eq!(FlagSettings::skills(serde_json::Map::new()).keys(), ["skillOverrides"]);
        assert!(!FLAG_SETTINGS_KEYS.contains(&"permissions"));
        let mut m = serde_json::Map::new();
        m.insert("permissions".into(), json!({ "deny": ["Agent(reviewer)"] }));
        assert!(FlagSettings::new(m).is_err(), "an agent choice cannot go live");
        // Production code builds the live settings only through the typed builders.
        for (path, code) in production_sources() {
            assert!(!code.contains("FlagSettings::new("), "{path}: only the typed builders");
        }
    }

    /// The thinking display has no control request (the
    /// launch flag only): `set_max_thinking_tokens` is a user-action subtype that no
    /// read-only and no typed request builds, so nothing can write it at all, let alone
    /// without a [`UserAction`]; no production code names it but its wire row here.
    #[test]
    fn set_max_thinking_tokens_cannot_be_written_without_a_user_action() {
        assert_eq!(ControlSubtype::SetMaxThinkingTokens.class(), ControlClass::UserAction);
        let reads = [
            ReadRequest::GetSettings,
            ReadRequest::GetContextUsage,
            ReadRequest::GetUsage,
            ReadRequest::McpReadResource { server: "s".into(), uri: "ui://s".into() },
            ReadRequest::GetTaskOutput { task_id: "b".into() },
            ReadRequest::McpStatus,
        ];
        assert!(reads.iter().all(|r| r.subtype() != ControlSubtype::SetMaxThinkingTokens));
        let users = [
            UserRequest::ReloadPlugins { refuse_if_busy: false },
            UserRequest::Interrupt { cancel_queued: true },
            UserRequest::SetModel { model: None },
            UserRequest::SetPermissionMode { mode: "plan".into() },
            UserRequest::ApplyFlagSettings(FlagSettings::effort(None, false)),
            UserRequest::RenameSession { title: "t".into() },
            UserRequest::GenerateSessionTitle { description: "d".into() },
            UserRequest::CancelAsyncMessage { message_uuid: "u".into() },
        ];
        assert!(users.iter().all(|r| r.subtype() != ControlSubtype::SetMaxThinkingTokens));
        // A `UserRequest` goes out only through `ControlClient::user`, which takes the proof.
        let needle = concat!("\"set_max", "_thinking_tokens\"");
        let mut named = 0;
        for (path, code) in production_sources() {
            for line in code.lines().filter(|l| l.contains(needle)) {
                assert!(path.ends_with("control.rs") && line.contains("SetMaxThinkingTokens =>"), "{path}: {line}");
                named += 1;
            }
            assert!(!code.contains(concat!("thinking", "_display\"")), "no thinking_display request field ({path})");
        }
        assert_eq!(named, 1, "only the wire name of the subtype");
    }

    /// The production code of this crate, file by file: every line but the test items,
    /// wherever they are in a file ([`crate::source_scan`]).
    fn production_sources() -> Vec<(String, String)> {
        crate::source_scan::production_sources()
    }

    /// The name of the function a line belongs to (the nearest `fn` above it).
    fn enclosing_fn(lines: &[&str], at: usize) -> String {
        for line in lines[..=at].iter().rev() {
            let t = line.trim_start();
            let t = t.strip_prefix("pub(super) ").or_else(|| t.strip_prefix("pub ")).unwrap_or(t);
            let t = t.strip_prefix("async ").unwrap_or(t);
            if let Some(rest) = t.strip_prefix("fn ") {
                return rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            }
        }
        String::new()
    }

    /// Where each guarded call may appear in production code: `UserAction::clicked` only in
    /// the chat's user entry points, the `initialize` handshake only in the spawn, the
    /// launch's read grant only after `initialize`, and control requests only here.
    #[test]
    fn user_actions_come_only_from_user_entry_points() {
        let rules: &[(&str, &[&str])] = &[
            (
                "UserAction::clicked(",
                &[
                    "set_model",
                    "set_permission_mode",
                    "set_bypass_opt_in",
                    "apply_settings",
                    "interrupt_turn",
                    "stop_process",
                    "rename",
                    "send_now",
                ],
            ),
            (".send_initialize(", &["spawn"]),
            ("ReadGrant::launch(", &["launch_reads", "launch_usage", "launch_watch"]),
            ("stream::control_request(", &["send_initialize", "send"]),
            // The view grant: only the desktop's click handlers create the proof; the adapter
            // only converts it.
            ("ReadGrant::from(*view)", &["grant"]),
            // Answers to the CLI's own requests (hard constraint 4: never on a timer): the
            // user's click, a refusal of a request that cannot be shown, and the refusal of every
            // open card once the runtime files changed or the chat faulted. No timer path.
            ("stream::control_success(", &["answer_card", "refuse_card", "on_permission", "on_elicitation"]),
            (".refuse_card(", &["deny_all"]),
            (".deny_all(", &["check_files", "fault"]),
        ];
        for (path, code) in &production_sources() {
            assert!(!code.contains(concat!("ViewOpen", "::visible(")), "only the desktop creates a ViewOpen ({path})");
        }
        let sources = production_sources();
        assert!(sources.len() > 20, "the crate's sources were found");
        for (needle, allowed) in rules {
            let mut seen = 0;
            for (path, code) in &sources {
                let lines: Vec<&str> = code.lines().collect();
                for (i, line) in lines.iter().enumerate() {
                    let t = line.trim_start();
                    if t.starts_with("//") || !line.contains(needle) {
                        continue;
                    }
                    let f = enclosing_fn(&lines, i);
                    assert!(allowed.contains(&f.as_str()), "{needle} in {f} ({path}:{})", i + 1);
                    if *needle == "stream::control_request(" {
                        assert!(
                            path.ends_with("control.rs"),
                            "control requests are written only in control.rs: {path}"
                        );
                    }
                    seen += 1;
                }
            }
            assert!(seen > 0, "{needle} is used somewhere");
        }
    }

    /// An open view reads each kind once on open and once per finished turn,
    /// whatever it asks for and however often; only `get_context_usage` and `get_settings`.
    #[test]
    fn an_open_view_reads_each_kind_once_per_turn() {
        let mut ledger = ViewLedger::default();
        assert!(ledger.take(ControlSubtype::GetContextUsage), "on open");
        assert!(ledger.take(ControlSubtype::GetSettings), "on open");
        for _ in 0..5 {
            assert!(!ledger.take(ControlSubtype::GetContextUsage), "not again before a turn ends");
            assert!(!ledger.take(ControlSubtype::GetSettings));
        }
        ledger.turn_ended();
        assert!(ledger.take(ControlSubtype::GetContextUsage), "once after the turn");
        assert!(!ledger.take(ControlSubtype::GetContextUsage));
        // Two turns with no view call in between: still one.
        ledger.turn_ended();
        ledger.turn_ended();
        assert!(ledger.take(ControlSubtype::GetSettings));
        assert!(!ledger.take(ControlSubtype::GetSettings));
        // Every other kind: never from a view (other rates come with their views).
        for s in ControlSubtype::ALL.iter().filter(|s| !VIEW_READS.contains(s)) {
            assert!(!ledger.take(*s), "{s:?}");
        }
        assert_eq!(VIEW_READS, [ControlSubtype::GetContextUsage, ControlSubtype::GetSettings]);
        assert!(VIEW_READS.iter().all(|s| s.class() == ControlClass::ReadOnly));
        // A read the floor refused before a write is not used up.
        ledger.turn_ended();
        assert!(ledger.take(ControlSubtype::GetContextUsage));
        ledger.release(ControlSubtype::GetContextUsage);
        assert!(ledger.take(ControlSubtype::GetContextUsage));
        assert!(!ledger.take(ControlSubtype::GetContextUsage));
        // Their floor applies too.
        assert!(VIEW_READS.iter().all(|s| s.min_interval().is_some()));
    }

    /// `detail: "full"` makes token-count API calls (TS:962-975): nothing can build it.
    #[test]
    fn get_context_usage_is_pinned_to_summary() {
        assert_eq!(ReadRequest::GetContextUsage.body(), json!({ "subtype": "get_context_usage", "detail": "summary" }));
        for (path, code) in production_sources() {
            assert!(!code.contains(concat!("\"detail\": \"fu", "ll\"")), "{path}");
            assert!(!code.contains(concat!("\"fu", "ll\"")), "no \"full\" literal in {path}");
        }
    }
}
