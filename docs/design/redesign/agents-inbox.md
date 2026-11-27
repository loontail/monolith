# Redesign: agents, Inbox, background work, notifications, tray

**After the quality round** (2026-11-27): what the code does differently on purpose is written into the sections. The Codex contract and the Codex row of the shared files describe nothing that is built (plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)).

Date: 2026-11-24. Area spec for the Monolith redesign. Screens of the reference: `work`, `one`, `inbox`, `tabs` (marks only); rows of `set` (General: Window, Notify when); the token numbers that `ctxu` also shows. Colour names are the reference's tokens (`ground`, `side`, `card`, `selected`, `line`, `lineStrong`, `text`, `textNav`, `textMuted`, `textFaint`, `hover`, `primary`, `onPrimary`, `attentionText`, `attentionFill`, `onAttention`, `okText`, `okFill`, `errorText`). Line numbers are of commit b6edab5 and may move.

Decisions taken here (each can be overruled by the lead):

| # | Decision | Why |
|---|---|---|
| D1 | A click on a background command or schedule opens its own view in the panel, like an agent. The mock only toggles the terminal panel there (`data-act="term"`) and draws no output view. | The terminal panel holds the user's own shells (ADR 0013); the output tail and its Stop exist already and belong to the chat |
| D2 | "Stop all" (panel and Inbox) asks once in a dialog that lists what stops. "Stop this agent" does not ask: its own screen is already a deliberate step. | What an agent did so far costs tokens and cannot be resumed |
| D3 | Marks add two states to the drawn ones: red dot (failed) and hollow ring (stopped, ended without a word). | Not drawn, needed |
| D4 | Agents nest to any depth; each level is 33 px further right, deeper than 3 keeps the third indent. | The CLI allows 3 layers by default; the mock shows 2 |
| D5 | With "Keep working in the tray" on, closing the window always hides it. Quit is in the tray menu and the command palette. | One predictable rule; schedules and limit notices need a living process |
| D6 | The taskbar count has no switch of its own: it follows "A chat needs you" and shows the Inbox number (chats, not cards). | "A setting exists only when there is no good default" |
| D7 | `web-fetch` subagents are not listed as agents. | They are page fetches; the chat shows them as one row (`ChatRowView.svelte:48`) |

---

## 1. Current state

### 1.1 Frontend (paths under `apps/desktop/src/lib/`)

| File | LOC | Responsibility |
|---|---|---|
| `stores/activity.svelte.ts` | 669 | Per-chat `SessionActivity` (tasks by id, CLI live set, schedule, stop state, output tails, retry, warnings) and `ActivityStore` (event reader, Stop, Stop all, output reads, "Ask to cancel", run in background) |
| `activity/model.ts` | 292 | Activity line state, running tree by `parentTaskId`, finished (max 50), counts, foreground calls, task facts, elapsed format |
| `activity/aggregates.ts` | 178 | Background counts per chat, project, app; rows of the title bar popover; `showsBackground` |
| `activity/schedule.ts` | 74 | Words of a schedule, prompt of the scheduling call, the cancel message |
| `activity/workflow.ts` | 235 | `workflowPlan(input)`: name, description, planned phases from a literal `meta` |
| `components/activity/ActivityTab.svelte` | 256 | The right panel tab: Now, Running, Scheduled, Checklist, Finished, Stop all |
| `components/activity/TaskRow.svelte` | 261 | One task row with Stop and its question, Output, Show in chat, phases |
| `components/activity/{ScheduledSection,ChecklistSection,TaskOutput,KeptNote}.svelte` | 139, 65, 88, 65 | Schedules; Claude's checklist; the output tail; "N keep running" after an interrupt |
| `components/activity/{ActivityLine.svelte,lineText.ts}` | 213, 95 | The line over the composer |
| `components/activity/{RunningPopover,RunningList,RunningChip,ProjectRunning}.svelte`, `kinds.ts` | 84, 255, 59, 19, 56 | Title bar popover over all chats; count chips on rows, tabs and projects; icons and labels per task kind |
| `components/InboxButton.svelte` | 129 | Title bar Inbox button, popover with open cards |
| `components/StatusBar.svelte`, `components/statusbar/*` | 38 + 441 | Status bar: accounts and limits, running count, editor items, policy, CLI version |
| `attention/model.ts` | 134 | `needsYouCount` (cards), login expiry, CLI notice, headline limit window, `ToastTarget` |
| `stores/attention.svelte.ts` | 140 | When to ask for a toast, taskbar count, what a toast click opens |
| `stores/usage.svelte.ts`, `chat/usage.ts`, `chat/events/usage.ts` | 83, 154, 251 | Plan windows per account, context fill, usage events |
| `chat/events/tasks.ts` | 294 | Parsers of task, live set, schedule, session state events |
| `chat/timeline.svelte.ts` | 1409 | `SubagentItem` (191-236) with its children, `ToolItem`, `UsageTotals` |
| `components/chat/StopConfirm.svelte` | 180 | Inline confirm of Esc, Stop, Stop all |
| `components/chat/rows/SubagentBlock.svelte` | 211 | A subagent in the transcript: nested rows, facts, Stop, report |
| `components/QuitDialog.svelte` | 86 | Quit with running sessions |
| `components/StateIcon.svelte` | 93 | Chat state icon (working, attention, error, interrupted, result, idle, background) |
| `components/settings/NotificationsSection.svelte` | 79 | Three switches: needs you, finished, taskbar count |
| `stores/settings.svelte.ts`, `stores/window.svelte.ts` | 156, 68 | Settings store; window focus and visibility |
| `dev/mocks/{activity,activityView,running,workflowsView,attention}.ts` | 312, 391, 224, 290, 48 | Dev scenes `act*`, `run`, `wf*`, `bg-*` |

### 1.2 Backend

| File | LOC | Responsibility |
|---|---|---|
| `crates/monolith-adapter-claude/src/stream/tasks.rs` | 786 | CLI task registry per chat; maps `task_started/updated/progress/notification`, `background_tasks_changed`, `tool_progress`, `session_state_changed`; coalesces progress to 16 ms frames |
| `.../stream/schedule.rs` | 524 | Wakeups and crons from tool results; `scheduleChanged` |
| `.../stream/assistant.rs` | 552 | Assistant frames; usage of the main conversation only |
| `.../stream/result.rs` | 573 | `turnCompleted` (with `modelUsage`), `rateLimitUpdated` |
| `.../stream/results.rs` | 949 | Structured tool results (Agent: `resolvedModel`, `totalTokens`, `totalDurationMs`) |
| `.../structured/tasks.rs` | 456 | `stop_task`, `background_tasks`, output tail or `get_task_output`, `cancel_async_message`, eviction |
| `.../structured/lifecycle.rs` (21-70, 1423) | 1512 | `CloseFacts`, `may_close()`, `held_by()`, `close_facts()` |
| `apps/desktop/src-tauri/src/sessions/tasks.rs` | 113 | IPC `session_stop_task`, `session_background`, `session_task_output`, `session_cancel_queued` |
| `.../sessions/usage.rs` | 322 | Plan windows per profile (`profile.limits.<id>`), usage view reads |
| `.../notifications.rs` | 717 | WinRT toasts, taskbar overlay, click event |
| `.../quit.rs` | 132 | `quit-requested`, `app_quit` |
| `.../instance.rs` | 164 | Single instance; focuses the first one's window by title |
| `.../window.rs`, `lib.rs`, `settings.rs` | 420, 268, 268 | Main window, run loop (close, exit), whitelisted settings |
| `crates/fake-claude/src/chat/scenarios/{background,work,workflow}.rs` | 438, 307, 125 | Prompt words `background [nested]`, `bgshell`, `watcher`, `cron`, `wakeup`, `workflow` |

There is no tray, no autostart and no timer for limit resets anywhere. `tauri` is built without `tray-icon` (workspace `Cargo.toml`: `features = []`); `tray-icon 0.25.1` and `muda 0.20.0` are already in `Cargo.lock`.

### 1.3 Commands and events used

Commands: `session_stop_task(sessionId, taskId)`, `session_task_output(sessionId, taskId, visible) -> TaskOutputView{text,totalBytes,truncated,source,cached}`, `session_background`, `session_interrupt`, `session_send`, `attention_notify(kind, sessionId, requestId) -> NotifyOutcome`, `attention_badge(count)`, `profile_plan_limits`, `interactions_open`, `app_quit(stopSessions)`, `settings_get/set`.
Events: `attention-activated`, `quit-requested`; per chat `taskStarted`, `taskUpdated`, `taskProgress` (transient), `taskEnded`, `backgroundTasksChanged`, `subagentBackgrounded`, `scheduleChanged`, `sessionStateChanged`, `usageUpdated`, `turnCompleted`, `rateLimitUpdated`, `interactionOpened/Answered/Closed`.

### 1.4 What data exists (checked in code and in the real fixtures of 2.1.331)

| Fact | Source today | Gap |
|---|---|---|
| Tokens of a running agent | `taskProgress.usage.tokens` (CLI `total_tokens`: latest input with cache plus output so far) | Transient: blank after a reload until the next frame. Cadence on the real CLI never captured |
| Tokens of an ended agent | `taskEnded.usage.tokens` (stored); foreground: `structured.totalTokens` | none |
| Model of an agent | The CLI sends it on every subagent `assistant` frame (`message.model`, b3-background.ndjson) and as `resolvedModel` in the launch result | Frames: dropped for `parent != null` (`assistant.rs:76`). Launch result: projected, but the timeline drops `structured` of a background launch (`timeline.svelte.ts:862-866`) |
| Usage of an agent per response | `message.usage` on the same frames | Dropped |
| Task text | `Agent` call input `prompt` (in the timeline as `SubagentItem.input`) | Lost when the input exceeds `MAX_INPUT_BYTES` (`tools.rs:55`); `task_started.prompt` is dropped (`tasks.rs:159`) |
| Steps | `SubagentItem.children` (tool calls with `startedAt`), all depths, because `forwardSubagentText` is on | none; depth 2 forwarding not yet seen on the real CLI |
| Report | Foreground: the call's result; background: `taskEnded.summary`, with `summary_is_report` from the CLI | `summary_is_report` is dropped |
| Tokens of a chat | `turnCompleted.modelUsage` (running totals per model, subagents and earlier processes included; confirmed across `--resume` in b1-main and b2-resume) | The UI parser drops the rows (`chat/events/conversation.ts`) |
| Main responses inside a turn | `usageUpdated.usage` | Parser keeps only `contextTokens`; no `messageId` in the payload |
| Phases of a workflow | planned only (`meta.phases`) | The CLI reports no progress per phase; its agents have no task id |
| Schedules | `scheduleChanged` | No control request cancels one |

### 1.5 Tests that pin behaviour

`lib/activity/{activity,aggregates,workflows}.test.ts`, `lib/attention/{attention,c5}.test.ts`, `lib/chat/{activity,background,usage}.test.ts`, `components/sidebar/state.test.ts`, `slots/slots.test.ts`, `lib/chats.test.ts:54`, `lib/palette.test.ts:72`, `stores/stores.test.ts`; Rust: `notifications.rs` (6 tests), `quit.rs`, `instance.rs`, `settings.rs`, `sessions/usage.rs`, `stream/{tasks,schedule,assistant,result}.rs`; `runtime-tests/tests/{structured_tasks,structured_workflows,structured_usage}.rs`; `fake-claude/tests/conformance.rs`. Snapshots: `scripts/ui-snapshot.mjs` scenes `activity-*`, `running-*`, `inbox*`, `status-bar*`, `settings-notifications`, `perf-activity`, `live-activity`, `live-running*`, `live-attention-*`.

---

## 2. Target

### 2.0 Shared pieces

**State mark** (`StateMark`, a 16 px wide centred box):

| State | Looks | Accessible name |
|---|---|---|
| `working` | ring 12×12, border 2 px `lineStrong`, top `primary`, 1.1 s linear spin; with reduced motion it stands still | Working |
| `needsYou` | dot 8 px `attentionFill` | Needs you |
| `result` / `done` | dot 8 px `okFill` | New result / Finished |
| `failed` | dot 8 px `errorText` | Failed |
| `stopped` | ring 8 px, inset 1.5 px `textMuted` | Stopped |
| none | empty 8 px | none |

`size="badge"`: spinner 9×9, border 1.5 px (on the Agents button).

**Chat mark**, one function for side bar, project row, tab and Inbox, strongest first: `needsYou` (an open card, or status `blocked`) > `working` (a turn runs, or the CLI's live set holds an agent, workflow, MCP task, cloud session or unknown task; a background command or watcher alone is not "working") > `failed` (status `failed`, or the turn was cut by an app exit) > `result` (finished, and the user has not looked at the chat and left it since: it stays while the chat is open, shell.md 2.5) > none. A collapsed project shows the strongest mark of its chats. The old sixth state (a breathing ring for "Background") goes: an idle chat whose agents still run is `working`.

**Numbers.** Tokens only. A token counts once: `input + cacheWrite + output` per response (cache reads repeat what was written). This is the measure of a chat and of "Tokens by model" in Context. An agent shows the CLI's own `total_tokens`, which is the same sum plus what its first request read from a warm cache (b3: 20 599 against 20 600). List form `kTokens`: none → empty, under 500 → `<1k`, else thousands (`9 600 → 10k`, `48 100 → 48k`), from 999 500 → `1.2M`. Detail form `kTokens1`: `640`, `48.1k`, `48k`, `1.24M`.

A chat without a title reads "New chat".

**Time.** `m:ss` always (`0:48`, `2:14`), from one hour `h:mm:ss`. Clock times `20:15`; not today: `Fri 20:15`; more than 6 days: `24 Dec`.

**Card group** (primitives area, used here as is): label row 26 px (Inbox: 30 px), padding-left 2 px, label 13.5 px 600 `text`, optional right slot; 7 px gap; list with 1 px `line` border, radius 8 (Inbox: 10), ground `card`, overflow hidden; rows divided by 1 px `line`.

**Row words come from the model and tools**: agent titles, summaries and prompts are cleaned by the core; tool targets and commands are not, so they render through `VisibleText` (hidden characters as tokens). Nothing here is markup except the Report (Markdown, the chat's own renderer).

### 2.1 `work`: the Agents panel, list

Right panel of the shell: 392 px, ground `side`, left border 1 px `line`. Header 46 px (padding 0 8px 0 16px, gap 8): "Agents" 13.5/600; "Stop all" ghost small button (26 px, padding 0 9px, 12.5/500, `textMuted`, hover `text` on `hover`, radius 8, margin-left 4px) only while the chat's process runs and something in the list can be stopped; spacer; the four panel buttons (shell). The Agents button carries the 9 px spinner at top 3 px, right 3 px while anything works: an agent, workflow, MCP task, cloud session or command of this chat. Pending schedules do not spin it.

Body: scrolls, padding 14px 14px 18px, groups in a column with 18 px gaps. A group without rows is not shown. The word "tokens" (12.5 px `textMuted`, padding-right 13 px) stands once, in the label row of the first group that has numbers.

| Group | Rows |
|---|---|
| **Working** | Agents, workflows, MCP tasks, cloud sessions and tasks of an unknown kind that run, as a tree by parent, oldest first. Level 0: button, padding 9px 13px, gap 12, hover `hover`: mark, text column (line-height 1.45: title 13.5 px `text`; second line 13 px `textMuted`, both cut with an ellipsis), tokens 13 px `textMuted` tabular right. Height 56 with a second line, 38 without. Level 1+: 34 px, padding 0 13px 0 46px (+33 per level), gap 11, 13 px `textNav`, one line |
| **Background** | Running background commands and watchers (spinner, the command's first line, no number), then pending schedules (clock icon 15 px `textMuted`, title, next time on the right). 38 px rows |
| **Finished** | Ended agents, workflows and background commands, newest first, flat, at most 50, then a row "Show all". Mark: green, red or ring; tokens on the right. A failed row's second line is its reason in `errorText` |

Tree line: 2 px `lineStrong`, unbroken. It starts 11 px under the centre of the parent row at x = 20, runs to the last child; each child has an elbow 17 px wide to its mark with an 8 px rounded corner. Level n: x = 20 + 33·(n−1). A row draws, for every ancestor level that still has siblings below, a full-height 2 px bar, and for its own level the elbow plus (unless it is the last) the bar. The kids block has 6 px padding at the bottom and no divider to its parent.

Cells of an agent row:

| Cell | Source, first that exists |
|---|---|
| Title | task description; the call's `description`; workflow name; agent type; "Agent" |
| Mark | `needsYou` when an open card names this agent (`payload.agentId`), else the task's state |
| Second line (level 0, working only) | "Stopping…" after Stop; "Waits for you"; "Retrying" (`toolProgress.retry`); "Waiting for <title>" / "Waiting for 2 agents" when its last call started running agents; the last tool call in plain words (below); "Thinking"; "Writing"; "Using <last tool>" (from `taskProgress`); "Starting" |
| Tokens | running: the larger of `taskProgress` tokens and the sum from `agentUsage` (last context + output so far); ended: `taskEnded` tokens, `structured.totalTokens`, `agentUsage`; unknown: empty |

Plain words of a call: Read → "Reading lifecycle.rs"; Grep → "Searching for size_for"; Glob → "Looking for **/Cargo.toml"; LS → "Listing src"; Bash, PowerShell → "Running cargo test"; Edit, MultiEdit, NotebookEdit → "Editing lib.rs"; Write → "Writing resize.rs"; WebFetch → "Opening docs.example.org"; WebSearch → "Searching the web for …"; Skill → "Using <skill>"; MCP → "Using <tool>"; TodoWrite, Task* → "Planning"; else "Using <name>". File names without folders. The last call stays until the next one starts (no flicker to "Thinking" between fast reads).

Behaviour: a click on a row opens its view (2.2). Rows are buttons; Up and Down move between rows, Enter opens. Going back puts the focus on the row it came from. "Started agents" in the transcript calls `ui.openAgents(chatId, keys)`: panel Agents opens; one key opens that agent, several keys scroll to the first and paint the rows `selected` for 1.2 s.

States: loading (the chat's replay runs): one row with a spinner, "Loading…". Error (`attachError`): row "This chat did not load", the reason in `textMuted`, button "Try again" (`sessions.reload`). Empty: `textMuted` text, padding 8px 10px in a body padded 8px: "No agents are working for this chat." A file tab shows the panel of the chat that is open on the left; New chat, Inbox, Git and browser tabs have no panel buttons.

"Stop all" opens the dialog (2.7.1) with every running row of Working and Background; on confirm each task gets its own Stop, children before parents, rows read "Stopping…" until their end. It does not interrupt the chat's own turn (the composer's Stop does) and cannot touch schedules.

### 2.2 `one`: one agent

Header as in 2.1 without "Stop all". Body, 18 px gaps:

1. "All agents": ghost small button, margin-left −8 px, chevron left 13 px.
2. Title 17 px 600, line-height 1.3, margin-bottom 4 px, wraps; state line: mark + second-line words, 13.5 px `textMuted`, gap 8. Ended: "Finished, report is ready" (with a report), "Finished", "Failed: <reason>", "Stopped". The agent's type is the title's tooltip.
3. Card "Agent": rows 36 px, padding 0 13px, gap 12, 13 px: label `textMuted`, spacer, value `text` with ellipsis. Tokens `48.1k`; Time `0:48` (ticks every second while it runs and the panel is on screen); Model `Sonnet 5.5` (row left out while unknown); Started by `This chat` or the parent's title.
4. Card "Task": the prompt as plain text, 13.5/20.25, padding 11px 14px, `pre-wrap`, 8 lines then "Show all" (ghost small, inside the card). Left out without a prompt.
5. Card "Steps": newest first, rows 36 px, gap 12, 13 px: time since the agent's start (34 px, `textMuted` tabular), tool name (min 36, max 96 px, `errorText` when it failed), target (mono 12 px `textMuted`, ellipsis). A click expands the row to the call's input and result (`chat/rows/ToolDetails.svelte`, ground `ground`, padding 0 13px 11px); a nested agent's row ("Agent", its title) opens that agent. First 100, then "Show all". Before the first call: one row "No steps yet" `textMuted`.
6. Card "Report" after the end: Markdown, compact, padding 11px 14px, text selectable.
7. "Stop this agent": full width, 32 px, radius 8, 13.5/500 `errorText`, inset 1 px `lineStrong`, hover `hover`. Only while the CLI knows it running (a task id). Click: Stop at once, the button reads "Stopping…" and is disabled until the end or 10 s; then "It did not stop: <reason>" in `errorText` 12.5 px under it and the button works again. Stopping a parent also stops what it started.

Esc inside the panel goes back to the list and never reaches the chat (`data-own-esc`, stopped there). The view keeps the agent when another panel opens and closes; another chat or a vanished agent returns to the list.

**Workflow** (not drawn): the same with card "Workflow" (Tokens, Time, Started by; no Model), "Task" = the plan's description, card "Phases" (36 px rows, planned names in order, "and N more"; left out when the call lists none), "Steps" only if frames arrive under its call, "Stop this workflow".

**Command or watcher** (not drawn, D1): title = the command's first line; state "Running", "Finished", "Failed", "Stopped"; card "Command": Time, Stops at `14:52` (running shells only: start + the larger of 30 min and the call's `timeout`), Started by; card "Command line" when it has more than one line or 48 characters (mono 12.5, `pre-wrap`); card "Output": mono 12 px, `pre-wrap`, max-height 360 px scrolling, padding 11px 14px, copy button top right on hover. First read on the click that opened the view, then every 2 s while the view is on screen, the window is visible and the command runs, once more after its end (`session_task_output`; the runtime's rates hold). Empty "No output yet"; cut: a last row "The end of 40 KB"; error "The output could not be read: <reason>" with "Try again". Button "Stop this command".

**Schedule** (not drawn): title = the prompt's first line, else the schedule's words, else "Wakeup" or "Schedule"; state line clock + "At 20:15" or "Every 5 minutes"; card "Schedule": Next, Repeats ("Once" or the CLI's words), Until (recurring), Started by; card "Task" = prompt; button "Cancel this schedule": sends the cancel message of `activity/schedule.ts` to the chat as the user's own visible message on the click (queued while a turn runs), then reads "Asked to cancel", disabled, until the job is gone or 60 s passed. It needs a running process; without one the button is left out (nothing fires then).

### 2.3 `inbox`

A temporary tab (shell): icon inbox 15 px, "Inbox", close mark; opened from the side bar row, gone when another tab shows. Content on `ground`: page padding 26px 34px, column max 720 px centred, gap 22. "Inbox" 21 px 600, letter-spacing −0.015em, line-height 1.2. Two groups, always both. Rows are buttons; Up and Down move between them, Enter opens. Waiting time comes from the card's row in the chat (`CardItem.ts`), for a chat that is not attached from its last event:

| Group | Rows |
|---|---|
| **Needs you** | One row per chat that waits, longest waiting first: amber dot; line 1 what is asked; line 2 the chat's title (13 px `textMuted`); account avatar 20×20, radius 6, 12 px 700 white. Click: opens the chat and scrolls to the card (`sessions.requestFocus`). Several cards in one chat: the oldest; the next one takes its place. Nothing can be answered here (cards are answered only where they show their whole input) |
| **Running** (right slot: "Stop all") | One row per chat whose mark is `working`, in side bar order: spinner; title; project name; the chat's tokens. Under it its level-0 working agents as 34 px kids with the same tree line (no deeper levels, no commands). Click on the chat opens it; on a kid: the chat with that agent open in the panel |

Line 1 of a waiting chat: Bash, PowerShell "Run <command>?"; Edit, Write, NotebookEdit "Edit <file>?" / "Write <file>?"; Read "Read <file>?"; WebFetch "Open <host>?"; WebSearch "Search the web?"; Agent "Start agent <title>?"; Workflow "Run workflow <name>?"; MCP "Use <tool> of <server>?"; other "Use <tool>?". One question: its text. Several: "Two questions about <header>" (words to ten; without a common header "Two questions"). Plan: "Approve the plan?". Elicitation: "<server> asks for your input". A card that has not loaded: "Needs you". The full text is the tooltip.

Side bar row: icon 16 px, "Inbox", badge with the number of waiting chats: 12 px 600, min-width 20, radius 10, padding 0 6px, line-height 18 px, `onAttention` on `attentionFill`, hidden at 0, "99+" above 99; row `selected` while the tab shows. It is the only counter in the chrome. Accessible name "Inbox, 2 chats need you".

States: empty group → one 38 px row in `textMuted`: "No chat needs you" / "Nothing is running" (no "Stop all" then). Loading (`app.loading` before `app.chatsRead`): spinner row "Loading…". Error (no `app.chatsRead` after it): "The chats did not load" and "Try again" (`app.load`). A chat in both states (one agent asks, others run) is listed under Needs you only.

"Stop all": dialog, then per chat: interrupt if its turn runs, then Stop for each of its agents, workflows, MCP tasks and cloud sessions. Background commands and schedules stay.

### 2.4 `tabs`: marks only (the strip is the shell's)

A chat tab carries its chat mark (`StateMark`) before the title; a browser tab shows the amber dot instead of its globe while a page asks; no other tab has a mark; no counts anywhere.

### 2.5 Settings, General (rows only; the window is the Settings area's)

| Group | Row | Control |
|---|---|---|
| Window | Open when Windows starts | Switch, reads and writes the system entry (2.7.4). Second line only when blocked: "Turned off in Windows settings" (then switching on lifts it) or "Windows refused: <reason>" |
| Window | Keep working in the tray | Switch, default on (off only for a debug build started with `MONOLITH_DEV_PORT`, plan R4) |
| Notify when | A chat needs you | Switch, default on; also drives the taskbar count |
| Notify when | A chat finished | Switch, default **off** (today on) |
| Notify when | A limit resets | Switch, default on |

When Windows itself has notifications off for the app, one line under the group label "Notify when": "Windows notifications are off for Monolith" `textMuted` 12.5 px and the ghost small button "Open Windows settings" (`ms-settings:notifications`). Without a registered app id (a build that was not installed) the line reads "Notifications work only in the installed app", no button; the switches keep their values.

### 2.6 Notifications

| Kind | When | Title | Body | Click |
|---|---|---|---|---|
| Needs you | a card opens, once per card, window not focused | chat name (only after a rename, else "Chat in <project>") | as today (tool, question, plan, server; never command, path or prompt) | window forward, chat, card |
| Finished | a turn completed, chat not working, no card, no agent/workflow/MCP/cloud task runs, CLI state not `running`, window not focused. Background commands no longer hold it back (bug B2) | chat name | Finished | chat |
| Limit reset | the moment the last refusing window of an account resets | account label | "The limit has reset" ("The Opus limit has reset" for a model window) | the chat that hit it last, else Inbox |

Focused window: no toast for the first two. For a limit reset: an in-app notice with the same words when focused. No text names another account or offers one. Toasts leave the Action Center at exit (three groups). Taskbar overlay: Inbox number on a disc in `attentionFill` #f0b03f, ink `onAttention` #1c1303, "9+" above 9.

### 2.7 Dialogs, tray, close, start

**2.7.1 Stop all** (dialog 520, radius 14, padding 22, gap 16, `card`, border `lineStrong`): title 19/600 "Stop all work in this chat?" or "Stop all running work?"; list of what stops (38 px rows: mark, title, project on the right in Inbox; max-height 280 scrolling); when some refuse, one line in `errorText`: "2 of 5 did not stop: <reason>"; right-aligned "Cancel" (ghost, focused) and "Stop all" (danger outline; "Stopping…" while it goes out). Esc and a click outside cancel. Nothing is written before the click.

**2.7.2 Quit** (same dialog form): "Quit Monolith?"; list of what would be lost: chats with their reason ("Works", "Needs you", "npm run dev", "Schedule 20:15") and unsaved files; "Cancel", "Stop and quit" ("Stopping…"). Chats whose process is only idle are not listed and do not ask.

**2.7.3 Tray.** Icon only while "Keep working in the tray" is on: the app icon; an amber dot top right while a chat needs the user. Tooltip "Monolith", "Monolith, 2 chats need you", "Monolith, working". Left click: show and focus the window. Menu: Open Monolith, Inbox, separator, Quit Monolith. Nothing in it answers anything. Close with the switch on: the window hides (browser pane with it, the main webview set invisible), shells and chats go on; the first time ever one toast "Monolith keeps working" / "Open or quit it from the tray." If the icon could not be created, closing behaves as with the switch off. Close with the switch off, and Quit: the quit flow.

**2.7.4 Start with Windows.** A value `Monolith` under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` = the quoted path of this executable; Windows' own "disabled" mark (`...\Explorer\StartupApproved\Run`) is read, and removed when the user switches it on here. The app opens normally. Debug builds use the value name `Monolith (dev)`.

### 2.8 Keyboard

Ctrl+J everywhere outside a terminal: next chat that needs you (oldest first, then around; opens chat and card; without one: opens Inbox). Today Ctrl+J is the composer's newline (`composer.ts:42`): Shift+Enter stays, Ctrl+J goes. Panel: Up/Down, Enter, Esc as above. No key for the Inbox itself; the palette has "Inbox", "Agents" and "Quit Monolith".

---

## 3. Remove

| What | Proof and what must change |
|---|---|
| `components/activity/{ActivityTab,TaskRow,ScheduledSection,RunningPopover,RunningList,RunningChip,ProjectRunning}.svelte`, `kinds.ts` | Importers: `chat/panel/tabs.ts:9`, `chat/header/slots.ts:12`, `sidebar/slots.ts:17-18`, `titlebar/slots.ts:7`, `statusbar/RunningItem.svelte:8`, `chat/rows/TurnFooter.svelte:17` (needs only a kind label: use `agents.kind.*`), tests |
| `components/activity/{ChecklistSection,ActivityLine,KeptNote}.svelte`, `lineText.ts`, `chat/StopConfirm.svelte` | Chat area decides: the checklist becomes its one line over the composer; KeptNote is not drawn (proposal in 7); StopConfirm's `tasks` action goes, `end` stays for the `backgroundWork` refusal |
| `components/InboxButton.svelte` | Only `titlebar/slots.ts:9` |
| `components/StatusBar.svelte`, `statusbar/{AccountsItem,AccountDetails,CliItem,RunningItem,StatusButton}.svelte`, `slots.ts`, `--statusbar-h` (`app.css:85`) | `AppShell.svelte:30,236`; `policy/PolicyBadge.svelte:13` uses `StatusButton`; `EditorItems`, `LspItem` need a new home (editor area) |
| `components/settings/NotificationsSection.svelte`, `SETTINGS_SECTIONS` id `notifications` | `settings/sections.ts:27`, `stores/ui.svelte.ts` |
| `activity/aggregates.ts` whole: `chatBackground`, `sumBackground`, `appBackground`, `runningEntries`, `liveRows`, `showsBackground` | Users: `ChatRow.svelte:16,41`, `layout/ChatTab.svelte:15,61`, `sidebar/slots.ts:71`, `stores/activity.svelte.ts:35,246-255`, `stores/index.ts:58` → `marks.ts`, `agents/model.ts` |
| `activity/model.ts`: `finishedTasks`, `flatten`, `TaskNode`, `runningTree`, `backgroundCounts`, `COUNT_ORDER`, `foregroundCalls`, `hasOutput`, `stopConfirms`, `BACKGROUND_LIMIT_MS` | Move what is needed to `agents/model.ts`; `lineState`, `canMoveToBackground`, `formatElapsed`, `taskFacts` stay for the chat rows (`ToolRow`, `SubagentBlock`) until the chat area drops them |
| `SessionActivity`: `kept`, `reveal`, `confirm.place`, `rowConfirm`, `outputOpen`, `checklistOpen`; `ActivityStore.{askStopAll,afterInterrupt,dismissKept,reveal,stopFromRow,cancelRowStop,openOutput,closeOutput,askToCancel}` | `ChatView.svelte:167-183` (reveal), `sessions.svelte.ts` `stopAll`, `interrupt` (`afterInterrupt`) |
| `lib/chats.ts` `chatCounts` (`inbox`, `background`), side bar "Background" item, palette `is:background` | `Sidebar.svelte:15,27,84-92`, `CommandPalette.svelte:148`, `palette.ts:87`, `palette.test.ts:72-73`, `chats.test.ts:54` |
| `attention/model.ts`: `needsYouCount`, `cliNotice`; `loginExpiry`, `headlineWindow`, `windowTone`, `windowShort` move to the accounts area | Users listed in 1.1 only |
| Settings keys `notifications.badge`, `attention.cliVersionSeen` (+ `settings.notifyBadge`, `cliVersionSeen`) | `settings.rs`, `settings.svelte.ts`, `CliItem.svelte`; stored values stay unread |
| IPC `attention_badge` | replaced by `attention_state` |
| i18n: all `activity.tab.*`, `activity.row.*` (but `stopping`), `activity.running.*`, `activity.count.*`, `activity.kept.*`, `activity.state.*`, `activity.checklist.*`, `activity.job.{askToCancel,asked,until,once}`, `activity.workflow.{phases,progressNote}*`, `inbox.*`, `attention.*` | Kept for the chat: `activity.origin.*`, `activity.held.*`, `activity.evicted*`, `activity.confirm.*` (end), `activity.job.{at,next}`, `activity.status.*`, `activity.tokens`, `activity.tools*` |
| Tests: `aggregates.test.ts`; Activity tab, popover and "Ask to cancel fills the draft" parts of `activity.test.ts`, `workflows.test.ts`; status bar parts of `c5.test.ts`; `chatCounts` in `chats.test.ts` | Replaced by 5.4 |
| Snapshot scenes `activity-tab/output/show-in-chat/stop/stop-all/ask-to-cancel`, `running-*`, `inbox*`, `status-bar*`, `settings-notifications`, `live-running*`, `live-attention-*` | Replaced by 8 |

## 4. Keep and restyle

Task registry, live set, coalesced progress, stop with the 10 s wait for the CLI's own end, output tail with its path guards, schedule model, workflow plan reader, card focus, toast text rules, taskbar overlay, single instance, quit through `app_quit`. Output tail moves from the row to the command view; planned phases to the workflow view; nested rows of an agent to its Steps; report to its view; Inbox from a popover to a page; "Run in background" (`session_background`) stays with the running call's row in the chat; limits and sign-in expiry to Settings › AI accounts and the account menu (accounts area).

---

## 5. Build, frontend

### 5.1 New modules

| File | Content |
|---|---|
| `lib/usage/tokens.ts` | `countOnce(u)`, `kTokens(n)`, `kTokens1(n)`, `class ChatTokens { models: {model, tokens}[]; total: number; turnCompleted(rows); main(messageId, model, usage); agent(toolUseId, messageId, model, usage) }`: `total` = last `modelUsage` sum + responses since then (last usage per message id); a new `modelUsage` replaces the base and clears the rest. Context's "Tokens by model" reads `models` |
| `lib/agents/model.ts` | Pure. `agentsView(session, cwd): AgentsView` (below), `nowLine(node)`, `stepsOf(node)`, `stoppables(view)`, `clock(ms)`, `FINISHED_MAX = 50` |
| `lib/agents/words.ts` | `nowText(line, t)`, `stepName(item)`, `askText(card, t)` (Inbox line 1) |
| `lib/attention/marks.ts` | `ChatMark`, `chatMark(item, live, unseen)`, `strongest(marks)`, `agentsWorking(live)` |
| `lib/attention/inbox.ts` | `needRows(chats, live)`, `runRows(chats, projects, live)`, `needsYouChats(...)`, `nextNeedsYou(current)` |
| `components/ui/StateMark.svelte` | 2.0 (primitives area may own it) |
| `components/agents/AgentsPanel.svelte` | `{ session, cwd, onscreen }`; switches list and the four views |
| `components/agents/AgentsStopAll.svelte` | Header slot button |
| `components/agents/{AgentList,AgentRow,AgentView,WorkflowView,CommandView,ScheduleView,StepRow,TaskOutput}.svelte` | 2.1, 2.2. `AgentRow { level, bars: boolean[], last, node, onopen }` draws the tree line with spans, no SVG |
| `components/agents/StopAllDialog.svelte` | `{ title, rows, onstop: () => Promise<StopResult>, onclose }` |
| `components/inbox/InboxView.svelte`, `InboxRow.svelte` | 2.3 |
| `components/settings/general/{WindowRows,NotifyRows}.svelte` | 2.5 |
| `stores/windowOptions.svelte.ts` | `autostart: {on, blocked} \| null`, `keepInTray`, `notifications: 'on' \| 'offInWindows' \| 'unsupported'`, `load()`, setters |

```ts
type AgentState = 'working' | 'needsYou' | 'done' | 'failed' | 'stopped';
interface AgentNode { key: string; taskId: string | null; callId: string | null;
  kind: 'agent' | 'workflow' | 'mcp' | 'remote' | 'other'; title: string; type: string | null;
  state: AgentState; stopping: boolean; tokens: number | null; model: string | null;
  startedAt: number; endedAt: number | null; durationMs: number | null;
  prompt: string | null; report: string | null; error: string | null;
  parent: AgentNode | null; children: AgentNode[] }
interface CommandNode { key; taskId; callId; kind: 'command' | 'watcher'; command: string; state; startedAt; endedAt; stopsAt: number | null; stopping }
interface ScheduleNode { key; job: ScheduledJob; title: string; prompt: string | null }
interface AgentsView { working: AgentNode[]; background: (CommandNode | ScheduleNode)[]; finished: (AgentNode | CommandNode)[]; busy: boolean }
```

`agentsView` merges the task registry (not ambient, not `web-fetch`), the rows of the CLI's live set the registry does not know (`stop_task` takes those too), and the timeline's `SubagentItem`s of any depth that have no task (joined by call id; parent by `parentTaskId`, else by the parent call). A foreground command (`background: false`) is never listed. A child whose parent ended becomes a root; a cycle too. `key` = task id, else call id.

### 5.2 Changes

- `stores/activity.svelte.ts`: `BackgroundTask` gains `prompt`, `model`, `error` (`taskUpdated.error`, not kept today), `report` (bool), `retry` (from `toolProgress` with a `taskId`, which no store reads today; cleared by the next progress); `agentUsage: ReadonlyMap<callId, {model, context, output}>` from the new event; `stopMany(session, taskIds): Promise<{ sent: number; failed: number; error: CommandError | null }>` (refusal `unknownTask` counts as done); `cancelSchedule(session, job)` sends through `ctx.send`; `askedToCancel` map. Doc comment rewritten.
- `stores/sessions.svelte.ts`: `stopWork(id)` (composer's Stop, proposal in 7), `stopAllRunning(rows)`.
- `chat/events/tasks.ts`: parse `prompt`, `report`; `chat/events/usage.ts`: `agentUsage`, `usageUpdated.{messageId, usage}`; `chat/events/conversation.ts`: `turnCompleted.modelUsage`. `timeline.svelte.ts`: `tokens = new ChatTokens()`; keep `structured` of a background launch on `SubagentItem.launch`.
- `stores/attention.svelte.ts`: `running` → `agentsRunning` (no commands); `syncBadge` → `sync(needsYou, working, unsaved)`; `openNext()`; `onLimitReset`.
- `stores/ui.svelte.ts`: `agentKey: { chatId, key } | null`, `openAgents(chatId, keys?)`, `openInbox()`. `stores/window.svelte.ts`: no new event needed (the hidden webview reports `visibilitychange`, 6.5).
- `AppShell.svelte`: the count effect calls `attention.sync(needsYouChats(...).length, anyWorking, unsavedFiles)`; `limit-reset` listener; quit listener answers at once when nothing would be lost.
- `QuitDialog.svelte`: 2.7.2; flushes autosave (`files.flushAll`) and lists unsaved files before it answers.
- `keys.ts`: `nextNeedsYou` = Ctrl+J; `composer.ts:42` drops its newline.
- `dev/mocks`: flag `agents` (the reference's a1-a5, dev server, schedule, finished one), `inbox` (two waiting, three running chats in three projects); `attention.ts` mocks `state`, `status`.

### 5.3 i18n

New area `agents.` (panel, views, now words, dialog), `inbox.` (rewritten; today a prefix of `en/app.ts`, moved to its own file, `areas.test.ts`), `mark.`, `notify.`, `window.` (settings rows), `quit.` (rewritten). Text exactly as in section 2.

### 5.4 Tests

`lib/usage/tokens.test.ts` (once-counting against b1-main, b2-resume and b3 numbers; live part cleared by the next `modelUsage`), `lib/agents/model.test.ts` (tree, orphans, cycle, foreground agent without task, nested depth 3, failed/stopped, token precedence, now lines, stop order, command timeout), `lib/agents/panel.test.ts` (render list/one/command/schedule/empty/loading/error, Stop writes only on the click, "Stopping…" until `taskEnded`, 10 s fallback), `lib/attention/inbox.test.ts` (rows, texts, order, one row per chat, a chat in both states once, Ctrl+J cycle, badge equals rows), `lib/attention/marks.test.ts`, `attention.test.ts` (dev server no longer blocks "finished"; limit notice), `c5.test.ts` (Agents, Inbox, toast and notice name no other account and offer none).

---

## 6. Build, backend

### 6.1 Adapter (`crates/monolith-adapter-claude`)

| Change | Where |
|---|---|
| Event `agentUsage` (`Other`, stored): `{ toolUseId, agentId, messageId, model, usage{input,output,cacheRead,cacheWrite} }`, once per (parent call, message id), bounded set of 512 | `stream/assistant.rs`, branch `parent.is_some()` |
| `usageUpdated` payload gains `messageId` | `assistant.rs:46-66`, its two callers |
| `taskStarted` gains `prompt` (cleaned, 2000 bytes) | `tasks.rs` `task_started` |
| `taskEnded` gains `report` (`summary_is_report`) | `tasks.rs` `task_notification` |
| Tests beside each; `conformance.rs` kinds per frame key updated | |

Codex contract (names found in the shipped binary; shapes to be confirmed by that area): the Codex adapter emits the same events. Agents: `collabAgentToolCall {senderThreadId, receiverThreadIds, prompt, model, agentsStates}` and `subAgentActivity {agentThreadId, agentPath}` → `taskStarted/Updated/Ended` (`taskId` = agent thread, `parentTaskId` = sender's); `thread/tokenUsage/updated` of that thread → `agentUsage` and `taskProgress`; `thread/backgroundTerminals/list` → `backgroundTasksChanged` with `kind: shell`, `.../terminate` → stop; `turn/interrupt` on the agent's thread → stop; `account/rateLimits/updated` → `rateLimitUpdated` (`rejected` at 100 %). The session registry must hold a provider-neutral handle with `stop_task`, `task_output`, `background`, `interrupt`, `close_facts` (today `LiveSession.chat` is Claude's `ChatSession`).

### 6.2 Attention commands (`notifications.rs`)

| Command | Args → result | Errors |
|---|---|---|
| `attention_notify` | unchanged (`needsYou`, `finished`) | unchanged |
| `attention_state` | `(needsYou: u32, working: bool, unsaved: u32) -> null`: overlay (0 while `notifications.needsYou` is off), tray icon and tooltip, and what the quit flow must ask about | none |
| `attention_status` | `() -> { notifications: "on" \| "offInWindows" \| "unsupported" }` (`ToastNotifier.Setting`) | `platform` |
| `open_windows_settings` | `(page: "notifications" \| "startupApps") -> null`, fixed `ms-settings:` addresses only | `platform` |

Event `limit-reset { profileId, label, window: string \| null, sessionId: string \| null }`; `attention-activated.sessionId` becomes nullable (null opens the Inbox); event `open-inbox` (tray menu). Toast groups `monolith.needsYou`, `monolith.finished`, `monolith.limit`; `clear_on_exit` covers all three. Overlay colours as in 2.6. The rule test "a click reaches no answer path" stays.

### 6.3 Limit watch (`limits.rs`, new)

`remember_limits` (sessions/usage.rs) also calls `rt.limits.note(profile, &limits, session)`. `blocked_until(limits, now)`: general windows (`five_hour`, `seven_day`, unknown ones; never `overage*`) with status `rejected` and a future `resetsAt` → the latest; model windows (`seven_day_opus`, `seven_day_sonnet`, `model_scoped`) each on their own unless the general block lasts longer. Armed per account and kind with the last session; a newer report that is not `rejected` disarms silently. One task checks every 30 s by the wall clock while something is armed (sleep safe). At start it arms from the stored records. Due: setting on → toast when the window is not focused; the event always. Nothing is written to any CLI. Pure functions tested with a fake clock.

### 6.4 Autostart (`autostart.rs` + `platform/`)

`autostart_get() -> AutostartView { on: bool, blocked: null | "windows" }`, `autostart_set(on) -> AutostartView`; errors `platform` (reason), `unsupported` off Windows (typed, ADR 0019). `platform::windows`: `registry_string`, `registry_binary`, `set_registry_string`, `delete_registry_value` (HKCU only, fixed keys). Pure `view_of(run, approved, exe)`: on = the value's path equals this exe (case-insensitive) and the approved bytes do not start with an odd number. Tests use the pure functions and a fake; no test writes the registry. `windows/installer-hooks.nsh`: `NSIS_HOOK_PREUNINSTALL` deletes the `Monolith` value unless `$UpdateMode` is 1.

### 6.5 Tray and close (`tray.rs`, new)

- Cargo: `tauri` gains `tray-icon`. `capabilities/default.json`: replace `core:default` by `core:app:default`, `core:event:default`, `core:image:default`, `core:path:default`, `core:resources:default`, `core:webview:default`, `core:window:default`, so the new menu and tray plugin commands are not opened to the page (the UI uses `core`, `event`, `window` only).
- `TrayIconBuilder::with_id("main")`, icon from `app.default_window_icon()` with the amber dot drawn in code (pure fn, tested), `show_menu_on_left_click(false)`; menu ids `open`, `inbox`, `quit`. `apply(app, on)` creates or removes it at start and when the setting changes (`settings_set`, `ipc/app.rs:58`, already applies one key after saving; it takes the `AppHandle` too).
- `keeps(app)` = setting on, icon exists, `quit_confirmed` false. `lib.rs` `CloseRequested`: `keeps` → `prevent_close`, `hide_main`; else `quit::request`.
- `hide_main`: `window.hide()`, main webview `SetIsVisible(false)` (window.rs, so the page's `visibilityState` follows and its polling stops), `browser.window_hidden(true)`, first-time toast (`window.trayNoticed` in the store). `show_main`: unminimize, show, focus, `SetIsVisible(true)`, `browser.window_hidden(false)`, overlay applied again (Windows drops it with the taskbar button). Used by tray, toast click and the second instance. Menu `inbox` emits `open-inbox`.
- Settings: `window.keepInTray` (bool, default `!cfg!(debug_assertions)`), `notifications.limitResets` (bool, default on), `notifications.finished` default off; remove `notifications.badge`, `attention.cliVersionSeen`.

### 6.6 Quit (`quit.rs`) and second instance (`instance.rs`)

- `busy_sessions(rt)`: chats whose `close_facts()` says not `may_close()` (a starting process counts as busy), with `busy: ["turn" | "card" | "background" | "watcher" | "schedule" | "cli"]` from `held_by()` and the facts. Idle processes no longer ask.
- `request(app, rt)`: every quit goes through the UI: `quit-requested { sessions }`. The window is shown first only when there is something to ask (a busy chat, or `unsaved > 0` from the last `attention_state`), so a quiet quit from the tray does not flash it. The UI flushes autosave and answers `app_quit(true)` at once when the list is empty and nothing is unsaved, else it shows 2.7.2. No answer in 3 s: exit when no chat is busy and nothing was unsaved, else the window is shown and stays.
- A hidden window must be shown by its own process: tao keeps its own visible flag, so `ShowWindow` from the second process would leave it wrong. First instance: a thread waits on the named auto-reset event `Local\monolith-show-<hash of the data root>` and runs `show_main` on the main thread; second instance: `AllowSetForegroundWindow(pid)`, `SetEvent`, then today's `focus_main_window` only if the event does not exist. The event can only bring the window forward.

Rust tests of 6.2-6.6: toast text of a limit (account label and window only), `blocked_until` (general over model, overage ignored, reset in the past), disarm on `allowed`, arm from stored records, fires once; `view_of` table; tray icon pixels with and without the dot; `keeps` without an icon is false; `busy` list per `CloseFacts` field; a quiet quit asks nothing; the show event name differs per data root; the settings whitelist.

### 6.7 fake-claude

Prompt word `agents`: two background agents ("Trace how a session starts" on the Sonnet id with two nested children on the Haiku id, "Check resize callers"), each 5 tool steps with `parent_tool_use_id`, `agent_id`, `model`, `usage`, a `task_progress` per step (`FAKE_CLAUDE_AGENT_STEP_MS`, 400), end with `summary_is_report: true`; combines with `bgshell`, `cron`. Runtime tests: usage once per message with its model; prompt and report kept; stop of a parent ends its children in the registry.

### 6.8 Docs

`docs/design/activity.md` UI sections → this spec; `attention.md`: status bar gone, tray, autostart, limit watch added; new ADR "Lifetime in the tray and start with Windows" (registry value, named event, close semantics) and the notes in ADR 0003 for both; `portability.md` §2 rows for tray, autostart, show event.

---

## 7. Shared files and order

| Hot spot | With | Agreement |
|---|---|---|
| `stores/ui.svelte.ts`, `AppShell.svelte`, right panel host | Shell | Registry entry `agents: { label, icon, View: AgentsPanel, Action: AgentsStopAll, busy: (live) => boolean }`; tab kind `inbox`, temporary, never stored; palette entries |
| `Sidebar.svelte`, `ChatRow`, `ProjectRow`, `TabStrip`, `ChatTab`, `StateIcon` | Shell | All marks from `chatMark`/`strongest`; a chat that needs the user is always listed; `StateIcon` is deleted |
| `chat/timeline.svelte.ts`, `chat/events/*`, `ChatView.svelte`, `SubagentBlock`, `TurnFooter`, composer | Chat | "Started agents" row calls `ui.openAgents(chatId, keys)`; `ToolDetails` usable outside `ChatView` (path links: extract ChatView's `setChatPaths` setup into `provideChatPaths(chatId)`); Ctrl+J; proposal: the composer's Stop stays while agents run (first press ends the turn, the next one stops the agents), which replaces KeptNote |
| Permission card title | Chat | `askText` is the one source of "Run <command>?" |
| "Tokens by model", Usage | Context | `timeline.tokens.models` |
| `attention/model.ts` limit and expiry helpers, `profile.limits`, account menu rows | Accounts | Moved, not copied; LimitWatch reads the same record |
| `settings.rs`, `settings.svelte.ts`, General section | Settings | Rows of 2.5 as components; keys of 6.5 |
| `lib.rs`, `ipc.rs`, `ipc/acl_commands.rs`, `bindings.ts`, `capabilities/default.json`, `Cargo.toml` | all Rust areas | Append in own blocks; bindings regenerated by the integrator |
| Session registry handle | Codex | 6.1 trait |
| Browser `window_hidden` | Browser | Same effect as `window_minimized` |
| `scripts/ui-snapshot.mjs`, `i18n/en/*`, `app.css` | all | Own scene names `agents-*`, `inbox-*` |

Order: rename (done) → tokens and primitives (StateMark, card group, dialog, buttons) → AI-1 → shell (panel host, tabs, side bar) → AI-2 and AI-4 in parallel → AI-3 → chat's "Started agents" and Ctrl+J.

## 8. Work packages

| Id | Scope and files | Acceptance | Depends | Size |
|---|---|---|---|---|
| **AI-1 Agent facts and tokens** | 6.1, 6.7; `lib/usage/tokens.ts`, parsers, `ChatTokens`, `BackgroundTask` fields; bugs B2, B5, B7-B10 | Fixtures b1/b2/b3: chat tokens equal `input+cacheWrite+output` of `modelUsage`; b3's agent has model "Haiku 5.5" and 20.6k; a reload keeps a running agent's tokens; "finished" comes while a dev server runs; gate green | none | M |
| **AI-2 Agents panel** | 2.0-2.2, 2.7.1; `lib/agents/*`, `components/agents/*`, removals of the Activity tab and popover | Scenes `agents-list`, `agents-one`, `agents-command`, `agents-schedule`, `agents-workflow`, `agents-empty`, `agents-loading`, `agents-error`, `agents-stop-all` match the reference at 1440×900 in both themes; fake-claude `agents bgshell cron`: live tree, steps, Stop ends a parent and its children; 20 agents at 50 ms progress: rAF p95 under 8 ms; nothing under 12 px | AI-1, primitives, shell panel host, chat's `ToolDetails` outside ChatView | L |
| **AI-3 Inbox and marks** | 2.3, 2.4, 2.8; `lib/attention/{inbox,marks}.ts`, `components/inbox/*`, side bar badge, palette; removals of InboxButton, status bar, `is:background` | Scenes `inbox-list`, `inbox-empty`, `inbox-loading`, `inbox-error`, `inbox-stop-all`; badge = number of rows in Needs you = taskbar number; a click lands on the card; Ctrl+J cycles; Stop all ends every listed turn and agent and no dev server; an idle chat with a running agent spins in side bar, tab and Inbox | AI-1, AI-2, shell | M |
| **AI-4 Notifications, tray, start with Windows, quit** | 2.5-2.7; 6.2-6.6; settings rows, QuitDialog, docs, ADR | Installed build: close hides, tray click and a second start bring it back, toast click works from the tray, overlay returns; quit lists only chats that would lose work and unsaved files; switch writes and removes the Run value, shows Task Manager's "disabled"; limit toast fires once at the latest reset and after a restart; no toast or notice names another account; ACL tests green with the narrowed capability; `deny` green | Settings window for the rows (backend first) | L |

## 9. Bugs and risks

Audit items of this area, checked again:

| Audit item | Result |
|---|---|
| "Background" means two sets | Confirmed: `chats.ts:113` counts status `background`, which structured chats never set, so the side bar item and `is:background` (`palette.ts:87`) are dead; `aggregates.ts:177` counts tasks. Both go (3) |
| A chat waits and is not listed | Confirmed: `chats.ts:91-95` slices to five by activity. Shell fixes the list; `needsYouChats` never slices |
| Archive in one click, dead items, light theme tab | Other areas |

Found here:

| # | Where | Problem |
|---|---|---|
| B1 | `attention/model.ts:17` | The Inbox number counts cards, not chats; the design counts chats |
| B2 | `stores/index.ts:58` with `stores/attention.svelte.ts:104` | "Finished" waits for every background task, commands included: a chat that started a dev server never reports that it finished |
| B3 | `quit.rs:57` | Idle chats with a living process count as running, so quitting asks although nothing is lost |
| B4 | `instance.rs:85-130` | Restores only a minimized window; a hidden one (tray) would not show, and showing it from the second process would break tao's own state |
| B5 | `timeline.svelte.ts:862-866` | The launch result of a background agent (model, id facts) is thrown away |
| B6 | `components/activity/TaskOutput.svelte:23` | Refresh is tied to `ui.panelTab === 'activity'`; it would stop for good with the new panel |
| B7 | `assistant.rs:76` | Model and usage of every subagent response are dropped |
| B8 | `tasks.rs:159`, `tools.rs:55` | A long prompt is lost twice: the call's input is replaced by its size, the task's copy is not kept |
| B9 | `activity/model.ts:19,268` | "Stops at" is always start + 30 min; a call's `timeout` (up to 2 h) moves it |
| B10 | `chat/events/conversation.ts` (`turnCompleted`) | `modelUsage` is sent and stored, the UI never reads it |
| B11 | `activity/model.ts` `foregroundCalls`, `activity.svelte.ts` `backgroundRunning` | Foreground agents below the main thread are invisible and "Stop all" skips them |
| B12 | `ipc/acl.rs`, `capabilities/default.json` | `core:default` would open tray and menu commands to the page as soon as `tray-icon` is on (6.5) |
| B13 | Quit | Unsaved files in explicit-save mode are lost without a question: the window closes as soon as no session runs (`lib.rs` `CloseRequested`) |

Risks: (R1) `task_progress` cadence, `stop_task` on nested agents, workflows and MCP tasks, and frames of depth 2 were never captured from the real CLI; the UI works without them (agentUsage, 10 s rule, "No steps yet") and V2 must record them. (R2) Timers in a hidden webview are throttled: everything time-critical is in Rust or event driven. (R3) Tray icons can be hidden in the overflow area: the first-time toast says where the app went. (R4) Toasts of a release build that was not installed do not show (the AppUserModelID comes from the installer's shortcut): `attention_status` says so. (R5) Explorer restarts: `tray-icon` re-adds its icon; checked by hand. (R6) Cancelling a schedule depends on the agent doing it; the row stays until `scheduleChanged` drops it. (R7) Many parallel agents: rows are keyed and second lines derive from the last child only; keep the perf scene. (R8) A chat whose only work is a dev server shows no mark and is not in Running by design; the Agents button of that chat and the quit dialog show it.
