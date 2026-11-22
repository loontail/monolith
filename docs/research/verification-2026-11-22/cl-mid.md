## CHANGELOG 2.1.260-2.1.299

This area checked 118 brief claims against the 2.1.260-2.1.299 CHANGELOG slice, using the current docs and the newer CHANGELOG as cross-checks. Results: 27 confirmed, 76 new facts, 9 partially confirmed, 4 not found and 2 that need a spike. No claim was contradicted, and no claim asks to move the ≥ 2.1.327 hard gate. Most deltas are behaviours the brief does not describe yet. The main ones: mod gating hooks now fail closed; `--plugin-dir` code is hot-reloaded; plan mode stops blocking when bypass is available; Enter now changes what gets sent (held-back dialogs, invisible-character stripping, paste marking); and background sessions have their own trust and stop rules. Two items touch the wording of hard constraints: §3.4 needs an exception for terminal-protocol replies, and the §3.2 skip lists must name `.config.json`.

Reference key: `cl` = external/changelog-2.1.260-2.1.299.md, `cl2` = external/changelog-2.1.300-2.1.330.md, `gh` = external/github-CHANGELOG.md, `brief` = brief-2026-11-22.md. Any other file name is under pages/. A bare `:N` means another line in the file named just before it.

### Deltas

#### §3.2 Credentials and profile file rules
- **[high] §3.2, §3.10, §5.1, §5.2, §9.4** (CLM-18) - **Fact:** `.config.json` is the legacy name of `.claude.json` (app state, account details, personal MCP servers). It sits in the config directory, next to a profile's `.claude.json`, and when both exist Claude Code uses `.config.json`. The brief's skip lists, its trust no-write rule and its deny rules name only `.claude.json`. **Change:** add `.config.json`, both per profile and as `%USERPROFILE%\.claude\.config.json`, to the §3.2 lists, the §3.10 no-write rule, the §5.2 never-seed/never-import rule and the §9.4 `Read`/`Edit` deny rules. Dardanus never creates, opens, moves or deletes the file. If both files exist, it shows a profile health warning based on an existence check only, repeats the CLI's own "Two Claude Code config files exist" message (2.1.319+), and leaves the fix to the user. **Evidence:** errors.md:6717, :6720, :6723, cl:41, cl2:1577, cl2:1177, claude-directory.md:11, :265.
- **[medium] §3.2, §9.4** (CLM-91) - **Fact:** since 2.1.287, whole-tool Bash allow rules and allowing hooks prompt for shell writes to files the file tools refuse outright, instead of running them. Those files include the Anthropic profile store and the host credentials file. **Change:** keep the §9.4 deny rules (they add to the CLI's protection). Note that the CLI treats the Anthropic profile store (cf. `%APPDATA%\Anthropic`) as a credential location. **Evidence:** cl:983.
- **[low] §3.2, §9.2** (CLM-90) - Before 2.1.285, `claude mcp list`/`get` printed line breaks and escape sequences taken from MCP server names, which a repository can influence. Treat CLI subcommand output (`claude mcp list`, `auth status --text`) as hostile text before rendering or logging it. **Evidence:** cl:1120.

#### §3.3 Honest identity and Appendix B (child environment)
- **[high] §3.3, Appendix B.2/B.4** (GAP-CLM-01, CLM-101) - **Fact:** no 2.1.260-2.1.299 entry adds, renames or removes a first-party marker. The marker list itself is only partly documented:
  - `CLAUDECODE` and `CLAUDE_CODE_CHILD_SESSION` are documented markers, and IDE extensions also set `CLAUDECODE`.
  - `CLAUDE_AGENT_SDK_CLIENT_APP` is documented as identifying the app in the User-Agent header.
  - `CLAUDE_CODE_ENTRYPOINT` and `TERM_PROGRAM=vscode` appear nowhere in the docs or the CHANGELOG.

  **Change:** mark the list partially confirmed, and cite env-vars and agent-sdk for the documented names. Label the other two as undocumented defensive strips; the `CLAUDE_`/`TERM_PROGRAM` prefix strips still cover them. **Evidence:** env-vars.md:191, agent-sdk__typescript.md:562, monitoring-usage.md:630, cl:1185.
- **[high] Appendix B §2, §4, §7** (GAP-CLM-05) - **Fact:** an interactive `claude` that inherits `CLAUDE_CODE_CHILD_SESSION` treats itself as nested. It saves no transcript and is left out of `--resume`, `--continue`, up-arrow history and `claude agents`. The CLI shows a visible notice about this. The docs offer two fixes: remove the variable, or set `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1`. **Change:** in §7, give this as the reason the strip is required (a leaked marker breaks Dardanus history and resume). Keep FORCE_SESSION_PERSISTENCE on the never-set list, and label that as Dardanus policy, not a docs rule. **Evidence:** errors.md:6045, env-vars.md:225, errors.md:6059.
- **[high] Appendix B.5** (CLM-20) - **Fact, precedence half:** this half of the [verify] holds. The order is managed > `--settings` > project local > shared project > user, resolved per `env` variable. For terminal launches a settings `env` value beats the inherited environment; only Claude Desktop and self-hosted runners let the launch env win. Since 2.1.281 the debug log names the ignored variables. **Fact, empty-value half:** "empty means unset" is documented only for provider selection (`CLAUDE_CODE_USE_*`). Nothing says the same for `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_BASE_URL`. **Gap:** a project-level `apiKeyHelper` (scope "any file", auth rank 4) gets past an `env`-only guard. **Change:**
  - Drop the precedence [verify], and the [verify] for the `CLAUDE_CODE_USE_*` entries.
  - Keep [verify -> S3] for the three `ANTHROPIC_*` entries.
  - Before claiming "a repository cannot switch billing", add handling for project `apiKeyHelper` (at least detect-and-warn) or record it as an open item.

  **Evidence:** settings.md:212, :217, settings-reference.md:2460, :2461, :2462, :5235, env-vars.md:105, cl:1650, authentication.md:272, :273, :286.
- **[medium] §3.3, Appendix B.2, B.5** (CLM-22) - **Fact:** 2.1.271 names `ANTHROPIC_UNIX_SOCKET` as a way to route Claude Code through a third-party local proxy, treated like a custom gateway. The parent-env prefix strip removes it, but a repository's settings `env` could still set it. **Change:** add it to the §3.3 no-local-proxy rule and to the B.5 `--settings` guard, and verify that an empty value counts as unset. **Evidence:** cl:2218.
- **[medium] Appendix B §2, §4** (GAP-CLM-07, GAP-CLM-08, GAP-CLM-10) - **Fact:** three markers the brief names are undocumented:
  - `CLAUDE_AGENT_SDK_VERSION`: the docs name only `_CLIENT_APP`, `_DISABLE_BUILTIN_AGENTS` and `_MCP_NO_PREFIX` in this family.
  - `CLAUDE_CODE_ENTRYPOINT`: only the opt-in OTel attribute `app.entrypoint` (2.1.152) is documented.
  - `TERM_PROGRAM=vscode`: the docs say only that `claude` connects automatically in VS Code's integrated terminal, without naming the signal.

  **Change:** keep all three as defensive strips labelled undocumented. Add `CLAUDE_AGENT_SDK_CLIENT_APP` as the documented member that affects identity, and cite `app.entrypoint` as the documented launch-surface signal. **Evidence:** env-vars.md:192, :193, :223, monitoring-usage.md:630, gh:7700, vs-code.md:883.
- **[medium] Appendix B §4** (GAP-CLM-12) - **Fact:** `CLAUDE_CODE_HOST_SCHEDULED_RUN=1` is an SDK host declaration. With it set, Claude Code presents declared turns to the model as scheduled tasks rather than live user input. It is ignored where `CLAUDECODE` or `CLAUDE_CODE_CHILD_SESSION` is set. Setting it would misrepresent who started a turn. **Change:** add it to the never-set list, next to `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST`. **Evidence:** agent-sdk__typescript.md:2555.
- **[medium] Appendix B §2, §7** (GAP-CLM-13) - **Fact:** Claude Code also sets `CLAUDE_CODE_BRIDGE_SESSION_ID` (Remote Control), `CLAUDE_CODE_REMOTE=true` (cloud), `CLAUDE_EFFORT` (Bash and hooks) and `CLAUDE_JOB_DIR` (background sessions). The prefix strip covers them, but the brief does not list them. **Change:** add them to the example list and to the poisoned-parent test fixture. **Evidence:** env-vars.md:222, :381, :452, :457.
- **[medium] Appendix B §3** (GAP-CLM-11) - **Fact:** strikethrough support is detected partly from `TERM_PROGRAM`. Undetected terminals show literal `~~` unless `CLAUDE_CODE_FORCE_STRIKETHROUGH=1` is set (2.1.186+). Whether `TERM_PROGRAM=Dardanus` is detected is not verified. **Change:** list the variable as a candidate allowlisted display variable, next to `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE`, pending an S1 check. **Evidence:** env-vars.md:313.
- **[low] §3.3, Appendix B §4** (GAP-CLM-16) - The CLI's own `x-claude-code-*` gateway hint headers (2.1.273; prompt-id added in 2.1.283) are sent by default on a direct API connection. With a custom base URL they are opt-in via `CLAUDE_CODE_GATEWAY_HINT_HEADERS=1`. Optionally add that variable to the never-set list. **Evidence:** cl:2136, cl:1345, llm-gateway-protocol.md:139.

#### §3.4 Human-initiated input and CLI dialogs
- **[high] §3.4 (hard constraint 4), §A.7** (CLM-33) - **Fact:** interactive Claude Code sends terminal capability queries at startup, and the emulator answers by writing into the PTY: a device-attributes reply (`^[[?1;2c`), color and version replies, and the DEC 2026 synchronized-output probe reply. No user action causes these writes. So the constraint as worded conflicts with normal terminal behaviour, and with §A.7's own "answer the capability probe". Claude Code has also fixed slow or split replies being typed into the prompt (2.1.269, 2.1.271, 2.1.328). **Change:** add a narrow exception. Protocol replies are allowed only in direct answer to a query the child just sent: device attributes, color/version, the mode-2026 probe and the OSC 7501 probe. They are never forwarded from a bridge endpoint, never sent without a query, and never carry user-visible text. Also:
  - List the mode reports the emulator produces from user actions in the pane (focus, mouse, bracketed-paste wrappers) as user-caused.
  - Answer replies promptly and in one write, in Rust.
  - Add a spike that measures reply latency through the webview, IPC and ConPTY.

  **Evidence:** cl:2353, cl:2321, cl:2254, gh:301, env-vars.md:314, brief:93, brief:615.
- **[high] §3.4, §3.10, §4.2, §A.10** (CLM-55) - **Fact:** interactive sessions show a blocking security approval dialog when server-managed settings contain any of these: shell-command settings (`apiKeyHelper`, `statusLine`, `otelHeadersHelper`), sandbox binary or network settings, `env` variables that need approval (such as proxy or base-URL variables), or any hook. Rejecting the dialog makes Claude Code exit. The dialog appears whenever settings are fetched: at the next start, or within an hour inside a running session. A managed `claudeMd` alone no longer triggers it (since 2.1.260). Since 2.1.274 a rejection is reported as OTel `managed_settings_resolved` with `trigger: "refused"` and `error.type: "consent_rejected"`, but not in untrusted folders. Non-interactive runs never show the dialog. **Change:**
  - §3.4: add the dialog to the examples Dardanus never answers.
  - §4.2: when it appears mid-session, show the terminal and block input-box writes.
  - §A.10: treat the resulting exit as a policy outcome, never a crash to retry, with no auto-relaunch.
  - Spike: check whether the dialog fires `Notification` or OSC 7501 Blocked.

  **Evidence:** cl:2749, server-managed-settings.md:98, :326, :328, :332, :334, :336, :365, monitoring-usage.md:1548, :1555, :1565, :1570.
- **[medium] §3.4, §3.5, §8.6, §4.1** (CLM-27) - **Fact:** usage-limit flows now point to `/usage-credits` (2.1.284). The usage-limit wait shows the limit state, a countdown and a usage-credits option as one block under the prompt. A usage-credits consent prompt can also open, for example for Fable models. **Change:** add the usage-credits prompt and the limit-wait block to the dialogs Dardanus never answers and leaves in the terminal. Never offer "usage credits" as a Dardanus action. **Evidence:** cl:1283, cl:1290, cl:1455.
- **[medium] §3.4, §3.11, §4.2** (CLM-48) - **Fact:** before 2.1.285, a reply sent from `claude agents` to a background session that was waiting on a permission prompt could approve the pending command. Text sent to a session that is waiting on a dialog can act as an answer. **Change:** apply the input gate to attach PTYs too. Never write input-box text while `claude agents --json` reports `waitingFor` or OSC 7501 reports Blocked. **Evidence:** cl:1160.
- **[low] §4.2, §A.4** (CLM-102) - When Claude writes a mod into the session's `dev-mods` folder, the TUI asks whether to enable hot reloading (2.1.295 stopped it repeating every turn). Treat this as another CLI dialog Dardanus never answers. **Evidence:** cl:341, plugins__mods__create.md:36.

#### §3.7 Flags and §9 permission modes
- **[high] §3.7, §9, §8.3, §A.1** (CLM-17) - **Fact:** in an interactive terminal session where bypass permissions is "available", plan mode does not enforce its blocks. Edits and shell commands Claude attempts while planning run with no prompt. Only explicit ask rules, deny rules and critical-path `rm`/`rmdir` still apply. Writes to protected paths are allowed in that state, and those include the session's `--plugin-dir` and its `--settings`/`--mcp-config`/`--agents` files. Bypass becomes available with any of:
  - `--permission-mode bypassPermissions`;
  - `--dangerously-skip-permissions`;
  - `--allow-dangerously-skip-permissions` (adds the mode to the cycle without switching to it);
  - `defaultMode: "bypassPermissions"` in user, `--settings` or managed settings (project and local settings have no effect).

  2.1.299 added a one-time note for this state; its text is undocumented. `-p`, SDK and VS Code sessions keep the plan-mode blocks. **Change:**
  - Pass any of the three flags only on an explicit per-session opt-in. Never pass the `--allow-` flag by default.
  - Never write `bypassPermissions` as `defaultMode` in the generated `--settings`.
  - The opt-in UI must warn that plan mode stops blocking, and that the bridge plugin folder and the settings file become writable.
  - Keep the §9.4 deny rules over `runtime/<session-id>/`. They cover the file tools and Bash commands the CLI can analyze, not every shell command.
  - The profile's own user settings can also make bypass available, so show the session's actual `permission_mode` from the hook input instead of assuming the mode.

  **Evidence:** cl:13, permission-modes.md:688, :181, :762, :795, :810, :690, :30, :71, cli-reference.md:66, permissions.md:364, settings-reference.md:1232.
- **[medium] §3.7, §6.6** (CLM-47) - **Fact:** before 2.1.293, background sessions ignored bypass consent that was saved only in `.claude/settings.local.json` or a `--settings` file. They now ask first, and a session that ignores bypass shows a notice. 2.1.290 also stopped respawned workers honoring `--allow-dangerously-skip-permissions` without the disclaimer having been accepted. **Change:** for background-hosted sessions, consent written into Dardanus's `--settings` is not enough. The CLI shows its own consent dialog, and the user answers it in the terminal. **Evidence:** cl:453, cl:700.

#### §4.2 Input gate, sending and interrupt
- **[high] §4.2 (Input gate, Sending)** (CLM-28) - **Fact:** while the TUI prompt box holds unsent text, Claude Code can hold back a question or permission prompt without showing it. Related fixes, all inside the gate:
  - before 2.1.299, Enter could answer such a held prompt;
  - before 2.1.318, keys typed just before a slow prompt appeared could answer it;
  - 2.1.325 holds a background MCP task's question until the draft is sent or cleared.

  The Notification types `permission_prompt` and `elicitation_*` fire only after about six seconds without typing, and each keystroke defers them. PermissionRequest is the immediate signal. Sandboxed network-request prompts fire no PermissionRequest at all. **Change:**
  - Document the hold-back, and never lower the gate below 2.1.318 without re-solving it.
  - Base the pre-Enter re-check on PermissionRequest (plus PreToolUse for AskUserQuestion/ExitPlanMode, and Elicitation) and OSC 7501, not on Notification types.
  - If the re-check fails after the text write, write no Enter, leave the TUI prompt as it is, and show the terminal.

  **Evidence:** cl:93, gh:1696, gh:1027, hooks.md:2597, :2167, :2169, brief:122, brief:646.
- **[high] §4.2 (Sending)** (CLM-29) - **Fact:** on Enter, Claude Code strips invisible Unicode (tag, bidi, zero-width and format characters) from the prompt and from collapsed pastes. It keeps Persian/Indic joiners and the selectors inside emoji sequences. This arrived in 2.1.277; 2.1.280 fixed the Windows repaint and stopped it removing ZWNJ. Since 2.1.316 a plain prompt is sent cleaned on the first Enter, while a prompt that would begin with `/` is put back for review. There are three outcomes:
  - the notice with an empty box: the cleaned prompt was sent;
  - the notice with the text still in the box: nothing was sent;
  - "review and press Enter to send": nothing was sent.

  **Change:**
  - Flag or strip these characters in Dardanus's input box before writing.
  - Before the `UserPromptSubmit` mismatch check, normalize both sides: strip the characters, expand pastes and ignore `<pasted_content id=…>` lines.
  - If no `UserPromptSubmit` follows Enter, tell the user the prompt is waiting for review in the terminal. Never write a second Enter.

  **Evidence:** cl:1890, cl:1723, cl:1724, cl2:1880, interactive-mode.md:620, :624, :625, :627, hooks.md:1548.
- **[high] §4.2 (Sending), §8.1 (line comments), §10.2 S1** (CLM-30) - **Fact:** a paste of more than 800 characters or more than three lines collapses to `[Pasted text #N]`. Where marking is active, Claude sees that content as pasted, and follows instructions inside it only where the typed message asks it to. Marking is flag-gated and can be missing, for example in the first session after an install. Since 2.1.328 it also works with telemetry or feature flags off. Mis-marking was fixed in 2.1.290, 2.1.292 and 2.1.293. `UserPromptSubmit.prompt` carries collapsed pastes expanded in place and wrapped in `<pasted_content id=…>` lines. Sent as bracketed paste, compiled line comments and templates would reach Claude as reference text rather than as the user's instructions. **Change:**
  - Send what the user wrote or chose as an instruction as typed text: the draft, compiled line comments and chosen templates.
  - Send only reference material (file excerpts, diagnostics) as bracketed paste, always together with typed text that says what to do with it.
  - Account for the wrapper lines in the delivery check.
  - Add S1 checks: typed text over 800 characters arrives with no `<pasted_content` lines; record whether a short bracketed paste is marked.

  **Evidence:** terminal-config.md:334, :340, hooks.md:1548, gh:416, cl:458, cl:518, cl:694, cl:1802, cl:1468.
- **[medium] §4.2, §7 (Terminal), §10.2 S1** (CLM-31) - **Fact:** before 2.1.282, multi-line pasted text was submitted line by line once the terminal's bracketed paste mode had been reset mid-session. Separately, long pastes in terminals without bracketed paste lost all text after an invisible control character (fixed 2.1.299). **Change:** track DECSET/DECRST 2004 in the Rust PTY parser, and wrap text in paste markers only while mode 2004 is on. Otherwise keep the draft and show the terminal. **Evidence:** cl:1468, cl:79.
- **[medium] §4.2 (Sending), §A.2** (CLM-49) - **Fact:** since 2.1.299, `UserPromptSubmit` runs before a skill or custom slash command expands, so a hook that blocks the prompt also stops the command's embedded shell commands. **Change:** in S2, record `UserPromptSubmit.prompt` for a typed slash command and a skill, so the delivery check compares against the right form (raw or expanded). **Evidence:** cl:169.
- **[medium] §4.2, §10.2 S1** (CLM-94) - **Fact:** since 2.1.260, commands at the `!` bash-mode prompt run outside the sandbox even in strict sandbox mode. **Change:** before the user sends it, mark a draft that starts with `!` as "runs a shell command outside the sandbox". **Evidence:** cl:2753.
- **[medium] §4.2 (Interrupt), §8.7** (CLM-37) - **Fact:** since 2.1.281, when an agent-panel row is selected, Esc deselects the row instead of interrupting the turn. **Change:** after sending Esc, confirm the turn ended (Stop, OSC 7501, or `turn.complete` with isAborted). If it did not, show the terminal; never send a second Esc automatically. **Evidence:** cl:1619.
- **[low] §4.2, §9.2** (CLM-32) - Before 2.1.277, the TUI crashed ("unrecoverable interface error") when prompt text contained terminal color codes. Strip ESC and other C0/C1 controls, except tab and newline, from input-box text before writing it. **Evidence:** cl:1852.
- **[low] §4.2** (CLM-80) - On Windows, interactive `claude` with piped or redirected input hung or crashed; since 2.1.287 it says why and exits. Never spawn the TUI with redirected stdin, and fake-claude tests must not mimic that. **Evidence:** cl:961.

#### §5 Profiles and the identity check
- **[high] §5.3** (CLM-03) - **Fact:** up to 2.1.285, `claude auth status` reported a Console sign-in's stored API key as `authMethod` `claude.ai`; since 2.1.286 it reports `api_key`. The documented values are `none`, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper` and `third_party`. The docs do not say which value a keyless Console sign-in (an Anthropic profile) reports. **Change:** state that the `claude.ai` check is meaningful only on 2.1.286 or later, which the ≥ 2.1.327 gate covers, and run the version gate before the identity check. List the six values; every value except `claude.ai` refuses the launch. Optionally add a [verify] for the Anthropic-profile value. **Evidence:** cl:1010, cl:1024, cli-reference.md:27, authentication.md:123, brief:159, brief:646.
- **[high] §5.3, §5.2, §A.12 (gate rationale)** (CLM-23) - **Fact:** `claude auth status` and other short commands can run the CLI's own token refresh. Cutting that refresh short caused sign-outs and lock waits, fixed in 2.1.282, 2.1.285, 2.1.301, 2.1.314, 2.1.317 and 2.1.325, all inside the gate. The 2.1.289 revert is tagged [VSCode] and is not CLI evidence. This does not breach hard constraint 2: the CLI refreshes its own login, and Dardanus still never reads credential files. **Change:** after "Before every launch, run `claude auth status`", add:
  - never kill it on a timeout: use a generous timeout and show "checking" until it finishes;
  - never run it inside a kill-on-close Job Object or from a quit path that would end it mid-run;
  - run at most one short CLI command per profile at a time;
  - reuse one result only across launches with identical spawn env and cwd.

  Name these fixes as part of the reason for the gate, and add a spike on whether an external kill mid-refresh still signs the user out on 2.1.327 or later. **Evidence:** brief:87, brief:159, brief:646, cl:784, cl:1456, cl:1147, cl2:2554, cl2:1785, cl2:1934, cl2:1005.
- **[medium] §5.3, §A.6** (CLM-63) - **Fact:** OTel `claude_code.auth` fires when `/login` or `/logout` completes (2.1.295 fixed it for gateway sign-in), and a user can `/login` to another account inside a running session. **Change:** use the event as a trigger to re-run the §5.3 identity check mid-session, in addition to comparing `organization.id`. **Evidence:** cl:363, monitoring-usage.md:1206.
- **[medium] §5.1, §6.4, §10.2 S3** (CLM-86) - **Fact:** Windows long-path failures also hit temp output paths (PowerShell failed with "Exit code 1" at 260 characters, fixed 2.1.271) and long working folders (PDF reads failed at about 120 characters, fixed 2.1.277). **Change:** keep `CLAUDE_CODE_TMPDIR` short, and include temp-output paths and a long cwd in the S3 MAX_PATH test. **Evidence:** cl:2302, cl:1876.
- **[medium] §5.2 (import), §A.1, §A.10** (CLM-92) - **Fact:** since 2.1.275, the skills and plugins enabled on a claude.ai account sync to terminal sessions signed in with it (opt-outs: `syncClaudeAiSkills` and `syncClaudeAiPlugins`). Since 2.1.273, sign-in also requests plugin access. So every profile receives its account's synced plugins, hooks included, next to the bridge. **Change:** show synced skills and plugins per profile, and expect their hooks to run beside the bridge. The opt-outs are the user's choice; Dardanus does not set them. **Evidence:** cl:1930, cl:2173.
- **[medium] §5.6, §A.11** (CLM-69) - **Fact:** transcripts are not append-only. 2.1.288 fixed resume loading a file cut short while the session rewrote it, and 2.1.274 made corrupted transcripts self-heal. For `-p` and SDK sessions, `CLAUDE_CODE_TRANSCRIPT_LOCAL_GC=1` removes pre-compaction history from files over 5 MB. **Change:** archive with whole-file copies and change detection (size, mtime and hash, including shrink), not by tailing appends. Never set `CLAUDE_CODE_TRANSCRIPT_LOCAL_GC`. **Evidence:** cl:822, cl:2033, env-vars.md:433.
- **[low] §5.3, §A.4** (CLM-15) - 2.1.299 added `$.session.identity()`, but only for mods installed by managed settings. A `--plugin-dir` bridge cannot use it, so §5.3 does not change; just note it exists. **Evidence:** cl:7.

#### §6.5 Process lifecycle (Windows)
- **[high] §6.5, §6.6, §10.2 S9** (CLM-36) - **Fact:** "Ctrl+C twice" exits only a PTY-child (foreground) session. In a PTY running `claude attach <id>`, double Ctrl+C on an empty prompt only detaches, and so do ←, Ctrl+Z, /exit and double Ctrl+D. Detaching never stops a background session. Since 2.1.295 a pending /loop wakeup also survives the double press. A background session ends only through `/stop`, `claude stop <id>` (alias `claude kill`) or Ctrl+X in agent view. **Change:**
  - Limit the §6.5 graceful stop to PTY-child sessions.
  - Stop for a background session runs `claude stop <id>` as a separate process on the user's click, or leaves `/stop` to the user. It never relies on PTY keystrokes.
  - Treat closing the attach PTY as a detach.
  - S9 checks that terminating the attach client inside the Job Object leaves the session running and `claude agents --json` correct.

  **Evidence:** cl:391, cl:276, agent-view.md:258, :260, :790, :140, :158, interactive-mode.md:21.
- **[medium] §6.5 (Graceful stop)** (CLM-35) - **Fact:** since 2.1.280/2.1.281, Ctrl+C or Ctrl+D pressed twice closes an open dialog or picker instead of quitting. With background subagents running, two presses now exit. **Change:** after Ctrl+C twice, check that the process actually exited, then wait and terminate. Send no further keys. **Evidence:** cl:1719, cl:1608, cl:1754.
- **[medium] §6.5, §5.7** (CLM-25) - **Fact:** killing a CLI in the middle of a token refresh had costs: the profile's other processes failed for up to a minute (fixed 2.1.282), lock recovery could hit auth failures (2.1.285), and VS Code/SDK sessions closed mid-refresh could need a new login (2.1.265). **Change:** prefer a graceful exit over Job Object termination. After a forced kill, expect a short refresh-lock wait in the profile's other sessions, and don't report it as a login failure. **Evidence:** cl:1456, cl:1147, cl:2581.
- **[medium] §6.5, §8.2 (Performance)** (CLM-77) - **Fact:** on Windows the CLI's process-liveness check spawns PowerShell processes. On busy machines these were left orphaned until memory ran out (fixed 2.1.299). **Change:** expect helper PowerShell processes in each session's tree. The Job Object contains them; count them in the per-session RSS/CPU figures. **Evidence:** cl:135.
- **[medium] §6.5, §4.2, §10.2 S1** (CLM-79) - **Fact:** the CLI relaunches itself inside its terminal for `/tui`, provider setup and a first gateway sign-in. Before 2.1.288 the keyboard stopped working on Windows after such a restart. **Change:** in S1, run `/tui fullscreen` and `/tui classic` under ConPTY. Check that the relaunched process stays in the Job Object and that input keeps working, and record whether a new SessionStart follows. **Evidence:** cl:857, cl:307, commands.md:158.
- **[low] §6.5** (CLM-78) - Before 2.1.293, stopping a status line, hook or shell command on Windows could kill an unrelated process that had reused the PID. Terminate only through the session's Job Object, never by a stored PID. **Evidence:** cl:465.
- **[low] §7 (`dardanus-relay mcp`), §6.5** (CLM-81) - Since 2.1.296, at Windows shutdown the CLI closes a stdio MCP server's stdin and kills its process tree after 300 ms. `dardanus-relay mcp` must exit within 300 ms of stdin EOF. **Evidence:** cl:243.

#### §6.6 CLI background sessions (S9)
- **[high] §6.6, §10.2 S9, §3.10** (CLM-42) - **Fact:** since 2.1.281, `claude --bg` and session restarts check workspace trust first. Run from a terminal in the session's directory, the CLI shows the normal trust dialog. Where no dialog can appear (a script, or a restart from another directory), it exits with `Workspace not trusted. Run claude in <path> once and accept the trust prompt, then retry.` Trust for the home directory is never saved. On Windows, before 2.1.286, a letter-case mismatch in the trust record caused false refusals. No override is documented for `--bg`. **Change:**
  - Spawn `claude --bg --name <title>` in a visible PTY with cwd set to the session's directory, so the CLI's own dialog can appear. Never answer it.
  - Detect the not-trusted message and tell the user to run `claude` there and accept trust.
  - Treat the home directory as never permanently trusted.
  - Require 2.1.286 or later on Windows.
  - S9 records whether the dialog renders in Dardanus's PTY, and checks that project hooks don't run before trust is accepted.

  **Evidence:** cl:1568, cl:1529, cl:1077, agent-view.md:1071, :519, errors.md:5850, :5853, :5857, :5860, brief:99.
- **[medium] §A.9, §6.6** (CLM-41) - **Fact:** since 2.1.285, `/resume` onto a conversation owned by a running background session moves the current conversation to the background and attaches the PTY to that other session. **Change:** add this to §A.9's in-TUI switches. Detect it through SessionEnd/SessionStart plus `claude agents --json`, and mark the original conversation as Background in the sidebar. **Evidence:** cl:1182, sessions.md:43.
- **[medium] §6.6, §A.8** (CLM-43) - **Fact:** since 2.1.290, `claude attach <name>` and `claude logs <name>` accept part of a session name in place of the id. The shell also has `claude daemon status`, `logs` and `stop --any`. 2.1.293 fixed several of these commands signing the user out when the login had expired or was about to. **Change:** always pass the full session id to `claude attach`, since names match partially. Use read-only `claude daemon status` for S9 supervisor checks. **Evidence:** cl:594, cl:440, agent-view.md:796.
- **[medium] §6.6, §8.5** (CLM-45) - **Fact:** the supervisor stops the process of a background session that is finished or waiting and has been unattached for about an hour. The session resumes on attach or reply, and Ctrl+T pins it. 2.1.265 fixed sessions retired mid-turn and 2.1.290 fixed "no saved transcript" after cleanup. While the process is stopped, that session's hooks, mod and statusline go silent. **Change:** show such a session as "sleeping" from `claude agents --json`, not as a channel failure, and expect a resume SessionStart when the user attaches. **Evidence:** agent-view.md:847, cl:2583, cl:699.
- **[medium] §4.4, §6.6, §A.1** (CLM-46) - **Fact:** 2.1.281 forwards `--setting-sources` to spawned sessions, and agent view passes every configuration flag through to the sessions it dispatches. The sources don't say whether `--settings` and `--plugin-dir` carry over when a running PTY session moves to the background with `/background` or ←. **Change:** in S9, verify that the bridge keeps working after `/background`, after ←, and after a `claude agents` dispatch. **Evidence:** cl:1569, agent-view.md:756.
- **[low] §6.7, §10.2 S9** (CLM-87) - Windows drive-letter case broke trust records (`--bg` refusals, fixed 2.1.286) and VS Code project-scope plugins (fixed 2.1.295). Normalize drive-letter case in every cwd and path passed to `claude`. **Evidence:** cl:1077, cl:357.

#### §8 UI (Plan pane, Tasks pane, modes, usage)
- **[medium] §8.1 (Plan pane), §A.2, Appendix B** (CLM-52) - **Fact:** the brief's "absent when the Task tools are off" holds, but the tools are now off by default on current models:
  - 2.1.233 removed them from Opus 4.8, Sonnet 5, Fable 5, Mythos 5 and newer;
  - 2.1.268 limited them to Claude 3.x, Opus 4.0-4.7, Sonnet 4.0-4.6 and Haiku 4.5;
  - the default model is Opus 5.5, so an ordinary PTY session sees no TaskCreated, TaskCompleted or TaskUpdate.

  Sessions can opt in with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (Appendix B step 2 strips an inherited one), a `--settings` `env` entry, a Task tool named in `--allowedTools`, or the tools listed in `--tools`. Background and cloud sessions always have the tools. **Change:**
  - Make the checklist optional, with a note when the model has no task tools.
  - Record the default-off rule in §A.2.
  - Offer the opt-in only as a user choice, preferably through the per-session `--settings` `env`.
  - §10.5 3a needs no change.

  **Evidence:** cl:2469, gh:6149, tools-reference.md:630, :632, :637, :641, :643, :650, hooks.md:2740, :2795, interactive-mode.md:724, model-config.md:499, agent-view.md:276, brief:664.
- **[medium] §8.3, §8.2, §A.9, §4.4** (CLM-53) - **Fact:** interactive terminal sessions start in `auto` when no permission mode is configured: from 2.1.283 on third-party providers or with telemetry off, and from 2.1.284 on every plan and provider. They fall back to Manual where auto mode is unavailable. `-p` defaults to `default`; the auto start that 2.1.285 brought to some `-p` setups ended in 2.1.302. **Change:** in the New-session dialog, show `auto` as the CLI default for PTY sessions unless `permissions.defaultMode` or `disableAutoMode` says otherwise. In structured `-p` mode, keep passing `--permission-mode` explicitly. **Evidence:** cl:1303, permission-modes.md:86, :88, :132.
- **[medium] §8.5** (CLM-38) - **Fact:** confirmed that Ctrl+X Ctrl+K stops all background subagents and must be pressed twice within 3 seconds (2.1.290 shows the shortcut in background agents' permission prompts). It also turns off artifact auto-replies for the rest of the session. The key is the action `chat:killAgents`, which a user can rebind or unbind. **Change:** drop the [verify] and note the side effect. If the profile's `keybindings.json` rebinds or unbinds `chat:killAgents`, hide or disable the button. **Evidence:** cl:714, cl:1484, interactive-mode.md:22.
- **[medium] §8.5, §6.6** (CLM-39) - **Fact:** in agent view, Ctrl+X twice deletes a session, and on a group header it deletes the whole group. A 2.1.290 fix shows focus could land on such a header. **Change:** send the stop chord only while the PTY is known to be at the chat prompt, never in agent view. **Evidence:** cl:648, agent-view.md:626.
- **[medium] §A.2, §8.5** (CLM-75) - **Fact:** since 2.1.290, an in-process teammate's `agent_id` in Agent results is its agent ID, and its `name@team` address moved to `teammate_id`. TeammateIdle no longer fires from a teammate's subagents or forks. **Change:** key teammates by `agent_id`, and keep `teammate_id` as a display label in the subagent tree. **Evidence:** cl:741.
- **[medium] §11, §4.3, §8.6** (CLM-67) - **Fact:** since 2.1.299, an interactive conversation of 200K+ tokens left idle for about 54 minutes is compacted automatically before its prompt cache expires. This spends tokens and fires PreCompact/PostCompact with trigger `auto`, with no user action. `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` and `idleCompaction: false` control it. **Change:** don't count these compactions as user activity, and avoid racing Dardanus's idle auto-stop against them. Never change `idleCompaction` for the user. **Evidence:** cl:4, cl:5, settings-reference.md:2545.
- **[low] §A.5, §8.6** (CLM-66) - Before 2.1.299, the status line could show more than 100% used. Clamp the displayed `five_hour`/`seven_day` `used_percentage` to 0-100. **Evidence:** cl:62, statusline.md:378.
- **[low] §8.1 (Attach as context), Appendix B.3** (CLM-68) - `CLAUDE_CODE_DISABLE_FILE_MENTIONS=1` (2.1.299) makes `@` mentions path-only. A user who wants that needs the variable through the per-profile allowlist. **Evidence:** cl:3, env-vars.md:260.
- **[low] §10.5 3a, §8.5** (CLM-93) - Since 2.1.285, `/tasks` folds Claude Code's own background work into one "System tasks" row. Define how the 3a count comparison treats it. **Evidence:** cl:1198.

#### §A.1 Bridge plugin files
- **[high] §A.1, §A.4, §9.4, §6.4, Appendix B step 3** (CLM-16) - **Fact:** in interactive sessions, Claude Code watches a `--plugin-dir` folder and hot-reloads the hooks module on any file change. Mod code runs outside any sandbox, and the folder is a protected path. The 2.1.299 sandbox-write fix does not help on native Windows, which has no sandbox. Protected-path writes are allowed in bypassPermissions, while the §9.4 deny rules hold in every mode and cover redirect targets. In interactive `--plugin-dir` sessions the CLI also writes `.claude-plugin/types/` into the folder, plus a root `tsconfig.json` if the mod has none; 2.1.295 stopped this only for `-p` and SDK sessions. `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` (2.1.287+) turns reloading off. **Change:**
  - Record that `<runtime>\plugin` is live code.
  - Add `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` explicitly in step 3, because step 2 strips `CLAUDE_*`.
  - Exclude the generated type files and `tsconfig.json` from any hash or read-only scheme, or confirm that scheme in a spike first.
  - Keep the deny rules over `runtime/`, and don't rely on the sandbox fix.

  **Evidence:** cl:29, cl:352, cl2:1430, plugins__mods__create.md:246, :266, :276, env-vars.md:368, permission-modes.md:765, :795, :30, permissions.md:316, sandboxing.md:13, :44.
- **[medium] §A.1** (CLM-50) - **Fact:** when two enabled plugins share a manifest name, only one registers its hooks.json hooks and only one loads a hooks module. A managed copy wins; otherwise the first one loaded wins. 2.1.296 added a `/plugin` note for this case. **Change:** give the generated plugin a name that won't collide, for example `dardanus-bridge-<8-char-id>`. Treat the notes "Its hooks module does not load" and "Its hooks.json hooks do not run" as a bridge failure. **Evidence:** cl:200, plugins__loading.md:437, :439.
- **[medium] §A.1** (CLM-51) - **Fact:** plugin hook timeouts cannot raise the 1.5 s SessionEnd budget, but `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS` overrides it. Since 2.1.268 that value also becomes the timeout of every hook without its own. Per-hook timeouts in settings files can raise the budget up to 60 s; whether `--settings` counts as such a file is not stated. **Change:** reword the budget rule accordingly. Acknowledging at once remains the better design. **Evidence:** cl:2452, hooks.md:3711, :3712.
- **[low] §A.1 (SessionStart exec relay), §4.2** (CLM-95) - Output printed by a SessionStart hook enters the conversation, and while SessionStart hooks run the TUI queues any submitted prompt. The relay must write nothing to stdout and return at once. **Evidence:** cl:1857, cl:2257.

#### §A.2 and §A.4 Hooks and the mod bridge
- **[high] §A.4, §3.9, §4.2 (every channel optional)** (CLM-13) - **Fact:** since 2.1.299, an action a plugin hook can block is refused, not let through, when the hook "cannot be handed them or cannot hand back its answer". A tool that already ran then has its result withheld. Of the events the bridge hooks, `tool.call`, `prompt.submit` and `agent.spawn` are gating sites, and so is `tool.run` (2.1.326+) if it is added. An ordinary hook throw, timeout (10 s) or wrong-shape result before `next` is still skipped, and the action goes on. All installed mods share one worker thread; after three crashes that cannot be traced to one mod, every non-built-in mod is unloaded. Settings HTTP hooks stay non-blocking unless `onFailure: "block"` is set. **Change:**
  - Record the fail-closed risk in §A.4.
  - Take tool calls from settings HTTP `PreToolUse`/`PostToolUse`/`PostToolUseFailure`.
  - Take prompts from `UserPromptSubmit`.
  - Take subagent starts from `SubagentStart`, `background_tasks` and OSC 7501.
  - Limit the mod to non-gating events (`turn.*`, `session.*`).
  - If a gating hook is kept, the check script must expect `gating hook without .catch` / `gatingHooks`. The bridge must never add a `.catch` that returns a refusal, because that would be an app-chosen decision.

  **Evidence:** cl:1, cl:153, cl:544, plugins__mods__events.md:290, :442, :444, :445, plugins__mods__reference.md:57, :60, :84, :165, plugins__cli-reference.md:686, plugins__mods__create.md:299, plugins__mods__troubleshoot.md:157, plugins__mods__admin.md:444, hooks.md:940, :983.
- **[medium] §A.4, §8.5** (CLM-08) - **Fact:** `agent.spawn` now also fires for agent-team teammates (2.1.289, with `e.isTeammate`) and for workflow agents, with their run and index (2.1.292). 2.1.289 also gave an agent one id across plugin hook events. **Change:** when counting, split subagents, teammates and workflow agents, skip `e.resume`, and join on the shared agent id. **Evidence:** cl:797, cl:493, plugins__mods__reference.md:165.
- **[medium] §A.4 (allowed API calls), §8.5, R6** (CLM-09) - **Fact:** `$.agent.list()` returns the session's subagents and teammates with a status of pending, running, waiting, idle, completed, failed or killed (idle and waiting since 2.1.289). It is not on the brief's allowed-API list. **Change:** consider adding read-only `$.agent.list()` as the live-count source, read on the existing `$.clock.every` flush. Keep the rule of never counting from Start/Stop pairs. **Evidence:** cl:797, plugins__mods__reference.md:242.
- **[medium] §A.4** (CLM-10) - **Fact:** since 2.1.299, `turn.start` also fires for subagent and teammate turns, with `e.agentId` absent only on the main loop. `turn.complete` also fires for subagent turns, with `e.agentId` set. **Change:** derive main-session turn state only from `turn.start` and `turn.complete` events without `e.agentId`, and attribute the rest to the subagent tree. **Evidence:** cl:171, plugins__mods__events.md:302.
- **[medium] §A.4 (check script), §A.10** (CLM-12) - **Fact:** since 2.1.290, `claude plugin validate` lists each gating-site hook and whether it has a `.catch` (`gatingHooks` under `--json`). Since 2.1.299 it adds a note naming hooks that are skipped where an organization manages Claude Code. **Change:** have the check script parse `--json`, including `gatingHooks`, instead of text lines. Treat the managed-skip note as an §A.10 degrade signal. **Evidence:** cl:592, cl:18.
- **[low] §A.4, §3.9** (CLM-11) - 2.1.299 added a `queue` door to `session.append`, which lets a mod make transcript queue records differ from the prompt as sent. Add it to the never-use list and to the validate check. **Evidence:** cl:17.
- **[low] §A.2, §8.8** (CLM-73) - Before 2.1.288, `idle_prompt` could fire while background agents were still running. Cross-check `background_tasks` before turning it into a "finished" toast. **Evidence:** cl:866.

#### §A.6 OpenTelemetry
- **[medium] §A.6** (CLM-61) - **Fact:** since 2.1.282, project and local settings `env` ignore the OTel variables that turn export on, choose where it goes or capture content. These include `CLAUDE_CODE_ENABLE_TELEMETRY`, the exporter selectors, the `OTEL_LOG_*` content flags, `OTEL_EXPORTER_OTLP_*` endpoint/headers/protocol/certificate/client-key/insecure, the Prometheus host and port, and `OTEL_RESOURCE_INCLUDE_HOST`. From those files only off values still apply, and they override user settings only, not the spawn env or `--settings`. So a repository can neither redirect nor switch off Dardanus's per-process export. `/status` and `claude doctor` list the ignored names. The docs introduce the list with "They include:", and it does not cover four variables §A.6 relies on. **Change:**
  - Add this rule to §A.6.
  - Keep every Dardanus OTel variable in the spawn env, never in user settings.
  - Show missing exports as a channel failure, not as a repository opt-out.
  - S6: check whether a trusted project `env` can override `OTEL_METRIC_EXPORT_INTERVAL`, `OTEL_LOGS_EXPORT_INTERVAL`, `OTEL_METRICS_INCLUDE_ENTRYPOINT` and `OTEL_LOG_MANAGED_SETTINGS`.

  **Evidence:** cl:1440, cl:1443, cl:1501, settings-reference.md:2460, :2469, :2485, :2489, :2491, :2493, env-vars.md:304.
- **[medium] §A.6, §A.10** (CLM-60) - **Fact:** `managed_settings_resolved` (2.1.274) is emitted by default, carrying the managed sources (including `hklm`/`hkcu`) and the policy helper's state. `OTEL_LOG_MANAGED_SETTINGS=1` adds the redacted settings and a `resolved_sha256` digest. Booleans, numbers and enum-restricted strings are exported as-is, and the digest is sensitive. **Change:** note that the event arrives without the opt-in (sources only). With the opt-in, store key names only and never store the digest. **Evidence:** cl:2028, monitoring-usage.md:1550, :1584, :1588.
- **[low] §A.6, §9.5** (CLM-62) - Since 2.1.287, `user_prompt` carries `prompt_text`, a copy of `prompt` redacted under the same gate. Drop or mask it wherever `prompt` is dropped or masked. **Evidence:** cl:906, monitoring-usage.md:832.
- **[low] §A.6** (CLM-64) - Since 2.1.269, `OTEL_METRICS_INCLUDE_REPOSITORY` adds `vcs.*` repository attributes. Optional, for per-repository attribution in the receiver. **Evidence:** cl:2313.

#### §A.10 Managed policy
- **[medium] §A.10** (CLM-01) - **Fact:** the version is right: 2.1.261 added the "Organization policy" line to `/status` and `claude doctor`. The line reports only where the org policy was loaded from, or why it failed to load; it does not list managed keys. **Change:** describe the line as a load-status signal. Take key names from OTel `managed_settings_resolved` and from startup errors. **Evidence:** cl:2627, managed-settings.md:447.
- **[medium] §A.10** (CLM-56) - **Fact:** the Windows sources are:
  - `C:\Program Files\ClaudeCode\managed-settings.json`, `managed-settings.d\` and `managed-mcp.json`;
  - the HKLM `SOFTWARE\Policies\ClaudeCode` value `Settings`;
  - the same value under HKCU, used only when no admin document is present.

  The legacy ProgramData path is not read. Since 2.1.282, an admin policy that is present but invalid or unreadable stops the HKCU value from applying. **Change:** replace "[verify locations]" with these sources, read read-only. **Evidence:** cl:1502, managed-settings.md:42, :103, :104, :107.
- **[medium] §A.10** (CLM-57) - **Fact:** since 2.1.285, when the OS denies reading the managed settings file, Claude Code only warns and starts without that file's policies. Other read errors, and unparseable files or HKLM values, stop every session and name the source, even when another admin source is valid. **Change:** startup-exit detection must also cover a broken managed source, which names no key, and show it on the profile's policy badge. A denied read only warns. **Evidence:** cl:1111, managed-settings.md:323.
- **[medium] §A.10, §9.3** (CLM-58) - **Fact:** since 2.1.267, an unreadable managed `allowedHttpHookUrls`, `httpHookAllowedEnvVars` or `allowedChannelPlugins` admits nothing, so it blocks Dardanus's HTTP hooks. **Change:** fall back to exec-form hooks through the relay in that case too. **Evidence:** cl:2521.

#### §A.12 Versions and installs (§0.4 U1, §10.2 B1)
- **[high] §A.12, §6.6, §10.2 S9** (CLM-44) - **Fact:** "running sessions keep the binary they started with" holds for PTY-child sessions, where updates take effect at the next start. It holds only in part under supervisor hosting:
  - after an auto-update, the supervisor restarts onto the new version and moves idle sessions over;
  - sessions that are working, blocked on a dialog, waiting or attached stay where they are, and so do pending /loop wakeups (2.1.290);
  - the supervisor itself can lag behind the installed CLI, and `claude agents` warns about the mismatch;
  - an older supervisor never moves a newer session onto its own older binary;
  - `claude respawn <id>|--all` moves sessions onto the updated binary.

  Configuration flags such as `--settings` and `--plugin-dir` are documented to persist across supervisor restarts. **Change:**
  - Replace the sentence with the PTY-child/supervisor split.
  - Track the CLI version per session, and apply the gates to each session's actual version.
  - Expect an attach client that is newer than its session.
  - S9 checks on Windows that a moved session keeps `--settings`, `--plugin-dir` and the bridge hooks, and checks the mixed-version cases.

  **Evidence:** brief:648, setup.md:184, agent-view.md:746, :791, :846, :849, :883, :1072, :1120, cl:742, cl:2040.
- **[high] §0.4 U1, §A.12, §10.2 B1** (CLM-24) - **Fact:** 2.1.277 fixed the current build being logged out when an older build, such as an IDE extension's bundled CLI, runs on the same machine. The fix ships in the newer build and is inside the gate, so it does not make "keep one install" a credential-safety step. Other shared-state bugs: 2.1.261 (feature flags leaking to an older version) and 2.1.326 (a stale value kept auto mode on its local classifier, which counts toward usage). The VS Code extension bundles its own CLI, which is not on PATH, and the Desktop Code tab runs its own copy. **Change:**
  - Give the official rationale for one install: multiple installs cause mismatches, so "keep only one", with the native `%USERPROFILE%\.local\bin\claude.exe` recommended.
  - Ask before removing the npm global install, since it is a global change.
  - Record the shared-state history, and that the gate, not the single install, protects the spawned build.
  - Show bundled VS Code and Desktop copies as information only, and never spawn them.

  **Evidence:** cl:1831, cl:1839, gh:4520, gh:661, gh:5327, troubleshoot-install.md:259, :310, vs-code.md:30, :867, desktop.md:2342, brief:40, brief:435, brief:646.
- **[medium] §A.12 (Detection)** (CLM-83) - **Fact:** before 2.1.281, Windows sessions updating at the same moment could delete each other's `claude.exe` backup and leave no `claude.exe`. **Change:** re-resolve the binary before each spawn, and fail the launch with a clear message if it is missing or has been swapped. **Evidence:** cl:1631.
- **[medium] §A.12, §10.2 B1** (CLM-84) - **Fact:** winget-managed installs exist. Before 2.1.277, `claude update` on them reported "up to date" when the version lookup failed. **Change:** add winget installs to the B1 and §A.12 detection lists and record the install method. The exact path needs checking on the machine. **Evidence:** cl:1842.
- **[medium] §A.12, §10.2 S1 note** (CLM-85) - **Fact:** the npm package ships a placeholder `claude` stub that the native binary replaces. Before 2.1.288, the npm auto-updater could report success with only the stub installed. **Change:** check that the npm-prefix binary is the real native `claude.exe`, for example that `--version` works. **Evidence:** cl:860.

#### Other channels (§A.7, §A.13, §A.15, §7, §10)
- **[medium] §10.1, §A.13, S2** (CLM-71) - **Fact:** before 2.1.268, PermissionRequest hooks did not fire in `--print` mode. **Change:** note that the S2 `-p` approval test needs 2.1.268 or later; the gate covers it. **Evidence:** cl:2448.
- **[low] §A.13** (CLM-72) - Since 2.1.283, `system/init.plugin_errors[]` carries a `path` for `--plugin-dir` load failures. Read it in structured mode to detect a bridge load failure. **Evidence:** cl:1351.
- **[low] §A.7** (CLM-98) - The CLI drives a progress indicator only for terminals it recognizes (iTerm2, Ghostty, ConEmu), and the sequence is not named. Optionally record in S1 whether anything reaches `TERM_PROGRAM=Dardanus`; don't rely on it. **Evidence:** cl:2649.
- **[low] §A.15** (CLM-99) - Since 2.1.290, `--restricted` / `CLAUDE_CODE_RESTRICTED=1` keeps the cross-session messaging socket closed. The variable is read only from the launch env. Note it as a per-session switch in case Dardanus ever wants that. **Evidence:** cl:698, env-vars.md:383.
- **[low] §7 (rmcp 3.x), Phase 4** (CLM-82) - Since 2.1.292, stdio MCP negotiates protocol 2026-07-28 by default. Servers that ignore the newer check get one slow connect and then a 7-day legacy fallback. Check that the chosen rmcp version handles this negotiation. **Evidence:** cl:558, cl:559.

### Needs CLI or spike
- **S3 profiles** - [high] §5.1, §9.4 (CLM-19). 2.1.299 fixed acceptEdits creating mods without asking when the config directory's path has no `.claude`, and Dardanus's `profiles\<id>\claude\` is exactly that case. Test whether Edit/Write to the profile's own `settings.json` or `agents/` prompts in acceptEdits. If not, name the folder `profiles\<id>\.claude\` or add Edit deny rules for the profile's config files, keeping `projects/*/memory/` writable. **Evidence:** cl:24, permission-modes.md:796, sandboxing.md:556.
- **S1 ConPTY** - [medium] §8.7, §10.2 S1 (CLM-34). Since 2.1.269, unrecognized terminals that answer the kitty keyboard query get Shift+Enter. Record whether xterm.js 6 answers that query; if not, keep the Shift+Enter→Ctrl+J mapping. **Evidence:** cl:2362, terminal-config.md:30.

Open questions that the delta items above leave to spikes:
- **S1 ConPTY:**
  - protocol-reply latency through webview/IPC/ConPTY (CLM-33);
  - the exact invisible-character set, and which prompts count as commands (CLM-29);
  - typed text over 800 characters arrives unmarked, and whether a short bracketed paste is marked (CLM-30);
  - after a `/tui` relaunch, the process stays in the Job Object and input works (CLM-79);
  - strikethrough rendering under `TERM_PROGRAM=Dardanus` (GAP-CLM-11);
  - whether `TERM_PROGRAM=vscode` alone triggers IDE auto-connect (GAP-CLM-10);
  - any progress sequence sent to `TERM_PROGRAM=Dardanus` (CLM-98).
- **S2 bridge:**
  - whether PermissionRequest, Elicitation and OSC 7501 Blocked fire while a dialog is held back behind a draft, and what Enter does then (CLM-28);
  - whether the fail-closed change applies to hooks with no `.catch` (CLM-13);
  - whether `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` also stops type-file generation, and how the CLI handles a read-only plugin folder (CLM-16);
  - the `UserPromptSubmit.prompt` form for slash commands and skills (CLM-49);
  - whether the server-managed approval dialog fires `Notification` or OSC 7501 Blocked (CLM-55).
- **S3 profiles:**
  - whether an empty `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_BASE_URL` counts as unset (CLM-20), and the same for `ANTHROPIC_UNIX_SOCKET` (CLM-22);
  - the `authMethod` a keyless Console (Anthropic profile) sign-in reports (CLM-03);
  - whether an external kill of `auth status` mid-refresh still signs the user out on 2.1.327 or later (CLM-23);
  - MAX_PATH with temp-output paths and a long cwd (CLM-86);
  - whether a fresh Windows profile can ever get a `.config.json` (CLM-18).
- **S6 OTLP:**
  - whether a trusted project `env` can override the four non-protected OTel variables §A.6 sets (CLM-61).
- **S9 background:**
  - terminating the attach client inside the Job Object leaves the session running (CLM-36);
  - the trust dialog renders for `--bg`, and project hooks don't run before trust (CLM-42);
  - moved sessions keep `--settings`/`--plugin-dir`, plus the mixed-version cases (CLM-44);
  - the bridge works after `/background`, ← and a dispatch (CLM-46).

### Confirmed
- **§3.3 / Appendix B:**
  - `CLAUDECODE` is set by every Claude Code version in its subprocesses, and by IDE extensions in their terminals (GAP-CLM-02, GAP-CLM-03).
  - `CLAUDE_CODE_CHILD_SESSION` is set only by Claude Code itself, 2.1.172+ (GAP-CLM-04).
  - `CLAUDE_AGENT_SDK_CLIENT_APP` changes the User-Agent (GAP-CLM-06).
  - Stripping inherited markers is supported: the CLI treats sessions started by its own tools differently (CLM-100).
  - The no-custom-UA rule holds, though the cited 2.1.285 entries cover only Bedrock/Vertex/Mantle start-up checks (GAP-CLM-14).
  - `CLAUDE_CODE_ATTRIBUTION_HEADER=0` removes the attribution block, which carries the client version and a prompt fingerprint, so never setting it keeps the honest identity (CLM-21, GAP-CLM-15).
- **§3.2:** the TUI copies through OSC 52 (CLM-96). OSC 8 links with a hidden address are no longer clickable (2.1.295), which supports showing the full URL before opening (CLM-97).
- **§3.7, §4.1:** a `--bare` session never reads the saved login, and `/login` inside it could replace that login (2.1.288) (CLM-26).
- **§5.2, §A.12:** `claude auth status` prints JSON by default (`--text` for human-readable) and exits 0 or 1. `configDirectory` needs 2.1.268+. This resolves the brief's [verify] (CLM-02).
- **§5.3, §A.6:** `OTEL_METRICS_INCLUDE_ENTRYPOINT=true` with the `app.entrypoint` = `cli` check is already in §A.6 (GAP-CLM-09).
- **§5.4:** `claude purge` (renamed in 2.1.288; the old name still works) takes `--all`, `-y`/`--yes`, `--dry-run` and `-i`. Since 2.1.293 it lists what it could not delete and exits 1 (CLM-54).
- **§5.6:** before 2.1.280, Windows background cleanup deleted junctions and symlinks, which supports the no-links rule (CLM-88).
- **§9.4:** the `//c/...` POSIX-form deny paths match the docs. Backslash forms are ambiguous, and 2.1.260 improved the error for them (CLM-89).
- **§A.2:**
  - `onFailure: "block"` exists since 2.1.295 and unset means non-blocking, so never setting it keeps the bridge observe-only (CLM-06).
  - SubagentStop fires for subagents with an empty agent type; 2.1.275 fixed the matcher (CLM-74).
  - Windows hooks that set no shell depend on Git for Windows, and since 2.1.299 a failing PreToolUse or PermissionRequest guard blocks the call (CLM-76).
- **§A.4:** mods require 2.1.287 (CLM-04). `$.http.fetch` has a 4 MiB body limit (CLM-14). Since 2.1.299, `agent.spawn` fires on resume with `e.resume`, which counters should skip (CLM-07).
- **§A.5:** the `prompt_cache` statusline field exists; 2.1.260 added a likely miss cause to it (CLM-65).
- **§A.7:** OSC 7501 support since 2.1.295, for interactive sessions, with nothing to turn on (CLM-05).
- **§A.9:** on a running background session, `claude --resume <id>` with `--settings` sends nothing and exits 1 with the `claude attach` hint (2.1.285) (CLM-40).
- **§A.10:** the `allowedProviders` managed setting was added in 2.1.285 (CLM-59).
- **§A.13:** `--forward-subagent-text` exists; 2.1.265 and 2.1.275 fixed it for forked skills (CLM-70).
