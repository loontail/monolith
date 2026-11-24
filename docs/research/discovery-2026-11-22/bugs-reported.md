# Reported issues after the first real chat: root causes and fixes

Date: 2026-11-22. Scope: the eight items the user reported after the first real chat on the structured transport (ADR 0008), plus related bugs found on the way. Read-only investigation; nothing was built or run except `node:sqlite` reads of the dev database.

Evidence used:
- Code at `main` 6850eb9 (paths below are repo-relative, lines at that commit).
- The user's real chat in `%LOCALAPPDATA%\Monolith-dev\db\monolith.sqlite`, session `nksvk9gyhhmv` (36 events, claude 2.1.330, model `claude-opus-5-5`). Only kinds, payload keys, option ids/kinds, sizes and status sequences were read; no prompt or answer text.
- The dev log `%LOCALAPPDATA%\Monolith-dev\logs\monolith.2026-11-22.log` (one chat process, idle exit after 15 min).
- Cached docs `%LOCALAPPDATA%\Monolith-dev\research\docs-2026-11-22\pages\` (cited as `docs:<page>`), CLI help `help-2.1.330\claude_help.txt`.
- Wire names from the Agent SDK package that bundles this CLI: `@anthropic-ai/claude-agent-sdk@0.3.330` (`sdk.mjs`, `sdk.d.ts`), downloaded from https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-0.3.330.tgz, read only (cited as `sdk:`).

## The real chat, as stored (structure only)

| seq | t | event | note |
|---|---|---|---|
| 5-8 | 1.0-1.4 s | userPrompt, working, `warning unknownMessage` (`command_lifecycle`), `system/init` | init `effort: null`, MCP servers `pending` |
| 10 | 6.1 s | agentThinking | text length 0 (thinking display omitted) |
| 15-18 | 28-30 s | permissionModeChanged plan, then acceptEdits | the user looked for more modes |
| 19-21 | 74.5 s | userPrompt, working, `system/init` again | init is re-sent every turn |
| 23-25 | 77.8-78.0 s | toolCallStarted `Read`, interactionOpened, needsYou | `decisionReason` = the CLI's fixed "outside allowed working directories" text |
| 26-28 | 83.3-83.4 s | interactionAnswered `allow-once`, **statusChanged working**, toolCallFinished | runtime state is correct |
| 30 | 91.8 s | agentThinking | text length 0; 8.4 s of thinking with nothing on screen (issue 7) |
| 31-33 | 94.9-95.0 s | agentText, turnCompleted (output 1131 tokens), idle | |

The card offered exactly three options: `allow-once` (allowOnce), `always-0` (**allowSession**, scope `session`), `deny`. Its one `permission_suggestions` entry was `{type: addRules, behavior: allow, destination: session, rules: [{toolName: Read, ruleContent}]}`. Stored chat options: `{effort: null, model: null, permissionMode: acceptEdits}`.

## Summary

| # | Issue | Root cause | Fix |
|---|---|---|---|
| 1 | No bypass permissions | Whitelist `default/acceptEdits/plan` and forbidden bypass flags by design; `auto` excluded too | Add Auto now; Bypass as a per-chat opt-in after a constraint-7 decision |
| 2 | No "always allow" | CLI offered only a session rule; Monolith echoes only what is offered and labels it "Always allow … (this session)" | Honest labels; decision on re-scoping the CLI's rule; a Permissions view |
| 3 | Chat vs project in sidebar | Chat titles start 2 px left of the project name; no guide, same type | Deeper indent with a tree guide, muted chat type |
| 4 | No Fable | Hard-coded `MODELS` list; `initialize.models` ignored | Model list from `initialize.models`, cached per profile |
| 5 | Effort | Chip disabled in open chats, no IPC; `-p` init reports no effort | `apply_flag_settings {effortLevel}`, `get_settings` for the effective level |
| 6 | No ultracode | No UI, no `apply_flag_settings`, not in `EFFORTS` | Ultracode toggle: `--effort ultracode` / `apply_flag_settings {ultracode}` |
| 7 | Working indicator gone after approval | `showsProgress()` treats any card, answered or not, as progress | Answered/closed cards are not progress; live thinking row |
| 8 | No live thinking tokens | `system/thinking_tokens`, `message_delta` usage and `thinking_tokens` details dropped | Map them to transient events; show counters |

## 1. No bypass permissions mode

**Where:** `crates/monolith-adapter-claude/src/adapter.rs:937-940` (`LAUNCH_PERMISSION_MODES = ["default", "acceptEdits", "plan"]`, comment: "Never `bypassPermissions`, `dontAsk` or `auto` … conditions … are not implemented"); `check_launch_options` `:945-969` and its test `:1157`; `structured.rs:66-72` (`FORBIDDEN_FLAGS` holds `--dangerously-skip-permissions` and `--allow-dangerously-skip-permissions`; the launch refuses them, `:1271`); `structured.rs:831,910` (`bypass_available: false`, so ExitPlanMode's bypass suggestion is dropped, `mapper.rs:823`); `set_permission_mode` `structured.rs:1780-1805`; UI `apps/desktop/src/lib/runtime/types.ts:61-63`, `components/composer/OptionChips.svelte:2-4,55-59`, `chat/composer.ts:156-171`.

**Root cause:** a deliberate stub. Brief §3.7 (hard constraint 7) allows bypass only per session, opt-in, inside a Monolith worktree, where policy allows; none of the three conditions exists yet (`StartSession.worktree` is always `None`, `apps/desktop/src-tauri/src/sessions.rs:368`; no worktree crate; managed-policy detection is an open follow-up in STATUS). `auto` was excluded with bypass although no constraint covers it.

**Facts (2.1.330):** `--permission-mode` takes `acceptEdits, auto, bypassPermissions, manual, dontAsk, plan` (`claude_help.txt`). `auto` works in `-p` (`docs:permission-modes` "Tool calls denied in claude -p": `claude -p … --permission-mode auto`); a classifier reviews actions, ask rules still prompt; free of classifier charges without a gateway (`docs:auto-mode-classifier-billing`); needs a supported model (`ModelInfo.supportsAutoMode`) and no `disableAutoMode`. Bypass "can't be entered from a session started without it enabled" (`docs:permission-modes` §Skip all checks): a running chat needs a relaunch with `--allow-dangerously-skip-permissions` (the SDK's `allowDangerouslySkipPermissions`, `sdk.mjs`). In `-p` plan mode keeps its blocks even with bypass available.

**Fix:**
1. Now: add `auto` to `LAUNCH_PERMISSION_MODES` and to the mode chip ("Auto: Claude decides, a safety check reviews each action"), offered only when `initialize.models[].supportsAutoMode` is true for the chat's model; show the mode the CLI reports (init / `system/status`), since an unavailable `auto` starts as Manual. Keep `dontAsk` out (amendments §A.13). Rename "Default" to "Manual" (amendments CLO-70).
2. Bypass, after the user decides how constraint 7 applies (build Monolith worktrees first, or amend "inside a Monolith worktree" for personal use): a per-chat `ChatOptions.bypassAllowed` set only in a confirm dialog that says what the docs say (isolated environments only; a worktree is not a sandbox, amendments SET-58/59; Monolith's `--plugin-dir`/`--settings` become writable without a prompt, CLM-17). When set, every launch of that chat adds `--allow-dangerously-skip-permissions` (not `--dangerously-skip-permissions`), the chip then offers "Bypass permissions" via `set_permission_mode`, and `bypass_available` becomes true. Enabling it on a running chat restarts it on the next message. Move the two flags from `FORBIDDEN_FLAGS` to a "only with `bypassAllowed`" check; never write `defaultMode`/`skipDangerousModePermissionPrompt`.
3. In bypass, `check_files` can no longer protect by denying cards (almost nothing reaches a card): on `runtimeFilesChanged` end the chat through the job and say why.
4. The CLI's own rejection (managed `disableBypassPermissionsMode`) is authoritative: show its error, no workaround (constraint 8).
5. Update chat-structured.md §1 and add an ADR for the constraint-7 decision.

## 2. Cannot "always allow" from a permission card

**Where:** `mapper.rs:6-11` (contract: an "always" option is exactly one `permission_suggestions` entry with its own destination; nothing synthesized or widened; brief §A.2 "`updatedPermissions` echoes exactly the chosen entry"); `suggestion_option` `mapper.rs:652-700` (label `"Always allow {rules}"` `:667` plus `" ({dest_label})"` `:695`, kind `AllowSession` for `session` `:692`); `destination_label` `:626-634` (no `cliArg`); UI `components/cards/InteractionCard.svelte:352-367` adds a scope chip "This session" (`i18n/en.ts:319`).

**Root cause:**
- The CLI sent a single suggestion with destination `session` (a read outside the working directories; Claude Code itself keeps those for the session, `docs:permissions` table: only Bash commands and WebFetch domains are permanent per repository). Monolith offers only what it was given, so no persistent choice existed.
- The session option reads "Always allow Read(…) (this session)" with a "This session" chip: "Always" contradicts the scope, so the user expected "forever" and found it missing.
- Nothing else lets the user manage rules: no Permissions view, no `list_permission_rules`, no per-project allow list.

**Fix:**
1. Labels by destination (Rust mapper): `session` → "Allow for this chat: <rule>", `localSettings` → "Always allow in this project: <rule>", `userSettings` → "Always allow everywhere: <rule>", `projectSettings` → "… for everyone in this repo"; drop the duplicated "(scope)" text (the chip shows it). Add `cliArg` as "this launch" or skip it explicitly.
2. Decision needed (amends brief §A.2/§8.4): on an `addRules`/`addDirectories` suggestion whose destination is `session`, also offer "Remember in this project" / "Remember everywhere" that send the same rules with only `destination` changed to `localSettings` / `userSettings`. The CLI then writes the rule as its TUI does. Never for `setMode`; never when `suppressAlwaysAllowRule` (already handled, `structured.rs:843-846`) or managed `allowManagedPermissionRulesOnly`. The SDK documents both destinations (`PermissionUpdateDestination`, `sdk.d.ts`; `docs:agent-sdk__user-input` "Approve and remember").
3. A Permissions view per chat: `list_permission_rules` (read-only control request, `sdk.mjs`) shows allow/ask/deny rules with sources; rule edits go through a user click (a Monolith-owned per-project allow list delivered in the generated `--settings` `permissions.allow`, or `apply_flag_settings {permissions}` for the session).
4. Verify with a real `Bash` card: Claude Code normally suggests `localSettings` there (fake-claude sends both, `crates/fake-claude/src/chat.rs:614-615`), so "always in this project" should already appear for commands.

## 3. Hard to see which project a chat belongs to

**Where:** `components/ChatRow.svelte:16` (`pl-8` = 32 px, 13 px `text-body`); `components/ProjectRow.svelte:98,105` (`pl-2` 8 px + 16 px folder icon + `gap-2.5` 10 px = the name starts at 34 px); the chat list `ProjectRow.svelte:190` has no guide or container; `SidebarItem.svelte:27` also starts text at 34 px.

**Root cause:** chat titles start 2 px to the left of their project's name, with the same size and colour, so projects, chats and the top items (New chat, Search) read as one flat list. The project row only changes text colour when it holds the open chat and is collapsed (`ProjectRow.svelte:99`); `ui.expanded` is not persisted (`stores/ui.svelte.ts:34`).

**Fix:** indent chats under a tree guide: the chat `<ul>` gets `ml-[15px] border-l border-border pl-2` (the line runs under the folder icon centre) and `ChatRow` drops `pl-8` for `pl-2`; chat titles 12.5 px `text-muted-foreground` (selected: foreground); move the state icon to the left of the title; on a collapsed project show a small count of working / needs-you chats; persist the expanded set. Update ui-v2.md §2.2 row metrics.

## 4. Fable is missing from the model chip

**Where the list comes from:** `apps/desktop/src/lib/chat/composer.ts:142` `MODELS = [null, 'opus', 'sonnet', 'haiku']`, rendered by `OptionChips.svelte:80-92`; `modelName` `composer.ts:144-154` knows only opus/sonnet/haiku, so `claude-fable-5-2` or `fable` shows raw. Nothing comes from the CLI: `on_initialized` reads only `commands` and `account.apiKeySource` (`structured.rs:765-799`, `:779`).

**Root cause:** a static alias list. The CLI's `initialize` response carries `models: ModelInfo[]` (`value`, `resolvedModel`, `displayName`, `description`, `supportsEffort`, `supportedEffortLevels`, `supportsAdaptiveThinking`, `supportsFastMode`, `supportsAutoMode`; `docs:agent-sdk__typescript` SDKControlInitializeResponse, `sdk.d.ts` ModelInfo). Fable is never the account default and must be picked explicitly (`docs:model-config` "Work with Fable"); `--model fable` is valid (help text).

**Fix:** parse `models` in `on_initialized` into an `other` event `modelsChanged { models }` (cleaned strings), keep the latest list per profile in the store so the home composer can show it before a chat runs (fallback: today's aliases plus `fable`); render `displayName` and `description`; filter effort levels per model; teach `modelName` `fable`/`mythos` or use `displayName`. Billing note on the Fable row: in `-p` "When a Fable request there would bill to usage credits, Claude Code bills it without asking" (`docs:model-config` "Fable and usage credits"); show the CLI's own description and a one-line warning, never a Monolith "use credits" action (amendments §3.4). Verify that the real response lists Fable for the user's plan.

## 5. Effort cannot be set or changed later

**Where:** `components/chat/ChatComposer.svelte:53-59` (`effortFixed`, `onEffort={() => {}}`); `OptionChips.svelte:133` disables the chip; `i18n/en.ts:568` "Effort is chosen when a chat starts."; no `session_set_effort` in `src-tauri/src/sessions.rs` (only `session_set_model` `:574-586`, `session_set_permission_mode` `:592-604`); the adapter passes `--effort` only at launch (`structured.rs:1268-1270`). On the home composer the chip is icon-only (`Composer.svelte:171-179` passes `compact`, `OptionChips.svelte:143`). The shown level is `options.effort ?? init.effort` (`stores/sessions.svelte.ts:634`), and the real `-p` init carried `effort: null` (seq 8, 21).

**Root cause:** the first build had no runtime control for effort, and `system/init` publishes `effort` only on Remote Control frames (`sdk.d.ts` init `effort`: "absent on hosts that do not publish it"), so the chip shows "Effort" with no level even though Opus 5.5 runs at `medium` (`docs:model-config` effort resolution, step 5).

**Fix:**
1. Adapter `ChatSession::set_effort(Option<&str>)`: `{type: control_request, request: {subtype: "apply_flag_settings", settings: {effortLevel: <level> | null}}}` (`sdk.mjs` `applyFlagSettings`); applies by the next model call; `null` returns to the model default (`docs:agent-sdk__typescript` applyFlagSettings). Without a process: store for the next `--effort`. IPC `session_set_effort` → `ApplyResult`, saved in `chat.options.<id>`.
2. The effective level: send `get_settings` (read-only) right after `initialize` as part of the user's launch and read only `applied.effort` (the init docs say get_settings "reports as applied.effort"); drop everything else in that response (it can hold env values).
3. UI: enable the chip in open chats; list only `models[].supportedEffortLevels`; label the default "Default (Medium)"; show the level text on the home composer chip; `max` says "this chat only".

## 6. No ultracode

**Where:** `runtime/types.ts:65-67` (`EFFORTS` without it), `OptionChips.svelte`, no `apply_flag_settings` in `structured.rs`. `check_launch_options` would accept `ultracode` as an effort string (`adapter.rs:963-967`), but nothing offers it.

**Facts:** Ultracode is a Claude Code setting, not a level: Claude plans dynamic workflows at any effort level. Ways in: `--effort ultracode` (turns it on and sets `xhigh`), `"ultracode": true` in a settings file or `--settings`, `apply_flag_settings {ultracode: true}` (applies next turn; `null` turns it off), and the `ultracode` keyword in a human prompt (Monolith already sends `origin: {kind: "human"}`, `stream.rs:42-50`). Unavailable when the model lacks `xhigh` or workflows are off (`docs:model-config` §Adjust effort level; `docs:agent-sdk__typescript` applyFlagSettings). The user's init lists the `Workflow` tool, so workflows are on.

**Fix:** an "Ultracode" switch under the effort list (the VS Code extension has the same since 2.1.284, `external\changelog-2.1.260-2.1.299.md`): at start pass `--effort ultracode` when no level was chosen, else the level plus `ultracode: true` in the generated `--settings` (extend its allowlist test); mid-chat `apply_flag_settings {settings: {ultracode: true | null}}`; offered only when the model's `supportedEffortLevels` has `xhigh` and `Workflow` is in `init.tools`; "· Ultracode" on the model chip; a note that workflows spend much more of the plan's usage. Stored per chat for resumes.

## 7. The working indicator disappears after an approval

**Where:** `apps/desktop/src/lib/chat/view.ts:36-37` (`case 'card': return true` in `showsProgress`) used by `tailRow` `:55`; cards stay top-level items (`chat/timeline.svelte.ts:438-442`); a thinking item exists only after a text delta or the final block (`timeline.svelte.ts:355-378`).

**Root cause:** after the click the answered card is still the last top-level item, and `showsProgress` counts any card as visible progress, so the Working row stays hidden although the runtime reported `working` (seq 27). It reappears only when a new item is appended. With thinking display omitted no thinking delta arrives, so in the real chat nothing showed for 8.4 s (seq 28 → 30); a long tool run after an approval behaves the same.

**Fix:** `case 'card': return false;` — the `f.state !== 'needsYou'` check on `view.ts:55` already hides the row while a card is open; regression test in `lib/sessions/sessions.test.ts` (last item an answered card, state `working` → `working` tail). Better still, show what runs: open a live "Thinking…" row on `stream_event` `content_block_start` with `content_block.type = thinking` (item 8), and as a cross-check set `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` (already in `env.rs:150-156` `MONOLITH_ADDITIONS`) and map `system/session_state_changed` (`running | idle | requires_action`, `docs:agent-sdk__typescript`), today silently dropped (`stream.rs:276`).

## 8. No live count of thinking tokens

**Where:** `stream.rs:262-285` `KNOWN_QUIET` drops `system/thinking_tokens` (`:271`); `stream_event` maps only `message_start` and text/thinking deltas (`stream.rs:791-819`), so `message_delta.usage.output_tokens` and `content_block_start` are lost; `usage()` keeps four fields (`stream.rs:155-162`), losing `output_tokens_details.thinking_tokens`; `result.modelUsage` is ignored. UI: `ThinkingRow.svelte` shows only a duration, `TurnFooter.svelte` only input/output.

**Facts:** `system/thinking_tokens` "Emitted while Claude is producing a thinking block, including a redacted one": `estimated_tokens` (running estimate for the block), `estimated_tokens_delta`, `user_message_uuid` (CLI 2.1.153+). The final count is `result.usage.output_tokens_details.thinking_tokens`; streamed assistant usage is a `message_start` placeholder (`docs:agent-sdk__typescript` SDKThinkingTokensMessage, Usage). The real chat's `usageUpdated` events show those placeholders (output 8, 17, 3) against 1131 in the result.

**Fix:** map `system/thinking_tokens` to a transient `agentThinkingProgress { estimatedTokens, delta, userMessageUuid }`, `message_delta` usage to a transient `outputProgress { messageId, outputTokens }`, and `content_block_start` (thinking) to the start of the thinking item; add `thinking` to `turnCompleted.usage`. UI: "Thinking… 1.2k tokens · 8 s" on the live row, "↓ 3.4k tokens" next to the Working timer, "of which thinking N" in the footer tooltip. Transient events are not stored (`EventKind::is_transient`).

## Related bugs found on the way

| id | Sev. | Where | Problem | Fix |
|---|---|---|---|---|
| E1 | medium | `stream.rs:635-644`, launch flags `structured.rs:1262-1270` | Thinking text is always empty (seq 10, 30: length 0): Opus 5.5 defaults to omitted display, so thinking rows can never expand | Opt-in "Show thinking summaries": `--thinking-display summarized` (what SDK 0.3.330 passes for `thinking.display`, `sdk.mjs`; hidden in `--help`, verify), or `set_max_thinking_tokens {thinking_display}` mid-chat |
| E2 | medium | `structured.rs:850-864`; `InteractionCard.svelte:238-291` | The CLI's `title`, `display_name`, `description`, `decision_reason_type`, `requires_user_interaction`, `matched_ask_rule`, `plugin` are dropped; `decisionReason`/`blockedPath` are stored but not shown: the card says only "Read", not why it asks | Copy the cleaned fields; use `title`/`description` as the card text (the SDK says to); show the reason and the blocked path |
| E3 | medium | `stream.rs:801-818` | `content_block_start` (tool_use) and `input_json_delta` are ignored: a long Write or Edit input streams for minutes with no row | Open the tool row at block start with the name; show bytes received |
| E4 | low | `structured.rs:1756-1769` | Picking "Default model" while the process runs never reaches the CLI (`(Some(p), Some(m))` only); the chip shows Default, the CLI keeps the old model | Send `set_model` without `model` (or `"default"`), as `setModel(undefined)` does |
| E5 | low | `stream.rs:402-406`, `KNOWN_QUIET` | Every chat start stores `warning unknownMessage` for `command_lifecycle` (seq 7), a 2.1.330 frame for uuid-stamped messages (`msg_lifecycle_v1` capability) | Map it to the queued/started/cancelled state of `UserItem`, or list it as known |
| E6 | low | `chat/composer.ts:169-171`, `ChatHeader.svelte:31` | Any reported mode outside the three shows as "Default" (`auto`, `dontAsk`, `bypassPermissions`) | Show the reported mode as is; part of item 1 |
| E7 | low | `TailRow.svelte:34-44` | The Working timer restarts whenever the row re-mounts (after every tool or card), not from the turn start | Count from the turn's `userPrompt` ts |
| E8 | low | `components/chat/rows/ToolRow.svelte:47` | A tool waiting for approval shimmers as "running" above its card | Link card and tool by `toolUseId`; "Waiting for approval" |
| E9 | low | `structured.rs:765-799` | Other `initialize` fields are dropped: `agents`, `available_output_styles`, `fast_mode_state`, and the wrapper's `pending_permission_requests` (needed after a transport gap) | Keep them for the extensions view (user item 7) and for re-attach |
| E10 | low | `stream.rs:121-140` | 2.1.330 tools (`Workflow`, `Skill`, `SendMessage`, `ScheduleWakeup`, `Cron*`, `EnterWorktree`, `ListAgents`, `RemoteTrigger`, `PushNotification`, `ReportFindings`, `DesignSync`, `SendToProject*`) all map to `other` | Add kinds and summaries (user item 3) |
| E11 | low | `stream.rs:414-460`, `sessions.rs:215-298` | `system/init` is re-sent every turn and stored in full (4-6 KB each; `commandsChanged` 30 KB per process) | Store init once per process, later only when it changed |

## To verify with the real CLI (one short signed-in spike)

1. A `Bash` card: which `permission_suggestions` destinations 2.1.330 sends (item 2).
2. `initialize` response: `models` rows for the user's plan (Fable present? description text), `agents`, `pending_permission_requests` (items 4, E9).
3. `apply_flag_settings {effortLevel}` and `{ultracode: true}` accepted over raw stream-json, and when they apply; `get_settings` `applied.effort` (items 5, 6).
4. `system/thinking_tokens` frames and `message_delta` usage arrive with `--include-partial-messages` (item 8).
5. `--thinking-display summarized` accepted by `claude -p` 2.1.330 (E1).
6. `--permission-mode auto` under `--permission-prompt-tool stdio`: what still reaches `can_use_tool`; `set_permission_mode auto` mid-chat (item 1).
7. `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` frames in `-p` (item 7).

## Sources

- `docs:permission-modes` (https://code.claude.com/docs/en/permission-modes): modes, `-p` default Manual, auto in `-p`, bypass enablement and its first-launch dialog.
- `docs:permissions` (https://code.claude.com/docs/en/permissions): which approvals are permanent.
- `docs:model-config` (https://code.claude.com/docs/en/model-config): aliases incl. `fable`, Fable and usage credits in `-p`, effort resolution, ultracode, thinking display.
- `docs:settings-reference` (https://code.claude.com/docs/en/settings-reference#showthinkingsummaries).
- `docs:agent-sdk__typescript` (https://code.claude.com/docs/en/agent-sdk/typescript): Query methods, applyFlagSettings, SDKControlInitializeResponse, ModelInfo, SDKThinkingTokensMessage, SDKSessionStateChangedMessage, Usage.
- `docs:agent-sdk__user-input` (https://code.claude.com/docs/en/agent-sdk/user-input): "Approve and remember".
- `sdk:` `@anthropic-ai/claude-agent-sdk@0.3.330` `sdk.mjs` (control subtypes `apply_flag_settings`, `get_settings`, `list_permission_rules`, `set_max_thinking_tokens {thinking_display}`; launch flags `--thinking-display`, `--allow-dangerously-skip-permissions`; the `can_use_tool` field list) and `sdk.d.ts` (`PermissionUpdateDestination`, `ModelInfo`, init `effort`).
- Brief §3 (constraint 7), §A.2, §A.10; `docs/research/verification-2026-11-22/amendments.md` (§3.4, §3.7 SET-58/59 and CLM-17, §A.13, CLO-70).
