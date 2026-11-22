# Chat on the structured transport: contract and UI spec

Date: 2026-11-22. Status: accepted (ADR 0008). It supersedes the Terminal | Chat | Split parts of `ui-sessions.md`. Two tasks build against this file:
- the structured transport (Rust: adapter, process host, IPC);
- the chat UI (Svelte).

Where this file and the code disagree, the transport task updates this file in the same commit. §1-§4 and §6 describe the transport as built (task/p2-structured); §8 lists what changed against the first version, §7 what still needs the real CLI.

## 1. Process
- **Command line** (`structured::STREAM_FLAGS`, in this order): `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio`, then:
  - the session flags already generated: `--disallowedTools <deny rules>`, `--plugin-dir`, `--settings`, then `--session-id <uuid>` (first launch) or `--resume <uuid>` (every later launch);
  - **always** `--permission-mode <mode>` (whitelist `default`, `acceptEdits`, `plan`; `default` when the chat has none), so a project's `permissions.defaultMode` never picks the mode (B2 SDK-27, SDK-55);
  - `--model` and `--effort` only when the chat has them.
- **Never** `--bare`, `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `--permission-prompts` or `--no-session-persistence` (`structured::FORBIDDEN_FLAGS`; the launch refuses if one appears).
- **Environment:** the Appendix B block of the profile, the bridge port and token, `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` and `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1` (B2 SDK-76). `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_AGENT_SDK_*`, `CLAUDE_CODE_SIMPLE`, `CLAUDE_CODE_RESUME_*` and `CLAUDE_CODE_HOST_SCHEDULED_RUN` are never set.
- **Process host:** `dardanus_pty::process::PipeChild`, a pipe-based child, not a ConPTY:
  - stdin, stdout and stderr are anonymous pipes; only those three handles are inherited; `CREATE_NO_WINDOW`;
  - the child runs in a kill-on-close Job Object joined at creation, with the explicit environment block and the absolute exe path (the Win32 code is shared with the ConPTY host in `dardanus-pty/src/win.rs`);
  - stdout is read line by line on its own thread (NDJSON, each line capped at 16 MiB; a longer one is dropped with one `lineTooLong` warning); parsing is tolerant (§12.3);
  - stderr is kept as a bounded tail (40 lines) and never stored raw: an unexpected exit carries a cleaned, redacted excerpt of at most 1000 characters as `processExited.error`.
- **Bridge:** the session registers with the bridge (fresh tokens) like a PTY session, but its generated plugin has only the `Elicitation` HTTP hook (`plugin::STRUCTURED_HOOK_EVENTS`): no `PermissionRequest` hook (it would race the stdio host, B2 HOOK-99), no SessionStart relay, no mod and no statusline (neither applies in `-p`, B2 SDK-65). The stream carries everything else. The `--settings` file keeps the retention pin, the deny rules, the provider guard and `enabledPlugins`.
- **Handshake:** right after the spawn (part of the user's start) Dardanus sends one `initialize` control request. Its response marks the process ready and lists the slash commands (`commandsChanged`); its `account` is read for `apiKeySource` only and nothing of it is kept (it may carry the e-mail). A process that answers `initialize` with an error, or not at all, is ready at its `system/init`.
- **apiKeySource:** checked in the `initialize` response (when present) and on every `system/init`. Anything but `"none"` stops the chat at once through the job (nothing is written): a `warning` `apiKeySource`, a `turnFailed` `apiKeySource`, state `error` with reason `apiKeySource`; a send that waited for the process gets `apiKeySource`. A project or local `apiKeyHelper` refuses the launch before that (§1 trust gate, B2 SDK-71).
- **Lifetime:** one long-lived process per open chat. Each user message is one stdin line. The process exits on Stop, on app exit, at the idle ceiling, or on its own. On the next message the chat starts `--resume <conversation id>` first, invisibly to the user; the event stream continues across processes.
  - **Idle ceiling:** after 15 minutes (`SessionOptions::chat_idle_exit`) with no turn running, no card open, no control request pending and no background task, Dardanus closes stdin; the CLI ends (an end of input, nothing is written). The `processExited` has `idleExit: true` and the state is `exited` with reason `idle`.
  - **Resume target:** the conversation id Dardanus assigned with `--session-id`, or an id the CLI reported on its own stdout (`system/init`, `conversation_reset`), checked as a UUID; for a non-assigned id a transcript must exist in the profile's `projects\` folder (`vendor.rs`). Bridge data never chooses it.
- **Trust gate (§4.4, headless.md):** every structured launch (start and resume) needs a recorded trust for exactly what the folder runs now; otherwise `trustRequired`. `trust::inspect` reads only:
  - `.claude\settings.json` and `.claude\settings.local.json`: hooks (SessionStart and Setup flagged `sessionStart`), `env` keys (provider and credential names flagged `providerOverride`; values are never shown), helper commands (`apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`, `gcpAuthRefresh`, `otelHeadersHelper`, flagged `credentials`), `enabledPlugins`, `extraKnownMarketplaces` and the project MCP switches;
  - `.mcp.json`: its servers with their command line or URL;
  - the presence of `CLAUDE.md`, `.claude\CLAUDE.md` and `CLAUDE.local.md`;
  - the entry names (never the content) of `.claude\skills\`, `.claude\agents\` and `.claude\commands\`.

  The user clicks "Trust this folder" for the fingerprint the dialog showed. The fingerprint is a SHA-256 over the folder path and the sections above (values included, instruction files by presence), so an "always allow" rule the CLI writes to `settings.local.json` does not re-ask, but any change to what runs does. A project or local `apiKeyHelper` is `blocking`: chats cannot run in that folder (`projectApiKeyHelper`), whatever is trusted.

## 2. Events (core `Event`, kind in camelCase, payload camelCase)

Events are stored in the event log unless marked *transient*. Transient events go to the live channel only, with `seq` 0 (`EventKind::is_transient`).

| kind | payload | notes |
|---|---|---|
| `vendorSessionStarted` | `{ vendorSessionId, main: true, source: "init" \| "reset", assigned, model, permissionMode, cwd, tools[], slashCommands[], mcpServers[{name,status}], plugins[], apiKeySource, claudeCodeVersion, capabilities[], outputStyle, effort }` | from `system/init` (per process) and `conversation_reset` (`source: "reset"`, `trigger`); `vendorSessionId` is the checked UUID (removed when it is not one); `assigned` = the id Dardanus passed with `--session-id`; the session is refused if `apiKeySource` is not `"none"` |
| `statusChanged` | `{ state: "starting" \| "idle" \| "working" \| "needsYou" \| "error" \| "exited", reason?, status }` | `status` is the stored `SessionStatus`; `reason` with `error` (`trustRequired`, `apiKeySource`, `processExited`, `notSignedIn`, any launch code) and `exited` (`idle`) |
| `userPrompt` | `{ text, attachments: [{ kind: "image" \| "file", name, mediaType, bytes }], queued }` | `itemId` = the message's `uuid` on stdin; never the data; published just before the line is written (a failed write follows with the warning `inputNotSent` and the same `itemId`) |
| `agentTextDelta` | `{ messageId, blockIndex, delta, parentToolUseId? }` | *transient*, from `stream_event` `text_delta` (main conversation only) |
| `agentText` | `{ messageId, blockIndex, text, parentToolUseId?, truncated? }` | the final text of a block; `itemId` = `messageId:blockIndex`; the deltas of the same `messageId`/`blockIndex` add up to it; cut at 1 MiB |
| `agentThinkingDelta` | `{ messageId, blockIndex, delta, parentToolUseId? }` | *transient* |
| `agentThinking` | `{ messageId, blockIndex, text, redacted, parentToolUseId? }` | `redacted: true` with empty text for `redacted_thinking` |
| `toolCallStarted` | `{ toolUseId, name, kind, input, parentToolUseId?, mcpServer?, inputTruncated?, hiddenCharacters? }` | `kind`: `read`, `edit`, `write`, `bash`, `search`, `web`, `task`, `todo`, `plan`, `question`, `mcp` or `other` (`stream::tool_kind`); an input over 256 KiB is stored as `{ bytes }` with `inputTruncated`; `hiddenCharacters` when the input holds bidi or control characters |
| `toolCallFinished` | `{ toolUseId, result: { text, truncated, bytes, images? }, durationMs? }` | the result text is cut at 64 KiB for storage; image blocks are only counted |
| `toolCallFailed` | `{ toolUseId, error }` | a `tool_result` with `is_error` (a denial included), or `error: "processExited"` for calls still running when the process ended |
| `subagentStarted` / `subagentStopped` | `{ toolUseId, agentType, description, parentToolUseId? }`; stopped adds `failed` or `ended` | `toolUseId` of the `Agent`/`Task` call; children carry it as `parentToolUseId` |
| `taskListChanged` | `{ todos: [{ content, activeForm, status }], toolUseId, parentToolUseId? }` | from TodoWrite input |
| `turnCompleted` | `{ durationMs, numTurns, costUsd?, totalCostUsd?, usage: { input, output, cacheRead, cacheWrite }, contextTokens?, lastAssistantMessage, stopReason, permissionDenials }` | from `result`; `costUsd` is this turn (the change of the CLI's running total; absent when the total before is unknown, e.g. the first turn after an app restart); `totalCostUsd` as the CLI reports it (an API-equivalent estimate); `contextTokens` from the last main-conversation message |
| `turnFailed` | `{ subtype, message, interrupted?, startupFailureReason?, apiErrorStatus?, durationMs?, numTurns? }` | `error_max_turns`, `error_during_execution` (`interrupted: true` after Dardanus's interrupt), `error_max_budget_usd`, `api_error` (a `success` result with `is_error`), `apiKeySource` |
| `interactionOpened` / `interactionAnswered` / `interactionClosed` | `{ request }` / `{ requestId, optionId, handedBack: false, denied }` / `{ requestId, reason }` | permission, question (AskUserQuestion), plan (ExitPlanMode), elicitation; close reasons: `expired`, `cancelled` (the CLI withdrew it), `sessionEnded`, `closed`, `runtimeFilesChanged`, `internalError` |
| `compactionStarted` / `compactionFinished` | `{}` / `{ trigger?, preTokens? }` | `system/status` compacting and `system/compact_boundary` |
| `usageUpdated` | `{ usage, contextTokens, model }` | per main-conversation message when the usage changed |
| `rateLimitUpdated` | `{ status, resetsAt, utilization, rateLimitType, errorCode, rateLimits: [] }` | `rate_limit_event`, parsed tolerantly (B2 SDK-49); `creditsRequired` warning on `credits_required` |
| `backgroundTasksChanged` | `{ tasks: [{ taskId, taskType, description, subagentType }] }` | the full live set without ambient tasks |
| `notification` | `{ message, level, source }` | `system/informational` and `system/notification` |
| `processStarted` | `{ pid, exe, cliVersion, transport: "streamJson", vendorSessionId, resumed, cwd, permissionMode, model }` | per process |
| `processExited` | `{ exitCode, stopRequested, idleExit, runtimeRemoved, pid, error? }` | per process; the chat stays open |
| `warning` | `{ code, message, ... }` | codes: `unknownMessage` (`type`), `apiKeySource`, `inputNotSent` (`itemId`), `assistantError`, `creditsRequired`, `lineTooLong`, `runtimeFilesChanged`, `decisionDenied`, `internalError`, `statuslineOff` |
| `other` | see notes | `commandsChanged { commands: [{name, description?, argumentHint?}] }` (from `initialize` and `system/commands_changed`; richer than `slashCommands`), `permissionModeChanged { permissionMode, applied?, requested? }`, `modelChanged { model, applied }`, `permissionDenied { toolUseId, toolName, message, reason }`, `apiRetry { attempt, maxRetries, retryDelayMs, errorStatus, error }`, `subagentPrompt { text, parentToolUseId }`, `userMessage { text, synthetic, origin }` (user text the CLI emits itself), `interruptSent`, `stopRequested`, `idleExit`, `controlRequestRefused { subtype }` |

Rules:
- Subagent output is nested by `parentToolUseId`. Streamed deltas exist for the main conversation only (B2 SDK-36).
- Unknown stream-json message types (and `system` subtypes) become `warning` `unknownMessage` once per type and are otherwise ignored. Known types Dardanus does not show (`tool_progress`, `system/hook_*`, `system/task_*`, `system/thinking_tokens`, ...) are ignored silently.
- Strings shown to the user are cleaned after parsing: C0 controls except tab and line breaks, DEL, C1 and bidirectional controls are removed (B2 SDK-73). Tool inputs stay as the CLI sent them (cards show them in full) and are flagged with `hiddenCharacters`.

## 3. Approvals
- **Permission host: the stdio control protocol** (`--permission-prompt-tool stdio`). The CLI sends `{type: "control_request", request_id, request: {subtype: "can_use_tool", tool_name, input, permission_suggestions, tool_use_id, blocked_path, decision_reason, agent_id}}` and Dardanus answers `{type: "control_response", response: {subtype: "success", request_id, response: <PermissionResult>}}`. Why this route and not `dardanus-relay mcp`:
  - it is how the official SDKs (and so the Desktop Code tab, B2 SDK-78) become the `canUseTool` host; the request carries `permission_suggestions`, which the MCP tool contract does not (SDK-42), so the cards offer exactly the CLI's "always" choices;
  - decisions travel on the session's own stdin, never on a network endpoint: nothing on the bridge can answer (constraint 11), no extra MCP server or token, no 30 s connect wait, no exit 1 when the tool is missing at the first decision (SDK-41, SDK-42);
  - AskUserQuestion and ExitPlanMode are offered because a host is present (SDK-53/54);
  - it is undocumented for non-SDK clients (SDK-59), so it is the first item of §7. The MCP tool stays the fallback if a release drops it.
- **One route per session.** The structured plugin registers no `PermissionRequest` hook. MCP elicitations arrive on the plugin's `Elicitation` hook (the bridge holds it) and become elicitation cards; other `can_use_tool`-like control requests Dardanus does not serve get an error response (`controlRequestRefused`).
- **Requests become cards** (`mapper::map_decision`, the existing cards) with these payload additions: `route: "canUseTool"`, `toolUseId`, `blockedPath`, `decisionReason`, `agentId`, `parentToolUseId` (when sent), `defaultToNo` (open on Deny, no one-key approve), `hiddenCharacters`, `deniedWhenUnanswered: true`. `suppressAlwaysAllowRule` removes the always-allow options (SDK-81).
  - Permission: Allow once, the request's suggestions (session or settings scope, labelled by destination), Deny. Allow once answers `{behavior: "allow", updatedInput: <the original input>}`; a suggestion answers `{behavior: "allow", updatedInput, updatedPermissions: [<that suggestion>]}`.
  - AskUserQuestion: a form (`q0`..`qn`, restricted to the offered labels); the answer is `{behavior: "allow", updatedInput: {questions, answers: {<question>: <label, or labels joined with ", ">}}}`; Decline denies.
  - ExitPlanMode: Approve (`allow` + the plan input), Approve and accept edits (only when a `setMode` suggestion offers it: `updatedPermissions: [that suggestion]`), Keep planning (deny with the user's feedback as `message`).
- **No decision.** A card expires after 60 minutes (`SessionOptions::chat_decision_timeout`; `expiresAt` on the card): it closes (`expired`) and the call is denied. Process exit closes the open cards (`sessionEnded`; the CLI ends its prompts with its input). App exit ends the process. A changed runtime folder or an internal error denies every open card. Nothing is ever approved by the app.
- **No hand-back.** `optionId: null` denies, with `message` as the reason Claude sees. "Answer in terminal" does not exist.

## 4. IPC (desktop)
- `session_start(projectId, profileId, options: ChatOptions { model?, permissionMode?, effort? }, onEvents) -> SessionStarted { sessionId }`: refuses with `trustRequired` (no row is stored) and with every launch code (`notSignedIn`, `belowGate`, `profileBusy`, ...); a refused start leaves no row and no open chat. The process starts at once (states `starting` → `idle`).
- `session_send(sessionId, message: SendMessage { text, attachments: [{ name, mediaType, dataBase64 }] }) -> SendResult { outcome: "sent" | "queued" | "held", written, reason, warnings }`: user action only. Text ≤ 256 KiB; ≤ 20 attachments, each ≤ 10 MiB and ≤ 30 MiB together; `image/png|jpeg|gif|webp` go as image blocks, `application/pdf` as a base64 document, `text/*` and `application/json` as a text document; other types are `invalidValue`. `queued` while a turn runs or a card is open (written; the CLI queues it). When no process runs (after Stop, the idle ceiling, a crash, or an app restart) the send starts `--resume` first; refusals of that launch come back as errors (`trustRequired`, `apiKeySource`, ...). `held` only with `internalError`.
- `session_interrupt(sessionId)`: the control-protocol `interrupt`, only while a turn runs, once per turn (`noTurnRunning`, `interruptSent`). The turn ends with `turnFailed` `interrupted: true`; open cards are withdrawn by the CLI (`cancelled`).
- `session_stop(sessionId, force) -> StopResult { exited }`: the interrupt while a turn runs, then stdin closes, up to 8 s for the exit, then the job; `force` ends the tree at once. The chat stays open; the next message resumes it.
- `session_set_model(sessionId, model | null)` and `session_set_permission_mode(sessionId, mode)` -> `ApplyResult { applied: "now" | "nextStart" }`: a `set_model` / `set_permission_mode` control request while the process runs, otherwise (or when the CLI refuses it) at the next start. Stored per chat (`chat.options.<sessionId>`) for later starts. Modes outside `default`, `acceptEdits`, `plan` are `invalidValue`. A mode the CLI reports (`system/status`, e.g. after "Approve and accept edits") becomes the mode of the next resume.
- `session_attach_events(sessionId, afterSeq, onEvents) -> bool`: stored events after `afterSeq` first, then live events (transient deltas are live only, `seq` 0). True while the chat's process runs.
- `interactions_open(sessionId?)`, `interaction_answer(requestId, answer)`: existing; `optionId: null` denies with `message`.
- `project_trust_status(projectId) -> TrustStatus { trusted, fingerprint, items: TrustItemView[], blocking, acceptedAt, folder }` with `TrustItemView { kind, source, name, detail?, warning?, blocking }`, and `project_trust_accept(projectId, fingerprint) -> TrustStatus` (refused with `trustChanged` when the folder changed since it was shown, `projectApiKeyHelper` for a blocking folder).
- `chat_rename(sessionId, title)`: 1-200 printable characters. A chat without a title takes the first line of its first prompt (80 characters).
- **Removed from the session flow:** `session_resume`, `session_send_text`, the session terminals (`terminal_*` serve sign-ins only; `TerminalKind::session` is kept in the type but never sent).

## 5. Chat UI
- **Layout:** the UI v2 frame (sidebar, title bar). The session view is a centred column (max width about 820px) with the message list and a composer pinned at the bottom. A slim header holds:
  - title (editable);
  - project;
  - account;
  - model;
  - permission mode;
  - state.
  
  An optional right panel (toggle) shows Changes / Todos / Usage.
- **Messages:**
  - User messages sit in a subtle surface bubble aligned right, with attachment thumbnails.
  - Assistant text is full-width markdown:
    - safe rendering with no raw HTML;
    - code blocks with a language label and a copy button (syntax highlighting if a CSP-safe, licence-allowed highlighter fits; otherwise plain mono);
    - tables, lists and blockquotes.
  - Streaming appends per animation frame with no layout jump, and a soft caret while streaming.
- **Thinking:** a collapsed "Thought for Ns" row that expands to muted text.
- **Tool calls:**
  - compact rows: an icon by `kind`, a verb plus target ("Read `src/lib.rs`", "Ran `cargo test`", "Edited `session.rs` +3 −1", "Searched 'foo' in 12 files");
  - a spinner while running and a red mark on failure;
  - expand to see input and result (truncated with "Show more"); edits show the existing diff view;
  - consecutive reads and searches collapse into one group row.
- **Subagents:** a collapsible block "Agent · <type> · <description>" holding its own rows, with a live count while running.
- **Todos:** the latest TodoWrite list renders as a sticky checklist card above the composer while a turn runs (collapsible) and in the right panel.
- **Cards:** inline at their place in the stream and focused (permission with diff, question form, plan as markdown). The title-bar Inbox lists them.
- **Composer:**
  - multi-line, autosizing; Enter sends, Shift+Enter adds a newline;
  - paste or drop images become attachments;
  - `/` opens a command menu built from `slashCommands` of the init event;
  - chips for model, permission mode (Default / Accept edits / Plan) and effort;
  - while working, Send becomes Stop (interrupt), and Esc interrupts.
- **Turn footer:** after `turnCompleted`, a muted line with duration, tokens and cost if present.
- **States:**
  - starting ("Starting Claude Code…");
  - trust gate dialog;
  - refusals (existing);
  - errors with a [Retry] button that resumes on a user click;
  - exited sessions resume on the next message.
- **Performance:** the list is windowed for long chats; markdown is parsed once per completed block; rAF p95 stays under 16 ms while streaming.
- **Removed:**
  - the Terminal | Chat | Split control;
  - the terminal component in sessions;
  - the "Answer in terminal" button;
  - the terminal drawer.

## 6. Sign-in without a console
- **Add account.** `profile_login_start(profileId, mode: "browser", cols, rows, onOutput, onEvents) -> terminalId` runs `claude auth login` on the user's click, with the profile's environment in `profiles\<id>\login\`, on pipes, without a console and with no input. No method flag is passed: claude.ai is the CLI's default (`auth login --claudeai` is documented as the default, cli-help.md) and Dardanus does not pick a method for the user (constraint 1). The CLI opens the browser itself. `onEvents` gets `started { mode: "browser" }`, then `exited { exitCode }`, then `signIn { profile }` (the "Check sign-in" with `auth status`); `onOutput` stays silent. `terminal_close(terminalId)` cancels (the job ends it); `terminal_attach` re-attaches after a UI reload (`started`, then `exited` if it already ended).
- **Never** parse login output for codes, paste codes, or relay tokens (constraint 2): the output is drained and dropped, never stored or logged; only the exit code counts.
- **Fallback.** If the CLI needs an interactive console (it asks for a method, wants a pasted code, or needs a TTY), it fails here (a non-zero exit, `signIn` not signed in). The dialog then offers "Open sign-in console": `profile_login_start(profileId, mode: "console", ...)`, the existing embedded login terminal (plain `claude` for a first sign-in, `claude auth login` for a re-login), inside the dialog only. `TerminalInfo.kind` is `login { profileId, mode }`.
- **To check with the user's real CLI:** see §7.

## 7. Verify with the real CLI (2.1.330; none of this ran against the real CLI yet)
1. `--permission-prompt-tool stdio` makes a raw stream-json client the `canUseTool` host: `can_use_tool` control requests arrive with the fields above (`permission_suggestions`, `tool_use_id`, `blocked_path`, `decision_reason`, `agent_id`; whether `defaultToNo` / `suppressAlwaysAllowRule` are sent and under which spelling), and the `control_response` shape is accepted (B2 SDK-59).
2. Whether `can_use_tool` needs the `initialize` handshake first, and what `initialize` with only `{subtype: "initialize"}` returns (`commands`, `account.apiKeySource` values).
3. When `system/init` is emitted with stream-json input: at startup (fake-claude's default) or only with the first user message (`FAKE_CLAUDE_STREAM_INIT=first-message`). If only with the first message, the `apiKeySource` check happens after that message is written unless `initialize` reports it.
4. The `origin: {kind: "human"}` field and our `uuid` on user messages are accepted by raw `-p --input-format stream-json` (B2 SDK-68), and image and document content blocks in user messages work.
5. One `assistant` message per content block with a shared `message.id`, and `stream_event` block indexes equal to those blocks' positions (`blockIndex` matching between deltas and final text).
6. The `interrupt` control request ends the turn with `error_during_execution` and keeps the process; a pending `can_use_tool` gets a `control_cancel_request` (or how else it is withdrawn) (B2 SDK-61, SDK-62).
7. `set_model` and `set_permission_mode` control-request subtypes and payloads; whether a mode change emits `system/status` with `permissionMode`; ExitPlanMode's `setMode` suggestion and the mode after "Approve and accept edits".
8. AskUserQuestion's tool result text after an `updatedInput.answers` allow, and ExitPlanMode's after allow and deny.
9. Closing stdin ends the process promptly when idle, and cancels open prompts (headless.md "Stop a run with SIGTERM"); the exit code then.
10. `--resume <id>` keeps the same `session_id` in `system/init`; `total_cost_usd` after a resume includes earlier runs (headless.md says so for `json` output).
11. `--plugin-dir` with only an `Elicitation` HTTP hook loads under `-p`, and MCP elicitations reach it when a stdio host is present.
12. `conversation_reset` after `/clear` sent as a user message, and its `new_conversation_id`.
13. `rate_limit_event` field names (`resetsAt` seconds or milliseconds, `rateLimitType`) (B2 SDK-49).
14. `claude auth login` with no method flag and no console: does it open the browser and wait for the callback without a TTY, does it ever prompt (method, pasted code), and its exit codes for success, cancel and failure (B2 ENV-75, CLN-17). Whether a first-time profile needs the TUI's onboarding before `-p` works.
15. stderr content on a refused start with `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1`, and the `startup_failure_reason` values for a signed-out profile.
16. The idle ceiling of the CLI itself (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`) while stdin stays open, and whether background tasks keep the process up after stdin closes (B2 SDK-60).

## 8. Changes against the first version of this file
- §1: `--permission-prompt-tool stdio` (the host choice of §3); `--permission-mode` on every launch; the `initialize` handshake; `CLAUDE_CODE_STARTUP_FAILURE_RESULTS=1`; the structured plugin with only the `Elicitation` hook; the idle ceiling (15 min, stdin closed); the trust gate also lists helper commands, MCP switches, skills/agents/commands folders, and refuses a project `apiKeyHelper` (`projectApiKeyHelper`).
- §2: `statusChanged` also carries `status` (the stored `SessionStatus`); `vendorSessionStarted` gains `main`, `source`, `assigned`, `plugins`, `claudeCodeVersion`, `capabilities`, `outputStyle`, `effort`; `userPrompt` attachments gain `bytes` and the payload `queued`; `toolCallStarted` gains `inputTruncated`, `hiddenCharacters`; `toolCallFinished.result` gains `images`; `subagentStopped` gains `failed`/`ended`; `taskListChanged` gains `toolUseId`; `turnCompleted` gains `totalCostUsd`, `lastAssistantMessage`, `stopReason`, `permissionDenials` (`costUsd` is per turn); `turnFailed` gains `interrupted`, `startupFailureReason`, `apiErrorStatus`, subtypes `api_error` and `apiKeySource`; `processStarted`/`processExited` per process; the `other` kinds and warning codes listed in §2.
- §3: the stdio control protocol is the host; card payload additions; expiry 60 minutes; elicitations through the hook.
- §4: `session_start` takes `options: ChatOptions` and returns `{ sessionId }` only; `session_send` takes `message: SendMessage` and returns `SendResult`; `session_set_*` return `ApplyResult`; `project_trust_status` adds `blocking`, `acceptedAt`, `folder`; `project_trust_accept` returns `TrustStatus`; `chat_rename` added; `session_resume` and `session_send_text` removed.
- §6: `profile_login_start` gains `mode` (`browser` or `console`) before `cols`; `TerminalEvent` gains `started { mode }`; `TerminalKind::login` gains `mode`.

## UI deviations (task/p2-chat-ui)

Where the chat UI differs from §5 (and from the UI parts of §1, §3, §4 and §6), and why:

- **Adapter layer.** The UI reads events only through `$lib/chat/events.ts` (kind names as variants or `other`, payload fields, tolerant parsing) and calls the runtime only through the ports in `$lib/runtime/ports.ts`, which `$lib/runtime/ipc.ts` maps onto the generated bindings. A renamed event or command is a change in one of those two files.
- **Retry.** The IPC has no `session_resume`: a chat without a process starts again on its next message. [Retry] on an error therefore sends the user's last message again, on that click. A last message with images goes back into the composer instead (the event log keeps their names, not their data).
- **Effort** is chosen on the home composer for a new chat. In an open chat the chip shows it without a menu ("Effort is chosen when a chat starts"): no IPC changes it later. Model and permission mode go to the runtime, which applies them now or at the next start.
- **Models** offered: the account's default, then the aliases `opus`, `sonnet`, `haiku`. A reported id shows as its family and version ("Opus 4.5").
- **Attachments** are images only (PNG, JPEG, GIF, WebP; up to 5 MB each, 10 per message), although the runtime also takes PDF and text files. Thumbnails show for messages sent in this app run; messages replayed from the log show a chip with the file name.
- **The user's message** shows at once and is confirmed by its `userPrompt` (matched by text; `session_send` returns no item id). `inputNotSent` marks it "Not sent". A `held` send puts the text and images back into the composer with the reason.
- **Plan and question tool calls** are not rows: their cards stand for them. A read-only plan card can be reopened ("Show the plan").
- **Todos.** Only the last TodoWrite of a turn is a row, with its progress ("3 of 4 done"); the sticky card above the composer and the side panel show the list as it changes. The sticky card shows while a turn runs and hides once every item is done.
- **Cards** stay at the top level of the conversation, also for a subagent's tool, so a folded subagent block never hides a request. Cards whose request the CLI withdrew read "Closed without an answer"; expired ones "Expired: denied".
- **Thinking** is timed from the event before it to its final block (deltas are live only, so a replayed chat has no start time of its own).
- **Highlighting.** lowlight (MIT) with 22 highlight.js grammars (BSD-3-Clause), loaded on the first code block (a 97 KB chunk). Unknown languages, and fences still streaming, stay plain mono.
- **Streaming markdown.** Complete top-level blocks are parsed once and kept; only the growing tail is parsed per frame. When the final text equals what streamed, the streamed blocks stay as they are; otherwise the final text is parsed once. Lexing a suffix can differ from one full parse in rare cases (a link reference defined after its use).
- **Windowing.** Rows are measured as they render; rows above the viewport that change height move the scroll position by the same amount. While the view is at the bottom it stays there; scrolling up lets go, and a "Jump to latest" button (plus "N requests need you" when cards wait) brings it back. Browser find (Ctrl+F) only sees rendered rows.
- **Trust gate.** A start, send or retry refused with `trustRequired`, `trustChanged` or `projectApiKeyHelper` opens the dialog. "Trust this folder" records the trust and then continues that same action (the dialog says "Your message is sent once the chat starts"). A blocking folder shows why and offers only Close. A folder that changed while the dialog was open is read again.
- **Sign-in.** Continue (or "Sign in again") starts `profile_login_start` in browser mode on that click. A login that ends without a sign-in offers "Open sign-in console" (the runtime sends no separate "needs a console" signal). A login still open after a UI reload is rejoined in its own mode. The console (xterm.js) loads only when it is opened.
- **Stop** has no confirmation (the next message resumes the chat) and no "End process": the UI calls `session_stop` with `force: false`.
- **Stored terminal chats** (`transport: pty`) are read-only: the composer is replaced by a note and a New chat button; a send refused with `terminalSession` says the same.
- **Untitled chats** show the first line of their first prompt (80 characters) as soon as it is sent, the same rule the runtime stores; no event carries the stored title, and the list is not reloaded for it.
- **Header.** The title is renamed in place (click, Enter saves, Esc cancels) through `chat_rename`. Model and mode are shown as text; the composer chips change them. The title bar breadcrumb still shows the title too (UI v2).
- **Working row.** While a turn runs and nothing streams, a "Working" row shows the seconds of the turn, and "the API is busy, retrying (2 of 10)" on `apiRetry`.
- **Cost.** The footer shows the turn's `costUsd` when present (API-equivalent estimate, in the tooltip); the Usage panel shows the CLI's `totalCostUsd` when reported, else the sum of the turns.
- **Snapshots.** `scripts/ui-snapshot.mjs --launch=<url>` captures the dev mocks in a headless Edge of its own (no Tauri build). Its rAF numbers come without vsync, so they show long frames, not the display rate.
