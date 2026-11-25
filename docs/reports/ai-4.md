# AI-4 Notifications, tray, start with Windows, quit (backend and wiring)

Branch `task/ai-4`; main was still cf29ba1 at the end (nothing to merge). Spec: [agents-inbox.md](../design/redesign/agents-inbox.md) 2.5-2.7, 6.2-6.6, 8, 9; plan rulings R2, R4, R5, R21. Contract: [ADR 0027](../adr/0027-lifetime-in-the-tray-and-start-with-windows.md), [attention.md](../design/attention.md), [session-runtime.md](../design/session-runtime.md) "Exit"; threat rows T46, T47. One feature of an existing dependency (`tauri` `tray-icon`), no new crate, no store migration.

## What is built

| Part | Where |
|---|---|
| Tray icon, dot, tooltip, menu; close hides; hide and show; the icon added again when Windows lost it | `tray.rs`, `window.rs` (page visibility, `TaskbarButtonCreated`, `TaskbarCreated`), `browser/` (`window_hidden`) |
| Start with Windows | `autostart.rs`, `platform/` (two fixed keys), `installer-hooks.nsh`; `autostart_get`, `autostart_set` |
| Second start | `instance.rs`: named event per data root, `ask_to_show`; no forced focus |
| Limit resets | `limits.rs`, fed by `sessions/usage.rs`; event `limit-reset`, notification, in-app notice |
| Attention | `attention_state`, `attention_status`, `open_windows_settings`, events `attention-activated` (nullable chat), `open-inbox`; overlay colours; four groups cleared at exit |
| Quit | `quit.rs` (`Busy` per close fact, 3 s without an answer, quiet quit), `app_quit_request`; `lib/quit/`, `QuitDialog`, `files.flushForQuit`/`saveForQuit`; palette "Quit Monolith" |
| Settings | `window.keepInTray`, `notifications.limitResets`; "finished" off; rows `WindowRows`, `NotifyRows` in General |
| Capability | `core:default` replaced by the seven sets without tray and menu; ACL test |
| Removed (grep empty but for the test that refuses the two keys) | `attention_badge`, `notifications.badge`, `attention.cliVersionSeen`, the Notifications section, the "re-verify" note, `RunningSession`, scenes `status-bar-cli`, `settings-notifications` |

## Acceptance

| Line | Evidence |
|---|---|
| Close hides; tray click and second start bring it back; overlay returns | Live, from normal, minimized and maximized; page `hidden` in the tray; five second starts at once show it once or twice |
| Quit lists only what would be lost | Live: idle process and quiet app end in about 50 ms without a window; a card, `npm run dev` with a cron, an unsaved conflict are listed; Cancel keeps all; "Save and quit" keeps the app open over the conflict; "Don't save" leaves the other text on disk; a line typed right before the quit is on disk |
| The Run value, Task Manager's "disabled" | `autostart.rs` (table, fake) and `platform` on a private hive; the user's registry was not written (CLAUDE.md "ask first") |
| Limit: once, at the latest reset, after a restart | `limits.rs` (fake clock); live: armed from the stored record after a restart, both notifications once, notice while focused, click opens the Inbox |
| No other account named | `c5.test.ts`, `notifications.rs` |
| ACL, deny | `ipc/acl.rs`; `deny` PASS |

## Checks

- `check.ps1 -Fast`: 8 passed, 0 failed; `-Only deny,js-test,script-test`: 3 passed. `cargo test -p monolith-desktop`: 298 passed.
- Live with the debug app and fake-claude (ports 1530, 9303), raw CDP and Win32 state; the icon deleted from outside and `TaskbarCreated` sent to its own windows: it comes back. A hung page: the app exits after 3 s.
- Screenshots of the rows, the notice, the palette and the dialog in dark and light (dev mocks).

## Deviations

- Tray icon: the app icon at the small-icon size, `default_window_icon()` only as the fallback (crisper).
- "Keep working in the tray" follows R4, not `!cfg!(debug_assertions)`; `settings_get` answers an unset switch with its default.
- Limit watch: a window without a status but with all of it used counts as refusing ("Check plan usage" has no status); it fires at the reset, not up to 30 s later.
- Quit: an ending process is not listed; a pending answer of the CLI is `cli`; without an answer it exits only if nothing was and nothing is to ask. With files: "Don't save", "Save and quit", "Save, stop and quit" (shell.md 2.17).
- A fourth group `monolith.tray`; the uninstaller also removes Windows' mark; the blocked row has "Open Windows settings"; a shell's output for a hidden page keeps its last 8 MiB (`lib/terminal/batch.ts`).
- The second start does not use tao's `set_focus` (it takes the focus by force; any process of the user can signal the event).
- `attention.md` keeps "Status bar" and `activity.md` its UI sections: the code they describe goes with AI-2, AI-3 and the shell.

## Not verified

- An installed build: its app id and shortcut, a release toast, the NSIS hook (no makensis here).
- A real click on a Windows notification; the real Run key and Task Manager; a real restart of Explorer; a start at sign-in; other platforms.

## Follow-ups

- Merge with AI-1: its `sessions.activity.agentsRunning(id)` replaces `agentsIn` in `AppShell` and `attention/model.ts`; AI-1 owns B2.
- Merge with PC-1: `limits.rs` takes `now` from `monolith_agent::bus`. After DS-1: its codemod over `components/settings/general/`, `QuitDialog.svelte`. AS-1 draws the rows and the dialog; FE-3: `flushForQuit` and `files.unsafe` leave out texts a draft holds; PC-2 drops `verifiedVersion` from `cli_status`.
