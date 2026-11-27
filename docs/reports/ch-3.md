# CH-3 Chat: composer, pickers, queue, New chat

Branch `task/ch-3` (worktree s3), on main `ccfbb606` (gp-1, bp-1, br-2 landed; br-2's browser theme effect moved into `shell/AppShell.svelte`) with `task/ch-1` and `task/as-2` merged (neither on main yet). Spec: [chat.md](../design/redesign/chat.md) 2.1, 2.7, 2.9 to 2.12, 2.14 (bars but the terminal's), 5.2 composer half, 5.3 home and queue, 6.6, 6.7.

## Built
- **Composer** (`components/composer/`): `PromptBox` on the DS (Textarea bare, FilePick + IconButton Attach, files above the text: pictures 64 px, chips 30 with name and size, close on the corner; drag "Drop to attach"); Send and New line through the keymap, Up in an empty box edits the last queued message, an IME keeps its keys, Esc only closes an open list. `/` (`SlashList`) and `@` (`MentionList`) are DS pick lists in a popover the width of the box: groups Recent, Project, Plugins, Account, Connectors, Built in; bold matched letters; "Nothing matches", "No files", Loading, a failed read with Try again; a list closed by Esc stays closed until the word changes.
- **Pickers**: `ModelMenu` (catalog rows with descriptions, "Default" on the account's default, "Uses credits", Loading, failed + Try again), `PermissionMenu` (Ask first, Accept edits, Plan, Auto with what each does, off with why; Bypass in a chat only, its dialog unless opted in), `EffortMenu` (Default, levels, Ultracode last; a level turns it off; the chip says what the CLI applies, "High, capped"), `ProjectMenu` (projects, a field from nine on, the project's worktrees, New worktree, Add project). A pick on its way spins; a later one says so in its tooltip; a refused one is the dock's notice. Chips collapse at 560/500/440 (account 640) and keep their names in tooltips.
- **Chat composer** (`chat/ChatComposer`): Stop beside Send while a turn or the chat's agents run, "Stop now" (forced stop) after 8 s; Send queues while a turn runs; `ContextLeft` "12% context left" at 20 % or less, opening Context, Usage. The credits question is a `ConfirmDialog`.
- **Dock**: `ComposerNotice` shows one notice, the newest: `RefusalNotice` (the 2.7 table, one sentence, at most one action; the cap's menu of idle chats of the same account and Stop all), failed picks ("The model was not changed: …"), queue refusals, refused files, Monolith's own trouble with "Stop the chat"; `GoalLine`; the checklist line never with the setting off; `QueueList` with Send now, Edit (before what the box holds, files kept) and Remove (notice with Undo); `ComposerBar` for archived, worktree removed, folder missing, conversation lost.
- **New chat** (`components/NewChat.svelte`): heading, the missing step, notices (refusal, "{account} has no {model}", refused file, missing folder), the composer of 760 x 120 with project, account, model, permission, effort; files only start a chat; a refused start keeps text and files; Sign in in Send's place for a signed-out account; `/` lists what chats of this project and account last knew; model and effort start from `chat.defaults.claude` (new setting key, Rust and store).
- **Stores**: `HomeStore` (worktree pick per project, files-only start, defaults), `ChatActionsStore` (`editQueued`, `removeQueued`, `branch` on the click without a dialog), `SessionsStore.stopNow`, `failedAction`, `SessionView.{files,stopAt,focus,problem}`, `OptionsStore.catalogState`, `WorktreesStore.askCreate(projectId, oncreated)` and `of(projectId)`.
- **Trust 6.7**: `TrustReport.portable` (the fingerprint without the folder's path) recorded with a project's trust; a worktree whose portable fingerprint equals it is trusted and gets its own record at its first launch; ADR 0010 amended.
- **Removed** (grep-clean): `Composer`, `Home`, `OptionChips`, `FableConfirm`, `WarningBanner`, `SlashMenu`, `AtPicker`, `AttachmentChips`, `composer/slots`, `GoalChip`, `WorktreeChip`, `BypassModeItem`, `RefusalCard`, `CapRefusal`, `BranchDialog`, `ContextRing`, `ExtensionsChip`, session pills, and the words only they used.

## Checked
- `scripts/check.ps1 -Fast`: all PASS. `pnpm -C apps/desktop test` (2128 + 92) and `node --test scripts/*.test.mjs` (79): pass.
- `cargo test -p monolith-desktop -p monolith-adapter-claude`: pass (499, 329); bindings regenerated.
- New tests: composer keys, the queue's merge, Edit and Remove with Undo, branch on the click, New chat's draft (files only, refusal keeps, worktree pick, defaults), `PromptBox` DOM (keymap, IME, Esc on an empty `/` list, Up edits the queue, refused file), Send and Stop, the context figure, refusals (c5 R1 over every code), worktree trust (equal, one hook more, one setting changed, project not trusted).
- Vite dev mocks (port 1530): `ref:new` and `ref:work|limit` in both themes pass `sizes.mjs` (760 x 120, 700 x 90, chips as drawn) and match the pictures; 40 composer scenes looked at (menus, lists, files, queue, todos, goal, context, Stop now, bars, refusals, split at 422 px).

## Deviations
- Commit `9806b9f9` (settings) also carries the deletions of the old composer parts, staged before it; history is not rewritten.
- New chat's Send is disabled until there is text or a file (2.1); the picture draws it enabled.
- Worktree rows come from Monolith's registry and New worktree opens the old create dialog in "create and pick" form until git.md's `NewWorktreeDialog` (GT-2); the dialog is not restyled.
- "Locate" of a missing folder is "Open settings" (Projects) until AS-4's `project_relocate`.
- `@` in New chat lists the project's folder also with a worktree picked (no worktree scope in `ws_*`). Over since the last section: a worktree scope lists the worktree's folder.
- Refusals: `identity` and `chatIdentity` keep two sentences; `policyVersionBlocked` keeps its own; `cliMissing`/`belowGate` are a line with How to install/update (no ProgramLine: PC postponed).
- The catalog's own "default" row is not listed; the model it stands for says "Default".
- A lost conversation shows its bar even while a stale process runs.

## Not verified
- No Tauri dev app with fake-claude; the live scenes changed here (`live-worktree`, `live-queue-edit`, `live-fable`, `live-interrupt`, `live-preview-at`) were not run.
- "Stop now" against a CLI that really ignores an interrupt (only the `stop-hangs` mock).
- A 360 px column (the narrowest seen is the split at 422 px).

## Early review, step 1: CH-1 and main merged (2026-11-27)

`task/ch-1` merged at 0ed986e9 (in caad5665) and again at its tip 0ea6fddc (0369a745, its report only), main 5314e26a in a52500d7. CH-1's tip carries main with GT-2, AS-4, FE-1, SH-3 and SH-4. Eleven files conflicted:
- `i18n/en/worktrees.ts` takes GT-2's `worktree.new.*`; the old create dialog's, the home chip's and the base menu's words go (their components are gone on both sides). `previews.ts` drops `mention.` (gone here) and the four preview keys FE-1 removed.
- `worktrees.test.ts` follows the merged store: `askCreate(request)`, `confirmCreate(branch, base)` with the plan's hooks, a refused Create for a changed hook reads the plan again; the home chip's tests (`begin`, `homeOf`, a start after Create) go with the chip. `shortBranch` (the project chip's "atlas, cedar-3f2") is back in `worktrees/model.ts`, with a test.
- `chatActions.test.ts` keeps both sides' notice records (the Undo action and its run); `settings.svelte.ts` takes main's Try again of unsaved settings beside `chat.defaults.claude`; `open.ts` takes main's (`openChatDiff` went with FE-1); `activity.md`, `browser.mjs` and `live.mjs` take main's.
- `rules.test.ts`: the focus list is what the merged tree holds; the primary-button scan now finds ten strings (the old composers' went), so it checks that the primitives are among them and that there are more than five. `c5.test.ts`: Sign in again is `ChatView`'s (CH-1 passes it to the dock).
- `ui-debt.json` recomputed from both lists: 89 files that exist and still break a rule.
- `bindings.ts` regenerated: `chat.defaults.claude` is a `SettingKey` again (the merge had taken main's bindings).

Adapted to what landed:
- New chat's "New worktree" opens GT-2's `NewWorktreeDialog` through `git.newWorktree` (Git's list is read again after Create); Create picks the worktree for the draft. The old create dialog and `CliWorktrees` are gone (GT-2), so the deviation "the old create dialog in create and pick form" is over.
- Git's "New chat here" on a Monolith worktree's row picks that worktree in New chat (`sessions.home.pickWorktree`, in place of the home chip's `worktrees.chatIn`).
- New chat shows SH's `FirstSteps` in place of its own missing-step notice; Add project is the shell's `addProject`.
- The message box keeps main's autofocus fix (untracked, never behind a modal); its test passes the composer's props.
- Locate (AS-4's `project_relocate`): New chat's line "The folder of {project} was moved or deleted" offers Locate (chat.md 2.1) through `projectSettings.locate`; a refused move says "Not located: {reason}" in a line of its own, closing it brings the folder's line back; a closed picker changes nothing. `newChat.dom.test.ts`. The chat's bar keeps "Open settings" (2.14 draws it so).
- `docs/design/worktrees.md` names the dialogs of git.md 2.9; `live-worktree-remove` ticks the unknown check by its words and clicks "Remove".

| What | Result |
|---|---|
| `check.ps1 -Fast` on c9642ba9 | 8 passed, 0 failed, 0 skipped (590 s) |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 2577 and 92 pass; 79 pass |
| `cargo test -p monolith-desktop -p monolith-adapter-claude` | 590 and 380 passed; `git::tests::undo::every_operation_is_taken_back_to_the_byte_and_done_again` (GT's) failed once under load ("this commit is already pushed") and passed alone (377 s) |
| Vite mocks on 1520: `ref:new`, `ref:work`, `ref:limit` (dark and light), `new-missing`, `-located`, `-refused`, `new-worktree`, `-picked`, `git-worktree-new-chat` | all get there and pass `sizes.mjs`; the dialog of a new worktree opens over New chat and its Create shows "monolith, aspen-41c" on the project chip; Git's New chat here shows "atlas, cedar-3f2" |

Still open:
- `@` in New chat lists the project's folder also with a worktree picked: `ws_*` has no scope for a worktree that has no chat yet (a project's scope lists its worktrees as roots, but not a worktree's subfolder for a project below the repository's top).
- The live scenes with fake-claude were not run in this step (no Tauri dev app).

## Review fixes (2026-11-27)

`task/ch-1` merged again at its tip `340ff556` (with main `a3a44263`, GT-3), cleanly, and before the end at `4de36b3e` (main `74d35b4e`, FE-2): `scripts/ui/files.mjs` takes FE-2's rewrite with CH-3's chat box helper, `ui-debt.json` keeps the files of both lists that exist (85). Sixteen findings of the review; fourteen fixed, two of them the same (the row at 374 and at 360 px), none rejected:

| Finding | What changed |
|---|---|
| Typing after Edit of a queued message came out reversed | The box's focus request is taken once and let go (`onFocused`); the effect no longer reads the draft |
| Stop stayed a busy no-op, then "Stop now" | `SessionView.stopAt` is `{ at, what: 'turn' \| 'agents' }`: set when the interrupt or the agents' Stop goes out (or "Stop all" of the question), cleared when refused, when the turn ends (`#setState`) or when what Stop would stop now is another thing (`stopTarget`); after a turn's Stop, Stop stops the agents that run on |
| Send left the box at 374 and 360 px | Under 560 px the context figure is "12%" with the sentence as tooltip (`composer.contextLeft.short`); chips with a name shown give way (`shrink`), icon-only ones never; a cut name is in the tooltip (`composer/cut.svelte.ts`); scenes `composer-split-context` and `composer-360-context` check that nothing leaves the box (`checkComposer` in `sizes.mjs`) |
| New chat read the catalog in a loop | `loadProfileModels` untracks its own state; New chat reads once per account; an empty catalog offers "Default model" as a row |
| Effort chip named the pick | It names the applied level; the tooltip says "{picked}, capped" |
| New chat's `/` offered terminal commands | `chatCommands(session)` (items, terminal-only, skills) for both composers |
| Defaults came back after a setting changed | `useDefaults` applies once per draft (again after a start); the drop also follows the draft's model |
| Ask first without the reason | `startModeOff`; the permission chip's tooltip names policy or model |
| Worktrees' read without states; New worktree never disabled; search fell on New worktree; project chip without tooltip | Worktrees store keeps `listState`; the menu shows Loading or the reason with Try again; New worktree and Add project are one sticky block of `PickList.Add` rows (the DS row takes `disabled` and `why`), only with an empty query, New worktree disabled with "No repository in this folder" when Git's look (read as the menu opens) finds none; a cut project name is in the chip's tooltip |
| Drag look | Card in its hover tint with the words alone, dashed `lineStrong` also while the box has the focus (its focus border applies only while nothing is dragged over it, as the rule of focused borders wants) |
| `/` list over the tab strip in New chat | The lists open below New chat's box (`lists="bottom"`) and stay inside the tab's view (`Popover.Content boundary`) |
| `/` list stayed after Tab | The box's blur closes an open list for its word (not on a window switch); a press in a list keeps the focus |

Also: the dev mocks' Git finds a repository in the worktree flags' project (its plan had one), so `new-worktree` gets there.

Checked on the final tree: `check.ps1 -Fast` 8 passed, 0 failed, 0 skipped (460 s, after the merge; lint, svelte-check and scan-sensitive again after the last commit); `vitest run` 220 files, 2737 tests (the LSP end-to-end test needs `cargo build -p fake-lsp` after FE-2: a stale binary fails it); `node --test scripts/*.test.mjs` 79; every scene of `composer.mjs` and the new ones over the Vite mocks on 1520. Mock probes: typing after Edit keeps its order, Stop after a turn's Stop is free and stops the agents, "Stop now" after 8 s with `stop-hangs`, `/lo` in New chat lists nothing, the project menu's states. No Rust changed, so no cargo tests ran for these fixes. `design:focus` fails on the gallery's bare input also without these changes (not CH-3's).

## After the dependencies landed (2026-11-27)

Main `9202139f` merged in `6d6f6ae0`, cleanly. Since this branch's last sync at `4de36b3e` main gained only CH-1's merge (`db01809a`, the same tree as CH-1's tip merged here before) and STATUS. CH-1, AS-2, GT-2, AS-4, FE-1, FE-2, SH-3 and SH-4 were merged and adapted to in the steps above, so nothing of theirs changed here.

The one item that still waited is done: chat.md 2.1 says "`@` lists the project's folder (worktree folder when one is picked)", and `ws_*` had no scope for a worktree without a chat.
- `WsScope::Worktree` (`workspace/mod.rs`, dfc279a6) has the roots that a chat started in the worktree has before it has options of its own: the worktree, its cwd when the project is below the repository's top, and the project's added folders. A removed worktree has no roots. An unknown id is "not found". Every `ws_*` and `fs_*` call that takes a scope accepts it. Bindings were regenerated.
- New chat's `@` (facec558) asks the picked worktree's scope (`worktreeMentions`) and otherwise the project's scope. For a project below the top it lists the project's place inside the worktree (`chatCwd`), as a chat there does.
- The code that reads a scope's project handles the new kind: `layout.projectOfScope` (a tab's project, also used by `workspace/open.ts`), the LSP server folder (`folderOf` returns the worktree's), and a stored tab's target. Only the `@` list creates a worktree scope.
- In the dev mocks, a worktree scope lists its project's files. The new scene `new-worktree-mention` picks cedar-3f2, types `@`, and fails if the list is empty.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 2741 and 92 pass; 79 pass |
| `cargo test -p monolith-desktop` | 620 passed, 1 ignored (379 s); new: `a_worktree_scope_is_its_folder_its_chat_folder_and_the_project_added_folders` |
| New tests | `mentions.test.ts` (the scope asked, the cwd preferred), `newChat.dom.test.ts` (worktree picked, then the project's folder), `layout.test.ts`, `strip.test.ts`, `lsp/clients.test.ts` |
| Vite mocks on 1520: `new-worktree-mention`, `new-worktree`, `new-worktree-picked`, `ref:new`, `composer-mention`, `new-slash` | all reach their state; `ref:new` still matches the reference picture; with cedar-3f2 picked, `@` lists the folder |

Still not verified: the live scenes with fake-claude. They run as one sequence of about a hundred scenes, starting with the account sign-in, and were not run in this step.