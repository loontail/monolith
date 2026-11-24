## Settings, permissions and managed policy

This area has 65 claims (SET-01 to SET-65). They cover the per-session `--settings` file, the Appendix B billing guard, the §9.4 isolation deny rules, the §4.4 structured-mode trust gate, bypass mode (§3.7) and the §A.10 managed-policy matrix. The basic mechanics hold:
- `--settings` ranks above user, project and local files and below managed settings.
- Its `disableAllHooks: false` beats a repository.
- `//c/...` is the documented Windows deny syntax.
- Most keys in the degrade matrix behave as the brief says.

Most corrections show that a guard is narrower than the brief claims. The env guard does not stop `apiKeyHelper` or a machine-level Anthropic profile from changing billing. A repository can switch off the `--plugin-dir` bridge through `enabledPlugins` before trust. The deny rules are best-effort, and `allowManagedPermissionRulesOnly` makes the CLI ignore them. `CLAUDE_CODE_SKIP_PROMPT_HISTORY` turns transcripts off; it does not set a retention period.

Evidence paths are relative to the B2 cache. They are under `pages/` unless noted; `github-CHANGELOG.md` and `changelog-2.1.150-2.1.259.md` are under `external/`.

### Deltas

#### Appendix B: billing guard and spawn environment

- **[high] Appendix B items 2 and 5** (SET-06) - **Current fact:** the six variables the guard blanks still exist, and the half of the [verify] about `--settings` outranking project and local settings is documented. But the guard is incomplete:
  - **Three provider selectors are missing.** There are now six, not three: add `CLAUDE_CODE_USE_MANTLE` (added in v2.1.94, so this was a gap in the brief, not a later change), `CLAUDE_CODE_USE_ANTHROPIC_AWS` and `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD`.
  - **Repository `env` blocks can still pick a credential or endpoint.** The documented ignore list does not name these variables, and it may be incomplete (it opens with "They include"):
    - `ANTHROPIC_PROFILE` and `ANTHROPIC_CONFIG_DIR`;
    - `ANTHROPIC_FEDERATION_RULE_ID` with `ANTHROPIC_ORGANIZATION_ID`, plus WIF token variables such as `ANTHROPIC_IDENTITY_TOKEN` and `ANTHROPIC_IDENTITY_TOKEN_FILE`;
    - `ANTHROPIC_AWS_API_KEY`, `ANTHROPIC_FOUNDRY_API_KEY` and `ANTHROPIC_FOUNDRY_AUTH_TOKEN`;
    - `ANTHROPIC_CUSTOM_HEADERS`, which can carry `Authorization`;
    - the six provider base URLs: `ANTHROPIC_BEDROCK_BASE_URL`, `ANTHROPIC_BEDROCK_MANTLE_BASE_URL`, `ANTHROPIC_VERTEX_BASE_URL`, `ANTHROPIC_FOUNDRY_BASE_URL`, `ANTHROPIC_AWS_BASE_URL`, `ANTHROPIC_GOOGLE_CLOUD_BASE_URL`.

  **Change:** add the three selectors and decide whether to blank the other variables too. Replace the [verify] with this: precedence is documented. An empty value counts as unset only for provider selection, so for the API key, auth token, base URL, profile and custom-headers variables it stays a spike (SET-04). Item 2's prefix strip already removes all of these from the inherited environment, so adding the three selectors to its example list is cosmetic.

  Evidence: `env-vars.md:135,144,168,435,436,439`, `github-CHANGELOG.md:8891`, `server-managed-settings.md:253,256,258,439`, `settings-reference.md:2462,2475,2495`, `authentication.md:298,299`.
- **[high] Appendix B items 5 and 6; §5.3** (SET-07, SET-06) - **Current fact:** "So a repository cannot switch billing" is wrong. The guard closes only the env-variable route. Three other routes stay open:
  - (a) **`apiKeyHelper` from project or local settings.** It is a settings key with scope "Any file". It ranks 4th in credential precedence, above subscription OAuth at 7th, and `/login` does not override it. It runs once trust is accepted, also under a trusted parent folder, and in every `-p` or SDK run. Settings hot-reload, so a helper added mid-session takes effect without a restart.
  - (b) **An active Anthropic profile** (`active_config`, or a profile named `default`) in `%APPDATA%\Anthropic` with auth mode `oidc_federation`. It outranks a claude.ai login with no variable set, and the item-2 strip does not touch it.
  - (c) **A fallback after the claude.ai login expires** to another saved credential, such as an `ant auth login` profile. Requests are then "billed to its organization".

  **Change:** replace the sentence with this narrower statement. In item 6 and §5.3, do not claim the pre-launch `claude auth status` check covers these routes:
  - It would refuse a reported `api_key_helper`, but no doc says it evaluates a project or local helper, or how it treats trust.
  - It cannot see mid-session changes.
  - None of the documented `authMethod` values names an Anthropic profile.

  Keep the in-session OTEL `organization.id` check. Do not add `forceLoginMethod` as a block, because it restricts login methods (§3.1). A non-empty `--settings` helper cannot serve as the guard either, because it is itself a non-subscription credential.

  Evidence: `authentication.md:197,260,268,273,276,292,300`, `errors.md:1307,1676`, `settings-reference.md:32,2475,5233,5235,5254`, `permissions.md:826,830`, `settings.md:178`, `cli-reference.md:27`.

#### §A.1 per-session `--settings` (with §3.4)

- **[high] §A.1; §A.4; §A.10** (SET-12, SET-35) - **Current fact:** `disableAllHooks: false` only stops a repository from turning hooks off. It does not stop a repository from disabling the bridge plugin:
  - A `--plugin-dir` plugin has the id `<manifest name>@inline`. It is on unless some settings file sets `"<name>@inline": false`.
  - `enabledPlugins` merges key by key. From lowest to highest the sources are `--add-dir`, user, project, local, flag (`--settings`), managed; the highest source that names an id wins.
  - A repository's `enabledPlugins` applies at session start, before trust. Only `extraKnownMarketplaces` waits for trust.

  **Change:**
  - In the generated `--settings`, add `"enabledPlugins": {"<bridge-manifest-name>@inline": true}` next to `disableAllHooks: false`, give the bridge a distinctive manifest name, and reword the rationale.
  - In §A.10: if managed `enabledPlugins` names the bridge id, or any id with the same name part, as `true` or `false`, the CLI does not load the `--plugin-dir` copy ("locked by managed settings"). Treat that profile as having no bridge (terminal-only).
  - The docs give no `@inline` example with `true` in `--settings`; a spike should confirm the override.

  Evidence: `plugins__loading.md:53,57,163,165,166,168,425,445`, `plugins__org.md:104,105`, `settings-reference.md:4272`, `plugins__cli-reference.md:954`, `settings.md:218`, `permissions.md:843`.
- **[high] §A.1; §3.4** (SET-13, SET-58) - **Current fact:** `--settings` "can set any key your user settings file can set". Six such keys skip, auto-answer, auto-cancel or auto-deny a CLI dialog, or override the user's own `/config` choice:
  - `skipDangerousModePermissionPrompt`: an interactive session counts a `--settings` value as the user accepting the bypass warning.
  - `skipAutoPermissionPrompt`: skips the one-time auto-mode notice.
  - `askUserQuestionTimeout`: auto-submits the options already selected; the default is never.
  - `dialogExpiry`: default `"5m"`. It cancels forwarded or held dialogs and the usage-credits consent prompt, but not permission prompts or AskUserQuestion. `CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS` overrides it.
  - `autoContinueAtUsageLimit`: default `true`. A `--settings` value overrides the user's choice and hides the `/config` row.
  - `permissions.denyInsteadOfPrompting`: auto-denies calls that would prompt, removes AskUserQuestion and the plan-mode tools, and cancels MCP elicitations. A `--settings` `true` beats a managed `false`.

  §A.1 lists none of these keys today, so nothing is violated, but the brief should say so explicitly.

  **Change:**
  - The generated file never contains any of these keys, with any value.
  - Monolith never sets `CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS`.
  - A unit test asserts that the generated JSON holds only allowlisted keys.
  - Monolith may show these keys' values read-only.
  - In §3.4, note that `autoContinueAtUsageLimit` (default `true`) and `dialogExpiry` (default 5m) are CLI-owned defaults that Monolith leaves untouched.

  Evidence: `settings.md:160,313`, `settings-reference.md:1172,1176,1202,1251,1267,1269,2658,2670,2676,2680,2782,2786`, `permission-modes.md:753`, `env-vars.md:434`.
- **[medium] §A.1** (SET-10) - Because `--settings` outranks user settings, its `disableAllHooks: false` also overrides the user's own `true`. That re-enables user, project, local and plugin hooks, mods, the custom status line and the file-suggestion command the user had switched off. Document this, and either write the key only when a project or local file sets `true`, or tell the user. Evidence: `hooks.md:735`, `settings.md:212`.

#### §3.7 bypass mode

- **[high] §3.7; §A.10** (SET-58, SET-13) - **Current fact:** the rule holds, but the brief understates how bypass can be enabled and where it is blocked.

  **Changes:**
  - (a) **Name every enabler.** Three flags enable bypass: `--dangerously-skip-permissions`, its equivalent `--permission-mode bypassPermissions`, and `--allow-dangerously-skip-permissions`. The last one puts bypass in the Shift+Tab cycle and, in an interactive terminal, stops enforcing plan-mode blocks. All three must be per-session opt-in. `permissions.defaultMode: "bypassPermissions"` in user, managed or `--settings` files also starts sessions in bypass (project and local values are ignored since v2.1.257), so Monolith never generates it.
  - (b) **Rewrite "where policy allows".** `permissions.disableBypassPermissionsMode: "disable"` works from any scope, and the strictest value from any source wins. `--restricted` (v2.1.248+) also refuses bypass. Extend §A.10 detection to user, project and local settings, and treat the CLI's rejection as authoritative. Whether the CLI exits on a rejected flag is undocumented.
  - (c) **A worktree is not isolation.** The docs require a container, VM or sandbox runtime "without internet access". A Monolith worktree is not that boundary, and the opt-in UI must say so.
  - (d) **First-launch warning.** The first interactive bypass launch per profile shows a warning dialog. Declining makes the CLI exit. Accepting writes `skipDangerousModePermissionPrompt: true` to user settings (for a per-profile config dir, presumably the profile's own settings; that is an inference).
  - (e) **Never write the skip key.** Monolith never writes or generates `skipDangerousModePermissionPrompt` anywhere.

  The root/sudo refusal applies only on Linux and macOS.

  Evidence: `permission-modes.md:30,694,696,704,706,707,723,739`, `sandbox-environments.md:58`, `cli-reference.md:66,83`, `settings-reference.md:1148,1237,1269,5729`, `github-CHANGELOG.md:5580`, `permissions.md:783`.
- **[medium] §3.7** (SET-59) - In an interactive terminal session where bypass is available, plan-mode blocks are not enforced; only ask rules and critical-path removals still prompt. Monolith's plan-mode UI must not suggest that edits are blocked. Evidence: `permission-modes.md:688`.

#### §9.4 isolation deny rules (with §9.1, §9.8, §A.4)

- **[high] §9.4** (SET-24) - **Current fact:** the mechanism is documented. Restriction-only `Read(...)` and `Edit(...)` denies in `--settings` block in every mode, including bypass, and they match through symlinks and junctions. The stated goal, that the agent "cannot read other accounts' data", is not supported.
  - **What the rules cover:** the built-in file tools (Grep, Glob, @-mentions and IDE context only best-effort). In Bash commands the checker can analyze, they also cover redirection targets and `cat`/`head`/`tail`/`sed`/`tee`.
  - **What they miss:**
    - `grep -r`-style reads that don't name the file;
    - arbitrary subprocesses such as Python or Node scripts;
    - Bash lines the checker can't analyze (the 2.1.268 extension was reverted);
    - as far as any page says, the PowerShell tool. On Windows it is on by default for claude.ai accounts, it is the primary shell, and it has its own `PowerShell(...)` rules.
  - Native Windows runs commands unsandboxed, so nothing enforces the rules at OS level.

  **Change:** call the rules best-effort defense in depth, and name the DACL plus the per-profile layout as the real protection. Keep the Edit denies, because a Read deny does not cover NotebookEdit.

  Evidence: `settings-reference.md:1002`, `permissions.md:351,360,364,366,478`, `sandboxing.md:13`, `permission-modes.md:30`, `tools-reference.md:469,490,496`, `github-CHANGELOG.md:4839`.
- **[high] §9.4; §9.8; §A.10** (SET-25) - **Current fact:** when managed settings set `allowManagedPermissionRulesOnly: true`, the CLI:
  - ignores allow, ask and deny rules in user, project, local and `--settings` files, and ignores `--allowedTools`;
  - hides the always-allow choices in permission prompts and saves no new rules.

  So the §9.4 rules silently stop working. `--disallowedTools` rules keep applying, including after settings reloads (fixed in v2.1.257, below the 2.1.327 gate). A `//path` pattern is root-anchored whatever its source, and `disableSideloadFlags` does not reject `--disallowedTools`.

  **Change:**
  - Also pass every isolation rule as `--disallowedTools "Read(//c/...)" "Edit(//c/...)"`, either always or when the key is set.
  - In §9.8, say the rules travel in both `--settings` and `--disallowedTools`.
  - Add an §A.10 row for the key: rely on the flag copy, offer no always-allow `updatedPermissions` echoes, and show the key in the badge.

  Evidence: `settings-reference.md:815,819,5660`, `changelog-2.1.150-2.1.259.md:81`, `permissions.md:383,402,410`, `cli-reference.md:88`, `managed-settings.md:288`, `tools-reference.md:763`.
- **[high] §9.1; §9.4; §A.4** (SET-28) - **Current fact:** the embedded template is only the source. The CLI runs the on-disk copy in `runtime\<session>\plugin\` and hot-reloads the hooks module (running `register` again) whenever a file there changes, with no documented approval. Files Claude saves during a turn reload when the turn ends.
  - **Writes to protected paths:** the plugin folder and the `--settings` file are protected paths, but writes to them are:
    - prompted in `default` and `acceptEdits`;
    - decided by the classifier in `auto`;
    - denied in `dontAsk`;
    - allowed in `bypassPermissions`, and in `plan` when bypass is available in an interactive terminal.
  - **Gaps:** `permissions.allow` cannot pre-approve these writes. Deny rules do not stop an indirect write from a script, and Windows has no sandbox.

  So one approved or bypassed shell command can replace the observe-only mod with code that, for example, answers `tool.check`, which runs before the permission prompt and can return allow.

  **Change:** add to the threat model:
  - Hash the files in `runtime\<session>\` (plugin and settings.json) before launch, and watch them while the session runs.
  - On any change, mark the bridge untrusted, stop using its events, tell the user and suggest a restart.
  - Never treat mod events as proof of user intent (§3.11).

  Evidence: `plugins__mods__create.md:246,262`, `permission-modes.md:761-765,795,810`, `permissions.md:364,366`, `sandboxing.md:13`, `plugins__mods__events.md:205,230`, `settings.md:180`.
- **[medium] §9.4** (SET-23) - Read/Edit paths use gitignore pattern syntax, and rules you write yourself are not escaped:
  - `[`, `]`, `*`, `?` or a leading `!` in the resolved path act as pattern syntax;
  - a backslash is read as an escape;
  - a single leading `/` in a `--settings` file anchors at that file's directory, not the filesystem root.

  Build rules with forward slashes and always use the `//` prefix. Escape gitignore metacharacters in the resolved path, and unit-test a path that contains spaces, parentheses and brackets. Evidence: `permissions.md:379,401,460`, `github-CHANGELOG.md:5423`.
- **[medium] §9.4** (SET-26) - Optional hardening: `permissions.blockReadsOutsideWorkingDirectories: true` in `--settings` denies Read, Grep, Glob and LSP calls outside the working directories in every mode. A `true` from any file applies; neither a repository nor a managed `false` lifts it. The cost is that reads outside the working directories need `/add-dir` or `--add-dir`. Evidence: `settings-reference.md:1048,1059`.
- **[low] §9.4** (SET-27) - On Windows with Git Bash installed, any Bash deny rule, even a scoped one, silently turns the PowerShell tool off for the session. This doesn't happen when a PowerShell rule or `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` is also set. Keep "no Bash rules", or pair any Bash rule with a PowerShell rule. Evidence: `tools-reference.md:496`.

#### §4.4 structured-mode trust gate (with §4.2, §A.9)

- **[high] §4.4** (SET-33, SET-35, SET-34) - **Current fact:** every item in the brief's list exists, but the list treats them as one group. For a folder the CLI has never trusted, the docs split them in two.
  - **(1) Used by `-p` and the SDK straight away:**
    - settings-file hooks;
    - the `env` block;
    - helper commands: `apiKeyHelper`, `awsAuthRefresh`, and three "Any file" helpers the brief omits: `awsCredentialExport`, `gcpAuthRefresh`, `otelHeadersHelper`. That these three run in untrusted `-p` is inferred from "helper commands such as apiKeyHelper", with medium confidence;
    - project skill hooks, and skill `allowed-tools` (missing from the brief);
    - `.mcp.json` servers, connected whether approved or not.
  - **(2) Used only once the CLI itself trusts that exact folder:**
    - `permissions.allow` and `permissions.additionalDirectories` (`-p` prints a stderr warning instead);
    - project subagent frontmatter hooks;
    - project `@skills-dir` plugins;
    - `extraKnownMarketplaces`, otherwise ignored without a message;
    - inline subagent `mcpServers`;
    - a `.mcp.json` server's `headersHelper`, gated since v2.1.238;
    - `statusLine` and `fileSuggestion`.
  - **Also list:**
    - `enabledPlugins`, which applies at session start without trust. Flag any entry that turns a plugin on and any `<name>@inline: false` (see SET-12).
    - `permissions.defaultMode` set to acceptEdits, plan or dontAsk by a project (auto and bypass are ignored there since v2.1.257).
    - `forceLoginMethod` and `forceLoginOrgUUID`: a project file can enforce claudeai or console on non-terminal login paths, and hide the keyless Console sign-in.

  **Wording fixes:**
  - Replace "subagent and skill hooks" with the two separate entries: skill hooks are in group 1, subagent hooks in group 2.
  - Write the full key name `permissions.additionalDirectories`.
  - List `headersHelper` under `.mcp.json` servers; it is a server field, not a settings key.

  **Notes to add:**
  - CLI trust is keyed on the git repository root (the main checkout's root for a worktree).
  - Trusting a parent folder does not count, and a nested repository or submodule needs its own trust.
  - `proxyAuthHelper` exists only by name, with no reference entry.
  - `processWrapper` is user/managed-only and ignored on Windows.

  Evidence: `permissions.md:803,807,830-835,837,841`, `plugins__org.md:90,104,105`, `mcp.md:1188,1269`, `settings-reference.md:1148,2469,3679,4278,4731,5233,5258,5274,5278,5311,5326,5354,5390,5408,5733`, `statusline.md:1151`, `authentication.md:45`.
- **[medium] §4.4** (SET-30) - `--setting-sources user` also turns off the project's `CLAUDE.md`. Per the SDK source table, project rules, skills, commands and subagents depend on the project source too. Tell the user that until the folder is trusted, structured runs ignore the repository's instructions, skills and agents. Evidence: `debug-your-config.md:113`.
- **[medium] §A.9; §4.2** (SET-37) - Since 2.1.326, passing `--add-dir` (or running `/add-dir`) for a folder the workspace trust doesn't cover shows a CLI trust prompt in interactive sessions, and `claude --bg` refuses such a folder. Expect the prompt, show the terminal and never answer it. Evidence: `permissions.md:695`, `github-CHANGELOG.md:928`.
- **[low] §4.4** (SET-38) - The CLI's trust prompt now names the project settings files it will load and marks those that run commands (2.1.326), and says where the folder's hooks are declared (2.1.329). Monolith's dialog can optionally follow the same layout. Evidence: `github-CHANGELOG.md:150,856`.
- **[low] §4.4** (SET-39) - On Windows, `.claude/settings.local.json` stays in the session's start directory instead of moving to the repository root. The watcher behind "ask again when those files change" must look there. Evidence: `settings.md:89`.

#### §A.10 managed policy (with §3.2, §3.8, §5.3, §A.12)

- **[high] §A.10** (SET-52) - **Changed.** `strictPluginOnlyCustomization` does not justify terminal-only mode. It is managed-only; its value is `true` (lock everything) or an array naming some of `skills`, `agents`, `hooks`, `mcp`.
  - **What it stops:**
    - user, project and local `settings.json` hooks;
    - MCP servers from `~/.claude.json` and project `.mcp.json`;
    - skills-directory plugins;
    - with skills or agents locked, user, project and `--add-dir` skills and agents.
  - **What keeps working:**
    - managed hooks, and the hooks and MCP servers of every other plugin;
    - `--plugin-dir`, which it does not reject (only `disableSideloadFlags` does). Mods are not listed as blocked;
    - the `--settings` statusLine, because the key is not one of the status-line gates.

  So the bridge plugin, its plugin `.mcp.json` and the `--settings` statusLine keep running.

  **Change:** split the row. Keep `allowManagedHooksOnly` and managed `disableAllHooks` as terminal-only. Give `strictPluginOnlyCustomization` its own row: no bridge degrade, show it in the badge.

  **Undocumented:** whether a `hooks` lock also blocks hooks from a `--settings` file (`flagSettings`). This matters only together with `disableSideloadFlags`, when the bridge's hooks can come only through `--settings`. Spike it; if they are blocked, use terminal-only there (the `--settings` statusLine still runs).

  Evidence: `settings-reference.md:3635,3660,3679,3680,4165,4213,4215,4233`, `plugins__org.md:191`, `plugins__loading.md:107`, `managed-mcp.md:36`, `monitoring-usage.md:1373`, `hooks.md:711`.
- **[high] §A.10** (SET-40) - **Current fact:** the locations are settled, but the brief's file-only source list is incomplete.
  - **Files** in `C:\Program Files\ClaudeCode\`:
    - `managed-settings.json`;
    - `managed-settings.d\*.json`, merged after it in alphabetical order (hidden and non-.json files are ignored);
    - `managed-mcp.json`.

    The legacy `C:\ProgramData\ClaudeCode\` file is not read since 2.1.75.
  - **Registry** (missing from the brief): a `Settings` value holding JSON (REG_SZ or REG_EXPAND_SZ):
    - under `HKLM\SOFTWARE\Policies\ClaudeCode`, an admin source;
    - under `HKCU\SOFTWARE\Policies\ClaudeCode`, user-writable and read only when no admin document is present above it.
  - **Ranking:** remote, then HKLM/MDM, then the files, then HKCU.
  - **What can change which source is in force:**
    - Under the default `managedSourcesBehavior: "first-wins"`, only the highest source that has a policy key applies. Lower sources are skipped without a warning, except for a few keys read from every admin source.
    - `"merge"` (v2.1.242+) combines all admin sources.
    - An admin document that exists but can't be read still counts as present.
    - A `policyHelper` named by the selected source replaces all managed settings with its own output.

  **Change:** treat any file or registry value found on disk as "policy may apply", not as the policy in force.

  Evidence: `managed-settings.md:42,103,104,107,113,130,131,136,149,160,231,233,306`, `managed-mcp.md:67`, `github-CHANGELOG.md:9427`.
- **[high] §3.8; §5.3; §A.10** (SET-63) - **New since 2.1.330:** after `claude auth login`, a user can pick an organization managed in Anthropic's Enterprise Admin Console (provider or gateway set under Organization settings > Desktop 3P). The CLI then applies that organization's settings and sends requests through its cloud provider or gateway; the terminal confirms with `Signed in to the organization`.
  - **New managed-only key `enforceAnthropicSignIn`** (v2.1.329+). It requires a claude.ai login on Anthropic's API, or an Admin Console sign-in. The Admin Console sign-in counts only when `forceLoginOrgUUID` names the organization and no `policyHelper` is set. The key is read from the MDM policy or the managed settings file only.
  - errors.md lists new startup and sign-in messages for these cases.

  **Change:**
  - Add this path to §3.8 and to the §A.10 detection sources.
  - Add `enforceAnthropicSignIn` to "respect and show".
  - In §5.3, never let such a sign-in pass as a plain claude.ai subscription profile. Which `authMethod` and organization fields `auth status` reports for it is undocumented, so refuse such a profile or label it "Organization provider/gateway" until a spike records them.

  "Different billing" is a fair inference, not a quoted fact: the sources say only that requests go through the organization's provider or gateway.

  Evidence: `github-CHANGELOG.md:5`, `authentication.md:31,280`, `server-managed-settings.md:15`, `settings-reference.md:5292,5296`, `errors.md:111`, `cli-reference.md:27`.
- **[high] §3.2; §A.10** (SET-64) - **Current fact:** the two files the §3.2 skip list names are correct, but it misses files next to them:
  - `policy-limits.json.stamp.json`, which records which account or API key the cache belongs to;
  - the signature, sync and consent files kept with `remote-settings.json` in the profile's config root. Their names are undocumented. The approval record for server-managed settings is also kept in that directory.

  **Change:** add the stamp file by name. For now, match `remote-settings*` and `policy-limits*` in the profile root [verify: the sidecars may not share the prefix].

  Logout deletes `remote-settings.json`, `policy-limits.json` and the stamp; whether it deletes the other sidecars is undocumented. Since 2.1.314, Claude's file tools ask before editing the local copy of server-managed settings, which shows the CLI treats these files as protected.

  Evidence: `permission-modes.md:809`, `claude-directory.md:379,381`, `server-managed-settings.md:340,348`, `github-CHANGELOG.md:2008`.
- **[medium] §A.10** (SET-45) - Only some startup refusals name a key.
  - **They name the key for:** `disableSideloadFlags`; `deniedModels` and `availableModels`; an empty or wrong-type managed `forceLoginOrgUUID`; and an `allowedProviders` list that is empty or has only unrecognized entries.
  - **They name something else for:**
    - the normal `allowedProviders` case: the permitted providers;
    - the version range: an update or install instruction;
    - gateway policy: the credential and where it is set;
    - an unparseable managed file, drop-in or HKLM value: the source;
    - a read failure: `Unable to read managed policy settings.` plus the source;
    - a `policyHelper` failure: the reason;
    - a declined approval, or a forced or required settings fetch that fails.

  **Change:** replace "CLI startup exits that name a key" with "startup refusals matched against the documented errors.md texts". Map a refusal to a key only where the text names one; otherwise show the refusal text or the source.

  Add an OTEL cross-check: `managed_settings_resolved` events with trigger `refused`, whose `error.type` is one of helper_failed, policy_invalid, provider_not_allowed, consent_rejected, force_refresh_failed, gateway_rejected, version_below_minimum or _OTHER. The CLI does not export this event for an interactive session in an untrusted folder.

  Evidence: `plugins__troubleshooting.md:1189`, `settings-reference.md:5191,5366,5485,5656,5674,5686,5823`, `errors.md:1678,6251,6266,6291,6297,6310,6316,6363,6366,6393`, `monitoring-usage.md:1555,1566,1572`.
- **[medium] §A.10** (SET-43) - The "Organization policy" line that 2.1.261 added to `claude doctor` and `/status` reports the organization's policy (Owner toggles, HIPAA status), not the managed-settings tier. Add `claude doctor`'s `Managed settings (remote)` line (v2.1.248+) and its per-source list of invalid entries as detection sources. `/status` also shows `Setting sources` and `Skipped sources`, but only inside the TUI, where Monolith must not type. Evidence: `github-CHANGELOG.md:5308`, `managed-settings.md:300,306,447`, `server-managed-settings.md:102`.
- **[medium] §A.10; §5.2** (SET-62) - The effective permission mode can change after startup:
  - Terminal sessions start in auto by default (v2.1.283+; on native Windows the auto default needs v2.1.233+).
  - Since 2.1.326, a session with no mode set starts in auto while the organization's policy is still loading.
  - Once settings load, it switches to a server-managed `defaultMode`, or to Manual if settings fail.

  Read the effective mode live (for example from the hooks' `permission_mode` field), not from launch flags, and expect auto as the default. Evidence: `permission-modes.md:77,86`, `github-CHANGELOG.md:896,902`.
- **[medium] §A.10; §A.12** (SET-65) - The managed keys `requiredMinimumVersion` and `requiredMaximumVersion` (v2.1.163+) make the CLI exit at startup when its version is outside the range; `claude doctor`, update and install keep working. A managed ceiling below the 2.1.327 gate makes that profile unusable: show it as an organization-policy block. Evidence: `settings-reference.md:5467`.
- **[low] §A.10; §9.6** (SET-56) - Only the desktop app reads `disableBrowserExternalNavigation`; the terminal CLI ignores it, and only the JSON Boolean `true` takes effect. So applying it in Monolith's pane is a voluntary mirror. Also honor the sibling managed key `browserExternalPageTools` (`"disabled"` or `"disable"`) by keeping agent tools off external pages. Evidence: `settings-reference.md:5505,5521,5524`.

#### §5.6 retention (with §5.2, Appendix B item 2)

- **[high] §5.6; Appendix B item 2** (SET-20, SET-18) - **Current fact:** `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` is not a retention period. With it set, the CLI writes no transcript or prompt history in any mode:
  - the session never appears in `--resume`, `--continue` or up-arrow history;
  - messages are not saved after the fact;
  - a startup notice says transcript saving is off.

  So there is no N for "History kept N days".

  **Change:** split §5.6 bullet 4.
  - (a) A managed or server-managed `cleanupPeriodDays`, or one capped by a managed mod's `settings.read` hook (v2.1.304+), drives "History kept N days".
  - (b) If the variable is set from any source, Monolith keeps nothing for that session either: no archive, no FTS rows, no content-bearing event log, no transcript-tail fallback, and no Resume, Move, Restore or Continue elsewhere. Settings and the session header say "History is not saved".

  **Appendix B item 2:** the variable can reach a session through a shell profile, a wrapper script or a parent process, so the `CLAUDE_*` strip would silently turn transcripts back on. Exempt it from the strip (pass it through when the base environment has it), and never clear it through `--settings` `env`.

  **The `--settings` pin is not absolute (SET-18):** a mod's `settings.read` hook receives every settings layer and can rewrite the merged `cleanupPeriodDays`. The archive passes are the real protection.

  Evidence: `env-vars.md:411`, `errors.md:6033,6036,6041`, `claude-directory.md:397`, `settings-reference.md:2462,2469,2475,5577`, `github-CHANGELOG.md:2444`, `plugins__mods__events.md:348`.
- **[medium] §5.2 step 2; §5.6** (SET-16) - A managed `cleanupPeriodDays` wins: the sweep uses it even when a lower-priority file has errors, and HIPAA does not cap it. But server-managed settings arrive only after the profile signs in to the organization, and that sign-in is step 3. At step 2, check the endpoint sources (file, HKLM, HKCU). Re-evaluate after the sign-in, before showing "History kept N days by your organization's policy". Evidence: `hipaa-setup.md:146`, `claude-directory.md:347`, `authentication.md:191`.
- **[medium] §5.6** (SET-19) - The age sweep removes more than the archive copies:
  - set-aside transcripts (`<session>.orphaned-<ts>-<suffix>.jsonl` and `<session>.jsonl.superseded-<ts>`);
  - `<session>/mcp-tasks/`;
  - `plans/`, `paste-cache/`, `uploads/<session>/`, `dev-mods/<session>/` and `tasks/`;
  - the per-session `images/` folder under the `CLAUDE_CODE_TMPDIR` tree (2.1.275+);
  - the session scratchpad.

  `file-history` also keeps snapshots only for the 100 most recent checkpoints. Decide which of these the archive should cover so that restore works. Evidence: `claude-directory.md:306,310,314,363`.
- **[medium] §5.6** (SET-21) - HIPAA and ZDR exist only on Enterprise plans, not Team.
  - **HIPAA** is visible locally: a startup notice, a `HIPAA configured` footer tag and a `/status` line. Under HIPAA, each sweep also trims `history.jsonl`.
  - **ZDR** covers only Anthropic-side retention and defines no local behavior. Monolith can learn about it only by asking the user, so mirroring local retention for ZDR is a Monolith policy choice, not documented CLI behavior.

  Evidence: `hipaa-setup.md:9,178,182`, `claude-directory.md:377`, `zero-data-retention.md:9`.
- **[medium] §5.6** (SET-17) - The OTEL event `claude_code.retention_sweep` reports `result`, `period_days` (the merged value after `settings.read` hooks) and `skip_reason` (including `user_source_disabled`). Where OTEL is allowed, record it per profile to verify the retention the CLI actually used. Never launch with a `--setting-sources` list that lacks `user` unless `--settings` carries `cleanupPeriodDays`: before 2.1.101, that combination made cleanup ignore the setting and delete history older than 30 days. Evidence: `monitoring-usage.md:1520,1529,1532`, `github-CHANGELOG.md:8751`.

### Needs CLI or spike

- **[high] Appendix B item 5** (SET-04) - Does an empty `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_BASE_URL` in `--settings` `env` cancel the same variable set by a project `.claude/settings.json`? This matters because in `-p` a present key is always used. Check `claude auth status` with the spawn env, and the `/status` Login method and Anthropic base URL rows. Children will see these variables as present but empty. Spike: **S3 profiles**. Evidence: `settings-reference.md:2462`, `env-vars.md:133`.
- **[high] §4.4** (SET-31) - Do `--settings` hooks and the `--plugin-dir` plugin and mod still load under `--setting-sources user`? Indirect evidence says yes, because `--settings` is its own `flag` layer. Run `claude -p --setting-sources user --settings <file> --plugin-dir <dir>` and confirm. Spike: **S2 bridge** (S5 for the stream-json path). Evidence: `plugins__loading.md:53,165`, `plugins__mods__events.md:351`, `agent-sdk__typescript.md:598`.
- **[high] §3.4; §4.2; §A.10** (SET-42) - The docs and the CHANGELOG disagree:
  - The docs say server-delivered shell-command settings, hooks, some env vars and sandbox binaries need a security approval dialog. Rejecting it makes the CLI exit, and the dialog can appear within an hour in a running session.
  - CHANGELOG 2.1.316 says settings fetched for Team and Enterprise logins now apply without an approval prompt.

  Add the dialog to §3.4's never-answer list and to the input gate now. Spike which credential types still see it on 2.1.327 and later: **S3 profiles**. Evidence: `server-managed-settings.md:98,328,334`, `github-CHANGELOG.md:165,1905`.
- **[high] §A.10; §9.3** (SET-49) - 2.1.326 changed how `allowedHttpHookUrls` and `httpHookAllowedEnvVars` apply to managed hooks. Two questions are open:
  - Does a managed list without loopback still block `--plugin-dir` HTTP hooks?
  - Does a project list that lacks Monolith's URL or token variable block the bridge hooks or strip the token?

  If the project case blocks them, add the loopback URL pattern and `MONOLITH_BRIDGE_TOKEN` to both keys in `--settings`. Use that only to counter repository lists, never to widen a managed list. Spike: **S2 bridge**. Evidence: `settings-reference.md:3594,3751`, `managed-settings.md:388`, `github-CHANGELOG.md:932`.
- **[medium] §A.10** (SET-46) - The heuristic that treats no `SessionStart` within 10 s as a pre-session screen must also expect:
  - a managed-settings approval;
  - an "organization settings required" screen;
  - up to 5 s of waiting for the server-managed fetch at a sign-in startup.

  Measure the timeout. Spike: **S2 bridge** with S1 ConPTY. Evidence: `server-managed-settings.md:223,232`, `github-CHANGELOG.md:165`.

Spikes requested inside the deltas above:
- **S3 profiles**, billing (SET-06, SET-07):
  - whether an empty value cancels `ANTHROPIC_PROFILE`, `ANTHROPIC_CONFIG_DIR` and the federation pair, and whether a project `env` block can set them at all;
  - whether `"apiKeyHelper": ""` in `--settings` cancels a project helper;
  - what `claude auth status` reports with a project helper (trusted and untrusted), with an active `oidc_federation` profile, and with an expired claude.ai login next to a `user_oauth` profile.
- **S3 profiles**, other:
  - PowerShell `Get-Content`/`Set-Content` and a Bash `python -c open(...)` on a denied path (SET-24);
  - how the CLI rejects bypass flags under `disableBypassPermissionsMode` (SET-58);
  - whether a project or local `CLAUDE_CODE_SKIP_PROMPT_HISTORY` takes effect after trust (SET-20);
  - the file names only, without reading contents, next to `remote-settings.json` in a Team/Enterprise dev profile (SET-64);
  - what `auth status` reports after an Admin Console sign-in, run only if the user has such an organization (SET-63).
- **S2 bridge**:
  - the `"<name>@inline": true` override in `--settings` and the managed-lock message (SET-12);
  - whether a mid-session edit to the `--settings` file is applied (SET-28);
  - whether a `strictPluginOnlyCustomization` `hooks` lock blocks `--settings` hooks (SET-52);
  - whether `PermissionRequest` still carries `permission_suggestions` under `allowManagedPermissionRulesOnly` (SET-25).
- **S1 ConPTY**: whether the Windows command-line length limit is a problem for a long per-profile `--disallowedTools` list (SET-25).

### Confirmed

- **§A.1**
  - `--settings` takes a path or inline JSON. The file must be a regular file of at most 2 MiB. It can set any key user settings can set, but not Managed or Global-config keys. Since 2.1.323, startup stops when the file is invalid JSON and has a `sandbox` key (SET-01).
  - `statusLine` shape: `type`, `command`, and optional `padding`, `refreshInterval` (at least 1 s) and `hideVimModeIndicator`. It stays blank until trust, and only a managed statusLine runs under `allowManagedHooksOnly` or a non-managed `disableAllHooks: true` (SET-08).
  - `disableAllHooks: false` in `--settings` beats a project `true`; only a managed value can disable managed hooks (SET-09).
  - `preferredNotifChannel: "terminal_bell"` is valid in any file (SET-11).
- **Appendix B item 5; §A.1; §5.6**
  - Precedence, highest first: managed, command line, local, project, user. For a few security-sensitive keys, a stricter lower-level value wins (SET-02).
  - An empty `env` value counts as unset for provider selection; children inherit the empty string (SET-03).
  - `env` is an ordinary key. `--settings` env applies at startup, project/local env after trust or at `-p` startup, and managed env merges per variable and outranks `--settings` (SET-05).
- **§5.6; §5.2**
  - A project file can lower `cleanupPeriodDays`. The silent sweep runs after a session starts, covers the whole config directory, and is skipped for `-p --bare` (SET-14).
  - `3650` is valid: whole days, minimum 1, default 30. `0` is rejected since 2.1.89, and the bug that deleted recent files at very large values was fixed in 2.1.310 (SET-15).
- **§9.4**
  - `//c/Users/<user>/...` is the documented Windows spelling, because paths are normalized to POSIX form. Drive-letter case matches since 2.1.111, backslash and case-variant spellings since 2.1.162 (SET-22).
- **§4.4; §3.10**
  - `--setting-sources user` skips project settings and `.mcp.json`, and since 2.1.281 the restriction carries over to spawned sessions (SET-29).
  - `-p` shows no trust dialog yet runs project hooks, the `env` block and `.mcp.json` servers (SET-32).
  - Trust is stored as `projects["<path>"].hasTrustDialogAccepted` in `.claude.json`. It is per profile under `CLAUDE_CONFIG_DIR` and keyed on the git root; trust accepted in the home directory lasts only for the session (SET-36).
- **§A.10; §3.8**
  - Server-managed settings: Team and Enterprise only, fetched at startup and polled hourly, with the documented eligible credentials and skip conditions. The cache in `remote-settings.json` expires 24 h after the last successful fetch, and MDM/HKLM sources are re-checked every 30 min (SET-41).
  - `managed_settings_resolved` needs v2.1.274+, and its opt-in is honored only from managed, user, `--settings` or the launch environment (SET-44).
  - `disableSideloadFlags` (v2.1.193+) rejects the four flags and plugin folders in `CLAUDE_CODE_PLUGIN_DIRS`; a `--mcp-config` with only in-process `type: "sdk"` servers is still accepted (SET-47).
  - `allowManagedModsOnly`, set in managed `pluginConfigs` under `cc-plugin-sec-default@builtin`, refuses every user mod, including `--plugin-dir` mods (SET-48).
  - `allowManagedHooksOnly` blocks hooks and mods from plugins that managed settings don't force-enable, and narrows the statusLine to managed settings (SET-50).
  - Managed `disableAllHooks` stops all hooks and plugin mods and turns the custom statusLine off; an invalid value is dropped (SET-51).
  - Managed `env` outranks `--settings`, so setting no OTEL for such a profile is right (SET-53).
  - `disableBypassPermissionsMode: "disable"` works from any scope (SET-54).
  - `disableAutoMode: "disable"` is accepted at top level or under `permissions` (SET-55).
  - "Respect and show" still holds for `forceLoginMethod`, `forceLoginOrgUUID`, `allowedProviders` (v2.1.285+) and `cleanupPeriodDays`. The badge should name each key's source rather than assume it is organization policy: `claudeai` or `console` can come from a project file, and `gateway` can come from user settings on a machine with no managed source (v2.1.295+) (SET-57).
- **§3.7; §3.8; Appendix B item 4**
  - Bare mode never reads OAuth credentials or the keychain (SET-60).
  - `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` is for host platforms. When it is set, the CLI ignores provider, endpoint and auth variables in settings files, so Monolith must never set it (SET-61).
