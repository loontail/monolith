# Running work: what Claude Code reports and how Dardanus can show it

Discovery wave 2026-11-22, task "visibility of running work". Research only: no code changed, nothing committed. CLI 2.1.330 on the structured transport (ADR 0008, [design/chat-structured.md](../../design/chat-structured.md)).

Sources (cited inline):
- **Docs snapshot**: `%LOCALAPPDATA%\Dardanus-dev\research\docs-2026-11-22\`, cited as `pages/<file>:<line>`. Changelogs are cited as `cl-<range>:<line>` (`external/changelog-2.1.<range>.md`), and the CLI help as `help:<line>` (`help-2.1.330/claude_help.txt`).
- **Agent SDK typings** `@anthropic-ai/claude-agent-sdk@0.3.330` (`https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.330/sdk.d.ts`), cited as `sdk.d.ts:<line>`. This version bundles CLI 2.1.330, so its wire types describe the same protocol. They are read as data only.
- **Python Agent SDK source**: `github.com/anthropics/claude-agent-sdk-python`, `src/claude_agent_sdk/_internal/query.py`. It sends `{"subtype": "stop_task", "task_id": ...}` and `initialize` with `forwardSubagentText`.
- **Dardanus code** at 6850eb9.
- **The user's dev database**, read for structure only: kinds, tool names, counts, timings. No prompt or answer text was read into this report.

## 1. Key findings

1. **Background subagents are the default in `-p`, and Dardanus shows them as finished the moment they start.**
   - From the main conversation, every subagent except `web-fetch` starts in the background (`pages/sub-agents.md:947-952`). The Agent tool returns `status: "async_launched"` at once (`pages/agent-sdk__subagents.md:165`, `pages/agent-sdk__typescript.md:4157-4167`).
   - `stream.rs:740-748` emits `subagentStopped` on that result, and `timeline.svelte.ts:409-412` marks the block done.
   - The subagent's own tool rows keep arriving afterwards. At `turnCompleted`, `#settleRunning` (`timeline.svelte.ts:609-617`) marks every running row done.
   - The real end arrives later as `system/task_notification`, which is ignored (`stream.rs:272-275`). After the turn, the chat looks idle while agents still work and spend tokens.
2. **The CLI already streams a complete task registry.** Dardanus drops it.
   - The messages are `system/task_started`, `task_progress`, `task_updated` and `task_notification`, plus `background_tasks_changed` with the full live set (`pages/agent-sdk__typescript.md:5608-5908`).
   - They carry the id (`task_id`, equal to the subagent's `agent_id`) and the run (`run_id`), the type (`local_bash`, `local_agent`, `local_workflow`, `mcp_task`, `remote_agent`), nesting (`parent_task_id`, `spawn_depth`), live usage (tokens, tool uses, duration), the last tool, the final status and the output file.
   - `stream.rs:262-285` lists the four per-task messages as known-quiet. The UI parses no `backgroundTasksChanged` (`events.ts:330-549` has no case for it), so the one mapped event goes unused.
3. **Each task can be stopped on its own, but Dardanus sends none of the controls for it. Today Esc kills background work as a side effect.**
   - Control requests (`sdk.d.ts:4185`, `:4570`, `:5657`, `:4196`): `stop_task {task_id}` (also documented: `pages/sub-agents.md:1177`), `background_tasks {tool_use_id?}` (Ctrl+B), `get_task_output {task_id}` (read-only, the last 8 KiB of a shell or Monitor task) and `cancel_async_message`.
   - Dardanus's `initialize` is bare (`structured.rs:1378`). Without `perTaskStopAffordance: true` the CLI "fails closed": an interrupt kills background agents and workflows (`sdk.d.ts:1929-1948`, `:4982-4984`). So the composer's Stop (Esc) silently ends the user's background subagents.
4. **The stream is the only live source that matters for chats now.**
   - OSC 7501 needs a terminal, and the mod, OTEL and the Stop-hook path (`mapper.rs:195-233`) are PTY-era sources that do not run for chats (`plugin::STRUCTURED_HOOK_EVENTS` = Elicitation only).
   - Two things are not in the stream: workflow phases and per-agent state, and pending `/loop`/cron jobs. These come from tool results, from an optional observe-only Stop hook (`session_crons`), or from internal files.
5. **Four 2.1.330 defaults on the user's model shape the design.** The model is `claude-opus-5-5` (from the stored init event).
   - **No task-list tools.** The real init `tools` has no TodoWrite and no TaskCreate (`pages/tools-reference.md:628-643`), so the Todos tab and the sticky TodoCard never fill.
   - **Page fetches go through the `web-fetch` subagent.** There is no WebFetch in `tools` (`pages/tools-reference.md:717-732`), so every fetch renders as an agent block.
   - **Fork subagents are on** (`cl-300-330:2501`).
   - **Background commands stop after 30 minutes**, because `-p` counts as unattended (`pages/tools-reference.md:198-211`). A dev server Claude starts dies after half an hour.
6. **The "working" row disappears after an approval.** `showsProgress` counts any card as progress, answered or not (`view.ts:36-37`). The dev DB shows 8.4 s between `toolCallFinished` and the next output with nothing visible. Already filed in [bugs-reported.md](bugs-reported.md) §7, together with the live thinking-token counter the user asked for (`system/thinking_tokens`, `pages/agent-sdk__typescript.md:5910-5928`).

## 2. How 2.1.330 represents running work (as seen by a stream-json host)

### 2.1 The task registry

| Message | When | Fields that matter | Notes |
|---|---|---|---|
| `system/task_started` | a task begins (also each resumed run) | `task_id`, `run_id`, `tool_use_id`, `description`, `task_type`, `subagent_type`, `is_backgrounded`, `spawn_depth`, `parent_task_id`, `workflow_name`, `prompt`, `ambient`, `skip_transcript` | `sdk.d.ts:6792-6838`. `is_backgrounded` is set on `local_bash`/`local_agent`, so foreground ones may appear too (verify, §9) |
| `system/task_progress` | periodically while a subagent or background task runs | `usage {total_tokens, tool_uses, duration_ms}`, `last_tool_name`, `summary` | `summary` is a model-written line only with `agentProgressSummaries` (extra model calls), or an MCP server's own status (`sdk.d.ts:6761-6790`) |
| `system/task_updated` | state change | `patch {status: pending, running, completed, failed, killed or paused; description; end_time; total_paused_ms; error; is_backgrounded}` | merge into the task by `task_id` (`sdk.d.ts:6840-6863`) |
| `system/task_notification` | the task completed, failed or was stopped | `status`, `reason` (`worker_restart`), `output_file`, `summary`, `usage`, `resource_links`, `tool_use_id` | `pages/agent-sdk__typescript.md:5608-5641` |
| `system/background_tasks_changed` | the live set changed | `tasks[] {task_id, run_id, task_type, subagent_type, description, parent_task_id, ambient}` | replace semantics; nothing is sent at startup, so reset per process; a repeated `initialize` is followed by a snapshot (`pages/agent-sdk__typescript.md:5876-5908`) |

Rules from the same pages:
- **Runs.** A resumed subagent keeps its `task_id` and gets a new `run_id`. Run ids sort in start order, so a frame whose run sorts before the shown one is late. A `task_notification` that closes a task from an earlier process may carry no `run_id`; attribute it by `task_id` (`:5793-5805`).
- **Ambient tasks.** `ambient: true` marks housekeeping and live-update watchers. Exclude them from activity counts (`:5807`).
- **Ordering.** When a task ends, its `task_updated` and `task_notification` come before the `background_tasks_changed` that drops it (`:5882`).
- **Messages of a subagent.** They carry `agent_id` = `task_id` and the `parent_tool_use_id` of the Agent call that first started it. Key the tree by `agent_id`, because after a resume the task events carry the resuming call's `tool_use_id` (`:1755-1757`).
- **Notification turns.** A finished background task wakes Claude, and the turn's `result` carries `origin: {kind: "task-notification", runId}`. Completions answered together produce empty results with `num_turns: 0` (`:1984-1991`, `:2539-2551`).

### 2.2 Shell commands (Bash, PowerShell)
- **Background on request.** With `run_in_background: true` the call returns at once with `backgroundTaskId` in `tool_use_result` (BashOutput) and a result text naming the output file (`pages/agent-sdk__typescript.md:4213-4262`, `pages/tools-reference.md:188-229`).
- **Background by timeout or by the user.** A foreground command that hits its timeout moves to the background (`timedOutAfterMs`). The `background_tasks` control or Ctrl+B does the same (`backgroundedByUser`).
- **Lifetime.**
  - Commands started by the main conversation or by a background subagent outlive the turn.
  - Those of a foreground subagent end with it.
  - In `-p`, a command a background subagent started is stopped when the run exits (`pages/tools-reference.md:192-196`).
- **Time limit in `-p` (2.1.285+).** 30 min by default, or the call's `timeout` up to 2 h. `BASH_DEFAULT_TIMEOUT_MS` and `BASH_MAX_TIMEOUT_MS` can raise it but not turn it off (`pages/tools-reference.md:198-218`). A local terminal or desktop session has no limit; Dardanus chats run as `-p`.
- **Output.** It goes to `<CLAUDE_CODE_TMPDIR>\claude\<hash>\<session>\tasks\<task-id>.output` (B2 BG-47; Dardanus sets a per-profile tmp dir, `env.rs:255-266`). `get_task_output` returns the last 8 KiB, `total_bytes` and `truncated`, "the same tail the terminal's /tasks detail view reads" (`sdk.d.ts:4570-4600`). `TaskOutput` was removed in 2.1.277 (`pages/tools-reference.md:66`).
- **Extra fields.** BashOutput also carries `interrupted`, `returnCodeInterpretation` and `gitOperation` (commit, push, PR).

### 2.3 Monitor
- **Input.** `{description, timeout_ms, command or ws{url}}`. The result is MonitorOutput `{taskId, timeoutMs, persistent}` (`pages/agent-sdk__typescript.md:3427-3451`, `:4264-4276`).
- **What it does.** Each output line (or WebSocket text frame) goes to Claude mid-conversation.
- **Deadline.** 5 min by default, at most 30 (`pages/tools-reference.md:394`). `TaskStop` cancels a watch early.
- **Windows.** Monitor needs Git Bash (`pages/tools-reference.md:405`); the user's init lists it. Hooks report its type as `monitor` (2.1.329, `cl-300-330:259`).
- **Open question.** How each watch event shows in the stream is undocumented (§9).

### 2.4 Subagents (Agent, alias Task)
- **Input** (`pages/agent-sdk__typescript.md:3364-3387`): `{description, prompt, subagent_type, model, effort, run_in_background, name, isolation: worktree or remote}`. Init lists the tool as `Task`, while tool_use blocks use `Agent`.
- **Output** (`:4105-4190`), one of:
  - `completed`: report `content`, `totalToolUseCount`, `totalDurationMs`, `totalTokens`, `usage`, `toolStats` (reads, searches, bash, edits, lines ±), `worktreePath`;
  - `async_launched`: `agentId`, `outputFile`;
  - `remote_launched`: `taskId`, `sessionUrl`.
- **Agent types.**
  - Built-in: Explore, Plan, general-purpose, `claude`, statusline-setup, claude-code-guide and `web-fetch` (`pages/sub-agents.md:29-89`).
  - Custom agents from `.claude/agents/`, plugins or `--agents`.
  - Forks (`subagent_type: "fork"`, on by default in `-p` since 2.1.302).
- **Foreground and background.**
  - In `-p`, a subagent the main conversation spawns starts in the background unless Claude decides to wait (`pages/sub-agents.md:947-952`).
  - A subagent's own Agent calls run in the foreground by default (2.1.302, `cl-300-330:2502`).
  - Background subagents have a smaller tool set and send every permission prompt to the host. `can_use_tool` carries `agent_id` (`pages/sub-agents.md:976-984`).
- **Nesting.** Up to 3 layers by default (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, `pages/sub-agents.md:1086-1109`). At most 20 running at once, except with ultracode (`:1111-1122`).
- **Transcript forwarding.**
  - By default the stream carries a subagent's `tool_use`/`tool_result` blocks with `parent_tool_use_id`.
  - Its text and thinking come only with `--forward-subagent-text` (or `initialize.forwardSubagentText`). Depth 2 and deeper are forwarded under the same option, keyed by the spawning Agent call (`pages/headless.md:224-249`, `cl-150-259:983`, `help:106-109`).
  - Streamed deltas exist for the main conversation only.
- **Liveness and retries.** `tool_progress` heartbeats every 30 s for main-conversation calls, foreground Agent included. `subagent_retry` reports a subagent waiting out an API error (`pages/agent-sdk__typescript.md:5717-5754`).
- **Resume and stop.**
  - Claude resumes a finished subagent with `SendMessage`: a new run under the same id.
  - A subagent the user stopped (`x` in `/tasks`, or `stop_task`) does not auto-resume (`pages/sub-agents.md:1151-1183`).
  - 2.1.330 fixed stopped background subagents not staying stopped (`cl-300-330:38-39`).

### 2.5 Workflows and ultracode
- **What it is.** The `Workflow` tool runs a script that orchestrates many subagents in the background (`pages/workflows.md`).
- **Input.** `{script or name or scriptPath, args, resumeFromRunId}`. The script starts with a literal `export const meta = {name, description, phases?}` (`pages/agent-sdk__typescript.md:3606-3632`).
- **Output** (`:4547-4581`). It returns at once with `{status: async_launched or remote_launched, taskId, taskType: local_workflow, workflowName, runId, summary, transcriptDir, scriptPath, warning, error}`. When `error` is set, the script failed its syntax check and never ran. `task_started` carries `workflow_name` (`sdk.d.ts:6821-6823`).
- **Approval.** In `-p` the call goes through normal permission evaluation, so the host (`can_use_tool`) approves it (`pages/workflows.md:169-184`). Desktop's card shows the name, the phases and a token caution (`:186`).
- **Progress.** The TUI's `/workflows` view shows phases with agent counts and per-agent detail, and supports pause (`p`), stop (`x`), restart agent (`r`) and save (`s`) (`pages/workflows.md:80-100`).
  - No stream message or SDK type carries phases or per-agent state (searched `sdk.d.ts`).
  - Workflow agents have no task id of their own ("an agent inside a workflow", `sdk.d.ts:6816-6818`).
  - OTEL gives only `workflow.run_id`/`workflow.name` and tokens (B2 OTEL-36).
  - Planned phases come from `meta.phases`. Actual progress is only in internal files under the session folder: `workflows/wf_<id>.json` with phases, agentCount and totalTokens (brief §A.11; format undocumented, B2 BG-46).
- **Limits.**
  - 16 concurrent agents and 1,000 per run (`pages/workflows.md:344-356`).
  - Runs do not pause at a usage limit in `-p` (`:403-404`).
  - Stopping keeps saved results. Relaunching is a new `Workflow` call with `resumeFromRunId` (`:358-393`).
- **Ultracode.** It turns on workflow planning for the session (`apply_flag_settings {ultracode: true}`, `pages/agent-sdk__typescript.md:780-797`). The `ultracode` keyword works only in prompts stamped `origin: {kind: "human"}`, which Dardanus already sends (`stream.rs:42-50`; `pages/workflows.md:127-134`).
- **Usage.** `result.modelUsage` counts workflow agents, subagents and compaction cumulatively, while `result.usage` covers the main loop only (`pages/agent-sdk__typescript.md:1956-1958`).

### 2.6 MCP tasks, remote agents, cloud routines, notifications
- **MCP tasks** (`task_type: mcp_task`). The `tool_result` is a placeholder. The real result arrives in `task_notification` (with `resource_links`), and `task_progress.summary` carries the server's status line. In `-p`, long MCP calls are moved to the background only with `CLAUDE_AUTO_BACKGROUND_TASKS=1`; server-side MCP tasks still appear (`pages/mcp.md:476-499`).
- **Remote agents.** `isolation: "remote"`, and Workflow runs, can launch as cloud sessions: `remote_launched` with `sessionUrl`, `task_type: remote_agent`.
- **Cloud routines and notifications.** `RemoteTrigger` manages cloud routines (claude.ai), and `PushNotification` reports `localSent`/`pushSent` (`pages/agent-sdk__typescript.md:3856-3900`, `:4855-4883`).

### 2.7 Scheduled work
- **Tools.** `/loop` (fixed or self-paced), `CronCreate {cron, prompt, recurring, durable}`, `CronDelete {id}`, `CronList`, and `ScheduleWakeup {delaySeconds, reason, prompt, stop}`.
  - CronCreate returns `{id, humanSchedule, recurring, durable, nextFireAt, maxAgeMs}`.
  - ScheduleWakeup returns `{scheduledFor, clampedDelaySeconds, stopped, cancelledWakeups}` (`pages/agent-sdk__typescript.md:3801-3854`, `:4788-4853`).
- **When jobs fire.** Only while the process runs and is idle, between turns, with jitter (`pages/scheduled-tasks.md:176-246`).
  - Recurring jobs end after 30 days since 2.1.330 (`cl-300-330:104`).
  - `--resume` restores cron jobs but not a self-paced loop, and missed fires are not caught up.
  - With stream-json input, closing stdin does not wait for wakeups (`pages/headless.md:86`).
- **Where pending jobs show.** No stream message lists them. Sources are the tool results, `CronList`, and the Stop/SubagentStop hook field `session_crons` `{id, schedule, recurring, prompt}` (`pages/hooks.md:2861-2923`). Since 2.1.329 the TUI's `/tasks` lists scheduled tasks and wakeups and can stop them (`cl-300-330:150`, `:258`).
- **The fired turn.** It has no user prompt; its `origin` is undocumented. The init capability `lifecycle_wakeup_source_v1` suggests a wakeup-source field (§9).

### 2.8 Claude's task list
- **Tools.**
  - `TaskCreate {subject, description, activeForm}` returns `{task: {id, subject}}` in `tool_use_result`.
  - `TaskUpdate {taskId, status: pending, in_progress, completed or deleted, subject, activeForm, addBlockedBy, owner}` returns a status change.
  - `TaskList` and `TaskGet` return snapshots.
  - `TodoWrite` replaces them only with `CLAUDE_CODE_ENABLE_TASKS=0` (`pages/agent-sdk__todo-tracking.md:13-31`, `:141-246`).
- **Availability.** On by default only on Opus 4.7, Sonnet 4.6, Haiku 4.5 and older. Opt in with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` or by naming a Task tool in `--allowedTools` (`pages/tools-reference.md:628-643`). Both variables are already in the per-profile allowlist (`env.rs:132-133`); the UI does not offer them.
- **Repairs.** Streamed `TaskUpdate` input may say `id`, `task_id` or `active_form`; Claude Code repairs the names before running the call (`pages/agent-sdk__todo-tracking.md:71`).

### 2.9 Not on the structured transport
- **Agent teams.** In `-p`, Claude spawns no teammates; a named subagent runs as an ordinary subagent (`pages/agent-teams.md:60`).
- **Background sessions** (`claude --bg`, agent view, `claude agents --json`). `--bg` is rejected with `-p` (B2 BG-27). They are separate sessions per profile (brief §A.8) and, if wanted, belong in a profile-level list, not a chat's Activity.
- **OSC 7501 task records.** These need a PTY; they covered only shells, monitors and MCP tasks anyway (B2 TERM-84). Hooks such as SubagentStart/Stop and TaskCreated/Completed are not needed beyond `session_crons`.

### 2.10 Turn-level signals
- **Thinking.** `system/thinking_tokens {estimated_tokens, estimated_tokens_delta, user_message_uuid}` streams while a thinking block, redacted ones included, is produced (`sdk.d.ts:6866-6880`).
- **Tools.** `tool_progress` heartbeats; `system/api_retry`.
- **Session state.** `system/session_state_changed {running, idle or requires_action}` needs `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`. It stays `running` while background agents or workflows live; shells do not hold it (`pages/env-vars.md:221`, `:292`). Dardanus already allowlists the variable (`env.rs:153`) but does not set it (`structured.rs:76`).
- **Queue.** `command_lifecycle` is undocumented; the capability is `msg_lifecycle_v1`. The real CLI sent it, and Dardanus warned `unknownMessage`. Related: `result.queued_turn_count`, and `still_queued` on the interrupt response.
- **Origin.** `result.origin` says what started a turn: `human`, `task-notification` (with `runId`), `peer`, `channel` or `auto-continuation`.
- **Injected turns.** Turns injected by peers or channels arrive as `isReplay` user messages (`pages/agent-sdk__typescript.md:1858`). Dardanus drops every replay (`stream.rs:753-755`).

### 2.11 Control requests (all on the session's stdin)

| Subtype | Payload | Effect | Source |
|---|---|---|---|
| `stop_task` | `{task_id}` | stops a shell, monitor, subagent (nested too), workflow or MCP task; `task_notification status: stopped` follows | `sdk.d.ts:5657`, `pages/sub-agents.md:1177`, Python SDK |
| `background_tasks` | `{tool_use_id?}` | moves foreground Bash and subagents to the background (Ctrl+B); the turn continues | `sdk.d.ts:4185-4194` |
| `get_task_output` | `{task_id}` | `{output (8 KiB tail), total_bytes, truncated}` for a shell or Monitor task, running or ended; no model turn | `sdk.d.ts:4570-4600` |
| `interrupt` | `{cancel_queued?}` | aborts the turn; with `perTaskStopAffordance` it spares background agents and workflows | `sdk.d.ts:5084-5100` |
| `initialize` | `perTaskStopAffordance`, `forwardSubagentText`, `agentProgressSummaries`, `promptSuggestions`, `supportedDialogKinds` | first-attached client wins; later initializes change nothing | `sdk.d.ts:4902-4984` |
| `cancel_async_message` | `{message_uuid}` | drops a queued user message | `sdk.d.ts:4196-4199` |

Not controllable from a host: workflow pause, resume, restart-agent and stop-one-agent (TUI `/workflows` only), and cron cancel (no control request; `CronDelete` is Claude's tool).

## 3. What Dardanus captures today

| CLI output | Dardanus today | Effect |
|---|---|---|
| `task_started` / `task_progress` / `task_updated` / `task_notification` | ignored (`stream.rs:262-285`) | no live status, tokens or end of background work |
| `background_tasks_changed` | `backgroundTasksChanged {taskId, taskType, description, subagentType}`; only the count feeds the idle ceiling (`stream.rs:545-563`, `structured.rs:633`, `:1006`) | UI ignores it (`events.ts` has no case); no `run_id`/`parent_task_id` |
| Agent `tool_use` / `tool_result` | `subagentStarted` / `subagentStopped` on the tool result (`stream.rs:688-698`, `:740-748`) | wrong for `async_launched`, the default |
| `tool_use_result` (structured tool output) | never read (`stream.rs:724-750`, `:752-789`) | lost: `backgroundTaskId`, agent stats, workflow `taskId`/`runId`, cron ids, TaskCreate ids |
| Workflow, CronCreate, ScheduleWakeup, TaskCreate/Update, SendMessage | kind `other` (`stream.rs:121-140`) | generic "Used Workflow" rows |
| TodoWrite | `taskListChanged` (`stream.rs:699-718`) | empty on Opus 5.5 (no task tools) |
| subagent text and thinking | not requested (no `--forward-subagent-text`, `structured.rs:53-63`; bare `initialize`, `:1378`) | agent blocks hold tool rows only |
| `thinking_tokens`, `tool_progress`, `session_state_changed` | ignored (`stream.rs:262-285`) | no live thinking-token count, no heartbeat or retry state |
| `isReplay` user messages (peer or channel turns) | dropped (`stream.rs:753-755`) | turns appear from nowhere |
| `result.origin`, `modelUsage` | not mapped (`stream.rs:821-871`) | CLI-initiated turns unlabeled; subagent and workflow tokens missing from totals |
| `can_use_tool.agent_id` | stored in the card payload (`structured.rs:854-855`) | not rendered: cards do not say which subagent asks |
| UI at turn end | `#settleRunning('done')` (`timeline.svelte.ts:446`, `:609-617`) | background rows frozen as done |
| Esc / Stop | `interrupt` (`structured.rs:1940-1958`); Stop closes stdin and kills after 8 s (`:1962-1988`), with no confirmation (chat-structured.md deviations) | kills background agents and workflows, and on Stop every background shell |
| Idle ceiling | closes stdin after 15 min with no turn, card or background task (`structured.rs:999-1015`) | pending crons and wakeups never fire if their interval is over 15 min; a self-paced loop is not restored |
| Sidebar and header | state icon and account dot only (`ChatRow.svelte:22-29`) | no running counts (brief §8.2) |
| fake-claude | no `task_*`, no `async_launched` | no test covers any of the above |

Dev DB check, structure only: one structured chat with 3 prompts, 1 tool call and 1 card. Init `tools` holds `Task, Bash, PowerShell, Monitor, TaskStop, Workflow, CronCreate, CronDelete, CronList, ScheduleWakeup, SendMessage, ListAgents, PushNotification, RemoteTrigger, Skill, EnterWorktree, ExitWorktree`, plus undocumented `SendToProject`, `SendToProjectContext` and `DesignSync`. It has no TodoWrite, no Task* list tools and no WebFetch. Capabilities include `msg_lifecycle_v1`, `lifecycle_wakeup_source_v1`, `interrupt_receipt_v1` and `interrupt_cancel_queued_v1`.

## 4. Data model for an Activity view

Built in the UI from events, beside the timeline (`$lib/chat/activity.svelte.ts`), and read only through `$lib/chat/events.ts`.

```ts
type TaskKind = 'shell' | 'monitor' | 'agent' | 'fork' | 'webFetch' | 'workflow' | 'mcp' | 'remote' | 'other';
type TaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'stopped' | 'killed' | 'lost';

interface ActivityTask {
  taskId: string;               // task_started.task_id; = agent_id of a subagent; = backgroundTaskId / Monitor taskId / Workflow taskId
  runId: string | null;         // current run; runs: number of task_started seen
  kind: TaskKind; rawType: string;          // task_type
  toolUseId: string | null;     // call that started this run (task_started.tool_use_id)
  rootToolUseId: string | null; // first Agent call: the parent_tool_use_id of its messages (timeline block)
  parentTaskId: string | null; depth: number;  // parent_task_id / spawn_depth
  title: string;                // description, cleaned (clean_text)
  agentType?: string; workflowName?: string; command?: string; wsUrl?: string; mcpServer?: string; sessionUrl?: string;
  background: boolean;          // is_backgrounded
  status: TaskStatus; error?: string; reason?: string;
  startedAt: number; endedAt: number | null; pausedMs: number;
  usage: { tokens: number; toolUses: number; durationMs: number } | null;   // task_progress / task_notification
  lastTool?: string; summary?: string; retry?: { attempt: number; max: number; category: string };
  deadline?: number;            // background time limit or Monitor timeout, when known
  output?: { text: string; totalBytes: number; truncated: boolean; at: number };   // on demand
  outputFile?: string;          // never shown as a link; read only by the runtime
  report?: { text: string; stats?: AgentStats; worktreePath?: string };          // AgentOutput completed / notification summary
  ambient: boolean;             // hidden from counts
  canStop: boolean;             // running && process alive && stdin open
}
interface WorkflowInfo { taskId: string; runId?: string; plannedPhases?: string[]; phases?: { title: string; done: number; running: number; failed: number }[]; agentCount?: number; scriptPath?: string; transcriptDir?: string; warning?: string; source: 'stream' | 'internal' }
interface ScheduledJob { id: string; source: 'cron' | 'wakeup'; cron?: string; humanSchedule?: string; recurring: boolean; durable?: boolean; prompt: string /* clipped */; nextFireAt?: number; expiresAt?: number; status: 'pending' | 'cancelled' | 'expired' | 'unknown' }
interface ChecklistItem { id: string; subject: string; activeForm?: string; status: 'pending' | 'in_progress' | 'completed'; owner?: string; blockedBy?: string[] }
interface TurnActivity { state: ChatState; startedAt: number | null; origin: { kind: string; subkind?: string; runId?: string } | null; thinkingTokens: number; outputTokens: number; toolCount: number; heartbeat?: { tool: string; elapsedS: number }; queued: number }
interface ActivityState { turn: TurnActivity; tasks: Map<string, ActivityTask>; workflows: Map<string, WorkflowInfo>; scheduled: Map<string, ScheduledJob>; checklist: ChecklistItem[]; finished: string[] /* last 50 task ids */ }
```

Runtime additions (Rust, `stream.rs` → core events, payloads camelCase, strings cleaned):
- **Stored task events.**
  - `taskStarted`, `taskUpdated` and `taskEnded` (from `task_notification`, keeping `summary`, `usage`, `status`, `reason`; `output_file` stays runtime-side).
  - `backgroundTasksChanged` gains `runId` and `parentTaskId`.
- **Transient events** (live only): `taskProgress`, `thinkingProgress` and `toolProgress`. `taskEnded.usage` keeps the final numbers.
- **Structured tool output.** `toolCallFinished.structured` keeps a whitelisted subset of `tool_use_result` per tool:
  - Agent: `status`, `agentId`, `totalToolUseCount`, `totalDurationMs`, `totalTokens`, `toolStats`, `resolvedModel`, `worktreePath`, `sessionUrl`;
  - Bash and PowerShell: `backgroundTaskId`, `backgroundedByUser`, `timedOutAfterMs`, `interrupted`, `returnCodeInterpretation`, `gitOperation`;
  - Monitor: `taskId`, `timeoutMs`;
  - Workflow: everything but `transcriptDir`;
  - Cron* and ScheduleWakeup: everything but `prompt`;
  - TaskCreate, TaskUpdate and TaskList: ids, status and subject;
  - TaskStop: `task_id`, `task_type`;
  - WebFetch and WebSearch: `detachedToolCall`.
- **Subagent semantics.** `subagentStopped` only on a `completed` Agent result or on the task's end; `async_launched` sets `background: true` on the subagent.
- **Turn results.** `turnCompleted` and `turnFailed` gain `origin` and a `modelUsage` total.
- **Schedule.** `scheduleChanged`, derived from Cron* and ScheduleWakeup results, plus `session_crons` if the Stop hook is added (§6).
- **Checklist.** `taskListChanged` extended to TaskCreate/TaskUpdate/TaskList with ids.

## 5. Event source per item

| Item | Appears | Live | Ends | Join keys |
|---|---|---|---|---|
| Main turn | `userPrompt`, or main-conversation output with no prompt (CLI-initiated) | `thinking_tokens`, stream `message_delta` usage, `tool_progress` heartbeat, `api_retry`, `session_state_changed` | `result` (origin, usage, modelUsage, terminal_reason) | `user_message_uuid` = Dardanus message uuid |
| Foreground command | Bash/PowerShell `tool_use` | `tool_progress` (30 s); `task_started` with `is_backgrounded:false` (verify) | `tool_result` + BashOutput | `tool_use_id` |
| Background command | `tool_use` with `run_in_background`, then BashOutput `backgroundTaskId`, `task_started` (local_bash), `background_tasks_changed` | `get_task_output`, or a file tail of the output file | `task_updated` then `task_notification` then the set shrinks; a notification turn may follow | `backgroundTaskId` = `task_id` |
| Monitor | Monitor `tool_use`, then MonitorOutput `taskId`, `task_started` | `get_task_output`; events to Claude (verify the format) | deadline, `stop_task` or `TaskStop`, then `task_notification` | `taskId` |
| Subagent | Agent `tool_use`, then `task_started` (local_agent) | messages by `parent_tool_use_id` and `agent_id`; `task_progress`; foreground `tool_progress` (retry); `can_use_tool.agent_id` | foreground: AgentOutput `completed`; background: `task_notification` and a notification turn | `agent_id` = `task_id`; `tool_use_id`; `parent_task_id` |
| Workflow | `can_use_tool(Workflow)`, then WorkflowOutput, then `task_started` (local_workflow, `workflow_name`) | `task_progress` (usage); phases: `meta.phases` (planned) and the internal run file (actual) | `task_notification`, then the consolidated result in a notification turn | `taskId`, `runId` (`wf_…`) |
| MCP task | `task_started` (mcp_task) | `task_progress.summary` | `task_notification` (+ `resource_links`) | `tool_use_id` |
| Remote / cloud | AgentOutput or WorkflowOutput `remote_launched` | task events (verify) | `task_notification` (verify) | `taskId`, `sessionUrl` |
| Scheduled job | CronCreate or ScheduleWakeup result | — | CronDelete, `stop: true`, expiry; `CronList` and `session_crons` snapshots | cron `id` |
| Checklist | TaskCreate `tool_use` + `tool_use_result.task.id` | TaskUpdate | TaskUpdate `deleted` | task `id` |
| Queue | `userPrompt` with `queued` | `command_lifecycle` (verify) | turn start or `cancel_async_message` | message uuid |

## 6. Controls and channels

| Control | Wire | UI | Notes |
|---|---|---|---|
| Stop one task | `stop_task {task_id}` | stop button on the row; confirm for agents and workflows | the CLI keeps a workflow's saved results; a stopped agent does not auto-resume |
| Stop all background work | `stop_task` for each live task, from one click | "Stop all" in the Activity header; the confirm lists the items | |
| Run in background | `background_tasks {tool_use_id}` | "Run in background" on a running foreground command or agent | Ctrl+B parity |
| Interrupt the turn | `interrupt` (`cancel_queued` for "also drop queued") | Esc or Stop in the composer | declare `perTaskStopAffordance: true` in the first `initialize` of every process; then a "N background tasks keep running" note offers Stop all |
| Output tail | `get_task_output`, or a passive file tail | "Output" expander on shell and monitor rows | see the constraint note below |
| Cancel a queued message | `cancel_async_message {message_uuid}` | "Cancel" on a queued bubble | |
| Cancel a scheduled job | none; the user sends a prefilled prompt ("Cancel scheduled task <id>"); `stop_task` if §9 shows it works | button on the scheduled row | the prompt is the user's own message |
| Resume or relaunch | the user's own message (SendMessage or `resumeFromRunId` is Claude's choice) | "Continue" prefill on stopped agents and workflows | |
| End the chat process | existing Stop (stdin close, then the job after 8 s) | Stop chat | confirm when background work runs, listing what dies (parity with the TUI's "Background work is running") |

Constraints:
- **Clicks only.** Every control is a stdin write caused by a click (hard constraint 4 names "control sequences sent by a click"). Nothing on the bridge can trigger one (constraint 11).
- **Output polling needs a decision.** Polling `get_task_output` on a timer is an app-timed write, although it is read-only and starts no model turn.
  - Option (a): tail the output file passively: no stdin write; validate that the path is under the profile's `CLAUDE_CODE_TMPDIR`, do not follow reparse points, read the last 8 KiB.
  - Option (b): call `get_task_output` on a click ("Refresh").
  - Option (c): an ADR carve-out for read-only, turn-free control requests while the output is on screen, like ADR 0003 T7.
  - Output is untrusted text either way: strip ANSI/OSC and render as plain text.
- **Progress summaries cost tokens.** `agentProgressSummaries` adds model calls, so it should be an opt-in toggle, off by default.
- **More subagent output.** `forwardSubagentText` adds volume. Store it under the existing caps and fold it by default.
- **An optional `Stop` HTTP hook** in the structured plugin would supply `session_crons` and `background_tasks`. It is observe-only: it answers 2xx with an empty body and never blocks, because Stop hooks can keep Claude working. It keeps no `last_assistant_message`.

## 7. UI proposal

| Where | What | Notes |
|---|---|---|
| A. Composer strip (above the composer, replaces the sticky TodoCard slot) | up to 3 live rows plus "N more"; each row: icon, kind and name, one live fact, elapsed, stop; click opens the Activity tab on that item | visible whenever anything runs, also after the turn ended; collapses to one line |
| B. Side panel "Activity" tab (first tab; `PanelTab`, `ui.svelte.ts:8`, `:17`) | sections Now, Running (tree), Scheduled, Checklist, Finished | Desktop parity: Background tasks pane and the session-details running-work card (`pages/desktop.md:259-265`, `:527-531`) |
| C. Chat header | a "3 running" chip beside the state pill; the pill says "Background" when the turn is idle and work still runs | the chip toggles B |
| D. Sidebar chat row (`ChatRow.svelte:22-29`) | small count badge with a pulsing working dot while background work runs; tooltip "2 agents, 1 shell"; the project row sums them | brief §8.2 "live running-subagent count" |
| E. Transcript | agent block header "Background · 14 tools · 31k tokens · 1:42", live after the turn; background shell row "Running in background" with Output and Stop; workflow row "Workflow · audit-routes · 9/14 agents"; cron row "Every 5 min · next 14:35"; notification turns labelled from `origin` ("Agent Explore finished"); cards from subagents say "from Agent · Explore · <description>"; `web-fetch` runs as a compact "Fetched <host>" row | fixes the false "done" |
| F. Title bar (later) | app-wide Activity popover beside the Inbox: running work across chats | brief §8.2 status bar |

The Activity tab, with UI v2 tokens and lucide icons:

```
Activity                                              [Stop all]
Now      Working 0:42 · thinking 3.1k · 6 tools · Opus 5.5
Running
  v  Workflow  audit-routes   phase 2/3 · 9/14 agents · 220k · 4:10   [stop]
       Discover done · Audit 9/12 · Verify -        (internal file)
  v  Agent  general-purpose  Fix failing tests   22 tools · 48k · 2:03 [stop]
     |  Agent  Explore  Locate fixtures   5 tools · 9k · 0:31          [stop]
  >  Shell  pnpm dev   background · stops 14:52 (30 min limit)  [output] [stop]
Scheduled
     Every 5 min  "check the deploy"   next 14:35 · ends 22 Dec   [ask to cancel]
Checklist 3/5    (off on this model: "Show Claude's checklist")
Finished (4)
     Agent  Explore   done · 12 tools · 18k · 0:48
```

- **Look.** 32 px rows, 13 px text, `tabular-nums` counters, state colours `--state-working`, `--state-done`, `--state-error` and `--state-attention`.
- **Icons.** `loader-circle` while running, `bot` for agents, `square-terminal` for shells, `activity` for monitors, `workflow` for workflows, `plug` for MCP, `cloud` for remote, `alarm-clock` for scheduled, `list-checks` for the checklist, `square` for stop.
- **Tree.** 12 px indent with guide lines.
- **Detail on click.**
  - Agents: prompt, last tools, report and toolStats, plus "Show in chat", which scrolls to the block.
  - Shells: the command plus the output tail with Copy.
  - Workflows: planned and actual phases, transcriptDir/scriptPath as "Open folder" on click.
  - Remote: "Open cloud session" through the link dialog.
- **Without a source**, the row says so ("phases: not reported"), never guesses.

## 8. Gaps

| # | Gap | Status | Priority |
|---|---|---|---|
| 1 | Background subagents shown as finished at launch and frozen at turn end (`stream.rs:740-748`, `timeline.svelte.ts:409-412`, `:609-617`) | broken | P0 |
| 2 | `task_*` events dropped; `backgroundTasksChanged` unused by the UI | missing | P0 |
| 3 | No per-task stop; bare `initialize` makes Esc kill background agents and workflows; Stop kills all background work without a warning | missing | P0 |
| 4 | Idle ceiling ignores pending crons and wakeups (`structured.rs:999-1015`) | broken | P0 |
| 5 | Working row lost after an approval (`view.ts:36-37`; bugs-reported.md §7) | broken | P0 |
| 6 | `tool_use_result` never read (ids, agent stats, workflow run, cron schedule) | missing | P1 |
| 7 | Workflows: generic row, raw-JSON approval card, no run row, no phases | missing | P1 |
| 8 | No output of background commands or monitors | missing | P1 |
| 9 | Checklist: TodoWrite only, while 2.1.330 uses TaskCreate/TaskUpdate, and Opus 5.5 has neither without opt-in; no toggle in the UI | broken | P1 |
| 10 | Subagent text and thinking not forwarded (`structured.rs:53-63`, `:1378`) | missing | P1 |
| 11 | No live thinking-token or output-token counts (`thinking_tokens` ignored) | missing | P1 |
| 12 | Cards from background subagents do not name the agent | missing | P1 |
| 13 | CLI-started turns unlabelled; peer and channel replays dropped (`stream.rs:753-755`) | missing | P1 |
| 14 | 30-minute limit on background commands in `-p` not shown and not configurable | missing | P1 |
| 15 | `command_lifecycle` raises `unknownMessage`; no queue state, no cancel | partial | P2 |
| 16 | `session_state_changed` not enabled (`structured.rs:76`) | missing | P2 |
| 17 | No running counts in the sidebar, header or title bar | missing | P2 |
| 18 | `web-fetch` subagent rendered as a full agent block | partial | P2 |
| 19 | Forked-skill children replace the Skill tool row in the timeline map (`timeline.svelte.ts:550-564`) | broken | P2 |
| 20 | fake-claude has no background-work scenarios (`async_launched`, `task_*`, `stop_task`, `get_task_output`) | missing | P2 |
| 21 | Workflow phases and per-agent state need the internal run file (version-tagged, read-only parser) | missing | P2 |

Order of work:
1. Gaps 1-5. Keep a subagent running until its task ends, map the task events, declare `perTaskStopAffordance` and add `session_stop_task`, keep the process alive while crons are pending, and fix `showsProgress`. Add fake-claude scenarios first, so these come with tests.
2. Gaps 6-14: the composer strip and the Activity tab.
3. The P2 gaps.

New IPC:
- `session_stop_task(sessionId, taskId)`;
- `session_background(sessionId, toolUseId?)`;
- `session_task_output(sessionId, taskId)`;
- `session_cancel_queued(sessionId, messageUuid)`.

Each runs only from a click, refuses unknown or finished tasks and needs a live process. `SessionHandle` gains them as optional capabilities; PTY sessions return `notSupported`.

## 9. Verify with the real CLI

A spike on a signed-in dev profile, a few turns, logged in `docs/research/spikes.md`:
1. Do raw stream-json clients get the `task_*` messages with the `sdk.d.ts` 0.3.330 fields? Check `run_id`, `parent_task_id`, `spawn_depth`, `prompt` and `workflow_name`. Does a foreground Bash emit `task_started` with `is_backgrounded: false`?
2. Is `stop_task` accepted from a raw client? Record the reply and the error for an unknown or ended id. Test it on a shell, a monitor, a nested agent, a workflow, a remote agent and a cron or wakeup id.
3. Is `get_task_output` accepted? Record the reply for running and ended shells, and the refusal for an agent id.
4. With `initialize {perTaskStopAffordance: true, forwardSubagentText: true}`: does an interrupt spare background agents and workflows? What happens to background shells with and without the flag? Is the first-client-wins rule kept across Dardanus's resume launches?
5. Workflow: what do `task_progress` and the description carry while it runs (phases, counts)? Do workflow agents emit any task events? Record the 2.1.330 run file name and fields under the session folder.
6. Monitor: how each watch event appears on stdout.
7. Cron and wakeup fires in a long-lived stream-json process: the `origin` on their result, whether `background_tasks_changed` lists scheduled tasks since 2.1.329, and the CronCreate `tool_use_result` shape.
8. Background-task completion: is the synthetic notification user message printed, and does `result.origin` carry `runId`?
9. The `command_lifecycle` frame shape and states.
10. The 30-minute background limit in a stream-json chat, and whether `BASH_DEFAULT_TIMEOUT_MS`/`BASH_MAX_TIMEOUT_MS` from the child env lift it.
11. The rate of `thinking_tokens` and `task_progress` frames on Opus 5.5, to size coalescing.

## 10. Risks
- **Undocumented contract.** Stream-json for non-SDK clients is not a documented contract (B2 SDK-59). `stop_task`, `background_tasks`, `get_task_output`, the `initialize` fields and `command_lifecycle` come from SDK typings and SDK source. Gate them on version and capabilities, treat error replies as "unsupported", and keep the UI honest ("stop not available").
- **Costs keep running after Esc.** Declaring `perTaskStopAffordance` changes what Esc means: background agents and workflows keep running and spending plan usage after it. Ship it only together with visible per-task stop, Stop all, and a note after each interrupt.
- **Idle ceiling.** Keeping the process alive for crons conflicts with the 15-minute ceiling's purpose. Bound it by the jobs' own expiry and show it ("kept running for 2 scheduled tasks").
- **Internal workflow files** change between versions (brief §A.11, B2 BG-46). Read-only, version-tagged, tolerant parsing, with a stream-only fallback.
- **Volume.** Many parallel agents with forwarding produce interleaved messages and frequent progress frames. Coalesce transient events, cap the Finished list, and window the tree.
- **Model and plan defaults differ.** Task tools, the `web-fetch` subagent, forks and workflows (Pro opt-in, `disableWorkflows`) vary, so the UI must follow the init `tools`/`agents` lists and never assume.
- **Hostile strings.** Descriptions, summaries, commands and outputs come from the model or its tools: clean them, show plain text only, and open URLs (`sessionUrl`) only through the link dialog on a click.
