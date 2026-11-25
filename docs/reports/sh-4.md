# SH-4: terminal panel and window state (report)

Date: 2026-11-25. Branch `task/sh-4`; `task/sh-2` (e09d11a6) and `main` 9fe8eedc (SH-1, GT-1a, DS-3) merged. Spec: [redesign/shell.md](../design/redesign/shell.md) 2.8, 2.17, 6.3, 8 (SH-4); plan R19, R20. ADRs amended: 0013 (one shell per tab), 0025 (the first frame), 0003 T26.

## What is built

- **Terminal panel** (`components/terminal/{TerminalPanel,TerminalTab,ShellView}`, `terminal/panel.svelte.ts`): one shell per tab as drawn: 42 px head with "Terminal", the tabs (ghost small, `selected` when on screen, a close mark under the pointer that ends the shell), + and x; 16 px left and right of the text. Names: the program's title (cmd's own path cut off) or the shell, then the project whose folder holds the start folder, else that folder. Arrows, Home, End, Enter (into the terminal), Delete on one tab stop; the row scrolls. States: starting, ended (34 px bar with Restart and Close), failed (reason, Restart), no shell (Editor and terminal), folder gone. With its last tab the panel hides; the focus goes back to where it was, else the composer.
- **Hook for the setup tab**: `shellPanel.openStarted(label, start)` opens the panel without taking the focus and never covers a terminal the user types in; GP-4 calls it with `shell_open_setup`.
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

## Deviations

1. The setup tab's core call (`shell_open_setup`) is GP-4's (shell.md 6.1 "Not here"); the panel side is `openStarted(label, start)` instead of `openSetup(worktreeId)`, so the panel names no worktree API.
2. Without its last tab the panel hides instead of standing empty: there is nothing to show, and opening it again starts a shell.
3. Tab names: PowerShell 7 and Windows PowerShell are both "PowerShell", as drawn; Settings keeps the two apart.
4. `window_state.rs` makes one OS call through `platform` (the restored place of a maximized window); tao would otherwise let it go back to where the hidden window was made.

## Not verified

- WebView2 shows one frame of its own colour at show in about a third of the starts: #121212 in Black (≤ 40 ms, was up to 130 ms during load), once white in Fog (28 ms). Building it with the ground, showing after load and setting the scheme did not remove it.
- 200 % scaling, a monitor unplugged while running, a taskbar at the top or left (workspace coordinates), Git Bash and WSL tabs live, other platforms.
