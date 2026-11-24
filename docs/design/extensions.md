# Extensions: what a chat loaded, per-chat choices and the library

Date: 2026-11-24. Status: W3-02a built (what a chat loaded, MCP status, MCP sign-in); W3-02c built (the `/` menu and timeline chips); W3-02b, W4-06 and W4-07 add their parts.

Owned by W3-02a, W3-02b and W3-02c (`docs/research/discovery-2026-11-22/roadmap.md` §4) and by W4-06 and W4-07 (roadmap §5); W3-02a and W4-06 name this file. Contract goes here: events (kind, payload, transient or stored), IPC commands, dev mocks (`apps/desktop/src/lib/dev/mocks/extensions.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

Hard constraints: C2 (no `.claude.json` or credential file is read; an MCP server's `config` is treated as a secret; the sign-in's output is dropped), C4 (state changes only on a click; reads only per D1), C6 (neutral labels), C8 (managed policy shown read-only), C10 (the sign-in runs in the project folder only after the project's Dardanus trust), C11, C12 (no catalog requests; account connectors are a link-out after the full URL is shown).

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
| `loadedPlugins[]` | `{name, own, path?}` | `own`: the Dardanus bridge (`plugin::PLUGIN_NAME`), which keeps no path; at most 200 |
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
#[tauri::command] async fn session_mcp_toggle(session_id, server: String, enabled: bool) -> McpViewReadView
#[tauri::command] async fn session_mcp_reconnect(session_id, server: String) -> McpViewReadView
// The click's request (UserAction), then one mcp_status; `nextInMs` for an open view.
// Refused without a write: notRunning, unknownServer, policyLocked; a CLI error is
// controlRequestRefused.
#[tauri::command] async fn session_mcp_sign_in(session_id, server, mode: LoginMode, cols, rows,
    on_output: Channel<TerminalBytes>, on_events: Channel<TerminalEvent>) -> String  // terminal id
```

The sign-in is a terminal of the registry (`TerminalKind::McpSignIn {sessionId, profileId, server, mode}`): `terminal_close` cancels it, one runs per profile (`mcpSignInRunning`), and none while the profile's own sign-in runs (`signInRunning`). After an exit with 0, `TerminalEvent::McpReconnected {status}` carries the server's status after the reconnect (`null` when it failed). Refusals: `unknownServer` (no `mcp_status` row of that name yet), `accountConnector`, `signInNotNeeded`, `trustRequired`, `projectApiKeyHelper`.

### MCP sign-in

- Only for a server the chat's latest `mcp_status` reports `needs-auth`, on the user's click (`UserAction::clicked("session_mcp_sign_in")`).
- `claude mcp login <name>` with the profile's environment (the CLI resolved as for chats, no bridge, no plugin, no `--settings`), never `--no-browser`.
- **Where it runs:** a server of the `project` or `local` scope needs the project's configuration, so it runs in the chat's folder (the project, or the worktree), and only once Dardanus's trust for that folder matches what it runs now (the folder's `.mcp.json` `headersHelper` can run; `trustRequired` otherwise; the adapter checks the fingerprint again). Every other server runs in the profile's Dardanus-owned `login` folder, which holds no project files.
- **Browser mode** (the default): on pipes, no console, stdin closed, stdout and stderr drained and dropped (never parsed, stored or logged). The CLI opens the system browser and waits for its own localhost callback.
- **Console fallback**: the same command in the embedded console (the user drives it; its output goes to the view only, like the account sign-in console).
- **Then**: when it exits with 0, `mcp_reconnect` for that server and one `mcp_status`, as part of the same click. Dardanus never sees a token: the CLI keeps it in the profile's credential store.
- **Account connectors** (`claudeai` source): no local sign-in; a link to the account's connector settings opens in the system browser through the link dialog, which shows the full URL first.
- The internal subtypes `mcp_authenticate`, `mcp_oauth_callback_url` and `mcp_clear_auth` have no `ControlSubtype` variant and cannot be sent.

## UI

- **Panel tab "Extensions"** (`components/extensions/ExtensionsTab.svelte`, registry entry `extensions`): MCP servers (status dot, source chip, "N tools", "used N×", the error, details with the tools' read-only, destructive and open-world marks, the version, the origin or the program and argument count, env and header names), plugins (the bridge row "Dardanus bridge (observe-only)" last, without a switch, only when the chat loaded it; load errors in red), skills by source (with tokens and "N not listed to Claude" once a Usage view read them), agents, output style, and the policy marks.
- **Row actions, each a click, only while the process runs and the row has an `mcp_status` answer:** Sign in (`needs-auth`, not for account connectors), Reconnect (`failed`, `needs-auth`), Turn off / Turn on (`mcp_toggle`; see Decisions). Account connectors show "Open account settings" instead of Sign in: the link dialog shows the full URL (`https://claude.ai/customize/connectors`) before the system browser opens it (C12).
- **Sign-in dialog** (`McpSignInDialog.svelte`): where it runs (the chat's folder or the account's own), "Continue in your browser…", then "Signed in. Reconnecting…" and the server's status; on a failure the exit code and "Use a console instead" (the embedded console, `Terminal.svelte`); Cancel ends the process.
- **Session popover:** an Extensions section (counts, problems) that is also an Extensions view while it is open.
- **Composer chip** (`components/extensions/ExtensionsChip.svelte`, slot `extensions`): shown only when a server failed or needs sign-in, or a plugin failed to load, from data already received (init and earlier answers); it sends nothing and opens the tab.
- **Policy marks** (C8, read-only): with `mcpRestricted`, the MCP section says "Your organization restricts MCP servers" and servers of the `managed` or `enterprise` source have no Turn off; with `extensionsReadOnly`, plugins and skills say "Managed by your organization", and plugin servers have no Turn off.

## The `/` menu (W3-02c)

On W2-07a's ARIA 1.2 combobox (`components/composer/PromptBox.svelte` keeps the keys, the active row and the pick; `components/composer/SlashMenu.svelte` renders; the model is `slashMenu` in `lib/chat/composer.ts`). Nothing new from the runtime: it reads `commandsChanged` (or init's names until that came), init's `terminalSlashCommands` and `skills`.

- **Groups**, in this order: Recent, Yours and this project's (`custom`), Plugins (`plugin`), From your account (`account`), MCP prompts (`mcpPrompt`), Built-in (`builtin`), Other commands (a bare name of init's list that is not one of init's skills: init gives names only). A command without `origin` (init's names) gets the runtime's rules: `builtin`, then `mcp__…`, `anthropic-skills:`, a `x:` prefix, else `custom` when init lists it as a skill. ARIA: `listbox` > `group` (labelled by its header) > `option`; the option ids run across the groups, so `aria-activedescendant` names any row, and the active row scrolls into view.
- **Rows:** the name as typed, its namespace faint (`issue-kit:`, `mcp__issues__`), the argument hint, up to three aliases ("also /reset, /new", or "as /reset" when the query matched an alias), the description. A pick inserts the command's own name and only fills the draft (C4).
- **Matching** (the typed word, one word, case-insensitive): the exact name or an alias, then a prefix of the name, of its own part (after the namespace) or of an alias, then a name part (after `-`, `_`, `:`, `.`) or a substring, then a fuzzy match of its own part (two characters or more, in order, the first where a word starts: "gtst" finds `gen-tests`), then a description word that starts with it (two or more). A query orders each group by score and puts the group with the best row first, so Enter picks the best match.
- **Recent:** the commands the user sent (a message starting with `/<name or alias>` of a command the chat offers), the latest first; at most five lead the menu, each listed once (not again in its group); under a query, the recent ones the query names by name or alias still come first. Recorded only on the user's send (`PromptBox`'s Enter or Send). Kept per window in `localStorage` (`dardanus.composer.recentCommands`, at most 20 names; `lib/chat/recentCommands.svelte.ts`), like the sidebar's expanded projects: a convenience, not a setting, and lost without storage.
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

## Decisions taken here

- **`mcp_toggle` is built before V2.** The live check asks for it, so the row offers "Turn off" with the note "Claude Code may remember this for the project" instead of "Off for this chat". If V2 shows that it persists into `.claude.json`, the action moves to W3-02b's next-start route (a one-line change in `rowActions`).
- **A click restarts the open view's schedule.** After Turn off, Reconnect or a sign-in, servers often report `pending` again; the open view reads at 2, 5 and 15 s after the click, bounded like an open.
- **`mcpStatusChanged` is stored only when the rows change.** The event time is the "as of"; an unchanged answer publishes nothing.
- **The reserved kind keeps its name** `sessionCatalogChanged` (the roadmap says `sessionCatalog`).
- **Hooks read from files** (roadmap "In") are not built: the trust gate already lists a folder's hooks before a launch; the tab can list them with W3-02b.
- **Instructions** (memory files) stay in the Usage tab (W3-05), which has them with tokens.
- **W3-02c: recents are per window, recorded on send.** `localStorage`, not the settings store: a convenience like the sidebar's expansions; a pick that is not sent does not count.
- **W3-02c: the 200-row cap stands in for a virtual list** (the roadmap's risk "virtualize above 200 rows"): the menu never renders more than 200 rows.
- **W3-02c: the 96-command fixture is synthetic.** No scrubbed capture of a real command list is in the repository; the fixture follows the real chat's composition (extensions research §0) and the runtime's `commandsChanged` shape, and a runtime test covers that shape against fake-claude.
- **W3-02c: the rows read their chat's sources through a Svelte context** set by `ChatView` (one line), so nested rows (subagents, forked skills) get them too and another chat view gets its own.

## Open questions

- Whether `mcp_toggle` persists into `.claude.json` (V2, extensions.md §8 item 3). Until then the row says "Turn off" with "Claude Code may remember this for the project", not "Off for this chat"; if V2 shows it persists, the action moves to W3-02b's next-start route.
- `mcp_status` shapes for raw clients, `liveReply`, the name normalization of qualified tool names, and `claude mcp login` in browser mode (V2).
