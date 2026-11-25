# CH-1 Chat: transcript

Branch `task/ch-1` (worktree s9), built on main `9fe8eedc` (DS-3 landed) with `task/sh-2` merged; since merged with main `32815627`, where all its dependencies have landed (see "After the dependencies landed").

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
- Merge with main: `GitTab.svelte` is main's, as SH-2 landed.
- One own unpushed commit was amended to fold a formatter fix in (`281c4416`).

## After the dependencies landed

`main` 32815627 merged (SH-2 as it landed, AS-1, BR-2, BP-1, GP-1, GT-1b; DS-3, PT-1 and AI-1 were in already), 14 conflicts:
- AS-1 had removed `chat.showCostEstimate` and the footer's cost as well: its `settings.rs` (`setting_keys!`) and settings store (`settings.get`/`set`) stand. `TurnFooter`, `ChecklistSection` (deleted here) and `ChatsSection` (deleted there) stay deleted; the i18n areas keep this branch's keys, `lifecycle` takes main's Archive hint.
- The chat's links to Settings take AS-1's section ids: Sign in falls back to `aiAccounts`, the CLI's refusal opens `about` (`Transcript`, `ComposerNotice`).
- `workspace/open.ts` keeps `openChatDiff` beside AS-1's `openPicked`; `ui-debt.json` is what both lists still hold (157); `docs/design/activity.md` takes AS-1's setting text beside the checklist line.
- `bindings.ts` regenerated: equal to main's (this branch's only Rust IPC change, the cost key, is on main too).

What had waited, done now:
- The checklist line follows AS-1's setting `chat.checklist`: with it off the line never shows (2.11); a test in `workflows.test.ts`.
- The scene `activity-esc` (Esc and the kept note, both gone) is `activity-stop-key`: Ctrl+. while background work runs stops the turn, the spared tasks run on, no dialog.
- The live scenes of the chat ran against the dev app with fake-claude (`MONOLITH_HOME=…\Monolith-dev\ch-1`, 1590/9309) and were brought up to date: `live-retry` clicks Try again, `live-bg` opens Started agents only while its agent works, `live-activity` presses Ctrl+. in the chat's column (in the Agents panel it does nothing, as 2.20 says), `live-checklist-on` uses Settings › General, `live-workflows` opens New chat with Ctrl+N.
- Still waiting, as above: CardDock and the composer's Esc (CH-2, CH-3), Undo of a move and the summary dialog (AS-3), warnings (CT-1), `turnFiles` (FE-1), reveal from Search (SH-3) and from the Agents panel's own rows (AI-2).

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 2184 and 92 pass; 79 pass |
| `cargo test -p monolith-adapter-claude -p fake-claude -p monolith-desktop -p runtime-tests` | 1179 passed, 0 failed, 1 ignored |
| `ref:work\|one\|limit\|moved\|changes`, dark and light, Vite mocks on 1590 | pass `sizes.mjs`; the transcript as in the pictures (the header's chip, the composer and the panels are other packages') |
| The chat's mock scenes (`chat-*`, every `chat-failed-*`, `activity-checklist-*`, `activity-stop-key`) | all get there. `chat-long`: longest frame 30 ms opening 2,000 steps, scrolling p95 6.3 ms, with the machine at 100 % CPU; the commit before the merge measured the same 30 ms in the same minutes (the 12.3 ms above was a quiet machine) |
| Live, fake-claude: sign-in, project, trust, `live-start`, `-agent`, `-answer`, `-interrupt`, `-crash`, `-retry`, `-stop`, `-denied`, `-reload`, `-bg`, `-activity`, `-checklist-on`, `-workflows` | the turns fold to "Worked" and open to their steps (Read, Ran, Used; "Denied by Auto mode", "Denied by a rule"), the question's record "Answered Color", "Stopped" after Ctrl+. and after the composer's Stop, "Claude stopped" with Details and Try again on the latest failure only, "Continued after Map the crates finished" for the CLI's own turn, "Started agents" while an agent works; all replayed the same after a reload |

## Not verified
- The checklist line in the live app: fake-claude's turn that makes the list ends, and the CLI's next turn (after the workflow) does not touch it, so the line is gone before a capture (2.11; the mocks and unit tests show it).
- The card's wait for a typing pause (no test), and reveal from Search and from the Agents panel in a browser (unit tests of `rowOf`, `topKey`, the folds).
- A 360 px chat column: the window's minimum is 900 px; the narrow scene is 900 x 560 with a panel.
