---
status: proposed
date: 2026-11-22
decision-makers: lead agent (draft for review; to be finalized at the Phase 0 exit, after S2, S3 and S9)
---

# Threat model

## Context and Problem Statement

docs/brief.md §9.1 asks for a threat-model ADR in Phase 0. This draft is based on the brief, the B2 verification (docs/research/verification-2026-11-22.md; claim ids in brackets) and spike S1 (docs/research/s1-conpty-2026-11-22.md). It will be revised with the S2 (bridge), S3 (profiles) and S9 (background sessions) results.

## Scope

**Assets**

1. The user's subscription sessions and their credentials (owned by the CLI; Dardanus never reads them).
2. The approval channel: hook responses that allow or deny tool calls, answer questions or approve plans (§8.4).
3. The PTY input channel: bytes Dardanus writes to the CLI (§3.4, §4.2).
4. The bridge template and the generated per-session files (`--plugin-dir`, `--settings`), whose integrity keeps the bridge observe-only (§3.9).
5. Transcripts, the archive, the event log and the search index (§5.6).
6. Per-session bridge tokens (§9.3).
7. The user's repositories and worktrees.

**Adversaries**

1. Malicious repository content: settings files, hooks, `apiKeyHelper`, `.mcp.json`, CLAUDE.md, files the agent reads.
2. Web pages (browser pane, Phase 4) and remote content in tool output.
3. Model output steered by prompt injection.
4. The coding agent itself, running as the same Windows user with access to its own environment (§3.11).
5. Other local processes of the same user, and other Windows users.
6. Compromised dependencies or update channels (supply chain).
7. Policy risk: actions that look like automated or misattributed use to Anthropic.

**Trust boundaries**

- UI webview (privileged: Dardanus IPC) versus everything it renders.
- Browser webview (no IPC) versus web content.
- Loopback bridge endpoints (hooks, OTLP, relay, named pipe) versus anything that can reach them.
- PTY: bytes from the CLI to the terminal (untrusted) and bytes from Dardanus to the CLI (must be user-caused).
- File system: runtime folders, profile folders, archive, and the user's repositories.
- Child process environment.

## Threats and mitigations

| # | Threat | Mitigations (brief section; finding) | Residual risk |
|---|---|---|---|
| T1 | The agent or another process forges bridge traffic to approve, prompt or change settings | Same-user rule: endpoints accept only observation events; decisions leave Dardanus only as hook responses after a click on a full card (§3.11, §8.4). Per-session 256-bit tokens, exact Host, reject any Origin, constant-time compare, 404 when unauthenticated (§9.3). | The agent can read `DARDANUS_BRIDGE_TOKEN` in its own environment and forge *observation* events for its own session; such data is shown as untrusted and never authorizes anything. |
| T2 | The agent rewrites the generated bridge plugin: `--plugin-dir` is hot-reloaded on any change, and the CLI itself writes into the folder (CLM-16, MOD-70, SET-28) | `CLAUDE_CODE_PLUGIN_DIR_WATCH=0`; runtime folder outside the repository under a protected DACL; restriction-only deny rules for Edit/Write on it (best-effort, SET-24); hash the template files at launch and on every hook batch, and stop the session with a warning if they change. | A same-user process can still change files the user can change; the CLI's own permission prompts remain the boundary for agent actions, and Dardanus never widens them. |
| T3 | Repository settings switch billing or endpoint: `apiKeyHelper`, `env` (provider variables, `ANTHROPIC_CUSTOM_HEADERS`), managed-looking keys (ENV-60..64, SET-07, CLO-30, SDK-71) | Appendix B environment; per-session `--settings` env guard with the complete provider list; never `-p` on an untrusted folder without Dardanus's own trust gate (§4.4); detect `apiKeyHelper` in project settings and refuse structured launches; confirm the effective source through stream-json `apiKeySource` / `claude auth status`. | "Empty means unset" is documented only for provider selection; S2 must verify the blanks for `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS`. |
| T4 | Repository settings switch the bridge off: `enabledPlugins` `"<bridge>@inline": false`, `allowedHttpHookUrls`, `disableAllHooks` (SET-12, MOD-59, HOOK-50) | Pin `enabledPlugins` and `disableAllHooks: false` in the generated settings; detect a silent bridge (no `SessionStart` within 10 s while OSC 7501 does not report waiting) and degrade to terminal-only with a badge (§A.10). | Managed values always win; that is intended (§3.8). |
| T5 | Dialog answering by stray bytes: input-box text lands in a permission, trust, billing or survey dialog the gate cannot see (HOOK-02, POL-25, POL-26, CLO-24) | Input gate on open hook requests and OSC 7501 first, notifications only as lagging hints (§4.2); show the terminal whenever state is unknown; never send while a dialog may be open; the generated settings never contain dialog-answering keys (SET-13). | Some dialogs have no signal at all; the gate stays conservative (keeps the draft, shows the terminal). |
| T6 | Shell mode or command execution through pasted text: a paste starting with `!` enters shell mode (TERM-78); Enter can run a highlighted autocomplete (TERM-57) | Text the user did not type (templates, excerpts, line comments) never starts with `!` or `/` at an empty prompt (prefix a space or a label); confirm delivery against `UserPromptSubmit`, tolerating `pasted_content` wrappers and CLI-originated prompts (HOOK-10, CLM-28). | Rebinding of Enter/Esc/Ctrl+J by the user (TERM-69): read keybindings on start and warn. |
| T7 | Writes to the PTY that no user caused (§3.4) | Only user keys, clicks (Interrupt/Stop) and gated input-box text. **Proposed carve-out:** the terminal emulator layer answers terminal queries the CLI sent (DA1, DA2, DSR, OSC 10/11, the OSC 7501 capability probe, DECRQM, kitty keyboard, XTVERSION) with fixed protocol replies that carry no user or app content; every terminal does this, and the bundled ConPTY forwards these queries to the host (S1; TERM-34, CLM-33). | The carve-out needs the user's approval because it changes the wording of a hard constraint. |
| T8 | Hostile content in the UI: Markdown, links, images, ANSI/OSC from tools or the model | §9.2 unchanged: raw HTML off + DOMPurify, no remote loads, links only via the system browser after showing the URL, strict CSP, Dardanus commands only; the Tauri scaffold's `opener:default` and `csp: null` are removed in Phase 1 (STK-21). OSC 7501 report fields are untrusted (no control characters, no markup; TERM-37). Hooks can emit titles, BEL and notification OSCs (TERM-44): treat them as data. | WebView2 itself; kept current by the runtime's own updates. |
| T9 | Credential exposure through Dardanus file operations or logs | Never open credential/account files; skip list by prefix: `.credentials.json`, `.claude.json`, `.config.json` (legacy alias, CLM-18), `policy-limits*`, `remote-settings*`, `backups/`, `.oauth_refresh.lock*`, `ide/*.lock` (ENV-08, SET-64); the redaction layer never logs environment values, tokens or bodies (§9.5); the relay never logs or forwards its environment, which includes `CLAUDE_CODE_MESSAGING_TOKEN` (BG-81). | The CLI stores secrets in plaintext `.credentials.json` protected only by the user profile ACL (ENV-08); outside Dardanus's control. |
| T10 | Cross-account leakage: shared `%APPDATA%\Anthropic` profiles outrank or back up a profile's claude.ai login (ENV-03, CLI-40, CLN-16); deny rules miss PowerShell and subprocesses (SET-24) and are voided by managed `allowManagedPermissionRulesOnly` (HOOK-37) | Per-profile `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_TMPDIR`; identity check before every launch (`authMethod`, `configDirectory`); warn when shared Anthropic profiles exist (detected by documented CLI output only); deny rules duplicated as `--disallowedTools` where possible. | Dardanus cannot isolate accounts of the same OS user from each other or from the agent; it only avoids mixing them itself. State this in Settings and the README. |
| T11 | Telemetry leaves the machine or carries identity: beta tracing variables, user-level OTEL settings, `OTEL_RESOURCE_ATTRIBUTES` (OTEL-24, OTEL-18, OTEL-49) | Strip beta tracing and trace-context variables (Appendix B); put the OTEL settings in the per-session `--settings` env with content flags `0`; the receiver stores an allowlist of attributes only. | Managed OTEL settings replace Dardanus's endpoint; the profile then runs without OTEL (§A.6). |
| T12 | Orphan processes keep writing transcripts after a crash | Job Object with kill-on-close joined at creation (`PROC_THREAD_ATTRIBUTE_JOB_LIST`); S1 showed no survivor, including a detached grandchild. | Background sessions run in the CLI's supervisor by design (S9). |
| T13 | DLL planting or binary substitution | `conpty.dll` loaded by absolute path from the install folder (ADR 0002); `claude.exe` launched by absolute path after the version gate, shims and launchers refused; the bundled ConPTY files are Microsoft-signed (check at build time). | Same-user write access to the install folder for per-user installs. |
| T14 | Supply chain | Exact pins for Tauri and the specta trio, lockfiles committed, `cargo deny` and the license policy (§12.4), GitHub Actions pinned by SHA before any release. | Usual residual risk of dependencies. |
| T15 | Policy and account risk: automated or third-party use of a subscription (Consumer Terms §3 "automated or non-human means"; 13189465; GAP-POL-01, POL-44..48) | Human-initiated input only (§3.4), honest identity (§3.3), unmodified binary (§3.1), structured mode off by default; legal questions (non-compete, "may not restrict any authentication method", no intermediation) go to Anthropic before publication (§13; POL-02, POL-06, POL-57). | Anthropic may enforce "without prior notice" (POL-59); keep the policy watch current. |

## Decision Outcome

Adopt the mitigations above as requirements for Phases 1-3 and add each threat's checks to the acceptance lists (§9.1). Two items need the user: the §3.4 carve-out (T7) and the legal questions (T15).

### Confirmation

- S2 verifies T1 (Host/Origin/token handling with the real CLI), T3 (blanking of provider variables), T4 (pinning and silent-bridge detection) and T2 (plugin hot-reload and `CLAUDE_CODE_PLUGIN_DIR_WATCH=0`).
- S3 verifies T10 (profile isolation, leak check, shared Anthropic profiles).
- S9 verifies T12 for background sessions (supervisor and Job Object interplay).
- Every phase's acceptance list carries the checks of the threats it touches.
