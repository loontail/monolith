## Environment variables, auth, config directory

B2 checked 101 claims in this area: 39 confirmed, 11 partially confirmed, 35 new facts, 11 not found, 4 needing a spike and 1 needing the CLI. The per-profile `CLAUDE_CONFIG_DIR` model, the default-profile rule and most Appendix B strip rules hold. Two statements the plan relies on go too far. First, a config directory does not isolate keyless Console sign-ins: Anthropic profiles in `%APPDATA%\Anthropic` are shared per OS user and can outrank or replace the claude.ai login. Second, the B.5 guard does not stop a repository from switching billing, because `apiKeyHelper`, three new provider selectors and `ANTHROPIC_CUSTOM_HEADERS` sit outside it. Beyond those two:
- Several markers the brief names are undocumented.
- Documented identity, session-credential and header-bearing variables (notably `CLAUDE_AGENT_SDK_CLIENT_APP`) are missing from the never-set list.
- The hard-constraint-2 skip list misses sidecar files.
- The §5.3 pre-launch `claude auth status` check has documented blind spots that S3 must settle.

Evidence is cited as `source:line` in the B2 cache: `pages/` is omitted, `CHANGELOG` is `external/github-CHANGELOG.md`, `support-13189465` is `external/support-13189465.txt`, `brief` is `brief-2026-11-22.md`, and `help-2.1.330/` is the captured CLI help.

### Deltas

#### §3.2 Credentials (hard constraint 2)

- **[high] §3.2 credential stores** (ENV-06) - **Fact:** the macOS Keychain is the only keychain Claude Code documents. No source documents Windows Credential Manager as a Claude Code store; every Windows "Credential Manager" hit is Git Credential Manager. On Windows the login, plugin `sensitive: true` values and very likely the MCP client secrets live in plaintext `<CLAUDE_CONFIG_DIR>\.credentials.json`. The file only inherits its parent ACL; no encryption or DPAPI is described. **Change:**
  - Replace "keychain/Credential Manager entries" with "the macOS Keychain entry (keyed per `CLAUDE_CONFIG_DIR`)". Keep Credential Manager only as an extra precaution, marked "not documented as a Claude Code store".
  - Add a Windows note: the §9.4 protected DACL (user SID and SYSTEM, inheritance off) is the credential's only protection (the reader's inference), so `MONOLITH_HOME\profiles\` must stay on a local, user-only path (no network share or synced folder).
  - Optional: since 2.1.326 Claude's file tools refuse writes to `.credentials.json`. This complements the §9.4 deny rules but does not replace them.
  
  **Evidence:** authentication.md:224, :226, :227; security.md:67; self-hosted-environments-testing.md:201; settings-reference.md:4376; mcp.md:1122; CHANGELOG:912, :7378.
- **[high] §3.2 skip list incomplete** (ENV-08) - **Fact:** the five listed names are right, and with `CLAUDE_CONFIG_DIR` set all of them sit inside the profile dir. More config-dir files hold account identity, approvals or tokens:
  - `policy-limits.json.stamp.json`, which records which account or key the cache belongs to;
  - undocumented signature, sync and consent sidecars next to `remote-settings.json`;
  - the approval memory for server-managed settings;
  - `ide/<port>.lock`, which holds an IDE auth token;
  - `.oauth_refresh.lock.owner.tmp.*` files.
  
  **Change:**
  - Skip by prefix: `.credentials.json`, `.claude.json`, `backups/`, `remote-settings*`, `policy-limits*`, `ide/`, `.oauth_refresh.lock*`. The only exception stays deleting a whole profile after logout.
  - Add: "Monolith never deletes `agent-memory/`, `jobs/`, `daemon/` and leaves `sessions/` to the CLI". `session-env/` is documented as deletable, so do not add it to the keep list.
  - Spike: list (never open) the sidecar names in a signed-in dev profile and find where the claude.ai-login approval memory lives.
  
  **Evidence:** claude-directory.md:320, :332, :379, :381, :385, :389, :482; permission-modes.md:809; server-managed-settings.md:340, :342, :348; errors.md:6284; vs-code.md:941, :942; CHANGELOG:912, :1002.
- **[high] §3.2, §5.4 what the no-touch files hold; logout side effects** (ENV-07) - **Fact:** on Windows `.credentials.json` holds:
  - the claude.ai or Console login;
  - sensitive plugin `userConfig` values;
  - MCP OAuth sign-ins and client secrets (very likely: the docs say only "a credential store" or "a credentials file").
  
  `.claude.json` holds account details, per-project trust, personal MCP servers and UI toggles, and may hold an API key that a Console login created. `backups/` holds the five newest `.claude.json` copies plus any copy that would not parse. `claude auth logout` and `/logout` also delete saved MCP logins and plugin secrets (2.1.323, all platforms). **Change:** in §3.2, add this as the rationale; the rule itself is unchanged. In §5.4:
  - Before logout or remove, warn that MCP logins and plugin secrets must be re-entered.
  - If the CLI prints "Your account or API key may still be in the config file. Run claude auth logout.", show it and let the user run logout again.
  - Monolith never edits `.claude.json`.
  
  **Evidence:** authentication.md:226; settings-reference.md:4376; CHANGELOG:9203, :1162, :1360; errors.md:1589, :1600, :1820; mcp.md:1122; sandboxing.md:556; troubleshoot-install.md:1263; claude-directory.md:111, :320.
- **[medium] §3.2 login-terminal rule** (ENV-67) - **Fact:** `claude setup-token` prints a one-year credential into whatever terminal runs it, including a Monolith extra terminal. **Change:** apply the login-terminal rules to every terminal: no persisted scrollback, no terminal search indexing, no buffers in crash reports. Optionally detect a typed `claude setup-token` or `claude auth login`. **Evidence:** authentication.md:323.
- **[medium] §3.2 clicked URLs** (ENV-79, ENV-93) - **Fact:** since 2.1.202 the sign-in URL is a single OSC 8 hyperlink, and a link's target can differ from its visible text. Claude Code also opens the browser itself on first login. It refuses to link UNC paths because opening one "can send your Windows credentials to the host it names". **Change:** before opening, show the OSC 8 URI, not the link text. Open http(s) only, never `file://` or UNC targets from terminal output or the mirror. Never intercept the CLI's own browser launch. **Evidence:** CHANGELOG:6922; env-vars.md:493; authentication.md:13; fullscreen.md:108; permissions.md:286.
- **[medium] §3.2, Appendix B.3 short sign-in link** (ENV-78) - **Fact:** 2.1.330 shortened the sign-in link for `/login`, `claude auth login` and `setup-token`. `CLAUDE_CODE_FULL_SIGN_IN_LINK=1` prints the full claude.ai URL instead. The short link's host is undocumented. **Change:** allow the variable in the per-profile allowlist (it is not an identity marker). Spike the short-link host so the "show full URL" confirmation stays meaningful. **Evidence:** env-vars.md:318; CHANGELOG:92.

#### §3.3 Honest identity (hard constraint 3)

- **[high] §3.3, Appendix B.2/B.3/B.4 `CLAUDE_AGENT_SDK_CLIENT_APP`** (ENV-28, GAP-ENV-03, GAP-ENV-04) - **Fact:** the SDK references say to set it "to identify your app in the User-Agent header". errors.md says Claude Code itself copies the value into a request header on direct-API and gateway requests, and rejects line breaks, NUL or characters above U+00FF with "Invalid request header from the environment". It is not in env-vars.md, has no CHANGELOG entry and no documented value format, and no doc says whether the interactive TUI reads it. The brief never names it. **Change:**
  - Name it in §3.3 next to `ANTHROPIC_CUSTOM_HEADERS` as a header-bearing variable.
  - List it explicitly in B.2: an inherited value is another app's identity.
  - Add it to the B.4 never-set list.
  - In B.3, reject any `CLAUDE_AGENT_SDK_*` name.
  - Name it in the B.7 test.
  - Treat an "Invalid request header" error that names it as an Appendix B leak.
  
  **Open:** the readers disagree on the end state. GAP-ENV-03 treats it as a forbidden custom User-Agent, so §5.3 should refuse a spawn env that contains it. ENV-28 calls it the documented honest identification route and proposes a pre-Phase-4 policy ADR on whether structured mode should set an ASCII value such as `Monolith/<version>`. Both agree it stays unset in all modes until then. It cannot be checked by interception, because §3.3 forbids a proxy. **Evidence:** agent-sdk__typescript.md:562; agent-sdk__python.md:896; errors.md:1238, :1240, :1242, :1254; support-13189465:33.
- **[high] §3.3, Appendix B.2/B.4 `CLAUDE_AGENT_SDK_*` naming** (GAP-ENV-01, GAP-ENV-02, ENV-27, GAP-ENV-05, GAP-ENV-06, GAP-ENV-07) - **Fact:** the family exists, but its only named member, `CLAUDE_AGENT_SDK_VERSION`, is documented nowhere. No source says a parent session exports it; the documented subprocess exports are `CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION` and `CLAUDE_PID`. The documented members are:
  - `CLIENT_APP` (identity);
  - `DISABLE_BUILTIN_AGENTS` (`-p`/SDK only). It removes every built-in subagent, including general-purpose, so an Agent call without `subagent_type` fails.
  - `MCP_NO_PREFIX` (SDK-created MCP servers only).
  
  The two toggles change behavior; they are not "first-party markers". **Change:** reword §3.3 to "`CLAUDE_AGENT_SDK_*` (CLIENT_APP sets the User-Agent; the others are SDK-only behavior toggles), all stripped". Keep `CLAUDE_AGENT_SDK_VERSION` only as an undocumented name with [verify]. Optionally say in B.2 that the strip also covers any future `-p` spawn. **Evidence:** env-vars.md:191, :192, :193, :458; sub-agents.md:87; errors.md:5013; agent-sdk__typescript.md:562.
- **[high] §3.3, Appendix B.2/B.4 `CLAUDE_CODE_ENTRYPOINT`** (ENV-17) - **Fact:** the name appears in no current source: pages, llms.txt, the CHANGELOG or help-2.1.330. The documented signal is the opt-in OTel attribute `app.entrypoint`, enabled with `OTEL_METRICS_INCLUDE_ENTRYPOINT=true` (v2.1.152+), and the docs say to use `cli` for interactive CLI sessions. Its example values are:
  - local: `cli`, `sdk-cli`, `sdk-ts`, `sdk-py`, `claude-vscode`, `claude-desktop`, `claude-desktop-3p`, `claude-in-slack`;
  - cloud: `remote`, `remote_desktop`, `remote_mobile`.
  
  `local-agent` appears only in the MCP server-type text. **Change:** mark the variable "undocumented, observed in parent environments". Keep stripping it (the prefix rule does) and never set it. Name `app.entrypoint` = `cli` as the documented acceptance check; it is already in §A.6, S2 and Phase 3b. **Evidence:** brief:666; env-vars.md:524; monitoring-usage.md:630, :1029, :1612; CHANGELOG:7700.

#### §5.1 Profile model

- **[high] §5.1, §5.3, Appendix B: shared Anthropic profiles** (ENV-03, ENV-10) - **Fact:** each config dir has its own settings, session history and "claude.ai login or API key". The keyless Console sign-in is stored outside it, as an Anthropic profile in `%APPDATA%\Anthropic`. That directory belongs to the OS user, so every profile shares it.
  - An active profile (`active_config`, or one named `default`) is discovered with no env var, so stripping `ANTHROPIC_*` does not disable it.
  - An `oidc_federation` profile ranks above a claude.ai login.
  - A `user_oauth` profile (from `ant auth login` or the keyless sign-in) ranks below a working login, but takes over once that login expires and cannot refresh, billed to its own organization. Since 2.1.319 the CLI warns when this happens and prints the billed organization at startup.
  - The documented `authMethod` values have no profile or federation value, so the brief must not claim that the pre-launch check catches this.
  
  **Change:**
  - In §5.1, change the wording to "settings, session history and claude.ai login or saved API key", and add the shared-profile exception.
  - In §5.3, warn or refuse near login expiry (use the earlier date, ENV-71), and compare OTEL `organization.id` during the session. StopFailure fires only on API errors, so it misses a fallback that succeeds.
  - Extend the keyless warning to say the sign-in also writes a shared `user_oauth` profile.
  - Add a note in Appendix B. Isolation via `ANTHROPIC_CONFIG_DIR` stays a spike (ENV-91).
  
  **Evidence:** authentication.md:50, :56, :123, :140, :260, :292, :300, :306; errors.md:1734; CHANGELOG:1553, :1554; cli-reference.md:27; hooks.md:50; server-managed-settings.md:256, :258.
- **[high] §5.1, §5.3, Appendix B.3 settings `env` can relocate the config dir** (ENV-12) - **Fact:** user settings, `--settings` and managed settings can set `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_TMPDIR`. A settings value "applies in most sessions" over the spawn env; the exceptions are the Desktop app and self-hosted runners, and Monolith is neither. Project and local settings cannot set it (2.1.251+). Endpoint-managed values apply at startup. Server-managed values are withheld until the fetch confirms, then apply for the rest of the session. **Change:**
  - Add this to §5.1 and B.3.
  - In §5.3, keep the `configDirectory` check mandatory before every launch, and add "config directory relocated by a settings `env` entry" as a named refusal reason.
  - Never put either variable in the generated `--settings` env.
  - Flag an `env.CLAUDE_CONFIG_DIR` entry in profile status.
  
  **Evidence:** env-vars.md:86, :103, :107, :451; settings-reference.md:2461, :2468, :2477; server-managed-settings.md:250, :255, :258, :260; CHANGELOG:5056, :5673.
- **[medium] §5.1, Appendix B.3, §A.11 effective temp path** (ENV-15) - **Fact:** on Windows Claude Code appends `\claude\`, so the tree is `<profile>\tmp\claude\<project-hash>\<session-id>\`, holding `scratchpad\`, `tasks\<id>.output` and `images\`. On native Windows a Bash `$TMPDIR` falls back to it. A user or managed settings value replaces Monolith's. **Change:** document the effective path and the override. **Evidence:** env-vars.md:429; claude-directory.md:314, :359, :361.
- **[medium] §5.1, §5.6 temp retention** (ENV-16) - **Fact:** scratchpads last as long as their transcript. Normally the OS clears them because they sit under system temp, and `claude purge` does not touch temp. Under `<profile>\tmp\` with `cleanupPeriodDays: 3650`, scratchpads, pasted images and task outputs, which may hold secrets, would pile up for about 10 years. **Change:** add a Monolith cleanup policy for `<profile>\tmp\`: remove session trees N days after the session ends, after archiving. Include it in "Delete profile data". **Evidence:** claude-directory.md:363, :409.
- **[medium] §5.1, Appendix B.2 persisted `CLAUDE_CONFIG_DIR`** (ENV-90) - **Fact:** user-persisted variables appear in the default environment block, and the prefix rule strips them. Default-profile detection would then look at `%USERPROFILE%\.claude` instead of the user's real login directory. **Change:** if the block has `CLAUDE_CONFIG_DIR`, offer that directory as the "existing login" profile. List the stripped persisted `CLAUDE_*` names in the one-time notice. **Evidence:** env-vars.md:42, :451.
- **[low] §5.1 shared paths** (ENV-14) - **Fact:** these stay outside every profile: `%USERPROFILE%\.local\bin\claude.exe`, the installer's `%USERPROFILE%\.claude\downloads`, `%APPDATA%\Anthropic`, the temp tree (unless `CLAUDE_CODE_TMPDIR` is set), managed settings, and `/heapdump` output on the Desktop, which contains credentials. **Change:** note that `%USERPROFILE%\.claude` can exist from the installer alone, and that heap snapshots land on the Desktop for any profile. **Evidence:** troubleshoot-install.md:125, :731; troubleshooting.md:48.

#### §5.3 Identity pinning (with §5.2 step 4)

- **[high] §5.2 step 4, §5.3 `authMethod` check** (ENV-69) - **Fact:** the documented values are `none`, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper` and `third_party`. Before 2.1.286 a Console sign-in's stored API key was reported as `claude.ai`; the 2.1.327 gate covers this. No doc says what is reported for:
  - an Anthropic profile (`user_oauth`, including keyless);
  - federation (`oidc_federation`);
  - a Claude apps gateway session;
  - Team/Enterprise versus Pro/Max logins.
  
  **Change:**
  - List the values. Accept only an exact `claude.ai`; refuse unknown or missing values and show what was found.
  - Keep the §A.12 gate at 2.1.286 or later.
  - Until the S3 spike reports, document a profile or federation credential overriding the login as a known mismatch risk.
  
  **Evidence:** cli-reference.md:27; CHANGELOG:3691, :3705; authentication.md:56, :123, :278, :300.
- **[medium] §5.2, §5.3 Enterprise Admin Console sign-in** (ENV-77) - **Fact:** since 2.1.330 `claude auth login` can sign in to an Admin Console organization. It then applies that organization's settings and its cloud provider or gateway, so the result is not a subscription profile. **Change:** name this path in §5.3 with its own refusal message. **Evidence:** CHANGELOG:5; authentication.md:31.
- **[medium] §5.1, §5.3 `auth status` is not read-only** (ENV-73) - **Fact:** it creates `.claude.json` when the file is missing. Short commands that exited mid-refresh used to sign users out (fixed in 2.1.301 and 2.1.317). It left a Console-profile lock behind until 2.1.325. **Change:** never kill it early, and serialize it per profile. Note that first-run detection may create the user's `~/.claude.json`. **Evidence:** claude-directory.md:265; CHANGELOG:2556.
- **[medium] §5.3 "same account"** (ENV-85) - **Fact:** one email can hold both an individual account and a Team/Enterprise account. No technical conflict between two config dirs signed in to one account is documented. **Change:** define "same account" as the same organization id plus the same email hash. **Evidence:** support-13189465:53.

#### Appendix B.1-B.4 Base, strip, add, never set

- **[high] Appendix B.4/B.2/B.3/B.7 hosting identity, session-credential and parent-session variables** (ENV-86) - **Fact:** documented but missing from B.4:
  - account identity: `CLAUDE_CODE_ACCOUNT_UUID`, `_USER_EMAIL`, `_ORGANIZATION_UUID`. They are "ignored from every file", so the launch env is the only way to set them.
  - cloud and runner markers: `CLAUDE_CODE_REMOTE`, which changes behavior (SDK `bypassPermissions` then skips the callback), plus `CLAUDE_CODE_REMOTE_*`, `CLAUDE_CODE_ENVIRONMENT_KIND` and `CLAUDE_RUNNER_*`.
  - session credentials: `CLAUDE_CODE_SESSION_ACCESS_TOKEN` (an `sk-ant-cc-` JWT) and `CLAUDE_SESSION_INGRESS_TOKEN_FILE`.
  - parent-session markers: `CLAUDE_CODE_BRIDGE_SESSION_ID` and `CLAUDE_JOB_DIR`.
  
  B.2 already strips all of these by prefix. `CCR_SESSION_ACCOUNT_EMAIL` (PII) and `CCR_FORCE_BUNDLE` escape B.2. **Change:**
  - Add them to B.4.
  - Add `CCR_` to the B.2 prefixes.
  - The B.3 allowlist rejects every B.2-removed and B.4 name, except names B.3 itself adds and explicit non-identity names.
  - The B.7 test sets these names, including `CCR_SESSION_ACCOUNT_EMAIL`.
  
  **Evidence:** CHANGELOG:3087, :8772, :9795; settings-reference.md:2503; env-vars.md:190, :222, :381, :457; agent-sdk__typescript.md:1620; self-hosted-environments-configuration.md:38, :39, :47, :49.
- **[high] Appendix B.4/B.3/B.7, §A.10 OS directory and machine-config variables** (ENV-57) - **Fact:**
  - server-managed-settings lists `HOME`, `XDG_CONFIG_HOME`, `APPDATA` and `USERPROFILE` among the "credential-source and configuration-directory selectors" (v2.1.223+). An organization's confirmed server-managed env can still set them.
  - Since 2.1.251, project and local settings cannot set the file-location variables or the Windows program and machine-config variables (`SystemRoot`, `ComSpec`, `ProgramData`, `LOCALAPPDATA`, `PATHEXT`, `PSModulePath`, `ProgramFiles*`).
  - `USERPROFILE` locates `~/.claude` and `~/.claude.json`; `APPDATA` locates `%APPDATA%\Anthropic`.
  - A stray `HOME` caused a Windows bug (2.1.221).
  
  **Change:**
  - B.4: pass these through exactly as `CreateEnvironmentBlock` returns them, and never add `HOME`.
  - Keep them out of the B.3 allowlist, the B.5 `--settings` env and the `clean-env.ps1` NAME=VALUE allowlist.
  - The B.7 test asserts that the child's values equal the default block, with no `HOME` added.
  - Add a §A.10 note on server-managed env.
  - Spike whether claude.exe prefers `HOME` over `USERPROFILE`.
  
  **Evidence:** server-managed-settings.md:256, :258; settings-reference.md:2477, :2478, :2501; claude-directory.md:11; mcp-quickstart.md:128; authentication.md:292; managed-mcp.md:343; CHANGELOG:6389.
- **[medium; high for `IS_DEMO` and `CI`] Appendix B.2/B.4/B.7, §5.2 step 3 unprefixed variables that pass through** (ENV-56) - **Fact:** these pass from the user's block into every spawn, the login terminal included:
  - `CI`: while `CI` is unset, a `/login`-saved API key beats profiles and federation; with `CI` set, trust handling changes.
  - `BROWSER`: documented for WSL2 only.
  - `DISABLE_LOGIN_COMMAND` / `DISABLE_LOGOUT_COMMAND`: hide `/login` and `/logout`, which breaks the `claude` then `/login` path.
  - `DISABLE_EXTRA_USAGE_COMMAND`, `DISABLE_UPGRADE_COMMAND`.
  - `DISABLE_UPDATES`: stricter than `DISABLE_AUTOUPDATER`.
  - `IS_DEMO`: any non-empty value turns it on, including `0` and `false`. It hides email and organization, skips onboarding, and the session starts without the trust question, so the folder stays untrusted. This bears on hard constraint 10 and §A.4.
  - `DISABLE_TELEMETRY`, `DO_NOT_TRACK`, `DISABLE_GROWTHBOOK`: turn off feature-flag fetching. Remote Control stays available with only the first two set (2.1.283+), unless the organization requires Trusted Devices.
  
  Since 2.1.311 the VS Code extension itself sets `DISABLE_TELEMETRY`, so never setting these is a project choice, not a docs rule. **Change:**
  - B.2: note that these pass through unchanged.
  - B.4: Monolith never sets them.
  - Warn once when `IS_DEMO`, `DISABLE_LOGIN_COMMAND` or `CI` is inherited.
  - §5.2 step 3: when `DISABLE_LOGIN_COMMAND` is set, offer only `claude auth login` [verify].
  - B.7: add these names.
  - Do not claim that turning telemetry off removes Remote Control.
  
  **Evidence:** authentication.md:302; CHANGELOG:1937, :2170; troubleshoot-install.md:1224; env-vars.md:470, :472, :476, :477, :483, :484, :485, :486, :497, :608; cli-reference.md:25; errors.md:3570; remote-control.md:36, :37.
- **[medium] Appendix B.4, §4.2 request-modifying variables** (ENV-87) - **Fact:** these documented variables change requests: `ANTHROPIC_BETAS` (works with a subscription), `CLAUDE_CODE_EXTRA_BODY`, `CLAUDE_CODE_GATEWAY_HINT_HEADERS=0`, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, `CLAUDE_CODE_DISABLE_CFC_PROMPT` ("for hosts that embed Claude Code") and `CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT`. **Change:** add them to B.4. Allow them in the allowlist only with a "modifies requests" warning. **Evidence:** env-vars.md:143, :249, :310, :319.
- **[medium] Appendix B.2/B.3 session-breaking `CLAUDE_` variables** (ENV-88) - **Fact:** these would break a session if inherited or allowlisted:
  - `CLAUDE_CODE_SIMPLE`, which equals `--bare`, so OAuth is not read;
  - `CLAUDE_CODE_SAFE_MODE`: no plugins, hooks or statusline, and children inherit it;
  - `CLAUDE_CODE_PLUGIN_DIRS`, `CLAUDE_CODE_SHELL_PREFIX`, `CLAUDE_CODE_SKIP_PROMPT_HISTORY`, `CLAUDE_CODE_RESTRICTED`, `CLAUDE_ENV_FILE`.
  
  **Change:** cite them as the reason the whole prefix is stripped. Block `CLAUDE_CODE_SIMPLE` in the allowlist, and put the others behind a warning. **Evidence:** env-vars.md:367, :392, :399, :400.
- **[medium] Appendix B.2 cloud-provider credentials** (ENV-58) - **Fact:** unprefixed `AWS_BEARER_TOKEN_BEDROCK`, `AWS_*` (profile, keys, session token, config files, `AWS_ENDPOINT_URL*`), `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT`, `GCLOUD_PROJECT`, `CLOUD_ML_REGION` and `VERTEX_REGION_*` act only with a provider selector, but they reach every subprocess. **Change:** name them in the B.2 provider notice. Consider stripping `AWS_BEARER_TOKEN_BEDROCK` and `GOOGLE_APPLICATION_CREDENTIALS` for subscription profiles. **Evidence:** env-vars.md:185, :569; google-vertex-ai.md:87.
- **[medium] Appendix B.1/B.2 proxy and TLS variables** (ENV-59) - **Fact:** `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `ALL_PROXY`, `NODE_EXTRA_CA_CERTS` and `NODE_TLS_REJECT_UNAUTHORIZED` reroute or re-trust all traffic, the OAuth bearer included. Server-managed settings withhold them for that reason. They pass Appendix B, which is right for corporate networks, but the prefix rule strips the mTLS pair `CLAUDE_CODE_CLIENT_CERT`/`_KEY`. **Change:** state that the pass-through is deliberate. Warn on `NODE_TLS_REJECT_UNAUTHORIZED=0`. Tell mTLS users to allowlist the cert and key, keeping the passphrase secret. **Evidence:** env-vars.md:496; server-managed-settings.md:250.
- **[medium] Appendix B.3 `TERM_PROGRAM=Monolith` capability effects** (ENV-89) - **Fact:** with an unknown `TERM_PROGRAM`, Claude Code:
  - enables most hyperlinks only when it detects support;
  - may skip synchronized output unless its capability probe gets an answer;
  - shows literal `~~` instead of strikethrough.
  
  **Change:** check all three in S1. If needed, add `FORCE_HYPERLINK`, `CLAUDE_CODE_FORCE_SYNC_OUTPUT` and `CLAUDE_CODE_FORCE_STRIKETHROUGH` to the Add list; they are not identity markers. **Evidence:** env-vars.md:313, :314, :493.
- **[medium] Appendix B.2, §A.14 `CLAUDE_CODE_SSE_PORT`** (ENV-23) - **Fact:** undocumented. The documented IDE link is `<CLAUDE_CONFIG_DIR>\ide\<port>.lock` with the `X-Claude-Code-Ide-Authorization` header, plus `CLAUDE_CODE_AUTO_CONNECT_IDE`. **Change:** mark the variable undocumented. Base §A.14 on the lock files and on `--ide` / `CLAUDE_CODE_AUTO_CONNECT_IDE` (S7). **Evidence:** vs-code.md:941; env-vars.md:215.
- **[medium] Appendix B.2 other undocumented names** (ENV-21, ENV-25, ENV-47, ENV-48) - **Fact:** `CLAUDE_CODE_SESSION_ATTENDED`, `CLAUDE_CODE_EXECPATH`, `ENABLE_IDE_INTEGRATION` and `TERMINAL_EMULATOR` appear in no source. **Change:** mark them "undocumented (observed or third-party)" and keep stripping them. **Evidence:** env-vars.md:186; no source for the others.
- **[low] Appendix B.2 `CLAUDE_CODE_ENABLE_TASKS`** (ENV-24) - **Fact:** this is a documented user toggle (`0` gives TodoWrite), not a parent or IDE export. Since 2.1.268 the Task tools, and with them the TaskCreated/TaskCompleted hooks, are off by default on models newer than Opus 4.7, Sonnet 4.6 and Haiku 4.5. **Change:** move it out of the marker list; it is still stripped and can be allowlisted. Add `CLAUDE_CODE_ENABLE_TODO_TOOLS` (2.1.233+) as an allowlist candidate, which matters for §A.2 and the Plan pane. **Evidence:** env-vars.md:303, :305; CHANGELOG:10181; hooks.md:2740; tools-reference.md:630, :632, :643.
- **[low] Appendix B.2 trace context** (ENV-55) - **Fact:** `TRACEPARENT` and `TRACESTATE` are honored when inherited by `-p` and SDK runs; interactive sessions ignore them. Neither name matches the removal prefixes. **Change:** add both to the B.2 removal list (relevant to structured mode). **Evidence:** monitoring-usage.md:215, :221; agent-sdk__observability.md:162.

#### Appendix B.5 Settings guard and repository settings

- **[high] Appendix B.5, §A.1 guard list and empty-value semantics** (ENV-60, ENV-61) - **Fact:**
  - Documented: `--settings` applies above user, project and local settings and below managed. An empty `env` value counts as unset only "for provider selection". Settings cannot remove a variable, and subprocesses inherit the empty string.
  - Empty `ANTHROPIC_BASE_URL` is covered only by an implication, for user settings and the server-managed fetch check. Empty `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` handling is undocumented, and the CHANGELOG decides empty-string handling per variable.
  - The guard misses `CLAUDE_CODE_USE_ANTHROPIC_AWS`, `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD` and `CLAUDE_CODE_USE_MANTLE`, which project settings can set.
  - It also misses `ANTHROPIC_CUSTOM_HEADERS` (it can carry `Authorization`), `ANTHROPIC_PROFILE` and the federation pair (both rank above claude.ai), and the undocumented `CLAUDE_CODE_USE_GATEWAY` (low risk).
  
  **Change:**
  - Add the three selectors and `ANTHROPIC_CUSTOM_HEADERS` (optionally `CLAUDE_CODE_USE_GATEWAY`) as `""` in B.5 and §A.1.
  - Generate the guard from one table of every documented provider selector and credential variable.
  - Replace the [verify] with the documented, implied and undocumented split.
  - Drop or qualify "so a repository cannot switch billing".
  
  **Evidence:** settings.md:160; env-vars.md:105, :133, :144, :435, :436, :439; settings-reference.md:2462, :2469, :2475, :2495; server-managed-settings.md:258, :413, :417; authentication.md:270, :271, :272, :275; claude-models-on-google-cloud-anthropic-managed.md:51; amazon-bedrock.md:619; claude-platform-on-aws.md:76; CHANGELOG:5247, :8870.
- **[high] Appendix B.5, §5.3 `apiKeyHelper` bypasses any env guard** (ENV-63) - **Fact:** `apiKeyHelper` is a top-level settings key with scope "Any file", at precedence #4, above `/login` (#7). Its output is sent as `X-Api-Key` and `Authorization: Bearer`. Workspace trust is not a reliable gate: a repository helper is used when only a parent folder is trusted, and in `-p`/SDK runs. Settings, credential helpers included, hot-reload mid-session. No documented value means "no helper", and a helper that prints nothing makes requests fail. `awsCredentialExport`, `awsAuthRefresh` and `gcpAuthRefresh` share the scope. **Change:** replace "so a repository cannot switch billing" with "blocks only env-based switches", then:
  - (a) before each launch, scan the cwd's `.claude/settings.json` and `.claude/settings.local.json` for these keys, and refuse or warn;
  - (b) keep watching those files during the session and stop with a warning when one appears;
  - (c) in StreamJson sessions, require `apiKeySource` = "none";
  - (d) spike `"apiKeyHelper": ""` in `--settings`;
  - (e) run the §5.3 check in the session's real cwd. `--setting-sources user` is the documented blunt alternative.
  
  **Evidence:** settings-reference.md:2462, :5233, :5235, :5254, :5276, :5278; authentication.md:233, :273, :276; permissions.md:828, :830; settings.md:178, :217; agent-sdk__typescript.md:5167; cli-reference.md:131.
- **[high] Appendix B.5, §4.4 repository network-path variables** (ENV-64) - **Fact:**
  - A repository's `.claude/settings*.json` `env` can set `HTTP(S)_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `CLAUDE_CODE_CLIENT_CERT`/`_KEY`/`_KEY_PASSPHRASE` and `ANTHROPIC_CUSTOM_HEADERS`.
  - These apply after trust, including parent-folder trust, or at startup in `-p`, and they override the shell. A 2.1.290 fix shows a project proxy is honored.
  - The vendor's repository guard covers only app-managed Desktop connections. Its 2.1.300 counterpart is tied to `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST`, which hard constraint 8 forbids Monolith to set.
  - Bearer-token exposure through a repo-chosen proxy plus CA is an inference, not documented.
  
  **Change:** add the paragraph to B.5 and §4.4. Extend the §4.4 repository scan to PTY launches as an advisory only: show names, never values, and never answer or bypass the trust dialog. Consider `"ANTHROPIC_CUSTOM_HEADERS": ""` [verify]. **Evidence:** network-config.md:143, :145; settings-reference.md:2460, :2462, :2469, :2475; env-vars.md:144; permissions.md:830; settings.md:160; CHANGELOG:2647, :3348, :5672.

#### Appendix B rationale: authentication precedence

- **[high] Appendix B, §5.3 precedence order** (ENV-65) - **Fact:** the brief never states the order. The current order is:
  1. cloud provider credentials (`CLAUDE_CODE_USE_BEDROCK`/`_VERTEX`/`_FOUNDRY`);
  2. `ANTHROPIC_AUTH_TOKEN`;
  3. `ANTHROPIC_API_KEY`: approved once in interactive mode, always used in `-p`;
  4. `apiKeyHelper`;
  5. `CLAUDE_CODE_OAUTH_TOKEN`;
  6. Anthropic profile or federation;
  7. subscription OAuth from `/login`.
  
  A signed-in Claude apps gateway session beats all of them, and managed `forceLoginMethod` gateway enforcement means only the gateway sign-in is used. A `user_oauth` profile ranks at #6 only when `ANTHROPIC_PROFILE` names it. A `/login`-saved API key beats the profile sources while `CI` is unset. User settings env can set `CLAUDE_CODE_OAUTH_TOKEN`. **Change:** add the order and the gateway rule to Appendix B as the reason for steps 2 and 5. Add a list of what stripping and the guard do not cover:
  - an `apiKeyHelper` in any settings file;
  - an active profile in `%APPDATA%\Anthropic`;
  - a `/login`-saved API key in the profile;
  - a gateway sign-in or managed gateway enforcement;
  - `CLAUDE_CODE_OAUTH_TOKEN` in user settings env.
  
  **Evidence:** authentication.md:260, :268, :270-:276, :278, :282, :292, :300, :302; settings-reference.md:2495, :5254.

#### §5.2 Add-profile flow

- **[medium] §5.2 step 3 sign-in method mapping** (ENV-75) - **Fact:** the 2.1.330 help lists `--claudeai` ("Use Claude subscription (default)"), `--console`, `--sso` and `--email`; the docs list only the last three. A no-flag call is not always a plain claude.ai sign-in:
  - it runs the gateway sign-in when managed settings require one (2.1.316+);
  - with Enterprise Admin Console sign-in, the user picks the organization in the browser (2.1.330);
  - the command can point the user to `/login`;
  - `forceLoginMethod` is enforced on this path.
  
  The keyless Console sign-in is documented only under `/login`. **Change:** map the methods:
  - claude.ai: `claude auth login --claudeai`, a flag shown only in the CLI help;
  - Console with an API key: `--console`;
  - SSO: `--sso`;
  - optional `--email` pre-fill;
  - keyless Console, 3rd-party platforms and the gateway: `claude` then `/login`, until a hands-on run shows that `--console` offers keyless.
  
  No method may be hidden (§3.1). **Evidence:** help-2.1.330/claude_auth_login_--help.txt:6, :7, :11; cli-reference.md:25; authentication.md:121; CHANGELOG:5, :5844, :9274; settings-reference.md:5326.
- **[medium] §5.2 step 5 login expiry** (ENV-71) - **Fact:** `loginExpiresAt` is the latest expected end, or null. `--text` shows a window, and the docs say to renew before its earlier date. A warning 10 days before the latest date can therefore come late. **Change:** read the earlier date from the `claude auth status --text` "Sign-in" line, or use a wider margin. **Evidence:** cli-reference.md:27; authentication.md:242, :245.
- **[low] §5.2 step 3 pasted sign-in code** (ENV-80) - **Fact:** without the 127.0.0.1 callback listener (2.1.305+), sign-in shows a URL and a "Paste code here" prompt. If pasting fails, the docs suggest `claude auth login`. **Change:** S1 verifies that an xterm.js paste reaches that prompt. **Evidence:** errors.md:1611; troubleshoot-install.md:1216.

#### §A.10 and §A.15

- **[medium] §A.10, Appendix B.3 subprocess env scrub** (ENV-92) - **Fact:** `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` strips credential-like names and `CLAUDE_CONFIG_DIR` from Bash, hook and MCP subprocesses. It would likely strip `MONOLITH_BRIDGE_TOKEN` from the relay and the statusline, and a nested `claude` would fall back to the default account. **Change:** add a §A.10 degrade row. Deliver the relay token through a path the scrub keeps (spike), and warn that a nested `claude` uses the default profile. **Evidence:** env-vars.md:421, :570, :573.
- **[medium] §A.15 Windows inbox pipe** (ENV-83) - **Fact:** on native Windows (2.1.234+) the inbox is a named pipe, and each connection must start with an auth line carrying `CLAUDE_CODE_MESSAGING_TOKEN`, the only own-child proof. A delivered message starts a turn when the session is idle and counts toward usage. Monolith's hook processes receive both the socket and the token. **Change:** the relay and the mod never open the pipe or read the token; add a test that asserts this. **Evidence:** cross-session-messaging.md:59, :76, :258, :266.

#### Must-cover 2 (observed child-env names)

- **[low] Must-cover 2, Appendix B.7** (ENV-50, ENV-51, ENV-52) - **Fact:** `CLAUDE_CODE_CHILD_NOTES_DIR`, `CLAUDE_CODE_EMIT_STARTUP_TIMING` and `CLAUDE_CODE_QUESTION_PREVIEW_FORMAT` are undocumented. **Change:** add them to the B.7 fixture as observed undocumented names. No source.
- **[low] Must-cover 2, §A.13** (ENV-53) - **Fact:** `CLAUDE_CODE_STARTUP_FAILURE_RESULTS` is documented: with `--output-format stream-json` it writes a result message naming why startup failed (2.1.274+). **Change:** optionally set it for structured-mode launches; it is diagnostic, not an identity marker. **Evidence:** env-vars.md:413.

### Needs CLI or spike

Items with status needs_cli or needs_spike:
- **ENV-72** (needs_cli, high, §5.2 step 4/§5.3): `auth status` JSON documents only `configDirectory`, `authMethod` and `loginExpiresAt`. Check the installed CLI for organization, account and email fields; if they are absent, the §5.3 org pin needs another source. Spike: S3.
- **ENV-74** (needs_spike, high, §5.3/B.6): `claude auth status` (2.1.330) takes only `--json` (the default) and `--text`, with no `--settings`. The spike must settle (a) whether `claude --settings <guard> auth status` is honored and (b) whether `auth status` applies cwd project and local settings (`env`, `apiKeyHelper`). Meanwhile the check reproduces only the env block and the cwd, and the OTEL org and StopFailure checks stay as backstops. Spike: S3.
- **ENV-91** (needs_spike, medium, §5.1/§5.3): with an active profile in `%APPDATA%\Anthropic`, does launching with `ANTHROPIC_CONFIG_DIR` set to an empty directory keep `authMethod` at `claude.ai`? This conflicts with the B.2 strip, so a policy review is needed first. Spike: S3.
- **ENV-84** (needs_spike, medium, §A.15/§3.5): messaging is scoped to the "same machine". Run `/list-agents` across two profiles; if delivery crosses profiles, write an ADR on a per-session `crossSessionInbound` set via `--settings`. Spike: S3, which runs two profiles at once.
- **ENV-54** (needs_spike, medium, B.2/§3.3): IDE detection variables are undocumented. Run a poisoned env with VS Code, Cursor and JetBrains variables and check that `/status` shows no IDE connection. Spike: S7 per the claim; it could fold into S3 or B.7 earlier.

Spike questions raised inside delta items:
- S3 (dev profiles only):
  - ENV-03/ENV-10: does a keyless sign-in sign out logins in other config dirs?
  - ENV-69: what does `auth status` report for `user_oauth`, `oidc_federation`, gateway and Team/Enterprise sign-ins?
  - ENV-12: does a mid-session settings save or a released server-managed value move the config dir?
  - ENV-60/ENV-61: does the empty-string guard work, with no API-key prompt, the default endpoint and `claude.ai` reported? Also test `ANTHROPIC_PROFILE` and the federation pair set from project settings.
  - ENV-63: does `"apiKeyHelper": ""` work, and does `auth status` report a project helper?
  - ENV-64: does a `--settings` proxy/TLS pin work, and what does `""` mean for these variables?
  - ENV-57: is `HOME` preferred over `USERPROFILE`?
  - ENV-08: what are the sidecar names? List names only, never open the files.
  - GAP-ENV-02: does a parent export `CLAUDE_AGENT_SDK_VERSION`? Dump env names only.
  - ENV-78: what is the short-link host?
- needs_cli, best folded into S3 (ENV-56): does `claude auth login` work with `DISABLE_LOGIN_COMMAND` set? Does native claude.exe read `BROWSER`? Does `IS_DEMO` hide `auth status` fields?
- User hands-on (ENV-75): does `claude auth login --console` offer the keyless route?
- S1: ENV-80 (a paste reaches the code prompt) and ENV-89 (links, synchronized output, strikethrough).
- S2: ENV-92 (a relay token path that survives the env scrub).
- S6/S2: ENV-17 (does an inherited `CLAUDE_CODE_ENTRYPOINT` change `app.entrypoint`?).
- No spike possible (ENV-28): whether the TUI reads `CLAUDE_AGENT_SDK_CLIENT_APP` cannot be checked by interception. A policy ADR must decide it before Phase 4.

Any spike that needs an Anthropic profile to exist (ENV-10, ENV-69, ENV-91) touches the user's real `%APPDATA%\Anthropic`. It needs the user's consent, and no agent may read that directory (§3.2).

### Confirmed

- §5.1, B.3:
  - `CLAUDE_CONFIG_DIR` is the documented config-dir override and the official multiple-accounts mechanism; project and local settings cannot set it (2.1.251+) (ENV-01, ENV-02).
  - Removing it is not the same as setting it to the default path, because `.claude.json` moves inside (ENV-04).
  - `.credentials.json` lives under it (ENV-05).
- §3.2:
  - `%APPDATA%\Anthropic` holds Anthropic profiles (`configs/` plus `active_config`) (ENV-09).
  - `setup-token` output is a credential: a one-year token, not saved, good for model requests only, and only `forceLoginMethod` applies to it. `CLAUDE_CODE_OAUTH_TOKEN` is a credential too (ENV-66).
- §5.3: a keyless Console sign-in (2.1.242+) signs out claude.ai logins on the machine, and `/logout` revokes it (ENV-11).
- §5.2:
  - Step 3: the first run in a new config dir walks through login and setup; a prior `claude auth login` skips the login prompt (2.1.290+) (ENV-76).
  - Step 4: JSON is the default, `--text` gives plain text, and the exit code is 0 or 1 (ENV-68); `configDirectory` exists since 2.1.268 (ENV-70).
- §A.12:
  - `/statusline` respects `CLAUDE_CONFIG_DIR` since 2.1.327, with earlier fixes in 2.1.136 and 2.1.208 (ENV-13).
  - Sign-in moves and shell-key billing in background sessions were fixed in 2.1.323 and 2.1.325 (ENV-94).
- §3.3, B.2, B.7 markers:
  - `CLAUDECODE`: IDE terminals set it too, so it is not proof of nesting (ENV-18).
  - `CLAUDE_CODE_CHILD_SESSION`: Claude Code only; a nested claude is hidden from resume, history and `claude agents` (2.1.172+) (ENV-19).
  - `CLAUDE_CODE_SESSION_ID` (ENV-20); `CLAUDE_CODE_MESSAGING_SOCKET`/`_TOKEN`, which each session sets itself and settings cannot set (ENV-22).
  - `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING` (ENV-26); `CLAUDE_PID` (ENV-29); `AI_AGENT`, which drives gh attribution (ENV-46).
- B.2, B.5 auth variables:
  - API key and token variables: `ANTHROPIC_API_KEY` (ENV-30), `ANTHROPIC_AUTH_TOKEN` (ENV-31), `CLAUDE_CODE_OAUTH_TOKEN` (ENV-37), `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` (ENV-38), `CLAUDE_CODE_OAUTH_SCOPES` (ENV-39).
  - `ANTHROPIC_BASE_URL`: a 2.1.153 regression sent OAuth credentials to a gateway (ENV-32).
  - Profile and federation selectors: `ANTHROPIC_PROFILE` (ENV-33), `ANTHROPIC_CONFIG_DIR`, read only at startup (ENV-34), and the federation pair plus the WIF variables (ENV-35).
  - `ANTHROPIC_CUSTOM_HEADERS` (ENV-36); `CLAUDE_CODE_USE_BEDROCK`/`_VERTEX`/`_FOUNDRY` (ENV-40).
- B.4 never-set: `CLAUDE_CODE_ATTRIBUTION_HEADER` (ENV-41), `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` (ENV-42), `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE` (ENV-43), `DISABLE_AUTOUPDATER` (ENV-44).
- B.3 allowlist: `CLAUDE_CODE_GIT_BASH_PATH` (ENV-45); `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE=0`. The Windows default is Ctrl+Backspace unless `TERM_PROGRAM` is mintty, so Monolith gets that default (ENV-49).
- B.5: `--settings` ranks above user, project and local settings and below managed (ENV-62).
- §A.15: socket messages are attributed to another session, never count as consent and cannot answer prompts (ENV-81, ENV-82).
