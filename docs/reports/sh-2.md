# SH-2: title bar, tab strip, + menu, side bar, panel frame, centre (report)

Date: 2026-11-25. Branch `task/sh-2`; `main` 9fe8eedc (SH-1, GT-1a and DS-3 landed) merged. Spec: [redesign/shell.md](../design/redesign/shell.md) 2.1-2.7, 2.10, 2.13, 3, 8.

## What is built

- **Frame** (`components/shell/`): `AppShell`, `TitleBar` (toggle, brand, strip, 56 px gap, terminal, window controls, nothing else), `start.ts`. The content is one container that areas can ask for its width.
- **Strip:** `TabStrip`, `Tab`: marks or icons, unsaved dot, folder hints for files of one name, drag with the pointer, middle click, menu, scrolling (an edge with tabs beyond it fades over 24 px), arrows, Home, End, Enter and Delete on one tab stop. Private pages have `eyeoff`.
- **+ menu:** `PlusMenu`, `FilePicker`: one panel for the first step, the projects, the finder (`lib/search/{files,finder}`) and New file; arrows lead in and out; Ctrl+P and Ctrl+Shift+G open their step.
- **Side bar:** `SideBar`, `SideList`, `ProjectRow`, `ChatRow`, `side.ts`: one tab stop, arrows, Show all, loading, failed, empty and missing folder. Rows out of view are not drawn.
- **Right panel and headers:** `RightPanel` (docked, floating under 1100 px), `HeaderBar`, `PanelButtons`: the four buttons never move; focus goes in and comes back.
- **Centre:** `CenterArea` (kept views, page beside the chat with its divider), `TerminalPlace`, `ProblemStrip`.
- **Problems of the app** (2.16): `stores/problems` words and places every startup and runtime warning: the strip over the content for the database, the core and a failed save; a Problems card in today's Settings › About for the rest, the debug overrides in debug builds only. Each has its one action.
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

### After the review

Fourteen findings of the reviewers, all taken; with them, what was found on the way.

| Finding | What changed |
|---|---|
| The title bar's warnings had no place any more | `stores/problems` and the About card above; `identityUnavailable` and `devCliOverrideRefused` got words; a test reads the runtime's codes from `runtime.rs`, so a new one cannot go unshown. Rust docs no longer name the status bar |
| Archive's hint named the Archived section | "Hides it from the sidebar; Search finds it."; the section's two unused words went |
| + menu without projects: no focus, no keys | the project steps are one list in every state: Loading, the side bar's sentence with Try again, "No projects yet" with an Add project row |
| + menu said "No projects yet" while loading or after a failure | as above |
| Ctrl+P and Ctrl+Shift+G did nothing without projects | they open the + menu at their step |
| Side bar arrows stuck while loading or failed | the order is built from the rows drawn, Try again included |
| "Show all" by a key left the focus out of view | the row is scrolled into view when a key took it; a click leaves the list |
| The unsaved dot covered a name behind another tab | the close mark's room is kept whenever the dot shows |
| Delete on a tab with a keyboard tooltip threw `state_unsafe_mutation` | the tooltip layer hears focus through Svelte's own listeners, outside of drawing; a test takes a focused element out of a keyed list as Chromium does |
| Ctrl+B / Ctrl+Alt+B dropped the focus | the side bar's goes to the title bar's toggle, the panel's to its button (which moves with the panel) |
| No fade at the strip's edges | added, and the active tab is scrolled clear of it |
| No amber dot on Context in the ref scenes | atlas's chats report the picture's MCP servers (database needs its sign-in) |
| Projects sorted by name | the core's order (by folder), which is the pictures' with the pictures' folders (`C:\src\atlas`, `C:\src\loontail`, `C:\work\billing-api`, `C:\work\web-admin`); the mocks list by folder as the core does |
| The Git tab printed a raw TypeError | the sentence "Git could not read the project." with the message as its folded detail; the dev mocks answer Git with the tests' stand-in (one repository per project) and `git-fails` refuses it |
| `ui.defaultProfile` still read, never writable | removed everywhere (resolve step, reason, the "Default" pill, settings store, core key); the last step is `firstAccount` |

Found on the way: opened at a step by a key, the + menu gave the focus to the step's way back, not its list (a popover puts its content on the page after a list focused itself): `PickList.List` now takes the focus after it is on the page, as its field did. Two scenes `problems` and `problems-about` (mock flag `problems`) capture the problems' places.

`main` with GP-1 and BR-2 merged (BR-2's theme of the browser's pages moved into the new `AppShell`; `bindings.ts` regenerated, equal to the merge).

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 2087 and 92 pass |
| `cargo test -p monolith-desktop --lib` | 472 pass, 1 ignored |
| `node --test scripts/*.test.mjs` | 72 pass |
| The shell's 33 scenes over the mocks (`problems`, `problems-about` new; `side-keys` follows the core's order) | all pass; `shell-perf` side bar 20.7 ms, tab 5.5 ms |
| `ref:work\|plus\|plusf\|plusg\|tabs\|bare\|inbox\|new\|files\|term`, Black and Fog | pass sizes.mjs; the projects' order and Context's amber dot as drawn |
| Headless Edge by hand | the + menu opened at Git by a key keeps the arrows in its list; with no project it says so and Left goes back; with lists that failed it says so with Try again; the unsaved dot stands clear of "Untitled"; the strip's edges fade |

### Integration on main e4866d66 (AS-1 landed)

`main` ccfbb606 was already in the branch; the full `check.ps1` passed 12 of 12 there. Then AS-1 (the Settings window) landed and was merged, with 31 conflicts:

- **Problems of the app.** Both packages had written `stores/problems.svelte.ts`. The shell's `ProblemsStore` stays (strip, About, closed strips, the database said once, "Try again", `identityUnavailable`). It takes AS-1's reasons (`settings.failed`, the last one) instead of the old `saveError`. As accounts-settings.md 5.1 asks, that strip waits while Settings is open, because the row in Settings says it. AS-1's `databaseUnavailable` in About gives way to the shell's strip (shell.md 2.16). AS-1's `AboutPage` lists `problems.about` with `ProblemAction`. The old `AboutSection`, its `about.*` words and AS-1's title-bar `WarningsButton` (`warnings.*`) are gone.
- **No global default account.** AS-1's settings store, `settings.rs` and `settings.test.ts` had `ui.defaultProfile` again. It is removed there, together with the "Default" pill of `AccountsSection` and AS-1's tests of the footer that wrote it. SH-2's C5 scan, which says nothing reads or writes one, stays.
- **Shell.** The re-read of settings once the core answers (AS-1, accounts-settings.md 5.1) went into `shell/AppShell`. The Settings window takes the old dialog's place in `shell/dialogs.ts`. Quick Open, the status bar, the footer, `attention.*` and the old `AppShell` stay deleted.
- **Mocks.** `problems` (the shell's scenes) and `about-problems` (AS-1's) are both kept. The mock app stores in the database unless `settings-memory` is set.
- `ui-debt.json` is the union less the deleted files (190). The docs say "Settings › AI accounts" and keep C12 without the status bar's CLI item. `bindings.ts` was regenerated, and no ADR or migration number is taken twice.
- `shell/side.test.ts`: with AS-1's keymap, a chord that the core does not keep goes back. The test of Search's keys gives the store a core that keeps them.

| What | Result |
|---|---|
| `check.ps1` (full) | 11 of 12 at once. js-test failed in `dev/mocks/scenes.test.ts`, which ran past vitest's 5 s while it imported every scene file under load. It passed alone three times (0.7 s, 0.8 s, 0.9 s), and a rerun of the step passed (2145 and 92). The test now has a 30 s timeout with the same assertions. |
| `pnpm -C apps/desktop exec vitest run` | 2145 pass |
| `check.ps1` (full) on 2b76dd15 with the timeout | 12 of 12 passed (fmt, clippy, cargo-test, deny, lint, svelte-check, js-test, script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate) |

### Integration on main 523bbb63 (GT-1b landed)

GT-1b (Git's local operations) merged without a conflict. Both sides had changed `bindings.ts` and `docs/design/worktrees.md`: the regenerated bindings equal the merge, and the design keeps GT-1b's hooks and `worktree_create(…, hooks)` beside SH-2's header and side bar. No ADR or migration number is taken twice. GT-1b changed the desktop crate, so the full gate ran.

| What | Result |
|---|---|
| `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings` | pass, no change |
| `check.ps1` (full) on 66944bab | 12 of 12 passed; js-test 2146 and 92 pass |

## Deviations

1. `SideRow` and `ProjectGroup` are `NavRow`, `ProjectRow`, `ChatRow` in the windowed `SideList`. Rows of the + menu are measured by a selector (`PickList.Item` has no `data-measure`).
2. "New file" needs FE-3's pane; until then a plain text pane (`UntitledPane`).
3. After the + menu the focus goes back to where it was (Ctrl+P from a composer), not always to the +.
4. A docked panel leaves the centre 360 px. An idle chat's tab keeps the empty 12 px of its mark, as drawn.
5. `AppStore`'s lists are `$state.raw`; SH-1's `lists`, `chatsRead`, `known` are used as they are. "Try again" reads the accounts again too and stays in place, busy, while it reads.
6. `Running*` and `aggregates.ts` went here instead of in AI-2; the marks of Agents and Context are interim (`panels/marks.ts`).
7. The terminal's scene measures the frame only; SH-4 adds head and tab.
8. Projects stand in the core's order (by folder), not by name: no spec asks for names, and every picture shows the folder order.
9. Without projects, the + menu's Add project is the last row of its list (`PickList.Add`) rather than a separate button, so Enter and the arrows reach it.
10. `stores/problems` (SH-3's file) and the Problems card of About (AS-1's U5) are built here, because SH-2 took away the only place those problems had. The card stands in AS-1's `AboutPage`.
11. The global default account (`ui.defaultProfile`) is removed here rather than in AS-2: SH-2 removed its only writer, and accounts-settings.md section 3 says the first package to land deletes it.

## Followups

- SH-3: extends `stores/problems` (notices, first steps) instead of starting another.
- AS-2: A9's "latest chat anywhere" step and the project's memory; the global default is gone.
- GT-2: the reference world's repositories in a `reference` hook of `dev/mocks/git.ts`; until then each project is one repository of the tests' stand-in.
- CT-1: atlas's MCP servers in the reference world are `ATLAS_SERVERS` in `dev/mocks/reference.ts`.

## Not verified

- The engine's window in the frame and beside a chat: the engine does not start under CDP; the mock's box is placed, frozen and cut.
- Screen readers, high contrast, 200 % scaling, a second monitor with another scale.
- Git's data in the reference world (GT-2's): `tabs` and `git*` show one repository on main with one commit.
