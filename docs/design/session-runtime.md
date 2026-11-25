# Session runtime (Phase 2)

How Monolith runs Claude Code chats and signs profiles in, and the IPC surface the UI builds on. Code: `crates/monolith-adapter-claude` (`adapter`, `structured`, `stream`, `trust`, `session`, `hub`, `locks`, `console`, `identity`, `signin`, `vendor`), `crates/monolith-pty` (`process`) and `apps/desktop/src-tauri/src` (`runtime.rs`, `profiles.rs`, `ops.rs`, `terminals.rs`, `sessions/`, `trust.rs`, `quit.rs`, `instance.rs`).

**Chats run on the structured transport** (ADR 0008): `claude -p` stream-json on pipes, no terminal. The contract is `docs/design/chat-structured.md`; this file has what surrounds it. A pseudo console hosts only the CLI's own sign-in and the user's shells (ADR 0013). Rules: `docs/brief.md` §3-§6, §8.4, §9, Appendices A and B, corrected by `docs/research/verification-2026-11-22/amendments.md` (B2). The fixes of the runtime review (2026-11-22) are folded in below; "finding N" refers to that review.

## Parts

```
UI (webview) --commands--> sessions/ / trust.rs --> ChatSession (one per open chat)
   ^                                                  |  launch (ClaudeAdapter::prepare) on start
   '----- Channel<Event[]>  timeline <-- pump (store) <--+  and on the first send after an exit
                                                      v
                      stdout NDJSON reader <-- claude.exe -p stream-json (PipeChild + job)
                      stdin: user messages,         ^
                      control requests/responses    '-- Elicitation hook --> BridgeHub

UI (webview) --commands--> profiles.rs / terminals.rs --> ClaudeAdapter (sign-in)
   ^                                                        |
   '----- Channel<ArrayBuffer>  terminal bytes <-- Terminal <-- PtySession (ConPTY + job)
```

- **ClaudeAdapter** (one per app): configuration, CLI resolution with the version gate, the launch steps of a chat process, sign-in operations, the lock tables.
- **BridgeHub** (one per app): the loopback bridge plus a dispatcher that owns its `BridgeReceiver` and routes each message to the session its token names. A route keeps the bridge's order and drops nothing: a session has at most 16 open decisions. Rejected requests (`Rejected { reason, session }`, rate-limited) go to a fault channel (reason codes only). The bridge has one route, `POST /hooks/{event}` with the session's token, for the events the plugin registers (`Elicitation`); any other event is a 404 whose body is not read.
- **ChatSession** (one per open chat): it outlives its processes. One task per process reads stdout, keeps the open cards and cleans up on exit. Its handlers run under `catch_unwind`: a panic denies the open cards and refuses later sends (one `internalError` warning); an exit guard does the cleanup if the task ends early. The launch locks are released last, after the job closed and the runtime folder and bridge route are cleaned up.
- **Desktop**: the session registry, the terminal registry (sign-ins), the per-profile operation state (`ops.rs`) and the store. One Monolith runs per data root (`instance.rs`).

## Chats

- **Launch** (`ChatShared::spawn`): the trust gate (`trust::inspect` against the fingerprint the user trusted; `trustRequired`, `projectApiKeyHelper`), then the launch steps of `ClaudeAdapter::prepare` ([below](#start-and-resume)), then `monolith_pty::process::PipeChild` with `structured::STREAM_FLAGS` (since CT-2 with `--include-hook-events`), the session flags, `--permission-mode` (always) and `--model`/`--effort`, then the `initialize` control request. A refused launch leaves nothing behind (the `Prepared` undo).
- **Process task** (one per process): reads stdout lines (16 MiB cap), maps them with `stream::StreamMapper`, handles control requests (`can_use_tool` and `elicitation` become cards; other subtypes get an error response), control responses (initialize, interrupt, model, mode) and cancels, the bridge's `Elicitation` decisions, card expiry and the idle ceiling.
- **Exit cleanup**: open cards close (`sessionEnded`), running tool calls fail (`processExited`), the bridge token is revoked and the route removed, the job ends what is left, the runtime folder goes, the locks are released last, then `processExited`. The chat (its event bus) stays open; the next send resumes.
- **Writes** to stdin: user messages (`session_send`), answers (`interaction_answer`), the interrupt, model and mode changes, the launch's `initialize`, and two refusals that need no click (a denied expired card, an error reply to an unserved control request). Stop closes stdin; the idle ceiling closes stdin; `terminate` (app exit without the user's confirmation, "End process") writes nothing.
- **Desktop:** `sessions/` keeps one `LiveSession` (a `ChatSession` and its pump) per open chat for the whole app run; a chat stored by an earlier run is opened again on the first send (its first launch resumes). `has_exited` means "no process runs". Before a send the profile, project and trusted fingerprint are refreshed from the store. Chat options (model, mode, effort) live in `chat.options.<sessionId>`, trust records in `project.trust.<projectId>` (settings table).

## Start and resume

`ClaudeAdapter::prepare`, before every chat process:

1. The bridge must run; otherwise `bridgeUnavailable`.
2. The launch values are checked: `--permission-mode` only `default`, `acceptEdits`, `plan`, `auto` (or the chat's pick `bypassPermissions`, which the launch passes only with the opt-in, ADR 0011), a model name of 1-100 characters from `A-Z a-z 0-9 . _ : / @ [ ] -` starting with a letter or digit, an effort level of 1-16 lowercase letters (`invalid` otherwise; finding 16).
3. The profile must carry an identity pin (`notSignedIn` otherwise). The cwd is the project folder (a worktree chat: its place inside the worktree), normalized (local drive path, uppercase drive letter, backslashes, no trailing separator).
4. The conversation: a new session uses its pre-assigned UUID. A resume target must be a conversation Monolith assigned with `--session-id` (the session's first vendor conversation) or one whose transcript exists in the profile's own `projects\` folder, or the absolute path of an existing transcript there or in `archive\<profile>\` (no UNC, `\\?\`, `\\.\`, `..` or foreign path): `refused` / `invalid` otherwise (finding 1).
5. The CLI is resolved to an absolute `claude.exe` (detection order of A.12, launcher rules) and its version is re-checked on every launch: below 2.1.330 is `belowGate`; none found is `noInstallation`. The managed policy is read again (policy.md).
6. Locks: the Monolith session id and the checked conversation UUID (`conversationOpen`), one slot of the per-profile cap, default 4 (`profileBusy`). The profile's CLI lock is held from here to the spawn, so no `auth status` or `auth logout` of the profile overlaps a launch (B2 CLN-19). A CLI command of the profile that outlived its wait still holds that lock: the launch is refused at once with `authStillRunning` (finding 8).
7. The bridge registers the session (a fresh hook token). The runtime folder `runtime\<session>\` is generated: the plugin with the `Elicitation` hook (while that route is on, ADR 0016) and `--settings` (retention pin, provider guard, deny rules, the chat's choices). Deny rules cover every other `profiles\<id>\` and `attachments\<id>\`, the session's own account files, `archive\`, `runtime\`, `db\`, `browser\`, `git\` and, once the default login is adopted (`profiles\default\` exists), its folder (`~\.claude`, a persisted `CLAUDE_CONFIG_DIR`) and `~\.claude.json` for every other profile's session (finding 5); non-local folders are skipped.
8. The Appendix B environment is built from the user's default block: profile folders, `TERM_PROGRAM=Monolith`, the bridge token (with the hook route), `CLAUDE_CODE_PLUGIN_DIR_WATCH=0`, the structured additions, the profile's allowlist, and what the Git profile of the chat's folder changes (two config folders, four removals; ADR 0029). A click that changes that for the folder ends the chat's process like the idle ceiling does, after its turn when it works; the next message resumes it. No OTEL variable.
9. `claude auth status` runs with exactly that environment and cwd, never killed (`AdapterConfig::auth_timeout`, 60 s, then `authStillRunning`; the CLI lock stays with the running command until it exits). It must report `claude.ai`, the profile's folder (or the pinned folder for the default login), and match the pin (organization and e-mail hash when pinned): `identityMismatch`, `identityChanged` or `notSignedIn` otherwise. Without the identity salt every identity operation is refused (`identityUnavailable`). Nothing is spawned on a refusal.

Any failure after step 7 revokes the token and removes the runtime folder; the locks go with their guards.

The desktop's `session_start` first stores the `Session` row (status `starting`, one `VendorSessionRef` with the pre-assigned UUID) and deletes it again if the start is refused. A resume runs `ClaudeAdapter::resume_target`: the newest stored conversation that passes the step 4 rule. Launches hold a `Launch` operation of the profile while they run (see Profiles).

## Events

Each open chat publishes core `Event`s (`events()`). Lifecycle, status, interaction, conversation, prompt, turn-end and warning events always reach every subscriber; other observations are bounded per subscriber (20 000 unread ones; more are dropped and reported once as `eventsDropped` with a count). Events before the first subscription are kept for it (same bounds). The desktop appends each to the store's event log (assigning `seq`), updates the projections and forwards batches to the timeline channel.

`EventSource` is `stream` (the chat's own stdout), `hook` (cards) or `app` (Monolith itself: lifecycle, the user's actions, warnings). The kinds and payloads are chat-structured.md §2, activity.md and extensions.md.

Status (`SessionStatus`): `starting` until the process is ready, `blocked` while a card is open, `working` during a turn, `idle` otherwise, `exited` / `failed` at the end (exit code 0 or a requested stop is `exited`).

Projections written by the desktop: session status, session title (from the first prompt until it is renamed), the vendor-session list (a new checked id is appended, a checked transcript path filled in), interactions (`open` → `answered` / `expired`), plan limits per profile (settings), search text (prompts and closing assistant text). Search reads it with `chats_search(query, limit)` (`chats_search.rs`, the store's `search_chats`): every word as the start of a word, each chat once with its best text (bm25 over the newest 3,000 texts that match), the snippet in parts that match or not, the event's `seq`, `itemId`, time and whether the user or the answer wrote it. Archived chats are found too; nothing of the query is logged. Ids must be UUIDs (stored lowercase); transcript paths plain local drive paths `<config>\projects\<folder>\<id>.jsonl` of the profile's own folder (finding 1). The desktop stores only checked ids and paths.

The session keeps the fingerprint of its generated runtime folder and re-checks it on card and bridge traffic (at most every 2 s, and before every decision and answer; ADR 0003 T2, finding 11). On a change it denies the open cards, denies later ones at once, refuses answers (`runtimeFilesChanged`) and warns `runtimeFilesChanged` with the file names; the UI offers Stop.

## Exit

**Closing the window** (ADR 0027): with "Keep working in the tray" on and its icon really there, the window hides and everything goes on (`tray.rs`; what hides with it and how it comes back: [attention.md](attention.md) "Tray"). Otherwise closing is quitting.

**Quitting** (brief §6.6, finding 13; ADR 0027; `quit.rs`): closing without the tray, Quit in the tray menu and the command "Quit Monolith" of Search (`app_quit_request`) end in one app event, `quit-requested` (`QuitRequested { request, sessions: BusySession[] }`, typed, `events.quitRequested`), with the chats that would lose work. The UI answers with `app_quit(request, answer)`: `asking` (its dialog is open), `cancel`, or `quit` with the chats it asked about.

- **Who is listed** (`busy_of`): a chat whose process may not be closed by `CloseFacts::may_close` (chat-structured.md §1), and one that is starting. `busy` says why, the strongest first: `card`, `turn` (also while starting), `background`, `watcher`, `schedule`, `cli` (it works, or an answer of it is on its way). A process that only waits for the next message is not listed, nor one that is ending already.
- **The UI** (`lib/quit/`) first saves what saves itself (autosave, `files.flushForQuit`, at most 2 s). With no chat listed and nothing unsaved it answers `quit` at once: a quiet quit asks nothing and shows nothing (from the tray the window stays hidden). Otherwise `QuitDialog` lists the chats with their reason ("Works", "Needs you", the command, "Schedule 20:15") and the files no save holds, with why ("Not saved", "Changed on disk", "Deleted on disk", ...), and says `asking`. A command in it is an agent's own words and shows through `VisibleText`. The window comes forward before that, when the last `attention_state` or the list already says that there is something to ask. While the dialog is open no file saves itself (`files.holdAutosave`); a save that ends by itself and leaves nothing to ask lets the quit go on.
- **The answer** `quit { stop }`: from then on nothing starts (`Runtime::set_ending`: launches, sign-ins, checks and sends are refused with `quitting`). A chat that works by now and is not in `stop` is asked about first: nothing ended, the result is `ask` with the next list. Else the chats whose turn runs are interrupted (the user's choice in the dialog), every chat's stdin closes at once, the job objects end what is left after 2.5 s in total (`structured::EXIT_GRACE`) and the app exits (BT-15, result `ends`); with nothing busy the window hides first. `cancel` and `asking` send nothing. "Save and quit" saves the listed files before it answers (a running save is waited for; 8 s in all); one that cannot be saved (a conflict is never decided here) keeps the app open, and "Don't save" ends it without them: nothing is written after it. Nothing is stopped or written before a click, and Cancel works also while files are being saved.
- **The end** (`quit::leave`, also of an exit that is not the user's): nothing brings the window back, the tray icon goes, and the lock file says `ending`, so a second start waits for the end and takes the place (`instance.rs`).
- **No word in 3 s** (the page does not react): the app exits only when nothing was busy or unsaved and nothing is now; otherwise the window is shown and a dialog of the system's own asks (`ask_outside`; the user's click there ends the app like any other exit, nothing is written to a chat). A later request, or anything the page says about it, ends the wait, so a window that the user hides while the dialog is open stays hidden.

Any other exit (an error, the system shutting down) writes nothing to the chats: their stdin closes at once, then the job objects end what is left after the same grace. The tray icon and Monolith's notifications go when the app ends.

## Profiles and sign-in

- **Operations** (`ops.rs`, finding 14): launches, checks, the sign-in terminal (from its start until its sign-in check is applied), logout and removal of one profile take an operation guard. Removal and logout overlap nothing; launches never overlap a sign-in; checks overlap launches and the sign-in terminal. Refusals: `profileOperationRunning`, `signInRunning`, `sessionsStarting`. A check re-reads the profile when it applies its result and refuses a removed or deleted one (`profileRemoved`, `notFound`), so a late check never stores a removed profile again.
- **Add** (`profile_create`): an 8-character id, `profiles\<id>\{claude,tmp}` under the protected `profiles\` folder, `settings.json` with `cleanupPeriodDays: 3650`; state `needsSignIn`. Nothing is seeded.
- **Sign in** (`profile_login_start`): a login terminal runs the CLI's own sign-in with the profile's environment (no bridge, no plugin) in `profiles\<id>\login\`: plain `claude` the first time (the user completes theme, trust and login screens), `claude auth login` for a profile that was signed in before (B2 CLN-17). No method flag is passed. Plain `claude` ends at the TUI prompt, so it gets a generated `--settings` file in `runtime\login-<id>\` (no hooks, plugin or bridge; the provider guard, the retention pin, the deny rules for other profiles and accounts) and the deny rules on `--disallowedTools`; the folder is removed when the terminal ends (finding 20). `claude auth login` runs no agent and gets none [verify in S3 whether it accepts `--settings`]. The terminal keeps no replay buffer, nothing is logged, and its output is not parsed (the bytes go to the view). When it exits, "Check sign-in" runs and its result arrives as `TerminalEvent::signIn`.
- **Sign in without a console** (`profile_login_start` with `mode: "browser"`, ADR 0008, `chat-structured.md` §6): `ClaudeAdapter::login_process` runs `claude auth login` (no method flag) on pipes in a kill-on-close job, in `profiles\<id>\login\` with the profile's environment, no console and no input; the CLI opens the browser. Its output is drained and dropped; only the exit code counts (`started`, `exited`, then the sign-in check's `signIn`). `terminal_close` cancels it. A CLI that needs a console fails; the dialog then offers the console mode above.
- **Check sign-in** (`profile_check_sign_in`): `auth status` with the profile's environment. `signedIn` needs `claude.ai` and the profile's folder; it records the identity pin (method, folder, organization id and a salted SHA-256 of the e-mail when reported; the raw e-mail is never stored) and `loginExpiresAt`. A login to another account than the pin gives `identityChanged` with `pendingIdentity`, a fingerprint of the account seen (`identity::pin_fingerprint`: method, organization id, e-mail hash; never the e-mail). The pin is replaced only when the call passes that fingerprint as `acceptFingerprint` and the fresh check sees the same account; otherwise `identityFingerprintMismatch` and the view carries the new fingerprint (finding 9). `sameAccountAs` lists profiles pinned to the same account (organization and e-mail hash both equal).
- **Identity salt** (finding 7): created once, only when the store has none. A read error, an unreadable stored value, a CSPRNG failure or a failed save leave the store as it is and refuse identity operations (`identityUnavailable`, runtime warning `identityUnavailable`); there is no unsalted fallback.
- **Default login** (`profile_adopt_default_detect`, then `profile_adopt_default` on the user's confirmation): detection runs `auth status` with `CLAUDE_CONFIG_DIR` unset (or set to a folder the user's environment persists, B2 ENV-90). The adopted profile (id `default`) spawns with `CLAUDE_CONFIG_DIR` removed; its temp folder is `profiles\default\tmp\`. Detection may make the CLI create the user's `.claude.json` (B2 ENV-73). `ProfileView.reloginReplacesSystemLogin` is true for it: a re-login replaces the login the user's terminal and editor use, so the UI asks first (finding 15).
- **Rename / colour** (`profile_update`).
- **Logout** (`profile_logout`): `claude auth logout` with the profile's environment, then `auth status`. Refused for the default login (`defaultLogin`: it is shared with the user's terminal and editor) and while the profile has sessions or a login terminal. The adapter itself refuses (`logoutRefused`) unless the environment carries the profile's own Monolith-created `CLAUDE_CONFIG_DIR`, so it can never sign out the machine-wide login (finding 15).
- **Remove** (`profile_remove`): logout, confirmed by `auth status`, then the profile's folder under `profiles\` is deleted (the only whole-folder delete, brief §3.2). A profile with stored sessions stays as a row marked `removed` (pin cleared; history readable, no new sessions); one without sessions is deleted. The default login is only forgotten: never logged out, `~\.claude` never touched.
- **CDP** (debug builds, `MONOLITH_DEV_CDP=1`, finding 19): while the privileged webview accepts CDP, sessions and sign-in terminals are refused (`devCdpActive`) unless the fake-claude override is active.

## IPC surface

All commands are typed (tauri-specta, `src/lib/ipc/bindings.ts`). Errors are `CommandError { kind, code, message }`, `kind` one of `invalidValue`, `notFound`, `refused`, `unavailable`, `cli`, `storage`, `platform`. The adapter's codes: `bridgeUnavailable`, `noInstallation`, `belowGate`, `installRejected`, `versionUnreadable`, `notSignedIn`, `identityMismatch`, `identityChanged`, `identityUnavailable`, `authFailed`, `authStillRunning`, `conversationOpen`, `profileBusy`, `logoutRefused`, `invalid`, `environment`, `runtimeFiles`, `profileFiles`, `spawnFailed`, `bridge`, `refused`, `io`; the desktop's: `databaseUnavailable`, `profileRemoved`, `profileCap` (the cap refused a launch while chats of that account may be closed), `chatIdentityChanged` (the chat started under another identity pin of its profile, T10), `signInRunning`, `sessionsRunning`, `sessionsStarting`, `profileOperationRunning`, `alreadyAdopted`, `defaultLogin`, `stillSignedIn`, `identityFingerprintMismatch`, `devCdpActive`, `notRunning`, `nothingToResume`, `notOpen`, `terminalClosed`, `terminalStarting`, `noConsole`, `trustRequired`, `trustChanged`, `projectApiKeyHelper`, plus session-level codes (`interruptSent`, `interruptFailed`, `stopSent`, `noTurnRunning`, `invalidAnswer`, `runtimeFilesChanged`, `internalError`, `apiKeySource`, `processExited`).

| Command | Parameters | Returns | Notes |
|---|---|---|---|
| `cli_status` | | `CliInfo { selected, version, gate, meetsGate, problem, candidates: InstallCandidate[], overrideActive }` | runs `--version` (cached by path, mtime, size) |
| `runtime_status` | | `RuntimeStatus { bridgePort, bridgeRejected, bundledConpty, runningSessions, warnings: RuntimeWarning[] }` | warning codes: `bridgeUnavailable`, `bundledConptyMissing`, `providerVariablesIgnored`, `parentSessionMarkers`, `devCliOverride`, `devCliOverrideRefused`, `devFakeKnobs`, `databaseUnavailable`, `identityUnavailable` |
| `profiles_list` | | `ProfileView[]` | `ProfileView { profile, isDefault, signIn, message, loginExpiresAt, checkedAt, sameAccountAs, removed, runningSessions, loginTerminal, pendingIdentity, reloginReplacesSystemLogin }`; `signIn`: `needsSignIn`, `signedIn`, `signedOut`, `mismatch`, `identityChanged` |
| `profile_create` | `label`, `color` (`#rgb`/`#rrggbb`) | `ProfileView` | |
| `profile_login_start` | `profileId`, `mode: "browser" \| "console"`, `cols`, `rows`, `onOutput: Channel<ArrayBuffer>`, `onEvents: Channel<TerminalEvent>` | terminal id (string) | `browser`: `claude auth login` without a console (output dropped); `console`: the embedded login terminal. `TerminalEvent`: `started { mode }`, `exited { exitCode }`, `signIn { profile: ProfileView }` |
| `profile_check_sign_in` | `profileId`, `acceptFingerprint: string \| null` | `ProfileView` | `acceptFingerprint` = `pendingIdentity` of an `identityChanged` view the user accepted |
| `profile_adopt_default_detect` | | `DefaultLoginView { signIn, message, loginExpiresAt, configDirectory, alreadyAdopted }` | stores nothing |
| `profile_adopt_default` | `label`, `color` | `ProfileView` | the user's confirmation |
| `profile_update` | `profileId`, `label`, `color` | `ProfileView` | |
| `profile_logout` | `profileId` | `ProfileView` | warn first: the CLI also drops MCP logins and plugin secrets |
| `profile_remove` | `profileId` | | |
| `terminal_write` | `terminalId`, `data` (string: xterm.js `onData`, ≤ 64 KiB) | | the user's typing only |
| `terminal_resize` | `terminalId`, `cols` (2-1000), `rows` (2-500) | | |
| `terminal_close` | `terminalId` | | ends the sign-in (console or no-console) |
| `terminal_attach` | `terminalId`, `onOutput: Channel<ArrayBuffer>`, `onEvents: Channel<TerminalEvent>` | `TerminalInfo { terminalId, kind, ended }` | after a UI reload: live output and events from now on (nothing is replayed) |
| `terminals_list` | | `TerminalInfo[]` | `kind`: `login { profileId, mode }`, `mcpSignIn`, `mcpLibrarySignIn` (extensions.md) |
| `session_start` | `projectId`, `profileId`, `options: ChatOptions { model, permissionMode, effort }`, `onEvents: Channel<Event[]>` | `SessionStarted { sessionId }` | a chat; refused with `trustRequired` before anything is stored; stored events carry their `seq`, transient ones `seq` 0 |
| `session_send` | `sessionId`, `message: SendMessage { text (≤ 256 KiB), attachments: [{ name, mediaType, dataBase64 }] }` | `SendResult { outcome: sent/queued/held, reason, itemId }` | resumes the conversation first when no process runs |
| `session_attach_events` | `sessionId`, `afterSeq`, `onEvents: Channel<Event[]>` | `bool` (a process runs) | stored events after `afterSeq`, then live; dedupe by `seq` |
| `session_interrupt` | `sessionId` | | the control-protocol interrupt, while a turn runs |
| `session_stop` | `sessionId`, `force` | `StopResult { exited }` | the chat stays open |
| `session_set_model` | `sessionId`, `model: string \| null` | `ApplyResult { applied: "now" \| "nextStart" }` | |
| `session_set_permission_mode` | `sessionId`, `mode` (`default`, `acceptEdits`, `plan`) | `ApplyResult` | |
| `chat_rename` | `sessionId`, `title` (1-200) | | |
| `profile_idle_chats` | `profileId` | `IdleChat[] { sessionId, title }` | the account's running chats that pass `may_close` (chat-structured.md §1); a read |
| `profile_stop_idle_chats` | `profileId`, `sessionIds` | `StopIdleResult { stopped, skipped }` | "Stop idle chats of <account>" (the user's click): closes their stdin, waits for their end (the job ends what outlives `stop_grace`); the UI retries its launch once |
| `project_trust_status` | `projectId` | `TrustStatus { trusted, fingerprint, items, blocking, acceptedAt, folder }` | |
| `project_trust_accept` | `projectId`, `fingerprint` | `TrustStatus` | `trustChanged`, `projectApiKeyHelper` |
| `interactions_open` | `sessionId?` | `InteractionRequest[]` | the Inbox when `null` |
| `interaction_answer` | `requestId`, `answer: InteractionAnswer` | | `optionId: null` = deny with `message` |
| `app_quit_request` | | | The command "Quit Monolith" of Search: as Quit in the tray menu |
| `app_quit` | `request`, `answer: asking \| cancel \| quit { stop: SessionId[] }` | `QuitOutcome`: `noted`, `ends`, `ask { request, sessions }` | the answer to `quit-requested` |

App event: `quit-requested` (`QuitRequested { request, sessions: BusySession { sessionId, title, busy: ("card" \| "turn" \| "background" \| "watcher" \| "schedule" \| "cli")[] }[] }`).

Existing commands stay: `list_profiles` (raw `Profile[]`) and `list_sessions` (sidebar rows from the store). Terminal output never uses JSON number arrays or `emit`; the timeline uses one channel per session.

## Native files

`monolith.exe` needs `conpty.dll`, `x64\OpenConsole.exe` and `arm64\OpenConsole.exe` next to it (the terminals' pseudo console, ADR 0002). `scripts\prepare-native.ps1` (the `beforeDevCommand` of `pnpm dev`) takes the ConPTY files only from the cache that `scripts\fetch-conpty.ps1` verifies on every run (pins in `scripts\lib\ConptyPins.psm1`: SHA-256 and Microsoft Authenticode; the cache also holds the pinned `win-arm64\conpty.dll`) and copies them next to the dev build, hashing every copy again. The installer build (`pnpm build` = `tauri build --config src-tauri/tauri.bundle.conf.json`) stages them with `-Release -Bundle` as `bundle.resources` for the target (`TAURI_ENV_TARGET_TRIPLE`): an arm64 bundle gets the arm64 `conpty.dll`, and its PE machine is checked; any mismatch fails. The per-user installer installs to `%LOCALAPPDATA%\Programs\Monolith` (`windows\installer-hooks.nsh`), never into the data root. Plain `cargo run -p monolith-desktop` needs one `prepare-native.ps1` run first; without the files the app runs with the inbox ConPTY and says so.

Debug builds accept `MONOLITH_DEV_CLAUDE_EXE` naming `fake-claude.exe` (fake-claude for UI work; the gate still applies, a runtime warning shows it; any other file is refused with `devCliOverrideRefused`). Dev runs set it through `scripts\clean-env.ps1 -- MONOLITH_DEV_CLAUDE_EXE=target\debug\fake-claude.exe pnpm dev`, which accepts only the workspace-built fake-claude. Sessions take their environment from the user's default block, not from the app's. Since W3-02b, `FAKE_CLAUDE_*` knobs pass `clean-env.ps1` only next to an accepted `MONOLITH_DEV_CLAUDE_EXE` (never from the user's environment), and the debug app with the fake-claude override adds its own `FAKE_CLAUDE_*` variables to a snapshot of that block (`devFakeKnobs`, names only); without knobs fake-claude runs with its defaults (signed in with claude.ai).

The main webview turns WebView2's browser accelerator keys off (Ctrl+F, Ctrl+P, Ctrl+R/F5, Ctrl+G, zoom, F12, ...), so they reach the page and the terminal; devtools exist in debug builds only.

## Startup order

The WebView2 environment (`webview_env.rs`); the single-instance lock `<MONOLITH_HOME>\instance.lock` (a second instance asks the first one to show its window and exits before it touches anything, or, when the first one is ending, waits for the end and is the instance then; finding 3) and the event it asks with (`instance.rs`, ADR 0027); folders and logging, the protected DACL, the stale-runtime sweep (`lib.rs`); then (`runtime.rs`) cards left open are expired, sessions stored as running are marked exited, the archive pass (TODO), the identity salt, the bridge. Sessions can start only after that.

## Deferred and stubbed

- The archive pass (brief §5.6, at startup, after each exit, every 15 minutes) is not implemented; startup logs it as a TODO.
- The integrations-off switch (§9.8) and the merged `allowedHttpHookUrls` check (B2 CLN-52) are not wired.
- Background sessions (S9): `breakaway_ok` is off and runtime folders are removed on exit even if a session moved to the background.
- The per-profile env allowlist editor is not done.
- Store gaps: the sign-in state, expiry, the pending identity fingerprint and the removed mark live in the settings table (`profile.state.<id>`), the salt in `identity.salt`; there are no store columns yet. A removed profile with sessions keeps its row (pin cleared). "Delete profile data" (§5.4) is not implemented.
- The single-instance lock covers one data root; two data roots (`MONOLITH_HOME`) are two instances by design.

## Verify in spike

The structured transport's list is `docs/design/chat-structured.md` §7.

- `auth status` field names for the organization and the e-mail, and the `loginExpiresAt` format (B2 CLI-33, ENV-68; S3). The pin uses `organizationId`/`orgId`/`organization.id` and `email`/`emailAddress`/`accountEmail`/`userEmail` (top level, `account`, `user`).
- `auth status` run with the session's full environment (bridge token included) behaves as without it (S2).
- `claude auth logout` exit codes and output with a profile environment; `claude auth login` without a method flag (B2 ENV-75: may start the gateway sign-in or point to `/login`), and whether it accepts `--settings` (S3).
- `Elicitation` held as a decision (S2/U2).
- `--disallowedTools` with many profiles: command-line length (B2 SET-25).
- The default login's `configDirectory` report when `CLAUDE_CONFIG_DIR` is unset (S3).
- Job-object breakaway for the CLI supervisor (S9).
- Which files the CLI writes into `--plugin-dir` besides `.claude-plugin\types\` and `tsconfig.json` (they would trip the runtime-file check).

## Tests

- Structured transport: `crates/monolith-adapter-claude` unit tests for `stream` (outgoing lines, tool kinds, cleaning, init, deltas and block indexes, tools, subagents and todos, truncation, results, control messages, unknown types, compaction, abandoned calls), `trust` (items, fingerprint semantics, unreadable files), `structured` (base64, content blocks and caps, decisions, flags) and the structured plugin; `crates/monolith-pty/tests/process.rs` (pipes round trip, explicit environment, terminate and drop end the job tree); `crates/runtime-tests/tests/structured_*.rs` with fake-claude in `-p` stream-json mode: start, init and a streamed reply to `turnCompleted`; tools, a subagent with nested calls, todos, a truncated result; permission allow once, always, deny, `optionId: null` and expiry (all denials, nothing approved by the app); AskUserQuestion answers; ExitPlanMode keep planning and approve with accept edits; interrupt (also with a card open); exit then transparent resume, a crash then resume; the idle ceiling; the trust gate (untrusted, changed, `apiKeyHelper`); an `apiKeySource` refusal before any message; argv, environment, files and events without tokens or forbidden flags, stdin written only by calls; elicitation through the hook; model and mode changes now and at the next start; the no-console sign-in (no method flag, no console, the console fallback, cancel).
- `crates/monolith-adapter-claude`: unit tests per module (locks incl. a detached CLI lock, identity pins, hashes and fingerprints, the hub's routing, bounded queues and token revocation, the bounded event bus, vendor ids and transcript paths incl. a junction, launch-option whitelists, cwd normalization, error codes, sign-in verdicts, auth report e-mail redaction, a command that outlives its wait keeps the CLI lock) plus the mapper, env, plugin and auth tests; `tests/user_default_env.rs`: a poisoned process environment never reaches a child built from the user's default block.
- `crates/monolith-pty`: `tests/session.rs` (real children in both consoles: the output passes unparsed and nothing is answered) and the replay query filter of the shell terminals (every query form dropped, rendering kept, long strings, every split at the replay boundary).
- `crates/runtime-tests` (the real bridge and fake-claude on pipes): `launch.rs` (refusals for a wrong sign-in method, a signed-out CLI, an unpinned profile and a CLI below the gate, nothing left behind; the conversation lock and the profile cap; resume targets, assigned or verified only; a poisoned parent environment; no answer without the token); `profiles.rs` (the login terminal in a pseudo console with its generated settings and "Check sign-in"; default-login detection, adoption and spawn without `CLAUDE_CONFIG_DIR`; a persisted `CLAUDE_CONFIG_DIR`; logout, refused without the profile's own folder, and removal; deny rules for other profiles and for the adopted default login; the missing identity salt; an `auth status` timeout keeping the CLI lock until the CLI exits); `secrets.rs`: no token-shaped value in argv, runtime files, events, fake-claude's record or trace-level logs.
- `apps/desktop/src-tauri`: the terminal channels (no replay for sign-ins), size checks, error mapping, the startup pass, the identity salt, the single-instance lock, profile operations, the identity fingerprint, a late check after removal, the default login forgotten never logged out, the CDP refusal, the quit event, send results, the bindings check.
