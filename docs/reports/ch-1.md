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
- Copy stands under the last answer at all times (H19, 7.3), though the pictures draw the foot without it.
- A PDF page's thumbnail and lightbox say "Page 3", not 2.8's "Page 3 of 12": a read's facts hold the pages it took, never the document's count.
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
- Still waiting: `components/chat/panel/PlanTab.svelte` and `panel/plan.ts`. Section 8 removes the panel's plan tab, and `TodosTab` is gone, but SH-2's `shell/views/DocTab.svelte` shows the plan through `PlanTab`, and `sessions/approvals.test.ts` renders it (`planFileName` too). CH-2 deletes both when its `PlanDocument` takes the `doc` tab.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 2184 and 92 pass; 79 pass |
| `cargo test -p monolith-adapter-claude -p fake-claude -p monolith-desktop -p runtime-tests` | 1179 passed, 0 failed, 1 ignored |
| `ref:work\|one\|limit\|moved\|changes`, dark and light, Vite mocks on 1590 | pass `sizes.mjs`; the transcript as in the pictures (the header's chip, the composer and the panels are other packages') |
| The chat's mock scenes (`chat-*`, every `chat-failed-*`, `activity-checklist-*`, `activity-stop-key`) | all get there. `chat-long`: longest frame 30 ms opening 2,000 steps, scrolling p95 6.3 ms, with the machine at 100 % CPU; the commit before the merge measured the same 30 ms in the same minutes (the 12.3 ms above was a quiet machine) |
| Live, fake-claude: sign-in, project, trust, `live-start`, `-agent`, `-answer`, `-interrupt`, `-crash`, `-retry`, `-stop`, `-denied`, `-reload`, `-bg`, `-activity`, `-checklist-on`, `-workflows` | the turns fold to "Worked" and open to their steps (Read, Ran, Used; "Denied by Auto mode", "Denied by a rule"), the question's record "Answered Color", "Stopped" after Ctrl+. and after the composer's Stop, "Claude stopped" with Details and Try again on the latest failure only, "Continued after Map the crates finished" for the CLI's own turn, "Started agents" while an agent works; all replayed the same after a reload |

## After the review

Sixteen findings, all checked against the code and fixed (none rejected); main `283e8da9` (AS-4, GP-2, CT-3) merged, `ui-debt.json` keeps what neither side took out (148).
- Blocker, the transcript could not be scrolled: `VirtualList`'s `setTop` read the `scrollTop` state inside the effect that places the view, so every scroll placed it again with stale anchors and snapped back. The placement follows only a new layout (`untrack`), reads the position from the scroller, and takes anchors from the drawn rows when none were taken for that layout. Wheel, scrollbar, PageUp, Home, End, Alt+Up and reveal move the view and it stays (scene `chat-scroll`, which fails on the old code).
- The column lines up with the dock beside a page and with a docked panel: the rows' padding gives back the list's 8 px scrollbar room on each edge (`webs`: text, last bubble and composer all 296 to 738; full width a centred 700 px column).
- A `processExited` ends only a turn the CLI had (a confirmed message's, one it began, or while it worked): the restart before a send (Bypass, tools) no longer puts "Stopped" under the message just sent nor splits off its reply; an exit before the runtime took a message leaves it to the send's refusal.
- N1: the send keeps a preview for images only and the bubble draws a picture only for an image; a PDF is its name chip.
- Try again only on a turn a message of the user's began (a wakeup, a cron or an agent's end has none to send again; the line's other actions stay). After Try again or Compact, and Try again under a message not sent, the focus goes to the transcript, never to the page (`components/chat/focus.ts`, scenes `chat-failed-*-act`).
- Copy stands under the last answer at all times (H19, 7.3).
- Alt+Up and Alt+Down focus the bubble itself and the answers too, so Shift+F10 and the menu key open their menus (Copy, Branch from here; Copy answer, Copy selection).
- The live line stays away while an agent of the turn runs and nothing of the main thread does, a checklist beside the agents included (`ref,chat-todos,open:working` shows only "Started agents").
- PDF pages say "Page 3" (deviation above); the message's tooltip is month first with the year only when it is another (`formatDateTime`); the diff head's path link keeps room for its ring and Diff draws its ring inside (`--focus` reports nothing on `chat-work-open`).
- The unit test of 300 steps asserts no wall clock; `chat-long` measures the frames. The fold scenes check the first row in view that is left (a foot may go when a new message makes another answer the last).

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 2320 and 92 pass; 79 pass |
| `cargo test -p monolith-adapter-claude -p fake-claude -p monolith-desktop -p runtime-tests` | 1252 passed, 0 failed, 1 ignored; bindings up to date |
| `ref:work\|one\|limit\|moved\|changes` in both themes, `chat-scroll`, `-foot`, `-fold-holds`, `-open-holds`, `-long`, `-work-open`, `-todos`, `-narrow`, every `chat-failed-*` and `-act`, Vite mocks on 1590 | all get there and pass `sizes.mjs`; opening 2,000 steps: longest frame 24.3 ms, scrolling p95 6.3 ms |

## Not verified
- The checklist line in the live app: fake-claude's turn that makes the list ends, and the CLI's next turn (after the workflow) does not touch it, so the line is gone before a capture (2.11; the mocks and unit tests show it).
- The card's wait for a typing pause (no test), and reveal from Search and from the Agents panel in a browser (unit tests of `rowOf`, `topKey`, the folds).
- A 360 px chat column: the window's minimum is 900 px; the narrow scene is 900 x 560 with a panel.

## Landing (2026-11-26)

Main 6f3a5dc (gt-2 landed; the branch already held 5ef6fc0 through f0a9b90) merged in 515b418: only `docs/STATUS.md`, no conflict. `bindings.ts` equals main's; store migrations (0001, 0003-0007) and ADR numbers stay unique (the branch adds none, it edits T36 in 0003); `git grep -i` for the old name is empty.

| What | Result |
|---|---|
| `check.ps1` (full) on 515b418 | 12 passed, 0 failed, 0 skipped (1865 s) |

## Integration with FE-1, SH-3 and SH-4 (2026-11-26)

Main 93e93169 (FE-1) merged in 5ab5c843, main 67c3dfa7 (SH-3) in 45bcf42a, main 92f50768 (SH-4) in c10e1bc2.

FE-1, 13 conflicts:
- The review queue goes as FE-1 removed it (`ReviewHunk`, the `review` area); `TurnFooter`, `ToolDetails` and `PatchView` stay deleted here. The i18n areas keep what neither side removed (`turn.*` and `toolCard.*` out with this branch, `preview.openAsText` and `layout.diff.open` out with FE-1).
- `chat/turnFiles.ts` is FE-1's model (each file's changes as hunks, `created`, `firstLine`, `firstAdded`), with this branch's `editCounts` for a step's numbers and `turnFiles(edits)` over one turn's edits in place of `buildTurns` (the transcript's turn end already holds its own edits); FE-1's tests moved to it.
- Changed files (chat.md 2.6) and a finished edit's Diff open the file's tab in Diff where git shows a change of it (`hasDiff`), else in Edit at the first line the turn changed (or the line that holds what it wrote). `openChatDiff` and the diff tab it opened are gone (FE-1 removed the `diff` kind). New `ChangedFilesMenu.dom.test.ts`: Diff, Edit at the top-most line, the list with a gone file, a gone single file.

SH-3, 3 conflicts:
- Search's reveal moves from the old `ChatView` into `Transcript`. `sessions.reveal` takes the words Search found (kept in `revealing`, as SH-3 has it, until the transcript has the row of their stored event) or a panel's call by its key (the view's request); both open the fold that hides it, and Search's words are lit once the row is drawn (`revealKey`, `showHit`). `revealKey` stops at a turn that failed or was stopped as at one that answered (a case in `reveal.dom.test.ts`, with one for the store's two requests).
- After a pick, Search gave the keys to the chat's composer only; where a card waits in the composer's place the focus stayed on the page. `shell/focus.ts` takes that card too; `search-focus` opens a chat that asks, one that does not, and a message in a chat that asks (a DOM case beside it).
- C5 scans SH-3's shell parts beside the transcript's (44 files).

SH-4: only `ui-debt.json`. It is recomputed after each merge from what both sides list and still breaks a rule (110, 107, 104). `bindings.ts` equals main's each time (this branch changes no IPC type), the store migrations and ADR numbers stay unique, and `git grep -i` for the old name is empty.

| What | Result |
|---|---|
| `check.ps1` (full) on 454b8aa7 (after FE-1) | 12 passed, 0 failed, 0 skipped (1749 s); vitest 2470 and 92, cargo 2178 passed, 8 ignored |
| `check.ps1` (full) on 2679e4d4 (after SH-3) | 12 passed, 0 failed, 0 skipped (1166 s); vitest 2545 and 92, cargo 2182 passed, 9 ignored |
| Vite mocks on 1640: every `search*` and `chat*` scene | all get there; `search-archived` lights "host refuses frame" in the transcript, `chat-changed-files` lists the four files; `chat-long` opens 2,000 steps with a longest frame of 30.3 ms, scrolling p95 6.2 ms |

## Integration with main 5314e26a and GT-3 (2026-11-27)

Main 5314e26a (two STATUS commits) merged in 0ea6fddc, main a3a44263 (GT-3) in 340ff556, both without conflicts. GT-3 brings its own IPC commands and ACL entries; this branch changes no IPC type. `bindings.ts`, the store migrations and the ADR numbers are as on main, and `git grep -i` for the old name is empty.

The first full gate failed in cargo-test on two load flakes of packages that landed before:
- `git::tests::list::a_repository_that_leads_to_another_computer_is_listed_with_the_reason` took 19.7 s of its 19 s bound while 13 cargo processes ran beside it. It passed alone three times of three (1.5 s, 1.3 s, 2.3 s) and in the next full run; the bound is left as it is (it is what tells a network wait apart).
- The `monolith-browser` live tests that stop an identity and open its folder again at once (`choices_reach_what_is_being_opened`, `every_process_of_the_browser_is_tied`, `identities_are_apart_and_wiped_at_exit`, `a_kept_profile_is_signed_in_after_a_restart`: `0x800700AA` or `FolderInUse`; `a_clear_has_the_folder_alone`, `stopping_an_identity_ends_what_is_being_opened`: files not free within 8 s), the family DS-3 and BP-1 recorded. Timing every stop showed the killed processes took up to 13 s to be gone at full load, while a stop waited 5 s at most and returned with the folder held. f7824643 raises that bound to 30 s (only for a process that never goes) and logs a warning when a stop runs into it. No test was changed; the six then passed three runs of three together and the whole crate once.

| What | Result |
|---|---|
| `check.ps1` (full) on 0ea6fddc | 11 passed, 1 failed (cargo-test, the flakes above), 0 skipped (1473 s) |
| `check.ps1` (full) on f7824643 | 12 passed, 0 failed, 0 skipped (1285 s); vitest 2568 and 92, cargo 2195 passed, 9 ignored |
| `check.ps1` (full) on 340ff556 (after GT-3) | 12 passed, 0 failed, 0 skipped (1674 s); vitest 2578 and 92, cargo 2254 passed, 9 ignored |
