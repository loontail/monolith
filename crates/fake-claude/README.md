# fake-claude

Dev-only test double of the Claude Code CLI at the process boundary (docs/brief.md §12.2). Every adapter test and performance budget in Dardanus runs against it, so automated tests never start the real CLI or call a model.

It accepts the flags Dardanus passes, answers `--version`, `auth status` and `agents --json`, runs a small interactive TUI or `-p` print mode that fire the documented hooks, writes a transcript, speaks the OSC 7501 terminal-status protocol, and floods output for performance tests.

Safety rules it keeps:

- It never calls a model or any network endpoint other than the hook URLs it is configured with.
- It never reads credential files. Sign-in state comes from `FAKE_CLAUDE_AUTH` only.
- It reads only what the command line names: `--settings` and `--plugin-dir`. User, project, local and managed settings are never read.
- It writes only under an explicit `CLAUDE_CONFIG_DIR`. Without one it reports the default `%USERPROFILE%\.claude` paths but writes nothing there.

Phase 1 is a skeleton. Later phases add recorded, scrubbed payloads from `fixtures/claude/<version>/` (see Deferred).

## Commands

| Invocation | Behaviour |
|---|---|
| `--version`, `-v` | Prints `2.1.330 (Claude Code)` (`FAKE_CLAUDE_VERSION` overrides the number). |
| `auth status [--json\|--text]` | JSON by default: `loggedIn`, `authMethod`, `configDirectory`, `loginExpiresAt`, in that order. `configDirectory` is `CLAUDE_CONFIG_DIR`, else `%USERPROFILE%\.claude`. `loginExpiresAt` is an ISO time one year ahead for `claude.ai` and `null` otherwise. Exits 0 when signed in, 1 when not. |
| `agents --json [--all] [--cwd <p>]` | Prints `[]`, or echoes the file named by `FAKE_CLAUDE_AGENTS` verbatim. `--all` and `--cwd` are accepted but not applied. Any option placed before `agents` fails with `error: unknown option '<opt>'`, as in the real CLI. Without `--json`: exit 1 (no agent view). |
| `-p` / `--print` | Print mode, see below. |
| no subcommand | Interactive TUI, see below. A positional prompt is submitted after SessionStart. |
| `--bg` | Prints an 8-hex short id and exits 0. No background supervisor is simulated. |
| `--flood <MB/s\|max>` | Fake-only. Writes ANSI-coloured lines at that rate (1 MB = 10^6 bytes; `max` or `0` = unthrottled) until killed, stdout closes, or `FAKE_CLAUDE_FLOOD_SECONDS` elapse. |
| `--fake-hook-sink <file> [args...]` | Fake-only; must be the first argument. A real `.exe` for exec-form command hooks in tests: it appends `{"args", "stdin", "cwd", "env", "otel_env_names", "dardanus_env_names"}` as one JSON line to `<file>`. It prints `FAKE_HOOK_SINK_STDOUT` if set and exits with `FAKE_HOOK_SINK_EXIT` (default 0). `DARDANUS_*` variables are recorded by name only. |
| `auth logout`, `install`, `update`, `mcp`, `plugin`, `attach`, `purge`, ... | Exit 1 with "not simulated". Nothing is ever installed or signed in. |

## Flags

Accepted and recorded in the debug log: `--plugin-dir` (repeatable), `--settings` (file, or inline JSON when the value starts with `{`), `--session-id`, `-r/--resume <uuid | absolute .jsonl>`, `--fork-session`, `-n/--name`, `--permission-mode`, `--model`, `--effort`, `--mcp-config`, `--add-dir`, `--fallback-model`, `--setting-sources`, `--allowedTools`/`--allowed-tools`, `--disallowedTools`/`--disallowed-tools`, `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `-p/--print`, `--input-format`, `--output-format`, `--verbose`, `--include-partial-messages`, `--replay-user-messages`, `--forward-subagent-text`, `--include-hook-events`, `--permission-prompt-tool`, `--max-turns`, `--max-budget-usd`, `--bg/--background`, `--ide`, `-h/--help`.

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
| Unknown `--resume` id | `No conversation found with session ID: <id>` |
| Bad number for `--max-turns` or `--max-budget-usd` | `... is invalid.` |
| Bad `--setting-sources` entry | `Invalid setting source` |

Real 2.1.330 options that fake-claude deliberately does not simulate also exit 1, so a test notices when Dardanus passes one. Examples: `--bare`, `-c/--continue`, `--tools`, `--safe-mode`, `--restricted`, `--no-session-persistence`, `--debug`, `--worktree`.

Effects:

- `--permission-mode manual` arrives in hooks as `default`.
- `--dangerously-skip-permissions` sets `bypassPermissions`.
- `--model` sets the model shown in hooks and the init message (default `fake-model`, or `FAKE_CLAUDE_MODEL`).
- `--effort` adds `effort: {"level": ...}` to tool and Stop hooks, and `CLAUDE_EFFORT` to hook processes.
- `-n` adds `session_title` and sets the terminal title.
- Bare names in `--disallowedTools` are removed from the init message's `tools`.

## Interactive mode

Runs on a console, a pseudo console (ConPTY) or plain pipes. When stdin is a Windows console it switches to raw VT input: `ENABLE_VIRTUAL_TERMINAL_INPUT`, no line input, no echo, no processed Ctrl+C. It also enables VT output processing and restores the previous modes on exit.

Startup:

1. Writes the title (`OSC 0`), turns on bracketed paste (`CSI ?2004h`), then writes the OSC 7501 capability probe `ESC ] 7501 ; ? ESC \` followed by DA1 (`CSI c`).
2. Waits up to `FAKE_CLAUDE_PROBE_MS` (300) for the reply `ESC ] 7501 ; ? [:states=...:kinds=...] ST`. ST is `ESC \` or BEL. A DA1 reply that arrives first means unsupported. A late reply is ignored. Other input that arrives during the wait is kept and processed afterwards.
3. Prints a banner. Settings errors and plugin warnings are shown there.
4. Shows a screen if one applies:
   - `FAKE_CLAUDE_AUTH=none`: a login screen with no SessionStart. Ctrl+C twice exits 1.
   - `FAKE_CLAUDE_TRUST=ask`: a trust dialog. `1`/Enter proceeds; `2`/Esc exits 1. Dardanus must never answer it.
5. Fires SessionStart (`source` `startup` | `resume` | `fork`, plus `model` and `session_title`).
6. Shows the `> ` prompt.

Keys:

| Key | Action |
|---|---|
| Enter (`\r`) | Submits. `\r\n` counts as one Enter. |
| Ctrl+J (`\n`) | Inserts a newline. |
| Bracketed paste | Inserted as text. |
| Backspace | Deletes a character. |
| Esc or Ctrl+C during a turn | Interrupts the turn. No Stop fires, and OSC 7501 reports `idle`. |
| Ctrl+C at the prompt | Clears a non-empty prompt. Twice within 2 s on an empty prompt: exits 0 (SessionEnd `prompt_input_exit`). |
| Enter during a turn | Queues the message; it is submitted when the turn ends or is interrupted. |

At end of input (pipes), queued work finishes, then SessionEnd `other` fires and the process exits 0. Tests must send `\r` for Enter.

Slash commands:

- `/exit` and `/quit`: SessionEnd `prompt_input_exit`, then exit 0.
- `/clear`: SessionEnd `clear`, then a new session id and transcript, then SessionStart `clear`.
- Anything else is an ordinary prompt.

What a turn does depends on words in the prompt (case-insensitive):

| Prompt contains | Turn |
|---|---|
| anything | UserPromptSubmit (`prompt`, `prompt_id`, `permission_mode`). A `decision: "block"` or exit 2 rejects the prompt. Then an assistant reply of four lines, one MessageDisplay call per line (`turn_id`, `message_id`, `index`, `final`, `delta`; the final batch has no trailing newline; `displayContent` replaces the text on screen only). Then Stop (`last_assistant_message`, `background_tasks: []`, `session_crons: []`, `stop_hook_active: false`). |
| `tool` | An intro message, then one Bash call (`echo fake-claude`): PreToolUse, then PostToolUse (`tool_response`, `duration_ms`). PreToolUse `deny` / `allow` / `ask` are honoured (precedence deny > defer > ask > allow). |
| `perm` | The same Bash call needs permission. See the permission flow below. |
| `apierror` | No reply: StopFailure (`error: server_error`) and OSC 7501 `error`; no Stop. |

Permission flow:

- The dialog is shown ("Allow? 1 yes / 2 no / Esc"). OSC 7501 reports `blocked:kind=permission`. PermissionRequest is sent in the background (`tool_name`, `tool_input`, `permission_suggestions`, no `tool_use_id`).
- A hook answer `hookSpecificOutput.decision.behavior` `allow` runs the tool. `hookEventName: "PermissionRequest"` is required, as in the real CLI.
- `deny` (with `message`) makes Claude continue with a denial reply and Stop. With `interrupt: true` the turn stops without Stop.
- An empty 2xx body, an error or a timeout gives no decision: the terminal answers. `1` or Enter allows; `2`, Esc or Ctrl+C rejects and interrupts the turn (no Stop). A terminal answer cancels the pending hook request.
- Notification `permission_prompt` fires only after `FAKE_CLAUDE_NOTIFY_DELAY_MS` (6000) with no keystroke; each key defers it. BEL follows when `--settings` sets `preferredNotifChannel: "terminal_bell"`.
- Mode effects: `bypassPermissions` skips the dialog; `dontAsk` denies without it.

OSC 7501 reports (rev 0.4 grammar: `ESC ] 7501 ; state=<s>[:kind=<k>] ESC \`) are sent only when the probe was answered. Kinds the reply does not list are dropped, and so are states missing from a `states=` list:

| Report | When |
|---|---|
| `idle` | After SessionStart, `/clear` and interrupts. |
| `working` | On submit and after a permission answer. |
| `blocked:kind=permission` | The permission dialog. |
| `blocked` | The trust dialog. |
| `blocked:kind=auth` | The login screen. |
| `done` | Turn end. |
| `error` | API error. |

Statusline: when `--settings` has `statusLine: {"type": "command", "command": ...}`, the command runs through the shell (no exec form). It runs at start and 300 ms after each assistant message, with the brief §A.5 JSON on stdin. `rate_limits` is included only for `claude.ai` and after the first response. Its first stdout line is printed above the prompt.

## Structured mode (`-p --input-format stream-json`)

The transport of Dardanus chats (ADR 0008), in `src/chat/` (`init.rs`, `turn.rs`, `control.rs`, one file per prompt scenario under `scenarios/`); shapes follow the Agent SDK reference. A signed-in `-p` run with stream-json input stays up and reads stdin on its own thread:

- One turn per `user` line; more lines queue. End of input finishes the queued turns and exits 0; a permission request still open gets a `control_cancel_request` and is denied.
- Output: `system/init` (at start; before the first turn with `FAKE_CLAUDE_STREAM_INIT=first-message`), per model call the partial `stream_event`s (`message_start`, block start/delta/stop with `text_delta`, `thinking_delta`, `signature_delta`, `input_json_delta`, `message_delta`, `message_stop`; main conversation only, with `--include-partial-messages`), one `assistant` message per content block (the same message id), `user` tool results with `tool_use_result`, subagent messages with `parent_tool_use_id` (text and thinking only with `--forward-subagent-text`), `system/status` on mode changes, and one `result` per turn (`usage`, `total_cost_usd` for the process, `num_turns`, `duration_ms`, `permission_denials`).
- Control protocol: `initialize` (commands with descriptions, models, an `account` whose `apiKeySource` the session checks; it also carries a placeholder e-mail that Dardanus must drop), `interrupt` (the turn ends with `error_during_execution` and `errors: ["Request was aborted."]`), `set_model`, `set_permission_mode` (followed by `system/status`). Other subtypes (for example `mcp_read_resource`) get `{"type":"control_response","response":{"subtype":"error","request_id":<same>,"error":"fake-claude: unsupported control request Some(\"<subtype>\")"}}` and the chat goes on.
- Permission host: with `--permission-prompt-tool stdio`, a call that needs approval, AskUserQuestion and ExitPlanMode send `can_use_tool` control requests (`tool_name`, `input`, `permission_suggestions`, `tool_use_id`, `decision_reason`) and wait for the `control_response`. An allow runs the call with `updatedInput`; ExitPlanMode applies a `setMode` in `updatedPermissions`. Without the flag AskUserQuestion and ExitPlanMode are unavailable and approvals go to a PermissionRequest hook or are denied.
- Prompt words: `think`, `slow` (a long reply streamed in 40 pieces, interruptible), `read`, `tool`, `perm`, `agent` (an Explore subagent), `todo`, `ask`, `plan`, `elicit` (the Elicitation hook), `big` (a 100 KB result), `hidden` (a bidi control in the Bash input), `apierror`, `bye` (exit 0 after the result), `crash` (exit 3 mid-turn).
- Knobs: `FAKE_CLAUDE_STREAM_DELAY_MS` (default 2), `FAKE_CLAUDE_API_KEY_SOURCE` (overrides `apiKeySource` in init and `initialize`), `FAKE_CLAUDE_CAPABILITIES` (a comma-separated list that replaces the `capabilities` of `system/init`; unset: `["interrupt_receipt_v1"]`, empty: `[]`; items trimmed, empty items dropped).
- Log events: `stdin` (type and subtype of every line, never content), `user_message` (`origin` kind and block types), `permission_answer` (behavior, whether `updatedInput` came, the count of `updatedPermissions`, the answers), `permission_cancelled`, `set_model`, `set_permission_mode`, `elicitation_answer`, `crash`.

`auth login [--claudeai|--console|--sso]` is simulated for the no-console sign-in: it waits `FAKE_CLAUDE_LOGIN_MS` (200), prints two lines and exits with `FAKE_CLAUDE_LOGIN_EXIT` (0); `FAKE_CLAUDE_LOGIN=tty` makes it exit 1 when stdin is not a console. It never writes credentials; the sign-in state still comes from `FAKE_CLAUDE_AUTH`.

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
  4. `system/hook_started` / `hook_response` with `--include-hook-events`.
  5. User echoes with `isReplay: true` with `--replay-user-messages`.
  6. One `result` per turn: `subtype`, `session_id`, `is_error`, `num_turns`, `result`, `total_cost_usd` (session total), `usage`, `modelUsage`, `permission_denials`, `duration_ms`, `uuid`.
- `json` prints only the last result object; `text` prints only its text.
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

- The file is created at SessionStart, and lines are appended per user prompt, assistant message and tool result: `type`, `message`, `uuid`, `parentUuid`, `sessionId`, `cwd`, `version`, `timestamp`. These lines only resemble the internal real format.
- `--resume <uuid>` looks in the current project folder; `--resume <absolute .jsonl>` uses that file.
- `--fork-session` copies the transcript to a new id, and SessionStart gets `source: "fork"`.

## Environment variables

`fake-claude --help` lists every knob with its values and default, from the registry in `src/knobs.rs` (a unit test fails when the sources read a `FAKE_CLAUDE_*` name the registry lacks). A knob is one line in the table next to the code that reads it: `src/knobs.rs`, `src/chat/mod.rs`, or a scenario file under `src/chat/scenarios/`.

| Variable | Effect |
|---|---|
| `FAKE_CLAUDE_LOG` | Debug log path (JSON Lines). It records argv, the parsed flags, the names of all environment variables, and the values of `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_TMPDIR`, `TERM`, `COLORTERM`, `TERM_PROGRAM` and `TERM_PROGRAM_VERSION`. It also records the session, every hook call (status, header names, no values), the probe result, every OSC 7501 report and turn events. |
| `FAKE_CLAUDE_VERSION` | Version number for `--version`, init and the statusline (default `2.1.330`). |
| `FAKE_CLAUDE_AUTH` | `claude.ai` (default), `none` (logged out), `api_key`, or any other `authMethod` string. |
| `FAKE_CLAUDE_AUTH_DELAY_MS` | `auth status` sleeps this long before it answers (at most 120 s; a slow token refresh). |
| `FAKE_CLAUDE_AGENTS` | File echoed by `agents --json`. |
| `FAKE_CLAUDE_SEED` | Seed (a number or any string) for session ids, message ids, tool ids and reply and flood text. Timestamps stay wall-clock. The same seed gives the same session id, so use a fresh `CLAUDE_CONFIG_DIR` per run, or pass `--session-id`. |
| `FAKE_CLAUDE_MODEL` | Default model name (`fake-model`). |
| `FAKE_CLAUDE_STEP_MS` | Delay between turn steps in the TUI (default 30; tests use 0). |
| `FAKE_CLAUDE_PROBE_MS` | Wait for the OSC 7501 reply (default 300). |
| `FAKE_CLAUDE_NOTIFY_DELAY_MS` | Idle time before the `permission_prompt` notification (default 6000). |
| `FAKE_CLAUDE_TRUST` | `ask` shows the trust dialog before SessionStart. |
| `FAKE_CLAUDE_FLOOD_SECONDS` | Stops `--flood` after this many seconds. |
| `FAKE_HOOK_SINK_STDOUT`, `FAKE_HOOK_SINK_EXIT` | Output and exit code of `--fake-hook-sink`. |
| `CLAUDE_CONFIG_DIR` | Config directory, as in the real CLI. Files are written only when it is set. |
| `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS`, `CLAUDE_CODE_GIT_BASH_PATH` | As in the real CLI. |

## Known differences from the real CLI

- A TUI on piped stdout: the real CLI treats a non-TTY stdout as non-interactive.
- Defaults:
  - The model is `fake-model`.
  - The permission mode is `default`; the real interactive default has been `auto` since 2.1.283.
  - Transcripts are created at SessionStart, not lazily.
- Formats the fake guesses:
  - `auth status --text`, the `--bg` short-id format, the login and trust screens and their texts.
  - The exit code of `-p` error results.
  - The exact error wording for `--setting-sources`, `--max-turns` and the stream-json format checks.
- Behaviour the fake decides because it is undocumented:
  - What happens to an open PermissionRequest HTTP request when the user answers in the terminal (the fake cancels it, HOOK-98).
  - Whether Stop fires after a terminal "No" (the fake treats it as an interrupt).
  - The OSC 7501 state and kind values Claude Code actually sends (TERM-38).
- Only one DA1 is sent after the probe. The real CLI also queries OSC 11, kitty keyboard flags, DSR and DA1 several times (S1 notes).
- A console read of 0 bytes (Ctrl+Z) is ignored rather than treated as end of input.

## Deferred

- Recorded, scrubbed payloads and ANSI output from `fixtures/claude/<version>/`, replayed with session ids and paths rewritten.
- `--sessions <n>`.
- The mod (`register.js`) is never executed, so there are no mod events.
- MCP servers and the `--mcp-config` contents.
- `--permission-prompt-tool` calls and the stream-json control protocol.
- Subagent, task, compaction and elicitation events; `idle_prompt` and the other notification types; StopFailure variants other than `server_error`.
- The background supervisor, so `agents --json` never lists `--bg` sessions; `attach`.
- Resume cost fields on SessionStart.
- Managed-policy simulation.
- `.zip` plugins.
