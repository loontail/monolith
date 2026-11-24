# Permissions view and the elicitation route

Date: 2026-11-24. Status: built in W3-07 (roadmap W3-07; L2, D1, L20). ADRs: 0009 (control-request classes, D1) and 0016 (elicitation route, proposed until V2 Q17).

Hard constraints: C4 (only the user's click answers a card; a view reads only while it is open), C8 (`noHookRoute` degrades the elicitation route), C9 (the bridge template only loses a hook), C11 (one network route less), brief §9.4 (Dardanus adds no allow rules).

## 1. The Permissions view (read-only)

**What it shows.** The rules a chat's CLI applies, as `list_permission_rules` reports them (protocol.md §1.8; sdk.d.ts:5125-5137, 5350-5373, 6141-6175): every rule with its behavior (allow, ask, deny), source and editability; the workspace folders; managed-only; the settings files the CLI skipped; and whether the CLI cut the answer (`withheld`).

**No write path (roadmap L2).** Dardanus never writes a permission rule. A rule reaches a settings file only through the user's answer on a card, which the CLI saves itself (chat-structured.md §3). No IPC command, typed control request or UI control changes a rule: `FlagSettings` refuses `permissions`, `update_settings` has no variant, and two tests pin the command list (`sessions::permissions::tests::no_app_command_writes_a_permission_rule`, vitest "no save IPC").

**When it reads (D1, ADR 0009).** Only while a Permissions view is open and on screen, and the chat's process is ready:
- when the view opens (the panel's Permissions tab is the shown tab; Settings › Permissions is the shown section; another chat; a new process);
- on its Refresh click.

No timer, no hidden chat, no always-visible chip. The runtime adds the subtype's 1 s floor (`ControlSubtype::min_interval`): a faster call is refused before a write (`tooSoon`), and the UI keeps the list it has.

### 1.1 Adapter and IPC

```rust
// crates/dardanus-adapter-claude/src/structured/permissions.rs
pub async fn ChatSession::permission_rules(&self, by: &ViewOpen) -> Result<Option<PermissionRules>, CoreError>
// apps/desktop/src-tauri/src/sessions/permissions.rs (in ipc/acl_commands.rs)
#[tauri::command] async fn session_permission_rules(session_id: SessionId)
    -> Result<Option<PermissionRules>, CommandError>   // ts: commands.sessionPermissionRules(sessionId)
```

- `None`: the chat has no ready process; nothing was asked.
- Refusals: `tooSoon` (nothing written), `controlRequestRefused` (the CLI does not offer it, or answered with an error; a `controlRequestRefused {subtype: "list_permission_rules", direction: "toCli", reason}` event follows), `controlFailed` (no answer in time).
- The handler is the only place that creates `ViewOpen::visible("session_permission_rules")` (`user_actions_come_only_from_click_handlers`).

### 1.2 `PermissionRules` (`dardanus_core::permissions`, built by `stream::permissions::rules`)

| Field | Type | Notes |
|---|---|---|
| `rules` | `PermissionRule[]` | at most 500; a row without a known behavior or a rule is dropped |
| `rules[].behavior` | `allow` \| `ask` \| `deny` | |
| `rules[].source` | string | the CLI's: `session`, `cliArg`, `localSettings`, `projectSettings`, `userSettings`, `policySettings`, `flagSettings`, `command`, `mcpMount`, `toolsNarrowing`, `mcpServerPolicy`, `hostCredential`, or a newer one (kept, 32 bytes) |
| `rules[].rule` | string | verbatim, capped at 1000 bytes; hidden characters stay (the UI shows them as tokens) |
| `rules[].description` | `{prefix, emphasis?, suffix?}` \| null | the CLI's reading; `emphasis` verbatim, the rest cleaned |
| `rules[].editability` | `persistent` \| `session` \| `readonly` | an unknown value reads as `readonly` |
| `rules[].notInEffect` | bool | managed-only ignores this rule |
| `workspaceDirectories` | `{path, source}[]` | at most 100; `cliArg` are the chat's `--add-dir` folders |
| `originalCwd` | string \| null | `null` when withheld |
| `managedOnly` | bool | managed `allowManagedPermissionRulesOnly` |
| `errors` | `{file?, path, message}[]` | at most 50; skipped settings files |
| `withheld` | bool | the CLI cut the answer |
| `truncated` | bool | Dardanus's caps dropped entries |
| `readAt` | ms | when the answer came |

Logs carry counts only (rules may name paths).

### 1.3 UI

- **Panel tab** `permissions` (`PANEL_TABS`, `components/permissions/PermissionsTab.svelte`) and **Settings › Permissions** (`SETTINGS_SECTIONS`, `PermissionsSection.svelte`: a picker among this window's running chats, the open chat first). Both render `PermissionsView.svelte`.
- **Groups:** Allow, Ask, Deny, each by scope in this order: this chat (`session`), this chat's command line (`cliArg`), this project for you (`localSettings`), this project for everyone (`projectSettings`), all your projects (`userSettings`), your organization (`policySettings`), Dardanus's launch settings (`flagSettings`, the restriction-only rules that keep Claude Code out of Dardanus's own data), granted by a command (`command`), then the others.
- **Read-only marks:** "Managed by your organization", "Ends when Claude Code restarts", "Keeps Claude Code out of Dardanus's own data", "Saved in <file>". Under managed-only a banner, and "Not in effect" on the rows it ignores.
- **Notes:** the read time and Refresh; the filter ("Filter by tool or rule"; `N of M rules match`); "Claude Code left part of this list out" (withheld); the truncation note; "Settings files Claude Code skipped"; the Folders section (the CLI's workspace folders with their source and the chat's Folders list, "from the next start" for one not passed yet); the footnote that Dardanus never changes rules.
- **"View rules…" on a permission card** opens the panel's Permissions tab filtered to the card's tool (`permissions.openFor`). The roadmap's label was "Edit rules…"; the view is read-only (L2), so the label says what it does.
- **Store and reads:** `stores/permissions.svelte.ts` (`PermissionsStore`: per chat the last answer, error, loading, not running; the filter); `lib/permissions/reads.ts` (`PermissionReads`) and `components/permissions/permissionReads.svelte.ts` are the only callers of `permissions.read`. Labels in `lib/i18n/en/permissions.ts`; grouping and filter in `lib/permissions/model.ts`.

## 2. The elicitation route (ADR 0016)

- **Stdio route (always on).** An `elicitation` control request (`{mcp_server_name, message, mode, url?, elicitation_id?, requested_schema?, property_order?, title?, display_name?, description?}`) becomes the elicitation card (`Route::Elicitation`). The CLI sends it when no Elicitation hook settled the request.
- **Card payload additions:** `route: "elicitation"`, `displayTitle`, `displayName`, `description` (cleaned, capped), `propertyOrder` (only the schema's own names; serde sorts the schema's keys), `urlRefused` (URL mode without an `http(s)` address: no Open option), `hiddenCharacters`, `declinedWhenUnanswered: true`, `elicitationId`. The message is cleaned (ANSI and controls) and capped at 4000 bytes; a schema over 64 KiB or 100 properties, or a request without a server, is declined with an `elicitationDeclined` warning.
- **Answers** (`{action, content?}`): Submit → `accept` with the form's values for the schema's own fields only (strings ≤ 10 000 bytes, numbers, booleans, lists of ≤ 100 strings; ≤ 64 KiB); Open in browser → `accept` (the UI then opens the address through the link dialog); Decline → `decline`; Cancel and `optionId: null` → `cancel`; "Deny and stop" → `invalidAnswer`.
- **Refusals:** expiry (60 minutes), a changed runtime folder and an internal error write `{action: "decline"}`. The CLI's `control_cancel_request` closes the card (`cancelled`).
- **Completion:** `system/elicitation_complete {mcp_server_name, elicitation_id}` → stored `elicitationCompleted {mcpServerName, elicitationId}`; a URL card still open for it closes with `interactionClosed {reason: "completed"}` and nothing is written. An answered URL card shows "Waiting for <server> to confirm" until that event, then "confirmed".
- **The hook switch.** `SessionOptions::chat_elicitation_hook` (default `plugin::STRUCTURED_ELICITATION_HOOK = true` until V2 Q17). Off, or under the managed `noHookRoute` (W2-12), a structured chat passes no `--plugin-dir`, writes no `enabledPlugins` or `disableAllHooks`, gets no bridge port, token or `CLAUDE_CODE_PLUGIN_DIR_WATCH`, and cancels any bridge `Elicitation` call. `processStarted.elicitationHook` records it. Debug builds only: `DARDANUS_DEV_ELICITATION_HOOK=0` (allowlisted in `scripts/lib/DardanusDev.psm1`) turns the hook off for the dev app, with a `devElicitationHookOff` runtime warning, so the stdio route can be tried before V2.

## 3. fake-claude

- `list_permission_rules` (`crates/fake-claude/src/chat/rules.rs`): `--settings` `permissions` as `flagSettings`, `--disallowedTools` as `cliArg`, the host's card grants (`updatedPermissions`; `session` grants as `session`, other destinations as saved), `--add-dir` folders as `cliArg`. `FAKE_CLAUDE_PERMISSION_RULES=<items>`: `managed`, `errors`, `withheld`, `hidden`, `many` (600 rules), `refuse`.
- `elicit` (`scenarios/elicit.rs`): the Elicitation hook first, then the stdio host's `elicitation` control request (form: `color`, `shade`, `property_order: ["shade","color"]`; with `link`, URL mode with a display title and description); without either, decline. After an accepted URL request, `system/elicitation_complete`. `FAKE_CLAUDE_ELICIT_COMPLETE=early` sends it while the request is open and stops waiting. Logged: `list_permission_rules`, `elicitation_answer {action, route, keys, content_keys, content}`, `elicitation_complete`, `elicitation_cancelled`.

## 4. Dev mocks and snapshots

- Flags: `perm-rules`, `perm-managed`, `perm-errors` (skipped files, withheld, truncated), `perm-refuse` (`dev/mocks/permissions.ts`); `card-elicitation-stdio` (a URL card with display copy, a form card with `propertyOrder`, a completed one; `dev/mocks/cards.ts`).
- Live ui-snapshot scenarios (fake-claude, after `live-start`; the dev app with `DARDANUS_DEV_ELICITATION_HOOK=0` and `DARDANUS_DEV_CAPTURE=1`): `live-perm-tab`, `live-perm-close`, `live-perm-card`, `live-perm-view-rules`, `live-perm-always`, `live-perm-refresh`, `live-elicit`, `live-elicit-answer`, `live-elicit-link`, `live-elicit-decline`.
- ui-snapshot scenarios: `permissions-tab`, `permissions-tab-filtered`, `permissions-managed`, `permissions-errors`, `permissions-refused`, `permissions-settings`, `permissions-settings-none`, `card-elicitation-stdio`, `card-elicitation-stdio-answered`, `card-view-rules`.

## 5. V2 must confirm (W3-09)

- `list_permission_rules` on 2.1.330: the answer's shape, with session grants present (cli-features §9 item 9), the source names, and whether `--settings` rules report as `flagSettings`.
- Q17: with and without the plugin's hook, whether the CLI sends `elicitation` control requests to a stdio host; the request's fields (`property_order`, the display copy); what the CLI does with its open request on `elicitation_complete` (Dardanus writes nothing); whether a hook that times out lets the control request through.
- Then `STRUCTURED_ELICITATION_HOOK = false` (ADR 0016).
