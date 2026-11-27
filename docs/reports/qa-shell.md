# QA-SHELL: shell, tabs, Inbox, terminal panel, Agents panel (report)

Date: 2026-11-27. Branch `task/qa-shell` from `main` a9426121 (main did not move). Acceptance: [quality.md](../design/redesign/quality.md) section 1 and its row qa-shell; specs `shell.md`, `agents-inbox.md`.

## What was checked

- **Reference.** `ref:plus|plusf|plusg|tabs|bare|inbox|term|one` in Black and Fog with `--against`, each capture cropped beside its picture and diffed by pixel. Shell, strip, side bar, + menu, Inbox page and terminal panel match within a pixel except the deviations below.
- **States and a11y.** The area's 170 scenes over the mocks (shell, Inbox, Agents, terminal, Search, notices, problems, first steps, window) with `--a11y`; `--contrast` and `--focus` over the reference scenes; key scenes at 900 x 560 and 1920 x 1080.
- **Live.** The dev app (Tauri, fake-claude, ports 1510/9301, data root `Monolith-dev\qa-shell`) on two throwaway git projects: first steps, a fake sign-in, two chats (one waiting on a permission): Inbox count and marks, Ctrl+J into the card, Ctrl+Shift+G there and back, Ctrl+P to a file, Ctrl+Shift+B, Ctrl+W, Ctrl+Alt+B, the terminal (real PowerShell, two tabs, `exit 3` gives its bar), panel and terminal resized, side bar hidden; Quit from Search, its dialog, Stop and quit; a restart brings back the tabs, the panel at 512 px, the hidden side bar and the terminal's 290 px. `agents bgshell` in the Agents panel and the Inbox; Search found an answer's words; Archive with Undo; an archived chat found by Search and unarchived; "Keep working in the tray": close hides to the tray with its notification, a second start brings the window back. No ERROR line in the app's log.
- **Code.** The shell's frontend (frame, strip, side bar, + menu, panels, focus, layout store, keymap, actions), the Inbox and Agents views, the terminal place; Rust only read (tray, window).
- **Gate.** `check.ps1 -Fast` 8 passed; `pnpm -C apps/desktop test` 3101 and 93 passed; the touched areas' tests again after the last fix (234 passed). No Rust changed.
- **Review round.** Each finding reproduced over the dev mocks in Edge (focus traces, console), fixed, walked again; `check.ps1 -Fast` 8 passed, `pnpm -C apps/desktop test` 3108 and 93 passed, the design gallery's scenes, the area's `ref:` scenes with `--a11y --contrast`, and the keys and focus scenes (side, tabs, plus, Search, Inbox, Agents, terminal, beside) passed.

## What was fixed

| Finding | Fix |
|---|---|
| axe failed plus-none, plus-no-project, search-none: "No file matches" and "Loading..." carried `aria-live` inside a list box | DS `PickList.Empty` and `Loading` are options that cannot be chosen beside rows (API kept; pick.dom tests) |
| A chat picked in the side bar left the keys on the row (since the composer takes the focus only when it is free) | The row hands them to the chat: composer, card or Unarchive (`handInto`) |
| Ctrl+N from a chat's composer left the keys on the page | Ctrl+N, its alias and the side bar's New chat give them to New chat's composer |
| A key or command that switched tabs (Ctrl+Shift+G, Ctrl+W, Ctrl+Tab, Ctrl+1, a file from the + menu) dropped the keys on the page | `followTab`, on a change of the active tab's id only: the new tab takes them when they were in the view that gave way or on another strip tab; nowhere else, and not before anything had them (no ring at start) |
| An archived chat opened by Search had no place for the keys | its bar's one button takes them |
| The Agents panel's "Stop all" vanished with the focus in its dialog | the focus goes to the list's first row (`focusBack`, as the Inbox) |
| `layout.key` (no reader) and `layout.set` (compatibility getter, spec 5.2) | removed; readers use `layout.recent`, `layout.closed` |
| Scenes: inbox-list read `title` (tooltips are `data-tip` since DS-4); notices-apart used the removed Copy session id; ref:term compared a folded Files tree; live scenes missed the side bar after a reload; the first ref scene of a cold Vite failed its sizes | fixed; `redactUser` also covers `data-tip` and `aria-description` |
| shell.md still described a v3 record with a migration and the getters | 5.1, 5.2 and 2.3 tell the truth (no migration, R20; where the keys go) |
| Review: a chat picked in the side bar over another chat lost the keys when a card or bar stood in its composer's place (the first look found the outgoing composer before the `{#key}` rebuild) | `focusInto` looks after the update in flight, only in the column of the tab's chat (`data-chat-view`); DOM test over the real centre and side bar |
| Review: Ctrl+Tab between pages took the keys from the chat beside them | a view gave way only when the centre made it inert |
| Review: hiding the terminal on Git, a page, Inbox or a card chat left the keys on the page | else into the tab on screen (`focusInto`); shell.md 2.8 says so |
| Review: `derived_inert` from PromptBox's blur on a chat switch with the keys in the composer (Ctrl+J) | the blur reads the open lists' words as last drawn |
| Found with it: renaming a chat, then Ctrl+J renamed the chat that came with the draft | the header keeps its own chat's id and the title the edit began with |
| Review: a tab's close mark was `textMuted`; the reference's inherits the tab's colour | DS `TabClose` inherits it (design gallery scenes run) |

## Deviations kept

1. + menu: its first row is highlighted (DS PickList: Enter and the arrows act at once); the pictures draw none. In `plusf` the focused field shows the DS focus ring; the picture shows the caret only.
2. Chat header: the panel buttons stand 8 px from the right edge, the mock 4 px (shell.md 2.6, "same corner" wins).
3. Terminal text 12.5 px (nothing under 12); the mock's 11.96 px is narrower. xterm's block cursor stands for the drawn glyph.
4. `one`: Steps lists the nested agents as rows that open them (agents-inbox.md 2.2 item 5); the picture leaves them out.
5. `--focus` reports the root + menu's list: its focus shows on the highlighted row (`aria-activedescendant`), which the check does not look at.
6. Not this area's: the composer's focused border and its disabled Send on an empty box (chat), the Files tree's colour of an open changed folder (files), Pull greyed in `tabs` (git).

## Leftovers (program/leftovers.json)

- Fixed here: AgentsStopAll's focusBack (AI-2/AI-3), `openLatestChat` after a reload and the cold first ref scene (SH-1/AI-2), notices-apart (CT-4's note).
- Already done on main: askText and the Inbox's Stop all (AI-3), the Inbox's "Loading..." during Try again, `card.allow`/`card.deny` (handled by `CardDock`).
- Not this area's: Home start never sets `loaded` (chat; neither marks nor the Inbox read it); browser failures as info notices (browser); STATUS lines (lead); an ambient task's subagent counted as the turn's (left, as AI-2 decided); `layout.follow` as `$effect.pre` (kept).

## Not verified

- The real browser engine (it refuses CDP): keys and focus inside a page. Closing a browser tab whose address field has the focus logs Svelte's `derived_inert` warning from `AddressField`'s `onblur` (browser area).
- The page's `visibilityState` while the window is in the tray: over CDP the hidden page still reported `visible` and focused (Playwright emulates focus), so whether polling stops was not seen. A click on a real toast and on the tray icon.
- Screen readers, Windows high contrast, 200 % scaling.
