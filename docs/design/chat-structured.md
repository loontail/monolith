# Chat on the structured transport: contract and UI spec

Date: 2026-11-22. Status: accepted (ADR 0008). It supersedes the Terminal | Chat | Split parts of `ui-sessions.md`. Two tasks build against this file:
- the structured transport (Rust: adapter, process host, IPC);
- the chat UI (Svelte).

Where this file and the code disagree, the transport task updates this file in the same commit.

## 1. Process
- **Command line:** `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages`, plus:
  - the session flags already generated (`--settings`, `--plugin-dir`, `--session-id` / `--resume <uuid>`);
  - `--permission-prompt-tool` (§3);
  - optional `--model`, `--permission-mode` (whitelist: `default`, `acceptEdits`, `plan`) and `--effort`.
- **Never** `--bare` or `--dangerously-skip-permissions`.
- **Process host:** a pipe-based child, not a ConPTY:
  - stdin, stdout and stderr are pipes;
  - the child runs in the same kill-on-close Job Object, with the same explicit environment block and the absolute exe path (§6.5, Appendix B; reuse dardanus-pty's job/env code or factor it out);
  - stdout is parsed line by line (NDJSON, each line capped, e.g. 16 MiB), with tolerant parsing (§12.3);
  - stderr is kept as a bounded tail for error messages and never stored raw.
- **Lifetime:** one long-lived process per chat. Each user message is a stdin line. The process exits on Stop, on app exit, or after the idle ceiling. On the next message the chat resumes with `--resume <vendor session id>`, invisibly to the user.
- **Trust gate (§4.4, headless.md):** the first structured launch in a folder requires a recorded trust for that folder. It is shown as a dialog listing:
  - project `.claude/settings*.json` hooks;
  - `env` keys;
  - `.mcp.json` servers;
  - enabled plugins;
  - `CLAUDE.md` presence.
  
  The user clicks "Trust this folder". Trust is re-asked when that fingerprint changes.

## 2. Events (core `Event`, kind in camelCase, payload camelCase)

Events are stored in the event log unless marked *transient*. Transient events go to the live channel only.

| kind | payload | notes |
|---|---|---|
| `vendorSessionStarted` | `{ vendorSessionId, model, permissionMode, cwd, tools[], slashCommands[], mcpServers[{name,status}], apiKeySource }` | from `system/init`; refuse the session if `apiKeySource` is not `"none"` |
| `statusChanged` | `{ state: "starting" \| "idle" \| "working" \| "needsYou" \| "error" \| "exited", reason? }` | |
| `userPrompt` | `{ text, attachments: [{ kind: "image" \| "file", name, mediaType }] }` | `itemId` = Dardanus message id |
| `agentTextDelta` | `{ messageId, blockIndex, delta, parentToolUseId? }` | *transient*, from `stream_event` deltas |
| `agentText` | `{ messageId, blockIndex, text, parentToolUseId? }` | the final text of a block |
| `agentThinkingDelta` | `{ messageId, blockIndex, delta, parentToolUseId? }` | *transient* |
| `agentThinking` | `{ messageId, blockIndex, text, redacted, parentToolUseId? }` | |
| `toolCallStarted` | `{ toolUseId, name, kind, input, parentToolUseId?, mcpServer? }` | `kind`: `read`, `edit`, `write`, `bash`, `search`, `web`, `task`, `todo`, `plan`, `question`, `mcp` or `other` |
| `toolCallFinished` | `{ toolUseId, result: { text, truncated, bytes }, durationMs? }` | tool results are truncated for storage (e.g. 64 KiB) |
| `toolCallFailed` | `{ toolUseId, error }` | |
| `subagentStarted` / `subagentStopped` | `{ toolUseId, agentType, description }` | `toolUseId` of the Task call; children carry it as `parentToolUseId` |
| `taskListChanged` | `{ todos: [{ content, activeForm, status }] }` | from TodoWrite input |
| `turnCompleted` | `{ durationMs, numTurns, costUsd?, usage: { input, output, cacheRead, cacheWrite }, contextTokens? }` | from `result` |
| `turnFailed` | `{ subtype, message }` | `error_max_turns`, `error_during_execution`, startup failures |
| `interactionOpened` / `interactionAnswered` / `interactionClosed` | existing `InteractionRequest` and answers | permission, question (AskUserQuestion), plan (ExitPlanMode), elicitation |
| `compactionStarted` / `compactionFinished`, `usageUpdated`, `rateLimitUpdated`, `warning`, `processExited` | as today | |

Rules:
- Subagent output is nested by `parentToolUseId`.
- Unknown stream-json message types become `warning` once per type and are otherwise ignored.

## 3. Approvals
- **Permission host.** It is the stdio control protocol (`can_use_tool` control requests, answered with `control_response` allow/deny, `updatedInput` and the chosen `updatedPermissions` suggestion) or the documented `--permission-prompt-tool mcp__…` served by `dardanus-relay mcp`. The transport task picks one per headless.md (SDK-42, SDK-53/54, SDK-57/58) and documents why.
- **Requests become cards.** Each request becomes an `InteractionRequest` (existing cards):
  - Permission: options from the request's suggestions plus Allow once / Deny;
  - AskUserQuestion: a form whose answer is sent per the protocol;
  - ExitPlanMode: Approve / Approve and accept edits (only when offered) / Keep planning with feedback.
- **No decision.** Timeout, process exit or app exit closes the card read-only and the call is denied. Nothing is ever approved by the app.
- **No hand-back.** "Answer in terminal" does not exist in structured mode.

## 4. IPC (desktop)
- `session_start(projectId, profileId, options: { model?, permissionMode?, effort? }, onEvents) -> { sessionId }`: refuses with `trustRequired` when the folder is not trusted.
- `session_send(sessionId, { text, attachments: [{ name, mediaType, dataBase64 }] }) -> SendResult`: user action only. Images go as content blocks. Text sent while working is queued by the CLI.
- `session_interrupt(sessionId)`: the control-protocol interrupt, sent only while working.
- `session_stop(sessionId)`.
- `session_set_model(sessionId, model)` and `session_set_permission_mode(sessionId, mode)`: control requests where supported, otherwise applied on the next resume.
- `session_attach_events(sessionId, afterSeq, onEvents)`: stored events replay first, then live events (transient deltas are live only).
- `interactions_open`, `interaction_answer`: existing; `optionId: null` means Deny with the message.
- `project_trust_status(projectId) -> { trusted, fingerprint, items[] }` and `project_trust_accept(projectId, fingerprint)`.
- `chat_rename(sessionId, title)`.
- **Removed from the session flow:** the session terminals (`terminal_*` for sessions, `session_resume` with terminal channels). Login consoles keep `terminal_*`.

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
- **Add account.** It runs `claude auth login` on the user's click, with the profile environment. The CLI opens the browser itself. The dialog shows "Continue in your browser" with a spinner and waits for the process to exit, then runs `auth status`.
- **Never** parse login output for codes, paste codes, or relay tokens (constraint 2).
- **Fallback.** If the CLI needs an interactive console (it asks for a method, or a TTY is required), the dialog offers "Open sign-in console": the existing embedded login terminal, inside the dialog only.
- **To check with the user's real CLI:** which `auth login` flags select claude.ai without a prompt, and whether it runs without a TTY.
