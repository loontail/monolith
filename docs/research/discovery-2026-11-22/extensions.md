# Extensions in chats: MCP servers, skills, plugins, agents, commands, output styles

Date: 2026-11-22. Discovery wave, task "extensions". Claude Code 2.1.330 on the structured transport (ADR 0008). Research only: nothing here is built yet.

Sources, cited inline:
- `pages/<file>.md:<line>` or `§<heading>`: the cached docs snapshot in `%LOCALAPPDATA%\Monolith-dev\research\docs-2026-11-22\pages\`.
- `help:<command>`: the 2.1.330 help texts. The subcommand helps were captured for this report, verbatim in [extensions-cli-help.md](extensions-cli-help.md).
- `cl-<range>`: the changelogs in `...\external\`.
- `query.py` and `sdk.d.ts`: the SDK sources, cited by URL in §9. The full control vocabulary is in [cli-features.md](cli-features.md) §6.
- "The real chat": one structured chat in the dev DB, on the default profile (the user's own `~/.claude`); structure and counts only.
- Monolith code at `6ddf7e7`.

## 0. Summary

1. **The CLI already reports everything a chat has loaded.** Monolith drops most of it, and the UI shows none of it.
   - The CLI's sources: `system/init` lists `mcp_servers`, `plugins`, `plugin_errors`, `skills`, `agents`, `slash_commands` and `output_style`. The `initialize` response adds commands, agents and output styles. Read-only control requests (`mcp_status`, `get_context_usage {detail:"summary"}`) give per-server status, tools, sources and per-item token cost.
   - The real chat had 15 plugins, 3 MCP servers (2 from plugins, 1 account connector), 96 commands and 35 MCP tools. All three servers were `pending` at the first `init`.
2. **The profile-wide inventory can come from documented CLI output**, without reading `.claude.json` or `.credentials.json` (constraint 2):
   - `claude plugin list --json [--available]` and `claude plugin marketplace list --json`;
   - the non-credential folders `skills\`, `agents\`, `commands\`, `output-styles\` and `settings.json`;
   - a no-message "probe" process that answers `mcp_status`.

   `claude mcp list` and `claude mcp get` have no `--json` (help:mcp list), and they health-check, which starts stdio servers. Run them only on a click.
3. **Per-chat choices** need no edits to user or project files:
   - the generated `--settings` file, the `flag` layer: `enabledPlugins`, `skillOverrides`, `deniedMcpServers`, `disabledMcpjsonServers`, `outputStyle`, `Agent(...)` deny rules;
   - plus the live control requests `mcp_toggle`, `apply_flag_settings {skillOverrides}` and `reload_plugins {hold_on_cache_impact}`.
4. **The library rests on the CLI's own commands:**
   - plugin marketplaces: `plugin list --json --available`, `plugin install --json`, then `--accept-command <sha256>` after a click;
   - MCP servers from v0.1 registries, fetched on user action, installed with `claude mcp add-json <name> -` (stdin, so no secret on a command line);
   - MCP OAuth through `claude mcp login <name>`, run like the existing browser sign-in.

   Two consequences:
   - the official marketplace is auto-added only by an interactive session, so it is missing in Monolith profiles;
   - the Anthropic directory and claude.ai connector settings are link-outs only (constraint 12).
5. **P0 safety gap in the trust gate.** The gate fingerprints only the names in `<cwd>\.claude\{skills,agents,commands}` (`trust.rs:278-285`). Under untrusted `-p` the CLI applies a project skill's `allowed-tools` and `hooks`, and its `` !`cmd` `` lines run without a prompt (`pages/permissions.md:830`, `pages/skills.md:625`, `:793`). It also loads skills and agents from every parent folder up to the repository root (`pages/skills.md:181`, `pages/sub-agents.md:167`). So a changed `SKILL.md` re-asks nothing, and parent folders are never shown.

## 1. What Claude Code 2.1.330 provides

### 1.1 MCP servers

| Where defined | Stored in | Reported `source` | Monolith may read it directly |
|---|---|---|---|
| local scope (the CLI's default) | `<config>\.claude.json`, under the project path | `local` | no: CLI only (constraint 2) |
| user scope | `<config>\.claude.json` | `user` | no: CLI only |
| project scope | `<repo>\.mcp.json` | `project` | yes (`trust.rs:252-265` already does) |
| plugin | plugin `.mcp.json` / `plugin.json`; server `plugin:<plugin>:<server>`, tools `mcp__plugin_<plugin>_<server>__<tool>` (`pages/mcp.md` §Plugin-provided MCP servers) | `plugin` | yes, plugin files |
| account connectors | fetched from claude.ai for a claude.ai login; names like `claude.ai Slack` (`pages/mcp.md` §Use MCP servers from claude.ai) | `claudeai` | no (account side) |
| organization | `managed-mcp.json`, `managedMcpServers` | `managed`, `enterprise` | read-only policy detection (brief §A.10) |
| session | `--mcp-config`, `mcp_set_servers` | `dynamic` | Monolith's own |
| agent file | inline `mcpServers` in agent frontmatter (project files need the CLI's folder trust; `-p` trust does not count, `pages/sub-agents.md` §Trust required for inline MCP servers) | `agent` | yes (agent file) |
| built-in | reserved names `workspace`, `claude-in-chrome`, `computer-use`, `Claude Preview`, `Claude Browser` (`pages/mcp.md` §Configuration warnings) | n/a | n/a |

- **Precedence** (`pages/mcp.md` §Scope hierarchy and precedence): local > project > user > plugin > connectors, whole entries, no merging. Duplicates match by name across the three scopes and by endpoint for plugins and connectors. `managedMcpServers` ranks above all of them.
- **Under `-p`:**
  - project `.mcp.json` servers connect without asking, approved or not (`pages/mcp.md:823`, `pages/permissions.md` §What runs before you trust a folder);
  - a project or local `headersHelper` does not run until the CLI's own folder trust; the server connects with its static headers and prints `headersHelper not run` (`pages/mcp.md` §Trust a folder before its headersHelper runs);
  - there is no OAuth flow: the server ends `needs-auth`, and the documented fix is `claude mcp login <name>` (`pages/mcp.md:998`);
  - `init` can still say `pending`: poll `mcp_status` (`pages/agent-sdk__mcp.md` §OAuth2 authentication).
- **Status** (`pages/agent-sdk__typescript.md:5275-5300`): `connected | failed | needs-auth | pending | disabled`. The CLI's text adds `⏸ Pending approval`, `✘ Rejected`, `⊘ Disabled for this project`, `✘ Blocked by enterprise managed policy` and `cached` (`pages/mcp.md` §Server status).
- **`mcp_status` fields:** `{name, status, serverInfo{name,version}, error, config, scope, source, tools[{name, description, annotations{readOnly, destructive, openWorld}, _meta.ui}]}`. `config` is the full server config, env and header values included: treat it as a secret.
- **Per-project on/off:**
  - `/mcp` writes `disabledMcpServers` and `enabledMcpServers` into `.claude.json` (`pages/mcp.md:333`);
  - settings keys that also work from `--settings` (`pages/settings-reference.md` §MCP): `disabledMcpjsonServers`, `enabledMcpjsonServers`, `enableAllProjectMcpServers`, `deniedMcpServers` (any file; matches by `serverName`, `serverCommand` or `serverUrl`, plugin servers and connectors included), `disableClaudeAiConnectors`.
- **CLI commands** (help:mcp *; verbatim in [extensions-cli-help.md](extensions-cli-help.md)):
  - `add [-s local|user|project] [-t stdio|sse|http] [-e K=V] [-H "K: V"] [--client-id] [--client-secret] [--callback-port] <name> <cmd|url> [args]`;
  - `add-json [-s] [--client-secret] <name> <json | ->` (`-` reads stdin);
  - `get`, `list`, `remove [-s]`, `login [--no-browser] <name>`, `logout <name>`, `reset-project-choices`, `serve`, `add-from-claude-desktop` (Mac and WSL only).
  - `list` and `get` print text, health-check approved servers, and leave unapproved `.mcp.json` servers pending.
- **Secrets:**
  - `env` and `headers` values live in the config: `.claude.json` (local and user scope) or `.mcp.json` (project scope, committed).
  - The OAuth client secret is stored "in your system keychain (macOS) or a credentials file" and only at add time (`pages/mcp.md` §Use pre-configured OAuth credentials). On Windows that is the plaintext `<config>\.credentials.json` (amendments ENV-06/07).
  - `remove` deletes stored tokens without revoking them; `logout` revokes where the server supports it (`pages/mcp.md` §Managing your servers).
  - `claude auth logout` also deletes MCP logins and plugin secrets (2.1.323, amendments §5.4).
  - `claude mcp get` documents redaction only for plugin servers (`pages/mcp.md:735`), so treat its other output, and `claude mcp list`, as secret-bearing.
- **`${VAR}` and `${VAR:-default}`** expand in `command`, `args`, `env`, `url` and `headers`. Toward remote servers, credential-like names (Claude Code's own, cloud-provider ones, `NPM_TOKEN`, `HTTPS_PROXY`, ...) read as empty (`pages/mcp.md` §Credential variables that read as empty). Other user variables reach `claude` through Monolith's base environment (`env.rs:34-51` removes only the vendor, telemetry and terminal families).
- **Other behaviour:**
  - Tool search defers MCP tools by default; `alwaysLoad` per server, `ENABLE_TOOL_SEARCH` (`pages/mcp.md` §Scale with MCP tool search).
  - `@server:uri` resources stay plain text in `-p` (§Use MCP resources).
  - MCP prompts become `/mcp__<server>__<prompt>` commands (§Use MCP prompts as commands).
  - `_meta["anthropic/requiresUserInteraction"]` tools always prompt (§Require approval for a specific tool).
  - Elicitations come in form and URL mode (§Respond to MCP elicitation requests).
  - MCP Apps `ui://` widgets need `mcp_read_resource` (capabilities `mcp_tool_ui_meta_v1` and `mcp_read_resource_v1`, both present in the real chat).
  - The default output cap is 25k tokens (`MAX_MCP_OUTPUT_TOKENS`).

### 1.2 Skills and custom commands

- **Locations** (`pages/skills.md` §Choose where skills load):
  - enterprise (managed folder);
  - personal `<config>\skills\<name>\SKILL.md`;
  - project `.claude\skills\` in the cwd and every parent up to the repository root (`:181`);
  - nested folders below the cwd, loaded once Claude touches files there (reported by `system/commands_changed`);
  - `--add-dir` folders;
  - plugins (`/plugin:skill`);
  - claude.ai account skills, synced in the background into `<config>\skills\synced\` (2.1.273+, rechecked about every 10 or 40 minutes, `/anthropic-skills:<name>`; `syncClaudeAiSkills: false` turns this off; §Skills synced from claude.ai).
  - Command files `.claude\commands\**\*.md` work the same way and take the same frontmatter except `name` and `paths`.
- **Frontmatter** (§Frontmatter reference): `name`, `description` (+ `when_to_use`, capped at 1,536 characters in the listing), `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `disallowed-tools`, `model`, `effort`, `context: fork`, `agent`, `background`, `hooks`, `paths`, `shell`, `metadata`, `license`, `compatibility`. The Agent Skills spec (agentskills.io) allows only `name`, `description`, `license`, `compatibility`, `metadata` and `allowed-tools`.
- **Runs code without asking:**
  - Under untrusted `-p` a project skill's `hooks` and `allowed-tools` apply (`pages/permissions.md:830`, `pages/skills.md:625`).
  - Injected `` !`cmd` `` lines run while the skill renders and never prompt (`pages/skills.md:793`). A command the rules don't allow aborts the invocation, unless `allowed-tools` pre-approves it.
  - A skill can be invoked by the model, not only by the user.
  - `disableSkillShellExecution: true` replaces every injected command (bundled and managed skills excepted).
- **Listing:**
  - `init.skills[]` lists user-invocable skills only (`pages/agent-sdk__skills.md:96`).
  - `init.slash_commands[]` mixes built-ins, bundled skills, user skills, command files and MCP prompts.
  - The `initialize` and `reload_*` responses give `SlashCommand {name, description, argumentHint, aliases?, builtin?}` (`pages/agent-sdk__typescript.md:5185`).
  - `get_context_usage` gives `skills{totalSkills, includedSkills, tokens, skillFrontmatter[{name, source, pluginName, pluginId, path, tokens}]}` (`:1050-1065`).
- **Controls:**
  - `skillOverrides` `{name: "on"|"name-only"|"user-invocable-only"|"off"}` from any settings file, `--settings` included. It does not apply to plugin skills (`pages/skills.md:919-951`).
  - deny rules `Skill(name)`, `Skill(name *)`;
  - `disableBundledSkills`; `/skill-doctor` (usage report).
  - Live: `apply_flag_settings {skillOverrides}` applies on the next turn (`pages/agent-sdk__typescript.md:778`); `reload_skills` rescans.

### 1.3 Plugins and marketplaces

- **Components** (`pages/plugins__security.md` §Understand what a plugin can do): skills, commands, agents, hooks (and mods), MCP and LSP servers, monitors (these do not start under `-p`, `pages/plugins__components.md:552`), output styles, channels, saved workflows, and `bin\` added to the Bash `PATH`.
- **IDs:** `name@<marketplace>`, `@inline` (`--plugin-dir`, `--plugin-url`), `@skills-dir`, `@synced` (claude.ai account) and `@builtin`. A plugin's origin decides how it is switched off (`pages/plugins__loading.md` §Find where a plugin came from).
- **Enablement:**
  - `enabledPlugins` merges per id in this order: `--add-dir` < user < project < local < **flag (`--settings`)** < managed (`pages/plugins__loading.md:159-166`).
  - Install scopes are user, project and local (`pages/plugins__install.md` §Choose an install scope).
  - A project-enabled or project `@skills-dir` plugin loads only after the CLI's own folder trust: "Trusting a parent folder or running with `-p` isn't enough" (`pages/plugins__loading.md:76`). The default profile can carry such trust from the user's terminal use.
- **A `true` fetches.** A `true` in user settings, `--settings` or managed settings makes the CLI fetch a plugin that has an external source (`pages/plugins__loading.md:218`). So `--settings` may only switch on plugins that are already installed.
- **CLI commands** (help:plugin *; `pages/plugins__cli-reference.md`):
  - `install`, `i`: `--scope`, `--config k=v`, `--json`, `--accept-command <sha256>`, `-y`, `--marketplace <src>`;
  - `uninstall`: `--keep-data`, `--prune`, `--json`;
  - `enable`, `disable`: `--scope`, `--json`; `<name>@synced` for synced plugins;
  - `update`, `prune`, `restore-set-aside`;
  - `list`: `--json`, `--available`, `--data-size`;
  - `details`: text only, the component inventory and the token cost;
  - `configure`: `--json` gives the schema, choices, configured and unconfigured options; `--values-stdin` saves values;
  - `marketplace add` (`--scope`, `--sparse`, `--claudeai`, `--json`), `marketplace list` (`--json`), `marketplace remove` (`--scope`, `--json`), `marketplace update` (`--json` with a name);
  - `validate --json --strict`;
  - `init` (writes into `<config>\skills`; Monolith never runs it), `eval`, `tag`, `test`.
- **The `--json` contract** (`pages/plugins__cli-reference.md:111-155`):
  - one object on the **last** stdout line: `command`, `outcome`, `message`, `pluginId`, `scope`, `failureCode`;
  - `shownCommand{…, sha256, acceptCommandMatched}`, `unsetOptionCount`, `commandPrinted`, `commandFailed` (2.1.330), `keptData`, `savedKept`.
  - Without a TTY a command-source or `headersHelper` install is refused unless `-y` or `--accept-command <sha256>` accepts exactly the command that was displayed (`:96`).
  - `list --json --available` returns `{installed[], available[{pluginId, name, marketplaceName, source, description, version, installCount}]}`.
- **In `-p`:**
  - `/plugin` is unavailable;
  - a typed `/reload-plugins` works but connects and disconnects no plugin MCP servers (`pages/plugins__cli-reference.md:933-939`);
  - the control request `reload_plugins {hold_on_cache_impact?, add_plugins?, refuse_if_busy?}` returns `{commands, agents, plugins[{name, path, source, version}], mcpServers, error_count, held?, cache_impact?}` (`pages/agent-sdk__typescript.md:1148-1190`, `sdk.d.ts`). The fix "a removed plugin's MCP server staying connected in headless sessions after `reload_plugins`" (cl-2.1.300-330:185) shows that path manages plugin servers.
- **Marketplaces** (`pages/plugins__anthropic-marketplaces.md`, `pages/plugins__security.md` §Identify Anthropic's marketplaces by name):
  - official `claude-plugins-official` (repository `anthropics/claude-plugins-official`): auto-added only "the first time you start an interactive terminal session" (`:36`). Otherwise add it with `claude plugin marketplace add anthropics/claude-plugins-official` (`pages/plugins__install.md:174`).
  - community `claude-community` (`anthropics/claude-plugins-community`), pinned to commit SHAs.
  - topic marketplaces such as `anthropics/skills`, whose marketplace `anthropic-agent-skills` offers `document-skills` and `example-skills`, many of them Apache-2.0 and marked "for demonstration and educational purposes only" (§9).
  - Official and community names are accepted only from `github.com/anthropics/`; everything else is third-party.
  - claude.ai-hosted marketplaces: `marketplace add --claudeai <name>`, listed in the text-only `From claude.ai:` section of `marketplace list`.
  - Auto-update defaults to on for official marketplaces and off for third-party ones (`pages/settings-reference.md` §extraKnownMarketplaces).
- **`userConfig`** (`pages/plugins__manifest-reference.md:420-505`):
  - sensitive values go to the secure store (the profile's `.credentials.json` on Windows) and non-sensitive ones to `pluginConfigs` in user settings;
  - the config references them as `${user_config.KEY}`.
- **On disk:** `<config>\plugins\{cache,data,marketplaces,mcpb,synced,.trash}\`, `installed_plugins.json` and `known_marketplaces.json`. These are internal formats: use the CLI's JSON instead (`pages/plugins__loading.md` §Find plugins on disk).

### 1.4 Agents, commands, output styles, hooks

- **Agents** (`pages/sub-agents.md` §Choose the subagent scope, §Frontmatter reference):
  - Precedence: managed > `--agents` > project `.claude\agents\` (walking up to the repository root) > user `<config>\agents\` > plugin `agents\` (scoped `plugin:sub:name`).
  - Agent files are scanned recursively and hot-reloaded. Plugin agents ignore `hooks`, `mcpServers` and `permissionMode`.
  - `permissionMode: bypassPermissions` applies only when the main conversation is in bypass (2.1.267+).
  - To switch one off: `Agent(name)` deny rules (`:761-779`). The main-thread agent comes from `--agent` or the `agent` setting, live through `apply_flag_settings {agent}`.
  - Listing: `init.agents[]`, `initialize.agents[{name, description, model}]`, `get_context_usage.agents[{agentType, source, pluginId, path, tokens}]`.
- **Commands:**
  - Built-ins that work in `-p` are listed in `slash_commands`; `terminal_slash_commands` marks the terminal-bound ones. `/agents` only prints a reminder; `/mcp` prints a text summary in `-p`; `/plugin` is TUI-only (`pages/commands.md`).
  - `SlashCommand.builtin` marks Claude Code's own commands. A plugin prefix (`x:`), `anthropic-skills:` and the `mcp__...__` form mark the other sources.
- **Output styles** (`pages/output-styles.md`):
  - Default, Proactive, Concise, Explanatory and Learning;
  - custom styles in `<config>\output-styles\`, in project `.claude\output-styles\` (walking up, `:130`), managed, or from plugins (`force-for-plugin`);
  - set by `outputStyle` (case-sensitive) in any settings file;
  - `/output-style <style>` works in `-p` (2.1.269+) but **writes `.claude\settings.local.json`**; a mid-session switch applies from the next message;
  - `initialize` gives `output_style` and `available_output_styles`; `reload_output_styles` rereads the files.
- **Hooks of extensions:**
  - Plugin `hooks\hooks.json`, skill and agent frontmatter, and settings files.
  - `--include-hook-events` adds `system/hook_started|hook_progress|hook_response {hook_id, hook_name, hook_event, exit_code, outcome, stdout, stderr}` to the stream (`pages/agent-sdk__typescript.md:5657-5718`). Monolith ignores `system/hook_*` today (chat-structured.md:68).
  - `get_hooks_listing` exists in `sdk.d.ts` but is undocumented.
- **Saved workflows:** `.claude\workflows\` (closest one walking up), `<config>\workflows\` and plugin `workflows\` (`pages/workflows.md:190-212`). The orchestration report covers them.

### 1.5 What a stream-json host can ask (extension subset)

Wire names come from the Python SDK's `query.py` (sends `mcp_status`, `get_context_usage`, `mcp_reconnect {serverName}`, `mcp_toggle {serverName, enabled}`) and from `sdk.d.ts`.

| Request (host → CLI) | Fields | Gives | Kind |
|---|---|---|---|
| `initialize` | (bare today) | `commands[]`, `agents[]`, `output_style`, `available_output_styles`, `models[]`, `account` (read for `apiKeySource` only) | read |
| `mcp_status` | `liveReply?` [semantics unverified] | `mcpServers[McpServerStatus]` | read |
| `get_context_usage` | `detail: "summary"` (no token-count API calls) or `"full"` | categories, `memoryFiles`, `mcpTools[{name, serverName, tokens, isLoaded}]`, `mcpInstructions`, `agents`, `skills`, `slashCommands` | read |
| `get_settings`, `get_hooks_listing`, `list_permission_rules` | none | effective settings, hooks, rules (shapes undocumented) | read |
| `mcp_toggle` | `serverName`, `enabled` | on and off live (whether it persists to `.claude.json` is unverified) | change |
| `mcp_reconnect` | `serverName` | retry, for example after `claude mcp login` | change |
| `reload_plugins` | `hold_on_cache_impact`, `add_plugins`, `refuse_if_busy` | the new set, or `held` + `cache_impact` | change |
| `reload_skills`, `reload_output_styles` | none | the new lists | change |
| `apply_flag_settings` | `settings` | live flag layer, shallow merge per top-level key; live keys are `skillOverrides`, `agent`, `permissions`, `hooks`, `ultracode`, `fastMode`, `model`, `effortLevel` | change |
| `update_settings` | `source`, `settings` | the CLI writes `outputStyle` (local file) or `effortLevel` (user) | change (writes files) |
| `mcp_read_resource` | `serverName`, `uri` (`ui://`) | an MCP App widget | read |

CLI → host messages: `system/init` (`tools`, `mcp_servers[{name, status, source?}]`, `plugins[{name, path}]`, `plugin_errors[{plugin, type, message, path?}]`, `skills`, `agents`, `slash_commands`, `terminal_slash_commands`, `output_style`, `capabilities`; `pages/agent-sdk__typescript.md:2127-2160`), `system/commands_changed`, `system/informational` (`tag: settings_not_in_effect` when settings were skipped, `:2250`), `system/plugin_install` (only with `CLAUDE_CODE_SYNC_PLUGIN_INSTALL`).

Real-chat fact (cli-features.md §8): `system/init` arrives per user message, so the second `init` already showed the three servers `connected` and 70 tools.

## 2. Monolith today

| Area | What it does | Where |
|---|---|---|
| Trust gate | Reads `.claude\settings*.json` (hooks, env, helpers, `enabledPlugins`, `extraKnownMarketplaces`, MCP switches), `.mcp.json`, the presence of instruction files, and the **entry names** of `<cwd>\.claude\{skills,agents,commands}` only; the cwd only, no parent folders; no `output-styles`, `rules`, `workflows`; skill and command contents not fingerprinted | `trust.rs:10-27`, `:217-229`, `:278-285`; UI says "runs nothing on its own: no hooks, MCP servers or plugins" (`en.ts:578`) |
| `init` mapping | Keeps `tools`, `slashCommands`, `mcpServers{name,status}`, plugin **names**, `outputStyle`, `capabilities`. Drops `skills`, `agents`, `plugin_errors`, `mcp_servers[].source`, `plugins[].path`, `terminal_slash_commands` | `stream.rs:411-458` |
| `initialize` | Sent bare; reads `account.apiKeySource` and `commands` only; `stream::commands` drops `aliases` and `builtin` | `structured.rs:765-797`, `:1375-1381`; `stream.rs:903-925` |
| Control requests | Only `initialize`, `set_model`, `set_permission_mode`, `interrupt` | `structured.rs:1378`, `:1762`, `:1791`, `:1954` |
| MCP server of a tool call | Derived from the tool name (`mcp__<server>__`): wrong for plugin servers (`mcp__plugin_<p>_<s>__…` vs `plugin:<p>:<s>`) and for names containing `__` | `stream.rs:120-126` |
| Generated `--settings` | Top-level allowlist: `env`, `statusLine`, `cleanupPeriodDays`, `disableAllHooks`, `preferredNotifChannel`, `enabledPlugins` (the bridge only), `permissions.deny` limited to `Read(//…)` and `Edit(//…)` | `plugin.rs:113-121`, `:144`, `:553-572`, `:597-604` |
| UI | `InitInfo` keeps `mcpServers` and `tools`, but nothing renders them; the side panel has Changes, Todos and Usage; the `/` menu uses `commandsChanged` | `sessions.svelte.ts:53-63`, `:622-636`; `events.ts:91-102`; `ChatPanel.svelte:2-4`; `ChatComposer.svelte:33` |
| Profile inventory, library, MCP sign-in, per-chat toggles | None | n/a |
| Real chat (dev DB) | 2 inits in one process; first: 3 servers `pending`, 32 tools; second: `connected`, 70 tools (35 MCP); 15 plugins; 96 commands; one `unknownMessage` for `command_lifecycle` | dev DB counts only |

## 3. Data model and sources

Rules for every model below:
- names and descriptions are cleaned like other CLI text (B2 SDK-73);
- env values, header values, URL paths and queries, and stdio argument lists are **never stored** in the event log, the store or logs. Keep env and header *names*, the URL origin and the program basename plus an argument count. Full arguments are shown only transiently from a fresh reply, in the details view.

### 3.1 (a) "Loaded in this chat"

New and extended core events (camelCase, stored unless marked):

| Event | Payload | From | When |
|---|---|---|---|
| `vendorSessionStarted` (extended) | add `skills[]`, `agents[]`, `pluginErrors[{plugin, type, message, path?}]`, `mcpServers[{name, status, source?}]`, `plugins[{name, own}]` (`own` = the Monolith bridge, `plugin::PLUGIN_ID`), `terminalSlashCommands[]` | `system/init` | each `init` |
| `commandsChanged` (extended) | add `aliases[]`, `builtin`, a derived `origin: builtin \| skill \| command \| plugin \| mcpPrompt \| synced` | `initialize`, `system/commands_changed`, `reload_*` | as they arrive |
| `sessionCatalog` (new) | `agents[{name, description, model}]`, `outputStyle`, `availableOutputStyles[]` (the model list belongs to the model picker task) | `initialize` response | once per process |
| `mcpStatusChanged` (new) | `servers[McpServerView]`, the full set | `mcp_status` reply | after `initialize`; every 2, 5 and 15 s while a server is `pending` (bounded); when the panel opens; after a toggle, reconnect or sign-in |
| `contextUsageReported` (new; latest kept) | `totalTokens`, `maxTokens`, `categories[{id, tokens, kind}]`, `memoryFiles[{path, type, tokens}]`, `mcpTools[{name, serverName, tokens, isLoaded}]`, `mcpInstructions[]`, `agents[{agentType, source, pluginId, tokens}]`, `skills{total, included, items[{name, source, pluginId, tokens}]}` | `get_context_usage {detail:"summary"}` | panel open; after `turnCompleted` while the panel is open |
| `pluginsReloaded` (new) | `plugins[{name, source, version, own}]`, `errorCount`, `held`, `cacheImpact{mcpServersAdded, mcpServersRemoved, lspToolChange}` | `reload_plugins` reply | after the user's reload or toggle |
| `extensionOverridesChanged` (new) | `{plugins: {id: bool}, skills: {name: state}, mcpServers: {name: bool}, agents: {name: bool}, outputStyle?}` | user action | per change |

`McpServerView` = `{ name, status, source, scope?, transport: stdio|http|sse|ws|claudeai-proxy|sdk, endpoint: {program, argCount} | {origin}, envNames[], headerNames[], hasHeadersHelper, serverInfo?{name, version}, error? (cleaned, 500 chars), tools[{name, readOnly?, destructive?, openWorld?, hasUi}], own }`.

"Used in this chat" comes from the timeline:
- `Skill` tool calls (`input.skill`);
- `Agent`/`Task` calls (`subagent_type`);
- `mcp__*` calls, mapped to a server through the `tools[]` lists of the latest `mcpStatusChanged`, not by parsing the name.

Read-only requests (`mcp_status`, `get_context_usage` summary) may run without a click, like today's automatic `initialize`. Every request that changes state is sent only from a click (constraints 4 and 11).

### 3.2 (b) "All extensions" per profile and project

`ExtensionInventory { profileId, projectId?, collectedAt, cliVersion, parts{plugins, marketplaces, files, probe, mcpList: ok|stale|failed|notRun}, mcpServers[], plugins[], marketplaces[], skills[], agents[], commands[], outputStyles[], workflows[], hooks[], instructions[], switches{}, policy{} }`

| Part | Source (with that profile's environment) | Notes |
|---|---|---|
| Plugins | `claude plugin list --json`, with the cwd at the project for `project`/`local` scope (`projectPath`, `projectEnabled`) | `id`, `scope`, `enabled`, `version`, `installPath`, `errors`, `notes`, `hasUserConfig`, `mcpServers` (strip values). Component counts from the plugin's own files (`skills\`, `agents\`, `hooks\hooks.json`, `.mcp.json`, `bin\`) or from `plugin details` text; show the hook commands and server command lines, which the docs tell users to read (`pages/plugins__security.md` §Review a plugin) |
| Marketplaces | `claude plugin marketplace list --json`; the text-only `From claude.ai:` section on request (hostile text) | tier from the name and source (official, community, third-party), `autoUpdate` |
| Personal skills, agents, commands, styles, workflows | read `<config>\{skills,agents,commands,output-styles,workflows}\` (not credential files, §3.2 list), including `skills\synced\` | frontmatter parsed with size caps; flags `allowedTools`, `hooks`, `injectedCommands`, `contextFork`, `mcpServers`, `permissionMode` |
| Project skills, agents, commands, styles, workflows | the same folders in the cwd **and every parent up to the repository root** | the same parser as the trust gate (§4.6 rule 9) |
| Switches | the profile's `settings.json` and the project's `.claude\settings*.json`: `enabledPlugins`, `skillOverrides`, `disabledMcpjsonServers`, `deniedMcpServers`, `outputStyle`, `syncClaudeAiSkills`, `syncClaudeAiPlugins`, `disableBundledSkills`, `disableClaudeAiConnectors` | never `.claude.json` |
| MCP servers | (1) the open chat's latest `mcpStatusChanged`; (2) **probe**, on a click: start the structured command line with no user message, send `initialize`, `mcp_status` (until nothing is `pending`, at most 20 s) and `get_context_usage {detail:"summary"}`, then close stdin; (3) fallback `claude mcp list` text on a click, cleaned, shown verbatim, never logged | The probe runs project hooks and connects project servers, so it is gated by the folder trust like a chat; profile-only: an empty Monolith-owned cwd |
| Policy | brief §A.10 sources, read-only: `strictKnownMarketplaces`, `blockedMarketplaces`, `allowManagedMcpServersOnly`, `managed-mcp.json`, `strictPluginOnlyCustomization`, `disableSideloadFlags` | shown as "set by your organization" |

Refresh:
- file parts and `plugin list --json` on open and after every mutation Monolith runs;
- the probe and `mcp list` only on a click;
- one CLI subcommand per profile at a time, under the existing per-profile lock, never killed early: short commands that ended mid token-refresh signed users out (cl-2.1.300-330:1136, :2554).

### 3.3 (c) Library

| Source | Access | Installs through | Rules |
|---|---|---|---|
| Plugin marketplaces added to the profile (official, community, `anthropic-agent-skills`, third-party, claude.ai-hosted) | `claude plugin list --json --available` (cached clones; refreshed by `marketplace update <name> --json` on a click) | `claude plugin install <id> --scope <s> --json` | §4.4; tier badge from the name and source |
| "Add marketplace" | user-entered `owner/repo`, git URL, URL or path | `claude plugin marketplace add <src> --scope user --json` | the CLI's trust warning shown first; offer the official marketplace once per profile (missing in Monolith profiles, §1.3) |
| MCP registries (v0.1 OpenAPI) | `GET <base>/v0.1/servers?search=&limit=&cursor=`, `.../versions/latest`, on user action only, cached 1 h, size and time caps | `claude mcp add-json <name> - --scope <s>` (§4.2) | entries are untrusted text; no remote icons |
| – official MCP Registry | `https://registry.modelcontextprotocol.io` | | "preview", data resets possible, no uptime or durability guarantee, "not intended to be directly consumed by host applications"; v0.1 frozen since 2025-10-24. Opt-in, off by default |
| – GitHub MCP Registry | `https://api.mcp.github.com/v0.1/servers` (v0.1-shaped, checked 2026-11-22) | | curated subregistry, GitHub's terms [verify]; opt-in |
| – user or organization registry URL | any v0.1 implementation | | no API keys stored in v1 (PulseMCP and others need keys) |
| Account connectors and the Anthropic directory | none in-app | the user's own browser: `claude.ai/directory`, `claude.ai/customize/connectors` | link-out after showing the URL (constraint 12; §3.2 of the brief). Connectors then appear per account automatically |
| Account skills and synced plugins | none in-app | claude.ai settings | show as "from your account"; only `@synced` disable (`claude plugin disable <name>@synced`) |
| Curated lists (`modelcontextprotocol/servers`, `punkpeye/awesome-mcp-servers` MIT, `hesreallyhim/awesome-claude-code`) | link-out only | the user adds a server or marketplace from them by hand | not parsed into installable entries |
| Loose skill folders from GitHub | none | **not a CLI install.** Option A (proposed): a Monolith-owned local marketplace `<MONOLITH_HOME>\library\` with `strict: false` skill-bundle entries, added with `marketplace add <path>` and installed with `plugin install` (relative-path plugins load in place). Option B: copy into the profile's `skills\` (Monolith profiles only) | lead decision; `claude plugin validate <dir> --json` first |

`LibraryEntry (mcp)` = `{ sourceId, name (reverse DNS), title, description, version, status (active|deprecated|deleted), publishedAt, isLatest, repositoryUrl, websiteUrl, packages[{registryType, identifier, version, runtimeHint, transport, runtimeArguments, packageArguments, env[{name, required, secret, default, choices, description}]}], remotes[{type, url, headers[{name, required, secret}], variables}], installable, reason? }`.

Mapping to a Claude Code config:
- npm or stdio: `{"command":"npx","args":["-y","<id>@<version>",…]}`, pinned, never `@latest`;
- PyPI: `uvx <id>==<version>`;
- OCI: `docker run -i --rm … <image>:<tag>`;
- `streamable-http`: `{"type":"http","url"}`; `sse`: `{"type":"sse"}`;
- `mcpb` and `cargo`: not installable directly (`.mcpb` loads only inside plugins, `pages/plugins__manifest-reference.md:300-316`).

Server name: a short `[A-Za-z0-9_-]` name from the last segment of the registry name. Refuse the reserved names. Warn on a name clash across scopes (the CLI warns too).

## 4. Flows and safety rules

### 4.1 Per-chat choices (the chat's options; no user or project file changes)

| Choice | Next process start (`--settings`, flag layer) | Running process | Caveat |
|---|---|---|---|
| Plugin off or on | `enabledPlugins {"<id>": false/true, "monolith-bridge@inline": true}`; `true` only for plugins `plugin list --json` reports installed | `apply_flag_settings {enabledPlugins: <full map>}` then `reload_plugins {hold_on_cache_impact: true}`; on `held`, ask "Apply now (the next message re-reads the conversation without cache)" or "At the next start" | managed `true`/`false` wins; plugin skills follow their plugin |
| Skill state | `skillOverrides {name: state}` | `apply_flag_settings {skillOverrides: <full map>}` (documented live, next turn) | not for plugin skills |
| MCP server off | `deniedMcpServers [{serverName}]`; project servers also `disabledMcpjsonServers` | `mcp_toggle {serverName, enabled: false}` | `mcp_toggle` may persist into `.claude.json` per project (unverified); a `--settings` denylist entry may be labelled "Blocked by enterprise managed policy" (unverified) |
| Agent off | `permissions.deny += "Agent(<name>)"` | none: never send `permissions` live, it would replace the generated deny rules (cli-features.md §3.2) | next start only; "Apply now" restarts the process on a click (transparent resume) |
| Output style | `outputStyle` | none (not a live flag key; `/output-style` and `update_settings` write the project's local file) | next start |
| All account connectors off | `disableClaudeAiConnectors: true` | per connector: `mcp_toggle` | any-source-true |

Required code changes:
- extend the `ALLOWED_SETTINGS_KEYS` allowlist (`plugin.rs:113-121`) and the deny-rule shapes (`plugin.rs:597-604`), with value validation and schema tests;
- watch for `informational` `settings_not_in_effect`. In `-p` an invalid `--settings` file is ignored silently (cli-help.md CLI-H3), which would also drop the retention pin and the deny rules. If the warning names Monolith's file, stop the chat with a warning.

### 4.2 Install an MCP server (library or manual)

1. **Plan:** the profile, the scope and the files the CLI will write.
   - Default scope `local` ("this account, this project") or `user` ("this account, all projects"), both in the profile's `.claude.json`.
   - `project` only on an explicit "Share with everyone in this repo" (writes the committed `.mcp.json`; the folder fingerprint changes, so the trust dialog comes back).
2. **Show exactly what will run:** the program and the pinned package, or the URL; the env and header names, secrets marked; "this downloads and runs code from <registry> on every start"; the registry's status and repository link.
3. **Inputs.** Secrets in masked fields. **Project scope takes no literal secrets**: only `${VAR}` references, plus OAuth.
4. **Run.** `claude mcp add-json <name> - --scope <s>` with the JSON on **stdin**. For a pre-registered OAuth client: `--client-secret` with `MCP_CLIENT_SECRET` in that one child's environment (the CLI then stores it; `pages/mcp.md` §Use pre-configured OAuth credentials). For a project or local scope the cwd is the project.
   - Success is the `Added …` line and exit 0; "was not saved" or "may not have been saved" are failures (`pages/mcp.md` §Server status).
5. **Then:**
   - a remote server answering 401: offer **Sign in** (§4.3);
   - open chats of that profile and project: offer **Reconnect**, which sends `reload_plugins` for plugin servers or a new chat start. A newly added settings-file server usually needs a process restart [verify whether `mcp_reconnect` picks up a new server].
6. **Remove:** offer `claude mcp logout <name>` first (revokes where the server supports it), then `claude mcp remove <name> --scope <s>`.

### 4.3 Sign in to a remote MCP server (no tokens in Monolith)

- **On a click,** run `claude mcp login <name>` with the profile's environment and the project cwd, like `profile_login_start` in browser mode:
  - on pipes, no console;
  - output drained and dropped, never parsed or stored;
  - the CLI opens the system browser and waits on its own localhost callback.
- **Fallback.** If it needs the paste step (the redirect failed), offer the embedded console terminal for that command. Never pass `--no-browser` on the user's behalf, and never open the authorization URL in a Monolith webview.
- **Result.** Success is exit 0 and then `mcp_status` showing `connected` after `mcp_reconnect` (sent as part of the same click).
- **Tokens stay with the CLI** in the profile's credential store. Monolith never reads them (constraint 2).
- **Logout:** `claude mcp logout <name>`.
- **Account connectors** cannot be authorized locally: link to `claude.ai/customize/connectors`. A `session token rejected` state needs a profile re-login (`pages/mcp.md` §Use MCP servers from claude.ai).

### 4.4 Plugins and marketplaces

- **Install:**
  1. `claude plugin install <id> --scope user|local --json`. `project` scope only on an explicit share; it writes `.claude\settings.json`.
  2. If the result carries `shownCommand`, show the command verbatim (cleaned) with its plugin and marketplace, plus the CLI's own trust warning. After the user's click, run again with `--accept-command <sha256>`.
  3. Never pass `-y`. Never accept on the user's behalf.
- **Configure:**
  1. If `unsetOptionCount > 0` or `hasUserConfig`: `claude plugin configure <id> --json` gives the schema; render the form (sensitive fields masked).
  2. Save with `--values-stdin`. The CLI stores sensitive values in its credential store; Monolith keeps nothing.
- **Enable or disable** at a scope: `claude plugin enable|disable <id> --scope <s> --json`. Treat `already_in_goal_state` as success.
- **Uninstall:** `claude plugin uninstall <id> --scope <s> --json`; `--keep-data` as an option. Say that it deletes the plugin's options, secrets and data (`pages/plugins__cli-reference.md` §What an uninstall deletes and keeps).
- **Marketplaces:**
  - `claude plugin marketplace add <src> --json`;
  - `remove`: warn that it uninstalls every plugin from that marketplace and deletes their secrets and data;
  - `update <name> --json` on a click;
  - show auto-update on or off per marketplace, because auto-update changes plugin files after the user reviewed them.
- **After any change,** offer "Reload in open chats of this account" (`reload_plugins` with `hold_on_cache_impact`).

### 4.5 Default profile

The default profile is the user's own `~/.claude`, also used by their terminal and IDE.
- Reading and per-chat `--settings` overrides are fine.
- Every mutation (install, enable, add marketplace, MCP add or remove, sign-in) asks with "This changes your own Claude Code setup outside Monolith" (brief §5.1: Monolith never edits those files itself; here the CLI does, on a click).
- Lead decision: allow this, or offer "Copy the command" instead.

### 4.6 Safety rules (proposed, binding once accepted)

1. **No extension network traffic without a user action.** Registry fetches go only to enabled registry URLs and are cached. Never call Anthropic or OpenAI endpoints: not `api.anthropic.com/mcp-registry`, not claude.ai or claude.com catalogs (constraint 12). Marketplace clones and plugin downloads are the CLI's own traffic after a click.
2. **Show what runs before every install:** command or URL, packages, env and header names, scope, the files written, and the CLI's warning text verbatim.
3. **Human acceptance only.** A marketplace-declared command is accepted only with `--accept-command <sha256>` after a click. No `-y`, no batch "accept all".
4. **No secrets on command lines, in logs, in the store or in the event log.** Secrets go to the CLI by stdin (`add-json -`, `configure --values-stdin`) or by a one-off child env var (`MCP_CLIENT_SECRET`). Masked inputs are cleared after submit. Tell the user where the CLI keeps them: env and header literals in the profile's `.claude.json`, OAuth tokens, client secrets and sensitive options in `.credentials.json`, both plaintext on Windows behind the profile DACL.
5. **Project scope only by explicit choice,** never with literal secrets. It changes the folder fingerprint, so trust is asked again.
6. **Never read `.claude.json` or `.credentials.json`** (constraint 2). MCP user and local scope come only from CLI output or `mcp_status`, with values stripped (§3).
7. **Per-chat overrides are restrictions or selections of installed items.** No allow rules. No `true` for a plugin that is not installed (it would make the CLI fetch it). The bridge entry is always kept.
8. **Managed policy wins** (constraint 8). Blocked items show "blocked by your organization". No `--mcp-config`, `--plugin-dir` or `--strict-mcp-config` tricks to get around a block.
9. **The trust gate covers extension contents.** Fingerprint and list every `.claude\{skills,agents,commands,output-styles,workflows}` and `.mcp.json` from the cwd up to the repository root. Fingerprint each file's contents, hashed, plus the flags parsed from skill and command frontmatter (`allowed-tools`, `hooks`, `shell`, injected `!` commands), agent frontmatter (`mcpServers`, `hooks`, `permissionMode`) and `.mcp.json` `headersHelper`.
10. **CLI output is hostile text** (amendments CLM-90, CLO-61/68). JSON is parsed tolerantly and only from the last line for `--json` results. Text is cleaned and capped, and never logged raw.
11. **Same-user rule** (constraint 11): nothing arriving on a bridge or MCP endpoint triggers an install or toggle. The agent can still change extensions through Bash with the profile's environment, so the inventory flags items that changed since the last snapshot ("changed during chat …").
12. **Branding** (constraint 6): marketplace and connector names are data. Chrome uses neutral words ("Account connectors", "Official (vendor)", "Community", "Third-party") and no vendor logos.

## 5. UI proposal

**A. Chat side panel, new tab "Loaded"** (next to Changes, Todos and Usage):
- **Header:**
  - "From <account badge> and <project>";
  - a context bar: "Extensions use 12.3k of 200k" (`contextUsageReported`);
  - Reload (plugins and skills; held-reload dialog).
- **MCP servers** (one row each):
  - status dot (connected, pending (spinner), needs sign-in, failed, off);
  - source chip (Account, This project, This project (shared), Plugin <name>, Account connector, Organization, Monolith);
  - "8 tools · 2 loaded"; "used 3×".
  - Row actions: Sign in, Reconnect, Off for this chat.
  - Details: tools with read-only, destructive and open-world marks; version; origin or program; env names; the error text.
- **Plugins:**
  - `name@marketplace` and version, component counts, `plugin_errors` in red;
  - a switch "on in this chat";
  - "Monolith bridge (observe-only)" pinned last, with no switch.
- **Skills:** grouped by source (This project, Account, Plugin, Synced, Built-in), with tokens, mode (Claude and you, You only, Claude only), "used N×", a state menu (On, Name only, Hidden, Off), and "N not listed to Claude (budget)" from `includedSkills < totalSkills`.
- **Agents:** source, model, tokens, used, a switch (next start).
- **Instructions:** memory files with tokens.
- **Output style:** current and a picker (next start).
- **Hooks:** read-only list from plugin files and settings, later live runs (`--include-hook-events`).

**B. Composer chip "Extensions"** next to model, mode and effort:
- shows "3 MCP · 15 plugins" (a warning dot when one failed or needs sign-in) and opens a compact switch list for this chat;
- the account picker of the per-chat profile work previews each account's counts, since another account means another extension set (profiles.md F10).

**C. Settings → Accounts → <account> → Extensions** (with a project filter):
- tabs: MCP servers, Plugins, Marketplaces, Skills, Agents, Commands, Output styles, Hooks;
- each row: scope, "enabled by" (user, project, local, chat, organization; the `enabledPlugins` precedence) and status with "as of HH:MM" and **Check now** (the probe);
- actions per §4.

**D. Library** (a view, also reachable from C):
- search across enabled sources;
- cards: name, namespace (reverse DNS), version, local process or remote, what it needs (env, sign-in), tier, install count where given, status (deprecated or deleted hidden by default);
- the install dialog follows §4.2 and §4.4 with the exact plan and the CLI's warning; the result screen offers Sign in, Configure, Reload in open chats.

**E. Timeline:**
- an MCP tool row carries a server chip with its source;
- a `Skill` call reads "Used skill <name> (<plugin>)";
- a subagent block names the agent's source.

## 6. Gaps

| # | Feature | Status | Priority | Note |
|---|---|---|---|---|
| 1 | Trust gate covers skill, command and agent contents and parent folders | broken | P0 | §4.6 rule 9; `trust.rs:278-285`; the dialog text "runs nothing on its own" is wrong when skills have `allowed-tools` or injected commands |
| 2 | Live MCP status (`mcp_status`) | missing | P0 | `init` shows `pending` and Monolith never asks again; with `init` per message the next message fixes it, but tools and "needs sign-in" stay invisible meanwhile |
| 3 | MCP sign-in (`claude mcp login`) and logout | missing | P0 | `needs-auth` cannot be fixed from Monolith; `-p` has no OAuth (`pages/mcp.md:998`) |
| 4 | `plugin_errors` and the other dropped `init` fields | missing | P0 | silent plugin failures, the bridge's own included (amendments CLM-71/72) |
| 5 | "Loaded" panel and timeline badges | missing | P1 | §3.1, §5A |
| 6 | Profile and project inventory | missing | P1 | §3.2, probe [verify] |
| 7 | Per-chat switches | missing | P1 | §4.1; settings allowlist (`plugin.rs:113-121`) |
| 8 | Plugin install, configure, enable and remove; marketplaces; official marketplace offer | missing | P1 | §4.4 |
| 9 | MCP library (registries) and manual add | missing | P1 | §3.3, §4.2 |
| 10 | Tool → server mapping by name | broken | P1 | wrong for plugin servers (`stream.rs:120-126`); use `mcp_status.tools[]` |
| 11 | `/` menu source labels; `aliases`, `builtin`, `terminal_slash_commands` | partial | P1 | `stream.rs:903-925` |
| 12 | Context cost per extension | missing | P1 | `get_context_usage {detail:"summary"}`, shared with the context meter fix (cli-features.md finding 8) |
| 13 | `settings_not_in_effect` watch for Monolith's own `--settings` | missing | P1 | needed before the settings allowlist grows |
| 14 | Output style per chat | missing | P2 | §4.1 |
| 15 | Hook visibility (`--include-hook-events`, `get_hooks_listing`) | missing | P2 | keep metadata only (stdout and stderr may hold secrets) |
| 16 | MCP Apps widgets (`ui://`) in a sandboxed view | missing | P2 | untrusted HTML: browser-pane rules (brief §9.6) |
| 17 | `command_lifecycle` message | missing | P2 | undocumented, seen in the real chat; capture first (cli-features.md §7) |
| 18 | Loose-skill library (local marketplace) | missing | P2 | §3.3, a lead decision |
| 19 | Detection of extensions the agent changed | missing | P2 | §4.6 rule 11 |

## 7. Risks

- **Undocumented control requests.** `reload_plugins`, `get_context_usage.detail`, `apply_flag_settings` for raw clients, `get_hooks_listing` and `mcp_status.liveReply` come from SDK typings; only `mcp_status`, `get_context_usage`, `mcp_toggle` and `mcp_reconnect` are in the open Python SDK source. Feature-detect, tolerate `controlRequestRefused`, and re-check on each CLI update.
- **`claude mcp list` and `get`** have no JSON and run code (stdio servers start). Text formats change (statuses and symbols changed across 2.1.2xx).
- **The probe is the CLI started for real.** It runs SessionStart hooks, connects project servers, may sync skills and plugins and auto-update marketplaces (network), and may create session files [verify]. It needs the trust gate and a click.
- **A wrong `--settings` file disables silently.** An invalid file is ignored in `-p`: the retention pin, the deny rules and the provider guard go with it. `apply_flag_settings` replaces whole top-level keys, so the full map must always be sent.
- **Prompt cache.** Toggling servers or plugins mid-chat re-reads the whole conversation (account limits); `hold_on_cache_impact` exists to ask first.
- **Secrets stay weak at rest.** The CLI keeps MCP and plugin secrets in plaintext files on Windows. The agent runs as the same user and can read them with Bash; Monolith's `Read`/`Edit` deny rules bind only the file tools (amendments §9.4).
- **Untrusted catalogs.** The official registry is in preview, delegates security scanning and moderates permissively. `npx -y` and `uvx` fetch code on every start. Third-party plugins auto-update after review. Typosquatted names.
- **The default profile** is the user's real setup: mutations there affect their terminal and IDE.
- **Synced skills and plugins** change in the background per account; they can only be disabled (`@synced`), not removed, from Monolith.
- **Policy.** The product shows marketplace and connector names that contain vendor names. Keep them as data, not chrome (constraint 6). The legal review open in STATUS.md applies to the library as a distribution surface too.
- **Windows.** Plugin paths near 260 characters (fixed in 2.1.3xx); per-profile plugin caches multiply disk use (keep them separate anyway; `CLAUDE_CODE_PLUGIN_CACHE_DIR` sharing would couple profiles).

## 8. Verify with the real CLI (one signed-in dev profile; model turns only for items 1, 6 and 13)

1. `mcp_status` before and after the first message: shapes of `config`, `scope`, `source` and `tools`; what `liveReply` changes.
2. `get_context_usage {detail:"summary"}` before any turn: fields present, no network.
3. `mcp_toggle false` and then a restart: does `claude mcp list` show `⊘ Disabled for this project`? That is, does it write `.claude.json`?
4. `deniedMcpServers` from `--settings`: the status label (`failed` with "Blocked by …"?), and whether the server process starts.
5. `enabledPlugins {"x@m": false}` in `--settings`, plus `apply_flag_settings` and `reload_plugins`: the plugin goes away live; plugin MCP servers disconnect; the `held` and `cache_impact` shapes.
6. `apply_flag_settings {skillOverrides}`: applies on the next turn; `commands_changed` follows.
7. The probe: no transcript or session file written, which hooks fire, network seen, time until servers leave `pending`.
8. `claude mcp login <name>` without a console (browser mode): opens the browser, waits for the callback, exit codes; then `mcp_reconnect` turns `needs-auth` into `connected`.
9. `claude mcp add-json <name> -` with stdin JSON and `MCP_CLIENT_SECRET`: written as expected, nothing echoed.
10. `claude plugin install <cmd-source plugin> --json` without a TTY: the `shownCommand` shape, then `--accept-command`.
11. `claude plugin list --json --available` on a fresh Monolith profile (the official marketplace is absent), then after `marketplace add anthropics/claude-plugins-official --json`.
12. `informational` `settings_not_in_effect` for a deliberately invalid flag key.
13. `--include-hook-events` volume and fields in a session with the user's 15 plugins.
14. The shape of `command_lifecycle` (also cli-features.md §9 item 11).

## 9. Web sources (2026-11-22)

- MCP Registry: https://modelcontextprotocol.io/registry/about.md, https://modelcontextprotocol.io/registry/registry-aggregators.md, live `https://registry.modelcontextprotocol.io/v0.1/servers?limit=2&search=filesystem`; v0.1 API freeze of 2025-10-24 (https://pkg.go.dev/github.com/modelcontextprotocol/registry@v1.3.5, https://nordicapis.com/?p=22688).
- server.json reference: https://raw.githubusercontent.com/modelcontextprotocol/registry/main/docs/reference/server-json/generic-server-json.md.
- GitHub MCP Registry: https://github.blog/ai-and-ml/github-copilot/meet-the-github-mcp-registry-the-fastest-way-to-discover-mcp-servers/, live `https://api.mcp.github.com/v0.1/servers?limit=2`.
- Anthropic marketplaces: https://github.com/anthropics/claude-plugins-official (Apache-2.0; third-party submissions now via claude.ai/directory/manage), https://github.com/anthropics/skills.
- Agent Skills: https://agentskills.io.
- Python SDK wire names: https://raw.githubusercontent.com/anthropics/claude-agent-sdk-python/main/src/claude_agent_sdk/_internal/query.py.
- TS SDK typings: https://unpkg.com/@anthropic-ai/claude-agent-sdk/sdk.d.ts (latest at the time of reading).
- PulseMCP (keyed API, third-party listing only): https://apis.io/providers/pulsemcp/.
- Curated lists: https://github.com/punkpeye/awesome-mcp-servers (MIT, links to glama.ai), https://github.com/hesreallyhim/awesome-claude-code (licence not checked).

## Appendix A. CLI runs for `docs/research/spikes.md`

31 non-model invocations of the installed claude.exe 2.1.330:
- command: `scripts\clean-env.ps1 -ProfileId probe -WorkingDirectory %LOCALAPPDATA%\Monolith-dev\scratch\disc-extensions-help -- claude <subcommand> --help`;
- subcommands: `mcp` add, add-json, get, list, login, logout, remove, serve, reset-project-choices, add-from-claude-desktop; `plugin` install, list, uninstall, enable, disable, update, details, configure, marketplace (+ add, list, remove, update), prune, init, restore-set-aside, eval, tag, test; `import`; `auto-mode`.
- No session, sign-in or model turn. Output in [extensions-cli-help.md](extensions-cli-help.md), except `plugin eval` and `auto-mode`, which are left out as not relevant here.
