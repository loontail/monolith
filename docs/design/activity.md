# Activity: running work in the chat and app-wide

Date: 2026-11-24. Status: stub (W2-00a); the owning work packages fill it.

Owned by W3-01a (it names this file), W3-01b and W3-01c (`docs/research/discovery-2026-11-22/roadmap.md` §4). W2-10 (roadmap §3) is the backend half of the W2-10/W3-01a pair: it fixes its task events and controls here before code (roadmap §2.1, "Contract first"). Contract goes here: events (kind, payload, transient or stored), IPC commands, dev mocks (`apps/desktop/src/lib/dev/mocks/activity.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

## Events

W2-13's minimal background-agent contract (CU-05 = BT-13); W2-10 extends it (task events keyed by `task_id` with run ids, `parent_task_id`, `spawn_depth`, `subagentBackgrounded`).

| kind | payload | notes |
|---|---|---|
| `toolCallFinished` (Agent) | adds `background: { status: "async_launched" \| "remote_launched", taskId }` | the Agent call returned at once and its subagent runs on (`tool_use_result.status`); `taskId` is the result's `agentId` (`async_launched`) or `taskId` (`remote_launched`), null when absent; the result text is the CLI's launch placeholder, not a report; no `subagentStopped` follows |
| `taskEnded` | `{ taskId, toolUseId, status: "completed" \| "failed" \| "stopped", summary, ambient? }` | stored; from `system/task_notification`; `toolUseId` is the notification's `tool_use_id`, else the Agent call whose launch named `taskId` (the mapper keeps that map across the chat's processes); an unknown status reads `stopped`; `summary` cleaned, cut at 64 KiB; `output_file`, `usage`, `reason`, `run_id` are not mapped yet (W2-10) |

`system/task_started`, `task_progress` and `task_updated` stay known and quiet until W2-10.

## IPC

## UI

W2-13 minimum (the settle rule W2-10 keeps):
- A subagent block whose Agent result is a background launch stays `running` and reads "Running in background"; `taskEnded` for its call (or its task id) closes it: `completed` reads done, `failed` failed, `stopped` "Stopped"; its children still running settle with it; the summary shows in the block.
- Turn-end settling (`turnCompleted`, `turnFailed`) skips backgrounded blocks and their children; a process exit and a replay that ends without a process settle them as failed.
- The activity sub-store (`stores/activity.svelte.ts`, `session.parts.activity.tasks`) keeps the chat's background tasks by task id (`running`, then the end status and summary); W2-10 adds the other task events there.

## fake-claude

The `background` prompt word (`chat/scenarios/background.rs`): an Explore Agent call with `run_in_background`, `system/task_started` and `background_tasks_changed` with the task, the `async_launched` result, and the turn ends. After `FAKE_CLAUDE_BACKGROUND_MS` (default 400) of idle time the subagent reads a file (messages with `parent_tool_use_id`), then `task_updated`, `task_notification` with `FAKE_CLAUDE_BACKGROUND_STATUS` (`completed`, `failed` or `stopped`), the empty `background_tasks_changed`, and a task-notification turn (a user message with `origin.kind: "task-notification"`, a reply and its `result`). End of input before that delivers the notification at once, without the turn.

## Open questions
