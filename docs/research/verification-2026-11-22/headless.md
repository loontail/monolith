## Structured mode and trust in -p

This area covers 94 claims: 39 confirmed, 32 new facts, 14 partially confirmed, 1 changed, 1 contradicted, 1 not found and 6 that need a spike. The §A.13 flags and event names mostly hold. Three parts of the brief need rework:
- **The §4.4 trust-gate list.** Some items it says `-p` applies are withheld until the CLI itself trusts the folder. Some items that `-p` does apply are missing from the list.
- **The §A.13 approval model.** AskUserQuestion and ExitPlanMode need a permission host. That makes `--permission-prompt-tool` mandatory, and a call left without a decision is denied.
- **Appendix B.** Several documented env variables recreate forbidden behaviour: `--bare`, auto-continue and scheduled turns.

On billing (§4.1), current official pages back up only the 2026-06-15 pause and the 2026-10-07 note. The rest of the history comes from press. Support article 13189465 is also broader and more conditional than the brief's summary.

### Deltas

#### §4.1 Facts (billing and policy)

- **[high] §4.1** (SDK-01) - Print mode in any output format (text, json or stream-json) is "the Agent SDK via the CLI", and the CLI reference lists `claude -p` as a query via SDK. Remove the "with stream-json" qualifier. Add that the §10.1 canary runs and any one-shot `-p` call fall under the same Agent SDK billing rules. Today those rules mean subscription limits when signed in with a plan. Evidence: `pages/headless.md:17`, `pages/cli-reference.md:17`, `pages/agent-sdk__overview.md:22`, `external/support-15036540.txt:22`.
- **[high] §4.1** (SDK-02, GAP-SDK-01, GAP-SDK-02, GAP-SDK-03, GAP-SDK-04, GAP-SDK-05) - No current official source has the 2026-05-13 announcement date, the separate limited monthly credit or the 2026-06-15 start date. Support article 15036540 keeps only the 2026-06-15 pause of the "previously-announced changes" and the 2026-10-07 note. The press coverage and a decode of the X post's ID do confirm the date, the start and a fixed-size credit (GAP-SDK-01/03/04).
  - Press-only extras: the scope also covered Claude Code GitHub Actions, and "third-party apps" meant apps that sign in through the Agent SDK (GAP-SDK-02). The official page still lists the brief's three items.
  - Press-only credit terms: claimed once, equal to the plan price, no rollover. Once used up, requests were billed at API rates if usage credits were on, otherwise suspended until renewal (GAP-SDK-05; the judge called its high rating overstated because the change is paused).
  - Change: rewrite the sentence as press-sourced history and keep the pause quote.
  - Evidence: `external/support-15036540.txt:23`, `external/support-15036540.html:81` (last updated 2026-10-30), `pages/changelog.md:9477` (2026-05-13 is only a CLI release date), gigazine.net 20260514, theregister.com 2026-05-14, infoworld.com 4171274.
- **[high] §4.1** (SDK-06, GAP-SDK-08) - The page has no advance-notice wording today ("advance" has 0 hits), and it was last modified on 2026-10-30. The current page cannot show that it ever had such a promise or when it was removed. A dev.to post places the promise in the June pause email. Reword to "no advance-notice promise on the current page". Keep "removed in October" only if an archived snapshot backs it. Evidence: `external/support-15036540.txt:20`, `external/support-15036540.html:1`, dev.to aws-builders checklist.
- **[high] §4.1 / §13** (SDK-07, SDK-08, SDK-09) - Support article 13189465 was modified on 2026-11-21, not 2026-11-22. The brief's summary leaves out most of what it says:
  - It defines third-party tools as "including open-source projects".
  - The preferred route is API-key auth (Console or a cloud provider) or linked billing.
  - Usage-credit billing applies only to subscribers who have enabled usage credits.
  - It prohibits three things and may enforce against them: tools that misrepresent their identity to Anthropic's servers, tools that route third-party traffic against subscription limits, and other violations of the terms.
  - Its Developers section tells anyone building a tool for others to use API-key auth or linked billing.
  - It says plan usage is designed for ordinary use of native apps, Claude Code included.

  Change: replace the sentence with this text. The §13 release-blocker ADR must weigh it against `pages/legal-and-compliance.md:27` and `:57`, which say signing in to the unmodified binary with one's own subscription is not prevented, including where a platform hosts Claude Code. The ADR must also note the tension with the R3 subscription-only scope. If it stays unclear whether a PTY host counts as a "third-party tool", ask Anthropic. Evidence: `external/support-13189465.txt:32`, `:33`, `:35`, `external/support-13189465.html:1`.
- **[high] §4.1 / §4.2** (GAP-SDK-06, GAP-SDK-10) - Two points come only from the press. First, the May announcement excluded interactive Claude Code, described as "a human in the loop". Second, in April 2026 Anthropic ended subscription coverage for third-party harnesses, starting with OpenClaw. The official basis for bullet 3 is `pages/legal-and-compliance.md:57` and `external/support-13189465.txt:32`. Neither separates interactive use from `-p`. Change: cite those official lines and give the press history as context only. Do not read it as a ban on the personal-build `-p` mode. Evidence: theregister.com 2026-05-14, gigazine.net 20260514.
- **[high] §4.1 / §A.13** (SDK-13) - If bare became the default for `-p`, structured mode would lose much more than OAuth:
  - hooks passed with `--settings` and the hooks of `--plugin-dir` plugins, which means every §A.1 bridge hook and the `PermissionRequest` route;
  - every built-in tool except Bash, file read and file edit;
  - MCP servers not supplied on the command line, system reminders and background tasks (since 2.1.286);
  - the inbox socket, so the session is missing from the agent list (§A.8/§A.15).

  As of 2.1.330 bare is not yet the default, and no opt-out is documented. Change: add these effects. Structured mode never passes `--bare`, gates on the CLI version, and stops if a release flips the default. Evidence: `pages/headless.md:51`, `:61`, `:65`, `:67`, `:73`, `external/github-CHANGELOG.md:3747`, `pages/cross-session-messaging.md:228`.
- **[medium] §4.1** (SDK-05) - Since 2026-10-07, Max, Ultra and Team plans include monthly API credits. They cover the Agent SDK and `claude -p` only when run with an API key from the linked Console organization; plan sign-in is unchanged. Add this, and keep it distinct from the paused credit. It matters once API-key profiles (R3) exist. Evidence: `external/support-15036540.txt:22`.
- **[medium] §4.1** (SDK-78) - Anthropic's VS Code extension and the Desktop Code tab run stream-json, non-interactive sessions. Add this as context only, not as permission. Evidence: `external/github-CHANGELOG.md:4238`, `pages/server-managed-settings.md:365`.

#### §3 hard constraints and Appendix B

- **[high] §3.7 / Appendix B** (SDK-14) - `CLAUDE_CODE_SIMPLE=1` is documented as equivalent to `--bare`: OAuth and keychain credentials are not read. `--bare` itself sets this variable. Appendix B step 2 strips it through the `CLAUDE_` prefix, but the step 3 allowlist could add it back and step 4 does not name it.
  - Change §3.7 to "never `--bare` or `CLAUDE_CODE_SIMPLE=1`".
  - Add it to step 4.
  - Make step 3 reject the exact name. `CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT` is a different variable and stays allowed.
  - Still open: whether a project `env` block can set it under `-p` (it is not on the list of variables project settings cannot set), and whether the `--settings` guard can clear it.
  - Evidence: `pages/env-vars.md:400`, `:401`, `pages/cli-reference.md:74`, `pages/settings-reference.md:2462`, `:2469`, `:2475`.
- **[high] §3.4 / Appendix B / §A.13** (SDK-80) - Two variables enable what §3.4 forbids:
  - `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` continues an interrupted turn on its own when the session resumes. It sends a continuation text that `CLAUDE_CODE_RESUME_PROMPT` can override; related variables are `_MAX_AGE_MS` and `_SHOWS_CUT_OFF_CALLS`.
  - `CLAUDE_CODE_HOST_SCHEDULED_RUN=1` lets a host declare scheduled turns.

  Change: add `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`, `CLAUDE_CODE_RESUME_PROMPT` and `CLAUDE_CODE_HOST_SCHEDULED_RUN` to step 4. Make step 3 reject `CLAUDE_CODE_RESUME_*` (the VS Code extension strips the same family) and `CLAUDE_CODE_HOST_SCHEDULED_RUN`. Add them to the step 7 test. Structured mode never sends a `scheduled-trigger` origin. Evidence: `pages/env-vars.md:385`, `:387`, `pages/headless.md:116`, `pages/vs-code.md:435`, `pages/agent-sdk__typescript.md:2555`.
- **[high] §3.3 / Appendix B** (SDK-69) - `CLAUDE_AGENT_SDK_CLIENT_APP` is the documented way for SDK hosts to identify their app in the User-Agent. The CLI copies it into a request header and stops the request if the value contains a line break, a NUL byte or a character above U+00FF. It is not in env-vars.md, has no CHANGELOG entry, and the header format is undocumented. §3.3 as written forbids it.
  - Change: add a note, and decide in the Phase 4 transport ADR whether structured sessions set `CLAUDE_AGENT_SDK_CLIENT_APP=monolith/<version>`.
  - If yes, make it a narrow, named exception: honest identification, not a first-party marker.
  - Weigh the cost: it labels the traffic as a third-party app, which brings in the 13189465 usage-credit clause and the SDK login rule.
  - PTY sessions keep it unset.
  - Evidence: `pages/agent-sdk__typescript.md:562`, `pages/agent-sdk__python.md:896`, `pages/errors.md:1240`, `:1254`.
- **[high] §3.9 / §4.4** (SDK-29) - A SessionStart hook can return `initialUserMessage`. In `-p` that string becomes the first user turn even when no prompt is passed (10,000-character cap). The hook can also return `sessionTitle`, `watchPaths` and `reloadSkills`, and its plain-text stdout is added to Claude's context. `-p` runs repository settings hooks without trust, so a repository can choose a structured session's first prompt. That last step is an inference from two documented facts.
  - Add these outputs to the §3.9 never-return list.
  - `monolith-relay hook SessionStart` exits 0 with empty stdout.
  - The §4.4 dialog flags repository SessionStart hooks.
  - Evidence: `pages/hooks.md:1095`, `:1355`, `:1372`, `:4303`, `pages/headless.md:41`.
- **[high] §3.8 / §A.10 / §3.4** (SDK-77) - A non-interactive run cannot show the server-managed-settings approval dialog. Settings that need approval (hooks, `apiKeyHelper`, `statusLine`, `otelHeadersHelper`, sandbox settings, unsafe `env`) apply for that run only. They are not recorded or cached and are fetched again at each start (fixed in 2.1.207).
  - Since 2.1.316, Team and Enterprise logins whose settings are fetched from Anthropic's API get no approval prompt at all, so do not tell those users to open a PTY to approve.
  - The dialog remains for Claude apps gateway sign-ins, and possibly for OAuth-token and API-key profiles.
  - server-managed-settings.md has not caught up with 2.1.316.
  - Change: add this to §A.10, with a structured-run notice where it applies. Add the managed-settings approval to the §3.4 list of dialogs Monolith never answers; rejecting it exits the CLI.
  - Evidence: `pages/server-managed-settings.md:365`, `:367`, `external/github-CHANGELOG.md:1905`, `:6790`, `pages/errors.md:6266`.

#### §4.4 Structured transport and trust gate

- **[high] §4.4** (SDK-21 contradicted, SDK-23) - Under `-p` in a folder that was never trusted, `permissions.allow` and `additionalDirectories` from `.claude/settings.json` are NOT used. Claude Code prints a "this workspace has not been trusted" warning to stderr instead. These entries apply only once the CLI's own trust is accepted, which Monolith may not do for the user. That trust is keyed on the git root; a worktree uses the main checkout's root, and trusting a parent folder does not count.
  - The opposite holds for an untracked `.claude/settings.local.json`, or one outside any repository: its allow rules do apply under `-p`, because `-p` counts as accepted for the git check.
  - A tracked local file or a symlinked `.claude` waits for trust. Since 2.1.325, so does a worktree or submodule mounted into a container.
  - On Windows the local file sits next to `settings.json` in the primary working directory, not at the repository root.

  Change: rewrite the list with the source file of each item. Label the `settings.json` allow rules "only if already trusted in Claude Code". Add `settings.local.json` to the files Monolith inspects and re-asks about. Surface the stderr warning. `deny` and `ask` rules always apply. Evidence: `pages/permissions.md:799`, `:803`, `:807`, `:813`, `:815`, `:818`, `:831`, `pages/errors.md:6179`, `external/github-CHANGELOG.md:1098`, `pages/settings.md:89`.
- **[high] §4.4** (SDK-22) - Under untrusted `-p`, project skill frontmatter hooks and skill `allowed-tools` are used. Project subagent frontmatter hooks are not. Since 2.1.218 they need trust for the agent file's own folder; the subagent runs, but its hooks are skipped.
  - Also unused in an untrusted folder: inline subagent `mcpServers`, project `@skills-dir` plugins and `extraKnownMarketplaces`.
  - Hooks in agents passed with `--agents` run without trust.
  - Change: replace "subagent and skill hooks" in the list to match.
  - Evidence: `pages/hooks.md:703`, `:705`, `pages/sub-agents.md:798`, `:800`, `pages/permissions.md:830`, `:832`, `external/github-CHANGELOG.md:6470`.
- **[high] §4.4** (SDK-19) - The listed `apiKeyHelper` and `awsAuthRefresh` are correct. The list misses other helper keys a repository can set:
  - `gcpAuthRefresh`, documented to run under untrusted `-p`;
  - `awsCredentialExport` and `otelHeadersHelper`, inferred from the generic "helper commands" row and their Any-file scope;
  - project skills' `allowed-tools`.

  A project `apiKeyHelper` outranks the subscription login (precedence 4 against 7). Evidence: `pages/permissions.md:830`, `:842`, `pages/authentication.md:273`, `:276`, `pages/google-vertex-ai.md:110`, `pages/settings-reference.md:5288`, `:5410`, `pages/skills.md:625`.
- **[high] §4.4 / Appendix B** (SDK-71) - A repository can move a structured session to API billing, even after the user trusts the folder in Monolith:
  - Under `-p`, `ANTHROPIC_API_KEY` is always used when present, with no approval prompt.
  - Untrusted `-p` applies the project and local `env` block and runs `apiKeyHelper`.
  - Project settings may set `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL`; only the `CLAUDE_CODE_OAUTH_*` variables are ignored.

  The precedence half of the Appendix B step 5 [verify] is now documented: `--settings` outranks project local and shared settings, and `env` values follow those levels. The rule that an empty value means unset is documented only for provider selection.
  - Make the env guard mandatory on every subscription `-p` launch.
  - For subscription profiles, treat a project or local `apiKeyHelper` as blocking: keep `--setting-sources user` for that repository or refuse the structured launch.
  - Abort unless `system/init.apiKeySource` is `none`; that check is necessary but not sufficient.
  - Evidence: `pages/authentication.md:272`, `pages/env-vars.md:105`, `:133`, `pages/settings-reference.md:2460`, `:2469`, `:2495`, `pages/settings.md:217`, `:222`.
- **[high] §4.4** (SDK-10) - The brief gives no basis for the `personal-structured-subscription` flag. Add a "Policy basis" note:
  - **Against public enablement:** the agent-sdk overview and quickstart (third-party developers may not offer claude.ai login or rate limits for their products, Agent SDK agents included, unless previously approved); the Commercial Terms govern SDK use; the legal page's "Authentication and credential use" section; the 13189465 Developers section; and `-p` counts as the Agent SDK.
  - **Possibly for it:** the legal page's carve-out for signing in to the unmodified binary with one's own subscription, including platform hosting.
  - The Consumer Terms clause on automated access is ambiguous for prompts the user types.
  - Keep the flag off until Anthropic answers under §13 step 2 and an ADR records the answer.
  - Evidence: `pages/agent-sdk__overview.md:45`, `:80`, `pages/agent-sdk__quickstart.md:126`, `pages/legal-and-compliance.md:48`, `:55`, `:57`, `external/legal-consumer-terms.txt:50`.
- **[medium] §4.4** (SDK-20, changed) - Since 2.1.238, a `.mcp.json` server's `headersHelper` runs only if the CLI has accepted trust for that folder, under `-p` too. In an untrusted folder the server connects with its static headers and stderr reports that the helper did not run. List it only for folders the CLI already trusts. Evidence: `pages/permissions.md:835`, `pages/mcp.md:1271`, `external/github-CHANGELOG.md:6010`.
- **[medium] §4.4** (SDK-25) - `--setting-sources user` also drops the project's CLAUDE.md and `.claude/rules`, its skills, commands and subagents, and the local settings (CLAUDE.local.md and settings.local.json). It does not block managed settings, `~/.claude.json`, auto memory or claude.ai connectors. Runs that use it skip transcript cleanup. Say so in the UI. Evidence: `pages/agent-sdk__claude-code-features.md:76`, `:86`, `pages/debug-your-config.md:113`, `external/github-CHANGELOG.md:1802`.
- **[medium] §4.4 / §A.9** (SDK-27) - Without `--permission-mode`, a project's `permissions.defaultMode` sets the `-p` mode. Project files cannot set `auto` or `bypassPermissions`, but values such as `acceptEdits`, `dontAsk` or `plan` apply, and the trust table does not gate this. Require `--permission-mode` on every structured launch, new runs and resumes alike. Evidence: `pages/permission-modes.md:67`, `:71`.
- **[medium] §4.4 / §A.4** (SDK-30) - When a session is resumed, interactively or with `-p`, mods already in its mods folder load without asking, and the model can write those mods. Before a structured resume, list them or refuse the resume until the user reviews them. Check in S5. Evidence: `pages/plugins__mods__create.md:64`.

#### §A.13 Structured mode

- **[high] §A.13 / §8.4** (SDK-53, SDK-54) - In `-p`, AskUserQuestion and ExitPlanMode are offered only when the run has a permission host: an SDK `canUseTool` host, or an MCP tool passed with `--permission-prompt-tool`. A `PermissionRequest` hook is not a host. When a host is present, hooks run alongside it and whichever decides first applies.
  - With no host, any call that no rule, mode or hook decides is denied. No decision, an empty 2xx, a hook error, a timeout and a late click all deny the call. So a structured-mode card cannot offer "Answer in terminal".
  - Other rules:
    - since 2.1.302, `-p` starts in Manual (`default`) mode when nothing sets a mode;
    - `PermissionRequest` hooks do not run under `dontAsk`;
    - an answer to either tool needs `allow` plus `updatedInput`;
    - since 2.1.321, an answer that sets `afkTimeoutMs` is denied;
    - resuming in plan mode with `-p` needs `--permission-prompt-tool` and no `--permission-mode`, `--dangerously-skip-permissions` or `--fork-session` (2.1.246+).

  Change: make `--permission-prompt-tool mcp__<monolith>__<tool>`, served by `monolith-relay mcp`, mandatory. Use one approval route per session. Size the hook timeout for a human, and label cards so the user knows that not answering denies the call. Evidence: `pages/hooks.md:2072`, `:2080`, `:2115`, `:2164`, `pages/headless.md:324`, `:342`, `:344`, `pages/hooks-guide.md:947`, `pages/sessions.md:104`, `external/github-CHANGELOG.md:1521`.
- **[high] §A.13 / §A.10 / §8.4** (SDK-56) - The brief mentions neither of two controls.
  - **`--permission-prompts host|none`** (print mode only, 2.1.259+). With `none`, anything that would prompt is denied unless a hook allows it, AskUserQuestion is removed, and elicitations no Elicitation hook answers are cancelled. Denials arrive as `permission_denied` messages and in `result.permission_denials`. Never pass `none` for a session the user is attending.
  - **`permissions.denyInsteadOfPrompting`** (2.1.319+). It can be set in user or managed settings or `--settings`, not by a project, and it applies to PTY sessions too. A `true` from any source wins, so Monolith cannot turn it off. With it on:
    - there is no TUI dialog, so "Answer in terminal" means deny (inference);
    - AskUserQuestion, EnterPlanMode and ExitPlanMode are removed;
    - elicitations work only through an Elicitation hook;
    - `--permission-prompt-tool` and `canUseTool` are never asked;
    - actions that need billed auto-mode classifier requests are denied without the notice;
    - the trust dialog and project MCP approval still block.

  Detect the setting per profile, read-only or by the denial text "this session has no approval surface". Add a §A.10 degrade row, and never set the key in the generated `--settings`. Evidence: `pages/cli-reference.md:117`, `pages/headless.md:344`, `:356`, `:358`, `pages/settings-reference.md:1172`, `:1176`, `:1179`, `:1193`, `:1199`, `:1204`, `:1214`, `pages/settings.md:313`.
- **[high] §A.13 / §3.4 / §4.2** (SDK-68) - User messages sent over streaming input carry provenance and delivery fields:
  - `origin: {kind: "human"}` marks typed text.
  - Text the user did not write goes as its own message with `isSynthetic: true`, no `origin` and `client_composed: true`. Claude Code then assigns origin `unclassified` (2.1.223+).
  - `pasted_content` and `inline_pastes` mark pastes.
  - `client_composed` turns off `@path` expansion and `/` commands (2.1.248+).
  - `priority` is `next` (default), `later` or `now`; `now` interrupts or backgrounds the running work.
  - `shouldQuery: false` appends a message without starting a turn.

  The other origin kinds are reserved; if an app sets one, Claude reads the message as the user's. Add an "Input provenance" subsection that maps the §4.2 input categories to these fields. Never set reserved kinds or the scheduled-trigger origin. Use the default `priority` while Working, and `now` only on an explicit user action. These fields are documented only in the TS SDK reference, with SDK version gates. Evidence: `pages/agent-sdk__typescript.md:1796`, `:1798`, `:1808`, `:1810`, `:2520`, `:2525`, `:2527`, `pages/terminal-config.md:340`.
- **[high] §A.13 / §5.3** (SDK-70) - `system/init` carries a required `apiKeySource`: `ANTHROPIC_API_KEY`, `apiKeyHelper`, `/login managed key` or `none`. The `initialize` control response carries `account`, whose fields `email`, `organization`, `subscriptionType`, `tokenSource` and `apiKeySource` are all optional and have undocumented values. `none` also covers bearer-token and cloud-provider auth, so it does not prove a subscription.
  - For subscription profiles, check `apiKeySource` before the first message and on every init, and stop with a visible reason if it is not `none`.
  - Keep the §5.3 `claude auth status` pin.
  - Never store or log `account.email`; only a salted hash per §5.3 is allowed.
  - The fixture scrubber must cover these fields.
  - Evidence: `pages/agent-sdk__typescript.md:895`, `:922`, `:2133`, `:5162`, `:5169`, `:5347`.
- **[medium] §A.13** (SDK-42) - The `--permission-prompt-tool` contract:
  - return one text block whose text is `{"behavior":"allow"}` (with optional `updatedInput`) or `{"behavior":"deny","message":...}`, and no structuredContent;
  - any other answer is invalid and the call does not run;
  - if the tool is missing when the first decision is needed, the run exits with code 1;
  - since 2.1.199, an allow for an MCP tool marked `requiresUserInteraction` is turned into a deny;
  - since 2.1.285, permission requests from background subagents also reach the tool.

  Evidence: `pages/errors.md:3844`, `:4849`, `:4854`, `pages/mcp.md:1633`, `external/github-CHANGELOG.md:3800`.
- **[medium] §A.13** (SDK-43, SDK-72) - `system/init` names the version field `claude_code_version`, not `version`. `capabilities` is optional and needs 2.1.205. Init also carries `apiKeySource`, `permissionMode`, `mcp_servers` and `mcp_server_errors` (2.1.219+), and `plugins` and `plugin_errors` (with `path`, 2.1.283+). Startup events can come before init. Change: skip events until init, set the bridge and relay-MCP capability flags from these lists, and show `permissionMode` in the session header. Evidence: `pages/agent-sdk__typescript.md:2135`, `:2159`, `:2170`, `pages/headless.md:270`, `:286`, `:295`.
- **[medium] §A.13** (SDK-57, SDK-58) - More of the control protocol is documented now:
  - the `{type: "control_request", request_id, request}` envelope;
  - a `control_response` must echo `request_id`;
  - `initialize` returns `pending_permission_requests` (2.1.268+);
  - `interrupt` accepts `cancel_queued` (2.1.219+);
  - `system/control_request_progress` reports progress;
  - a `set_model` request applies mid-turn.

  Most request subtypes still have no payload schema. `capabilities` is an open set meant for feature detection. Prefer a capability check where one exists, fall back to a version gate otherwise, and treat a missing array as a CLI older than 2.1.205. Evidence: `pages/agent-sdk__typescript.md:929`, `:933`, `:956`, `:1435`, `:2170`, `pages/headless.md:275`, `external/github-CHANGELOG.md:6652`.
- **[medium] §A.13 / §6.3** (SDK-75, SDK-45) - The event list misses several message types:
  - `conversation_reset`: map it to a new VendorSessionRef;
  - `system/status`, covering compacting and `permissionMode` changes;
  - `system/compact_boundary`;
  - `system/permission_denied`, plus `permission_denials` on the result;
  - `tool_progress` heartbeats every 30 s;
  - `system/informational`, `system/hook_*`, `system/thinking_tokens` and `system/commands_changed`;
  - `prompt_suggestion` and `auth_status`.

  Subagent messages carry `agent_id`, which equals the `task_id` of that subagent's task events and stays the same across resume. Build the Tasks tree from it, and use `parent_tool_use_id` only to place a message in the transcript. Evidence: `pages/agent-sdk__typescript.md:1755`, `:1757`, `:5744`, `:6038`, `pages/headless.md:358`.
- **[medium] §A.13 / §A.10 / Appendix B** (SDK-76) - With `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` (2.1.274+), a refused start writes an `error_during_execution` result with a `startup_failure_reason`. Values include org_pin_mismatch, managed_settings_invalid, provider_not_allowed and, on Windows, shell_tool_missing. Add the variable to the Appendix B Add list for structured sessions, and map the reasons to UI messages and §A.10 badges. Evidence: `pages/env-vars.md:413`, `pages/agent-sdk__typescript.md:2060`, `:2103`, `:2111`.
- **[medium] §A.13** (SDK-60) - The 10-minute limit counts continuous idle waiting (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`; 0 means no cap), and the timer restarts after each turn that handles a background result. At the cap, partial results are dropped. A background command from the main conversation holds the run until it exits. `/loop` wakeups hold it only when the prompt was passed as text, not with stream-json input. MCP work is not waited for. Evidence: `pages/headless.md:79`, `:83`, `:86`, `:102`, `pages/env-vars.md:374`.
- **[medium] §A.13** (SDK-61) - To interrupt and keep the session open, send the `interrupt` control request. The turn then ends with an `error_during_execution` result, plus a receipt when `interrupt_receipt_v1` is advertised. SIGINT only ends the turn before the process is stopped. SIGTERM mid-turn exits with code 143 and records no result. Evidence: `pages/headless.md:109`, `pages/agent-sdk__streaming-vs-single-mode.md:220`, `:225`.
- **[medium] §A.13 (Windows)** (SDK-74) - Older CLIs failed on Windows-style stdin: blank CRLF lines killed the session before 2.1.208, unreadable stdin crashed print mode before 2.1.211, and since 2.1.257 input that is not JSONL fails fast. Write single-line JSON ending in LF, never blank lines, and keep stdin a valid pipe for the whole session. Evidence: `external/github-CHANGELOG.md:5541`, `:6679`, `:6757`, `pages/errors.md:4007`.
- **[medium] §A.13 / §9.2** (SDK-73) - Since 2.1.311, stream-json escapes DEL, C1 and Unicode format characters as `\uXXXX`, but the parsed strings contain them again. Sanitize after parsing, render informational messages as plain text, and add hostile-content fixtures. Evidence: `external/github-CHANGELOG.md:2155`, `pages/agent-sdk__typescript.md:2237`.
- **[medium] §8.4 / §A.13** (SDK-81) - Permission requests over the control protocol can carry `defaultToNo`: open on decline, no pre-selected approve, no one-key approve. They can also carry `suppressAlwaysAllowRule`: offer no always-allow choice. They never time out, unlike the 600 s hook default, so `expires_at` is None. Honor these if the control-protocol host route is used. Evidence: `pages/agent-sdk__typescript.md:1431`, `:1432`, `:1437`, `pages/agent-sdk__user-input.md:15`.

#### §10, §5.5

- **[medium] §10.1 / §10.2 S2** (SDK-65) - Hooks behave differently in `-p`. MessageDisplay fires once per assistant message. AskUserQuestion and ExitPlanMode are absent without a host. Async hooks still running at teardown are cancelled. The statusline and OSC 7501 do not apply. Tag every fixture as `-p` or TUI, and record TUI-only behaviour at U2 or replay it with fake-claude. Evidence: `pages/hooks.md:1673`, `:2072`, `:4213`.
- **[low] §5.5** (SDK-82) - `-p` and SDK sessions are left out of the session picker and `claude --continue`. For a structured chat, "Continue elsewhere" copies `claude --resume <id>`. Evidence: `pages/sessions.md:133`.

### Needs CLI or spike

- SDK-26 (§4.4): whether `--settings` (hooks, env, deny rules, retention pin) and the `--plugin-dir` hooks and mod still load under `--setting-sources user`. The docs only imply it. Settle in S5 using the `system/init` `plugins` list and hook events.
- SDK-59 (§A.13): how a stream-json client that is not the SDK becomes the `canUseTool` host. No flag or handshake is documented. Settle in S5; fall back to the relay MCP `--permission-prompt-tool` and record the result in the transport ADR.
- SDK-28 (§4.4): whether a project subagent's `permissionMode` applies under untrusted `-p`. Settle in S5; until then the trust dialog lists subagents' `permissionMode` and `tools`.
- SDK-49 (§A.13 / §6.3): the wire field names of `rate_limit_event`. The TS reference shows `resetsAt` and `utilization`; the Python reference shows `resets_at` and `rate_limit_type`. Settle in S5 with a raw fixture and parse tolerantly.
- SDK-62 (§A.13 Windows): how to interrupt a pipe-connected `claude.exe` on Windows. Candidates are the interrupt control request, closing stdin, and Ctrl+C or Ctrl+Break to a separate process group; the Job Object is the last resort. Settle in S5 on Windows.
- SDK-79 (§10.5 3b / §A.6): which `app.entrypoint` a direct `-p` stream-json run reports. Settle in S5 with the S6 OTLP receiver. The 3b `cli` check applies to PTY sessions only.

Open points inside other items:
- SDK-35: whether stream-json output fails without `--verbose`. Settle with `claude --help` or the error text (needs_cli).
- SDK-14: whether a project `env` block can set `CLAUDE_CODE_SIMPLE=1`, and whether the `--settings` guard clears it. Settle in S5.
- SDK-71: whether an empty value means unset for `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL`, and whether `"apiKeyHelper": ""` in `--settings` neutralizes a project helper. Settle in S5.
- SDK-13: whether a `--plugin-dir` plugin's `.mcp.json` connects under bare. Settle in S5.
- SDK-68: whether raw `-p --input-format stream-json` accepts the provenance fields, and the minimum CLI version for them. Settle in S5.
- SDK-70: the values of `account.organization`, `subscriptionType` and `tokenSource` compared with the §5.3 pin. Settle in S5 with S3.
- SDK-30: whether session mods load on a `-p` resume. Settle in S5.
- SDK-52: whether `requires_action` fires while only a `PermissionRequest` HTTP hook is pending. Settle in S5.
- SDK-56: what the TUI shows when the hook returns no decision with `denyInsteadOfPrompting` on, and where the profile's settings file lives under `CLAUDE_CONFIG_DIR`. Settle in S2 with S3.
- SDK-77: whether the managed-settings dialog still appears after 2.1.316 for profiles that use `CLAUDE_CODE_OAUTH_TOKEN` or an API key. Settle in S3.

### Confirmed

- **§4.1**
  - Support article 15036540: the 2026-06-15 pause "for now", and plan sign-in still draws from subscription limits (SDK-03, SDK-04, GAP-SDK-07, GAP-SDK-09).
  - `--bare` "will become the default for `-p`", with no version given and no opt-out; bare never reads OAuth or the keychain (SDK-11, SDK-12).
  - The press confirms the 2026-05-13 X announcement, the 2026-06-15 start and a separate fixed-size monthly credit (GAP-SDK-01, GAP-SDK-03, GAP-SDK-04).
- **§4.4**
  - `-p` shows no trust dialog, yet runs project settings hooks, applies `env` and connects `.mcp.json` servers whether or not they were approved; `claude mcp list` showing them as pending says nothing about `-p` (SDK-15, SDK-16, SDK-17, SDK-18).
  - `--setting-sources user` is the documented pre-trust launch (SDK-24).
  - The billing label matches current policy (SDK-31).
  - The SDK login rule backs the personal-only flag (GAP-SDK-11).
- **§A.13 flags**
  - `-p` (SDK-32).
  - Both stream-json formats, with one JSON line per message (SDK-33, SDK-34).
  - `--verbose` (SDK-35).
  - `--include-partial-messages`, which covers the main session only (SDK-36).
  - `--replay-user-messages` with `isReplay`, usable to confirm delivery (SDK-37).
  - `--forward-subagent-text` needs 2.1.211 and depth ≥2 needs 2.1.219; forked skills need 2.1.265, 2.1.275 or 2.1.287 (SDK-38, SDK-39).
  - `--include-hook-events` (SDK-40).
  - `--permission-prompt-tool mcp__<server>__<tool>`, with a 30 s wait for the server to connect (SDK-41).
- **§A.13 events**
  - `parent_tool_use_id` (SDK-44).
  - The `task_*` subtypes (SDK-46).
  - `background_tasks_changed` carries the full live set and needs 2.1.203 (SDK-47).
  - `rate_limit_event` is a top-level type, and `credits_required` means plan usage is exhausted (SDK-48).
  - `system/api_retry` (SDK-50).
  - `result.credential_expires_at`, added in 2.1.318 (SDK-51).
  - `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS`, which must be added explicitly because Appendix B strips `CLAUDE_*` (SDK-52).
- **§A.9**: a `-p` resume starts in the mode a new run would (Manual since 2.1.302), so always pass `--permission-mode`. The exception is a plan-mode session resumed with `--permission-prompt-tool` (SDK-55).
- **§10.1**
  - The canary flags are print-only, and the budget cap is a client-side estimate (SDK-63).
  - Hooks, mods and OTEL work in `-p`; `PermissionRequest` only since 2.1.268 (SDK-64).
  - A harness may answer hooks automatically only in spikes (SDK-66).
  - Nested-session behaviour justifies `clean-env.ps1` (SDK-67).
- **§6.5**: spawn `claude.exe` by absolute path, never the `.cmd` or `.ps1` shims, because `cmd.exe` re-parses the command line and an argument can inject commands (SDK-83).
