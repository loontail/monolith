# B2: verification of the brief against current sources (2026-11-22)

Step B2 of Phase 0 (docs/brief.md §10.2): every [verify] item, Appendix A, Appendix B and the flags the brief uses, checked against today's official Claude Code documentation, the CHANGELOG, the policy pages, package registries and the help output of Claude Code 2.1.330. Details per area are in [verification-2026-11-22/](verification-2026-11-22/); proposed brief edits are in [amendments.md](verification-2026-11-22/amendments.md).

## Sources and method

- Official docs: all 205 pages listed in `https://code.claude.com/docs/llms.txt`, fetched as Markdown on 2026-11-22 (10.7 MB), plus the CHANGELOG (latest entry 2.1.330, 2026-11-20; npm `latest` = 2.1.330).
- Policy: support articles 15036540 and 13189465 (the latter "updated today"), the Usage Policy, Consumer Terms, Commercial Terms, Trademark Guidelines (text extracted from HTML), and pages re-fetched by agents where needed (recorded as URLs in the claims).
- CLI: `--help` and subcommand help of the VS Code-bundled `claude.exe` 2.1.330 (at the gate), run through `scripts/clean-env.ps1` without model calls. To be repeated on the user's own install after U1.
- Registries: crates.io sparse index, npm, NuGet.
- Process (Workflow, 288 agents): 14 readers (10 topic areas, 3 CHANGELOG slices from 2.1.150 to 2.1.330, stack versions) extracted atomic claims with verbatim quotes; an adversarial verifier per area re-checked every claim; a fresh-context judge decided every disputed or high-impact delta; a completeness critic compared coverage with a 44-item checklist and gap readers filled the holes; 14 writers produced the area files. A script then checked every quote against the cached sources: **3088 of 3088 quotes found verbatim** (314 further quotes come from web pages and were checked by the verifiers only).

| Area | Claims | Confirmed | Deltas (high) | Needs CLI/spike |
|---|---|---|---|---|
| Hooks and MessageDisplay | 128 | 64 | 56 (13) | 8 |
| Plugins and the mod API | 84 | 45 | 36 (15) | 3 |
| Settings, permissions, managed policy | 65 | 25 | 35 (15) | 5 |
| CLI, auth commands, session identity | 112 | 62 | 43 (14) | 7 |
| Statusline, terminal, keys, OSC 7501 | 92 | 37 | 48 (12) | 7 |
| OpenTelemetry | 71 | 25 | 42 (8) | 4 |
| Environment, auth, config directory | 101 | 39 | 57 (19) | 5 |
| Policy, billing, branding | 95 | 33 | 60 (21) | 2 |
| Structured mode (-p) | 94 | 39 | 49 (28) | 6 |
| Agent view, background, transcripts, IDE | 84 | 25 | 51 (16) | 8 |
| CHANGELOG 2.1.300-2.1.330 | 187 | 56 | 120 (21) | 11 |
| CHANGELOG 2.1.260-2.1.299 | 118 | 27 | 89 (18) | 2 |
| CHANGELOG 2.1.150-2.1.259 | 81 | 25 | 50 (11) | 6 |
| Stack versions | 77 | 51 | 24 (2) | 2 |
| **Total** | **1389** | **553** | **760 (213)** | **76** |

"Deltas" counts changed, contradicted, partially confirmed, not found and new facts. Most deltas are additions (547 new facts); only 8 statements are outright changed and 2 contradicted.

## Headline findings

### Policy and legal (user decisions, see below)

1. **Hosting the unmodified CLI is explicitly allowed for an end user's own subscription** (legal page, "Authentication and credential use": the restrictions do not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code"). Interactive Claude Code in a terminal counts as plan usage (support 17154008). This supports R3.
2. **But running Claude Code in a product requires the Commercial Terms**, and the product "may not remove, disable, or restrict any authentication method built into it (including ... the user's own API key)" and "may not pay for, resell, or intermediate Claude usage". The brief's claude.ai-only refusal (§5.3) and the blanking of `ANTHROPIC_API_KEY` (Appendix B.5) may count as restricting an authentication method (POL-06, POL-57).
3. **Non-compete clauses the brief does not mention**: Consumer Terms §3 forbid using the Services "to develop any products or services that compete with our Services"; Commercial Terms D.4 forbid building a competing product or duplicating the Services. Monolith aims at parity with the desktop Code tab (R1). Whether this applies is a legal question for Anthropic (POL-02).
4. **Consumer Terms §3 also ban access "through automated or non-human means"** except via an API key or explicit permission. This is the textual basis of §3.4 and makes structured `-p` mode on a subscription a grey zone even in a personal build (GAP-POL-01, GAP-POL-07).
5. Support 13189465 (updated today) says subscription usage is "designed to support ordinary use of native Anthropic applications, including ... Claude Code", prefers API keys or linked billing for third-party tools including open-source projects, may bill them from usage credits, and prohibits tools that misrepresent identity or "route third-party traffic against subscription limits". It does not say whether a GUI that hosts the unmodified CLI is a "third-party tool" (POL-44..POL-48). Support 15036540 has no advance-notice promise as of today (POL-42).
6. The current CLI has several billing and data-sharing dialogs the brief does not list (usage-limit and usage-credit menus, spend-limit prompt, the session survey and its transcript-share follow-up); most have no documented gate signal (POL-25, POL-26, CLO-40).

### Hard constraints that need wording changes

- **§3.4 vs terminal protocol replies.** A terminal must answer the CLI's own queries (DA1, DSR, OSC 10/11, the OSC 7501 capability probe, DECRQM, the kitty keyboard query). Spike S1 showed the bundled ConPTY forwards them to the host. §3.4 as written forbids any PTY write not caused by a user action, so it needs an explicit carve-out for automatic replies to terminal queries (TERM-34, CLM-33). The lead will propose the wording in the threat-model ADR.
- **§3.9 observe-only mod.** Since 2.1.299 mod hooks on blockable events fail closed: if the hooks worker cannot take the event, the tool call, prompt or subagent spawn is refused (CLM-13). Since 2.1.321 an `http.fetch` hook also receives Claude Code's own model requests with full bodies (MOD-63). The bridge mod must not hook `tool.call`, `prompt.submit`, `agent.spawn` or `http.fetch`; those signals come from HTTP hooks instead.
- **§3.2 credential files.** The skip list misses `policy-limits.json.stamp.json`, remote-settings sidecars, `ide/<port>.lock`, `.oauth_refresh.lock*` and the legacy `.config.json` (ENV-08, SET-64, CLM-18). On Windows all secrets are in the plaintext `.credentials.json`; Credential Manager is not a documented store.

### Architecture and plan changes (lead decisions)

- **Profiles do not fully isolate credentials.** Anthropic profiles in `%APPDATA%\Anthropic` (keyless Console sign-in, `oidc_federation`) are shared by every `CLAUDE_CONFIG_DIR` of the OS user and can outrank the claude.ai login; `CLAUDE_CONFIG_DIR`/`CLAUDE_CODE_TMPDIR` set in user or managed settings override the spawn env (ENV-03, ENV-12, CLI-40, CLI-43). The identity check must use `claude auth status` fields that exist: `authMethod` (six documented values; reliable for claude.ai only from 2.1.286), `configDirectory`, `loginExpiresAt`; organization and email fields are not documented (CLI-H5, CLM-03).
- **The B.5 env guard is incomplete.** It misses `CLAUDE_CODE_USE_ANTHROPIC_AWS`, `_GOOGLE_CLOUD`, `_MANTLE` and `ANTHROPIC_CUSTOM_HEADERS`; "empty means unset" is documented only for provider selection; a repository `apiKeyHelper` outranks the subscription login (ENV-60..64, SET-07, SDK-71). The generated `--settings` must also never carry dialog-answering keys (`skipDangerousModePermissionPrompt`, `askUserQuestionTimeout`, `dialogExpiry`, `autoContinueAtUsageLimit`, `permissions.denyInsteadOfPrompting`; SET-13). The dev scripts already apply these.
- **Bridge robustness.** A repository can switch the bridge off through `enabledPlugins` (`"<bridge>@inline": false`) before trust (SET-12, MOD-59); `allowedHttpHookUrls` from project settings can block it (HOOK-50); `--plugin-dir` is hot-reloaded on any file change and the CLI writes into it, so a same-user process can swap the observe-only template (CLM-16, MOD-70, SET-28). The runtime plugin folder needs protection and `CLAUDE_CODE_PLUGIN_DIR_WATCH=0`; the generated settings must pin `enabledPlugins`.
- **Input gate.** `permission_prompt` and elicitation notifications fire only after about 6 s without typing (HOOK-02, TERM-85); the gate must rely on open hook requests and OSC 7501 first. Enter does not always submit (autocomplete, trailing backslash, invisible characters held for review), a lone Esc can decline a permission prompt, pasted text starting with `!` enters shell mode, and Enter/Esc/Ctrl+J are rebindable (TERM-57, TERM-59, TERM-69, TERM-78).
- **Prompts Monolith did not type.** `UserPromptSubmit` also fires for /loop, scheduled tasks, background subagent reports, cross-session messages and usage-limit continuations, and pastes arrive wrapped as `pasted_content` (HOOK-10, CLM-28..30). The delivery check of §4.2 must tolerate both.
- **Background sessions.** A PTY conversation can move to the supervisor in seven ways (←, /bg, /fork, ...), backgrounding forks to a new session id, background sessions keep `--settings`/`--plugin-dir` across restarts (so runtime folders must outlive the PTY), take their env from the supervisor, render fullscreen, and `disableAgentView` turns the whole feature off (BG-08, CLI-57, CLO-46, BG-24). `claude attach` takes the short `id` (CLI-H1).
- **Structured mode.** In `-p`, AskUserQuestion and ExitPlanMode exist only with a permission host (`--permission-prompt-tool`); the §4.4 trust-gate list is wrong in both directions; `ANTHROPIC_API_KEY` is used without prompt when present; a SessionStart hook can inject a first prompt (SDK-53, SDK-21, SDK-71, SDK-29).
- **OpenTelemetry.** Settings-file `env` beats the process env, so OTEL variables must move into the per-session `--settings`; the identity deny-list must become an allowlist (MachineGuid as `host.id`, `user.groups`, paths); beta tracing variables must be stripped (OTEL-18, OTEL-49, OTEL-24).
- **Renderer.** The CLI may start in the fullscreen renderer by default; ConPTY hosts need `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT` (set automatically for background sessions on Windows) (TERM-49, TERM-50).
- **Stack.** `create-tauri-app` svelte-ts grants `opener:default` and `csp: null` (fix in Phase 1); an x64 build should ship `x64\` and `arm64\OpenConsole.exe`; xterm.js 6 needs `windowsPty: { backend: 'conpty', buildNumber }`; SvelteKit 3 / TypeScript 7 are out but the scaffold starts on kit 2 / TS 6 (STK-21, STK-32, STK-26, STK-19).

## Decisions needed from the user

1. **Legal position (before any publication, ideally before much more work):** the non-compete clauses (finding 3), the "may not restrict any authentication method" condition versus a claude.ai-only v1 (finding 2), and structured mode on a subscription (finding 4). The brief's §13 release blocker already says to ask Anthropic; B2 suggests asking now and recording the answer in an ADR.
2. **Wording of §3.4** to allow automatic replies to terminal queries (needed for OSC 7501 and normal terminal behaviour).

## Files

- Area sections: [policy](verification-2026-11-22/policy.md), [hooks](verification-2026-11-22/hooks.md), [mods](verification-2026-11-22/mods.md), [settings](verification-2026-11-22/settings.md), [cli](verification-2026-11-22/cli.md), [cli-help](verification-2026-11-22/cli-help.md), [terminal](verification-2026-11-22/terminal.md), [otel](verification-2026-11-22/otel.md), [env](verification-2026-11-22/env.md), [headless](verification-2026-11-22/headless.md), [background](verification-2026-11-22/background.md), [CHANGELOG 2.1.300-330](verification-2026-11-22/cl-new.md), [2.1.260-299](verification-2026-11-22/cl-mid.md), [2.1.150-259](verification-2026-11-22/cl-old.md), [stack](verification-2026-11-22/stack.md).
- [amendments.md](verification-2026-11-22/amendments.md): every proposed brief edit, grouped by brief section, with claim ids.
- The raw claim set (1389 claims with evidence) is kept outside the repository in the dev cache (`%LOCALAPPDATA%\Monolith-dev\research\`), because it quotes vendor documentation at length.
