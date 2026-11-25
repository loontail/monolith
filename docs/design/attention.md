# Attention: notifications, the status bar and login expiry

Date: 2026-11-24. Status: built by W3-11 (roadmap §4, "W3-11 Attention"; report: [../reports/w3-11.md](../reports/w3-11.md)).

Owned by W3-11. The contract of this area goes here: the IPC commands and the event, the settings, the status bar's slots, and what each surface may say. Sources: brief §8.2 (status bar), §8.4 (no decision from a toast), §8.8 (notifications); amendments CLN-13 (login expiry), CLM-52 ("finished" only without background work; AI-1: without agents' work); ux-audit P1-5; ux-patterns §11.

## Rules

- **Notifications only open.** A click brings the window forward and opens the chat or shows the card. Nothing reachable from a notification answers a card, writes to a CLI or changes a setting (brief §8.4; C4; C11).
- **Text from ids.** The UI asks with a kind and ids; the core builds the text from the store. It names the chat and, for a card, its kind and tool (the card's title), never a tool input, command, path or prompt (brief §8.8).
- **Only while away.** A notification is shown only while the main window is not focused (or is minimized), and only with its switch on. The UI and the core both check.
- **Limits inform (C5).** The status bar names each account with its own limits only. No limit, expiry or notification offers, names or suggests another account, and nothing there is an account action; the one link opens Settings › Accounts.
- **No update checks (C12).** The CLI item compares the version Monolith finds with the one it was verified with; it never asks the network.

## IPC

| Command | In ACL | What it does |
|---|---|---|
| `attention_notify(kind: "needsYou" \| "finished", sessionId, requestId \| null) -> NotifyOutcome` | yes | `shown`, `focused` (the window has the focus), `off` (the kind's switch), `notOpen` (the card is not open any more), `unsupported` (not Windows), `failed` (Windows refused; logged). A needs-you notification must name its card (`invalidValue` otherwise). A read of the store; nothing reaches a CLI |
| `attention_badge(count) -> null` | yes | The taskbar button's overlay: the count on an amber disc ("9+" above 9), cleared at 0 or while `notifications.badge` is off. Unchanged counts do nothing |

Event `attention-activated` (`AttentionActivated { sessionId, requestId \| null }`, tauri-specta): the user clicked a notification of this run. The UI's handler (`stores/attention.svelte.ts` `activate`) opens the chat and, with `requestId`, scrolls to the card (`sessions.requestFocus`). Clicks on a notification from an earlier run, or older than the last 64, open nothing.

`cli_status` adds `verifiedVersion` (the Claude Code version Monolith was verified with, `reports::VERIFIED_CLI_VERSION`).

### Notification text (`notifications.rs` `toast_text`)

| Kind | Title | Body |
|---|---|---|
| needs you: permission | the chat's name | "`<tool>` needs your approval" |
| needs you: question | the chat's name | "A question waits for your answer" |
| needs you: plan | the chat's name | "A plan waits for your review" |
| needs you: elicitation | the chat's name | "`<server>` asks for your input" |
| finished | the chat's name | "Finished" |

- The chat's name is its stored title only once the chat was renamed (a `chatRenamed` event: the user's rename or the CLI's); otherwise "Chat in `<project>`", because a title taken from the first prompt is prompt text.
- Names lose control, format and bidirectional characters, fold whitespace and are cut at 60 characters. A tool or server name keeps its leading run of `A-Z a-z 0-9 _ . : -` (at most 48), so an argument never follows it; `mcp__server__tool` reads "tool (server)".
- One notification per chat and kind in the Action Center (the tag is a hash of the chat id; the group is `monolith.needsYou` or `monolith.finished`). Monolith's groups leave the Action Center when the app exits: a click on one after that would start the app behind the id (PowerShell, in a debug build) instead of opening anything.

### AppUserModelID

Release builds use the bundle identifier (`dev.monolith.desktop`), which the installer's Start menu shortcut carries. Debug builds use Windows PowerShell's id, as Tauri's own notification plugin does in development: an unpackaged build has no registered id, and registering one would write the registry. So in debug builds the notifications sit under "Windows PowerShell".

## When the UI asks (`stores/attention.svelte.ts`)

The attention store reads every chat's live events after the session store's sub-stores (`sessions.observe`). A replay is history, never news.

- **Needs you:** a `cardOpened`, once per card.
- **Finished:** a `turnCompleted` marks the chat; it is sent once the chat is not working (a queued message keeps it working), no card waits, no agent, workflow, MCP task, cloud session or task of an unknown kind of it runs (the CLI's live set, `agentsRunning(id)`) and the CLI does not say its session is `running` (`sessionStateChanged`, D7 (1)). A background command or a watcher does not hold it back: a chat that started a dev server is finished while the server runs (AI-1, bug B2). While one of the others runs it waits for the last one to end; after a background agent ends, the CLI runs a turn of its own to deliver the result, and only its `idle` after that turn says the chat is done, so one piece of work gives one notification. Scheduled wakeups and crons do not hold it back. A `turnFailed` clears the mark; a card that opens replaces it.
- **Focus:** `win.focused && win.visible`. `win.focused` follows the OS window's focus events (`onFocusChanged`): WebView2 keeps the page's own focus (`document.hasFocus()`) while the window is minimized or behind another app.
- **Badge:** the number of **chats** that need the user, not of their cards: `needsYouChats(app.sessions, live).length` (`lib/attention/inbox.ts`), the list the Inbox shows and Ctrl+J walks, longest wait first. A chat needs the user by its mark (`lib/attention/marks.ts` `chatMark`), which the tab and the side bar show too.

After a webview reload, `sessions.attachRunning(app.sessions, layout.chatId)` attaches the chats whose stored status is live (`starting`, `idle`, `working`, `blocked`, `background`), the open one first, one at a time: their cards, background counts and finished turns are known without opening them. Reads only (`session_attach_events`, `session_options`, `interactions_open`).

## Login expiry (B2 CLN-13)

- **Source:** `loginExpiresAt` of each `claude auth status` check (`profiles.rs` `apply_check`); each check replaces the stored value and a null clears it, so a re-login re-reads it. A chat's result with `credential_expires_at` (2.1.318+, success and error results) becomes `credentialExpiresAt` (ms) on `turnCompleted` / `turnFailed` and updates the stored value while the profile is signed in (`note_credential_expiry`). Only these output fields are read, never a credential file (C2).
- **Levels** (`lib/attention/model.ts` `loginExpiry`), with `latest = loginExpiresAt` and `earliest = latest − 3 days`:

| Level | When | Status bar |
|---|---|---|
| `unknown` | no value, not signed in, removed | nothing |
| `ok` | before `latest − 10 days` | nothing (the popover says "Signed in until between … and …") |
| `warning` | from `latest − 10 days` | amber "Sign in again by `<earliest>`" |
| `urgent` | from `earliest` | red "Sign-in may end any time" |
| `expired` | from `latest` | red "Sign-in expired" |

## Status bar

`components/StatusBar.svelte`: 22 px (`--statusbar-h`), the window's own background, 11.5 px text in the muted grey, a hairline on top. It runs the full width under the sidebar, the centre and the context panel. Items render nothing when they have nothing to say.

| Slot (`components/statusbar/slots.ts`) | Items |
|---|---|
| `STATUSBAR_START` (left) | `accounts`: each signed-in account (up to 3, then "+N") as a colour dot, its label, its fullest plan window ("5h 42%", amber from 90 %, red "5h limit reached"), and the sign-in warning; a popover with its limits ("as of"), its sign-in range and "Open Settings › Accounts". Accounts that are not signed in read as "N signed out". `running`: "N running" (W3-01b's `appWide.total`) |
| `STATUSBAR_CONTEXT` (right, first) | the active tab's own items. `editor`: W3-14's footer (Ln/Col, selections, Wrap, Whitespace, indentation, encoding with Reopen with encoding…, line breaks, language), moved here from inside the file tab at the W3-14 merge, so a file tab shows one bar. The file tab's pane publishes its document while it is the active tab (`lib/workspace/editor/active.svelte.ts`); nothing shows for other tabs |
| `STATUSBAR_END` (right, last) | `policy`: W2-12's badge, moved here from the title bar. `cli`: "CLI 2.1.330" (opens Settings › Command line), "No usable CLI", or "CLI updated · re-verify" with a popover ("Claude Code updated: re-verify", Got it, Command line settings). Got it stores `attention.cliVersionSeen`, so the note shows once per version. A chat's live `cliVersionChanged` (W2-04) reads `cli_status` again |

The limits come from W3-05's per-profile record (`profile.limits.<id>`, `profile_plan_limits`), then the chats' live `rateLimitUpdated` and `planUsageReported` (`sessions.usage`). This is the source W3-05 asked W3-11 to confirm; the `rate_limits` table is not read.

## Settings

| Key | Values | Default |
|---|---|---|
| `notifications.needsYou` | bool | on |
| `notifications.finished` | bool | on |
| `notifications.badge` | bool | on |
| `attention.cliVersionSeen` | a version (`A-Z a-z 0-9 . _ -`, 1-100) | unset |

Settings › Notifications has a switch per kind and says what a notification names and what a click does.

## Dev mocks and fake-claude

- Dev mocks: `mocks/attention.ts` answers `notify` ("shown" only without page focus) and `badge` and keeps them on `window.__monolithDevAttention`, whose `click(sessionId, requestId)` goes through the real `onActivated` handler. Flags `cli-updated` (the CLI is 2.1.400) and `login-urgent` (Personal's sign-in ends in 2 days). Scene `settings-notifications` (`scripts/ui/settings.mjs`).
- fake-claude: the prompt word `loginsoon` puts `credential_expires_at` (two days ahead, ISO 8601) on the turn's result; `limits` reports the plan windows.

## For V1/V2

- The format of `result.credential_expires_at` on 2.1.330 (parsed like `loginExpiresAt`: seconds, milliseconds or RFC 3339).
- That an NSIS install's Start menu shortcut carries the identifier as its AppUserModelID (release notifications rely on it).
