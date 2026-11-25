# AI-4 Notifications, tray, start with Windows, quit (backend and wiring)

Branch `task/ai-4`, merged with main at dcfe655 (AI-1 in). Spec: [agents-inbox.md](../design/redesign/agents-inbox.md) 2.5-2.7, 6.2-6.6, 8, 9; plan rulings R2, R4, R5, R20, R21. Contract: [ADR 0027](../adr/0027-lifetime-in-the-tray-and-start-with-windows.md), [attention.md](../design/attention.md), [session-runtime.md](../design/session-runtime.md) "Exit"; threat rows T46, T47. One feature of an existing dependency (`tauri` `tray-icon`), no new crate, no store table.

## What is built

| Part | Where |
|---|---|
| Tray icon, dot, tooltip, menu; close hides; hide and show; the icon added again when Windows lost it | `tray.rs`, `window.rs`, `browser/` (`window_hidden`) |
| A page whose process ended is loaded again; the fourth time in a minute, or without its browser process, a system dialog asks | `window.rs` `page_process`, `quit.rs` `window_lost` |
| Start with Windows | `autostart.rs`, `platform/` (two fixed keys), `installer-hooks.nsh`; `autostart_get`, `autostart_set` |
| Second start: named event per data root; waits for an instance that is ending and takes its place | `instance.rs` |
| Limit resets, told by one side (`LimitReset.notice`) | `limits.rs`, fed by `sessions/usage.rs` under one lock |
| Attention: the core alone decides that the window is in front | `platform::in_front`, `attention_state`, `attention_status`, `open_windows_settings`; events `attention-activated`, `open-inbox`; four groups cleared at exit |
| Quit: only what was listed ends, nothing starts or saves itself meanwhile, Cancel at any time, a system dialog when the page does not respond | `quit.rs` (`app_quit(request, answer)`, `app_quit_request`), `lib/quit/`, `QuitDialog`, `files.flushForQuit`, `saveForQuit`, `holdAutosave` |
| A shell's output while nothing is drawn: parsed from a timer, nothing dropped, the program waits (`shell_ack`) | `lib/terminal/batch.ts`, `shells/mod.rs` |
| Settings `window.keepInTray`, `notifications.limitResets`; "finished" off; rows `WindowRows`, `NotifyRows` | `settings.rs`, `components/settings/general/` |
| Capability: `core:default` replaced by the seven sets without tray and menu; ACL test | `capabilities/default.json`, `ipc/acl.rs` |
| Removed (grep empty) | `attention_badge`, `notifications.badge`, `attention.cliVersionSeen`, the Notifications section, the "re-verify" note, `RunningSession`, `agentsIn`, scenes `status-bar-cli`, `settings-notifications` |

## Review findings

All 19 (15 distinct) are fixed, each with a test where one is possible: told twice or not at all (`in_front`, `notice`), saved after "Don't save" (`holdAutosave`), dropped shell output (twice), a second start while ending (twice), the fallback that showed a hidden window (`asking`), a running save, a save that throws or hangs, hidden characters of a command, the schedule's day, "Deleted on disk", the start entry's names, a dead page, an answer about other chats, the uninstall hook, reports at the same moment. Found besides: a save that ended just after the question opened started another one; a page that ends again and again left a dead window without a word.

## Checks

- `check.ps1 -Fast`: 8 passed. `-Only deny,js-test,script-test`: 3 passed (1206 vitest tests). `cargo test -p monolith-desktop`: 316 passed.
- Live, debug app and fake-claude (ports 1530, 9303), raw CDP and Win32 state:
  - a limit resets right after a fresh start with the window in front (tao's flag false), and with the focus in an HTML preview: one notice, no notification; in the tray: one notification, no notice;
  - "Don't save" with an edit card open and a CLI that outlives its input by 2.4 s: the file is unchanged; a second start 0.5 s after the click waits and is the instance then;
  - the window closed to the tray while the quit dialog is open stays away; a second start brings it back;
  - the renderer killed with a running chat: the page is back and attached; four times in the tray: the system dialog, Yes ends the app;
  - a hung page with a busy chat: the system dialog after 3 s, No keeps the app, Yes ends it; a quiet quit ends in 0.1 s;
  - 24 MiB of redraws after 50 result lines into a shell in the tray: all there on return.
- Screenshots of the rows, the notice, the palette and the dialog in dark and light (dev mocks).

## Deviations

- Tray icon: the app icon at the small-icon size (`default_window_icon()` only as the fallback). "Keep working in the tray" follows R4; `settings_get` answers an unset switch with its default.
- Limit watch: a window without a status but with all of it used counts as refusing; it fires at the reset, not up to 30 s later; a notice also when Windows' notifications are off.
- Quit: 6.6's `app_quit(true)` and "the window is shown and stays" are replaced (above); an ending process is not listed; a pending answer of the CLI is `cli`. With files: "Don't save", "Save and quit", "Save, stop and quit" (shell.md 2.17).
- A fourth group `monolith.tray`; the uninstaller also removes Windows' mark; the blocked row has "Open Windows settings"; a second start never takes the focus by force.

## Not verified

- An installed build: its app id and shortcut, a release toast, the NSIS hooks (no makensis here; read against the template in @tauri-apps/cli 2.12.6).
- A real click on a notification; the real Run key and Task Manager; a real restart of Explorer; a start at sign-in; a focused page of the browser pane (not under CDP); other platforms.

## Follow-ups

- AS-1 draws the rows (a raw switch button in `SwitchRow.svelte`, as in the sections around it) and the dialog; FE-3: `flushForQuit` and `files.unsafe` leave out texts a draft holds. `attention.md` "Status bar" and `activity.md`'s UI sections go with AI-2, AI-3 and the shell. Nothing shows `verifiedVersion` of `cli_status` any more.
