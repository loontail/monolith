# SH-4: terminal panel and window state (report)

Date: 2026-11-25. Branch `task/sh-4`; `task/sh-2` (e09d11a6) and `main` 9fe8eedc (SH-1, GT-1a, DS-3) merged. Spec: [redesign/shell.md](../design/redesign/shell.md) 2.8, 2.17, 6.3, 8 (SH-4); plan R19, R20. ADRs amended: 0013 (one shell per tab), 0025 (the first frame), 0003 T26.

## What is built

- **Terminal panel** (`components/terminal/{TerminalPanel,TerminalTab,ShellView}`, `terminal/panel.svelte.ts`): one shell per tab as drawn: 42 px head with "Terminal", the tabs (ghost small, `selected` when on screen, a close mark under the pointer that ends the shell), + and x; 16 px left and right of the text. Names: the program's title (cmd's own path cut off) or the shell, then the project whose folder holds the start folder, else that folder. Arrows, Home, End, Enter (into the terminal), Delete on one tab stop; the row scrolls. States: starting, ended (34 px bar with Restart and Close), failed (reason, Restart), no shell (Editor and terminal), folder gone. With its last tab the panel hides; the focus goes back to where it was, else the composer.
- **Hook for the setup tab**: `shellPanel.openStarted(label, command)` opens the panel without taking the focus, puts the tab after the shells a UI reload left and never covers a terminal the user types in; `command(size, output, events)` is the core call, run through `ShellPort.start` with the channels of a new shell. GP-4 passes `shell_open_setup`.
- **Removed**: split, rename, find (with `@xterm/addon-search`, the find colours and their tests), clear, kill, the shells menu, the tip and its storage key; 33 words; three files off `ui-debt.json`.
- **Theme in open terminals** was there (DS-1); now pinned by `controller.test.ts` (colours, size, font, fit, selection kept).
- **Window place** (`window_state.rs`, core setting `window.bounds`, not in the UI's list): stored 500 ms after a move or resize and on close or quit, never hidden or minimized; restored before the window shows; a place with less than 100 x 100 px on a screen is centred at the first size, as far as it fits; a window that opens maximized goes back to its own place (`platform::set_restored_place`).
- **First frame** (`look.rs`): theme, text size and code font read before the window is built; the window is built hidden with the user's theme and ground, an initialization script puts the look and the ground on `<html>` (whitelisted values), `applyLook` takes the ground away; `app.html` has no theme and no `color-scheme`; the window's theme and ground follow the setting and the system.
- **Loading**: no tab and an empty centre until the lists are read, a 12 px spinner after 300 ms; no side row selected meanwhile.

## How it was checked

| What | Result |
|---|---|
| `pnpm -C apps/desktop test` (after the last merge of main) | 2016 and 92 passed |
| `cargo test -p monolith-desktop`; `node --test scripts/*.test.mjs` | 433 passed; 72 passed |
| `check.ps1 -Fast`, after the last merge | 8 passed, 0 failed, 0 skipped |
| `ref:term`, `ref-light:term` beside the pictures | sizes pass (panel 776 x 210, head 42, tab 26, +); looked at, same frame |
| Checked scenes `terminal-keys`, `-pointer`, `-restart`, `-look`, `window-loading`, and the shell's `side-keys`, `tabs-keys`, `start-failed`, `layout-reload` | pass after the last merge; the states' scenes looked at in both themes |
| Live, debug app with fake-claude (1520, 9302), real Windows PowerShell | panel opens on Ctrl+\`, `TERM_PROGRAM=Monolith`, folder `C:\Users\<user>`, title "build" names the tab, + and close, `exit 4` bar, hide returns focus to the composer, Fog recolours the open terminal |
| Live window place, 4K main screen (150 %) and a second 1080p one | place and size back after restarts on both screens; maximized back on the screen it filled and restores down to its place; a place off all screens is centred |
| First frame, screen sampled every 5 ms in the window, ~30 starts | Fog: the ground from the first sample; System and Black: no wrong theme, but see below |

## With the dependencies on main (2026-11-26)

`main` 5f56bdff merged (SH-2, AS-1, AS-4, GP-1, GP-2, GT-1b, BR-2, BP-1).

- Conflicts: the exports of `platform` (`set_restored_place` beside `is_plain_file`, `wsl_distribution`, `delete_credentials`), the `windows` features (`Win32_Graphics_Gdi` beside GP-2's `Win32_Security_Credentials`), `settings.rs` (`chosen` beside `hand_to_chats`), the doc of `settings_set`, `TitleBar` imports, ADR 0013 (ADR 0029's `GH_CONFIG_DIR` amendment kept, the tip gone), `ui-debt.json` (the removals of both sides: 180), the dev mocks' shells (AS-4's PowerShell 7, WSL and `shell-gone` with this package's `terminal-*` flags), `i18n/en/terminal.ts` (only the shells' names: the panel's words are in `shell.ts`, the Settings row's in `settings.ts`). `bindings.ts` regenerated; it differs from main by the doc of `settings_set` only.
- Adapted: "No shell was found" opens Settings at Editor and terminal, at the shell row (`openSettings('editor', { row: 'shell' })`; the Terminal section is gone). ADR 0013 names that page and drops "Settings says so" (the page no longer explains terminals).
- Fixed on the way: a row whose control is drawn after it (the shell row reads the shells first) was lit without the focus; `settings/focus.ts` now gives the control the focus when it comes, unless the user went to another row. New DOM test, and the checked scene `terminal-none-settings`.
- Checks, after the last merge: `check.ps1 -Fast` 8 passed; `pnpm -C apps/desktop test` 2195 and 92 passed; `cargo test -p monolith-desktop` 564 passed; `node --test scripts/*.test.mjs` 78 passed, 1 skipped; `ref:term` and `ref-light:term` looked at beside the pictures (the panel as drawn); the checked scenes above and `terminal-none-settings`, `settings-row` pass. Live (1520, 9302, fake-claude): Ctrl+\` opens the panel with Windows PowerShell in `C:\Users\<user>`, tab "PowerShell, <user>".
- Still waiting: `shell_open_setup` (GP-4) calls `openStarted`.

## Review round (2026-11-26)

`main` 283e8da9 merged (CT-3); `ui-debt.json` 178, the removals of both sides.

| Finding | What was done |
|---|---|
| The setup tab came before the shells a UI reload left, and one of them was on screen | `openStarted` attaches first, then adds its tab; while one is on its way the panel's own opening starts no shell beside it. Tests with running shells, and with the opening first. |
| The setup hook could not be called from outside the terminal module | `ShellPort.start(command)` runs any core command that takes the two channels (`open` and `attach` go through it too); `openStarted(label, (size, output, events) => …)`. The dev mocks start the default shell in its place. Follow-up for GP-4 below. |
| Git Bash and WSL tabs showed their prompt's title | `shownTitle` takes `MINGW64:/c/…` (every `$MSYSTEM`) and bash's `user@host: ~/…` (`user@host:~` and a chroot's name too) for the prompt's: the tab says Git Bash or WSL. A program's own title stays. |
| `SHELL_NAMES`, `shellNameKey`, `SHELL_KINDS` and `i18n/en/terminal.ts` were read by nothing | Deleted with their test line (`git grep` finds none; Settings names the shells with `settings.editor.shell.*`). |
| A reload after a change of the look painted the look of the start | The start script is `src-tauri/src/look.js`, a function called with whitelisted JSON; `applyLook` keeps the look it applied in the window's session storage, and the script prefers it, value by value, as far as the same whitelist allows. `startLook.test.ts` runs the script in happy-dom (built look, a page loaded again, System, junk in the storage, a storage that throws); `look.rs` pins the arguments. ADR 0025 amended. |
| ADR 0003 T28 said "Settings says so" | It says that no screen of the app says so. |
| The keyboard was caught in a terminal whose shell ended | `TerminalController.end()`: no more input (`disableStdin`, no key, paste or report reaches the source), no cursor, and its keys are the page's, so Tab leaves it. The keys that typed `exit` go to Restart; opening the panel on such a tab, or one whose shell did not start, focuses Restart. `controller.test.ts`, the store test, and the checked scene `terminal-restart` walks it with the keyboard. |
| The close mark cut the name on a patch | The tab keeps its width (an invisible copy of the name sets it); under the pointer the name ends with an ellipsis 2 px before the mark; no patch. |
| The heading was 13.5 px | `text-row` (13 px): the head's tab and + stand where the reference has them, relative to the centre's left edge. |
| A tab had no project until the core answered | The tab keeps the folder it was asked for (`asked`) and is named by it until the core's `cwd` comes; the core's answer wins (the folder-gone fallback). |
| + did nothing visible without a shell | It says why ("No shell was found", `why`) and starts nothing; the next opening of the panel looks again. |
| The tab row ignored a sideways swipe and hid its cut | The wheel and a sideways swipe move it; the edge with tabs beyond it fades as the window's strip does, and the tab on screen is revealed clear of the fade. The window's strip took no sideways swipe either: fixed with it (`strip.dom.test.ts`). |
| A tooltip with the start folder was on every tab | Removed: spec 2.8 and the reference have none. |

Found on the way: an opening of the panel waited for the start of the tab it added; a start that never answered, closed by the user, left every later opening without a shell. The openings now share the tab, not its start (store test).

Checks of this round, after the merges of `main` f259f9fe (BR-3) and 42ddb5e2 (AS-2; `ui-debt.json` 162):

| What | Result |
|---|---|
| `check.ps1 -Fast`, after each merge | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop --lib`, after the last merge | 591 passed, 1 ignored, 1 failed: `git::tests::writes::a_write_acts_as_the_repositorys_identity_and_a_refusal_starts_nothing` (its count of git runs, `runs <= 1`, while the run took 477 s beside vitest), which passes alone; nothing of this package is in it. Before: 575 passed, 1 ignored |
| vitest: `terminal`, `components/terminal` (new DOM test), `components/shell`, `components/settings`, `i18n`, `stores`, `dev`, `theme`, `startLook` (new), `rules`, `palette`, after the last merge | 42 files, 486 passed (a run beside the cargo build had 3 failures, the next two runs none) |
| `node --test "scripts/*.test.mjs"` | 78 passed, 1 skipped |
| Checked scenes over the dev mocks (Vite on 1520): `terminal-keys`, `-pointer`, `-restart` (now with the keyboard), `-look`, `-none-settings` (now with +), `ref:term`, `ref-light:term` (sizes), and the shell's `window-loading`, `side-keys`, `tabs-many`, `tabs-all`, `tabs-keys`, `tabs-drag`, `layout-reload`, `start-failed`, `settings-row` | pass; `tabs-drag` failed once while the gate ran beside it and passed three times after |
| Live, debug app with fake-claude (1520, 9302, `MONOLITH_HOME` of its own), built in Black | Fog chosen, then a reload: the root has `light` and the Fog ground when it first appears (a probe added over CDP); the page's process ended (`Page.crash`): the app loaded it again (`page_process`), with the look still in the session storage and Fog on the root. Real Windows PowerShell: `exit 2` puts the keys on Restart, Tab Close, Shift+Tab Restart; Ctrl+\` hides (composer) and opens on Restart; Enter starts a shell in the tab, which has the keys ("PowerShell, `<user>`") |
| Looked at: `terminal-tabs` (hover: ellipsis before the mark, no patch, the left edge fades), `-starting` and `-failed` (the tab named "PowerShell, atlas"), `-none` (+ faint), `-ended` (no cursor, Restart has the keyboard); `ref:term` and `ref-light:term` beside the pictures, pixel columns at y 705 and 712 | the heading, the tab and the middle of + 18, 77 and 219 px from the centre's left edge, as in the reference |

## Landing round (2026-11-26)

`main` 6f3a5dce merged (GT-2 was in already; the new commit touches `docs/STATUS.md` only): no conflict, no Rust IPC type changed, store migrations 0001 and 0003 to 0007 and the ADR numbers unique, `git grep` for the old name empty, the lockfile as installed.

| What | Result |
|---|---|
| Full `check.ps1` (CPU of the shared machine at 74 to 100 %) | 11 passed: fmt, clippy, deny, lint, svelte-check, js-test (2359 and 92), script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate (claude 2.1.331); cargo-test failed on a load flake, below |
| `check.ps1 -Only cargo-test`, the fourth try | PASS (2186 passed, 8 ignored) |

Load flakes, none of this package's crates; each passed alone three of three times, and in the passing run; no test was changed:

- `monolith-browser` live tests, the family BP-1, BR-2 and CT-3 list: `the_browser_ends_with_a_crashed_app` (the sweep wiped 0, the folder still held), `a_clear_has_the_folder_alone` and `stopping_an_identity_ends_what_is_being_opened` (files not free), `choices_reach_what_is_being_opened` (`0x800700AA` busy), `tabs_navigate_hide_and_stop`.
- New: `monolith-workspace` `tests/watch.rs` `batches_are_throttled_and_bursts_collapse_to_folders` ("no collapsed batch": under load the watcher's batches stayed below the burst that collapses to folders), once, in a `cargo test --workspace --no-fail-fast` run in which every other target passed. For the workspace crate's owner if it recurs.

Then `main` 93e93169 (FE-1) and 67c3dfa7 (SH-3) merged:

- FE-1: `ui-debt.json` the removals of both sides (140, then 137 with SH-3); `ShellView` keeps FE-1's `file:` context of the terminal's bound keys beside this package's options; `bindings.ts` regenerated, again only the doc of `settings_set` apart from main.
- SH-3: the composer's group carries both markers (`data-composer`, `data-keep-clear`); the side bar imports `noCore` and `ready` (its loading rows and SH-3's notices beside them); `scripts/ui/shell.mjs` keeps the shared `checked`, `same` and `press` in `lib.mjs`, where this package moved them, and exports `box`; SH-3's `search.mjs` takes them from there.
- The full gate with FE-1 failed cargo-test once on `monolith-desktop` `git::tests::ops::a_rebase_stops_goes_on_skips_and_ends` (`stale`, "this commit is already pushed": the 2 s `PUSHED_LIMIT` GT-2's report names, the lib's run took 557 s); it passed alone three of three times, and the step then passed.

| What, after the last merge (27e0d18d) | Result |
|---|---|
| Full `check.ps1` | 12 passed, 0 failed, 0 skipped: cargo-test 2187 passed, 9 ignored; js-test 2515 and 92; script-test 79 |
| Checked scenes over the dev mocks (Vite on 1520): `terminal-keys`, `-pointer`, `-restart`, `-look`, `-none-settings`, `window-loading`, `side-keys`, `tabs-keys`, `layout-reload`, and SH-3's `search-keys`, `search-focus`, `notices-apart`, `notices-settings`, `first-steps-row`, `problem-core-again` | pass, no message but Vite's own |

## Deviations

1. The setup tab's core call (`shell_open_setup`) is GP-4's (shell.md 6.1 "Not here"); the panel side is `openStarted(label, command)` instead of `openSetup(worktreeId)`, so the panel names no worktree API and runs no command the webview names: `command` is the caller's core call.
2. Without its last tab the panel hides instead of standing empty: there is nothing to show, and opening it again starts a shell.
3. Tab names: PowerShell 7 and Windows PowerShell are both "PowerShell", as drawn; Settings keeps the two apart.
4. `window_state.rs` makes one OS call through `platform` (the restored place of a maximized window); tao would otherwise let it go back to where the hidden window was made.

## Follow-ups

- **GP-4** (the setup tab): `void shellPanel.openStarted(t('…', { project }), (size, output, events) => commands.shellOpenSetup(worktreeId, size.cols, size.rows, output, events))` once `SessionStarted.setup` names the worktree. The panel's Restart runs that command again, and `shell_open_setup` answers a second call with `setupStarted`: the command passed should then start the default shell in the worktree (`commands.shellOpen(null, worktreeFolder, …)`), or GP-4 rules otherwise. The dev mocks' `start` opens the default shell, so a mock of the setup run needs nothing more.
- **SH-2** (seen beside `ref:term`, not this package's): the side bar is 272 px with its border (`border-box`); the reference's is 272 px and a 1 px border beside it, so on every screen the centre starts 1 px left of the pictures.
- History: commit 733ccbb8 took `i18n/en/terminal.ts` out with the look's fix, and only the next one, 7f6479d5, its import, so 733ccbb8 alone does not build. It was left as it is: no history is rewritten.

## Not verified

- WebView2 shows one frame of its own colour at show in about a third of the starts: #121212 in Black (≤ 40 ms, was up to 130 ms during load), once white in Fog (28 ms). Building it with the ground, showing after load and setting the scheme did not remove it.
- 200 % scaling, a monitor unplugged while running, a taskbar at the top or left (workspace coordinates), Git Bash and WSL tabs live (their prompt titles are unit-tested only), other platforms.
- The first frame after the page's process ended is not sampled: the live check shows that the session storage the script reads is still there after WebView2 loads the page again, and that a reload starts in it.
