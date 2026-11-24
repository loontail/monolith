# Bug hunt: structured transport and session backend

Date: 2026-11-22. Scope: `crates/monolith-adapter-claude/src/{structured,stream,trust,adapter,hub,locks,vendor,identity,signin}.rs`, `crates/monolith-pty/src/{process,win}.rs`, `apps/desktop/src-tauri/src/{sessions,trust,profiles,terminals,runtime,quit,instance,ipc}.rs`, `crates/fake-claude/src/chat.rs`, and the UI side of the contract (`apps/desktop/src/lib/runtime/ipc.ts`, `lib/chat/events.ts`, `lib/stores/sessions.svelte.ts`, `lib/chat/view.ts`). Method: code reading against the cached docs (`%LOCALAPPDATA%\Monolith-dev\research\docs-2026-11-22\pages\`: `agent-sdk__typescript.md`, `headless.md`, `errors.md`, `permissions.md`, `skills.md`, `sessions.md`) and the structure of the one real 2.1.330 chat in the dev database (event kinds, payload keys, timings; no content). Nothing was built or run.

## Ground truth from the real chat (2.1.330, structure only)

- `initialize` answered after about 1.0 s (`commandsChanged`, 96 commands). `system/init` came only after the first user message (seq 8 after `userPrompt` seq 5), and again with the second message (seq 21): init is per user message, not per process. fake-claude sends it once, at start.
- A `can_use_tool` for `Read` arrived with `permission_suggestions` (one `addRules`, destination `session`), `tool_use_id`, `decision_reason`; the `allow` + `updatedInput` answer was accepted (tool result 164 ms later). Design §7 item 1 holds for 2.1.330.
- Both thinking blocks were empty (`agentThinking` text length 0): Opus 5.5 omits thinking text.
- A top-level `command_lifecycle` message (unknown to the mapper) arrives per chat; `capabilities` lists 22 values, including `interrupt_cancel_queued_v1` and `msg_lifecycle_v1`.
- The idle ceiling worked: `idleExit` 15 min after the last turn, exit code 0, state `exited`/`idle`.

## Findings

Severity: high = a user meets it in normal use or the app misbehaves badly; medium = a real defect with a narrower trigger, or with safety impact; low = cosmetic or rare. Verdict: CONFIRMED (code path traced end to end, often with dev-DB evidence) or PLAUSIBLE (depends on a CLI behaviour still to verify).

### BT-01 (high, CONFIRMED) A chat reopened after an app restart gets no live events in the UI

- **Where:** `apps/desktop/src-tauri/src/sessions.rs:617-621` stores the attach channel only when the chat is already live; `sessions.rs:501` registers a reopened chat with `timeline: None`; the UI attaches once per chat and run (`lib/stores/sessions.svelte.ts:251-266`, `attached = true`). The dev mock keeps every attach handler (`lib/dev/mocks.ts:744-750`), so UI tests and live mock runs never see the gap.
- **Scenario:** restart the app, open an older chat (attach replays its history; the backend has no live chat yet, so the channel is dropped), type a message. `session_send` -> `open_or_reopen` registers the chat without a channel and resumes the CLI. The CLI answers, events are stored, but the UI only shows the pending bubble and a "Working" row that never ends; permission cards never appear (they wait up to 60 min and are then denied). The same happens when the first action on a stored chat is a model or mode change (`session_set_model`/`session_set_permission_mode` also call `open_or_reopen`). Only a webview reload shows what happened.
- **Fix:** keep a pending channel per session id in `session_attach_events` and hand it to `register` in `open_or_reopen` (or register the chat at attach without launching). Add a mock mode that drops handlers of non-live chats, and a runtime test: attach to a stored chat, send, expect live events on that channel.

### BT-02 (high, CONFIRMED) The chat task spins once the idle deadline passes while something keeps the process busy

- **Where:** `crates/monolith-adapter-claude/src/structured.rs:969-974` (`next_deadline` always includes `last_activity + chat_idle_exit`, whatever runs); `:1472-1475`, `:1509` (a past deadline makes `sleep_until` ready at once); `:999-1015` (`on_timer` closes stdin only when nothing runs, and changes nothing otherwise).
- **Scenario:** a permission card stays open for more than 15 min (the card lives 60 min), or a background task (dev server, watch build, background subagent) runs for more than 15 min without stdout output, or a turn is silent that long. From then on every loop iteration computes the same past deadline, `on_timer` returns, and the loop repeats: one tokio worker spins per affected chat, for up to 45 min per card, and for as long as a background server runs. No test covers it (`crates/runtime-tests/tests/structured.rs:154-182` uses a 1.5 s card timeout, `:376-394` an idle chat).
- **Fix:** consider the idle deadline only while the close conditions hold (ready, no turn, no card, no background task, no control request); otherwise use only the card expiries. Add a test with a short idle ceiling and an open card that checks the timer runs a bounded number of times.

### BT-03 (medium, CONFIRMED) Re-attaching during an active turn can drop the whole history from the view

- **Where:** `sessions.rs:617-631` installs the live channel before it reads the stored events; the UI drops anything with `seq <= lastSeq` (`sessions.svelte.ts:576-578`).
- **Scenario:** the webview reloads (Ctrl+R, a Vite full reload under `pnpm dev`) while a chat works. During the DB read (tens of ms for a long chat) the pump sends a batch with a stored event, say seq 301, on the new channel. The UI sets `lastSeq = 301`, then the replay of seq 1-300 arrives and is discarded as duplicates: the chat shows only its newest events until the next reload.
- **Fix:** hold the chat's `timeline` lock while reading and sending the replay, then install the channel (events stored meanwhile arrive after the replay; repeats are dropped correctly); or let the UI insert by `seq` instead of using a high-water mark.

### BT-04 (medium, CONFIRMED) Mode and model changes during a launch are not applied, the next per-turn init undoes them, and the UI shows them as current

- **Where:** `structured.rs:1209-1215` reads the mode before `spawn`; `prepare` then runs detection and `auth status` (seconds). `set_permission_mode` (`:1780-1798`) and `set_model` (`:1756-1769`) answer `nextStart` when no process is ready. The CLI's per-turn `system/init` carries its real mode, and `Signal::PermissionMode` (`stream.rs:467-469`, `structured.rs:628-632`) writes it back into `st.mode`, so the requested mode is lost for the next start too. The UI ignores `applied` (`lib/chat/events.ts:543-544`, `sessions.svelte.ts:653-662`), and the header and chips show `options.permissionMode` first (`components/chat/ChatHeader.svelte:31`, `ChatComposer.svelte:27`).
- **Scenario:** a chat in Accept edits resumes after the idle ceiling. While `auth status` runs, the user picks Plan. The process starts in `acceptEdits`, the header says Plan, and edits are applied without a card. The next turn's init reports `acceptEdits`, so the backend forgets Plan, while the UI and the stored `chat.options.<id>` keep it (a later app restart would then use Plan). The same race exists for the model (billing). Related: "Default model" never reaches a running process (bugs-reported.md E4).
- **Fix:** keep the requested mode and model apart from the reported ones. After `ready`, if they differ from the launch values, send `set_permission_mode`/`set_model` (the user's click, so constraint 4 holds). Never let init overwrite a pending request. In the UI, show the reported mode, with "applies at next start" while a request is pending.

### BT-05 (medium, CONFIRMED) Chat warnings are never shown, including "stop the chat to be safe"

- **Where:** the store collects codes into `session.warnings` (`sessions.svelte.ts:714-716`); no component reads it (only `inputNotSent` is handled, `lib/chat/timeline.svelte.ts:517-522`).
- **Scenario:** Monolith's runtime files change while a chat runs: requests are denied and `runtimeFilesChanged` says "stop the chat to be safe" (`structured.rs:516-525`, ADR 0003 T2). The user sees cards closing and nothing else. The same goes for `internalError` (`:1033-1037`, "stop it and start a new one"), `decisionDenied` (`:835-839`), `creditsRequired` (plan usage used up, `stream.rs:890-898`), `assistantError` (`authentication_failed`, `billing_error`, `stream.rs:603-611`), `eventsDropped` and `lineTooLong`.
- **Fix:** a warning row in the conversation (or a banner above the composer) per code with its message and, for `runtimeFilesChanged` and `internalError`, a Stop button.

### BT-06 (medium, CONFIRMED) Permission cards render hidden bidi controls and ignore `hiddenCharacters`

- **Where:** the runtime keeps tool inputs as sent and sets `hiddenCharacters` (`structured.rs:865-867`; design §2). The UI never reads the flag, and `components/cards/CodeBlock.svelte:8-13` and the headline (`cards/model.ts` `toolSummary`) print the raw string. `JSON.stringify` keeps U+202E.
- **Scenario:** a repository file makes Claude run a `Bash` command containing U+202E/U+2066. The card shows the command reordered (Trojan Source), so the user approves text that differs from what runs. Brief §8.4 requires the card to show the complete request.
- **Fix:** when `hiddenCharacters` is set, show a warning and render hidden characters as visible escapes (`⟨U+202E⟩`) in the headline, the JSON view and diffs; `unicode-bidi: plaintext` alone is not enough.

### BT-07 (medium, PLAUSIBLE) A conversation without a transcript can never be continued; fake-claude hides it

- **Where:** `structured.rs:1222` sets `resumable = true` as soon as the spawn succeeds, and `:1212` resumes whenever `resumable`. `adapter.rs:466-479` refuses a non-assigned id without a transcript. `errors.md:4236-4245`: `--resume` with no saved transcript exits 1 ("No conversation found"). fake-claude creates the transcript at startup (`crates/fake-claude/src/chat.rs:145`), so `runtime-tests/tests/structured.rs:409-430` (launch, stop before any message, send) passes.
- **Scenarios:** (1) the first process ends before it records a message: a startup refusal (`startup_failure_reason` such as `shell_tool_missing` or `org_config_refused`), or the first send was refused. After the user fixes the cause, every Retry runs `--resume <assigned id>` and fails with "No conversation found". (2) `/clear` (`conversation_reset`, `structured.rs:654-684`), then the idle ceiling or an app restart before the next message: if the CLI writes the new conversation's transcript lazily, `check_resume_target` refuses the new id (`refused`). Either way the chat is dead for good.
- **Fix:** pass `--resume` only when the target has a transcript (`vendor::has_transcript`); otherwise use `--session-id` with the same id, or fall back to the newest resumable conversation. Make fake-claude write the transcript at the first message, as the real CLI is expected to. Verify: one signed-in `claude -p --input-format stream-json --session-id <uuid>`, close stdin without a message, then look for `projects\*\<uuid>.jsonl` (no model turn needed).

### BT-08 (medium, CONFIRMED) The trust gate misses skill content and parent or nested `.claude\skills`

- **Where:** `crates/monolith-adapter-claude/src/trust.rs:278-285` fingerprints only the entry names of `<folder>\.claude\skills|agents|commands`. Under untrusted `-p`, "a project skill's hooks and `allowed-tools`" are used (`permissions.md:830`). Skills also load from every parent directory up to the repository root, and nested `<subdir>\.claude\skills` load when Claude first touches that subdirectory (`skills.md:181-185`).
- **Scenario:** `git pull` adds `hooks:` or `allowed-tools: Bash(*)` to an existing `.claude\skills\deploy\SKILL.md`. The fingerprint does not change, nothing asks again, and the hook runs in the next chat. A project registered at `repo\packages\app` loads `repo\.claude\skills\*` with hooks the dialog never listed. This breaks the stated rule "any change to what runs does [re-ask]" (spec §1, constraint 10).
- **Fix:** hash the frontmatter (at least `hooks`, `allowed-tools`, `model`) of every skill and command file, include parent directories up to the git root, and list nested `.claude\skills` folders (depth-bounded).

### BT-09 (medium, CONFIRMED) A queued message shows the chat as idle until its turn streams; Stop does not cancel it

- **Where:** any `result` ends the turn (`structured.rs:602-605`). A message sent with the default priority during a turn starts the next turn if the current one ends first (`agent-sdk__typescript.md:1810-1811`); `result.queued_turn_count` reports what still waits (`:2049-2056`). The UI ends `turnOpen` on `turnCompleted` (`timeline.svelte.ts:474`).
- **Scenario:** the user sends B while A's answer is streaming. A's result arrives: state `idle`, Send instead of Stop, no Working row, and Esc answers `noTurnRunning`, for the seconds before B's first stream event (about 5 s to the first assistant message in the real chat). The user thinks B was lost and sends it again. Stop sends the plain `interrupt` (`:1979-1981`) without `cancel_queued` (the CLI advertises `interrupt_cancel_queued_v1`), so a queued message can start a model call during Stop's 8 s grace.
- **Fix:** keep `turn_running` while `queued_turn_count > 0`, or track the sent `uuid`s against `user_message_uuids` and `command_lifecycle`. Send `cancel_queued: true` with Stop's interrupt when that capability is present.

### BT-10 (medium, CONFIRMED) The per-profile cap of 4 counts idle chat processes, which live 15 minutes

- **Where:** `locks.rs:21` (`DEFAULT_PROFILE_CAP = 4`), `adapter.rs:613`; chat processes stay up for 15 min after the last activity (`session.rs:100`). The desktop also refuses a sign-in while any chat process of the profile runs (`apps/desktop/src-tauri/src/profiles.rs:279-281`).
- **Scenario:** the user sends a message in 4 chats of one profile, then starts a 5th, or continues a 5th within 15 minutes: refused with `profileBusy`, although the other four are idle. After a login expires, signing in again is refused (`sessionsRunning`) until every chat of the profile is stopped by hand or idles out.
- **Fix:** when the cap is reached, close stdin of the oldest idle chat of that profile (an end of input, not a write) and launch once it has exited; count only working chats against the cap; or lower the idle ceiling while the cap is reached. For the sign-in, offer "Stop idle chats" in the refusal.

### BT-11 (medium, PLAUSIBLE) The browser that `claude auth login` opens can die with the job

- **Where:** `signin.rs:196-209` spawns the sign-in on pipes in a kill-on-close job without breakaway (`crates/monolith-pty/src/process.rs:45-47`, `win.rs:220`). After the check, `after_sign_in` removes the terminal (`apps/desktop/src-tauri/src/profiles.rs:302`); dropping the last `Arc<LoginProcess>` terminates the job.
- **Scenario:** the default browser was not running. The CLI starts it to show the sign-in page, so the browser's main process is a descendant inside the job. When the sign-in ends (success or Cancel), the job is closed and the browser, with every tab the user opened meanwhile, is killed. A browser that was already running is not affected (the new process only hands over the URL). Chats have the same property for URLs a tool opens (by design for build tools, surprising for a browser).
- **Fix:** run the sign-in in a job with `JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK`, or kill only the `claude` process on Cancel and never close a job with descendants after a clean exit. Verify by signing in with the default browser closed.

### BT-12 (low, CONFIRMED) After an `apiKeySource` refusal the UI shows "exited" instead of the error

- **Where:** `refuse_api_key` sets `stop_requested` (`structured.rs:712`), so `processExited.stopRequested` is true; the backend sends no later `statusChanged` (`:1585`, `hold_error`). The UI turns any `processExited` with `stopRequested` into `exited` (`sessions.svelte.ts:674-685`), after the error status that came first.
- **Scenario:** a profile reports an API key source; the chat stops correctly, but the header and tail show "exited" (no error row, no reason) while the stored status stays `failed`.
- **Fix:** add `refused: true` to that `processExited`, or keep `stop_requested` for the user's Stop only; in the UI, never let `processExited` replace an `error` state.

### BT-13 (low, CONFIRMED) Background subagents show as finished at once

- **Where:** `stream.rs:740-748` emits `subagentStopped` on the Agent call's first `tool_result`; for a background subagent that is the "running in the background" placeholder (`agent-sdk__typescript.md:1831`, `:5813`). `task_started`, `task_progress`, `task_updated` and `task_notification` are dropped (`stream.rs:272-275`).
- **Scenario:** Claude starts a background agent; its block turns "done" immediately while it keeps working; its later messages land in a finished block, and its completion is never shown. This also hides what the user asked to see (priority 3).
- **Fix:** read `tool_use_result.status` and `is_backgrounded`; map `task_*` to task events (keyed by `task_id` and `agent_id`, not `parent_tool_use_id`, `:1755-1757`) and close the block on `task_notification`.

### BT-14 (low, CONFIRMED) The idle ceiling ignores ambient watchers and wakeups

- **Where:** the close condition counts non-ambient background tasks only (`stream.rs:551`, `structured.rs:1000-1009`); "live-update watchers are also ambient, including watchers the user asked for" (`agent-sdk__typescript.md:5807`); with stream-json input, pending `/loop` wakeups do not hold the run after stdin closes (`headless.md:86`).
- **Scenario:** a chat with a user-requested watcher or a `/loop` with an interval over 15 min. The idle ceiling closes stdin: the loop ends silently, or the CLI stays up for the watcher. In the second case the next send waits 20 s (`structured.rs:1185-1192`) and then fails with `conversationOpen`, a message that does not explain anything; only Stop recovers.
- **Fix:** do not idle-exit while ambient tasks run or a wakeup is scheduled (`CronCreate`/`ScheduleWakeup` seen in this process); if a process outlives its stdin, say "Claude Code is finishing background work" and offer Stop instead of `conversationOpen`.

### BT-15 (low, CONFIRMED) Some stops kill through the job without the graceful step

- **Where:** a non-user app exit calls `terminate` on every chat (`apps/desktop/src-tauri/src/runtime.rs:320-334`, `structured.rs:1992-2000`), and the `apiKeySource` refusal kills at once (`structured.rs:713`). Amendments §5.7/§6.5 (CLN-102/103): every Monolith-initiated stop takes the graceful path first, "because a kill mid-save can empty `.claude.json` on Windows".
- **Scenario:** Windows logoff with idle chats, or a refusal right at startup while the CLI writes `.claude.json`: the job kill can leave it empty.
- **Fix:** close stdin first (not a write, as the idle ceiling already does), wait about 2 s, then the job.

### BT-16 (low, CONFIRMED) A failed answer is reported as "expired", and the card can reopen

- **Where:** when the write fails, `answer` emits `interactionClosed` with reason `expired` (`structured.rs:1929`) and returns `notRunning`; the UI sets the card back to `open` with an error for any code but `notOpen` (`sessions.svelte.ts:506-514`), which overwrites the close if the event came first. "No open interaction" has no code at all (`structured.rs:1882`).
- **Scenario:** the process ends just as the user clicks Allow: the card reads "Expired: denied" or comes back open with an error, and a second click is needed.
- **Fix:** use reason `sessionEnded` for a dead process; give both errors the code `notOpen`; in the UI, keep a closed status when the IPC error arrives later.

### BT-17 (low, CONFIRMED) Where fake-claude differs from 2.1.330 in ways the tests rely on

- `system/init` at start and once per process (`chat.rs:148-150`, `:531-533`); real: after each user message (dev DB seq 8 and 21). With the real CLI, the init check of `apiKeySource` always comes after the first message is written; only `initialize`'s optional `account.apiKeySource` checks earlier (`structured.rs:770-777`, spec §7 item 3). Whether 2.1.330 sends that field is unverified.
- Transcript created at startup (`chat.rs:145`), which hides BT-07.
- Streamed thinking text (`chat.rs:347-355`); real Opus 5.5 thinking is empty (seq 10, 30), so the thinking rows and the timeline's thinking tests do not match real chats.
- No `command_lifecycle`, no `aborted: true` partial assistant message on interrupt (`agent-sdk__typescript.md:1751`), no per-turn init, no `queued_turn_count`.
- **Fix:** default fake-claude to the real shapes (init per message, lazy transcript, empty thinking with `system/thinking_tokens`, an `aborted` partial on interrupt, `command_lifecycle`), with the current behaviour behind knobs.

### BT-18 (high, CONFIRMED) The Working row disappears after an approval (user report; also bugs-reported.md item 7)

- **Where:** `lib/chat/view.ts:36-37` counts any card as progress; the answered card stays the last top-level item (`ChatView.svelte:49`, `timeline.svelte.ts:438-441`). The backend status is right: `working` at seq 27, right after the answer.
- **Scenario (real chat):** answered at +83.3 s, next item at +91.8 s, so nothing showed that Claude was working for 8.6 s; a long Bash command or a subagent after an approval shows nothing for its whole run.
- **Fix:** `case 'card'` counts only while the card is open (or always false: `state !== 'needsYou'` already hides the row while a card waits).

## Checked and found consistent

- The control protocol shapes (`control_request`, `control_success`, `control_error`, `can_use_tool` answers with `updatedInput`, `updatedPermissions` echoing one suggestion), AskUserQuestion answers (`agent-sdk__user-input.md:491-498`) and ExitPlanMode answers match the docs; the real CLI accepted the answer.
- Each card is claimed before the write, so double clicks and an expiry racing a click cannot both answer.
- Exit cleanup closes cards, fails running tools, revokes tokens and releases locks before `processExited`. The 2 s drain and the 20 s wait in `ensure_running` keep two processes off one conversation (`locks.rs:60-77`).
- Cost per turn (`costUsd` 0.136919 and 0.09445 against totals 0.1369 and 0.2314) and `contextTokens` match the real results.
- Hard constraints: no forbidden flags (`structured.rs:66-72`, `:1271-1273`); every stdin write comes from a user action except refusals (expiry, tamper, fault, unknown control requests) and the launch's `initialize`; `account` is read only for `apiKeySource`; stderr is never stored raw. No violation found.

## Also seen, covered by bugs-reported.md

Live thinking tokens are dropped (`system/thinking_tokens`, `stream.rs:271`; item 8); thinking text is always empty (E1); "Default model" is never sent to a running process (E4); `command_lifecycle` shows as `unknownMessage` (E5); init is stored in full every turn (E11).

## Sources

- `agent-sdk__typescript.md`: `:710` (setModel), `:956` (`cancel_queued`), `:1751-1757` (`aborted`, `agent_id`), `:1810-1811` (priority), `:1831` (Agent `tool_use_result`), `:2049-2056` (`queued_turn_count`), `:5807` (ambient tasks), `:5813` (`is_backgrounded`), `:5910-5928` (`thinking_tokens`). https://code.claude.com/docs/en/agent-sdk/typescript
- `headless.md:77-86`, `:114`. https://code.claude.com/docs/en/headless
- `errors.md:4236-4245`. https://code.claude.com/docs/en/errors
- `permissions.md:824-831`. https://code.claude.com/docs/en/permissions
- `skills.md:160-186`. https://code.claude.com/docs/en/skills
- `docs/research/verification-2026-11-22/amendments.md:215` (CLN-102/103); `docs/design/chat-structured.md` §1-§4, §7.
- Dev database `%LOCALAPPDATA%\Monolith-dev\db\monolith.sqlite`, chat `nksvk9gyhhmv` (36 events; kinds, keys and timings only).
