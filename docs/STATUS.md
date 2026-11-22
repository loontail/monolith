# Status

Last updated: 2026-11-22

## Current

**Phase 1 (skeleton) done; Phase 2 running** on `main` (2026-11-22).
- Merged: workspace, `dardanus-core`, `dardanus-store` (32 tests; search over 1 000 sessions < 70 ms), quality gate (`scripts/check.ps1`, `deny.toml` with no exceptions, npm license check, CI pinned by SHA).
- Also merged: fake-claude, desktop shell + UI skeleton (the shell now uses the SQLite store), dardanus-bridge + dardanus-relay (53 tests; security review running), dardanus-pty (69 tests on inbox and bundled ConPTY), dardanus-adapter-claude static parts + `plugins/claude-bridge` template (66 tests; `plugin-validate` passes on 2.1.330). UI v2 redesign (black theme, frameless window with own title bar, projects in the sidebar, settings dialog, palette with filter tokens, English-only UI; see [design/ui-v2.md](design/ui-v2.md) §6 for deviations). Full gate green (12/12); ADR 0006 records the `paste` advisory exception, ADR 0007 the OFL-1.1 font licence.
- Bridge hardening merged (own hyper accept loop with header timeout and connection cap, bounded queue that never drops decisions, OTLP wire decoder with an item cap, per-session caps, relay port in argv, exactly-once `DecisionClosed`); gate green 12/12.
- Session runtime merged (2ab5a50): `ClaudeAdapter` start/resume/interrupt/stop over dardanus-pty + bridge, decision cards, input gate, profiles with in-app sign-in terminal, identity pin (salted email hash, never the raw email), default-login adoption on confirm, desktop IPC (see [design/session-runtime.md](design/session-runtime.md)), `scripts/prepare-native.ps1` puts the verified ConPTY files and the relay next to the exe. 20 end-to-end tests on fake-claude. Text sent while a turn runs is written and queued by the CLI (brief §4.2).
- Runtime review (2026-11-22): no critical; 1 high (a forged SessionStart chooses the next `--resume` target, incl. UNC paths: constraint 11), medium: subagent/forged events reopen the input gate during a TUI dialog, no single-instance guard, replayed terminal queries answered by xterm.js, the default login's files not denied to other profiles, relay path with spaces refuses sessions; plus 14 low/low-medium. Fix task running (task/p2-runtime-fixes), together with the runtime follow-ups below.
- Sessions UI merged (3a36ea1): xterm.js terminal (WebGL, links through LinkDialog, replay keystrokes dropped), add-account dialog with the CLI's own sign-in in an embedded terminal and default-login adoption, Settings › Accounts states, chat view (Terminal | Chat timeline | Split, composer outcomes, Interrupt/Stop), interaction cards (permission with diff, question, plan, elicitation), refusal states, `cli_status` in Settings. Verified end to end with fake-claude; deviations in [design/ui-sessions.md](design/ui-sessions.md). Gate green 12/12.
- Running (worktrees under `E:\workspace\dardanus-wt\`): runtime fixes (task/p2-runtime-fixes), incl. the quit dialog and the default-login re-login confirm; structured stream-json transport + IPC + fake-claude stream-json (task/p2-structured); chat UI without a terminal (task/p2-chat-ui). Both per ADR 0008 and [design/chat-structured.md](design/chat-structured.md).
- Next: after UI v2 and the runtime merge, the UI wave: xterm.js terminal view, Accounts with in-app sign-in, sessions, interaction cards, Inbox. Then the user signs in inside the app and the real-CLI spikes S2-S4/S9 run.
- Runtime follow-ups: copy the relay to `<DARDANUS_HOME>\bin` (brief §7, statusline path rules) instead of next to the exe; NSIS per-user install folder must not be `%LOCALAPPDATA%\Dardanus` (the release data root); `clean-env.ps1` support for the dev fake-claude override; archive pass (§5.6); managed-policy detection and degrade; integrations-off switch; merged `allowedHttpHookUrls` check; OTEL off until the policy check; `list_sessions`/`fork_into` (S4); login-expiry warnings; paste over IPC; "Delete profile data"; the verify-in-spike list in session-runtime.md.
- UI v2 follow-ups: wire CLI detection into Settings › Command line and the `DEV` tooltip; project → account rules control; `delete_profile` to `StoreError::InUse`; avoid the black first frame for Light-theme users; the chat header repeats the breadcrumb title; check resize from the top/left edges and corners, multi-monitor DPI, high contrast and a release build.
- Bridge follow-ups (from the bridge task): `Rejected` gets an optional session id; hook body cap 32 MiB (mod stays 4 MiB); validate `DecisionResponse::Body` (JSON object, matching `hookEventName`); drop unused error variants; header-read timeout and connection cap (custom hyper-util accept loop); exec-form decision fallback design (HOOK-64).
- Bridge security review (2026-11-22): 1 high (no header-read timeout or connection cap: slowloris memory exhaustion; connection tasks survive shutdown), 2 medium (OTLP digest amplification and unbounded authenticated resources; relay reads the bridge port from env, which settings `env` can override), 4 low (stale-generation emit, lost `DecisionClosed` in the revoke gap, shared rejection limiter, free-text OTLP event names). All fixed (merge ad18f9a). Open: the mod template still reads `DARDANUS_BRIDGE_PORT` from env (pin it in the generated `--settings` env if S2 confirms that outranks project settings); brief A.1/A.5 relay command lines need `--port`; hyper-level rejections (431, header timeout) are not counted as `Rejected`.
- Adapter follow-ups: `InstallCandidate` status field; `CommandSpec.env` doc; `login_flow` needs exe/base env (adapter holds detector state); `Elicitation` as a decision hook; read-only "decided elsewhere" interaction state; re-login via `claude auth login`; runtime must detect merged `allowedHttpHookUrls` lists that block the bridge; `--disallowedTools` length (SET-25).
- PTY follow-ups: ship `conpty.dll` + `x64\`/`arm64\` `OpenConsole.exe` next to `dardanus.exe` for `pnpm dev` and the installer, with the signature check at build time (T13; reuse `crates/dardanus-pty/tests/common/fetch-conpty.ps1`); OSC 7501 semantic checks (known `state`, `kind` only with `blocked`, field limits) live in the consumer; the UI uses dardanus-pty `Title` events, not xterm.js title changes.
- Store follow-ups (from the store task): profile remove vs delete-data semantics (5.4), `top_level_only` session filter, `expire_open_interactions()` at startup, `RateWindow::Other(String)`, `PRAGMA secure_delete` for org retention.

Previously:

Phase 0 (bootstrap and spikes). B0-B2 done; S1 automated parts done; S2 harness built (selftest 68/68), real runs wait for U1; waiting for user checkpoint U1. Brief sections for the next session: §0, §3, §10.1-§10.2, Appendix A, Appendix B, plus [verification-2026-11-22.md](research/verification-2026-11-22.md) and [amendments.md](research/verification-2026-11-22/amendments.md), which correct the brief where they differ.

## Done

- B0: repository bootstrap (git `main`, ignore/attributes/editorconfig, MIT + Apache-2.0, README with the non-affiliation notice, brief in `docs/brief.md`, `CLAUDE.md`, this file, ADR 0001). Dev scripts `scripts/clean-env.ps1`, `scripts/login-profile.ps1`, `scripts/scan-sensitive.ps1`, `.githooks/pre-commit`, all reviewed in two independent rounds (54 verified findings fixed).
- B1: environment check, see `docs/research/environment-2026-11-22.md`.
- B2: verification, see `docs/research/verification-2026-11-22.md`: 1389 claims (553 confirmed, 760 deltas, 213 of them high impact), 3088/3088 cached-source quotes verified, 348 proposed brief amendments. The CLI help of 2.1.330 is compared in `verification-2026-11-22/cli-help.md`.
- S1 (automated parts): `spikes/pty-probe` and `spikes/pty-window`, see `docs/research/s1-conpty-2026-11-22.md` and ADR 0002 (own Win32 ConPTY code with the bundled OpenConsole). Real claude 2.1.330 renders cleanly; a 100 MB flood keeps the window at rAF p95 6.2 ms; Job Objects leave no orphans; only the bundled ConPTY passes the OSC 7501 reply.
- Threat model: draft ADR 0003 (proposed). Transport: draft ADR 0004 (proposed).
- S2 harness `spikes/bridge-probe` (plugin + settings generator, loopback hook/OTLP server with the §9.3 checks, relay, observe-only mod template): `selftest` 68/68, no claude started.
- `crates/scrub-fixtures` (dev-only fixture sanitizer), `scripts/dev-doctor.ps1` (B1/U1 check), `spikes/s3-s4` run scripts.
- Third independent review (ConPTY host, scrubber, new scripts): 23 verified findings fixed; ADR 0002 lists the resulting dardanus-pty requirements.
- Lead decisions so far: version gate raised to 2.1.330 in the dev scripts (B2 CLN-14); the bridge mod will not hook gating events (`tool.call`, `prompt.submit`, `agent.spawn`) or `http.fetch` (B2 CLM-13, MOD-63); the dev settings guard covers the extra provider variables and refuses dialog-answering keys.

## In progress

- Nothing running; waiting for U1.

## Next

1. U1 (user): update Claude Code to 2.1.330 and keep one install; install pnpm, gitleaks, cargo-deny; sign in dev profiles `spike-a` and `spike-b` with `scripts\login-profile.ps1`; answer the open questions below. `scripts\dev-doctor.ps1` shows what is still missing.
2. After U1: re-run `--help` on the user's install; S2 real runs (`spikes/bridge-probe/README.md`, about 10 short haiku requests); S3 and S4 (`spikes/s3-s4`, about 7 turns); scrub the S2 captures into `fixtures/claude/2.1.330/`.
3. U2 hands-on checklist (S1 input items, S2 TUI approvals, S9 background hosting), then the bridge and profiles ADRs and the Phase 0 exit report (U3).

## Blockers

- U1.

## Open questions for the user

1. Legal position (B2 policy): Consumer Terms §3 non-compete and "automated or non-human means" clauses; the legal page's "may not remove, disable, or restrict any authentication method" and "may not ... intermediate Claude usage" conditions for running Claude Code in a product. Recommendation: ask Anthropic before publication, record the answer in an ADR.
2. Hard constraint §3.4 wording: allow the terminal layer's automatic replies to terminal queries (needed for OSC 7501 and normal terminal behaviour; ADR 0003 T7).

## User decisions

| Date | Decision |
|---|---|
| 2026-11-22 | Brief approved as spec and plan; multi-agent orchestration opted in for the whole project (§0.2). |
| 2026-11-22 | Implementation decisions delegated to the lead; the user reviews afterwards. Parallel workflows are fine. |
| 2026-11-22 | The lead does everything except sign-ins; global installs, `claude update`, PATH changes allowed (bypass permissions). Done: Claude Code 2.1.330 (native, the npm install removed), pnpm 12.21.0, gitleaks 8.30.1, cargo-deny 0.22.0. |
| 2026-11-22 | Order changed: build the app first; the user signs in inside the app (add-profile flow, brief 5.2) instead of `scripts/login-profile.ps1`; the real-CLI spikes S2-S4 and S9 run once a profile is signed in through the app. Until then everything is tested with `fake-claude`. |
| 2026-11-22 | Default UI language follows the OS locale (English and Russian shipped); the §3.4 carve-out for automatic terminal-query replies is accepted (ADR 0003 T7); personal use continues and Anthropic is asked before any publication (legal questions in B2). All delegated to the lead ("делай как знаешь"). |
| 2026-11-22 | UI v2: true black theme in the style of Kimi and the user's launcher, custom title bar, shadcn-svelte, projects in the sidebar, UX simplification ([design/ui-v2.md](design/ui-v2.md)). The UI is English only; the i18n plumbing stays for later languages (supersedes the OS-locale decision). |
| 2026-11-22 | No terminal in the UI: chats run on the structured transport (`claude -p` stream-json) like the official Desktop Code tab; the user accepts the billing and policy risks (brief §4.1, headless.md) and will handle problems as they come. ADR 0008 supersedes ADR 0004's PTY default; spec [design/chat-structured.md](design/chat-structured.md). |

## Real-CLI usage (Phase 0 ceiling: about 40 short model turns)

Model turns used: 0. Non-model invocations (`--version`, `--help`, `auth status`, TUI renders under the never-signed-in `sandbox` profile) are logged in `docs/research/spikes.md`.
