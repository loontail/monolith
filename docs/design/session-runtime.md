# Session runtime (Phase 2)

How Dardanus runs Claude Code sessions and signs profiles in, and the IPC surface the UI builds on. Code: `crates/dardanus-adapter-claude` (`adapter`, `structured`, `stream`, `trust`, `session`, `hub`, `locks`, `console`, `identity`, `signin`, `vendor`), `crates/dardanus-pty` (`process`) and `apps/desktop/src-tauri/src` (`runtime.rs`, `profiles.rs`, `ops.rs`, `terminals.rs`, `sessions.rs`, `trust.rs`, `quit.rs`, `instance.rs`).

**Chats run on the structured transport** (ADR 0008): `claude -p` stream-json on pipes, no terminal ([Structured transport](#structured-transport-chats) below; the contract is `docs/design/chat-structured.md`). The pseudo-console transport described in the other sections stays in the tree: the sign-in console uses it, and `ClaudeAdapter::launch` remains for a later opt-in; the desktop no longer starts PTY sessions. Rules: `docs/brief.md` §3-§6, §8.4, §9, Appendices A and B, corrected by `docs/research/verification-2026-11-22/amendments.md` (B2). The fixes of the runtime review (2026-11-22) are folded in below; "finding N" refers to that review.

## Parts

```
UI (webview) --commands--> sessions.rs / profiles.rs / terminals.rs --> ClaudeAdapter
   ^  ^                                                                   |  launch, sign-in
   |  '-- Channel<ArrayBuffer>  terminal bytes  <-- Terminal (ring) <--+   v
   '----- Channel<Event[]>      timeline        <-- pump (store) <--- ClaudeSession task
                                                                        ^          ^
                                                     BridgeHub (one bridge)    PtySession
                                                     hooks, relay, mod       (ConPTY + job)
                                                           ^                       |
                                                           '---- claude.exe -------'
```

- **ClaudeAdapter** (one per app): configuration, CLI resolution with the version gate, launches, sign-in operations, the lock tables.
- **BridgeHub** (one per app): the loopback bridge plus a dispatcher that owns its `BridgeReceiver` and routes each message to the session its token names. Each route is a `SessionQueue` that keeps the bridge's order, holds at most 4096 observation messages (more are dropped and counted) and never drops decisions or their closes. Rejected requests (`Rejected { reason, session }`) and load drops (`Dropped { count }`) go to a fault channel (reason codes and counts only).
- **ClaudeSession** (one per running CLI): a task that turns bridge messages and pseudo-console events into core `Event`s, keeps the input gate and the open cards, and cleans up on exit. Its handlers run under `catch_unwind`: a panic puts the session into a fault state (decisions handed to the terminal, input-box text held with `internalError`, one `internalError` warning); an exit guard does the cleanup if the task ends early. The launch locks are released last, after the last handle to the pseudo console is gone (the job closed) and the runtime folder and bridge route are cleaned up.
- **Desktop**: the session registry, the terminal registry, the per-profile operation state (`ops.rs`) and the store. One Dardanus runs per data root (`instance.rs`).

## Structured transport (chats)

```
UI (webview) --commands--> sessions.rs / trust.rs --> ChatSession (one per open chat)
   ^                                                     |  launch (ClaudeAdapter::prepare) on start
   '----- Channel<Event[]>  timeline <-- pump (store) <--+  and on the first send after an exit
                                                         v
                         stdout NDJSON reader <-- claude.exe -p stream-json (PipeChild + job)
                         stdin: user messages,         ^
                         control requests/responses    '-- Elicitation hook --> BridgeHub
```

- **Launch** (`ChatShared::spawn`): the trust gate (`trust::inspect` against the fingerprint the user trusted; `trustRequired`, `projectApiKeyHelper`), then the shared launch steps of `ClaudeAdapter::prepare` (bridge, gate, locks, CLI lock, runtime folder with the structured plugin, environment with `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1`, `auth status` with that exact environment, identity and pin), then `dardanus_pty::process::PipeChild` with `structured::STREAM_FLAGS`, the session flags, `--permission-mode` (always) and `--model`/`--effort`, then the `initialize` control request. Every refusal of the PTY launch applies, plus the trust codes. A refused launch leaves nothing behind (the `Prepared` undo).
- **Process task** (one per process): reads stdout lines (16 MiB cap), maps them with `stream::StreamMapper`, handles control requests (`can_use_tool` becomes a card; other subtypes get an error response), control responses (initialize, interrupt, model, mode) and cancels, the bridge's `Elicitation` decisions, card expiry and the idle ceiling. Handlers run panic-contained; a panic denies the open cards and refuses later sends (`internalError`).
- **Exit cleanup** (as for the PTY path): open cards close (`sessionEnded`), running tool calls fail (`processExited`), the bridge tokens are revoked and the route removed, the job ends what is left, the runtime folder goes, the locks are released last, then `processExited`. An exit guard does the same if the task ends early. The chat (its event bus) stays open; the next send resumes.
- **Writes** to stdin: user messages (`session_send`), answers (`interaction_answer`), the interrupt, model and mode changes, the launch's `initialize`, and two refusals that need no click (a denied expired card, an error reply to an unserved control request). Stop closes stdin; the idle ceiling closes stdin; `terminate` (app exit without the user's confirmation, "End process") writes nothing.
- **Desktop:** `sessions.rs` keeps one `LiveSession` (a `ChatSession` and its pump) per open chat for the whole app run; a chat stored by an earlier run is opened again on the first send (its first launch resumes). `has_exited` means "no process runs". Before a send the profile, project and trusted fingerprint are refreshed from the store. Chat options (model, mode, effort) live in `chat.options.<sessionId>`, trust records in `project.trust.<projectId>` (settings table).

## Start and resume

`ClaudeAdapter::launch` (behind `AgentAdapter::start` / `resume`):

1. The bridge must run; otherwise `bridgeUnavailable`.
2. The launch values are checked: `--permission-mode` only `default`, `acceptEdits` or `plan` (never `bypassPermissions`: the brief §3.7 conditions are not implemented), a model name of 1-100 characters from `A-Z a-z 0-9 . _ : / @ [ ] -` starting with a letter or digit, an effort level of 1-16 lowercase letters (`invalid` otherwise; finding 16).
3. The CLI is resolved to an absolute `claude.exe` (detection order of A.12, launcher rules) and its version is re-checked on every launch: below 2.1.330 is `belowGate`; none found is `noInstallation`.
4. The profile must carry an identity pin (`notSignedIn` otherwise). The cwd is the project folder, normalized (local drive path, uppercase drive letter, backslashes, no trailing separator).
5. The conversation: a new session uses its pre-assigned UUID. A resume target must be a conversation Dardanus assigned with `--session-id` (the session's first vendor conversation) or one whose transcript exists in the profile's own `projects\` folder, or the absolute path of an existing transcript there or in `archive\<profile>\` (no UNC, `\\?\`, `\\.\`, `..` or foreign path): `refused` / `invalid` otherwise (finding 1).
6. Locks: the Dardanus session id and the checked conversation UUID (`conversationOpen`), one slot of the per-profile cap, default 4 (`profileBusy`). The profile's CLI lock is held from here to the spawn, so no `auth status` or `auth logout` of the profile overlaps a launch (B2 CLN-19). A CLI command of the profile that outlived its wait still holds that lock: the launch is refused at once with `authStillRunning` (finding 8).
7. The bridge registers the session (fresh hook and OTLP tokens). The runtime folder `runtime\<session>\` is generated: plugin, mod, `--settings` (retention pin, provider guard, deny rules). Deny rules cover every other `profiles\<id>\` and `attachments\<id>\`, the session's own account files, `archive\`, `runtime\`, `db\`, `browser\`, `bin\` and, once the default login is adopted (`profiles\default\` exists), its folder (`~\.claude`, a persisted `CLAUDE_CONFIG_DIR`) and `~\.claude.json` for every other profile's session (finding 5); non-local folders are skipped. The statusline command is the relay from `<DARDANUS_HOME>\bin\` with forward slashes; a path with whitespace or shell metacharacters uses its 8.3 form, and without a safe one the statusline is left out (`statuslineOff` warning) instead of refusing the session (finding 6).
8. The Appendix B environment is built from the user's default block: profile folders, `TERM_PROGRAM=Dardanus`, the bridge port and token, `CLAUDE_CODE_PLUGIN_DIR_WATCH=0`, the profile's allowlist. No OTEL (see Deferred).
9. `claude auth status` runs with exactly that environment and cwd, never killed (`AdapterConfig::auth_timeout`, 60 s, then `authStillRunning`; the CLI lock stays with the running command until it exits). It must report `claude.ai`, the profile's folder (or the pinned folder for the default login), and match the pin (organization and e-mail hash when pinned): `identityMismatch`, `identityChanged` or `notSignedIn` otherwise. Without the identity salt every identity operation is refused (`identityUnavailable`). Nothing is spawned on a refusal.
10. The CLI starts in a pseudo console inside a kill-on-close job: `--disallowedTools <deny rules> --plugin-dir <...> --settings <...>` plus `--session-id <uuid>` (new) or `--resume <uuid | path>` (resume), and `--permission-mode`, `--model`, `--effort` only when given. The bundled ConPTY is used when `conpty.dll` and `OpenConsole.exe` sit next to `dardanus.exe` (OSC 7501 answered); otherwise the inbox ConPTY hosts it and a `Warning` `inboxConpty` says so.

Any failure after step 7 revokes the tokens and removes the runtime folder; the locks go with their guards.

The desktop's `session_start` first stores the `Session` row (status `starting`, one `VendorSessionRef` with the pre-assigned UUID) and deletes it again if the start is refused. `session_resume` resumes `ClaudeAdapter::resume_target`: the newest stored conversation that passes the step 5 rule. Both hold a `Launch` operation of the profile while they run (see Profiles).

## Events

Each running session publishes core `Event`s (`events()`). Lifecycle, status, interaction, conversation, prompt, turn-end and warning events always reach every subscriber; other observations are bounded per subscriber (20 000 unread ones; more are dropped and reported once as `eventsDropped` with a count). Events before the first subscription are kept for it (same bounds). The desktop appends each to the store's event log (assigning `seq`), updates the projections and forwards batches to the timeline channel.

| Source | Events |
|---|---|
| Hooks (HTTP) | the mapper's events: `userPrompt`, `agentText`, `toolCallStarted/Finished/Failed`, `subagentStarted/Stopped`, `backgroundTasksChanged`, `taskListChanged`, `compactionStarted/Finished`, `notification`, `turnCompleted`, `turnFailed`, `vendorSessionEnded`, `other(...)` |
| Relay | `SessionStart` → `vendorSessionStarted` (`main`, `source`, `vendorSessionId`, `transcriptPath`, `assigned`); statusline → `usageUpdated`, `rateLimitUpdated` |
| Decisions | `interactionOpened` (payload `request`: the full `InteractionRequest`), `interactionAnswered` (`requestId`, `optionId`, `handedBack`), `interactionClosed` (`requestId`, `reason`: `closed` = timed out or answered in the terminal, `expired`, `sessionEnded`, `runtimeFilesChanged`, `internalError`) |
| Mod | `other("modBatch")` with `count` and event `names` only (Phase 3 maps the content) |
| Pseudo console | `other("terminalTitle")` (`title`), `other("bell")`, `other("terminalStatus")` (OSC 7501 `state`, `kind`) |
| Runtime | `processStarted` (`pid`, `exe`, `cliVersion`, `consoleHost`, `bundledConpty`, `vendorSessionId`, `resumed`, `cwd`), `statusChanged` (`status`: a `SessionStatus`), `warning` (`code`, `message`, more fields per code), `other("inputSent")`, `other("inputDelivered")`, `other("stopRequested")`, `processExited` (`exitCode`, `stopRequested`, `runtimeRemoved`, `internalError` when the exit guard ran; always last) |

A main `SessionStart` can be forged by whatever holds the session's bridge token (ADR 0003 T1), so its values are checked before they reach the event (finding 1): `vendorSessionId` must be a UUID (stored lowercase), `transcriptPath` a plain local drive path `<config>\projects\<folder>\<id>.jsonl` of the profile's own folder. A value that fails is removed and a `vendorSessionRejected` warning says so; `assigned` is true for the conversation the launch passed. The desktop stores only checked ids and paths.

Warning codes: `inboxConpty`, `bridgeSilent` (no SessionStart 10 s after spawn: the CLI probably shows a screen, show the terminal), `inputNotConfirmed` (no `UserPromptSubmit` 5 s after a send: it may wait for review in the terminal; nothing is re-sent), `inputNotSubmitted`, `stopPending`, `decisionInTerminal` (a request too broken to show in full, or one that arrived after the session stopped taking decisions, was handed back at once), `vendorSessionRejected`, `statuslineOff`, `bridgeDropped` (`count`: bridge observations the hub dropped under load; at most one warning per 5 s), `eventsDropped` (`count`), `runtimeFilesChanged` (`files`: Dardanus's generated files changed while the session ran; offer Stop), `internalError` (a handler panicked; offer Stop).

Status (`SessionStatus`) follows the gate and the cards: `starting` until the main SessionStart, `blocked` while a card is open or OSC 7501 reports blocked or a dialog notification arrived, `working` during a turn or OSC 7501 `working`, `idle` otherwise, `exited` / `failed` at the end (exit code 0 or a requested stop is `exited`).

Projections written by the desktop: session status, session title (from the terminal title), the vendor-session list (a new checked main SessionStart id is appended, a checked transcript path filled in), interactions (`open` → `answered` / `handedBack` / `expired`), rate limits per profile, search text (prompts and closing assistant text).

## Decisions

`PermissionRequest` and `Elicitation` hooks are held by the bridge. The mapper builds the card (`InteractionRequest` with the options the CLI offered); the gate closes while it is open. `interaction_answer(requestId, answer)` maps the user's choice to the exact hook response (checked against the forbidden-field list; the bridge also checks that `hookSpecificOutput.hookEventName` is the held event and otherwise keeps the request open, `invalidAnswer`) and sends it; `optionId: null` ("Answer in terminal") sends an empty 2xx, and the TUI's own dialog takes over. Nothing from the bridge ever answers anything.

After a hand-back or a timeout the gate stays closed until evidence that the main session is past the dialog (finding 2): a main-agent `UserPromptSubmit`, `Stop` or `StopFailure`, or OSC 7501 from the pseudo console leaving `blocked` (or reporting idle/done at the end of a running turn). Tool events of any agent are no evidence (subagents and parallel tools run while a dialog is open), and subagent events, `elicitation_complete`/`elicitation_response`, `quota_auto_resume_fired`, the statusline (`vim.mode`) and the mod's `turn.complete` release no hold: bridge data can close the gate but never reopen it. The same holds for dialog notifications, typing in the terminal, usage limits and vim NORMAL mode (`gate::hook_observation` is the one mapping from hooks to gate observations).

The session keeps the fingerprint of its generated runtime folder and re-checks it on bridge traffic (at most every 2 s, and before every decision and answer; ADR 0003 T2, finding 11). On a change it hands open cards back to the terminal, hands later decisions back at once, refuses answers (`runtimeFilesChanged`) and warns `runtimeFilesChanged` with the file names; the UI offers Stop. Nothing is written to the PTY.

## Input

- **Input box** (`session_send_text`, at most 256 KiB): the text is prepared (`gate::prepare_text`: controls and invisible characters removed, newlines as Ctrl+J), the gate decides, the text is written, the gate decides again, then Enter is a separate write. One send at a time per session (they never interleave). Results:
  - `sent`: written and submitted;
  - `queued`: the session is working. By default (`SessionOptions::queue_while_working`, on, brief §4.2) the text is written and the CLI queues it (`written: true`). With the option off nothing is written and the UI keeps the draft for the user to send after the turn (`written: false`). There is no automatic sending either way;
  - `held` with a `reason` (`notStarted`, `decisionOpen`, `answeredInTerminal`, `dialog`, `notification`, `terminalBlocked`, `usageLimit`, `vimMode`, `terminalInput`, `bridgeSilent`, `customKeybindings`, `notRunning`, `internalError`): nothing was written, show the terminal. `held` with `written: true` means the text sits in the TUI prompt without Enter (the second check failed): finish in the terminal.
  - `warnings`: the text writer's notes, `shellMode` (starts with `!`: the CLI runs it as a shell command without asking), `slashCommand`, `trailingBackslash` (Enter adds a newline instead of submitting), `invisibleRemoved`, `controlsRemoved`, `tabsExpanded`.
- **Terminal pane** (`terminal_write`, at most 64 KiB per call): the user's keystrokes go to the PTY as they are. Unless the bytes are only replies to terminal queries (DA1/DA2, cursor and status reports, mode reports, keyboard flags, focus reports, colour replies, DCS replies; `gate::is_terminal_reply`), the gate notes "the user typed in the terminal" and holds the input box until the next main-session turn event (B2 CLO-42). A cursor position report (`CSI 1;5R` is also Ctrl+F3) counts as a reply only while the CLI has that many `CSI 6 n` queries outstanding (the output sink counts them; finding 4). `terminal_resize` takes 2-1000 columns and 2-500 rows; starts clamp to that.
- **Replay**: a re-attached session terminal replays its ring (≤ 2 MiB) without the terminal queries it holds (`dardanus_pty::replay::QueryFilter`: DA1/DA2/DA3, DSR/CPR, DECRQM, kitty flags, XTVERSION, window reports, OSC queries with a `?` parameter, DECRQSS/XTGETTCAP, in 7-bit and C1 forms); rendering sequences pass, and a query cut by the replay's end is dropped when its end arrives live. Live output is never filtered (the emulator answers live queries, ADR 0003 T7). The UI must also ignore its emulator's `onData` while it writes a replay (second layer).
- **Interrupt** (`session_interrupt`): one Esc, only while a turn runs and nothing is open, once per turn. No hook fires on Esc: the turn ends for the gate on OSC 7501 `idle`/`done` or the mod's `turn.complete`/`session.stop` (which end the turn for Interrupt but release no hold). With the inbox ConPTY and no mod, an interrupted session stays `working` for the gate until the next prompt starts (typed in the terminal).
- **Stop** (`session_stop`, `force: false`): Esc first if a turn runs, then Ctrl+C twice (120 ms apart), sent once; then up to 8 s for the exit. `exited: false` means the CLI is still there (an exit dialog, background work, or a draft in the TUI prompt, which the first Ctrl+C only clears): show the terminal and offer "End process". **Force** (`force: true`, the second explicit click): closes the pseudo console and the job object.

## Exit

When the CLI exits: open cards close (`interactionClosed` `sessionEnded`), the bridge tokens are revoked and the route removed, the job object closes (no leftover descendant), the runtime folder is removed (retried briefly; the startup sweep catches leftovers), then the locks are released (after the last PTY handle is gone), then `processExited`.

Quitting (brief §6.6, finding 13): closing the main window or quitting while a session runs (starting, working, blocked or idle) is prevented, and one app event `quit-requested` (`QuitRequested { sessions: RunningSession[] }`, a typed tauri-specta event in `events.quitRequested`) goes to the UI. `app_quit(stopSessions)` answers it: `true` sends each session the CLI's exit keys (the user's choice in the dialog), waits up to 10 s, ends what is left with the job objects and exits; `false` cancels. Without an answer the window stays open. Any other exit (an error, the system shutting down) writes nothing to the sessions: the pseudo consoles and job objects end them. No tray yet.

## Profiles and sign-in

- **Operations** (`ops.rs`, finding 14): launches, checks, the sign-in terminal (from its start until its sign-in check is applied), logout and removal of one profile take an operation guard. Removal and logout overlap nothing; launches never overlap a sign-in; checks overlap launches and the sign-in terminal. Refusals: `profileOperationRunning`, `signInRunning`, `sessionsStarting`. A check re-reads the profile when it applies its result and refuses a removed or deleted one (`profileRemoved`, `notFound`), so a late check never stores a removed profile again.
- **Add** (`profile_create`): an 8-character id, `profiles\<id>\{claude,tmp}` under the protected `profiles\` folder, `settings.json` with `cleanupPeriodDays: 3650`; state `needsSignIn`. Nothing is seeded.
- **Sign in** (`profile_login_start`): a login terminal runs the CLI's own sign-in with the profile's environment (no bridge, no plugin, no OTEL) in `profiles\<id>\login\`: plain `claude` the first time (the user completes theme, trust and login screens), `claude auth login` for a profile that was signed in before (B2 CLN-17). No method flag is passed. Plain `claude` ends at the TUI prompt, so it gets a generated `--settings` file in `runtime\login-<id>\` (no hooks, plugin, statusline or bridge; the provider guard, the retention pin, the deny rules for other profiles and accounts) and the deny rules on `--disallowedTools`; the folder is removed when the terminal ends (finding 20). `claude auth login` runs no agent and gets none [verify in S3 whether it accepts `--settings`]. The terminal keeps no replay buffer, nothing is logged, and its output is not parsed (`PtyConfig::parse_output = false`: no title, bell or status extraction; the bytes go to the view). When it exits, "Check sign-in" runs and its result arrives as `TerminalEvent::signIn`.
- **Sign in without a console** (`profile_login_start` with `mode: "browser"`, ADR 0008, `chat-structured.md` §6): `ClaudeAdapter::login_process` runs `claude auth login` (no method flag) on pipes in a kill-on-close job, in `profiles\<id>\login\` with the profile's environment, no console and no input; the CLI opens the browser. Its output is drained and dropped; only the exit code counts (`started`, `exited`, then the sign-in check's `signIn`). `terminal_close` cancels it. A CLI that needs a console fails; the dialog then offers the console mode above.
- **Check sign-in** (`profile_check_sign_in`): `auth status` with the profile's environment. `signedIn` needs `claude.ai` and the profile's folder; it records the identity pin (method, folder, organization id and a salted SHA-256 of the e-mail when reported; the raw e-mail is never stored) and `loginExpiresAt`. A login to another account than the pin gives `identityChanged` with `pendingIdentity`, a fingerprint of the account seen (`identity::pin_fingerprint`: method, organization id, e-mail hash; never the e-mail). The pin is replaced only when the call passes that fingerprint as `acceptFingerprint` and the fresh check sees the same account; otherwise `identityFingerprintMismatch` and the view carries the new fingerprint (finding 9). `sameAccountAs` lists profiles pinned to the same account (organization and e-mail hash both equal).
- **Identity salt** (finding 7): created once, only when the store has none. A read error, an unreadable stored value, a CSPRNG failure or a failed save leave the store as it is and refuse identity operations (`identityUnavailable`, runtime warning `identityUnavailable`); there is no unsalted fallback.
- **Default login** (`profile_adopt_default_detect`, then `profile_adopt_default` on the user's confirmation): detection runs `auth status` with `CLAUDE_CONFIG_DIR` unset (or set to a folder the user's environment persists, B2 ENV-90). The adopted profile (id `default`) spawns with `CLAUDE_CONFIG_DIR` removed; its temp folder is `profiles\default\tmp\`. Detection may make the CLI create the user's `.claude.json` (B2 ENV-73). `ProfileView.reloginReplacesSystemLogin` is true for it: a re-login replaces the login the user's terminal and editor use, so the UI asks first (finding 15).
- **Rename / colour** (`profile_update`).
- **Logout** (`profile_logout`): `claude auth logout` with the profile's environment, then `auth status`. Refused for the default login (`defaultLogin`: it is shared with the user's terminal and editor) and while the profile has sessions or a login terminal. The adapter itself refuses (`logoutRefused`) unless the environment carries the profile's own Dardanus-created `CLAUDE_CONFIG_DIR`, so it can never sign out the machine-wide login (finding 15).
- **Remove** (`profile_remove`): logout, confirmed by `auth status`, then the profile's folder under `profiles\` is deleted (the only whole-folder delete, brief §3.2). A profile with stored sessions stays as a row marked `removed` (pin cleared; history readable, no new sessions); one without sessions is deleted. The default login is only forgotten: never logged out, `~\.claude` never touched.
- **CDP** (debug builds, `DARDANUS_DEV_CDP=1`, finding 19): while the privileged webview accepts CDP, sessions and sign-in terminals are refused (`devCdpActive`) unless the fake-claude override is active.

## IPC surface

All commands are typed (tauri-specta, `src/lib/ipc/bindings.ts`). Errors are `CommandError { kind, code, message }`, `kind` one of `invalidValue`, `notFound`, `refused`, `unavailable`, `cli`, `storage`, `platform`. The adapter's codes: `bridgeUnavailable`, `noInstallation`, `belowGate`, `installRejected`, `versionUnreadable`, `notSignedIn`, `identityMismatch`, `identityChanged`, `identityUnavailable`, `authFailed`, `authStillRunning`, `conversationOpen`, `profileBusy`, `logoutRefused`, `invalid`, `environment`, `runtimeFiles`, `profileFiles`, `spawnFailed`, `bridge`, `refused`, `io`; the desktop's: `databaseUnavailable`, `profileRemoved`, `signInRunning`, `sessionsRunning`, `sessionsStarting`, `profileOperationRunning`, `alreadyAdopted`, `defaultLogin`, `stillSignedIn`, `identityFingerprintMismatch`, `devCdpActive`, `notRunning`, `nothingToResume`, `notOpen`, `terminalClosed`, `terminalStarting`, `noConsole`, `terminalSession` (a stored PTY session cannot continue as a chat), `trustRequired`, `trustChanged`, `projectApiKeyHelper`, plus session-level codes (`interruptSent`, `interruptFailed`, `stopSent`, `noTurnRunning`, `invalidAnswer`, `runtimeFilesChanged`, `internalError`, `apiKeySource`, `processExited`, the hold reasons).

| Command | Parameters | Returns | Notes |
|---|---|---|---|
| `cli_status` | | `CliInfo { selected, version, gate, meetsGate, problem, candidates: InstallCandidate[], overrideActive }` | runs `--version` (cached by path, mtime, size) |
| `runtime_status` | | `RuntimeStatus { bridgePort, bridgeRejected, bundledConpty, relayPresent, runningSessions, warnings: RuntimeWarning[] }` | warning codes: `bridgeUnavailable`, `relayMissing`, `relayNotInstalled`, `bundledConptyMissing`, `providerVariablesIgnored`, `parentSessionMarkers`, `devCliOverride`, `devCliOverrideRefused`, `databaseUnavailable`, `identityUnavailable` |
| `profiles_list` | | `ProfileView[]` | `ProfileView { profile, isDefault, signIn, message, loginExpiresAt, checkedAt, sameAccountAs, removed, runningSessions, loginTerminal, pendingIdentity, reloginReplacesSystemLogin }`; `signIn`: `needsSignIn`, `signedIn`, `signedOut`, `mismatch`, `identityChanged` |
| `profile_create` | `label`, `color` (`#rgb`/`#rrggbb`) | `ProfileView` | |
| `profile_login_start` | `profileId`, `mode: "browser" \| "console"`, `cols`, `rows`, `onOutput: Channel<ArrayBuffer>`, `onEvents: Channel<TerminalEvent>` | terminal id (string) | `browser`: `claude auth login` without a console (output dropped); `console`: the embedded login terminal. `TerminalEvent`: `started { mode }`, `exited { exitCode }`, `signIn { profile: ProfileView }` (`title` and `bell` are not sent: the output is not parsed) |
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
| `terminals_list` | | `TerminalInfo[]` | `kind`: `login { profileId, mode }` (`session` is kept in the type, never sent) |
| `session_start` | `projectId`, `profileId`, `options: ChatOptions { model, permissionMode, effort }`, `onEvents: Channel<Event[]>` | `SessionStarted { sessionId }` | a chat; refused with `trustRequired` before anything is stored; stored events carry their `seq`, transient ones `seq` 0 |
| `session_send` | `sessionId`, `message: SendMessage { text (≤ 256 KiB), attachments: [{ name, mediaType, dataBase64 }] }` | `SendResult { outcome: sent/queued/held, written, reason, warnings }` | resumes the conversation first when no process runs |
| `session_attach_events` | `sessionId`, `afterSeq`, `onEvents: Channel<Event[]>` | `bool` (a process runs) | stored events after `afterSeq`, then live; dedupe by `seq` |
| `session_interrupt` | `sessionId` | | the control-protocol interrupt, while a turn runs |
| `session_stop` | `sessionId`, `force` | `StopResult { exited }` | the chat stays open |
| `session_set_model` | `sessionId`, `model: string \| null` | `ApplyResult { applied: "now" \| "nextStart" }` | |
| `session_set_permission_mode` | `sessionId`, `mode` (`default`, `acceptEdits`, `plan`) | `ApplyResult` | |
| `chat_rename` | `sessionId`, `title` (1-200) | | |
| `project_trust_status` | `projectId` | `TrustStatus { trusted, fingerprint, items, blocking, acceptedAt, folder }` | |
| `project_trust_accept` | `projectId`, `fingerprint` | `TrustStatus` | `trustChanged`, `projectApiKeyHelper` |
| `interactions_open` | `sessionId?` | `InteractionRequest[]` | the Inbox when `null` |
| `interaction_answer` | `requestId`, `answer: InteractionAnswer` | | `optionId: null` = deny with `message` |
| `app_quit` | `stopSessions` | | the answer to `quit-requested` |

App event: `quit-requested` (`QuitRequested { sessions: RunningSession { sessionId, title, status }[] }`).

Existing commands stay: `list_profiles` (raw `Profile[]`) and `list_sessions` (sidebar rows from the store). Terminal output never uses JSON number arrays or `emit`; the timeline uses one channel per session.

## Native helpers

`dardanus.exe` needs `conpty.dll`, `x64\OpenConsole.exe`, `arm64\OpenConsole.exe` and `dardanus-relay.exe` next to it. `scripts\prepare-native.ps1` (the `beforeDevCommand` of `pnpm dev`) takes the ConPTY files only from the cache that `scripts\fetch-conpty.ps1` verifies on every run (pins in `scripts\lib\ConptyPins.psm1`: SHA-256 and Microsoft Authenticode; the cache also holds the pinned `win-arm64\conpty.dll`), builds the relay and copies the files next to the dev build, hashing every copy again. The installer build (`pnpm build` = `tauri build --config src-tauri/tauri.bundle.conf.json`) stages them with `-Release -Bundle` as `bundle.externalBin` (the relay) and `bundle.resources` (ConPTY) for the target (`TAURI_ENV_TARGET_TRIPLE`): an arm64 bundle gets the arm64 `conpty.dll` and a relay built with `--target aarch64-pc-windows-msvc`, and the PE machine of both is checked; any mismatch fails. The per-user installer installs to `%LOCALAPPDATA%\Programs\Dardanus` (`windows\installer-hooks.nsh`), never into the data root. Plain `cargo run -p dardanus-desktop` needs one `prepare-native.ps1` run first; without the files the app runs with the inbox ConPTY and says so.

At startup the shipped relay is copied to `<DARDANUS_HOME>\bin\dardanus-relay.exe` (brief §7): a copy is kept only when its SHA-256 equals the shipped file's, otherwise replaced through a checked temporary file; sessions use that path (`relayNotInstalled` and the shipped path when the copy fails). `bin\` gets the protected DACL.

Debug builds accept `DARDANUS_DEV_CLAUDE_EXE` naming `fake-claude.exe` (fake-claude for UI work; the gate still applies, a runtime warning shows it; any other file is refused with `devCliOverrideRefused`). Dev runs set it through `scripts\clean-env.ps1 -- DARDANUS_DEV_CLAUDE_EXE=target\debug\fake-claude.exe pnpm dev`, which accepts only the workspace-built fake-claude. Sessions take their environment from the user's default block, not from the app's, so fake-claude's knobs (`FAKE_CLAUDE_*`) do not reach it this way; it runs with its defaults (signed in with claude.ai). Checked on 2026-11-22 with the debug app, CDP and fake-claude: profile create and sign-in check, project add, session start with the bundled ConPTY, a card answered, terminal bytes as `ArrayBuffer`, ring replay on re-attach, ordered `seq`, stop, resume, force stop, graceful shutdown with no process left and an empty `runtime\`.

The main webview turns WebView2's browser accelerator keys off (Ctrl+F, Ctrl+P, Ctrl+R/F5, Ctrl+G, zoom, F12, ...), so they reach the page and the terminal; devtools exist in debug builds only.

## Startup order

The WebView2 environment (`webview_env.rs`); the single-instance lock `<DARDANUS_HOME>\instance.lock` (a second instance focuses the first one's window and exits before it touches anything; finding 3); folders and logging, the protected DACL, the stale-runtime sweep (`lib.rs`); then (`runtime.rs`) the relay copy, cards left open are expired, sessions stored as running are marked exited, the archive pass (TODO), the identity salt, the bridge. Sessions can start only after that.

## Deferred and stubbed

- `list_sessions` (adapter) returns nothing: listing needs the transcript reader (Phase 3c). `fork_into` returns `Unsupported` until spike S4.
- The archive pass (brief §5.6, at startup, after each exit, every 15 minutes) is not implemented; startup logs it as a TODO.
- OTEL is off for every session: it needs the per-profile managed-policy check first (brief A.6). The bridge accepts OTLP; nothing is kept.
- Managed policy detection and degrade (A.10), the integrations-off switch (§9.8), and the merged `allowedHttpHookUrls` check (B2 CLN-52) are not wired: every session gets the full bridge.
- Background sessions (S9): `breakaway_ok` is off and runtime folders are removed on exit even if a session moved to the background. No tray (brief §6.6 "minimize to the tray while working").
- The custom-keybindings check (B2 TERM-69), vim mode from settings, paste input (`UserInput::Paste`) over IPC, the per-profile env allowlist editor, login-expiry warnings (the UI has `loginExpiresAt`), and the sidebar's running-subagent count are not done.
- Store gaps: the sign-in state, expiry, the pending identity fingerprint and the removed mark live in the settings table (`profile.state.<id>`), the salt in `identity.salt`; there are no store columns yet. A removed profile with sessions keeps its row (pin cleared). "Delete profile data" (§5.4) is not implemented. Ended session terminals stay in the registry (ring included) until closed or resumed.
- The single-instance lock covers one data root; two data roots (`DARDANUS_HOME`) are two instances by design.

## Verify in spike

The structured transport's list is `docs/design/chat-structured.md` §7.

- `auth status` field names for the organization and the e-mail, and the `loginExpiresAt` format (B2 CLI-33, ENV-68; S3). The pin uses `organizationId`/`orgId`/`organization.id` and `email`/`emailAddress`/`accountEmail`/`userEmail` (top level, `account`, `user`).
- `auth status` run with the session's full environment (bridge token included) behaves as without it (S2).
- `claude auth logout` exit codes and output with a profile environment; `claude auth login` without a method flag (B2 ENV-75: may start the gateway sign-in or point to `/login`), and whether it accepts `--settings` (S3).
- Stop: how many Ctrl+C presses a working or idle session needs, whether 120 ms between presses is read as two presses, Esc first while working, and exit dialogs (B2 BG-09, CLI-77, CLN-92) (S1/U2).
- Interrupt: one Esc ends a turn; no hook confirms it (OSC 7501 or the next prompt does) (S1/U2).
- The terminal-reply classifier and the replay filter against what the real TUI queries (OSC 10/11, kitty keyboard flags, DSR, DA1) and what xterm.js answers (S1).
- TUI behaviour while a `PermissionRequest` is held and after an empty 2xx hand-back (S2/U2): whether OSC 7501 reports blocked for the TUI's dialog (the gate's release depends on it, or on the next main Stop); `Elicitation` held as a decision.
- SessionStart through the exec-form relay arrives only after trust, login and onboarding screens (B2 HOOK-07) (S1/S2).
- `--session-id` with `--plugin-dir` and `--settings`, and `--resume <id>` restoring the permission mode (A.9).
- The statusline command with the relay in `<DARDANUS_HOME>\bin` (Git Bash and PowerShell; 8.3 form for a path with spaces) (S2).
- `--disallowedTools` with many profiles: command-line length (B2 SET-25).
- OSC 7501 states and kinds the real CLI sends (B2 TERM-38).
- The default login's `configDirectory` report when `CLAUDE_CONFIG_DIR` is unset (S3).
- Graceful stop on a confirmed quit while a CLI dialog is open; job-object breakaway for the CLI supervisor (S9).
- Which files the CLI writes into `--plugin-dir` besides `.claude-plugin\types\` and `tsconfig.json` (they would trip the runtime-file check).

## Tests

- Structured transport: `crates/dardanus-adapter-claude` unit tests for `stream` (outgoing lines, tool kinds, cleaning, init, deltas and block indexes, tools, subagents and todos, truncation, results, control messages, unknown types, compaction, abandoned calls), `trust` (items, fingerprint semantics, unreadable files), `structured` (base64, content blocks and caps, decisions, flags) and the structured plugin; `crates/dardanus-pty/tests/process.rs` (pipes round trip, explicit environment, terminate and drop end the job tree); `crates/runtime-tests/tests/structured.rs` with fake-claude in `-p` stream-json mode: start, init and a streamed reply to `turnCompleted`; tools, a subagent with nested calls, todos, a truncated result; permission allow once, always, deny, `optionId: null` and expiry (all denials, nothing approved by the app); AskUserQuestion answers; ExitPlanMode keep planning and approve with accept edits; interrupt (also with a card open); exit then transparent resume, a crash then resume; the idle ceiling; the trust gate (untrusted, changed, `apiKeyHelper`); an `apiKeySource` refusal before any message; argv, environment, files and events without tokens or forbidden flags, stdin written only by calls; elicitation through the hook; model and mode changes now and at the next start; the no-console sign-in (no method flag, no console, the console fallback, cancel).

- `crates/dardanus-adapter-claude`: unit tests per module (locks incl. a detached CLI lock, identity pins, hashes and fingerprints, the hub's routing, bounded queues and token revocation, the terminal-reply classifier incl. CPR budgets and hold codes, the gate incl. subagent and bridge data after a hand-back, the bounded event bus, session-level SessionStart checks, runtime-file changes and panic containment, vendor ids and transcript paths incl. a junction, launch-option whitelists, cwd normalization, error codes, sign-in verdicts, auth report e-mail redaction, a command that outlives its wait keeps the CLI lock) plus the mapper, gate, env, plugin and auth tests; `tests/user_default_env.rs`: a poisoned process environment never reaches a child built from the user's default block.
- `crates/dardanus-pty`: the replay query filter (every query form dropped, rendering kept, long strings, every split at the replay boundary).
- `crates/runtime-tests` (the real bridge, the relay and fake-claude in a pseudo console): hooks over the bridge and relay (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, MessageDisplay, Stop) and exit cleanup; a card allowed, denied and handed back (the user answers in the terminal); interrupt; the default and the queue-while-working policy; resume, resume targets (assigned or verified only; UNC, device, foreign and missing paths refused) and `/clear`; the conversation lock and the profile cap; refusals for a wrong sign-in method, a signed-out CLI, an unpinned profile and a CLI below the gate (nothing left behind); a poisoned parent environment; the trust screen never answered; the bundled ConPTY with OSC 7501 (when the verified cache exists); `fork_into` and `list_sessions`; the login terminal (generated settings, unparsed output) and "Check sign-in"; default-login detection, adoption and spawn without `CLAUDE_CONFIG_DIR`; a persisted `CLAUDE_CONFIG_DIR`; logout (refused without the profile's own folder) and removal; deny rules for other profiles and for the adopted default login; the missing identity salt; an `auth status` timeout keeping the CLI lock until the CLI exits; `tests/secrets.rs`: no token-shaped value in argv, runtime files, events, fake-claude's record or trace-level logs.
- `apps/desktop/src-tauri`: the terminal ring and channel replay with queries removed (none for login terminals), size checks, error mapping, the startup pass, the identity salt, the relay install, the single-instance lock, profile operations, the identity fingerprint, a late check after removal, the default login forgotten never logged out, the CDP refusal, the quit event, send results, the bindings check.
