# dardanus-adapter-claude

Dardanus's Claude Code adapter: the static parts (pure or narrowly scoped modules) and the session runtime that hosts the CLI in a pseudo console (`ClaudeAdapter`, `ClaudeSession`). It never reads credential or account files and never talks to the network (brief §3, hard constraints 2 and 12). Only `session` writes to a PTY, and only bytes caused by a user action (hard constraint 4); nothing that arrives on the bridge writes, approves or changes settings (hard constraint 11). The flows are described in `docs/design/session-runtime.md`.

The rules come from `docs/brief.md` §4-§5, §8.4, §9.3-§9.5 and Appendices A and B. Where `docs/research/verification-2026-11-22*` (B2) corrects the brief, the code follows B2. The code was ported from `scripts/lib/DardanusDev.psm1`, `spikes/bridge-probe` and `spikes/pty-probe`.

## Module map

| Module | What it does | Main entry points |
|---|---|---|
| `detect` | Lists install candidates in A.12 order: `claude.exe` on PATH, npm shim to package exe, `%USERPROFILE%\.local\bin`, WinGet, legacy local. It refuses launchers (`.cmd`/`.ps1`, links, WindowsApps aliases, files under 20 MB, scoop/bun shims, non-PE files). It runs `<exe> --version` with an explicit clean environment, parses `x.y.z (Claude Code)`, caches the result by (path, mtime, size) and applies the 2.1.330 gate. | `GATE`, `Version`, `parse_version_output`, `candidates`, `check_launchable`, `Detector::{detect, check_install, version}`, `detect_async` |
| `env` | Builds the Appendix B child environment from the user's default block (`CreateEnvironmentBlock`, `bInherit = FALSE`). It strips the B.2 families, keeps `CLAUDE_CODE_SKIP_PROMPT_HISTORY`, adds the profile folders, `TERM_PROGRAM=Dardanus`, the bridge and OTEL variables, Dardanus additions and the B.3 user allowlist, and never sets the B.4 names. `ChildEnv` prints names only. | `user_default_environment`, `build`, `ChildEnvSpec`, `ProfileEnv`, `ChildEnv::{pairs, names, provider_notice, notices, assert_clean}`, `otel_vars` |
| `profiles` | Creates `profiles\<id>\{claude,tmp}` under a protected `profiles\` folder. It writes `settings.json` with `cleanupPeriodDays: 3650` only when the file is absent. The login flow is the plain CLI in `profiles\<id>\login\` with the profile environment; Dardanus offers no method picker. Also holds the credential skip list. | `create_profile`, `write_settings_if_absent`, `login_flow`, `is_protected_entry`, `is_protected_path`, `is_cli_state_entry` |
| `auth` | Runs `claude auth status --json` with the session's environment and cwd. It waits up to 60 s, never kills the process, and holds one call per profile at a time. Parsing is tolerant. The identity check requires `authMethod` = `claude.ai` and the expected config directory (case-insensitive, normalized). | `auth_status`, `parse_auth_status`, `check_identity`, `IdentityMismatch`, `ProfileLocks`, `paths_equivalent` |
| `plugin` | Writes `runtime\<session>\`. The plugin gets its manifest, `hooks/hooks.json` (HTTP hooks with `$DARDANUS_BRIDGE_TOKEN`, an exec-form `SessionStart` relay with the bridge port as `--port <port>`, `"modules"`) and `hooks/register.js`, both copied byte for byte from `plugins/claude-bridge`. The `--settings` file carries the statusline (`dardanus-relay statusline --port <port>`; the relay refuses a `DARDANUS_BRIDGE_PORT` that disagrees, since repository settings can set it), the retention pin, `disableAllHooks: false`, `terminal_bell`, `enabledPlugins`, the provider guard, OTEL with content flags `"0"`, and the §9.4 deny rules in `//c/...` form. No generated file contains a token. | `generate_session`, `SessionPlan`, `GeneratedSession::{args, env, disallowed_tools_args, changed_files}`, `hooks_json`, `statusline_command`, `settings_json`, `deny_rules`, `permission_path`, `check_settings`, `lint_mod` |
| `mapper` | Maps hook payloads to `Event`s and decision hooks to interaction cards. `PermissionRequest` becomes a permission card, an AskUserQuestion form or an ExitPlanMode plan card. `Elicitation` becomes a form or a URL card. Answers become the exact `hookSpecificOutput` bodies; a hand-back produces no body. The module also maps the statusline to `Usage` and `RateLimit`. | `map_hook`, `map_decision`, `answer_body`, `decision_response`, `check_response_body`, `map_statusline`, `NotificationClass`, `StopError` |
| `gate` | The input gate state machine. It holds the box before `SessionStart`, while a decision is open, after an undecided close, on dialog notifications, OSC 7501 `blocked`, usage limits and vim non-INSERT. It queues while the session works. Text the user did not type goes as a bracketed paste and cannot start with `!` or `/`. Enter is a separate write. | `InputGate::{observe, decide, can_interrupt}`, `Observation`, `GateDecision`, `prepare_text`, `prompt_matches` |
| `platform` | Windows helpers: the protected DACL (current user and SYSTEM, full control, inheritance off) with read-back, the environment block, argument quoting and 8.3 short paths. | `protect_directory`, `read_dacl`, `is_protected_directory`, `environment_block`, `quote_arg`, `short_path` |
| `runner` | The injectable command runner. `SystemRunner` uses `std::process` with `env_clear`, a null stdin, no console window, a deadline and the app-wide spawn lock. `ScriptedRunner` stubs the CLI in tests. | `CommandRunner`, `RunRequest`, `SystemRunner`, `ScriptedRunner` |

## Runtime

| Module | What it does | Main entry points |
|---|---|---|
| `adapter` | `ClaudeAdapter` (and `SharedAdapter`, the `AgentAdapter` implementation): configuration (`AdapterConfig`: paths, relay path, ConPTY preference, base environment, executable override, profile cap, identity salt, session options), CLI resolution with the gate on every launch, `cli_status`, and `launch` (start and resume): bridge registration, runtime folder, Appendix B environment, `auth status` with that exact environment, identity and pin checks, locks, spawn. Errors carry stable codes. | `ClaudeAdapter::{new, with_runner, launch, resolve_cli, cli_status, spawn_terminal}`, `AdapterError::code`, `error_code`, `new_session_id`, `normalize_cwd` |
| `session` | `ClaudeSession` (`SessionHandle`): one task per session maps bridge messages and pseudo-console events to `Event`s, keeps the input gate and the open cards, and cleans up on exit (cards closed, tokens revoked, runtime folder removed, locks released, job closed). Input-box text goes through the gate; `answer` sends the mapper's exact body or a hand-back; `interrupt` is one Esc; `stop` sends Esc (if working) and Ctrl+C twice once, then waits; `terminate` closes the console and the job. | `ClaudeSession`, `SessionOptions`, `SessionHandle` methods |
| `hub` | The app-wide bridge plus the dispatcher that routes its messages by session; rejected requests go to a fault channel. | `BridgeHub::{start, subscribe, unsubscribe, answer, take_faults}`, `bridge_config` |
| `locks` | One process per conversation, the per-profile cap (default 4), and one short CLI command per profile at a time (never overlapping a launch). | `SessionLocks`, `LaunchGuard`, `CliLocks` |
| `console` | Pseudo-console spawns: the bundled ConPTY when its files are there (OSC 7501 answered), otherwise the inbox ConPTY with a fallback reason. | `ConptyPreference`, `spawn`, `bundled_files_present` |
| `identity` | Identity pins: `authMethod`, config folder, organization id, and a salted SHA-256 of the account e-mail (the raw e-mail is never stored). | `ObservedIdentity`, `check_pin`, `same_account`, `email_hash`, `new_salt` |
| `signin` | Add profile, the login terminal's command (`claude`, or `claude auth login` for a re-login), "Check sign-in", default-login detection and adoption, logout, removal of Dardanus-owned folders. | `ClaudeAdapter::{new_profile, login_command, check_sign_in, detect_default_login, default_profile, logout, remove_profile_files}`, `SignInVerdict` |

## Tests

- Unit tests sit in each module. Among them:
  - the Appendix B.7 poisoned-environment test (`env`);
  - the DACL read-back (`platform`, Windows);
  - the check that no token appears in any generated file (`plugin`).
- Integration tests:
  - `tests/mapping.rs`: hook, statusline and auth fixtures through the mappers and the gate;
  - `tests/interactions.rs`: cards and the exact response bodies.
- Fixtures in `tests/fixtures/2.1.330/` are synthetic. They are built from the payload shapes the 2.1.330 docs show, with `<user>` placeholders. They are not captures. Real scrubbed captures go to `fixtures/claude/<version>/` once S2 runs.
- End-to-end tests of the runtime live in `crates/runtime-tests` (the real bridge, the relay and fake-claude in a pseudo console).
- No test starts `claude`. Detection and auth use `ScriptedRunner` here and fake-claude in `runtime-tests`.
- The mod template has its own Node test: `node --test plugins/claude-bridge/register.test.mjs`.

```powershell
cargo test -p dardanus-adapter-claude
```
