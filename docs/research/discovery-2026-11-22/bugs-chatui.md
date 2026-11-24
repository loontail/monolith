# Bug hunt: chat UI (discovery 2026-11-22)

Scope: `apps/desktop/src/lib/**` (chat view, `chat/events.ts`, the timeline and its streaming merge, the windowed list, tool rows, groups, subagent blocks, todos, cards, composer with the `/` menu and attachments, chips, trust dialog, add-account and sign-in flows, sidebar, stores, runtime ports, `runtime/ipc.ts`), plus the Rust shell where the UI contract depends on it. Code at `main` 6850eb9 (the chat UI merge a2e136a is unchanged).

Method:
- Code read of every file above, against `docs/design/chat-structured.md`.
- Ground truth: the one structured chat in the dev DB (`%LOCALAPPDATA%\Monolith-dev\db\monolith.sqlite`), read-only, event kinds, order, timing and payload keys only.
- Scratch vitest files in an isolated worktree (13 tests, all pass against 6850eb9, so each asserts the faulty behaviour). They are condensed in the appendix as regression tests to add.
- The dev mocks (`?devMocks=...`) on a worktree Vite server (port 5199), driven with Playwright in Chromium 157. WebView2 runs the same Blink engine.
- Tauri 2.12.7 source: `src/ipc/channel.rs` in the cargo registry.

Severity: critical = a core flow is broken with no workaround; high = met in normal use; medium = a real defect with a narrower trigger, or data loss of typed text; low = cosmetic, rare or a11y. Verdict: VERIFIED (scratch test, browser repro, or a code path traced end to end with dev-DB evidence) or PLAUSIBLE (depends on CLI or Chromium behaviour not run here).

The other hunts filed some of the same defects; those are listed in a short table instead of being repeated ("Independently confirmed").

## Summary

| id | sev | verdict | defect |
|---|---|---|---|
| CU-04 | high | VERIFIED | `open()` assumes the replay arrives before `attachEvents` resolves. A killed run then replays as "Working" forever with Stop, and its cards stay answerable |
| CU-06 | medium | VERIFIED | A message sent while text streams freezes the stream, sits inside the running turn and empties the turn's Copy |
| CU-07 | medium | VERIFIED (browser) | Opening a chat moves it to the top of the sidebar |
| CU-08 | medium | VERIFIED (browser) | Text typed into a card is lost on a chat switch, or when the card scrolls out of the window |
| CU-11 | medium | VERIFIED (browser) | A chat opened after scrolling up in another one opens at the old offset, not at its latest message |
| CU-13 | medium | VERIFIED | Retry through the trust gate sends the unsent composer draft instead of the retried message |
| CU-09 | medium | VERIFIED | Thinking blocks without deltas read "Thought briefly" (0 s) after 8 s of thinking; every replayed thinking row does too |
| CU-12 | low | VERIFIED (browser) | Esc in the title editor saves the edit (blur on removal) |
| CU-10 | low | VERIFIED | The `/` menu silently shows 40 of the CLI's 96 commands (`model`, `mcp`, `init`, `usage` are cut) |
| CU-14 | low | VERIFIED | Model names: `claude-opus-4-20250514` reads "Opus 4.2", `claude-3-5-sonnet-20241022` reads "Sonnet 20241022", Fable ids show raw |
| CU-15 | low | VERIFIED | After an app restart the chips ignore the stored chat options (`chat.options.<id>`) |
| CU-16 | low | VERIFIED | The home composer loses its draft and images when the user opens a chat and comes back |
| CU-18 | low | VERIFIED | Inline code decodes entities (`` `&amp;` `` shows `&`); other entities stay raw in text |
| CU-20 | low | VERIFIED | A failed attach shows "Send a message to start." on a chat with history, with no retry |
| CU-21 | low | VERIFIED | Big Write/Edit diffs render every line at once; permission cards open with the input expanded |
| CU-17 | low | PLAUSIBLE | Pasting cells or text from Office attaches a bitmap and drops the text |
| CU-22 | low | VERIFIED | a11y: the conversation is not keyboard-scrollable and silent to screen readers; the `/` menu is not exposed |

Independently confirmed (filed elsewhere; the evidence here adds to it):

| id here | = | sev here | note |
|---|---|---|---|
| CU-01 | BT-01 | critical | Reopened chats get no live events. The WebView2 accelerator keys are off in every build (`src-tauri/src/window.rs:1-5, 56-72`), so the user cannot reload. Only a Vite full reload under `pnpm dev` re-attaches. There is no workaround in a release build, and every app restart breaks it again |
| CU-02 | BT-18, bugs-reported 7 | high | The Working row disappears after an approval (user report). Reproduced with the real event order (appendix B) |
| CU-03 | BT-03 | medium (high under `pnpm dev`) | A UI reload while a chat streams drops its history. A second variant: deltas that arrive first put the streaming block above the history |
| CU-05 | BT-13 | high | Background subagents show "done" at launch. In `-p` this is the default for every subagent except `web-fetch` (`sub-agents.md:947-953`), so it hits every block, not a corner case |
| — | bugs-reported E7 | low | The Working timer restarts every time the row re-mounts (`TailRow.svelte:35-44`) |
| — | bugs-reported 8 | — | `system/thinking_tokens` is dropped (`stream.rs:271`); see CU-09 |
| — | ux-audit P1 (sidebar) | — | An exited chat shows the green "Done" check (`chats.ts:20-21`). After a restart the startup pass marks every chat exited, so every row shows it |

## Findings

### CU-04 (high, VERIFIED) The replay lands after `attachEvents` resolved: stale running state, stale cards, "Working" forever after a killed run

- **Where:**
  - `lib/stores/sessions.svelte.ts:255-265`: `open()` sets `running` from the attach result, closes open cards quietly and refreshes them right after the call returns.
  - `sessions.svelte.ts:636` and `:671`: every replayed `vendorSessionStarted`/`processStarted` sets `running = true`.
  - `sessions.svelte.ts:549-555`: the quiet close does not sync the count.
  - `src-tauri/src/sessions.rs:629-632`: the replay goes out on the channel in chunks of 500 events.
  - Tauri `src/ipc/channel.rs:36` and `:293-322`: a channel message of 8192 bytes or more is not evaluated directly. Its data is fetched with a second IPC round trip, so it reaches JS after the command's own (small) response.
  - `src-tauri/src/runtime.rs:396-422`: the startup pass fixes only the projections (interactions expired, status exited). It appends no closing events to the event log.
- **Scenario:**
  1. A chat is working, or waits on a permission card, when the app dies: `tauri dev` rebuilds kill it, as do a crash or `Stop-Process`. On a confirmed quit, `app.exit(0)` runs right after the processes end (`quit.rs:92-107`), so the last batch can be lost too.
  2. The user restarts the app and opens the chat. `attachEvents` resolves `false`. `open()` sets `running = false`, closes zero cards (none replayed yet) and calls `interactions_open`.
  3. The replay (the real 36-event chat already carries a 96-command `commandsChanged`, well over 8 KB) is applied after that. The replay ends after `processStarted`, `statusChanged working` and `vendorSessionStarted` with no exit.
  4. The chat ends `running = true` and `working = true`: the composer shows Stop, Esc "interrupts" (the runtime answers `notRunning`), and the Working row ticks forever. The sidebar row goes from "Done" back to working.
  5. A card the dead run had open is `open` again: answerable, counted in the Inbox and the sidebar. Allow fails with `notOpen` and only then reads "Expired".
  6. In the other order (a small replay), the card is closed, but the sidebar count stays 1 because the close is quiet. The tool spinners never settle, `turnOpen` stays true and keeps the sticky todo card, and no "not running" tail shows.
- **Root cause:** the UI treats the command's return as "replay done". The runtime never records that the dead run ended.
- **Fix:**
  - Runtime: in the startup pass, append the closing events for chats that were running: `processExited` (with a `reason: "appExit"`), `turnFailed { interrupted: true }` and `interactionClosed { reason: "sessionEnded" }` for each open card.
  - Attach: send an explicit end-of-replay marker on the channel, e.g. `replayDone { lastSeq, running }`. `open()` should apply `running`, close stale cards (with `#syncCount`) and settle open tools when that marker arrives, not when the promise resolves.
  - Do not set `running = true` from replayed `init`/`processStarted` events (only live events, `seq` above the replay end, should).
- **Evidence:** appendix tests R2, L1 and L2 (both orders). Tauri `channel.rs:293-322` quoted above.

### CU-06 (medium, VERIFIED) A message sent while text streams freezes the stream, lands inside the running turn, and empties the turn's Copy

- **Where:**
  - `lib/chat/timeline.svelte.ts:326-327`: every `userPrompt` calls `#finishStreaming()`.
  - `:359`: deltas for a block that is no longer streaming are dropped.
  - `:351`: `#turnText = []`.
  - `:290-296`: `addLocal` appends the bubble at the end of the root list.
  - `lib/chat/events.ts:356-362`: the payload's `queued` flag is not read.
  - The composer invites this: "Claude is working. Enter queues your message." (`i18n/en.ts:343`).
- **Scenario:** Claude streams a long answer. The user types a follow-up and presses Enter.
  - The visible text stops mid-sentence and the caret disappears; nothing moves until that block's final `agentText` arrives (seconds to minutes later), and then the rest appears at once.
  - The follow-up bubble sits after the partial text. Everything turn 1 still does (more text, tools, its footer) renders below the follow-up, as if it answered it.
  - The turn 1 footer's Copy holds only the text after the follow-up.
  - Between turn 1's `result` and turn 2's first event, nothing shows that a turn runs. BT-09 covers this state side.
- **Root cause:** a queued prompt is handled like a prompt that starts a turn.
- **Fix:** read `queued` in `events.ts`.
  - For a queued prompt, do not finish streaming or reset `#turnText`.
  - Show it in a "Queued" lane above the composer. Move it into the transcript when the CLI takes it: 2.1.330 advertises `msg_lifecycle_v1` and sends `command_lifecycle` (stored as `unknownMessage`, seq 7 in the dev DB, bugs-reported E5). As a fallback, the first event after the current `turnCompleted`.
  - Keep `turnOpen` until the queued turn ends.
- **Evidence:** appendix test D. The text stays at the first delta, `streaming` is false, and the item kinds are `user, text, user`.

### CU-07 (medium, VERIFIED in browser) Opening a chat moves it to the top of the sidebar

- **Where:**
  - `lib/stores/app.svelte.ts:88`: `patchSession` always sets `lastEventAt: Date.now()`.
  - `lib/stores/sessions.svelte.ts:564-568`: every replayed `statusChanged` (and card or title event) calls `patchSession`.
  - `lib/chats.ts:28-45`: the sidebar sorts by `lastEventAt`.
- **Scenario:** in the dev mocks, the project's chats are listed m1, m2, m3, m4, m5. Clicking the 4th, an exited chat from 90 minutes ago, moves it to the top. Every click reorders the list under the cursor, and the home composer's "most recent project" follows (`chats.ts:123-133`). With `VISIBLE_CHATS = 5`, opening an older chat pushes a recent one behind "Show all".
- **Root cause:** live facts are patched with wall-clock time, and replayed events are patched as if they were live.
- **Fix:** skip `patchSession` for replayed events (`seq` up to the replay end), or patch `lastEventAt` with the event's own `ts` and never move it backwards.
- **Evidence:** Playwright on `?devMocks=card-plan,open:m2`: order before `[m1, m2, m3, m4, m5]`, after clicking m4 `[m4, m1, m2, m3, m5]`. Appendix test E.

### CU-08 (medium, VERIFIED in browser) Text typed into a card is lost on a chat switch or when the card scrolls out of the window

- **Where:** `lib/components/cards/InteractionCard.svelte:100-112`. The plan feedback, deny reason and question answers (`message`, `values`, `reasonOpen`, `inputOpen`) are component state. The windowed list unmounts rows outside its range: `components/chat/VirtualList.svelte:16, 56, 190-199` (1000 px overscan). ChatView renders another chat's rows on a switch.
- **Scenario:** a plan card is open and the user writes several lines of feedback for "Keep planning". Then they either scroll up to re-read what Claude did (more than about one screen plus 1000 px), or click another chat to check something and come back. The textarea is empty. The composer draft survives (`session.draft`), but the card text does not.
- **Fix:** keep per-card drafts in `CardEntry` (store), or a `Map<requestId, draft>` in `SessionsStore`. Restore them on mount and clear them on answer.
- **Evidence:** Playwright on `?devMocks=card-plan,open:m2`: typed feedback, clicked m1, clicked m2: `textarea.value === ""`.

### CU-11 (medium, VERIFIED in browser) A chat opened after scrolling up in another chat opens at the old offset

- **Where:** `lib/components/AppShell.svelte:94-98` renders `<ChatView {chat} />` without `{#key}`. `VirtualList.svelte:41-47, 119-123` keeps `stick`, `heights` and the scroll element across chats.
- **Scenario:** in chat A the user scrolls up to read older messages (`stick = false`), then opens chat B, which is taller than the viewport. B shows its first messages at the same pixel offset instead of its latest one. "Jump to the latest message" and "A request needs you" float over it, and an open card at the bottom is out of view.
  - Measured with `?devMocks=long,card-plan,open:m1` (viewport 1280x460): after scrolling up in m1, m2 opened with `scrollTop 0` and 636 px below the view.
  - Row heights measured in A are also reused for colliding keys in B (`turn:<seq>`, `notice:<seq>`, `local:<n>`, `tail:*`).
- **Fix:** `{#key chat.session.id}` around `ChatView`, or reset the list (`stick = true`, clear `heights`, scroll to the bottom) when the chat id changes. Also reset `PromptBox` local state: an attachment error shown in A stays in B.

### CU-13 (medium, VERIFIED) Retry through the trust gate sends the composer draft, not the retried message

- **Where:** `lib/stores/sessions.svelte.ts:369-384` (`retry` calls `#send(session, last.text, [])`), `:298-304` (a `trustRequired` refusal sets the draft only when it is empty, then registers `() => this.send(session.id)`), and `:476-479` (`acceptTrust` runs it).
- **Scenario:**
  1. The chat shows "Claude Code stopped with an error" and [Retry]. The user has a half-written note in the composer and clicks Retry.
  2. The folder's settings changed since the last trust, so the trust dialog opens and says "Your message is sent once the chat starts".
  3. The user clicks "Trust this folder". The half-written note goes to Claude; the retried message does not. Nothing the user submitted is sent, and the text they had not submitted is.
- **Constraints:** no automation, but against the intent of hard constraint 4 (only what the user chose to send).
- **Fix:** resume the same action that was refused. Capture the text: `#askTrust(project, 'retry', () => this.#send(session, text, attachments))`. Use `then: 'retry'`, which exists in `TrustPrompt` but is never set.
- **Evidence:** appendix test M: `send` receives only the draft text.

### CU-09 (medium, VERIFIED) Thinking time reads "Thought briefly" after 8 s of thinking

- **Where:** `lib/chat/timeline.svelte.ts:323, 544`: a thinking item starts at `prevTs`, the event just before it. `components/chat/rows/ThinkingRow.svelte:16-18`.
- **Scenario:** in the real chat, the approved Read finished (seq 28). The model thought for 8.4 s, then `usageUpdated` (seq 29) and `agentThinking` (seq 30) arrived with the same timestamp. The row reads "Thought briefly".
  - Opus 5.5 omits thinking text (bugs-reported E1), so no thinking delta ever opens the row earlier.
  - A replayed chat has no deltas at all, so every thinking row in history reads "Thought briefly".
- **Related:** the live signal exists, but `system/thinking_tokens` (`estimated_tokens` per block, also for redacted thinking; `agent-sdk__typescript.md:5910-5928`) is dropped as known-quiet (`stream.rs:271`). bugs-reported item 8 has the mapping.
- **Fix:** time a thinking block from the main conversation's previous visible step (the last `toolCallFinished`, `userPrompt` or `interactionAnswered`), not from the event before it. Better, from the first `thinking_tokens` frame, with its token estimate on the row.
- **Evidence:** dev DB seq 28→29: +8426 ms, seq 29→30: +0 ms. Appendix test F.

### CU-12 (low, VERIFIED in browser) Esc in the title editor saves the edit

- **Where:** `lib/components/chat/ChatHeader.svelte:47-63, 76`. Esc sets `editing = false`. Svelte removes the focused input, and Blink fires `blur` on removal (checked in Chromium 157). `onblur` then calls `save()`, which has no guard. `ProjectRow.svelte:41` has the guard (`if (ui.renaming !== project.id) return`); ChatHeader does not.
- **Scenario:** click the title, type "A title I decided not to keep", press Esc. Header, breadcrumb and sidebar all show the new title (dev mocks, `?devMocks=open:m3`).
- **Fix:** `let cancelled = false`. Esc sets it before `editing = false`, and `save()` returns when `cancelled || !editing` was already handled.

### CU-10 (low, VERIFIED) The `/` menu shows 40 of 96 commands, silently

- **Where:** `lib/chat/composer.ts:61` (`limit = 40`). `components/composer/PromptBox.svelte:81-88, 214-240` shows no "more" row.
- **Scenario:** the user types `/` to browse. The real CLI reports 96 commands; the list ends at `extra-usage` and hides `model`, `mcp`, `init`, `usage`, `rename`, `loop`, `schedule`, `security-review`, `ultrareview` and more, with no hint that the list is cut. The ux-audit item on the `/` menu proposes grouping but does not note the cap.
- **Fix:** no cap for the empty query (the list already scrolls), or a "N more, keep typing" row.

### CU-14 (low, VERIFIED) Model names are misread; Fable ids show raw

- **Where:** `lib/chat/composer.ts:142-154`.
- **Scenario:**
  - `claude-opus-4-20250514` and `claude-sonnet-4-20250514` read "Opus 4.2" and "Sonnet 4.2": the minor regex takes the first digit of the date. `claude-3-5-sonnet-20241022` reads "Sonnet 20241022".
  - `claude-fable-5-2` (the `fable` alias, `model-config.md:34, 52`) is not matched and shows raw in the chip and the header.
  - `opusplan` shows as "Opus".
  - Ids like these reach the UI from `init.model`, `modelChanged`, `/model` typed in the composer, and project settings.
- **Fix:** parse `claude-<family>-<major>[-<minor>]` only where the minor is not followed by more digits (exclude 8-digit dates), plus the `claude-<major>-<minor>-<family>` form. Add `fable`, `opusplan`, `best` and `[1m]`.
  - When Fable is added to the picker (bugs-reported item 4), it needs the usage-credits note. In `-p`, "When a Fable request there would bill to usage credits, Claude Code bills it without asking" (`model-config.md:119`).

### CU-15 (low, VERIFIED) After an app restart the chips ignore the chat's stored options

- **Where:**
  - `lib/stores/sessions.svelte.ts:88`: `options = DEFAULT_OPTIONS` for every chat not started in this run.
  - The runtime resumes with `load_options` (`src-tauri/src/sessions.rs:495`).
  - Chips: `components/chat/ChatComposer.svelte:27, 50, 53`, `ChatHeader.svelte:30-31`.
- **Scenario:** a chat started with `opus` and effort `high`, then the app restarted.
  - The model menu checks "Default", while the resume passes `--model opus`.
  - The effort chip shows "Effort" (default), while the resume passes `--effort high`. The CLI's `system/init` reports `effort: null`, as in both inits of the real chat.
  - The user cannot tell what the next turn runs with.
- **Fix:** return the stored `ChatOptions` with the list items (or a `chat_options` call) and load them into `LiveSession.options` on `open()`.

### CU-16 (low, VERIFIED) The home composer loses its draft

- **Where:** `lib/components/Composer.svelte:25-27`: draft, attachments and options are component state. Home unmounts when a chat opens (`AppShell.svelte:94-98`).
- **Scenario:** the user types a long first prompt (and pastes images), clicks a chat in the sidebar to copy something, and comes back with New chat. The box is empty. Chat composers keep their drafts in the store; the home one does not.
- **Fix:** keep the home draft, attachments and options in a store, e.g. `ui.home`.

### CU-18 (low, VERIFIED) Inline code decodes entities

- **Where:** `lib/markdown.ts:73-74` applies `decodeEntities` to code spans. marked 18 keeps the source text in tokens (checked).
- **Scenario:** Claude explains escaping with "write `` `&amp;` `` in XML". The chat shows `&`. CommonMark does not expand entity references in code spans. In text, only six entities are decoded, so `&nbsp;`, `&copy;` and `&#8212;` show literally.
- **Fix:** no decoding for code spans; full HTML5 entity decoding for text tokens (for example marked's own unescape helper).
- **Evidence:** appendix test MD: the code spans read `&` and `<`.

### CU-20 (low, VERIFIED) A failed attach shows an empty chat

- **Where:** `lib/stores/sessions.svelte.ts:258-261` resets `attached` and returns silently. `lib/chat/view.ts:58` then yields the `empty` tail. The effect in `ChatView.svelte:36-38` re-runs only when the id changes.
- **Scenario:** `session_attach_events` fails (a DB error, `notFound` for a chat deleted in the meantime). The chat that has history shows "Send a message to start." and nothing else; there is no error and no retry until the user opens another chat and comes back.
- **Fix:** keep the attach error on `LiveSession` and show it in the tail with a [Reload] button. It is a read, so it is allowed without a user action, but a click is fine.

### CU-21 (low, VERIFIED) Big diffs render every line at once

- **Where:**
  - `lib/components/cards/DiffView.svelte:39-66`: every line is a DOM row; only unchanged runs fold, and a Write is all `add` lines.
  - `InteractionCard.svelte:100`: `inputOpen = $state(true)`.
  - `lib/cards/diff.ts:23`: up to 4M LCS cells on the main thread.
- **Scenario:** Claude asks to write a generated file (a lockfile, a fixture, a data JSON) of 20k-100k lines. The permission card opens with the full diff expanded, tens of thousands of rows at once, and the window freezes as it appears. The input in a card is not capped, unlike the stored tool input (256 KiB). The same happens when the tool row or the Changes panel is expanded.
- **Fix:** show the first N lines with "Show all (N lines)", or window the diff rows. Start big Write diffs collapsed with their size. Move the LCS to a worker, or lower the cap for interactive views.

### CU-17 (low, PLAUSIBLE) Pasting from Office attaches a picture instead of the text

- **Where:** `lib/components/composer/PromptBox.svelte:179-184`. Any file in `clipboardData.files` cancels the paste.
- **Scenario:** copy a range of cells in Excel (or text from OneNote or Word) and paste it into the composer to ask about it. Excel puts a bitmap next to the text on the clipboard, and Chromium exposes it as an image file. The composer attaches `image.png` and drops the text. A non-image file with the text shows "only images" and still drops the text.
- **Fix:** when `text/plain` or `text/html` is present and the files are a single rendered image, let the text paste through. Offer the image as an explicit choice, for example Ctrl+Shift+V to "paste as image".
- **To verify:** a manual paste from Excel in the app.

### CU-22 (low, VERIFIED) Accessibility of the conversation and the `/` menu

- **Where and what:**
  - `VirtualList.svelte:183-184` (`aria-live="off"`, `tabindex="-1"`): the log is not in the tab order, so PageUp/PageDown cannot scroll it from the keyboard, and Chromium's keyboard-focusable scrollers are turned off by the explicit `-1`. With windowing, Tab cannot reach rows outside the rendered range, and Ctrl+F only finds rendered rows (documented).
  - New answers and new approval cards are not announced. No live region carries them, and cards do not take focus.
  - The `/` menu (`PromptBox.svelte:205-241`) is a `listbox` that the textarea does not reference: no `role="combobox"`, `aria-expanded`, `aria-controls` or `aria-activedescendant`. A screen reader hears nothing while the arrow keys move the selection.
- **Fix:**
  - Make the log focusable (`tabindex="0"`) with a visible focus ring.
  - Add a polite live region that announces "Claude finished" and "Approval needed: <tool>" once per event.
  - Use the combobox pattern for the `/` menu.

## Independently confirmed: extra evidence

- **CU-01 = BT-01.** Traced the same path: `sessions.rs:618-621` keeps the attach channel only for a registered chat; `:501` registers a reopened chat with `None`; `open()` never attaches twice (`sessions.svelte.ts:253`).
  - The model and mode chips hit it too: `session_set_model` and `session_set_permission_mode` call `open_or_reopen`.
  - No reload key either: the browser accelerator keys (F5, Ctrl+R) are off in every build (`window.rs:1-5, 56-72`). After every app restart, the first send or chip change on any older chat registers it blind for the rest of that run. Under `pnpm dev`, only a Vite full reload recovers it.
- **CU-02 = BT-18.** Appendix test B replays the dev DB's order: prompt, Read, card, answer, result. The tail is `null` while the state is `working`.
- **CU-03 = BT-03.** A second variant: when the batches that arrive first are transient deltas (`seq 0`, never deduped), they create the streaming text item before the replay. The answer then streams above the whole history. Appendix test C shows the history variant.
- **CU-05 = BT-13.** The CLI default makes it the common case. "With nothing configured, a subagent other than `web-fetch` that Claude spawns from your main conversation starts in the background", and in `claude -p` "Claude can wait, on its own judgment or when you ask" (`sub-agents.md:947-953`).
  - The UI has no consumer for any of it: `events.ts:330-549` drops `backgroundTasksChanged`, `notification`, `userMessage` (the task-notification turn's trigger) and `permissionDenied`.
  - `turnCompleted` marks a still-running background agent's tools done (`timeline.svelte.ts:609-617`).

## Not UI defects, but they explain the user's feedback

- **Bypass mode:** excluded by design (`OptionChips.svelte:2-4`, `types.ts:61-63`; hard constraint 7: only per session, opt-in, in a Monolith worktree). It needs a product decision, not a bug fix; see bugs-reported item 1.
- **"Always allow":** the card shows exactly the CLI's `permission_suggestions`. The real card (seq 24) offered one session-scoped rule only. Choosing a destination (local, project or user settings) is a feature; see bugs-reported item 2.
- **Effort and ultracode in an open chat:** `effortFixed` (`ChatComposer.svelte:54`, `onEffort={() => {}}` at `:59`). The control protocol can change both live: `applyFlagSettings` takes `effortLevel` and `ultracode` (`agent-sdk__typescript.md:774-799`). bugs-reported items 5 and 6 have the plan.
- **MCP servers, plugins, skills:** `vendorSessionStarted` carries `mcpServers` (with status, `pending` then `connected` in the real chat), `plugins`, `tools` and `slashCommands`. The UI keeps the servers in `session.init` and shows them nowhere. `Skill` and `Workflow` calls render as "Used Skill" or "Used Workflow" without their names (`chat/tools.ts:204-205`; bugs-reported E10).

## Checked and found consistent

- **Hard constraint 4:** every call that reaches the CLI is a click or a key (`ChatComposer`, `TailRow`, `InteractionCard.choose`, `TrustDialog`, `ChatHeader` menu, add-account flow). Trust continues only the refused action; the exception is CU-13. Nothing retries, resumes or answers on a timer.
- **Security:**
  - No `{@html}` anywhere in `lib/components`. Markdown renders HTML tokens as text and images as text (`markdown.ts:92-101`).
  - Links are only http(s) (`markdown.ts:51-58`) and open only through `LinkDialog` (`Inlines.svelte`, `ExternalLink.svelte`, the URL elicitation). The checks are repeated in the core.
  - Highlight runs are text spans.
  - Profile colours pass through `safeColor`.
- **Hard constraint 5:** refusal and limit UI never offers another account (`RefusalCard`, `ChatPanel` limits).
- **Card answers:** a double click cannot answer twice (`answer()` sets `sending` before the await). An expired or closed card turns read-only. `optionId: null` is never sent without the user's Decline or Deny.
- **Markdown streaming:** stable blocks keep identity, open fences are marked partial, and the final text replaces the stream only when it differs.
- **Sign-in flow (`accounts/flow.svelte.ts`):** late results of an old run are dropped, and a login that starts after Cancel is ended. No codes or output are read.

## Sources

- Code: `apps/desktop/src/lib/**`, `apps/desktop/src-tauri/src/{sessions,runtime,quit,window}.rs`, `crates/monolith-adapter-claude/src/{stream,structured}.rs` at 6850eb9.
- Tauri 2.12.7: `src/ipc/channel.rs:36` (`MAX_JSON_DIRECT_EXECUTE_THRESHOLD = 8192`) and `:293-322` (direct eval below it, fetch above it).
- Docs cache `%LOCALAPPDATA%\Monolith-dev\research\docs-2026-11-22\pages\`:
  - `sub-agents.md:940-956`: background by default (https://code.claude.com/docs/en/sub-agents#run-subagents-in-foreground-or-background);
  - `agent-sdk__typescript.md:774-799` (applyFlagSettings), `:5608-5640` (task_notification), `:5771-5798` (task_started), `:5876-5909` (background_tasks_changed), `:5910-5928` (thinking_tokens), `:5993-5996` (`/context` output arrives as an assistant message) (https://code.claude.com/docs/en/agent-sdk/typescript);
  - `model-config.md:34, 52, 119, 690-702` (https://code.claude.com/docs/en/model-config).
- Dev DB: one structured chat with 36 events (kinds, order, timing and payload keys only).

## Appendix: regression tests (all pass on 6850eb9, i.e. they assert the bug; invert them with the fix)

They use the helpers of `lib/chat/chat.test.ts` (`ev`, `events`/`chat`) and a runtime stub like `runtime()` in `lib/sessions/sessions.test.ts`. `attach` delivers the batches the way the scenario says.

```ts
// B (CU-02): the real order; the answered card is last, the state is working.
tl.apply(chat(ev('userPrompt', { text: 'read it' }, { itemId: 'u1' }),
  ev('toolCallStarted', { toolUseId: 't1', name: 'Read', kind: 'read', input: { file_path: 'x' } }),
  ev('interactionOpened', { request: card }), ev('interactionAnswered', { requestId: card.id, optionId: 'allow-once' }),
  ev('toolCallFinished', { toolUseId: 't1', result: { text: 'ok' } })));
expect(tailRow({ state: 'working', running: true, refused: false, turnOpen: tl.turnOpen, last: tl.items.at(-1), empty: false })).toBeNull();

// C (CU-03): a live stored event before the replay; the replay is deduped away.
attach = async (_i, _a, on) => { on([history[4]]); on(history); return ok(true); };
await store.open('s1'); expect(store.get('s1')!.timeline.items.map((i) => i.kind)).toEqual(['tool']);

// D (CU-06): a queued prompt freezes the streaming block.
tl.apply(chat(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'Hello ' }, { seq: 0 }))); frame();
tl.addLocal('second', []); tl.apply(chat(ev('userPrompt', { text: 'second', queued: true }, { itemId: 'u2' })));
tl.apply(chat(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'world' }, { seq: 0 }))); frame();
expect(text.text).toBe('Hello '); expect(tl.items.map((i) => i.kind)).toEqual(['user', 'text', 'user']);

// E (CU-07): replayed status events reorder the sidebar (real AppStore as the hook).
expect(chatsByProject(app.sessions).get('p1')!.map((c) => c.session.id)).toEqual(['s1', 's0']); // s1 was older

// F (CU-09): usageUpdated and agentThinking share a ts 8.4 s after the previous step.
expect(item.endedAt! - item.startedAt).toBe(0);

// L1/L2, R2 (CU-04): attach resolves ok(false); the replay is delivered during interactions_open
// (the Tauri fetch order) or before resolving; the log ends without processExited.
expect(store.inbox.map((c) => c.status)).toEqual(['open']);   // L1: a dead run's card is answerable
expect(lastPatchedOpenInteractions).toBe(1);                   // L2: quiet close leaves the count
expect(live.running && live.working).toBe(true);               // R2: Stop and a Working tail forever

// M (CU-13): retry with a draft, trust required, Trust clicked.
expect(sent).toEqual(['an unrelated half-written note']);

// J (CU-14) and MD (CU-18)
expect(modelName('claude-opus-4-20250514')).toBe('Opus 4.2');
expect(modelName('claude-3-5-sonnet-20241022')).toBe('Sonnet 20241022');
expect(codeSpans(parseMarkdown('write `&amp;` and `&lt;`'))).toEqual(['&', '<']);
```

Browser checks (dev mocks, worktree Vite on port 5199, Chromium 157):
- CU-07: `?devMocks=card-plan,open:m2`, click the 4th chat.
- CU-08: same scenario: type plan feedback, click another chat, come back.
- CU-11: `?devMocks=long,card-plan,open:m1` at 1280x460: scroll up, open m2.
- CU-12: `?devMocks=open:m3`: edit the title, press Esc.
