# Status

Last updated: 2026-11-22

## Current

**Phase 2 running** on `main` (2026-11-22). Gate green (12/12) at a2e136a.

Merged:
- **Foundation:** workspace, `dardanus-core`, `dardanus-store` (SQLite, FTS5), quality gate (`scripts/check.ps1`, `deny.toml`, npm licence check, CI pinned by SHA), fake-claude, scrub-fixtures.
- **Native layer:**
  - `dardanus-pty`: own ConPTY host with bundled OpenConsole, OSC 7501 and replay query stripping;
  - `dardanus-bridge` + `dardanus-relay`: hardened after a security review;
  - `dardanus-adapter-claude`: detection, env, profiles, auth, plugin generator, mapper, input gate.
- **Session runtime (PTY transport):** start/resume/interrupt/stop, decision cards, identity pin, in-app sign-in terminal, default-login adoption, single instance, quit confirm, per-profile operation locks, bounded queues. All 20 runtime review findings fixed (6c96880).
- **Desktop:**
  - UI v2: true black, own title bar, projects, settings dialog, palette, English only;
  - sessions UI: xterm terminal, add-account dialog, cards, Inbox;
  - helper bundling: the verified ConPTY files next to the exe, the relay in `<DARDANUS_HOME>\bin`; NSIS installs to `%LOCALAPPDATA%\Programs\Dardanus`.
- **Structured transport (ADR 0008, 301ffdc):** `claude -p` stream-json chats in a pipe child inside the job; stdio control protocol as the permission host (`--permission-prompt-tool stdio`; `dardanus-relay mcp` is the fallback); Dardanus trust gate per folder; transparent resume; sign-in in browser mode (`claude auth login`, output discarded) with the console as fallback; fake-claude speaks stream-json. Real-CLI checks: [design/chat-structured.md](design/chat-structured.md) §7.
- **ADRs:** 0006 (paste advisory), 0007 (OFL fonts), 0008 (structured transport by default; user decision).

- **Chat UI (a2e136a):** no terminal; windowed message list with streaming markdown (lowlight highlighting), thinking, tool rows and groups, subagent blocks, todos, inline cards, side panel (Changes, Todos, Usage), composer with images, `/` commands, model/mode/effort chips, Stop/Esc interrupt; trust dialog; browser sign-in with a console fallback. Verified live with fake-claude; deviations in [design/chat-structured.md](design/chat-structured.md).

The user's app runs from the worktree `E:\workspace\dardanus-stable` (branch `stable`, prebuilt; launch: `scripts\clean-env.ps1 -- pnpm dev` there). It is fast-forwarded to `main` only at wave boundaries, after telling the user, so merges into `main` never restart the user's window.

Paused 2026-11-22 (the user shut the computer down). Discovery wave: all 12 research and bug-hunt reports are in `docs/research/discovery-2026-11-22/` (protocol, cli-features, orchestration, extensions, ux-audit, ide, browser, profiles, ux-patterns, bugs-reported, bugs-transport, bugs-chatui). Not done yet: adversarial verification of the bug findings and the roadmap (`roadmap.md`) with its completeness critic. Resume: run a workflow that verifies the findings listed in the three bugs-*.md reports, then synthesizes `roadmap.md` from all reports (the stopped run was wf_2f684d6c-c7b, script `dardanus-discovery`; its cache only survives within the same Claude Code session). Then wave 1: model list incl. Fable, effort, always-allow, working indicator after approvals, live thinking tokens, sidebar hierarchy, bypass within constraint 7, dev raw capture of stream-json.

Next:
- Merge both tasks.
- The user tries chats with the real CLI. Check `claude auth login` flags and TTY needs, and the stream-json shapes against 2.1.330.
- Real-CLI spikes S2-S4/S9 on a signed-in dev profile.

Open follow-ups:
- **Bridge:**
  - The mod template reads `DARDANUS_BRIDGE_PORT` from env; pin it via the generated `--settings` env if S2 confirms precedence.
  - Brief A.1/A.5 relay command lines need `--port`.
  - Hyper-level rejections are not counted.
- **Chat:** an interrupted turn's partial text is lost after a reload (no final `agentText` for interrupted blocks); `session_send` returns no message id; no event carries the stored title; effort only at chat start; images only as attachments; Stop has no "End process".
- **Structured:** managed-policy detection (`denyInsteadOfPrompting`, SDK-56); session mods on a `-p` resume in the trust list (SDK-30); billing label for usage-credit models (CLN-23); idle ceiling 15 min and card expiry 60 min to confirm; chats stay registered for the app run; stored PTY sessions cannot continue as chats.
- **Runtime:**
  - archive pass (§5.6);
  - managed-policy detection and degrade; integrations-off switch; merged `allowedHttpHookUrls` check; OTEL off until the policy check;
  - `list_sessions` / `fork_into` (S4);
  - login-expiry warnings; "Delete profile data"; tray (§6.6);
  - the verify-with-real-CLI lists in [design/session-runtime.md](design/session-runtime.md) and the structured task report.
- **Adapter:**
  - `InstallCandidate` status field; `CommandSpec.env` doc;
  - read-only "decided elsewhere" interaction state;
  - `--disallowedTools` command-line length (SET-25).
- **UI:**
  - project → account rules control; `delete_profile` to `StoreError::InUse`;
  - black first frame for Light-theme users;
  - resize from the top/left edges and corners, multi-monitor DPI, high contrast;
  - a release build and an NSIS compile (NSIS not installed here).
- **Store:**
  - profile remove vs delete-data semantics (§5.4); `top_level_only` session filter;
  - `RateWindow::Other(String)`; `PRAGMA secure_delete` for org retention.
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
| 2026-11-22 | After the first real use the user asked for: bypass mode and always-allow, clearer project → chat hierarchy, Fable and the real model list, effort, ultracode, a working indicator that survives approvals, live thinking tokens; then (1) bug investigation, (2) Claude Code feature parity research, (3) visibility of running commands/agents/workflows, (4) chat previews and a full agent-focused IDE for most file types incl. 3D, (5) per-chat account choice in the composer, (6) a built-in browser for agents with cookie import and optional persistence, (7) visibility and a library of skills and MCP servers. The lead manages the agents and decides. |

## Real-CLI usage (Phase 0 ceiling: about 40 short model turns)

Model turns used: 0. Non-model invocations (`--version`, `--help`, `auth status`, TUI renders under the never-signed-in `sandbox` profile) are logged in `docs/research/spikes.md`.
