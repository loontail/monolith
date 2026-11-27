# CH-4 Chat: header, menu, manual archive

Branch `task/ch-4` (worktree s6), from main `664ff14d` with `task/ch-1`, `task/sh-4` and `task/as-1` merged, then main `e4866d66` (AS-1 landed, plan R29) merged.

## Built
- The menu (chat.md 2.3, plan R29): `chat/menu.ts` (pure) and `components/chat/header/ChatMenu.svelte` on the design system's `Menu`: Rename (F2), Branch, Export, Archive; an archived chat Rename, Export, Unarchive, Delete…. An item that cannot run says why. The rename field keeps the title in place.
- Branch runs on the click (`chatActions.branch`, also Branch from here), the row's spinner until the new chat opened; a refusal shows in the chat, a trust refusal goes to the gate.
- Archive (2.15): at once, "Archived “title”" with Undo (opens it again), New chat of the project in its place; while a turn, a card, agents, commands or a schedule run, "Stop and archive?" (`ChatWorkDialog.svelte`) lists them first. Core: `session_archive(sessionId, archived, stop)` ends an idle process quietly and refuses work with `chatWorking` until `stop`. An archived chat shows "Archived" with Unarchive in place of the composer (`ComposerBar.svelte`).
- Export: "Exported" with Show in Explorer (`session_export_show`: only a file an export of this run wrote). Delete…: the design system's dialog.
- Path menu (2.8): Open, Open in browser, Add to message, Show in Explorer, Copy path, Copy relative path (the `Menu` primitive opens at a point for it, `at`). Every web address of a chat goes through the link dialog (source scan).
- Removed with grep proof (plan R29 and 2.3): the slot menu (`HEADER_MENU_ITEMS`) and its items (Stop, Open folder, Remove worktree, Continue in another account, Continue in a terminal, Compact now, Recap, Copy session id, Session details), the Branch dialog, `lifecycleMenu`, `branchMenuItem`, `cliSessionId`, `RECAP_TEXT`, `pickFile`; `session_terminal_command`, `TerminalCommand`, `shell_commands`, `TerminalDialog`, `TerminalItem`, `accounts.terminalCommand`; AS-1's `chat.archiveAfterDays` (key, store, tests); their strings, mocks, scenes and tests. `git grep -i -E "open in (the )?terminal|terminalResume|archiveAfterDays|chat_terminal|resume_command|TerminalDialog|TerminalItem|terminal_command|sessions-archived" -- ':!docs'` finds nothing.
- Docs: `docs/design/chat-structured.md` §25; `accounts.md`, `activity.md`, `ui-sessions.md`, `worktrees.md` lose the items that went.

## Checked
- `scripts/check.ps1 -Fast`: all 8 PASS; `-Only script-test`: PASS. `cargo test -p monolith-desktop --lib`: 498 passed (a git write test failed once under load, passed alone). `pnpm -C apps/desktop test`: 2170 + 92 passed.
- Vitest: `chat/menu.test.ts` (items, reasons, what archiving stops, only clicks archive, links, path menu), `stores/chatActions.test.ts` (Branch, Archive and its question, Undo, Unarchive, Export, Delete, Compact, queue), c5 and branch scans, settings.
- Dev mocks over Vite (port 1560): `chat-menu`, `chat-menu-light`, `chat-menu-archived`, `chat-archive`, `chat-archive-ask` (both themes), `chat-archived` (both themes), `chat-export`, `chat-delete`, `branch-here`, `chat-rename`, looked at in both themes.
- Live with fake-claude (`MONOLITH_HOME=%LOCALAPPDATA%\Monolith-dev\ch-4`, 1560/9306): sign-in, project, a chat, then Archive from the menu (the idle process ended quietly, `chat archive changed archived=true`). Every process started from the worktree was stopped.

## Deviations
- Plan R29 arrived while the package ran: Open in terminal and the automatic archive were built first (commits `cbc01c23` to `09f9daef`) and then deleted again (`2c9d55b3`); ADR 0034 was written and removed, so the number is unused.
- Delete's text says the CLI keeps its own copy "until its cleanup removes it": the number of days is not known to the app.
- The archived chat's bar is the only bar here; the worktree, folder and "cannot continue" bars are CH-3's, on the same `ComposerBar`.
- Merging AS-1 into CH-1/SH-2: `ProblemStrip` reads `problems.of('strip')` (Try again for an unreachable core kept); Settings sections renamed in the transcript's links (`aiAccounts`, `about`, `editor` with the shell row).

## Not verified
- The account chip in the header: AS-2's `AccountChip` lands with AS-2 (its branch places it in `ChatHeader`).
- Session details, Compact now and Copy session id have no entry point until CT-1 (Context) lands; `worktrees.openRemoval`/`openFolder` wait for GT-2.
- `ref:` scenes of the header (`sizes.mjs`): the reference draws no chat menu; the header's own sizes are CH-1's.

## Early review: sync with CH-1 and main (2026-11-27)

The stopped sync (a merge of `task/ch-1` `0ed986e9`, which holds main up to `ec4279b6`) was finished in `b8f116b1`; `task/ch-1` `0ea6fddc` (main `5314e26a`) followed in `e79404b0`. Main and CH-1's tip are both in the branch.

The 39 conflicts:
- Rust (`accounts.rs`, `ipc.rs`, `acl_commands.rs`, `settings.rs`): the other side's newer files without "Continue in a terminal" (`session_terminal_command`, `TerminalCommand`, `shell_commands`) and `chat.archiveAfterDays`, with `session_export_show` and `session_archive(…, stop)`. `bindings.ts` regenerated: no change.
- Archive: the other side's "Archived “title”" with Undo (`lifecycle.archivedNotice`) gives way to CH-4's `#archive` (the question first, then the notice); its Undo is `ui.undo`, and its two tests (the title as plain text, an untitled chat as New chat; a failed Undo keeps the chat archived) moved into CH-4's Archive suite.
- `slots.test.ts` checks the two composer slots only (`ACCOUNT_ROW_BADGES` went with AS-2, `HEADER_MENU_ITEMS` with CH-4); `side.test.ts` is CH-1's; the i18n areas, ports, mocks, stores and `ui-debt.json` keep both sides' removals.
- Docs: the other side's text, with CH-4's lines kept (the menu without Stop in `activity.md`, the earlier lifecycle and Branch UI marked as before §25 in `chat-structured.md`; `accounts.md` puts "Continue in" in the account chip's menu).

After the merge, what had waited on GT-2 and the rest of R29:
- `worktree_open_folder` had no caller since the menu's Open folder went; GT-2's worktree menu shows the folder with Show in Explorer. Deleted with its ACL entry, binding, port, offline runtime entry, store method, mock and the strings of the old items (`worktree.openFolder`, `.openFolderHint`, `.openFailed`, `.remove`, `.removeHint`). `worktrees.openRemoval` stays: GT-2's Remove uses it.
- Scenes that drove removed menu items: `worktree-remove-refused` and `live-worktree-remove` deleted (removing a worktree is Git's: `git-dialog-remove-worktree`, `git-remove-worktree`); `live-mode-launch` ends the idle process with Archive and Undo in place of the menu's Stop.
- "Archive after" is gone from the gallery's Settings page and General's notes; the gallery's selects carry other sample names.
- AS-2's `AccountChip` stands in the header (CH-4's "not verified" item); the c5 scan pins it there.

| What | Result |
|---|---|
| The acceptance grep of chat.md CH-4 (`open in (the )?terminal`, `terminalResume`, `archiveAfterDays`, ..., `sessions-archived`), outside docs | empty; "Archive after" is in no file outside docs either |
| `check.ps1 -Fast` on the tip | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 2570 of 2572 passed; the two Projects cases of `settings/pages.dom.test.ts` ran out of time under the machine's load and pass alone (10 of 10), as in the run before |
| Dev mocks over Vite (1560): `chat-menu`, `-light`, `-archived`, `chat-archive`, `chat-archive-ask`, `chat-archived`, `chat-export`, `chat-delete`, `chat-rename`, `branch-here` | all get there; the header carries AS-2's chip beside the menu of four items |
| `cargo test -p monolith-desktop --lib` (bindings, `ipc::`, `worktrees::`, `sessions::` with the click-handler guard, `shells::` with its source scan, `accounts::`, `settings::`) | 1, 32 and 71 passed, 0 failed |
| `node --test scripts/ui-debt.test.mjs` | 2 passed |

Still waiting: Compact now (`chatActions.askCompact`, `CompactDialog`), Session details and Copy session id get their entry points with CT-1 (Context), which has not landed. gp-1's note "CH-4: `GitIdentities::for_folder` for the resume command" is void (R29: there is no resume command).
## Review fixes (2026-11-27)

Main `a3a44263` (GT-3) and `task/ch-1` `f7824643` merged first; both merges were clean.

| Finding | Verdict | What changed |
|---|---|---|
| A branched chat stays on "Loading…" | fixed | `BranchStore.branch` and `HomeStore.start` mark the new chat `loaded` (it has no stored events; a branch's parents come from the lineage). A new chat whose first message was refused had the same hang. Scene `chat-branch`. |
| "Stop and archive?" opens with no rows (schedule, watcher, CLI busy, still starting) | fixed | `chatWork` counts a message on its way (`sending`, a launch with no process yet), cards, the CLI's `running`/`requiresAction`, agents and commands, watchers (the CLI's ambient count) and each wakeup or cron (its words, else its time). After a `chatWorking` refusal `refusedWork` never lists nothing ("Background work"). Scene `chat-archive-ask-background`. |
| Archive in the core had no test | fixed | `runtime-tests/structured_actions.rs`: idle chat ends quietly and takes no message until unarchived; turn, wakeup, watcher refused by name, `stop` ends them first; a send that is still launching goes first. Unit test of `CloseFacts::work`. |
| A send that is still launching is archived without a question | fixed | `ChatSession::archive` takes the launch lock (a send under way finishes, then its turn counts) and sets the archived flag under it; `send_message` refuses `chatArchived`. A process still starting with nothing sent ends quietly; a pending control request is not the user's work. The store write that fails undoes the flag. |
| An archived chat still takes messages from its rows; a card hides behind the bar | fixed | `Transcript`'s Retry, Try again and Compact need a chat that is not archived; the core refuses the send; `ChatDock` draws an open card before the Archived bar. |
| `ws_pick_file` left with no caller | fixed | Deleted with its ACL entry, binding, `WorkspaceApi` pick, mock and the file picker of `external.rs`. `RootKind::Pick` stays (licences, office, Git, browser files). |
| Four path menu strings without a user | fixed | `paths.menu.vscode`, `.cursor`, `.zed`, `preview.tree.open` (and the empty `preview.tree.` prefix) deleted; `i18n/used.test.ts` now also checks `lifecycle`, `previews` and `documents`. |
| Duplicate of the dialog finding (refusal carries no items) | fixed with it | Spec 6.5's `chatWorking { items }` is not a field: `CommandError` has none, and adding one to every command's error for this one refusal is out of proportion. The core's message names the items; the window lists what it knows, and the refusal's facts are the same ones the window mirrors. |

Checked: `check.ps1 -Fast` 8 passed; `cargo test -p runtime-tests --test structured_actions --test structured_close --test structured_lifecycle --test structured_branch` all passed; `cargo test -p monolith-adapter-claude --lib structured` 39 passed; `cargo test -p monolith-desktop --lib` `sessions::` 31, `ipc::` 14 (bindings regenerated); vitest over `chat`, `stores`, `sessions`, `i18n`, `dev`, `workspace`, `components/chat` 845 passed; `node --test scripts/ui-scenes.test.mjs scripts/ui-debt.test.mjs scripts/ui-rules.test.mjs` 26 passed. Scenes over a UI build: `chat-branch` (no "Loading…"), `chat-archive-ask-background` (two agents, a command, "A scheduled run at …"), `chat-archive-ask`, `chat-archive`, `chat-archived`.

## Sync with main after its dependencies landed (2026-11-27)

Main `9202139f` (CH-1, FE-2 and GP-3 landed) merged in `93cba6a9`. The plan R29 removals were already on the branch (`2c9d55b3`, `2fdfefcf`); nothing of them came back with main.

Conflicts, both kept:
- `i18n/used.test.ts`: main's `files` dictionary beside CH-4's `lifecycle`, `previews` and `documents`.
- `ui-debt.json`: the list as merged (main's new entries, CH-4's deletions); `max` is its length, 88.

Adapted to what the dependencies became:
- FE-1's editor menu and FE-2's file tree and results list write "Add to message" into the open chat's draft, as the path menu does. An archived chat shows the Archived bar in place of its composer and takes no message, so an `@path` went into a draft nobody could see, with an "Added" notice. All four now offer Add to message only for a chat that is not archived (`140f02e5`); `chat/menu.test.ts` pins every draft writer outside the composer to that check, `PathMenu.dom.test.ts` mounts the menu in both states.
- `bindings.ts` regenerated after the merge: no change.

| What | Result |
|---|---|
| The acceptance grep of chat.md CH-4, outside docs; "Archive after" | empty; empty |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped; `-Only svelte-check,lint` again after the last test: passed |
| `cargo test -p monolith-desktop --lib` | 617 passed, 0 failed, 1 ignored |
| `cargo test -p runtime-tests --test structured_actions --test structured_lifecycle`; `-p monolith-adapter-claude --lib structured` | 7 and 15 passed; 39 passed |
| `pnpm -C apps/desktop test` | 2721 of 2722; the one, `workspace/lsp/e2e.test.ts` References, ran a `fake-lsp` built before main changed it: after `cargo build -p fake-lsp` its file passes (19 of 19). `src-viewers`: 92 passed |
| `node --test scripts/ui-debt.test.mjs` | 2 passed |
| Scenes over a UI build (`--launch=build`): `chat-menu`, `chat-menu-archived`, `chat-archive`, `chat-archive-ask`, `chat-archived` (both themes), `chat-export`, `chat-rename`, `chat-branch`, `preview-path-menu` | all get there; the menu of four items beside AS-2's chip, the archived menu and bar, the question listing the turn, the path menu with Add to message in a chat that takes messages |

Still waiting: Compact now, Session details and Copy session id get their entry points with CT-1 (Context), which has not landed.

## Integration on main 6723427e (2026-11-27)

Main moved four times while the gate ran: GT-4 (`cc2d8ad7`), FE-4 (`16cb2b64`), AS-3 (`9c861235`) and GP-4 (`6723427e`) were merged in turn; GT-4 and GP-4 merged cleanly.

Conflicts, both kept:
- FE-4: `documents.ts` loses FE-4's removed office strings and CH-4's unused `preview.tree.open`; `ui-debt.json` keeps neither side's removed entries (FE-4's moved viewers and rewritten LSP views, CH-4's deleted worktree items), `max` 61. FE-4's viewers no longer use `paths.menu.defaultApp`, which `i18n/used.test.ts` (CH-4's `previews` check) found: deleted.
- AS-3: `accounts.rs` and `accounts.ts` keep AS-3's Continue in strings and code and drop Continue in a terminal (its tests and `account.terminal.*`, plan R29); `HomeStore.launch`, now shared by the home composer and the hand-off, marks the new chat `loaded` (the branch's fix of "Loading…"); `accounts.md` keeps both deviations.
- `bindings.ts` regenerated after each merge: no change. No store migration or ADR number was taken twice.

| What | Result |
|---|---|
| The acceptance grep of chat.md CH-4 outside docs; "Archive after" | empty; empty |
| `check.ps1` on `6e9ca311` | 12 passed, 0 failed, 0 skipped |
