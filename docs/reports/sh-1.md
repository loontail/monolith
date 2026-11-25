# SH-1: layout model, keymap, registries, reference mock world (report)

Date: 2026-11-25. Branch `task/sh-1`, `main` 1d5b1e6 (with AI-4) and `task/ds-1` a79c37a merged. Spec: [redesign/shell.md](../design/redesign/shell.md) 5.1-5.5, 5.8, 6.2, 6.4, 8; marks: agents-inbox.md 2.0. Decision: [ADR 0030](../adr/0030-one-strip-and-keymap.md).

## What is built

- **Strip and layout:** `layout/strip.ts` (pure), `stores/layout.svelte.ts` (one record `monolith.layout`, project in view, panels, split, terminal height, context), `ui` trimmed, notices with actions, `win.engineFocused`. No migration, no reading of earlier keys.
- **Keys:** `keys/{chord,actions,modal}.ts`, `stores/keymap.svelte.ts`, setting `ui.keymap` (checked in the core), `browser_set_chords` (`SharedChords`, refused lists, AltGr types).
- **Registries:** `components/shell/{registry,commands,actions,dialogs}.ts`, adapters for the old views in `shell/{panels,views}`, an interim Inbox page. The old chrome draws the new model.
- **Marks and waiting chats:** `attention/{marks,inbox}.ts`, `listedChats`; one count for the Inbox, the taskbar and Ctrl+J.
- **Reference world:** mock flag `ref` (projects, accounts, chats with their cards, agents, tokens, limits, files, shell), area hook `reference`, window flags (`bare`, `split`, `narrow`, `open:`, `tabs:`, `panel:`, `agent:`, `plus:`, `search:`, `settings:`). Every load is a fresh window.
- **Snapshot runner:** `ui-snapshot.mjs` is the runner; scenes in `scripts/ui/<area>.mjs`, found by themselves. All 68 screens are scenes in both themes (`ref:<id>`, `ref-light:<id>`), joined from the parts areas add with `ref(id, { flags, run, sizes })`; `sizes.mjs`, `--against=<reference>` (compare.html and one picture per screen), `--launch=build`. 354 scenes over the mocks (AI-4's in `window.mjs`), 60 of removed UI gone.
- **Removed:** per-project tab sets, chat tabs, `PANEL_TABS`, `PROJECT_VIEWS`, `BOTTOM_PANELS`, `CENTER_TAB_KINDS`, `layout/tabs.ts`, `keys.ts`, the Todos and Permissions panel tabs, 34 words.

## How it was checked

| What | Result |
|---|---|
| `pnpm -C apps/desktop test` | 1369 and 92 pass |
| `cargo test -p monolith-browser -p monolith-desktop` | 78 and 320 pass, the live engine's tests with replaced chords too |
| `node --test scripts/*.test.mjs` | 64 pass |
| `check.ps1 -Fast` after the last merge of code | 8 passed, 0 failed, 0 skipped |
| The scenes over the mocks (but the three `perf` ones), headless Edge | all captured, 6 of them after mending; no text under 12 px |
| 136 reference scenes, `--against` the pictures | all get there in 93 s; looked at in sheets, the frames (strip, chat, panel, project) are the pictures'. 20 fail on sizes: the shell's own, see below |
| Running app with fake-claude (1610, 9311) | strip, temporary tabs and their return, preview and kept tabs, toggles, by recency and place, reopen; Git on the first press with nothing loaded; reload brings the tabs back; nothing acts behind Settings; a terminal keeps Ctrl+letters; `ui.keymap` rebinds, unbinds, resets and refuses; the engine refuses Enter, Backspace, Escape, Delete, Space, Period and bare keys; a waiting chat: count, Ctrl+J, focus in its card; a removed project and an archived chat leave the window; again after the merge of AI-4, and over an app restart |
| Production build | no dev mock in it |

Found live and fixed: Search's list took Ctrl+K, N, J and P as its own; "1 chats need you".

## Deviations

1. **The shell's `ref:` scenes fail on sizes until SH-2**: the old chrome has no such elements. The table is the reference's own, measured in its markup; SH-2 puts the `data-measure` names on its components (`title-bar`, `title-left`, `title-toggle`, `title-terminal`, `window-control`, `tab`, `tab-plus`, `side-bar`, `side-row`, `side-projects`, `header`, `panel`, `panel-header`, `panel-button`, `plus-menu`, `plus-field`, `plus-row`, `terminal`, `terminal-head`, `terminal-tab`).
2. The record is `monolith.layout`, without a version; `migrateV2` and its tests are void (R20). `keys.ts` is gone instead of a thin wrapper: nothing used it any more.
3. `narrow` means 900 x 560; the hidden side bar is `bare`.
4. A screen no area has taken over is shown by its flags alone, and the side by side page says so.
5. `checkSizes` is DS-3's function word for word, so the two files become one.
6. The picture's green dot on an open chat is not shown (shell.md 2.5); projects stand by name, as the store sorts them, not in the picture's order.
7. With AI-4: the core hears `waitingChats().length` (chats by their mark), `needsYouCount` is gone; Inbox in the tray opens the tab; the command Quit Monolith asks the core; a notice in a hidden window waits (`whileShown`), four at most.
8. The Permissions view is in Settings only; `panel:permissions` scenes open it there.

## Not verified

- The whole list of 354 scenes after the merge of AI-4 (its nine and some twenty others were); the engine's chords by hand in a page, 200 % scaling, WebView2 without a keyboard layout map.
- The `live-*` scenes but sign-in, project and start (their helpers follow the new panels; most belong to areas that are redrawn).
- Git's data in the reference world (GT-2's), so `git*`, `ch*` and `tabs` show its error state.
