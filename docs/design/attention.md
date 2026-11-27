# Attention: notifications, the taskbar, the tray, limit resets and login expiry

Date: 2026-11-25. Status: built by W3-11 (roadmap §4, "W3-11 Attention"; report: [../reports/w3-11.md](../reports/w3-11.md)); limit resets, the tray, start with Windows and the settings rows by AI-4 (docs/design/redesign/agents-inbox.md 2.5-2.7, 6.2-6.6; [ADR 0027](../adr/0027-lifetime-in-the-tray-and-start-with-windows.md); report: [../reports/ai-4.md](../reports/ai-4.md)).

The contract of this area goes here: the IPC commands and the events, the settings, and what each surface may say. Sources: brief §8.4 (no decision from a toast), §8.8 (notifications); amendments CLN-13 (login expiry), CLM-52 ("finished" only without background work; AI-1: without agents' work); ux-audit P1-5; ux-patterns §11.

## Rules

- **Notifications and the tray only open.** A click brings the window forward and opens the chat, shows the card or opens the Inbox; the tray's menu can also ask to quit, which goes through the quit dialog. Nothing reachable from a notification or the tray answers a card, writes to a CLI or changes a setting (brief §8.4; C4; C11).
- **Text from ids.** The UI asks with a kind and ids; the core builds the text from the store. It names the chat and, for a card, its kind and tool (the card's title), never a tool input, command, path or prompt (brief §8.8).
- **Only while away.** A notification is shown only while the main window is not in front, and only with its switch on. The core alone decides that the user is at the window (`notifications.rs` `in_front`, `platform::in_front`): it is on screen, and the foreground is it or something of it (the page, a preview's frame, the browser pane, a dialog it owns). The note about the tray is the one that has no switch; it is shown once ever.
- **Limits inform (C5).** A limit's reset and its notice name each account with its own limits only. No limit, expiry or notification offers, names or suggests another account, and nothing there is an account action; the one link opens Settings › AI accounts. Nothing goes on by itself when a limit resets.
- **No update checks (C12).** Settings › About shows the Claude Code version Monolith finds; nothing of this area asks the network.

## IPC

| Command | In ACL | What it does |
|---|---|---|
| `attention_notify(kind: "needsYou" \| "finished", sessionId, requestId \| null) -> NotifyOutcome` | yes | `shown`, `focused` (the window is in front), `off` (the kind's switch), `notOpen` (the card is not open any more), `unsupported` (not Windows), `failed` (Windows refused; logged). A needs-you notification must name its card (`invalidValue` otherwise). A read of the store; nothing reaches a CLI |
| `attention_state(needsYou, working, unsaved) -> null` | yes | What the UI sees: how many chats wait, whether a turn or an agent runs, how many files are not saved. The core draws the taskbar button's overlay (the number on a disc in `attentionFill`, ink `onAttention`, "9+" above 9; none at 0 or while `notifications.needsYou` is off) and the tray icon from it, and a quit asks about the files. Unchanged facts draw nothing |
| `attention_status() -> { notifications: "on" \| "offInWindows" \| "unsupported" }` | yes | Whether Windows shows Monolith's notifications (`ToastNotifier.Setting`); `unsupported`: nobody registered the app's id (a build that was not installed). Error `platform`; `unavailable` (`unsupported`) off Windows |
| `open_windows_settings(page: "notifications" \| "startupApps") -> null` | yes | Opens that page of Windows' Settings (two fixed `ms-settings:` addresses), on the user's click |
| `autostart_get() -> AutostartView { on, blocked: null \| "windows" }` | yes | "Open when Windows starts" as the system has it (below) |
| `autostart_set(on) -> AutostartView` | yes | The user's switch; the answer is what the system has then. Errors: `platform` with Windows' reason; `unavailable` (`unsupported`) off Windows |

Events (tauri-specta):

- `attention-activated` (`AttentionActivated { sessionId \| null, requestId \| null }`): the user clicked a notification of this run. The UI's handler (`stores/attention.svelte.ts` `activate`) opens the chat and, with `requestId`, scrolls to the card (`sessions.requestFocus`); without a chat (a limit whose chat is not known), or with one that is gone, it opens the Inbox. Clicks on a notification from an earlier run, or older than the last 64, open nothing.
- `limit-reset` (`LimitReset { profileId, label, window \| null, sessionId \| null, notice }`): a limit of that account has reset; `window` is the model for a model's limit. `notice`: the UI says it, because Windows did not.
- `open-inbox`: Inbox in the tray's menu. The UI opens it.

The quit's command and event are in [session-runtime.md](session-runtime.md) "Exit".

`cli_status` has `verifiedVersion` (the Claude Code version Monolith was verified with, `reports::VERIFIED_CLI_VERSION`); the UI does not show it.

### Notification text (`notifications.rs` `toast_text`, `limit_text`)

| Kind | Title | Body |
|---|---|---|
| needs you: permission | the chat's name | "`<tool>` needs your approval" |
| needs you: question | the chat's name | "A question waits for your answer" |
| needs you: plan | the chat's name | "A plan waits for your review" |
| needs you: elicitation | the chat's name | "`<server>` asks for your input" |
| finished | the chat's name | "Finished" |
| limit reset | the account's label | "The limit has reset"; a model's: "The Opus limit has reset" |
| the window went to the tray (once ever) | "Monolith keeps working" | "Open or quit it from the tray." |

- The chat's name is its stored title only once the chat was renamed (a `chatRenamed` event: the user's rename or the CLI's); otherwise "Chat in `<project>`", because a title taken from the first prompt is prompt text.
- Names lose control, format and bidirectional characters, fold whitespace and are cut at 60 characters. A tool or server name keeps its leading run of `A-Z a-z 0-9 _ . : -` (at most 48), so an argument never follows it; `mcp__server__tool` reads "tool (server)".
- One notification per chat and kind in the Action Center, and per account and limit (the tag is a hash of the id; the groups are `monolith.needsYou`, `monolith.finished`, `monolith.limit` and `monolith.tray`). Monolith's groups leave the Action Center when the app exits: a click on one after that would start the app behind the id (PowerShell, in a debug build) instead of opening anything.

### AppUserModelID

Release builds use the bundle identifier (`dev.monolith.desktop`), which the installer's Start menu shortcut carries. Debug builds use Windows PowerShell's id, as Tauri's own notification plugin does in development: an unpackaged build has no registered id, and registering one would write the registry. So in debug builds the notifications sit under "Windows PowerShell". A release build that was not installed has no registered id: it shows none, and Settings says so (`attention_status`).

## When the UI asks (`stores/attention.svelte.ts`)

The attention store reads every chat's live events after the session store's sub-stores (`sessions.observe`). A replay is history, never news.

- **Needs you:** a `cardOpened`, once per card.
- **Finished:** a `turnCompleted` marks the chat; it is sent once the chat is not working (a queued message keeps it working), no card waits, no agent, workflow, MCP task, cloud session or task of an unknown kind of it runs (the CLI's live set, `agentsRunning(id)`) and the CLI does not say its session is `running` (`sessionStateChanged`, D7 (1)). A background command or a watcher does not hold it back: a chat that started a dev server is finished while the server runs (AI-1, bug B2). While one of the others runs it waits for the last one to end; after a background agent ends, the CLI runs a turn of its own to deliver the result, and only its `idle` after that turn says the chat is done, so one piece of work gives one notification. Scheduled wakeups and crons do not hold it back. A `turnFailed` clears the mark; a card that opens replaces it.
- **Focus** is not asked here: the page's focus is not the window's (it leaves the page for a preview's frame or the browser pane, and a page behind another window can hold it). The UI asks for every card and finished turn, and the core answers `focused`.
- **What the core hears** (`attention.sync`, `attention_state`; sent when one of the three changes): the number of **chats** that need the user, not of their cards: `needsYouChats(app.sessions, live).length` (`lib/attention/inbox.ts`), the list the Inbox shows and Ctrl+J walks, longest wait first (a chat needs the user by its mark, `lib/attention/marks.ts` `chatMark`, which the tab and the side bar show too); whether a turn or an agent runs (`anyWorking`; a background command alone is not work); the files with unsaved edits (`files.unsafe`).

After a webview reload, `sessions.attachRunning(app.sessions, layout.chatId)` attaches the chats whose stored status is live (`starting`, `idle`, `working`, `blocked`), the open one first, one at a time: their cards, background counts and finished turns are known without opening them. Reads only (`session_attach_events`, `session_options`, `interactions_open`).

## The Inbox (`components/inbox/InboxView.svelte`, AI-3)

- **Needs you:** `needRows` (`lib/attention/inbox.ts`), the same list as the count: one row per chat, its oldest card, longest wait first. Line 1 says what it asks (`askText` in `lib/agents/words.ts`: "Run cargo test -p bridge?", a command cut at ` -- `, a pipe, `&&` or 60 characters; "Edit lib.rs?"; "Two questions about currency"; "Approve the plan?"; "<server> asks for your input"; "Needs you" while the card is not read), the whole of it as the tooltip, hidden characters as tokens. A click opens the chat at its card; nothing is answered here (brief §8.4).
- **Running:** `runRows`, one row per chat whose mark is working, in the side bar's order, with its project, its tokens and its agents at the top level; a chat that also waits is under Needs you only, and a chat whose only work is a command or a watcher is not listed. A click opens the chat, or the chat with that agent in the Agents panel.
- **Stop all** asks first with what it ends (each turn that runs and each agent, with their projects, as the Agents panel lists them; `stopTargets`) and writes nothing before the click; then `sessions.stopAllRunning` interrupts each turn and stops each agent, children first. A turn whose interrupt or Stop is on its way and an agent whose Stop went out are not asked again; once all of it stops, "Stop all" goes. Background commands, watchers and schedules run on: every process declares `perTaskStopAffordance`, so an interrupt ends only the turn.
- Both groups always show: "Loading…" while the chats are read, "The chats did not load" with Try again (in the first group only), "No chat needs you", "Nothing is running". A state is told once: the second group's row is no live region (`live={false}` of the state primitives). Before the first read ends the window has no tabs (shell.md 2.17); after a failed one "Try again" turns both groups to "Loading…" until the chats come or fail again. A read while the lists show spins the label of Needs you. Up and Down move along all rows, Enter opens; a row that goes (or "Stop all", once all of it stops) hands the focus to the row in its place, a row that moves keeps it, and the focus of Try again goes to the first group's "Loading…", then to the first row (or Try again, or "No chat needs you"). The window restores its tabs in the same update as the lists that come after Try again (`followLists` in `components/shell/start.ts`, an `$effect.pre`), so the Inbox on screen stays the same view.

## Limit resets (`limits.rs`)

The watch is in the core: a hidden window's timers are throttled, and it must outlive the page.

- **What blocks** (`blocked_until`, from the account's record `profile.limits.<id>`): the account's own windows (`five_hour`, `seven_day`, any this build does not know) together, until the **last** refusing one resets; a model's window (`seven_day_opus`, `seven_day_sonnet`, `model_scoped` by its label) on its own, unless the account is blocked at least as long. `overage*` never counts. A window refuses when the CLI said `rejected`, or, without a status ("Check plan usage"), when all of it is used. A refusing window without a reset time leaves its kind out.
- **Armed** by `sessions/usage.rs` `remember_limits` per account and kind, with the chat that met that limit last. A newer report that does not refuse disarms silently (a report about other windows does not). At start it arms from the stored records (then no chat is known); a reset that passed while the app was closed is not told.
- **Due:** one task looks at the first reset, and at least every 30 s by the wall clock while something is armed, so a computer that slept is not missed. Each reset is told once, by one side (`reset_of`): with "A limit resets" on, Windows' notification, or, where Windows did not say it (the window is in front, its notifications are off), the UI's notice with the same words (`stores/attention.svelte.ts` `onLimitReset`). The event always comes and says which (`notice`). A notice that comes while the page is hidden stays until it was on screen for its time (`stores/notices.svelte.ts` `whileShown`). A click on the notification opens the chat that met it last, or the Inbox. Nothing is written to any CLI.
- **One report at a time** (`one_report`): chats of one account report on threads of their own; the record is read, changed, noted and written under one lock, so no report undoes another.

## Tray (`tray.rs`, ADR 0027)

- **The icon** is there while "Keep working in the tray" is on: the app icon at the notification area's size, with an amber dot top right while a chat needs the user, and a tooltip ("Monolith", "Monolith, 2 chats need you", "Monolith, working"). A left click shows the window. Menu: Open Monolith, Inbox, separator, Quit Monolith.
- Windows may not take it (its shell is busy at sign-in) or lose it (Explorer starts again): the icon is added again with every change, for a minute after such a start, and before closing is decided; after `TaskbarCreated` it is drawn as it is now.
- **Close** with the icon really there: `hide_main` hides the window, sets the main webview invisible (so the page's `visibilityState` is `hidden`: no frames, its polling stops) and turns the browser pane's pages off, as while minimized. The first time ever the note above says where the app is (kept in `window.trayNoticed` once Windows showed it). Without the icon, or with the switch off, closing quits (session-runtime.md "Exit").
- **Back:** the tray, a notification, a second start and a quit that asks show the window (restored when it was minimized or maximized); nothing does once the app ends. Windows drops the overlay with the taskbar button, so it is drawn again on `TaskbarButtonCreated` (`window.rs`).
- **A shell's output while no frame draws it** goes to the terminal from a timer (`lib/terminal/batch.ts`): xterm.js parses without painting, so the screen, the modes and the scrollback are right when the window comes back, and nothing is dropped. The view says what it has taken in (`shell_ack(shellId, bytes)`, which never reaches the shell); with more than 8 MiB on its way the program waits, at most a second per piece, so a page that hangs slows it down and never stops it (`shells/mod.rs`).
- **A page whose process ends** (a crash, out of memory) is loaded again (`window.rs` `page_process`) and attaches to what went on; its unsaved edits are gone, so a quit asks about them no more. A fourth end within a minute, or the end of the browser process, asks in a dialog of the system's own whether the app ends.
- The page reaches no tray or menu command: `capabilities/default.json` names the core sets it needs.

## Start with Windows (`autostart.rs`, ADR 0027)

The value `Monolith` (`Monolith (dev)` in debug builds) under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`: the quoted path of this executable. `on` means that Windows starts **this** executable; `blocked: "windows"` that the entry is there and Windows' own switch (Task Manager, Settings › Startup apps; `...\Explorer\StartupApproved\Run`, an odd first byte) is off. Switching on writes the value and removes that mark; switching off removes the value when it is this executable's. The uninstaller removes both at its end; a newer installer keeps them, also when it runs the old uninstaller first (`windows/installer-hooks.nsh`; a test compares the names with `autostart.rs`). No test writes the user's registry.

## Login expiry (B2 CLN-13)

- **Source:** `loginExpiresAt` of each `claude auth status` check (`profiles.rs` `apply_check`); each check replaces the stored value and a null clears it, so a re-login re-reads it. A chat's result with `credential_expires_at` (2.1.318+, success and error results) becomes `credentialExpiresAt` (ms) on `turnCompleted` / `turnFailed` and updates the stored value while the profile is signed in (`note_credential_expiry`). Only these output fields are read, never a credential file (C2).
- **Levels** (`lib/attention/model.ts` `loginExpiry`), with `latest = loginExpiresAt` and `earliest = latest − 3 days`:

| Level | When | Words (shown by the accounts area, AS-2) |
|---|---|---|
| `unknown` | no value, not signed in, removed | nothing |
| `ok` | before `latest − 10 days` | nothing |
| `warning` | from `latest − 10 days` | amber "Sign in again by `<earliest>`" |
| `urgent` | from `earliest` | red "Sign-in may end any time" |
| `expired` | from `latest` | red "Sign-in expired" |

## Settings

| Key | Values | Default |
|---|---|---|
| `notifications.needsYou` | bool; also the count on the taskbar button | on |
| `notifications.finished` | bool | off |
| `notifications.limitResets` | bool | on |
| `window.keepInTray` | bool; applied at once | on; off in a development instance (a debug build with `MONOLITH_DEV_PORT`) |
| `window.trayNoticed` | the core's own (not in the whitelist): the note about the tray was shown | unset |

`settings_get` and `settings_get_all` answer an unset switch with its default, so the defaults live in one place (`settings.rs` `default_flag`).

Settings › General has two groups (`components/settings/general/`):

- **Window:** "Open when Windows starts" (a second line only when something is wrong: "Turned off in Windows settings", with "Open Windows settings", or "Windows refused: `<reason>`") and "Keep working in the tray".
- **Notify when:** "A chat needs you", "A chat finished", "A limit resets". While Windows keeps the notifications back, one line says so ("Windows notifications are off for Monolith", with "Open Windows settings"; "Notifications work only in the installed app"); the switches keep their values. What the system says is read when the rows show and again when the window gets the focus (`stores/windowOptions.svelte.ts`).

## Dev mocks and fake-claude

- Dev mocks: `mocks/attention.ts` answers `notify` ("shown" only without page focus), `state`, `status` and `openSettings` and keeps them on `window.__monolithDevAttention`, whose `click(sessionId, requestId)`, `limitReset(label, model)` and `openInbox()` go through the real handlers; flags `notify-off`, `notify-unsupported`. `mocks/lifetime.ts` has the start entry (flags `autostart-on`, `autostart-blocked`, `autostart-refused`) and the quit (`window.__monolithDevLifetime.quit(sessions)`, the answers). Flags `login-urgent` (Personal's sign-in ends in 2 days) and `write-fails` (no file can be saved). Scenes: `settings-window`, `settings-window-blocked`, `settings-window-refused`, `limit-notice`, `tray-inbox`, `search-quit`, `quit`, `quit-files`, `quit-both` (`scripts/ui/window.mjs`).
- fake-claude: the prompt word `loginsoon` puts `credential_expires_at` (two days ahead, ISO 8601) on the turn's result; `limits` reports the plan windows.

## For V1/V2

- The format of `result.credential_expires_at` on 2.1.330 (parsed like `loginExpiresAt`: seconds, milliseconds or RFC 3339).
- That an NSIS install's Start menu shortcut carries the identifier as its AppUserModelID (release notifications rely on it).
