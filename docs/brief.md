# Monolith — Project Brief & Kickoff Prompt

You are starting a new project in this folder. This file is the complete, approved brief: spec, hard constraints and plan. Read all of it before doing anything.

- Research date: 2026-11-21/22. Vendor CLIs and vendor policies change often. Items marked **[verify]**, and everything in Appendix A, are load-bearing: re-check them against current official docs (index: `https://code.claude.com/docs/llms.txt`; pages as `https://code.claude.com/docs/en/<page>.md`; changelog: `/docs/en/changelog.md`), the CHANGELOG and the installed CLI before building on them.
- Map: §0 working agreement · §1 product · §2 requirements · §3 hard constraints · §4 how Monolith drives Claude Code · §5 accounts · §6 architecture · §7 stack · §8 UI · §9 security · §10 plan · §11 performance · §12 engineering standards & dev loop · §13 policy watch · §14 out of scope · §15 open questions · §16 first steps · Appendix A integration reference · Appendix B spawn environment · Appendix C later vendors.

---

## 0. Working agreement

### 0.1 Roles and communication
- Talk to the user in **Russian**. Write code, comments, commit messages, docs and ADRs in **English**.
- The user: Windows 11 Pro, PowerShell + Git Bash, VS Code. Single user, personal use now; may publish the source on GitHub under a free license later, so the repo must be publishable from the first commit (§12.5).
- This brief is the approved spec and plan. Make technical decisions yourself and record significant ones as ADRs (MADR format) in `docs/adr/`. Ask the user only about product choices, at the checkpoints in §0.4, or when genuinely blocked. Do not reopen requirements with brainstorming-style skills.
- UI language: at kickoff, ask whether the default UI language is Russian or English. Either way, route every UI string through an i18n layer from Phase 1.

### 0.2 Working mode: multi-agent, quality first
The user explicitly opts into multi-agent orchestration for this whole project. Token cost is not a constraint; the quality of the result is the goal. The user's subscription rate limits still apply: if a limit is hit, pause, report and wait. Never switch accounts to continue.

- You are the lead and integrator. You own the plan, `docs/STATUS.md`, the types and traits in `monolith-core`, merges into the main line, and all communication with the user. Delegate the rest.
- Decide team size and shape per task. Patterns that fit this project:
  - **Research/verification** (B2, spike preparation): parallel readers per doc area, then an adversarial verifier per load-bearing claim.
  - **Design decisions:** 2–3 independent proposals, judged against §2, §3, §9 and §11, then an ADR.
  - **Implementation:** you define types and traits first; then parallel implementers per crate or feature, each in its own git worktree, each passing `scripts/check.ps1` before you merge.
  - **Review:** after every significant change, independent reviewers with fresh context (give them the code and the relevant brief sections, not your conclusions), one per lens: correctness, §3/§9 policy and security, performance, Windows specifics. Verify findings before fixing.
  - **Tests:** where practical, a separate agent writes tests from the spec, not from the implementation.
- Use the Workflow tool for deterministic fan-out (pipelines, loop-until-dry discovery, adversarial verification) and the Agent tool for single delegated tasks. If workflows are capped too low, tell the user they can raise "Dynamic workflow size" in `/config`.
- Every delegated brief states the goal, the files in scope, the §3 constraints that apply and the acceptance check. One writer per file or crate at a time; merges are serialized; no duplicate work.
- Subagents never run `claude auth login` or `/login`, never touch credential files, never script prompts or keystrokes into an interactive real `claude` (§10.1), never install global tools and never contact the user directly. Their claims are not facts until a build, a test or a review confirms them.
- Report to the user at phase boundaries and checkpoints (short Russian summaries), not after every agent.

### 0.3 Where you may write
- Without asking: this repo; `%LOCALAPPDATA%\Monolith-dev\` for all dev and test data (debug builds set `MONOLITH_HOME` there); the system temp dir; package-manager caches. Automated tests always use a temp dir.
- Ask first: global installs, `claude update` / `claude install`, PATH, the registry, anything under `%USERPROFILE%\.claude*`, and the user's real Monolith data (`%LOCALAPPDATA%\Monolith\`).

### 0.4 User checkpoints
Send one Russian message with numbered steps, then end your turn and wait.
- **U1** (after B0–B2):
  1. Update Claude Code to the gate (§A.12) and keep one install.
  2. Install what B1 found missing (e.g. MSVC Build Tools "Desktop development with C++", pnpm, cargo-deny, gitleaks), or allow you to.
  3. In the user's own PowerShell window: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\login-profile.ps1 spike-a`, then the same for `spike-b`. Using the same account twice is enough to test isolation. Prefer the personal account; use the work account only if the user agrees.
- **U2** (after S9): one hands-on checklist of at most 15 minutes in the spike windows, covering the S1, S2 and S9 items that need a human: rendering, colors, paste, typing real prompts, one allow and one deny click, the input-gate test, approvals in an attached background session.
- **U3** (end of Phase 0): go/no-go review. Do not start Phase 1 before the user answers.
- **U4** (end of Phases 2, 3a, 3c and 4): the manual acceptance checklist, typed by the user.
- Never run `claude auth login` or `/login` in your own shell: it needs an interactive terminal and the user's browser. Never ask the user to paste codes or tokens to you.

### 0.5 Continuity across sessions
- B0 creates `CLAUDE.md` (at most 80 lines: dev-loop commands, layout map, a one-line-per-item summary of the §3 constraints with a pointer to the full text in `docs/brief.md` §3, links to `docs/brief.md` and `docs/STATUS.md`) and `docs/STATUS.md` (current phase and step, done, next 3 steps, blockers, user decisions with dates, real-CLI turns used).
- Update `STATUS.md` before every commit and before ending a turn. A new session reads `CLAUDE.md`, then `STATUS.md`, then only the brief sections `STATUS.md` names.

### 0.6 Skills
- Use the `plugin-authoring` skill (if present) only to learn the plugin and mod API. Never install plugins, mods, hooks or a statusLine into `%USERPROFILE%\.claude` or any settings file the user owns; that would also change your own running session. The bridge loads only through per-process flags (§A.1).

---

## 1. What Monolith is

A fast, Windows-first (macOS/Linux later) desktop cockpit for coding-agent CLIs:

- many parallel sessions in one window, across projects, accounts and (later) vendors;
- first vendor: **Claude Code**; next: **OpenAI Codex CLI**; then ACP agents (Gemini/Antigravity, Cursor, Copilot CLI, OpenCode, ...);
- it **hosts the official vendor CLI** and **observes** it through documented extension points;
- it has **no agent loop of its own**, makes **no model API calls**, and **never touches vendor credentials**;
- it adds what the official app lacks: several accounts signed in at once, with every chat visible in one place.

UX reference: the official Claude desktop app's Code tab. Match the functionality (§8.1), not the look: Monolith has its own visual identity.

## 2. User requirements

- **R1.** Replicate essentially the functionality of the Claude Code desktop app (parity decisions in §8.1).
- **R2.** Several Anthropic accounts (work + personal) signed in at the same time; switch easily without losing chat history; an account is assigned per chat.
- **R3.** Use the user's Claude subscription the way the CLI and the official VS Code extension do, not via pay-per-token API keys. v1 builds subscription (claude.ai) profiles only. API-key, Console, Bedrock, Vertex and Foundry profile features are deferred; the CLI's own login screen still offers them (§3.1).
- **R4.** No own agent loop: Monolith is a wrapper over the vendor CLI, like the official app.
- **R5.** Show code, diffs, a browser, terminals and files on demand.
- **R6.** Show how many subagents are running (per session and app-wide), workflows, background tasks and usage.
- **R7.** Vendor-neutral core: adding Codex and others must not change core logic.
- **R8.** Maximum performance, minimal resource use.

v1 cut: **Must** = Phases 0–3. **Should** = Phase 4. **Later** = Phases 5–6 and the Later list in §10.

## 3. Hard constraints (non-negotiable)

Derived from Anthropic's Claude Code legal page, the Usage Policy (effective 2026-11-12), the Consumer Terms, the Agent SDK branding rules and the support articles in §13. **[verify before any release]**

1. **Unmodified binary.** Spawn the user's installed `claude.exe` by absolute path. Never patch it, re-bundle it, download-and-run it or ship it. Never hide or restrict its built-in login methods.
2. **Credentials.** Never read, copy, store, export, sync, encrypt, proxy or parse vendor credentials or account files: `.credentials.json`, `.claude.json` (use CLI commands such as `claude auth status` and `claude mcp list`), keychain/Credential Manager entries, `%APPDATA%\Anthropic`, `CLAUDE_CODE_OAUTH_TOKEN`, `claude setup-token` output. *Added on 2026-11-25 (the redesign, plan R7; ADR 0029): the sign-ins of Git hosts are no vendor credentials and have their own rule: they stay in Git Credential Manager, the SSH and GPG agents, gh and glab; the app never stores one, and of a repository's or a profile's settings it keeps no line that holds a password.*
   - Sign-in happens only through the CLI's own flow inside the profile (§5.2).
   - The login terminal is never recorded, parsed, logged or persisted. Raw PTY bytes are never persisted for any session by default.
   - URLs clicked in terminals open only in the system browser, after showing the full URL. No Monolith webview ever loads an Anthropic or OpenAI sign-in page. xterm OSC 52 may write the clipboard but never read it.
   - Every Monolith file operation on a profile directory (sweeps, watchers, indexers, Files pane, backup/export, delete) skips `.credentials.json`, `.claude.json`, `backups/`, `remote-settings.json` and `policy-limits.json`. The only exception is deleting a whole profile directory after `claude auth logout` (§5.4).
3. **Honest client identity.** Child environments are built per Appendix B: no first-party markers are inherited or set (`CLAUDE_CODE_ENTRYPOINT`, `CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_AGENT_SDK_*`, `TERM_PROGRAM=vscode`, other products' terminal or IDE markers). No custom User-Agent, `anthropic-client-platform`, `ANTHROPIC_CUSTOM_HEADERS` or `CLAUDE_CODE_ATTRIBUTION_HEADER=0`; no local proxy via `ANTHROPIC_BASE_URL`. Monolith identifies itself only as a terminal (`TERM_PROGRAM=Monolith`). A session that fails the identity check (§5.3) is not started.
4. **Human-initiated input.** Monolith writes to a PTY only bytes caused by a user action in the current window: keys the user types in the terminal pane, control sequences sent by a click (Interrupt, Stop; §6.5, §8.5), and input-box text, which always goes through the input gate (§4.2). No timers, delayed or retried sends, auto-continue, scheduled prompts, or app-chosen answers to any CLI dialog (workspace trust, login method, API-key approval, bypass warning, onboarding, terms or data-sharing notices, usage-limit choices). Claude Code's own automation (`/loop`, routines, `autoContinueAtUsageLimit`, agent view) is fine because the CLI owns it. *Amended on 2026-11-25 (ADR 0028): a Git operation starts from the user's click or key in the window as well, never from a timer, an effect or a watch; nothing retries by itself but a short wait for another process's index lock.*
5. **Accounts are identities, not capacity.** Never auto-rotate or fail over between accounts when a limit is hit. "Move to another account" never appears on a rate-limit, usage-limit or error banner, toast or Inbox item, and Monolith never suggests it.
6. **Branding.** No "Claude", "Claude Code", "Anthropic" or "OpenAI" in the product name, logo, icons or UI chrome. No vendor logos anywhere (app, README, screenshots). No visuals that mimic Claude Code. Identify vendors with a neutral Monolith-drawn glyph plus a plain-text name. About and README carry the non-affiliation notice (§13).
7. **Flags.** Never `--bare` for subscription profiles (bare mode never reads OAuth credentials). Bypass mode (`--allow-dangerously-skip-permissions` plus the mode) is allowed only per chat, after an opt-in in Monolith's own dialog, never as a default, and only where policy allows it, in any folder. `--dangerously-skip-permissions` is never used. *Amended by the user on 2026-11-24 (STATUS user decisions): "in any folder" replaces "only inside a Monolith worktree", which roadmap D2 had kept; ADR 0011 records the rules.*
8. **Managed policy.** Detect it per profile (server-managed settings arrive with a Team/Enterprise login) and degrade instead of working around it (§A.10). Never install the bridge as a regular plugin, edit managed or server-managed settings, or set `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST`.
9. **Observe-only bridge, by construction** (§A.4). The plugin/mod is a fixed template embedded in the binary. It hooks only observation events and returns them unmodified. It never returns `displayContent`, `additionalContext`, rewritten tool arguments or prompts; `updatedInput` carries only the user's own answers to AskUserQuestion or ExitPlanMode (§A.2). Interaction decisions leave Monolith only as hook responses after an explicit user click (§8.4).
10. **Workspace trust.** Monolith never accepts trust for the user: no keystrokes into the trust dialog, no writes to any `.claude.json`. Structured mode gets Monolith's own trust gate (§4.4). *Amended on 2026-11-25 (the redesign, plan R24; ADR 0028): hooks of a trusted project run for the user's Git operation at first sight; a new or changed hook, and any program or address a repository's own git settings name, asks once in a dialog that names it.*
11. **Same-user rule.** The coding agent runs as the same Windows user and can read its own environment, so nothing that arrives on a bridge endpoint (hooks, OTLP, MCP, IDE) can approve anything, submit a prompt, write to a PTY, change settings or grant a site approval. Only UI actions can.
12. **Network.** Monolith itself sends no telemetry, analytics or update checks without opt-in, and never calls Anthropic or OpenAI endpoints (including usage endpoints, which would need the user's OAuth token). *Amended on 2026-11-25 (the redesign, plan R2; ADR 0028): the user's own git, gh and glab reach the remotes and hosts the user configured, on a click, for the pull-request list of a connected host while a Git tab is on screen, and for "Fetch in the background" (off by default). ADR 0029: an own namespace, an own gh and glab folder per Git profile; HTTPS never asks.*

---

## 4. How Monolith drives Claude Code

### 4.1 Facts [verify]
- `claude -p` with stream-json is officially "the Agent SDK via the CLI". On 2026-05-13 Anthropic announced that Agent SDK, `claude -p` and third-party app usage would move to a separate, limited monthly credit from 2026-06-15; on 2026-06-15 this was paused "for now". Support article 15036540 (Oct 2026) says the Agent SDK and `claude -p` still draw from subscription limits when signed in with a plan; the advance-notice promise was removed from that page in October. Support article 13189465 (updated 2026-11-22): Anthropic may bill some third-party tools from usage credits instead of subscription limits, and tools that misrepresent their identity are prohibited.
- `--bare` "will become the default for `-p` in a future release", and bare mode never reads OAuth credentials, so a subscription GUI built only on `-p` may stop authenticating after an update.
- The interactive CLI in any terminal is normal interactive subscription usage. Precedents: Anthropic's JetBrains plugin runs `claude` in the IDE's terminal and connects through an IDE MCP server; Zed's Terminal Threads (May 2026) run the real TUI for subscription users.

### 4.2 Default transport: PTY
- Each session runs the real interactive `claude` TUI in a ConPTY, rendered with xterm.js. Monolith presents exactly what it is: the user's own unmodified `claude` in a terminal, with nothing added to or removed from its requests.
- Rich UI comes from side channels (Appendix A). **Every channel is optional:** a session must start and work with the terminal alone, and per-session capability flags record which channels are live.
- **Input gate.** Input-box text is written to the PTY only while the session is known to be at its prompt or working:
  - this launch's `SessionStart` has arrived (before that the CLI may be showing trust, login or onboarding screens);
  - no interaction request is open for the session;
  - no `permission_prompt`, `elicitation_dialog`, `elicitation_url_dialog` or `agent_needs_input` notification since the last turn event;
  - OSC 7501 status (§A.7) is not Blocked/waiting, where available;
  - if vim editor mode is on (statusline `vim.mode`), it is INSERT.
  While the session is Working, sending is allowed and Claude Code queues the message. Otherwise the box keeps the draft, writes nothing and switches to Terminal view with "Answer the prompt in the terminal first".
- **Sending.** Write the text (Ctrl+J for newlines), re-check the gate, then write Enter; confirm delivery with the `UserPromptSubmit` hook's `prompt` field and warn on mismatch. Text the user did not type (file excerpts, diagnostics, templates, compiled line comments) goes as bracketed paste. Interrupt is a single Esc, sent only while Working. Never inject arrow keys. Never write from the input box while the terminal pane has keyboard focus.
- **Terminal visibility.** The mirror may cover the terminal only while the session is at its prompt or working. On first launch in a folder, during login, before `SessionStart` arrives, and on any dialog Monolith cannot represent, the terminal is shown.

### 4.3 Chat mirror
Built from documented hooks, in this order of preference:
- assistant text from `MessageDisplay` (§A.3), one call per batch of completed lines;
- user prompts from `UserPromptSubmit.prompt`;
- tool calls from `PreToolUse` / `PostToolUse` / `PostToolUseFailure` / `PostToolBatch`;
- approvals, questions, plan approvals and MCP elicitations from interaction cards (§8.4);
- subagents from `SubagentStart` / `SubagentStop`; compaction from `PreCompact` / `PostCompact`;
- closing text from `Stop.last_assistant_message`.

Mod events (§A.4) are optional enrichment (`turn.step` streaming, `session.append` rows). The transcript tail (§A.11) is a fallback for history and content no hook carries. Expect line-level streaming, no thinking blocks, and no output from TUI-only commands (`/context`, `/usage`, the `/model` picker, the rewind menu, `/btw`): those stay in the terminal, which remains the source of truth.

### 4.4 Structured transport (opt-in, Phase 4)
- `claude -p` stream-json (§A.13), behind the same adapter trait, labeled in the UI "programmatic (Agent SDK) usage — may be billed separately in future".
- For subscription profiles it is a personal-build feature behind the compile-time flag `personal-structured-subscription`, off in release and public builds.
- **Trust gate.** `-p` shows no workspace-trust dialog yet runs project hooks, the `env` block and `.mcp.json` servers. Before the first structured launch in a repository, Monolith shows its own trust dialog listing what the folder would apply: settings-file hooks, the `env` block (flag `ANTHROPIC_*` and provider variables), `apiKeyHelper`, `awsAuthRefresh`, `headersHelper`, `permissions.allow`, `additionalDirectories`, subagent and skill hooks, `.mcp.json` servers. Until the user trusts the folder there, launch with `--setting-sources user` [verify that `--settings` and `--plugin-dir` still load]. Ask again when those files change.

---

## 5. Accounts and profiles (R2)

### 5.1 Model
- **Profile = its own `CLAUDE_CONFIG_DIR`** at `<MONOLITH_HOME>\profiles\<8-char-id>\claude\` (the official "multiple accounts" mechanism: each directory has its own settings, history and login; `.claude.json` and `.credentials.json` live inside). Each profile also gets its own `CLAUDE_CODE_TMPDIR` at `<MONOLITH_HOME>\profiles\<id>\tmp\`.
- **Default profile.** On first run, if `claude auth status` (with `CLAUDE_CONFIG_DIR` unset) reports a login, offer "Use my existing Claude Code login and history". This profile spawns with `CLAUDE_CONFIG_DIR` removed (setting it to the default path is not equivalent, because `.claude.json` would move). Its chats are listed and resumable in place. Monolith edits its settings files only on the user's click in Settings, after a question of its own (ADR 0032); retention is pinned per process through the generated `--settings` file, and it is archived at startup because other clients (the terminal, VS Code) sweep with the user's own setting. The UI notes that chats made in the official desktop app stay in that app.

### 5.2 Add-profile flow
1. Create the directory with a protected DACL (§9.4).
2. Write the profile's `settings.json` with `cleanupPeriodDays: 3650` (unless a managed value applies; then show it).
3. Open an embedded terminal with the clean env (Appendix B) and the profile's `CLAUDE_CONFIG_DIR`, running the CLI's own sign-in chooser (`claude`, then `/login`; or `claude auth login` with the method the user picked). The user also completes first-run screens (theme, trust) there. Never pre-seed `.claude.json`.
4. Read `claude auth status` (JSON by default [verify]): `authMethod`, `configDirectory`, `loginExpiresAt`, and organization/account fields if reported.
5. Record the identity pin (§5.3). Show status and login expiry; warn 10 days before.
6. Optionally offer a confirmed one-time import from the user's `~/.claude`: `CLAUDE.md`, `skills/`, `agents/`, `commands/`, `output-styles/`, permission and sandbox settings. Never credentials, `.claude.json`, `projects/` or `history.jsonl`; never hooks automatically. Show what each profile has, and each session's effective permission mode.

### 5.3 Identity pinning
- At login, record the profile's `authMethod`, plus the organization id and a salted hash of the account email if `claude auth status` reports them.
- Before every launch, run `claude auth status` with the session's exact spawn env. Require `authMethod` = `claude.ai`, `configDirectory` = the profile directory (or the default), and the pinned organization. Refuse to start on any mismatch and show why.
- Where OTEL is allowed (§A.6), compare `organization.id` during the session and stop with a warning if it changes.
- Warn before any keyless Console sign-in (it signs out every claude.ai login on the machine) and when two profiles are signed in to the same account.

### 5.4 Profile lifecycle
Re-login; logout (`claude auth logout` with the profile env); rename and color; remove (logout first, then delete the directory; the archive stays read-only and searchable until the user deletes it); "Delete profile data" (`claude purge --all --yes` with the profile env [verify], then the archive, index rows and event log).

*Amended on 2026-11-27 (quality round): there is no archive and no "Delete profile data". Remove signs the profile out and deletes its folder; its chats stay readable from Monolith's own record of them until the user deletes them (redesign/accounts-settings.md 2.5, [ADR 0034](adr/0034-chats-stay-in-the-app-until-the-user-deletes-them.md)).*

### 5.5 Chats
- One chat = one profile, fixed at creation. The sidebar shows chats from all profiles together, with an account badge and color. Project → profile rules (e.g. `D:\work\**` → work) preselect the profile; warn when a work repo is opened with a personal profile.
- **Continue in another account** (the chat's account menu only, §3.5): the chat goes on in the target account in place, with Undo while nothing was said; its transcript is copied into the target's own folder and the next message runs `--resume <id> --fork-session --session-id <new>` there; a fork the CLI refuses is taken back and offered as "New chat with a summary" ([ADR 0033](adr/0033-a-chat-continues-in-another-account-in-place.md), which wins where it differs from the rest of this item; S4 is still to run). Warn in both directions: Team/Enterprise → consumer changes the data terms (training if opted in, different retention); consumer → Team/Enterprise sends the whole personal history into the employer's organization. The first turn re-sends the whole history uncached, so it uses noticeably more of the target account's limits; memory paths and claude.ai-synced features differ. Chats of a Team/Enterprise account continue in no other account by default (Settings › AI accounts, "Chats may continue in", per target; hand-offs too). If S4 fails: the move becomes a new chat in the target profile, seeded only by text the user sends.
- **Continue elsewhere:** copy a command that sets the profile's `CLAUDE_CONFIG_DIR` and runs `claude --resume <id>`; warn while Monolith holds the session lock.

*Amended on 2026-11-27 (quality round): there are no project → profile rules and no warning about a work repository (AS-2 removed them); a new chat's account is chosen as redesign/accounts-settings.md A9 says (the draft's pick, the project's memory, the latest chat). "Continue elsewhere" is void: a chat is never handed to the CLI in a terminal and no command is copied (plan R29, [ADR 0034](adr/0034-chats-stay-in-the-app-until-the-user-deletes-them.md)).*

### 5.6 History durability with retention
*Amended on 2026-11-27 (quality round, qa-core-a; [ADR 0034](adr/0034-chats-stay-in-the-app-until-the-user-deletes-them.md)): of this section only the pin of `cleanupPeriodDays` (the third bullet) is built. There is no archive (the first two bullets and Restore): Monolith copies no transcript, and a resume names a conversation id. The retention mirror (the fourth bullet) is not built either, and the redesign has no place for it: Monolith's own record of a chat (its event log, search rows and images) stays until the user deletes the chat, since an organization's `cleanupPeriodDays` and `CLAUDE_CODE_SKIP_PROMPT_HISTORY` apply to Claude Code's own transcripts (the variable passes through, Appendix B), not to Monolith's database. The policy reader does not read `cleanupPeriodDays`, and server-managed settings cannot be read at all, so a mirror could not see most organizations' limits. The store's purge functions were deleted with the desktop's wrapper; a future retention pass starts from this note.*
- Archive the whole conversation: `<session-id>.jsonl`, the `<session-id>/` folder (`subagents/`, `tool-results/`, `workflows/`) and `file-history/<session-id>/`, into `<MONOLITH_HOME>\archive\<profile-id>\`.
- Run the archive pass for a profile at Monolith startup (before launching any `claude` for that profile), after each session process exits, and every 15 minutes. `SessionEnd` is best-effort (1.5 s budget, no firing on a crash).
- Pin `cleanupPeriodDays` in every per-session `--settings` file too: a repository's `.claude/settings.json` can lower it, and the CLI's startup sweep then silently deletes older transcripts.
- Retention mirrors the organization when a profile's effective settings carry a managed or server-managed `cleanupPeriodDays` or `CLAUDE_CODE_SKIP_PROMPT_HISTORY`, or when the organization uses HIPAA/ZDR configuration (ask once when adding a Team/Enterprise profile). Then the archive, FTS rows and event log follow the same limit (purged at startup and daily), and Settings says "History kept N days by your organization's policy".
- Restore: copy archived files back into the profile's `projects/` and resume by id; fall back to `--resume <absolute archived .jsonl> --fork-session`. Test both in S4.
- Never share `projects/` between profiles via junctions or symlinks.

### 5.7 Concurrency
- A configurable per-profile concurrency cap: corruption of `.claude.json` under many concurrent sessions of one profile has been reported on Windows.
- A per-conversation lock: two processes on one conversation lose messages. Fork for parallel views.

---

## 6. Architecture

### 6.1 Repo layout
This folder is the repo root (shown as `monolith/` below; the folder on disk may have another name). Do not create a nested folder.

```
monolith/
  Cargo.toml                    # workspace: resolver 3; members crates/* + apps/desktop/src-tauri; exclude spikes
  rust-toolchain.toml
  package.json, pnpm-workspace.yaml
  crates/
    monolith-core/              # domain model, events, adapter traits, capabilities, Paths; no IO
    monolith-store/             # SQLite: migrations, event log, projections, FTS5, archive index
    monolith-pty/               # ConPTY host: spawn, resize, write, read loop, OSC parsing, backpressure, batching
    monolith-bridge/            # 127.0.0.1 servers: hooks, OTLP; named-pipe MCP endpoint; per-session tokens
    monolith-relay/             # tiny bin: SessionStart exec hook, statusLine relay, `mcp` stdio server
    monolith-git/               # repo info, diffs/patches, worktree registry, shadow-repo snapshots
    monolith-browser/           # WebView2 CDP glue + browser MCP tools (Phase 4)
    monolith-adapter-claude/    # detection, profiles, env builder, PTY + structured transports, plugin generator, mappers
    monolith-adapter-codex/     # Phase 6
    monolith-adapter-acp/       # Phase 6
    fake-claude/                # dev-only (publish = false): replays recorded hooks, ANSI and stream-json
    scrub-fixtures/             # dev-only (publish = false): sanitizes recorded fixtures (created in S2)
  apps/desktop/
    src-tauri/                  # thin shell: commands, channels, windows, tray, notifications (only crate that depends on tauri)
    src/                        # SvelteKit SPA (Svelte 5)
  plugins/claude-bridge/        # source of the embedded plugin/mod template
  fixtures/claude/<version>/    # scrubbed recorded payloads; fixtures/raw/ is git-ignored
  scripts/                      # check.ps1, clean-env.ps1, login-profile.ps1, build-relay.ps1, perf.ps1, ui-snapshot.mjs
  spikes/                       # throwaway; each spike is a standalone Cargo project with its own empty [workspace]
  docs/  brief.md  STATUS.md  adr/  research/  perf/
```

### 6.2 Principles
- Rust owns all state and IO; the UI renders projections and sends intents.
- IPC: one `tauri::ipc::Channel` per session timeline and one per terminal. Terminal bytes go over `Channel<InvokeResponseBody>` as `InvokeResponseBody::Raw` (an ArrayBuffer in JS). Never use `Channel<Vec<u8>>` (a JSON number array) or `emit()` events for streams. Coalesce updates into frames of ≥16 ms.
- Event-sourced core: an append-only per-session event log in SQLite, with UI projections derived from it. Vendor files are never the app's schema.
- UI and core branch on capabilities, never on vendor names.

### 6.3 Domain model (vendor-neutral)
- `Provider { id, transports: Vec<TransportKind>, capabilities, policy }`, `TransportKind = Pty | StreamJson | AppServer | Acp`.
- `Profile { id, provider_id, label, color, home_dir, identity_pin }` (no secrets ever).
- `Project { path, repo }`, `Worktree { path, branch, base }`.
- `Session { id, provider_id, profile_id, project_id, worktree_id?, transport, vendor_sessions: Vec<VendorSessionRef>, title, status, parent_session_id? }`, `VendorSessionRef { vendor_session_id, transcript_path, started_at }` (the TUI can switch conversations inside one process, §A.9).
- `Turn { id, session_id, seq, status, usage }`; `Item { id, turn_id, kind: UserMessage | AgentMessage | Reasoning | Plan | ToolCall | FileChange | McpCall | Subagent | ..., payload }`.
- `InteractionRequest` / `InteractionAnswer` (below); `Subagent` = a Session with a parent (state Running | RequiresAction | Idle | Done | Failed); `BackgroundTask { kind: Shell | Subagent | Workflow | Monitor | Teammate | McpTask | Other(String) }`; `Workflow { run_id, name, status, phases?, agent_counts, tokens }`; `Usage`; `RateLimit { profile_id, window, used_pct, resets_at, observed_at }` (per profile, not per session); `AuthStatus { method, expires_at, org }`.
- A session's billing surface is derived from its transport through `Provider.policy`, which maps each transport to a surface (for Claude: Pty → Interactive, StreamJson → Programmatic).
- Event envelope: `{ seq, ts, session_id, turn_id?, item_id?, kind, payload, source: Hook | Mod | Otel | Statusline | Osc | Stream | Transcript | Pty, raw? }`.
- Capability flags: `auth_owner = VendorCli`, `credential_access = Forbidden`, `profiles`, `subagents`, `background_work`, `interactions`, `fork`, `resume`, `rate_limits`, `structured_chat`, plus per-session live-channel flags (hooks, mod, statusline, otel, osc7501).

```rust
pub enum InteractionKind { Permission, Question, PlanApproval, Elicitation, Auth, Other(String) }
pub enum OptionKind { AllowOnce, AllowSession, AllowAlways, Deny, Cancel, Custom }
pub struct InteractionOption { pub id: String, pub label: String, pub kind: OptionKind, pub scope: Option<String>, pub detail: Option<String> }
pub struct InteractionRequest {
    pub id: RequestId, pub session_id: SessionId, pub item_id: Option<ItemId>,
    pub kind: InteractionKind, pub title: String,
    pub payload: serde_json::Value,       // full tool input, plan text, questions, ...
    pub options: Vec<InteractionOption>,  // supplied by the adapter
    pub form: Option<serde_json::Value>,  // JSON Schema for questions / elicitations
    pub expires_at: Option<Timestamp>,    // e.g. hook timeout
}
pub struct InteractionAnswer {
    pub option_id: Option<String>,        // None = hand back to the vendor's own UI (the terminal)
    pub form_values: Option<serde_json::Value>,
    pub message: Option<String>,
}
pub enum LoginFlow { Terminal(CommandSpec), Protocol { method_id: String } }

#[async_trait::async_trait]
pub trait AgentAdapter: Send + Sync {
    fn provider(&self) -> ProviderInfo;                                   // id, name, transports, capabilities, policy
    async fn detect(&self) -> Result<Installation>;                       // binaries, versions, gates
    async fn auth_status(&self, profile: &Profile) -> Result<AuthStatus>; // via the vendor CLI only
    fn login_flow(&self, profile: &Profile) -> LoginFlow;
    async fn list_sessions(&self, profile: &Profile) -> Result<Vec<SessionSummary>>;
    async fn start(&self, req: StartSession) -> Result<Box<dyn SessionHandle>>;
    async fn resume(&self, req: ResumeSession) -> Result<Box<dyn SessionHandle>>;
    async fn fork_into(&self, req: ForkSession) -> Result<Box<dyn SessionHandle>>; // e.g. move to another profile
}

#[async_trait::async_trait]
pub trait SessionHandle: Send + Sync {
    fn events(&self) -> EventStream;                                      // normalized core events
    fn pty(&self) -> Option<PtyHandle>;                                   // present for the PTY transport
    async fn send_input(&self, input: UserInput) -> Result<SendOutcome>;  // PTY: through the input gate
    async fn answer(&self, id: RequestId, answer: InteractionAnswer) -> Result<()>;
    async fn interrupt(&self) -> Result<()>;
    async fn stop(&self) -> Result<()>;
}
```

### 6.4 Paths
- One `Paths` struct in `monolith-core`, rooted at `MONOLITH_HOME` when set, else `%LOCALAPPDATA%\Monolith\` (non-roaming; debug builds use `%LOCALAPPDATA%\Monolith-dev\`). Never Tauri's `app_data_dir()` (it uses the bundle identifier and the roaming folder).
- Subfolders: `profiles\`, `archive\`, `attachments\`, `runtime\<session-id>\`, `browser\`, `git\<profile>\` (ADR 0029), `db\`, `shadow\`, `bin\`, `logs\`. *Amended on 2026-11-27 (quality round, [ADR 0034](adr/0034-chats-stay-in-the-app-until-the-user-deletes-them.md)): there is no `archive\`; `drafts\` (unsaved text, redesign/files-editor.md 2.13) and `worktrees\` (Monolith-made worktrees, ADR 0010) came since. The folders are the methods of `Paths`.*
- `runtime\<session-id>\` (generated plugin and settings) is deleted on exit; stale ones are swept at startup.
- Short ids keep deep transcript paths under MAX_PATH; test a long cwd in S3.

### 6.5 Process lifetime
- Spawn the resolved `claude.exe` directly by absolute path (§A.12), never `claude.cmd`/`claude.ps1` shims or a bare PATH lookup.
- Each PTY session's process tree runs in a Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, so a Monolith crash leaves no orphan writing to a transcript. Allow breakaway if the CLI's background supervisor needs it [verify in S1/S9: the supervisor and its background sessions must survive Monolith].
- Graceful stop: let the CLI exit on its own (Ctrl+C twice through the PTY on a user action), wait, then terminate.

### 6.6 Session lifetime
- Closing the window minimizes Monolith to the tray while any session is Working or Blocked.
- Quitting with running sessions opens a dialog listing them: Stop them / Cancel, plus "Keep running in the background" when supervisor hosting is active (S9). PTY-child sessions cannot outlive Monolith (Job Object, §6.5). Monolith never stops a CLI background session on quit.
- CLI background sessions are first-class: per profile, read `claude agents --json --all` on demand (§A.8) and match on `sessionId`. A Monolith session moved to the background from the TUI (`/background`, ← on an empty prompt) stays in the sidebar marked Background; opening it runs `claude attach <id>` in a PTY.
- If spike S9 passes, supervisor hosting (`claude --bg` + `claude attach`) becomes the default, so work survives Monolith restarts and updates.

### 6.7 Worktrees and snapshots
- App-owned worktree registry (vendor-neutral). Default location `<repo>\.monolith\worktrees\<name>`, excluded through `.git\info\exclude` [verify in S3 that the CLI's folder trust carries over; fallback: outside the repo under `<MONOLITH_HOME>`]. Copy listed untracked files (`.worktreeinclude`-style). Each worktree gets its own port range via env. Warn about uncommitted changes before removal.
- Per-turn snapshots go into a Monolith-owned shadow repository (`<MONOLITH_HOME>\shadow\<repo-hash>.git`, written with `--git-dir=<shadow> --work-tree=<worktree>` and a private index), from tracked plus untracked-but-not-ignored files only, never into the user's repository. In v1 they exist only to compute per-turn diffs. To restore code and conversation together, the user runs Claude Code's `/rewind` in the terminal; any later Monolith restore action must fork the conversation at that turn.

---

## 7. Tech stack

| Layer | Choice |
|---|---|
| Shell | **Tauri 2.** Pins as of 2026-11-21 (re-check in B2): crates `tauri =2.12.7`, `tauri-build =2.7.6`; npm `@tauri-apps/api 2.12.5`, `@tauri-apps/cli 2.12.6`. Keep `tauri`, `@tauri-apps/api` and `@tauri-apps/cli` on the same 2.12 minor (`tauri-build` has its own version line: use the one `tauri` 2.12.x expects); `tauri-plugin-*` crates on the same minor as their `@tauri-apps/plugin-*` twins. WebView2. The `unstable` feature (needed for `Window::add_child`) is crate-wide: enable it only through a Monolith cargo feature `browser-pane`, off until Phase 4, with all multi-webview code in one module. Track Tauri 3 (CEF runtime, alpha) for cross-platform CDP. |
| UI | **SvelteKit in SPA mode** (adapter-static, `fallback: 'index.html'`, `ssr = false`) with **Svelte 5 + TypeScript strict**, Vite, pnpm. Typed IPC: `tauri-specta =2.0.0-rc.29` + `specta =2.0.0-rc.28` + `specta-typescript =0.0.15` [verify the matching trio]; upgrade them together; never `cargo add tauri-specta` without a version (it resolves to 1.0.2 for Tauri 1). Fallback: ts-rs plus a hand-written typed invoke wrapper (ADR). |
| Terminal | xterm.js 6 + `@xterm/addon-webgl` 0.19 on visible terminals only (dispose on hide or context loss and fall back to the DOM renderer); scrollback cap. Rust parses OSC 7501, title and BEL before bytes reach xterm.js. |
| PTY | `portable-pty` 0.9 + bundled `conpty.dll` (next to the exe) and `OpenConsole.exe` (in the `<arch>\` subfolder the NuGet package's targets use) from `Microsoft.Windows.Console.ConPTY`. |
| Code/diff | Rust (`gix` / `imara-diff`) computes changed-file lists, line stats and unified patches. `@pierre/diffs` renders patches (`parsePatchFiles`, worker pool) in chat cards. `@codemirror/merge` receives the two full texts in the Changes pane (it computes its own diff). CodeMirror 6 is the read-only viewer. Monaco only if ever needed, lazy-loaded. |
| Timeline | `virtua` (Svelte 5) or TanStack Virtual; Shiki in a worker with the JavaScript regex engine (no `unsafe-eval`); Markdown with raw HTML disabled plus DOMPurify. |
| Rust core | tokio; serde/serde_json (tolerant); thiserror/anyhow; tracing + rolling appender + a redaction layer; axum (hook and OTLP HTTP); `opentelemetry-proto` (features `gen-tonic-messages`, `metrics`, `logs`) + `prost`; rmcp 3.x (server, stdio inside `monolith-relay mcp`, which reaches the app over a user-only named pipe; rmcp has no WebSocket transport); notify 9 + notify-debouncer-full 0.8; gix (reads) + the user's git CLI (writes); rusqlite 0.43 (bundled, WAL, FTS5); the `windows` crate (0.62, matching Tauri) for Job Objects, `CreateEnvironmentBlock`, DACLs and named pipes. No keyring crate until Monolith has a secret of its own; per-session tokens live in memory and in child environments only. |
| Browser (Phase 4) | One reusable child webview (`Window::add_child`). CDP inside `webview.with_webview(|pv| …)`: `pv.controller().CoreWebView2()` → `CallDevToolsProtocolMethod` / `GetDevToolsProtocolEventReceiver`. COM objects stay on the UI thread (`PlatformWebview` is `!Send`); results go to tokio over channels. `webview2-com = "0.39"`, `windows = "0.62"` (the versions tauri-runtime-wry 2.12 uses). Hardening in §9.6. |
| Later | `agent-client-protocol` 5.x (negotiate ACP v1; v2 is Preview behind `unstable_protocol_v2`); Codex app-server client with types generated per Codex version (Appendix C). |

Rejected: Electron (RAM, not Rust-first). GPUI (fast, but pre-1.0 with weekly breaking changes, fragmented forks, no diff component, and Zed's terminal/diff code is GPL); it stays the fallback shell if performance budgets fail, which is why the core must stay UI-agnostic. Iced / Slint / egui / Makepad / Floem / Xilem (no webview, rich editor or terminal, or immature). Dioxus desktop (same webview as Tauri, no gain).

`monolith-relay` ships as a Tauri sidecar (`bundle.externalBin: ["binaries/monolith-relay"]`, file named `monolith-relay-<rustc --print host-tuple>.exe`, built by `scripts/build-relay.ps1` from `beforeDevCommand` / `beforeBuildCommand`). At runtime Monolith copies it to `<MONOLITH_HOME>\bin\monolith-relay.exe`, because the statusLine command has rules about paths (§A.5).

---

## 8. UI

### 8.1 Parity with the official desktop Code tab
- **Native in v1:**
  - session sidebar (group by project, search, rename, archive), parallel sessions, split view of 2–4 sessions;
  - New-session dialog (§8.3);
  - Chat mirror | Terminal | Split per session;
  - interaction cards, Inbox, notifications;
  - Changes pane (per-turn and session diffs, split/unified); line comments compile into one prompt that the user reviews and sends;
  - Files pane: tree, read-only viewer, "Open in VS Code" (`code -g <file>:<line>`), "Attach as context" (inserts `@<path>`);
  - Plan pane: the latest ExitPlanMode plan plus the task checklist built from `TaskCreated` / `TaskCompleted` and TaskUpdate tool calls;
  - Tasks pane (§8.5), Usage/Context pane (§8.6), extra terminal tabs in the session env;
  - multi-account (which the official app lacks).
  - Attachments in terminal mode are saved under `<MONOLITH_HOME>\attachments\<profile-id>\<session-id>\` and inserted as `@<path>` [verify images and PDFs in S1].
- **Through the hosted terminal, no native UI in v1:** slash commands and skills, `/btw` side chats, `/rewind`, `/context`, `/compact`, the `/model` and `/effort` pickers, mode cycling, Ctrl+O view modes, prompt suggestions, `/plugin`, `/mcp`, `/remote-control`, image paste (Alt+V), `/background` and agent view, `/usage`, `/workflows` detail.
- **Phase 4:** the browser pane plus dev servers from `.claude/launch.json` (`configurations[]` with `runtimeExecutable`/`runtimeArgs` or `program`/`args`, `cwd`, `port`, `autoPort`, `env`, `url` [verify]), with start/stop/list as MCP tools; structured mode.
- **Later:** file editing with autosave; PR and CI status through the user's `gh`; IDE bridge (§A.14).
- **Out of scope:** see §14.

### 8.2 Layout
The layout is [redesign/shell.md](design/redesign/shell.md) 2.1 to 2.13 ([ADR 0030](adr/0030-one-strip-and-keymap.md)): one tab strip per window, the side bar, four panels beside a chat or a file, the terminal under them. The list below is what it has to hold.
- **Left sidebar:** New session; Inbox (sessions waiting for approval or input); sessions grouped by project with status dot, account color/badge, vendor glyph and live running-subagent count; filters (account, vendor, status); search (FTS across all chats and profiles); Background; archived.
- **Session view:** header (title, project, branch/worktree, the account chip whose menu has "Continue in" ([ADR 0033](adr/0033-a-chat-continues-in-another-account-in-place.md)), model, transport, permission mode); Chat mirror | Terminal | Split; input box with attachments and @-mentions; inline interaction cards; Interrupt (Esc). *Amended on 2026-11-27 (quality round): Stop is Ctrl+., and Esc never stops a turn and never answers a card (plan R3).*
- **Right dock** (each pane toggles): Changes; Files; Plan; Tasks; Usage; Terminal; Browser (Phase 4).
- **No status bar** (redesign, SH-2): limits and sign-in are in the account menu and Settings, running work in the Inbox and the Agents panel, the CLI version in Settings, what keeps the app from working in a strip over the content.
- **Settings:** Profiles (add → login → status/expiry, import, lifecycle); Vendors (every install found, the one launched, absolute path and version); Project → profile rules; Notifications; Appearance; Performance (per-session CLI RSS/CPU, "Stop idle session"); Integrations (global "integrations off", §9.8); Experimental flags. *Amended on 2026-11-27 (quality round): there are no Project → profile rules (5.5); the sections are the eleven of redesign/accounts-settings.md A14.*

### 8.3 New-session dialog
Project; profile (preselected by rules; shows each profile's login state and last-known limits); worktree toggle (off by default) and base branch; permission mode; model; effort.

### 8.4 Interaction cards
- Kinds: tool approvals (options from the hook's `permission_suggestions` plus Allow once / Deny, with a proposed edit shown as a diff built from the full `tool_input`); AskUserQuestion forms; ExitPlanMode plan approval (Approve / Approve and accept edits / Keep planning with the user's feedback); MCP elicitation forms. Response shapes in §A.2.
- Every card has **Answer in terminal**, which returns no decision so the TUI's own dialog takes over.
- "Always" options name their scope: this session (`session`), this project for me (`localSettings`), this project for everyone (`projectSettings`, committed to the repo), all projects (`userSettings`). They echo exactly the suggestion the user picked; nothing is synthesized or widened; `projectSettings` only when the user explicitly picks "Save for everyone in this repo".
- A card is answerable only while its hook request is open. On timeout, disconnect or session end it turns read-only; Monolith never falls back to keystrokes.
- Approve or deny only from the full card showing the complete input. Toasts, tray, taskbar, Inbox rows and global shortcuts only open the card. There is no "approve all".

### 8.5 Tasks pane (R6)
- Contents: subagent tree with live counts by state; background shells and monitors; workflows (name, status, agent counts, tokens); scheduled wakeups (`/loop`, CronCreate). Clicking an item shows its output.
- Sources in terminal mode, in order: OSC 7501 task records (§A.7); `SubagentStart` / `SubagentStop`; `background_tasks` and `session_crons` on `Stop` / `SubagentStop`; OTEL `agent_id`, `parent_agent_id`, `workflow.run_id`, `workflow.name`; the mod's `agent.spawn`; internal files last (§A.11). Never count live subagents from Start/Stop pairs (§A.2).
- Workflow phases appear only when a documented source carries them; otherwise the row says "phases: /workflows in the terminal".
- In terminal mode the only stop control is "Stop all background subagents" (sends Ctrl+X Ctrl+K twice, on the user's click [verify]). Per-item stop only where a transport reports `can_cancel`.

### 8.6 Usage
- Rate limits are stored per profile (latest value wins), labeled "as of HH:MM", and grayed out once `resets_at` has passed. They are shown in the New-session profile picker.
- Profiles without `rate_limits` (Team/Enterprise, until first response) show "Plan usage: run /usage in the terminal" instead of empty bars.
- Cost is labeled "API-equivalent estimate, not billed on a subscription". Context % per session; tokens per session.
- `quota_auto_resume_*` notifications show "waiting for limit reset, resumes at HH:MM".

### 8.7 Keys
The keys are [redesign/shell.md](design/redesign/shell.md) 2.14; the 14 drawn ones can be bound to other chords. While a terminal has the focus, every key goes to its program except Ctrl+Shift chords, Ctrl+\` and the tab switchers (Ctrl+Tab, Ctrl+PageUp, Ctrl+PageDown). The chat's own (Send, New line, Allow once, Deny, Stop) act only while the focus is in the chat; a page in the browser never hands one over.

### 8.8 Notifications
Windows toasts, taskbar badge and tray for approval needed, question, finished, error, login problems (`auth_storage_failure`) and quota auto-resume. Toast text names only the session and the tool, never command text or prompts.

### 8.9 Visual identity
Own identity, dark theme by default plus a light theme, i18n from Phase 1.

---

## 9. Security

### 9.1 Threat model
Write a threat-model ADR in Phase 0. Assets: subscription sessions, the approval channel, transcripts and archive, bridge tokens. Adversaries: malicious repo content, web pages, model output steered by prompt injection, other local processes and Windows users, and the coding agent itself running as the same user. Trust boundaries: UI webview, browser webview, bridge, PTY. Every phase's acceptance list includes security checks.

### 9.2 The UI webview is privileged; everything it renders is hostile
- Render Markdown with raw HTML disabled and sanitize the output (DOMPurify). Never use Svelte `{@html}` on vendor, tool, file or model content, except for two outputs: Markdown rendered with raw HTML disabled and then sanitized with DOMPurify, and Shiki output built from escaped input in the worker.
- CSP in `tauri.conf.json` (use `devCsp` for the dev server): `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http://asset.localhost; font-src 'self'; worker-src 'self' blob:; connect-src ipc: http://ipc.localhost; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. No `unsafe-eval`.
- The mirror never loads remote images, fonts, media or iframes; remote image URLs are shown as text. Links open only in the system browser through the opener plugin, after showing the full URL. The main webview's `on_navigation` allows only the app origin.
- The main window's capability grants only Monolith's own commands: no fs, shell, http or open-any-URL plugin permissions, no `withGlobalTauri`. Devtools are off in release builds.
- Tests include hostile fixtures: raw HTML, `javascript:` links, remote images, ANSI/OSC sequences inside tool output.

### 9.3 Loopback servers and tokens
- Hooks: `http://127.0.0.1:<port>/hooks/<event>` with `"headers": {"Authorization": "Bearer $MONOLITH_BRIDGE_TOKEN"}, "allowedEnvVars": ["MONOLITH_BRIDGE_TOKEN"]`. OTLP: `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>`. Tokens live only in the child process environment, never in URLs, command lines, generated files, logs or the database.
- Bind 127.0.0.1 only, on port 0. Accept only `Host` `127.0.0.1:<port>` or `localhost:<port>`. Reject any request or upgrade that carries an `Origin` header (confirm in S2 that the CLI sends none; if it sends a fixed value, allow only that value). Compare tokens in constant time. Tokens are 256-bit from the OS CSPRNG, one per session and per server, regenerated each launch, rejected after the session ends. No CORS headers, no data-returning GET routes, exact Content-Type (`application/json`; `application/x-protobuf` for OTLP), body-size caps, 404 for anything unauthenticated.
- App MCP server: `.mcp.json` starts `monolith-relay mcp` (stdio), which reaches the app over a named pipe whose DACL grants only the current user SID, created with `FILE_FLAG_FIRST_PIPE_INSTANCE` and `PIPE_REJECT_REMOTE_CLIENTS`.
- Same-user rule (§3.11): bridge endpoints accept only vendor-side events.
- If managed `allowedHttpHookUrls` or `httpHookAllowedEnvVars` exclude these, run that profile without the HTTP bridge and say so (§A.10).

### 9.4 Data at rest
- Create `profiles\`, `archive\`, `attachments\`, `runtime\`, `db\`, `browser\` and `git\` with a protected DACL: the current user SID and SYSTEM with full control, inheritance off. *Amended on 2026-11-27 (quality round, [ADR 0034](adr/0034-chats-stay-in-the-app-until-the-user-deletes-them.md)): there is no `archive\`. The protected folders are the ones `Paths::protected_dirs` returns: `profiles\`, `attachments\`, `runtime\`, `db\`, `browser\`, `git\` and `drafts\`.*
- Each session's `--settings` adds restriction-only deny rules so the agent's file tools cannot read other accounts' data: `Read(...)` and `Edit(...)` for every other profile's `profiles/<id>/` and `attachments/<id>/`, for the session's own `profiles/<own-id>/claude/.credentials.json` and `.claude.json`, and for all of `archive/`, `runtime/` and `db/`, written in the `//c/Users/<user>/AppData/Local/Monolith/<path>/**` form derived from the resolved path [verify syntax]. Monolith never adds allow rules. The session's own worktree, its own profile's `tmp/` and `claude/projects/` (Claude reads its own `tool-results/` files) and its own attachments stay reachable. *Amended on 2026-11-27 (quality round, ADR 0034): no rule names `archive/`. The rules are the ones `plugin::deny_rules` (`monolith-adapter-claude`) writes: every other profile's `profiles/<id>/` and `attachments/<id>/`, another account's folder and file outside `profiles/` (the default login's `~/.claude/` and `~/.claude.json`), the session's own `.credentials.json`, `.claude.json` and `.config.json`, and all of `runtime/`, `db/`, `browser/`, `git/` and `bin/`.*
- Per-profile `CLAUDE_CODE_TMPDIR` keeps scratchpads, pasted images and task outputs of different accounts apart.

### 9.5 Logging and crash data
A tracing redaction layer never logs environment values, tokens, PTY bytes, hook or OTLP bodies, or URL query strings. Logs are size-capped with retention. WebView2 crash dumps and user-data folders are treated as sensitive and live under `MONOLITH_HOME`.

### 9.6 Browser pane (Phase 4)
- Its own label that no capability matches (no IPC). Its own WebView2 data directory per identity, never shared with the UI or the user's browser profiles: `<MONOLITH_HOME>\browser\profile-<browser profile id>\` for a browser profile (a list of the user's own, independent of AI accounts and Git profiles), `private` (InPrivate) without one (amended 2026-11-25, ADR 0023). "Stay signed in" off by default, per profile; "Clear data" available; a removed profile's directory is deleted.
- `on_navigation` blocks `file:`, top-level `data:` and `javascript:`, `tauri:`, `tauri.localhost`, `ipc.localhost`, `asset.localhost`, Monolith's dev-server origin and bridge ports, and Anthropic/OpenAI sign-in hosts (claude.ai, platform.claude.com, console.anthropic.com, auth.openai.com, chatgpt.com). `on_download` denies by default; `on_new_window` reuses the pane under the same checks; `on_permission_request` denies camera, microphone, geolocation, notifications and clipboard-read. Autofill off; default user agent.
- CDP stays in-process. Never pass `--remote-debugging-port` to this webview and never expose raw CDP. MCP tools are a fixed set: navigate, read text/accessibility snapshot, screenshot, click, type, read console. No `Runtime.evaluate` on external origins; no cookie, storage or response-body access.
- Per-site approval enforced by Monolith: before the agent first navigates to or acts on an external origin, a card offers Allow once / Always allow (per profile, revocable) / Deny. The session project's localhost dev servers need none. Honor managed `disableBrowserExternalNavigation`. Tool results label page text as untrusted web content. Refuse typing into password fields, purchases, account creation and CAPTCHA solving.

### 9.7 IDE bridge (Later)
See §A.14. Feature-flagged; reject any `Origin` header (the official extensions had CVE-2025-52882 for missing Origin validation); `ideName: "Monolith"` only; never `executeCode`; `openDiff` answers `FILE_SAVED` only after the user clicked Accept.

### 9.8 Integrations off
A global switch that runs plain PTY only: no plugin, hooks, mod, statusline relay, OTEL, MCP or IDE bridge. The generated `--settings` file stays, minus hooks and statusLine, because it carries the retention pin, the deny rules and the provider-env guard. Needed when a CLI update or a policy change breaks or invalidates a surface.

---

## 10. Plan

### 10.1 Real-CLI run protocol
Real-CLI runs (spikes, manual E2E) spend the user's subscription limits.
- Only under Monolith-dev profiles (`%LOCALAPPDATA%\Monolith-dev\profiles\...`), never the default `~/.claude`. The one exception is the U4 check that an existing CLI chat continues under the default profile, which the user performs.
- Throwaway cwd `%LOCALAPPDATA%\Monolith-dev\scratch\MONOLITH-CANARY-<n>`, never this repo. Start every real `claude` through `scripts/clean-env.ps1` (Appendix B): your own shell is a Claude Code child session.
- You may run `claude -p` yourself (the documented programmatic mode): `--model haiku`, `--max-turns 2`, `--max-budget-usd 0.25`, one-line prompts containing the canary. Hooks, mods and OTEL can be exercised this way; a spike harness may answer hooks automatically in `-p` runs. In Monolith product code, decisions come only from user clicks.
- You may launch the interactive TUI in a PTY to check rendering, resize and screen state, but never script prompts or keystroke answers into it. Anything that needs typing in a real interactive session is done by the user at U2/U4, or replayed with `fake-claude`.
- Log every run (command, purpose, turns) in `docs/research/spikes.md`. Phase 0 ceiling: about 40 short turns; ask before exceeding it.
- Record each payload type once, through `crates/scrub-fixtures`, into `fixtures/claude/<version>/` (raw captures stay in git-ignored `fixtures/raw/`).

### 10.2 Phase 0 — Bootstrap and spikes
Order: B0 → B1 → B2 → U1 → S1 → S2 → S3 → S4 → S9 → U2 (the hands-on items of S1, S2 and S9) → threat-model ADR → Exit → U3. Time-box: at most 3 materially different approaches per spike (S4: one). When the box runs out, record findings, mark the spike "inconclusive", apply its fallback and flag it in the report. Spike code lives in `spikes/`.

- **B0:** `git init`; `.gitignore` (§12.5), `.gitattributes` (`* text=auto eol=lf`, binaries `-text`), `.editorconfig`; `LICENSE-MIT` + `LICENSE-APACHE` ("Copyright (c) 2026 The Monolith Authors"); README stub with the non-affiliation notice; move this file to `docs/brief.md`; `CLAUDE.md`; `docs/STATUS.md`; `scripts/clean-env.ps1`; `scripts/login-profile.ps1` (clean env per Appendix B, `CLAUDE_CONFIG_DIR=%LOCALAPPDATA%\Monolith-dev\profiles\<id>\claude`, then runs `claude` so the user can `/login`); gitleaks pre-commit hook (warns and skips while gitleaks is not installed); first commit.
- **B1:** environment check: rustup/rustc ≥ 1.91 with default host `x86_64-pc-windows-msvc`, cargo, MSVC Build Tools, Node LTS, pnpm, git, gitleaks, cargo-deny, WebView2 runtime, PowerShell execution policy, every `claude` install (`where.exe claude`, the npm prefix's `node_modules\@anthropic-ai\claude-code\bin\claude.exe`, `%USERPROFILE%\.local\bin\claude.exe`) with its version. On 2026-11-21 this machine had npm 2.1.195 first on PATH and a native 2.1.177, both below the gate. Report in Russian.
- **B2:** verify the [verify] items and Appendix A against current docs, the CHANGELOG and `claude --help` of an at-gate CLI (that part may wait for U1). Write `docs/research/verification-<date>.md` listing deltas. Bounded to tagged items and the flags §A uses.
- **S1 ConPTY.**
  - Setup: `spikes/pty-probe` (portable-pty + the `vt100` crate, prints screen snapshots as text) and a minimal Tauri + xterm.js window, both running the real `claude.exe` by absolute path under a dev profile with the clean env.
  - Pass: clean render and repaint after resize (snapshot); `cmd /c type` of a 100 MB file (not claude) keeps the window responsive (rAF gap p95 < 50 ms; memory bounded by the scrollback cap); the OSC 7501 support query, reply and reports pass through ConPTY (or are documented absent); title and BEL pass; the bundled `OpenConsole.exe` (not `conhost.exe`) appears under the app in Process Explorer, compared with inbox ConPTY; killing the app leaves no orphan (Job Object). At U2 the user confirms: typing, Ctrl+J newline, Enter submit, Esc interrupt, paste, typed text not collapsed into `[Pasted text #N]`, Shift+Enter (map to Ctrl+J if it submits), Backspace (`CLAUDE_CODE_BS_AS_CTRL_BACKSPACE=0` if `^H` misbehaves [verify]), Unicode/IME, leading `/` `!` `#` `@`, Tab completion, a >800-character multi-line prompt, synchronized output (DEC 2026), image/PDF attachment by `@path`.
  - Note: npm and native installs ship the same native `claude.exe`; there is no Node build to fall back to. For any hang, record the version, ConPTY flags and console host.
  - Fallback: the other ConPTY variant, then `CLAUDE_CODE_NO_FLICKER=1` [verify]. If it still fails, stop and ask: making structured mode the default would change R3.
- **S2 Bridge.**
  - Pass: a generated plugin via `--plugin-dir` plus `--settings` delivers over HTTP (bearer header, Host/Origin checks) with the right `session_id`: `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `MessageDisplay`, `Stop`, `StopFailure` (if triggerable), `Notification` (`permission_prompt`), `SubagentStart`/`SubagentStop`, `SessionEnd`; `SessionStart` arrives through the exec-form relay. One allow and one deny decided through the hook response (in `-p` by the harness; in the TUI by the user's click at U2), recording what the TUI shows while the hook is pending; "Answer in terminal" (empty 2xx) hands back to the TUI. The statusline JSON arrives through the relay. The input gate blocks a digit or Enter while a permission or trust dialog is open (U2 or `fake-claude`). Mod: which events fire, whether `turn.step` streams, whether `$.session.usage()` works, overhead. The CLI sends no `Origin` header. With `OTEL_METRICS_INCLUDE_ENTRYPOINT=true` and a minimal OTLP receiver in the spike, `app.entrypoint` = `cli` and `terminal.type` names no other product. Fixtures saved (scrubbed).
  - Fallback: HTTP hooks fail → exec-form hooks through the relay; hook approvals unreliable → cards become "answer in terminal" + Inbox; mod cannot stream → `MessageDisplay` + transcript tail.
- **S3 Profiles.**
  - Pass: for each dev profile `claude auth status` shows `authMethod` claude.ai and that profile's `configDirectory`; both profiles run at once; each profile's `claude agents --json` lists only its own sessions; each `.jsonl` lands under its own profile; the leak check finds 0 hits; a long cwd stays under MAX_PATH; folder-trust behavior for `<repo>\.monolith\worktrees\` recorded; managed-policy keys reaching each profile recorded (work profile only if the user agrees).
  - Leak check (by attribution, not by silence; your own session writes to `%USERPROFILE%\.claude` constantly): (a) no folder under `%USERPROFILE%\.claude\projects\` has a name containing `MONOLITH-CANARY`; (b) `%USERPROFILE%\.claude\history.jsonl` does not contain the canary (count-only search, print nothing). Never open `%USERPROFILE%\.claude.json`.
  - Fallback: name the leaking file, mitigate or warn, and draft an upstream issue for the user. Never touch credential files.
- **S4 Cross-account fork** (one attempt, synthetic conversation only): record whether `--resume <abs .jsonl> --fork-session` works across profiles, plus title, memory paths and first-turn usage; test restoring a chat from an archive copy-back. Fallback: §5.5.
- **S9 Background hosting:** start a session as `claude --bg --name <title>` with Monolith's flags and show it with `claude attach <id>` in a PTY. Check hooks, OSC 7501 while attached, approvals from Monolith, closing and reopening Monolith, supervisor behavior on Windows, Job Object interplay. Confirm that background sessions count as ordinary interactive use [verify]. Pass → supervisor hosting becomes the default (§6.6); otherwise PTY-child hosting with the quit dialog.
- **Exit:** a go/no-go table, an updated plan, ADRs (transport, profiles, bridge, threat model). Then U3.

### 10.3 Phase 1 — Skeleton
1. Root `Cargo.toml`: `[workspace]` with `resolver = "3"`, `members = ["crates/*", "apps/desktop/src-tauri"]`, `exclude = ["spikes"]`; `[workspace.package]` with `edition = "2024"`, `rust-version = "1.91"`, `license = "MIT OR Apache-2.0"`; every version in `[workspace.dependencies]`. `rust-toolchain.toml`: `channel = "stable"`.
2. From `apps/`: `pnpm create tauri-app desktop --template svelte-ts --manager pnpm --identifier dev.monolith.desktop --yes` (this produces SvelteKit in SPA mode; keep it). Rename the crate to `monolith-desktop` (lib `monolith_desktop_lib`), set productName "Monolith", switch its `Cargo.toml` to workspace fields and deps, delete any `Cargo.lock` or `target/` under `src-tauri`. Add a private root `package.json` (dev, check, test scripts) and `pnpm-workspace.yaml` (`packages: ['apps/*']`).
3. Core types, `Paths`, store + migrations, event bus, tracing with redaction, settings, typed IPC, i18n, CSP and capability baseline, `fake-claude` skeleton, `scripts/check.ps1`, a CI workflow that only calls `check.ps1` (untested until the user adds a remote), a concise `CLAUDE.md` refresh.
- Accept: the app starts with an empty sidebar; `check.ps1` passes; CSP active; i18n in place.

### 10.4 Phase 2 — Claude sessions MVP (PTY), branch `phase-2-sessions`
Vendor detection + version gate; profiles (default-profile adoption, add/login/status/expiry, identity pinning, lifecycle); env builder (Appendix B); new and resumed sessions; terminal view; input gate; bridge (hooks, relay, mod) → per-session status (OSC 7501 + hooks), interaction cards (permissions first), Inbox, notifications; live running-subagent count in the sidebar; archive + retention; per-profile concurrency cap and conversation lock; Job Objects; session lifetime (tray, quit dialog, background sessions per S9); managed-policy degrade; integrations-off switch.
- Accept, automated (`fake-claude`): start/resume/fork/approve/deny/interrupt flows; env-builder test with a poisoned parent env; runtime dir removed on exit; runtime files contain no tokens; the bridge rejects a missing token, a wrong Host and any Origin; the input gate blocks writes while a dialog is open.
- Accept, manual (real CLI on haiku, U4, typed by the user): two profiles signed in (the same account twice is acceptable); two parallel sessions per profile; one Write approved from a card; a subagent run shows its count live; after restarting Monolith all four chats are listed and resumable; after killing `monolith.exe` no PTY-session `claude.exe` or `OpenConsole.exe` remains and the chats resume; the leak check finds 0 hits; each profile shows `authMethod` claude.ai; an existing CLI chat continues under the default profile.

### 10.5 Phase 3 — Rich panes
- **3a — mirror, interactions, Plan, Tasks.** Accept (U4): a manual checklist (prompt → tool calls → AskUserQuestion → plan approval → edit approval → subagents → background shell → workflow). Every step appears in the mirror within 1 s of the terminal; every card can be answered from Monolith; Tasks counts match `/tasks` and `/workflows` in the TUI; hostile-content fixtures render safely.
- **3b — S6 OTLP first, then Usage/Context, Changes with line comments, Files, worktrees, shadow-repo per-turn diffs.** S6 pass: token and cost metrics and `api_request` events arrive per token-attributed session; fallback: statusline and mod usage only. Accept: every turn has a diff; a worktree session never touches the main checkout; line comments become one prompt the user sends; the OTLP receiver shows `app.entrypoint` = `cli`, and no other product in `terminal.type`, for PTY sessions.
- **3c — search and import, Move to account, Continue elsewhere, split view, command palette, profile import.** Accept (U4 for the move test): search across accounts returns in under 200 ms over 1 000 chats; a moved chat continues under the target account after the warnings; read-only import covers chats in config directories that are not Monolith profiles (the default `~/.claude` if the user did not adopt it, or other `CLAUDE_CONFIG_DIR`s the user points to).

### 10.6 Phase 4 — Browser and structured mode
S8 (child webview + CDP + an MCP tool call) and S5 (stream-json with approvals, `task_*` events, interrupt) first. Then the browser pane (§9.6), app MCP tools, dev servers from `.claude/launch.json`, structured mode (opt-in, labeled, personal flag for subscription profiles).
- Accept (U4): Claude starts a dev server from `launch.json`, opens it in the pane, takes a screenshot and clicks through the MCP tools; an external origin requires the approval card; structured mode passes the 3a checklist and is labeled.

### 10.7 Phase 5 — Performance, packaging, polish
Performance pass against §11; Tauri NSIS installer (unsigned is fine for personal use); uninstall/offboarding flow (per profile: `claude auth logout` plus data removal; document what remains).
- Accept: `scripts/perf.ps1` (fake-claude only) prints every §11 budget with its measured value and pass/fail, measured on the user's machine and reported in `docs/perf/`; the installer upgrades without losing profiles or history; after a kill and relaunch all sessions are restored.

### 10.8 Phase 6 — More vendors
Before each adapter, a per-vendor policy ADR encoded in `Provider.policy` (Appendix C). Codex adapter (`codex app-server`), then the ACP adapter.
- Accept (the R7 test): Codex sessions appear in the same sidebar, Tasks pane and cards; a `fake-codex` replay passes the same session-level test suite; `crates/monolith-core` changes only by new enum variants or capability values.

### 10.9 Later
IDE bridge (S7, §A.14); file editing with autosave; PR/CI status via the user's `gh`; Tauri 3/CEF for a cross-platform browser pane; macOS and Linux.

---

## 11. Performance budgets
Initial targets; calibrate in Phase 0 and enforce with `scripts/perf.ps1` (fake-claude).
- Cold start to an interactive sidebar < 1.5 s.
- Idle CPU ≈ 0 % with 10 idle sessions; event-driven watchers; no polling loops faster than 1 s; `claude agents --json` only on demand.
- 10 sessions streaming at once (`fake-claude --sessions 10 --flood`): UI frame time p95 < 16 ms.
- 100 MB of output in a terminal: UI stays responsive; memory bounded by the scrollback cap.
- A 10 000-item timeline scrolls at 60 fps.
- Monolith footprint = the Rust process plus every WebView2 process it owns, measured with 10 sessions and the browser pane closed; set the number from a measured empty Tauri + WebView2 baseline on this machine, then enforce it. Vendor CLI processes are reported separately (Settings → Performance).
- "Stop idle session" (a user action) exits a session's CLI process gracefully and keeps the chat (opening resumes it). An optional auto-stop after N idle minutes (off by default) writes nothing to the PTY: it closes the pseudoconsole so the CLI exits on its own. It never applies while `background_tasks` or `session_crons` are non-empty, while a card is pending, or while the statusline reports `prompt_cache.warm`.
- Lazy-start panes; suspend the hidden browser webview; dispose WebGL on hidden terminals.

## 12. Engineering standards and dev loop

### 12.1 Toolchain and lints
`rust-toolchain.toml` uses `channel = "stable"`; the minimum is 1.91 (notify 9 and notify-debouncer-full 0.8 need it; Tauri 2.12 needs 1.90), enforced by `workspace.package.rust-version = "1.91"` and kept equal to the highest dependency MSRV. Edition 2024. `cargo fmt`; `cargo clippy --workspace --all-targets -- -D warnings`; `thiserror` in libraries, `anyhow` at the app edge; no `unwrap()`/`expect()` outside tests except documented invariants. TypeScript strict; ESLint + Prettier; `svelte-check`; Vitest.

### 12.2 Tests
- Unit tests for mappers with scrubbed fixtures per CLI version; store tests; hostile-content fixtures (§9.2).
- `crates/fake-claude` (dev-only, `publish = false`): accepts the flags Monolith passes (`--plugin-dir`, `--settings`, `--session-id`, `--resume`, `--fork-session`, `-n`, `--permission-mode`, `--model`, `--effort`) and answers `--version`, `auth status` and `agents --json` with recorded output; POSTs recorded hook payloads to the generated hook URLs (rewriting session ids and paths); writes recorded ANSI output to the PTY; emits recorded stream-json; offers `--flood <MB/s>` and `--sessions <n>`. Every adapter test and every §11 budget uses it.
- Never call real models in automated tests. Keep a manual E2E checklist for real-CLI runs (§10.1).

### 12.3 Tolerant parsing
Wherever vendor data enters: unknown fields kept as `serde_json::Value`, `#[serde(other)]` on enums, version-tagged mappers, never panic on bad input.

### 12.4 Dependencies and licenses
- Pin Tauri packages and the tauri-specta trio exactly (§7).
- `cargo-deny` licenses: `allow = ["MIT", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Zlib", "MPL-2.0", "Unicode-3.0", "CC0-1.0", "BSL-1.0", "0BSD"]`; anything not listed is rejected (cargo-deny has no deny list), which keeps GPL/AGPL/LGPL out; add others only as reviewed `exceptions` (e.g. `CDLA-Permissive-2.0`). `cargo deny check` also covers advisories. CI runs `pnpm licenses list --prod` against the same policy. Never copy code from GPL projects (e.g. Zed's app crates).
- Any binary release ships a generated THIRD_PARTY_NOTICES file (cargo-about plus the pnpm report), including the bundled ConPTY files.

### 12.5 Publishable from the first commit
- Record fixtures only in a throwaway project with dummy prompts, then run them through `crates/scrub-fixtures` (emails, names, account/org/user UUIDs, session ids, absolute user paths, hostnames, token-like strings such as `sk-ant-…`, JWTs, long hex). Raw captures go to git-ignored `fixtures/raw/`.
- `.gitignore` also covers `*.sqlite*`, `*.log`, `.env*`, `.claude/settings.local.json`, `spikes/**/out/` and any `*.jsonl` outside `fixtures/`.
- A gitleaks (or equivalent) pre-commit hook and CI job (the hook warns and skips while gitleaks is not installed), plus a check over tracked files in `fixtures/` and `docs/` that fails on any email address, or on a `C:\Users\` / `/Users/` path whose user segment is not the placeholder `<user>`. Research notes use placeholders for user names and paths.
- Before any public release: GitHub Actions pinned by commit SHA with least-privilege `permissions:`; Dependabot or Renovate; pnpm `onlyBuiltDependencies`; committed lockfiles; signed release artifacts.

### 12.6 Git
Committing is part of this brief: commit without asking. No remote exists: never push or add remotes. Phases 0–1 on `main`; from Phase 2, one branch per phase (e.g. `phase-2-sessions`), merged with `--no-ff` once `scripts/check.ps1` passes. Parallel implementers (§0.2) work on short-lived task branches in their own worktrees, cut from the current phase branch (or `main` in Phases 0–1) and merged back by the lead. Never rewrite history. Conventional Commits, one logical change each. Never commit unsanitized fixtures or logs.

### 12.7 Dev loop (copy into CLAUDE.md)
- Call scripts as `powershell -NoProfile -ExecutionPolicy Bypass -File <script>`.
- Run: `pnpm dev` (= `pnpm -C apps/desktop tauri dev`), started in the background through `scripts/clean-env.ps1`.
- Gate: `scripts/check.ps1` runs `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, `cargo deny check`, `pnpm -C apps/desktop lint`, `pnpm -C apps/desktop check`, `pnpm -C apps/desktop test`, `pnpm licenses list --prod` checked against the §12.4 policy, the secrets and path scan (§12.5), and `claude plugin validate` on the generated bridge plugin when an at-gate CLI is available (§A.4). CI calls the same script.
- Logs: tracing to stdout in debug builds and to `<MONOLITH_HOME>\logs\`; filter with `RUST_LOG`.
- Seeing the UI (debug builds only): with `MONOLITH_DEV_CDP=1`, the app starts its main webview with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` (127.0.0.1); `scripts/ui-snapshot.mjs` (devDependency `playwright-core`, `chromium.connectOverCDP('http://127.0.0.1:9222')`) saves a screenshot and the DOM text to `target/ui/`, which you read to verify UI work. Never in release builds; never for the browser pane.
- Before rebuilding, stop running instances (`Get-Process monolith* -ErrorAction SilentlyContinue | Stop-Process`): Windows locks the running exe.

## 13. Policy watch and release blockers
Re-check before any release and whenever Claude Code updates:
- https://code.claude.com/docs/en/legal-and-compliance
- https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan
- https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account
- https://www.anthropic.com/legal/aup, https://www.anthropic.com/legal/consumer-terms, https://www.anthropic.com/legal/commercial-terms, https://www.anthropic.com/legal/trademark-guidelines
- https://code.claude.com/docs/en/agent-sdk/overview (login and branding rules)
- https://code.claude.com/docs/en/headless, /authentication, /hooks, /statusline, /monitoring-usage, /permissions, /managed-settings, /plugins/mods/admin, /agent-view, /desktop, /terminal-config, /env-vars
- The Claude Code CHANGELOG

Release blocker, before publishing source or binaries: (1) re-read the legal page, including "Can customers offer Claude Code in their products?" (running Claude Code in a product requires the Commercial Terms), plus support articles 13189465 and 15036540; (2) if any doubt remains, ask Anthropic through the legal page's contact link and record the answer in an ADR; (3) users install and sign in to the CLI themselves; Monolith never bundles, downloads-and-runs or patches it; (4) README and About state: "Monolith is an independent project, not affiliated with or endorsed by Anthropic or OpenAI. It runs the Claude Code / Codex CLI that you install and sign in to yourself."

## 14. Out of scope for v1
Cloud, SSH and WSL environments; computer use; iOS simulator; Dispatch; a scheduled-tasks UI (use `/loop` and routines); connector and plugin manager UIs; cross-session actions and suggested tasks; CI auto-fix or anything else that sends prompts without a human action; mobile; team features; own model API calls; an own relay for remote access (Claude Code's Remote Control exists); a plugin marketplace; API-key/Console/cloud-provider profiles.

## 15. Open questions (answer via spikes)
- Does `MessageDisplay` cover every assistant message the TUI shows (subagents, after compaction, resumed sessions)? Do `turn.step`, `session.append` and `session.measure` deliver what the docs describe at acceptable overhead, and can `$.session.usage()` replace the statusline relay?
- TUI behavior while a `PermissionRequest` hook is pending.
- Cross-account fork behavior (S4).
- ConPTY stability with the native `claude.exe`; OSC 7501 detection through ConPTY.
- Folder-trust behavior for in-repo worktrees.
- Background hosting (S9) and its billing classification.
- Which managed-policy keys reach the work profile.

## 16. First steps
1. Read this brief fully.
2. Reply to the user in Russian: a short summary of your understanding; a few lines on what terminal mode means (the real Claude Code runs in the terminal pane; the chat view mirrors it and can answer approvals, questions and plan approvals; slash-command dialogs, `/rewind` and side chats stay in the terminal; structured mode gives a fuller chat but counts as programmatic usage); the UI-language question (§0.1); the Phase 0 plan and how you will use multi-agent orchestration.
3. Do B0–B2 (B2's `claude --help` part may wait for the CLI update), send U1, end your turn.

---

## Appendix A — Claude Code integration reference [verify all]

### A.1 Per-process injection
Never edit the user's settings files for a launch (the user's own click in Settings edits one entry of one: ADR 0032). Everything is generated into `<MONOLITH_HOME>\runtime\<session-id>\` and passed per launch (resume does not restore these flags, §A.9).
- `--plugin-dir <runtime>\plugin` containing:
  - `.claude-plugin/plugin.json` (required);
  - `hooks/hooks.json` with `"hooks"` (settings-style hooks: HTTP hooks per §9.3 for the events listed in §A.2, except `SessionStart` and `Setup`; `SessionStart` as an exec-form command hook `{"type": "command", "command": "<abs path>/monolith-relay.exe", "args": ["hook", "SessionStart"]}`, because `SessionStart` accepts only `command` and `mcp_tool` hooks and its `mcp_tool` hooks are skipped at launch; `Setup` accepts only `command`) and `"modules": ["./register.js"]` for the mod;
  - `register.js` (the fixed mod template, §A.4);
  - optionally `.mcp.json` starting `monolith-relay mcp` (Phase 4).
- `--settings <runtime>\settings.json` containing: `statusLine` (§A.5); `cleanupPeriodDays: 3650` (unless managed); `"disableAllHooks": false` (so a repository's project settings cannot switch the bridge off; managed values still win; left out when the account's own settings turn every hook off, ADR 0016 note); `"preferredNotifChannel": "terminal_bell"`; the §9.4 deny rules; and for subscription profiles an `env` block blanking provider variables (Appendix B).
- `SessionEnd` hooks share a 1.5 s budget that plugin-hook timeouts cannot raise: acknowledge at once and archive after the process exits.

### A.2 Hooks
- Universal input fields: `session_id`, `transcript_path` (written asynchronously, may lag), `cwd`, `hook_event_name`; others (`prompt_id`, `permission_mode`, `effort`, `agent_id`, `agent_type`, ...) are conditional.
- Events used: `SessionStart` (`source`: startup | resume | clear | compact | fork), `SessionEnd` (`reason`), `UserPromptSubmit` (`prompt`), `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `PermissionRequest`, `PermissionDenied`, `MessageDisplay` (§A.3), `Notification`, `Stop`, `StopFailure`, `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `PreCompact`, `PostCompact`, `CwdChanged` [verify], Elicitation events.
- Semantics that matter:
  - `Stop` (`last_assistant_message`, `background_tasks`, `session_crons`) does not fire on a user interrupt; an API error fires `StopFailure` (`error`: `rate_limit`, `authentication_failed`, `billing_error`, `oauth_org_not_allowed`, `server_error`, ...). No settings hook fires on Esc: derive turn end from `Stop`, `StopFailure`, the mod's `session.stop` / `turn.complete` (`isAborted`), OSC 7501, or `claude agents --json` status.
  - `SubagentStart` (`agent_id`, `agent_type`) also fires when a subagent is resumed and for each message an in-process teammate handles. `SubagentStop` (adds `agent_transcript_path`, `last_assistant_message`) also fires for internal agents such as prompt suggestions and `/btw`. Do not count live subagents from Start/Stop pairs; use `background_tasks` (types `shell`, `subagent`, `monitor`, `workflow`, `teammate`, `cloud session`, `MCP task`, with `name` for workflows), the mod's `agent.spawn` (skip `e.resume`) and OSC 7501.
  - `TaskCreated` / `TaskCompleted` are items of Claude's task list (TaskCreate/TaskUpdate, agent teams), not background tasks; absent when the Task tools are off.
  - `Notification` types: `permission_prompt`, `idle_prompt`, `auth_success`, `auth_storage_failure`, `elicitation_dialog`, `elicitation_url_dialog`, `agent_completed`, `agent_needs_input`, `quota_auto_resume_fired` / `_stale` / `_disabled`, `plugin_notification`.
- **`PermissionRequest`.** Input: `tool_name`, `tool_input`, optional `permission_suggestions`, `mcp_server` for MCP tools; no `tool_use_id`. Reply 2xx with `{"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow", "updatedInput": {…}, "updatedPermissions": […]}}}` or `{"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "deny", "message": "…", "interrupt": false}}}`. `hookEventName` is required. `updatedInput` (replaces the whole input, re-validated) and `updatedPermissions` are allow-only; `message` and `interrupt` are deny-only. Exit code 2 is ignored for this event. An empty 2xx body gives no decision (the terminal answers). Default timeout 600 s (per-handler `timeout`); on timeout the output is discarded and normal handling resumes. Non-2xx responses and connection errors do not block, so never set `onFailure: "block"` here.
  - `updatedInput` only carries the user's own answers for AskUserQuestion (echo the original `questions` and add `answers`) or ExitPlanMode; it never changes tool arguments. `updatedPermissions` echoes exactly the chosen `permission_suggestions` entry (§8.4); `setMode` only when the user picked that suggestion (e.g. ExitPlanMode "Approve and accept edits" with destination `session`); never `bypassPermissions` unless the user enabled it for that session and policy allows it.
  - MCP elicitation answers: `action` accept | decline | cancel plus `content`.
- On Windows, plain command hooks depend on Git Bash/PowerShell; use HTTP hooks or exec-form commands.

### A.3 MessageDisplay (v2.1.152+)
Runs while an assistant message streams to the screen: one call per batch of newly completed lines, with `turn_id`, `message_id`, `index`, `final`, `delta`. Claude Code holds each batch until the hook returns, so the handler is an HTTP hook with a 1 s timeout that enqueues and returns 2xx at once with no `displayContent` (§3.9).

### A.4 The bridge mod (v2.1.287+)
- An ES module named in `hooks/hooks.json` `"modules"`. A fixed template embedded in the Monolith binary; per-session values come from `MONOLITH_*` env vars, never from code built out of strings.
- Hooks only observation events, each returning `next(e)` / `yield* next(e)` unmodified (asserted by unit tests with the mods test harness): `prompt.submit`, `turn.start`, `turn.step` (streamed response pieces, per-request `usage`, `e.agentId` for subagents), `turn.complete` (`answer`, `isAborted`, `usage`), `session.append`, `tool.call`, `agent.spawn`, `session.end`, `session.stop` (v2.1.326+), `session.measure`. In B2, reconcile these names with the current mod reference (the CHANGELOG mentions `tool.run` in 2.1.326 next to `tool.call`).
- Allowed API calls only: `$.http.fetch` to 127.0.0.1, `$.env.get` for `MONOLITH_*`, `$.clock.every`, read-only `$.session.usage()` and `$.session.messages()`.
- Never hooks `tool.check`, `ui.*`, `prompt.compose` / `prompt.section` / `prompt.context` / `prompt.attachment`, `skill.prompt`, `attribution.text`, `telemetry.log`, `session.compact`, `settings.read`, `plugin.register` or any `classic.*` event. Never calls `$.prompt.submit`, `$.model.complete`, `$.session.send`, `$.tool.call`, `$.mcp.call`, `$.process.*`, `$.fs.*`, `$.env.set` or `$.settings.read`.
- A check script runs `claude plugin validate` on the generated plugin and fails on any `hooks:`, `calls:` or `env reads:` entry outside these lists.
- Transport: buffer in module state and flush on a short `$.clock.every` timer with `$.http.fetch` POSTs (no sockets; each call ≤30 s and ≤4 MiB, ≤5 redirects, refused where org policy disallows WebFetch). Never await the bridge inside a hook (10 s per-hook limit).
- Absent under `--bare`, `--safe-mode`, `disableAllHooks`, `allowManagedModsOnly`, before workspace trust is accepted, and after three worker crashes. Where the built-in guard `cc-plugin-sec-default` loads (machines with managed settings, every Team/Enterprise `/login` session), a `--plugin-dir` mod's `classic.*` hooks never run. Everything the mod provides must also work, possibly coarser, without it.

### A.5 Statusline (interactive TUI only)
- JSON: `model`, `cost.total_cost_usd` (client-side estimate; resets on `/clear`), durations, lines added/removed, `context_window` (sizes, `used_percentage`), `rate_limits.five_hour` / `seven_day` (`used_percentage`, `resets_at` in Unix seconds), `session_id`, `transcript_path`, `version`, `vim.mode`, `prompt_cache`.
- `rate_limits` is account-level plan usage; it appears only for Pro/Max/Ultra (or with a gateway spend limit), only after a session's first API response; each window can be absent and is dropped once `resets_at` passes. The "subagent requests aren't counted" note applies to `prompt_cache`, not to rate limits.
- Updates follow assistant messages with a 300 ms debounce and go quiet while idle (`refreshInterval` exists).
- On Windows the command runs through Git Bash (or PowerShell if Git Bash is absent) with no exec form: use `<MONOLITH_HOME>\bin\monolith-relay.exe` written with forward slashes and unquoted, e.g. `C:/Users/<user>/AppData/Local/Monolith/bin/monolith-relay.exe statusline`; if the resolved path contains spaces, use its 8.3 short path [verify]. Test both shells in S2.

### A.6 OpenTelemetry
- Only for profiles whose effective managed settings define neither `CLAUDE_CODE_ENABLE_TELEMETRY` nor any `OTEL_*` (managed values replace Monolith's endpoint while Monolith's exporter selectors would still apply).
- Per process: `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_METRICS_EXPORTER=otlp`, `OTEL_LOGS_EXPORTER=otlp`, `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf` (explicit), `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:<port>` (a base URL: exporters POST to `<base>/v1/metrics` and `<base>/v1/logs`), `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>`, `OTEL_METRIC_EXPORT_INTERVAL=10000`, `OTEL_LOGS_EXPORT_INTERVAL=2000`, `OTEL_METRICS_INCLUDE_ENTRYPOINT=true` (lets the receiver verify `app.entrypoint` = `cli`), `OTEL_LOG_MANAGED_SETTINGS=1` (`managed_settings_resolved` events for §A.10; store key names only, never values).
- No `OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_ASSISTANT_RESPONSES`, `OTEL_LOG_TOOL_DETAILS`, `OTEL_LOG_TOOL_CONTENT` or `OTEL_LOG_RAW_API_BODIES` reaches the child.
- Decode `ExportMetricsServiceRequest` / `ExportLogsServiceRequest`, reply 200 with an empty export response. Attribute by the bearer token, not by `session.id` (which `/clear` replaces).
- Useful: `claude_code.api_request` (cost, tokens, duration), `tool_result`, `tool_decision`, `api_error`, `user_prompt`, `subagent_completed`; attributes `agent_id`, `parent_agent_id` (v2.1.310+), `workflow.run_id`, `workflow.name`, `query_source`.
- The receiver never stores `user.email`, `user.account_uuid`, `user.account_id`, `user.id` or `organization.id`; it uses `organization.id` transiently for the §5.3 identity check only.

### A.7 Terminal status: OSC 7501
Claude Code v2.1.295+ reports working / waiting on you / done (and, since 2.1.326, background commands, monitors and MCP tasks, plus the trust prompt as waiting) through the OSC 7501 Program Status Protocol to terminals that support it. Find the spec (third-party write-up: rev 0.4, Blocked with kind permission | question | auth [verify]) and implement the host side in Monolith's terminal layer: answer the capability probe and parse reports in Rust before bytes reach xterm.js. It does not cover background sessions and is turned off by `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1`. Fallbacks: the terminal title (OSC 0/2) and BEL. Treat OSC 7501 parsing as a vendor-neutral PTY capability.

### A.8 `claude agents --json [--all]`
The documented way to read session state from outside Claude Code. One array per profile (each `CLAUDE_CONFIG_DIR` has its own supervisor). It lists every live session (`kind`: interactive | background) plus background sessions still working or blocked; `--all` adds finished ones. Fields: `cwd`, `kind`, `startedAt` (Unix ms), `sessionId`, `name`; while the process is alive also `pid` and `status` (busy | waiting | idle), plus `waitingFor` (permission prompt | input needed | sandbox request | worker request | dialog open) when waiting; background sessions also have `id` and `state` (working | blocked | done | failed | stopped). Each call starts the full CLI and may start the profile's supervisor: call it only on demand (Tasks pane open, after a hook or mod event, at most every 5 s while a session is busy), never on an idle timer.

### A.9 Session identity and resume
- `--session-id <uuid>` pre-assigns the id of the first conversation only; `--resume <id | name | absolute .jsonl path>`; `--fork-session`; `-n/--name`.
- Inside the TUI the user can switch conversations within one process: `/clear` (new id and transcript), `/branch` (copies the transcript and switches to the copy), `/resume`, `/cd` (moves the session to another project directory's storage). Each switch fires `SessionEnd` (reason `clear`/`resume`) and `SessionStart` (source `clear`/`resume`) with the new `session_id` and `transcript_path`; statusline `cost` resets; OTEL `session.id` changes. Keep the ordered `vendor_sessions` list, key bridge traffic by the per-process token, follow the latest `session_id`, resume the latest.
- Pass `--plugin-dir`, `--settings`, `--mcp-config`, `--add-dir`, `--fallback-model` and tool allow/deny lists on every launch (not restored on resume).
- Permission mode: an interactive `--resume <id>` restores the session's mode (never `bypassPermissions`), so pass `--permission-mode` on PTY resumes only when the user chose one in Monolith; `-p` resumes start in the default `-p` mode, so always pass it there.
- While a session runs in the CLI background, `claude --resume <id>` with `--settings` or `--plugin-dir` exits with status 1: detect via `claude agents --json` and offer `claude attach <id>` or `--fork-session`.

### A.10 Managed policy: detection and degrade matrix
- Sources, all read-only: the machine's managed-settings file and `managed-settings.d/` [verify locations], the "Organization policy" line of `claude doctor` (v2.1.261+), CLI startup exits that name a key, absence of `SessionStart` within 10 s of spawn while OSC 7501 does not report waiting (otherwise the user is probably on a trust, login or onboarding screen: show the terminal), and OTEL `managed_settings_resolved` events (`OTEL_LOG_MANAGED_SETTINGS=1`) where OTEL is allowed. Server-managed settings are fetched per session after a Team/Enterprise sign-in and polled hourly, so evaluate per profile.
- Degrade by key:
  - `disableSideloadFlags`: the CLI exits when `--plugin-dir`, `--plugin-url`, `--mcp-config` or `--agents` is passed; relaunch without them; hooks and statusLine come through `--settings` only; no browser MCP tools.
  - `allowManagedModsOnly` (guard option), or any Team/Enterprise login: never rely on the mod for anything hooks provide.
  - `allowedHttpHookUrls` without loopback, or `httpHookAllowedEnvVars` excluding the token: exec-form hooks through the relay.
  - `allowManagedHooksOnly`, managed `disableAllHooks`, `strictPluginOnlyCustomization`: terminal-only mode (OSC 7501, `claude agents --json`, OTEL if allowed, transcript tail for history; approvals in the TUI).
  - managed `env` (OTEL, provider, endpoint): set no OTEL for that profile.
  - `permissions.disableBypassPermissionsMode`, `disableAutoMode`: hide those options.
  - `disableBrowserExternalNavigation`: also applies to Monolith's browser pane.
  - `forceLoginMethod`, `forceLoginOrgUUID`, `allowedProviders`, `cleanupPeriodDays`: respect and show.
- The UI shows a profile badge "Limited by organization policy: <keys>" and which features are off. Never bypass.

### A.11 Transcripts and internal files (INTERNAL format, changes between versions)
- `<config>/projects/<sanitized-cwd>/<session-id>.jsonl` (cwd with non-alphanumerics → `-`, truncated at 200 characters plus a hash); subagents in `<session-id>/subagents/agent-<id>.jsonl` + `.meta.json`; large outputs in `<session-id>/tool-results/`; `file-history/<session-id>/`.
- Observed on the research machine (internal, may change): `<session-id>/workflows/wf_<id>.json` (run summary: `runId`, `status`, `phases`, `workflowProgress`, `agentCount`, `totalTokens`, `totalToolCalls`); `<session-id>/subagents/workflows/wf_<id>/journal.jsonl` (started/result records) + `agent-<id>.jsonl`; workflow scripts in `<session-id>/workflows/scripts/*.js`; background task outputs under the temp dir (`%TEMP%\claude\<hash>\<session-id>\tasks\<task-id>.output`; with a per-profile `CLAUDE_CODE_TMPDIR` this moves).
- Use these only for history, search and fallbacks, with tolerant, version-tagged parsers.

### A.12 Version gates and detection
- Hard gate: **≥ 2.1.327** (latest 2.1.330 on 2026-11-21): account-isolation and wrong-billing fixes in 2.1.323–2.1.327 (sessions moving to another sign-in, background sessions billing a shell API key, `/statusline` writing to `~/.claude/settings.json` under a custom `CLAUDE_CONFIG_DIR`), the OTLP http/protobuf default (2.1.323), mod events `session.stop` and `tool.run` (2.1.326).
- Feature gates: `MessageDisplay` 2.1.152; `auth status` `configDirectory` 2.1.268; mods 2.1.287; OSC 7501 2.1.295 (fixes 2.1.326); OTEL `agent_id`/`parent_agent_id` 2.1.310; `loginExpiresAt` 2.1.318.
- Detection: list every install (`where.exe claude`, the npm prefix's `node_modules\@anthropic-ai\claude-code\bin\claude.exe`, `%USERPROFILE%\.local\bin\claude.exe`) and launch an absolute path to a real `claude.exe`. The native CLI auto-updates: re-check `claude --version` on each spawn (cached by path and mtime) and re-apply gates; running sessions keep the binary they started with; never set `DISABLE_AUTOUPDATER`; show "CLI updated — re-verify" when the version changes. Tag mappers and fixtures with the version.

### A.13 Structured mode (Phase 4)
`claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages --forward-subagent-text` (forwarding needs v2.1.211; depth ≥2 needs v2.1.219). Events: `system/init` (version, tools, capabilities), assistant/user messages with `parent_tool_use_id`, `task_started` / `task_progress` / `task_updated` / `task_notification` / `background_tasks_changed`, `rate_limit_event`, `system/api_retry`, `result` (with `credential_expires_at`). Also `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` (`session_state_changed`: idle | running | requires_action) and `--include-hook-events`. Approvals via a `PermissionRequest` hook or `--permission-prompt-tool`. The control protocol (`control_request` / `control_response`) is only partly documented: gate on `system/init` capabilities and the CLI version. Trust gate per §4.4. A `-p` run waits up to 10 minutes for background work after stdin closes; SIGINT ends the turn cleanly.

### A.14 IDE protocol (Later, feature-flagged)
Per profile, write `<CLAUDE_CONFIG_DIR>\ide\<port>.lock` = `{"pid": <Monolith pid>, "workspaceFolders": [<session cwd or worktree>], "ideName": "Monolith", "transport": "ws", "authToken": "<fresh 256-bit>"}` with an owner-only DACL, deleted on exit, stale ones swept at startup. Trigger the connection with the documented `--ide` flag or `CLAUDE_CODE_AUTO_CONNECT_IDE=true`, or `/ide` typed by the user; set `CLAUDE_CODE_SSE_PORT` only to Monolith's own port if S7 shows it is required. Never set `TERM_PROGRAM=vscode` or another IDE's markers. Serve WebSocket JSON-RPC on 127.0.0.1 per §9.3, validate `x-claude-code-ide-authorization` in constant time, reject any `Origin`. Implement only display/read tools: `openFile`, `openDiff`, `getDiagnostics`, `getCurrentSelection`, `getLatestSelection`, `getOpenEditors`, `getWorkspaceFolders`, `checkDocumentDirty`, `close_tab`, `closeAllDiffTabs` (community-documented in coder/claudecode.nvim `PROTOCOL.md`; may change). Never `executeCode`; `saveDocument` only for documents the user edited in Monolith. `openDiff` replies `FILE_SAVED` only after the user clicked Accept; every other outcome is `DIFF_REJECTED`. Paths from IDE calls open only inside the session's workspace folders.

### A.15 Per-session inbox socket
`CLAUDE_CODE_MESSAGING_SOCKET` messages are attributed to another session and cannot approve anything; never use the socket for user prompts.

---

## Appendix B — Spawn environment (every `claude` Monolith starts, including login and extra terminals)

1. **Base:** the user's default environment block (`CreateEnvironmentBlock` for the current user token with `bInherit = FALSE`, i.e. what a fresh Explorer-launched process gets), never Monolith's own process environment. Monolith may itself run inside a Claude Code shell or a VS Code terminal.
2. **Remove** every variable whose name starts with `CLAUDE_`, `ANTHROPIC_`, `OTEL_`, `VSCODE_` or `TERM_PROGRAM`, plus `CLAUDECODE`, `AI_AGENT`, `ENABLE_IDE_INTEGRATION`, `TERMINAL_EMULATOR`, `WT_SESSION`, `WT_PROFILE_ID`. This covers auth/provider variables (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_PROFILE`, `ANTHROPIC_CONFIG_DIR`, `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_CUSTOM_HEADERS`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_OAUTH_REFRESH_TOKEN`, `CLAUDE_CODE_OAUTH_SCOPES`, `CLAUDE_CODE_USE_BEDROCK` / `_VERTEX` / `_FOUNDRY`) and the markers a parent Claude Code session or IDE terminal exports (`CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_SESSION_ATTENDED`, `CLAUDE_CODE_MESSAGING_SOCKET` / `_TOKEN`, `CLAUDE_CODE_SSE_PORT`, `CLAUDE_CODE_ENABLE_TASKS`, `CLAUDE_CODE_EXECPATH`, `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING`, `CLAUDE_AGENT_SDK_VERSION`, `CLAUDE_PID`, ...). If the user's environment held provider variables, tell the user once that Monolith does not pass them to sessions.
3. **Add:** `CLAUDE_CONFIG_DIR` (non-default profiles), `CLAUDE_CODE_TMPDIR` (per profile), `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=Monolith`, `TERM_PROGRAM_VERSION=<version>`, `MONOLITH_BRIDGE_TOKEN` and other `MONOLITH_*` bridge variables, OTEL variables per §A.6 where allowed, and non-secret variables from a per-profile allowlist the user edits in Settings (e.g. `CLAUDE_CODE_GIT_BASH_PATH`, `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE=0` if S1 needs it). *Amended on 2026-11-27 (quality round, qa-core-a): there is no such list; the redesign draws no editor for it, so the unreachable field and its checks were removed. The names users set for the CLI itself pass through from their own environment instead, as exceptions to item 2's strip (`KEEP_FROM_BASE`, beside `CLAUDE_CODE_SKIP_PROMPT_HISTORY`, B2 SET-20): `CLAUDE_CODE_GIT_BASH_PATH` (Git Bash in no default place; the CLI's `shell_tool_missing` refusal says to set it) and a corporate proxy's `CLAUDE_CODE_CLIENT_CERT`, `CLAUDE_CODE_CLIENT_KEY` and `CLAUDE_CODE_CLIENT_KEY_PASSPHRASE`. Monolith never sets them, and none of them says anything about the client.* IDE variables only when the IDE bridge is on. *Amended on 2026-11-25 (ADR 0029): where the Git profile of the chat's repository signs in by itself, `GH_CONFIG_DIR` and `GLAB_CONFIG_DIR` (folders below `<MONOLITH_HOME>\git\<profile>`); where the repository has a profile, `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` are removed, because they would win over the repository's settings. These six names are a list of their own (`ToolEnv`); nothing else of git or a Git host is set or removed.*
4. **Never set:** `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_AGENT_SDK_VERSION`, `ANTHROPIC_CUSTOM_HEADERS`, `CLAUDE_CODE_ATTRIBUTION_HEADER`, `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST`, `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE`, `DISABLE_AUTOUPDATER`, or another product's terminal or IDE markers.
5. **Settings-level guard** for subscription profiles, in the per-session `--settings` file: `{"env": {"ANTHROPIC_API_KEY": "", "ANTHROPIC_AUTH_TOKEN": "", "ANTHROPIC_BASE_URL": "", "CLAUDE_CODE_USE_BEDROCK": "", "CLAUDE_CODE_USE_VERTEX": "", "CLAUDE_CODE_USE_FOUNDRY": ""}}` [verify that empty means unset and that `--settings` outranks project and local settings], so a repository cannot switch billing.
6. **Checks:** the effective auth is confirmed only through `claude auth status` with the exact spawn env (§5.3); never by opening credential stores or settings values.
7. **Tests:** a unit test feeds a poisoned parent environment (the variables above set to first-party values) and asserts the exact child environment. Monolith logs a warning when it starts with `CLAUDECODE` or `CLAUDE_CODE_CHILD_SESSION` set. `scripts/clean-env.ps1` applies the same rules for any real `claude` you start during development.

## Appendix C — Later vendors (Phase 6)
- **Per-vendor policy ADR first**, encoded in `Provider.policy`: login ownership, credential access (always Forbidden), billing surface per transport, branding.
- **OpenAI Codex CLI:** `codex app-server` (JSON-RPC 2.0 without the `jsonrpc` field over newline-delimited stdio; the same server backs the Codex VS Code extension and desktop app). `initialize` with an honest `clientInfo` (name "monolith"); Thread/Turn/Item model; approvals arrive as server requests with their own options (accept, acceptForSession, decline, cancel, ...), plus `requestUserInput` and MCP elicitations; account methods incl. `account/rateLimits/read` and `account/rateLimits/updated`; child threads represent subagents. Schemas are per Codex version: generate Rust types in CI from `codex app-server generate-json-schema` and accept unknown fields and variants. One app-server process per profile, each with its own `CODEX_HOME`. Login stays inside Codex (`codex login` in the profile's terminal, or the app-server's own login method); never use a route that would hand ChatGPT tokens to Monolith.
- **ACP agents** (Gemini/Antigravity `agy acp`, Cursor, Copilot `copilot --acp`, OpenCode, Qwen, ...): `agent-client-protocol` crate 5.x; negotiate v1, adopt v2 (background list, `subagent_update`) when it stabilizes. ACP auth is per process (no per-session account) and reports no plan rate limits, so multi-account means one process per account with separate vendor homes. Google bans third-party reuse of its OAuth: consumer-subscription use only through `agy acp` and only after its own policy ADR.
