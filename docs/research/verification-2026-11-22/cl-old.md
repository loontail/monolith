## CHANGELOG 2.1.150-2.1.259

This area checked 81 claims against the 2.1.150-2.1.259 CHANGELOG slice, following up in the later slices and the current docs. Results: 25 confirmed, 11 partially confirmed, 38 new facts, 6 that need a spike and 1 not found. The not-found item is an artifact of the slice: every later gate it covers was confirmed from the later slices. The feature gates, the stream-json forwarding gates, the `claude agents --json` fields and most hook facts hold. The plan changes in three places. First, managed policy has keys and failure modes that the §A.10 matrix lacks: a version range, `allowManagedPermissionRulesOnly`, exits on parse and read failures, and an approval dialog that can open mid-session. Second, the §4.2 input gate has no documented signal for several dialogs that the CLI now opens after `SessionStart` or mid-turn. Third, the Appendix B.5 guard misses `ANTHROPIC_CUSTOM_HEADERS`, and user settings are still an open channel for OTEL content and endpoints.

Evidence key: `CL-old` = `external/changelog-2.1.150-2.1.259.md`, `CL-mid` = `external/changelog-2.1.260-2.1.299.md`, `CL-new` = `external/changelog-2.1.300-2.1.330.md`, `GH-CL` = `external/github-CHANGELOG.md`. Bare `*.md` names are under `pages/`.

### Deltas

#### §A.10 Managed policy (with §A.12)
- **[high] §A.10; §A.12** - **Version range keys.** `requiredMinimumVersion` and `requiredMaximumVersion` are managed-only settings (v2.1.163+). Outside the range the CLI exits at startup and tells the user to install an approved version.
  - Behaviour: the check runs only at startup. Outside managed scope the keys are ignored with no warning. An invalid value fails open. Under a ceiling, auto-update and `claude update` skip versions above it.
  - OTEL `managed_settings_resolved` reports the refusal as `trigger` "refused" with `error.type` "version_below_minimum", in both directions.
  - Consequence: a ceiling below 2.1.327 leaves no version the profile can run.
  - Brief: add a degrade row. Detect from the read-only sources, the startup exit or OTEL. Mark the profile blocked and show the allowed range next to the CLI's own message. Never run `claude install` or `claude update` for the user.
  - Scope: an endpoint-managed range (HKLM, `C:\Program Files\ClaudeCode\`, HKCU) hits every profile of the Windows user. A server-managed range hits only the profiles signed in to that organization [inference].
  - §A.12: under a ceiling, "CLI updated - re-verify" may never fire.
  - Evidence: CL-old:1995; settings-reference.md:5467, 5469, 5479, 5485; managed-settings.md:392; monitoring-usage.md:1573; setup.md:257. (CLO-22)
- **[high] §A.10 Sources** - **Windows locations and startup exits.** These settle "[verify locations]".
  - Locations:
    - HKLM: the `Settings` value (REG_SZ or REG_EXPAND_SZ, JSON) under `HKLM\SOFTWARE\Policies\ClaudeCode`.
    - Files in `C:\Program Files\ClaudeCode\`: `managed-settings.json`, `managed-settings.d\` and `managed-mcp.json`. The legacy `C:\ProgramData\ClaudeCode` path is not read.
    - HKCU: the same `Settings` value. It is used only when no admin document is present above it. Since 2.1.282 an invalid admin document still counts as present.
  - Precedence: remote > MDM/HKLM > files > HKCU. The first source that delivers a key wins.
  - Parse failures (since 2.1.259): an unparseable admin document makes the CLI exit with code 1. The output names the source, then "Managed settings document could not be parsed as a JSON object". `claude doctor` and most subcommands exit too. A malformed HKCU value never blocks launch.
  - Read failures (since 2.1.285): an OS-denied read starts the session without that source's policy. Any other read failure makes every session exit at startup, with a Detail line naming the source.
  - Brief: replace the [verify] with these locations. Change "startup exits that name a key" to "...that name a key or a source". On either exit, show the terminal and a "fix by administrator" profile state. Never retry.
  - Evidence: CL-old:25, 324; CL-mid:1111, 1502; managed-settings.md:103, 104, 107, 147, 323, 333, 337; errors.md:6363, 6373, 6377, 6409. (CLO-23)
- **[high] §A.10; §9.4; §9.8** - **`allowManagedPermissionRulesOnly`.** With this managed key set to true, the CLI ignores allow, ask and deny rules from user, project and local settings and from `--settings`. The §9.4 cross-profile `Read(...)`/`Edit(...)` denies in the generated `--settings` therefore stop working without notice.
  - Still applied: `--disallowedTools` and the session's own rules. Since 2.1.257 they also survive settings reloads, which is inside the gate.
  - Brief: add the key to the §A.10 sources and degrade matrix. Pass the same denies through `--disallowedTools`, or always repeat them there. The `//c/...` path form on the command line needs a spike. Never add a `!` carve-out. If the denies cannot be passed that way, show on the profile that cross-profile protection is off. Add a cross-reference from §9.4 and §9.8.
  - Evidence: settings-reference.md:815, 819; CL-old:81; permissions.md:789, 469; cli-reference.md:88; tools-reference.md:763. (CLO-26)
- **[medium] §A.10** - **Managed MCP policy.** It can block the relay: 2.1.259 adds `managedMcpServers` and narrows `allowedMcpServers`, and `allowedMcpServers`/`deniedMcpServers` also apply to `--mcp-config` servers. Brief: add a degrade row. If policy blocks `monolith-relay mcp`, run without app MCP tools and say so. Evidence: CL-old:3, 1930. (CLO-27)
- **[low] §A.10** - **`/doctor`.** The in-session `/doctor` can fix issues since 2.1.205, while the `claude doctor` subcommand stays read-only. Brief: run only the subcommand, and never send `/doctor` or `/checkup` into a session. Evidence: CL-old:1421; cli-reference.md:36. (CLO-28)

#### §3.4 / §4.2 CLI dialogs and the input gate
- **[high] §3.4; §4.2; §A.10** - **Managed-settings security approval dialog** (approve or exit).
  - Trigger: server-managed settings that carry hooks, shell-command settings (`apiKeyHelper`, `statusLine`, `otelHeadersHelper`), sandbox settings or env values that need approval. The dialog appears at the next start, or within an hour in a running session, so it can open after `SessionStart`.
  - Signals: no Notification type covers it, and OSC 7501 coverage is undocumented. Since 2.1.212, `agents --json` shows "Needs input"; the `waitingFor` value is undocumented.
  - History: before 2.1.236 the dialog could take the first keypress as approval. Since 2.1.257 the CLI prints why it exited after a decline.
  - Brief:
    - §3.4: name the dialog.
    - §4.2: add the mid-session case. Once a spike confirms it, require OSC 7501 not-waiting, or an on-demand `agents --json` check, before Enter on such profiles.
    - §A.10: an exit after a decline is the user's choice, not a degrade key.
    - §A.12: treat versions below 2.1.236 as unsafe for the gate.
  - Evidence: server-managed-settings.md:98, 232, 326, 334; CL-old:586, 121, 1209, 2133; hooks.md:299; GH-CL:794. (CLO-24)
- **[high] §3.4; §4.2** - **Fable usage-credits consent prompt** (continue on usage credits, or switch to the default model). This is a billing-consent dialog.
  - It can open from `/model` or mid-turn. Since 2.1.208 the decline option is focused, so a stray Enter declines. No Notification type covers it.
  - Since 2.1.236, in background, Remote Control and teammate sessions it waits for `dialogExpiry` (5 min by default), then ends the turn without sending the request.
  - Under `-p` the CLI bills Fable usage to credits without asking.
  - Brief:
    - §3.4: name the dialog.
    - §4.2: treat it as a dialog Monolith cannot represent (show the terminal, block sends) until S2 finds a signal.
    - S9: never change `dialogExpiry` or `CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS`.
    - §4.4: warn in structured mode, or use a non-Fable model.
  - Evidence: CL-old:1299; model-config.md:101, 104, 108, 119; settings-reference.md:2782; GH-CL:6033; hooks.md:299. (CLO-40)
- **[high] §3.4; §4.2** - **Other dialogs in a running session.** None of them has a documented gate signal:
  - "Plugin recommendation": "Yes, install" is preselected; it closes as No after 30 s.
  - "LSP plugin recommendation": can open after Claude edits a file, so possibly while Working. Its ignore count is kept in `.claude.json`.
  - The one-time "make auto mode your default" offer.
  - "Teach auto mode about your environment?": shown at the end of a turn.
  - The startup recovery dialog for an unparseable `.claude.json`.

  Since 2.1.251 the first three wait until the prompt box is sent or cleared. Keys written into an empty box could still land in them [inference from CL-old:226]. Brief:
  - §3.4: list all five. The recovery dialog also falls under §3.2/§3.10.
  - §4.2: state that `SessionStart` plus no Notification does not prove the CLI is at its prompt.
  - Add a U2 item for the LSP dialog against OSC 7501, and record the gate rule in an ADR.

  Evidence: CL-old:226, 203, 1534; GH-CL:3873; plugins__code-intelligence.md:87, 103; plugins__cli-hints.md:88, 117; auto-mode-config.md:191; errors.md:3677; hooks.md:299; terminal-config.md:122. (CLO-41)
- **[high] §4.2** - **Commands while Working.** "While Working, sending is allowed and queued" holds only for plain messages, which may reach Claude in the same turn once the current tool calls finish.
  - Most commands are held until the turn ends. `/status`, `/tasks`, `/usage`, `/model`, `/effort` and `/fast` run at once (the delta adds `/btw`).
  - Since 2.1.234 these dialogs open mid-turn:
    - `/permissions` and `/add-dir`, in any renderer;
    - `/add-dir`, `/autocompact`, `/theme`, `/help`, `/config` and `/advisor`, in the fullscreen renderer.
  - No hook or Notification marks these dialogs.
  - Brief: rewrite the sentence and add two gate rules.
    - If the user has typed in the terminal pane since the last turn event, treat the session as possibly in a dialog.
    - Send no `/`-prefixed text from the input box while Working.
  - Spike: do OSC 7501 and the statusline show a mid-turn dialog, in both renderers?
  - Evidence: CL-old:673, 674, 651; commands.md:15; permissions.md:50; interactive-mode.md:380, 394; hooks.md:299, 1617; fullscreen.md:58, 65. (CLO-42)
- **[medium] §3.4; §8.7** - **Fullscreen clicks.** Clicks in fullscreen reach permission prompts (2.1.187). Before 2.1.239, a click that only focused the window could answer a prompt. Brief: add a U2 check that a focusing click does not reach the TUI, and consider swallowing it. Evidence: CL-old:499. (CLO-57)
- **[medium] §4.2** - **Bracketed paste.** A paste whose end marker was dropped left input permanently dead (fixed in 2.1.163). Brief: write each bracketed paste with its end marker in one write, and never split or retry it. Evidence: CL-old:2009. (CLO-59)

#### Appendix B.5 / §3.3 / §5.1 Settings guard and profile isolation
- **[high] §3.3; Appendix B.4, B.5; §4.4; §3.8** - **`ANTHROPIC_CUSTOM_HEADERS` from a repository.** A project or local settings `env` block can set it, because it is not on the ignored list.
  - When it applies: after workspace trust, at startup under `-p`, or when only a parent folder was trusted.
  - Approval: since 2.1.251, values that set a credential, org/tenant, routing or API-behaviour header need approval. Before 2.1.251 none did.
  - Risk: the docs treat an `Authorization` or `X-Api-Key` line as a credential source. A trusted repo could inject credential or routing headers into a subscription profile.
  - Brief:
    - B.5: add `"ANTHROPIC_CUSTOM_HEADERS": ""` to the guard [verify that an empty value sends no header and raises no error]. Restate the purpose as "switch billing or inject credential/routing headers".
    - §3.3/B.4: the empty value in the guard is the only allowed use.
    - §4.4: the trust dialog names the variable and highlights `Authorization`, `X-Api-Key`, `Host` and `anthropic-beta` lines.
    - §3.8/§A.10: `--settings` cannot override a server-managed value, and its approval dialog joins the §3.4 list.
  - Evidence: CL-old:228; env-vars.md:144; settings-reference.md:2462, 2469; server-managed-settings.md:391; code-mode.md:299; settings.md:212; llm-gateway-protocol.md:339; permissions.md:830. (CLO-30)
- **[high] §5.1; Appendix B.5; §A.12** - **Project `env` and file-location variables.** Since 2.1.251, project and local `env` can no longer set these; each is dropped with a warning that `--debug` shows:
  - `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_TMPDIR`, `HOME`, `TMPDIR`/`TMP`/`TEMP` and `XDG_*`;
  - `CLAUDE_CODE_OAUTH_TOKEN`/`_REFRESH_TOKEN`/`_SCOPES`.

  Before 2.1.251 a repository could set the file-location variables (all but `HOME` and `XDG_CONFIG_HOME`), which could redirect the config and credential directory. Provider variables are not on the documented list, which the docs introduce with "They include", so the B.5 guard stays. Brief:
  - §5.1 and the §A.12 gate rationale: the gate also protects profile isolation.
  - S3: add a case with a trusted scratch repo that sets `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_TMPDIR`.
  - A pre-2.1.251 login switch is inferred, not documented, so do not state it as fact.

  Evidence: CL-old:160, 229; settings-reference.md:2469, 2475, 2477, 2495, 2501; env-vars.md:451; authentication.md:50, 227. (CLO-29)

#### §10.2 S1 renderer / Appendix B.3 allowlist
- **[high] §10.2 S1; §3.4; Appendix B.3** - **Renderer.** `CLAUDE_CODE_NO_FLICKER=1` still forces fullscreen, but the brief's "last-resort fallback" framing is out of date:
  - Fullscreen is often the default already. Examples: first use on or after May 6, 2026 with a feature-flag fetch, or a first launch on 2.1.239+ without one. Attached background sessions are always fullscreen.
  - A "Try the new fullscreen renderer?" offer can appear at startup, on up to three launches. Accepting it, or running `/tui`, restarts the CLI process.
  - Since 2.1.236 a failed fullscreen start falls back to classic on later launches by itself.
  - ConPTY hosts can leave stale fragments. `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1` repaints every cell; on Windows the CLI turns it on by itself only for background sessions and agent view.
  - Brief:
    - Rewrite the S1 fallback. Test both renderers (`NO_FLICKER=1` and `DISABLE_ALTERNATE_SCREEN=1`) and record which one is active; the user checks `/tui` at U2.
    - Ladder: the other ConPTY variant, then `FULL_REPAINT`, then force classic, then `NO_FLICKER=1`.
    - Add the three variables to the B.3 allowlist and to `clean-env.ps1`.
    - §3.4: add the renderer offer to the dialog list, and treat it as a dialog in the gate.
    - Minor: since 2.1.327 the classic renderer is `/tui classic`.
  - Evidence: env-vars.md:352; fullscreen.md:58, 64, 65, 68, 70, 73, 74, 283, 285, 300, 304; CL-old:468, 487, 654; errors.md:4278; settings-reference.md:3318; GH-CL:437. (CLO-54)
- **[medium] Appendix B.3; §10.2 S1** - **Renderer and mouse variables.** `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` forces classic, except in attached background sessions. `CLAUDE_CODE_DISABLE_MOUSE_CLICKS=1` (2.1.195) turns off clicks in fullscreen and keeps wheel scroll. Brief: add both to the allowlist and the S1 options. Evidence: env-vars.md:237; CL-old:1613. (CLO-56)

#### §10.2 S9 / §6.4-§6.7 / §A.9 / §A.12 Background sessions, paths, updates
- **[high] §10.2 S9; §4.1; §15** - **Background billing.** The docs settle quota: background sessions use subscription usage the same way interactive ones do, each drawing on the quota independently, and they use the same stored credentials.
  - The CLI still labels them a separate kind: `/status` since 2.1.221, and `kind` background in `agents --json`.
  - No source states a separate policy or billing class. Whether Monolith-hosted `--bg` sessions fall under the third-party-tool usage-credit rules (support 13189465) is not addressed.
  - Brief: replace the S9 [verify] with the documented facts. Keep [verify] only for policy classification: in S9/U2 the user checks `/status` and `/usage` after one `--bg` run. Narrow §15 to match.
  - Evidence: agent-view.md:45, 854, 1037; CL-old:963, 202; CL-new:1006; support-13189465.txt:33. (CLO-52)
- **[medium] §A.9; §6.6; §10.2 S9** - **Supervisor commands.** `--help` lists `attach`, `logs`, `stop`, `respawn` and `rm` since 2.1.251. Since 2.1.257, `--resume <id> --bg` keeps the session's own ID. Since 2.1.212, `/fork` creates a separate background session. Brief: in S9, test `--resume <id> --bg` and stop/respawn/rm, on a user click only. §A.9: forks appear through `agents --json`, not as in-process switches. Evidence: CL-old:166, 134, 1164. (CLO-45)
- **[medium] §6.6; §10.2 S9** - **Attach screens.** Inside `claude attach`, the left arrow opens the agent view (2.1.198), where Ctrl+X pressed twice deletes a session (2.1.216). Windows win32-input-mode keyboard fixes landed in 2.1.248. Brief: an attached PTY can show other screens, so key state by `session_id`. Test the keyboard in attach in S1/S9. Evidence: CL-old:1561, 251. (CLO-51)
- **[medium] §6.6; §6.7** - **Background commits.** Since 2.1.221, background sessions commit and push to preserve work, and they may open draft PRs. Brief: warn the user if supervisor hosting becomes the default. Evidence: CL-old:959. (CLO-53)
- **[medium] §A.12** - **Binary after updates.** "Running sessions keep the binary they started with" holds only for PTY children. Background agents upgrade after an update (2.1.206), and old-binary sessions are retired (2.1.257). Brief: re-check gates for each vendor session after an update. Evidence: CL-old:1376. (CLO-48)
- **[medium] §A.12** - **Windows updates.** Updates fail while `claude.exe` is in use (2.1.154, 2.1.169), and a failed update could leave `claude.exe` missing (fixed in 2.1.217). Brief: expect delayed updates, and re-resolve the install when the cached path disappears. Evidence: CL-old:2191. (CLO-69)
- **[medium] §6.4; §A.9** - **Paths.** On Windows, extended-length and UNC paths crashed the CLI (2.1.229), NT-namespace paths are rejected (2.1.234), and `--add-dir` refuses UNC paths (2.1.257). Brief: normalize to drive-letter paths, and strip the verbatim prefix that `canonicalize` adds. Evidence: CL-old:775, 138. (CLO-63)
- **[medium] §5.1; §6.4; §A.11** - **`CLAUDE_CODE_PROJECT_DIR_NAME`** (2.1.234). It is meant for hosts that give each session its own config dir. With a shared config dir it merges every project's transcripts and memory. Brief: do not use it with per-profile dirs, and keep it off the allowlist. Evidence: CL-old:634; memory.md:518. (CLO-34)

#### §A.6 OpenTelemetry (with §A.12 gate)
- **[medium] §A.6; Appendix B.5** - **Settings files and OTEL.**
  - Project and local settings: at the gate they cannot enable export, endpoints or content logging (2.1.169, 2.1.251, 2.1.282). Only off values apply, so no repository blanking is needed.
  - User settings: they are honored, including an adopted default `%USERPROFILE%\.claude`, and their `env` overwrites the spawn env. A user-settings `OTEL_LOG_*=1` would therefore send content to the receiver. A user-settings OTLP endpoint would receive Monolith's launch-env bearer header [inference].
  - Brief:
    - In the per-session `--settings` env, set `OTEL_LOG_USER_PROMPTS`, `_ASSISTANT_RESPONSES`, `_TOOL_DETAILS` and `_TOOL_CONTENT` to "0" [verify]. `OTEL_LOG_RAW_API_BODIES` has no documented off value [spike].
    - Skip OTEL for a profile whose user-settings env sets `CLAUDE_CODE_ENABLE_TELEMETRY`, any `OTEL_EXPORTER_OTLP_*`, the exporter selectors or `BETA_TRACING_*`.
    - Never put the token in `--settings`.
  - Evidence: CL-old:1942, 169; GH-CL:4182; settings-reference.md:2460, 2461, 2479, 2484, 2485, 2489, 2493; settings.md:217, 222; monitoring-usage.md:69, 75, 125, 128, 967. (CLO-17)
- **[medium] §A.6; §8.5** - **Workflow attributes.** `workflow.run_id` and `workflow.name` (2.1.202) are event-only: they sit on the API and tool events of workflow-spawned agents and never on metrics. Spans also carry them, but spans need beta tracing, which §A.6 does not enable. `workflow.name` reads `custom` for user-authored or edited workflows unless `OTEL_LOG_TOOL_DETAILS=1` is set, and that variable never reaches the child. Brief: mark both as event-only, with that caveat. §8.5: join events to a workflow by `workflow.run_id`, and take the display name from Stop/SubagentStop `background_tasks[].name` (type `workflow`). Evidence: CL-old:1472; monitoring-usage.md:206, 271, 648, 652, 653; hooks.md:2883. (CLO-06)
- **[medium] §A.6** - **`claude_code.assistant_response`** (2.1.193). The event is redacted unless `OTEL_LOG_ASSISTANT_RESPONSES=1`; when that variable is unset, it follows `OTEL_LOG_USER_PROMPTS`. Brief: add the event to the receiver and store no content. Evidence: CL-old:1630. (CLO-16)
- **[medium] §A.12; §A.6** - **`agent_id`/`parent_agent_id` gate.** The 2.1.310 gate is right for log-event attributes per the monitoring docs, but the CHANGELOG has no 2.1.310 OTEL entry. Span attributes with the same names exist since 2.1.139/2.1.145; Monolith exports no traces, so they are unused. Brief: qualify the gate as log events and cite the docs. Add the absence rules: no `agent_id` on main-session or in-process teammate events, and no `parent_agent_id` when the main session spawned the agent. Evidence: monitoring-usage.md:654, 655, 1086; GH-CL:7794, 8027. (GAP-CLO-07)

#### §A.2 / §3.9 Hooks and bridge replies
- **[medium] §3.9** - **Never-return list.** More hook outputs can steer a session:
  - SessionStart: `sessionTitle` and `reloadSkills` (2.1.152), plus `initialUserMessage` and `watchPaths`;
  - Stop/SubagentStop: `additionalContext` (2.1.163).

  Brief: add `sessionTitle`, `reloadSkills`, `initialUserMessage`, `watchPaths`, `systemMessage` and `continue`/`decision` to the never-return list, and test that reply bodies are empty. Evidence: CL-old:2244; hooks.md:1222. (CLO-13)
- **[medium] §A.2; §3.9** - **Model-switch hooks.** 2.1.251 adds `PreModelSwitch`, which can block a switch (a hook canceled at its timeout blocks it), and `PostModelSwitch`. Brief: hook `PostModelSwitch` with an empty 2xx to track the current model, and add `PreModelSwitch` to the never-hook list. Evidence: CL-old:162; hooks.md:904. (CLO-11)
- **[medium] §A.2; §5.5** - **Resume cost fields.** Since 2.1.251, SessionStart on resume or fork carries `seconds_since_last_response`, `context_tokens`, `prompt_cache_likely_expired` and `estimated_cache_write_usd`. Brief: §5.5 uses them for the move/resume cost warning, reads them only and returns nothing. Evidence: CL-old:162; hooks.md:1322. (CLO-12)
- **[medium] §A.2; §10.2 S9** - **Invalid replies.** An invalid PermissionRequest or PreToolUse answer used to leave background sessions waiting silently; since 2.1.248 the agents row names the hook. A non-empty 2xx body that is not a JSON object counts as invalid. Brief: test every non-empty bridge reply against the schema with fixtures. Evidence: CL-old:260; hooks.md:986. (CLO-14)

#### §8 UI (Plan pane, Tasks pane, cards, modes)
- **[medium] §8.1 Plan pane; §A.2; Appendix B.2** - **Task tools off by default.**
  - 2.1.233 removed the task tools (TaskCreate/Get/Update/List, TodoWrite) on Opus 4.8, Sonnet 5, Fable 5, Mythos 5 and newer. Since 2.1.268 they are offered only on Claude 3.x, Opus 4.0-4.7, Sonnet 4.0-4.6 and Haiku 4.5.
  - Opt-in: `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`, `--allowedTools` or `--tools`.
  - Background and cloud sessions get the tools on every model. `CLAUDE_CODE_ENABLE_TASKS=0` gives the legacy TodoWrite instead.
  - Brief:
    - Show the checklist only when TaskCreated, TaskCompleted or TaskUpdate actually arrive; otherwise show an empty state. Expect it empty in PTY sessions on current models and filled under `--bg`.
    - Monolith adds no opt-in by itself. The variable comes only from the user's allowlist or settings.
    - B.2: `CLAUDE_CODE_ENABLE_TASKS` is a user preference that the allowlist must be able to re-add.
  - Evidence: CL-old:705; GH-CL:5150; tools-reference.md:630, 632, 637, 641, 643; interactive-mode.md:724; hooks.md:2740, 2795; env-vars.md:303. (CLO-20)
- **[medium] §8.5; §A.2** - **Subagent defaults.** Subagents run in the background by default (2.1.198). Fork subagents are on by default and non-teammate spawns go to the background (2.1.232). Nesting depth defaults to 3 (2.1.219). Brief: expect live subagents after Stop, map `agent_type` `fork`, and render a tree at least 3 levels deep. Evidence: CL-old:1543, 1001. (CLO-19)
- **[medium] §8.5** - **Stop chord.** Ctrl+X Ctrl+K stops background agents (2.1.196). It must be pressed twice within 3 s, and it also turns off artifact auto-replies. Brief: send it twice within 3 s, only at the session prompt and never in the agent list, and note the side effect. Evidence: CL-old:1596; interactive-mode.md:22. (CLO-60)
- **[medium] §8.4; §9.2** - **Hidden characters.** Since 2.1.223, CLI prompts no longer let tabs or invisible Unicode hide part of a command. Brief: approval cards make invisible characters visible; add hostile fixtures for them. Evidence: CL-old:890. (CLO-62)
- **[low] §6.3; §8.3** - **Mode names.** Since 2.1.200 the `default` mode is labeled Manual, and `manual` is accepted as an alias. Brief: treat them as the same mode. Evidence: CL-old:1497. (CLO-70)

#### §5 / §9 / §3.2 / Appendix B Profiles, security, environment
- **[medium] §5.1** - **Short TMPDIR.** A deep `CLAUDE_CODE_TMPDIR` broke cross-session messaging (2.1.162) and Unix-socket tools (2.1.161). Brief: keep the path short, and test it in S3. Evidence: CL-old:2039. (CLO-38)
- **[medium] §5.7** - **Concurrency fixes.** 2.1.259 fixed concurrent sessions reverting each other's `.claude.json` changes. Credential-store races were fixed in 2.1.211 and 2.1.248, including mass logout after wake. Brief: cite the fixes, keep the per-profile cap as a safeguard, and add a sleep/wake check to U4. Evidence: CL-old:7, 1218. (CLO-36)
- **[medium] §9.4** - **Write access.** An unwritable config dir makes the CLI fall back to in-memory config (2.1.162). A ReadOnly `daemon` dir broke the Windows background daemon (2.1.176). Brief: under the protected DACL, keep the user's full write access and never set ReadOnly. S3 verifies writes. Evidence: CL-old:2026, 1857. (CLO-37)
- **[medium] Appendix B.2; §5.6** - **Transcripts.** Sessions launched from a shell that had inherited Claude Code variables saved no transcripts (fixed in 2.1.170). Since 2.1.217 the CLI warns when an inherited variable turns saving off. Brief: stripping these variables also protects history; Phase 2 asserts that the `.jsonl` appears after the first turn. Evidence: CL-old:1922. (CLO-32)
- **[medium] §9.3; Appendix B.7** - **MCP server env.** Since 2.1.154, stdio MCP servers receive `CLAUDECODE=1` and `CLAUDE_CODE_SESSION_ID`. Brief: the B.7 warning applies to `monolith.exe` only. Never authorize by `CLAUDE_CODE_SESSION_ID`; use the token. Evidence: CL-old:2168. (CLO-33)
- **[medium] §3.2** - **Links.** Since 2.1.202 the `auth login` sign-in URL is a single OSC 8 hyperlink, and `file:///C:/` links appear since 2.1.160. Brief: show the OSC 8 target URL, and route `file:` links to Files or VS Code. Evidence: CL-old:1478. (CLO-61)
- **[medium] §3.2** - **`claude mcp list`.** Older versions could spawn `.mcp.json` servers that a repo had self-approved, or print secrets. "Pending approval" is shown since 2.1.154/2.1.196, and secrets are redacted since 2.1.161. Brief: run it only at the gate version, parse it tolerantly, and never log it. Evidence: CL-old:1586. (CLO-68)

#### §4.4 / §10.1 Structured mode and `-p`
- **[medium] §4.4; §10.1** - **Managed settings under `-p`.** `-p` cannot show the approval dialog, so approval-requiring server-managed settings apply for that run without one; before 2.1.207, `-p` also recorded consent. Brief: note in S3 and the structured-mode ADR that on Team/Enterprise profiles `-p` runs org hooks and env without a dialog. Evidence: CL-old:1346; server-managed-settings.md:365. (CLO-25)
- **[medium] §4.4** - **Trust under `-p`.** Since 2.1.218, agent-file hooks need prior trust. Since 2.1.238, a project `.mcp.json` `headersHelper` and inline agent MCP servers need trust even under `-p`. Brief: re-verify in S5 which items still run untrusted. Evidence: CL-old:566. (CLO-66)

#### Other sections (§A.4, §12.7, §A.7, §A.8, §A.12, §0.2)
- **[medium] §A.4; §12.7** - **Validate output.** 2.1.259 adds `claude plugin validate --json`. Brief: the check script parses the JSON report instead of the text. Evidence: CL-old:6. (CLO-43)
- **[medium] §A.7** - **OSC 7501 for background sessions.** The docs still say a background session does not report OSC 7501, even while attached. A 2.1.326 fix, however, mentions "no status for background sessions opened with `claude agents`, `claude attach` or `--resume`". Brief: keep the statement and add a [verify]. S1 checks whether an attached or resumed background session emits OSC 7501. Evidence: terminal-config.md:128; CL-new:791. (GAP-CLO-06)
- **[medium] §A.8; §3.10** - **`claude agents` side effects.** It shows a trust prompt in untrusted dirs (2.1.225). The `CI` env var used to skip that prompt (fixed in 2.1.248). Before 2.1.257, `--json` could switch the terminal to raw mode. Brief: run it with piped stdio and no console, from a fixed cwd [needs CLI], and consider removing `CI` from the child env. Evidence: CL-old:836, 85. (CLO-50)
- **[low] §0.2** - **Workflow size.** "Dynamic workflow size" is an advisory guideline, not a cap (2.1.202). The default is medium since 2.1.219, and setting `workflowSizeGuideline` in a settings file hides the row. Brief: call it an advisory size guideline. Evidence: CL-old:1471. (CLO-21)
- **[low] §A.12** - **Not found (slice artifact).** None of the later gates (2.1.261-2.1.326) appear in this slice. That is expected: all of them were confirmed in the later slices (GAP-CLO-01 to 05 and 08, with GAP-CLO-07 qualifying one), so no change is needed. The only "auth status" hit in this slice is a cosmetic rename. Evidence: CL-old:1210. (CLO-04)

### Needs CLI or spike
- **[high] §6.6; §10.2 S9; §9.3** - **S9: background env.** A background session takes its env from the supervisor plus a few variables from the dispatching shell, so `MONOLITH_*` (the bridge token) and `OTEL_*` may not reach it. Related fixes: an `ANTHROPIC_*` leak between sessions (2.1.174) and a stale Windows daemon PATH (2.1.203). S9 records which variables arrive and starts supervisors only from a clean env. Write an ADR for tokens that are not kept in files. Evidence: CL-old:1872; agent-view.md:693. (CLO-46)
- **[high] §6.4; §A.1; §10.2 S9** - **S9: runtime dir.** Background sessions carry `--settings` and `--plugin-dir` and keep their flags across retire and wake (2.1.169). A missing `--settings` file stops the CLI. §6.4: keep `runtime/<session-id>/` while `agents --json --all` lists the session as background, and test respawn in S9. Evidence: CL-old:1949; agent-view.md:777. (CLO-47)
- **[high] §A.1; §A.9** - **S1/S2: renderer restart.** Accepting the fullscreen offer, or running `/tui`, relaunches the CLI. 2.1.234 fixed the loss of permission mode, rules, model and effort, but whether `--plugin-dir` and `--settings` survive is unknown. Run `/tui` both ways and record the PID, `SessionStart` and whether the bridge survives. Evidence: CL-old:654. (CLO-55)
- **[high] §6.7; §3.10** - **S3: worktree trust.** Nested git repos need their own trust (2.1.232), trust names the repo root (2.1.218), and "Always allow" saves at the repo root (2.1.211). If each in-repo worktree asks for trust, default to the out-of-repo location. Evidence: CL-old:725. (CLO-65)
- **[medium] §6.5; §10.2 S9** - **S9: process tree.** On Windows the daemon starts through PowerShell, preferring PowerShell 7 since 2.1.212. Background shells are handed off instead of killed (2.1.196). There are also bg-pty-host processes and a pre-warmed worker. Map the tree in Process Explorer, kill Monolith, see what survives, then set breakaway. Evidence: CL-old:1174, 1603, 556. (CLO-49)
- **[medium] §10.2 S1** - **S1: sync output.** The CLI turns on sync output and mouse tracking only on terminals it detects (2.1.200, 2.1.172). `CLAUDE_CODE_FORCE_SYNC_OUTPUT=1` forces sync output when the capability probe gets no reply. Record whether DEC 2026 and mouse tracking are on in Monolith's ConPTY; if not, test `FORCE_SYNC_OUTPUT`. Evidence: CL-old:1908; env-vars.md:314. (CLO-58)
- **Spike work routed by the deltas above:**
  - S1: renderer matrix and full repaint (CLO-54); background OSC 7501 (GAP-CLO-06).
  - S2: the signal for the Fable prompt (CLO-40); mid-turn dialog signals (CLO-42); empty `ANTHROPIC_CUSTOM_HEADERS` (CLO-30).
  - S2/S3: timing, OSC 7501 and `waitingFor` of the managed-settings dialog (CLO-24, CLO-08).
  - S3: `--disallowedTools` path form (CLO-26); project `env` redirect case (CLO-29).
  - S6: `OTEL_LOG_RAW_API_BODIES` off value and user-settings endpoint override (CLO-17).
  - S9: whether `/background` gains the task tools (CLO-20).
  - U2: LSP dialog (CLO-41).
  - Needs CLI: piped `agents --json` (CLO-50).

### Confirmed
- **§A.12 / §A.3 feature gates:** all hold.
  - `MessageDisplay` 2.1.152. The hooks reference gives no minimum version, so the CHANGELOG is the only source (CLO-01, GAP-CLO-09).
  - The doctor "Organization policy" line, 2.1.261; `/status` shows it too (GAP-CLO-01).
  - `auth status` `configDirectory`, 2.1.268 (GAP-CLO-02).
  - Mods, 2.1.287 (GAP-CLO-03).
  - OSC 7501, 2.1.295 (GAP-CLO-04).
  - The OSC 7501 fixes in 2.1.326 (GAP-CLO-05). Optional: add the 2.1.326 fix for a stale "finished" status after idle compaction (CL-new:791).
  - `loginExpiresAt`, 2.1.318, together with `credential_expires_at` in `-p` JSON (GAP-CLO-08).
- **§A.13:** `--forward-subagent-text` arrives in 2.1.211. A matching `CLAUDE_CODE_FORWARD_SUBAGENT_TEXT` env var exists, but Appendix B strips it, so use the flag. Depth 2+ forwarding arrives in 2.1.219, keyed by the spawning Agent `tool_use` id. It needs nesting on: the default depth is 3 since 2.1.219 (CLO-02, CLO-03, GAP-CLO-10, GAP-CLO-11).
- **§A.6:** `OTEL_METRICS_INCLUDE_ENTRYPOINT=true` (2.1.152, off by default) adds `app.entrypoint` (`cli` for interactive sessions) to both metrics and events (CLO-05). A managed OTLP endpoint governs all signals (2.1.217), and server-managed OTEL applies on warm starts (2.1.257), so skip OTEL when managed settings define `OTEL_*` (CLO-18).
- **§A.8:**
  - `--all`, `id` and `state` arrived in 2.1.169, and `waitingFor` in 2.1.162 (CLO-07).
  - The `waitingFor` value list matches the docs exactly. 2.1.212 only regroups waits on sandbox, MCP-input and managed-settings prompts as "Needs input"; the value for the managed-settings prompt is undocumented (CLO-08).
- **§A.2 / §A.1 / §4.2:** Notification `agent_completed`/`agent_needs_input`, 2.1.198 (CLO-09). SessionStart source `fork`, 2.1.214 (CLO-10). Exec-form hooks with an `args` array, 2.1.207 (CLO-44).
- **§A.5 / §11:** statusline `prompt_cache.warm` (2.1.251). It appears after the first API response and excludes subagents (CLO-15).
- **Appendix B.5:** the docs state that `--settings` outranks project local and shared project settings (managed > command line > local > project > user, with `env` resolved per variable), so drop that [verify]. Keep [verify] only for "empty means unset" on `ANTHROPIC_API_KEY`, `_AUTH_TOKEN` and `_BASE_URL`: the docs state it only for provider selection (CLO-31).
- **§9.4:** the `//c/Users/<user>/...` deny form is documented, since Windows paths are normalized to POSIX, so drop [verify syntax]. The denies do not cover commands that read files without naming them, so the S3 leak test is still useful (CLO-64).
- **§5.3:** the keyless Console sign-in signs out every claude.ai login. It is in the CHANGELOG at 2.1.243, while the docs say v2.1.242+ (CLO-35).
- **§3.4 / §8.6:** `autoContinueAtUsageLimit` (2.1.234) is read only from user settings, `--settings` and managed settings, so Monolith's `--settings` must not set it (CLO-39).
- **§A.15 / §3.11:** relayed `SendMessage` messages carry no user authority (2.1.166). Windows has cross-session messaging since 2.1.239. `crossSessionInbound` arrived in 2.1.224, and `--settings` outranks user settings for it (CLO-67).
