## CLI reference, auth commands, session identity, versions

This area covers 112 verified claims. They concern the flags Monolith passes, the `claude auth` commands and their JSON, session identity across resume, `/branch`, `/cd` and backgrounding, `claude agents --json`, install detection and the version gates. 62 claims are confirmed, among them every must-cover flag, the `auth status` fields `authMethod`/`configDirectory`/`loginExpiresAt`, the `agents --json` schema and every rationale for the 2.1.327 hard gate. 43 claims need brief edits (28 new facts, 15 partial) and 7 wait for the CLI or a spike. The largest changes are these. `--bare` and `--safe-mode` turn off the whole hook bridge, not only the mod. Backgrounding forks the session and carries Monolith's runtime paths into long-lived background sessions. Keyless Console sign-ins and a `CLAUDE_CONFIG_DIR` set in settings weaken profile isolation. Managed version ranges, the stable update channel and `disableAgentView` need entries in the degrade matrix.

### Deltas

**§3.2 Credentials**

- **[high] §3.2** (CLI-102) - `claude setup-token` runs the same browser flow as `/login`. It then prints a one-year OAuth token in the terminal and saves it nowhere. Since 2.1.326 it can also take a sign-in code pasted into the terminal. The brief already forbids reading that output, but its rule against recording, parsing, logging or persisting covers only "the login terminal" (§5.2). The command can run in any Monolith terminal, such as the §8.1 extra tabs. Change: apply the login-terminal rules to every terminal. Never scan PTY input or output for tokens, because that is parsing a credential. Keep scrollback in memory only, and never put it in the search index, session restore, crash dumps or logs. Any opt-in recording or persisted scrollback must warn that it can capture `setup-token` output and pasted codes. Never offer to save or set `CLAUDE_CODE_OAUTH_TOKEN` from it. Evidence: `pages/authentication.md:317,323`, `pages/cli-reference.md:48`, `external/github-CHANGELOG.md:670`, `brief-2026-11-22.md:87,89,331`.
- **[low] §3.2** (CLI-111) - Since 2.1.330 the sign-in link printed by `/login`, `auth login` and `setup-token` is much shorter, and `CLAUDE_CODE_FULL_SIGN_IN_LINK=1` prints the full URL. Monolith's URL confirmation will usually show the short link. Appendix B strips the variable, but user settings can still set it. Evidence: `external/changelog-2.1.300-2.1.330.md:90`, `pages/env-vars.md:318`.

**§3.4, §3.7, §A.4, Appendix B: `--bare`, `--safe-mode`, bypass warning**

- **[high] §3.7; §A.4; §A.1** (CLI-03) - Under `--bare`, with any auth type, the following do not run: hooks passed with `--settings`, and the `hooks/hooks.json` or `hooks` manifest key of a `--plugin-dir`/`--plugin-url` plugin. Non-managed plugins load no hooks module, so mods are off; built-in mods are the exception. Auto-discovery of hooks, plugins, MCP servers, skills and CLAUDE.md is skipped. Since v2.1.286, only command-line MCP servers connect, there are no system reminders and no background tasks. Change: in §A.4 "Absent under `--bare`", add that the hook bridge is off too, so PermissionRequest cards, Stop/StopFailure, MessageDisplay and the SessionStart relay are unavailable. In §3.7, ban `--bare` for every Monolith-hosted session, or treat such a session as terminal-only. Today the ban covers only subscription profiles, for the OAuth reason. The docs do not say whether statusLine, OTEL, OSC 7501 or `agents --json` still work under `--bare`, so mark that [verify]. Evidence: `pages/headless.md:59,61,65,67,69`, `pages/plugins__mods__create.md:72`, `pages/plugins__mods__troubleshoot.md:66`, `pages/plugins__mods__overview.md:238`, `pages/cli-reference.md:74`, `external/github-CHANGELOG.md:3747`, `brief-2026-11-22.md:96,598`.
- **[high] Appendix B; §3.7** (CLI-04) - `CLAUDE_CODE_SIMPLE=1` is "Equivalent to passing `--bare`", so OAuth and keychain credentials are not read. `CLAUDE_CODE_SAFE_MODE=1` is the env form of `--safe-mode` (2.1.169), and directly spawned children inherit it. The `CLAUDE_` strip in item 2 already removes both, so the gap is only in naming and tests. Change: in item 2, name both as mode switches. In item 3, the per-profile allowlist rejects both. In item 7, the poisoned-env test sets both and asserts that neither reaches the child. Evidence: `pages/env-vars.md:392,400`, `pages/cli-reference.md:74,129`, `external/github-CHANGELOG.md:7370`.
- **[high] §3.4; §3.7; §A.1; Appendix B.5; §10.2 S9** (CLI-25) - **Current behaviour:**
  - The first interactive start with bypassPermissions enabled shows a warning. Accepting it writes `skipDangerousModePermissionPrompt: true` to user settings, and declining exits the CLI.
  - Interactive sessions also honour the key from local or managed settings, or from a `--settings` file. An untrusted repository cannot skip the dialog, and omitting `user` from `--setting-sources` can bring it back. `-p` shows no dialog.
  - Background sessions count the acceptance only from user or managed settings. With no acceptance, `claude --bg --permission-mode bypassPermissions` is refused.
  - If the acceptance is only in a local or `--settings` file, bypass is ignored. The session either starts in Manual mode with a notice that stays, or loses bypass from Shift+Tab. `claude agents` asks again. The desktop Code tab ignores the key.

  **Change:** §3.4 needs no edit. Monolith never writes the key into its generated `--settings` file or any other file, because that would answer the warning for the user. §3.7 adds that the warning appears once per profile and never in `-p`, so Monolith's own opt-in is the only per-session confirmation. A decline is a normal exit, with no retry. Any `--setting-sources` must include `user`. S9 checks that the key lands in `<CLAUDE_CONFIG_DIR>\settings.json` (inferred, not stated), the `--bg` refusal and the "Bypass permissions was requested at launch and ignored" notice. Monolith then tells the user to accept the warning in an interactive terminal of that profile. Evidence: `pages/permission-modes.md:704,706,707,709,711,713,715,718,719,746,753`, `pages/settings-reference.md:1267,1269`, `pages/agent-view.md:720`, `external/changelog-2.1.260-2.1.299.md:453`, `pages/desktop.md:2114`, `brief-2026-11-22.md:93`.
- **[medium] §A.4** (CLI-05) - `--safe-mode` turns off CLAUDE.md, skills, plugins, hooks, MCP servers, commands, agents and the status line. Auth, model, built-in tools and permissions work normally, and managed policy still applies. Change: under `--safe-mode`, all Monolith hooks, the plugin and the statusline are off, not only the mod. The session is terminal-only (OSC 7501, `agents --json`, OTEL). Evidence: `pages/cli-reference.md:129`.

**§5.1-§5.4 Profiles, auth status, identity pin**

- **[high] §5.1; §5.3; §5.4** (CLI-40) - **Current behaviour:** a keyless Console sign-in is stored as an Anthropic profile (`user_oauth`) in `%APPDATA%\Anthropic`, outside `CLAUDE_CONFIG_DIR`.
  - Appendix B strips `ANTHROPIC_PROFILE`/`ANTHROPIC_CONFIG_DIR` and keeps APPDATA. So every Monolith profile, the user's terminal `claude` and the `ant` CLI share that store.
  - Deleting a profile directory leaves the sign-in in place.
  - It ranks below a working claude.ai login. A profile whose claude.ai login is gone or has expired can therefore bill that Console organization.

  **Change:**
  - §5.1: limit "its own login" to claude.ai logins and API keys.
  - §5.3: the warning adds the machine-wide fallback. Any `authMethod` other than `claude.ai`, or a profile or organization mismatch, refuses the launch.
  - §5.4: remove such a credential only with `claude auth logout` in that profile's env. Never delete its `configs/` files (§3.2), even though the vendor docs list that route.

  Spike: does a logout from another profile's env remove the shared profile, and would a per-profile `ANTHROPIC_CONFIG_DIR` isolate it? Evidence: `pages/authentication.md:56,123,139,140,141,151,260,292,300,313`, `pages/cli-reference.md:27`, `pages/server-managed-settings.md:256`.
- **[high] §5.3; §5.1; §A.10** (CLI-43) - **Current behaviour:** `CLAUDE_CONFIG_DIR` can be set in the shell, in user settings `env` or in managed settings `env`. Project and local `env` ignore it since 2.1.251.
  - A settings `env` value beats the shell, and managed settings beat user settings. So a managed `env.CLAUDE_CONFIG_DIR` overrides Monolith's spawn env. From endpoint-managed settings it applies to every profile on the machine.
  - Server-managed values are withheld until the fetch confirms them and then apply "for the rest of the session", which can be after the pre-launch check.
  - A user `env.CLAUDE_CONFIG_DIR`, including one in the default profile's `~/.claude/settings.json`, also redirects the profile.

  **Change:**
  - §5.3: keep the `configDirectory` check for both kinds of profile. Canonicalize both paths first (case, separators, trailing slash, 8.3 names). On a mismatch, refuse with "configuration directory redirected by settings or policy".
  - §A.10: add `CLAUDE_CONFIG_DIR` to the managed `env` bullet, with the badge "Limited by organization policy: CLAUDE_CONFIG_DIR". Never work around it.
  - §5.1: note the default-profile redirect.
  - §10.2: add a spike on whether `configDirectory` reflects a value set in settings, including after the server fetch, and whether a change mid-session moves the directory.

  Evidence: `pages/env-vars.md:107,451`, `pages/settings-reference.md:2460,2468,2477`, `external/github-CHANGELOG.md:5673`, `pages/server-managed-settings.md:255,258,260`.
- **[high] §5.2; §5.3** (CLI-36) - Since v2.1.330, `claude auth login` can sign in to an organization managed in the Enterprise Admin Console, once an Owner has enabled it. Claude Code then applies the organization's settings and sends requests through its cloud provider or gateway, and the terminal shows `Signed in to the organization`. This is a separate account type from a Teams/Enterprise claude.ai login, and the managed key `enforceAnthropicSignIn` (v2.1.329+) treats the two differently. The `authMethod` it reports is undocumented. Change: add this sign-in type to §5.2/§5.3 and mark its `authMethod` [verify]. If it is not `claude.ai`, the §5.3 refusal explains that the organization routes Claude Code through its provider or gateway, instead of reporting a generic mismatch. Open decision: does Monolith support such profiles at all? That affects hard constraint 7 and the usage UI. Optionally note `enforceAnthropicSignIn` in §A.10. Evidence: `external/changelog-2.1.300-2.1.330.md:3`, `pages/changelog.md:15`, `pages/authentication.md:27,31,280`, `pages/cli-reference.md:27`, `pages/settings-reference.md:5292`, `pages/errors.md:111`.
- **[high] §5.2 steps 4-5; §A.12** (CLI-33) - **Current behaviour:** `claude auth status` prints JSON by default (`--text` for readable output) and exits 0 if signed in, 1 if not.
  - `loginExpiresAt` (2.1.318+) is the latest expected end of the stored claude.ai login, or `null`. The login can end up to about 3 days earlier. The docs state that bound for the same value in `credential_expires_at`.
  - The CLI's own startup warning starts on the earlier date. A `-p` text run warns on stderr once the later date is under 10 days away. Using Claude Code does not extend the login.
  - An ended login reports `Login reached its time limit` (2.1.318+), and `/status` shows `Expired — log in again`.

  **Change:**
  - Step 4: drop the [verify].
  - Step 5: show the expiry as a range or as `by <date>`, not as an exact date. Warn 10 days before `loginExpiresAt` and show "renew now" about 3 days before it. Treat `null` as "no expiry known", not as an error.
  - Map the expired messages to an expired state. Re-login stays a user action.
  - Check the JSON value's format (ISO 8601 is assumed) on the installed CLI.

  Evidence: `pages/cli-reference.md:27`, `pages/authentication.md:242,245,247,251,253,262`, `pages/agent-sdk__typescript.md:1961`, `external/github-CHANGELOG.md:1692,1693`, `pages/errors.md:1514`.
- **[medium] §5.3** (CLI-103) - Short commands such as `auth status` take part in token refresh. Earlier bugs are all fixed below the gate: sign-outs mid-refresh (2.1.301), an exit before the refresh was saved (2.1.317), and a Console-profile lock that hung the next session for about a minute (2.1.325). Change: let `auth status` exit on its own, never kill it early, and run at most one per profile at a time. Evidence: `external/changelog-2.1.300-2.1.330.md:1005,1785,2554`.
- **[medium] §5.4** (CLI-38) - `claude auth logout` also removes saved MCP server logins and plugin secrets, retries revoking (2.1.326) and resets first-launch setup. Change: warn about both before logout. Evidence: `external/changelog-2.1.300-2.1.330.md:841,1160`, `pages/authentication.md:35`.
- **[medium] §5.4** (CLI-45) - **What `claude purge` deletes:** transcripts and auto memory under `projects/`; the per-session `tasks/`, `debug/` and `file-history/` entries; matching `history.jsonl` lines (`--all` deletes the whole file); and project entries in `.claude.json`.
  - It leaves `shell-snapshots/` and `backups/` in place.
  - It does not touch pasted images or scratchpads in the temp dir.
  - `paste-cache/`, `uploads/`, `plans/` and `jobs/` are not on its documented list.

  **Change:** after `purge --all --yes`, also delete the profile's `CLAUDE_CODE_TMPDIR`, and tell the user what stays until the directory is removed. Evidence: `pages/claude-directory.md:404,405,409,458,461`.
- **[medium] §5.2 step 6; §8.3** (CLI-50) - On v2.1.283+, new terminal sessions default to auto mode; native Windows needs 2.1.233+ for auto. A settings `defaultMode` can change this, and an unavailable auto falls back to Manual. `-p` and SDK runs default to Manual. Pro, Max, Ultra and Team users may be asked once whether to switch to auto. Change: show auto as the effective default for new PTY sessions at gate versions. The one-time question is a CLI dialog that the user answers. Evidence: `pages/permission-modes.md:77,86,97`.
- **[low] §5.2; §A.12** (CLI-104) - A session or a subcommand such as `auth status` creates a missing `.claude.json`; `--version` and `--help` do not. Change: note that `--version` probes have no side effect, and that on a fresh profile the CLI, not Monolith, creates `.claude.json`. Evidence: `pages/claude-directory.md:265`.

**§6.4, §6.6, §A.1: runtime folders and background sessions**

- **[high] §6.4; §A.1; §6.6** (CLI-57) - **Current behaviour:** backgrounding (`←`, `/background`/`/bg`, "Move to background and exit") carries the original launch flags into the background session: `--mcp-config`, `--strict-mcp-config`, `--settings`, `--setting-sources`, `--add-dir`, `--plugin-dir`, `--fallback-model` and `--allow-dangerously-skip-permissions`, plus any `/add-dir` directories.
  - These flags persist across supervisor stop and restart: an idle stop after about an hour, an auto-update, an unexpected exit.
  - Settings are read again on each process start.
  - The brief deletes `runtime\<session-id>\` on PTY exit and sweeps at startup. That would delete the plugin and settings that such sessions still point at.

  **Change:**
  - §6.4: keep a runtime folder while any background session in that profile's `agents --json --all` output still uses it, and sweep only folders nothing references. Key the folders by a stable Monolith launch id, not the first `session_id`.
  - §A.1/§A.9: add this carry-over. It is the opposite of resume, which does not restore the flags.
  - §6.6/S9: runtime folders must outlive Monolith under supervisor hosting. S9 also checks what the CLI does when a carried path is missing at restart.

  Evidence: `pages/agent-view.md:442,448,491,494,497,691,746,748,847`, `external/github-CHANGELOG.md:7393,7895`, `brief-2026-11-22.md:280`.
- **[high] §6.6; §A.8; §A.9** (CLI-55) - The docs describe moving a conversation to the background as a fork. SessionStart matcher `fork` covers "a conversation you move to the background", and the CHANGELOG refers to "the forked worker" and a "pre-background copy". A new `sessionId` is therefore a strong inference, not a quoted fact. CLI-57 documents that the flags carry over, but whether the bridge receives the worker's SessionStart(fork) is unverified. Change in §6.6: do not assume the chat keeps its `sessionId`. Link the agents row through a SessionStart(fork) from the worker if the bridge loads there. Otherwise use `cwd`, `name` (possibly numbered `name (2)`), `startedAt` and the time of the user's action. Add the new id to `vendor_sessions` and attach with the background session's id. Change in §A.9: add backgrounding to the actions that change the id. The PTY left behind switches to agent view or attaches to the background session. S9 checks the old and new `sessionId` and which hooks fire. Evidence: `pages/hooks.md:1299`, `pages/cli-reference.md:95`, `external/github-CHANGELOG.md:7882,7899`, `external/changelog-2.1.150-2.1.259.md:82`, `pages/agent-view.md:448,1076,1102,1118`, `pages/commands.md:59`.
- **[medium] §6.6; §4.2** (CLI-72) - Only `leftArrowOpensAgents` controls the ← shortcut by itself. It is a Global config key (`~/.claude.json`, set via `/config`): `--settings` cannot set it, and settings.json ignores it. Even when it is `false`, ← still detaches an attached session. Monolith can only turn off all of agent view for one process, with `CLAUDE_CODE_DISABLE_AGENT_VIEW=1` or `disableAgentView: true` in `--settings`. That also removes `claude agents`, `--bg`, `/background` and the supervisor. That ← is then off as well is inferred, not stated. Change: do not turn off agent view by default, and keep treating the user's ← as a normal background transition (a fork, CLI-55). In `claude attach` PTYs, ← always detaches to agent view. S1/S9 check whether ← is really off with agent view disabled, and whether such a session still appears in `agents --json`. Evidence: `pages/settings-reference.md:4685,4687,4690,6078,6080,6083,6092`, `pages/settings.md:160`, `pages/env-vars.md:236`, `pages/agent-view.md:252,264`.
- **[medium] §6.6; §A.9** (CLI-75) - An in-session `/resume` into a still-running background session moves the current conversation to the background and attaches this terminal to the running one (2.1.285+). `/fork` copies the conversation into a new background session while the current one continues. Change: model "PTY attached to background session X" as a state (fullscreen render, no OSC 7501), and keep both chats in the sidebar. Evidence: `pages/commands.md:93,132`.
- **[medium] §6.6; §10.2 S9** (CLI-68) - `claude attach <id|name>` takes the short background `id` (the JSON `id`), not the `sessionId` UUID. A name works from 2.1.290, but only while the process runs. ←, `/exit`, Ctrl+Z and double Ctrl+C detach without stopping the session. Change: attach with the JSON `id`. Alternatively, `claude --resume <sessionId>` with no session-configuring flags attaches (2.1.285+). Evidence: `pages/cli-reference.md:29`, `pages/agent-view.md:800,811`.
- **[low] §6.6; §8.5** (CLI-110) - The shell commands for background sessions are `claude logs`, `claude stop` (alias `kill`), `claude respawn [--all]`, `claude rm` (which keeps the transcript) and `claude daemon status|logs|run|stop`. The `jobs/` files are not a stable interface. Change: map Tasks pane actions to these commands and never parse `jobs/*.json`. Evidence: `pages/cli-reference.md:34,49`, `pages/agent-view.md:830`.

**§A.9 Session identity and resume**

- **[high] §A.9** (CLI-48) - **Current rule:** a terminal resume by `--continue`, `--resume <session-id>` or a `--resume <name>` that matches one session restores the permission mode, with these exceptions:
  - bypassPermissions resumes in the mode a new session would start in.
  - plan resumes in the new-session mode with `--fork-session`, or when ExitPlanMode is denied or `denyInsteadOfPrompting` is on. Terminal plan restore needs 2.1.290 or later.
  - auto is restored only if the account still qualifies.
  - Manual gives way to a `defaultMode` from a settings file when one takes effect.

  `--permission-mode` and `--dangerously-skip-permissions` override the restored mode. A running background session keeps its live mode. The `--resume <absolute .jsonl>` form is not covered by the docs.

  **Change:** replace "(never `bypassPermissions`)" with the full rule. Keep `defaultMode` out of the generated `--settings`, or pass `--permission-mode`. On the path form, pass the user's chosen mode explicitly and record the observed default in S4. Evidence: `pages/sessions.md:23,77,79,82,91,92,93,94,95`, `pages/permission-modes.md:86`, `external/github-CHANGELOG.md:3365`.
- **[high] §A.9; §A.1** (CLI-56) - **Current behaviour:** an ordinary resume does not restore `--mcp-config`, `--plugin-dir`, `--add-dir` (including `/add-dir`), `--settings`, `--fallback-model`, or the tool flags `--tools`, `--allowedTools` and `--disallowedTools`. The brief leaves out `--tools`.
  - Exception: a CLI background session keeps its own flags.
  - If that session is running, a plain `claude --resume` attaches to it, while a session-configuring flag makes the command exit with status 1.
  - If it has stopped, `claude --resume <full-id> --bg` restarts it with its own flags (2.1.257+). It continues under the same id, or starts a copy and prints a `note:` line.

  **Change:**
  - §A.9 bullet 3: add `--tools` and the background exception: attach, restart with `--bg`, or run `claude stop <id>` and then resume with Monolith's flags.
  - Merge bullet 3 with the status-1 bullet.
  - §A.1: write "ordinary resume does not restore these flags".

  Evidence: `pages/sessions.md:36,40,62,64,71`, `pages/agent-view.md:491,537`, `pages/cli-reference.md:140`.
- **[medium] §A.9** (CLI-08) - The docs say only "Use a specific session ID for the conversation (must be a valid UUID)", so "first conversation only" is an inference. Since 2.0.73, `--session-id` combined with `--resume`/`--continue` and `--fork-session` sets the fork's id. Change: mark "first conversation only" as inferred, and add the fork pre-assignment for §5.5/§5.6 (verify in S4). Evidence: `pages/cli-reference.md:130`, `external/github-CHANGELOG.md:10507`.
- **[medium] §A.9** (CLI-53) - `/branch` fires SessionStart with source `fork`, not clear or resume. The hooks SessionEnd table has no `/branch` entry, while the mod reference says `session.end` reports `resume`. The SessionEnd reasons are clear, resume, logout, prompt_input_exit and other. Change: correct the `/branch` entry, do not key logic on reason or source values, and follow every new `session_id`. Evidence: `pages/sessions.md:223`, `pages/hooks.md:1299`, `pages/plugins__mods__reference.md:150`.
- **[medium] §A.9** (CLI-59) - Since 2.1.285, `claude --resume` on a running background session attaches to it. It sends nothing and exits with status 1 when any of these applies:
  - piped or redirected input or output;
  - a session-configuring flag, for example `--permission-mode`, `--model` or `--settings` (`--plugin-dir` is not named);
  - an output flag or a limit flag;
  - agent view is off.

  The documented remedies are `--fork-session`, or `claude stop <id>` and then the same command again. Change: list these triggers in §A.9 and add the stop-then-resume option. Evidence: `pages/sessions.md:36,40`.
- **[medium] §A.9; §6.7** (CLI-107) - Since 2.1.326, `--add-dir` and `/add-dir` show the trust prompt for a folder that is not trusted yet, and `claude --bg` refuses such a folder. Change: an `--add-dir` passed on each launch can raise a trust prompt, which the user answers. `--bg` with an untrusted `--add-dir` fails. Evidence: `external/changelog-2.1.300-2.1.330.md:926`.

**§A.10 Managed policy**

- **[high] §A.10; §6.6; §A.9** (CLI-74) - **Current behaviour:** `disableAgentView` (scope "Any file"; it can be enforced from managed settings and is a documented admin control) or `CLAUDE_CODE_DISABLE_AGENT_VIEW=1` turns off `claude agents`, `--bg`, `/background` and the on-demand supervisor. Neither can turn back on what the other turned off. With agent view off:
  - `--resume` of a running background session exits with status 1;
  - "Move to background and exit" is hidden;
  - `/fork` starts a forked subagent instead of a background copy;
  - `/subtask` is unavailable.

  The docs do not say whether `agents --json` or `claude attach` still work.

  **Change:**
  - §A.10 degrade matrix: no supervisor hosting (fall back to PTY-child hosting), no Background state, `agents --json` treated as unavailable [verify], and no "Keep running in the background" in the quit dialog.
  - The setting can come from user or project settings, so detect it per profile and per project, and do not label it only "organization policy".
  - §A.9: add the agent-view-off status-1 case.

  Evidence: `pages/settings-reference.md:4683,4685,4690`, `pages/env-vars.md:236`, `pages/agent-view.md:448,458,887`, `pages/sessions.md:40`, `pages/admin-setup.md:108`.
- **[high] §A.10; §A.12** (CLI-87) - **Current behaviour:**
  - `requiredMinimumVersion` and `requiredMaximumVersion` are read only from managed settings (v2.1.163+) and ignored elsewhere without a warning. Invalid values fail open. The check runs at startup only, and outside the range the CLI exits.
  - `claude update`, `install` and `doctor` keep working outside the range, and auto-updates skip versions above the ceiling.
  - `autoUpdatesChannel` (`latest`/`stable`) and `minimumVersion` can be set in any settings file. Stable is "typically about one week old", and a native install on stable moves to the stable version even when it is older than the installed one.
  - OTEL `managed_settings_resolved` `refused` with `version_below_minimum` covers both bounds.
  - A managed ceiling below 2.1.327 makes the gate impossible to meet.

  **Change:**
  - §A.10: add both pairs of keys. If the allowed range excludes ≥ 2.1.327, show the badge `Organization policy limits Claude Code to <range>; Monolith needs ≥ 2.1.327` and start no sessions for that profile. Never install another version on the user's behalf. Show the channel and minimum, never change them.
  - §A.12: treat a version drop on the per-spawn check as a gate failure ("update channel stable serves `<v>`").
  - CLI check: does `claude --version` run above a ceiling, and what does the startup exit print?

  Evidence: `pages/settings-reference.md:5430,5432,5450,5463,5467,5469,5485,5497`, `pages/setup.md:223`, `pages/managed-settings.md:392`, `pages/monitoring-usage.md:1573`, `external/github-CHANGELOG.md:7439`, `pages/desktop.md:2376`.

**§4.2 Input gate and launch dialogs**

- **[medium] §4.2; §10.2 S1** (CLI-73) - With the Global config key `defaultToAgentsView: true`, `claude` with no arguments opens agent view, while passing a prompt starts a normal session. The docs do not say whether a launch with flags but no prompt counts as "no arguments". Change: S1/S3 test a Monolith-style launch with the key on. If agent view opens (no SessionStart), show the terminal. Evidence: `pages/settings-reference.md:6010`, `pages/agent-view.md:91`.
- **[medium] §4.2; §5.5** (CLI-106) - On Pro, Max and Ultra, resuming a long conversation after a long break or on another model can show a "Resume this conversation?" dialog with the conversation's estimated share of the 5-hour limit. Change: the user answers it in the terminal, and the input gate treats it as a dialog. Evidence: `pages/sessions.md:113,115`.

**§5.6 History durability**

- **[medium] §5.6** (CLI-47) - A resume by id across projects resolves only when exactly one other project holds that transcript; a hand-copied duplicate makes the CLI report not-found. Change: copy archived files back only into the session's original project folder, never as a second copy elsewhere. Otherwise use `--resume <abs path> --fork-session`. Evidence: `pages/sessions.md:150`.
- **[medium] §5.6; §A.11** (CLI-108) - When Claude enters or exits a git worktree that Claude Code created, the transcript moves to the new directory's storage, as with `/cd`. Dispatched background sessions move into `.claude/worktrees/` before editing. Change: archive and tail by the latest `transcript_path`, not by the launch cwd's folder. Evidence: `pages/worktrees.md:100`, `pages/agent-view.md:585`.

**§6.5 Process lifetime**

- **[medium] §6.5** (CLI-77) - Ctrl+C interrupts a running operation. With nothing running, the first press clears the input and the second exits; Ctrl+D twice within 800 ms also exits. In an attached background session, double Ctrl+C on an empty prompt detaches. Exiting while subagents or workflows run opens a "Background work is running" dialog that offers "Move to background and exit". Change: Ctrl+C twice exits only from an idle prompt. Stop an attached session with `claude stop <id>`. The exit dialog is the user's to answer. Evidence: `pages/interactive-mode.md:21`, `pages/agent-view.md:258,448`.
- **[medium] §6.5; §A.11** (CLI-105) - 2.1.325 fixed two Windows bugs where a different drive-letter case or slashes in the recorded folder made `/resume` hide sessions or drop saved trust. Change: spawn with a canonical cwd (fixed drive-letter case, backslashes, no trailing slash). Evidence: `external/changelog-2.1.300-2.1.330.md:1054,1055`.

**§A.8 `claude agents --json`**

- **[medium] §A.8** (CLI-62) - `sessionId` and `name` are present only "When set". `sessionId` is the full UUID that `--resume` accepts. An interactive session's name is a default display name until the session is named or a plan is accepted. Change: mark both fields optional and handle rows without `sessionId`. Evidence: `pages/agent-view.md:815`.

**§A.12 Version gates and detection**

- **[medium] §A.12; §10.2 B1** (CLI-80) - In the npm 2.1.330 metadata, `bin.claude` is `bin/claude.exe`. If postinstall is skipped (the npm 12 default, or `--ignore-scripts`) or optional dependencies are omitted, that file is a shell-script placeholder. Change: check that each candidate is a real PE file whose `--version` prints `<x.y.z> (Claude Code)`, and report a placeholder npm install as broken. Evidence: `external/npm-claude-code-latest.json:1`, `pages/troubleshoot-install.md:1051,1055`.
- **[medium] §A.12; §10.2 B1** (CLI-82) - Windows has two more install sources: WinGet (`Anthropic.ClaudeCode`), which does not auto-update and whose upgrade can fail while the exe is locked, and the legacy local npm install at `~/.claude/local/`. An older Claude Desktop can also register a `Claude.exe` in WindowsApps that takes PATH priority. Change: include WinGet and legacy-local installs in detection, exclude WindowsApps `Claude.exe`, and never execute an unverified candidate. Evidence: `pages/setup.md:93,202`, `pages/troubleshoot-install.md:271,860`.
- **[medium] §A.12** (CLI-83) - Native installs check for updates at startup and periodically, and an update applies at the next start. npm global installs also self-update when their directory is writable; WinGet installs do not. On Windows the updater renames `claude.exe` aside and moves the new file in, so the path stays the same and the mtime changes. Change: "the native CLI auto-updates" should say native and writable-npm installs; WinGet needs manual upgrades. Caching by path and mtime works. Evidence: `pages/setup.md:184,194`, `pages/troubleshoot-install.md:742`.
- **[medium] §A.12** (CLI-84) - Foreground sessions keep their binary. After an auto-update, though, the supervisor restarts onto the new version and moves idle background sessions over, and `claude respawn --all` also restarts sessions on the new binary. Change: re-apply version gates for CLI background sessions (`claude daemon status` reports the supervisor version). Evidence: `pages/setup.md:475`, `pages/agent-view.md:849`.
- **[medium] §A.12; §A.4** (CLI-92) - The mods reference puts `tool.run` (an allowed call is about to run), `session.stop` and `tool.judge` at v2.1.326+. No CHANGELOG slice names any of them. Change: cite the mods reference, not the CHANGELOG. `tool.run` is a separate event from `tool.call`, not a rename, which settles the B2 reconcile note in §A.4. Evidence: `pages/plugins__mods__reference.md:59,60,156`.

**§10.1 Real-CLI run protocol**

- **[medium] §10.1** (CLI-22) - Since v2.1.302, a `claude -p` run with no permission mode set starts in Manual mode. Calls that need approval are denied unless an allow rule, a hook, `canUseTool` or `--permission-prompt-tool` approves them. Change: spike `-p` runs that use tools need `--allowedTools`, `--permission-mode` or the harness's PermissionRequest hook. Evidence: `pages/headless.md:324`, `pages/permission-modes.md:101`.

**§4.4 Structured transport**

- **[low] §4.4** (CLI-112) - `--restricted` (v2.1.248) loads only managed settings and `--settings`, refuses bypassPermissions and removes command-running tools unless `--tools` names them. Change: evaluate it in Phase 4 as a stricter launch for untrusted folders than `--setting-sources user`, and note that it drops Bash. Evidence: `pages/cli-reference.md:127`.

### Needs CLI or spike

- **[high] §5.2 step 4; §5.3** (CLI-34, needs_cli) - The docs list only `authMethod`, `configDirectory` and `loginExpiresAt` in the `auth status` JSON; Organization and Email rows appear only in the TUI `/status`. Settle it by running `claude auth status` on an at-gate CLI with a dev profile, as part of **S3**. Without organization fields, pin `authMethod` and `configDirectory` only, plus OTEL `organization.id` where it is allowed.
- **[high] §5.5** (CLI-46, needs_spike) - Resuming a transcript from another `CLAUDE_CONFIG_DIR` with `--resume <abs .jsonl> --fork-session` is undocumented. A file resume adopts the transcript's session id (2.1.261), and background moves to another sign-in are refused (2.1.323/2.1.325). **S4** records where the fork lands, its new id (or one pre-assigned with `--session-id`), its starting permission mode, and that the source transcript is untouched.
- **[high] §6.6; §A.6; Appendix B** (CLI-58, needs_spike) - The docs give a background session only the dispatching shell's PATH, provider selection, `ANTHROPIC_DEFAULT_*_MODEL` and `CLAUDE_CODE_EXTRA_BODY`; credentials come from the supervisor. Whether `MONOLITH_*`, `OTEL_*`, `TERM_PROGRAM=Monolith` or `CLAUDE_CODE_TMPDIR` arrive is unknown. **S9** records the env of a backgrounded session and of a `claude --bg` session.
- **[medium] §A.9** (CLI-54, needs_spike) - `/cd` keeps the conversation, moves it to the new project's storage (`transcript_path` changes), applies the new project config and may show a trust prompt mid-session. No source says it creates a new `session_id` or fires SessionEnd/SessionStart. **S2** records which hooks fire. Meanwhile, do not treat `/cd` as an id switch, and have the input gate treat the trust prompt as a dialog.
- **[medium] §A.8** (CLI-66, needs_spike) - The cost of `claude agents --json`, and whether it starts or keeps a supervisor on Windows, are undocumented; on macOS and Linux an exiting `claude agents` no longer starts one (2.1.295). Settle it in **S3/S9**, and keep the on-demand call rule.
- **[medium] §A.7; §10.2 S9** (CLI-76, needs_spike) - The docs say a background session reports no status to the terminal even while attached, but the 2.1.326 CHANGELOG fixes "no status for background sessions opened with ... `claude attach`". **S9** checks on ≥ 2.1.327. Until then, treat attached sessions as having no OSC 7501.
- **[medium] §6.5** (CLI-78, needs_spike) - How the supervisor relates to the process that launched it on Windows is undocumented; supervisor-loss behaviour is documented only for macOS and Linux. Keep the [verify]. **S9** (with S1) records whether a supervisor started from a Monolith PTY lands in the Job Object and dies with it.

The deltas above also name these follow-up checks:
- **S1/S2:** statusLine, OTEL, OSC 7501 and `agents --json` under `--bare` (CLI-03).
- **S3:**
  - `configDirectory` against a `CLAUDE_CONFIG_DIR` set in settings or by the server (CLI-43);
  - keyless Console isolation, and what `auth status` reports for a profile credential (CLI-40);
  - the `authMethod` of an Admin Console sign-in (CLI-36);
  - the `loginExpiresAt` format (CLI-33);
  - a launch with `defaultToAgentsView` set (CLI-73).
- **S4:** the permission mode after `--resume <abs .jsonl>` (CLI-48), and a fork id set with `--session-id` (CLI-08).
- **S9:**
  - where `skipDangerousModePermissionPrompt` is written, and the `--bg` bypass refusal (CLI-25);
  - carried-over runtime paths that are missing at restart (CLI-57);
  - the old and new `sessionId` and the hooks on backgrounding (CLI-55);
  - ← and `agents --json` with agent view off (CLI-72, CLI-74).
- **CLI check:** does `claude --version` run above a managed version ceiling, and what does the startup exit print (CLI-87)?

### Confirmed

- §3.2 - `claude mcp list` exists and shows health, so it attempts connections (CLI-99). `claude setup-token` prints a long-lived token, saves nothing and needs a subscription (CLI-101).
- §3.7 - Bare mode never reads OAuth or keychain credentials, `CLAUDE_CODE_OAUTH_TOKEN` or Anthropic profiles (CLI-01). `--dangerously-skip-permissions` equals `--permission-mode bypassPermissions` and can be blocked by managed `permissions.disableBypassPermissionsMode` (CLI-24).
- §4.1 - `--bare` "will become the default for `-p` in a future release", with no date (CLI-02). `claude -p` is the Agent SDK via the CLI (CLI-19).
- §4.4 - `--setting-sources` takes `user,project,local`, and the restriction carries over to backgrounded sessions since 2.1.281 (CLI-18).
- §5.1 - A `CLAUDE_CONFIG_DIR` per account is the documented mechanism, with `.claude.json` and `.credentials.json` inside it (CLI-41). Setting it to the default path is not the same as leaving it unset (CLI-42).
- §5.2/§5.3 - `auth status` prints JSON by default, `--text` gives readable output, and it exits 0/1 (CLI-30). The `authMethod` values are listed, and a Console API key reports `api_key` since 2.1.286 (CLI-31). `configDirectory` needs 2.1.268 (CLI-32). `auth login` takes `--email`, `--sso` and `--console` (CLI-35). A keyless Console sign-in signs out every claude.ai login on the machine (CLI-39).
- §5.4 - `claude auth logout` exists (CLI-37). `claude purge` takes `--dry-run`, `-y`, `-i` and `--all`, and was `claude project purge` before 2.1.288 (CLI-44).
- §6.5 - npm creates `.ps1`/`.cmd` launcher shims (CLI-109).
- §6.6/S9 - `--bg` returns at once, checks workspace trust and cannot be combined with `-p` (CLI-23). `--bg --name` prints `backgrounded · <id> · <name>` (CLI-69). `/background` (alias `/bg`) keeps the permission mode (CLI-70). A single ← on an empty prompt backgrounds the session, is ignored inside pasted input, and on Windows asks for a second press just after attaching (CLI-71).
- §A.1 and must-cover flags - `--plugin-dir` is per session and repeatable, and takes a directory, a zip or a folder of plugins (CLI-06). `--settings` takes a file or inline JSON (at most 2 MiB), ranks below managed settings and cannot set Global config keys (CLI-07).
- §A.9 - `--resume` takes an id, a name or an absolute `.jsonl` path, with a cross-project id search (CLI-09). `--fork-session` (CLI-10). `-n/--name`, where the default name is not a resume handle (CLI-11). `--permission-mode` values, including the `manual` alias (CLI-12). `--mcp-config` (CLI-15). `--add-dir` (CLI-16). `--fallback-model` chains (CLI-17). The tool flags (CLI-29). A `-p` resume starts in the new `-p` mode (CLI-49). The `/clear` hook values (CLI-51). The `/resume` hook values (CLI-52).
- §A.8 - `agents --json` is the supported state source and also takes `--cwd` (CLI-60). `cwd`/`kind`/`startedAt` are always present (CLI-61). `pid`/`status` appear while the process is alive (CLI-63). The `waitingFor` values (CLI-64). The background `id` and `state` values (CLI-65). Each `CLAUDE_CONFIG_DIR` has its own supervisor (CLI-67).
- §A.4, §A.10, §A.14 - `--plugin-url` (CLI-27). `--agents` is validated at startup (CLI-28). `--ide` (CLI-26). `claude doctor` is read-only (CLI-100). `claude plugin validate [--strict]` (CLI-98).
- §A.12 - The native path is `%USERPROFILE%\.local\bin\claude.exe` (CLI-79). npm and native installs ship the same binary, with no Node (CLI-81). `DISABLE_AUTOUPDATER` versus `DISABLE_UPDATES` (CLI-85). `claude update`/`install` (CLI-86). The gate rationale holds: the sign-in move fixes in 2.1.323/2.1.325 (CLI-88), the shell API-key billing fix in 2.1.325 (CLI-89), the `/statusline` fix in 2.1.327 (CLI-90) and the OTLP default in 2.1.323 (CLI-91). The latest version is 2.1.330 (CLI-93). Feature gates: MessageDisplay 2.1.152 (CLI-94), mods 2.1.287 (CLI-95), OSC 7501 2.1.295 (CLI-96), OTEL `agent_id` 2.1.310 (CLI-97).
- §10.1 - The `--model` aliases (CLI-13). `--effort` levels (CLI-14). `--max-turns` works in print mode only (CLI-20). `--max-budget-usd` works in print mode only and can overshoot (CLI-21).
