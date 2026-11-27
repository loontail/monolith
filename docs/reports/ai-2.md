# AI-2 Agents panel

Branch `task/ai-2` (slot s9): `task/ch-1` 0ea6fddc and `main` 5314e26a merged (early review, step 1, below); built on `main` ccfbb606 with `task/sh-2` 58d5c9d3 and `task/ch-1` 175d9a42. Spec: [agents-inbox.md](../design/redesign/agents-inbox.md) 2.0-2.2, 2.7.1, 5, 8 (AI-2). No Rust, IPC or dependency change.

## Built

- **Model** `lib/agents/model.ts` (pure): `agentsView` joins the task registry (not housekeeping, not page fetches), what only the live set names (Stop takes it) and the turn's own subagents of any depth without a task, into Working (tree by `parentTaskId`, else by the call that started it; orphans and cycles start the tree), Background (commands, watchers, then schedules) and Finished (newest first). `nowLine`, `stepsOf`, `treeRows`, `subtree`, `stoppables`, `agentTime`, `agentsBusy`, `callTimeout`/`commandStopsAt` (moved from `activity/model.ts`, deleted). Words: `lib/agents/words.ts`, area `agents.` in i18n.
- **Views** `components/agents/`: `AgentsPanel`/`AgentsBody` (states, Esc, focus back to the row, "Started agents" marks rows 1.2 s), `AgentList` (CardList, ItemRow, KidList, KidRow, the tree line), `AgentView` (agent and workflow: facts, Task, Phases, Steps with the chat's `StepDetails`, Report, Stop), `CommandView` + `TaskOutput`, `ScheduleView`, `StepRow`, `StopButton`, `StopAllDialog`, `AgentsStopAll` (header). Registry: view, action and the button's mark.
- **Store** (`stores/activity.svelte.ts`): `stopMany` (unknown tasks count as stopped), `stopErrors` per task (10 s rule), `readOutput`, `cancelSchedule` (the user's own visible message; "Asked to cancel" until the job goes or 60 s), `askedToCancel`; timeline `agents`; `ui.showAgent`.
- **Removed** (grep-clean): `components/activity/*`, `shell/panels/AgentsPanel` and `agentsMark`, `activity/model.ts`, `activity.test.ts`, `stopFromRow`, `rowConfirm`, `askStopAll`, `sessions.stopAll`, the `tasks` Stop action, open/close/refresh output, `askToCancel`, `withCancelMessage`, 72 `activity.*` keys and `stop.tasks.title`, four `ui-debt.json` entries (max 160), the `activity-*` scenes.
- **Mocks and scenes**: the world of the picture gets correct nested root calls, the check as a CronCreate call, Stop and the dev server's output, flags `ref-workflow`, `attach-slow`, `attach-failed` (ref); `scripts/ui/agents.mjs` rewritten; `live-agents`, `live-workflows` on the new panel.

## Checked

| What | Result |
|---|---|
| `scripts/check.ps1 -Fast` (after both merges) | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop bindings` (after both merges) | up to date |
| `pnpm -C apps/desktop test` | 2134 and 92 passed |
| `node --test scripts/*.test.mjs` | 73 passed |
| New tests | `agents/model.test.ts` (18: tree, orphans, cycle, depth 5 capped at 3, live-only rows, never a page or the turn's command, states and reasons, now words, steps, Stop order, `stopMany`, 10 s rule, chat Stop), `components/agents/agents.dom.test.ts` (6: keys, Esc and focus, states, Stop only on the click and children first, output read for the click, schedule cancel once, Stop all asks and writes nothing before the click); `facts`, `workflows`, `c5` moved to the panel |
| `ref:work`, `ref:one`, `ref-light:*` (Vite dev mocks) | pass `sizes.mjs` (rows 56/34/38, facts and steps 36, Stop 32); looked at beside the pictures: same but the data notes below |
| `agents-list/one/command/schedule/workflow/empty/loading/error/stop-all` (+ `-light`), `agents-stop-all-done`, `agents-stop`, `agents-keys`, `agents-started` | all pass; looked at |
| `perf-agents` (20 agents, progress every 50 ms) | a frame's work p95 2.7 ms, frame interval p95 6.2 ms (budget 8) |
| Running app, fake-claude `agents bgshell cron` (1620, 9312, `FAKE_CLAUDE_AGENT_STEP_MS=1500`) | live tree (parent "Waiting for 2 agents", its two children), steps coming in, Stop of the parent ends it and both children (three rings in Finished), dev server runs on, its output read; `live-workflows`: workflow view with phases, cron cancelled by the user's message |

Found and fixed by these: a chat started in this run never counts as "loaded" and the panel said "Loading…"; rows without a second line did not say "Stopping…"; the reference mock put nested agents' usage under the parent's call (10k read 11k).

## Deviations

1. `WorkflowView` is `AgentView` with the workflow's cards; `AgentRow` is the primitives' `ItemRow`/`KidRow` with `treeRows`; `clock` is the chat's `formatSpan`. `askText` (Inbox line 1) is left to AI-3.
2. Steps list a nested agent as "Agent <title>" (spec 2.2); the `one` picture shows only the five tool calls of the same agent.
3. Stop of an agent sends Stop to what it started first, then to it (the CLI does the same; a task it no longer knows counts as stopped).
4. A watcher alone does not spin the Agents button (spec: "command"; SH-2's test). An MCP step's target is its server.
5. Loading and error show only while the chat has nothing yet, as the chat view does.
6. `copied` is exported from `components/ui` for the output's copy button.
7. Frame budget measured as the work of a frame (rAF start to after its picture); headless Edge runs rAF faster than 60 Hz.

## Not verified

- The real CLI (V2): `task_progress` cadence, `stop_task` on nested and foreground agents, frames of depth 2.
- Screen readers, forced colours, 125 %/200 % scaling of the panel; the light theme in the running app.

## Follow-ups

- AI-3: `askText`; the Inbox's "Stop all" can use `StopAllDialog` (`place` = project) and `stopMany` per chat.
- Home start (`stores/home.svelte.ts`) never sets `loaded`: a new chat looks unread to anything that asks.
- `live.mjs` `openLatestChat` misses the side bar right after a reload (needs `--wait`); the first `ref:` scene of a cold Vite run fails its sizes.

## Early review, step 1

Finished the stopped merge of `task/ch-1` (two test files had conflicts: `workflows.test.ts` keeps CH-1's Checklist-setting test beside the panel's, `c5.test.ts` scans `agents/*` and SH-3's shell files with at least 44 files), then merged `main` and the newer `task/ch-1` tip (both docs only). Nothing of this package waited for a dependency; CH-1's `StepDetails`, the primitives and the panel host fit as they are. No Rust, IPC or binding change.

Fixed: one agent's, command's or schedule's view showed "Stop all" in the header; spec 2.2 and the `one` picture have none (the view has its own Stop). DOM test added.

| What | Result |
|---|---|
| `scripts/check.ps1 -Fast` (final tree) | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop bindings` | up to date |
| `pnpm -C apps/desktop test` (after the merges) | 2579 and 92 passed |
| `components/agents` after the fix | 7 passed |
| `agents-*`, `ref:work`, `ref:one`, `ref-light:work`, `ref-light:one` (Vite dev mocks, 1590) | all pass; looked at beside the pictures: as before the merge, `one` now without "Stop all" |

## Review fixes

Merged the newer `task/ch-1` (with `main` up to `a3a44263`, then a docs commit); no conflicts. 15 findings checked against the code and the reference, all confirmed; 14 fixed as proposed, one (Stop and Cancel keeping the focus) the other way the finding offered:

- "Cancel this schedule" works again after its minute: the store ends an ask after `CANCEL_ASKED_MS` (a later ask keeps its own minute); the view reads the store and has no clock.
- The 10 s Stop fallback says "It did not stop" for a task only the live set names while the set still lists it.
- `agentsBusy` counts a subagent a task stands for by its task alone, and no page fetch: the Agents button spins only for what the panel lists. One rule (`listed`) serves both.
- Plain words: "Running" only for Bash and PowerShell, "Searching for" only for Grep; TaskOutput, KillShell, Monitor, ToolSearch, LSP read "Using <name>".
- "Stop all" leaves out what stops already (it goes once everything stops) and its dialog lists the panel's order; `stopOrder` keeps children first for the Stops.
- A step is 36 px with its divider; the state line's ring stands at the title's edge, the words 8 px after it; a stopping command keeps 38 px ("Stopping…" where the number stands).
- An agent that ended without calls has no Steps card.
- The focus stays in the panel: Stop and Cancel hand it to "All agents" before they disable or go, a vanished item returns to the list with the focus on a row, "Show all" focuses the first row or step it shows (the Task its text).
- `TaskOutputState.at` and `.final` are gone. The `both()` scenes resize to 1440 x 900; `one` now measures the second step and the state's words.

Deviation: Stop and "Cancel this schedule" keep the real `disabled` (the design system's disabled look) and move the focus to "All agents", instead of `aria-disabled`: the primitives take no look classes from outside (`monolith/ui-classes`), and neither `why` (a tooltip) nor `busy` (a spinner over the words) is "Stopping…".

| What | Result |
|---|---|
| `scripts/check.ps1 -Fast` (final tree) | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop bindings` | up to date |
| vitest `activity`, `agents`, `components/agents`, `components/shell`, `stores`, `chat/activity`, `quit` | 30 files, 429 passed (then 12 of `components/agents` with the Finished test) |
| `ref:one`, `ref:work`, `ref-light:*`, `agents-*` both themes, `agents-stop-all-done`, `agents-stop`, `agents-keys` (Vite dev mocks, 1590) | all pass their sizes; looked at beside the pictures |
| Edge, keys on Stop this agent, Stop this command, Cancel this schedule | the focus is on "All agents" at 80 ms and after; Esc shows the list |

## After the dependencies landed

AI-1, SH-2 and CH-1 are on `main`. Merged `main` cc2d8ad7 (CH-1 as it landed, which adds nothing since this branch's last merge of `task/ch-1` but merges of main; FE-2, GP-3, GT-4), then 16cb2b64 (FE-4).

- One conflict, `shell/registry.ts` (imports): the Files panel is FE-2's `files/FilesPanel`, `panels/marks` gives `contextMark` only (`agentsMark` stays deleted), the Agents line stays this package's beside FE-2's `tip`. The comments of `PANELS` and `panels/state.svelte.ts` name only CT-1 now: the Agents panel is its own area.
- `ui-debt.json`: `main` lowered `max` to 73 with the four `components/activity` files still listed; they are deleted here, so `max` is 69 (`scripts/ui-debt.test.mjs`).
- Nothing of the panel had to change: CH-1's `StepRow`/`StepDetails`, SH-2's panel host (`RightPanel` with FE-2's tooltip of the name; the Agents panel has none) and AI-1's fields fit as they are. No Rust or IPC change; `bindings.ts` is up to date.
- Nothing of this package had waited for a dependency. CH-1's report lists "reveal from the Agents panel's own rows (AI-2)" as waiting: agents-inbox 2.1 and 2.2 draw no way from the panel into the transcript, and section 3 removes the Activity tab's "Show in chat" with `SessionActivity.reveal` and `ActivityStore.reveal`. The panel therefore calls no reveal, and `sessions.reveal(id, { key })` has no caller but `chat/reveal.dom.test.ts` (follow-up below).

| What | Result |
|---|---|
| `scripts/check.ps1 -Fast` (after both merges) | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop bindings` (after both merges) | up to date |
| `pnpm -C apps/desktop test` | 2846 of 2847 with the gate running beside it: `browser/face.dom.test.ts` timed out at 5 s and passes alone (24); viewers 93 passed. Before `cargo build -p fake-lsp` the slot's stale binary failed `lsp/e2e.test.ts` (FE-2's references); rebuilt, 19 pass |
| `node --test scripts/*.test.mjs` | 79 passed (after the `max` fix) |
| `agents-*` both themes, `agents-stop-all-done`, `agents-stop`, `agents-keys`, `agents-started`, `ref:work`, `ref:one`, `ref-light:work`, `ref-light:one` (Vite dev mocks, 1590), after each merge | all pass their sizes; looked at beside the pictures: as before |

Follow-ups added: `sessions.reveal(id, { key })` (CH-1) is for the chat area to keep as an API or remove; if the panel should lead into the transcript, the design has to draw where (agents-inbox 2.2).

## Integration on main 3d9f7f6b

Merged `main` 9c861235 (AS-3), 6723427e (GP-4) and 3d9f7f6b (CH-4); the first two without conflicts. CH-4 had three:

- `ui-debt.json`: both sides deleted files from the list (CH-4 `accounts/TerminalDialog` and `TerminalItem`, this package the four `components/activity` files): none of them stays, `max` is 57.
- `docs/design/activity.md`: the UI section stays this package's (the Agents panel in place of the Activity view); its "Stop chat" line takes CH-4's (the chat menu has no Stop; Archive ends the process after its own question).
- `scripts/ui/agents.mjs`: the panel's scenes stay; `activity-stop-chat` and `chat-bg-stop-chat` go with the menu's Stop (CH-4), and `openChatMenu` leaves the imports.

No Rust, IPC, migration or ADR of this package; `bindings.ts` is main's.

| What | Result |
|---|---|
| `scripts/check.ps1` (full) on the final tree | 12 passed, 0 failed, 0 skipped |
| `scripts/check.ps1` (full) after AS-3, then after GP-4 | 12 passed each |
| `scripts/check.ps1` (full) on 16cb2b64 before them | 10 passed; `cargo-test` and `js-test` failed on three timing tests of other areas under the machine's load (below); `-Only cargo-test,js-test` then passed both |
| `agents-*` both themes, `agents-stop-all-done`, `agents-stop`, `agents-keys`, `agents-started`, `ref:work`, `ref:one`, `ref-light:work`, `ref-light:one`, `chat-live-line` (Vite dev mocks, 1590), after the CH-4 merge | all pass; `ref:work` looked at beside the picture: the panel as drawn |

Flaky under load, each passed alone three times (recorded, not changed):

- `monolith-workspace` `tests/watch.rs` `batches_are_throttled_and_bursts_collapse_to_folders` ("no collapsed batch": the 3000 writes took 14 s, so no 100 ms window held more than 256 paths); the second time after SH-4's report.
- `lib/browser/pane.dom.test.ts` "hides the window after 150 ms without a picture": the click took longer than the 150 ms cap, so the slot was already hidden when the test looked.
- `lib/components/browser/face.dom.test.ts` "maps Block and Allow, with Remember, to the four answers": 5 s timeout (seen once before, above).

## Integration on main 87b37bc0

Merged `main` c4643684 (BR-4) and 87b37bc0 (STATUS only). One conflict:

- `ui-debt.json`: both sides deleted files from the list (BR-4 `LinkDialog` and `browser/BrowserProfiles`, this package the four `components/activity` files): none of them stays, `max` is 55.

`scripts/ui/live.mjs` merged by itself (BR-4's browser scenes beside `live-agents` and `live-workflows`). BR-4 touched no file of this package's components or store; `bindings.ts` is main's.

| What | Result |
|---|---|
| `scripts/check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop` | 659 passed (bindings up to date) |
| `pnpm -C apps/desktop test` | 2941 and 93 passed |
| `node --test scripts/*.test.mjs` | 79 passed |
