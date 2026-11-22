# Protocol ground truth: stream-json and the control protocol of Claude Code 2.1.330

Date: 2026-11-22. Scope: the wire protocol between Dardanus and `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio` (ADR 0008), compared with `crates/dardanus-adapter-claude/src/{stream,structured,plugin,mapper,adapter,env}.rs`, `apps/desktop/src-tauri/src/sessions.rs`, `crates/fake-claude/src/chat.rs` and `docs/design/chat-structured.md` §2, §3, §7.

No real `claude` was started for this report. Sources:

| Tag | Source |
|---|---|
| TS | cached `pages/agent-sdk__typescript.md` (`%LOCALAPPDATA%\Dardanus-dev\research\docs-2026-11-22\pages\`), line numbers given |
| PY, HL, PM, MC, PR, UI, SO, SE, FC, TD, CT, CLI, SR, SESS | cached `agent-sdk__python.md`, `headless.md`, `permission-modes.md`, `model-config.md`, `agent-sdk__permissions.md`, `agent-sdk__user-input.md`, `agent-sdk__streaming-output.md`, `agent-sdk__sessions.md`, `agent-sdk__file-checkpointing.md`, `agent-sdk__todo-tracking.md`, `agent-sdk__cost-tracking.md`, `cli-reference.md`, `settings-reference.md`, `sessions.md` |
| HELP | cached `help-2.1.330/claude_help.txt` |
| DTS | `sdk.d.ts` of `@anthropic-ai/claude-agent-sdk@0.3.330`, whose `package.json` pins `claudeCodeVersion: "2.1.330"`: the typings of this exact CLI. Tarball https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-0.3.330.tgz (sha512 equals the registry integrity). Also `sdk-tools.d.ts` (TOOLS) and the minified `sdk.mjs` (MJS), read as text, never executed |
| PYSRC | `claude-agent-sdk` 0.2.187 sdist, https://files.pythonhosted.org/packages/e1/fd/72c481967f99402b63c5c31b4ecc96cdfca2faab922ddff69a214985e6ed/claude_agent_sdk-0.2.187.tar.gz (sha256 40558f13…ae21): `_internal/query.py`, `_internal/transport/subprocess_cli.py`, `_internal/message_parser.py`, read as text |
| REAL | the one real structured chat in `%LOCALAPPDATA%\Dardanus-dev\db\dardanus.sqlite` (CLI 2.1.330, `claude-opus-5-5`, 1 process, 2 turns, 1 approval). Only kinds, keys, counts, ids, option kinds and text lengths were read |
| B2 | `docs/research/verification-2026-11-22/headless.md` |

Directions: **C→H** is the CLI writing to Dardanus (stdout), **H→C** is Dardanus writing to the CLI (stdin). "Verified" means seen in REAL.

## 0. Key facts

1. **`system/init` is per turn, not per process** (DTS:6617 "emits at the start of each turn"; REAL seq 8 and 21 in one process). It comes only after a user message, so before the first message only the `initialize` response exists.
2. **Thinking text is omitted on Opus 5.5** (REAL: both `thinking` blocks have empty text, `redacted: false`). The SDKs ask for summaries with the hidden flag `--thinking-display summarized`; live progress comes as `system/thinking_tokens` (estimated tokens), which Dardanus drops.
3. **The `initialize` response carries the model catalog** (`models: ModelInfo[]` with `supportedEffortLevels`, `supportsAutoMode`, …; DTS:5010-5081). Dardanus keeps only `commands`, so Fable, per-model effort levels and auto mode availability never reach the UI.
4. **About 40 H→C control subtypes exist; Dardanus sends 4** (`initialize`, `interrupt`, `set_model`, `set_permission_mode`; DTS:5533). Effort and ultracode change mid-session through `apply_flag_settings`; thinking display through `set_max_thinking_tokens`.
5. **The CLI decides the "always" scopes.** REAL's `can_use_tool` (Read outside the working folders) suggested only `addRules` with destination `session`. Session grants live in the process (SESS:228), so Dardanus's 15-minute idle exit silently drops them.
6. **2.1.330 sends an undocumented top-level `command_lifecycle` frame** per uuid-stamped user message (REAL seq 7; capability `msg_lifecycle_v1`). Dardanus warns `unknownMessage` in every chat.
7. Verified in REAL: `--permission-prompt-tool stdio` makes Dardanus the permission host; `allow` + `updatedInput` is accepted; `set_permission_mode` answers success and emits `system/status` with `permissionMode`; `origin` and `uuid` on user messages are accepted; closing stdin while idle exits 0; `rate_limit_event.resetsAt` is in seconds.

## 1. Protocol reference

### 1.1 Launch

Flags (H = hidden from HELP but passed by the SDK that bundles 2.1.330, so accepted by it):

| Flag | Meaning | Source | Dardanus |
|---|---|---|---|
| `-p` | print mode. Both SDKs omit it and pass only the stream-json formats | MJS argv builder; PYSRC `subprocess_cli.py:523,742` | passed |
| `--input-format stream-json --output-format stream-json --verbose` | NDJSON both ways | CLI:103,114 | passed |
| `--include-partial-messages` | `stream_event` frames, main thread only | CLI:102; TS:2192-2196 | passed |
| `--permission-prompt-tool stdio` (H; TS SDK writes `--permission-prompt-tool=stdio`) | the host answers `can_use_tool` control requests | MJS; REAL | passed, verified |
| `--permission-mode` | `default` (alias `manual`), `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions` | HELP:150-153; CLI:115 | 3 of 6 (`adapter.rs:940`) |
| `--allow-dangerously-skip-permissions` | adds `bypassPermissions` to the selectable modes without starting in it; required before `set_permission_mode bypassPermissions` | CLI:66; PM:690,702; PR:347 | forbidden (`structured.rs:66-72`) |
| `--dangerously-skip-permissions` | same as `--permission-mode bypassPermissions` | CLI:83 | forbidden |
| `--model` | alias (`default`, `best`, `fable`, `opus`, `sonnet`, `haiku`, `opusplan`, `opus[1m]`, `sonnet[1m]`) or full id | MC:26-60 | when the chat has one |
| `--effort` | `low`…`max`, or `ultracode` (xhigh plus ultracode, 2.1.203+) | CLI:89; MC:690-709 | at launch only |
| `--thinking adaptive\|disabled`, `--max-thinking-tokens N`, `--thinking-display summarized\|omitted` (all H) | thinking mode and display; on Opus 4.7+ the API default display is `omitted` (TS:5495) | MJS argv; PYSRC `subprocess_cli.py:705-724` | not passed |
| `--replay-user-messages` | echo stdin user messages with `isReplay: true` | CLI:126 | not passed |
| `--forward-subagent-text` | subagent text and thinking as messages with `parent_tool_use_id`, all depths | CLI:96; HL:224-249 | not passed |
| `--include-hook-events` | `system/hook_*` frames | CLI:101 | not passed |
| `--prompt-suggestions` | `prompt_suggestion` after turns | CLI:121 | not passed |
| `--session-id <uuid>` | the conversation id | CLI:130 | first launch |
| `--resume <id\|name\|absolute .jsonl path>` | resume; an id is searched in every project of this config dir | CLI:128 | later launches (id) |
| `--fork-session` | resume into a new id; session grants are not carried | CLI:95; SESS:228 | no |
| `--resume-session-at <msg uuid>`, `--resume-drops-turn <uuid>` (H) | truncating resume | TS:592-593 | no |
| `-n/--name` | session display name (`/resume`, `--resume <name>`) | CLI:111 | no |
| `--mcp-config`, `--strict-mcp-config` | MCP servers; `-p` waits up to `MCP_TIMEOUT` (30 s) for pending ones | CLI:108,133 | no |
| `--add-dir`, `--agents`, `--agent`, `--fallback-model`, `--max-turns`, `--max-budget-usd` | | CLI:62-65,94,106-107 | no |
| `--await-initialize` (H) | the CLI reads `initialize` before plugin work; `plugins` and `mcpServers` may then come in it (keeps credentials off the command line) | DTS:4992-4996 | no |
| `--permission-prompts none`, `--bare`, `--no-session-persistence` | | | forbidden, correct |

Environment the SDKs set (MJS `Pt.*` assignments; PYSRC `subprocess_cli.py:759-821`): `CLAUDE_CODE_ENTRYPOINT=sdk-ts|sdk-py`, `CLAUDE_AGENT_SDK_VERSION`, `CLAUDE_CODE_SDK_READS_SESSION_STATE=1` (session-state frames tagged `sdk_host_only`), `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` (with `enableFileCheckpointing`), `CLAUDE_CODE_QUESTION_PREVIEW_FORMAT=markdown|html` (AskUserQuestion previews). Others relevant here: `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` (TS:5932), `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` (TS:2062), `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` and `CLAUDE_CODE_ENABLE_TASKS=0` (TD:13-30). Dardanus sets only `CLAUDE_CODE_STARTUP_FAILURE_RESULTS` (`structured.rs:76`) and must keep never setting `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_AGENT_SDK_*` (spec §1).

Framing: one JSON object per line, LF-terminated, no blank lines (B2 SDK-74). Either side may send `{"type":"keep_alive"}` at any time; receivers ignore it (DTS:5837-5841). Unknown types and subtypes must be ignored (DTS:5904).

### 1.2 Startup and turn sequence (REAL, times from the start)

| ms | Dir | Frame |
|---|---|---|
| 218 | | process spawned |
| ~220 | H→C | `control_request {subtype:"initialize"}` (nothing else) |
| 1044 | C→H | `control_response success` to initialize: 96 `commands` (the rest of the payload is discarded by Dardanus) |
| 1045 | H→C | `user` (`origin:{kind:"human"}`, `uuid`) |
| 1076 | C→H | `command_lifecycle` (undocumented, see §1.4) |
| 1370 | C→H | `system/init`: `permissionMode: default`, `apiKeySource: none`, 32 tools, 3 MCP servers `pending`, 15 plugins, 22 capabilities |
| 6056-6738 | C→H | stream events, `assistant` (thinking block, empty), `assistant` (text block) |
| 6755 | C→H | `rate_limit_event` (`allowed`, `seven_day`, no `utilization`) |
| 7127 | C→H | `result success` (`num_turns` 1) |
| 28458, 29894 | H→C, C→H | `set_permission_mode` → success, then `system/status {status:null, permissionMode}` (plan, then acceptEdits) |
| 74457 | H→C | second `user` |
| 74629 | C→H | second `system/init`: `acceptEdits`, MCP servers `connected`, 70 tools (35 MCP) |
| 77821 | C→H | `assistant` tool_use `Read` |
| 77995 | C→H | `control_request can_use_tool` (Read, one `session` suggestion, `tool_use_id`, `decision_reason`) |
| 83251 | H→C | `control_response success {behavior:"allow", updatedInput}` |
| 83415 | C→H | `user` tool_result (164 ms after the answer) |
| 91841-95024 | C→H | thinking (empty), text, `result success` (`num_turns` 2) |
| 995040, 995833 | H→C | stdin closed by the idle ceiling; exit code 0 |

Built-in tools in REAL's init (MCP names omitted): `Task`, `AskUserQuestion`, `Bash`, `CronCreate`, `CronDelete`, `CronList`, `DesignSync`, `Edit`, `EnterPlanMode`, `EnterWorktree`, `ExitPlanMode`, `ExitWorktree`, `Glob`, `Grep`, `ListAgents`, `Monitor`, `NotebookEdit`, `PowerShell`, `PushNotification`, `Read`, `RemoteTrigger`, `ReportFindings`, `ScheduleWakeup`, `SendMessage`, `SendToProject`, `SendToProjectContext`, `Skill`, `TaskStop`, `ToolSearch`, `WebSearch`, `Workflow`, `Write` (+ `ListMcpResourcesTool`, `ReadMcpResourceTool`, `ReadMcpResourceDirTool` once MCP connected). No `TodoWrite`, `TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet`; the subagent tool is named `Task`.

### 1.3 H→C: user message (`SDKUserMessage`, TS:1773-1837, DTS:6984-7087)

| Field | Notes |
|---|---|
| `type: "user"`, `message: {role:"user", content}` | `content`: string or blocks: `text`; `image` `{source:{type:"base64", media_type, data}}`; `document` (base64 PDF or `{type:"text", media_type:"text/plain", data}`) |
| `parent_tool_use_id: null` | required in the type |
| `uuid` | echoed as `user_message_uuid(s)` on the first reply frame, every `thinking_tokens` frame and the result (TS:2000-2036); keys interrupt receipts, `cancel_async_message`, `rewind_files`, `command_lifecycle` |
| `origin: {kind:"human"}` | typed text. Without it the `ultracode` keyword and other human-only checks reject the message (TS:2531; DTS:5909 "absent origin … fails closed"). Hosts may set only `human` and `task-notification`+`scheduled-trigger` (TS:2520-2527) |
| `isSynthetic: true` + `client_composed: true`, no `origin` | text the user did not write (origin becomes `unclassified`) |
| `client_composed: true` | no `@path` expansion, no slash-command dispatch, no turn-start attachments (DTS:7041) |
| `pasted_content[]`, `inline_pastes[]` | pastes |
| `priority` | `next` (default): read **in the running turn** after its current tool calls; `later`: held for a new turn; `now` + human origin: background what can move, else interrupt (TS:1809-1813; capability `interrupt_send_now_v1`) |
| `shouldQuery: false` | append without starting a turn |
| `session_id` | optional (the TS SDK sends `""`) |

Slash commands are plain text starting with `/` (for example `/compact`, `/clear`, `/context`, `/usage`, `/effort high`, `/model fable`); `/effort` in `-p` applies to that session only (MC:688). REAL's `initialize.commands` listed 96, including `effort`, `model`, `fast`, `compact`, `context`, `usage`, `mcp`, `goal`, `rename`, `clear`.

```json
{"type":"user","message":{"role":"user","content":[{"type":"text","text":"<typed text>"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"<base64>"}}]},"parent_tool_use_id":null,"uuid":"<uuid>","origin":{"kind":"human"}}
```

### 1.4 C→H: message types

| `type` / `subtype` | Key fields | When | Dardanus (`stream.rs`) |
|---|---|---|---|
| `system/init` | `session_id`, `apiKeySource` (`none`, `ANTHROPIC_API_KEY`, `apiKeyHelper`, `/login managed key`), `claude_code_version`, `cwd`, `model`, `permissionMode`, `tools[]`, `mcp_servers[{name,status,source}]`, `mcp_server_errors[]`, `slash_commands[]`, `terminal_slash_commands[]`, `skills[]`, `agents[]`, `plugins[{name,path,version}]`, `plugin_errors[{plugin,type,message,path,managed_lock}]`, `output_style`, `betas`, `fast_mode_state`, `fast_mode_disabled_reason`, `view_mode`, `capabilities[]`, `effort` (Remote Control only) | start of **each turn** (DTS:6617; HL:268-275; REAL) | `:414-470` → stored `vendorSessionStarted` each turn; skills, agents, errors, source, version dropped |
| `stream_event` | `event`, `parent_tool_use_id` (always null), `ttft_ms` (on message_start), `user_message_uuid(s)` | partial messages, main thread | `:791-819`: only `message_start` and text/thinking deltas |
| `assistant` | `message` (BetaMessage: `id`, `model`, `content` = **one** completed block, `stop_reason: null`, non-final `usage`), `parent_tool_use_id`, `error`, `aborted`, `agent_id`, `subagent_type`, `task_description`, `timestamp`, `request_id`, `supersedes[]`, `context_usage` (for `/context`), `usage_report` (for `/usage`), `user_message_uuid(s)`, `resume_reason` | each non-empty block as it completes, before its `content_block_stop` (SO:99-120; DTS:3903) | `:577-663`; usage, error, blocks; `aborted`, `agent_id`, `supersedes` dropped |
| `user` | `message.content` with `tool_result` blocks (`tool_use_id`, `content`, `is_error`), `tool_use_result` (structured output per tool, TOOLS), `isSynthetic`, `origin`, `agent_id`, `parent_tool_use_id`, `timestamp`; `isReplay` with `--replay-user-messages` | tool results, subagent prompts, synthetic turns | `:752-789`; `tool_use_result` dropped |
| `result` success | `duration_ms`, `duration_api_ms`, `ttft_ms`, `num_turns`, `result`, `is_error`, `api_error_status`, `stop_reason`, `terminal_reason`, `total_cost_usd` (cumulative), `usage` (this turn, main loop only), `modelUsage` (cumulative, all calls), `permission_denials[{tool_name,tool_use_id,tool_input}]`, `queued_turn_count`, `user_message_uuid(s)`, `result_index`, `credential_expires_at`, `fast_mode_state`, `local_command`, `origin`, `deferred_tool_use`, `structured_output` | once per turn (DTS:6360) | `:821-871`; `modelUsage`, thinking tokens, `terminal_reason`, `queued_turn_count`, uuids dropped |
| `result` error | subtypes `error_during_execution`, `error_max_turns`, `error_max_budget_usd`, `error_max_structured_output_retries`; `errors[]`, `startup_failure_reason` (DTS:6597 adds `initialize_not_first`, `managed_settings_not_delivered`, `initialize_fields_not_delivered`), `invalid_config_file` | | `turnFailed` |
| `system/status` | `status: "compacting" \| "requesting" \| null`, `permissionMode`, `compact_result: success\|failed`, `compact_error` | compaction, mode changes (REAL), request in flight | `:471-488`; `requesting`, `compact_result` ignored |
| `system/compact_boundary` | `compact_metadata {trigger, pre_tokens, post_tokens, duration_ms, preserved_segment, preserved_messages}` | after compaction | `:489-504` |
| `system/api_retry` | `attempt`, `max_retries`, `retry_delay_ms`, `error_status`, `error` (category), `no_response {waited_ms, retry_wait_ms}` | before a retry | `:517-529` |
| `system/informational` | `content`, `level` (`info` transcript only, `notice`, `suggestion`, `warning`), `tool_use_id`, `prevent_continuation`, `tag` (`settings_not_in_effect`) | banners, hook feedback | `:530-537` |
| `system/notification` | `key`, `text`, `priority` (`low`…`immediate`), `color`, `timeout_ms` (DTS:6053-6063) | REPL notification queue | `:530-537` reads `content`/`message`: **always empty** |
| `system/permission_denied` | `tool_name`, `tool_use_id`, `agent_id`, `decision_reason_type`, `decision_reason`, `message` | denial without a prompt (rule, mode, classifier) | `:505-516` |
| `system/hook_started\|hook_progress\|hook_response` | `hook_id`, `hook_name`, `hook_event`, `stdout`, `stderr`, `output`, `exit_code`, `outcome` | SessionStart/Setup always; others with `--include-hook-events` | quiet |
| `system/task_started` | `task_id`, `run_id`, `tool_use_id`, `description`, `task_type` (`local_bash`, `local_agent`, `local_workflow`, `mcp_task`, `remote_agent`), `subagent_type`, `workflow_name`, `prompt`, `is_backgrounded`, `spawn_depth`, `parent_task_id`, `skip_transcript`, `ambient` | a task begins (DTS:6792-6838) | quiet |
| `system/task_progress` | `task_id`, `run_id`, `tool_use_id`, `description`, `subagent_type`, `usage {total_tokens, tool_uses, duration_ms}`, `last_tool_name`, `summary` | periodically | quiet |
| `system/task_updated` | `task_id`, `run_id`, `patch {status: pending\|running\|completed\|failed\|killed\|paused, description, end_time, total_paused_ms, error, is_backgrounded}` | state change | quiet |
| `system/task_notification` | `task_id`, `run_id`, `tool_use_id`, `status: completed\|failed\|stopped`, `reason`, `output_file`, `summary`, `usage`, `resource_links`, `ambient` | task ends | quiet |
| `system/background_tasks_changed` | `tasks[{task_id, run_id, task_type, subagent_type, description, parent_task_id, ambient}]`, replace semantics, nothing at startup | membership change | `:545-563`, run/parent ids dropped |
| `system/thinking_tokens` | `estimated_tokens` (running, per block), `estimated_tokens_delta`, `user_message_uuid` | while a thinking block (also redacted or omitted) is produced (DTS:6864-6875) | quiet |
| `system/session_state_changed` | `state: idle\|running\|requires_action`; `idle` is the authoritative turn-over signal | only with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` | not enabled |
| `system/commands_changed` | `commands: SlashCommand[]` (replace) | skills discovered, MCP prompts | `:538-544` |
| `system/plugin_install`, `files_persisted`, `memory_recall {mode, memories[{path,scope,content}]}`, `elicitation_complete {mcp_server_name, elicitation_id}`, `control_request_progress`, `worker_shutting_down`, `mirror_error` | | | quiet |
| `system/model_refusal_fallback` | `original_model`, `fallback_model`, `scope`, `retracted_message_uuids[]`, `refused_user_message_uuid`, `content` | refusal retried on a fallback | unknown → warning |
| `system/model_refusal_no_fallback` | `original_model`, `content`, … | refusal without retry | unknown → warning |
| `system/session_writes_lost` | `error_code: ENOSPC\|EDQUOT`, `lost[]`, `transcript_session_ids[]` | disk full; at exit | unknown → warning |
| `tool_progress` | `tool_use_id`, `tool_name`, `parent_tool_use_id`, `elapsed_time_seconds`, `heartbeat` (every 30 s, main thread), `task_id`, `subagent_type`, `subagent_retry` | long tool calls | quiet |
| `tool_use_summary` | `summary`, `preceding_tool_use_ids[]` | | quiet |
| `rate_limit_event` | `rate_limit_info {status, resetsAt (Unix **seconds**, REAL), rateLimitType (five_hour, seven_day, seven_day_opus, seven_day_sonnet, seven_day_overage_included, overage), utilization (fraction 0-1, PY:1837; absent while allowed, REAL), overageStatus, overageResetsAt, overageDisabledReason, isUsingOverage, overageEnabled, surpassedThreshold, limitScope, errorCode: credits_required, canUserPurchaseCredits, hasChargeableSavedPaymentMethod}` (camelCase on the wire: PYSRC `message_parser.py:362-372`) | rate state changes | `:873-899` |
| `conversation_reset` | `new_conversation_id`, `trigger: clear\|plan_mode_exit\|fresh_session\|onboarding`, `user_message_uuid`, `timestamp` | `/clear`, plan exit with clear | `:373-381` adopts `new_conversation_id` as the resume target |
| `prompt_suggestion`, `auth_status`, `keep_alive` | | | quiet |
| `command_lifecycle` | **undocumented**: not in DTS or either SDK's parser; the interrupt docs mention "a `command_lifecycle` 'cancelled' frame" (DTS:5088). Capability `msg_lifecycle_v1` | ~31 ms after a uuid-stamped user line (REAL) | unknown → warning |
| `control_request`, `control_response`, `control_cancel_request` | §1.6-§1.8 | | `:382-401` |

### 1.5 `stream_event` (SO:75-130; TS:2192-2212)

Raw Messages API streaming events, main thread only:

- `message_start {message:{id, model, usage:{input_tokens, cache_read_input_tokens, cache_creation_input_tokens, output_tokens (placeholder)}}}` with `ttft_ms` on the wrapper.
- `content_block_start {index, content_block}`: `text {text:""}`, `thinking {thinking:"", signature:""}`, `redacted_thinking`, `tool_use {id, name, input:{}}`, `server_tool_use`, `mcp_tool_use`.
- `content_block_delta {index, delta}`: `text_delta.text`, `thinking_delta.thinking`, `signature_delta.signature`, `input_json_delta.partial_json`, `citations_delta`. With omitted display the thinking phase streams pings, which the CLI turns into `system/thinking_tokens` (DTS:6864).
- `content_block_stop {index}`: comes **after** that block's `assistant` message.
- `message_delta {delta:{stop_reason, stop_sequence}, usage:{output_tokens}}`: the real output count of that API response (the `assistant` messages carry only the start placeholder, CT:300-304).
- `message_stop`, `ping`.

A cut stream still ends with `message_stop`; `content_block_stop` is missing for an open tool call (its input is incomplete) and `message_delta` may be missing (SO:122-130).

### 1.6 Control envelope (DTS:424-475, 5522-5582, 4204-4212)

```json
{"type":"control_request","request_id":"<chosen by the sender>","request":{"subtype":"<subtype>", "...": "..."}}
{"type":"control_response","response":{"subtype":"success","request_id":"<same>","response":{}}}
{"type":"control_response","response":{"subtype":"error","request_id":"<same>","error":"<text>","error_code":"<optional, e.g. unsupported_request>"}}
{"type":"control_cancel_request","request_id":"<a request the sender originated>"}
```

Either side sends requests on the same stream. Exactly one response per request (a few types document none); requesters ignore unknown ids. A `control_cancel_request` gets no reply; the sender stops waiting and ignores a late response. A success `initialize` response wrapper also carries `pending_permission_requests[]`, `pending_user_dialog_requests[]` and `pending_elicitation_requests[]` (always present on 2.1.268+ for the first two).

### 1.7 C→H control requests

**`can_use_tool`** (DTS:5287-5348; TS:1392-1439):

| Field | Notes |
|---|---|
| `tool_name`, `input`, `tool_use_id` | always |
| `permission_suggestions: PermissionUpdate[]` | the CLI's "don't ask again" options (REAL: one `addRules` `Read(<path>/**)` with `session`) |
| `blocked_path` | the path that triggered the ask, when applicable (absent in REAL's Read ask) |
| `decision_reason`, `decision_reason_type` (`rule`, `mode`, `subcommandResults`, `permissionPromptTool`, `hook`, `asyncAgent`, `sandboxOverride`, `workingDir`, `safetyCheck`, `classifier`, `other`), `classifier_approvable`, `matched_ask_rule {source, tool_name, rule_content}` | why it asks; may carry ANSI escapes |
| `suppress_always_allow_rule`, `default_to_no` | **snake_case on the wire** (the TS SDK maps them to `suppressAlwaysAllowRule`, `defaultToNo`; MJS) |
| `title`, `display_name`, `description` | permission-display copy (also from an MCP server's `_meta['anthropic/permissionDisplay']`) |
| `agent_id` | the subagent, when inside one |
| `mcp_server {name, source}` | provenance for `mcp__*` tools; trust `source`, not `name` (TS:5249-5271) |
| `requires_user_interaction` | the card is the interaction surface; no one-tap approve |

Answer with a success `control_response` whose `response` is a `PermissionResult` (DTS:2722-2735; TS:1441-1461):

```json
{"behavior":"allow","updatedInput":{"<original or edited input>":"..."},"updatedPermissions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"npm test:*"}],"behavior":"allow","destination":"localSettings"}],"toolUseID":"<tool_use_id>","decisionClassification":"user_permanent"}
{"behavior":"deny","message":"<shown to Claude>","interrupt":false,"toolUseID":"<tool_use_id>","decisionClassification":"user_reject"}
```

`updatedInput` was required before 2.1.207 (UI:213); `updatedPermissions` holds at most 4096 items (TS:1461); `toolUseID` is added by the TS SDK on every answer, the Python SDK omits it; `decisionClassification` is `user_temporary`, `user_permanent` or `user_reject`; `interrupt: true` on a deny also ends the turn. A prompt never times out on the CLI side (TS:1437).

`PermissionUpdate` (TS:5076-5141; DTS:2741-2770):

| `type` | Fields |
|---|---|
| `addRules`, `replaceRules`, `removeRules` | `rules[{toolName, ruleContent?}]`, `behavior: allow\|deny\|ask`, `destination` |
| `setMode` | `mode`, `destination` |
| `addDirectories`, `removeDirectories` | `directories[]`, `destination` |

Destinations: `session` (this process only), `localSettings` (`.claude/settings.local.json`), `projectSettings` (`.claude/settings.json`), `userSettings` (`~/.claude/settings.json`, i.e. the profile's config dir), `cliArg`. The protocol accepts any update from the host; nothing restricts the host to the suggestions.

**Other C→H requests:**

| Subtype | When | What the host does |
|---|---|---|
| `elicitation {mcp_server_name, message, mode: form\|url, url, elicitation_id, requested_schema, property_order, title, display_name, description}` | an MCP server asks and no Elicitation hook settled it | answer `{action: "accept"\|"decline"\|"cancel", content?}`; the TS SDK answers `{action:"decline"}` without a handler (MJS) |
| `hook_callback {callback_id, input, tool_use_id}` | only for hooks registered in `initialize` | hook output JSON |
| `mcp_message {server_name, message}` | only for host-hosted SDK MCP servers | `{mcp_response: <JSON-RPC>}` |
| `request_user_dialog {dialog_kind, payload, tool_use_id}` | only kinds declared in `initialize.supportedDialogKinds` | never answer an undeclared kind; an error reply is discarded (DTS:5557-5571) |
| `oauth_token_refresh`, `host_auth_token_refresh`, `remote_control_work_secret`, `remote_tool_call`…, `ui_*` | SDK hosts that registered those callbacks | Dardanus must never answer token requests (constraint 2); an error is right |

### 1.8 H→C control requests (DTS:4177-5676; TS:648-735; MJS request builders)

| Subtype | Request fields | Success `response` | Notes | Dardanus |
|---|---|---|---|---|
| `initialize` | `hooks`, `sdkMcpServers`, `sdkMcpServerConfigs`, `agents`, `title`, `skills`, `promptSuggestions`, `agentProgressSummaries`, `forwardSubagentText`, `supportedDialogKinds`, `perTaskStopAffordance`, `jsonSchema`, `systemPrompt`, `appendSystemPrompt`, `planModeInstructions`, `toolAliases`, `excludeDynamicSections`, `plugins`/`mcpServers` (only with `--await-initialize`) | `commands: SlashCommand[] {name, description, argumentHint, aliases, builtin}`, `agents: AgentInfo[] {name, description, model}`, `output_style`, `available_output_styles[]`, `models: ModelInfo[] {value, resolvedModel, displayName, description, supportsEffort, supportedEffortLevels, supportsAdaptiveThinking, supportsFastMode, supportsAutoMode}`, `account {email, organization, subscriptionType, tokenSource, apiKeySource, apiProvider}`, `fast_mode_state`, `fast_mode_disabled_reason`, `claude_code_version`, `hooks_applied`, `plugins_applied`, `mcp_servers_applied` | send first; a repeated initialize re-delivers pending prompts and is followed by a `background_tasks_changed` snapshot | `{subtype}` only; reads `commands`, `account.apiKeySource` |
| `interrupt` | `cancel_queued` (`interrupt_cancel_queued_v1`) | receipt `{still_queued[], cancelled[]}` (`interrupt_receipt_v1`), written before the interrupted turn's result | turn ends `error_during_execution`, `terminal_reason` `aborted_streaming`/`aborted_tools` (PY:672-674) | plain |
| `set_permission_mode` | `mode` | `{}` | `bypassPermissions` only if launched with an enabling flag; `auto` fails with `Cannot set permission mode to auto: auto mode unavailable for this model` (PR:351-360); emits `system/status {permissionMode}` (REAL) | 3 modes |
| `set_model` | `model` (string, `null` or `"default"` resets) | `{}` | applies from the next model call, mid-turn too (TS:781); an `auto` session drops to `default` if the model lacks auto | only non-null |
| `set_max_thinking_tokens` | `max_thinking_tokens` (number, null resets, omitted keeps), `thinking_display: summarized\|omitted\|highlights\|null` | `{}` | `highlights` errors outside hosted sessions (DTS:5619-5628) | no |
| `apply_flag_settings` | `settings` (shallow merge; `null` clears a key) | `{}` | next turn: `ultracode`, `permissions`, `hooks`, `skillOverrides`, `fastMode`, `agent`; current turn: `model`; by next turn: `effortLevel` (`low`…`max`, or `"ultracode"` = xhigh + ultracode); `effortLevel: null` returns to the model default (TS:774-799) | no |
| `update_settings` | `source: localSettings\|userSettings`, `settings` | `{}` | `localSettings` takes `outputStyle` only; `userSettings` takes `effortLevel` only (saved per model, `max` not saved) | no |
| `get_settings` | | effective and per-source settings; `applied.effort` is the effort the next message uses (DTS:6687) | shape untyped | no |
| `list_permission_rules` | | `{state:{rules[], workspaceDirectories[], originalCwd, managedOnly, errors[], withheld}}` | what `/permissions` lists, with sources and session grants | no |
| `mcp_status` | `liveReply` | `{mcpServers: McpServerStatus[]}`, each `{name, status: connected\|failed\|needs-auth\|pending\|disabled, serverInfo, error, config, scope, source, tools[{name, description, annotations, _meta}]}` (TS:5275-5309; PY:1498-1505; MJS reads `.response.mcpServers`) | | no |
| `mcp_toggle` | `serverName`, `enabled` | `{}` | disabling removes the tools | no |
| `mcp_reconnect` | `serverName` | `{}` | | no |
| `mcp_set_servers` | `servers: Record<name, stdio\|sse\|http\|sdk config>` | `{added[], removed[], errors{}}` | replaces the servers earlier calls added (TS:5546-5574) | no |
| `mcp_call` | `tool`, `arguments`, `check_permissions`, `result_not_for_model`, `timeout_ms`, staging fields | tool result | calls an MCP tool with no model turn; `check_permissions` routes asks to `can_use_tool` (capabilities `mcp_call_*_v1`) | no |
| `mcp_read_resource` | `serverName`, `uri` (`ui://` only) | `{contents[{uri, mimeType, text, blob, _meta}]}` | MCP Apps widgets; untrusted HTML | no |
| `get_context_usage` | `detail: full\|summary` | `{categories[{id, name, tokens, kind}], totalTokens, maxTokens, percentage, model, memoryFiles[], mcpTools[], mcpInstructions[], agents[], skills{totalSkills, includedSkills, tokens, skillFrontmatter[{name, source, pluginName, pluginId, path, tokens}]}, autoCompactThreshold, isAutoCompactEnabled, messageBreakdown, apiUsage}` | `full` makes token-count API calls (unbilled on the Anthropic API); `summary` none (TS:962-1102) | no |
| `get_usage` | `skip_behaviors` | `{session{total_cost_usd, total_api_duration_ms, total_duration_ms, total_lines_added, total_lines_removed, model_usage}, subscription_type, rate_limits_available, rate_limits{five_hour, seven_day, seven_day_oauth_apps, seven_day_opus, seven_day_sonnet: {utilization 0-100, resets_at}, model_scoped[{display_name, …}], extra_usage}, behaviors}` | the CLI calls the claude.ai usage endpoint; experimental | no |
| `get_session_cost`, `get_binary_version`, `list_models` | | text, version, catalog | `list_models` is for remote clients | no |
| `read_file` | `path`, `max_bytes` (1 MB default, 10 MB max), `encoding: utf-8\|base64` | `{contents, absPath, truncated, encoding, lossy}` | working folders only, Read deny rules apply | no |
| `file_suggestions` | `query` | the TUI's fuzzy `@` matches | | no |
| `seed_read_state` | `path`, `mtime` (ms) | `{}` | mark a file as read for Edit | no |
| `rewind_files` | `user_message_id`, `dry_run` | `{canRewind, error, filesChanged[], insertions, deletions, skippedLinks}` | needs `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` in `-p` (SR:2529) | no |
| `reload_plugins` | `hold_on_cache_impact`, `add_plugins[{type:"local", path, skipMcpDiscovery}]`, `refuse_if_busy` | `{commands, agents, plugins[{name, path, source, version}], mcpServers, error_count, held, cache_impact}` | | no |
| `reload_skills`, `reload_output_styles` | | `{skills: SlashCommand[]}`, `{available_output_styles[]}` | | no |
| `register_repo_root` | `directory`, `reload_claude_md`, `reload_plugins`, `reload_skills` | | strict subfolder of a working folder | no |
| `rename_session` | `title`, `source: host`, `session_id` | `{}` | the CLI's own title (`/resume`) | no |
| `stop_task` | `task_id` | `{}` | then `task_notification stopped` | no |
| `background_tasks` | `tool_use_id?` | `{backgrounded}` | Ctrl+B | no |
| `get_task_output` | `task_id` (shell or Monitor) | `{output (last 8 KiB), total_bytes, truncated}` | read-only, no model turn | no |
| `cancel_async_message` | `message_uuid` | `{cancelled}` | withdraw a queued message | no |
| `get_hooks_listing` | | the `/hooks` listing | | no |
| `set_has_subscribers`, `set_color` | | `{}` | | no |

Present in `sdk.mjs` 0.3.330 but not in the public typings (do not build on them; several conflict with the hard constraints): `claude_authenticate`, `claude_oauth_callback`, `claude_oauth_wait_for_completion` (constraint 2: never), `set_cwd {trust_accepted}` and the `workspaceTrust` initialize field (constraint 10: never), `remote_control`, `submit_feedback`, `submit_survey_feedback`, `message_rated` (constraint 12), `ultrareview_launch` (cloud), `side_question` (`/btw`), `generate_session_title`, `export_conversation`, `get_plan`, `get_status`, `get_skills_dialog`, `get_memory_dialog`, `get_sandbox_dialog`, `get_chrome_browsers`, `select_chrome_browser`, `set_chrome_browser_hints`, `get_chrome_dialog`, `mcp_authenticate`, `mcp_oauth_callback_url`, `mcp_clear_auth`, `set_mcp_permission_mode_override` (documented as a TS method, TS:737-751), `channel_enable`, `claim_session`, `set_prompt_suggestions_paused`, and `set_permission_mode`'s `answers_bypass_switch_back`.

### 1.9 Capabilities reported by REAL

`interrupt_receipt_v1`, `interrupt_cancel_queued_v1`, `interrupt_send_now_v1`, `interrupt_requeue_taken_v1`, `msg_lifecycle_v1`, `request_marker_lists_v1`, `ask_user_question_unanswered_v1` (an AskUserQuestion answer may set `annotations[question].unanswered: skipped|replied_in_chat|dismissed`), `lifecycle_wakeup_source_v1`, `sdk_mcp_tools_list_changed`, `sdk_mcp_manifests`, `mcp_read_resource_v1`, `mcp_tool_ui_meta_v1`, `ui_surface_v1`, `mcp_call_result_not_for_model_v1`, `mcp_call_check_permissions_v1`, `voice_call_talk_line_v1`, `withdrawn_files_note_v2`, `withdrawn_tools_v1`, `ui_pane_widget_v1`, `reload_plugins_refuse_if_busy_v1`, `get_usage_detached_v1`, `silent_resend_files_v1`. Meanings beyond DTS:6698 and TS:2172-2177 are undocumented.

### 1.10 Sessions, resume and fork

- Transcript: `<CLAUDE_CONFIG_DIR>\projects\<cwd with non-alphanumerics as ->\<session-id>.jsonl` (SESS:263-265). `--resume <id>` searches every project of that config dir (CLI:128); an absolute `.jsonl` path works too; moving the file into another config dir's `projects\` also works (SE:392-402).
- A resume restores history, model, agent and goal, not session permission grants and not background Bash or Monitor tasks (SESS:45-56, :228). `-p` resumes start in Manual unless `--permission-mode` is passed (PM:63-101).
- `total_cost_usd` and `modelUsage` continue from the transcript's saved totals after a resume; `/clear` restarts them (CT:56-75).
- `conversation_reset`: TS says "mount an empty transcript under `new_conversation_id`" (TS:6036-6060); PY says it is "not the `session_id` of subsequent messages; read that from the next message" (PY:1843-1859). The per-turn init carries the id either way.
- Plan-mode resume in `-p` needs `--permission-prompt-tool` and no `--permission-mode` (B2 SDK-53).

### 1.11 Permission modes (PM:13-133, 327-357, 651-736; PR:11-78)

- Evaluation order: hooks, deny rules, ask rules (ask rules and `requiresUserInteraction` tools always reach the host, even in bypass), mode, allow rules, then `can_use_tool`. `dontAsk` denies instead of asking.
- `bypassPermissions`: needs an enabling launch flag or `permissions.defaultMode` from user, `--settings` or managed settings (project files cannot set it); no dialog in `-p`; managed `permissions.disableBypassPermissionsMode: "disable"` blocks it; refused as root on Unix and with `--restricted`. Explicit ask rules, critical-path `rm`, connector tools set to ask and AskUserQuestion still reach the host.
- `auto`: classifier mode, available on all plans for Opus 4.6+, Sonnet 4.6+, Haiku 5.5 and Fable (`ModelInfo.supportsAutoMode`); managed `disableAutoMode` blocks it; `-p` never starts in it by default.

### 1.12 Tokens, thinking and cost

| Need | Field |
|---|---|
| Live thinking progress | `system/thinking_tokens.estimated_tokens` / `_delta` (approximate) |
| Output of one API call | `stream_event message_delta.usage.output_tokens` |
| This turn, main loop | `result.usage` incl. `output_tokens_details.thinking_tokens` (TS:5428-5433) |
| Whole run incl. subagents, compaction, classifier | `result.modelUsage[model] {inputTokens, outputTokens, thinkingTokens, cacheReadInputTokens, cacheCreationInputTokens, webSearchRequests, costUSD, contextWindow, maxOutputTokens, canonicalModel, provider, costBasis}`, cumulative (TS:5355-5382) |
| Per subagent | `tool_use_result` of the Agent call (`AgentOutput.totalTokens`, `usage`, `toolStats`; TOOLS:102-150) and `task_progress.usage` |
| Context window | `get_context_usage` (`totalTokens`, `maxTokens`, `percentage`) |
| Not usable | `assistant.message.usage.output_tokens` (start placeholder, CT:300-304) |

Billing notes: in `-p` a Fable request that bills to usage credits is billed without the interactive consent prompt (MC:117-119; amendments CLN-23); fast mode on subscriptions bills usage credits (cli-features.md A-rows).

## 2. Mismatches

Severity: **high** = user-visible in normal use or user-reported; **medium** = narrower trigger or safety relevance; **low** = cosmetic or rare.

### 2.1 Runtime (`dardanus-adapter-claude`, desktop IPC)

| ID | Sev | Where | Reference | Dardanus | Impact | Fix |
|---|---|---|---|---|---|---|
| P1 | high | `structured.rs:765-799` (`on_initialized`); UI `apps/desktop/src/lib/chat/composer.ts:142` | `initialize` returns `models[]`, `agents[]`, `available_output_styles[]`, `fast_mode_state`, `claude_code_version` | keeps `commands` and `account.apiKeySource`; UI hard-codes `[default, opus, sonnet, haiku]` | no Fable, no per-model effort levels, no auto availability (user report) | emit a `modelsChanged {models}` event (and agents, output styles) from the initialize response; cache per profile; build the model and effort chips from it |
| P2 | high | `structured.rs:53-63`, `:1262-1270`; `plugin.rs:113-121` (`ALLOWED_SETTINGS_KEYS`) | Opus 4.7+ default display `omitted` (TS:5495); SDKs pass `--thinking-display summarized`; `showThinkingSummaries` requests summaries (DTS:10042-10044) | no flag, key not allowed in `--settings` | REAL: thinking rows always empty | pass `--thinking-display summarized` on every launch (verify, Q2) or send `set_max_thinking_tokens {thinking_display:"summarized"}` after init |
| P3 | high | `stream.rs:271` (`KNOWN_QUIET`), `:797-818`, `:850-866` | `system/thinking_tokens`, `message_delta.usage`, `usage.output_tokens_details.thinking_tokens`, `modelUsage` | all dropped | no live thinking token count (user request) | transient `thinkingProgress {messageId?, estimatedTokens, userMessageUuid}` and `outputProgress {messageId, outputTokens}`; add `thinkingTokens` and the `modelUsage` delta to `turnCompleted` |
| P4 | high | `structured.rs:1268-1270`; `adapter.rs:963-967`; no IPC | `apply_flag_settings {effortLevel \| ultracode \| fastMode}` mid-session (TS:774-799) | effort only at launch; `ultracode` passes the check but nothing offers it | cannot change effort, no ultracode (user report) | `session_set_effort(level \| "ultracode" \| null)` → `apply_flag_settings`; read back with `get_settings` (Q4) |
| P5 | high | `adapter.rs:940`; `structured.rs:66-72` | 6 modes; bypass via `--allow-dangerously-skip-permissions` + `set_permission_mode` (PM:690-702) | `default`, `acceptEdits`, `plan` only; the enabling flag is forbidden | no bypass and no auto (user report) | `auto` when `supportsAutoMode`; bypass only within constraint 7: a per-chat opt-in in a Dardanus worktree, launch with `--allow-dangerously-skip-permissions`, switch on the user's click, show the policy refusal (Q5) |
| P6 | high | `mapper.rs:6-11`, `:653-700`; `structured.rs:999-1015` (idle exit) | suggestions are the CLI's; `session` grants are per process (SESS:228) | offers exactly the suggestions; REAL got only `session` | "always" is often session-only, and even that ends with the 15-min idle exit or a crash | decision for the lead (mapper rule "nothing is widened"): (a) offer `localSettings`/`userSettings` variants of a suggestion's rules on an explicit click; (b) keep the chat's session grants in Dardanus and re-apply them on the next launch (`--allowedTools <rule>` or `apply_flag_settings {permissions}`); (c) show live rules with `list_permission_rules` |
| P7 | high | `apps/desktop/src/lib/chat/view.ts:36-37`, `:55` | n/a (UI); protocol shows the runtime right: REAL seq 26-27 `interactionAnswered` then `statusChanged working` | `showsProgress` counts any card, answered or not | "agent is thinking" disappears after an approval (user report; bugs-reported.md item 7) | an answered card is not progress; drive the row from `thinkingProgress` too |
| P8 | medium | `stream.rs:414-470`; `structured.rs:584-593`, `:628-632`; spec §2 row 1 | init per turn (DTS:6617) | stores a full `vendorSessionStarted` (96 commands, 32-70 tools) each turn; init's `permissionMode` overwrites a requested mode | event-log growth per turn; mode race (bugs-transport.md BT-04) | store it only when the id or the lists change (else a transient `sessionInfo`); keep requested and reported mode apart |
| P9 | medium | `stream.rs:586-600` | assistant `usage.output_tokens` is a placeholder (CT:300-304) | `usageUpdated.usage.output` from it | REAL: 8, 17, 3 shown against 187 and 1131 in the results | take output from `message_delta` and the result; keep input/cache from `message_start` |
| P10 | medium | `structured.rs:1711-1714`, `:1953-1957`, `:1979-1981` | `priority: next` folds a message into the running turn; `queued_turn_count`; `cancel_queued` (TS:946-960, 1809-1813, 2049-2056) | calls a mid-turn send "queued"; ends the turn at any result; Stop sends a plain interrupt | wrong "queued" state, Stop does not stop queued messages (BT-09) | send `priority` explicitly (default `next` = "add to this turn", `later` = queue); keep the turn open while `queued_turn_count > 0`; Stop with `cancel_queued: true`; read the receipt |
| P11 | medium | `stream.rs:402-406` | `command_lifecycle` exists in 2.1.330 (REAL) | `unknownMessage` warning in every chat | noise in every chat | add to the known set; once its shape is known (Q1), map it to delivery states per `itemId` |
| P12 | medium | `stream.rs:530-537` | `system/notification {key, text, priority, color, timeout_ms}` (DTS:6053-6063) | reads `content`/`message` and `level` | every CLI notification is empty | read `text`, map `priority` to a level, keep `key` for dedupe |
| P13 | medium | `stream.rs:262-285`, `:564-569` | `session_writes_lost`, `model_refusal_fallback`, `model_refusal_no_fallback` | unknown → generic warning | a full disk that loses transcript lines (a later resume misses part of the conversation) looks like noise; refused partial output is not retracted | dedicated warnings; on `model_refusal_fallback` drop the `retracted_message_uuids` items; honour `assistant.supersedes` |
| P14 | medium | `stream.rs:612-662` | one assistant message per **non-empty** block, before that block's `content_block_stop` (SO:99-120) | block index = count of earlier assistant messages with that id | if a block is skipped (empty), final text and deltas get different `blockIndex` and the UI shows a duplicate (risk, Q16) | take the index of the open `content_block_start` when partial messages are on |
| P15 | medium | `structured.rs:76`; `env.rs:151-156` | `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` gives `idle\|running\|requires_action` (amendments, Appendix B step 3) | allowed in `DARDANUS_ADDITIONS` but not set | the working state is inferred from frames and misses background turns | add it to `STREAM_ENV`; use `idle` as the turn-over signal |
| P16 | medium | `stream.rs:134`, `:699-718` | no todo tools on Opus 5.5 by default; opt-in gives `TaskCreate/TaskUpdate/TaskGet/TaskList`, `TodoWrite` only with `CLAUDE_CODE_ENABLE_TASKS=0` (TD:13-30; REAL tools) | maps `TodoWrite` only | the Todos panel never fills | opt in (`CLAUDE_CODE_ENABLE_TODO_TOOLS=1`, today only a user allowlist entry, `env.rs:132`) and map the Task* inputs and outputs (TOOLS:2800-2866, 4192-4230) |
| P17 | medium | `stream.rs:262-285`, `:545-563` | `task_*`, `tool_progress`, `background_tasks_changed.run_id/parent_task_id` | quiet or dropped | no per-command, per-agent or per-workflow progress (user priority 3) | §3.5 |
| P18 | medium | `stream.rs:724-750`, `:752-789` | `tool_use_result` per tool (TOOLS; TS:1829-1837) | dropped; only text is stored | no diffs from Edit (`structuredPatch`, `gitDiff`), no agent stats, no stdout/stderr split, no Read image previews; a WebFetch moved aside (`{detachedToolCall:true}`) shows its placeholder as the result | store bounded structured results per tool kind |
| P19 | medium | `env.rs:115` (`PARENT_MARKERS`) | `-p` checkpoints need `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` (SR:2529) | asserted absent | no rewind of file changes (the TUI has `/rewind`) | move it to `DARDANUS_ADDITIONS` for chats; add `rewind_files` (Q14) |
| P20 | low | `stream.rs:373-381`; `structured.rs:594-596` | `new_conversation_id` vs the next message's `session_id` (§1.10) | adopts `new_conversation_id` as the resume target | after `/clear` and an idle exit, the resume may name an id with no transcript (BT-07) | adopt the id from the next init; resume only to an id with a transcript (Q7) |
| P21 | low | `structured.rs:1756-1769` | `set_model {model:null}` resets | "Default" is applied only at the next start | the default model choice lags | send `model: null` while running |
| P22 | low | `structured.rs:749-760` | `elicitation` requests come when no hook settled them; the TS SDK answers `decline` | error reply | an elicitation the bridge hook misses is lost | serve elicitations on stdin like `can_use_tool` and drop the plugin's `Elicitation` hook (one route, no network endpoint, constraint 11) |
| P23 | low | `structured.rs:842-864` | `title`, `display_name`, `description`, `decision_reason_type`, `classifier_approvable`, `matched_ask_rule`, `requires_user_interaction` | not copied to the card | cards lack the CLI's own wording and the reason class | copy them (cleaned); `requires_user_interaction` disables one-tap approve |
| P24 | low | `stream.rs:58-60` callers (`structured.rs:1900`) | the TS SDK adds `toolUseID` and may add `decisionClassification` | neither | none known | add `toolUseID`; set `decisionClassification` from the option kind |
| P25 | low | `stream.rs:121-140` | 2.1.330 tools `Workflow`, `Skill`, `ScheduleWakeup`, `Cron*`, `SendMessage`, `SendToProject*`, `PushNotification`, `EnterWorktree`/`ExitWorktree`, `ListAgents`, `ReportFindings`, `DesignSync`, `RemoteTrigger`, Task* | all `other` | rows read "used a tool" | kinds `workflow`, `skill`, `schedule`, `message`, `worktree`, `task` |
| P26 | low | `stream.rs:471-488` | `status: "requesting"`, `compact_result: failed`, `compact_error` | ignored | a failed compaction reads as finished | map the failure; use `requesting` for the working row |
| P27 | low | `stream.rs:414-466`, `ChatComposer.svelte:53` | init has no `effort` outside Remote Control (TS:2168) | `effort: null` stored; the chip shows nothing unless the chat set one | the actual effort (Opus 5.5 default `medium`) is never shown | the catalog's default and `get_settings` applied effort |
| P28 | low | `structured.rs:1528-1601` (`finish`), `stream.rs:735` | `toolCallFinished.durationMs` | starts at `tool_use`, so it includes the user's decision time (REAL: 5594 ms for a 164 ms read) | misleading durations | start the clock at the answer for approved calls |

### 2.2 fake-claude (`crates/fake-claude/src/chat.rs`)

| ID | Where | Real 2.1.330 | fake-claude |
|---|---|---|---|
| F1 | `:134`, `:148-150`, `:531-533` | init after each user message, never at startup | at startup by default, and once |
| F2 | `:347-355`, `:580-584` | empty `thinking` (omitted display), `system/thinking_tokens` | summarized thinking text, no `thinking_tokens` |
| F3 | `:213-231` | `command_lifecycle` per uuid-stamped message | none |
| F4 | `:198` | 22 capabilities | `interrupt_receipt_v1` only |
| F5 | `:252-264` | `initialize` with full `models` (`supportedEffortLevels`, …), `agents`, `output_style`, `fast_mode_state`; wrapper `pending_permission_requests` | one model without effort data; no wrapper arrays |
| F6 | `:446-458` | `can_use_tool` with `title`, `display_name`, `description`, `decision_reason_type`, `blocked_path`, `agent_id` | `decision_reason` only |
| F7 | `:265-270`, `:303-320` | interrupt honours `cancel_queued`; the cut block arrives as an `assistant` with `aborted: true`; result `terminal_reason` | flag ignored; the partial block is dropped (the cause of STATUS's "partial text is lost after a reload" may be fake-only) |
| F8 | `:497-527` | result `terminal_reason`, `queued_turn_count`, `user_message_uuid(s)`, full `modelUsage` rows, `usage.output_tokens_details` | partial `modelUsage`, none of the others |
| F9 | none | `rate_limit_event` on turns, `system/status requesting`, `tool_progress` heartbeats, `session_state_changed` with the env | none |
| F10 | `:145` | transcript written lazily (BT-07, to verify) | written at startup |
| F11 | `:178-180`, `:691-706` | tools without `TodoWrite`; subagent tool `Task` | `TodoWrite` scripted; `Agent` |

### 2.3 Spec (`docs/design/chat-structured.md`)

| ID | Where | Correction |
|---|---|---|
| S1 | §1 line 22, §2 line 41 | init comes per turn, after the first user message; "ready at its `system/init`" cannot happen before a send |
| S2 | §2 line 41 | `effort` is absent from init in `-p` |
| S3 | §3 line 72, line 78 | wire names are `suppress_always_allow_rule` and `default_to_no` (the code reads both, `structured.rs:842-846`) |
| S4 | §3 line 79 | add: suggestions decide the "always" scopes; `session` grants end with the process |
| S5 | §7 | items 1, 3, 7 (mode) and 9 (idle) answered by REAL, items 2, 4 and 13 in part (§5) |

## 3. Protocol capabilities Dardanus does not use yet

Writes to stdin are today limited to user actions (spec §1, `structured.rs:18-23`). Read-only queries (`mcp_status`, `get_context_usage {detail:"summary"}`, `list_permission_rules`, `get_settings`, `get_task_output`, `file_suggestions`) send no prompt and change nothing, but they are a new class of writes: decide in an ADR whether they may run on panel open or after each turn, or only on a click. Never use the internal subtypes of §1.8.

1. **Approvals and modes** (user: bypass, always allow): `auto` and `dontAsk` via `--permission-mode`/`set_permission_mode`; bypass per §1.11 within constraint 7; any `PermissionUpdate` destination in `updatedPermissions`; `addDirectories` for out-of-folder reads; `list_permission_rules` for a rules view; deny with `interrupt: true` ("Deny and stop"); AskUserQuestion free text and `response`, `annotations[].unanswered`, previews via `CLAUDE_CODE_QUESTION_PREVIEW_FORMAT`.
2. **Models and reasoning** (Fable, effort, ultracode): `initialize.models`; `set_model` (null resets); `apply_flag_settings {effortLevel | ultracode | fastMode}`; `update_settings {source:"userSettings", settings:{effortLevel}}` for a per-model default; `--effort ultracode` at launch; `--fallback-model`. Before Fable or fast mode, Dardanus must show its own billing note (no consent prompt in `-p`).
3. **Thinking and tokens**: `--thinking-display summarized`, `set_max_thinking_tokens {thinking_display}`; `system/thinking_tokens`; `message_delta.usage`; `result.usage.output_tokens_details.thinking_tokens`; `modelUsage[].thinkingTokens`; `get_context_usage`; `get_usage` (plan windows, `model_scoped` such as Fable).
4. **Live state**: `system/session_state_changed` (env), `system/status requesting`, `tool_progress` heartbeats (elapsed time), `thinking_tokens`, `command_lifecycle`, `queued_turn_count`, interrupt receipts.
5. **Activity visibility** (commands, agents, workflows): `task_started/progress/updated/notification` keyed by `task_id`/`run_id` with `task_type` (`local_bash`, `local_agent`, `local_workflow` + `workflow_name`, `mcp_task`), `parent_task_id`, `spawn_depth`, `is_backgrounded`; `background_tasks_changed`; `get_task_output` (last 8 KiB of a shell or Monitor task); `stop_task` (per-task Stop, declare `perTaskStopAffordance: true` in initialize so an interrupt spares background agents); `background_tasks` (Ctrl+B); `agentProgressSummaries: true` (one-line summaries in `task_progress.summary`, extra model calls); `forwardSubagentText: true` or `--forward-subagent-text` (nested transcripts); `agent_id`/`subagent_type`/`task_description` on messages; `AgentOutput` stats; `--include-hook-events`; `initialize.agents` and `init.agents`.
6. **Previews and the IDE**: `tool_use_result` (Edit `structuredPatch`/`gitDiff`/`originalFile`, Write `type`/`structuredPatch`, Read `text`/`image` (base64, dimensions)/`pdf`/`notebook`/`parts`, Bash `stdout`/`stderr`/`interrupted`); image blocks inside tool results (today only counted); `read_file {encoding:"base64"}`; `file_suggestions` for `@` mentions; `seed_read_state` after edits in Dardanus's editor; `rewind_files` with checkpoints; `register_repo_root`; `mcp_read_resource` for MCP Apps widgets (sandboxed).
7. **Per-chat accounts**: the protocol has no account switch; one process per profile (`CLAUDE_CONFIG_DIR`). Switching a chat's account = end the process, then launch under the new profile with `--resume <absolute path of the old profile's .jsonl>` (optionally `--fork-session`), or copy the `.jsonl` into the new profile's `projects\` first (SE:392-402). Session grants do not carry; `initialize.account.apiKeySource` and init `apiKeySource` are re-checked per launch (Q8).
8. **Built-in browser**: attach a Dardanus browser MCP server at runtime with `mcp_set_servers` (stdio or loopback HTTP) or at launch with `--mcp-config`; or host it in-process as an SDK MCP server (`initialize.sdkMcpServers` + `mcp_message` over stdin/stdout, no port at all); `mcp_call {check_permissions:true}` for UI-triggered tool calls; its tools' asks arrive as `can_use_tool` with `mcp_server.source` `dynamic` or `sdk`. `--chrome` and the Chrome control subtypes are Anthropic's own browser integration, not this.
9. **Skills, MCP, plugins**: `init.skills/plugins/plugin_errors/mcp_servers(source)/mcp_server_errors/agents`, `initialize.commands` (`builtin`, `aliases`), `system/commands_changed`; `mcp_status` (tools, annotations, errors), `mcp_toggle`, `mcp_reconnect`, `mcp_set_servers`; `reload_plugins {add_plugins}` (load a library plugin mid-session), `reload_skills`; `get_context_usage` (per-skill, per-MCP-tool, per-memory-file and per-agent tokens with paths); `get_hooks_listing`; `get_settings`; `initialize.skills` to restrict skills; `initialize.agents` for session agents.
10. **Session**: `rename_session {source:"host"}` when the user renames (and `initialize.title`); `priority: later|now`; `cancel_async_message`; `shouldQuery: false`; `--prompt-suggestions`; `--resume-session-at` (edit and resend from a message); `-n/--name`.

## 4. Open questions only a real CLI run can settle

Each needs a signed-in dev profile through `scripts/clean-env.ps1`; turns are counted against the Phase 0 ceiling.

| # | Question | Minimal check |
|---|---|---|
| Q1 | Shape of `command_lifecycle` (keys, states such as queued/started/cancelled, link to our `uuid`) | log its keys in one short turn; also a second message sent mid-turn |
| Q2 | Does `--thinking-display summarized` (or `showThinkingSummaries: true` in `--settings`, or `set_max_thinking_tokens {thinking_display:"summarized"}`) give thinking text and `thinking_delta`s under `-p` on Opus 5.5 and Fable 5.2; are `thinking_tokens` frames sent in both displays | 1 turn per variant with a reasoning prompt |
| Q3 | `initialize.models` rows: is `fable` listed, with what `displayName`/`description`; is there any usage-credit marker; does a Fable turn in `-p` emit any credit frame | `initialize` only (no turn) for the list; 1 Fable turn only with the user's consent |
| Q4 | `apply_flag_settings {effortLevel}`, `{effortLevel:"ultracode"}`, `{ultracode:true}` answers; how `get_settings` reports the applied effort; whether init ever carries `effort` | control requests, then 1 turn |
| Q5 | `set_permission_mode bypassPermissions` error text without the enabling flag; behaviour with `--allow-dangerously-skip-permissions`; `auto` availability and its error; what init/status report | control requests only |
| Q6 | Session grants after a resume (expected: lost); whether `updatedPermissions` with `localSettings`/`userSettings` writes at once and is used by the next process | 2 short turns around a stop |
| Q7 | After `/clear`: `new_conversation_id` vs the next init's `session_id`; is a transcript written before the next message | `/clear` (local command, no model turn), then 1 turn |
| Q8 | `--resume <absolute .jsonl of profile A>` under profile B: works, where new lines go, with `--fork-session`; trust and `apiKeySource` under B | 1 turn |
| Q9 | Does the CLI send `control_cancel_request` for an open `can_use_tool` on interrupt, or close it otherwise; receipt contents with a queued message; `aborted: true` partial; `terminal_reason` | 1 turn with an approval left open |
| Q10 | Is `system/status {status:"requesting"}` emitted in `-p`; does every status carry `permissionMode` | from the Q1 log |
| Q11 | `session_state_changed` order against `result`; `requires_action` while `can_use_tool` is open | 1 turn with the env set |
| Q12 | `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`: which tools appear on Opus 5.5 and their result shapes | 1 turn |
| Q13 | Image and PDF blocks in user messages: accepted sizes (API image limit vs Dardanus's 10 MiB cap), resizing, the text document block | 1 turn with a small image and a PDF |
| Q14 | `rewind_files` with Dardanus-assigned uuids and the checkpoint env, without `--replay-user-messages` | 2 turns with an edit, then a dry run |
| Q15 | `get_context_usage {detail:"summary"}` latency and absence of API calls; `mcp_status` row shapes | control requests only |
| Q16 | Can an assistant block index diverge from the stream index (empty blocks, server tools, several tool_use blocks) | from the Q1/Q12 logs with deltas kept |
| Q17 | With the plugin's Elicitation hook present, does the CLI still send `elicitation` control requests to a stdio host | a test MCP server that elicits |
| Q18 | `initialize` with `promptSuggestions`, `agentProgressSummaries`, `forwardSubagentText`, `perTaskStopAffordance` from a raw host: `hooks_applied`-style confirmations, effect of `perTaskStopAffordance` on interrupt | `initialize` only, then 1 turn |
| Q19 | `rate_limit_event` near a limit: `utilization`, `surpassedThreshold`, overage fields | passive, when it happens |

## 5. Answers to chat-structured.md §7 from REAL

| §7 item | Answer |
|---|---|
| 1 | Yes: `--permission-prompt-tool stdio` makes Dardanus the host; `can_use_tool` carried `permission_suggestions`, `tool_use_id`, `decision_reason` (no `blocked_path` for this Read); `{behavior:"allow", updatedInput}` was accepted. Wire spellings `default_to_no`, `suppress_always_allow_rule` (DTS) |
| 2 | `initialize` with only `{subtype}` returned `commands` (96) and, as far as Dardanus read, no API-key `apiKeySource`; the other fields are documented (§1.8) but were discarded |
| 3 | Only with a user message, and again every turn |
| 4 | `origin` and `uuid` accepted (the turns ran, `command_lifecycle` followed); images and documents untested |
| 5 | Still open (Q16); REAL's two blocks per message got indexes 0 and 1 |
| 7 | `set_permission_mode` works and emits `system/status` with `permissionMode`; `set_model` and ExitPlanMode untested |
| 9 | Closing stdin while idle ended the process with exit code 0 within a second; open prompts untested |
| 13 | `resetsAt` is Unix seconds, `rateLimitType` camelCase (`seven_day`), `utilization` absent while `allowed` |
| 6, 8, 10-12, 14-16 | Not covered by REAL |
