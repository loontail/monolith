//! The capture scenarios: what a recording of fixtures/claude/<version>/stream shows, as what
//! the user does in the dev app (with `MONOLITH_DEV_CAPTURE=1`, the capture then goes through
//! `scrub-fixtures normalize`) and which frames it must have. Every version folder has a
//! recording per scenario; `tests/scenarios.rs` checks the newest one. A double that sends what
//! no recording has names the scenario that will show it: fake-claude's `FAKE_ONLY`
//! (crates/fake-claude/tests/conformance.rs) and the dev mocks' `MOCK_ONLY`
//! (apps/desktop/src/lib/dev/mocks/conformance.test.ts, which reads `scenarios.json`).
//!
//! A frame is named by its key (`type`, `system/<subtype>`, `stream_event/<event type>`,
//! `control_request/<subtype>`) or as `tool_use:<tool>`: an `assistant` frame calling that tool
//! (`tool_use:mcp__*`: any MCP tool).

use serde_json::Value;

/// One recording: its file name in `stream/` (without `.ndjson`).
#[derive(Clone, Copy, Debug)]
pub struct Scenario {
    pub name: &'static str,
    /// What the user does in the dev app to record it.
    pub does: &'static str,
    /// Frames the recording must have.
    pub frames: &'static [&'static str],
}

const fn s(name: &'static str, does: &'static str, frames: &'static [&'static str]) -> Scenario {
    Scenario { name, does, frames }
}

pub const SCENARIOS: &[Scenario] = &[
    s(
        "a1-control",
        "Start a chat and, before any message, change its permission mode, its model and Ultracode; Stop with no turn running.",
        &["control_response", "system/status"],
    ),
    s(
        "a2-haiku45-modes",
        "With Haiku 4.5, try every permission mode (Auto is refused).",
        &["control_response", "system/status"],
    ),
    s("a3-resume-missing", "Resume a chat whose conversation the CLI no longer has.", &["result"]),
    s("a4-ultracode-settings", "Turn Ultracode on and read the settings back, with no message.", &["control_response"]),
    s(
        "b1-main",
        "Think, read a file, answer an AskUserQuestion, allow a Bash card, Stop with a card open and a message queued, /clear, then a plan.",
        &[
            "system/init",
            "system/thinking_tokens",
            "control_request/can_use_tool",
            "control_cancel_request",
            "conversation_reset",
            "command_lifecycle",
            "rate_limit_event",
            "result",
        ],
    ),
    s(
        "b2-resume",
        "Resume b1's conversation and let the agent keep a checklist (TaskCreate, TaskUpdate).",
        &["system/init", "result"],
    ),
    s(
        "b3-background",
        "A background shell, then a background agent that ends while the chat is idle.",
        &["system/task_started", "system/task_updated", "system/task_notification", "system/background_tasks_changed"],
    ),
    s("b4-fork", "Branch a chat that had background work.", &["system/task_notification", "system/init", "result"]),
    s("b5-edit-write", "Allow an Edit and a Write.", &["tool_use:Edit", "tool_use:Write", "result"]),
    s("c1-inrepo-worktree", "Start a chat in a Monolith worktree of a repository.", &["control_response"]),
    s("c2-main-checkout", "Start a chat in a repository's main checkout.", &["control_response"]),
    s("c3-outside-worktree", "Start a chat in a worktree outside the repository's folder.", &["control_response"]),
    s(
        "c4-enterworktree",
        "Let Claude enter a worktree of its own (EnterWorktree).",
        &["tool_use:EnterWorktree", "result"],
    ),
    s("c5-resume-after-worktree", "Resume the chat c4 left in its worktree.", &["control_response"]),
    s(
        "c6-suggestions",
        "Type @ in the composer of a chat with synced skills (file suggestions).",
        &["control_response"],
    ),
    s("c7-path-rules", "Read the permission rules of a project with path rules.", &["control_response"]),
    s(
        "d1-wallclock",
        "Schedule a wakeup and a one-shot cron, and let both fire while the chat is idle.",
        &["tool_use:ScheduleWakeup", "tool_use:CronCreate", "system/task_started", "result"],
    ),
    s("d2-stdin-closed", "Close a chat whose background shell still runs.", &["system/task_started", "result"]),
    s(
        "d3-ceiling-env",
        "Keep a chat with background work past the idle ceiling.",
        &["system/background_tasks_changed", "result"],
    ),
    s(
        "o1-thinking-summarized",
        "With the summarized thinking display, ask something that makes Claude think.",
        &["stream_event/content_block_delta", "result"],
    ),
    s(
        "o2-ultracode",
        "With Ultracode on, let Claude run a Workflow card.",
        &["tool_use:Workflow", "control_request/can_use_tool", "result"],
    ),
    s(
        "e1-tool-rows",
        "In a project with a git repository, a PDF and a PNG, and a connected MCP server, ask Claude to search the code (Grep), fetch a web page, search the web, run a skill, read the PDF's first pages and the PNG, commit a change with Bash and call a tool of the MCP server; where the account offers them, also send a message to another session, a push notification and a review's findings. Allow each card.",
        &[
            "tool_use:Grep",
            "tool_use:WebFetch",
            "tool_use:WebSearch",
            "tool_use:Skill",
            "tool_use:Read",
            "tool_use:Bash",
            "tool_use:mcp__*",
        ],
    ),
    s(
        "e2-mcp-servers",
        "Add to the dev profile a user stdio MCP server with an env variable, a project http server with a header, a plugin's server and one that fails to start; start a chat, open Context, MCP, wait until every server settled, then reconnect the failed one.",
        &["system/init", "control_response"],
    ),
    s(
        "e3-context-report",
        "In a chat of a project with a user CLAUDE.md, a project skill, a plugin skill and a custom agent, type /context, then /usage, then open Context, Usage.",
        &["result", "control_response"],
    ),
    s(
        "e4-plugins-and-commands",
        "Install a plugin with a command and a skill and one plugin that fails to load, add an account skill, a custom command in .claude/commands and an MCP server with a prompt; start a chat and open the / menu.",
        &["system/init", "system/commands_changed"],
    ),
    s(
        "e5-hooks",
        "Add a user PostToolUse hook that prints a line and a PreToolUse hook that blocks a command with exit code 2; ask Claude to run two Bash commands, one the hook blocks.",
        &["system/hook_started", "system/hook_response"],
    ),
    s(
        "e6-cli-notices",
        "In Auto mode, ask for something the classifier denies; let an MCP server ask for a URL elicitation and finish it in the browser; keep the chat open until the CLI shows a notification.",
        &["system/permission_denied", "system/elicitation_complete", "system/notification"],
    ),
    s(
        "e7-plan-limit",
        "On an account close to its 5-hour limit, keep a chat working until a turn is refused at the limit.",
        &["rate_limit_event", "result"],
    ),
    s(
        "e8-workflow",
        "With Thinking summaries on, run a Workflow with two phases whose agents run in the background, a foreground Agent that thinks, calls Read and Grep and writes between them, Stop one agent, and a recurring durable cron.",
        &[
            "tool_use:Workflow",
            "tool_use:Agent",
            "system/task_started",
            "system/task_progress",
            "system/task_notification",
        ],
    ),
    s(
        "e9-choices",
        "Switch a chat to Accept edits, set effort High, add a project setting (.claude/settings.json), then send a message.",
        &["system/status", "control_response", "result"],
    ),
    s(
        "e10-stop-while-streaming",
        "Ask for a long answer and press Stop while its text streams.",
        &["stream_event/content_block_delta", "result"],
    ),
];

/// The scenario of this name.
pub fn scenario(name: &str) -> Option<&'static Scenario> {
    SCENARIOS.iter().find(|s| s.name == name)
}

/// A frame's key (`type`, `system/<subtype>`, `stream_event/<event type>`, `control_request/<subtype>`).
pub fn frame_key(v: &Value) -> String {
    let text = |p: &str| v.pointer(p).and_then(Value::as_str).unwrap_or("?").to_string();
    match v.get("type").and_then(Value::as_str) {
        Some("system") => format!("system/{}", text("/subtype")),
        Some("stream_event") => format!("stream_event/{}", text("/event/type")),
        Some("control_request") => format!("control_request/{}", text("/request/subtype")),
        Some(t) => t.to_string(),
        None => "(no type)".into(),
    }
}

/// The tools an `assistant` frame calls.
fn tools_called(v: &Value) -> impl Iterator<Item = &str> {
    v.pointer("/message/content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|b| b["type"] == "tool_use")
        .filter_map(|b| b["name"].as_str())
}

/// Whether one of the frames (stdout lines) is `wanted` (module docs).
pub fn appears(frames: &[Value], wanted: &str) -> bool {
    match wanted.strip_prefix("tool_use:") {
        Some("mcp__*") => frames.iter().any(|f| tools_called(f).any(|t| t.starts_with("mcp__"))),
        Some(tool) => frames.iter().any(|f| tools_called(f).any(|t| t == tool)),
        None => frames.iter().any(|f| frame_key(f) == wanted),
    }
}

/// The table as JSON (`fixtures/claude/scenarios.json`, for the UI's tests).
pub fn to_json() -> Value {
    Value::Array(
        SCENARIOS.iter().map(|s| serde_json::json!({ "name": s.name, "does": s.does, "frames": s.frames })).collect(),
    )
}
