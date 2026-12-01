# fake-claude

Dev-only test double of the Claude Code CLI at the process boundary. Every adapter test and performance budget in Monolith runs against it, so automated tests never start the real CLI or call a model.

It accepts the flags Monolith passes, answers `--version`, `auth status`, `agents --json`, `mcp login`, `mcp list` and the `plugin` commands Monolith runs, runs the `-p` print mode and its structured chats, which fire the documented hooks, writes a transcript, and shows the sign-in screen or a prompt when it runs in a terminal.

Safety rules it keeps:

- It never calls a model or any network endpoint other than the hook URLs it is configured with.
- It never reads credential files. Sign-in state comes from `FAKE_CLAUDE_AUTH` (with `folder`, from the text `fake-sign-in` its own `auth login` left in `CLAUDE_CONFIG_DIR`).
- It reads only what the command line names: `--settings` and `--plugin-dir`. User, project, local and managed settings are never read. The exceptions are in the launch folder: its `.mcp.json` (the MCP servers it adds) and the entry names of `.claude/skills/` (never their contents).
- It writes only under an explicit `CLAUDE_CONFIG_DIR` (transcripts, the `mcp login` marker `fake-mcp-auth\<name>`, which never holds a token, the library state `fake-library.json`, which never holds a sensitive option's value, the added MCP servers `fake-mcp-servers.json`, which never hold a value, and the cwd's `.mcp.json` for a project-scope server), and a background shell's output file under an explicit `CLAUDE_CODE_TMPDIR`. Without one it reports the default `%USERPROFILE%\.claude` paths but writes nothing there.

Recorded, scrubbed payloads from `fixtures/claude/<version>/` are not replayed yet (see Deferred).

## Commands

| Invocation | Behaviour |
|---|---|
| `--version`, `-v` | Prints `2.1.331 (Claude Code)` (`FAKE_CLAUDE_VERSION` overrides the number). |
| `auth status [--json\|--text]` | JSON by default: `loggedIn`, `authMethod`, `configDirectory`, `loginExpiresAt`, in that order. `configDirectory` is `CLAUDE_CONFIG_DIR`, else `%USERPROFILE%\.claude`. `loginExpiresAt` is an ISO time one year ahead for `claude.ai` and `null` otherwise. Exits 0 when signed in, 1 when not. |
| `agents --json [--all] [--cwd <p>]` | Prints `[]`, or echoes the file named by `FAKE_CLAUDE_AGENTS` verbatim. `--all` and `--cwd` are accepted but not applied. Any option placed before `agents` fails with `error: unknown option '<opt>'`, as in the real CLI. Without `--json`: exit 1 (no agent view). |
| `mcp login [--no-browser] <name>` | A simulated OAuth sign-in to an MCP server of the current set (`FAKE_CLAUDE_MCP` plus the cwd's `.mcp.json`) whose transport is `http`, `sse` or `claudeai-proxy`; see [MCP servers](#mcp-servers). An unknown name exits 1 with `No MCP server found with name: <name>`, a stdio server with `... does not use OAuth`. Options before `mcp` fail with `error: unknown option '<opt>'`, as for `agents`. |
| `plugin list [--json] [--available]` (also `plugins list`) | The plugin installs as a JSON array, pretty-printed, exit 0: none without `FAKE_CLAUDE_EXTENSIONS=rich`, four with it (see [Extension choices](#extension-choices)), plus those of the library state. `--json --available` prints one object, `installed` and `available` (see [Library](#library)). Without `--json`, one id per line (`No plugins installed.` when there are none). `FAKE_CLAUDE_PLUGIN_LIST=refuse` exits 1 with an error on stderr and nothing on stdout; `garbage` prints text that is not JSON and exits 0. Options before `plugin` fail with `error: unknown option '<opt>'`, as for `agents`. Logged as `plugin_list` (`count`, `json`, `available`). |
| `plugin install\|update\|uninstall\|enable\|disable\|configure`, `plugin marketplace add\|list\|remove\|update` (also `plugins ...`, `i`, `remove`, `rm`) | The extension library, see [Library](#library). Nothing is fetched or run. |
| `mcp list` | The current MCP set as text, see [Library](#library). |
| `mcp add-json`, `mcp remove`, `mcp logout` | Servers added and removed by Monolith's library, see [Library MCP servers](#library-mcp-servers). Nothing is started or signed in. |
| `-p` / `--print` | Print mode, see below. |
| no subcommand | A terminal, see below. A positional prompt is not run. |
| `--bg` | Prints an 8-hex short id and exits 0. No background supervisor is simulated. |
| `--fake-linger <ms>` | Fake-only; must be the first argument. Sleeps that long (at most 10 s) and exits 0: the helper `vanish` starts, which holds the inherited stdout open. |
| `--fake-hook-sink <file> [args...]` | Fake-only; must be the first argument. A real `.exe` for exec-form command hooks in tests: it appends `{"args", "stdin", "cwd", "env", "otel_env_names", "monolith_env_names"}` as one JSON line to `<file>`. It prints `FAKE_HOOK_SINK_STDOUT` if set and exits with `FAKE_HOOK_SINK_EXIT` (default 0). `MONOLITH_*` variables are recorded by name only. |
| `auth logout` (with `FAKE_CLAUDE_AUTH=folder` it signs the folder out), `install`, `update`, `mcp` other than `mcp login`, `mcp list`, `mcp add-json`, `mcp remove` and `mcp logout` (`mcp add`, `mcp get`, ...), the other `plugin` commands (`plugin details`, ...), `attach`, `purge`, ... | Exit 1 with "not simulated". Nothing real is ever installed or signed in. |

## Flags

Accepted and recorded in the debug log: `--plugin-dir` (repeatable), `--settings` (file, or inline JSON when the value starts with `{`), `--session-id`, `-r/--resume <uuid | absolute .jsonl>`, `--fork-session`, `--resume-session-at <uuid>` (needs `--resume`; see Transcript), `-n/--name`, `--permission-mode`, `--model`, `--effort`, `--mcp-config`, `--add-dir`, `--fallback-model`, `--setting-sources`, `--allowedTools`/`--allowed-tools`, `--disallowedTools`/`--disallowed-tools`, `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `-p/--print`, `--input-format`, `--output-format`, `--verbose`, `--include-partial-messages`, `--replay-user-messages`, `--forward-subagent-text`, `--include-hook-events`, `--permission-prompt-tool`, `--thinking-display` (`summarized` or `omitted`; hidden in 2.1.330's help), `--max-turns`, `--max-budget-usd`, `--bg/--background`, `--ide`, `-h/--help`.

Parsing follows the real CLI's commander.js behaviour:

- `--x=v` works for long options.
- `--mcp-config`, `--add-dir` and the tool lists are variadic: they take every following argument up to the next option, so a positional prompt placed after them is consumed.
- `--resume` without a value would open the picker: exit 1 (not simulated).
- More than one positional: `error: too many arguments`.

Errors, all with exit 1:

| Input | Message |
|---|---|
| Unknown option | `error: unknown option '--x'` |
| Missing value | `error: option '--model <model>' argument missing` |
| Bad choice (`--permission-mode`, `--input-format`, `--output-format`) | `... is invalid. Allowed choices are ...` |
| Bad `--session-id` | `Error: Invalid session ID. Must be a valid UUID.` |
| `--session-id` whose transcript exists | `Error: Session ID <id> is already in use.` |
| Unknown `--resume` id | `No conversation found with session ID: <id>`; with `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` and stream-json output also a `result` `error_during_execution` with that text in `errors` and no `startup_failure_reason` |
| Bad number for `--max-turns` or `--max-budget-usd` | `... is invalid.` |
| Bad `--setting-sources` entry | `Invalid setting source` |

Real 2.1.330 options that fake-claude deliberately does not simulate also exit 1, so a test notices when Monolith passes one. Examples: `--bare`, `-c/--continue`, `--tools`, `--safe-mode`, `--restricted`, `--no-session-persistence`, `--debug`, `--worktree`.

Effects:

- `--permission-mode manual` arrives in hooks as `default`.
- `--dangerously-skip-permissions` sets `bypassPermissions`. `--allow-dangerously-skip-permissions` makes it selectable: structured mode takes `set_permission_mode bypassPermissions` only after one of these (or `--permission-mode bypassPermissions`), else it answers an error (`// shape:` text). `FAKE_CLAUDE_BYPASS_DISABLED=1` acts as a policy the host cannot read: a start in bypass exits 1 with its message, and the switch is refused.
- `--model` sets the model shown in hooks and the init message (default `fake-model`, or `FAKE_CLAUDE_MODEL`); `--model default` is that default.
- `--thinking-display summarized` streams thinking text in structured mode (it wins over `FAKE_CLAUDE_THINKING_DISPLAY`).
- `--effort` adds `effort: {"level": ...}` to tool and Stop hooks, and `CLAUDE_EFFORT` to hook processes.
- `-n` adds `session_title` and sets the terminal title.
- Bare names in `--disallowedTools` are removed from the init message's `tools`.

## Interactive mode

What a terminal shows (the sign-in terminal, and a conversation the user continues on their own). It runs on a console, a pseudo console (ConPTY) or plain pipes; a Windows console is switched to raw VT input (no line input, no echo, no processed Ctrl+C) and VT output, and the previous modes are restored on exit.

1. Writes the title (`OSC 0`) and a banner with the version, the cwd and the session id (a new one, `--session-id`, or the conversation `--resume` names; an unknown one is refused as by the real CLI). Settings errors and plugin warnings are shown there.
2. With `FAKE_CLAUDE_AUTH=none`: the login screen. Ctrl+C twice within 2 s exits 1.
3. Otherwise the `> ` prompt. A line runs no turn and no hook, and writes no transcript; `/exit` and `/quit` exit 0; Ctrl+C clears the line and exits 0 when pressed twice.

The end of the input (pipes) exits 0, or 1 on the login screen.

## Structured mode (`-p --input-format stream-json`)

The transport of Monolith chats, in `src/chat/` (`init.rs`, `turn.rs`, `control.rs`, one file per prompt scenario under `scenarios/`). By default the frames follow what Claude Code 2.1.331 sends. Where the source is unsure, the code says which form it picked in a `// shape:` comment. `tests/conformance.rs` checks the fake against real fixtures: event kinds, field names and the values the product depends on. A signed-in `-p` run with stream-json input stays up and reads stdin on its own thread:

- One turn per `user` line; more lines queue. A message sent while a turn runs gets its own turn after it. The real CLI folds a `priority: next` message into the running turn instead. A `priority: "now"` message with `origin.kind` `human` (Send now) interrupts the running turn (`error_during_execution`) and runs next, ahead of the queue (logged as `priority_now`); the real CLI may move the running work to the background instead, which `FAKE_CLAUDE_SEND_NOW=fold` stands for: the running turn reads the message (`queued` and `started` at once, logged as `priority_now` with `fold`), and its result answers it too (`user_message_uuids`). End of input finishes the queued turns and exits 0; a permission request still open gets a `control_cancel_request` and is denied.
- Per turn, in order:
  1. `command_lifecycle` (`command_uuid`, `state`) for a message that carries a `uuid`, while init lists `msg_lifecycle_v1`: `queued` when it arrives, `started` when its turn begins, then after the result `completed` (or `cancelled` after an interrupt), as 2.1.331.
  2. `system/init`, after every user message and never before the first (`FAKE_CLAUDE_STREAM_INIT`). It lists 2.1.331's 23 `capabilities`, its other fields (`additional_directories`, `original_cwd`, `per_turn_effort_active`, `user_message_uuids`, …) and its built-in tools: `Task` for subagents, no `TodoWrite`. AskUserQuestion and ExitPlanMode appear only with `--permission-prompt-tool stdio`. With `CLAUDE_CODE_ENABLE_TODO_TOOLS` `1` or `true` it adds TaskCreate, TaskGet, TaskList and TaskUpdate, as 2.1.330 does on Opus 5.5 (the checklist switch): the `env` block of `--settings` wins over the process env, also to turn them off; `FAKE_CLAUDE_LEGACY=tools` keeps its TodoWrite list. The `task_tools` log line has `on` and `source` (`settings`, `env` or null). It has no `effort`. What the chat loaded is in [MCP servers](#mcp-servers) and [Extension choices](#extension-choices): `mcp_servers`, `skills`, `plugins`, `plugin_errors`, `agents`, `slash_commands`, `terminal_slash_commands` and `output_style`.
  3. Per model call: `system/status` with `status: "requesting"`; with `--include-partial-messages`, the partial `stream_event`s of the main conversation (`message_start`, block start/delta/stop with `text_delta`, `thinking_delta`, `signature_delta` and `input_json_delta`, `message_delta`, `message_stop`); one `assistant` message per content block, before that block's `content_block_stop`.
     - Every `assistant` message of a call has the same message id and `stop_reason: null`, and carries the `message_start` usage, whose `output_tokens` is a placeholder of at most 8.
     - The real output count is in `message_delta.usage`, beside the input and cache counts.
     - The turn's first assistant message and first non-ping stream event echo `user_message_uuid` and `user_message_uuids`.
  4. Thinking text is omitted, as on Opus 5.5: thinking blocks have empty text, and `system/thinking_tokens` frames (`estimated_tokens`, `estimated_tokens_delta`, `user_message_uuid`) show progress. `FAKE_CLAUDE_THINKING_DISPLAY=summarized` streams the text.
  5. `user` tool results with `tool_use_result`; subagent messages with `parent_tool_use_id` (text and thinking only with `--forward-subagent-text`).
  6. While a main-thread tool call runs (Bash, Read, the Agent call), a `tool_progress` heartbeat every `FAKE_CLAUDE_HEARTBEAT_MS` (30 s, as 2.1.330). There are none for tool calls inside a subagent.
  7. One `rate_limit_event` per process, after the first model call, for a claude.ai sign-in: `allowed`, `seven_day`, `resetsAt` in seconds, no `utilization`.
  8. One `result` with:
     - `usage` of the turn, with `output_tokens_details.thinking_tokens`;
     - `total_cost_usd`, and `modelUsage` with full rows, both totals of the process: every call, those of subagents and workflows included, also the ones that show no frame. A subagent's frames carry the `message_start` usage, whose output count is a placeholder;
     - `num_turns`, `duration_ms` and `permission_denials`;
     - `terminal_reason`: `completed`, `api_error`, `aborted_streaming` or `aborted_tools`;
     - `queued_turn_count`: the queued messages with `origin.kind` `human`;
     - `user_message_uuid(s)`.
- With `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` (Monolith sets it for every structured chat): `system/session_state_changed` with `running` at a turn's start, `requires_action` while a `can_use_tool` request is open, then `running` again, and `idle` after the result when nothing is queued and no background agent runs (it stays `running` until the last one ends).
- The transcript file appears with the first user message, not at start: a `--session-id` run closed before any message leaves none, so a later `--resume` of that id fails.
- Control protocol:
  - `initialize` answers with commands (with `aliases` and `builtin`), `agents` (`AgentInfo`: `general-purpose`, `Explore`, `Plan`), `output_style` and `available_output_styles`, the model catalog `models` (`supportedEffortLevels`, `supportsAutoMode`, ...), and `account`. `account` has `apiProvider` and no `apiKeySource` (init has it, so a host learns it only after the first message; `FAKE_CLAUDE_LEGACY=initialize` keeps it here); `subscriptionType` is the plan's display name (`FAKE_CLAUDE_PLAN`, claude.ai only); the placeholder e-mail is one Monolith must drop. It also carries `fast_mode_state`, `fast_mode_disabled_reason`, `claude_code_version`, 8 `capabilities` and 2.1.331's other fields. The success wrapper carries `pending_permission_requests`, the open `can_use_tool` request if there is one, and `pending_user_dialog_requests`.
  - `interrupt`: the receipt `{still_queued: [<queued uuids>]}` comes before the turn's result. A call whose card was open gets its rejection (`is_error`) and the note `[Request interrupted by user for tool use]`. With `cancel_queued: true` and `interrupt_cancel_queued_v1`, the queued uuid-stamped messages are dropped. The receipt then reads `{still_queued: [], cancelled: [...]}`, and each dropped message gets a `cancelled` `command_lifecycle` frame. Without `interrupt_receipt_v1` the answer is `{}`. A block the interrupt cuts arrives as an `assistant` message with `aborted: true`, the text streamed so far and `stop_reason: null`, followed by its `content_block_stop`, `message_delta` and `message_stop`. The turn ends with `error_during_execution`, `terminal_reason` `aborted_*` and `errors: ["[ede_diagnostic] …"]`, an internal text a host must not show.
  - `set_model`, `set_permission_mode` (followed by `system/status`), `apply_flag_settings` and `get_settings` are answered. `apply_flag_settings` also takes the extension keys `enabledPlugins`, `skillOverrides` and `outputStyle` (see [Extension choices](#extension-choices)). `set_model` without `model`, with `null` or with `"default"` returns to the default model (logged with `model_key`).
  - `initialize` waits `FAKE_CLAUDE_INITIALIZE_DELAY_MS` before it answers (a slow start: the process is not ready meanwhile).
  - `initialize` reads `perTaskStopAffordance` and `forwardSubagentText` (logged as `initialize`), and `agentProgressSummaries` from every `initialize` (a background agent's progress then carries a `summary`). Without `perTaskStopAffordance` an interrupt during a turn also ends the background agents (`stopped`, no notification turn), as the CLI "fails closed"; background shells live on.
  - The task controls (shapes from sdk.d.ts 0.3.330): `stop_task {task_id}` ends a background agent (its children first), a workflow run, or a live shell or watcher: `task_updated` (`killed`), `task_notification` (`stopped`), the smaller set, `{}`; an unknown or ended id is answered `{}` too. `background_tasks {tool_use_id?}` answers `{backgrounded: [<running main-thread call>]}` (it moves nothing), or `{}` with nothing in the foreground. `get_task_output {task_id}` answers `{output, total_bytes, truncated}` for a shell or watcher; an agent's or an unknown id is an error. Each is logged by name.
  - `cancel_async_message {message_uuid}` (cancel, Take back and Send now): a queued message with that uuid leaves the queue, gets a `cancelled` `command_lifecycle` frame and the receipt `{cancelled: true}`; one that is not queued gets `{cancelled: false}`. `FAKE_CLAUDE_CANCEL_ASYNC=missed` always answers `false` (the CLI read it first), `error` with an error response. Logged as `cancel_async_message` with `found`, `cancelled` and the mode.
  - `rename_session {title, source}` is answered `{}`, followed by `system/session_title_changed {title}`, and, once the transcript exists, appends a `custom-title` entry (`customTitle`, `sessionId`); logged as `rename_session` with the title and source, and `custom_title` with `written`. `FAKE_CLAUDE_RENAME=error` answers with an error response.
  - `generate_session_title {description, persist?}` answers `{title}`: the first five words of the description's first line, the first letter upper case. A `description` that is not a string or a `persist` that is not a boolean is an error. With `persist: true` the process's rename wins, then a title kept before; a new title is kept: `system/session_title_changed {title}` and, once the transcript exists, an `ai-title` entry (`aiTitle`, `sessionId`). Logged as `generate_session_title` with `persist`, `mode` and the description's `bytes`, and `ai_title` with `written`. `FAKE_CLAUDE_TITLE=none` answers `{title: null}`, `error` with an error response.
  - `mcp_status`, `mcp_toggle` and `mcp_reconnect`: see [MCP servers](#mcp-servers).
  - `reload_plugins`, `reload_skills` and `reload_output_styles`: see [Extension choices](#extension-choices).
  - Other subtypes (for example `mcp_read_resource`) get `{"type":"control_response","response":{"subtype":"error","request_id":<same>,"error":"fake-claude: unsupported control request Some(\"<subtype>\")"}}` and the chat goes on.
- MCP elicitations (`src/chat/scenarios/elicit.rs`): `elicit` asks the Elicitation hook first; when no hook settled it and the stdio host is present, it sends an `elicitation` control request (form mode: `color` and `shade` with `property_order: ["shade","color"]`; with `link`, URL mode with an `elicitation_id`, a display title and description) and waits for `{action, content?}`; without either it declines. An accepted URL request is followed by `system/elicitation_complete`. An interrupt or the end of input withdraws the request (`control_cancel_request`).
- Extension keys of the settings files (`src/settings.rs`): only with `FAKE_CLAUDE_SETTINGS_LAYERS=1`; a launch then reads `enabledPlugins`, `skillOverrides` (per key, the later file wins), `deniedMcpServers`, `disabledMcpjsonServers` (together) and the `hooks` of the account's `settings.json` and the project's `.claude/settings.json` and `.claude/settings.local.json`, under `--settings`, as the real CLI layers them. Under an explicit `CLAUDE_CONFIG_DIR`, `plugin install`, `enable`, `disable` and `uninstall` write the scope's `enabledPlugins` entry, as the real CLI does.
- Permission rules of the settings files (`src/chat/rules.rs`): only with `FAKE_CLAUDE_SETTINGS_RULES=1`; every Bash call then follows `permissions` of the account's `settings.json` and the project's `.claude/settings.json` and `.claude/settings.local.json`, read at that moment (deny over ask over allow; logged as `settings_rule {tool, list}`).
- Permission host: with `--permission-prompt-tool stdio`, a call that needs approval, AskUserQuestion and ExitPlanMode send `can_use_tool` control requests and wait for the `control_response`. An allow runs the call with `updatedInput`; ExitPlanMode applies a `setMode` in `updatedPermissions`, and without one goes back to the mode before plan mode (as the CLI does), so the host sets the mode the user picked itself.
  - The request carries `tool_name`, `display_name` (the tool's name; never a `title`), `input` and `tool_use_id`, with `permission_suggestions`, `decision_reason`, `decision_reason_type`, `description`, `blocked_path`, `agent_id`, `matched_ask_rule` and `requires_user_interaction` where they apply. A plan's and a workflow's card has neither a reason nor suggestions.
  - An ask rule in `--settings` `permissions.ask` (`Tool`, `Tool(content)`, `Tool(prefix:*)`) makes the Bash or Read call it matches ask, with `decision_reason_type: "rule"` and `matched_ask_rule {source: "flagSettings", tool_name, rule_content}`. This covers the subagent's Read, which then carries `agent_id`.
  - AskUserQuestion carries `requires_user_interaction: true`. It and ask-rule calls ask in bypass and auto mode too.
  - A deny with `interrupt: true` ("Deny and stop") gives the tool its denial and ends the turn as an interrupt does: no further model call, `result` `error_during_execution` with `terminal_reason: "aborted_tools"`.
  - Without the flag, AskUserQuestion and ExitPlanMode are unavailable and approvals go to a PermissionRequest hook or are denied.
- Prompt words: `think`, `ponder` (a long omitted thinking block), `slow` (a long reply streamed in 40 pieces, interruptible), `lengthy` (a reply streamed in 300 pieces, about 12 s: a UI reload lands in the middle), `read`, `tool`, `perm`, `editfile [<path>]` (an Edit that really changes the file: `<path>` relative to the cwd, else `README.md`, created with one line when missing; the first line gains a marker line `<comment> fake-claude edit <n>` with the file's own line break; the Edit stays in flight `FAKE_CLAUDE_EDIT_MS` between `tool_started` and the write, and its result is the CLI's `FileEditOutput` with a `structuredPatch`; `editcard` is the same Edit behind a permission card, otherwise only an ask rule asks), `editpair [<a> [<b>]]` (four Edits that really change two files, two each, `<a>` and `<b>` relative to the cwd, else `notes\alpha.txt` and `notes\beta.txt`, created with twelve lines `<name> line <n>` when missing; the first Edit of a file changes its third line, the second adds `added by fake-claude` after the second-to-last line, with the file's own line breaks; each result carries a one-hunk `structuredPatch` with three lines of context; 150 ms in flight each; only an ask rule asks), `agent` (an Explore subagent), `todo` (with the task tools on: three TaskCreate calls `{subject, description, activeForm}` whose results carry `{task: {id, subject}}` with ids counted per process from `"1"`, then TaskUpdate marks the first `completed` and the second `in_progress`, results `{success, taskId, updatedFields, statusChange}`; with `FAKE_CLAUDE_LEGACY=tools` one TodoWrite call; else only a note), `ask`, `plan`, `elicit` (an MCP elicitation: the hook, else the stdio host; with `link`, URL mode), `big` (a 100 KB result), `hidden` (a bidi control in the Bash input), `interact` (the `perm` call with `requires_user_interaction: true`), `outside` (a Read of `<cwd>\..\outside-notes\notes.md` that asks with `workingDir` and one session read rule for that folder), `touchfile` and `touchbeside` (a Bash `touch` of a file in the project, or in that folder: the exact rule, `addDirectories` and accept edits as suggestions, `blocked_path`, no reason; nothing is written), `background` (an Explore agent launched in the background: `task_started` with `run_id`, the live set, the `async_launched` result; after `FAKE_CLAUDE_BACKGROUND_MS` of idle time its work, `task_updated`, `task_notification`, the smaller set and a task-notification turn whose `origin` carries `runId`; a `task_progress` after each of its messages that calls a tool, as the CLI reports, with a `summary` only when `initialize` asked for `agentProgressSummaries`, and more every `FAKE_CLAUDE_TASK_PROGRESS_MS` while it runs), `nested` (with `background`: a child agent with `parent_task_id` and `spawn_depth: 2`, ending first), `agents` (in place of `agent`; combines with `bgshell` and `cron`: one response starts two background agents, "Trace how a session starts" on `claude-sonnet-5-5`, whose second response starts two of its own on `claude-haiku-5-5`, and "Check resize callers" on the chat's model; while the chat is idle each makes five responses with a tool call, one per `FAKE_CLAUDE_AGENT_STEP_MS`, with a `task_progress` after each response and before its tool's result (a `summary` only with `agentProgressSummaries`), then answers and, after its children, ends with that answer as its summary (`summary_is_report: true`); the frames carry `parent_tool_use_id`, `agent_id`, `subagent_type`, `task_description`, the model and the `message_start` usage), `workflow` (a Workflow call with an inline script whose `meta` names `audit-routes`; it always asks: `can_use_tool` with `addRules` suggestions for `Workflow(audit-routes)`, local and session. Allowed: the `WorkflowOutput` (`async_launched`, `taskId` `w…`, `taskType: local_workflow`, `workflowName`, `runId` `wf_…`, `summary`, `transcriptDir`, `scriptPath`; the paths are never written), then `task_started` (`local_workflow`, `workflow_name`, the script as its `prompt`, `is_backgrounded: true`) and the live set; it then ends as the `background` agent does, without subagent messages of its own; its agents' messages come in 11 batches spread over `FAKE_CLAUDE_BACKGROUND_MS`, one `task_progress` per batch as 2.1.331's code reports a run (never on the `FAKE_CLAUDE_TASK_PROGRESS_MS` timer): the run's whole `workflow_progress` (a `workflow_phase` row per `meta.phases` entry, Discover, Audit and Verify, then a `workflow_agent` row per agent so far: Discover's, three audits labelled `audit:1` to `audit:3` two at a time while the third waits for a slot, then Verify's), except on a batch of only agents' progress less than 10 s after the last list, with `description` `<phase>: <label>` and `last_tool_name` `<label>` of the agent the batch changed last, `summary` the script's description and `usage` the rows' sums; a run that ends with agents at work first reports them cut off (`state: error`, the CLI's sentence, `endedWithRun`); its end carries no list; `stop_task` and an interrupt without `perTaskStopAffordance` end it `stopped`. Denied: the call fails with the denial and no task starts), `bgshell` (a Bash call with `run_in_background` and a `description`: `task_started` (`local_bash`) and the live set named by that description, until the process ends or a `stop_task`; its output file under `CLAUDE_CODE_TMPDIR`, which its result names as the CLI does, "Output is being written to: <path>"), `watcher` (an ambient task joins the live set), `wakeup` (a ScheduleWakeup call with its `ScheduleWakeupOutput`; it fires while the chat is idle after `FAKE_CLAUDE_WAKEUP_S`, a turn without a user message and without `origin`: `command_lifecycle` `started` with `wakeup_source: "loop_wakeup"` and `scheduled_for`, then `completed`; `soon`: after 3 s; `stale`: its time lies 298 s in the past and it never fires), `cron` (a CronCreate call: a recurring session cron every 5 minutes, ending after 30 days; it never fires; with `oneshot`, a one-shot session cron that fires like the wakeup, its frame with `wakeup_source: "schedule_wakeup"`), `peer` (a turn another session injected: an `isReplay` user message with `origin.kind: "peer"`), `screenshot` (an MCP browser screenshot: a PNG image block and `resourceLinks`), `previews` (a Read of lines 3-22 of the cwd's `src/main.rs` or README with the CLI's numbering, an Edit of the README with its `structuredPatch` and `gitDiff`, a Write of `notes/plan.md` reported as created (nothing is written), a Bash commit and push with `gitOperation` and an output naming a path and a web address; the reply holds file code spans, a local and a remote Markdown image, formulas and a hostile `\href`), `vanish` (a `can_use_tool` request, then the process exits at once while a helper, `--fake-linger`, holds stdout for 2.5 s and nothing reads stdin: the host's answer cannot be written), `notify` (a `system/notification` with `key`, `text` and `priority`), `refusal` (a refused answer, then `system/model_refusal_fallback` retracting it; the closing reply is the fallback's), `declined` (`system/model_refusal_no_fallback`), `diskfull` (`system/session_writes_lost`, `ENOSPC`), `hookrun`, `hookflood`, `hookfails` and `hookidle` (with `--include-hook-events`: hook runs as the stream reports them, without a hook; `hookrun` is one run per outcome and a parallel pair that ends in the other order, `hookflood` 200 successful runs at once, `hookfails` 1,200 failed ones, `hookidle` a `FileChanged` run every 200 ms while the chat is idle, for a minute; every run prints `fake-hook-output`, and the blocking one a credential-shaped word; without the flag the log says `hook_frames_off`), `skill` (a Skill call with `args`), `mcpcall` (a call of `mcp__plugin_issue-kit_tracker__search` with `{query: "bridge"}`: the result `2 results` when the server `plugin:issue-kit:tracker` is connected, else the error result `No such tool available: mcp__plugin_issue-kit_tracker__search`), `autodeny` (auto mode's classifier denies a Bash call: `system/permission_denied` with `decision_reason_type: "classifier"`, then the failed result; in any mode, unlike the real CLI), `ruledeny` (a deny rule denies a Read of `.env`: `decision_reason_type: "rule"`), `classifier` (auto mode's classifier-charges notice as `system/informational` with `level: "warning"`), `loginsoon` (the turn's `result` carries `credential_expires_at`, two days ahead, ISO 8601), `apierror`, `limit-hit`, `limit-hit-weekly`, `auth-error` and `overloaded` (after the other scenarios: the API refuses the turn. The limits send a `rejected` `rate_limit_event` for the five-hour or the weekly window; all send the CLI's sentence as an `assistant` message with model `<synthetic>` and `error` `rate_limit`, `authentication_failed` or `server_error`, then a `success` result that `is_error` with `api_error_status` 429, 401 or 529), `bye` (exit 0 after the result), `deaf` (from this message on nothing reads stdin, as a hung event loop: the host's writes block once the pipe is full, until the process ends), `crash` (exit 3 mid-turn).
- Tool results carry `tool_use_result` in the documented shape of their tool (Read, Bash, Agent, Grep, TodoWrite, TaskCreate, TaskUpdate, Workflow, ExitPlanMode, AskUserQuestion, MCP), unless `FAKE_CLAUDE_TOOL_USE_RESULT` says `none` or `unknown`.
- `/compact [focus]`: `system/status` `compacting`, then `system/compact_boundary` (`trigger: "manual"`, `pre_tokens`), `status: null` and the command's `result`, with no model call. `FAKE_CLAUDE_COMPACT=failed`: `status: null` with `compact_result: "failed"` and `compact_error` instead of the boundary. `/recap`: one model call whose reply starts with `Recap:`. `/goal <condition>` sets the session's goal (reply `Goal set: <condition>`; the fake runs no evaluator, so the goal stays), `/goal` alone reports it (`Goal active: …` or `No goal set`), `/goal clear` and its aliases `stop`, `off`, `reset`, `none`, `cancel` clear it (`Goal cleared: <condition>`); `/clear` clears it too. Each is logged as `slash_command` with `command` and `args`.
- `/clear` (a message that is exactly that): a `conversation_reset` with a fresh `new_conversation_id`, `trigger: "clear"` and the message's `user_message_uuid`, then the command's `result` (no model call). Later messages carry another id, as 2.1.331 (`FAKE_CLAUDE_CLEAR_ID=same`: that one); the new conversation's transcript appears with the next message.
- Knobs, all listed in `fake-claude --help`:

  | Knob | Effect |
  |---|---|
  | `FAKE_CLAUDE_STREAM_DELAY_MS` | Pause between streamed pieces (default 2). |
  | `FAKE_CLAUDE_API_KEY_SOURCE` | Overrides `apiKeySource` in init (and in `initialize` with `FAKE_CLAUDE_LEGACY=initialize`). |
  | `FAKE_CLAUDE_STREAM_INIT` | `per-message` (default), `start` or `first-message`. |
  | `FAKE_CLAUDE_THINKING_DISPLAY` | `omitted` (default) or `summarized`. |
  | `FAKE_CLAUDE_TOOL_USE_RESULT` | `full` (default: the documented shape per tool), `none`, or `unknown` (an unknown shape for every tool). |
  | `FAKE_CLAUDE_READ` | `text` (default: the README) or `image` (a PNG: an image block and the image `tool_use_result`). |
  | `FAKE_CLAUDE_EDIT_MS` | How long an `editfile` Edit stays in flight before it writes the file (default 1500, at most 60000). |
  | `FAKE_CLAUDE_SCREENSHOT_PX` | `<w>x<h>` of the `screenshot` and `FAKE_CLAUDE_READ=image` PNGs (default 1280x800). |
  | `FAKE_CLAUDE_RESUME_EMPTY_RESULT` | `1`: a resumed process reports a background task that did not finish (`task_notification` `stopped`, before the `initialize` reply) and, before its first turn, an init and an empty result (`num_turns: 0`, `origin.kind: "task-notification"`, `queued_turn_count: 1`), as 2.1.331 does after background work. |
  | `FAKE_CLAUDE_COMMANDS_CHANGED` | The three `system/commands_changed` after the `initialize` reply (the account's skills load): the same list each time (`same`, the default), one more `anthropic-skills:` command each time (`grow`), or none (`none`). |
  | `FAKE_CLAUDE_CAPABILITIES` | A comma-separated list that replaces init's `capabilities` (unset: the 23 of 2.1.331; empty: `[]`; items trimmed, empty items dropped). The interrupt receipt, `cancel_queued` and `command_lifecycle` follow the list. |
  | `FAKE_CLAUDE_PLAN` | The plan of `account.subscriptionType`, sent as its display name (`max`, the default: `Claude Max`; `team_premium`: `Claude Team Premium`; empty: none). |
  | `FAKE_CLAUDE_HEARTBEAT_MS` | The heartbeat interval (default 30000; `0`: none). |
  | `FAKE_CLAUDE_CONTROL_DELAY_MS` | Wait before answering `set_model`, `set_permission_mode` and `apply_flag_settings` (a control request stays pending; default 0). |
  | `FAKE_CLAUDE_CLEAR_ID` | `other` (default) or `same`: the id the messages after `/clear` carry. |
  | `FAKE_CLAUDE_RENAME` | `ok` (default) or `error`: how `rename_session` is answered. |
  | `FAKE_CLAUDE_TITLE` | `ok` (default), `none` or `error`: how `generate_session_title` is answered. |
  | `FAKE_CLAUDE_CANCEL_ASYNC` | `receipt` (default), `missed` or `error`: how `cancel_async_message` is answered. |
  | `FAKE_CLAUDE_SEND_NOW` | `interrupt` (default) or `fold`: a `priority: "now"` message during a turn interrupts it, or the running turn reads it. |
  | `FAKE_CLAUDE_COMPACT` | `ok` (default) or `failed`: how `/compact` ends. |
  | `FAKE_CLAUDE_SETTINGS_RULES` | `1`: a Bash call follows the permission rules of the account's and the project's settings files, read at that moment (`src/chat/rules.rs`). |
  | `FAKE_CLAUDE_SETTINGS_LAYERS` | `1`: a launch reads the extension keys and hooks of the account's and the project's settings files under `--settings` (`src/settings.rs`). |
  | `FAKE_CLAUDE_ELICIT_COMPLETE` | `after` (default) or `early`: a URL-mode `elicit link` sends `system/elicitation_complete` after the host accepts, or while the request is still open (settling it). |
  | `FAKE_CLAUDE_LEGACY` | The earlier fake shapes, item by item (below). |
  | `FAKE_CLAUDE_INITIALIZE_DELAY_MS` | Wait before answering `initialize` (at most 30 s). |
  | `FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT` | `flag`: after the first init, `system/informational` with `tag: "settings_not_in_effect"` naming the `--settings` file by its path; `user`: the same naming the user settings of `CLAUDE_CONFIG_DIR`; `key:<name>`: the `flag` notice, sent only when the `--settings` JSON has the top-level key `<name>` (a CLI that rejects that key; the fake still applies the file). Once per process. |
  | `FAKE_CLAUDE_RELOAD_HOLD` | `auto` (default), `always` or `never`: when `reload_plugins` with `hold_on_cache_impact` holds a changed plugin set; see [Extension choices](#extension-choices). |
  | `FAKE_CLAUDE_BACKGROUND_MS`, `FAKE_CLAUDE_BACKGROUND_STATUS` | The `background` agent's and the `workflow` run's idle time before it ends (400) and its end status (`completed`; `failed` comes with its reason in `task_updated`); the status is also the one of the `agents` agents. |
  | `FAKE_CLAUDE_AGENT_STEP_MS` | The time between two steps of an `agents` agent (default 400). |
  | `FAKE_CLAUDE_TASK_PROGRESS_MS` | A running `background` agent also sends `system/task_progress` this often (default 0: none): a load for the host's coalescing, not the CLI's rhythm (a `workflow` run's frames follow its agents' messages instead). |
  | `FAKE_CLAUDE_WAKEUP_S` | The `wakeup` delay in seconds (default 600). |
  | `FAKE_CLAUDE_TASK_OUTPUT` | `file` (default: a `bgshell` task writes its output file) or `cli` (only `get_task_output` has it). |
  | `FAKE_CLAUDE_EOF_LINGER_MS` | After the end of input the process stays this long before it exits, as a CLI finishing background work (at most 60000; unset: 60000 while a background shell runs, else 0). |
  | `FAKE_CLAUDE_MCP`, `FAKE_CLAUDE_MCP_CONNECT_MS`, `FAKE_CLAUDE_MCP_SETTLE`, `FAKE_CLAUDE_MCP_STATUS`, `FAKE_CLAUDE_MCP_LOGIN_EXIT`, `FAKE_CLAUDE_EXTENSIONS` | The MCP server set, when pending servers settle and to what, a refused `mcp_status`, the exit code of `mcp login`, and the richer init lists; see [MCP servers](#mcp-servers). |

- Log events:
  - `stdin`: the type and subtype of every line, never content.
  - `user_message`: the `origin` kind, block types and `priority`.
  - `permission_answer`: the behavior, whether `updatedInput` came, the count, types and destinations of `updatedPermissions`, the directories an `addDirectories` update adds, `interrupt`, the answers, whether the answer names its call (`toolUseID`) and its `decisionClassification`.
  - `interrupt`: whether a turn ran, whether `cancel_queued` came, and the queue length.
  - `task_tools`: whether the task tools are on, where the switch came from (`settings`, `env` or null) and `legacy_tools`.
  - `agent_started` (`task_id`, `nested`) of an `agents` agent; `workflow_started` (`task_id`, `run_id`, `tool_use_id`) and `workflow_denied`; the run's end and stop share the agents' `background_agent_ended` and `background_agent_stopped` (with `kind: "workflow"`).
  - `extension_settings` (once at start: `plugins_off` and `plugins_on` ids, the counts `skills_off`, `denied_servers`, `disabled_mcpjson`, `agents_denied`, and `output_style`, `connectors_off`), `plugin_fetch` (`id`), `skill_override_ignored` (`name`), `reload_plugins` (`hold`, `held`, `plugins`, `refused`), `reload_skills` (`commands`), `reload_output_styles` (`styles`), and from `plugin list` `plugin_list` (`count`, `json`): ids, names and counts, never a path or the plugin's env value.
  - `mcp_servers` (the names at start, after the settings left servers out), `mcp_status` (`servers` and `pending` counts), `mcp_toggle` (`server`, `enabled`), `mcp_reconnect` (`server` and the status after), and from `mcp login` `mcp_login` (`name`, `console`, `no_browser`, `cwd`): names and counts, never a `config` value, an error text or the authorization code.
  - `permission_cancelled`, `set_model`, `set_permission_mode`, `crash`, and `knob_ignored` for a knob value the fake does not know.
  - `elicitation_answer` (`action`; `route`: `hook`, `stdio` or `none`; for the stdio route the response's `keys`, `content_keys` and `content`), `elicitation_complete` (`early`), `elicitation_cancelled`, `settings_rule` (`tool`, `list`).

### MCP servers

`src/chat/mcp.rs`. The fake simulates the MCP servers a chat loaded, what the CLI reports about them, and their sign-in. No server process is started and nothing is connected.

Presets (`FAKE_CLAUDE_MCP`):

| Preset | Servers |
|---|---|
| `one` (default) | `fake-mcp`: source and scope `user`, stdio `{type: "stdio", command: "fake-mcp-server", args: [], env: {}}`, connected, `serverInfo {name: "fake-mcp", version: "0.1.0"}`, the tool `echo` (`readOnly`). |
| `none` | No servers. |
| `mixed` | `issues`: project stdio whose `args` and `env` hold fake secret values, connected, `serverInfo` `issues-server` 1.4.0, the tools `search_issues` (`readOnly`), `create_issue` (`destructive: false`, `openWorld: true`) and `comment` (no annotations). `plugin:issue-kit:tracker`: source `plugin`, scope `user` (unverified), stdio `npx -y tracker-mcp@2.0.1`, connected, the tools `search` (`readOnly`) and `link` with `_meta.ui.resourceUri` (an MCP App). `docs`: user HTTP with a secret in the URL query and an `X-Api-Key` header, `needs-auth` until signed in, then the tool `lookup`. `broken`: local stdio, `failed`, its error repeating an env value (the host must scrub it). `claude.ai Calendar`: source and scope `claudeai`, `claudeai-proxy`, `needs-auth` until signed in, then the tool `list_events`. |
| `pending` | `mixed`, but `issues`, the tracker and `docs` are `pending` (no tools, no error) until `FAKE_CLAUDE_MCP_CONNECT_MS` (4000, or `never`) after the structured mode started. Then `docs` reports what `mixed` reports, and the two stdio servers follow `FAKE_CLAUDE_MCP_SETTLE`: `connected` (default) or `failed` with the error `Connection closed`. `broken` and the connector report their final status at once. |

- **The launch folder's `.mcp.json`** (`{"mcpServers": {"<name>": {...}}}`) adds its servers to every preset, with source and scope `project`, after the preset's and in name order. It is read leniently: an invalid or oversized (1 MiB) file adds none, an entry that is not an object or names another transport is skipped, a name the preset already has is skipped, and at most 32 are kept. A stdio entry (`command`, or `type: "stdio"`) is `pending` until the connect time, then `connected` (or `failed`, as `FAKE_CLAUDE_MCP_SETTLE` says). An HTTP or SSE entry (`type` `http` or `sse`, or a `url`) is `pending`, then `needs-auth` unless signed in, then `connected`. Each has one tool, `ping` (`readOnly`). Their `config` echoes the entry with its values, as the real CLI's does (`// shape:`): the host must strip them.
- **`system/init` `mcp_servers`**: `[{name, status, source}]` from the current state.
- **`mcp_status`** answers `{mcpServers: [{name, status, serverInfo?, error?, config, scope, source, tools: [{name, description?, annotations?, _meta?}]}]}`. `serverInfo` and the tools appear only while a server is connected; `error` only when it failed. `FAKE_CLAUDE_MCP_STATUS=refuse` answers an error instead.
- **`mcp_toggle {serverName, enabled}`** answers `{}`: `enabled: false` makes the server `disabled` (no tools) until it is turned on again. An unknown name gets the error `Server not found: <name>`.
- **`mcp_reconnect {serverName}`** answers `{}`. It ends a server's pending phase and reads the sign-in marker again: a `needs-auth` server connects when the marker exists now and otherwise stays `needs-auth` (what the real CLI answers then is unknown); a failed server stays failed; the others connect. Errors: `Server not found: <name>`, `Server is disabled: <name>`.
- **Sign-in**: `claude mcp login [--no-browser] <name>` takes a server of the current set (the preset plus the cwd's `.mcp.json`) whose transport is `http`, `sse` or `claudeai-proxy`. It prints `Opening your browser to authorize <name>...` and `Authorization code: fake-mcp-oauth-code-value` (a fake secret the host must drop), waits `FAKE_CLAUDE_LOGIN_MS` (200) and exits with `FAKE_CLAUDE_MCP_LOGIN_EXIT` (0). On 0 it prints `Authentication successful.` and, under an explicit `CLAUDE_CONFIG_DIR` only, writes the marker `<CLAUDE_CONFIG_DIR>\fake-mcp-auth\<name>`: the name with every character outside `[A-Za-z0-9_-]` as `_`, holding the text `signed-in` (never a token). A chat reads the marker at its start and on `mcp_reconnect`, so a sign-in reaches a running chat only through a reconnect. `FAKE_CLAUDE_LOGIN=tty` makes it exit 1 with `Error: an interactive terminal is required to authenticate.` when stdin is not a console. The texts are the fake's.
- **Skills**: init's `skills` lists the names of the launch folder's `.claude/skills/<name>/` folders that hold a `SKILL.md` (sorted, at most 50).
- **`FAKE_CLAUDE_EXTENSIONS=rich`** makes the lists richer:
  - init `skills` adds `release-notes`, `triage`, `issue-kit:triage-plus` and `pr-summary`;
  - init `plugins` adds `issue-kit` and `ship`, with paths under `<config>\plugins\cache\market\<name>\<version>`, after the `--plugin-dir` ones (the loaded installs of `plugin list`; `lint-kit` is installed but off, `broken-kit` fails to load; see [Extension choices](#extension-choices));
  - init `plugin_errors` is `[{plugin: "broken-kit", type: "hooks-invalid", message, path}]`; without the knob the key is absent;
  - init `agents` adds `issue-kit:triager` and `reviewer`, and `initialize` `agents` adds their rows (the first with `model: "sonnet"`);
  - init `slash_commands` and `initialize` `commands` add `release-notes`, `issue-kit:triage`, `mcp__issues__summarize` and `anthropic-skills:pdf` (descriptions and argument hints in `initialize`);
  - `initialize` `available_output_styles` adds `issue-kit:Terse`;
  - the `skill` prompt's Skill call uses the plugin's `issue-kit:triage-plus`, and the `agent` prompt's subagent is the plugin's `issue-kit:triager` (for the source chips).
- init always carries `terminal_slash_commands: ["config", "login", "theme", "vim"]`.

### Extension choices

`src/plugins.rs` (the installs) and `src/chat/extensions.rs` (the choices and reloads). Monolith writes a chat's extension choices into its generated `--settings` file and changes some of them live; the fake applies them to init, `initialize` and the MCP set. Nothing is downloaded, read from or written to the plugin paths.

- **Installs** (`plugin list --json`; rich only, `<config>` is `CLAUDE_CONFIG_DIR` or the default config directory, paths under `<config>\plugins\cache\market\<name>\<version>`):

  | id | Version | Scope | `enabled` | Notes |
  |---|---|---|---|---|
  | `issue-kit@market` | 1.2.0 | user | true | `mcpServers.tracker` `{command: "npx", args: ["-y", "issue-kit-mcp"], env: {ISSUE_KIT_TOKEN: "fake-plugin-secret-7f3a"}}`: a fake secret the host must never keep or log. With `FAKE_CLAUDE_MCP=mixed` or `pending`, its server is `plugin:issue-kit:tracker`. |
  | `ship@market` | 0.9.0 | user | true | |
  | `lint-kit@market` | 2.0.1 | user | false | Installed but off in the user's settings. |
  | `broken-kit@market` | 0.3.0 | project | true | `projectPath` (the cwd) and `errors: ["hooks/hooks.json: Unexpected token } in JSON at position 41"]`: it never loads; while enabled it is init's `plugin_errors` entry. |

- **`--settings` keys** (top level), read at start and logged once as `extension_settings`:
  - `enabledPlugins` (id -> bool). An install loads when its entry is `true`, or without an entry when its `enabled` is true. `"<name>@market": false` unloads it: its skills, agents and commands (names starting `<name>:`) leave init `skills`, `agents` and `slash_commands` and `initialize` `agents` and `commands`, its output styles leave `available_output_styles`, and its MCP servers (`plugin:<name>:...`) leave the MCP set. `"lint-kit@market": true` loads lint-kit: init `plugins` gains `{name: "lint-kit", path}` and `skills` gains `lint-kit:lint`. A `--plugin-dir` plugin is `<name>@inline` (always loaded; its entry is accepted silently). `true` for any other id that is not installed logs `plugin_fetch` with the id (the real CLI would fetch it from its marketplace) and loads nothing. Without rich nothing is installed, so only `plugin_fetch` follows from the map.
  - `skillOverrides` (name -> `on`, `name-only`, `user-invocable-only` or `off`): `off` drops the skill from init `skills` and `slash_commands` and from the command lists (`initialize`, `reload_skills`, `reload_plugins`); the other states keep it listed. An unknown state counts as `on` and logs `skill_override_ignored` with the name.
  - `outputStyle`: init and `initialize` `output_style` report it (default `default`).
  - `deniedMcpServers` (`[{serverName}]`; entries naming a command or URL are not simulated), `disabledMcpjsonServers` (names of project servers: `.mcp.json`, and `issues` of `mixed`) and `disableClaudeAiConnectors: true` (every `claudeai` server): those servers are not started, so they are absent from init `mcp_servers` and `mcp_status`, and `mcp_toggle` and `mcp_reconnect` answer `Server not found` (`// shape:`: the real CLI may list a denied server `failed` with a "Blocked by ..." text).
  - `permissions.deny` entries `Agent(<name>)`: the agent leaves init `agents` and `initialize` `agents`.
  - The `agent` and `skill` prompts use the plugin's `issue-kit:triager` and `issue-kit:triage-plus` only while the chat lists them; otherwise `Explore` and `review`.
- **`apply_flag_settings`** (the flag layer; each key replaces the `--settings` value, as the CLI merges layers per top-level key; `null` falls back to `--settings`):
  - `enabledPlugins` (the full map): applied only by the next `reload_plugins` (plugins load at reload). An install without an entry in the flag map falls back to the user's settings, not to the `--settings` map.
  - `skillOverrides` (the full map): replaces the skill states from the next init.
  - `outputStyle`: from the next init and `reload_output_styles` (an addition of the fake). The answer stays `{}`.
- **`reload_plugins {hold_on_cache_impact?, refuse_if_busy?}`** computes the plugin set from the current map (the flag layer's if set, else `--settings`'). It answers `{commands, agents, plugins: [{name, path, version}], mcpServers, error_count}` for the loaded set after it (the `initialize` rows, the `mcp_status` rows, the count of `plugin_errors` entries):
  - With `hold_on_cache_impact: true`, a set that differs from the loaded one and at least one turn run in this process, nothing is applied: the answer is the current set with `held: true` and `cache_impact: {mcp_servers_added, mcp_servers_removed, lsp_tool_change: null}`, naming the plugin servers (`plugin:<p>:<s>`, not left out by settings) the change would add and drop.
  - Otherwise the set is applied (the plugins, their skills, agents, commands, styles and MCP servers follow; the next init reflects it), with `held: false` when `hold_on_cache_impact` was passed and no `held` otherwise; `cache_impact` only comes with a hold. A later `reload_plugins` without the hold applies a held set.
  - `FAKE_CLAUDE_RELOAD_HOLD`: `auto` (default, as above), `always` (holds a changed set when asked, also before the first turn), `never`.
  - `refuse_if_busy: true` while a turn runs gets the error `Cannot reload plugins while a turn is running` (the fake's text).
  - Logged as `reload_plugins` (`hold`, `held`, `plugins`, `refused`); `plugin_fetch` follows an applied set as at start.
- **`reload_skills`** answers `{commands}` (the `initialize` rows with the current skill states; `// shape:`, the response is undocumented), logged as `reload_skills`. **`reload_output_styles`** answers `{output_style, available_output_styles}` (`// shape:`), logged as `reload_output_styles`.

### Library

`src/library.rs`. The commands of Monolith's extension library, with the results of pages/plugins__cli-reference.md: a mutation with `--json` prints one JSON object on the **last** stdout line (`command`, `outcome` `ok`/`failed`, `message`, plus what applies) and exits 0 on `ok`, 1 on `failed`. A usage error prints to stderr, with no result line, and exits 1. Without `--json` the message is printed (on stderr when it failed). Nothing is fetched, run or signed in.

| Command | Result fields beside `command`, `outcome`, `message` |
|---|---|
| `plugin install <plugin> [-s user\|project\|local] [--json] [--accept-command <sha256>] [-y] [--config k=v] [--marketplace <source>]` | `pluginId`, `scope`, `unsetOptionCount` (required options not set). Already installed at that scope: `ok`. A command-source plugin prints the declared command, then fails with `command_not_accepted` and `shownCommand {kind, command, pluginId, marketplace, sha256}`; `--accept-command` with that `sha256` installs it (`commandPrinted: true`), another one fails with `shownCommand.acceptCommandMatched: false`. `-y` installs too (logged as `yes: true`); both together are a usage error. Failures: `plugin_not_found`, `ambiguous_plugin`, `invalid_source`, `invalid_config`. A bare name must be unique among the added marketplaces. |
| `plugin update <plugin> [-s user\|project\|local] [--json]` | `pluginId`, `scope`. The install takes its catalog entry's version (`updated from <a> to <b>`); one at that version already: `ok` with `alreadyInGoalState`. Failures: `not_installed`, `scope_mismatch`. |
| `plugin uninstall <plugin> [-s] [--keep-data] [--prune] [-y] [--json]` | `pluginId`, `scope` (default `user`), `keptData`. Failure `not_installed`. `--json` with `--prune`, or `--prune` without `-y`, is a usage error. |
| `plugin enable\|disable <plugin> [-s] [--json]` (`disable --all`) | `pluginId`, `scope` (auto-detected: local, project, user). Failures `not_installed`, `scope_mismatch`, and `already_in_goal_state` with `alreadyInGoalState: true` (exit 1). |
| `plugin configure <name@marketplace> [--json] [--values-stdin]` | `--json`: `{pluginId, schema, choices, inputs, configured, unconfigured}` (a sensitive option's value never appears). `--values-stdin`: a JSON object of single-line strings (64 KiB read) → `{saved, unconfigured}`, or exit 1 with `{refused: {message, option?}}` and nothing saved. An id that is not installed (or a bare name): `No installed plugin has the id "<x>".` on stderr, exit 1. |
| `plugin marketplace add <source> [--scope] [--json] [--sparse <paths...>]` | `marketplace`. Already added: `ok` ("already on disk"). Failure `invalid_source`. `--claudeai` fails with `claudeai_unavailable`. |
| `plugin marketplace list [--json]` | An array of `{name, source, repo, installLocation}`. |
| `plugin marketplace remove <name> [--scope] [--json]` | `marketplace`, `uninstalled` (the ids; `// shape:`, the fake's own field). Failures `not_found`, `not_declared`. |
| `plugin marketplace update [name] [--json]` | `marketplace`. Failure `not_found`. `--json` without a name is a usage error. |
| `plugin list --json --available` | `{installed, available}`; an `available` row is `{pluginId, name, marketplaceName, source, description, version, installCount?, deprecated?}` (`deprecated` is the fake's own field, `// shape:`). |
| `mcp list` | Text: `Checking MCP server health...`, a blank line, then one line per server of the set (`FAKE_CLAUDE_MCP` plus `.mcp.json`). `fake-mcp` shows `--token fake-mcp-list-secret-91c2`, a fake secret the host must never log. |

- **Catalog** (the only sources `marketplace add` knows, as `owner/repo` or `https://github.com/<owner>/<repo>[.git]`):
  - `anthropics/claude-plugins-official` → `claude-plugins-official`: `code-review` 1.0.0 (184,203 installs), `commit-commands` 1.1.0 (97,311), `legacy-helper` 0.2.0 (deprecated).
  - `acme/tools` → `acme-tools`: `formatter` 2.3.0 (412 installs; the options `api_url`, with a default, and `api_token`, sensitive and required), `deploy-helper` 1.4.2 (installed by the declared command `npx -y @acme/deploy-helper-build@1.4.2`), `lint-rules` 0.9.0 (no install count).
  - `hostile/market` → `hostile-market`: `trojan` 6.6.6 (a description with an escape sequence, a bidi override, a NUL and more than 4,000 characters; a declared command with a bidi override), `spoof` 1.0.0.
  - With `FAKE_CLAUDE_EXTENSIONS=rich`, `market` (the marketplace of the rich installs) is listed too, with nothing more to install.
- **State:** `<CLAUDE_CONFIG_DIR>\fake-library.json`, read and written only under an explicit `CLAUDE_CONFIG_DIR` (otherwise mutations answer but keep nothing: `persisted: false`). It holds the marketplaces, the installs (a project or local one lists only in its folder), the rich installs removed or switched, and the options set: a non-sensitive value, a sensitive one only as `set`.
- **The digest** is the fake's, not SHA-256: 64 lowercase hex digits from the plugin id and the command.
- **Not simulated:** a chat does not load an install made here (init and `reload_plugins` know only the rich installs of `src/plugins.rs`).
- **Log:** `library` (`command`, `plugin`, `marketplace`, `scope`, `json`, `accept`, `yes`, `keepData`, `prune`, `config_keys`, `stdin_bytes`, `outcome`, `persisted`), `network` (`host`, `why`: `marketplace-add`, `marketplace-update` or `plugin-install`, where the real CLI would go online), `mcp_list` (`count`) and `mcp_health_check` (`name`, one per stdio server: the real command starts them). Names and flags only: never an option or stdin value, a declared command or `mcp list`'s text. (`start` logs argv, as for every command.)

### Library MCP servers

`src/mcp_servers.rs`. The commands of the library's MCP part. The texts are the fake's, except where pages/mcp.md, errors.md or managed-mcp.md quote the CLI's.

| Command | Behaviour |
|---|---|
| `mcp add-json [-s local\|user\|project] [--client-secret] <name> <json\|->` | `-` reads the JSON from stdin. Prints `Added <type> MCP server <name> to <scope> config`, exit 0. Refused with exit 1: a bad or reserved name, invalid JSON, an entry that is no server, `MCP server <name> already exists in <scope> config`, `--client-secret` without `MCP_CLIENT_SECRET`. |
| `mcp remove [-s] <name>` | Prints `Removed MCP server <name> from <scope> config`, exit 0; `No MCP server found with name: ...`, exit 1. Also takes a user or local server out of the `FAKE_CLAUDE_MCP` set. |
| `mcp logout <name>` | Deletes the sign-in marker of `mcp login`. Exit 1 for an unknown server or one without OAuth, `FAKE_CLAUDE_MCP_LOGOUT_EXIT` otherwise. |

- **State:** `<CLAUDE_CONFIG_DIR>\fake-mcp-servers.json`, only under an explicit `CLAUDE_CONFIG_DIR`: names, scope, project, transport, the program's basename or the URL's origin, and the names of variables and headers. Never a value, an argument, a URL path or a client secret. A project-scope server is written to the cwd's `.mcp.json` as it was given.
- **The set:** added servers join chats, `mcp list` and `mcp login` (a local one in its project). A stdio one is pending, then connected; a remote one needs a sign-in unless it has an `Authorization` header.
- **Log:** `mcp_add` (`name`, `scope`, `stdin`, `bytes`, `outcome`, `client_secret`, `client_secret_flag`, `persisted`, `cwd`), `mcp_remove`, `mcp_logout`. Names and flags only.

### Legacy shapes

Earlier the fake sent shapes 2.1.330 does not send, and some tests relied on them. Each earlier behaviour stays reachable:

| Earlier behaviour | How to get it |
|---|---|
| One `system/init` at start | `FAKE_CLAUDE_STREAM_INIT=start` |
| Thinking text streamed | `FAKE_CLAUDE_THINKING_DISPLAY=summarized` |
| No `command_lifecycle` and `capabilities: ["interrupt_receipt_v1"]` | `FAKE_CLAUDE_CAPABILITIES=interrupt_receipt_v1` |
| `initialize` with `agents: []`, one output style, no `pending_*` arrays, `account.apiKeySource`, the plan's plain word; no `commands_changed` | `FAKE_CLAUDE_LEGACY=initialize` |
| `can_use_tool` with `decision_reason` only, and the earlier suggestions (a plan's `setMode`, a workflow's rules, a Bash call's session rule) | `FAKE_CLAUDE_LEGACY=permission` |
| Interrupt: `{still_queued: []}`, `cancel_queued` ignored, no `aborted` partial | `FAKE_CLAUDE_LEGACY=interrupt` |
| `result` without `terminal_reason`, `queued_turn_count`, `user_message_uuid(s)` (and without those echoes on the first reply frames), with a short per-turn `modelUsage` | `FAKE_CLAUDE_LEGACY=result` |
| No `rate_limit_event`; no `system/status` `requesting` | `FAKE_CLAUDE_LEGACY=rate-limit,requesting` |
| No `tool_progress` | `FAKE_CLAUDE_HEARTBEAT_MS=0` |
| Transcript created at start | `FAKE_CLAUDE_LEGACY=transcript` |
| The earlier tool list with `TodoWrite`, and the `todo` scenario | `FAKE_CLAUDE_LEGACY=tools` |
| `assistant` messages with the call's final `stop_reason` and output count, after their `content_block_stop`; `message_delta.usage` with `output_tokens` only | `FAKE_CLAUDE_LEGACY=assistant` |

`FAKE_CLAUDE_LEGACY` takes several items, comma-separated. `session_state_changed` needs `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, so it was never sent by default.

`auth login [--claudeai|--console|--sso]` is simulated for the no-console sign-in: it waits `FAKE_CLAUDE_LOGIN_MS` (200), prints two lines and exits with `FAKE_CLAUDE_LOGIN_EXIT` (0); `FAKE_CLAUDE_LOGIN=tty` makes it exit 1 when stdin is not a console. It never writes credentials; the sign-in state still comes from `FAKE_CLAUDE_AUTH`. With `FAKE_CLAUDE_AUTH=folder` every account folder has a state of its own: `auth login` that exits 0 writes `<CLAUDE_CONFIG_DIR>\fake-sign-in` (the text of `FAKE_CLAUDE_LOGIN_AS`, `claude.ai`), `auth logout` removes it.

## Print mode (`-p`)

- The prompt comes from the positional argument, else from stdin. With `--input-format stream-json`, one turn runs per `{"type":"user",...}` line on stdin, and the process ends at end of input.
- Validation, as in the real CLI:
  - `--output-format stream-json` requires `--verbose`.
  - `--input-format stream-json` requires stream-json output.
  - `--bg` is rejected.
  - Empty input: `Error: Input must be provided ...`. All of these exit 1.
- Stream-json output, in order:
  1. `system/init`: `session_id`, `claude_code_version`, `tools`, `apiKeySource` (`none` for claude.ai, `ANTHROPIC_API_KEY` for `api_key`), `model`, `permissionMode`, `plugins`, `cwd`, `uuid`.
  2. `assistant` messages with `tool_use` / `text` content and `usage`, plus `user` `tool_result` messages with `tool_use_result`.
  3. Partial `stream_event`s with `--include-partial-messages`.
  4. `system/hook_started` / `hook_response` (`src/hook_frames.rs`, the structured mode too): SessionStart and Setup hooks always, Notification, SessionEnd, PreCompact and PostCompact hooks never, the others with `--include-hook-events`. `hook_name` is the event and, after a colon, the value its matcher is tested against (`PreToolUse:Bash`, `SessionStart:startup`; the event alone when it has none). All starts of an event come before its hooks run, the responses after all have ended; a skipped or async hook has no response.
  5. User echoes with `isReplay: true` with `--replay-user-messages`.
  6. One `result` per turn: `subtype`, `session_id`, `is_error`, `num_turns`, `result`, `total_cost_usd` (session total), `usage`, `modelUsage`, `permission_denials`, `duration_ms`, `uuid`.
- `json` prints only the last result object; `text` prints only its text.
- What a turn does depends on words in the prompt (case-insensitive):

  | Prompt contains | Turn |
  |---|---|
  | anything | SessionStart, UserPromptSubmit (`prompt`, `prompt_id`, `permission_mode`). A `decision: "block"` or exit 2 rejects the prompt. Then an assistant reply, one MessageDisplay call per message (`turn_id`, `message_id`, `index`, `final`, `delta`), Stop and SessionEnd `other`. |
  | `tool` | An intro message, then one Bash call (`echo fake-claude`): PreToolUse, then PostToolUse (`tool_response`, `duration_ms`). PreToolUse `deny` / `allow` / `ask` are honoured (precedence deny > defer > ask > allow). |
  | `perm` | The same Bash call needs permission: PermissionRequest (`tool_name`, `tool_input`, `permission_suggestions`, no `tool_use_id`). A hook answer `hookSpecificOutput.decision.behavior` `allow` runs the tool; `deny` (with `message`) ends in a denial reply and Stop; no decision is a denial. `hookEventName: "PermissionRequest"` is required, as in the real CLI. |
  | `apierror` | No reply: StopFailure (`error: server_error`); no Stop. |

- Hooks: SessionStart, UserPromptSubmit, a single MessageDisplay per message (`index: 0`, `final: true`, full text), the tool hooks, Stop and SessionEnd `other`. A PermissionRequest no hook decides is denied and listed in `permission_denials`. `--permission-prompt-tool` is recorded but not called.
- `--max-turns N` counts model requests; a `tool` prompt needs two. Exceeding it gives `error_max_turns` and exit 1. `--max-budget-usd` gives `error_max_budget_usd`.
- `control_request` lines get an error `control_response`; the control protocol is not simulated.
- `FAKE_CLAUDE_AUTH=none` gives a `Not logged in · Please run /login` error result and exit 1.

## Hooks

Sources: every `--plugin-dir` (a plugin directory, or a folder whose children are plugins) contributes `hooks/hooks.json` with the top-level `"hooks"` wrapper. `--settings` contributes its `"hooks"` key. The plugin name comes from `.claude-plugin/plugin.json`. `"modules"` entries are checked to exist next to `hooks/hooks.json` but never executed. `--settings` `disableAllHooks: true` turns every hook off.

Matchers:

- `*`, empty or missing matches everything.
- Letters, digits, `_`, `-`, spaces, `,` and `|` form an exact list.
- Anything else is an unanchored regular expression.
- The tested field is `tool_name`, `source`, `reason`, `notification_type`, ... per event. Events without matcher support ignore it.

HTTP handlers:

- A POST of the JSON input with `Content-Type: application/json`.
- `headers` values interpolate `$VAR` / `${VAR}` from the process environment plus the `--settings` `env` block. Only names listed in the handler's `allowedEnvVars`, and also in `httpHookAllowedEnvVars` when `--settings` defines it, are interpolated; anything else becomes empty.
- `allowedHttpHookUrls` (with `*` wildcards) filters URLs when defined.
- HTTP handlers on SessionStart and Setup are skipped, as in the real CLI.
- Responses:

  | Response | Result |
  |---|---|
  | 2xx, empty body | Success with no output. |
  | 2xx, JSON object | Parsed as hook output. |
  | 2xx, other body | Non-blocking error. |
  | Non-2xx, connection failure | Non-blocking error. |
  | Timeout | Cancelled. |

Command handlers:

- Exec form (`command` + `args`) spawns the executable directly. Shell form uses Git Bash on Windows (`CLAUDE_CODE_GIT_BASH_PATH`, next to `git.exe`, or the default install), else PowerShell; `shell: "powershell"` forces PowerShell. `sh -c` is used elsewhere.
- `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}` and `${CLAUDE_PROJECT_DIR}` are substituted.
- The JSON input goes to stdin.
- Environment: the effective environment minus `OTEL_*`, plus `CLAUDE_PROJECT_DIR`, `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`, `CLAUDECODE=1`, `CLAUDE_CODE_CHILD_SESSION=1`, `CLAUDE_CODE_SESSION_ID` and `CLAUDE_EFFORT`.
- Exit codes:

  | Exit | Result |
  |---|---|
  | 0 | JSON stdout is the output; plain text is allowed. |
  | 2 | Blocking. |
  | Other | Error, unless stdout is valid JSON. |

- `async: true` runs the handler in the background.

Timeouts and merging:

- Per-handler `timeout` is in seconds. Defaults: MessageDisplay 10 s, UserPromptSubmit 30 s, others 600 s.
- SessionEnd hooks share a 1.5 s budget. Settings-file hook timeouts raise it, up to 60 s; plugin timeouts do not. `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS` overrides both the budget and the per-hook default.
- All handlers matching an event run in parallel and their decisions are merged. PermissionRequest: deny wins, then allow.

Universal input fields: `session_id`, `transcript_path`, `cwd`, `hook_event_name`. `prompt_id` is added after the first prompt; `permission_mode` and `effort` are added on the events that carry them.

## Transcript

`<CLAUDE_CONFIG_DIR>/projects/<cwd with every non-alphanumeric character replaced by '-'>/<session-id>.jsonl`. Names longer than 200 characters are cut and get a hash suffix; the hash is not the real one.

- The file is created at SessionStart in print mode, and with the first user message in structured mode. Lines are appended per user prompt, assistant message (in structured mode one per content block, under the uuid of the `assistant` line that carried it; `FAKE_CLAUDE_LEGACY=assistant` keeps one per message) and tool result: `type`, `message`, `uuid`, `parentUuid`, `sessionId`, `cwd`, `version`, `timestamp`. These lines only resemble the internal real format.
- `--resume <uuid>` looks in the current project folder; `--resume <absolute .jsonl>` uses that file.
- `--fork-session` copies the transcript to a new id (the `--session-id` value when one is given), and SessionStart gets `source: "fork"`. The resumed transcript is never written to. The copy is made at start; `FAKE_CLAUDE_FORK_TRANSCRIPT=first-message` makes it with the fork's first message instead. `FAKE_CLAUDE_FORK_KEEPS_ID=1` ignores `--fork-session` (the conversation keeps the resumed id and its file, a CLI that did not fork), and `FAKE_CLAUDE_FORK_IGNORES_SESSION_ID=1` gives the fork an id of its own (for the init guard).
- `--resume-session-at <uuid>` (with `--resume`; alone it exits 1 with `Error: --resume-session-at requires --resume`): the resumed transcript must have an entry with that `uuid`, else it exits 1 with `No message found with message.uuid of: <uuid>`. With `--fork-session` the fork's copy keeps the lines up to and including that entry (also when the copy waits for the first message); a plain resume is only checked, not cut.

## Environment variables

`fake-claude --help` lists every knob with its values and default, from the registry in `src/knobs.rs` (a unit test fails when the sources read a `FAKE_CLAUDE_*` name the registry lacks). A knob is one line in the table next to the code that reads it: `src/knobs.rs`, `src/chat/mod.rs` (and its `init.rs`, `turn.rs`, `mcp.rs`, `extensions.rs`), or a scenario file under `src/chat/scenarios/`.

| Variable | Effect |
|---|---|
| `FAKE_CLAUDE_LOG` | Debug log path (JSON Lines). It records argv, the parsed flags, the names of all environment variables, and the values of `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_TMPDIR`, `TERM`, `COLORTERM`, `TERM_PROGRAM`, `TERM_PROGRAM_VERSION`, `GH_CONFIG_DIR` and `GLAB_CONFIG_DIR`. It also records the session, every hook call (status, header names, no values) and turn events. |
| `FAKE_CLAUDE_VERSION` | Version number for `--version` and init (default `2.1.331`). |
| `FAKE_CLAUDE_AUTH` | `claude.ai` (default), `none` (logged out), `api_key`, or any other `authMethod` string. `folder`: each `CLAUDE_CONFIG_DIR` has its own state, changed by `auth login` and `auth logout`. |
| `FAKE_CLAUDE_LOGIN_AS` | With `FAKE_CLAUDE_AUTH=folder`: the `authMethod` a sign-in leaves (`claude.ai`). |
| `FAKE_CLAUDE_AUTH_DELAY_MS` | `auth status` sleeps this long before it answers (at most 120 s; a slow token refresh). |
| `FAKE_CLAUDE_AGENTS` | File echoed by `agents --json`. |
| `FAKE_CLAUDE_PLUGIN_LIST` | `refuse` (`plugin list` exits 1 with an error on stderr) or `garbage` (it prints text that is not JSON); unset, it answers. |
| `FAKE_CLAUDE_LIBRARY_MARKETS` | Comma-separated catalog sources that are already added at start (declared in user settings; no `network` event). |
| `FAKE_CLAUDE_LIBRARY_DELAY_MS` | Every library subcommand except `marketplace list`, and `plugin list --available`, sleeps this long first (at most 120 s). |
| `FAKE_CLAUDE_LIBRARY_FAIL` | `install`, `uninstall`, `enable`, `disable`, `configure`, `marketplace-add`, `marketplace-remove` or `marketplace-update`: that subcommand fails with `fake_failure`, exit 1. |
| `FAKE_CLAUDE_LIBRARY_NOISE` | `1`: every `--json` library result is preceded by decoy lines, one a JSON object that claims success. |
| `FAKE_CLAUDE_LIBRARY_CATALOG_MOVED` | `1`: the digest of a declared command changes on every install run, so `--accept-command` never matches. |
| `FAKE_CLAUDE_MCP_ADD` | `not-saved` (prints `was not saved`, exit 0), `unconfirmed`, `blocked` (a policy), or `echo` (an error that repeats the JSON it read). |
| `FAKE_CLAUDE_MCP_REMOVE` | `not-removed` or `unconfirmed`. |
| `FAKE_CLAUDE_MCP_LOGOUT_EXIT` | Exit code of `mcp logout` (not 0: the stored sign-in stays). |
| `FAKE_CLAUDE_SEED` | Seed (a number or any string) for session ids, message ids, tool ids and reply text. Timestamps stay wall-clock. The same seed gives the same session id, so use a fresh `CLAUDE_CONFIG_DIR` per run, or pass `--session-id`. |
| `FAKE_CLAUDE_MODEL` | Default model name (`fake-model`). |
| `FAKE_CLAUDE_FORK_KEEPS_ID`, `FAKE_CLAUDE_FORK_IGNORES_SESSION_ID`, `FAKE_CLAUDE_FORK_TRANSCRIPT` | `--fork-session` that keeps the resumed id, a fork that takes an id of its own, and when the fork's transcript is written (`start` or `first-message`); see Transcript. |
| `FAKE_CLAUDE_BYPASS_DISABLED` | `1`: bypass is off as by a policy the host cannot read (server-managed, `--restricted`). A start in `bypassPermissions` exits 1 with a message, and `set_permission_mode bypassPermissions` gets an error (`// shape:` texts). |
| `FAKE_HOOK_SINK_STDOUT`, `FAKE_HOOK_SINK_EXIT` | Output and exit code of `--fake-hook-sink`. |
| `CLAUDE_CONFIG_DIR` | Config directory, as in the real CLI. Files are written only when it is set. |
| `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS`, `CLAUDE_CODE_GIT_BASH_PATH` | As in the real CLI. |

## Known differences from the real CLI

- A terminal runs nothing: no turns, hooks, trust dialog or sign-in are simulated there, and piped stdout is treated like a terminal (the real CLI treats it as non-interactive).
- Defaults:
  - The model is `fake-model`.
  - The permission mode is `default`; the real interactive default has been `auto` since 2.1.283.
  - In print mode, transcripts are created at SessionStart, not lazily.
- Formats the fake guesses:
  - `auth status --text`, the `--bg` short-id format, the login screen and its texts.
  - The exit code of `-p` error results.
  - The exact error wording for `--setting-sources`, `--max-turns` and the stream-json format checks.
  - Structured mode. Recorded runs of the real CLI (`tests/conformance.rs`) settled most. Open:
    - one `rate_limit_event` per process (the real CLI repeats it as the use grows);
    - the shapes and order of `model_refusal_fallback`, `session_writes_lost` and `settings_not_in_effect` (the texts and the order are the fake's);
    - the MCP rows (whether a server that is not connected keeps `serverInfo` and tools, the scope of a plugin server, a `.mcp.json` `config` without `type`), the answer to `mcp_reconnect` for a server that still needs sign-in, the error and sign-in texts, and `plugin_errors` being absent when nothing failed;
    - the library's shapes: `shownCommand`'s fields, `configure --json`'s schema, `marketplace remove`'s `uninstalled`, a `deprecated` catalog row and `mcp list`'s lines;
    - the extension choices' shapes: the `plugin list --json` rows, `reload_plugins`' `held` and `cache_impact`, the `reload_skills` and `reload_output_styles` answers, and a denied MCP server being left out rather than listed `failed`.
- Structured mode queues a message sent during a turn as a turn of its own. The real CLI reads a `priority: next` message in the running turn.
- A console read of 0 bytes (Ctrl+Z) is ignored rather than treated as end of input.

## Deferred

- Recorded, scrubbed payloads and ANSI output from `fixtures/claude/<version>/`, replayed with session ids and paths rewritten.
- `--sessions <n>`.
- Plugin modules are never executed.
- The `--mcp-config` contents; MCP servers beyond the presets and the launch folder's `.mcp.json` (user and local scopes from `.claude.json` are never read); MCP resources and prompts.
- `--permission-prompt-tool` calls and the stream-json control protocol.
- Subagent, task, compaction and elicitation events; `idle_prompt` and the other notification types; StopFailure variants other than `server_error`.
- The background supervisor, so `agents --json` never lists `--bg` sessions; `attach`.
- Resume cost fields on SessionStart.
- Managed-policy simulation.
- `.zip` plugins.
