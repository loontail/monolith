# CH-1 Chat: transcript

Branch `task/ch-1` (worktree s9), on main `9fe8eedc` (DS-3 landed) with `task/sh-2` merged.

## Built
- Rust (6.2, 6.3): `turnFailed.cause` and `limit` from the stream (`stream/failure.rs`), an assistant error flagged as one, interrupted turns; fake-claude words `limit-hit`, `limit-hit-weekly`, `auth-error`, `overloaded`. Setting `chat.showCostEstimate` removed (bindings regenerated).
- Models: `chat/{turns,steps,live,records,failure,turnFiles,estimate,virtual}.ts`, `openKeys.svelte.ts`, `turnCache.svelte.ts`; the timeline's rows half removed; turn ends, failures, stops, injected messages, account moves and hand-offs as items; event parsers `moves.ts`, `injected`, `cause`/`limit`, answer records.
- Stores: `SessionView` (`parts.view`: opened keys, anchor, held turns, reveal, typedAt, lastSent), `sessions.stopWork`, `sessions.reveal`, Try again with files, `endBackgroundWork` stops at once.
- Components: `ChatView`, `Transcript`, `VirtualList` (anchors, estimate cache, hidden tab), `DiffBlock`, `StopDialog`, `PictureBox`, rows (`UserBubble`, `InjectedMessage`, `WorkLine`, `LiveLine`, `AgentsLine`, `StepRow`, `StepDetails`, `WorkText`, `WorkEnd`, `AnswerText`, `TurnFoot`, `ChangedFilesMenu`, `RecordRow`, `TurnLineRow`, `ChatDivider`, `WithdrawnLine`), dock (`ChatDock`, `ComposerNotice`, `TodoLine`, `QueueList`), DS `Lightbox`, `CodeBlock` foot.
- Removed with grep proof: tool rows and groups, subagent blocks, activity line, kept note, checklist section, todo card, lineage divider, stop confirm, turn footer and its cost, notice rows of warnings, `chat/view.ts`, bare keys on a card (`keyOption`, `keyedOptions`); i18n 407 keys out, 183 in; `ui-debt.json` max 164.
- Tests: new `turns`, `steps` (from `rows`), `live`, `failure`, `records`, `virtual`, `turnCache.svelte.dom`; rewritten c5 (both), activity, workflows, facts, approvals, notices, chat, usage, lineage, branch, rows/chips/links, sessions, timeline.
- Mocks and scenes: `ref` limit with its cause, flags `moved`, `chat-failed:<cause>`, `chat-long` (2,000 steps), `chat-todos`, `chat-queue`; `scripts/ui/chat.mjs` rewritten; other areas' scenes find steps.

## Checked
- `scripts/check.ps1 -Fast`: all PASS. `pnpm -C apps/desktop test`: 2047 + 92 passed. `node --test scripts/*.test.mjs`: 72 passed.
- `cargo test -p monolith-adapter-claude -p fake-claude -p monolith-desktop -p runtime-tests`: all passed; bindings up to date.
- Vite dev mocks (port 1590): `ref:work|one|limit|moved|changes` in both themes pass `sizes.mjs` (column 700, first bubble 304 x 38, lines and foot 26, notice 700 x 42) and match the pictures in the transcript; opened work, every failure cause, todos, queue, Changed files, narrow; opening 2,000 steps: longest frame 12.3 ms, scrolling p95 6.1 ms; a row in view stays put while a reply streams and ends with the view scrolled up.

## Deviations
- Copy under the last answer shows while its foot is pointed at or focused: the pictures draw the foot without it.
- The dock still shows today's card in the composer's place (CardDock is CH-2); the card's bare keys are gone now. The composer's own Esc still interrupts (PromptBox, CH-3).
- `accountMoved`, `accountMoveUndone`, `handedOff` are parsed here with `{ from: { name }, to: { name } }`; Undo shows only with a handler (AS-3); `continueFailed` has no action yet; a gone conversation offers New chat (no summary dialog yet).
- A process that exits in a turn becomes the line `exit` (or `start` before init) in the timeline; a stop or app exit is "Stopped". Codex-only causes are left out (no Codex now).
- `chat/turnFiles.ts` is the chat's own (FE-1 may merge it); Changed files and Diff open today's diff tab.
- `formatMoment` is month-first ("Dec 24") as the spec's times say; the quit dialog reads so too.
- Warnings and notifications other than the three restarts are no rows; the Context Log (CT-1) is to show them.
- The moved divider's time comes from the mock (19:29; the picture says 19:42, after the scenes' clock).
- `prose.css`: `.md > :last-child` came before the margin rule of equal weight and lost; moved after it (8 px under every answer).
- A finished turn's rows are a derived made in an `$effect.root` of its own, and opened keys are followed by bucket until first opened: state made inside the reaction that reads it is not followed by it.
- Merge with main: `GitTab.svelte` takes SH-2's states and main's list (no `problemDetail`).
- One own unpushed commit was amended to fold a formatter fix in (`281c4416`).

## Not verified
- A live run of the Tauri app with fake-claude (only the Vite dev mocks).
- The card's wait for a typing pause (no test), and reveal from Search and from the Agents panel in a browser (unit tests of `rowOf`, `topKey`, the folds).
- A 360 px chat column: the window's minimum is 900 px; the narrow scene is 900 x 560 with a panel.
