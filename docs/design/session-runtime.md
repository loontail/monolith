# Session runtime (Phase 2)

How Dardanus runs Claude Code sessions and signs profiles in, and the IPC surface the UI builds on. Code: `crates/dardanus-adapter-claude` (`adapter`, `session`, `hub`, `locks`, `console`, `identity`, `signin`) and `apps/desktop/src-tauri/src` (`runtime.rs`, `profiles.rs`, `terminals.rs`, `sessions.rs`). Rules: `docs/brief.md` §3-§6, §8.4, §9, Appendices A and B, corrected by `docs/research/verification-2026-11-22/amendments.md` (B2).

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
- **BridgeHub** (one per app): the loopback bridge plus a dispatcher that owns its `BridgeReceiver` and routes each message to the session its token names. Rejected requests (`Rejected { reason, session }`) and load drops (`Dropped { count }`) go to a fault channel (reason codes and counts only).
- **ClaudeSession** (one per running CLI): a task that turns bridge messages and pseudo-console events into core `Event`s, keeps the input gate and the open cards, and cleans up on exit.
- **Desktop**: the session registry, the terminal registry and the store.

## Start and resume

`ClaudeAdapter::launch` (behind `AgentAdapter::start` / `resume`):

1. The bridge must run; otherwise `bridgeUnavailable`.
2. The CLI is resolved to an absolute `claude.exe` (detection order of A.12, launcher rules) and its version is re-checked on every launch: below 2.1.330 is `belowGate`; none found is `noInstallation`.
3. The profile must carry an identity pin (`notSignedIn` otherwise). The cwd is the project folder, normalized (local drive path, uppercase drive letter, backslashes, no trailing separator).
4. Locks: the Dardanus session id and the vendor conversation id (`conversationOpen`), one slot of the per-profile cap, default 4 (`profileBusy`). The profile's CLI lock is held from here to the spawn, so no `auth status` or `auth logout` of the profile overlaps a launch (B2 CLN-19).
5. The bridge registers the session (fresh hook and OTLP tokens). The runtime folder `runtime\<session>\` is generated: plugin, mod, `--settings` (retention pin, provider guard, deny rules for every other `profiles\<id>\` folder and the session's own account files).
6. The Appendix B environment is built from the user's default block: profile folders, `TERM_PROGRAM=Dardanus`, the bridge port and token, `CLAUDE_CODE_PLUGIN_DIR_WATCH=0`, the profile's allowlist. No OTEL (see Deferred).
7. `claude auth status` runs with exactly that environment and cwd, never killed early (60 s, then `authStillRunning`). It must report `claude.ai`, the profile's folder (or the pinned folder for the default login), and match the pin (organization and e-mail hash when pinned): `identityMismatch`, `identityChanged` or `notSignedIn` otherwise. Nothing is spawned on a refusal.
8. The CLI starts in a pseudo console inside a kill-on-close job: `--disallowedTools <deny rules> --plugin-dir <...> --settings <...>` plus `--session-id <uuid>` (new) or `--resume <uuid>` (resume), and `--permission-mode`, `--model`, `--effort` only when given. The bundled ConPTY is used when `conpty.dll` and `OpenConsole.exe` sit next to `dardanus.exe` (OSC 7501 answered); otherwise the inbox ConPTY hosts it and a `Warning` `inboxConpty` says so.

Any failure after step 5 revokes the tokens and removes the runtime folder; the locks go with their guards.

The desktop's `session_start` first stores the `Session` row (status `starting`, one `VendorSessionRef` with the pre-assigned UUID) and deletes it again if the start is refused. `session_resume` resumes the session's latest vendor conversation.

## Events

Each running session publishes core `Event`s (`events()`: lossless; events before the first subscription are kept for it). The desktop appends each to the store's event log (assigning `seq`), updates the projections and forwards batches to the timeline channel.

| Source | Events |
|---|---|
| Hooks (HTTP) | the mapper's events: `userPrompt`, `agentText`, `toolCallStarted/Finished/Failed`, `subagentStarted/Stopped`, `backgroundTasksChanged`, `taskListChanged`, `compactionStarted/Finished`, `notification`, `turnCompleted`, `turnFailed`, `vendorSessionEnded`, `other(...)` |
| Relay | `SessionStart` → `vendorSessionStarted` (`main`, `source`, `vendorSessionId`, `transcriptPath`); statusline → `usageUpdated`, `rateLimitUpdated` |
| Decisions | `interactionOpened` (payload `request`: the full `InteractionRequest`), `interactionAnswered` (`requestId`, `optionId`, `handedBack`), `interactionClosed` (`requestId`, `reason`: `closed` = timed out or answered in the terminal, `expired`, `sessionEnded`) |
| Mod | `other("modBatch")` with `count` and event `names` only (Phase 3 maps the content) |
| Pseudo console | `other("terminalTitle")` (`title`), `other("bell")`, `other("terminalStatus")` (OSC 7501 `state`, `kind`) |
| Runtime | `processStarted` (`pid`, `exe`, `cliVersion`, `consoleHost`, `bundledConpty`, `vendorSessionId`, `resumed`, `cwd`), `statusChanged` (`status`: a `SessionStatus`), `warning` (`code`, `message`), `other("inputSent")`, `other("inputDelivered")`, `other("stopRequested")`, `processExited` (`exitCode`, `stopRequested`, `runtimeRemoved`, always last) |

Warning codes: `inboxConpty`, `bridgeSilent` (no SessionStart 10 s after spawn: the CLI probably shows a screen, show the terminal), `inputNotConfirmed` (no `UserPromptSubmit` 5 s after a send: it may wait for review in the terminal; nothing is re-sent), `inputNotSubmitted`, `stopPending`, `decisionInTerminal` (a request too broken to show in full was handed back at once).

Status (`SessionStatus`) follows the gate and the cards: `starting` until the main SessionStart, `blocked` while a card is open or OSC 7501 reports blocked or a dialog notification arrived, `working` during a turn or OSC 7501 `working`, `idle` otherwise, `exited` / `failed` at the end (exit code 0 or a requested stop is `exited`).

Projections written by the desktop: session status, session title (from the terminal title), the vendor-session list (a new main SessionStart id is appended, the transcript path filled in), interactions (`open` → `answered` / `handedBack` / `expired`), rate limits per profile, search text (prompts and closing assistant text).

## Decisions

`PermissionRequest` and `Elicitation` hooks are held by the bridge. The mapper builds the card (`InteractionRequest` with the options the CLI offered); the gate closes while it is open. `interaction_answer(requestId, answer)` maps the user's choice to the exact hook response (checked against the forbidden-field list; the bridge also checks that `hookSpecificOutput.hookEventName` is the held event and otherwise keeps the request open, `invalidAnswer`) and sends it; `optionId: null` ("Answer in terminal") sends an empty 2xx, and the TUI's own dialog takes over. After a hand-back or a timeout the gate stays closed until a fresh tool or turn event (B2 HOOK-02). Nothing from the bridge ever answers anything.

## Input

- **Input box** (`session_send_text`): the text is prepared (`gate::prepare_text`: controls and invisible characters removed, newlines as Ctrl+J), the gate decides, the text is written, the gate decides again, then Enter is a separate write. Results:
  - `sent`: written and submitted;
  - `queued`: the session is working. By default (`SessionOptions::queue_while_working`, on, brief §4.2) the text is written and the CLI queues it (`written: true`). With the option off nothing is written and the UI keeps the draft for the user to send after the turn (`written: false`). There is no automatic sending either way;
  - `held` with a `reason` (`notStarted`, `decisionOpen`, `answeredInTerminal`, `dialog`, `notification`, `terminalBlocked`, `usageLimit`, `vimMode`, `terminalInput`, `bridgeSilent`, `customKeybindings`, `notRunning`): nothing was written, show the terminal. `held` with `written: true` means the text sits in the TUI prompt without Enter (the second check failed): finish in the terminal.
- **Terminal pane** (`terminal_write`): the user's keystrokes go to the PTY as they are. Unless the bytes are only replies to terminal queries (DA1/DA2, cursor and status reports, mode reports, keyboard flags, focus reports, colour replies, DCS replies; `gate::is_terminal_reply`), the gate notes "the user typed in the terminal" and holds the input box until the next turn or tool event (B2 CLO-42).
- **Interrupt** (`session_interrupt`): one Esc, only while a turn runs and nothing is open, once per turn. No hook fires on Esc: the turn ends for the gate on OSC 7501 `idle`/`done` or the mod's `turn.complete`/`session.stop`. With the inbox ConPTY and no mod, an interrupted session stays `working` for the gate until the next prompt starts (typed in the terminal).
- **Stop** (`session_stop`, `force: false`): Esc first if a turn runs, then Ctrl+C twice (120 ms apart), sent once; then up to 8 s for the exit. `exited: false` means the CLI is still there (an exit dialog, background work, or a draft in the TUI prompt, which the first Ctrl+C only clears): show the terminal and offer "End process". **Force** (`force: true`, the second explicit click): closes the pseudo console and the job object.

## Exit

When the CLI exits: open cards close (`interactionClosed` `sessionEnded`), the bridge tokens are revoked and the route removed, the job object closes (no leftover descendant), the runtime folder is removed (retried briefly; the startup sweep catches leftovers), the locks are released, then `processExited`. On app exit every running session gets the graceful stop, at most 5 s overall, then the job objects end what is left.

## Profiles and sign-in

- **Add** (`profile_create`): an 8-character id, `profiles\<id>\{claude,tmp}` under the protected `profiles\` folder, `settings.json` with `cleanupPeriodDays: 3650`; state `needsSignIn`. Nothing is seeded.
- **Sign in** (`profile_login_start`): a login terminal runs the CLI's own sign-in with the profile's environment (no bridge, no plugin, no OTEL) in `profiles\<id>\login\`: plain `claude` the first time (the user completes theme, trust and login screens), `claude auth login` for a profile that was signed in before (B2 CLN-17). No method flag is passed. The terminal keeps no replay buffer and nothing is logged. When it exits, "Check sign-in" runs and its result arrives as `TerminalEvent::signIn`.
- **Check sign-in** (`profile_check_sign_in`): `auth status` with the profile's environment. `signedIn` needs `claude.ai` and the profile's folder; it records the identity pin (method, folder, organization id and a salted SHA-256 of the e-mail when reported; the raw e-mail is never stored) and `loginExpiresAt`. A login to another account than the pin gives `identityChanged`; the pin is replaced only with `acceptNewIdentity: true`. `sameAccountAs` lists profiles pinned to the same account (organization and e-mail hash both equal).
- **Default login** (`profile_adopt_default_detect`, then `profile_adopt_default` on the user's confirmation): detection runs `auth status` with `CLAUDE_CONFIG_DIR` unset (or set to a folder the user's environment persists, B2 ENV-90). The adopted profile (id `default`) spawns with `CLAUDE_CONFIG_DIR` removed; its temp folder is `profiles\default\tmp\`. Detection may make the CLI create the user's `.claude.json` (B2 ENV-73).
- **Rename / colour** (`profile_update`).
- **Logout** (`profile_logout`): `claude auth logout` with the profile's environment, then `auth status`. Refused for the default login (it is shared with the user's terminal and editor) and while the profile has sessions or a login terminal.
- **Remove** (`profile_remove`): logout, confirmed by `auth status`, then the profile's folder under `profiles\` is deleted (the only whole-folder delete, brief §3.2). A profile with stored sessions stays as a row marked `removed` (pin cleared; history readable, no new sessions); one without sessions is deleted. The default login is only forgotten: never logged out, `~\.claude` never touched.

## IPC surface

All commands are typed (tauri-specta, `src/lib/ipc/bindings.ts`). Errors are `CommandError { kind, code, message }`, `kind` one of `invalidValue`, `notFound`, `refused`, `unavailable`, `cli`, `storage`, `platform`. The adapter's codes: `bridgeUnavailable`, `noInstallation`, `belowGate`, `installRejected`, `versionUnreadable`, `notSignedIn`, `identityMismatch`, `identityChanged`, `authFailed`, `authStillRunning`, `conversationOpen`, `profileBusy`, `invalid`, `environment`, `runtimeFiles`, `profileFiles`, `spawnFailed`, `bridge`, `refused`, `io`; the desktop's: `databaseUnavailable`, `profileRemoved`, `signInRunning`, `sessionsRunning`, `alreadyAdopted`, `defaultLogin`, `stillSignedIn`, `notRunning`, `nothingToResume`, `notOpen`, `terminalClosed`, `terminalStarting`, plus session-level codes (`interruptSent`, `stopSent`, `noTurnRunning`, the hold reasons).

| Command | Parameters | Returns | Notes |
|---|---|---|---|
| `cli_status` | | `CliInfo { selected, version, gate, meetsGate, problem, candidates: InstallCandidate[], overrideActive }` | runs `--version` (cached by path, mtime, size) |
| `runtime_status` | | `RuntimeStatus { bridgePort, bridgeRejected, bundledConpty, relayPresent, runningSessions, warnings: RuntimeWarning[] }` | warning codes: `bridgeUnavailable`, `relayMissing`, `bundledConptyMissing`, `providerVariablesIgnored`, `parentSessionMarkers`, `devCliOverride`, `databaseUnavailable` |
| `profiles_list` | | `ProfileView[]` | `ProfileView { profile, isDefault, signIn, message, loginExpiresAt, checkedAt, sameAccountAs, removed, runningSessions, loginTerminal }`; `signIn`: `needsSignIn`, `signedIn`, `signedOut`, `mismatch`, `identityChanged` |
| `profile_create` | `label`, `color` (`#rgb`/`#rrggbb`) | `ProfileView` | |
| `profile_login_start` | `profileId`, `cols`, `rows`, `onOutput: Channel<ArrayBuffer>`, `onEvents: Channel<TerminalEvent>` | terminal id (string) | `TerminalEvent`: `title`, `bell`, `exited { exitCode }`, `signIn { profile: ProfileView }` |
| `profile_check_sign_in` | `profileId`, `acceptNewIdentity` | `ProfileView` | |
| `profile_adopt_default_detect` | | `DefaultLoginView { signIn, message, loginExpiresAt, configDirectory, alreadyAdopted }` | stores nothing |
| `profile_adopt_default` | `label`, `color` | `ProfileView` | the user's confirmation |
| `profile_update` | `profileId`, `label`, `color` | `ProfileView` | |
| `profile_logout` | `profileId` | `ProfileView` | warn first: the CLI also drops MCP logins and plugin secrets |
| `profile_remove` | `profileId` | | |
| `terminal_write` | `terminalId`, `data` (string: xterm.js `onData`) | | the user's typing only |
| `terminal_resize` | `terminalId`, `cols`, `rows` | | |
| `terminal_close` | `terminalId` | | login: ends the process; session: detaches the view |
| `terminal_attach` | `terminalId`, `onOutput: Channel<ArrayBuffer>`, `onEvents: Channel<TerminalEvent>` | `TerminalInfo { terminalId, kind, ended }` | after a UI reload: replays the session terminal's ring (≤ 2 MiB), then live |
| `terminals_list` | | `TerminalInfo[]` | `kind`: `session { sessionId }` or `login { profileId }` |
| `session_start` | `projectId`, `profileId`, `cols`, `rows`, `onOutput: Channel<ArrayBuffer>`, `onEvents: Channel<Event[]>` | `SessionStarted { sessionId, terminalId }` | events carry their store `seq` |
| `session_resume` | `sessionId`, `cols`, `rows`, `onOutput`, `onEvents` | `SessionStarted` | |
| `session_attach_events` | `sessionId`, `afterSeq`, `onEvents: Channel<Event[]>` | `bool` (running) | stored events after `afterSeq`, then live; dedupe by `seq` |
| `session_send_text` | `sessionId`, `text` | `SendResult { outcome: sent/queued/held, written, reason }` | |
| `session_interrupt` | `sessionId` | | |
| `session_stop` | `sessionId`, `force` | `StopResult { exited }` | |
| `interactions_open` | `sessionId?` | `InteractionRequest[]` | the Inbox when `null` |
| `interaction_answer` | `requestId`, `answer: InteractionAnswer` | | `optionId: null` = answer in the terminal |

Existing commands stay: `list_profiles` (raw `Profile[]`) and `list_sessions` (sidebar rows from the store). Terminal output never uses JSON number arrays or `emit`; the timeline uses one channel per session.

## Native helpers

`dardanus.exe` needs `conpty.dll`, `x64\OpenConsole.exe`, `arm64\OpenConsole.exe` and `dardanus-relay.exe` next to it. `scripts\prepare-native.ps1` (the `beforeDevCommand` of `pnpm dev`) takes the ConPTY files only from the cache that `scripts\fetch-conpty.ps1` verifies on every run (pinned SHA-256, Microsoft Authenticode), builds the relay and copies the files next to the dev build. The installer build (`pnpm build` = `tauri build --config src-tauri/tauri.bundle.conf.json`) stages them with `-Release -Bundle` as `bundle.externalBin` (the relay) and `bundle.resources` (ConPTY). Plain `cargo run -p dardanus-desktop` needs one `prepare-native.ps1` run first; without the files the app runs with the inbox ConPTY and says so. The relay path given to the plugin generator is the absolute path of the relay next to `dardanus.exe`. Debug builds accept `DARDANUS_DEV_CLAUDE_EXE` (fake-claude for UI work; the gate still applies, a runtime warning shows it). Sessions take their environment from the user's default block, not from the app's, so fake-claude's knobs (`FAKE_CLAUDE_*`) do not reach it this way; it runs with its defaults (signed in with claude.ai). Checked on 2026-11-22 with the debug app, CDP and fake-claude: profile create and sign-in check, project add, session start with the bundled ConPTY, a card answered, terminal bytes as `ArrayBuffer`, ring replay on re-attach, ordered `seq`, stop, resume, force stop, graceful shutdown with no process left and an empty `runtime\`.

## Startup order

Folders and logging, the protected DACL, the stale-runtime sweep (`lib.rs`); then (`runtime.rs`) cards left open are expired, sessions stored as running are marked exited, the archive pass (TODO), the identity salt, the bridge. Sessions can start only after that.

## Deferred and stubbed

- `list_sessions` (adapter) returns nothing: listing needs the transcript reader (Phase 3c). `fork_into` returns `Unsupported` until spike S4.
- The archive pass (brief §5.6, at startup, after each exit, every 15 minutes) is not implemented; startup logs it as a TODO.
- OTEL is off for every session: it needs the per-profile managed-policy check first (brief A.6). The bridge accepts OTLP; nothing is kept.
- Managed policy detection and degrade (A.10), the integrations-off switch (§9.8), and the merged `allowedHttpHookUrls` check (B2 CLN-52) are not wired: every session gets the full bridge.
- Background sessions (S9): `breakaway_ok` is off and runtime folders are removed on exit even if a session moved to the background.
- The custom-keybindings check (B2 TERM-69), vim mode from settings, paste input (`UserInput::Paste`) over IPC, the per-profile env allowlist editor, login-expiry warnings (the UI has `loginExpiresAt`), and the sidebar's running-subagent count are not done.
- Store gaps: the sign-in state, expiry and the removed mark live in the settings table (`profile.state.<id>`), the salt in `identity.salt`; there are no store columns yet. A removed profile with sessions keeps its row (pin cleared). "Delete profile data" (§5.4) is not implemented. Ended session terminals stay in the registry (ring included) until closed or resumed.
- Packaging: Tauri's default per-user NSIS folder is `%LOCALAPPDATA%\Dardanus`, the same as the release data root; set a separate install folder before shipping.

## Verify in spike

- `auth status` field names for the organization and the e-mail, and the `loginExpiresAt` format (B2 CLI-33, ENV-68; S3). The pin uses `organizationId`/`orgId`/`organization.id` and `email`/`emailAddress`/`accountEmail`/`userEmail` (top level, `account`, `user`).
- `auth status` run with the session's full environment (bridge token included) behaves as without it (S2).
- `claude auth logout` exit codes and output with a profile environment; `claude auth login` without a method flag (B2 ENV-75: may start the gateway sign-in or point to `/login`) (S3).
- Stop: how many Ctrl+C presses a working or idle session needs, whether 120 ms between presses is read as two presses, Esc first while working, and exit dialogs (B2 BG-09, CLI-77, CLN-92) (S1/U2).
- Interrupt: one Esc ends a turn; no hook confirms it (OSC 7501 or the next prompt does) (S1/U2).
- The terminal-reply classifier against what the real TUI queries (OSC 10/11, kitty keyboard flags, DSR, DA1) and what xterm.js answers (S1).
- TUI behaviour while a `PermissionRequest` is held and after an empty 2xx hand-back (S2/U2); `Elicitation` held as a decision.
- SessionStart through the exec-form relay arrives only after trust, login and onboarding screens (B2 HOOK-07) (S1/S2).
- `--session-id` with `--plugin-dir` and `--settings`, and `--resume <id>` restoring the permission mode (A.9).
- The statusline command with the shipped relay path (spaces need the 8.3 form; Git Bash and PowerShell) versus a copy under `<DARDANUS_HOME>\bin` (brief §7, A.5) (S2).
- `--disallowedTools` with many profiles: command-line length (B2 SET-25).
- OSC 7501 states and kinds the real CLI sends (B2 TERM-38).
- The default login's `configDirectory` report when `CLAUDE_CONFIG_DIR` is unset (S3).
- Graceful stop on app exit while a CLI dialog is open; job-object breakaway for the CLI supervisor (S9).

## Tests

- `crates/dardanus-adapter-claude`: unit tests per module (locks, identity pins and hashes, the hub's routing and token revocation, the terminal-reply classifier and hold codes, the event bus, cwd normalization, error codes, sign-in verdicts, auth report e-mail redaction) plus the existing mapper, gate, env, plugin and auth tests.
- `crates/runtime-tests` (the real bridge, the relay and fake-claude in a pseudo console): hooks over the bridge and relay (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, MessageDisplay, Stop) and exit cleanup; a card allowed, denied and handed back (the user answers in the terminal); interrupt; the default and the queue-while-working policy; resume; the conversation lock and the profile cap; refusals for a wrong sign-in method, a signed-out CLI, an unpinned profile and a CLI below the gate (nothing left behind); a poisoned parent environment; the trust screen never answered; the bundled ConPTY with OSC 7501 (when the verified cache exists); `fork_into` and `list_sessions`; the login terminal and "Check sign-in"; default-login detection, adoption and spawn without `CLAUDE_CONFIG_DIR`; a persisted `CLAUDE_CONFIG_DIR`; logout and removal; deny rules for other profiles. No runtime file holds a token-shaped value; the bridge refuses a request without a token.
- `apps/desktop/src-tauri`: the terminal ring and channel replay (none for login terminals), error mapping, the startup pass, send results, the bindings check.
