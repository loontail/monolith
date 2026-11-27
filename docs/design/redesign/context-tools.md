# Redesign: Context panel (Loaded, Usage, Log) and Settings: Tools, Permissions

**After the quality round** (2026-11-27): 7.2 says what CT-1 to CT-4 and the round built differently. The traits of 6.13 and every Codex line describe nothing that is built (plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)): the UI reads the Claude adapter's events and IPC.

Date: 2026-11-24. Area spec for the redesign (branch `rebrand`, base `b6edab5`). Screens: `ctx`, `ctxm`, `ctxe`, `ctxu`, `ctxl`, `stools`, `sperm`. The approved reference (outside the repo) wins over the current UI; where the reference is silent, section 2 decides and says "not drawn".

Path shorthand: `D/` = `apps/desktop/src/lib/`, `T/` = `apps/desktop/src-tauri/src/`, `A/` = `crates/monolith-adapter-claude/src/`, `C/` = `crates/monolith-core/src/`, `RT/` = `crates/runtime-tests/tests/`. Numbers after a file are LOC. Colours are token names of the reference (`ground`, `side`, `card`, `selected`, `line`, `lineStrong`, `text`, `textNav`, `textMuted`, `textFaint`, `hover`, `primary`, `onPrimary`, `attentionText`, `attentionFill`, `okText`, `okFill`, `errorText`). Text is Geist 13.5/20.25 unless a size is given; mono is Geist Mono 12.5.

The one-paragraph model: **Context shows what is loaded in this chat and what happened to it; it manages nothing except "Turn off here", Reconnect/Restart and Sign in. Settings, Tools installs and manages. Settings, Permissions lists and removes rules.** Both settings pages read files, so they work without a running chat, and both write through one safe settings writer.

Aligned with the siblings that exist: `design-system.md` (DS: primitives and their names), `shell.md` (SH: `PANELS`, `layout.context`, `ui.openContext`), `accounts-settings.md` (AS: the Settings window, `SettingsPage`, `AccountSelect`, `orgRules`), `chat.md` (CH), `agents-inbox.md` (AI: `lib/usage/tokens.ts`), `files-editor.md` (guarded files), `providers-codex.md` (PC: capabilities, `AccountTools`, `AccountRules`). Differences are in 7.1. In strings `{program}` is the CLI ("Claude Code") and `{agent}` the assistant (PC 5.6); the English samples below say "Claude Code" only for reading. "`title`" in this file means the tooltip of the primitive (`Tip`), never the HTML attribute.

---

## 1. Current state

### 1.1 Frontend (fate: K keep, R rewrite or restyle, D delete)

| File | LOC | Responsibility | Fate |
|---|---|---|---|
| `D/components/layout/ContextPanel.svelte` | 253 | right panel: chat section (8 tabs) over project section (3 views), fold, resize | D (SH-2; until CT-1 the panel shows the old Usage and Extensions tabs as adapters) |
| `D/components/layout/PanelTabs.svelte` | 81 | its tab strip with overflow menu | D (shell area) |
| `D/components/chat/panel/tabs.ts` (+ `tabs.test.ts`) | 51 | registry `PANEL_TAB_VIEWS`, `PANEL_TAB_SHOWN` | D (SH-2); this area's three entries go with it |
| `D/components/chat/panel/UsageTab.svelte` | 364 | context bar, breakdown lists, effort, plan windows, cost, "Check plan usage", Compact | D, replaced by `context/UsageTab` |
| `D/components/chat/panel/PanelEmpty.svelte` | 13 | empty text (8 users) | D when its last user goes |
| `D/components/chat/panel/FoldersTab.svelte` | 65 | extra folders | D (Settings, Projects area); one Session row stays here |
| `D/components/chat/SessionDetails.svelte` | 84 | Session popover of the chat header | D, replaced by the Session group |
| `D/components/chat/CompactDialog.svelte` | 62 | optional focus, sends `/compact …` | R (restyle), opened only by Usage |
| `D/components/extensions/ExtensionsTab.svelte` | 551 | the Extensions tab: MCP, plugins, skills, agents, styles, commands, choices | D, replaced by `context/LoadedTab` |
| `…/extensions/ServerRow.svelte` | 266 | MCP row with details | D (model parts reused) |
| `…/extensions/ExtensionsChip.svelte` | 57 | composer chip with counts | D |
| `…/extensions/ExtensionsSummary.svelte` | 75 | Session popover part | D |
| `…/extensions/ChoiceDialogs.svelte`, `ChoiceSwitch.svelte` | 121, 46 | held reload, restart dialog; switch | D |
| `…/extensions/McpSignInDialog.svelte` | 207 | sign-in dialog | R into `context/SignInInline` |
| `…/extensions/McpToggleDialog.svelte` | 68 | own-setup question of a switch | R into one `OwnSetupDialog` |
| `…/extensions/mcpReads.svelte.ts` | 29 | effect glue for `McpReads` (also used by permissions views) | R into `D/context/reads.svelte.ts` |
| `…/extensions/library/AccountExtensions.svelte` + 9 tabs (`CatalogTab` 132, `FilesTab` 91, `HooksTab` 41, `ListsBar` 66, `MarketplacesTab` 117, `PluginsTab` 116, `ServersTab` 281) | 127 + 844 | the 9-tab library inside Accounts | D |
| `…/library/ActionDialog.svelte` | 337 | review, run, result of a plugin change | R into Add review |
| `…/library/OptionsDialog.svelte` | 157 | plugin options form | K, restyle (moved) |
| `…/library/mcp/AddDialog.svelte` 385, `EntryInputs` 104, `FieldRows` 71, `PlanView` 114, `RegistryBrowser` 325, `RemoveDialog` 200, `ScopePicker` 48, `LoginDialog` 171 | 1,418 | MCP add, registry, plan, remove, sign-in | R (logic kept, UI folded into one Add dialog, one Remove dialog) |
| `D/components/usage/ContextRing.svelte` | 132 | composer ring + popover | D |
| `D/components/usage/EffortLine.svelte` | 42 | chosen against applied effort | D, its fact moves to Session, Effort |
| `D/components/usage/UsageAnswer.svelte` | 169 | table for typed `/context`, `/usage` answers (`chat/rows/AssistantText.svelte`) | K (chat area) |
| `D/components/usage/usageReads.svelte.ts` | 26 | effect glue for `UsageReads` | R into `D/context/reads.svelte.ts` |
| `D/components/permissions/*` (`PermissionsSection` 66, `PermissionsTab` 29, `PermissionsView` 333, `permissionReads` 23) | 451 | read-only rules of a running chat | D, replaced by `settings/permissions/PermissionsSection` |
| `D/components/policy/*` (`PolicyBadge` 57, `AccountPolicyBadge` 57, `PolicyDetails` 111) | 225 | badges and popover | D (AS-2 removes the badges; nothing of this area replaces them) |
| `D/extensions/model.ts` 515, `chips.ts` 149, `reads.ts` 91 | 755 | row models; tool/skill chips; D1 read schedule | model R, chips K, reads R |
| `D/library/*` (`store.svelte` 422, `mcp.svelte` 610, `mcpModel` 296, `mcpPort` 206, `model` 251, `port` 150, `flows` 52) | 1,987 | library store and flows | R into `D/tools/*` (about 1,100 stay) |
| `D/permissions/model.ts` 200, `reads.ts` 46 | 246 | rule grouping; read schedule | R, D |
| `D/policy/model.ts` | 126 | effects, badge helpers, `autoOff`, `rulesOff`, `modeOff` | R (AS: badge helpers go, `orgRules` comes) |
| `D/chat/usage.ts` | 154 | context numbers, window merge, `UsageReads` | R (window helpers move to `accounts/limits.ts`, AS; context numbers stay) |
| `D/stores/extensions.svelte.ts` 403, `usage.svelte.ts` 83, `permissions.svelte.ts` 81, `policy.svelte.ts` 60 | 627 | per-chat extension state, plan windows, rules, policy views | R, K (account part), R, K |
| `D/chat/events/extensions.ts` 306, `usage.ts` 251, `lifecycle.ts` 189, `conversation.ts` 310 | 1,056 | event parsers | R (fields added) |
| `D/i18n/en/{extensions 186, library 221, mcp 211, permissions 81, policy 58, usage 86, panel 44}.ts` | 887 | words | see section 3 |
| `D/dev/mocks/{extensions,library,mcpLibrary,permissions,policy,usage,commands}.ts` | | mock areas | R |

### 1.2 Backend

| File | LOC | Responsibility | Fate |
|---|---|---|---|
| `A/stream/extensions.rs` | 748 | init lists, `mcp_status` to `McpServerView`, catalog, scrub | R |
| `A/stream/usage.rs` | 399 | context and plan usage projections | R (paths added) |
| `A/stream/permissions.rs`, `A/structured/permissions.rs`, `T/sessions/permissions.rs` | 252, 48, 43 | `list_permission_rules` | D |
| `A/stream/mod.rs` 793 (`KNOWN_QUIET` :343), `stream/system.rs` 585 | | mapper; drops every `system/hook_*` | R |
| `A/structured/extensions.rs` | 289 | `McpWatch`, `mcp_view`, `mcp_toggle`, `mcp_reconnect` | R |
| `A/structured/choices.rs` 552, `A/choices.rs` 471, `C/extensions.rs` 343 | | per-chat choices, live apply, held reload, restart | R, about half goes |
| `A/structured/{control 1789, lifecycle 1512, init 377, mod 953, bypass}` | | control classes, launch, readback, restart at next message | R (small) |
| `A/plugin.rs` 1604, `A/trust.rs` 902, `A/policy.rs` 1711 | | generated settings, trust fingerprint, managed policy | R (small) |
| `A/extcli.rs` 1439, `A/extmcp.rs` 683, `A/extfiles.rs` 554, `A/extprobe.rs` 177, `A/mcp_login.rs` 185, `A/mcp_registry.rs` 1185 | 4,223 | CLI plugin/MCP commands, files inventory, probe, sign-in, registries | K mostly; text parse of `mcp list` goes |
| `C/library.rs` 540, `C/mcp_library.rs` 1540, `C/permissions.rs` 105, `C/policy.rs` 295 | | neutral types | R, K, R, K |
| `T/extensions.rs` 750, `library.rs` 416, `mcp_library.rs` 361, `registry.rs` 740, `policy.rs` 316, `sessions/usage.rs` 322, `trust.rs` 555 | | IPC | R |
| `crates/monolith-store` (lib 937, migrations 1-4) | | settings KV, event log | + `cap_kind`, + one table |
| `crates/monolith-workspace/src/write.rs` | | held chain, version check, `ReplaceFileW`; `is_view_only` (:173) refuses `.mcp.json` and `.claude\settings*.json` | K + narrow API |
| `crates/fake-claude` (`chat/mcp.rs`, `chat/extensions.rs`, `chat/rules.rs`, `print.rs`, `plugins.rs`, `library.rs`, `mcp_servers.rs`) | | fakes | R |

### 1.3 Stores and state

- Per chat `session.parts.extensions` (`D/stores/extensions.svelte.ts`): `loaded`, `initAt`, `catalog`, `servers`, `serversAt`, `busy`, `errors`, `signIn`, `toggleAsk`, `choices`, `pending`, `installed`, `installedError`, `held`, `restartAsk`, `choosing`, `choiceError`, `working`, `baseline`.
- `sessions.usage`: `limits` per account (also read by the status bar and Accounts), `checking`, `checkErrors`.
- `session.timeline.contextReport` (`D/chat/timeline.svelte.ts:375`), tool items with `durationMs` (`:130`), `effective` settings.
- `permissions` store (rules of a chat, filter), `policy` store (views by `profile|project`), `library` + `mcp` stores (one open account).
- View state: `ui.panelTab`, `ui.section`, `layout.panel`.

### 1.4 IPC and events of the area

IPC: `session_usage_view`, `session_check_plan_usage`, `profile_plan_limits`, `session_extensions_view`, `session_mcp_toggle`, `session_mcp_reconnect`, `session_mcp_sign_in`, `session_extensions_choose`, `session_extensions_plugins`, `session_extensions_reload`, `session_extensions_restart`, `library_open|lists|preview|run|options|options_save|official_dismiss|reload_chats|mcp_list|mcp_probe`, `library_mcp_plan|add|remove_plan|remove|sign_in|reconnect`, `registries_list`, `registry_set|add|remove|search`, `session_permission_rules`, `policy_view`; app event `policy-changed`.

Session events read: `vendorSessionStarted`/`sessionInfo` (init), `sessionCatalogChanged`, `mcpStatusChanged {servers, trigger}`, `commandsChanged`, `extensionChoicesChanged`, `extensionsReloaded`, `contextUsageReported`, `planUsageReported`, `usageUpdated`, `rateLimitUpdated`, `turnCompleted` (payload carries `modelUsage[]`, never parsed by the UI), `processStarted {cliVersion, resumed, cwd, permissionMode, model, effort, addDirs, …}` (UI parses three flags only), `processExited`, `settingsReported`, `policyViewChanged`, `permissionDenied`, `compactionStarted|Finished`, `apiRetry`, `warning`, `notification`.

### 1.5 Tests that pin today's behaviour

Vitest: `extensions/extensions.test.ts` (:290 call-site scan of `viewRead`, :312 tab, :314 SessionDetails, :541), `extensions/choices.test.ts` (:231 `MCP_TOGGLE_LIVE`), `toggle.test.ts`, `signIn.test.ts`, `permissions/permissions.test.ts` ("no write path (roadmap L2)", :239 tab, :256 store members, :293 "View rules…"), `chat/usage.test.ts` (:153 `UsageReads`, :174 tab, ring), `policy/policy.test.ts` + `fixforward.test.ts` (badges), `library/library.test.ts` (tabs, :346 lists), `library/mcp.test.ts`, `components/chat/panel/tabs.test.ts`, `slots/slots.test.ts`, `sessions/composer.test.ts` (:429, :506 SessionDetails), `accounts/c5.test.ts` (UsageTab), `attention/c5.test.ts` (PolicyBadge), `chat/events/registry.test.ts`, `components/settings/sections.test.ts`, `components/layout/registries.test.ts`.

Rust: `T/sessions/permissions.rs::no_app_command_writes_a_permission_rule` (pins the command list), `T/sessions/mod.rs:406 user_actions_come_only_from_click_handlers` (guarded calls), `T/extensions.rs` `the_ui_mirrors_the_mcp_toggle_switch`, `a_server_switch_on_the_default_login_asks_once_more`, `every_choice_is_guarded`, `T/library.rs:409`, `A/structured/choices.rs:537`, `A/stream/mod.rs:791` (hook frames drop), `A/plugin.rs:989, 1169, 1267, 1568` (settings keys, psm1 agreement), control class and golden tests in `A/structured/control.rs`, `RT/structured_extensions.rs` (525; `the_composer_alone_writes_no_mcp_status_across_five_turns`, `a_server_that_stays_pending_is_asked_at_most_four_times_and_never_after_20_s`), `RT/structured_permissions.rs` 183, `RT/structured_choices.rs` 342, `RT/structured_usage.rs` 306 (`the_ring_fills…` counts launch requests), `RT/structured_control.rs` 489, `RT/structured_policy.rs` 113, `RT/library.rs` 504, `RT/library_mcp.rs` 479.

---

## 2. Target

### 2.0 Frame and shared parts

**Panel** (SH 2.6 owns the frame: 392 px, `side`, header 46 with the title "Context" and the four buttons). This area supplies one `PANELS` entry: `{ id: 'context', label: 'panels.context', icon: layers, view: ContextView, mark: contextMark }`. `view` gets `PanelContext { projectId, chat, session }`. Layers icon: `m12 3.500 8.500 4.500-8.500 4.500L3.500 8zM3.500 12l8.500 4.500 8.500-4.500M3.500 16l8.500 4.500 8.500-4.500`. Without a chat: "No chat is open." (`textMuted`).

**Mark on the Context button** `contextMark(c: PanelContext): 'needsYou' | 'failed' | null` (pure, `D/context/model.ts`): `needsYou` when a server needs a sign-in; else `failed` when a server or plugin failed, or a hook's last run failed. It clears when the state clears, never by opening the panel.

**Tabs** (DS `Tabs`): Loaded, Usage, Log. The chosen tab and the open groups live in `layout.context = { tab, open }` (SH 5.2, one per window; default `loaded`, `['mcp','skills','hooks']`). `ui.openContext(tab?, item?)` opens the panel, the tab, the item's group and the item.

**Body**: padding 14px 14px 18px, gap 18. **Group** = DS `CardList fold` (label row 26: chevron 13, name 600, `mark`; amber wins over red; no counts; `action` for "Compact now"). **Row** = DS `ItemRow size="compact"` (38 high, padding 0 13, gap 11, `mark` in the 16 px column, title, `source` 12.5 muted, `status { text, tone }` right 12.5; hover only with `onclick`; open = `selected`). **Detail** = DS `DetailRow` (padding 11 13 12 40, gap 11, 12.5; key/value grid 72 + 1fr; tool rows 28; quiet `sm` + spacer + ghost `sm` buttons). One detail open at a time. **Bar** = `BarRow`, **Session** = `KeyValueRow`, **Log** = `LogRow`, chips = `Chips role="radio"`.

| State | `StateMark` |
|---|---|
| connected, used, worked, loaded plugin | `done` (green dot) |
| needs a sign-in, blocked | `needsYou` (amber dot) |
| failed | `failed` (red dot) |
| available, never run | `available` (ring) |
| off | `off` |
| starting | `working` (spinner 12) |

**States in place.** A card shows one row: `LoadingState row` ("Reading"), `EmptyState row` (the words below) or `ErrorState row` (reason + ghost `sm` "Try again"). Nothing is skipped because it is empty, no toasts.

**Process not running.** Above the groups one line (min-height 26): "{program} is not running" (`textMuted` 12.5), spacer, ghost `sm` "Start" (`session_wake`, 6.7). The groups keep the last known state from the event log. Before any launch: "Nothing is loaded before the first message" + "Start". While starting: spinner, "Starting". A refused start shows the reason in `errorText` and the same button.

**Numbers.** "Where it goes" uses `kTokens1` of AI-1 except that values under 1,000 stay in k (`0.4k`, as drawn): `0`, `0.4k`, `3.1k`, `12k`, `22.1k`, `125k`. "Tokens by model" uses `kTokens`. Durations: `0.4 s`, hooks `41 ms`, from 60 s `1 m 4 s`. Clock `HH:mm`, log `HH:mm:ss`.

### 2.1 `ctx` Loaded: groups and where every field comes from

Order: MCP servers, Skills, Instructions, Hooks, Agents, Plugins, Session; then ghost 26 px "Manage tools" (opens Settings, Tools with this chat's account).

| Group | Row: name, source, word | Data source | Detail |
|---|---|---|---|
| MCP servers | short name (plugin servers without `plugin:<p>:`); source word; needs sign-in → amber "Sign in again"; failed → red "Failed"; pending → spinner, muted "starting"; off → muted "off" | init `mcpServers` and `mcpStatusChanged` (latest per server), chat choices | 2.2, 2.3 |
| Skills | name, source, "loaded" / "available" / "off" | `init.skills`, `contextReport.skills.items`, `Skill` calls and typed `/name` of the timeline (loaded), `ContextFiles.skillsOff` + chat choices (off) | yes |
| Instructions | file icon 14, file name, folder | `contextReport.memoryFiles` | no; click opens the file |
| Hooks | script name, event; red "Failed" when its last run failed | `ContextFiles.hooks` + `hookRun` events | yes |
| Agents | agent icon 14, name, source | `init.agents`, catalog, `contextReport.agents` | no (static row) |
| Plugins | name, version; red "Failed" | init `loadedPlugins`, `pluginErrors`, `ContextFiles.plugins` | yes |
| Session | key left, value right (`KeyValueRow`) | see below | no |

Source words: user → `account`, project → `project`, local → `local`, plugin → `plugin <name>`, claudeai → `connector`, managed/enterprise → `organization`, dynamic/flag → `this chat`, agent → `agent <name>`, builtin → `built in`; an unknown source shows as the CLI wrote it. Synced account skills (`anthropic-skills:x`) → name `x`, `account`.

**MCP servers.** CLI order; servers off go last. Empty: "No MCP servers".

**Skills.** Order: loaded, then project, account, plugin, built in (by name), off last. The first eight rows, then one row "Show all" (muted, no number); it stays expanded for this chat until the window closes. Namespaced names show the part after `:` and `plugin <name>`. Detail: State (Loaded / Available / Off in this chat / Off in settings), File (mono, a click opens it; absent when unknown), List (tokens of its list entry, `0.1k`); buttons: spacer, "Turn off here" (only for names `skillOverrides` reaches: not plugin, not synced) or secondary "Turn on here". Word "loaded" means used in this conversation; the mock's "1.2k tokens" of a loaded skill is not shown: nothing reports it.

**Instructions.** Name = path tail (`CLAUDE.md`, `rules/rust.md` when under `.claude`); source = folder (`C:\src\atlas`, `.claude`), `your account` for User, `organization` for managed. `title` = full path and tokens. Click: `context_open_file`; failure shows under the card in `errorText` ("CLAUDE.md is not there any more"). Empty: "No instruction files"; before the first report: "Not reported yet".

**Hooks.** One row per configured handler of the layers this chat reads. Label: script base name (`check-path.ps1`); else program, host (http), `server tool` (mcp_tool), `prompt`, `agent`. Detail keys: State ("Worked" `okText` / "Failed, exit code 1" `errorText` / "Blocked the call, exit code 2" `attentionText` / "Cancelled" / "Not run yet" / "Off, all hooks are off"), Why (only live, 6.1), Last run (`19:41:40, took 41 ms`), Matches (mono; omitted when none), Command (script and argument count), From (`project, .claude\settings.json`). No buttons. A run whose hook is not found in the files gets a row named after the event's own word (`PreToolUse Write`). Dot: never run ring, ok green, failed red, off `selected`. A settings file that cannot be read is a last row in `errorText` ("settings.json is not valid JSON, line 12"). Empty: "No hooks".

**Plugins.** Monolith's bridge and `@builtin` entries are not listed. Detail: State, Why (load error), Version, From (marketplace or folder name); buttons: failed → secondary "Reload" (`session_extensions_reload plugins`), spacer, "Turn off here" / "Turn on here". Empty: "No plugins".

**Session** (all values ellipsis, `title` full): Account `"{label}, {plan}"`; Model; Effort (`"Medium (High is capped)"` when the CLI applies less than chosen); Permissions (mode words); Folder; Extra folders (names joined, or "none"); Claude Code (version; the key is the provider's CLI name); Started `"19:40, resumed once|twice|N times"` (no suffix at 0); Settings read from (`account, project, local`, plus `organization`); Session (first 8 of the vendor session id; a button that copies the whole id, value reads "Copied" for 1.2 s). Sources in that order: the chat's account (AS `displayName`, `planText`); running model, else the pick; pick against `settingsReported.effort`; permission mode; `init.cwd`; the chat's `addDirs`; `processStarted.cliVersion`; the first `processStarted` and the count of later ones with `resumed: true`; `settingsReported.sources` (6.3); `init.vendorSessionId`.

### 2.2 `ctxm` a server

Keys in order: **State** ("Connected" `okText`; "Sign in again" `attentionText`; "Starting"; "Off in this chat"; "Off from the next message"; "Off in settings"; "Off in this project" when the CLI reports `disabled` and neither the chat nor a settings file says so, i.e. its own per-project list), **Running** ("since 19:40, started in 1.8 s"; without the second half when the start was not observed), **Command** (mono: `node server.js, 3 arguments`, or the whole line when every argument is safe) or **Address** (origin only) for remote servers, **Variables** (env names, mono, joined; "none") or **Headers** for remote. Connectors show State and Running only. Set by the organization: buttons keep their place, disabled, `why` "Set by your organization".

| Field | Source |
|---|---|
| State | `mcpStatusChanged.servers[].status` (else init's), the chat's `serversOff`, `ContextFiles` for off in settings |
| Running | `connectedAt`, `startedInMs` (6.2) |
| Command, Address | `endpoint {program, script, args, argCount}` or `{origin}` |
| Variables, Headers | `envNames`, `headerNames`: names only, no value leaves the adapter |
| Why, exit code | `failure {reason, exitCode}` from the scrubbed `error` |
| tools, reads or writes | `tools[] {name, qualified, readOnly}` |
| calls, durations | finished timeline tool items by `qualified` name (`durationMs`), subagents included |
| buttons | status, `isConnector`, policy, running process, `mcpReconnect` |

Tools list under a 1 px `lineStrong` line, each row min-height 28, bottom line `lineStrong`: name mono flex 1; `reads` (`textMuted`) when the server marks `readOnly: true`, else `writes` (`attentionText`); last column 64 px right, tabular, muted: `2 × 0.4 s` = calls of this conversation × average duration (empty at 0; subagent calls included). More than 12 tools: "Show all" row.

Buttons (quiet `sm` left, ghost `sm` right): connected → "Reconnect" (not offered without `mcpReconnect`, PC 2.1); needs sign-in → "Sign in"; failed → "Restart"; off here → "Turn on here"; off in this project → "Turn on" (`session_mcp_enable`, remembered by the CLI for the project; needed because today's switch wrote that list); off in settings → no button ("Manage tools" below is the way); right side ghost "Turn off here" while it is on. While a click runs the button is `busy` and both are disabled; a failure is one `errorText` line under them.

**Turn off here** = the chat's own choice, kept with the chat, applied by a restart of the chat's process at the next message (6.4). The row turns to "off" at once; the state key says "Off from the next message" until the restart. Never touches settings files, never another chat.

**Sign in** runs in place (the old dialog's phases): "Opening your browser" → "Continue in your browser" + ghost "Cancel" → the row connects; failure: `errorText` reason, "Sign in" again, ghost "In a console" (the existing console dialog). On the adopted default login the own-setup question comes first (2.8). A connector's "Sign in" opens the account's connector page through the link dialog.

### 2.3 `ctxe` a failed server

State "Failed, exit code 1" (exit code parsed from the CLI's error; plain "Failed" without one), **Why** = first line of the error, scrubbed, at most 300 characters, or "Claude Code gave no reason"; Command; Variables; "Restart" + "Turn off here". `Restart` = `mcp_reconnect`.

### 2.4 Reads while the panel shows

| When | Read |
|---|---|
| launch of a process (user's send or Start) | `get_settings` (today) + `get_context_usage {detail: summary}` + `mcp_status`, then `mcp_status` while a server is pending (6.2) |
| Loaded tab opens, the chat or process changes, the window regains focus, a turn ends | `mcp_status` once (2 s floor); `session_context_files` (files only, open/focus/`tools-changed`) |
| Loaded open and a server pending | `mcp_status` every 5 s, at most 60 s from the open or the last click |
| Usage tab opens, a turn ends | `get_context_usage` + `get_settings` (once per turn, 1 s floor, as today) |
| Log tab | nothing |

Closed panel, hidden window, other tab: nothing.

### 2.5 `ctxu` Usage

- Group "Context" with ghost 26 px "Compact now" at the right of its label (min-height 30). Row: "Used", bar, `21%`. Percent of the window; `attention` tone exactly while CH 2.12 shows "context left" (20 % or less of the auto-compact threshold left, one function in `chat/usage.ts`); `title` "42k of 200k, compacts at 167k". Source: the newer of the context report and the last `usageUpdated` (tokens against the turn's context window). No answer yet: "Used" with `0%` after init, "Not reported yet" before.
- "Where it goes": rows sorted by tokens: Messages, System tools, System prompt, Instructions (`memory_files`), Skills, MCP tools, MCP notes (`mcp_instructions`), Agents (`custom_agents`); bar = share of the used total (min 1%); value `22.1k`. Kinds `free`, `buffer`, `deferred` and zero rows are not listed; an unknown id shows the CLI's own name.
- "Tokens by model": one row per model of the conversation, `timeline.tokens.models` (AI-1 `ChatTokens`: input + cache write + output, each token once, the running turn included), bar = share of the sum; `title` lists input, output, cache read and cache write of the last `modelUsage`. Empty: "No answers yet".
- "Compact now" is disabled (opacity .45, `title` the reason) while a turn or a compaction runs and while the chat has no messages; a chat that is not running starts with it, like any message. It opens the Compact dialog (`chatActions.askCompact`; DS `Dialog sm`): title "Compact the conversation", one `Textarea` "Focus on" (3 lines, optional, 4,000 characters), Cancel / "Compact" (Ctrl+Enter). It sends exactly `/compact [focus]` as the user's message (today's path). During compaction the row under "Used" reads "Compacting" with the spinner.
- Error of a read: the card's row "Claude Code did not answer" + "Try again".
- Plan limits, cost and "Check plan usage" leave this tab (limits live at the account, AS 2.5). Providers without `contextBreakdown` (PC 2.1) have no "Where it goes"; without `compact` no "Compact now".

### 2.6 `ctxl` Log

- Chips "All", "Problems": 12 px, padding 2px 9px, r20, inset 1 px `line`; on: `selected`, `text`, inset `lineStrong`; gap 6; sticky under the tabs on `side` (small correction to the mock, so they stay reachable).
- Card; row grid 58px 52px 1fr, gap 8, padding 7px 13px, 12.5/1.45, top aligned: time `HH:mm:ss` tabular muted, kind muted, text `text` / `attentionText` / `errorText` (wraps, never cut). A date row (muted) when the day changes.
- Ghost 26 px "Copy" after the card: copies the shown rows as lines `19:40:04 mcp design-bridge failed, port 4110 is in use`; reads "Copied" for 1.2 s.
- Newest at the bottom; opens at the bottom; follows while within 24 px of it. Virtual above 200 rows. At most 2,000 rows in memory; then the first row reads "Older entries are not kept". Empty: "Nothing yet"; Problems empty: "No problems".
- Problems = rows with the tone `attention` or `error`. Tones below: nd = `attention`, er = `error`, mu = `muted`, none = `fg`.

| Kind | Text (tone) | Event |
|---|---|---|
| session | `Started, {program} 2.1.330` / `Resumed, …`; `Stopped`; `Ended after being idle`; `Stopped to make room for another chat` (nd, `chatEvicted`); `Ended, exit code 3` (er); `Model Opus 5.5`, `Effort High`, `Permissions Ask first` on the user's changes; `issue-tracker off in this chat` | `processStarted`, `processExited`, options events, `extensionChoicesChanged` |
| file | `Read CLAUDE.md, 1.8k tokens` (once per process and file) | `contextUsageReported` |
| mcp | `x connected, 3 tools, 1.8 s`; `x needs sign-in` (nd); `x failed, <why>` (er); `x turned off`; `x search_issues, 0.4 s`; `x search_issues failed, 0.4 s` (er) | `mcpStatusChanged` transitions, finished `mcp__` calls |
| skill | `release-notes loaded` | finished `Skill` call |
| hook | `PreToolUse check-path.ps1, exit 0, 41 ms`; `…, exit 1` (er); `… blocked it, exit 2` (nd); `… cancelled` (mu); `40 more runs not kept` (mu) | `hookRun` |
| plugin | `ui-kit failed, <message>` (er) | init `pluginErrors` |
| context | `42k of 200k, 21%` per turn when it moved by a point (nd from 90%); `Compacted, 167k before`; `Compaction failed, <reason>` (er) | `turnCompleted`, `compaction*` |
| turn | `Turn failed, <first line>` (er); `Stopped by you` (mu); `Answered by Sonnet 5.5 instead` (nd) | `turnFailed`, refusal |
| rule | `Bash denied by a rule` / `by Auto mode` / `by the organization` / `by a hook` (nd) | `permissionDenied` |
| api | `Retry 2 of 10, waits 4 s` (nd) | `apiRetry` |
| notice | message or code (nd for warnings, mu for the rest): every warning, notification, classifier and idle note that CH 2.7 keeps out of the transcript, and unknown provider items | `warning`, `notice` |

Never in the log: tool inputs or outputs, prompts, hook stdout/stderr, values of variables, headers or arguments beyond the safe ones.

### 2.7 `stools` Settings, Tools

A page of the Settings window (AS 2.1 owns sizes and behaviour): one entry `tools` in `SETTINGS` (group 2, icon `plug`, lazy view) and rows in `SETTINGS_INDEX` ("MCP servers", "Skills", "Plugins", "Hooks"). `ui.openSettings('tools', { account })` opens it on an account ("Manage tools" in Context).

`SettingsPage { title: "Tools", actions }` with actions `AccountSelect { value, onchange }` (AS 5.2: a `Select` `sm`, 26 px, avatar 18, name, chevron 12; rows with the plan) and `Button primary` "Add" (32 px). The select only picks. Initial account: the open chat's, else the last picked in this window, else the first. The same choice feeds Permissions.

Groups "MCP servers", "Skills", "Plugins", "Hooks": `CardList density="settings"`. Row: `SettingRow` (padding 11 14, gap 13, 53 high): icon 16 (server `M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01`; book; plug; terminal), label = name, `value` = scope (`textMuted`: project name, or "All projects"), `Switch` 34 x 20, `IconButton` 30 (dots 15, name "Edit, remove"). Order by name, then scope.

| Row kind | Lists | Switch off / on writes | Menu |
|---|---|---|---|
| MCP server, all projects | known servers of the account (cache, 6.10) | `deniedMcpServers: [{serverName}]` in the account's `settings.json` (removed on) | Sign in (when it asks), Edit, Remove |
| MCP server, this project for you (`local`) | known servers | same key in the project's `.claude\settings.local.json` | Sign in, Edit, Remove |
| MCP server of `.mcp.json` | file | `disabledMcpjsonServers` in the project's `settings.local.json` | Sign in, Edit, Remove |
| Connector | known servers, scope "All projects" | `deniedMcpServers` in the account's file | Open account settings |
| Skill (account or project folder, commands folder too) | folders | `skillOverrides[name] = "off"` in the account's file or the project's local file (entry removed on) | Edit (opens `SKILL.md`), Remove |
| Synced account skill | folder `skills\synced` | no switch (not reachable by `skillOverrides`) | Open account settings |
| Plugin | `enabledPlugins` of the account's, project's and local files | `claude plugin disable` / `enable <id> --scope <scope>` | Options, Update, Remove |
| Hook | `hooks` of the three files, one row per handler | parks the entry (6.10) / writes it back | Edit, Remove |
| Managed (any kind) | managed sources | switch in its place, disabled, `why` "Set by your organization" (DS 2.12) | none |

A plugin that two layers name has two rows (one per layer; each switch changes its own layer). A hook row's `title` is event, matcher and command name, so two rows of one script can be told apart. Plugin-provided servers, skills and hooks are not listed (the plugin row governs them). `deniedMcpServers` entries by command or address (`serverCommand`, `serverUrl`) are the user's own: never shown as a switch, never touched. A menu that would be empty is not drawn. Menu: popover r12, items 32 px. A plugin without options does not list "Options" after the CLI said so once; until then the item opens the options dialog, which may say "This plugin has no options".

A switch acts on the click, without a dialog (own-setup question excepted; a CLI command that runs in a project whose trust does not match answers `trustRequired`: the existing trust dialog opens and the action continues after "Trust this folder"). Busy: `Switch busy`. A failure puts the switch back; the row's second line says why in `errorText`, with "Try again" (DS 2.12, AS 2.1).

Running chats of the account: permission rules, hooks and skill states are picked up by the CLI from the files; server and plugin changes restart each idle chat's process at its next message (6.4). No "reload chats" question.

Loading: one row per group "Reading". Empty: "No MCP servers", "No skills", "No plugins", "No hooks". First visit of an account with no known servers: the MCP card's row "Not checked yet" + quiet `sm` "Check" (`library_mcp_probe`, a click; a spinner "Starting the servers once"). A file that cannot be read: a row in its group `errorText` "settings.json of atlas is not valid JSON, line 12" + quiet `sm` "Open" (a project's file opens in the editor, guarded: files-editor 2.13) or "Show in folder" (the account's file). Signed-out account: rows as usual (files), "Check" answers with the CLI's reason. No accounts: one row "No AI accounts" + "Add an account" (opens that section).

**Remove**: DS `ConfirmDialog` (`settleMs` 700): title "Remove issue-tracker?", text "From atlas" / "From all projects", Cancel (focused) / danger "Remove". Plugins add a checkbox "Keep its data" (off). Skills go to the Recycle Bin. Hooks and rules only lose their entry. The CLI's refusal shows in the dialog.

**Edit (server)**: the Add dialog, MCP segment, prefilled with what Monolith knows (name fixed, transport, program, safe arguments, address origin, variable names); fields whose values it does not know are empty and marked "Type it again". Save = remove + add in one run; if the add fails the typed definition stays in the dialog and Save tries the add again.

**Edit (hook)**: the hook form prefilled (`tools_hook_read`); http, prompt, agent and mcp_tool hooks open their file (project) or show it in its folder (account) instead.

### 2.8 Add (not drawn; simplest form of the existing library)

DS `Dialog xl` (640), title "Add", first a `Segmented`: **MCP server**, **Skill**, **Plugin**, **Hook**. Forms are a `CardList` of `SettingRow`s with inputs, as in every dialog; results and plans are cards in the scrolling body. Footer: Cancel, primary (`settleMs` 700 where something will run). Every kind has "Projects": a select "All projects" / each project / (MCP and plugins) "<project>, shared in the repository".

- **MCP server.** One field "Search, or paste a command, an address or JSON". Text → registry results in a card (name, host muted). A paste that starts with `http(s)://`, `{`, or reads as a command fills the form; a ghost "By hand" opens it empty. Form: Name, Runs (segments Command / Address), Command, Arguments (one per row), Variables or Headers (name + value, values masked with an eye button). First search ever: the result card has one row "Searching sends your words to <host>" + "Allow" (the existing registry opt-in); the registries list (add, remove, off) is a small "Registries" ghost menu beside the field. Primary "Review" → the plan in the same dialog: the exact commands (mono), what will run, its warnings, Back / "Add" (armed after 700 ms). Success with a sign-in needed: "Added. It asks for a sign-in." with "Sign in" / "Later".
- **Skill.** Name, Description, Projects; primary "Create" writes `<scope>\skills\<name>\SKILL.md` (frontmatter + one heading) and opens it; secondary "From a folder" copies a picked folder that holds a `SKILL.md` (at most 200 files, 10 MB, no links).
- **Plugin.** Marketplace select ("All", each with Update and Remove in its menu, "Add a marketplace"), search, result card (name, marketplace muted, description two lines); a pick shows the plan (command, source, tier words) with Back / "Install"; a command the plugin declares is shown and asked once more (today's second step). No marketplaces: one row "No marketplaces" + "Add the official one". The lists load on opening this segment (the click) with a spinner row; failure: reason + "Try again".
- **Hook.** Event (select), Matches (only for events that have a matcher), Command, Projects; primary "Add" writes the entry (project scope goes to `settings.local.json`).

**Own-setup question** (an adopted default login, id `default`; no new ones are made): `ConfirmDialog` (`settleMs` 700) "Change your own {program} setup?", "This account uses the setup of your own {program} on this computer.", Cancel (focused) / "Change". Once per account per app run; every writing command then carries `ownSetupConfirmed: true`. The backend flag stays (refusal `ownSetup` without it).

### 2.9 `sperm` Settings, Permissions

Page `permissions` in `SETTINGS` (group 2, icon `shield`). `SettingsPage { title: "Permissions", actions: AccountSelect }`; no Add (not drawn). Groups Allow, Ask, Deny: `CardList density="settings"`; `SettingRow mono` (53 high): rule (ellipsis, `title` = raw rule and file), `value` = project name / "All projects" / "Organization", `IconButton` 30 X 15 "Remove". Organization rows: the X disabled, `why` "Set by your organization". Accounts whose provider lacks `permissionRules` are not in the select.

- Where a removal writes: "All projects" → the account's `settings.json`; a project → the file the row came from (`title` names it: shared `settings.json` or your `settings.local.json`); organization rows never. Only the one array element goes (6.8).
- Rules: the account's `settings.json`, each project's `.claude\settings.json` and `.claude\settings.local.json` (at most 100 projects whose folder exists), managed sources. Not listed: session and launch rules (they die with the chat), Monolith's own protections.
- Reading of a rule: `Bash(x)` and `PowerShell(x)` → `x`; `Bash(x:*)` → `x *`; `Read(//c/src/notes/**)` → `Read C:\src\notes`; `Read(./.env)` → `Read .env`; `Read(~/x)` → `Read ~\x`; `WebFetch(domain:h)` → `WebFetch h`; `mcp__s__t` → `s t`; `mcp__s` → `s`; `Skill(n)`, `Agent(n)` → `Skill n`; bare `Bash` → `Bash`; anything else raw. Hidden characters show as tokens. Order: scope (organization, all projects, projects by name), then file order.
- X removes at once: the entry leaves the file; the row stays, `textFaint`, struck, word "Removed" + ghost 26 px "Undo" in place of scope and X, until the page or account changes. Undo writes the rule back at its place. Deny rules behave the same (removal widens access; Undo is the safety).
- `allowManagedPermissionRulesOnly`: file rules are `textFaint` with the word "Not used", `title` "Your organization allows only its own rules"; X still works.
- States: "Reading the settings files" (spinner row in Allow), "No rules" per empty group, file problem rows as in 2.7 ("Open" / "Show in folder"), `settingsChanged` → the list is read again and the row says "The file changed. Try again."; read-only file / locked / link: reason in the row.
- Works with no chat running and for signed-out accounts.

### 2.10 Policy

The line "Organization rules" belongs to AS (`orgRules(view)`, AS 6.5 point 5) and so do the badge removals. This area uses the same `PolicyView` for the disabled controls (`mcpRestricted` for managed servers, `extensionsReadOnly` for plugins, skills and hooks set by the organization, `noRememberRules` for "Not used" rules, `noHookRoute` for "Only the organization's hooks run" as the state of the user's hooks) and adds `policy::managed_rules()` (6.9).

### 2.11 Keyboard and accessibility

Tab order follows the picture. Group labels and rows are buttons; Enter/Space toggle; arrow keys move inside the tab list only. Log card `role="log"`, `aria-live="off"`. Switches `role="switch"`. X and menu buttons have an accessible name with the row's name ("Remove cargo test *"). Dialogs put the focus on the safe button. Palette entries: "Context", "Settings: Tools", "Settings: Permissions". Nothing below 12 px; `textFaint` only for removed and unused rules and placeholders.

---

## 3. Remove

Importers were listed with `grep -rlE "/<Name>(\.svelte)?'"` over `apps/desktop/src` (2026-11-24).

| What | Only importers (proof) | What changes |
|---|---|---|
| `ExtensionsTab`, `ServerRow`, `ChoiceDialogs`, `ChoiceSwitch`, `McpSignInDialog`, `McpToggleDialog` | `chat/panel/tabs.ts`, each other, tests. `settings/languages/ServersPanel.svelte` imports its **own** `ServerRow` | delete |
| `ExtensionsChip`, `ContextRing` | `composer/slots.ts` + tests | deleted with CT-1 (CH 3 says so); their slots file goes with CH-3 |
| `ExtensionsSummary`, `SessionDetails` | `layout/ChatTab.svelte:25,196` + tests | deleted with CT-1 (CH 3); the header's popover trigger goes with CH-4 |
| `PermissionsTab`, `PermissionsView`, `PermissionsSection`, `permissionReads` | `chat/panel/tabs.ts`, `settings/sections.ts`, tests | section replaced |
| `panel/UsageTab`, `EffortLine`, `usageReads`, `mcpReads` | `tabs.ts`, `ContextRing`, tests (`accounts/c5.test.ts`) | replaced |
| `PolicyBadge`, `AccountPolicyBadge`, `PolicyDetails` | `statusbar/slots.ts`, `accounts/slots.ts`, tests (`attention/c5.test.ts`) | AS-2 deletes them (AS 3); not a package of this area |
| `library/AccountExtensions` and its tabs, `ListsBar` | `accounts/AccountsSection.svelte` (menu item :232) | AS-2 drops the menu item and import; CT-4 deletes the components |
| "View rules…" on a permission card | `cards/InteractionCard.svelte:756` (`permissions.openFor`) | CH-2 deletes the button; CT-3 deletes `openFor` and its test (`permissions.test.ts:293`) |
| `PANEL_TABS` ids `usage`, `extensions`, `permissions`, `folders` | `stores/ui.svelte.ts`, `layout/ChatTab`, `stores/index.ts:81`, `dev/mocks/index.ts:64-67` | SH-2 replaces the registry (SH 5.2 table); callers use `ui.openContext` |
| exports of `D/extensions/model.ts`: `MCP_TOGGLE_LIVE`, `serverActions` switch parts, held/pending/"new" helpers, `baseline`, style and connector switches | only the deleted components and tests | delete; keep `serverRows`, `isConnector`, `sourceKey`, `mcpUses` (with durations), `namedUses`, `pluginRows`, skill grouping |
| per-chat switches in `ExtensionsTab`: skill states `name-only`, `user-invocable-only`; connectors off; agents off; output style; plugin **on** for one chat | same | delete with their change kinds (6.4) |
| `D/library/*` tabs model (`LIBRARY_TABS`, `TAB_KINDS`), `official_dismiss`, reload-chats flow, `mcp list` text parse, `LISTS_OFFLINE_VERIFIED` mirror | library components | delete |
| `D/permissions/reads.ts`, `BEHAVIOR`/`SOURCE` label tables, filter | views | delete |
| IPC | | **gone**: `session_mcp_toggle` (only its enabling half stays as `session_mcp_enable`), `session_extensions_plugins`, `session_extensions_restart`, `library_open`, `library_official_dismiss`, `library_reload_chats`, `library_mcp_list`, `library_mcp_reconnect`, `session_permission_rules`. **Handed to AS** (6.5): `session_check_plan_usage`, `profile_plan_limits` (this area drops its caller of the first) |
| Adapter | | `A/stream/permissions.rs`, `A/structured/permissions.rs`, `ReadRequest::ListPermissionRules`, `mcp_toggle {enabled: false}` (the enabling call stays), `MCP_TOGGLE_LIVE`, `restart_for_choices`, held-reload code (`CacheImpact`, `hold_on_cache_impact`), `plugin list --json` at launch (`structured/choices.rs:181 installed_for`, `adapter.rs:867`, `SessionPlan::installed_plugins`, `choices.rs:276 parse_plugin_list`), `ext_mcp_list` and its text parser, `LISTS_OFFLINE_VERIFIED` |
| Core | | `ExtensionChoices.{connectors_off, agents_off, output_style}`, `SkillState` except `off`, `ExtensionChange::{Connectors, Agent, OutputStyle}`; `C/permissions.rs` types (rewritten) |
| Generated settings keys | | `disableClaudeAiConnectors`, `outputStyle`, `Agent(..)` rules from choices; `CHOICE_SETTINGS_KEYS` and `ALLOWED_SETTINGS_KEYS` shrink (test `plugin.rs:1568` and `scripts/lib/MonolithDev.psm1` agree) |
| i18n | | areas `library.ts` (221) and `mcp.ts` (211) → keys still used move to `tools.ts`, rest deleted; `permissions.ts` rewritten; `policy.ts` is AS's; `extensions.ts` keeps `extensions.menu.*`, `.chip.*`, `.source.*` (used by `SlashMenu`, `ToolRow`, `SubagentBlock`, `chips.ts`); `usage.ts` keeps keys of `UsageAnswer`, `TurnFooter`, `ChatsSection`; `panel.ts` keys `panel.usage`, `.extensions`, `.permissions`, `.folders` go |
| Docs | | `docs/design/permissions.md` §1 ("No write path"), `extensions.md` "Library", "Per-chat choices"; `policy.md` badge; brief §9.8 line 566 "Never edit the user's settings files" |

Settings keys of Monolith: `library.officialOffered.<profile>` goes; the registries' keys stay.

Must survive (other areas depend on them): `extensions/chips.ts` (`ToolRow`, `SubagentBlock`, `chat/tools.ts`), `serverRows` (`chat/rows/sources.ts`), `isConnector` (`mcpModel`), `parts.extensions.loaded` (`ChatComposer`: `terminalCommands`, `skills`), `policy.{autoOff, rulesOff, modeOff, ensure}` (cards, composer), `sessions.usage.limits` (accounts, limit card), `UsageAnswer`.

---

## 4. Keep and restyle

| Kept | Moves to |
|---|---|
| MCP sign-in flow (`session_mcp_sign_in`, `McpSignIn` phases, gate) | inline in the server detail; `LoginDialog` in Tools restyled as a 440 px dialog |
| Reconnect, plugin reload | detail buttons |
| Per-chat choices storage and generated `--settings` | "Turn off here" for servers, plugins, plain skills |
| Compact dialog and `chatActions.askCompact` (kept by CH for CT-1) | Usage tab only; moves to `components/context/CompactDialog` |
| Plugin options form | Tools, row menu, 480 px dialog |
| MCP add plan (exact commands shown, secrets never on the command line, one-time plan digest), registries with opt-in, remove plan | Add and Remove dialogs |
| Probe (`library_mcp_probe`) | "Check" |
| Plugin catalog, marketplaces, tier words, declared-command second step | Add, Plugin |
| Policy reader, `policy-changed`, refusals | disabled controls with `why` in Tools, Permissions, Context; the account's line is AS's |
| Warnings of a run (session popover) | Log, kind notice |
| Trust gate and fingerprint | unchanged; re-recorded after Monolith's own edit (6.8) |
| D1 idea (reads only for an open, visible view; runtime floors) | Context reads (2.4) |
| Own-setup question (D5) | one dialog, once per app run per account |

What remains of the nine-tab library, and how it is reached:

| Today | After |
|---|---|
| Library (catalog) | Add, Plugin: search and pick |
| Plugins | Tools, Plugins: switch; row menu Options, Update, Remove |
| Marketplaces | Add, Plugin: marketplace select (Update, Remove, "Add a marketplace") |
| MCP servers | Tools, MCP servers; Add, MCP server; "Check" (probe); sign-in in the row menu; the text of `claude mcp list` is gone |
| Skills | Tools, Skills; Add, Skill |
| Commands | rows of Tools, Skills |
| Agents | gone; state in Context, Agents; the files are edited in the editor |
| Output styles | gone |
| Hooks | Tools, Hooks; Add, Hook |
| project picker | gone: rows of every project with their scope |
| official marketplace offer | Add, Plugin, empty state |
| "Reload chats" after a change | gone: restart at the next message |
| changed-outside notes, install counts | gone; the publisher tier stays as a word in the plan |

---

## 5. Build, frontend

```
D/components/context/
  ContextView.svelte      { context: PanelContext }            // Tabs + the three tabs; the PANELS entry's view
  LoadedTab.svelte  UsageTab.svelte  LogTab.svelte             { session: LiveSession; chat: SessionListItem; cwd: string | null }
  ServerDetail.svelte  SkillDetail.svelte  HookDetail.svelte  PluginDetail.svelte  SignInInline.svelte     // inside DS DetailRow
  KeyValues.svelte        { rows: { key, value, tone?, mono?, title?, onclick? }[] }
  CompactDialog.svelte
D/components/settings/
  OwnSetup.svelte         // ConfirmDialog, one per app
  tools/ToolsPage.svelte  ToolRow.svelte  PluginOptionsDialog.svelte  ServerSignInDialog.svelte
  tools/add/AddDialog.svelte  ServerForm.svelte  SkillForm.svelte  PluginPick.svelte  HookForm.svelte  Review.svelte  ScopeSelect.svelte  Registries.svelte
  permissions/PermissionsPage.svelte  RuleRow.svelte
  (AccountSelect, SettingsPage: AS; CardList, SettingRow, ItemRow, DetailRow, BarRow, LogRow, KeyValueRow, Tabs, Chips, Segmented, Dialog, ConfirmDialog: DS)
D/context/
  model.ts     serverItems, skillItems, instructionItems, hookItems, agentItems, pluginItems, sessionRows, contextMark, sourceWord
  usage.ts     usedShare, whereRows, modelRows
  log.ts       LogProjector { push(event) -> LogRow[] }, isProblem, asLine
  reads.svelte.ts   ContextReads (one schedule for Loaded and Usage, injected clock)
D/tools/
  model.ts (rows, order, menus)  port.ts  store.svelte.ts  add.svelte.ts (state machine per kind, gate)  servers.ts (from mcpModel: paste parsing, drafts, plan)  catalog.ts (from library model: search, tiers)
D/permissions/
  describe.ts (rule reading)  model.ts (groups, order)  port.ts
D/stores/context.svelte.ts      SessionPart: files, filesError, hookRuns, hookProblems, log, openItem, showAll, waking
D/stores/tools.svelte.ts  D/stores/rules.svelte.ts  (replace library + permissions stores)
D/i18n/en/context.ts ('ctx.')  tools.ts ('tools.')  permissions.ts
scripts/ui/context.mjs  scripts/ui/tools.mjs
```

Types:

```ts
interface LogItem { key: string; ts: number; kind: LogKind; tone: Tone /* DS */; hook?: string; text: (t, hooks) => string }   // drawn by DS LogRow
interface HookRun { id: string; event: string; name: string; outcome: 'success'|'failed'|'blocked'|'cancelled'; exitCode: number|null; startedAt: number; durationMs: number|null; skipped?: number }
```

Rules:
- `context` is a `SessionPart` (`stores/sessionParts.ts`), so replayed and live events feed the same projection; the projector is pure and tested on event fixtures. It keeps no DOM-bound state and is capped (2,000 rows, 1,000 hook runs).
- Event parsers: `compaction` gains `preTokens, failed, error` (the payload has them, the parser drops them); `processStarted` gains `cliVersion, resumed, cwd, permissionMode, model, effort, addDirs`; `turnCompleted.modelUsage` and `ChatTokens` come with AI-1; `loadedOf` gains plugin `id`, `marketplace`; `serverViewOf` gains `args: string[]|null`, `script`, `connectedAt`, `startedInMs`, `failure {exitCode, reason}`; `contextReportOf` gains `path`, `pluginId` of skills and agents; `settingsReported` gains `sources: string[]`; new `hookRun`, `hookProblem` in `events/hooks.ts`.
- Stores call IPC only from click handlers (trusted events) or from `ContextReads`; the call-site scan test of `extensions.test.ts:290` is rewritten for `ContextReads`.
- `ui.openContext(tab?: 'loaded'|'usage'|'log', item?: string)` (SH) with items `server:<name>`, `skill:<name>`, `hook:<id>`, `plugin:<id>`; CH's "context left" opens `usage`.
- Dev mocks: the `ref` world (SH 5.8) gets this area's data (issue-tracker, browser, database, design-bridge, skills, hooks, log, rules) from `dev/mocks/{context,tools,rules}.ts`; scenes `ref:ctx ctxm ctxe ctxu ctxl stools sperm` with `sizes.mjs`, plus `ctx-empty`, `ctx-stopped`, `ctx-starting`, `ctx-signin`, `ctx-no-chat`, `stools-add-server`, `-add-skill`, `-add-plugin`, `-add-hook`, `stools-remove`, `stools-unchecked`, `stools-problem`, `sperm-removed`, `sperm-managed`, `sperm-problem`, both themes.

Words (English, complete): tabs and group names as drawn; `ctx.manage` "Manage tools"; KV keys State, Running, Why, Command, Address, Variables, Headers, Policy, Version, From, File, List, Last run, Matches; buttons Reconnect, Restart, Sign in, Turn off here, Turn on here, Reload, Start, Try again, Cancel, In a console, Show all, Copy, Copied, Compact now; states of 2.1 to 2.6; Tools: Add, MCP server, Skill, Plugin, Hook, All projects, "{project}, shared in the repository", Edit, Remove, Options, Update, Sign in, Open account settings, Check, Not checked yet, Show in folder, "Remove {name}?", "From {scope}", "Keep its data", "Type it again", "Set by your organization"; Permissions: Allow, Ask, Deny, Organization, Remove, Removed, Undo, Not used, No rules. Problem reasons: "is not valid JSON, line {n}", "is too large", "is marked read-only", "is a link", "is open in another program", "has the same key twice", "cannot be opened here".

---

## 6. Build, backend

### 6.1 Hook events

- Launch: add `--include-hook-events` to `STREAM_FLAGS` (`A/structured/mod.rs:87`; documented, needs stream-json). SessionStart and Setup frames come even without it; Notification, SessionEnd, PreCompact and PostCompact never send frames (documented).
- New `A/stream/hooks.rs`: `HookTracker` (open runs by `hook_id`, at most 256). `hook_started` records the time; `hook_response` emits `EventKind::HookRun` (Stored, wire `hookRun`): `{hookId, event, name, outcome (success, failed, blocked, cancelled), exitCode, startedAt, durationMs}`. `blocked` = outcome `error` with exit code 2. `name` is the CLI's `hook_name` (`PreToolUse:Write`, event plus matcher value, not the command), cleaned, 200 characters. `stdout`, `stderr`, `output` are not stored.
- `EventKind::HookProblem` (Transient): `{hookId, text}` for failed or blocked runs only: the first non-empty line of stderr (else output), cleaned, secret-shaped words masked (`secret_shape`), 300 characters; never stored, never logged. The detail's "Why" uses it while the process lives.
- Remove `system/hook_started` and `system/hook_response` from `KNOWN_QUIET`; `hook_progress` stays quiet. Frames of Monolith's own bridge hook (event `Elicitation`/`ElicitationResult` with no user handler configured for it) are dropped.
- Caps: at most 50 stored runs per second and process (then one `hookRun` with `skipped: n`; failures are always stored); `Store::cap_kind(session, kind, keep)` trims to the newest 1,000 per chat when a chat passes 1,100 (called on every 100th hookRun). Delete and archive follow the event log; nothing purges them by age (brief §5.6 as amended).
- Attribution (UI, `hookItems`): configured handlers of the same event whose matcher matches the name's part; exactly one → exact; several → k-th frame of the group = k-th configured (best effort; spike S1). Parallel hooks of one tool call share `hook_name`.

### 6.2 MCP launch watch and row fields (ADR 0009 amendment)

- After `initialize` (`A/structured/init.rs:271`), with the launch's grant: `get_settings` (today), `get_context_usage {detail: summary}`, `mcp_status`; then `mcp_status` while a server is pending: every 500 ms to 3 s, 1 s to 10 s, 2 s to 30 s after the process start (at most 23), stopping at the first answer without a pending server, at the exit or on a stop. `ReadGrant::launch` becomes one grant per subtype with a budget (`LaunchReads {settings: 1, usage: 1, mcp: 24}`); view grants keep their 2 s / 1 s floors. Writes and answers of the watch do not move `last_activity`. The probe launch (`extprobe.rs`) and the sign-in launch take no launch watch and no usage read (their contract stays: `initialize`, one `get_settings`, their own `mcp_status`).
- `McpWatch` for views: every 5 s while pending, 60 s from the open or the last click (`MCP_VIEW_EVERY`, `MCP_VIEW_WINDOW` replace `MCP_WATCH_STEPS`, `MCP_WATCH_WINDOW`); one read per finished turn and per window focus. `McpViewRead.nextInMs` keeps its meaning.
- `server_view` (`A/stream/extensions.rs:375`): `endpoint` = `{program, script?, args?: string[], argCount}` or `{origin}`. `args` only when **all** arguments are safe; else the UI shows program, script and the count of the other arguments (`argCount` does not count the script). Safe: a flag `^--?[A-Za-z][A-Za-z0-9-]{0,40}$`; an integer of at most 5 digits; the first positional (script base name with a known extension, or a package spec `^(@?[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~-]+)?$`, 80 characters). Never safe: contains `=`; follows a flag whose name is `secret_name`; `secret_shape` value; any further positional. `script` = the first positional's base name (interpreters `node`, `python`, `pwsh`, `powershell`, `npx`, `uvx`, `bun`, `deno`, `cmd`, `sh`, `bash`).
- `secrets()` (:287) skips safe arguments, so "port 4110 is already in use" survives.
- `failure`: `{exitCode?, reason}` from the scrubbed error (`exit(ed)?( with)?( code)? (\d{1,5})`; reason = last meaningful line without `MCP error -NNNNN:`; 300 characters).
- `connectedAt`, `startedInMs`: merged in `mcp_answered`: a row connected in the previous answer keeps its values; a new connection gets `connectedAt = now` (init's `ts` when init already said connected) and `startedInMs = now - processStart` (or `- click` after Reconnect) only when the same process reported it pending before. Equality check for `mcpStatusChanged` runs after the merge.
- Known servers: each answer updates the cache of 6.10 (`profile.knownServers.<id>`).

### 6.3 Init, context report, settings

- `loaded_plugins` (:81): keep `id` = init `source` (`name@marketplace`), `marketplace`; drop entries of `@builtin`; `path` stays.
- `A/stream/usage.rs`: keep `path` and `pluginId` of `skills.skillFrontmatter[]` and `agents[]` (both were dropped; test :292 changes).
- `effective_settings`: add `sources`: the names only of `get_settings.sources[].source` mapped to `account | project | local | organization | chat` (never `settings`, which holds env values).

### 6.4 Choices and "Turn off here"

- `C/extensions.rs`: `ExtensionChoices { plugins_off: BTreeSet<String>, skills_off: BTreeSet<String>, servers_off: BTreeMap<String, bool> }`; `ExtensionChange { Plugin{id, off} | Skill{name, off} | Server{name, off} }`. No reader of an older stored shape (plan R20): a stored value of another shape reads as no choices.
- `A/choices.rs`: writes `enabledPlugins{id:false}`, `skillOverrides{name:"off"}`, `deniedMcpServers`, `disabledMcpjsonServers`; no `true` entries except the bridge's; no `plugin list` at launch.
- `A/structured/choices.rs` keeps `choose` (records, emits `extensionChoicesChanged`); a plain skill also goes live with `apply_flag_settings {skillOverrides}` (existing); servers and plugins only set the pending state. `reload_extensions(plugins)` stays for "Reload".
- `restart_for_bypass` (`A/structured/bypass.rs:107`, called at `lifecycle.rs:1305`) becomes `restart_if_needed`: when the process is idle (`close_facts().may_close()`) and bypass differs, or the launched choices differ, or the account's tools epoch moved, it closes and relaunches before the user's message. One transcript notice, code `toolsRestart`: "Claude Code restarts with the changed tools. {APPROVALS_ASKED_AGAIN}". A busy process takes the message; the restart waits for a later one. Nothing restarts without the user's message.
- `session_mcp_enable(sessionId, server)`: `mcp_toggle {enabled: true}` for a server the CLI reports as `disabled`; the disabling call is gone, because the CLI records a toggle per project in its own state file (documented), so it was never "here".
- Tools epoch: `ClaudeAdapter::tools_epoch(profile)` (in memory, bumped by 6.10 writes for servers and plugins); the process stores the value it was launched with.

### 6.5 `session_context_files`

`A/hooks_config.rs` (new) + reuse of `extfiles`, `trust::read_settings`, `project_layers`. Reads: account `settings.json`, the chat folder's `.claude\settings.json` and `settings.local.json`, managed sources (`policy`), and `hooks/hooks.json` + `.claude-plugin/plugin.json` of loaded plugins (paths from the latest init; inside the account's or the project's folders, no links, 1 MiB each, 300 files).

```rust
pub struct ContextFiles { hooks: Vec<HookView>, skills_off: Vec<NamedScope>, plugins: Vec<PluginInfo>,
    all_hooks_off: Option<NamedScope>, problems: Vec<FileProblem> }
pub struct HookView { id: String, event: String, matcher: Option<String>, label: String, kind: HookKind,
    arg_count: u32, scope: ToolScope, file: String /* display path */ }
pub struct PluginInfo { id: String, version: Option<String>, from: Option<String> }
pub struct NamedScope { name: String, scope: ToolScope }
pub struct FileProblem { file: String /* display path */, scope: ToolScope, code: String, line: Option<u32> }
pub enum HookKind { Command, Http, McpTool, Prompt, Agent, Other }
```

`all_hooks_off`: `disableAllHooks: true` of the account's own file or of a managed source; a project's or local file's `true` is overridden by the launch (a repository must not switch the bridge off) and is not reported. `id` = hash of (file, event, group index, handler index, label). The label never contains arguments; `extfiles::program_name` (:322) is replaced by `script_label` (skips interpreters and their flags; `TOKEN=x run` gives the program after the assignment is dropped). All text cleaned and capped. Budget 150 ms typical, 2 s hard.

### 6.6 Instructions: `context_open_file`

`context_open_file(sessionId, path) -> { rootId, rel }`. The path must be in the latest context report of this chat (memory file, skill path) (`notReported` otherwise). Inside a known root: that root. Else a read-only file root (`Workspace::add_root` with `RootKind::Pick`, as `ws_pick_file` does; links refused, deny rules apply; profile `CLAUDE.md`, `rules/**`, `skills/**`, `commands/**`, `agents/**` get a deny exemption, 6.11). Errors: `notFound`, `denied`, `notReported`.

### 6.7 `session_wake`

`session_wake(sessionId)`: launches the chat's process without a message (`ensure_running`), `UserAction::clicked("session_wake")`. Same refusals as a send (`trustRequired` → the existing trust dialog resumes the wake, `chatIdentityChanged`, `policyBlocked`, `signedOut`, `cliMissing`, `backgroundWork`). Idle exit rules unchanged.

### 6.8 Safe settings writer (`A/settings_edit.rs`, `A/json_edit.rs`) — ADR (number at merge)

Allowed targets: account `settings.json` (its config dir), a known project's `.claude\settings.json` and `.claude\settings.local.json`. Never: managed files, `.claude.json`, `.credentials.json`, any brief §3.2 name, `.mcp.json` (the CLI's `mcp add|remove` writes it).

Typed operations only (no raw JSON from the UI):

```rust
pub enum SettingsOp {
  RemoveRule { list: RuleList, index: usize, raw: String }, InsertRule { list: RuleList, index: usize, raw: String },
  SkillOverride { name: String, off: bool }, DenyServer { name: String, off: bool }, DisableProjectServer { name: String, off: bool },
  TakeHook { id: HookRef } /* returns the entry */, PutHook { at: HookPlace, entry: HookEntry }, ReplaceHook { id: HookRef, entry: HookEntry },
}
pub fn apply(&self, file: &SettingsFile, etag: &str, op: SettingsOp) -> Result<Applied { etag, undo: Option<SettingsOp> }, SettingsError>
```

- Read: hold the folder chain without following links (a narrow `pub(crate)`-style API exported by `monolith-workspace`: `held::open(root, rel) -> HeldFile`, `HeldFile::replace(bytes)`), ≤ 1 MiB, UTF-8 (BOM kept), strict JSON, depth ≤ 64, duplicate keys refused, `etag` = sha256 of the bytes.
- Edit: span-based (`json_edit`): only the bytes of the entry and its separator change; indentation, key order, newlines, final newline stay (`serde_json` has no `preserve_order`, so nothing is re-serialized). An emptied permission list stays `[]`; `deniedMcpServers`, `disabledMcpjsonServers` and `skillOverrides` lose their key when the operation empties them, so off and on again gives the same file; a missing parent object is inserted with the file's indent. Verify: parse old and new, apply the operation to the old value, compare; on a difference nothing is written (`settingsVerify`).
- Write: temp file in the same folder (`CREATE_NEW`), flush, re-check the etag, `ReplaceFileW` (ACL kept). Missing `settings.local.json`: created with `{}` + the entry, `.claude` created when missing, and `.claude/settings.local.json` is appended to the repository's `info/exclude` when Git does not ignore it yet (the CLI does this only when it creates the file itself).
- No backups and no copies of the file (it may hold `env` secrets). Undo is the inverse operation on the removed entry only, held in memory by the desktop for the page's life.
- Errors (`SettingsError`, camelCase codes): `settingsChanged`, `settingsInvalid {line}`, `settingsDuplicate`, `settingsTooLarge`, `settingsReadOnly`, `settingsLink`, `settingsBusy`, `settingsVerify`, `managed`, `notFound`, `ownSetup`, `denied`.
- One async mutex per path; for the account's file also the profile's CLI lock.
- Trust. Permission rules, `skillOverrides` and `deniedMcpServers` are not in the fingerprint (`A/trust.rs`); hooks, `disabledMcpjsonServers`, `enabledPlugins`, `.mcp.json` and skill files are. `T/trust.rs::rebase_after_own_edit(project, before, expected)`: when the stored fingerprint matched before one of Monolith's own project writes (6.8 operations, skill create/import/remove, plugin and MCP commands of Tools), the new one is recorded if the two `TrustReport`s differ only in the expected items (that hook, server, plugin or skill); in every other case nothing is recorded and the trust dialog asks as today. Worktree and session records are not touched.
- Emits app event `tools-changed {profileId, projectId?}` (no content).

### 6.9 Permissions

`A/rules.rs`: `list(profile, projects) -> RulesView`, from files and `policy::managed_rules()` (new accessor over the existing managed sources).

```rust
pub struct RuleRow { file: RuleFile /* user | project{id} | local{id} | managed{index} */, list: RuleBehavior, index: u32, raw: String,
    scope: ToolScope, place: String /* display path */, etag: String, locked: bool, in_effect: bool }
pub struct RulesView { rows: Vec<RuleRow>, problems: Vec<FileProblem>, managed_only: bool, truncated: bool }  // ≤ 2,000 rows
```

### 6.10 Tools

`C/tools.rs` + `A/tools.rs`:

```rust
pub enum ToolGroup { Server, Skill, Plugin, Hook }
pub struct ToolScope { kind: user|project|local|managed|account, project_id: Option<ProjectId>, label: String }
pub struct ToolRow { id: String, group: ToolGroup, name: String, scope: ToolScope, on: bool,
    locked: Option<Lock /* managed | policy | synced */>, menu: Vec<ToolMenu>, needs_sign_in: bool, etag: Option<String> }
pub struct ToolsView { rows: Vec<ToolRow>, problems: Vec<FileProblem>, servers_checked_at: Option<Timestamp> }
```

- **Servers.** `.mcp.json` of each project from the file (names only are kept; values dropped unread). Account-scope, local-scope and connector servers: cache `profile.knownServers.<id>` in the settings KV (goes with the account, AS 6.4): `[{name, scope, source, projectId, transport, needsAuth, seenAt}]`, at most 200, names only; filled by every chat's `mcp_status`, by the probe ("Check"), by Add and Remove outcomes. `.claude.json` is never read. A project's `local` servers are keyed by that project. Switch state = absent from `deniedMcpServers` / `disabledMcpjsonServers` (both documented for any settings file; denied entries of all files merge and reach connectors and plugin servers by name).
- **Plugins.** `enabledPlugins` maps of the three layers (the CLI writes an entry there on install, enable and disable; a synced plugin appears once its entry `name@synced` exists). Switch runs `plugin enable|disable` (no review: fixed command, the click says it), Remove and Update keep their plan.
- **Skills.** `extfiles` folders and files; `SKILL.md` path kept for Edit. Switch by `skillOverrides`.
- **Hooks, parking.** The CLI cannot disable one hook, so "off" takes the entry out of its file (`TakeHook`) and stores it in table `parked_hooks`; "on" puts it back at its place (same event and matcher group; a new group when that is gone). The removed source text is kept verbatim (the outermost object that became empty: handler, group or event), so off and on again is byte-identical when nothing else changed. Rows of parked hooks are listed with the switch off. An entry that contains a credential-shaped value (`secret_shape`) is not parked: `hookHoldsKey` ("This hook has a key in it. Edit its file."). If the put-back fails the entry stays parked.
- **Skills create/import/remove** `A/skills_admin.rs`: names `is_skill_name`; no links; caps of 2.8; Remove = Recycle Bin through the existing trash call.

### 6.11 IPC

| Command | Args | Result | Notes |
|---|---|---|---|
| `session_extensions_view` | sessionId, opened | `McpRead {asked, nextInMs}` | as today, new schedule |
| `session_usage_view` | sessionId | | as today |
| `session_context_files` | sessionId | `ContextFiles` | file reads only |
| `context_open_file` | sessionId, path | `{rootId, rel}` | 6.6 |
| `session_wake` | sessionId | | 6.7 |
| `session_extensions_choose` | sessionId, change | `ChoiceAnswer {choices, pending}` | three kinds |
| `session_extensions_reload` | sessionId, `plugins` | | |
| `session_mcp_reconnect`, `session_mcp_sign_in` | as today | | |
| `session_mcp_enable` | sessionId, server | `McpRead` | only a server reported `disabled`; `policyLocked`, `unknownServer`, `notRunning` |
| `tools_open` | profileId | `ToolsView` | no process |
| `tools_set` | profileId, rowId, on, etag?, ownSetupConfirmed | `ToolRow` | file op or plugin command |
| `tools_remove` | profileId, rowId, etag?, keepData?, ownSetupConfirmed | `ToolsView` | skills, hooks; servers and plugins go through their plans |
| `tools_hook_read` / `tools_hook_save` | profileId, rowId? , draft | `HookDraft` / `ToolRow` | command hooks |
| `tools_skill_create` / `tools_skill_import` | profileId, scope, name, description / (folder picker in the backend) | `{rootId, rel}` / `ToolRow` | |
| `tools_show_file` | profileId, file ref | `{rootId, rel}` or nothing | a project's file: where the editor opens it; the account's file: revealed in Explorer |
| `library_lists`, `library_preview`, `library_run`, `library_options(_save)`, `library_mcp_probe`, `library_mcp_plan`, `_add`, `_remove_plan`, `_remove`, `_sign_in`, `registries_list`, `registry_set`, `_add`, `_remove`, `_search` | as today | | `library_run` without the reload question |
| `permission_rules_list` | profileId | `RulesView` | |
| `permission_rule_remove` | profileId, RuleRef {file, list, index, raw, etag} , ownSetupConfirmed | `{etag, undo: RuleRef}` | |
| `permission_rule_restore` | profileId, undo, etag | `{etag}` | the page's Undo |

Errors beyond those of 6.8: `trustRequired`, `ownSetup`, `policyLocked`, `unknownRow` (the row is gone: the page reads again), `cli {code, message}` (cleaned CLI text), `hookHoldsKey`, `signedOut`, `cliMissing`, `busy`.

All writing commands create `UserAction::clicked(<command>)` in their handler and join the guarded list (`T/sessions/mod.rs:406`): `.settings.apply(`, `.adapter.tools_set(`, `.adapter.skills_admin(`, `.chat.wake(`. `ipc/acl_commands.rs` lists them; bindings are regenerated. The test `no_app_command_writes_a_permission_rule` becomes `only_the_settings_page_removes_rules` and pins the new list.

Deny rules (`T/workspace/mod.rs:46 deny_spec`): the data root stays denied except `worktrees` and, new, `profiles/<id>/claude/{skills,commands,agents,rules}/**` and `profiles/<id>/claude/CLAUDE.md` (readable and writable from the editor; settings files stay denied there).

### 6.12 Storage

- Table file `migrations/0008_parked_hooks.sql` (it only creates the table; plan R20): `parked_hooks(id, profile_id, project_id, file IN ('user','project','local'), event, matcher, label, kind, entry, state IN ('parking','parked','returning'), parked_at) STRICT`: the account's own file's hooks go with the account, a project's stay until Monolith has put them back; `state` says where a change stood if the app ended during it.
- `Store::cap_kind`. No change of `events`.
- KV: `profile.knownServers.<id>`; the view state is in SH's layout record.

### 6.13 Provider-neutral port and Codex

The UI reads core events and the IPC above. PC names two traits for what is not a chat: `AccountTools` (open, set, remove, add plans, probe, sign-in, plugin lists and options, skills, hooks) and `AccountRules` (list, remove, restore); Claude implements them with 6.8 to 6.10, the IPC dispatches by the account's `providerId`, and a missing capability (`mcp`, `skills`, `plugins`, `hooks`, `permissionRules`, `mcpReconnect`, `contextBreakdown`, `compact`) hides its control or group. The `Chat` trait of PC 1.1 changes by: out `mcp_toggle`, `permission_rules`, `restart_for_choices`, `reload_extensions` except plugins; in `wake(&UserAction)`, `mcp_enable(&UserAction, server)`, `report_paths()`. For the Codex app-server: `mcpServerStatus/list`, `mcpServer/startupStatus/updated` → `mcpStatusChanged`; `mcpServer/oauthLogin` → sign-in; `skills/list`, `skills/changed`, `skills/config/write`; `hooks/list`, `hook/started|completed` → `hookRun`; `plugin/installed|install|uninstall`, `marketplace/*`; `thread/tokenUsage/updated` → Used and Tokens by model; `thread/compact/start` → Compact now (no focus field); `config/value/write` for switches; rules of the account's own `CODEX_HOME` (`prefix_rule` allow/prompt/forbidden → Allow/Ask/Deny; only whole statements are removed). Groups a provider cannot list are not shown (Codex: Agents, Where it goes). The account select lists both; texts name the provider's CLI as data.

### 6.14 Safety that stays

No vendor credential file, token or `.claude.json` is read; env and header **values** never leave `server_view`; rule, hook, server and skill texts are hostile: cleaned, capped, rendered as text; nothing from a bridge, a hook or the agent reaches a writing command (window IPC only, trusted click, gate on destructive ones); managed sources are read only; no account switch is offered anywhere here; writes to the adopted default login ask first.

### 6.15 Tests

- Core: choices conversion; rule and tool types; persistence rows of the two new kinds.
- Adapter: `hooks.rs` (pairing, caps, blocked, no output kept, bridge frames), `extensions.rs` (safe args table incl. secrets after flags, failure parse, since/startedIn merge), launch watch schedule and budget, `hooks_config` (layers, matchers, plugin hooks, links refused), `json_edit` (property test: random documents × ops, formatting preserved, verify catches), `settings_edit` (BOM, CRLF, read-only, link, changed, duplicate keys, 1 MiB, own-setup), `rules`, `tools`; desktop: `rebase_after_own_edit` (expected item only, foreign change beside it, no record before).
- Runtime tests (fake-claude): launch with no pending server writes exactly one `mcp_status`, with one pending at most 24 and none after 30 s; five turns with a closed panel write none; view schedule; "Turn off here" → next message relaunches with `deniedMcpServers` and one notice; busy chat does not restart; hook frames arrive and are capped; wake; rules removed by hand in a file are seen by the CLI's next call (fake reloads settings).
- fake-claude: `hook_name` = `event:<matcher value>` like the real CLI (today `event:source`, `print.rs:230`), `--include-hook-events` gating, pending-for-N-ms servers, settings reload.
- Vitest: models, describe table (40 rules), log projector on fixtures, reads schedule, tools store (switch failure puts back, own-setup once), permissions store (remove, undo, changed), Add state machine; scans: no `t()` key unused, no font below 12 px, no write outside click handlers.
- Snapshots: the scenarios of section 5 against `screens/{dark,light}/<id>.png` (boxes within 2 px, colours exact).

---

## 7. Shared files and landing order

| Hot spot | With whom | Rule |
|---|---|---|
| `D/stores/ui.svelte.ts`, `layout.svelte.ts`, `components/shell/registry.ts` (`PANELS`) | SH | SH-1, SH-2 land first; CT-1 replaces the one `context` line |
| `D/components/settings/sections.ts` (`SETTINGS`), `lib/settings/index.ts` | AS | one line each for `tools` and `permissions`, plus search rows |
| `AccountSelect`, `SettingsPage` | AS | used; until AS-2 has `AccountSelect` a DS `Select` with `AccountAvatar` as `leading` |
| DS primitives | DS | nothing new is asked; `KeyValues` is built here inside `DetailRow` |
| `D/components/{composer,statusbar,accounts}/slots.ts`, `layout/ChatTab.svelte`, `chat/panel/tabs.ts` | CH, SH, AS | whoever removes the last entry deletes the file |
| `D/components/cards/*` | CH-2 | "View rules…" |
| `D/chat/events/{index,lifecycle,conversation,options,extensions,usage}.ts`, `chat/timeline.svelte.ts`, `stores/sessions.svelte.ts`, `stores/index.ts` | CH-1 (structure), AI-1 (tokens) | small additive hunks; new parser file `events/hooks.ts` |
| `D/chat/usage.ts` | AS (limits), CH (context left) | one function for "context left"; the rest of this area moves to `D/context/usage.ts` |
| `D/runtime/{ports,ipc,types}.ts`, `D/ipc/bindings.ts` (generated) | all | regenerate at merge, never by hand |
| `T/ipc.rs`, `T/ipc/acl_commands.rs`, `T/sessions/mod.rs:407` guard list | all Rust areas | append in own block |
| `C/events.rs` persistence table | AI, PC | two rows |
| `A/structured/{mod,control,lifecycle,init,bypass,choices}.rs`, `A/stream/{mod,system,extensions,usage}.rs` | CH, AI-1, AS-3, PC (kit extraction, `Chat` trait) | CT-1 and CT-2 land before or after the extraction, never during; one owner per file at a time |
| `T/{extensions,library,mcp_library,registry}.rs`, `C/{library,mcp_library,extensions,permissions}.rs` | PC (behind `AccountTools`, `AccountRules`) | CT-3 and CT-4 write them behind the traits when PC-1 is in, else PC moves them |
| `A/plugin.rs` settings keys + `scripts/lib/MonolithDev.psm1` | AS, browser | together in one commit |
| `crates/monolith-store/src/migrations/mod.rs` | AS, Git profiles, browser | the lead renumbers |
| `T/workspace/mod.rs` deny rules, `monolith-workspace` write API | files | files-editor makes settings files `Guarded` (Ctrl+S only); the writer of 6.8 does not go through it; one commit for the deny exemption and `held` |
| `T/trust.rs`, `A/trust.rs` | CH (`fingerprint_equal`), AS ("Stop trusting") | additive (`rebase_after_own_edit`) |
| `crates/fake-claude` | all | additive knobs |
| `dev/mocks/reference.ts`, `scripts/ui/*` | SH | own files; one line each |
| docs: `extensions.md`, `permissions.md`, `policy.md`, `chat-structured.md` §2 table, brief §9.8, ADR 0009, 0021, 0024 amendments, new ADR "Monolith edits settings files on a click" | lead | with the package that changes behaviour |

Order: DS-1 → DS-2, DS-3, SH-1, AI-1 → SH-2, AS-1 → **CT-2 backend** and **CT-3** (Rust may start right after DS-1) → **CT-1** → **CT-2 UI** → **CT-4**.

### 7.1 Differences from the siblings

| With | Difference | Why |
|---|---|---|
| DS `CardList` "an empty group is not shown" | Context, Tools and Permissions show empty groups with their word | "Nothing hides itself" (lead's ruling) |
| DS 2.11 `ctx` | skills, hooks and plugins open a `DetailRow` too | the reason of a failure and the last run have no other place |
| AI `kTokens1` | values under 1,000 read `0.4k` in "Where it goes" | as drawn |
| SH 2.6 mark | `needsYou` wins over `failed` | two tones, one dot |
| PC 2.1 "Settings › Permissions hides the account" | the account is left out of that page's select only | Tools still lists it |

### 7.2 What was built differently (CT-1 to CT-4, quality round)

These win over the sections above; the reports of the packages say why.

| Where | What is true |
|---|---|
| 2.1 Skills | ordered by name inside each source (the picture shows `pdf` before `code-review`); a skill's tokens are those of its list entry only |
| 2.1 Plugins | a plugin known only by its name (no `name@marketplace` reported) offers Reload, not "Turn off here" |
| 2.6 Log | more than 200 rows are drawn in chunks the browser skips off screen (`content-visibility`), not a windowed list; the restarts the conversation shows (`toolsRestart`, `bypassRestart`) are not notice rows (their Stopped and Started rows are) |
| 2.8 Add, MCP server | the primary reads "Search" while the field holds search words and "Review" once the form is filled; nothing that reads as a command line or a key is sent to a registry |
| 2.7, 2.9 file problems | an unreadable settings file stands in a card of its own above the groups (one file holds entries of every group), with "Open" or "Show in folder" |
| 2.9 rows | a rule's tooltip is the rule as written and its file, a line each; rules are read verbatim up to 4,000 characters and only forms whose meaning the words keep are read (`describe.ts`) |
| 2.7 Options | the plugin options dialog is DS `Dialog md` (500 px); the design system has no 480 |
| 2.5, 2.8, 2.11 dialogs | a dialog that asks puts the focus on its safe button; a form starts at its first control (Compact in "Focus on", Add in its kinds, a plugin's Options in its first field). Add is a steady dialog: centred as it opens, then its top stays while the kind, the search and the results change, and it rises only as far as content that no longer fits needs |
| 6.1 `hookRun` | carries `order` (the run's start in its process) for the attribution of parallel runs; `ElicitationResult` frames are the user's (Monolith registers no such hook) |
| 6.2 safe arguments | stricter: positionals only for interpreters and package runners, `cmd /c` read through |
| 6.5 types | `ContextHook` (the name `HookView` was taken), `PluginInfo.name`, `ContextFiles.serversOff`, `ToolScope` with a `plugin` kind; the panel's unreadable file is `ContextFileProblem` |
| 6.8 new entries | a hook made by the form is written in the file's own manner, its `type` first; an edited command changes the bytes of that value and nothing else |
| 6.11 IPC | `permission_rule_restore(profileId, undo, ownSetupConfirmed)`: `undo` is the name of a removal the core kept in this run (`rule-<n>`), never a rule from the page; it answers `{before, etag, index}`. `session_extensions_reload` takes no argument, `session_mcp_enable` takes `ownSetupConfirmed`; Tools adds `tools_open_file` and `tools_server_read`. The guarded calls are `settings_files::edit(`, `.adapter.ext_change(`, `.park_hook(` and `skills_admin::{create,import,remove}(` |
| 6.12 KV | the registries' keys stay; nothing reads or deletes `library.officialOffered.*` (R20) |

---

## 8. Work packages

**CT-1 Context panel: Loaded and Usage** (L, Rust; about +3,600 / -3,100 lines). Scope: 2.0 to 2.5, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7; deletions of the Extensions tab, chip, summary, ring, effort line, Usage tab, SessionDetails. Needs: DS-3, SH-2, AI-1 (tokens).
Accept: `ref:ctx ctxm ctxe ctxu` pass `sizes.mjs` and match in both themes; a server that starts in 2 s (fake) shows "started in 2.0 s" ± 0.5 and `since`; failed server shows exit code and reason, with a safe port argument visible and a secret argument not (test fixture); "Turn off here" survives an app restart and applies with one restart at the next message; sign-in inline works against the fake (browser, cancel, failure, console); every group has loading, empty, error; a stopped chat shows last known + Start; Compact sends `/compact`; panel closed = zero control requests in five turns; keyboard walk; both themes.

**CT-2 Hook events and Log** (M, Rust; about +1,300). Scope: 6.1, 2.6, hook rows and details of 2.1, `contextMark` for hooks. Backend half is independent (after DS-1); UI half needs CT-1's frame and DS-3 (`LogRow`, `Chips`).
Accept: hook frames stored without output (grep of the event log in a runtime test), caps hold (1,200 runs → 1,000), failed hook marks row, group and button, `ctxl` matches, Problems filter, Copy, 2,000-row cap, sticky scroll, log of a reopened chat equals the live one except transient "Why".

**CT-3 Settings writer and Permissions** (L, Rust; about +3,000 / -1,700). Scope: 6.8, 6.9, 2.9, 2.10 (accessor, disabled controls), deletions of the read-only rules path. Needs: AS-1 (window), AS-2 (`AccountSelect`, with the fallback of 7); the writer needs nothing.
Accept: property tests; a 400-line settings file with comments-free custom formatting changes by exactly one line; concurrent change → `settingsChanged`, nothing written; links, read-only, managed refused; removing a rule never re-asks trust; Undo restores byte-identical text; works with no chat and signed-out account; `ref:sperm` matches; organization rules are listed and cannot be removed.

**CT-4 Settings, Tools and Add** (XL, Rust; about +4,800 / -4,600). Scope: 2.7, 2.8, 6.10, remaining deletions (library components, stores, IPC, i18n), fake-claude. Needs: CT-3, AS-1, FE-1 (file tab, guarded files) and FE-3 (Ctrl+S on guarded files); PC's kit first or after, not during.
Split for two people if needed: 4a rows, switches, remove (L); 4b Add dialog, edit, plugin options (L).
Accept: each switch writes exactly its key (file diff tests) and the fake CLI honours it on the next launch; hook off then on leaves the file byte-identical; the trust dialog does not come back after Monolith's own hook, server, plugin or skill change and does after a foreign change in the same folder; Add server by paste, by hand and from a registry; secrets never on a command line (existing test kept); plugin install with declared command asks twice; skill create opens the editor; unknown servers "Check"; own-setup asked once per run; `ref:stools` and the Add scenes; no reference to `library.` or `mcp.` keys left; `pnpm check`, `cargo test`, gate green.

---

## 9. Bugs and risks

Bugs found (verify by test when touched):

1. `A/plugin.rs:716`: the generated settings set `disableAllHooks: false` whenever the bridge is on, which also overrides the **user's own** `disableAllHooks: true`. Fix in CT-1: leave the key out when the account's own file turns hooks off (then no elicitation route, as with policy `noHookRoute`).
2. `A/stream/extensions.rs:287` `secrets()`: every argument of 4+ characters is scrubbed from errors, so "port 4110" reads "port …". Fixed by 6.2.
3. `A/structured/choices.rs:38` `MCP_TOGGLE_LIVE = true`: the CLI records a toggle per project in its own state file (documented under "Disable a server without removing it"), so a chat's switch changed every chat of the project, terminal sessions included, and stayed. Gone; `session_mcp_enable` undoes what it left behind.
4. `D/chat/events/conversation.ts:214`: `turnCompleted.modelUsage` is never parsed (fixed by AI-1).
5. `A/stream/extensions.rs:81`: init's plugin `source` (id) is dropped, so a loaded plugin cannot be matched to its settings entry.
6. `A/extfiles.rs:322` `program_name` names the interpreter (`powershell.exe`) for every script hook.
7. `D/components/permissions/PermissionsSection.svelte`: empty unless a chat runs; picks a chat instead of an account.
8. `D/components/layout/ContextPanel.svelte:46-54` (audit list, the only entry of this area; re-read, still true): a click on the open tab folds the section. Goes with SH-2.
9. `A/stream/usage.rs:292` drops the path of skills and agents, so nothing could be opened.
10. `fake-claude/src/print.rs:230` hook names differ from the real CLI's.
11. Sub-12 px text in almost every component of the area (`text-[11px]`, `[11.5px]`, `eyebrow`): gone with the rewrite; a scan test keeps it so.
12. Brief line 566 and `policy.change` ("Monolith never edits these settings") contradict the order; amended by the ADR of 6.8.

Risks and spikes (each logged in `docs/research/spikes.md`, real CLI only through `scripts/clean-env.ps1`):

- S1 hook attribution: order of `hook_started` for several handlers of one matcher; `hook_name` forms for events without a matcher.
- S2 `mcp_status` timing: whether servers are still `pending` right after `initialize` in stream-json mode. If not, "started in" is simply absent.
- S3 hot reload: whether a running CLI applies `skillOverrides` and `deniedMcpServers` edits of settings files; if it does not apply skills either, skill changes bump the tools epoch too.
- S4 commands folder names and `skillOverrides`; a command row without effect gets no switch.
- S5 `plugin enable|disable --scope local` writes where the rows read it.
- Removing a Deny or Ask rule widens what the agent may do: one click, visible Undo, no batch removal, no removal from any other place.
- Own edits of what runs change the trust fingerprint (6.8: re-recorded only when nothing else changed) and, in a shared `settings.json` or `.mcp.json`, the repository (it shows in Changes; intended).
- `settings.local.json` created by us is not ignored by Git until 6.8's exclude entry; a linked worktree has its own `.claude` folder on Windows, so local rules of the main folder do not apply there (title says the file).
- Restart at the next message ends session approvals and MCP processes: the notice says so; never while background work runs.
- The file can be rewritten by the CLI between our etag check and the replace (milliseconds); the CLI's own write would be lost. Mitigation: re-check right before `ReplaceFileW`; the per-profile CLI lock.
- A settings edit by Monolith fires the user's own `ConfigChange` hooks in running sessions of that account or project (documented); nothing to do, but the Log shows them.
- `parked_hooks` holds hook commands in Monolith's database (same exposure as the settings file); the credential check refuses the obvious cases.
- The launch watch adds up to 24 read-only requests per launch; budgeted, cancelled on exit, no PTY write, no effect on idle exit.
- Known servers can be stale when the user adds servers in a terminal; the next chat start or "Check" corrects it.
- `get_context_usage` and `mcp_status` shapes are the SDK's; every field stays optional and a missing one hides its row.
- A chat that moves to another account (AS-3) keeps its choices; names the new account does not have are ignored by the CLI (a deny entry without a match). The tools epoch and the known servers are per account.
- Migration numbers collide with three other areas.
- `providers-codex.md` had no section 6 when this file was closed: the shape of `AccountTools` and `AccountRules` is proposed in 6.13 and settled there.

---

## 10. Corrections to the pictures, and open points

Corrections made: log chips are sticky; a skill's body tokens are not shown (no source); skills beyond eight sit behind "Show all"; the button mark is red when nothing needs the user and something failed (SH agrees); hooks, skills and plugins expand like servers; "Manage tools" is the only way to settings (no per-row "Manage").

Open, with the default this spec builds:

1. Hook switches park the entry in Monolith's database (the CLI has no per-hook switch).
2. "Turn off here" applies through a restart at the next message.
3. Own-setup question once per account per app run.
4. Server Edit asks for values again (Monolith never reads them back).
5. Per-chat agents, connectors and output style switches are removed.
