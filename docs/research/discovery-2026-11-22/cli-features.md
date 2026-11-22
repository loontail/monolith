# Claude Code 2.1.330 session features: inventory for a stream-json host

Date: 2026-11-22. Scope: everything a user can do inside one Claude Code session, and how Dardanus's structured transport (`claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio`) can drive or observe it. Hard constraints of brief §3 apply; constraint 7 (bypass) is treated in §4.

No real `claude` was started for this report. Ground truth comes from:
- the cached official docs (`pages/` below means `%LOCALAPPDATA%\Dardanus-dev\research\docs-2026-11-22\pages\`), the cached changelogs (`external/`) and `help-2.1.330/claude_help.txt`;
- the TypeScript Agent SDK type file `sdk.d.ts` of `@anthropic-ai/claude-agent-sdk@0.3.330`, whose `package.json` says `"claudeCodeVersion": "2.1.330"` (https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.330/sdk.d.ts). It names every control-request subtype of this exact CLI;
- the Python Agent SDK sources (https://github.com/anthropics/claude-agent-sdk-python, `_internal/transport/subprocess_cli.py`, `_internal/query.py`, `types.py`, branch main), for the hidden launch flags the SDKs pass;
- the user's one real structured chat in the dev database (structure, kinds, option ids and counts only; no content), called "the real chat" below.

Route codes in the matrix: **F** launch flag, **C** control request on stdin (`{type:"control_request", request_id, request:{subtype,...}}`), **T** text the user sends as a message (slash command or keyword), **E** environment variable, **S** key in the generated `--settings` file, **O** observe a stream message, **X** not reachable from `-p` (TUI only). Priority: **P0** user-reported or core chat broken, **P1** clear parity value, next; **P2** later.

## 1. Key findings

1. **The CLI hands the host its model catalog and Dardanus drops it.** The `initialize` response carries `models: ModelInfo[]` (`value`, `resolvedModel`, `displayName`, `description`, `supportsEffort`, `supportedEffortLevels`, `supportsAdaptiveThinking`, `supportsFastMode`, `supportsAutoMode`) plus `agents`, `output_style`, `available_output_styles`, `fast_mode_state` (`pages/agent-sdk__typescript.md:884-933`, `:5201-5229`). `on_initialized` reads only `commands` and `account.apiKeySource` (`crates/dardanus-adapter-claude/src/structured.rs:765-799`). The UI hardcodes `[default, opus, sonnet, haiku]` (`apps/desktop/src/lib/chat/composer.ts:142`), so Fable, `opusplan`, full IDs and per-model effort levels are missing.
2. **Effort, ultracode and fast mode can all change mid-session** with `apply_flag_settings {settings:{effortLevel|ultracode|fastMode}}` (`sdk.d.ts:4178`; `pages/agent-sdk__typescript.md:774-799`; `pages/settings-reference.md:807` names the `apply_flag_settings` wire subtype). Dardanus passes `--effort` only at launch and locks the chip in an open chat (`components/composer/OptionChips.svelte:133`). `--effort ultracode` already passes `check_launch_options` (`adapter.rs:963-967`) but no UI offers it.
3. **Thinking is invisible and uncounted.** On Opus 5.5 and Fable the API default thinking display is `omitted`; both `agentThinking` events of the real chat have empty text. The SDKs fix this with the hidden flag `--thinking-display summarized` (Python SDK `subprocess_cli.py:705-720`; `sdk.d.ts` `setMaxThinkingTokens` doc) or mid-session with `set_max_thinking_tokens {max_thinking_tokens:null, thinking_display:"summarized"}` (`sdk.d.ts:5622-5625`). Live counts come from `system/thinking_tokens {estimated_tokens, estimated_tokens_delta}` (`pages/agent-sdk__typescript.md:5910-5928`), which `KNOWN_QUIET` drops (`stream.rs:271`). Bug details: `bugs-reported.md` §7-§8.
4. **Permission modes: Dardanus offers 3 of 6.** 2.1.330 takes `acceptEdits, auto, bypassPermissions, manual (=default), dontAsk, plan` (`help-2.1.330/claude_help.txt:150-153`). `auto` is the CLI's own classifier mode and the interactive default since 2.1.283; `-p` starts in Manual (`pages/permission-modes.md:81-101`). Bypass is reachable within constraint 7 via `--allow-dangerously-skip-permissions` plus `set_permission_mode bypassPermissions` (§4).
5. **"Always allow" fails structurally, not only in the labels.** The CLI offered only a `session` rule for the real chat's card (Read outside the working directories). Session rules live in the process: they are not carried into a new process (`pages/sessions.md:228`) and are not in what a resume restores (`pages/sessions.md:45-56`). Dardanus ends idle chats after 15 minutes (`session.rs:100`) and resumes on the next message, so every session grant silently expires (§5).
6. **The control protocol is far richer than what Dardanus uses.** 2.1.330 accepts 37 host-to-CLI request subtypes (§6); Dardanus sends 4 of them (`initialize`, `interrupt`, `set_model`, `set_permission_mode`) and answers `can_use_tool`. The missing ones cover context usage, plan usage, rules listing, @-file suggestions, rewind, background/stop tasks, task output tails, MCP status and toggles, and session rename.
7. **The todo list never fills on current models.** Task tools (`TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`) are default only on Opus 4.7, Sonnet 4.6, Haiku 4.5 and earlier; `TodoWrite` only with `CLAUDE_CODE_ENABLE_TASKS=0` (`pages/agent-sdk__todo-tracking.md:9-30`). The real chat's `init.tools` holds neither. Dardanus maps only `TodoWrite` (`stream.rs:134`, `:699`).
8. **The context meter is dead.** The UI reads `contextPercent` or `contextWindow.usedPercentage` (`apps/desktop/src/lib/chat/events.ts:494`), which no runtime event carries. `get_context_usage {detail:"summary"}` answers from local estimates with no token-count requests and returns `totalTokens`, `maxTokens`, `percentage`, `autoCompactThreshold` and per-category, per-skill, per-MCP-tool and per-memory-file rows (`sdk.d.ts:4262`; `pages/agent-sdk__typescript.md:962-1102`).
9. **Most built-in commands work in `-p` when typed.** The real chat's `initialize` listed 96 commands, `/model`, `/effort`, `/fast`, `/compact`, `/context`, `/usage`, `/mcp`, `/rename`, `/goal`, `/output-style`, `/advisor` and `/clear` among them; their output arrives as assistant text, plus structured `context_usage` / `usage_report` fields for `/context` and `/usage` (`pages/agent-sdk__typescript.md:1763-1771`, `:5993-5995`). TUI-only commands (`/btw`, `/rewind`, `/branch`, `/permissions`, `/memory`, `/add-dir`, `/plan`, `/resume`, `/tasks`, `/workflows`, `/status`) are absent from that list.
10. **Silent usage-credit billing risk.** In `-p` Claude Code never shows the Fable usage-credits consent prompt and bills credits without asking (`pages/model-config.md:117-119`). Fast mode on subscription plans is billed to usage credits only (`pages/fast-mode.md:29-31`). Any Fable or fast-mode control needs Dardanus's own cost note (never a "buy credits" action, amendments §3.4).
11. **Stream noise.** 2.1.330 sends an undocumented top-level `command_lifecycle` message (seq 7 of the real chat: `unknownMessage` warning on the first turn of every chat). `system/model_refusal_fallback`, `system/model_refusal_no_fallback` and `system/session_writes_lost` are not in `KNOWN_QUIET` either and are user-relevant (§7).

## 2. Matrix

### 2.1 Model and reasoning

| # | Feature (2.1.330 facts) | Structured route | Dardanus today | P | UI proposal |
|---|---|---|---|---|---|
| A1 | Model choice. Aliases `default` (account default), `best`=`opus`, `fable` (Fable 5.2), `opus` (Opus 5.5), `sonnet` (Sonnet 5.5), `haiku` (Haiku 5.5), `opusplan`, `opus[1m]`, `sonnet[1m]`, or full IDs such as `claude-fable-5-1` (`pages/model-config.md:26-60`) | F `--model`; C `set_model {model}` (null or `default` resets; applies from the next request, even mid-turn); T `/model <x>` (session only in `-p`) | Partial: chip lists default/opus/sonnet/haiku; `modelName` knows no Fable (`composer.ts:142-155`); `set_model` wired (`structured.rs:1748`) | P0 | Picker built from `initialize.models`; fallback to the static aliases when absent |
| A2 | Model catalog | O `initialize` response `models[]` (finding 1); C `list_models` exists but is documented for remote thin clients (`sdk.d.ts:5119`) | Missing (`structured.rs:765-799`) | P0 | Keep the last catalog per profile; show `displayName` and `description` |
| A3 | Plan defaults: `default` resolves to Opus 5.5 on Pro, Max, Ultra, Team, Enterprise and API (2.1.280+); Fable is never the default (`pages/model-config.md:495-511`); org default models exist | O `resolvedModel` of the `default` catalog entry; `init.model` | Partial: shows "default" or the init model | P1 | "Default (Opus 5.5)" label |
| A4 | Fable: 5.2 via `fable` (needs 2.1.321+), 5.1 and 5 by ID; can bill usage credits; weekly Fable limit; `-p` never asks consent (`pages/model-config.md:66-119`) | as A1 | Missing | P0 | Fable row with a one-line cost note from the catalog description; Dardanus confirmation before a chat's first Fable turn |
| A5 | 1M context: native on Fable, Opus 4.7+, Sonnet 5+, Haiku 5.5; `[1m]` only matters for Opus 4.6 / Sonnet 4.6 (Sonnet 4.6 1M needs credits); auto-compact near 967K (`pages/model-config.md:829-879`) | as A1 | n/a | P2 | Window size in the context meter (C6) |
| A6 | `opusplan`: Opus while planning, Sonnet when executing (`pages/model-config.md:513-528`) | as A1 | Missing | P2 | Catalog entry |
| A7 | Fallback chain on overload: up to 3 models, per turn (`pages/model-config.md:530-562`) | F `--fallback-model a,b` (pass on every resume) | Missing | P2 | Advanced chat option |
| A8 | Safety-classifier fallback: Fable / Opus 5.5 bio to Opus 5, cyber to Opus 4.8; the session stays on the fallback (`pages/model-config.md:564-593`) | O `system/model_refusal_fallback {original_model, fallback_model, scope, direction}`, `system/model_refusal_no_fallback` (`sdk.d.ts`, `pages/agent-sdk__typescript.md:1712-1716`) | Broken: both are `unknownMessage` warnings | P1 | Inline notice and model chip update |
| A9 | Advisor tool (second model consulted at key moments) | T `/advisor fable\|opus\|sonnet\|off` (2.1.260+ in `-p`, `pages/commands.md:51`) | Typed only | P2 | Toggle under the model menu |
| A10 | Effort: `low medium high xhigh max`, per model (`supportedEffortLevels`); defaults `medium` on Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5, `xhigh` on Opus 4.7, `high` otherwise; `max` session-only; caps `maxEffortLevel` and org limits run at the cap (`pages/model-config.md:649-711`) | F `--effort`; C `apply_flag_settings {settings:{effortLevel:<level>\|null}}` (by the next turn; null = model default); T `/effort <level>` (2.1.205+) | Partial: launch only; chip locked in open chats (`OptionChips.svelte:133`) | P0 | Live chip; levels from the catalog; "Auto" = null; note "max: this chat only" |
| A11 | Effective effort: `init.effort` is sent only to Remote Control clients (`pages/agent-sdk__typescript.md:2168`); the applied level appears in hook input `effort.level` and `/effort status` | T `/effort status`; O hook input (not hooked in structured mode) | Missing (init `effort` is always null in the real chat) | P1 | Show the requested level; "capped" hint when `/effort status` disagrees |
| A12 | Ultracode: a setting, not a level; Claude plans a dynamic workflow per substantive task at the current effort; needs workflows enabled (Pro: `/config` row) and an `xhigh`-capable model (`pages/model-config.md:690-711`, `pages/workflows.md:136-156`) | F `--effort ultracode` (on + `xhigh`); C `apply_flag_settings {settings:{ultracode:true}}` (keeps effort, next turn); T `/effort ultracode [on\|off]`; keyword `ultracode` in a prompt opts one turn in, only for `origin:{kind:"human"}` (Dardanus stamps it, `stream.rs:42-49`; `pages/workflows.md:127-134`) | Missing in UI; keyword untested | P0 | "Ultracode" switch in the effort menu with a token-cost line; keyword highlight in the composer |
| A13 | Thinking display: `summarized` / `omitted` (API default on Opus 4.7+, Fable) | F `--thinking-display summarized` (hidden, both SDKs pass it); C `set_max_thinking_tokens {max_thinking_tokens:null, thinking_display}`; S `showThinkingSummaries` (documented for interactive sessions, `pages/settings-reference.md:733-749`) | Broken: thinking rows always empty | P0 | Summaries on by default; a setting to hide them |
| A14 | Live thinking tokens | O `system/thinking_tokens` (2.1.153+, main thread); O `stream_event` `message_delta.usage`; final `result.usage.output_tokens_details.thinking_tokens` (main loop only, `pages/agent-sdk__typescript.md:5428-5432`); subagents `system/task_progress.usage.total_tokens` | Missing (`stream.rs:271`, `:801-810`) | P0 | "Thinking · ~1.2k tokens · 8 s" on the live row; thinking tokens in the turn footer |
| A15 | `ultrathink` keyword: in-context instruction for one turn; raises the turn to `xhigh` in the terminal, VS Code and the Desktop Code tab (2.1.311-2.1.316); `CLAUDE_CODE_DISABLE_ULTRATHINK=1` (`pages/model-config.md:732-748`) | T keyword (origin human) | Passes as text; the `xhigh` raise in raw `-p` is unverified | P2 | Keyword highlight with a tooltip |
| A16 | Thinking budget and off switch: Fable, Opus 4.7+, Sonnet 5+, Haiku 5.5 are adaptive only; thinking cannot be turned off on Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable; `MAX_THINKING_TOKENS`, `--max-thinking-tokens`, `--thinking disabled`, `CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING` matter only for 4.6 and older (`pages/model-config.md:800-827`) | F/E as named | n/a | P2 | Nothing to build; "Thinking can't be turned off on this model" tooltip |
| A17 | Fast mode: Fable 5.2, Opus 5.5 (Opus 5, Opus 4.8 preview; 4.8 removed 2026-11-30); subscriptions pay with usage credits only ($8/$40 Opus 5.5, $16/$80 Fable 5.2); SDK hosts must opt in (`fast_mode_disabled_reason: sdk_opt_in_required`) (`pages/fast-mode.md:11-31`, `pages/agent-sdk__typescript.md:1964-1982`) | C `apply_flag_settings {settings:{fastMode:true}}`; T `/fast [on\|off]` (limited in `-p`, writes user settings); O `fast_mode_state` on init, initialize and result | Missing | P2 | Toggle only when `supportsFastMode`, with "billed to usage credits"; state badge |

### 2.2 Permissions

| # | Feature | Structured route | Dardanus today | P | UI proposal |
|---|---|---|---|---|---|
| B1 | Manual (`default`; `manual` alias since 2.1.15x, `external/changelog-2.1.150-2.1.259.md:1497`) | F `--permission-mode default`; C `set_permission_mode` | Done (always passed, `structured.rs:1135`) | P2 | Label it "Manual" like CLI, VS Code and Desktop |
| B2 | Accept edits: edits plus `mkdir touch rm rmdir mv cp sed` inside working dirs (`pages/permission-modes.md:265-283`) | F/C | Done | - | - |
| B3 | Plan + ExitPlanMode: `-p` always enforces the plan blocks (`pages/permission-modes.md:690`); Claude can enter plan mode itself (`EnterPlanMode` tool); plan approval is a `can_use_tool` for `ExitPlanMode` with `setMode` suggestions; `planModeInstructions` in `initialize` | F/C; O `system/status {permissionMode}` (observed: plan, acceptEdits) | Done (card, modes) | P2 | "Approve and switch to Auto" when a `setMode auto` suggestion comes |
| B4 | Auto: classifier reviews actions; server-side review on a direct API connection is free; needs a supported model (`supportsAutoMode`) and no `disableAutoMode`; falls back to Manual; a `set_model` to a model without auto drops to `default` (`pages/permission-modes.md:327-367`, `pages/agent-sdk__typescript.md:710`) | F `--permission-mode auto`; C `set_permission_mode auto` | Missing (`adapter.rs:937-940`) | P0 | "Auto" in the mode chip where supported. It is the CLI's own automation, not bypass: lead decision, no override |
| B5 | Don't ask: denies anything that would prompt | F/C | Not offered (amendments §A.13: never for an attended session) | - | Keep hidden |
| B6 | Bypass permissions | F `--permission-mode bypassPermissions` / `--dangerously-skip-permissions`; F `--allow-dangerously-skip-permissions` + C `set_permission_mode bypassPermissions` | Missing by design (`structured.rs:66-72`) | P0 | §4 |
| B7 | Always-allow scopes: suggestion destinations `session`, `localSettings`, `projectSettings`, `userSettings`, `cliArg` (`sdk.d.ts:2770`); Bash and WebFetch "don't ask again" save to `.claude/settings.local.json` at the repo root; file edits last "until session end"; some prompts offer a one-time approval only (`pages/permissions.md:15-31`) | answer `{behavior:"allow", updatedInput, updatedPermissions:[<suggestion>]}` | Partial: suggestions echoed (`mapper.rs:653-700`); session grants expire at every restart | P0 | §5 |
| B8 | Rule listing: live rules including session approvals, workspace dirs, `managedOnly`, settings errors | C `list_permission_rules` (`sdk.d.ts:5126`, state `:5350`) | Missing | P1 | "Permissions" panel per chat |
| B9 | Comment on an answer (TUI Tab comment) | deny `message`; no allow comment on the wire (`PermissionResult`, `sdk.d.ts:2722`) | Partial (Keep planning feedback) | P2 | "Deny with a note" on every card |
| B10 | Additional directories | F `--add-dir <dirs>` (pass again on resume, `pages/sessions.md:58-71`); `addDirectories` suggestion; `/add-dir` is TUI-only | Missing | P1 | "Folders" row in chat settings; "Add this folder" on out-of-cwd cards |
| B11 | Bash sandbox: macOS, Linux and WSL2 only; native Windows runs unsandboxed (`pages/sandboxing.md:13`) | n/a | n/a | P2 | Say so in the bypass warning |
| B12 | Actions no mode auto-approves: ask rules, AskUserQuestion, `requiresUserInteraction` MCP tools, critical-path `rm`, blocked outside reads/writes (`pages/permission-modes.md:32-46`) | they reach the host as `can_use_tool` | Done (cards) | - | - |
| B13 | Card display fields: `title`, `display_name`, `description`, `decision_reason`, `blocked_path`, `agent_id` (Python SDK `types.py:2924-2936`) | O `can_use_tool` | Partial (`decisionReason`, `blockedPath`, `agentId` kept) | P2 | Show `title` and `description` as the card header |
| B14 | MCP elicitation | C `elicitation` request from the CLI (`sdk.d.ts:4218`) or the plugin's Elicitation hook | Done (hook route) | P2 | Keep; the control route would drop the bridge dependency |

### 2.3 Context, memory and session

| # | Feature | Structured route | Dardanus today | P | UI proposal |
|---|---|---|---|---|---|
| C1 | CLAUDE.md, `.claude/rules/`, AGENTS.md, CLAUDE.local.md load automatically (`pages/memory.md`); `/init` works in `-p`; `/memory` is TUI-only | O `get_context_usage.memoryFiles {path, type, tokens}` | Partial: trust dialog shows presence only | P1 | "Instructions" panel: loaded files with tokens, open in the editor |
| C2 | Auto memory | O `system/memory_recall`; E `CLAUDE_CODE_DISABLE_AUTO_MEMORY` | Ignored | P2 | "Recalled memory" chip |
| C3 | Output styles: Default, Proactive, Concise, Explanatory, Learning, custom (`pages/output-styles.md:24-60`) | O `initialize.output_style`, `available_output_styles`; T `/output-style <name>` (2.1.269+, writes local settings); C `update_settings {source:"localSettings", settings:{outputStyle}}`, `reload_output_styles` | Missing (init `outputStyle` mapped, unused) | P2 | Style menu in chat settings |
| C4 | Manual compaction | T `/compact [focus]`; O `system/status compacting`, `system/compact_boundary {trigger, pre_tokens}` | Partial: events mapped, no action | P1 | "Compact" action with an optional focus line |
| C5 | Auto-compact window | F `--autocompact <auto\|tokens>`; T `/autocompact`; E `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `DISABLE_AUTO_COMPACT` (`pages/model-config.md:881-931`) | Missing | P2 | Per-chat setting |
| C6 | Context usage | C `get_context_usage {detail:"summary"}`; T `/context` (assistant message with `context_usage`) | Broken: meter never set (`events.ts:494`) | P1 | Context ring in the header, breakdown in the side panel |
| C7 | Checkpoints and rewind: Write/Edit/NotebookEdit tracked; Bash edits and subagent edits are not (`pages/checkpointing.md:72-103`) | E `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true`; C `rewind_files {user_message_id, dry_run}` (`sdk.d.ts:5585`); the user message `uuid` Dardanus already stamps is the restore point (`pages/agent-sdk__file-checkpointing.md:139-166`); conversation rewind by relaunch `--resume <id> --resume-session-at=<uuid> --resume-drops-turn=<uuid>` (Python SDK `subprocess_cli.py:655-670`); `/rewind` is TUI-only | Missing; the env name is asserted absent (`env.rs:115`) | P1 | "Rewind to here" on user bubbles: dry-run diff, then restore code and/or conversation |
| C8 | Branch / fork | F `--resume <id> --fork-session [--session-id <new>]`; `/branch`, `/fork`, `/subtask` are TUI | Missing | P1 | "Branch chat from here" (same profile) |
| C9 | `/clear` | T; O `conversation_reset {new_conversation_id, trigger}` | Done | - | - |
| C10 | Session name | F `-n`; C `rename_session {title, source:"host"}` (`sdk.d.ts:5506`); `initialize.title`; T `/rename` | Partial: Dardanus title only (`apps/desktop/src-tauri/src/sessions.rs:638`) | P2 | Send the rename to the CLI so `claude --resume <name>` works |
| C11 | Resume: restores the conversation and the model; not the mode, `--add-dir`, `--settings`, `--fallback-model`, tool flags or session grants (`pages/sessions.md:45-110`) | F `--resume` | Done (transparent resume) | - | Keep passing every chat flag again |
| C12 | System prompt flags and snapshot | F `--append-system-prompt`, `--system-prompt-snapshot` | Missing | P2 | Not needed (CLAUDE.md covers it) |
| C13 | `/btw` side question (no tools, not added to history; `pages/interactive-mode.md:678-713`) | X: not in the `-p` command list; Desktop and VS Code use an undocumented route | Missing | P2 | Later: a separate short process `--resume <id> --fork-session --tools ""` (creates a fork transcript; costs a turn) |
| C14 | Session recap (never automatic in `-p`) | T `/recap` | Typed only | P2 | Button on long chats |

### 2.4 Input, tools and activity

| # | Feature | Structured route | Dardanus today | P | UI proposal |
|---|---|---|---|---|---|
| D1 | Images in prompts (png, jpeg, gif, webp) | user `image` blocks | Done | - | - |
| D2 | PDF and text documents in prompts | user `document` blocks (base64 PDF, text) | Partial: runtime yes, UI images only (design §UI deviations) | P1 | Allow PDF/text/JSON; for files inside the project insert `@path` instead of uploading |
| D3 | @-mentions: `@path` expands file or folder (and the CLAUDE.md files above it); `@server:resource` for MCP resources; off with `client_composed` or `CLAUDE_CODE_DISABLE_FILE_MENTIONS` (`pages/common-workflows.md:344-385`) | T `@path`; C `file_suggestions {query}` returns the TUI's fuzzy results (`sdk.d.ts:4247`) | Missing | P1 | `@` picker in the composer |
| D4 | Claude reads images, PDFs (page ranges need `pdftoppm`), notebooks with outputs (`pages/tools-reference.md:539-557`) | O tool results (image blocks) | Partial: images only counted | P1 | Inline previews in tool rows |
| D5 | Notebooks | O `NotebookEdit` input | Partial (kind `edit`) | P2 | Cell diff view |
| D6 | Web search and fetch: `WebSearch` in the tool list; pages are read through the `web-fetch` subagent (`pages/tools-reference.md:717-764`); domain prompts, preapproved doc domains | O tool rows | Partial (kind `web`) | P2 | Query, result links and fetched URL in the row |
| D7 | Task list | O `TaskCreate` (`subject`, `activeForm`), `TaskUpdate` (`taskId`/`id`/`task_id`, `status`, `deleted`), ids in `tool_use_result`; E `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (already allowlisted, `env.rs:132-133`), `CLAUDE_CODE_ENABLE_TASKS=0` for `TodoWrite` | Broken on current models (`stream.rs:134`, `:699`) | P1 | Map the Task tools; per-profile "Show Claude's task list" switch |
| D8 | Background work: shells, Monitor watches, agents, MCP tasks, workflows | C `background_tasks {tool_use_id?}` (Ctrl+B), `stop_task {task_id}`, `get_task_output {task_id}` (last 8 KiB); O `system/task_started` (`task_type` `local_bash`, `local_agent`, `local_workflow` + `workflow_name`, `mcp_task`), `task_progress {usage, last_tool_name, summary}`, `task_updated`, `task_notification`, `background_tasks_changed` (`pages/agent-sdk__typescript.md:5771-5906`) | Partial: only `background_tasks_changed` | P1 | "Running" panel with Stop, Background and an output tail |
| D9 | Tool heartbeats: every 30 s for a running main-thread tool | O `tool_progress {elapsed_time_seconds, subagent_retry}` | Ignored | P1 | Elapsed time on running rows; retry badge on agents |
| D10 | Subagents: messages carry `parent_tool_use_id` and `agent_id`; text and thinking only with forwarding | `initialize {forwardSubagentText:true, agentProgressSummaries:true}` (`sdk.d.ts:4973-4974`) or F `--forward-subagent-text`; O `initialize.agents` | Partial: tool rows only | P1 | Forwarded text inside the agent block; one-line summary and tokens per agent |
| D11 | Dynamic workflows: `Workflow` tool, `/deep-research` bundled; in `-p` the call goes through normal permission evaluation (card in Manual, rule `Workflow`, auto or bypass) (`pages/workflows.md:169-184`) | O tool row + `task_type: local_workflow`; `/workflows` is TUI | Missing (row kind `other`) | P1 | Workflow card with phases and agent counts; approval card shows name and phases |
| D12 | Hooks | F `--include-hook-events`; O `system/hook_started\|progress\|response`; C `get_hooks_listing` | Ignored | P2 | "Hooks ran" chips |
| D13 | Built-in slash commands | O `initialize.commands[] {name, description, argumentHint, aliases, builtin}`, `system/commands_changed`, `init.terminal_slash_commands`; outputs as assistant text; `result.local_command` | Partial: menu + text output | P1 | Native controls where a control request exists (model, effort, fast, mcp, context, usage, rename); structured `/context` and `/usage` rendering |
| D14 | Custom commands, skills, plugin commands, MCP prompts (`/mcp__server__prompt`) | O commands list, `init.skills`, `init.agents`; C `reload_skills`, `reload_plugins` | Partial | P1 | Covered by the extensions report |
| D15 | Queue, send now, take back: default `priority:"next"`; `priority:"now"` with human origin moves running work to the background (2.1.286+); queued messages can be cancelled (`pages/agent-sdk__typescript.md:1805-1813`) | stdin message fields; C `cancel_async_message {message_uuid}`; C `interrupt {cancel_queued:true}` (capability `interrupt_cancel_queued_v1`, present in the real chat) | Partial: queued sends only | P1 | Queued chips with "Send now" and "Take back" |
| D16 | Prompt suggestions | F `--prompt-suggestions` or `initialize.promptSuggestions`; O `prompt_suggestion` | Ignored | P2 | Ghost text the user accepts with Tab |
| D17 | `/goal`: Claude keeps working until a model judges the condition met (CLI-owned automation, allowed by constraint 4) (`pages/goal.md:106-116`) | T `/goal <condition>` | Typed only | P2 | Goal chip with Clear |
| D18 | `/loop` and session cron: in `-p` with stream-json input, wakeups do not hold the run (`docs/research/verification-2026-11-22/headless.md:179`) | T; tools `CronCreate`, `ScheduleWakeup` | Partial: the 15-minute idle exit can end session-scoped scheduled tasks (they are not background tasks) | P2 | Warn, or skip the idle exit while the chat has scheduled tasks |
| D19 | Status line: does not run in `-p` | X | n/a | P1 | Dardanus status bar: model, effort, mode, context %, cost, plan limits, fast mode |
| D20 | Cost and plan limits | O `result.total_cost_usd`, `modelUsage`, `usage`; O `rate_limit_event {rate_limit_info}`; C `get_usage {skip_behaviors:true}` (session totals, `five_hour`, `seven_day`, `seven_day_opus`, `extra_usage`; `sdk.d.ts:4610-4680`); T `/usage` (`usage_report`) | Partial: turn cost, `rateLimitUpdated` | P1 | Plan meter per profile. `get_usage` makes the CLI call its usage endpoint: lead to confirm against constraint 12 (Dardanus itself sends nothing) |
| D21 | Interrupt | C `interrupt` (receipt `still_queued`) | Done | - | - |
| D22 | Keys: Esc interrupt, Shift+Tab mode cycle, Alt+P model, Alt+O fast, Ctrl+B background, Ctrl+T task list, Ctrl+O transcript, Ctrl+Enter send now, Esc Esc rewind (`pages/interactive-mode.md:17-44`) | the routes above | Partial (Esc) | P2 | Same keys in Dardanus |

## 3. Notes

### 3.1 Models
- Version needs: Fable 5.2 2.1.321+, Fable 5.1 2.1.257+, Opus 5.5 2.1.280+, Sonnet 5.5 2.1.284+, Haiku 5.5 2.1.293+ (`pages/model-config.md:64`, `:93`). All are below the 2.1.330 gate.
- `set_model` with an ID the provider does not offer is refused at the switch (2.1.268+, `pages/model-config.md:160-165`): show the control error, keep the old chip value.
- A resumed `-p` session keeps the model it was saved on unless `--model` is passed (`pages/model-config.md:202-212`). Dardanus passes `--model` only when the chat has one, which matches.
- Picker rule: list `models[]` in the CLI's order; group full IDs under "More"; show `description` as the subtitle (that is where plan-specific notes such as usage-credit billing are expected; verify the wording in the first real run). Never offer "buy credits".

### 3.2 Effort and ultracode
- Resolution order: `CLAUDE_CODE_EFFORT_LEVEL` > session pick (`/effort`, `apply_flag_settings`) > `--effort` > settings (`modelSettings`, `effortLevel`) > model default (`pages/model-config.md:663-669`). A Dardanus pick is "session pick", so it beats the user's saved default, as in the CLI.
- `apply_flag_settings` shallow-merges top-level keys into the flag layer, the same layer as Dardanus's generated `--settings` file. Send only `effortLevel`, `ultracode` and `fastMode`. Never send `permissions` or `env` this way: a `permissions` object replaces the whole flag-layer `permissions` (`sdk.d.ts` `applyFlagSettings` doc, `pages/agent-sdk__typescript.md:789`), which would drop the generated deny rules (`plugin.rs:572`).
- An `effortLevel` change sent without an `ultracode` key also turns ultracode off; send both to keep it (`sdk.d.ts` `applyFlagSettings` doc).
- If the control request fails or no process runs, keep today's behaviour: store the pick and pass `--effort` on the next launch.

### 3.3 Thinking
- What exists: per-block running estimates (`system/thinking_tokens`, which carries `user_message_uuid` for attribution), the per-turn final count (`result.usage.output_tokens_details.thinking_tokens`, main loop only, `0` when the provider gives no breakdown), subagent and workflow totals (`task_progress.usage.total_tokens`).
- Display: `--thinking-display summarized` at launch (both SDKs map `thinking.display` to it; it is not in `--help`); or `set_max_thinking_tokens {max_thinking_tokens:null, thinking_display:"summarized"}` live. `highlights` is honoured only in Anthropic-hosted remote sessions (`sdk.d.ts` `setMaxThinkingTokens` doc). Display changes visibility only; thinking is billed the same.
- Fix list for the UI and the empty rows: `bugs-reported.md` §7, §8, E1.

### 3.4 Slash commands in `-p` (observed in the real chat's `initialize`, 2.1.330)
- Built-ins present: `advisor`, `agents` (prints a reminder only), `auto-mode-setup`, `autocompact`, `clear`, `color`, `compact`, `config` (key=value only), `context`, `effort`, `extra-usage`, `fast`, `focus`, `goal`, `heapdump`, `import`, `init`, `insights`, `list-agents`, `mcp`, `model`, `output-style`, `recap`, `reload-plugins`, `reload-skills`, `rename`, `schedule`, `security-review`, `skill-doctor`, `team-onboarding`, `ultrareview`, `usage`, `usage-credits`; bundled skills and workflows such as `batch`, `code-review`, `debug`, `deep-research`, `fewer-permission-prompts`, `loop`, `run`, `simplify`, `update-config`, `verify`, `workflow-authoring`; plugin skills.
- Absent (TUI-only here): `add-dir`, `background`, `branch`, `btw`, `cd`, `copy`, `diff`, `exit`, `export`, `fork`, `help`, `hooks`, `ide`, `keybindings`, `login`, `logout`, `memory`, `permissions`, `plan`, `plugin`, `release-notes`, `resume`, `rewind`, `sandbox`, `skills`, `status`, `statusline`, `subtask`, `tasks`, `theme`, `tui`, `voice`, `workflows`.
- Gate: a `/` command typed by the user is still the user's message (constraint 4). Dardanus must not send commands on its own; chips use control requests, not hidden `/effort` messages.

### 3.5 Behaviour-changing environment variables (pages/env-vars.md)

| Variable | Effect | Dardanus status (`env.rs`) |
|---|---|---|
| `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` | Task tools on every model | User allowlist (`:132`) |
| `CLAUDE_CODE_ENABLE_TASKS=0` | `TodoWrite` instead of Task tools | User allowlist (`:133`) |
| `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` | File checkpoints for `rewind_files` | Asserted absent as a parent marker (`:115`); C7 needs it in `DARDANUS_ADDITIONS` (lead decision) |
| `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` | `system/session_state_changed` (`running`, `idle`, `requires_action`) | Dardanus addition (`:153`); message ignored |
| `CLAUDE_CODE_EFFORT_LEVEL` | Outranks every effort pick | Not set; would break the chip, keep it unset |
| `CLAUDE_CODE_DISABLE_ULTRATHINK`, `CLAUDE_CODE_DISABLE_WORKFLOWS`, `CLAUDE_CODE_DISABLE_FAST_MODE`, `CLAUDE_CODE_DISABLE_1M_CONTEXT` | Feature off switches | Not allowlisted; candidates for per-profile switches |
| `CLAUDE_CODE_SUBAGENT_MODEL`, `CLAUDE_CODE_SUBAGENT_EFFORT` | Default model and effort of subagents and workflow agents | Not allowlisted; P2 per-profile option |
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `DISABLE_AUTO_COMPACT`, `DISABLE_COMPACT` | Compaction | Not allowlisted (prefer `--autocompact`) |
| `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`, `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`, `CLAUDE_CODE_BG_TASKS_REPORT_RUNNING` | Background work and how long `-p` waits for it | Not set |
| `CLAUDE_CODE_DISABLE_AUTO_MEMORY`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS`, `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` | Memory loading | Not set |
| `CLAUDE_CODE_USE_POWERSHELL_TOOL`, `CLAUDE_CODE_GIT_BASH_PATH` | Shell tools on Windows (`shell_tool_missing` refusal) | Git Bash path allowlisted (`:127`) |
| `MAX_THINKING_TOKENS`, `CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING`, `CLAUDE_CODE_DISABLE_THINKING` | Thinking budget / off (4.6 and older only) | Not set; leave |
| `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`, `CLAUDE_CODE_HOST_SCHEDULED_RUN`, `CLAUDE_CODE_SIMPLE`, `CLAUDE_CODE_SAFE_MODE`, `ANTHROPIC_*` | Forbidden behaviour or provider and identity | Never set (`:58-103`) |

## 4. Bypass permissions within hard constraint 7

Facts (2.1.330): bypass starts with `--permission-mode bypassPermissions` or `--dangerously-skip-permissions`; `--allow-dangerously-skip-permissions` only makes the mode selectable, after which `set_permission_mode bypassPermissions` switches to it (`pages/permission-modes.md:181`, `:690`; `sdk.d.ts:5646`). No warning dialog is shown in `-p` (`pages/permission-modes.md:711`). Any scope's `permissions.disableBypassPermissionsMode: "disable"` and `--restricted` refuse it (`pages/settings-reference.md:1230-1246`, `pages/permission-modes.md:737-739`). A resume never restores it (`pages/sessions.md:89-97`). Deny rules and the actions no mode auto-approves still apply (`pages/permission-modes.md:32-46`, `:679-690`); with a permission host those reach `can_use_tool` (verify). The official Desktop app shows it behind an "Allow bypass permissions mode" setting on Pro, Max and Ultra (`pages/desktop.md:83-101`).

Proposal inside the constraint (no override needed; the amendments CLM-17, CLI-03, SET-58/59 already describe it):
1. **Where:** only for a chat whose working directory is a Dardanus worktree (created and recorded by Dardanus; this feature does not exist yet: no `dardanus-git` crate, `StartSession.worktree` is always `None`). The adapter, not the UI, checks it.
2. **Policy:** refuse when any scope sets `disableBypassPermissionsMode: "disable"`. Check read-only before launch; on a running chat confirm with `get_settings` (effective merged and per-source settings, `sdk.d.ts:4564`). The CLI's own refusal is authoritative: show it, never route around it.
3. **Opt-in, per chat:** a "Bypass permissions for this chat" switch (off by default) in the chat's mode menu, behind a Dardanus confirmation dialog the user answers each time. The text says: no prompts for edits, commands or network, including protected paths such as `.git`, `.claude`, Dardanus's runtime plugin and the `--settings` file; a worktree is not the container or VM the docs require; native Windows has no Bash sandbox; deny rules and the few always-asked actions remain.
4. **Launch:** a bypass-enabled chat adds `--allow-dangerously-skip-permissions` to each of its launches; the user's pick of "Bypass" in the mode chip sends `set_permission_mode bypassPermissions`; a chat started in bypass passes `--permission-mode bypassPermissions`. `FORBIDDEN_FLAGS` keeps refusing both flags for every other chat (unit test). Dardanus never writes `skipDangerousModePermissionPrompt` or `defaultMode: bypassPermissions` anywhere.
5. **While on:** red "Bypass" badge in the header and composer. The runtime-file watcher stays on; because almost nothing reaches a card in bypass, a runtime-file change ends the chat through the job with a notice (`bugs-reported.md` §1 item 3).

**Needs the user's explicit override** (record as a user decision in STATUS plus an ADR amending constraint 7):
- bypass outside a Dardanus worktree: the project's own checkout or a non-git folder (what the Desktop toggle allows);
- bypass as a default for all chats, a project or across restarts, instead of a per-chat opt-in.

Lead decision, no override: whether a worktree that Dardanus creates through the CLI's own `--worktree <name>` (under `<repo>/.claude/worktrees/`) and records counts as a "Dardanus worktree"; offering Auto (B4), which is not bypass.

## 5. Always allow: why it does not stick, and fixes
- The CLI decides which "always" choices exist: Bash commands and WebFetch domains get a `localSettings` rule (repository-wide, survives restarts); file edits and reads outside the working directories get session scope only (`pages/permissions.md:15-31`). The real chat's card was the second kind: one `addRules`/`session` suggestion.
- Dardanus restarts the CLI after 15 idle minutes and on every resume; session grants are gone each time (finding 5).
- Fixes, in order: (1) label session scope "this chat, until Claude restarts"; (2) for outside-cwd reads and edits offer "Add this folder to the chat" (`--add-dir` on every launch of that chat, B10); (3) keep the user's session-scope picks per chat and re-apply them on relaunch as `permissions.allow` in the generated `--settings` file (needs `allow` in `ALLOWED_PERMISSION_KEYS`, `plugin.rs:144`; the user's own click, scoped to that chat: lead decision); (4) a rules panel from `list_permission_rules` (B8). Synthesizing a `localSettings` destination the CLI did not offer would break brief §A.2 ("echo exactly the suggestion") and is not proposed.

## 6. Control protocol vocabulary of 2.1.330

From `sdk.d.ts` (0.3.330) and the Python SDK. Direction: H = host sends, CLI = CLI sends.

| Subtype | Dir | Purpose | Dardanus |
|---|---|---|---|
| `initialize` (`hooks`, `agents`, `title`, `skills`, `promptSuggestions`, `agentProgressSummaries`, `forwardSubagentText`, `perTaskStopAffordance`, `supportedDialogKinds`, `planModeInstructions`, `jsonSchema`, `systemPrompt`, `appendSystemPrompt`, `excludeDynamicSections`, `systemPromptSnapshot`, `toolAliases`, `plugins`, `mcpServers`, `sdkMcp*`; `sdk.d.ts:4903-4990`) | H | Handshake; response: commands, agents, output styles, models, account, fast mode state, `pending_permission_requests` | Sent bare; only commands read |
| `interrupt` (`cancel_queued`) | H | Stop the turn | Used (without `cancel_queued`) |
| `set_model`, `set_permission_mode` | H | Live model and mode | Used |
| `apply_flag_settings {settings}` | H | Live flag-layer settings: `effortLevel`, `ultracode`, `fastMode`, `agent`, ... | Not used (A10, A12, A17) |
| `update_settings {source, settings}` | H | CLI writes `outputStyle` (local) or `effortLevel` (user) | Not used |
| `get_settings` | H | Effective and per-source settings | Not used (§4 policy check) |
| `set_max_thinking_tokens {max_thinking_tokens, thinking_display}` | H | Thinking budget and display | Not used (A13) |
| `get_context_usage {detail}` | H | Context breakdown | Not used (C6) |
| `get_usage {skip_behaviors}`, `get_session_cost` | H | Plan limits and session cost | Not used (D20) |
| `list_permission_rules` | H | Live rules and workspace dirs | Not used (B8) |
| `file_suggestions {query}` | H | @-mention autocomplete | Not used (D3) |
| `rewind_files {user_message_id, dry_run}` | H | Restore files | Not used (C7) |
| `rename_session {title, source, session_id}`, `set_color` | H | Title and accent | Not used |
| `background_tasks {tool_use_id}`, `stop_task {task_id}`, `get_task_output {task_id}` | H | Background, stop, tail tasks | Not used (D8) |
| `cancel_async_message {message_uuid}` | H | Take back a queued message | Not used (D15) |
| `mcp_status`, `mcp_toggle`, `mcp_reconnect`, `mcp_set_servers`, `mcp_read_resource`, `mcp_call`, `mcp_message` | H | MCP management (`mcp_call` has no permission check unless asked: never expose it) | Not used |
| `reload_plugins`, `reload_skills`, `reload_output_styles`, `get_hooks_listing`, `read_file`, `seed_read_state`, `get_binary_version`, `list_models`, `register_repo_root`, `set_has_subscribers` | H | Reloads and inspection | Not used |
| `can_use_tool` | CLI | Permission, AskUserQuestion, ExitPlanMode | Served |
| `elicitation` | CLI | MCP elicitation | Would get an error reply like every unserved subtype (`structured.rs:749-761`); the hook route is used |
| `hook_callback` | CLI | Host-registered hooks | Never registered |
| `request_user_dialog` | CLI | Tool dialogs, only for kinds declared in `supportedDialogKinds` | Never declared |

## 7. Stream messages that matter and are dropped or warned today
- `command_lifecycle` (top level, undocumented; real chat seq 7): add to the quiet list.
- `system/model_refusal_fallback`, `system/model_refusal_no_fallback` (A8), `system/session_writes_lost` (disk full or quota, transcript or `~/.claude.json` writes lost: tell the user resume may miss part of the chat): map.
- `system/thinking_tokens`, `stream_event` `content_block_start` and `message_delta` (A14), `tool_progress` (D9), `system/task_*` (D8), `prompt_suggestion` (D16), `system/hook_*` (D12), `system/memory_recall` (C2): today in `KNOWN_QUIET` (`stream.rs:262-285`) or ignored by `stream_event` (`stream.rs:791-819`).
- `init` fields not mapped: `skills`, `agents`, `fast_mode_state`, `fast_mode_disabled_reason`, `mcp_server_errors`, `plugin_errors`, `terminal_slash_commands`, `betas` (`stream.rs:414-470`).

## 8. Facts confirmed by the real chat (2.1.330, structure only)
- `system/init` came after each user message, not at startup (two inits for two messages); MCP servers were `pending` in the first and `connected` in the second.
- `initialize` answered with 96 commands with `argumentHint`; `init.effort` was absent or null (stored as null); `init.permissionMode` was `default`, not `manual`.
- `set_permission_mode` applied live and `system/status` echoed `permissionMode` (`plan`, then `acceptEdits`).
- `can_use_tool` arrived in `acceptEdits` for a Read outside the working directories with `decision_reason` "Path is outside allowed working directories" and one `addRules`/`session` suggestion.
- Both thinking blocks had empty text.
- `rate_limit_event` carried `rateLimitType: seven_day`, `utilization: null`, `resetsAt` in milliseconds.
- `init.tools` held no `TodoWrite`, no Task tools and no `WebFetch`; it held `Workflow`, `Monitor`, `PowerShell`, `EnterPlanMode`, `EnterWorktree`, `Cron*`, `ToolSearch`, `SendMessage`.
- `init.capabilities` (22 entries) included `interrupt_receipt_v1`, `interrupt_cancel_queued_v1`, `interrupt_send_now_v1`, `ask_user_question_unanswered_v1`, `mcp_tool_ui_meta_v1`, `ui_surface_v1`.

## 9. To verify with the real CLI (one short signed-in spike)
1. `initialize.models` for the user's plan: is Fable listed, which `supportedEffortLevels`, what `description` says about usage credits, `supportsAutoMode`.
2. `apply_flag_settings {effortLevel}` and `{ultracode:true}` from a raw host: accepted, applied on the next turn, error text when workflows are off.
3. `--thinking-display summarized` gives non-empty thinking text on Opus 5.5; `system/thinking_tokens` frames arrive in `-p`.
4. The `ultracode` keyword with `origin: {kind: "human"}` leads to a `Workflow` tool call and a `can_use_tool` card; `ultrathink` raises the turn in raw `-p`.
5. `--permission-mode auto` and `set_permission_mode auto` in `-p` on the user's plan; what the classifier fallback notice looks like in stream-json.
6. `--allow-dangerously-skip-permissions` + `set_permission_mode bypassPermissions` (in a scratch worktree): the always-asked actions reach `can_use_tool`.
7. `get_context_usage {detail:"summary"}` and `get_usage {skip_behaviors:true}` response shapes, and whether `get_usage` triggers a network call (constraint 12 review).
8. `rewind_files` with Dardanus's own message uuid as the checkpoint, with `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true`.
9. `file_suggestions` response shape; `list_permission_rules` with session grants present.
10. Task tools with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` on Opus 5.5: `TaskCreate` and `TaskUpdate` shapes and `tool_use_result`.
11. The shape of `command_lifecycle`.
