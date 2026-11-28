//! Structured print mode: `-p --input-format stream-json --output-format stream-json`, the
//! transport of Monolith chats. By default the frames follow what Claude Code
//! 2.1.330 sends (and the Agent SDK reference); the fake's earlier shapes stay behind knobs.
//!
//! - **Long-lived.** stdin is read on its own thread; one turn runs per `user` line, more
//!   lines queue; control requests are answered while a turn runs. End of input finishes
//!   the queued turns and exits 0 (an open permission request is cancelled and denied).
//! - **Per turn.** A `command_lifecycle` frame for a uuid-stamped message, then
//!   `system/init` (after every user message; `FAKE_CLAUDE_STREAM_INIT` moves it), then per
//!   model call `system/status` `requesting`, the partial `stream_event`s
//!   (`--include-partial-messages`, main conversation only) and one `assistant` message per
//!   content block (same message id, `stop_reason: null`, the `message_start` usage
//!   placeholder; the real output count comes in `message_delta.usage`), `user` tool
//!   results, subagent messages with `parent_tool_use_id`, one `rate_limit_event` per
//!   process (claude.ai sign-in), `tool_progress` heartbeats while a main-thread tool runs
//!   (every 30 s), and one `result` per turn with `usage` (`output_tokens_details`),
//!   `total_cost_usd` and `modelUsage` (process totals), `num_turns`, `terminal_reason`,
//!   `queued_turn_count`, `user_message_uuid(s)` and `permission_denials`. Thinking text is
//!   omitted (`system/thinking_tokens` show progress). With
//!   `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, `system/session_state_changed`. The
//!   transcript file appears with the first user message. With
//!   `CLAUDE_CODE_ENABLE_TODO_TOOLS` `1` or `true` (the `--settings` `env` block wins over
//!   the process env; logged as `task_tools`), init's `tools` add TaskCreate, TaskGet,
//!   TaskList and TaskUpdate.
//! - **Control protocol.** `initialize` (commands, agents, output styles, the model catalog
//!   `models` with effort levels and Auto support, an `account` with `apiProvider` and
//!   `subscriptionType`, `fast_mode_state`; the wrapper's `pending_*` arrays), `interrupt`
//!   (the receipt; `cancel_queued` drops the queued messages; a cut block arrives as an
//!   `aborted` assistant message; the turn ends with `error_during_execution`; an open
//!   permission request gets a `control_cancel_request`), `set_model`,
//!   `set_permission_mode` (`auto` only on a model with Auto: "Cannot set permission mode to
//!   auto: auto mode unavailable for this model", `error_code: "auto_mode_model"`; `bypassPermissions` only in a session
//!   started with `--allow-dangerously-skip-permissions` or in bypass, and never under
//!   `FAKE_CLAUDE_BYPASS_DISABLED`), `apply_flag_settings` (`effortLevel`,
//!   `ultracode`; the keys sent are logged), `get_settings` (`applied.effort` /
//!   `applied.ultracode`, plus `env` values a host must not keep; `FAKE_CLAUDE_EFFORT_CAP`
//!   caps the applied effort), `get_context_usage` (the breakdown, `detail` logged;
//!   `FAKE_CLAUDE_CONTEXT_USAGE=refuse` answers with an error), `get_usage` (the plan's
//!   windows, logged), the task controls `stop_task`, `background_tasks`,
//!   `get_task_output` and `cancel_async_message` (`control.rs`,
//!   `scenarios/{background,work}.rs`), the MCP requests `mcp_status`, `mcp_toggle` and
//!   `mcp_reconnect` (`mcp.rs`: the server presets of `FAKE_CLAUDE_MCP`, the launch
//!   folder's `.mcp.json`, pending servers that settle, the `mcp login` marker),
//!   `reload_plugins`, `reload_skills` and `reload_output_styles` (`extensions.rs`); any other
//!   subtype gets an error response. MCP elicitations go to the Elicitation hook first, then,
//!   with the stdio host, as `elicitation` control requests (`scenarios/elicit.rs`).
//! - **Extensions in init.** `mcp_servers` (`{name, status, source}` from the current MCP
//!   state), `skills` (with the launch folder's `.claude/skills/<name>/SKILL.md` names),
//!   `terminal_slash_commands`; `FAKE_CLAUDE_EXTENSIONS=rich` adds skills, plugins, a
//!   `plugin_errors` entry, agents, commands and an output style to init and `initialize`.
//! - **Extension choices** (`extensions.rs`). The `--settings` keys
//!   `enabledPlugins` (an install that is off takes its skills, agents, commands, output
//!   styles and `plugin:<name>:...` MCP servers with it; `lint-kit@market: true` loads
//!   lint-kit; `true` for an id not installed logs `plugin_fetch`), `skillOverrides`
//!   (`off` drops a skill), `outputStyle`, `deniedMcpServers`, `disabledMcpjsonServers`,
//!   `disableClaudeAiConnectors` and `permissions.deny` `Agent(<name>)` shape every list
//!   (logged once as `extension_settings`). `apply_flag_settings` takes the full
//!   `enabledPlugins` map (applied at the next `reload_plugins`, which may hold a changed
//!   set: `FAKE_CLAUDE_RELOAD_HOLD`) and the full `skillOverrides` map (the next init).
//! - **Auto mode** approves the calls that would ask (the classifier), logged as
//!   `auto_approved`.
//! - **Permission host.** With `--permission-prompt-tool stdio`, a call that needs
//!   approval, AskUserQuestion and ExitPlanMode send `can_use_tool` control requests (with
//!   the CLI's display copy, the reason and its type, and `matched_ask_rule` when an ask
//!   rule of `--settings` matched) and wait for the `control_response` (`allow` with
//!   `updatedInput` / `updatedPermissions`, or `deny`). Without it, AskUserQuestion and
//!   ExitPlanMode are unavailable and a call that needs approval goes to a
//!   PermissionRequest hook or is denied, as in `-p`. A deny with `interrupt: true`
//!   ("Deny and stop") gives the tool its denial and ends the turn like an interrupt
//!   (`error_during_execution`, `aborted_tools`).
//!
//! What a turn does follows words in the prompt (case-insensitive; combinable):
//! `think` (a thinking block with `system/thinking_tokens` frames), `ponder` (a long
//! thinking block), `slow` (a long streamed reply, interruptible), `lengthy` (a reply
//! that streams for about 12 s), `read`
//! (Read, no approval), `tool` (Bash, no approval), `perm` (Bash that needs approval),
//! `agent` (an Explore subagent that reads a file), `background` (an Explore subagent
//! launched in the background: `async_launched`, later `task_notification` and a
//! task-notification turn), `agents` (two background agents that work step by step, one with
//! two of its own, `scenarios/agents.rs`), `workflow` (a Workflow call that always asks; allowed, it
//! runs in the background like `background` and ends with its task), `todo` (TaskCreate and
//! TaskUpdate with the task tools on, TodoWrite with `FAKE_CLAUDE_LEGACY=tools`, else a
//! note), `ask` (AskUserQuestion), `plan` (ExitPlanMode), `elicit`
//! (an MCP elicitation: the Elicitation hook, else an `elicitation` control request;
//! with `link`, URL mode and its `elicitation_complete`), `big` (a 100 KB tool result),
//! `hidden` (a tool input with a bidi control), `interact` (the `perm` call with
//! `requires_user_interaction`), `outside` (a Read beside the project folder that suggests
//! adding that folder), `bgshell` (a background Bash task in the
//! live set, with its output file), `watcher` (an ambient task in the live set), `wakeup`
//! (a ScheduleWakeup call that fires while idle; `soon`, `stale`), `cron` (a CronCreate
//! call; with `oneshot` it fires once, like a wakeup), `nested` (a child of the `background` agent), `peer` (an injected turn), `notify` (a `system/notification`), `refusal` (a refused answer, retracted by
//! `system/model_refusal_fallback`), `declined` (`system/model_refusal_no_fallback`),
//! `diskfull` (`system/session_writes_lost`), `hookrun`, `hookflood`, `hookfails` and
//! `hookidle` (hook runs as the stream reports them, with `--include-hook-events`; the last
//! while the chat is idle), `skill` (a Skill call), `mcpcall` (a call
//! of the plugin MCP server's `search` tool; an unknown-tool error unless that server is
//! connected), `autodeny` and
//! `ruledeny` (`system/permission_denied` from auto mode's classifier or a deny rule, then
//! the failed result), `classifier` (auto mode's classifier-charges warning), `apierror`
//! (an API error result), `limit-hit`, `limit-hit-weekly`, `auth-error` and `overloaded` (turns
//! the API refuses, with the CLI's own sentence; after the other scenarios), `bye` (exit 0 after the result), `deaf` (from this message on nothing
//! reads stdin, until the process ends), `crash` (exit 3 in the middle
//! of the turn), `vanish` (asks for a Bash approval, then exits at once), `limits`
//! (`rate_limit_event`s for the five-hour and weekly windows, the weekly one at 91%). A
//! message that is exactly `/clear` resets the conversation (`conversation_reset`, a new
//! id; `FAKE_CLAUDE_CLEAR_ID`); exactly `/context` or `/usage` answers with the report as
//! text and its structured copy (`context_usage`, `usage_report`) and makes no model call.
//! `/compact [focus]`, `/recap` and `/goal [condition | clear]` are answered as the
//! built-in commands (`scenarios/commands.rs`).
//!
//! Knobs (all in `--help`): `FAKE_CLAUDE_STREAM_DELAY_MS` (pause between streamed pieces,
//! default 2; `slow` turns use at least 40, `ponder` at least 80),
//! `FAKE_CLAUDE_API_KEY_SOURCE` (overrides `apiKeySource`), `FAKE_CLAUDE_STREAM_INIT`,
//! `FAKE_CLAUDE_THINKING_DISPLAY`, `FAKE_CLAUDE_CAPABILITIES`, `FAKE_CLAUDE_PLAN`,
//! `FAKE_CLAUDE_HEARTBEAT_MS`, `FAKE_CLAUDE_RELOAD_HOLD` and `FAKE_CLAUDE_LEGACY` (the
//! earlier fake shapes, item by item). Every stdin line is logged by type and subtype
//! only (`stdin`), every permission answer by its shape (`permission_answer`, with the
//! `updatedPermissions` types, destinations and added directories, and `interrupt`), and
//! every interrupt (`interrupt`, with `cancel_queued`). The `start` line lists the argv,
//! `--add-dir` folders included.
//!
//! Modules: this file holds the chat state, the stdin thread and the event loop;
//! `init` the `system/init` frame and the `initialize` response; `turn` one user
//! message turn (model calls, tool results, the `result` frame); `control` the host's
//! control requests and the `can_use_tool` requests the fake sends; `mcp` the MCP
//! servers and their control requests; `extensions` the per-chat extension choices and
//! the reload requests; `scenarios` one file per prompt-triggered scenario.

mod control;
mod extensions;
mod init;
pub(crate) mod mcp;
mod rules;
mod scenarios;
mod turn;

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::{BufRead, Write};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::cli::Parsed;
use crate::knobs::{Knob, knob};
use crate::log::log;
use crate::session::Session;

/// The structured mode's knobs (`crate::knobs`); a scenario lists its own in its file.
#[rustfmt::skip]
const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_STREAM_DELAY_MS", "<ms>", "2", "structured mode: pause between streamed pieces (`slow` at least 40, `ponder` 80)"),
    knob("FAKE_CLAUDE_STREAM_INIT", "per-message|start|first-message", "per-message", "structured mode: system/init after every user message (2.1.330), once at start, or once before the first turn"),
    knob("FAKE_CLAUDE_API_KEY_SOURCE", "<source>", "from FAKE_CLAUDE_AUTH", "structured mode: apiKeySource in system/init (and in initialize with FAKE_CLAUDE_LEGACY=initialize)"),
    knob("FAKE_CLAUDE_LEGACY", "<item,...>", "none", "structured mode: earlier fake shapes to keep: initialize, permission, interrupt, result, assistant, rate-limit, requesting, transcript, tools"),
    knob("FAKE_CLAUDE_CONTROL_DELAY_MS", "<ms>", "0", "structured mode: wait this long before answering set_model, set_permission_mode and apply_flag_settings (a control request stays pending)"),
    knob("FAKE_CLAUDE_CLEAR_ID", "same|other", "other", "structured mode: after `/clear`, later messages carry an id other than conversation_reset's new_conversation_id (other, as 2.1.331) or that one (same)"),
    knob("FAKE_CLAUDE_RENAME", "ok|error", "ok", "structured mode: rename_session is answered {} and a custom-title transcript entry (ok), or with an error response (error)"),
    knob("FAKE_CLAUDE_TITLE", "ok|none|error", "ok", "structured mode: generate_session_title answers {title} with the first five words of the description (ok), {title: null} (none), or an error response (error)"),
    knob("FAKE_CLAUDE_RESUME_EMPTY_RESULT", "1", "off", "structured mode: a resumed process reports a background task that did not finish, and an empty result before its first turn (2.1.331 after background work)"),
    knob("FAKE_CLAUDE_CANCEL_ASYNC", "receipt|missed|error", "receipt", "structured mode: cancel_async_message withdraws a queued message ({cancelled: true}, else false), answers false always (missed), or errors (error)"),
    knob("FAKE_CLAUDE_SEND_NOW", "interrupt|fold", "interrupt", "structured mode: a `priority: \"now\"` message during a turn interrupts it and runs next (interrupt), or the running turn reads it (fold: its `started` at once, the turn's result answers it too)"),
];

/// Every knob of the structured mode, for the registry.
pub(crate) fn knobs() -> impl Iterator<Item = &'static Knob> {
    KNOBS
        .iter()
        .chain(init::KNOBS)
        .chain(turn::KNOBS)
        .chain(mcp::KNOBS)
        .chain(extensions::KNOBS)
        .chain(rules::KNOBS)
        .chain(scenarios::knobs())
}

/// When `system/init` is sent (`FAKE_CLAUDE_STREAM_INIT`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum InitMode {
    /// After every user message, at the start of its turn (2.1.330: DTS:6617, REAL).
    PerMessage,
    /// Once, at start (the fake before 2.1.330's shapes).
    Start,
    /// Once, before the first turn.
    FirstMessage,
}

impl InitMode {
    fn parse(v: Option<&str>) -> InitMode {
        match v.map(str::trim) {
            Some("start") => InitMode::Start,
            Some("first-message") => InitMode::FirstMessage,
            Some("" | "per-message") | None => InitMode::PerMessage,
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_STREAM_INIT", "value": other }));
                InitMode::PerMessage
            }
        }
    }
}

/// `FAKE_CLAUDE_LEGACY`: shapes kept as the fake sent them before it followed 2.1.330's
/// defaults (README "Legacy shapes"). Init timing, thinking display and capabilities have
/// knobs of their own (`FAKE_CLAUDE_STREAM_INIT`, `FAKE_CLAUDE_THINKING_DISPLAY`,
/// `FAKE_CLAUDE_CAPABILITIES`; `command_lifecycle` follows `msg_lifecycle_v1`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Legacy {
    /// `initialize`: `agents: []`, one output style, no `pending_*` wrapper arrays, an
    /// `account.apiKeySource` and the plan's word; no `commands_changed` after it.
    initialize: bool,
    /// `can_use_tool` with `decision_reason` only, and the earlier suggestions (a plan's
    /// `setMode`, a workflow's and a Bash call's session rule).
    permission: bool,
    /// `interrupt`: `{still_queued: []}` whatever is queued, `cancel_queued` ignored, no
    /// `aborted` partial.
    interrupt: bool,
    /// `result` without `terminal_reason`, `queued_turn_count`, `user_message_uuid(s)` (nor
    /// those echoes on the first reply frames) and with a short per-turn `modelUsage`.
    result: bool,
    /// `assistant` messages with the call's final `stop_reason` and output count, after
    /// their `content_block_stop`; `message_delta.usage` with `output_tokens` only.
    assistant: bool,
    /// No `rate_limit_event`.
    rate_limit: bool,
    /// No `system/status` `requesting`.
    requesting: bool,
    /// The transcript file is created at start.
    transcript: bool,
    /// The earlier tool list (with `TodoWrite`, without the 2.1.330 tools) and the `todo`
    /// scenario's TodoWrite call.
    tools: bool,
}

impl Legacy {
    /// Every item (the knob's meaning in `KNOBS` lists them too).
    #[cfg(test)]
    const ITEMS: &[&str] = &[
        "initialize",
        "permission",
        "interrupt",
        "result",
        "assistant",
        "rate-limit",
        "requesting",
        "transcript",
        "tools",
    ];

    /// The comma-separated items (trimmed, empty ones dropped) and the unknown ones.
    fn parse(v: Option<&str>) -> (Legacy, Vec<String>) {
        let mut l = Legacy::default();
        let mut unknown = Vec::new();
        for item in v.unwrap_or("").split(',').map(str::trim).filter(|i| !i.is_empty()) {
            match item {
                "initialize" => l.initialize = true,
                "permission" => l.permission = true,
                "interrupt" => l.interrupt = true,
                "result" => l.result = true,
                "assistant" => l.assistant = true,
                "rate-limit" => l.rate_limit = true,
                "requesting" => l.requesting = true,
                "transcript" => l.transcript = true,
                "tools" => l.tools = true,
                other => unknown.push(other.to_string()),
            }
        }
        (l, unknown)
    }
}

enum Input {
    Line(Value),
    Eof,
}

/// Why a turn stopped early.
enum Stop {
    Interrupted,
    /// The input ended while an elicitation waited.
    Eof,
}

/// A main-thread tool call that is running (its `tool_progress` heartbeats).
struct Running {
    tool_use_id: String,
    tool_name: String,
    started: Instant,
    /// When the next heartbeat is due, from `started`.
    next: Duration,
}

struct Chat {
    s: Session,
    rx: Receiver<Input>,
    queue: VecDeque<Value>,
    responses: HashMap<String, Value>,
    eof: bool,
    interrupted: bool,
    in_turn: bool,
    stdio_host: bool,
    partial: bool,
    replay: bool,
    forward_text: bool,
    /// `--include-hook-events`.
    hook_events: bool,
    init_sent: bool,
    init_mode: InitMode,
    legacy: Legacy,
    /// The `capabilities` of `system/init`; the behaviours they name follow them.
    capabilities: Vec<String>,
    /// `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`.
    session_state: bool,
    /// The state reported last (a repeat is not sent).
    last_state: String,
    /// `FAKE_CLAUDE_HEARTBEAT_MS` (`None`: no heartbeats).
    heartbeat: Option<Duration>,
    delay: Duration,
    cost_total: f64,
    /// Per-model totals of the process (`result.modelUsage`).
    model_usage: BTreeMap<String, turn::ModelTotals>,
    api_key_source: String,
    /// The flag layer's `effortLevel` (`apply_flag_settings`); `None`: never set.
    flag_effort: Option<Option<String>>,
    /// Ultracode on (`--effort ultracode`, `"ultracode": true` in `--settings`, or
    /// `apply_flag_settings`).
    ultracode: bool,
    /// Thinking text is omitted (the default; `FAKE_CLAUDE_THINKING_DISPLAY=summarized`
    /// sends it).
    thinking_omitted: bool,
    /// Claude's task tools (TaskCreate, TaskGet, TaskList, TaskUpdate) are offered:
    /// `CLAUDE_CODE_ENABLE_TODO_TOOLS` is `1` or `true` in the `--settings` env, else in the
    /// process env (`init::task_tools`).
    task_tools: bool,
    /// Task ids TaskCreate handed out so far (the next is this plus one).
    tasks_created: u64,
    /// The `uuid` of the user message the running turn answers.
    answering: Option<String>,
    /// Its `origin.kind` (the result repeats it); `None` for a turn the CLI started.
    answering_origin: Option<String>,
    /// Send now messages the running turn read (`FAKE_CLAUDE_SEND_NOW=fold`): its result
    /// answers them too.
    folded: Vec<String>,
    /// `FAKE_CLAUDE_SEND_NOW=fold`: a Send now during a turn is read in it, not an interrupt.
    send_now_fold: bool,
    /// The turn's first non-ping stream event and first assistant message still have to
    /// echo `user_message_uuid(s)`.
    echo_stream: bool,
    echo_assistant: bool,
    rate_limit_sent: bool,
    /// The message id of the call that streams now (`api_message_id`).
    stream_message: String,
    /// The last main-thread model call's input, cache read and output tokens (what
    /// `get_context_usage {detail:"summary"}` answers from).
    last_context: u64,
    /// What a model call reads from the cache: the fixed prompt and the conversation so far
    /// (`turn::CACHE_START`, then each turn's tokens; `/clear` starts over).
    conversation: u64,
    /// The `can_use_tool` request waiting for its answer (`pending_permission_requests`).
    open_request: Option<Value>,
    running: Option<Running>,
    /// Background agents still running (`background`); they end while the chat is idle.
    background: Vec<scenarios::Background>,
    /// The other live background tasks (`work.rs`: shells, ambient watchers), until the
    /// process ends or a `stop_task`; `background_tasks_changed` carries them with the agents.
    live_tasks: Vec<Value>,
    /// Pending wakeups (`wakeup`): they fire while the chat is idle (`work.rs`).
    wakeups: Vec<scenarios::Wakeup>,
    /// Hooks that run while the chat is idle (`hookidle`).
    idle_hooks: Option<scenarios::IdleHooks>,
    /// `FAKE_CLAUDE_RESUME_EMPTY_RESULT`: the first turn still owes the empty result.
    empty_result: bool,
    /// `initialize` declared `perTaskStopAffordance: true`: an interrupt spares background
    /// agents. Without it the interrupt ends them ("fails closed", sdk.d.ts:4982-4984).
    per_task_stop: bool,
    /// `initialize` asked for `agentProgressSummaries`: a background agent's `task_progress`
    /// carries a model-written `summary` (2.1.331 reads it from every `initialize`).
    progress_summaries: bool,
    /// `FAKE_CLAUDE_CLEAR_ID=other`: after `/clear` the next messages carry an id other
    /// than `new_conversation_id` (PY:1843-1859 says it is not theirs).
    clear_id_other: bool,
    /// The MCP servers (`mcp.rs`): init's `mcp_servers`, `mcp_status`, `mcp_toggle`,
    /// `mcp_reconnect`, the `mcpcall` scenario.
    mcp: mcp::Mcp,
    /// `FAKE_CLAUDE_EXTENSIONS=rich`: the richer init and `initialize` lists.
    rich: bool,
    /// The per-chat extension choices (`extensions.rs`): loaded plugins, skill states, the
    /// output style, denied agents.
    ext: extensions::Extensions,
    /// Turns run in this process so far (`reload_plugins`' hold).
    turns_run: u64,
    /// The session's goal (`/goal <condition>`), until `/goal clear` or `/clear`.
    goal: Option<String>,
    /// The texts of this process's last user messages (`/recap`), at most 50.
    prompts: Vec<String>,
    /// `--add-dir` folders.
    add_dirs: Vec<String>,
    /// The host's rename (`rename_session`) in this process: `generate_session_title` with
    /// `persist` answers it.
    custom_title: Option<String>,
    /// The title `generate_session_title` kept in this process.
    ai_title: Option<String>,
}

fn emit(v: &Value) {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{v}");
    let _ = o.flush();
}

/// `FAKE_CLAUDE_HEARTBEAT_MS`: unset gives 2.1.330's 30 s (TS:5744); `0` none.
fn heartbeat(v: Option<&str>) -> Option<Duration> {
    let ms = v.and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(30_000);
    (ms > 0).then(|| Duration::from_millis(ms))
}

pub fn run(p: &Parsed, s: Session) -> i32 {
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Value>(&line) {
                Ok(v) => {
                    // `deaf`: from this message on nothing reads stdin (a hung event loop), so
                    // the host's writes block once the pipe is full, until the process ends.
                    let deaf = v.get("type").and_then(Value::as_str) == Some("user")
                        && turn::text_of(&v).to_lowercase().contains("deaf");
                    if tx.send(Input::Line(v)).is_err() {
                        return;
                    }
                    if deaf {
                        log("stdin_deaf", json!({}));
                        loop {
                            std::thread::sleep(Duration::from_secs(3600));
                        }
                    }
                }
                Err(e) => {
                    eprintln!("Error parsing streaming input line: {e}");
                    log("stdin_invalid", json!({}));
                }
            }
        }
        let _ = tx.send(Input::Eof);
    });
    let var = |name: &str| std::env::var(name).ok();
    let delay = var("FAKE_CLAUDE_STREAM_DELAY_MS").and_then(|v| v.parse().ok()).unwrap_or(2);
    let api_key_source = var("FAKE_CLAUDE_API_KEY_SOURCE")
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| s.auth.api_key_source().to_string());
    let ultracode =
        s.effort.as_deref() == Some("ultracode") || s.settings.get("ultracode").and_then(Value::as_bool) == Some(true);
    let (legacy, unknown) = Legacy::parse(var("FAKE_CLAUDE_LEGACY").as_deref());
    if !unknown.is_empty() {
        log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_LEGACY", "items": unknown }));
    }
    let (task_tools, task_tools_from) =
        init::task_tools(s.settings.get("env"), var("CLAUDE_CODE_ENABLE_TODO_TOOLS").as_deref());
    // The legacy tool list keeps TodoWrite and never offers the task tools.
    let task_tools = task_tools && !legacy.tools;
    log("task_tools", json!({ "on": task_tools, "source": task_tools_from, "legacy_tools": legacy.tools }));
    let rich = mcp::rich_extensions();
    let (ext, left_out) = extensions::Extensions::from_settings(&s.settings, rich);
    // The MCP clock starts with the structured mode (`FAKE_CLAUDE_MCP_CONNECT_MS`).
    let mut mcp = mcp::Mcp::from_env(&s.cwd);
    mcp.leave_out(&left_out);
    mcp.hide_plugins(&ext.unloaded());
    log("mcp_servers", json!({ "names": mcp.names() }));
    let mut c = Chat {
        mcp,
        rich,
        ext,
        turns_run: 0,
        flag_effort: None,
        ultracode,
        task_tools,
        tasks_created: 0,
        // `--thinking-display` wins over the knob, as the API's display follows the flag.
        thinking_omitted: scenarios::thinking_omitted(
            p.value("thinking-display").map(str::to_string).or_else(|| var("FAKE_CLAUDE_THINKING_DISPLAY")).as_deref(),
        ),
        background: Vec::new(),
        rx,
        queue: VecDeque::new(),
        responses: HashMap::new(),
        eof: false,
        interrupted: false,
        in_turn: false,
        stdio_host: p.value("permission-prompt-tool") == Some("stdio"),
        partial: p.flag("include-partial-messages"),
        replay: p.flag("replay-user-messages"),
        forward_text: p.flag("forward-subagent-text"),
        hook_events: p.flag("include-hook-events"),
        init_sent: false,
        init_mode: InitMode::parse(var("FAKE_CLAUDE_STREAM_INIT").as_deref()),
        legacy,
        capabilities: init::capabilities(var("FAKE_CLAUDE_CAPABILITIES").as_deref()),
        last_state: String::new(),
        session_state: matches!(
            var("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS").as_deref().map(str::trim),
            Some("1" | "true")
        ),
        heartbeat: heartbeat(var("FAKE_CLAUDE_HEARTBEAT_MS").as_deref()),
        delay: Duration::from_millis(delay),
        cost_total: 0.0,
        model_usage: BTreeMap::new(),
        api_key_source,
        answering: None,
        answering_origin: None,
        folded: Vec::new(),
        send_now_fold: match var("FAKE_CLAUDE_SEND_NOW").as_deref().map(str::trim) {
            Some("" | "interrupt") | None => false,
            Some("fold") => true,
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_SEND_NOW", "value": other }));
                false
            }
        },
        echo_stream: false,
        echo_assistant: false,
        rate_limit_sent: false,
        stream_message: String::new(),
        last_context: 0,
        conversation: turn::CACHE_START,
        open_request: None,
        running: None,
        live_tasks: Vec::new(),
        wakeups: Vec::new(),
        idle_hooks: None,
        per_task_stop: false,
        progress_summaries: false,
        empty_result: false,
        clear_id_other: match var("FAKE_CLAUDE_CLEAR_ID").as_deref().map(str::trim) {
            Some("" | "other") | None => true,
            Some("same") => false,
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_CLEAR_ID", "value": other }));
                true
            }
        },
        goal: None,
        prompts: Vec::new(),
        add_dirs: p.values("add-dir").iter().map(|d| d.to_string()).collect(),
        custom_title: None,
        ai_title: None,
        s,
    };
    if let Some(tool) = p.value("permission-prompt-tool")
        && tool != "stdio"
    {
        log("not_simulated", json!({ "flag": "--permission-prompt-tool", "value": tool }));
    }
    // 2.1.330 writes the transcript with the first user message (append creates it).
    if c.legacy.transcript {
        c.s.transcript.touch();
    }
    let extra = json!({ "source": c.s.source, "model": c.s.model });
    c.fire("SessionStart", extra);
    if c.init_mode == InitMode::Start {
        c.emit_init();
    }
    c.empty_result =
        c.s.source == "resume" && var("FAKE_CLAUDE_RESUME_EMPTY_RESULT").as_deref().map(str::trim) == Some("1");
    if c.empty_result {
        // 2.1.331 (b4-fork:2): the task the last process left, before the `initialize` reply.
        c.system(json!({ "subtype": "task_notification", "task_id": "bash_old", "tool_use_id": "toolu_old", "status": "stopped",
            "output_file": "", "summary": "Background shell command didn't finish before the previous session ended" }));
    }
    loop {
        if let Some(msg) = c.queue.pop_front() {
            let code = c.turn(&msg);
            if let Some(code) = code {
                c.s.fire("SessionEnd", json!({ "reason": "other" }));
                return code;
            }
            continue;
        }
        if c.eof {
            // Background agents end with the input (their notifications, no more turns).
            c.finish_background(true);
            break;
        }
        // Idle: wait for input, or until the next background agent reports or ends, or the
        // next wakeup fires.
        match c.next_due() {
            Some(due) if due <= Instant::now() => c.on_due(),
            Some(due) => match c.rx.recv_timeout(due.saturating_duration_since(Instant::now())) {
                Ok(input) => c.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => c.eof = true,
            },
            None => match c.rx.recv() {
                Ok(input) => c.handle(input),
                Err(_) => c.eof = true,
            },
        }
    }
    // A CLI finishing background work outlives its input: for as long as a background shell
    // runs (d2-stdin-closed), and `FAKE_CLAUDE_EOF_LINGER_MS`.
    let shells = c.live_tasks.iter().filter(|t| t["task_type"] == "local_bash").count();
    let linger = scenarios::eof_linger(shells);
    if !linger.is_zero() {
        log("eof_linger", json!({ "ms": linger.as_millis() as u64, "shells": shells }));
        std::thread::sleep(linger);
    }
    c.s.end("other");
    0
}

impl Chat {
    /// Runs `event`'s hooks; the stream reports them (`hook_frames`).
    fn fire(&mut self, event: &str, extra: Value) -> Vec<crate::hooks::Outcome> {
        self.s.fire_reported(event, extra, self.hook_events, &emit)
    }

    /// One stdin line (or the end of input), at any time.
    fn handle(&mut self, input: Input) {
        let v = match input {
            Input::Eof => {
                self.eof = true;
                return;
            }
            Input::Line(v) => v,
        };
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("").to_string();
        let subtype = v.get("request").and_then(|r| r.get("subtype")).and_then(Value::as_str).map(str::to_string);
        log("stdin", json!({ "type": kind, "subtype": subtype, "in_turn": self.in_turn }));
        match kind.as_str() {
            "user" => {
                // `priority: "now"` with the human origin (Send now): the fake interrupts
                // the running turn and reads the message next, or with FAKE_CLAUDE_SEND_NOW=fold
                // reads it in the running turn, as the real CLI may after moving work to the
                // background (TS:1809-1813).
                let now = v.get("priority").and_then(Value::as_str) == Some("now")
                    && v.get("origin").and_then(|o| o.get("kind")).and_then(Value::as_str) == Some("human");
                let message_uuid = v.get("uuid").and_then(Value::as_str).filter(|u| !u.is_empty()).map(str::to_string);
                if self.replay {
                    let uuid =
                        v.get("uuid").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| self.s.uuid());
                    emit(&json!({
                        "type": "user",
                        "message": v.get("message").cloned().unwrap_or(Value::Null),
                        "parent_tool_use_id": null,
                        "session_id": self.s.session_id,
                        "uuid": uuid,
                        "isReplay": true
                    }));
                }
                let origin = v.get("origin").and_then(|o| o.get("kind")).cloned().unwrap_or(Value::Null);
                let priority = v.get("priority").cloned().unwrap_or(Value::Null);
                log("user_message", json!({ "origin": origin, "blocks": blocks(&v), "priority": priority }));
                if now && self.in_turn && self.send_now_fold {
                    log("priority_now", json!({ "in_turn": true, "fold": true }));
                    if let Some(uuid) = message_uuid {
                        self.lifecycle(&uuid, "queued");
                        self.lifecycle(&uuid, "started");
                        self.folded.push(uuid);
                    }
                    return;
                }
                if now {
                    log("priority_now", json!({ "in_turn": self.in_turn }));
                    if self.in_turn {
                        self.interrupted = true;
                    }
                    self.queue.push_front(v);
                } else {
                    self.queue.push_back(v);
                }
                // An idle process turns `running` and reports the message `queued` before
                // its turn starts; a message sent during a turn is queued at once.
                if let Some(uuid) = message_uuid {
                    if !self.in_turn {
                        self.session_state("running");
                    }
                    self.lifecycle(&uuid, "queued");
                }
            }
            "control_request" => self.control(&v),
            "control_response" => {
                let r = v.get("response").cloned().unwrap_or(Value::Null);
                if let Some(id) = r.get("request_id").and_then(Value::as_str) {
                    self.responses.insert(id.to_string(), r);
                }
            }
            other => log("stream_input_ignored", json!({ "type": other })),
        }
    }

    /// Takes in whatever stdin has delivered (no waiting).
    fn pump(&mut self) {
        while let Ok(input) = self.rx.try_recv() {
            self.handle(input);
        }
    }

    /// A pause between streamed pieces, reading stdin meanwhile (and sending the running
    /// tool's heartbeats).
    fn pause(&mut self, d: Duration) -> Result<(), Stop> {
        let until = Instant::now() + d;
        loop {
            self.pump();
            if self.interrupted {
                return Err(Stop::Interrupted);
            }
            self.beat();
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(());
            }
            match self.rx.recv_timeout(left.min(Duration::from_millis(20))) {
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => self.eof = true,
            }
        }
    }

    /// When the idle loop has something to do on its own: a background agent's progress or
    /// end, or a wakeup.
    fn next_due(&self) -> Option<Instant> {
        [self.background_due(), self.wakeup_due(), self.idle_hook_due()].into_iter().flatten().min()
    }

    /// What is due now: background agents first (their end turns), then one wakeup.
    fn on_due(&mut self) {
        self.run_idle_hook();
        self.finish_background(false);
        if self.queue.is_empty() && self.wakeup_due().is_some_and(|d| d <= Instant::now()) {
            self.fire_wakeup();
        }
    }

    /// Whether init's `capabilities` list `cap`.
    fn offers(&self, cap: &str) -> bool {
        self.capabilities.iter().any(|c| c == cap)
    }

    /// `system/session_state_changed` (only with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`,
    /// TS:5932-5958): sent when the state changes.
    fn session_state(&mut self, state: &str) {
        if self.last_state == state {
            return;
        }
        self.last_state = state.to_string();
        if self.session_state {
            emit(
                &json!({ "type": "system", "subtype": "session_state_changed", "state": state, "uuid": self.s.uuid(), "session_id": self.s.session_id }),
            );
        }
    }

    /// `command_lifecycle` for a uuid-stamped user message, when init offers
    /// `msg_lifecycle_v1` (fixtures/claude/2.1.331/stream/b1-main.ndjson): `command_uuid`
    /// is the message's uuid, and the states are `queued` (when it arrives), `started` (its
    /// turn begins), `completed` (after its turn's result) or `cancelled` (its turn was
    /// interrupted, or Stop dropped it from the queue). The real CLI folds a `priority: next`
    /// message into a running turn, which then starts at the next model request; the fake
    /// gives it a turn of its own.
    fn lifecycle(&mut self, message_uuid: &str, state: &str) {
        if self.offers("msg_lifecycle_v1") {
            let frame = self.lifecycle_frame(message_uuid, state);
            emit(&frame);
        }
    }

    fn lifecycle_frame(&mut self, command_uuid: &str, state: &str) -> Value {
        json!({ "type": "command_lifecycle", "command_uuid": command_uuid, "state": state, "uuid": self.s.uuid(), "session_id": self.s.session_id })
    }

    /// The message's turn is over: `completed` or, for an interrupted turn, `cancelled` (and
    /// so are the Send now messages it read).
    fn end_lifecycle(&mut self, state: &str) {
        let folded = std::mem::take(&mut self.folded);
        for uuid in self.answering.clone().into_iter().chain(folded) {
            self.lifecycle(&uuid, state);
        }
    }

    /// The queued messages the user typed (`origin.kind` human), for `queued_turn_count`.
    fn queued_human(&self) -> usize {
        self.queue
            .iter()
            .filter(|m| m.get("origin").and_then(|o| o.get("kind")).and_then(Value::as_str) == Some("human"))
            .count()
    }
}

/// Block types of a user message (for the log; no content).
fn blocks(msg: &Value) -> Vec<Value> {
    match msg.get("message").and_then(|m| m.get("content")) {
        Some(Value::Array(b)) => b.iter().map(|x| x.get("type").cloned().unwrap_or(Value::Null)).collect(),
        Some(Value::String(_)) => vec![json!("string")],
        _ => vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::{InitMode, Legacy, heartbeat};
    use std::time::Duration;

    #[test]
    fn init_mode_defaults_to_every_message() {
        assert_eq!(InitMode::parse(None), InitMode::PerMessage);
        assert_eq!(InitMode::parse(Some("per-message")), InitMode::PerMessage);
        assert_eq!(InitMode::parse(Some(" start ")), InitMode::Start);
        assert_eq!(InitMode::parse(Some("first-message")), InitMode::FirstMessage);
        assert_eq!(InitMode::parse(Some("sometimes")), InitMode::PerMessage);
    }

    #[test]
    fn legacy_items_parse_one_by_one() {
        assert_eq!(Legacy::parse(None), (Legacy::default(), vec![]));
        let (l, unknown) = Legacy::parse(Some(" transcript , tools,,nope "));
        assert!(l.transcript && l.tools && !l.result);
        assert_eq!(unknown, ["nope"]);
        let all = Legacy::ITEMS.join(",");
        let (l, unknown) = Legacy::parse(Some(&all));
        assert!(unknown.is_empty());
        let every = Legacy {
            initialize: true,
            permission: true,
            interrupt: true,
            result: true,
            assistant: true,
            rate_limit: true,
            requesting: true,
            transcript: true,
            tools: true,
        };
        assert_eq!(l, every, "ITEMS lists every field");
    }

    #[test]
    fn heartbeat_interval_is_30_s_unless_set() {
        assert_eq!(heartbeat(None), Some(Duration::from_secs(30)));
        assert_eq!(heartbeat(Some("5")), Some(Duration::from_millis(5)));
        assert_eq!(heartbeat(Some("0")), None);
        assert_eq!(heartbeat(Some("x")), Some(Duration::from_secs(30)));
    }
}
