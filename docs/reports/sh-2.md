# SH-2: title bar, tab strip, + menu, side bar, panel frame, centre (report)

Date: 2026-11-25. Branch `task/sh-2`; `main` 9fe8eedc (SH-1, GT-1a and DS-3 landed) merged. Spec: [redesign/shell.md](../design/redesign/shell.md) 2.1-2.7, 2.10, 2.13, 3, 8.

## What is built

- **Frame** (`components/shell/`): `AppShell`, `TitleBar` (toggle, brand, strip, 56 px gap, terminal, window controls, nothing else), `start.ts`. The content is one container that areas can ask for its width.
- **Strip:** `TabStrip`, `Tab`: marks or icons, unsaved dot, folder hints for files of one name, drag with the pointer, middle click, menu, scrolling with a fade, arrows, Home, End, Enter and Delete on one tab stop. Private pages have `eyeoff`.
- **+ menu:** `PlusMenu`, `FilePicker`: one panel for the first step, the projects, the finder (`lib/search/{files,finder}`) and New file; arrows lead in and out; Ctrl+P and Ctrl+Shift+G open their step.
- **Side bar:** `SideBar`, `SideList`, `ProjectRow`, `ChatRow`, `side.ts`: one tab stop, arrows, Show all, loading, failed, empty and missing folder. Rows out of view are not drawn.
- **Right panel and headers:** `RightPanel` (docked, floating under 1100 px), `HeaderBar`, `PanelButtons`: the four buttons never move; focus goes in and comes back.
- **Centre:** `CenterArea` (kept views, page beside the chat with its divider), `TerminalPlace`, `ProblemStrip` (interim).
- **Old views** stand in the new frame: `ChatHeader`/`ChatMenu`, `EditorPane` with its footer, Preview, Review, Git, the four panels, New chat, Inbox.
- **New file** opens an unsaved tab (`untitled.svelte.ts`, `UntitledPane`, save through the system's dialog, asks on close and quit).
- **Removed:** status bar, context panel, account footer, old title bar and strip, Quick Open, badges, glyphs, slots and their registries, running popover and counts, `activity/aggregates.ts`, the `attention.*` words: 50 files, about 110 strings. Docs of the removed parts follow (ADR 0011, brief 8.2, seven design pages).

## How it was checked

| What | Result |
|---|---|
| `pnpm -C apps/desktop test` | 1974 and 92 pass |
| `node --test scripts/*.test.mjs` | 72 pass |
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop --lib browser` (merge of BR-1 and SH-1) | 43 pass |
| All 514 scenes over the mocks in a development build, headless Edge | all get there and pass (`branch-sidebar` is gone with its glyph). After the last three merges the shell's checked scenes and its `ref:` ones again |
| `ref:work\|plus\|plusf\|plusg\|tabs\|bare\|inbox\|new\|files\|term\|webs`, dark and Fog | pass sizes.mjs; looked at beside the pictures |
| Checked scenes | keys of strip, + menu, side bar; drag and drop of tabs; 56 px gap at 900 px; reload; Git on the first press and after a failed load; the buttons in one place; floating panel; focus in the card; lists that cannot be read |
| `shell-perf` (60 projects, 2,000 chats, all expanded) | side bar 10 to 18 ms, tab 3 to 6 ms on a busy machine |
| Running app with fake-claude (1510, 9301) | sign-in, two projects, two chats; one waits: count, mark, Inbox, Ctrl+J with the focus in its card; the gap, free strip and brand drag, tabs and buttons do not; a double click maximizes, the button restores; Git in 86 ms with nothing loaded; finder over the real index; four panels, `Ctrl+Alt+B`, `Ctrl+B`, terminal; reload and a killed app bring back tabs, panel and chat |

Found by these and fixed: 157 ms for the side bar at 2,000 chats (now rows in view and raw lists); Right in the + menu opened Browser; no unsaved dot on a new file; the finder was 4 px too wide.

### After the dependencies landed

`main` 9fe8eedc merged: SH-1 as it was merged before, DS-3 with its second review, GT-1a. Git's tab keeps its states as `EmptyState`, `ErrorState` and `LoadingState`, and takes from `main` the path of each repository as its tooltip and the project's folder from the app's list (GT-1a's list has no folder and no `problemDetail`). No Rust changed here, so `bindings.ts` is `main`'s. Nothing that waited for SH-1, DS-2 or DS-3 is left: `PickList.Item` still has no `data-measure` (deviation 1), and what waits for FE-3, AI-3, GT-2 and SH-4 waits as below.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 2011 and 92 pass |
| `node --test scripts/*.test.mjs` | 72 pass |
| `ref:work\|plus\|plusf\|plusg\|tabs\|bare\|inbox\|new\|files\|term`, Black and Fog, `--against` | pass sizes.mjs; looked at beside the pictures, the frame unchanged |
| The shell's 31 scenes over the mocks | all pass; `shell-perf` side bar 16.1 ms, tab 4.6 ms. `narrow-chat` needs the running app |
| Running app with fake-claude (1590, 9309) | a project with a repository: Ctrl+Shift+G opens Git, looking first, then the repository with its changes, branch and commit through GT-1a's engine |

## Deviations

1. `SideRow` and `ProjectGroup` are `NavRow`, `ProjectRow`, `ChatRow` in the windowed `SideList`. Rows of the + menu are measured by a selector (`PickList.Item` has no `data-measure`).
2. "New file" needs FE-3's pane; until then a plain text pane (`UntitledPane`).
3. After the + menu the focus goes back to where it was (Ctrl+P from a composer), not always to the +.
4. A docked panel leaves the centre 360 px. An idle chat's tab keeps the empty 12 px of its mark, as drawn.
5. `AppStore`'s lists are `$state.raw`; SH-1's `lists`, `chatsRead`, `known` are used as they are. "Try again" reads the accounts again too and stays in place, busy, while it reads.
6. `Running*` and `aggregates.ts` went here instead of in AI-2; the marks of Agents and Context are interim (`panels/marks.ts`).
7. The terminal's scene measures the frame only; SH-4 adds head and tab.

## Not verified

- The engine's window in the frame and beside a chat: the engine does not start under CDP; the mock's box is placed, frozen and cut.
- Screen readers, high contrast, 200 % scaling, a second monitor with another scale.
- Git's data in the reference world (GT-2's): `tabs` and `git*` show its error state.
