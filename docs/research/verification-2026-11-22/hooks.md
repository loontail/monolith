## Hooks and MessageDisplay

B2 checked 128 claims in this area. 64 are confirmed, 46 are new facts, 6 are partially confirmed, 1 has changed, 1 is contradicted, 2 were not found and 8 need a spike. The hook plumbing the brief relies on holds up: the HTTP hook shape with `allowedEnvVars`, the PermissionRequest and Elicitation reply schemas, exec-form SessionStart through the relay, MessageDisplay batching and the SessionEnd budget are all confirmed. The corrections fall into six areas:
- The input gate's notification signals lag by about 6 s.
- UserPromptSubmit also fires on turns the CLI starts itself.
- `allowedHttpHookUrls` and `httpHookAllowedEnvVars` are lists merged across all settings files, not managed-only switches.
- `allowManagedPermissionRulesOnly` silently drops the §9.4 deny rules.
- Any stdout from the relay is injected into Claude's context.
- `quota_auto_resume_*` marks only the end of a usage-limit wait.

The Task tools, and with them TaskCreated and TaskCompleted, are off by default on the current default model.

Evidence references point into the B2 docs cache. The `pages/` prefix is dropped from page paths, `CHANGELOG` means `external/github-CHANGELOG.md`, and `brief` means `brief-2026-11-22.md`.

### Deltas

#### §3 Hard constraints (item 4)
- **[high] §3 item 4; §A.1 per-session --settings**
  - Fact: `autoContinueAtUsageLimit` defaults to true and is read only from user settings, `--settings` and managed settings. When none of those sets it, a project or local file that sets it turns the feature off. When `--settings` sets the key, `/config` hides the row. The docs say the setting "grants unattended execution".
  - Change: the generated `--settings` never sets the key. Monolith never writes it to project or local settings, worktrees included. The user's own user or managed value stays authoritative.
  - Evidence: settings-reference.md:2676, 2688; interactive-mode.md:795. (GAP-HOOK-12)

#### §4.2 Default transport: PTY (input gate, sending)
- **[high] §4.2 input gate**
  - Fact: in terminal sessions, `permission_prompt`, `elicitation_dialog` and `elicitation_url_dialog` fire only after about 6 s without typing, and each keystroke defers `permission_prompt`. A dialog answered quickly may never produce a notification. A request queued behind another dialog can notify while it still waits (2.1.257). `agent_needs_input` has the same ~6 s, keystroke-dependent timing in its foreground cases. These hooks run even with desktop notifications off.
  - Change: mark the notification condition as a lagging backstop, not the signal that a dialog is open. The immediate signals stay an open PermissionRequest or Elicitation request and OSC 7501.
  - Add: after a request closes without a decision ("Answer in terminal" or a timeout), keep the gate closed until the next tool or turn event, or until OSC 7501 leaves Blocked. The TUI dialog is presumably still open; this is the judge's inference, to verify at U2.
  - Evidence: hooks.md:2167, 2568, 2580, 2595, 2597, 2599, 2601; CHANGELOG:5567. (HOOK-02)
- **[high] §4.2 input gate; §8.4**
  - Fact: a sandboxed command's network-request prompt runs no PermissionRequest hook, so there is no open request and no card. The prompt appears while the Bash, PowerShell or Monitor call is running, when the session looks Working, so the rule "while Working, sending is allowed" could type into it.
  - Its only signals are:
    - `permission_prompt` after ~6 s (terminal sessions need 2.1.246+);
    - `claude agents --json` with `waitingFor: "sandbox request"`;
    - OSC 7501, if a spike shows it covers this prompt.
  - Scope: the sandbox runs only on macOS, Linux and WSL2, so native-Windows v1 cannot hit this prompt.
  - Change: record it as a requirement for the macOS/Linux port, with a fake-claude test for a network prompt that has no PermissionRequest.
  - Evidence: hooks.md:2169, 2572, 2589; sandboxing.md:13, 614, 619; agent-view.md:814; CHANGELOG:5812. (HOOK-03, HOOK-02)
- **[high] §4.2 Sending; §4.3; §A.2 UserPromptSubmit**
  - Fact: UserPromptSubmit also fires on turns the CLI starts itself:
    - a session-scoped scheduled task, including each `/loop` iteration;
    - a background subagent reporting back;
    - a cross-session message;
    - the usage-limit continuation prompt (on by default for claude.ai sessions; it does not resend the last message);
    - Code Mode output, before 2.1.328.
  - No input field says where a prompt came from.
  - Change, delivery check: keep a per-session pending-send record and match each `prompt` against it in order. Warn only when a pending send stays unmatched. Queued sends may be confirmed later, inside the running turn.
  - Change, mirror: render an unmatched UserPromptSubmit as one generic "turn started by Claude Code", never as the user's message. The session model accepts CLI-started turns without crediting them to the input gate.
  - Change, bridge: never block the continuation prompt, because blocking ends the wait and fires `_disabled`.
  - Evidence: hooks.md:35, 1527-1532; interactive-mode.md:380, 742, 755, 775; cross-session-messaging.md:59; CHANGELOG:493. (HOOK-10, GAP-HOOK-14)
- **[high] §4.2 Sending (bracketed paste)**
  - Fact, marking: only content behind a `[Pasted text #N]` placeholder is marked as pasted. That placeholder appears for a paste of more than 800 characters or more than three lines. Claude is told to follow instructions in a paste "only where the message you typed asks it to". Pastes can also arrive unmarked, for example in the first session after an install or upgrade.
  - Fact, the `prompt` field: it carries such pastes expanded, between `<pasted_content id="…">` wrapper lines. Typed slash commands and skills arrive as typed. Invisible Unicode is removed on Enter.
  - Change, what goes as paste: only third-party material (file excerpts, diagnostics, logs) goes as a bare bracketed paste. Text the user wrote (compiled line comments, the user's templates) goes as typed input or behind a typed instruction line.
  - Change, delivery comparison: strip the wrapper lines, ignore removed invisible Unicode and compare slash commands as typed. Never rely on the marking for safety.
  - Add S1/U2 checks: whether a short paste is marked; whether a fast write of more than 800 characters without bracketed-paste markers gets collapsed; the exact wrapper format.
  - Evidence: terminal-config.md:334, 336, 340; hooks.md:1548, 1563; env-vars.md:613; CHANGELOG:416, 2760, 3387. (HOOK-12, HOOK-11)
- **[medium] §4.2 input gate**
  - Fact: `agent_needs_input` fires in two cases:
    - a background session starts waiting while agent view is open;
    - in a foreground terminal session, after ~6 s without typing, for a teammate's terminal-setup question or for the auto-mode classifier-charges notice.
  - `agent_completed` fires only while agent view is open.
  - Change: document these triggers. Under agent view the notification may concern another session.
  - Evidence: hooks.md:2580, 2581. (HOOK-04)
- **[medium] §4.2 input gate (SessionStart)**
  - Fact: SessionStart hooks run in the background at launch, on resume or continue, and on /clear. A prompt sent before they finish waits for them.
  - Change: the relay's SessionStart hook must exit at once. SessionStart arriving means the session began, not that every SessionStart hook has finished.
  - Evidence: hooks.md:1301, 1305. (HOOK-07)
- **[medium] §4.2 Sending**
  - Fact: UserPromptSubmit command, http and mcp_tool hooks default to a 30 s timeout and hold the prompt until they finish. On timeout their output is discarded and the prompt still goes through.
  - Change: the endpoint must reply 2xx at once.
  - Evidence: hooks.md:1534, 1536. (HOOK-13)
- **[medium] §4.2 Sending (Interrupt)**
  - Fact: Esc pressed while hooks are still checking a prompt stops the check. The prompt does not reach Claude, and the typed text returns to the CLI input box. Esc during a turn keeps the queued messages and sends them right away.
  - Change: count a message as delivered only after UserPromptSubmit arrives. The Interrupt control shows that queued messages will be sent at once, and Monolith expects a UserPromptSubmit right after.
  - Evidence: hooks.md:1542; interactive-mode.md:392. (HOOK-14, HOOK-15)

#### §4.3 Chat mirror
- **[medium] §4.3**
  - Fact: the tool hooks have gaps. Cancelling a running tool fires no PostToolUseFailure. Validation rejections fire neither PreToolUse nor PostToolUseFailure. Files @-mentioned in a prompt are inlined with no PreToolUse. EndConversation skips both PreToolUse and PostToolUse.
  - Change: close tool rows that get no Post* event on Stop, StopFailure or turn end, and mark them interrupted or unknown. @-mention reads do not appear as tool calls.
  - Evidence: hooks.md:25, 1795, 2399, 2427. (HOOK-23)
- **[medium] §4.3**
  - Fact: settings, managed and plugin hooks also run inside subagents, and subagent tool events carry `agent_id` and `agent_type`.
  - Change: attribute tool events and PermissionRequest by `agent_id`.
  - Evidence: hooks.md:255. (HOOK-24)
- **[medium] §4.3; §A.2**
  - Fact: for the built-in web-fetch subagent, SubagentStart and SubagentStop run only hooks from managed settings, so plugin hooks never see it.
  - Change: show web-fetch work from WebFetch PreToolUse/PostToolUse instead.
  - Evidence: hooks.md:2665, 2705. (HOOK-25)
- **[low] §4.3**
  - Fact: UserPromptExpansion fires when a typed command, skill or MCP prompt expands. It carries `expansion_type`, `command_name`, `command_args`, `command_source` and `prompt`.
  - Change (optional): subscribe observe-only and return nothing, to label skill and slash-command turns. Its stdout is injected into context, see HOOK-64.
  - Evidence: hooks.md:1609, 1617. (HOOK-104)
- **[low] §A.2; §4.3**
  - Fact: on Windows without Git Bash, a failing shell-form PreToolUse or PermissionRequest command hook with `onFailure` unset can block the tool call. The PowerShell tool then replaces Bash entirely. This affects users' own hooks, not Monolith's.
  - Change: render PowerShell tool calls in the mirror and cards. Attribute "Git Bash wasn't found" blocks to the user's own hooks.
  - Evidence: hooks.md:946, 1881. (HOOK-103)

#### §5.6 History durability
- **[low] §5.6; §A.1**
  - Fact: the SessionEnd budget rises to the highest per-hook `timeout` in settings files, up to 60 s. `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS` overrides it. The docs do not say whether the generated `--settings` file counts as a settings file here.
  - Change: an extension through `--settings` is optional and unverified. Keep "acknowledge at once, archive after exit" as the design.
  - Evidence: hooks.md:3711, 3712. (HOOK-30)
- **[low] §5.6 (not found)**
  - Fact: the docs do not say whether SessionEnd fires on a crash or kill. They list only exit, /clear and interactive /resume.
  - Change: keep "no SessionEnd on crash" as an unverified assumption, not a documented fact.
  - Evidence: hooks.md:3709. (HOOK-31)

#### §8.1 Plan pane; §A.2 Task events
- **[high] §8.1; §A.2**
  - Fact: since 2.1.268, the task-tracking tools (TaskCreate, TaskGet, TaskUpdate, TaskList, TodoWrite) are offered by default only on Opus 4.7, Sonnet 4.6, Haiku 4.5 and earlier. Every other model, including unrecognized model IDs, needs an opt-in.
  - Consequence: the default model on Pro, Max, Ultra, Team, Enterprise and the API is Opus 5.5, so by default TaskCreated and TaskCompleted never fire.
  - Opt-ins: `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (2.1.233+, also accepted in a settings `env` block); a Task tool named in `--allowedTools` or listed in `--tools`; a background or cloud session.
  - Change, Plan pane: treat "no task list" as the normal state and still show the ExitPlanMode plan.
  - Change, Appendix B: step 2 strips an exported `CLAUDE_CODE_ENABLE_TODO_TOOLS` unless the per-profile allowlist keeps it or the profile's settings `env` sets it.
  - Change, policy: Monolith never turns the tools on by itself. At most it offers them as a user-chosen profile setting.
  - Evidence: tools-reference.md:630, 632, 636, 637, 641, 643, 650; interactive-mode.md:724; model-config.md:499; env-vars.md:305; hooks.md:2740; CHANGELOG:5150, 6149. (HOOK-89)

#### §8.2 Layout
- **[medium] §8.2**
  - Fact: PostModelSwitch (2.1.251+) fires after every model change, including automatic fallback and the model restored on resume. Only SessionStart sometimes carries `model`. A PreModelSwitch hook that times out blocks the switch.
  - Change: keep the header's model current from an observe-only PostModelSwitch, with no stdout and no additionalContext. Never register PreModelSwitch.
  - Evidence: hooks.md:771, 3620, 3628. (HOOK-105)

#### §8.4 Interaction cards
- **[high] §8.4 tool approvals**
  - Fact: `permission_suggestions` is not the list of options the TUI dialog shows:
    - some dialogs, such as file edits, never read it;
    - a dialog can withhold an option whose suggestion stays in the array, for example when managed `allowManagedPermissionRulesOnly` hides the always-allow choices;
    - a dialog can offer options that have no entry, such as "Yes, and switch to auto mode" (Bash prompts in Manual or acceptEdits mode when auto is available, 2.1.247+).
  - Echoing a received suggestion as `updatedPermissions` is still valid.
  - Change, labels: present card options as Monolith's own (suggestions plus Allow once / Deny) and do not claim they mirror the terminal.
  - Change, TUI-only options: leave them behind "Answer in terminal" and never synthesize a `setMode` for them.
  - Change, policy: under `allowManagedPermissionRulesOnly`, offer no rule-saving "Always" options. That includes `session` ones until a spike shows whether the CLI applies them.
  - Evidence: hooks.md:2177, 2270; settings-reference.md:815; permission-modes.md:186. (HOOK-34, HOOK-37)
- **[high] §8.4 ExitPlanMode plan approval (partially confirmed)**
  - Fact, still implementable: Approve is allow plus `updatedInput`; allow plus a `setMode` entry sets a mode; Keep planning is a deny with `message`.
  - Fact, changed meaning: a plain hook allow restores the mode that was active before plan mode. In 2.1.283+ terminal sessions that is often `auto`, not "manually approve edits". The hook path cannot clear context.
  - Fact, current TUI options:
    - "Yes, and use auto mode", which reads "Yes, auto-accept edits" without auto mode, or uses the bypass wording when bypass was enabled at launch;
    - "Yes, manually approve edits";
    - "No, keep planning";
    - an optional first clear-context option, hidden by default since 2.1.81.
  - Change, replace the card's options with:
    - **Approve**, labelled with the pre-plan mode. Track that mode from OTEL `permission_mode_changed` `from_mode` or from earlier hook `permission_mode`.
    - Other approve-with-mode options, only by echoing a matching `setMode` suggestion (destination `session`) when one is present.
    - **Keep planning**: deny with the user's feedback as `message` and `interrupt: false`.
    - Clear context and Answer in terminal stay in the TUI.
  - Change, §A.2: mark the "Approve and accept edits" example "[verify: suggestion present]".
  - Evidence: hooks-guide.md:450, 452; hooks.md:2177, 2213, 2243, 2270; permission-modes.md:88, 313-319, 331; CHANGELOG:9248; monitoring-usage.md:1200, 1202. (HOOK-40)
- **[medium] §8.4**
  - Fact: for an MCP tool whose server sets `_meta['anthropic/requiresUserInteraction']`, no hook can skip the approval prompt, with or without `updatedInput`.
  - Change: such cards offer only "Answer in terminal".
  - Evidence: hooks.md:2104; hooks-guide.md:958. (HOOK-44)
- **[medium] §8.4; §3.2**
  - Fact: for a URL-mode elicitation, a hook that returns `accept` skips the dialog, so the CLI never opens the URL. A decline from any matching hook overrides another hook's accept or cancel.
  - Change: either open the URL in the system browser after the user's click and then return accept, or return no decision and let the TUI handle it. A user's own decline hook overrides Monolith.
  - Evidence: hooks.md:3805, 3816. (HOOK-101)
- **[low] §8.4**
  - Fact: `askUserQuestionTimeout` (user or managed scope) can auto-continue an unanswered AskUserQuestion after 60 s, 5 m or 10 m idle, submitting the options already selected. Permission prompts and plan approval never auto-resolve. How this interacts with a pending hook is undocumented.
  - Change: turn AskUserQuestion cards read-only when PostToolUse or Stop arrives.
  - Evidence: settings-reference.md:2658; tools-reference.md:145. (HOOK-108)

#### §8.6 Usage, §8.7 Keys, §8.8 Notifications: usage-limit wait
- **[high] §8.6; §8.8 (contradicted)**
  - Fact: all three `quota_auto_resume_*` types fire when a usage-limit wait ends, not when it starts:
    - `_fired`: the task is continuing now;
    - `_stale`: the limit reset while the computer slept for more than ~30 min, and the CLI waits for Enter;
    - `_disabled`: the wait ended without continuing.
  - The Notification payload has only `message`, an optional `title` and `notification_type`. It carries no reset or continue time; the continue time appears only on the TUI's bottom lines.
  - Change: replace the §8.6 bullet with end-of-wait mappings: "Continued after usage limit", "Limit has reset: press Enter in the terminal to continue" and "Automatic continue ended without continuing". Never parse a time out of `message`. §8.8 quota toasts are end-of-wait only.
  - Evidence: hooks.md:2582, 2598, 2642, 2655; interactive-mode.md:744. (GAP-HOOK-01, GAP-HOOK-06, GAP-HOOK-19)
- **[high] §A.2 Notification types; §3 item 4**
  - Fact: on `quota_auto_resume_stale`, the CLI shows "Your usage limit has reset" and "Press enter to continue", then waits for the user to press Enter.
  - Change: §8.6/§8.8 show a toast or card whose click only focuses the terminal pane. Monolith never writes Enter, or anything else, to the PTY in response.
  - Evidence: hooks.md:2583; interactive-mode.md:756. (GAP-HOOK-03)
- **[medium] §8.6**
  - Fact: no hook marks the start of a wait, and many endings fire no quota type:
    - a user cancel (Esc, Ctrl+C, "Don't continue automatically");
    - the user sending a prompt;
    - exiting Claude Code;
    - the conversation changing hands (/login, clear or rewind, /resume, /teleport, /tui, /restart, a move to Desktop, background or cloud).
  - Since 2.1.326 a login change also stops the wait "with a notice, sending nothing". Whether that fires `_disabled` is undocumented.
  - Change: state that no documented signal shows a wait is in progress. Build no persistent "waiting" state from hooks, and treat the quota types as one-shot end events.
  - Evidence: interactive-mode.md:769-773; CHANGELOG:941. (GAP-HOOK-05)
- **[medium] §8.6; §A.5**
  - Fact: the status line's `rate_limits.five_hour` and `seven_day` `resets_at` is a reset time, not the continue time; continuation happens shortly after the reset, or earlier. Each window is dropped once its `resets_at` passes.
  - Verifier correction: the status line is not the only machine-readable source. The mod's `$.session.usage()` `rateLimits.resetsAt`, the mod `session.measure` event and the Agent SDK `rate_limit_event` carry one too. Opus/Sonnet windows are missing only from the status line.
  - Change: if §8.6 keeps a time hint, phrase it as "limit resets HH:MM (status line, as of HH:MM)", never as "resumes at".
  - Evidence: statusline.md:149, 194, 344; errors.md:946; interactive-mode.md:748. (GAP-HOOK-10)
- **[medium] §8.6; §A.2**
  - Fact: the wait, and so the quota types, exist only in interactive sessions signed in with a claude.ai subscription. They never occur for API keys, cloud providers, usage-based billing, background sessions, `-p` runs, or a gateway without a saved claude.ai login.
  - In some cases the CLI does not start the wait on its own: Remote Control or teammate sessions, resets more than 24 h away (weekly limits), or an Opus/Sonnet limit while running another model family. There it opens the usage-limit options menu once per reset window.
  - Change: scope §8.6 quota behaviour to terminal-mode claude.ai-subscription profiles.
  - Evidence: interactive-mode.md:782, 785, 789, 790. (GAP-HOOK-16)
- **[medium] §A.2 Notification types (quota semantics)**
  - `_fired`: fires at the reset, or earlier after `/usage-credits`, a sign-in after `/upgrade`, or `/model` during the wait. Under plan-mode model settings such as opusplan, the CLI waits for the reset instead. After a short sleep it also fires `_fired`, not `_stale`. The CLI then prompts Claude itself.
  - `_disabled`: fires when `autoContinueAtUsageLimit` was turned off, or the reset moved more than 24 h away, during a CLI-started wait; when the task kept hitting the limit; or when the continuation was blocked. It never fires on a user cancel.
  - Change: add both definitions to §A.2. After `_fired`, the session becomes Working with no Monolith input.
  - Evidence: hooks.md:2582, 2583, 2584; interactive-mode.md:755, 757, 775. (GAP-HOOK-02, GAP-HOOK-04)
- **[medium] §A.2 Notification types (`idle_prompt`)**
  - Fact: `idle_prompt` fires ~60 s after Claude finishes, only if the user has not typed and no background agent is running, and never during a usage-limit wait.
  - Change: do not use `idle_prompt`, or its absence, as the Idle signal.
  - Evidence: hooks.md:2598. (GAP-HOOK-09)
- **[medium] §8.7; §6.5**
  - Fact: during a wait, Esc at an empty prompt or Ctrl+C cancels auto-continue, and no hook reports it.
  - Change: §8.7 says that Esc or Ctrl+C reaching the PTY cancels the CLI's wait. Interrupt stays click-only and is never sent implicitly, for example on pane close or focus.
  - Evidence: interactive-mode.md:765; hooks.md:2584. (GAP-HOOK-18)
- **[low] §8.6**
  - Fact: automatic continue stops after three automatic continuations and shows "Automatic continue stopped after repeated usage-limit hits". The count resets when the user sends a prompt or picks an option in `/rate-limit-options`.
  - Change (optional): note the cap. Monolith does not offer to continue on the user's behalf.
  - Evidence: interactive-mode.md:759, 761. (GAP-HOOK-15)

#### §9.3 Loopback servers and tokens
- **[high] §9.3; §A.10 (changed)**
  - Fact, scope: `allowedHttpHookUrls` and `httpHookAllowedEnvVars` have scope "Any file" (user, project, local, managed), and their arrays merge across files. `--settings` sits above user, project and local and below managed.
  - Fact, effect: while either list is defined anywhere, an HTTP hook runs only if its URL matches the merged list. A header variable is interpolated only if both the hook's `allowedEnvVars` and the merged list name it; otherwise it becomes empty, so the Bearer header arrives empty.
  - Fact, managed lists: a managed list, even an empty one, does not exclude Monolith by itself: "a developer can add to an empty managed list". A repository's `.claude/settings.json` list, on the other hand, can block the bridge. Since 2.1.326 a managed list also restricts non-organization hooks, Monolith's included.
  - Fact, default: unset allows any URL.
  - The brief contradicts itself: §9.3 says "run without the HTTP bridge", §A.10 says "exec-form hooks through the relay".
  - Change:
    - Evaluate the merged lists from every source, not the managed list alone.
    - Treat the bridge as blocked when a merged list lacks a `http://127.0.0.1:<port>/hooks/*` pattern or `MONOLITH_BRIDGE_TOKEN`.
    - Never define either key in `--settings` when no source defines it.
    - Decide under hard constraint 8 whether Monolith may append its entries to an existing list. Recommendation: only to project, user or local lists; degrade for a managed list unless the user opts in.
    - Settle the §9.3 vs §A.10 conflict.
    - Confirm in a spike that `--settings` entries count toward the merged list.
  - Evidence: settings-reference.md:15, 3594, 3596, 3598, 3610, 3751; hooks.md:272, 509; managed-settings.md:371, 388; monitoring-usage.md:1758; claude-apps-gateway.md:473; settings.md:160; agent-sdk__typescript.md:598; CHANGELOG:932. (HOOK-50)
- **[medium] §9.3; §A.2**
  - Fact: a 2xx with a JSON-object body is parsed as hook output. A 2xx with any other body, such as "ok", is a non-blocking error. Non-2xx, connection failure and timeout are non-blocking failures.
  - Change: answer observation events with an empty 2xx body or `{}`. Log 401, 404 and 413 rejections as bridge faults, because they show up as hook errors in the CLI.
  - Evidence: hooks.md:983, 1079, 1080. (HOOK-53)
- **[medium] §9.3 body-size caps**
  - Fact: request size is undocumented. Inputs carry the full `tool_input` and `tool_response`, and PostToolBatch responses "can be large". Since 2.1.326 the CLI ignores `Content-Length` and `Transfer-Encoding` set in `headers`.
  - Change: caps must fit the largest payloads (Write content, Read and Bash output, PostToolBatch arrays), because a 413 drops the event silently. Measure the sizes in S2.
  - Evidence: hooks.md:2485; CHANGELOG:933. (HOOK-54)

#### §9.4 Data at rest; §A.10 Managed policy
- **[high] §8.4; §A.10 (affects §9.4)**
  - Fact: managed `allowManagedPermissionRulesOnly` makes the CLI do four things. It ignores allow, ask and deny rules in user, project, local and `--settings` files. It ignores `--allowedTools`. It hides the always-allow choices. It stops saving new rules.
  - Consequence: the §9.4 isolation deny rules live only in `--settings`, so this key drops them silently.
  - What still applies: `--disallowedTools` rules and the session's own deny and ask rules, including after a mid-session reload (fixed in 2.1.257). `--disallowedTools` accepts scoped rules such as `Read(...)`.
  - Change, §A.10 row: no rule-saving "Always" options; pass the §9.4 deny rules as `--disallowedTools` on every launch, as well as in `--settings` (they only restrict); show the key in the policy badge.
  - Change, §9.4: write the deny rules to both places [verify Windows path syntax for both].
  - Spike: whether an echoed `addRules` suggestion is applied under the key.
  - Evidence: settings-reference.md:815, 819; permissions.md:469; cli-reference.md:88; hooks.md:2177. (HOOK-37)

#### Appendix A.1 Per-process injection
- **[high] §A.1; §3.9 (hard constraint 9); exec-form fallback (brief:632)**
  - Fact: on exit 0, a command or `mcp_tool` hook's plain-text stdout reaches the model. On SessionStart, UserPromptSubmit, UserPromptExpansion and PostModelSwitch it becomes context. On PreCompact it becomes instructions for the compaction summary.
  - Also: exit 2 rejects the prompt on UserPromptSubmit. Stderr on exit 0 is never seen. Setup's JSON output fields are discarded.
  - Consequence: a stray log line from `monolith-relay hook SessionStart`, or from any event in the exec-form fallback, breaks constraint 9 without anyone writing `additionalContext`.
  - Change:
    - The relay writes nothing to stdout on observation events and logs only to `<MONOLITH_HOME>\logs\`.
    - It always exits 0 and never exits 2.
    - The only stdout allowed is one decision JSON for PermissionRequest or Elicitation in the exec-form fallback, after a user click.
    - HTTP handlers return empty 2xx bodies.
    - A unit test asserts empty stdout and exit 0 for every §A.2 event, including startup and error paths.
  - Evidence: hooks.md:405, 837-842, 846, 1078, 1080, 1372, 1480; brief:98, 569, 632. (HOOK-64)
- **[medium] §A.1 (partially confirmed)**
  - Fact: `modules` paths are relative to `hooks/hooks.json`, so `"./register.js"` resolves to `hooks/register.js`, not to a file beside `hooks/`. The docs' example saves the module there.
  - Change: place the module at `<runtime>\plugin\hooks\register.js`, or change the path to match.
  - Evidence: plugins__mods__reference.md:22; plugins__mods__create.md:128, 143. (HOOK-57)
- **[medium] §A.1**
  - Fact: a `--plugin-dir` copy whose manifest name matches a managed `enabledPlugins` id is not loaded. A `--plugin-dir` plugin silently replaces a same-named installed plugin. Only one plugin per name registers hooks and a hooks module.
  - Change: give the generated plugin a unique, Monolith-specific manifest name and detect the "copy ... ignored" condition.
  - Evidence: plugins__loading.md:425, 426, 437. (HOOK-59)
- **[medium] §A.1; Appendix B**
  - Fact: hook processes inherit Claude Code's environment minus the `OTEL_*` exporter variables. The CLI sets `CLAUDECODE=1`, `CLAUDE_CODE_CHILD_SESSION=1` and `CLAUDE_CODE_SESSION_ID` in them. With `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, credential-looking names are stripped, which likely includes `MONOLITH_BRIDGE_TOKEN`.
  - Change: the relay expects these markers and never passes them on. If the scrub removes the token (verify in S2), degrade the SessionStart signal rather than evade the scrub.
  - Evidence: hooks.md:775; env-vars.md:225, 421, 570. (HOOK-65)
- **[low] §A.1**
  - Fact: Setup fires only with `--init-only`, or with `--init` or `--maintenance` in `-p` mode, never on a normal interactive start.
  - Change: drop the Setup hook or keep it inert.
  - Evidence: hooks.md:1447. (HOOK-67)
- **[low] §A.1**
  - Fact: `preferredNotifChannel` changes only the CLI's own alert. Notification hooks still run, even with `notifications_disabled`, cannot block or modify notifications, and still emit `terminalSequence`.
  - Change (optional): note this in §A.1.
  - Evidence: hooks.md:2568, 2655. (GAP-HOOK-20)

#### Appendix A.2 Hooks
- **[medium] §A.2 Notification types (partially confirmed)**
  - Fact: the current set has 14 types. It adds `elicitation_complete` (an MCP server reports a URL-mode elicitation complete) and `elicitation_response` (a response is sent back to the server). Both can serve as "elicitation finished" signals that reopen the gate. The quota types need 2.1.234+, and `auth_storage_failure` needs 2.1.288+.
  - Change: extend the list and add these version gates.
  - Evidence: hooks.md:299, 2578, 2579, 2587; hooks-guide.md:201; CHANGELOG:6081. (HOOK-05, GAP-HOOK-08)
- **[medium] §A.2 common fields (partially confirmed)**
  - Fact: `prompt_id` is absent until the first user input. `permission_mode` is not sent on every event, and Manual arrives as `"default"`. `effort` is an object with a `level` key, not a string. There is a new common field, `scratchpad_dir` (2.1.257+).
  - Change: parse `effort.level`, add `scratchpad_dir`, and show `default` as Manual.
  - Evidence: hooks.md:756, 759, 760, 761. (HOOK-70)
- **[medium] §A.2 StopFailure (partially confirmed)**
  - Fact: `error` has 11 values: `rate_limit`, `authentication_failed`, `oauth_org_not_allowed`, `account_on_hold`, `billing_error`, `invalid_request`, `model_not_found`, `server_error` (also used for HTTP 529), `max_output_tokens`, `cloud_credential_error` (2.1.267+) and `unknown`.
  - Input also carries `error_details` and `last_assistant_message`, which holds the API error string. Output is ignored except `terminalSequence`.
  - Change: list all 11 values and map the six missing ones explicitly.
  - Evidence: hooks.md:315, 2965, 2967. (HOOK-82)
- **[medium] §A.2 (cf. §A.9)**
  - Fact: SessionStart `source: "fork"` covers `--fork-session` with `--resume` or `--continue`, the `/fork` background copy, `/branch`, and moving a conversation to the background. Forks report `fork` instead of `resume` since 2.1.214. SessionStart also carries optional `model`, `agent_type` and `session_title`, and resume and fork events add cost fields (2.1.251+).
  - Change: §A.9 should say that /branch fires source `fork`. Track `fork` in `vendor_sessions`.
  - Evidence: hooks.md:1299, 1311; CHANGELOG:6604. (HOOK-73)
- **[medium] §A.2 PermissionDenied**
  - Fact: PermissionDenied fires only on auto-mode denials. It does not fire for a manual denial in the dialog, a PreToolUse block or a deny rule. Its input is `tool_name`, `tool_input`, `tool_use_id` and `reason`. Auto has been the built-in starting mode for interactive terminal sessions since 2.1.283.
  - Change: treat it as "auto mode denied X". Close rows denied in the TUI or on a card from the card result or from Stop.
  - Evidence: hooks.md:2512, 2518. (HOOK-76)
- **[medium] §A.2 other events**
  - Fact: the brief does not mention TeammateIdle, InstructionsLoaded, ConfigChange (can block config changes), DirectoryAdded, FileChanged, WorktreeCreate (a handler replaces git's default behaviour), WorktreeRemove, PreModelSwitch (can block) or UserPromptExpansion.
  - Change: never register WorktreeCreate or WorktreeRemove, or the blocking-capable ConfigChange and PreModelSwitch. InstructionsLoaded and DirectoryAdded are optional observe-only extras.
  - Evidence: hooks.md:52, 55, 57, 3091. (HOOK-106)

#### Appendix A.7 Terminal status (PTY host)
- **[low] §A.7**
  - Fact: a user's hook can return `terminalSequence`, which the CLI writes itself in interactive sessions. Only OSC 0/1/2/9/99/777 and BEL are allowed; OSC 52, OSC 8, OSC 1337 and CSI sequences are rejected.
  - Change: the PTY layer should expect OSC 9 (including 9;4 progress), OSC 99 and OSC 777 from users' hooks, and treat them as terminal notifications, not bridge events.
  - Evidence: hooks.md:1113, 1135. (HOOK-107)

### Needs CLI or spike
- **[high] §A.2 / §8.4** (HOOK-41): the docs do not say whether ExitPlanMode's PermissionRequest carries a `setMode` entry in `permission_suggestions`. **S2:** capture the payloads. If none appears, either make a user-picked `{type: setMode, mode: acceptEdits, destination: session}` an explicit, documented exception to "nothing synthesized", or drop "Approve and accept edits".
- **[high] §9.3** (HOOK-52): whether the CLI sends an `Origin` header is undocumented. **S2:** also record User-Agent, any `x-*` headers, the exact Content-Type value (the charset is undocumented, HOOK-51) and redirect behaviour.
- **[high] §8.4** (HOOK-98): it is undocumented whether the TUI shows or accepts its own dialog while a PermissionRequest or Elicitation HTTP request is held open, and what happens to that request when the user answers in the terminal. **S2,** with the TUI part at U2.
- **[medium] §4.2** (HOOK-08): the docs say only that settings-file hooks wait for workspace trust. They do not say whether a `--plugin-dir` SessionStart can fire before the trust, login or onboarding screens finish (hooks.md:4302). **S1/S2.**
- **[medium] §9.3 / Appendix B** (HOOK-55): it is undocumented whether HTTP hook requests honour HTTPS_PROXY, HTTP_PROXY or NO_PROXY; the loopback exemption is documented only for WebSocket. **S2:** run with HTTPS_PROXY set. If hook requests are proxied, add `NO_PROXY=127.0.0.1,localhost` to Appendix B.
- **[medium] §8.4** (HOOK-99): no merge order is documented for conflicting PermissionRequest decisions. Per the hooks guide, all matching hooks run to completion before results merge, so an open card may delay the user's own hooks for up to 600 s. Per the verifier, a user hook cannot decide before Monolith in the TUI. **S2:** test a user hook returning allow, deny or nothing against each Monolith answer (allow, deny, Answer in terminal, timeout). Add a "decided elsewhere" card state. **S5** covers the `--permission-prompt-tool`/canUseTool path, where the first decision wins.
- **[medium] §A.2 StopFailure** (GAP-HOOK-11): it is undocumented whether a claude.ai plan usage-limit stop fires `StopFailure(rate_limit)`, and in what order StopFailure, the wait, `quota_auto_resume_fired` and UserPromptSubmit arrive. **S2** fixture capture, only from a real limit hit on a dev profile; fake-claude cannot invent it.
- **[low] §8.6 / §8.8** (GAP-HOOK-07): the docs give no `message` or `title` text for the quota types. **S2:** capture a real payload. Until then, toast wording is Monolith's own and keyed on `notification_type` only.

Follow-up checks raised inside delta items:
- **U2/S2** (HOOK-02): the gate state after "Answer in terminal" or a timeout.
- **S1, macOS/Linux port only** (HOOK-03): whether OSC 7501 reports sandbox network prompts.
- **S2/U2** (HOOK-10): whether UserPromptSubmit fires for each queued mid-turn message, and with what text.
- **S1/U2** (HOOK-12): short-paste marking, collapse of a fast write without bracketed-paste markers, and the exact `<pasted_content>` wrapper format.
- **S2** (HOOK-34, HOOK-37): the effect of an echoed `addRules` under `allowManagedPermissionRulesOnly`.
- **S2** (HOOK-40): which mode a hook approval restores after `--permission-mode plan`.
- **S2** (HOOK-50): whether `--settings` entries count toward the merged URL and env-var lists.
- **S2** (HOOK-65): whether `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` strips `MONOLITH_BRIDGE_TOKEN`.
- **S2** (HOOK-30): whether a timeout in the generated `--settings` raises the SessionEnd budget.
- **S2** (HOOK-54): payload sizes.

### Confirmed
- §3 item 4: the CLI's usage-limit options menu (`/rate-limit-options`, which can open on its own) is a dialog Monolith must not answer. `autoContinueAtUsageLimit` is CLI-owned, defaults to true and needs 2.1.234+. (GAP-HOOK-17, GAP-HOOK-13)
- §4.2: the four gate notification types exist, and the Notification payload has `message`, an optional `title` and `notification_type`. UserPromptSubmit carries `prompt`, plus `session_title` when the session has a custom title. (HOOK-01, HOOK-09)
- §4.3: the tool hook fields are as described. PreToolUse has `tool_name`, `tool_input` and `tool_use_id`, plus `mcp_server` for MCP tools (2.1.274+). PostToolUse adds `tool_response` and `duration_ms`. PostToolUseFailure has `error`, `is_interrupt` and `duration_ms`. PostToolBatch fires once per batch with `tool_calls[]`. Pre/PostCompact use the matcher values manual and auto, with `custom_instructions` and `compact_summary`. `Stop.last_assistant_message` is preferred over the lagging transcript. (HOOK-22, HOOK-26, HOOK-27)
- §A.3 MessageDisplay: the event was added in 2.1.152.
  - Calls: once per batch of completed lines in interactive runs, once per message in `-p` and SDK runs; no matcher; text-less messages are skipped.
  - Fields: `turn_id`, `message_id`, `index`, `final` and `delta`. `message_id` is not the API id, and `final` is the end-of-message signal.
  - Timing: each batch is held until the hook returns. The default timeout is 10 s, and an explicit 1 s is allowed. On failure the original text is shown.
  - Replies: omitting `displayContent` shows the original. The hook is display-only, and an empty 2xx equals exit 0. (HOOK-16, HOOK-17, HOOK-18, HOOK-19, HOOK-20)
- §5.6 / §A.1 SessionEnd: the 1.5 s default applies on exit, /clear and interactive /resume, and plugin-hook timeouts do not raise it. The `reason` values are clear, resume, logout, prompt_input_exit and other; `bypass_permissions_disabled` was removed in 2.1.234. (HOOK-28, HOOK-29, HOOK-32)
- §8.4: `permission_suggestions` is an optional array of permission-update entries. The "Always" destinations are session, localSettings, projectSettings and userSettings, with the documented paths. Echoing a suggestion as `updatedPermissions` is allowed. An empty 2xx means no decision, so the normal dialog applies. (HOOK-33, HOOK-35, HOOK-36, HOOK-95)
- §8.5: `session_crons` entries carry id, schedule, recurring and prompt (capped at 1000 characters), from CronCreate, ScheduleWakeup and /loop. (HOOK-79)
- §9.3: `url` is required. Header interpolation works only for variables listed in `allowedEnvVars`; unlisted ones become empty. The Bearer header shape matches the docs' example. The Content-Type is `application/json`; whether a charset is appended is undocumented. (HOOK-45, HOOK-46, HOOK-47, HOOK-51)
- §A.1:
  - Settings: `terminal_bell` is a valid `preferredNotifChannel` value. `--settings` `disableAllHooks: false` outranks project and local settings, and managed settings still win.
  - Handler types: HTTP handlers are supported on every listed event except SessionStart and Setup. SessionStart takes only command and mcp_tool hooks, and its mcp_tool hooks are skipped at launch (including `--continue` and `--resume`) but run after /clear or compaction. Setup takes only command hooks.
  - Plugin files: `hooks/hooks.json` needs the top-level `"hooks"` wrapper. `plugin.json` is required for a mod, and only `name` is required inside it.
  - Exec form: with `args`, the command runs with no shell (since 2.1.139). On Windows it needs a real .exe, and absolute paths with spaces are fine. (HOOK-06, HOOK-21, HOOK-56, HOOK-58, HOOK-60, HOOK-61, HOOK-62, HOOK-63, HOOK-66, HOOK-68)
- §A.2 events and fields:
  - Inputs: the universal input fields are as described, and `transcript_path` may lag. Every event name the brief lists exists. SessionStart sources are startup, resume, clear, compact and fork. CwdChanged carries `old_cwd` and `new_cwd`; whether /cd fires it is undocumented. Elicitation and ElicitationResult work as described.
  - Stop: carries `stop_hook_active`, `last_assistant_message`, `background_tasks` and `session_crons`. `background_tasks` types are as listed, and Monitor scripts show as `monitor` since 2.1.329. Stop is skipped on interrupts, and API errors fire StopFailure. No hook reports an interrupt.
  - Subagents: SubagentStart fires on spawn, on resume and for each in-process teammate message, with `agent_id` and `agent_type`. SubagentStop adds `agent_transcript_path` and `last_assistant_message`, and it also fires for internal agents, with an empty `agent_type`.
  - Task events: TaskCreated and TaskCompleted fire on TaskCreate and TaskUpdate (or when a teammate's turn ends) and are absent without the Task tools.
  - Windows: shell-form hooks run in Git Bash or PowerShell; exec form uses no shell and no shell prefix. (HOOK-69, HOOK-71, HOOK-72, HOOK-74, HOOK-75, HOOK-77, HOOK-78, HOOK-80, HOOK-81, HOOK-83, HOOK-84, HOOK-85, HOOK-86, HOOK-87, HOOK-88, HOOK-102)
- §A.2 PermissionRequest and replies:
  - Input: `tool_name`, `tool_input`, optional `permission_suggestions` and `mcp_server`, and no `tool_use_id`.
  - Reply shape: `hookEventName` is required. `updatedInput` replaces the whole input and is re-validated (unknown keys dropped since 2.1.300, re-ask since 2.1.323). `updatedPermissions` is allow-only; `message` and `interrupt` are deny-only. Exit 2 is ignored.
  - Failures: the default timeout is 600 s and output is discarded on timeout. Lower defaults apply on UserPromptSubmit, Pre/PostModelSwitch and MessageDisplay. Non-2xx responses and connection errors do not block. `onFailure: "block"` (2.1.295+) denies the request on failure.
  - Permission updates: the `setMode` entry types and mode values are as documented. `bypassPermissions` takes effect only in sessions launched with bypass available and is never persisted.
  - Tool answers: AskUserQuestion echoes `questions` and adds `answers`, with labels joined by commas for multi-select. An ExitPlanMode allow needs `updatedInput`. Elicitation replies use accept, decline or cancel, with `content` keys taken from `requested_schema`. (HOOK-90, HOOK-91, HOOK-92, HOOK-93, HOOK-94, HOOK-96, HOOK-97, HOOK-48, HOOK-49, HOOK-38, HOOK-39, HOOK-42, HOOK-43, HOOK-100)
