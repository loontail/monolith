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
- `@` in New chat lists the project's folder also with a worktree picked (no worktree scope in `ws_*`).
- Refusals: `identity` and `chatIdentity` keep two sentences; `policyVersionBlocked` keeps its own; `cliMissing`/`belowGate` are a line with How to install/update (no ProgramLine: PC postponed).
- The catalog's own "default" row is not listed; the model it stands for says "Default".
- A lost conversation shows its bar even while a stale process runs.

## Not verified
- No Tauri dev app with fake-claude; the live scenes changed here (`live-worktree`, `live-queue-edit`, `live-fable`, `live-interrupt`, `live-preview-at`) were not run.
- "Stop now" against a CLI that really ignores an interrupt (only the `stop-hangs` mock).
- A 360 px column (the narrowest seen is the split at 422 px).
