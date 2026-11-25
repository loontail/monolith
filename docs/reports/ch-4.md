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
