---
status: accepted
date: 2026-11-24
decision-makers: lead agent; D1 (roadmap §9) decided by the lead under the user's standing delegation (STATUS, user decisions of 2026-11-22); the user may override it
---

# Control requests: classes and when they are sent

Accepted at the W2-00a merge (2026-11-24), together with D1 part (a) as stated below. D1 part (b), a launch-configuration request, is declined: the thinking display uses the launch flag only.

## Context and Problem Statement

On the structured transport (ADR 0008) Monolith writes two kinds of lines to a chat's stdin: user messages and `control_request`s. The CLI accepts about forty host-to-CLI subtypes (`docs/research/discovery-2026-11-22/protocol.md` §1.8). Some change state (`set_model`, `apply_flag_settings`, `stop_task`), some only read (`get_settings`, `mcp_status`, `get_context_usage`), and some are internal to the SDK bundle and conflict with the hard constraints (`claude_authenticate`, `claude_oauth_*`, `set_cwd`, `submit_feedback`, `remote_control`).

Hard constraint 4 (brief §3.4) allows stdin writes only from a user action in the window. Until wave 1 every control request followed from a click, except the launch's `initialize` and one read-only `get_settings` readback right after it. Waves 2 and 3 add many more requests (W2-04, W2-10, W3-02a/b, W3-05, W3-07). Without one rule and one code path, each work package would decide on its own when a request may go out, and a timer or the stdout reader could start writing.

## Decision Drivers

* Hard constraint 4: no stdin write that the user did not cause; no timers, retries or auto-continue.
* Hard constraint 11: nothing from a bridge endpoint can make Monolith write.
* Hard constraints 2, 10 and 12: the internal subtypes for sign-in, workspace trust and feedback must never be sent.
* Hard constraint 9 and cli-features.md §3.2: `apply_flag_settings` must not replace the generated `--settings` file's `permissions`, `env` or `hooks`.
* Parallel work: one module that later work packages extend by one row each.
* Undocumented requests for raw clients: a request the running CLI does not offer must fail cleanly, without a write.

## Considered Options

* A. Leave each request to its caller, with a review rule.
* B. One `ControlClient` with a class per subtype, typed requests per class and a proof value for user actions (chosen).
* C. B, plus read-only requests on panel open and after turns now (D1 decided in advance).

## Decision Outcome

Chosen option: B, with D1 part (a) added as a bounded carve-out. B enforces constraint 4 in the type system where Rust can, and with tests where it cannot. The carve-out lets a view the user opened read state; it never lets anything change state.

### Classes

Every host-to-CLI subtype Monolith can name is a `ControlSubtype` variant (`crates/monolith-adapter-claude/src/structured/control.rs`) with a wire name and one class:

| Class | Meaning | Sent when | Subtypes today |
|---|---|---|---|
| `Launch` | the protocol handshake of a launch the user started | once per process, right after the spawn | `initialize` |
| `UserAction` | changes the CLI's state, or makes it call out | only with the `UserAction` proof of the click that asks for it | `interrupt`, `set_permission_mode`, `set_model`, `set_max_thinking_tokens`, `apply_flag_settings`, `mcp_toggle`, `mcp_reconnect`, `get_usage`, `reload_plugins`, `reload_skills`, `reload_output_styles`, `rename_session`, `stop_task`, `background_tasks`, `cancel_async_message`, `rewind_files` |
| `ReadOnly` | reads, changes nothing, starts no model turn | only with a `ReadGrant`: the user's action, the launch's one readback, or a visible view the user opened (D1 (a), from W2-10) | `get_settings`, `list_permission_rules`, `mcp_status`, `mcp_read_resource`, `get_context_usage` (`summary` only), `get_task_output` |

`get_usage` only reads, but the CLI calls the plan-usage endpoint for it, so it needs a click. `get_context_usage` with `detail: "full"` makes token-count API calls and is never built as a read-only request.

The SDK bundle's internal subtypes have no variant, so they cannot be built: `claude_authenticate`, `claude_oauth_callback`, `claude_oauth_wait_for_completion`, `set_cwd`, `remote_control`, `submit_feedback`, `submit_survey_feedback`, `message_rated`, `ultrareview_launch`, the Chrome and dialog subtypes, `mcp_authenticate`, `mcp_oauth_callback_url`, `mcp_clear_auth` and the others protocol.md §1.8 lists. A `LaunchConfig` class, for one fixed request right after `initialize`, does not exist; it is added only if the user approves D1 part (b).

### The proof value and the grants

* State-changing requests exist only as `UserRequest` values. `ControlClient::user` takes `&UserAction` and is the only way to send them. `ControlClient::send`, the private writer behind it, is not visible outside `control.rs`, and `control_request` lines are written nowhere else.
* `UserAction::clicked(command)` is created once per user action, where that action enters the runtime: the desktop's `#[tauri::command]` handler, or the chat's own entry point that only such a handler calls (`set_model`, `set_permission_mode`, `apply_settings`, the interrupt, Stop). It is never stored. Two source-scan tests pin this: the adapter's `user_actions_come_only_from_user_entry_points` and the desktop's `user_actions_come_only_from_click_handlers`.
* Read-only requests exist only as `ReadRequest` values and need a `ReadGrant`. There are three kinds of grant: `ReadGrant::from(&UserAction)`, for example the effort readback after `apply_flag_settings` on the same click; `ReadGrant::launch`, which a process yields once, for the `get_settings` after `initialize`; and, since W2-10, `ReadGrant::from(&ViewOpen)` (below).
* `apply_flag_settings` takes a `FlagSettings`, which accepts only `effortLevel`, `ultracode`, `fastMode`, `skillOverrides`, `enabledPlugins` and `agent`. `permissions`, `env`, `hooks` and every other key are refused.

### Gating and refusals

* Each subtype has a requirement row (`ControlSubtype::requirement`): a capability from the process's latest init `capabilities`, and a minimum CLI version. A subtype the running process does not offer is refused before anything is written. The client publishes `controlRequestRefused {subtype, direction: "toCli", reason: "notOffered", requirement}`. No request sent today has a requirement. `mcp_read_resource` (`mcp_read_resource_v1`) is the first gated one.
* An error reply from the CLI is a `ControlError::Refused`. Existing callers keep their codes (`modeRefused`, `settingsRefused`, `interruptFailed`, the silent next-start fallback of `set_model`). The read-only route `ChatSession::read` publishes `controlRequestRefused {…, reason: "cliError", message}`.
* CLI-to-host requests Monolith does not serve still get an error reply and `controlRequestRefused {subtype}`, as before.

### D1: read-only requests while a view is open (accepted; built in W2-10 and W3-05)

D1 (roadmap §9) asked whether read-only requests may be sent without a separate click. Decision:
* Read-only requests are allowed only while the view that shows the answer is open: a panel, tab or popover the user opened, an explicit 500 ms hover over the item whose detail it fetches, or at most one request after each finished turn of the chat on screen while its view is open.
* Always-visible chips, hidden or background chats, and timers never trigger one.
* Rates per kind: `mcp_status` on open, then at 2, 5 and 15 s while a server is pending; `get_context_usage {detail:"summary"}` and `get_settings` on open and at most once per turn; `list_permission_rules` on open; `get_task_output` at most every 2 s while its expander is open, and only where no output file can be tailed.
* `get_usage` stays click-only, and so does every state-changing request.

W2-10 needed it first (`get_task_output` for an output expander) and added it:
* `ViewOpen::visible(command)` is the proof that a view the user opened is visible now. Only a desktop `#[tauri::command]` handler that such a view calls creates it (`session_task_output` with `visible: true`); it is never stored, the adapter never creates one (`user_actions_come_only_from_user_entry_points` checks that), and `ReadGrant::from(&ViewOpen)` grants read-only requests only.
* The rates live in `ControlSubtype::min_interval` and `ControlClient::read`: a request under a view's grant (and every `get_task_output`, a click included) sooner than its subtype's interval per key is refused without a write (`ControlError::TooSoon`). `get_task_output` is at most every 2 s per task; the passive tail of the task's output file (no stdin write) comes first and is read at most once a second.
* The runtime test `nothing_is_written_while_background_work_runs_with_only_the_composer` (`structured_tasks.rs`) runs background agents, a shell, a watcher and a cron with progress frames and counts the stdin lines with nothing asking: zero.
* W3-05 and W3-02a added their views' calls on the same grant (below).

W3-05 built the "on open and at most once per turn" rate for the Usage views (the panel's Usage tab, the context ring's popover):
* `session_usage_view` is the views' one call; its handler creates `ViewOpen::visible("session_usage_view")`. `ChatSession::view_reads` sends `get_context_usage {detail:"summary"}` and `get_settings` (`VIEW_READS`) with `ReadGrant::from(&ViewOpen)`, so the 1 s `min_interval` floor applies, and on top of it the process's `ViewLedger`: each kind once before the process's first finished turn and once after each finished turn (counted at each `result`), however often the view calls. A read the floor refuses before a write is released for the next call. The answers become `contextUsageReported` (a bounded projection) and `settingsReported` (`applied` only).
* The UI calls only from those two views, only while the view is open and the window visible (`UsageReads`): on open, then once after each `turnCompleted`. The context ring itself, always visible, sends nothing: its figure is the last response's usage and the turn's `contextWindow`.
* `get_context_usage` has no `full` variant (`ReadRequest::GetContextUsage` always carries `detail: "summary"`); `get_usage` is `UserRequest::GetUsage`, sent only by `check_plan_usage` on the "Check plan usage" click.
* Tests: the runtime test `the_ring_fills_from_the_turns_and_the_composer_alone_writes_no_reads` (`structured_usage.rs`) counts the fake's stdin across five turns with only the composer on screen: the launch's `initialize` and its one settings readback, the five messages, and no `get_context_usage` or `get_settings`. `an_open_usage_view_reads_on_open_and_at_most_once_per_turn` checks the rate; `control::tests::an_open_view_reads_each_kind_once_per_turn` the ledger; the vitest `usage.test.ts` the views' calls.

W3-02a built the `mcp_status` rate for the Extensions views (the panel's Extensions tab, the Session popover; docs/design/extensions.md):
* `session_extensions_view(sessionId, opened)` is the views' one call; its handler creates `ViewOpen::visible("session_extensions_view")`. `ChatSession::mcp_view` sends `ReadRequest::McpStatus` with that grant (the 2 s `min_interval` floor applies) only when the process's `McpWatch` allows it: on `opened`, then at 2, 5 and 15 s after the open while the last answer had a pending server (`MCP_WATCH_STEPS`), never at or after 20 s (`MCP_WATCH_WINDOW`). Missed steps are used up by one read. Any other call writes nothing and returns when the view may ask again (`nextInMs`).
* `mcp_toggle` and `mcp_reconnect` are `UserRequest::McpToggle` / `McpReconnect`, sent only with the `UserAction` of `session_mcp_toggle`, `session_mcp_reconnect` or `session_mcp_sign_in` (the reconnect after the CLI's own `claude mcp login` exits with 0, as part of that click). Each is followed by one `mcp_status` with `ReadGrant::from(&UserAction)`, and the open view's schedule restarts from the click. A server the chat's CLI did not report (`unknownServer`) or that the policy owns (`policyLocked`: managed servers under `mcpRestricted`, plugin servers under `extensionsReadOnly`) is refused before a write.
* The UI asks only from those two views, only while the view is open, the window visible and the process ready (`McpReads`, `trackMcpReads`). The composer's Extensions chip, always visible, counts from what arrived and sends nothing.
* `mcp_authenticate`, `mcp_oauth_callback_url` and `mcp_clear_auth` stay unrepresentable: MCP sign-in is the CLI's own `claude mcp login <name>` (`crate::mcp_login`), in browser mode with its output dropped, or in the embedded console.
* Tests: the runtime tests `pending_servers_connect_through_bounded_reads_while_the_view_is_open`, `a_server_that_stays_pending_is_asked_at_most_four_times_and_never_after_20_s` (an impatient view calling every 250 ms for 21 s writes four) and `the_composer_alone_writes_no_mcp_status_across_five_turns` (`structured_extensions.rs`, counted on the fake's stdin); `structured::extensions::tests` for `McpWatch`; the vitest `lib/extensions/extensions.test.ts` for `McpReads` and the call sites.

W3-07 built the `list_permission_rules` rate for the Permissions views (the panel's Permissions tab, Settings › Permissions; docs/design/permissions.md):
* `session_permission_rules(sessionId)` is the views' one call; its handler creates `ViewOpen::visible("session_permission_rules")`. `ChatSession::permission_rules` sends `ReadRequest::ListPermissionRules` with that grant once per call; the subtype's 1 s `min_interval` floor refuses a faster call before a write (`tooSoon`). Nothing goes out while no process is ready (`None`).
* The UI calls only from those two views, only while the view is open, the window visible and the process ready (`PermissionReads`): when the view opens (another chat, a new process count as an open) and on its Refresh click. No timer, no follow-ups.
* Read-only (roadmap L2): no typed request carries rules (`FlagSettings` refuses `permissions`; `update_settings` has no variant), and no app command writes one (`sessions::permissions::tests::no_app_command_writes_a_permission_rule`).
* Tests: the runtime tests `the_composer_alone_writes_no_list_permission_rules_across_five_turns` and `an_open_view_reads_once_and_a_call_within_the_floor_writes_nothing` (`structured_permissions.rs`, counted on the fake's stdin); the vitest `lib/permissions/permissions.test.ts` for `PermissionReads` and the call sites.

W3-07 also serves the CLI's `elicitation` requests (CLI to host) as cards answered on a click (ADR 0016); they are no host-to-CLI subtype and need no class.

**Amendment (CT-1, 2026-11-25; docs/design/redesign/context-tools.md 2.4, 6.2).** The Context panel replaces the Extensions and Usage views, and a launch reads what a stopped panel would otherwise not know:
* **Launch grant.** `ReadGrant::launch` is one grant per subtype with a budget (`LaunchReads {settings: 1, usage: 1, mcp: 24}`, `structured/launch_reads.rs`): after `initialize`, `get_settings`, `get_context_usage {detail: summary}` and `mcp_status`; then `mcp_status` while a server is pending (every 500 ms to 3 s, 1 s to 10 s, 2 s to 30 s after the process start), stopping at the first answer without a pending server, at the exit or on a stop. The probe and the sign-in launches take none.
* **Quiet reads.** The launch's reads and their answers neither move `last_activity` (idle exit is unchanged) nor count as the chat's control requests (`close_facts`).
* **View schedule.** `McpWatch` for the panel: one read on open, on a chat or process change, on the window's return and per finished turn (2 s floor); then every 5 s while a server is pending, for 60 s from the open or the last click (`MCP_VIEW_EVERY`, `MCP_VIEW_WINDOW` replace `MCP_WATCH_STEPS`, `MCP_WATCH_WINDOW`). `get_context_usage` and `get_settings` keep W3-05's rate, now from the Usage tab only.
* **Gone:** the disabling `mcp_toggle` (only `session_mcp_enable` sends `mcp_toggle {enabled: true}`, on a click), `list_permission_rules` with its views (CT-3), `restart_for_choices`, `reload_skills`, `reload_output_styles` and the held reload; `reload_plugins` stays for a failed plugin's Reload (a click).
* **Tests:** runtime tests in `structured_extensions.rs` (a launch with no pending server writes exactly one `mcp_status`; one that stays pending at most 24 and none after 30 s; five turns with the panel closed write none) and `structured_choices.rs` ("Turn off here" relaunches at the next message with one notice); the vitest `lib/context/reads.test.ts` for `ContextReads` and the call sites.

### Consequences

* Good: constraint 4 holds by construction. A timer, the stdout reader or the bridge has no `UserAction` and cannot build a state-changing request.
* Good: internal subtypes cannot be sent by mistake (constraints 2, 10, 12).
* Good: later work packages add a subtype by adding one variant with its class and requirement rows, one typed request and a test. The class test fails until the row exists.
* Good: requests the CLI does not offer fail without a write and with a reason the UI can show ("not available").
* Bad: the proof for today's entry points is created inside the adapter at the public method, not in the IPC handler. Keeping today's signatures, the runtime tests and the core `SessionHandle` trait unchanged costs that one indirection. The desktop scan test covers the gap.
* Bad: source-scan tests are text checks and can miss unusual code shapes; reviews still apply.

### Confirmation

* `structured::control::tests`: every subtype with its wire name and class; no internal subtype is representable; `FlagSettings` refuses `permissions`, `env` and `hooks`; today's requests keep their wire bytes (golden); today's requests have no requirement; the call sites of `UserAction::clicked`, `send_initialize`, `ReadGrant::launch` and `control_request`.
* `sessions::tests::user_actions_come_only_from_click_handlers` (desktop).
* Runtime tests `structured_control.rs`: `control_requests_reach_the_cli_only_from_the_users_calls`, `a_request_the_cli_does_not_offer_is_refused_without_a_write`, `an_offered_request_is_written_and_a_cli_error_reply_is_a_refusal` (fake-claude's `FAKE_CLAUDE_CAPABILITIES` knob).

## Pros and Cons of the Options

### A. Each caller decides

* Good, because there is no new code.
* Bad, because constraint 4 then depends on review alone. A timer-driven `mcp_status` would compile and pass review as easily as a click handler.

### B. One client, classes, proof value

* Good, because of the consequences above.
* Bad, because there is one more layer between the entry points and the stdin writer.

### C. B plus D1 decided now

* Good, because views could show live data sooner.
* Bad, because it would have enabled the triggers before any view needs them. B ships the mechanism now, and the triggers arrive with their views.

## More Information

* Roadmap §2.2 (the `structured.rs` hotspot), W2-00a, decision D1 (§9). protocol.md §1.8, §1.9 and §3. cli-features.md §3.2.
* Follow-ups:
  * W2-04 adds `cancel_queued` (`interrupt_cancel_queued_v1`) as a field-level check and decides the thinking-display request under D1 (b).
  * W2-10 added `stop_task`, `background_tasks`, `cancel_async_message` (user actions), `get_task_output` (read-only) and the view-open grant; `initialize` carries `forwardSubagentText` and, since W3-01a, `perTaskStopAffordance`. W3-01a's output expander is the first view on the view-open grant (`session_task_output` with `visible: true` every 2 s while it shows).
  * W3-05 added `get_context_usage` (summary) and `get_usage`; W3-02a added `mcp_status` (read-only, the Extensions views' schedule), `mcp_toggle` and `mcp_reconnect` (user actions).
  * W3-07 added `list_permission_rules` (read-only, the Permissions views: on open and Refresh).
  * W3-02b added `reload_plugins` (`hold_on_cache_impact`, and `refuse_if_busy` where `reload_plugins_refuse_if_busy_v1` is offered), `reload_skills` and `reload_output_styles` (user actions, each a click), and `apply_flag_settings` with the chat's full `enabledPlugins` or `skillOverrides` map (typed `FlagSettings` builders only; `permissions` is never sent live). A held reload is applied only by the user's second click. `claude plugin list --json`, which the Extensions view reads once per open, is a CLI subcommand under the profile's CLI lock, not a control request.
  * CT-2 added no subtype: hook runs arrive on stdout because every launch passes `--include-hook-events` (chat-structured.md §2), so nothing asks for them and `get_hooks_listing` stays without a variant.
  * W2-02f removed `file_suggestions` (W3-06b) with its rate: the `@` picker asks W4-05's index. V1 (F7) saw the CLI's answer empty for its first two seconds, then also with absolute paths in the account's synced skills, whose folder names are the organization's and the account's ids. No request of that name exists any more (`stream::tests::paths_with_account_ids_reach_no_event`).
