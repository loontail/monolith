# Activity: running work in the chat and app-wide

Date: 2026-11-24. Status: W2-10's backend contract (below), W3-01a's Activity view (the line, the tab, Stop; "The Activity view (W3-01a)"), W3-01c's workflows, schedules and checklist ("Workflows, schedules and the checklist (W3-01c)") and W3-01b's counts across chats ("Aggregates (W3-01b)").

Owned by W3-01a (it names this file), W3-01b and W3-01c (`docs/research/discovery-2026-11-22/roadmap.md` §4). W2-10 (roadmap §3) is the backend half of the W2-10/W3-01a pair: it fixed its task events and controls here before code (roadmap §2.1, "Contract first"). Contract goes here: events (kind, payload, transient or stored), IPC commands, dev mocks (`apps/desktop/src/lib/dev/mocks/activity.ts`), and the fake-claude scenarios. New events of this area are documented here, not in `chat-structured.md` §2.

Sources: the cached Agent SDK reference (TS, `pages/agent-sdk__typescript.md`) and `sdk.d.ts` 0.3.330 (protocol.md, orchestration.md). V1 (W2-02) has not run yet: every shape below is the documented one, marked `// shape:` in the code, and V1 must confirm it (last section).

## Events

Payloads are camelCase; strings the model or a tool wrote are cleaned (`clean_text`: C0, DEL, C1 and bidirectional controls removed) and capped (descriptions and summaries at 2000 bytes, a task end's summary at 64 KiB). Ids are cleaned and at most 128 bytes.

### The task registry (`stream/tasks.rs`)

The adapter keeps the CLI's task registry per chat, across its processes (at most 512 tasks, ended ones dropped first). A task is keyed by `task_id`, which is a subagent's `agent_id`, a background shell's `backgroundTaskId`, a Monitor's `taskId` or a Workflow's `taskId`. A resumed task keeps its id and gets a new `run_id`; run ids sort in start order, so a `task_progress` or `task_updated` of an older run than the latest `task_started` is late and dropped (TS:5793-5805).

`kind` is derived from `task_type`: `local_bash` (and PowerShell's tasks) `shell`, `local_agent` `agent`, `local_workflow` `workflow`, `local_monitor`/`monitor` `monitor`, `mcp_task` `mcp`, `remote_agent` `remote`, anything else `other`.

| kind | stored | payload | notes |
|---|---|---|---|
| `taskStarted` | yes | `{ taskId, runId, toolUseId, rootToolUseId, parentTaskId, depth, taskType, kind, subagentType, workflowName, description, prompt, background, ambient }` | `system/task_started`. `toolUseId` is the call that started this run; `rootToolUseId` the call of its first run (the subagent block's key: after a resume the task's frames carry the resuming call, TS:1755-1757). `depth` is `spawn_depth`; a nested task has `parentTaskId`. `background` is `is_backgrounded`. `prompt` is what the task was asked (cleaned, 2000 bytes; null without one): the Agent call's input has all of it, but an input over 256 KiB is not kept |
| `taskUpdated` | yes | `{ taskId, runId, status?, description?, error?, endTime?, pausedMs?, background? }` | `system/task_updated`: only the patch fields that came. `status`: `pending`, `running`, `completed`, `failed`, `killed`, `paused` |
| `taskProgress` | transient | `{ taskId, runId, usage: { tokens, toolUses, durationMs } \| null, lastTool, summary }` | `system/task_progress`. Coalesced (below). `summary` is a model-written line only with `agentProgressSummaries`, which stays off (L5), or an MCP server's status |
| `taskEnded` | yes | `{ taskId, toolUseId, runId, status, reason, summary, report, usage, kind, ambient? }` | `system/task_notification` (W2-13 started it). `status`: `completed`, `failed` or `stopped` (an unknown one reads `stopped`). `report` is `summary_is_report`: the summary is the agent's own answer, not the CLI's line about its end. `toolUseId` is the notification's own, else the call the registry knows for the task (a notification from an earlier process may carry neither run nor call). `output_file` stays in the registry for the output tail: it is never in an event |
| `backgroundTasksChanged` | yes | `{ tasks: [{ taskId, runId, taskType, kind, description, subagentType, parentTaskId }], ambient }` | `system/background_tasks_changed`: the CLI's full live set (replace semantics; nothing is sent at startup, so the set starts empty per process). Ambient tasks (`ambient: true`, housekeeping and live-update watchers, also the ones the user asked for) are not listed; `ambient` counts them. A backgrounded task of the registry that the set no longer lists has ended. Counts in the UI come from this set, never from start/end pairs (brief §8.5) |
| `subagentBackgrounded` (`other`) | yes | `{ toolUseId, taskId, via: "launch" \| "moved", status? }` | `launch`: after the `toolCallFinished` of an Agent call whose result is `async_launched` or `remote_launched` (`status`); `moved`: a `task_updated` with `is_backgrounded: true` for a foreground Agent call that still runs (the user's `session_background`, Ctrl+B). Either way its block runs on until `taskEnded`; for `moved` the later result carries `background.status: "moved"` and no `subagentStopped` follows |
| `toolProgress` | transient | `{ toolUseId, toolName, parentToolUseId, elapsedS, taskId, retry?: { attempt, maxRetries, delayMs, errorStatus } }` | `tool_progress` heartbeats (every 30 s for main-thread calls, foreground Agent included); `retry` from `subagent_retry` (a subagent waiting out an API error; D9). Coalesced (below) |
| `sessionStateChanged` | yes | `{ state: "idle" \| "running" \| "requiresAction" }` | `system/session_state_changed`, sent because structured chats set `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` (D7 (1), P15). It stays `running` while background agents or workflows live. The close predicate uses it as a cross-check (below); W2-10 does not end turns on it |

`toolCallFinished` (Agent) keeps W2-13's `background: { status, taskId }` (`status` now also `moved`).

**Coalescing (D9).** `taskProgress` and `toolProgress` wait in the chat (`stream::ProgressFrames`): the latest frame per task (or call) is kept, and all waiting frames go out together at most once every 16 ms (`PROGRESS_FRAME_MS`), on the next stdout line or on the chat's timer, never lost. A waiting frame of a task whose `taskEnded` (or a call whose result) goes out first is dropped. The desktop's 16 ms timeline batches come on top.

### Scheduled work (`stream/schedule.rs`)

| kind | stored | payload | notes |
|---|---|---|---|
| `scheduleChanged` | yes | `{ jobs: [{ id, source: "wakeup" \| "cron", toolUseId, humanSchedule, recurring, durable, nextFireAt, expiresAt }], reason }` | the whole list (replace semantics). `reason`: `scheduled`, `stopped`, `deleted`, `listed`, `fired`, `expired`, `processExited` |

From the main thread's results only (W2-09's projections; never a job's `prompt`): ScheduleWakeup (`scheduledFor`, `stopped`, `cancelledWakeups`) adds a wakeup (`id: "wakeup:<toolUseId>"`) or drops pending ones; CronCreate adds `cron:<id>`; CronDelete removes it; CronList replaces the crons with the CLI's list. Times are ms since the epoch.

- A wakeup or a one-shot cron is pending until a turn the CLI started for it begins: only its `command_lifecycle` frame names that turn (`started` with `wakeup_source` `loop_wakeup` for ScheduleWakeup or `schedule_wakeup` for a cron, and `scheduled_for` for a wakeup; V1, the turn's `result` has no `origin`). The job at that time, else the earliest one due, has fired. A recurring cron stays with an unknown next time. A `result` whose `origin.kind` is none of `human`, `task-notification`, `peer`, `channel`, `auto-continuation` takes the due job too (at most 90 s before its time). Otherwise it is pending until `WAKEUP_GRACE_MS` (5 min) after its time: it may fire late, after a busy turn, or never.
- A recurring cron is pending until `maxAgeMs` after it was created (30 days when the result does not say, 2.1.330); a one-shot cron like a wakeup.
- At a process end the list empties (`processExited`); `--resume` restoring durable crons is not tracked (V1).
- A ScheduleWakeup or CronCreate result Monolith cannot read, or one from inside a subagent, holds the chat until its process ends (missing data counts as busy).

### Turns, notes and the checklist

| kind | change |
|---|---|
| `turnCompleted`, `turnFailed` | gain `origin: { kind, runId? } \| null` (G13): what started the turn (`human`, `task-notification` with `runId`, `peer`, `channel`, `auto-continuation`; `wakeup` or `cron` from the turn's lifecycle frame, V1) |
| `userMessage` (`other`) | an `isReplay` message whose `origin.kind` is `peer` or `channel` (a turn another session or a channel injected) is no longer dropped: `{ text, truncated, parentToolUseId, synthetic, origin, injected: true }`. Replays of Monolith's own messages stay dropped. Labelling it in the timeline is W3-01a's |
| `taskListChanged` | also from TaskCreate, TaskUpdate and TaskList (G9): `{ todos: [{ id, content, activeForm, status }], toolUseId, source: "tasks" }`, the whole checklist with ids (`deleted` removes an item; a TaskList replaces the list) |
| `processStarted` | gains `forwardSubagentText` (true: `initialize.forwardSubagentText`, G10, L5; subagents' text and thinking arrive with `parentToolUseId` and fold into their block) and `perTaskStopAffordance` (true since W3-01a, L4; the UI follows each process's value) |
| `idleCeilingHeld` (`other`) | `{ reasons: ["background" \| "watcher" \| "schedule" \| "cliBusy"], until, message }`: the idle ceiling's time passed but background work holds the chat (once per hold). `until` is the latest pending job's `expiresAt`, or null. Extending the ceiling writes nothing |
| `chatEvicted` (`other`) | `{ forSessionId, forTitle, message }`: this idle chat was closed to make room for another chat of its account (below). `message`: "Closed to make room for “<title>”. Approvals you gave in this chat will be asked again." (`a new chat` without a title) |
| `messagesCancelled` (`other`) | W2-04's event, also after `session_cancel_queued` (`reason: "takenBack"`) and W3-08's Send now (`reason: "sendNow"`): the bubble goes |

## The close predicate (`structured::CloseFacts`)

W2-03's `may_close` now reads: a process runs, is ready and is not ending; no turn; no open card; no pending control request; the last live set is empty (ambient tasks included); no backgrounded task of the registry still runs; no wakeup or cron is pending (not expired) and no scheduling result was unreadable; and the CLI's own session state is not `running` or `requiresAction`. `CloseFacts` has `background_tasks`, `ambient_tasks`, `running_tasks`, `scheduled`, `schedule_unknown`, `cli_busy` beside W2-03's fields; `quiet()` (no turn, card or pending request) and `held_by()` (the reasons above) explain a hold.

Everything that closes a chat's process without the user's Stop uses it:
- **Idle ceiling.** After `chat_idle_exit` (15 min) while `may_close` holds, stdin closes; the job ends a process that is still there after `stop_grace` (F19). While a quiet chat is held, the ceiling's time brings one `idleCeilingHeld` note per hold and the chat stays; each pending job's expiry wakes the timer, and an expiry restarts the idle clock (the ceiling "resumes after it fires or expires").
- **"Stop idle chats of <account>"** (W2-03, the click).
- **Automatic eviction (BT-10, L19).** Inside the user's own `session_start` or `session_send` whose launch meets the profile cap (`profileBusy`), the oldest chat of that account that passes `may_close` (never the chat that needs the room, never another account's, C5) is closed (`ChatSession::evict`: stdin closes, nothing is written, its `chatEvicted` note goes out), the call waits up to `stop_grace` for it to end, and the launch or send runs once more. Without such a chat, or when it did not end, the refusal is W2-03's (`profileCap` or `profileBusy`).

The quit reads the same facts (`quit.rs` `busy_of`, ADR 0027): a process that passes ends without a question, every other chat is listed with its reasons, and nothing of it ends before the user's click.

**`backgroundWork` (BT-14).** A send or launch that finds the chat's process with its input closed but still running (the CLI finishing background work) waits 2 s (`BACKGROUND_WORK_WAIT`) and then refuses with `backgroundWork` ("Claude Code is finishing background work in this chat; stop it to continue") instead of a 20 s wait and `conversationOpen`. The job ends such a process after `stop_grace` (8 s, F19). A process that already ended is still waited for (its cleanup is bounded).

## IPC

Every control is the user's click (hard constraint 4; the proof is created in the command handler) and needs a running chat (`notRunning`). What a control names is checked against what the chat knows before anything is written. These requests are undocumented for raw clients: an error answer from the CLI, or no answer, is `notAvailable`. No capability gates them (2.1.330's init lists none for them).

| command | returns | refusals | wire |
|---|---|---|---|
| `session_stop_task(sessionId, taskId)` | `null` | `unknownTask` (not a task the chat knows runs: the registry or the CLI's live set; ended, unknown, or not id-shaped), `notAvailable` | `{"subtype":"stop_task","task_id":…}`; the CLI answers `{}` for anything (V1, F10), so only the task's own end (`taskEnded` `stopped`) says that it stopped: until then the row says "Stopping…"; after 10 s without it, "Ended" when the live set no longer lists the task, else the Stop is offered again |
| `session_background(sessionId, toolUseId \| null)` | `BackgroundResult { backgrounded: string[] }` | `noTurnRunning`, `unknownTask` (the named call is not a running main-thread Bash, PowerShell or Agent call), `notAvailable` | `{"subtype":"background_tasks","tool_use_id"?:…}` (Ctrl+B) |
| `session_task_output(sessionId, taskId, visible)` | `TaskOutputView { text, totalBytes, truncated, source: "file" \| "cli", cached }` | `unknownTask`, `notAvailable` (an agent, workflow or remote task has no output to read; the CLI refused), `tooSoon` | the passive tail first (no write); else `{"subtype":"get_task_output","task_id":…}` |
| `session_cancel_queued(sessionId, itemId)` | `null` | `notQueued` (not a message this chat sent while a turn ran that no turn answered yet, or a receipt `cancelled: false`), `notAvailable` | `{"subtype":"cancel_async_message","message_uuid":…}`, then `messagesCancelled { itemIds: [itemId], reason: "takenBack" }`; the queued bubble's Take back (W3-08), which shares this path with Send now |
| `session_stop(sessionId, force)` | (unchanged) | | the `backgroundWork` refusal's Stop uses `force: true`: the input is closed already, so the job ends the process |

**Task output (D1 (a), ADR 0009).** `visible: false` is the user's click (an output expander opened, a Refresh); `visible: true` is the refresh of an expander the user opened while it shows (`ViewOpen`, the "view open" read grant). Never from always-visible chips, hidden chats or timers of their own. The output file is the one the CLI named (`task_notification.output_file`) or `<CLAUDE_CODE_TMPDIR>\claude\<project>\<conversation>\tasks\<taskId>.output` (the profile's tmp folder); it must resolve inside that folder with no link or junction on the way. It is read at most once a second per task (the last 8 KiB); `get_task_output` at most every 2 s per task, for both triggers. Sooner, the last read comes back with `cached: true` (`tooSoon` when there is none). Text is untrusted: CSI, OSC and other escapes and the cleaned controls are removed; render it as plain text.

## UI (W2-10's minimum; W3-01a owns the Activity view)

- **Store.** `stores/activity.svelte.ts` (`session.parts.activity`): `tasks` (every task the chat knows, by id: kind, title, what it was asked, its model, run, parent and depth, background, ambient, status, usage and whether that is its end's count, last tool, summary and whether that is its answer, why it failed, the API error it waits out, the call), `agentUsage` (what the responses inside a call used, AI-1), `live` (the CLI's set: ids and ambient count), `schedule` (the pending jobs), `cliState`, `held` (the last `idleCeilingHeld`) and `confirm` (the open Stop confirm). The parsers are in `lib/chat/events/tasks.ts`.
- **Subagent block.** A backgrounded agent's block reads "Running in background" until its task ends and has a small Stop (`session_stop_task` on the click). Turn-end settling skips backgrounded agents and their children (W2-13's settle rule; `subagentBackgrounded` marks a moved agent too).
- **Esc and Stop confirm.** (W3-01a: Esc and the composer's Stop no longer ask while the process declared `perTaskStopAffordance`; see "The Activity view" below. The chat menu's Stop still asks.) While background tasks run (not ambient) and `perTaskStopAffordance` is off, Esc, the composer's Stop and the chat menu's Stop open a confirm that lists what ends ("Stop also ends 2 background agents") with **Stop all** and **Cancel**, and write nothing until it is answered. For Esc and the composer's Stop (the interrupt), Stop all stops each listed task (`session_stop_task`) and then sends the interrupt, on the same click; for the chat menu's Stop it ends the process, which ends everything listed, and its list also names the pending jobs and watchers. The process Stops' confirm says that approvals given in the chat will be asked again (L21).
- **`backgroundWork` refusal.** "Claude Code is finishing background work" with **Stop**; Stop opens the same confirm (what ends), then `session_stop(force)`. The message stays in the composer.
- **Notes.** `idleCeilingHeld` ("A loop is scheduled: this chat stays open past its idle time", "A watcher is running: …") and `chatEvicted` (with the approvals sentence, L21) render as notice rows.

## The Activity view (W3-01a)

Model: `apps/desktop/src/lib/activity/model.ts` (pure: the line's state, the Running tree, Finished, counts, foreground calls, task facts). Store: W2-10's `stores/activity.svelte.ts`, extended (STATUS: not `lib/chat/activity.svelte.ts`). Views: `components/activity/{ActivityLine,ActivityTab,TaskRow,TaskOutput,KeptNote}.svelte`.

- **Activity line** (above the composer; it replaces wave 1's Working tail row, so no row order can hide it, ux-audit P0-1, P0-2). One state, highest precedence first: "Waiting for you · Bash [Show]" (an open card; Show focuses it), "Running cargo test · 41s" (the turn's last running main-thread call), "Agent Explore · 3 tools · 12s" (a running foreground subagent), "Thinking · 14s · ~2.3k tokens", "Writing · ↓ 840 tokens", "Compacting context", "Retrying 2/10 in 8s" (`apiRetry.retryDelayMs`), "1 message queued", else "Working · 14s · ↓ 3.4k tokens" from the turn's start (E7). On its right: "Run in background" on a foreground Bash, PowerShell or Agent call after 2 s (`session_background(toolUseId)`, the click), and the background counts from the CLI's live set and the pending jobs ("2 agents · 1 command · 1 scheduled", brief §8.5), which open the Activity tab. With no turn and background work it reads "Background" with the counts. The clock only redraws.
- **Activity tab** (first in `PANEL_TABS`; the default tab stays Changes). Header: the counts and **Stop all** (its confirm lists the tasks; `tasks` action, shown in the panel). Sections: **Now** (the line's state); **Running**: the turn's foreground Bash and Agent calls that are no task (with "Run in background"), then the CLI's running tasks (not ambient) as a tree that follows `parentTaskId` with 12 px guide lines (a task whose parent is not running, or a cycle, is a root); **Scheduled**: pending wakeups and crons, display only (W3-01c adds "Ask to cancel"); **Finished**: the last 50 ended tasks, newest first, with status, tools, tokens, time and the CLI's summary.
- **Rows.** Kind, agent type or workflow name, description; facts: "In this turn" for a foreground task, tool uses from `task_progress`, tokens (`agentTokens`, chat-structured.md 24), elapsed time (the larger of the CLI's `durationMs` and the time since `taskStarted`; after its end the `durationMs` of the end, when it has one), the last tool, and for a background shell "stops 14:52" (its start plus the 30-minute limit of `-p`, or its call's own `timeout` when that is longer, at most 2 hours; `commandStopsAt`; a tooltip says why). Actions: **Stop** (`session_stop_task` on the click; an agent's, workflow's or cloud session's Stop asks on the row first and names the agents it started; the question is store state, `rowConfirm`), **Output** for shells and watchers, **Show in chat** (scrolls to the call's row, or the block or group that holds it).
- **Output tail** (D1 (a), ADR 0009). Opening the expander is the click: one `session_task_output(visible: false)`. While it shows (the panel is open on Activity for this chat and the window is visible) it refreshes every 2 s with `visible: true` while the task runs, once when it shows again after 2 s or more, and once after the task ended; closed, in another tab or chat, or hidden, nothing. The runtime's rates still apply (`cached`; `tooSoon` keeps the last read). Plain text, Copy.
- **Esc with `perTaskStopAffordance`** (L4). The runtime declares it on every launch (`PER_TASK_STOP_AFFORDANCE = true`); the UI reads `processStarted.perTaskStopAffordance` per process (default true until a process said). Esc and the composer's Stop interrupt at once; the background tasks keep running, and the note "2 background agents keep running" with **Show**, **Stop all** (the same `tasks` confirm, above the composer) and Dismiss follows. It goes when they ended, on the next message, or on Dismiss. A process without the flag keeps W2-10's confirm.
- **Stop chat** (the chat menu's Stop) keeps W2-10's confirm (tasks, jobs, watchers, the approvals sentence) and adds **End process**: `session_stop(force: true)`, the process at once (STATUS follow-up).
- **Subagent blocks**: a background agent's header adds its task's tokens and time ("Running in background · 14 tool calls · 31k · 1:42").
- **CLI turns**: `turnCompleted.origin` labels the footer of a turn the CLI started: "After Agent Explore finished" (the task with that `runId`), "After a background task finished", "Started by a wakeup", "Started by a scheduled job" (`wakeup`, `cron`), "Started by a scheduled run" (any kind but the named ones), "From another session", "From a channel", "Continued by Claude Code". Injected `userMessage` rows are not parsed yet.
- **Dev mocks**: `act`, `act-turn`, `act-perf` (`dev/mocks/activityView.ts`); ui-snapshot `activity-*`, `perf-activity`, `live-activity`.

## Workflows, schedules and the checklist (W3-01c)

Spec: roadmap W3-01c; decisions D7 (3) and L17. No new event kind; one new IPC command.

- **Workflow card.** A `can_use_tool` for the `Workflow` tool is a permission card whose card-variant key is `workflow` (`cardVariant` in `lib/cards/model.ts`; `components/cards/WorkflowBody.svelte`). Its options, keys, rule handling and the click-only answer stay the permission card's. The body shows what the call's input says, and nothing more (`lib/activity/workflow.ts`, `workflowPlan`):
  - the name and description from the script's literal `export const meta = {…}` (the only place the docs allow them), else the call's `name` or the script file's name;
  - the planned phases from `meta.phases` (strings, or objects with `title`); a call by `name` or `scriptPath`, or a computed list, reads "The request does not list its phases";
  - a relaunch (`resumeFromRunId`) is named;
  - the usage caution, and the Ultracode note while the chat's Ultracode is on;
  - the full script and `args` behind "Script".
  The title is the CLI's own sentence, else the workflow's name.
- **Workflow rows.** A `workflow` task's Activity row adds "Planned phases: Discover → Audit → Verify" from its call's input (progress per phase is W6-03's internal-file reader). The Workflow tool row follows its run from the task registry ("Started workflow audit-routes · running in background · 3 tools · 9.1k tokens · 0:31", then Done, Failed or Stopped). Stop asks on the row first (W3-01a).
- **Scheduled rows.** Each pending job: its name (the CLI's `humanSchedule`, first letter up, "Every 5 minutes"; else Wakeup or Scheduled job), then "next 14:35 · until Dec 24 · “<the call's prompt>”". The prompt comes from the scheduling call's input in the timeline; `scheduleChanged` still never carries it. A CronCreate or ScheduleWakeup tool row adds "· next 14:35" while its job is pending.
- **Ask to cancel.** No control request cancels a cron or a wakeup; CronDelete and ScheduleWakeup's `stop` are Claude's tools. So the button only fills the composer (`ActivityStore.askToCancel`, `lib/activity/schedule.ts`): "Please cancel the scheduled job <id> (every 5 minutes, “<prompt>”)." or "Please cancel the wakeup you scheduled at 14:35 (“<prompt>”) and do not schedule another one."
  - The message goes after what the user typed, on a new paragraph, and is never added twice.
  - Nothing is sent and nothing is written to the CLI (C4). The user sends it, edits it or deletes it.
  - The row says "The message is in the box. Send it to ask Claude."
- **Checklist.** `taskListChanged` keeps each item's `id` (the task tools') and its `source` (`tasks` or `todo`). Where it shows:
  - the Activity tab's Checklist section ("Checklist 1/3", items "#2 Fixing the bug");
  - the activity line's "Checklist 1/3" chip, which expands the list above the line; it replaces the sticky todo card (ux-audit P2-2);
  - the Todos tab, listed only while there is a list.
  With no list, the section explains why: with the account's switch off, where to turn it on (a Settings button); with the switch on and the running process started without the tools (`processStarted.checklist: false`), that it applies when the chat starts next.
- **"Show Claude's checklist" (D7 (3), L17).** It is a per-profile switch, off by default, stored as `profile.features.<id>` (`ProfileFeatures { checklist }`, `ProfileView.features`). The user sets it with the switches in Settings › Accounts.
  - IPC: `profile_set_feature(profileId, feature: "checklist", on) -> ProfileView` (ACL list; `profileRemoved` for a removed profile). At start the desktop hands every profile's switches to the adapter (`ClaudeAdapter::set_checklist`), and each structured launch reads them, so a change applies from each chat's next start.
  - When on, the generated `--settings` env carries `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (`plugin::CHECKLIST_ENV`). `check_settings` accepts the name only with `"1"`.
  - The process env never carries it: an inherited value is stripped with every `CLAUDE_*` name, and the poisoned-environment test exports one. PTY sessions never get it.
  - `processStarted.checklist` says whether the process started with the tools.
- **Dev mocks:** `wf`, `wf-card`, `wf-off` (`dev/mocks/workflowsView.ts`). ui-snapshot: `workflow-card`, `activity-workflow`, `activity-ask-to-cancel`, `activity-checklist-chip`, `activity-checklist-off`, `settings-checklist`.
- **Tests:** `lib/activity/workflows.test.ts`; `runtime-tests/tests/structured_workflows.rs`; `plugin.rs` and `env.rs` unit tests; `profiles.rs` `the_checklist_switch_is_per_profile_and_off_by_default`.

## Aggregates (W3-01b)

Spec: roadmap W3-01b, mapped onto W3-13's layout (the chat header row is gone; the chat tab in the title bar carries the chat's state and badges). No new event kind and no new IPC command; the UI reads what each chat's activity part already holds.

- **One number per chat.** `lib/activity/aggregates.ts` (pure): `chatBackground` is a chat's CLI live set (`running`; ambient tasks are not listed in it) plus its pending wakeups and crons (`scheduled`); `total` is their sum and `counts` the activity line's list ("2 agents · 1 command · 1 scheduled", `backgroundCounts`). So every aggregate matches the chat's activity line and its Activity tab's header, and nothing is counted from start and end pairs (brief §8.5): a `taskStarted` the set does not list yet, or a `taskEnded` the set still lists, changes no number.
- **Selectors.** `sessions.activity.backgroundOf(id)` (one chat) and `sessions.activity.appWide` (every chat with work, and the sum). W3-11's status bar reads `appWide.total`.
- **Where it shows.**

  | Place | Slot | What |
  |---|---|---|
  | Chat row (sidebar) | `CHAT_ROW_SLOTS.trailing` `background` | `RunningChip`: a 12 px glyph and the number (layers while a task runs, an alarm clock when only jobs wait); the counts in its tooltip and label ("In the background: 2 agents · 1 command") |
  | Collapsed project | `PROJECT_COUNTS` `background` | `ProjectRunning`: the sum of its chats' numbers ("3 in the background"), beside W2-07b's state counts; collapsed only, like them, since the rows show their own when expanded |
  | Chat tab (title bar) | `HEADER_BADGES` `background` | `RunningChip`, the old header's "N running" chip |
  | State icon (chat tab, chat row, popover) | `StateIcon` `background` | the old header's "Background" pill: an idle chat whose work runs on shows a breathing ring in the working colour, named "Background". Working, needs you, failed, interrupted and a result not yet seen keep their own icon (`showsBackground`) |
  | Title bar | `TITLEBAR_BADGES` `background`, before the Inbox | `RunningPopover`: a glyph and the app-wide number, shown only while it is above 0 (ui-v2 §2.7); its popover (`RunningList`) per chat, most recently active first |

- **The popover.** Each chat's line (state, title, project) opens it on its Activity tab (`ui.panelTab`, the chat section unfolded). Under it, the tasks of its live set as a tree (`liveRows`: the registry's facts when it knows the task running, else the set's own row without Stop), each with **Show in chat** (opens the chat, then W3-01a's `reveal`) and **Stop**, then its pending jobs (display only; "Ask to cancel" stays in the Activity tab). Stop is W3-01a's `stopFromRow`: a command or watcher stops on the click; an agent's, workflow's or cloud session's asks on its row first (the same store question, `rowConfirm`, as the Activity tab's) and only "Stop" there writes `stop_task`. A question the popover opened goes when it closes; the popover closes when the last work ends.
- **C5.** No count, tooltip or popover row names an account or offers one: the popover names chats and projects only (`c5.test.ts` scans the four components; `aggregates.test.ts` renders them).
- **A chat this run did not attach.** Counts come from the chats whose events this run attached: every process of a run is started or resumed from an attached chat (a start, a send, a branch), so in practice every running chat. A webview reload (dev) drops that state: a chat that still runs shows no number until it is opened again.
- **Dev mocks:** `run` (`dev/mocks/running.ts`: mr1 in loontail-launcher with a background agent, a dev server and a cron after its turn) and the dev-mock flag `attach:<id>` (a chat this run opened earlier). ui-snapshot: `running-sidebar`, `running-popover`, `running-stop`, `running-open`, `running-show-in-chat`, `running-background-tab`; live (fake-claude): `live-running-projects`, `live-running`.
- **Tests:** `lib/activity/aggregates.test.ts`; the slot orders in `slots/slots.test.ts` and `components/sidebar/state.test.ts`.

## fake-claude

Scenario words (`crates/fake-claude/README.md`, `chat/scenarios/{background,work}.rs`):
- `background`: an Explore agent launched in the background (W2-13), now with `run_id`, `task_progress` every `FAKE_CLAUDE_TASK_PROGRESS_MS` while it runs, and a `task-notification` turn (an init, no user message, V1) whose `origin` has `runId`; `nested` adds a child agent (`parent_task_id`, `spawn_depth: 2`).
- `agents` (AI-1, `chat/scenarios/agents.rs`): two agents of one response that work step by step (`FAKE_CLAUDE_AGENT_STEP_MS`), one with two of its own; every frame carries the agent's id, model and usage, every step a `task_progress`, and the end is the agent's answer (`summary_is_report`). Combines with `bgshell` and `cron`.
- `bgshell`: `task_started` (`local_bash`), the live set, and its output file under an explicit `CLAUDE_CODE_TMPDIR` (`FAKE_CLAUDE_TASK_OUTPUT=cli` writes none).
- `watcher` (ambient), `cron` (CronCreate, a 5-minute recurring session cron), `wakeup` (ScheduleWakeup, fires after `FAKE_CLAUDE_WAKEUP_S`, 600; `soon`: 3 s; `stale`: 298 s in the past, never fires), `peer` (an injected `isReplay` turn).
- Controls: `stop_task` (an agent: `task_updated killed`, `task_notification stopped`, the smaller set, no turn; a shell or watcher likewise; unknown: `{}` without a frame, V1), `background_tasks` (names the running main-thread call, else an error), `get_task_output` (shells and watchers; an agent or unknown id: an error), `cancel_async_message` (drops a queued message with a `cancelled` `command_lifecycle`). `initialize` reads `perTaskStopAffordance` and `forwardSubagentText`; without the first, an interrupt ends the background agents.
- `session_state_changed` stays `running` while a background agent runs and turns `idle` when the last one ends.
- `FAKE_CLAUDE_EOF_LINGER_MS`: the process outlives its input (BT-14's `backgroundWork`).
- W3-01c: `workflow` (a Workflow call that always asks; on Allow the `async_launched` result, `task_started` `local_workflow` with `workflow_name`, the live set, progress, its end and notification turn, `stop_task`; on Deny an error and no task). With `CLAUDE_CODE_ENABLE_TODO_TOOLS` on in the `--settings` env (which wins) or the process env, init lists TaskCreate, TaskGet, TaskList and TaskUpdate, and `todo` creates three tasks and updates two; logged as `task_tools`.

## What V1 (W2-02, Parts B and D) must confirm

- The task frames for raw stream-json clients with the fields above (`run_id`, `parent_task_id`, `spawn_depth`, `workflow_name`); whether a foreground Bash or Agent emits `task_started` with `is_backgrounded: false`, and whether it gets a `task_notification` (if not, the registry ends it only through the live set).
- **Answered by V1:** `stop_task` and `background_tasks` answer `{}` for anything; `get_task_output` of an agent or unknown id is an error; `cancel_async_message` of a message not queued answers `{cancelled: false}`. Open: a queued `cancel_async_message`, and `stop_task` on a cron or wakeup.
- `perTaskStopAffordance` and `forwardSubagentText` in `initialize`, the first-client-wins rule across Monolith's resumes, and what an interrupt does to background shells with and without the flag.
- **Answered by V1:** a wakeup's and a cron's turn has no `origin` (its lifecycle frame names it); the CronCreate and ScheduleWakeup `tool_use_result` shapes are in d1-wallclock.ndjson; `background_tasks_changed` does not list scheduled jobs. Open: a recurring cron's fire, a durable cron, crons after `--resume`.
- **Answered by V1:** a background Bash is stopped after 30 minutes (`task_updated` `killed`, `task_notification` `stopped`, then a turn of its own); after stdin closes the process lives on, silent, while a background shell runs (22 minutes and more): Monolith ends it through the job after the grace (F19).
- `session_state_changed` order against `result` (Q11) and `requires_action` while `can_use_tool` is open.
- The `subagent_retry` fields of `tool_progress`, the output file's path under `CLAUDE_CODE_TMPDIR`, and the rate of `task_progress` and `thinking_tokens` frames on Opus 5.5.
- `isReplay` peer and channel turns (their `origin` and text).

## Open questions

- W3-01a (done): `perTaskStopAffordance` is on; the note after an interrupt replaced the Esc confirm. V1 still has to confirm what the real CLI's interrupt does to background shells with the flag.
- W3-01b (done): the counts across chats, above. Open: after a webview reload a running chat counts nothing until it is opened (attach the chats whose stored status says a process runs at load, or a runtime summary command; a lead decision). W6-02's "Needs you" group and grouping may also want a "Background" filter: the sidebar's existing Background item and `is:background` read the stored `background` status, which structured chats never set.
- W3-01c (done): the checklist switch and the Scheduled section, above. For V1: the real `can_use_tool` shape of a Workflow call (its `title` and suggestions); whether a Workflow result's `taskId` should hold the chat before `task_started` arrives (the registry learns of a workflow only from `task_started`, and the result carries no `background` block); the TaskCreate, TaskUpdate and TaskList result shapes with the opt-in.
