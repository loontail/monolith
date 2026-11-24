# Extensions: what a chat loaded, per-chat choices and the library

Date: 2026-11-24. Status: W3-02a built (what a chat loaded, MCP status, MCP sign-in); W3-02c built (the `/` menu and timeline chips); W3-02b built (per-chat choices); W4-06 built (the library: plugins and marketplaces); W4-07 built (the library: MCP servers and registries).

Owned by W3-02a, W3-02b and W3-02c (`docs/research/discovery-2026-11-22/roadmap.md` §4) and by W4-06 and W4-07 (roadmap §5); W3-02a and W4-06 name this file. Contract goes here: events (kind, payload, transient or stored), IPC commands, dev mocks (`apps/desktop/src/lib/dev/mocks/extensions.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

Hard constraints: C2 (no `.claude.json` or credential file is read; an MCP server's `config` is treated as a secret; the sign-in's output is dropped), C4 (state changes only on a click; reads only per D1), C6 (neutral labels), C8 (managed policy shown read-only), C10 (the sign-in runs in the project folder only after the project's Monolith trust), C11, C12 (no catalog requests; account connectors are a link-out after the full URL is shown).

## Sources

| What | From | When |
|---|---|---|
| MCP servers (name, status, source) | `system/init` `mcp_servers` | every init (2.1.330 sends one per message) |
| Plugins (name, path), plugin load errors, skills, agents, slash commands, terminal-only commands, output style, fast-mode state | `system/init` | every init |
| Commands with descriptions, aliases and `builtin`; agents with descriptions and models; output styles | the `initialize` response | once per process |
| MCP servers in detail: transport, endpoint, env and header names, server info, error, tools with annotations | `mcp_status` (read-only, D1) | an open Extensions view (below), and after a toggle, reconnect or sign-in click |
| Skills with tokens, "N not listed" | `contextUsageReported` (W3-05's Usage views) | when a Usage view read it |
| Policy marks | the chat's `PolicyView` (W2-12) | the policy store |

Nothing here reads `.claude.json`, `.credentials.json` or a plugin's internal files. MCP servers of the user and local scopes are known only from the CLI's reports.

## Events

All stored unless marked. Text is cleaned like other CLI text (`stream::clean_text`) and capped.

### `vendorSessionStarted` (extended)

Added to the init payload (chat-structured.md §2):

| Field | Shape | Notes |
|---|---|---|
| `mcpServers[]` | `{name, status, source?}` | `source` added (`project`, `user`, `local`, `plugin`, `claudeai`, `managed`, `enterprise`, `dynamic`, `agent`, …; cleaned, ≤ 32 characters) |
| `loadedPlugins[]` | `{name, own, path?}` | `own`: the Monolith bridge (`plugin::PLUGIN_NAME`), which keeps no path; at most 200 |
| `pluginErrors[]` | `{plugin, type, message, path?}` | message ≤ 500 characters; at most 50 |
| `skills[]`, `agents[]`, `terminalSlashCommands[]` | names | at most 500 each |
| `fastModeState` | string or null | |

`plugins` (names only) stays for compatibility.

### `commandsChanged` (extended)

Each command gains `aliases[]` (at most 10), `builtin` (bool) and `origin`: `builtin` (the CLI's own), `mcpPrompt` (`mcp__…`), `account` (`anthropic-skills:…`, synced from the account), `plugin` (`<plugin>:<name>`), `custom` (a skill or command file of the user or the project). The `/` menu groups by it (below, W3-02c).

### `sessionCatalogChanged`

From the `initialize` response, once per process: `{agents[{name, description?, model?}], outputStyle?, availableOutputStyles[], fastModeState?}`. Agents at most 200, styles at most 100. The model list stays with `modelsChanged`.

### `mcpStatusChanged`

The answer to `mcp_status`: `{servers[McpServerView], trigger: "view" | "action"}`. Published only when the server list differs from the chat's previous one (the event time is the "as of").

`McpServerView`:

```
{ name, status, source?, scope?,
  transport?: "stdio" | "http" | "sse" | "ws" | "sdk" | "claudeai-proxy" | "other",
  endpoint?: { program, argCount } | { origin },
  envNames[], headerNames[], hasHeadersHelper,
  serverInfo?: { name, version },
  error?,
  tools[{ name, qualified, readOnly?, destructive?, openWorld?, hasUi }] }
```

- `config` is never stored, logged or sent on: only the env and header **names**, the URL **origin** (`scheme://host[:port]`), the program's **basename** and the **argument count** are kept. An `error` text is scrubbed of every env and header value and argument of that server's `config` and of URL paths and queries, then capped at 500 characters.
- `qualified` is the tool's name as the model calls it: `mcp__<normalized server>__<tool>`, where the server name has every character outside `[A-Za-z0-9_-]` replaced by `_` (`plugin:issue-kit:tracker` → `mcp__plugin_issue-kit_tracker__search`). `hasUi`: the tool has an MCP App (`_meta.ui`).
- At most 100 servers and 200 tools per server.

### Tool calls

`toolCallStarted.mcpServer` (and the streaming `toolInputProgress`) names the server from the latest `mcp_status` tool lists, then from the init's server names (the longest `mcp__<normalized name>__` prefix), then the old first segment. Plugin servers (`plugin:<p>:<s>`) and names with `__` resolve correctly.

## When `mcp_status` is sent (D1, ADR 0009)

- **An Extensions view opens** (the panel's Extensions tab, the Session popover) while the window is on screen and the chat's process is ready (it runs and has finished starting): one `mcp_status`. A view opened before the process was ready asks when it becomes ready; a new process (a restart while the view is open) counts as a new open.
- **While it stays open and a server is pending:** again at 2, 5 and 15 s after it opened, then never (the window closes at 20 s). The UI calls on that schedule; the runtime's `McpWatch` enforces it per process and refuses anything else without a write.
- **After a click** on Turn off or on, Reconnect or Sign in: one `mcp_status` as part of that click (`ReadGrant::from(&UserAction)`), and the schedule restarts from the click for an open view.
- **Never** because the composer chip is visible, for a hidden chat, or on any other timer. The floor of 2 s (`ControlSubtype::min_interval`) also bounds the opens.
- **Code:** `ChatSession::mcp_view(&ViewOpen, opened)` and the process's `McpWatch` (`structured/extensions.rs`); the UI's `McpReads` (`lib/extensions/reads.ts`) and `trackMcpReads` (`components/extensions/mcpReads.svelte.ts`), the only caller of `sessions.extensions.viewRead`.

## IPC (`apps/desktop/src-tauri/src/extensions.rs`; all in `ipc/acl_commands.rs`)

```rust
#[tauri::command] async fn session_extensions_view(session_id, opened: bool) -> McpViewReadView
// { asked: bool, nextInMs: number | null }: the view's read (the handler creates ViewOpen);
// `opened` on open, false for the follow-ups the answer's `nextInMs` asks for.
#[tauri::command] async fn session_mcp_toggle(session_id, server: String, enabled: bool,
    own_setup_confirmed: bool) -> ChoiceView  // W3-02b; ownSetupConfirm: W4-07
#[tauri::command] async fn session_mcp_reconnect(session_id, server: String) -> McpViewReadView
// The click's request (UserAction), then one mcp_status; `nextInMs` for an open view.
// Refused without a write: notRunning, unknownServer, policyLocked; a CLI error is
// controlRequestRefused.
#[tauri::command] async fn session_mcp_sign_in(session_id, server, own_setup_confirmed: bool,
    mode: LoginMode, cols, rows,
    on_output: Channel<TerminalBytes>, on_events: Channel<TerminalEvent>) -> String  // terminal id
```

The sign-in is a terminal of the registry (`TerminalKind::McpSignIn {sessionId, profileId, server, mode}`): `terminal_close` cancels it, one runs per profile (`mcpSignInRunning`), and none while the profile's own sign-in runs (`signInRunning`). After an exit with 0, `TerminalEvent::McpReconnected {status}` carries the server's status after the reconnect (`null` when it failed). Refusals: `unknownServer` (no `mcp_status` row of that name yet), `accountConnector`, `signInNotNeeded`, `trustRequired`, `projectApiKeyHelper`, `ownSetupConfirm`.

### MCP sign-in

- Only for a server the chat's latest `mcp_status` reports `needs-auth`, on the user's click (`UserAction::clicked("session_mcp_sign_in")`).
- **On the adopted default login** (D5, W4-07) the core refuses with `ownSetupConfirm` until the call says the user confirmed it. The dialog then shows "This changes your own Claude Code setup outside Monolith" and the command, with "Change it"; the console fallback carries the same answer, and the next sign-in asks again.
- `claude mcp login <name>` with the profile's environment (the CLI resolved as for chats, no bridge, no plugin, no `--settings`), never `--no-browser`.
- **Where it runs:** a server of the `project` or `local` scope needs the project's configuration, so it runs in the chat's folder (the project, or the worktree), and only once Monolith's trust for that folder matches what it runs now (the folder's `.mcp.json` `headersHelper` can run; `trustRequired` otherwise; the adapter checks the fingerprint again). Every other server runs in the profile's Monolith-owned `login` folder, which holds no project files.
- **Browser mode** (the default): on pipes, no console, stdin closed, stdout and stderr drained and dropped (never parsed, stored or logged). The CLI opens the system browser and waits for its own localhost callback.
- **Console fallback**: the same command in the embedded console (the user drives it; its output goes to the view only, like the account sign-in console).
- **Then**: when it exits with 0, `mcp_reconnect` for that server and one `mcp_status`, as part of the same click. Monolith never sees a token: the CLI keeps it in the profile's credential store.
- **Account connectors** (`claudeai` source): no local sign-in; a link to the account's connector settings opens in the system browser through the link dialog, which shows the full URL first.
- The internal subtypes `mcp_authenticate`, `mcp_oauth_callback_url` and `mcp_clear_auth` have no `ControlSubtype` variant and cannot be sent.

## UI

- **Panel tab "Extensions"** (`components/extensions/ExtensionsTab.svelte`, registry entry `extensions`): MCP servers (status dot, source chip, "N tools", "used N×", the error, details with the tools' read-only, destructive and open-world marks, the version, the origin or the program and argument count, env and header names), plugins (the bridge row "Monolith bridge (observe-only)" last, without a switch, only when the chat loaded it; load errors in red), skills by source (with tokens and "N not listed to Claude" once a Usage view read them), agents, output style, and the policy marks.
- **Row actions, each a click, only while the process runs and the row has an `mcp_status` answer:** Sign in (`needs-auth`, not for account connectors), Reconnect (`failed`, `needs-auth`), Turn off / Turn on (`mcp_toggle`; see Decisions). Account connectors show "Open account settings" instead of Sign in: the link dialog shows the full URL (`https://claude.ai/customize/connectors`) before the system browser opens it (C12).
- **Sign-in dialog** (`McpSignInDialog.svelte`): where it runs (the chat's folder or the account's own), "Continue in your browser…", then "Signed in. Reconnecting…" and the server's status; on a failure the exit code and "Use a console instead" (the embedded console, `Terminal.svelte`); Cancel ends the process.
- **Session popover:** an Extensions section (counts, problems) that is also an Extensions view while it is open.
- **Composer chip** (`components/extensions/ExtensionsChip.svelte`, slot `extensions`): shown only when a server failed or needs sign-in, or a plugin failed to load, from data already received (init and earlier answers); it sends nothing and opens the tab.
- **Policy marks** (C8, read-only): with `mcpRestricted`, the MCP section says "Your organization restricts MCP servers" and servers of the `managed` or `enterprise` source have no Turn off; with `extensionsReadOnly`, plugins and skills say "Managed by your organization", and plugin servers have no Turn off.

## Per-chat choices (W3-02b)

A chat turns extensions off or on for itself only, without editing the user's or the project's files (extensions research §4.1, G7, G14). The choices are restrictions and selections of what the account already has, never allow rules (§4.6 rule 7), and never `--mcp-config`, `--plugin-dir` or `--strict-mcp-config` tricks: a managed value still wins (C8).

### Data

`ExtensionChoices` (`crates/monolith-core/src/extensions.rs`, specta): `{plugins: {id: bool}, skills: {name: SkillState}, serversOff: {name: project?}, connectorsOff, agentsOff[], outputStyle?}`, kept with the chat's options (`ChatOptions.extensions`, the store's `chat.options.<id>`) and in the chat (`ChatRequest.extensions`, `ChatState.extensions`). `SkillState` is `on | name-only | user-invocable-only | off`. Names are checked to what a settings value or a rule carries (`is_plugin_id`: `name@origin`, not `@inline`; `is_skill_name`: no namespace, since `skillOverrides` does not reach plugin or account skills; `is_server_name`; `is_agent_name`; `is_output_style`), at most 200 per kind. One change is an `ExtensionChange` (`plugin {id, on?}`, `skill {name, state?}`, `server {name, off}`, `connectors {off}`, `agent {name, off}`, `outputStyle {style?}`); `None` drops the chat's entry.

### At every launch (`crate::choices`, `plugin.rs`)

| Choice | Generated `--settings` | Notes |
|---|---|---|
| Plugin off / on | `enabledPlugins {"<id>": false \| true}` | `true` only for an id that `claude plugin list --json` (the profile's environment, the chat's folder, under the CLI lock this launch holds) lists as installed now, so nothing is fetched; a skipped one is `pluginChoiceSkipped`. A failed list leaves every `true` out; one that outlives the wait refuses the launch like a slow `auth status` |
| Bridge entry | `"monolith-bridge@inline": true` | exactly while the launch passes `--plugin-dir` (ADR 0016, L20) |
| Skill state | `skillOverrides {name: state}` | |
| MCP server off | `deniedMcpServers [{serverName}]`; a project server also `disabledMcpjsonServers [name]` | project: the CLI reported source `project` |
| Account connectors off | `disableClaudeAiConnectors: true` | |
| Agent off | `permissions.deny += "Agent(<name>)"` | settings only, not `--disallowedTools`; under `allowManagedPermissionRulesOnly` the CLI ignores it, so the UI offers no agent switch there |
| Output style | `outputStyle` | |

`ALLOWED_SETTINGS_KEYS` lists the new keys; `check_settings` checks each value (`choices::check_choice_value`: Booleans for ids, the bridge entry only `true`, the four skill states, `deniedMcpServers` entries with `serverName` only, `disableClaudeAiConnectors` only `true`) and accepts `Agent(<name>)` deny rules besides the path rules. A test ties the allowlist to the dev scripts' `ForbiddenSettingsKeys` (psm1). A key the CLI does not take makes it say `settings_not_in_effect` for Monolith's file: the W2-04 watch stops the chat (G13).

### On a click while the chat runs (`structured/choices.rs`, `ChatSession::choose`)

- **Plugins:** `apply_flag_settings {enabledPlugins: <full map>}` (the flag layer is replaced per top-level key; the bridge entry while the process loaded it, `true` only for ids the click's own `plugin list --json` lists), then `reload_plugins {hold_on_cache_impact: true, refuse_if_busy: true}` (`refuse_if_busy` only where `reload_plugins_refuse_if_busy_v1` is offered). An answer with `held: true` is not applied: the result is `applied: "held"` with `cacheImpact {serversAdded, serversRemoved, lspToolChange}` (plugin-authored names, checked, at most 50), and the UI asks "Apply now: the next message re-reads the conversation without cache" (`session_extensions_reload(plugins, hold: false)`, a second click) or "At the next start" (nothing is sent).
- **Skills:** `apply_flag_settings {skillOverrides: <full map>}`; from the next turn.
- **MCP servers:** while `MCP_TOGGLE_LIVE` (adapter `structured::MCP_TOGGLE_LIVE`, mirrored by `lib/extensions/model.ts`, a desktop test pins it) the same click also sends W3-02a's `mcp_toggle` and one `mcp_status`. **On the adopted default login** (D5, W4-07) the core first refuses with `ownSetupConfirm`, whether or not a process runs, and `McpToggleDialog.svelte` asks "This changes your own Claude Code setup outside Monolith"; "Change it" repeats the call with the answer. `session_extensions_choose` never carries that answer, so there a server's switch on that login is refused. If V2 shows that `mcp_toggle` writes `.claude.json`, the constant goes `false`: the switch then only records the choice for the next start, offered for any row (`rowActions`' `next`), with "Apply now" restarting the chat.
- **Account connectors, agents, the output style:** next start only. `permissions` is never sent live (it would replace the generated deny rules; `FlagSettings` has typed builders only, a test scans production code).
- **Policy (C8), refused without a write (`policyLocked`):** plugins and skills under `extensionsReadOnly`; a `managed`/`enterprise` server under `mcpRestricted`, a plugin server under `extensionsReadOnly`; agents under `noRememberRules`.
- **"Apply now"** (`ChatSession::restart_for_choices`, the restart dialog's click): refused while the chat may not close (`chatBusy`: a turn, a card, background work, W2-03's predicate); otherwise a notice `extensionsRestart` ("Restarting this chat to apply your extension choices. Approvals you gave in this chat will be asked again.", L21), stdin closes, the job ends the process after the grace, and a new launch resumes the conversation (BT-07) with the choices.
- **Reload** (`reload_extensions`): `reload_plugins` (with the hold from the Reload button), `reload_skills` and `reload_output_styles` on a click. An applied plugin reload and `reload_skills` publish the reply's commands as `commandsChanged`.
- The process keeps the choices it runs with (`Proc.choices`: the launch's, then what a click applied); `pending` says the chat's choices differ.

### Events

| Kind | Payload | Stored |
|---|---|---|
| `extensionChoicesChanged` | `{kind, name?, applied: "now" \| "nextStart" \| "held", choices, pending}` | yes (the UI's choices come from its replay) |
| `extensionsReloaded` | `{what: "plugins" \| "skills" \| "outputStyles", held?, errorCount?, cacheImpact?, outputStyle?, availableOutputStyles?}` | yes |
| `warning` `pluginChoiceSkipped` | a plugin turned on is not installed | yes |
| `notification` `extensionsRestart` | the restart's notice | yes |
| `processStarted.extensionChoices` | how many choices the launch wrote | (field) |

### IPC (`apps/desktop/src-tauri/src/extensions.rs`; all in `ipc/acl_commands.rs`)

```rust
#[tauri::command] async fn session_extensions_choose(session_id, change: ExtensionChange) -> ChoiceView
// {applied, choices, pending, cacheImpact?, skipped[], mcp?}; kept in ChatOptions.extensions.
#[tauri::command] async fn session_mcp_toggle(session_id, server, enabled, own_setup_confirmed) -> ChoiceView
// The server's per-chat switch (a `server` change); live mcp_toggle behind MCP_TOGGLE_LIVE.
#[tauri::command] async fn session_extensions_plugins(session_id) -> Vec<InstalledPluginView>
// {id, name, scope?, version?, enabled, errors}: an open Extensions view's read, once per open;
// the chat's trusted folder; refused: trustRequired, authStillRunning.
#[tauri::command] async fn session_extensions_reload(session_id, what: ExtensionReload, hold: bool) -> ReloadView
#[tauri::command] async fn session_extensions_restart(session_id) -> ()
```

`plugin list --json` keeps ids, scopes, versions, the enabled flag and an error count; the plugins' `mcpServers` definitions (with env and header values), install paths and notes are dropped unread (C2).

### UI

- **Extensions tab:** a switch per plugin (an id only from the installed list or an earlier choice; the bridge and the organization's plugins have none; a plugin the chat turned off stays listed; installed plugins off in the settings are listed to turn on); "Off in this chat" for a server the chat turned off, also when the CLI no longer reports it, and a switch for the account connectors; a state menu per skill (not plugin or account skills; an off skill stays listed); a switch per agent (none under a rules-only policy, with a note); the output style picker; Reload on plugins, skills and output styles.
- **Pending bar:** "Some choices apply when this chat starts next. Apply now…" while the running process lacks some choices; Apply now opens the restart dialog (`ChoiceDialogs.svelte`), which carries the approvals sentence; a held reload opens the held dialog.
- **"new" marks (rule 11):** items the chat's first init in this window did not list, unless a plugin the chat turned on explains them.
- **Composer chip:** also shown, muted, with the number of the chat's choices.

### fake-claude and dev mocks

fake-claude (`crates/fake-claude/src/chat/extensions.rs`, `src/plugins.rs`; README "Extension choices (W3-02b)"): `plugin list --json` (rich: issue-kit, ship, lint-kit off, broken-kit; an MCP env value it must never see kept), the `--settings` keys above (an unloaded plugin takes its skills, agents, commands, styles and server; a `true` for an id not installed logs `plugin_fetch`), `apply_flag_settings` with the plugin and skill maps, `reload_plugins` (held after the first turn; `FAKE_CLAUDE_RELOAD_HOLD`), `reload_skills`, `reload_output_styles`, `FAKE_CLAUDE_PLUGIN_LIST=refuse|garbage`, `FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT=key:<name>`. Runtime tests: `crates/runtime-tests/tests/structured_choices.rs`. Dev mocks: `ext-choices`, `ext-held` (with `ext`); snapshot scenarios `ext-choices`, `ext-choices-pending`, `ext-choices-lists`, `ext-restart`, `ext-held`, `ext-choices-policy`; live `live-choices`, `live-choices-held`, `live-choices-applied`, `live-choices-restart`, `live-choices-restarted`.

## The `/` menu (W3-02c)

On W2-07a's ARIA 1.2 combobox (`components/composer/PromptBox.svelte` keeps the keys, the active row and the pick; `components/composer/SlashMenu.svelte` renders; the model is `slashMenu` in `lib/chat/composer.ts`). Nothing new from the runtime: it reads `commandsChanged` (or init's names until that came), init's `terminalSlashCommands` and `skills`.

- **Groups**, in this order: Recent, Yours and this project's (`custom`), Plugins (`plugin`), From your account (`account`), MCP prompts (`mcpPrompt`), Built-in (`builtin`), Other commands (a bare name of init's list that is not one of init's skills: init gives names only). A command without `origin` (init's names) gets the runtime's rules: `builtin`, then `mcp__…`, `anthropic-skills:`, a `x:` prefix, else `custom` when init lists it as a skill. ARIA: `listbox` > `group` (labelled by its header) > `option`; the option ids run across the groups, so `aria-activedescendant` names any row, and the active row scrolls into view.
- **Rows:** the name as typed, its namespace faint (`issue-kit:`, `mcp__issues__`), the argument hint, up to three aliases ("also /reset, /new", or "as /reset" when the query matched an alias), the description. A pick inserts the command's own name and only fills the draft (C4).
- **Matching** (the typed word, one word, case-insensitive): the exact name or an alias, then a prefix of the name, of its own part (after the namespace) or of an alias, then a name part (after `-`, `_`, `:`, `.`) or a substring, then a fuzzy match of its own part (two characters or more, in order, the first where a word starts: "gtst" finds `gen-tests`), then a description word that starts with it (two or more). A query orders each group by score and puts the group with the best row first, so Enter picks the best match.
- **Recent:** the commands the user sent (a message starting with `/<name or alias>` of a command the chat offers), the latest first; at most five lead the menu, each listed once (not again in its group); under a query, the recent ones the query names by name or alias still come first. Recorded only on the user's send (`PromptBox`'s Enter or Send). Kept per window in `localStorage` (`monolith.composer.recentCommands`, at most 20 names; `lib/chat/recentCommands.svelte.ts`), like the sidebar's expanded projects: a convenience, not a setting, and lost without storage.
- **Hidden:** init's `terminalSlashCommands` never show, also when typed in full (the user can still send them; the CLI answers).
- **Size:** at most 200 rows across the groups with "N more, keep typing" (CU-10). That bounds the DOM, so many skills need no virtual list.

## Timeline chips (W3-02c)

The chat view provides its rows with the chat's server rows (`serverRows`: init, then `mcp_status`) and its latest context breakdown (`get_context_usage`, read only when a Usage view opened, D1) through a Svelte context (`components/chat/rows/sources.ts`); the helpers are `lib/extensions/chips.ts`. A source nothing reported is left out, never guessed.

- **MCP tool rows:** a chip with the server and its source instead of "on <server>": a plugin's server by its own name with "Plugin <plugin>" (`plugin:issue-kit:tracker` reads "tracker · Plugin issue-kit", also outside a chat view), any other with its source's neutral word (This project (shared), This project (yours), Your settings, Account connector, Organization, This chat), or its name alone. The chip's title names the full server name.
- **Skill rows:** "Used skill <name> (<plugin>)": a `<plugin>:<name>` skill by its prefix, an `anthropic-skills:<name>` skill "(your account)", a plain name by the breakdown's source ("(this project)", "(yours)", "(your organization)", or a plugin's name), else nothing.
- **Subagent blocks:** a chip after the agent's name: a `<plugin>:<name>` agent "Plugin <plugin>" (its own name shown); otherwise the breakdown's source (This project, Yours, Organization, This chat); the breakdown lists custom agents only, so an agent it does not list is "Built-in"; without a breakdown, no chip.

## fake-claude

Knobs (`crates/fake-claude/src/chat/mcp.rs`, README "MCP servers"):

| Knob | Values | Default | Meaning |
|---|---|---|---|
| `FAKE_CLAUDE_MCP` | `one`, `none`, `mixed`, `pending` | `one` | the server set: `one` is `fake-mcp` (user, stdio, connected); `mixed` a project stdio server with env and argument values, a plugin server `plugin:issue-kit:tracker`, a user HTTP server `docs` that needs sign-in, a failed local server `broken` (a config value inside its error text), an account connector `claude.ai Calendar`; `pending` is `mixed` with `issues`, the plugin server and `docs` pending until they settle (`broken` and the connector report their final status at once) |
| `FAKE_CLAUDE_MCP_CONNECT_MS` | `<ms>`, `never` | `4000` | when pending servers settle, after the process started |
| `FAKE_CLAUDE_MCP_SETTLE` | `connected`, `failed` | `connected` | what a pending stdio server settles to |
| `FAKE_CLAUDE_MCP_STATUS` | `refuse` | answers | `mcp_status` gets an error reply |
| `FAKE_CLAUDE_MCP_LOGIN_EXIT` | `<code>` | `0` | exit code of `mcp login` |
| `FAKE_CLAUDE_EXTENSIONS` | `rich` | plain | init and `initialize` list skills, plugins, a plugin load error, plugin agents, plugin and MCP-prompt commands, terminal-only commands and a plugin output style; the `skill` prompt uses the plugin's `issue-kit:triage-plus` and the `agent` prompt the plugin's `issue-kit:triager` (W3-02c) |

Also: servers of the launch folder's `.mcp.json` join the set (project source; stdio pending then connected, HTTP pending then needs-auth); project skills (`.claude/skills/<name>/SKILL.md`) join init's `skills`; `mcp_toggle` and `mcp_reconnect` are answered and logged; `claude mcp login <name>` waits `FAKE_CLAUDE_LOGIN_MS`, prints a fake code the host must drop, and records the sign-in in `<CLAUDE_CONFIG_DIR>\fake-mcp-auth\` (never a token) so that a reconnect connects; the `mcpcall` prompt calls `mcp__plugin_issue-kit_tracker__search`. `FAKE_CLAUDE_LOGIN=tty` makes `mcp login` need a console. The fake's log never holds a config value, an error text or the code. Runtime tests: `crates/runtime-tests/tests/structured_extensions.rs`.

## Dev mocks

`apps/desktop/src/lib/dev/mocks/extensions.ts`: `ext` (m1's plugins with a load error, skills, agents, the catalog and five servers in several states), `ext-pending` (pending for 4 s after the view opens), `ext-policy` (an organization server; `managedMcpServers` and `strictPluginOnlyCustomization` in the policy mock), `ext-signin-fail`, `ext-off`, `ext-noerrors`, `ext-status`. Snapshot scenarios `ext-tab`, `ext-tab-pending`, `ext-tab-connected`, `ext-tab-policy`, `ext-tab-details`, `ext-tab-lists`, `ext-signin`, `ext-signin-done`, `ext-signin-failed`, `ext-signin-console`, `ext-chip`, `ext-popover`.

W3-02c: `ext` also gives m1 the 96-command list of `lib/dev/mocks/commands.ts` (the `/` menu's test fixture: 36 built-ins, 10 of the user's and the project's, 30 of eleven plugins, 12 of the account, 8 MCP prompts, plus the four terminal-only built-ins) and rows with a plugin server's tool, a plugin's and the account's skills and a plugin's agent. Scenarios `slash-grouped`, `slash-search`, `slash-fuzzy`, `slash-alias`, `slash-recent`, `ext-chips`; live (fake-claude) `live-chips`, `live-chips-usage`, `live-slash`, `live-slash-recent`.

## Library (W4-06)

Settings › Accounts › <account> › Extensions: what an account has, and the changes a click makes, each through the CLI's own command (extensions research §3.2, §3.3, §4.4-§4.6; D5; ADR 0021). Plugins and marketplaces; MCP servers are shown here and changed in "MCP servers and registries (W4-07)".

### What runs when

| What | When | Starts |
|---|---|---|
| Extension folders and settings keys (`library_open`, adapter `extfiles`) | the view opens | nothing |
| What a click would run (`library_preview`) | a dialog opens, or its scope changes | nothing |
| `plugin list --json --available`, then `plugin marketplace list --json` (`library_lists`) | Load or Refresh | the CLI, one command at a time |
| One change (`library_run`), a plugin's options (`library_options`, `library_options_save`) | the dialog's button | the CLI, once (options: a read, then the save) |
| `mcp list` (`library_mcp_list`); the probe (`library_mcp_probe`) | their own buttons | the CLI |
| `reload_plugins` in open chats (`library_reload_chats`) | its button | a control request per running chat |

- `LISTS_OFFLINE_VERIFIED = false` (adapter `extcli`, mirrored by `lib/library/model.ts`, pinned by a desktop test) until V2 shows that the two lists make no request. While it is false the lists wait for a click, and a change made here patches the rows ("Changed since it was read"). With it true, the view lists on open and after a change. The MCP servers stay a click either way.
- **Network (C12).** Monolith fetches nothing. The official marketplace is offered once per account (`library.officialOffered.<id>`), and nothing is contacted until the user adds it.

### A change

1. **Review.** The exact command line from the core (`ext_preview`; the UI never builds arguments), where it runs, what it writes, whether the CLI may go online, and a warning. Scope: user, or local and project when a project is known; project only with the explicit share (`shareRequired`).
2. **Own setup (D5).** On the adopted default login: "This changes your own Claude Code setup outside Monolith.", before every run. The core refuses without it (`ownSetupConfirm`).
3. **Run.** One CLI command. It is never cut short: the dialog cannot be closed meanwhile.
4. **A declared command.** A `shownCommand` is shown in full, with every hidden or control character as `⟨U+XXXX⟩`, above the `--accept-command <sha256>` line that its own click runs. The core accepts only the hash of the CLI's latest report for that account and plugin, once (`commandNotShown`). A command longer than 8,000 characters cannot be accepted here.
5. **Result.** The CLI's message, options still unset, plugins a removal took along, and "Reload in open chats of this account" (with `hold_on_cache_impact`: a held chat asks in its own Extensions tab).

### The CLI (`extcli.rs`)

- **Arguments** are built in `ExtCommand::args` only and checked against `FORBIDDEN_ARGS`: never `-y`, `--yes`, `--prune`, `--all`, `--config`, `--marketplace`, `--claudeai`. Ids, names, sources and hashes are validated; a value never starts with `-`.
- **Results** come from the last stdout line only. An earlier line that looks like JSON is ignored, and a run without a result line is not a success. `already_in_goal_state` counts as done. Lists are whole-output JSON.
- **Hostile text.** Escape sequences, control, bidirectional and hidden characters are removed from messages and descriptions, and every text is capped. Plugin MCP definitions keep their names; marketplace URLs lose credentials, query and fragment; `installPath` and account identifiers are dropped.
- **Secrets** go on stdin (`runner::Stdin`, whose `Debug` shows a byte count). A value the CLI repeats in an error is replaced before it is returned. The UI clears the form whatever the answer. `mcp list` text is shown, never logged or kept.
- **Guards, before anything runs:** `policyLocked` (`extensionsReadOnly`, C8; a confirmation never overrides it), `ownSetupConfirm`, `needsProject`, `trustRequired` (a project folder only while Monolith's trust matches, C10). A user-scope change runs in the account's own empty folder `<profile>\extensions`, so no project file loads.
- **One command per account at a time**, under the profile's CLI lock, never killed (`CHANGE_TIMEOUT` 300 s; the lock stays until the process exits). `ProfileOp::Library` never overlaps a sign-in, a logout or a removal.

### Inventory and MCP servers

- **Folders:** `skills` (with `skills\synced`), `agents`, `commands`, `output-styles` and `workflows` of the account, and of `.claude` in the project and its parents up to the repository root. Frontmatter through the trust gate's bounded parser. Links are named, not followed. Never a brief §3.2 name.
- **Settings keys:** `enabledPlugins` ("set by", local over project over user), `skillOverrides`, `outputStyle`, `extraKnownMarketplaces` (name and `autoUpdate` only), MCP switches by name, and hooks as event, count and the first program's name (no arguments).
- **Auto-update:** a settings file's `autoUpdate`, else the documented default. A choice made in Claude Code's own plugin view is not visible here, and the row says so.
- **MCP servers:** from open chats' latest `mcp_status` (no request); the probe (`extprobe`: a chat launch without a message, at most 20 s, whose only writes are `initialize`, the launch's `get_settings` readback and `mcp_status`); and `claude mcp list` as printed. Each has its "as of".
- **Changed outside Monolith (rule 11):** a Refresh marks plugins and marketplaces that differ from the last lists and that no change made here explains, and says when a chat of the account ran meanwhile. The lists of one app run only.

### IPC (`apps/desktop/src-tauri/src/library.rs`; all in `ipc/acl_commands.rs`)

`library_open`, `library_lists`, `library_preview`, `library_run(profile, project?, action, share, ownSetupConfirmed)`, `library_options`, `library_options_save`, `library_official_dismiss`, `library_reload_chats`, `library_mcp_list`, `library_mcp_probe`. Types: `monolith_core::library`. No event kinds. The click-proof scan (`user_actions_come_only_from_click_handlers`) covers every adapter call that runs the CLI; the UI store takes the DOM event and refuses one that is not the user's (`isTrusted`).

### Tests, mocks and fake-claude

`crates/runtime-tests/tests/library.rs` (13), adapter `extcli`, `extfiles`, `extprobe`, `lib/library/library.test.ts`. fake-claude's `library.rs` simulates the commands (README "Library (W4-06)"; knobs `FAKE_CLAUDE_LIBRARY_{MARKETS,DELAY_MS,FAIL,NOISE,CATALOG_MOVED}`); a structured chat does not load its installs. Dev mock `library` (`library-changed`), snapshot scenarios `library-*`.

## MCP servers and registries (W4-07)

The library's "MCP servers" tab also adds, signs in to and removes servers, by hand or from a registry (extensions research §3.3, §4.2, §4.3; D5; ADR 0024). The rules of "Library (W4-06)" apply; this section says what is added.

### What runs when

| What | When | Starts or contacts |
|---|---|---|
| Which registries are on (`registries_list`) | "Browse registries" | nothing |
| A registry's switch, adding or forgetting an own one (`registry_set`, `registry_add`, `registry_remove`) | a click | nothing |
| A search, More, "Ask again" (`registry_search`) | a click, only for a registry that is on | one HTTP request, or none within the hour |
| What adding or removing would run (`library_mcp_plan`, `library_mcp_remove_plan`) | "Review", a removal's dialog | nothing |
| `mcp add-json <name> - --scope <s> [--client-secret]` (`library_mcp_add`) | the dialog's "Run it" | the CLI, once |
| `mcp logout <name>` when ticked, then `mcp remove <name> --scope <s>` (`library_mcp_remove`) | "Remove it" | the CLI, once each |
| `mcp login <name>` (`library_mcp_sign_in`) | "Sign in" in a dialog that shows it | the CLI |
| `mcp_reconnect` in the account's open chats (`library_mcp_reconnect`) | its button, or a sign-in that ended with 0 | a control request per chat that knows the server |

### Registries (`apps/desktop/src-tauri/src/registry.rs`)

- **Known:** the MCP Registry, the GitHub MCP Registry, and at most ten the user adds by URL. All off until their switch is turned on; a new own one starts off too. Kept in the setting `library.registries`, which no generic settings command can write.
- **One request:** `GET <base>/v0.1/servers?limit=30&version=latest[&search][&cursor]` through the language-server manager's fetcher (`Fetcher::for_registries`): https, or plain http to this computer only; redirects within the same host; no cookies and no account; 4 MiB and 20 s. Anthropic and OpenAI hosts are refused when an address is added, when the setting is read, and on every hop (C12). While the debug webview is open to CDP, only a registry on this computer is asked.
- **Cache:** one hour, in memory, 64 pages. Turning a registry off drops its pages.
- **Adding an entry** names the registry, the entry, its version and the option. The package, version and URL come from the cached page (`entryExpired` otherwise), never from the webview.

### Entries become servers (`crates/monolith-adapter-claude/src/mcp_registry.rs`)

| Option | Becomes | Not installable (`reason`) |
|---|---|---|
| npm | `npx -y <name>@<exact version> …` | `unpinned`, `badPackage`, `otherRegistry`, `runtime`, `runtimeOptions`, `localHttp` |
| PyPI | `uvx <name>==<exact version> …` | the same |
| OCI | `docker run -i --rm [-v, --mount, -p] [-e NAME]… <image:tag or digest> …` | `unpinned` (no tag, or `latest`), `runtimeOptions` (any other option) |
| `streamable-http`, `sse` | `{type, url, headers}` | `badUrl` (not plain https), `secretInUrl` |
| `mcpb`, `cargo`, `nuget`, others | - | `kind` |

- Entries are hostile text: cleaned and capped, names matched against what their kind allows and never repaired, icons not read, links only as plain `https://` and opened through the link dialog. At most 100 entries per page; unreadable ones are counted.
- `npx` and `uvx` take no options of an entry (`--package`, `--registry` would change what runs). A container variable is passed as `-e NAME` with its value in the server's environment.
- Inputs: variables, headers, arguments and `{placeholders}`, with required, choices, format and repeated. A default of a secret is dropped. A name or value that looks like a secret counts as one, whatever the entry says.

### Adding

1. **Form.** By hand (a program with arguments and variables, or a URL with headers and an optional pre-registered OAuth client), or the values an entry asks for. Secrets are masked while typed. Who gets it: local ("only you, in <project>"), user ("only you, in every project"), project ("everyone who uses <project>"), each with where it is kept.
2. **Review.** From the core: the exact command line, the JSON it reads on stdin with every secret as `•••`, what Claude Code will start or connect to, the names of the values (secret, reference, shown), what is written, and notes (`downloads`, `unpinned`, `secretInArgs`, `mounts`, `plainHttp`, `sse`, `oauthClient`, `trustAgain`, `managedName`). Name clashes across scopes are warned about.
3. **Checks, before anything runs:** `mcpName`, `reservedName` (the CLI's own names, and names whose tools would read as a connector's, a plugin's or Monolith's), `mcpUrl`, `mcpField`, `mcpValue`, `mcpInput`, `mcpInputMissing`; `literalSecret` in project scope (only `${VAR}` references, plus OAuth); `policyLocked`; `shareRequired`; `ownSetupConfirm`; `needsProject`; `trustRequired`.
4. **Run.** Only what was shown: the plan leaves a salted digest of its arguments, its whole stdin, its client secret and its folder, and the run is refused unless it is exactly that, once (`planNotShown`). Each button that runs something or asks once more takes one trusted, single click, at least 700 ms after it appeared (`lib/gate.svelte.ts`, `READ_MS`; also W4-06's dialogs and the chat's sign-in). Until then it is disabled, and the keyboard's focus is on Cancel, so a double-click on the button before it, or Enter, runs nothing.
5. **Result.** `Added …` with exit code 0 is a success; "was not saved" and "may not have been saved" are failures whatever the code (pages/errors.md). Then Sign in (remote servers) and "Reconnect in open chats"; a chat that does not know the server gets it at its next start.

**Secrets.** Values exist in the form, the call and the child's stdin only; a client secret in one child's environment (`MCP_CLIENT_SECRET`). `Debug` of every type that carries one shows none. CLI messages are cleaned and scrubbed of every value, also as JSON text. The UI drops the form whatever the answer. Monolith stores nothing of a server; the rows "Added here" are names in memory. The main webview's form autofill is off (`window.rs`): WebView2 kept text typed into plain fields in its own database on disk, `autocomplete="off"` or not.

### Removing and signing in

- **Remove:** offered for rows whose configuration is the user's or the project's own (not plugin servers, connectors or the organization's), for servers added in this run, and by name. `mcp logout` first when ticked (the default for remote servers); a failed sign-out stops there, and removing without it is another plan and another click.
- **Sign in:** `claude mcp login <name>` as in W3-02a (browser mode, or the embedded console), in the account's own folder, or in the trusted project for local and project scopes. One per account. Monolith never sees a token.

### Policy (C8)

`policy::mcp_verdict` judges each server with the policy reader (docs/design/policy.md): `exclusive`, `pluginsOnly`, `denied`, `notAllowed`. The review shows it and has no Run; the core refuses the add. Removing is always allowed, except for a server the organization provides.

### Tests, mocks and fake-claude

`crates/runtime-tests/tests/library_mcp.rs` (9), core `mcp_library`, adapter `extmcp`, `mcp_registry`, `policy`, desktop `registry`, `lib/library/mcp.test.ts`. The fixture registry is `fixtures/registry/v0.1/servers.json` (hostile entries included). fake-claude's `mcp_servers.rs` simulates `mcp add-json|remove|logout` (README "MCP servers (W4-07)"; knobs `FAKE_CLAUDE_MCP_ADD`, `FAKE_CLAUDE_MCP_REMOVE`, `FAKE_CLAUDE_MCP_LOGOUT_EXIT`); its state holds names only. Dev mocks `mcplib`, `mcplib-blocked`, `mcplib-signout`, `ext-own-setup`; snapshot scenarios `mcp-*`. The scenarios `library-own-setup-double-click`, `library-own-setup-focus`, `library-options-double-click`, `mcp-own-setup-double-click`, `mcp-own-setup-focus`, `mcp-sign-in-double-click`, `ext-signin-own-setup`, `ext-toggle-own-setup` and `ext-toggle-own-setup-done` click and press Enter in a real browser; when the question does not stay they end as "skipped" with the reason (ui-snapshot has no failing exit, and the gate does not run it).

## Decisions taken here

- **`mcp_toggle` is built before V2.** The live check asks for it, so the row offers "Turn off" with the note "Claude Code may remember this for the project" instead of "Off for this chat". W3-02b: the switch now also records the chat's choice (`deniedMcpServers` at the next start); the live part stays behind `MCP_TOGGLE_LIVE` (Rust and `model.ts`). If V2 shows that `mcp_toggle` persists into `.claude.json`, set both to `false` (`rowActions`' `next` then offers the switch as the next-start route).
- **A click restarts the open view's schedule.** After Turn off, Reconnect or a sign-in, servers often report `pending` again; the open view reads at 2, 5 and 15 s after the click, bounded like an open.
- **`mcpStatusChanged` is stored only when the rows change.** The event time is the "as of"; an unchanged answer publishes nothing.
- **The reserved kind keeps its name** `sessionCatalogChanged` (the roadmap says `sessionCatalog`).
- **Hooks read from files** (roadmap "In") are not built: the trust gate already lists a folder's hooks before a launch. W3-02b did not add them either (not in its "In").
- **W3-02b: the installed list is read when the tab opens, once per open** (`plugin list --json` is a CLI subcommand, not a control request, run under the profile's CLI lock): the switches need the ids, and a plugin is turned on only when the CLI lists it.
- **W3-02b: agents' deny rules go in the settings file only**, not on the `--disallowedTools` command line: under `allowManagedPermissionRulesOnly` the organization keeps permission rules to itself (C8), so the UI offers no agent switch there instead of working around it.
- **W3-02b: "Apply now" restarts at once** (the roadmap's "restarts on a click through the transparent resume"), not at the next message like the bypass opt-in; it is refused while the chat is busy.
- **W3-02b: a held reload's "At the next start" sends nothing more.** The flag layer already has the new map; the running process keeps its plugins until a reload or its next start.
- **Instructions** (memory files) stay in the Usage tab (W3-05), which has them with tokens.
- **W3-02c: recents are per window, recorded on send.** `localStorage`, not the settings store: a convenience like the sidebar's expansions; a pick that is not sent does not count.
- **W3-02c: the 200-row cap stands in for a virtual list** (the roadmap's risk "virtualize above 200 rows"): the menu never renders more than 200 rows.
- **W3-02c: the 96-command fixture is synthetic.** No scrubbed capture of a real command list is in the repository; the fixture follows the real chat's composition (extensions research §0) and the runtime's `commandsChanged` shape, and a runtime test covers that shape against fake-claude.
- **W3-02c: the rows read their chat's sources through a Svelte context** set by `ChatView` (one line), so nested rows (subagents, forked skills) get them too and another chat view gets its own.

- **W4-06: the preview comes from the core.** The dialog shows the arguments the adapter will pass, not a copy built in the UI, so what is shown is what runs (the live check compares them).
- **W4-06: only a hash this app showed can be accepted.** The CLI checks the hash too; this also covers a caller that skips the dialog.
- **W4-06: the own-setup question is asked before every run**, so again before a declared command runs, although the first run changed nothing.
- **W4-06: "Options…" is a button, not a menu item.** A menu item's Enter is a scripted click, which the store refuses.
- **W4-06: policy is all or nothing.** A `PolicyView` has no values, so `extensionsReadOnly` locks every plugin and marketplace change, not only the listed ids.
- **W4-06: not built:** loose skills through a Monolith-owned local marketplace (L15, later); `plugin update` (not in the spec's "In"); `strictKnownMarketplaces` and `blockedMarketplaces` in the policy table (the CLI refuses such an add itself, and its message is shown).

- **W4-07: `mcp add-json <name> -`, not `mcp add`.** `mcp add -e KEY=value` would put every value on a command line (Accept: none may be there).
- **W4-07: the core maps entries, not the webview,** so a page script cannot swap the package of a reviewed entry.
- **W4-07: own registries start off,** like the known ones: adding an address and asking it are two decisions.
- **W4-07: plain http only to this computer,** for a registry the user runs; the registry's own URL is the only host a request or a redirect may name.
- **W4-07: the policy is judged per server.** A managed allowlist exists so that users can add what is on it; locking every add would go further than the policy does. A `${VAR}` in a policy entry is read the strict way.
- **W4-07: a removal is not blocked by a denylist;** it only takes something away.
- **W4-07: the sign-out before a removal stops on failure.** Removing deletes the tokens on this computer without revoking them, so the user should know.
- **W4-07: not built:** `websocket` servers, `headersHelper`, importing a JSON block, editing a server in place (remove and add), registry API keys (extensions research §3.3: none in v1).

## Open questions

- Whether `mcp_toggle` persists into `.claude.json` (V2, extensions.md §8 item 3). Until then the row says "Turn off" with "Claude Code may remember this for the project", not "Off for this chat"; if V2 shows it persists, the action moves to W3-02b's next-start route. On the adopted default login the switch asks D5's question first (W4-07).
- `mcp_status` shapes for raw clients, `liveReply`, the name normalization of qualified tool names, and `claude mcp login` in browser mode (V2).
- W3-02b (V2): `enabledPlugins` through `apply_flag_settings` plus `reload_plugins` (the `held` and `cache_impact` shapes, the wire field names), the label and start behaviour of a `deniedMcpServers` entry from `--settings`, `skillOverrides` timing, the `reload_skills` and `reload_output_styles` responses, and the `settings_not_in_effect` text for a refused key.
- W4-06 (V2): see the list in [reports/w4-06.md](../reports/w4-06.md) "V2 must confirm".
