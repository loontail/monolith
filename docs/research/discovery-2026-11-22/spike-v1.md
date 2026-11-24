# Verification spike V1: the real CLI over stream-json (W2-02, 2026-11-24)

The first check of Dardanus against the real Claude Code CLI, as planned in
[roadmap.md](roadmap.md) W2-02. It answers the open questions of the earlier packages and lists
what to fix. No product code changed here; fake-claude's defaults did where the real shape is
now known.

## Setup

| | |
|---|---|
| CLI | **2.1.331** (native, Windows), the installed version; the product's `VERIFIED_CLI_VERSION` says 2.1.330 |
| Profile | `spike-a` through `scripts\clean-env.ps1 -ProfileId spike-a -Harness`; `apiKeySource` was `none` in every init |
| Harness | [spikes/stream-probe/](../../../spikes/stream-probe/): the product's `STREAM_FLAGS` plus the dev `--settings` guard; scripts in `scripts/` |
| Fixtures | `fixtures/claude/2.1.331/stream/*.ndjson`, one per script, lines `{t, dir, line}`; made by `tools/make-fixtures.py`, then `scrub-fixtures` |
| Comparison | `crates/fake-claude/tests/conformance.rs` |
| Turns | **18 Haiku** (17 on Haiku 5.5 alone, 1 plan-mode turn on Sonnet 5.5 and Haiku; wakeup, cron and task-notification turns included) and **2 Opus 5.5**. A turn is one `result` with a model call; the 20 turns made 64 model requests (51, 9 and 4). No Fable |

A line number below is the line of that fixture. In the fixtures, the plan's name, usage
figures, overage state, login expiry, connector and synced-skill names, ids and signatures are
replaced, and only the first deltas of a block are kept.

**What went wrong, and what it means for the answers**
- **An unintended approval.** In `b2-resume` the script answered every card with a catch-all
  allow, and the folder in its prompt had a typo. Claude then looked for the file itself and the
  harness allowed a `Glob` for `**/extra.txt` over `%LOCALAPPDATA%\Dardanus-dev` (it returned one
  file name; no file content was read through it). The harness now denies any call a script did
  not name, by tool and input text.
- **A turn on Sonnet.** The plan-mode turn of `b1-main` was meant for Haiku. The CLI ran its
  planning on Sonnet 5.5 (F9 below). It counts as one Haiku turn in the total.
- **An early end of stdin.** In `b1-main` the wait after `/clear` took the result of `/clear`
  itself for the next turn's, so stdin closed while the plan turn ran. That turn answers
  chat-structured §7 item 9; it says nothing about a user's deny of an Edit.
- **Re-scoped rules.** `b1-main` wrote `Bash(mkdir userdir *)` to the spike profile's user
  settings. It was removed after the run (spikes.md).
- **Only these files were checked for Q6:** the scratch project's `.claude/settings*.json` and the
  profile's `settings.json`. "No other file changed" was not measured.

## Constants

| Constant | Now | Should be | Evidence |
|---|---|---|---|
| `THINKING_DISPLAY_FLAG_VERIFIED` (adapter.rs) | false | **true** | accepted on Haiku 5.5 and Opus 5.5; thinking text arrives on Haiku (b4-fork:16-62). The Opus turn with the flag did not think (o1), so its text was not seen |
| `QUESTION_FREE_TEXT_VERIFIED` (UI `cards/model.ts`) | false | **true**, together with the label check and the enum form in mapper.rs | b1-main:67: the answer "Green" to a Red/Blue question reached Claude as given |
| `VERIFIED_CLI_VERSION` (reports.rs) | 2.1.330 | **2.1.331** | every run |
| `PER_TASK_STOP_AFFORDANCE` | true | keep | accepted; an interrupt spared the background shell (b3-background:105-115). A background **agent** during an interrupt was not reproduced |
| `FORWARD_SUBAGENT_TEXT` | true | keep | subagent text arrives with its `parent_tool_use_id` (b3-background:39) |
| `BACKGROUND_LIMIT_MS` | 30 min | keep | a background Bash was stopped 1800.0 s after its start (d1-wallclock:33, 127). `BASH_*_TIMEOUT_MS` were not tried |
| `WAKEUP_GRACE_MS`, `CRON_MAX_AGE_MS` | 5 min, 30 d | keep for now | the fires themselves are not recognised (F2) |
| `LOCATION` (dardanus-git) | `DardanusHome` | **do not flip yet** | half of S3 is answered; trust carry-over needs the user (below) |
| `STRUCTURED_ELICITATION_HOOK`, `MCP_TOGGLE_LIVE` | true | V2 | not touched |

## Answers

### Control requests (no turn)

| Question | Answer | Where |
|---|---|---|
| Q2: `--thinking-display summarized` accepted by `-p` | yes | a1-control:1-2 (launch and reply), b4-fork |
| Q3: models | 14 rows. `default` is Opus 5.5; `fable` is listed ("For your toughest challenges", no credit wording), with older models by id. `supportsAutoMode` and `low…max` on all but Haiku 4.5 (neither); Opus 4.6 and Sonnet 4.6 have no `xhigh`. New: `supportsThinkingOff`, `supportsAdaptiveThinking` | a1-control:2 |
| `account` | `subscriptionType`, `apiProvider`, e-mail, organization. **No `apiKeySource`**. `subscriptionType` is a display name ("Claude …", capitals and a space), while `auth status` gives a lowercase word (F3) | a1-control:2 |
| `pending_permission_requests` | absent in the response, also while a resumed chat starts | a1-control:2 |
| `initialize` capabilities | 8; `system/init` lists 23 (adds the interrupt and lifecycle ones). So the profile's last list is still needed before the first init | a1-control:2, b2-resume:11 |
| Real `/` list | 57 commands in `initialize`, 71 in init's `slash_commands`; `terminal_slash_commands` is `doctor`, `send-to-project`, `color`, `focus`, `reload-plugins` | a1-control:2, b1-main:7 |
| `get_settings` | `{effective, sources[{source, settings}], served_settings_state, applied}`. `applied` has `model`, `effort` (a string or null), `ultracode`, `ultracodeRequested`, `ultracodeAvailable`, `ultrathinkAvailable`, `advisor`, … | a1-control:4 |
| Q4: `apply_flag_settings` | accepted at once and visible in the next `get_settings`; its answer has no `response`. `effortLevel: "ultracode"` gives effort `xhigh` and ultracode on; `null` clears a key | a1-control:8, 12, 18, 59 |
| Ultracode on a model without it | **no error**: `ultracode: false`, `ultracodeRequested: true`, `ultracodeAvailable: false`, effort null (F8) | a2-haiku45-modes:9 |
| `--effort low` plus `ultracode: true` in settings | on, at `low` (not raised) | a4-ultracode-settings:4 |
| Is `effort` in init | no (`per_turn_effort_active` is) | b1-main:7 |
| Q5: modes | `auto` accepted on Haiku 5.5; Haiku 4.5: error `… auto mode unavailable for this model`, `error_code: "auto_mode_model"`, then a status `default`, although `initialize` had said `auto` for the launch flag. `bypassPermissions` without the flag: `error_code: "bypass_not_launched"` | a1-control:32-41, a2-haiku45-modes:2-6 |
| `set_model` | answers `{model: <resolved>}`; without a model it returns to Default | a1-control:43-47 |
| Q15: `get_context_usage` summary | 17-28 ms, `apiUsage: null`; before any turn it has totals, categories, skills, memory files | a1-control:22 |
| `mcp_status` | account connectors at once, `pending` or `needs-auth`, with `config`, `transport`, `scope` and `source` `claudeai`, `sessionProxied`; no `tools` while not connected | a1-control:24 |
| `list_permission_rules` | `{state: {rules[{behavior, source, rule, description{prefix, emphasis}, editability}], workspaceDirectories, originalCwd, managedOnly}}`. Session grants: `source: "session"`. `--settings` rules: `flagSettings`, `readonly`; `--disallowedTools`: `cliArg`, `session` | a1-control:26, b1-main:148, c7-path-rules:4 |
| `file_suggestions` | `{suggestions: [{path}], cwd}`, no type; folders end with `\`. **Empty for about the first 2 s**; afterwards also absolute paths in the account's synced skills (F7) | c6-suggestions:4-13 |
| `stop_task`, `background_tasks` with nothing to do | `{}`, no error (F10) | a1-control:49, 55; b3-background:125, 127 |
| `get_task_output` | `{output, total_bytes, truncated}`, also after the end (the text then ends with `[killed]`); an agent or unknown id: error `no shell or Monitor task with that task_id in this session` | b3-background:78, 80, 123; a1-control:51 |
| `cancel_async_message`, not queued | `{cancelled: false}` (a queued one: V2) | a1-control:53 |
| Idle `interrupt` | `{still_queued: []}` | a1-control:57 |
| BT-07: `--session-id` closed without a message | no transcript; the same id is accepted again and the transcript appears with the first message | run log (transcript checks), b1-main:3-7 |
| A refused start (`--resume` of an unknown id) | stderr text, a `result` `error_during_execution` with `errors`, exit code 1. **No `startup_failure_reason`** | a3-resume-missing:2 |
| A refused start in a signed-out profile | not reproduced: clean-env refuses a session there by design | - |

### Stream frames

| Question | Answer | Where |
|---|---|---|
| Q1: `command_lifecycle` | top-level `{command_uuid, state, uuid, session_id}`; `queued`, `started`, `completed` (after the result) or `cancelled`. A wakeup or cron turn sends only `started` and `completed`, with `wakeup_source` (and `scheduled_for`) | b1-main:5-45, d1-wallclock:86, 108 |
| A message sent mid-turn (`priority: next`) | queued at once, folded into the running turn: `started` at the next request, **one** result with both uuids | b1-main:13-44 |
| Q2: thinking | default display: empty text, `thinking_display: "updates"`, about 2 `thinking_tokens` frames per block. Summarized: `thinking_delta` text and one `thinking_tokens` frame per delta (45 in 2 s for two blocks, often several in one millisecond). `estimated_tokens` is cumulative per block | b1-main:28-31, b4-fork:15-82 |
| `message_delta.usage` | real output count and `output_tokens_details.thinking_tokens`; `message_start` has a placeholder | b1-main:19 |
| Q10: `status: requesting` | yes, before every model call, with `user_message_uuids`, **without** `permissionMode`; a mode change is `status: null` with it | b1-main:8, a1-control:33 |
| Q11: `session_state_changed` | `running` before `queued`; `requires_action` just before the card, `running` after the answer; `idle` after result and `completed`. `idle` also while a background shell runs | b1-main:4, 62-66; b3-background:74 |
| Q16: block indexes | equal to the order of the `assistant` messages (thinking + Write + ExitPlanMode: 0, 1, 2) | b1-main:195-215 |
| Q9: interrupt with an open card and a queued message | `control_cancel_request`, `cancelled` for the queued message, the receipt `{still_queued: [], cancelled: [uuid]}`, then the call's rejection (`is_error`), a user text `[Request interrupted by user for tool use]`, `result` `error_during_execution` / `aborted_tools`, `cancelled` for the turn's message | b1-main:151-160 |
| Interrupt with a running foreground Bash | the shell ends (`task_notification` `stopped`), another rejection text; the background shell lives on | b3-background:105-115 |
| `errors` of an interrupted turn | `[ede_diagnostic] result_type=user …`: an internal text (F5) | b1-main:158 |
| An interrupted last turn | the process later exits with code 1 | b3 (run log) |
| `aborted: true` partial | not reproduced (no interrupt fell into streaming text) | - |
| Deny with `interrupt: true` | not reproduced (the call it aimed at needed no approval) | - |
| Q7: `/clear` | `conversation_reset` with a `new_conversation_id` that is **not** the next `session_id`; then an init, an empty task set and a `result` (`num_turns: 0`, `local_command: "clear"`) without a model call | b1-main:167-170 |
| Tasks | `task_started` with `run_id`, `tool_use_id`, `is_backgrounded`, `task_type` (`local_bash`, `local_agent`), agents also `subagent_type`, `spawn_depth`, `prompt`. A foreground Bash sends it after about 3 s with `is_backgrounded: false` | b3-background:25, 32, 102 |
| A background agent ends | `task_updated`, `task_notification` (`summary`, `summary_is_report`, `usage`), then a turn of its own: an init without uuids and a result with `origin {kind: "task-notification", producer, runId}`. No synthetic user message is printed | b3-background:40-73 |
| Resuming after a background task | `task_notification` `stopped` before the `initialize` reply, then, after the user's first message, an empty result (`num_turns: 0`, `origin: task-notification`, `queued_turn_count: 1`) (F6) | b4-fork:2, 8 |
| Q19: `rate_limit_event` | with the first model call of a process, and once more 30 minutes later when the use had grown. New: `unifiedWindows.<type>{utilization, resetsAt, status}`, `isUsingOverage`, `overageStatus`; no top-level `utilization` (F4). Near a limit: not seen | b1-main:21 |
| `credential_expires_at` | ISO 8601 with milliseconds, on every result of a turn | b1-main:44 |
| `commands_changed` | up to 3 times in the first 2 s, as the account's skills load | a1-control:60-62 |
| `permission_denied`, the Auto classifier's notice, `settings_not_in_effect`, `model_refusal_fallback`, `session_writes_lost`, `tool_progress` | not reproduced (none was sent) | - |

### Cards, results and sessions

| Question | Answer | Where |
|---|---|---|
| A Bash card's suggestions | for a command that changes files: `addRules` → `localSettings` (exact command, or a prefix `mkdir userdir *`), `addDirectories` → `session`, `setMode acceptEdits` → `session`, and `blocked_path` **inside** the project. For `ping`: `addRules` only, `decision_reason_type: "other"` | b1-main:96-144, b3-background:21 |
| Fields of `can_use_tool` | `display_name` (the tool's name), `description`, `decision_reason`, `decision_reason_type`, `blocked_path`, `requires_user_interaction` (AskUserQuestion, ExitPlanMode). Never `title`, `matched_ask_rule` or `classifier_approvable` here | b1-main, b2-resume, o2-ultracode |
| A Read outside the folders | one suggestion: `addRules Read(//c/…/**)` → `session`; no `addDirectories`, no `blocked_path` | b2-resume:21 |
| Q6: re-scoped rules | `localSettings` and `userSettings` are written at once into the project's `settings.local.json` and the profile's `settings.json`, and the next process uses both. A `session` grant is lost on resume | b1-main:148, b2-resume:105-128 |
| Does `can_use_tool` need `initialize` first | not tested (every run sent it) | - |
| Auto under the stdio host | a foreground `ping` ran without a card or a notice; AskUserQuestion under Auto: not tested | b3-background:84-115 |
| AskUserQuestion result text | `The user answered: "<question>"="<answer>". Read the answers carefully …` | b1-main:67 |
| ExitPlanMode | deny: the note as the error text; allow: `User has approved your plan. …` with the plan file's path. `tool_use_result {plan, isAgent, filePath}`. No suggestions on the card | b1-main:217-240 |
| Closing stdin with a card or turn open (§7 item 9) | the turn runs on to its result; calls that then need approval fail with `Tool permission request failed: AbortError: Stream closed`; exit code 0 | b1-main:240-347 |
| S-IDE-3: `tool_use_result` | Read `{type, file{filePath, content, numLines, startLine, totalLines}}`; Edit `{filePath, oldString, newString, originalFile, structuredPatch, userModified, replaceAll}`; Write `{type, filePath, content, structuredPatch, originalFile, userModified}`; Bash `{stdout, stderr, interrupted, isImage, noOutputExpected, backgroundTaskId?}`; Agent in the background `{isAsync, status, agentId, description, resolvedModel, prompt, outputFile, …}`. `numLines` counts the empty last line. All map to their structured kinds | b5-edit-write:29-85, b3-background:26, 33 |
| Agent in the foreground, MultiEdit, NotebookEdit | not reproduced | - |
| Q12: task tools | the `--settings` env turns them on; TaskCreate `{task{id, subject, description}}`, TaskUpdate `{success, taskId, updatedFields, statusChange}`. Which tools Opus 5.5 gets: not tested | b2-resume:150-206 |
| Q13: images and PDF | a 16×16 PNG and a one-page PDF (base64 `document` with `title`) were read. Size limits and resizing: not tested | b2-resume:144-206 |
| Ultracode keyword | with `origin: human`, Opus 5.5 planned a `Workflow`; its card has `description` and `input.script` (with `meta`), no suggestions. It was denied, so workflow task frames were not reproduced | o2-ultracode:43 |
| `ultrathink` | not tested (`ultrathinkAvailable: false` everywhere) | a1-control:4 |
| Item 10: `--resume` | keeps `session_id`; `total_cost_usd` includes the earlier processes | b2-resume:11, 143 |
| E4: `--model default` on resume | `get_settings` said Opus 5.5 (the default), not the transcript's model | b2-resume:4 |
| `--add-dir` with `--resume` | works: in `additional_directories`, and a Read there did not ask (no card in the whole run) | b4-fork:7 |
| `--resume --fork-session --session-id` | init reports the assigned id; the parent's transcript was unchanged (size and hash before the launch and after the run); the fork's transcript appears with the first message | b4-fork:7 |
| Plan mode on Haiku | plans on Sonnet 5.5, then Haiku again; `modelUsage` has both (F9) | b1-main:180-347 |

### Worktrees (Part C, S3)

| Question | Answer | Where |
|---|---|---|
| Trust carry-over | **not reproduced.** Under `-p` there is no trust dialog, `.claude.json` must not be read, and trusting the main checkout needs the user's own click in the TUI. Planting project settings in scratch to see them skipped is what clean-env forbids | - |
| Nested-repository detection | an in-repository worktree loads only its own `CLAUDE.md`, not the main checkout's; same totals as one outside | c1-inrepo-worktree:4, c2, c3 |
| `Write(path)` rules | accepted like `Edit(path)`, from `--settings` and `--disallowedTools`, not marked as out of effect. Enforcement was not tested | c7-path-rules:4 |
| EnterWorktree | no card; `.claude\worktrees\<name>` on branch `worktree-<name>`, left `locked`. **The transcript moves** to the worktree's project folder; the session id stays, and a `--resume` from the original folder starts | c4-enterworktree:41, c5-resume-after-worktree |
| `git worktree remove` against a junction | plain: refused (untracked files). `--force` (git 2.51): **follows the junction and empties its target** | run log |

### Wall clock (Part D)

| Question | Answer | Where |
|---|---|---|
| Background Bash past 30 minutes | stopped at 1800.0 s: `task_updated` `killed`, `task_notification` `stopped` with the summary "… was stopped after reaching its background time limit", an empty set, then a turn of its own (`origin: task-notification`) | d1-wallclock:127-152 |
| ScheduleWakeup | fires on the minute (asked 120 s, fired after 155 s as the result had said); `{scheduledFor, clampedDelaySeconds, wasClamped}`. The turn: `command_lifecycle started` with `wakeup_source: "loop_wakeup"` and `scheduled_for`, an init, a result **without `origin`** | d1-wallclock:45, 89-108 |
| One-shot session cron | fires on time (18:45:00); `{id, humanSchedule, recurring, durable, nextFireAt}`; `humanSchedule` says "Every day at 6:45 PM" although it fires once. The turn: `wakeup_source: "schedule_wakeup"`, no `origin` | d1-wallclock:76, 111-123 |
| Do scheduled jobs appear in `background_tasks_changed` | no | d1-wallclock:33 |
| Stdin closed while a background shell runs | the process stays up, silent: 22.6 minutes with the default, until the harness ended it (d2), and 200 s with `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=20000` (d3). So the default is above 22 minutes or there is none, and the variable set in the process environment had no effect | d2-stdin-closed, d3-ceiling-env (run log) |
| Stdin closed while idle | exit code 0 after 0.5 s | run log |
| The CLI's own idle ceiling with stdin open | none seen: 24 minutes with only a background shell, then 3 minutes with nothing. A longer idle time was not tried | d1-wallclock |
| A recurring cron, a durable cron, crons after `--resume` | not tested | - |

## Conformance test

`crates/fake-claude/tests/conformance.rs` feeds every fixture and fake-claude's equivalents
through `StreamMapper` and compares event kinds per frame key.
- The mapper knows every real frame: no `unknownMessage` warning.
- All kinds match except `system/commands_changed`, which the fake never sends (`REAL_ONLY`).
- `FIELDS_ONLY_REAL` pins the top-level fields only the real CLI sends (16 frame keys); the test
  fails when the real CLI or the fake gains one.
- It compares kinds and field names, not values. F2 to F8 below are differences in values or
  order that it cannot see; they come from reading the mapped events (`CONFORMANCE_PRINT=events`).

**fake-claude defaults changed here:** `command_lifecycle` keys and states;
`session_state_changed` only on a change, and before `queued`; the rejection and the note after
an interrupt with an open card; `stop_task` and `background_tasks` answer `{}`; `/clear` goes on
under another id and its result carries `local_command`.

## Fix-forward list

In order of what the user would notice. "Fake" is the matching fake-claude change, which must land
with the product change because tests rely on today's form.

| # | Where | Real CLI | Change |
|---|---|---|---|
| F1 | adapter.rs `THINKING_DISPLAY_FLAG_VERIFIED` (test beside it, UI mock `settings.ts`); UI `cards/model.ts` `QUESTION_FREE_TEXT_VERIFIED`, mapper.rs label check and `question_form` enum; reports.rs `VERIFIED_CLI_VERSION` | see Constants | flip |
| F2 | `stream/schedule.rs` `schedule_fired`, `stream/mod.rs` `KNOWN_QUIET`, `TurnFooter.svelte` | a wakeup or cron turn's result has **no `origin`** and no uuids; the turn is named only by `command_lifecycle {state: "started", wakeup_source: "loop_wakeup" (ScheduleWakeup) or "schedule_wakeup" (cron)}` | map `command_lifecycle` (E5, by `command_uuid`) and mark the job fired from it. Today a fired job stays pending until its grace ends, which also holds the chat open, and the footer says nothing. Fake: `scenarios/work.rs` sends `origin: scheduled-trigger` |
| F3 | `stream/init.rs` `account_plan`, UI `accounts/model.ts` | `subscriptionType` in `initialize` is a display name | `[a-z_]{1,32}` drops it, so the plan is never shown. Accept the display form (or take the word from `auth status`). Fake: `FAKE_CLAUDE_PLAN` |
| F4 | `stream/result.rs` `rate_limit`, UI `chat/events/usage.ts` | `unifiedWindows.<type>.utilization`, possibly several windows | read it; today the plan window has no percentage. Fake: `rate_limit_event` |
| F5 | `stream/result.rs` (failed result) | `errors: ["[ede_diagnostic] …"]` on an interrupted turn | never show that text; decide by `terminal_reason` `aborted_*`. Fake: `Request was aborted.` |
| F6 | `stream/result.rs`, `structured/` turn end | an empty result before the first turn of a resumed chat | no turn footer or "finished" notification for `num_turns: 0` without `user_message_uuids` and `local_command`. `queued_turn_count: 1` already keeps it working. Fake: none |
| F7 | `structured/suggestions.rs` | empty for about 2 s; absolute paths outside the chat's roots, whose folder names the organization and the account | drop absolute paths outside the roots; ask again (or list the folder) when the first answer is empty. Fake: `previews.rs` sends `type` and `/` |
| F8 | `structured/mod.rs` `effective_settings`, UI Ultracode switch | `apply_flag_settings {ultracode: true}` succeeds where Ultracode is unavailable | read `applied.ultracodeAvailable` and say so. Fake: `get_settings` |
| F9 | composer mode menu, usage views | plan mode on Haiku runs Sonnet | a one-line note; the context window belongs to the model of the last response |
| F10 | `structured/tasks.rs` | `stop_task` answers `{}` for anything | wait for `task_notification` before saying "stopped" |
| F11 | `stream/user.rs` | `[Request interrupted by user for tool use]` as a user text | drop it (it becomes a `userMessage` event today; whether the UI shows it was not checked) |
| F12 | `stream/extensions.rs`, catalog store | `commands_changed` three times in 2 s | fold into one; the 96-command `/` fixture can be replaced by a1-control:2. Fake: send it |
| F13 | `stream/permissions.rs` | `description.prefix` ends with a space | `prose()` trims it; check the text beside the bold part |
| F14 | refusal mapping (`startup_failure_reason`) | absent for an unknown conversation | fall back to `errors` |
| F15 | mode errors | `error_code` (`auto_mode_model`, `bypass_not_launched`) | map by code, not by text. Fake: `session.rs` texts |
| F16 | fake `can_use_tool` | no `title`; `display_name` is the tool's name | fake `chat/control.rs` and scenarios; the card must read well without `title` |
| F17 | fake `outside.rs`, `initialize`, `get_settings`, `init` | see the tables | no `addDirectories`; 8 capabilities and no `apiKeySource` in `initialize`; `applied.*Available`; 23 capabilities and the new fields in init |
| F18 | worktree chats | EnterWorktree moves the transcript and leaves a locked worktree | nothing breaks (`has_transcript` looks in every project folder); the removal dialog should name CLI worktrees as locked |
| F19 | `structured/lifecycle.rs` idle exit and quit | after stdin closes, the process lives on while a background shell runs | see Part D: end it through the job after the grace, never wait for it |

## Left for V2 (W3-09) and the user

- **The user:** trust carry-over (S3) for an in-repository and an outside worktree: trust the main
  checkout once in the TUI, then open both worktrees and see whether the dialog comes back. Only
  then flip `LOCATION`.
- **V2, as planned:** two accounts (Q8, S4), bypass with the flag, the extensions CLI, `mcp_toggle`
  persistence, `claude mcp login`, elicitation (Q17), `get_usage`, `rename_session`,
  `reload_*`, a queued `cancel_async_message`, `@path#a-b`.
- **Added by V1's gaps:** a deny with `interrupt: true`; an interrupt while text streams (the
  `aborted` partial) and while a background agent runs; the Auto classifier's notice and
  `permission_denied`; summarized thinking text on Opus 5.5; a Workflow that runs (task frames);
  a foreground Agent's result; `can_use_tool` without `initialize`; image and PDF size limits;
  task tools on Opus 5.5; a Monitor; a refused start in a signed-out profile (needs a clean-env
  change first).
