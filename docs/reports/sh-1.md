# SH-1: layout model, keymap, registries, reference mock world (report)

Date: 2026-11-25. Branch `task/sh-1`, `main` 48e5723 (with AI-1, AI-4, BR-1, CT-2, DS-1, DS-2 and PT-1) merged. Spec: [redesign/shell.md](../design/redesign/shell.md) 5.1-5.5, 5.8, 6.2, 6.4, 8; marks: agents-inbox.md 2.0. Decision: [ADR 0030](../adr/0030-one-strip-and-keymap.md).

## What is built

- **Strip and layout:** `layout/strip.ts` (pure), `stores/layout.svelte.ts` (one record `monolith.layout`, project in view, panels, split, terminal height, context), `ui` trimmed, notices with actions, `win.engineFocused`. No migration, no reading of earlier keys.
- **Keys:** `keys/{chord,actions,modal}.ts`, `stores/keymap.svelte.ts`, setting `ui.keymap` (checked in the core), `browser_set_chords` (`SharedChords`, refused lists, AltGr types).
- **Registries:** `components/shell/{registry,commands,actions,dialogs}.ts`, adapters for the old views in `shell/{panels,views}`, an interim Inbox page. The old chrome draws the new model.
- **Marks and waiting chats:** `attention/{marks,inbox}.ts`, `listedChats`; one count for the Inbox, the taskbar and Ctrl+J.
- **Reference world:** mock flag `ref` (projects, accounts, chats with their cards, agents, tokens, limits, files, language servers, shell), area hook `reference`, window flags (`bare`, `split`, `narrow`, `open:`, `tabs:`, `panel:`, `agent:`, `plus:`, `search:`, `settings:`). Every load is a fresh window.
- **Snapshot runner:** `ui-snapshot.mjs` is the runner; scenes in `scripts/ui/<area>.mjs`, found by themselves. All 68 screens are scenes in both themes (`ref:<id>`, `ref-light:<id>`), joined from the parts areas add with `ref(id, { flags, run, sizes })`; `sizes.mjs`, `--against=<reference>` (compare.html and one picture per screen), `--launch=build`. 358 scenes over the mocks (AI-4's in `window.mjs`, BR-1's in `browser.mjs`), 61 of removed UI gone. A scene over the mocks that does not get there fails the run.
- **Removed:** per-project tab sets, chat tabs, `PANEL_TABS`, `PROJECT_VIEWS`, `BOTTOM_PANELS`, `CENTER_TAB_KINDS`, `layout/tabs.ts`, `keys.ts`, the Todos and Permissions panel tabs, 34 words.

## How it was checked

| What | Result |
|---|---|
| `pnpm -C apps/desktop test` | 1451 and 92 pass |
| `cargo test -p monolith-browser -p monolith-desktop` | 87 and 334 pass, the live engine's tests with replaced chords too |
| `node --test scripts/*.test.mjs` | 64 pass |
| `check.ps1 -Fast` after the review's fixes | 8 passed, 0 failed, 0 skipped |
| All 494 scenes over the mocks (358 and the 136 of the reference) after the review and the merge of PT-1 and BR-1, headless Edge | all captured, none skipped; no text under 12 px, no console error; 20 fail on sizes, below |
| 136 reference scenes, `--against` the pictures | all get there in 93 s; looked at in sheets, again after the last merge, the frames (strip, chat, panel, project) are the pictures'. 20 fail on sizes: the shell's own, see below |
| Running app with fake-claude (1610, 9311) | strip, temporary tabs and their return, preview and kept tabs, toggles, by recency and place, reopen; Git on the first press with nothing loaded; reload brings the tabs back; nothing acts behind Settings; a terminal keeps Ctrl+letters; `ui.keymap` rebinds, unbinds, resets and refuses; the engine refuses Enter, Backspace, Escape, Delete, Space, Period and bare keys; a waiting chat: count, Ctrl+J, its card; a removed project and an archived chat leave the window; again after the merge of AI-4, and over an app restart |
| Production build | no dev mock in it |

Found live and fixed: Search's list took Ctrl+K, N, J and P as its own; "1 chats need you".

## After the review

- **Ctrl+J, an Inbox row and a notification:** the new composer took the focus back from the card. A chat that opens for its card leaves the focus to it (scene `needs-you-next`, which failed before).
- **A start that could not read:** `AppStore.lists` is null until chats and projects were both read; until then nothing is restored, dropped or stored, and the first read that works brings the tabs back and attaches what runs. `unreachable` describes the last call only. "Try again" works in the Inbox, and in the side bar, which said "Add project" when the list was not read (scene `start-failed`, `stores/layout.test.ts`).
- **60 tabs:** also after Reopen and for a stored strip; Reopen goes on through the closed tabs (what gives way to it comes back last). A tab opened in the background is the second by recency and never the one that gives way. A stored strip keeps Git, pages and unsaved edits.
- **What is gone:** the closed tabs of a removed project or chat go too, a held file's tab cannot be reopened after the answer, and one removed project asks once (it asked again with every change of the lists). An archived chat takes its documents along, open or not.
- Ctrl+Shift+C and Ctrl+Shift+V cannot be bound. Tooltips are as plain as titles. `limit` shows Context at Loaded. `branch-terminal` is gone with the terminal chat.

## After the merge of DS-2 and CT-2

- DS-2's scenes `design:*` are a file of the runner (`scripts/ui/design.mjs` exports `scenes`), `tools.resize` takes a display's scaling, and `sizes.mjs` has one `checkSizes` for both packages (`pad`, `lines`, `edges`, `complete`).
- `InboxView`, `GitTab` and `InnerTabs` are made of the primitives, so nothing of this package is in `ui-debt.json`; the three files that are gone left it (227).
- `check.ps1`: 12 passed, 0 failed, 0 skipped. All 512 scenes over the mocks and the gallery (18 of them `design:*`): captured, none skipped; only the 20 of the shell's sizes fail, below.

## Deviations

1. **The shell's `ref:` scenes fail on sizes until SH-2**: the old chrome has no such elements. The table is the reference's own, measured in its markup; SH-2 puts the `data-measure` names on its components (`title-bar`, `title-left`, `title-toggle`, `title-terminal`, `window-control`, `tab`, `tab-plus`, `side-bar`, `side-row`, `side-projects`, `header`, `panel`, `panel-header`, `panel-button`, `plus-menu`, `plus-field`, `plus-row`, `terminal`, `terminal-head`, `terminal-tab`).
2. The record is `monolith.layout`, without a version; `migrateV2` and its tests are void (R20). `keys.ts` is gone instead of a thin wrapper: nothing used it any more.
3. `narrow` means 900 x 560; the hidden side bar is `bare`.
4. A screen no area has taken over is shown by its flags alone, and the side by side page says so.
5. `checkSizes` is the one of DS-2 and DS-3, so the files become one.
6. The picture's green dot on an open chat is not shown (shell.md 2.5); projects stand by name, as the store sorts them, not in the picture's order.
7. With AI-4: the core hears `waitingChats().length` (chats by their mark), `needsYouCount` is gone; Inbox in the tray opens the tab; the command Quit Monolith asks the core; a notice in a hidden window waits (`whileShown`), four at most.
8. The Permissions view is in Settings only; `panel:permissions` scenes open it there.

## Not verified

- The engine's chords by hand in a page, 200 % scaling, WebView2 without a keyboard layout map.
- The `live-*` scenes but sign-in, project and start (their helpers follow the new panels; most belong to areas that are redrawn).
- Git's data in the reference world (GT-2's), so `git*`, `ch*` and `tabs` show its error state.
