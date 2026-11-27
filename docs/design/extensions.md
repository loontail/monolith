# Extensions: what a chat loaded, per-chat choices and the library

Date: 2026-11-25. Status: W3-02a built (what a chat loaded, MCP status, MCP sign-in); W3-02c built (the `/` menu and timeline chips); W4-06 built (the library: plugins and marketplaces); W4-07 built (the library: MCP servers and registries). CT-1 (`docs/design/redesign/context-tools.md`) replaced the Extensions tab with the Context panel's Loaded tab, W3-02b's per-chat switches with "Turn off here", and the read schedule below.

Owned by W3-02a, W3-02b and W3-02c (`docs/research/discovery-2026-11-22/roadmap.md` §4) and by W4-06 and W4-07 (roadmap §5); W3-02a and W4-06 name this file. Contract goes here: events (kind, payload, transient or stored), IPC commands, dev mocks (`apps/desktop/src/lib/dev/mocks/context.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

Hard constraints: C2 (no `.claude.json` or credential file is read; an MCP server's `config` is treated as a secret; the sign-in's output is dropped), C4 (state changes only on a click; reads only per D1), C6 (neutral labels), C8 (managed policy shown read-only), C10 (the sign-in runs in the project folder only after the project's Monolith trust), C11, C12 (no catalog requests; account connectors are a link-out after the full URL is shown).

## Sources

| What | From | When |
|---|---|---|
| MCP servers (name, status, source) | `system/init` `mcp_servers` | every init (2.1.330 sends one per message) |
| Plugins (name, path), plugin load errors, skills, agents, slash commands, terminal-only commands, output style, fast-mode state | `system/init` | every init |
| Commands with descriptions, aliases and `builtin`; agents with descriptions and models; output styles | the `initialize` response | once per process |
| MCP servers in detail: transport, endpoint, env and header names, server info, failure, since when, tools with annotations | `mcp_status` (read-only, D1) | the launch's watch, an open Context panel (below), and after a reconnect, turn-on or sign-in click |
| Skills and agents with tokens, paths and plugins; instruction files | `contextUsageReported` | the launch's read, an open Usage tab |
| Hooks, skills and servers off in settings, plugin versions, files that cannot be read | `session_context_files` (no process) | an open Context panel |
| Policy marks | the chat's `PolicyView` (W2-12) | the policy store |

Nothing here reads `.claude.json`, `.credentials.json` or a plugin's internal files. MCP servers of the user and local scopes are known only from the CLI's reports.

## Events

All stored unless marked. Text is cleaned like other CLI text (`stream::clean_text`) and capped.

### `vendorSessionStarted` (extended)

Added to the init payload (chat-structured.md §2):

| Field | Shape | Notes |
|---|---|---|
| `mcpServers[]` | `{name, status, source?}` | `source` added (`project`, `user`, `local`, `plugin`, `claudeai`, `managed`, `enterprise`, `dynamic`, `agent`, …; cleaned, ≤ 32 characters) |
| `loadedPlugins[]` | `{name, own, path?, source?, marketplace?}` | `own`: the Monolith bridge (`plugin::PLUGIN_NAME`), which keeps no path; `source` is init's id (`name@marketplace`, the key of the chat's choices); `@builtin` entries are dropped; at most 200 |
| `pluginErrors[]` | `{plugin, type, message, path?}` | message ≤ 500 characters; at most 50 |
| `skills[]`, `agents[]`, `terminalSlashCommands[]` | names | at most 500 each |
| `fastModeState` | string or null | |

`plugins` (names only) stays for compatibility.

### `commandsChanged` (extended)

Each command gains `aliases[]` (at most 10), `builtin` (bool) and `origin`: `builtin` (the CLI's own), `mcpPrompt` (`mcp__…`), `account` (`anthropic-skills:…`, synced from the account), `plugin` (`<plugin>:<name>`), `custom` (a skill or command file of the user or the project). The `/` menu groups by it (below, W3-02c).

### `sessionCatalogChanged`

From the `initialize` response, once per process: `{agents[{name, description?, model?}], outputStyle?, availableOutputStyles[], fastModeState?}`. Agents at most 200, styles at most 100. The model list stays with `modelsChanged`.

### `mcpStatusChanged`

The answer to `mcp_status`: `{servers[McpServerView], trigger: "launch" | "view" | "action"}`. Published only when the server list differs from the chat's previous one (after the merge of `connectedAt` and `startedInMs`; the event time is the "as of").

`McpServerView`:

```
{ name, status, source?, scope?,
  transport?: "stdio" | "http" | "sse" | "ws" | "sdk" | "claudeai-proxy" | "other",
  endpoint?: { program, script?, args?: string[], argCount } | { origin },
  envNames[], headerNames[], hasHeadersHelper,
  serverInfo?: { name, version },
  error?, failure?: { exitCode?, reason? },
  connectedAt?, startedInMs?,
  tools[{ name, qualified, readOnly?, destructive?, openWorld?, hasUi }] }
```

- `config` is never stored, logged or sent on: only the env and header **names**, the URL **origin** (`scheme://host[:port]`), the program's **basename**, what an interpreter runs (`script`, its base name), the **count** of the other arguments, and the arguments themselves only when **every** one is safe (`command_line::read`: flags, numbers of five digits at most, the first positional of an interpreter or package runner; never a value with `=`, of a secret's shape, after a flag that names a secret, or any further positional). An `error` text is scrubbed of every env and header value and every argument that is not safe, then capped at 500 characters; `failure` is its exit code and last meaningful line (300 characters).
- `connectedAt` and `startedInMs`: a server connected in the previous answer keeps them; a new connection gets the time of the answer (init's when init already said connected), and `startedInMs` only when the same process reported it pending before (from the process start, or from the Reconnect click).
- `qualified` is the tool's name as the model calls it: `mcp__<normalized server>__<tool>`, where the server name has every character outside `[A-Za-z0-9_-]` replaced by `_` (`plugin:issue-kit:tracker` → `mcp__plugin_issue-kit_tracker__search`). `hasUi`: the tool has an MCP App (`_meta.ui`).
- At most 100 servers and 200 tools per server.
- Each answer updates the account's known servers (`profile.knownServers.<id>`; read by CT-4).

### `extensionChoicesChanged`, `pluginsReloaded`

`extensionChoicesChanged {kind: "plugin" | "skill" | "server", name, off, choices {pluginsOff[], skillsOff[], serversOff {name: project}}, pending}` after "Turn off here" or "Turn on here" (stored: a reopened chat's choices come from its replay). `pluginsReloaded {errorCount, loadedPlugins?}` after a failed plugin's Reload.

### Tool calls

`toolCallStarted.mcpServer` (and the streaming `toolInputProgress`) names the server from the latest `mcp_status` tool lists, then from the init's server names (the longest `mcp__<normalized name>__` prefix), then the old first segment. Plugin servers (`plugin:<p>:<s>`) and names with `__` resolve correctly.

## When the CLI is asked (D1, ADR 0009 as amended by CT-1)

- **A launch** (the user's send, or Start): `get_settings`, `get_context_usage {detail: summary}` and `mcp_status`; then `mcp_status` while a server is pending, every 500 ms to 3 s, every second to 10 s and every 2 s to 30 s after the process start (at most 23), stopping at the first answer without a pending server, at the exit or on a stop (`structured/launch_reads.rs`, `LaunchReads {settings: 1, usage: 1, mcp: 24}`). These reads are quiet: they move no `last_activity` and are not counted as the chat's control requests. The probe and the sign-in launches take none.
- **The Context panel's Loaded tab** while the panel is open and the window on screen (`ContextReads`, `lib/context/reads.ts`): `mcp_status` once when it opens, the chat or its process changes, the window comes back or a turn ends (2 s floor); then every 5 s while a server is pending, at most 60 s from the open or the last click (`MCP_VIEW_EVERY`, `MCP_VIEW_WINDOW`). The settings files (`session_context_files`, no process) on the panel's open, the window's return and a new process.
- **The Usage tab:** `get_context_usage` and `get_settings` on open and once per finished turn (1 s floor).
- **The Log tab, a closed panel, a hidden window:** nothing.
- **After a click** on Reconnect, Restart, Turn on or Sign in: one `mcp_status` as part of that click, and the panel's schedule restarts from it (for Sign in, from `mcpReconnected`'s `nextInMs`).
- **Not answered:** a read Claude Code refused, let time out or does not offer is the panel's error ("Claude Code did not answer", Try again); nothing follows up on it. Try again asks once more (`opened`, or `again` for the Usage reads).
- **Code:** `ChatSession::mcp_view(&ViewOpen, opened)` and the process's `McpWatch` (`structured/extensions.rs`); the UI's `ContextReads` and `trackContextReads` (`lib/context/reads.svelte.ts`), the only callers of `sessions.extensions.viewRead`, `sessions.usage.viewReads` and `sessions.context.readFiles` besides their "Try again" buttons.

## IPC (`apps/desktop/src-tauri/src/{extensions,context}.rs`, `sessions/lifecycle.rs`; all in `ipc/acl_commands.rs`)

```rust
#[tauri::command] async fn session_extensions_view(session_id, opened: bool) -> McpViewReadView
// { asked: bool, nextInMs: number | null }: the panel's read (the handler creates ViewOpen);
// controlRequestRefused or controlFailed when Claude Code did not answer it.
#[tauri::command] async fn session_context_files(session_id) -> ContextFiles
// hooks, skillsOff, serversOff, plugins, allHooksOff?, problems: what the settings files say
// (no process; 2 s budget, `slowFiles`).
#[tauri::command] async fn context_open_file(session_id, path) -> ContextFile { root, path }
// A file the chat's latest context report names: in a root of the chat, else a read-only file
// root. notReported, notFound, denied.
#[tauri::command] async fn session_wake(session_id) -> ()  // Start: the process without a message
#[tauri::command] async fn session_mcp_reconnect(session_id, server: String) -> McpViewReadView
#[tauri::command] async fn session_mcp_enable(session_id, server, own_setup_confirmed) -> McpViewReadView
// `mcp_toggle {enabled: true}` for a server the CLI keeps off for the project.
#[tauri::command] async fn session_extensions_choose(session_id, change: ExtensionChange) -> ChoiceView
#[tauri::command] async fn session_extensions_reload(session_id) -> ()  // a failed plugin's Reload
#[tauri::command] async fn session_mcp_sign_in(session_id, server, own_setup_confirmed: bool,
    mode: LoginMode, cols, rows,
    on_output: Channel<TerminalBytes>, on_events: Channel<TerminalEvent>) -> String  // terminal id
```

The sign-in is a terminal of the registry (`TerminalKind::McpSignIn {sessionId, profileId, server, mode}`): `terminal_close` cancels it, one runs per profile (`mcpSignInRunning`), and none while the profile's own sign-in runs (`signInRunning`). After an exit with 0, `TerminalEvent::McpReconnected {status}` carries the server's status after the reconnect (`null` when it failed). Refusals: `unknownServer` (no `mcp_status` row of that name yet), `accountConnector`, `signInNotNeeded`, `trustRequired`, `projectApiKeyHelper`, `ownSetupConfirm`.

### MCP sign-in

- Only for a server the chat's latest `mcp_status` reports `needs-auth`, on the user's click (`UserAction::clicked("session_mcp_sign_in")`).
- **On the adopted default login** (D5, W4-07) the core refuses with `ownSetupConfirm` until the call says the user confirmed it. The one own-setup question (`components/settings/OwnSetup.svelte`, `stores/ownSetup.svelte.ts`) asks "Change your own Claude Code setup?" with the focus on Cancel; the answer holds for that account until the app closes.
- `claude mcp login <name>` with the profile's environment (the CLI resolved as for chats, no bridge, no plugin, no `--settings`), never `--no-browser`.
- **Where it runs:** a server of the `project` or `local` scope needs the project's configuration, so it runs in the chat's folder (the project, or the worktree), and only once Monolith's trust for that folder matches what it runs now (the folder's `.mcp.json` `headersHelper` can run; `trustRequired` otherwise; the adapter checks the fingerprint again). Every other server runs in the profile's Monolith-owned `login` folder, which holds no project files.
- **Browser mode** (the default): on pipes, no console, stdin closed, stdout and stderr drained and dropped (never parsed, stored or logged). The CLI opens the system browser and waits for its own localhost callback.
- **Console fallback**: the same command in the embedded console (the user drives it; its output goes to the view only, like the account sign-in console).
- **Then**: when it exits with 0, `mcp_reconnect` for that server and one `mcp_status`, as part of the same click. Monolith never sees a token: the CLI keeps it in the profile's credential store.
- **Account connectors** (`claudeai` source): no local sign-in; a link to the account's connector settings opens in the system browser through the link dialog, which shows the full URL first.
- The internal subtypes `mcp_authenticate`, `mcp_oauth_callback_url` and `mcp_clear_auth` have no `ControlSubtype` variant and cannot be sent.

## UI

The Context panel (`components/context/`, `docs/design/redesign/context-tools.md` 2.0 to 2.6): Loaded (MCP servers, skills, instructions, hooks, agents, plugins, session), Usage and Log; the panel's button carries `contextMark` (amber for a sign-in, red for a failure). The sign-in runs in place in the server's detail ("Opening your browser", "Continue in your browser" with Cancel; a failure offers it again and "In a console"); it is over with the reconnect, and the detail offers the server's own buttons again. The console dialog has Cancel while its CLI runs and Close once it ended (which then takes the focus); Esc is the dialog's, not the console's. An account connector's Sign in opens its settings page through the link dialog.

## Per-chat choices ("Turn off here", CT-1)

A chat turns a server, a skill or a plugin off for itself only, without touching the user's or the project's files and never another chat (`context-tools.md` 6.4).

- **Data:** `ExtensionChoices {pluginsOff, skillsOff, serversOff {name: project}}` (`crates/monolith-core/src/extensions.rs`), kept with the chat's options; one change is `ExtensionChange {plugin {id, off} | skill {name, off} | server {name, off}}`. Stored choices of the old shape are not read (no migration; user decision of 2026-11-25).
- **At every launch** the generated `--settings` carries `enabledPlugins {id: false}`, `skillOverrides {name: "off"}`, `deniedMcpServers [{serverName}]` and, for a project server, `disabledMcpjsonServers [name]`; no `true` entries but the bridge's.
- **On a click:** a skill goes to the running process at once (`apply_flag_settings {skillOverrides}`); a server or a plugin only marks the chat pending. The next message of the user relaunches an idle process with the choices first (`restart_if_needed`: also for a changed bypass opt-in or a moved tools epoch), with one notice `toolsRestart`; a busy process takes the message, and the restart waits for a later one. Nothing restarts without the user's message.
- **"Turn on"** for a server the CLI reports `disabled` without a choice of the chat or a settings file: `session_mcp_enable`, the CLI's own per-project toggle (`mcp_toggle {enabled: true}`); the disabling toggle is gone.

## The `/` menu (W3-02c)

A pick list in a popover over the box (docs/design/redesign/chat.md 2.11; `components/composer/PromptBox.svelte` keeps the focus and hands the list its keys through a `PickControl`; `components/composer/SlashList.svelte` renders; the model is `slashMenu` in `lib/chat/composer.ts`). It owns Esc whenever it is open, matches or not, and stays closed after Esc until the word changes. Nothing new from the runtime: it reads `commandsChanged` (or init's names until that came), init's `terminalSlashCommands` and `skills`.

- **Groups**, in this order: Recent, Project (`custom`), Plugins (`plugin`), Account (`account`), Connectors (`mcpPrompt`), Built in (`builtin`, with a bare name of init's list that is not one of init's skills: init gives names only). A plugin's or a server's row names it at the right. A command without `origin` (init's names) gets the runtime's rules: `builtin`, then `mcp__…`, `anthropic-skills:`, a `x:` prefix, else `custom` when init lists it as a skill. ARIA: `listbox` > `group` (labelled by its header) > `option`; the option ids run across the groups, so `aria-activedescendant` names any row, and the active row scrolls into view.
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

`apps/desktop/src/lib/dev/mocks/context.ts`: `ext` (m1's plugins with a load error, skills, agents, hooks and their runs, the catalog and six servers in several states), `ext-pending`, `ext-policy`, `ext-signin-fail`, `ext-own-setup`, `ext-off`, `ext-noerrors`, `ext-status`, `ext-choices`, `ctx-problem`, `ctx-files-fail`, `ctx-exited`, `ctx-starting`, `ctx-log-long`; with `ref`, the chat "Clamp terminal resize" of the approved pictures. Scenes in `scripts/ui/context.mjs` (`ref:ctx`, `ctxm`, `ctxe`, `ctxu`, `ctxl` and the `ctx-*` states); live `live-ctx-*` in `scripts/ui/live.mjs`.

W3-02c: `ext` also gives m1 the 96-command list of `lib/dev/mocks/commands.ts` (the `/` menu's test fixture: 36 built-ins, 10 of the user's and the project's, 30 of eleven plugins, 12 of the account, 8 MCP prompts, plus the four terminal-only built-ins) and rows with a plugin server's tool, a plugin's and the account's skills and a plugin's agent. Scenarios `slash-grouped`, `slash-search`, `slash-fuzzy`, `slash-alias`, `slash-recent`, `ext-chips`; live (fake-claude) `live-chips`, `live-chips-usage`, `live-slash`, `live-slash-recent`.

## Library (W4-06, CT-4)

Settings › Tools (docs/design/redesign/context-tools.md 2.7, 2.8): an account's MCP servers, skills, plugins and hooks as rows with a switch and a menu, read from the files, and the Add dialog (MCP server, Skill, Plugin, Hook). Plugin and marketplace changes go through the CLI's own commands (extensions research §3.2, §3.3, §4.4-§4.6; D5; ADR 0021); server changes are in "MCP servers and registries (W4-07)"; a switch, a skill and a hook are written by Monolith's settings writer (context-tools.md 6.10).

### What runs when

| What | When | Starts |
|---|---|---|
| The rows (`tools_open`: settings files, skill folders, known servers, parked hooks) | the page opens, an account is picked, `tools-changed` | nothing |
| A switch, Remove of a skill or a hook, a hook saved, a skill made (`tools_set`, `tools_remove`, `tools_hook_save`, `tools_skill_create`, `tools_skill_import`) | a click | nothing (a plugin's switch: `plugin enable`/`disable`, once) |
| What a click would run (`library_preview`) | a plan opens, or its place changes | nothing |
| `plugin list --json --available`, then `plugin marketplace list --json` (`library_lists`) | Add, Plugin, and "Try again" | the CLI, one command at a time |
| One change (`library_run`), a plugin's options (`library_options`, `library_options_save`) | the dialog's button | the CLI, once (options: a read, then the save) |
| The probe (`library_mcp_probe`) | "Check" | a chat launch without a message |

- **Network (C12).** Monolith fetches nothing. With no marketplace, Add, Plugin offers "Add the official one", and nothing is contacted until the user adds it.

### A change

1. **Review.** The exact command line from the core (`ext_preview`; the UI never builds arguments), where it runs, what it writes, whether the CLI may go online, and a warning. Scope: user, or local and project when a project is known; project only with the explicit share (`shareRequired`).
2. **Own setup (D5).** On the adopted default login the question "Change your own Claude Code setup?" comes once per account and run of the app, before the first change (`components/settings/OwnSetup.svelte`, `stores/ownSetup.svelte.ts`). The core refuses without it (`ownSetup`, `ownSetupConfirm`).
3. **Run.** One CLI command. It is never cut short: the dialog cannot be closed meanwhile.
4. **A declared command.** A `shownCommand` is shown in full, with every hidden or control character as `⟨U+XXXX⟩`, above the `--accept-command <sha256>` line that its own click runs. The core accepts only the hash of the CLI's latest report for that account and plugin, once (`commandNotShown`). A command longer than 8,000 characters cannot be accepted here.
5. **Result.** The CLI's message, options still unset, plugins a removal took along. A change of servers or plugins moves the account's tools epoch: each running chat of the account restarts with it at its user's next message (CT-1).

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

### IPC (`apps/desktop/src-tauri/src/{tools,library}.rs`; all in `ipc/acl_commands.rs`)

`tools_open`, `tools_set`, `tools_remove`, `tools_hook_read`, `tools_hook_save`, `tools_skill_create`, `tools_skill_import`, `tools_open_file`, `tools_server_read`, `tools_show_file`; `library_lists`, `library_preview`, `library_run(profile, project?, action, share, ownSetupConfirmed)`, `library_options`, `library_options_save`, `library_mcp_probe`. Types: `monolith_core::{tools,library}`. Event `tools-changed`. No event kinds. The click-proof scan (`user_actions_come_only_from_click_handlers`) covers every adapter call that runs the CLI; the UI store takes the DOM event and refuses one that is not the user's (`isTrusted`).

### Tests, mocks and fake-claude

`crates/runtime-tests/tests/{library,settings_tools}.rs`, adapter `tools`, `skills_admin`, `extcli`, `extprobe`, desktop `tools`, `lib/tools/*.test.ts`, `components/settings/tools/tools.dom.test.ts`. fake-claude's `library.rs` simulates the commands, `plugin update` included (README "Library (W4-06)"; knobs `FAKE_CLAUDE_LIBRARY_{MARKETS,DELAY_MS,FAIL,NOISE,CATALOG_MOVED}`), and `FAKE_CLAUDE_SETTINGS_LAYERS` reports what each layer of settings holds; a structured chat does not load its installs. Dev mock `tools` (flags `stools-*`), snapshot scenes `ref:stools` and `stools-*` (`scripts/ui/tools.mjs`).

## MCP servers and registries (W4-07)

Add, MCP server adds servers by a paste, by hand or from a registry, and a row's menu signs in to, edits and removes them (extensions research §3.3, §4.2, §4.3; D5; ADR 0024). The rules of "Library (W4-06)" apply; this section says what is added.

### What runs when

| What | When | Starts or contacts |
|---|---|---|
| Which registries are on (`registries_list`) | the first search, the "Registries" menu | nothing |
| A registry's switch, adding or forgetting an own one (`registry_set`, `registry_add`, `registry_remove`) | a click | nothing |
| A search (`registry_search`) | Enter in the field, only for a registry that is on ("Allow" turns the first one on) | one HTTP request, or none within the hour |
| What adding or removing would run (`library_mcp_plan`, `library_mcp_remove_plan`) | "Review", Remove | nothing |
| `mcp add-json <name> - --scope <s> [--client-secret]` (`library_mcp_add`) | the dialog's "Add" (Edit: Save, after the removal) | the CLI, once |
| `mcp remove <name> --scope <s>` (`library_mcp_remove`) | Remove in the question | the CLI, once |
| `mcp login <name>` (`library_mcp_sign_in`) | "Sign in" of a row's menu, or after an add | the CLI |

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

- **Remove:** a row's menu, for servers whose configuration is the user's or the project's own (not plugin servers, connectors or the organization's): the question, then `mcp remove`. It does not sign out (CT-4; a server's sign-in stays with Claude Code). Edit is Remove and Add in one run; when the add fails, the typed definition stays and Save tries the add again.
- **Sign in:** `claude mcp login <name>` as in W3-02a (browser mode, or the embedded console), in the account's own folder, or in the trusted project for local and project scopes. One per account. Monolith never sees a token.

### Policy (C8)

`policy::mcp_verdict` judges each server with the policy reader (docs/design/policy.md): `exclusive`, `pluginsOnly`, `denied`, `notAllowed`. The review shows it and has no Run; the core refuses the add. Removing is always allowed, except for a server the organization provides.

### Tests, mocks and fake-claude

`crates/runtime-tests/tests/library_mcp.rs`, core `mcp_library`, adapter `extmcp`, `mcp_registry`, `policy`, desktop `registry`, `lib/tools/{servers,store}.test.ts`. The fixture registry is `fixtures/registry/v0.1/servers.json` (hostile entries included). fake-claude's `mcp_servers.rs` simulates `mcp add-json|remove|logout` (README "MCP servers (W4-07)"; knobs `FAKE_CLAUDE_MCP_ADD`, `FAKE_CLAUDE_MCP_REMOVE`, `FAKE_CLAUDE_MCP_LOGOUT_EXIT`); its state holds names only. Dev mock `tools`; snapshot scenes `stools-add-server*`. The scenes `stools-own-setup-double-click` and `stools-own-setup-focus` click and press Enter in a real browser; when the question does not stay they end as "skipped" with the reason (ui-snapshot has no failing exit, and the gate does not run it).

## Decisions taken here

- **The disabling `mcp_toggle` is gone (CT-1).** The CLI records a toggle per project in its own state file (documented under "Disable a server without removing it"), so W3-02a's live "Turn off" changed every chat of the project, terminal sessions included, and stayed. "Turn off here" is the chat's own choice, applied by a restart at the next message; `session_mcp_enable` undoes what the old toggle left behind.
- **A click restarts the open panel's schedule.** After Reconnect, Turn on or a sign-in, servers often report `pending` again; the open Loaded tab reads every 5 s for 60 s from the click.
- **`mcpStatusChanged` is stored only when the rows change.** The event time is the "as of"; an unchanged answer publishes nothing.
- **The reserved kind keeps its name** `sessionCatalogChanged` (the roadmap says `sessionCatalog`).
- **Hooks are read from the files** since CT-1 (`session_context_files`, adapter `context_files.rs`): the Context panel's Hooks group, attributed to the runs CT-2 reports.
- **CT-1: the per-chat switches of agents, account connectors, output styles and plugins turned on are gone**, and with them `plugin list --json` at launch, the held reload and "Apply now". A choice applies at the user's next message, never on its own.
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
