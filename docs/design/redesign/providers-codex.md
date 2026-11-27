# Redesign: agent providers and Codex

**Postponed** (user, 2026-11-25; plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)). Nothing of this file is built: there is no provider registry or kit, no Codex adapter, fake, tile, row or setting, and every chat runs on `monolith-adapter-claude` directly. pc-1's unfinished work is on the branch `keep/pc-1-codex`. This file stays as the plan for when Codex is wanted; its file map is of `main` at b6edab5 and must be checked again then. The other specs' lines that name PC, the provider kit or Codex describe nothing that is built.

Area: a registry of agent providers in the core and the shell, the Claude adapter behind it, a real Codex adapter beside it (app-server over stdio), program detection, the sign-in of any provider, limits, models, modes, approvals and tools per provider. In the sibling specs this document is PC.

Screens: `new`, `acc`, `slink`, `sai`, `work`. Codex chats use the same chat UI as Claude chats. The account chip and menu, linking, the Settings window, "Continue in" and the hand-off belong to `accounts-settings.md`; transcript, composer and cards to `chat.md`; Agents and Inbox to `agents-inbox.md`; Context, Tools and Permissions to `context-tools.md`; the frame, Search and first start to `shell.md`; the Git environment of an account to `git-profiles.md`. This document is binding for what depends on the provider: the Rust traits, the events a provider emits, the words that name an agent, what each screen shows for Codex, and every state that only exists because there is more than one provider.

Sources: the design reference (a folder outside the repository: `index.html`, `screens/`, `html/`, `mock.css`, `tokens.json`, `icons.json`, `prototype.html`), the code of `main` at b6edab5 (after the rename), `docs/brief.md` §6.3 and Appendix C, `docs/design/{chat-structured,activity,accounts,policy,permissions}.md`. Paths: `crates/…` from the root; `src-tauri/` = `apps/desktop/src-tauri/src/`; `lib/` = `apps/desktop/src/lib/`. Line numbers are of 24 November 2026.

How Codex was studied: two local builds of `codex.exe` (the VS Code extension bundles, `codex-cli 0.171.0-alpha.13.2` and `0.171.0-alpha.13`), run only with an isolated `CODEX_HOME` in a temporary folder: `--version`, `--help`, `app-server --help`, `app-server generate-json-schema|generate-ts` (with and without `--experimental`), `login --help`, `exec --help`, `mcp --help`, `sandbox --help`. Both builds generate the identical schema (113 stable and 192 experimental client methods, 89 notifications, 10 server requests). No app-server was started, nothing was signed in, no OpenAI endpoint was called, `%USERPROFILE%\.codex` was not read. Statements marked **S** come from the schema, **B** from strings of the binary, **V** must be verified by the user-present spike (§8, PC-2).

Aligned with the sibling specs that existed when this one was closed: `accounts-settings.md` (AS), `chat.md` (CH), `agents-inbox.md` (AI), `context-tools.md` (CT), `git-profiles.md` (GP), `files-editor.md` (FE), `shell.md` (SH), `browser.md` (BR), `design-system.md` (DS). Their names are used here; 7.1 lists who builds what. Colours are token names of `tokens.json`, sizes CSS px at 1440 x 900, icons keys of `icons.json`.

Safety rules that stay: Monolith never reads, copies or parses a vendor's credentials or tokens; the vendor CLI runs unmodified; `TERM_PROGRAM=Monolith` and an honest `clientInfo`; accounts never rotate and no limit or error UI names another account; nothing an agent sends can approve anything; hostile text stays text. Lifted for this area: usage on the account menu rows, writing the CLI's own config and rules on a user's click.

---

## 1. Current state

### 1.1 Core and adapter crates

| File | LOC | What it is today | Verdict |
|---|---|---|---|
| `crates/monolith-core/src/adapter.rs` | 164 | `AgentAdapter` (provider, detect, auth_status, login_flow, list_sessions, start, resume, fork_into), `SessionHandle`, `StartSession`, `SendOutcome`, PTY handles | The shell bypasses `AgentAdapter` completely; it is implemented once (`adapter.rs:1362` `SharedAdapter`) and used in one test (`runtime-tests/tests/sessions.rs:422-425`) |
| `…/capabilities.rs` | 103 | `TransportKind {Pty, StreamJson, AppServer, Acp}`, `BillingSurface`, `Capabilities` (8 flags), `ProviderPolicy`, `ProviderInfo` | Extended (6.1) |
| `…/model.rs` | 612 | `Profile.provider_id`, `Session.provider_id`, `VendorSessionRef`, `ForkOrigin`, `ForkKind {Branch, Account}`, `pending_fork()` assumes an id Monolith assigned | Extended (6.1) |
| `…/events.rs` | 261 | `EventKind` with a persistence row per kind | One new transient kind |
| `…/interaction.rs` | 101 | `InteractionRequest/Option/Answer` | Payload conventions only |
| `…/paths.rs` | 111 | `profile_config_dir` = `profiles\<id>\claude` (`:73`) | `profile_home(id, provider)` |
| `…/policy.rs` | 295 | `PolicyView`, `PolicySourceKind`, `PolicyEffect` | One new source |
| `…/permissions.rs` | 105 | `PermissionRules` | One new source word |
| `…/library.rs`, `mcp_library.rs`, `extensions.rs` | 540, 1540, 343 | Library and MCP models; `library.rs:128-144` and `mcp_library.rs:33-36` carry Claude marketplace and reserved names | Owned by `context-tools.md` |
| `…/redact.rs` | 99 | Masks `Bearer`, `sk-ant-`, `token=`, URL queries (`:30-60`) | Bug 9.2 |
| `crates/monolith-adapter-claude/src` | 37,208 | Everything Claude: detection (`detect.rs` 644), environment (`env.rs` 970), profiles and sign-in (`profiles.rs` 342, `signin.rs` 548, `auth.rs` 537, `identity.rs` 224), policy 1711, trust 902+691+361, structured chats (`structured/*` ~8,500), stream mapping (`stream/*` ~6,700), attachments 705, library (`ext*.rs`, `mcp_*.rs` ~4,200), plugin generator 1604, bridge hub 354, runner 423, locks 280, platform 475, and the PTY chat (`session.rs` 1837, `gate.rs` 1008, parts of `mapper.rs` 1262 and `adapter.rs`) | Vendor-neutral parts move to `monolith-agent` (6.2); the PTY chat goes (§3) |
| `crates/fake-claude` | 19,592 with tests | Test double: `cli.rs`, `print.rs`, `chat/*` (stream-json, control requests, 25 prompt-word scenarios), `tui.rs`, `mcp_servers.rs`, `library.rs`, `knobs.rs` (every `FAKE_CLAUDE_*` documented), `tests/conformance.rs` (frames against real fixtures through the product mapper) | Pattern for fake-codex |
| `crates/runtime-tests` | 8,806 | `common/mod.rs` `Harness` (temp `MONOLITH_HOME`, bridge, fake-claude as `rt-fake-claude`), ~25 `structured_*.rs` | Gains `codex_*.rs` and the provider suite |
| `crates/monolith-store` | 2,922 | SQLite schema v4; `profiles.provider_id`, `sessions.provider_id` columns, domain structs as JSON `data` | No SQL migration needed here |
| `crates/monolith-browser/src/policy.rs` | — | `VENDOR_HOSTS` already has `openai.com`, `chatgpt.com`, `oaistatic.com`, `oaiusercontent.com` | Good |
| `crates/monolith-lsp-manager` | — | `catalog.rs:358-365` bans OpenAI and Anthropic hosts; `launch.rs:17-22` `REMOVE_PREFIXES` has no `CODEX_`, `OPENAI_` | Bug 9.3 |
| `crates/monolith-workspace` | — | `ops.rs:36,52`, `write.rs:179` know `.claude` and `.mcp.json` only | Bug 9.4 |

Public surface of the Claude adapter the shell calls (counts in `src-tauri`): `config()` 28, `ext_*` 18, `checklist` 8, `locks` 6, `account_config_dir` 4, `open_chat` 3, `cli_report` 3, `resume_target` 2, `logout` 2, `hub` 2, `detect_default_login` 2, and once or twice `login_process`, `login_command`, `check_sign_in`, `new_profile`, `default_profile`, `remove_profile_files`, `remove_login_runtime`, `spawn_terminal`, `cli_status`, `resolve_cli_blocking`, `installed_plugins`, `seed_cli_report`, `set_thinking_summaries`, `set_checklist`, `base_env`, `neutral_env`.

Methods of `ChatSession` the shell calls, i.e. the contract of the new `Chat` trait: `launch`, `wait_stopped`, `send_message(ChatMessage) -> SentMessage`, `close`, `close_facts`, `may_close`, `close_idle(&UserAction)`, `evict(&UserAction, &SessionId, Option<&str>)`, `set_context(Profile, Project, Option<String>)`, `is_running`, `state() -> &'static str`, `vendor_session`, `permission_mode`, `folders`/`set_folders`, `open_interactions`, `rename`, `send_now(item)`, `cancel_queued(&UserAction, item)`, `stop_task(&UserAction, task)`, `background(&UserAction, Option<tool>)`, `task_output(OutputTrigger, task)`, `set_model`, `set_permission_mode`, `apply_settings(effort, ultracode)`, `set_bypass_opt_in`, `view_reads(&ViewOpen)`, `check_plan_usage`, `mcp_view/mcp_toggle/mcp_reconnect/mcp_server/mcp_servers`, `permission_rules(&ViewOpen)`, `choose/reload_extensions/restart_for_choices/extension_choices`, plus `SessionHandle::{events, answer, interrupt, stop, terminate}`, and the free `end_all(chats, by, grace)` with `EXIT_GRACE` 2.5 s.

### 1.2 The desktop shell: every place that is tied to Claude

`src-tauri` is 28,021 lines; `monolith_adapter_claude` is named 107 times in 31 production files. `Runtime.adapter: Arc<ClaudeAdapter>` (`runtime.rs:167`, built at `:285` and `:323`), `LiveSession.chat: Arc<ChatSession>` (`sessions/mod.rs:68`).

| File:line | Hard-coded | Becomes |
|---|---|---|
| `runtime.rs:15-18, 167, 248, 264, 268, 285, 297, 323` | adapter, config, hub, identity, policy, environment | `providers: Arc<ProviderRegistry>`; the kit owns base environment, locks and identity salt; `ClaudeProvider::start(...)` owns hub and relay |
| `runtime.rs:38, 47, 343, 386` | `MONOLITH_DEV_CLAUDE_EXE`, `FAKE_CLAUDE_`, "fake-claude override", `is_fake_cli` | Table `DEV_FAKES` (provider, variable, file name, knob prefix); `check_cdp` asks that **every** provider's program is its fake |
| `runtime.rs:375-376` | `EXIT_GRACE`, `end_all` | `registry.shutdown(grace)` |
| `runtime.rs:469`, `profiles.rs:35`, `registry.rs:454`, `library.rs:173,335,366`, `lsp_manager.rs:514`, `trust.rs:24`, `worktrees.rs:27`, `sessions/mod.rs:19` | `session::now` | `monolith_agent::now` |
| `runtime.rs:606-607` (`cli_status`) | thinking flag, verified version | `providers_list` (6.6) |
| `profiles.rs:34-36, 108, 587, 665, 709, 725, 766` | identity, sign-in types, `set_checklist`, default login, `check_color`, "claude auth logout" in messages | kit types; messages take the provider's program name |
| `accounts.rs:20, 102, 357, 366, 370, 374` | `vendor`, `plan_word`, `claude --resume`, `CLAUDE_CONFIG_DIR` | `provider.resume_command(..)` (chat.md 6.4), `AccountPlan` from the provider |
| `attachments.rs:19` | attachment store helpers | `monolith_agent::attachments` |
| `extensions.rs:27-29, 349, 397, 400, 417-418, 473` | plugins, MCP login, `normalize_cwd`, own-setup check, `claudeai` connectors | Claude-only commands behind `AccountTools` (`context-tools.md`); until then refused with `notSupported` for other providers |
| `library.rs:21-23, 173, 335, 366`, `mcp_library.rs:19-21`, `registry.rs:25-26, 400, 454` | library, MCP CLI, registries | same |
| `git.rs:30, 170` | `normalize_cwd`, `CREDENTIAL_NAMES` | `registry.protected()` |
| `git.rs:481`, `worktrees.rs:362, 557` | `.claude\worktrees`, `settings.local.json` | stay: they describe Claude's own worktrees and project files; `provider == claude` guard |
| `worktrees.rs:26, 133` | `normalize_cwd`, `SKIP_PREFIXES` | `registry.protected()` |
| `lib.rs:155, 247`, `lsp_manager.rs:117`, `office.rs:126`, `external/freecad.rs:94`, `shells/tests.rs:55` | `env::user_default_environment`, ConPTY preference | `monolith_agent::env::user_default_environment`, `monolith_pty` |
| `policy.rs:19-21, ~152` | `policy`, `Version`, `normalize_cwd` | `provider.policy(profile, folder)`, `provider.policy_files(..)` |
| `quit.rs:17` | `end_all`, `UserAction`, `EXIT_GRACE` | kit |
| `terminals.rs:17` | `LoginProcess` | `Arc<dyn SignIn>` |
| `trust.rs:23-25, 147` | `trust::*`, `vendor::has_transcript` | `provider.inspect_trust`, `provider.resume_target` |
| `workspace/mod.rs:49, 53, 59, 62, 63, 65` | `.claude`, `CLAUDE_CONFIG_DIR`, `%APPDATA%\Anthropic`, `CREDENTIAL_NAMES`, `is_protected_entry`, `MANAGED_DIR` | `registry.protected()` union (bug 9.1: nothing of Codex is denied today) |
| `browser/mod.rs:31, 368, 383` | managed browser policy (`PolicyInputs`, `config().policy`), the hub's port | `provider.policy(..)` effects of every provider; app ports from `Runtime` |
| `sessions/branch.rs:28, 111, 119` | `UserAction`, "Claude Code has no saved history", `BYPASS_MODE` | kit; message by provider |
| `sessions/bypass.rs:10-11`, `sessions/options.rs:6-7, 41, 236`, `sessions/permissions.rs:12`, `sessions/tasks.rs:10`, `sessions/usage.rs:18, 65`, `sessions/identity.rs:8` | types and constants | kit |
| `sessions/export.rs:14, 38, 125, 156, 196, 206` | `Section::Claude`, "## Claude", "Claude Code session" | `Section::Agent`, heading = the provider's short name |
| `sessions/lifecycle.rs:5, 164, 186, 368` | `PROVIDER_ID`, `BYPASS_MODE`, `new_vendor_session_id` (through `mod.rs:18`), `profileBusy` | `provider_of(profile)`; the id only when the provider takes one |
| `sessions/mod.rs:18-21, 194, 340` | ids, chat types, `BYPASS_MODE`, `clean_text` | kit |
| `shells/mod.rs:370`, `shells/tests.rs:153, 211-253` | message, forbidden module name, poison list | generic message; `monolith_adapter_` prefix; `CODEX_*` and `OPENAI_*` added to the poison list |
| `ipc/app.rs:71` | `set_thinking_summaries` when the setting changes | `set_chat_prefs` of every provider |

All uses of `rt.adapter` in production code: `accounts.rs` 385; `attachments.rs` 191; `browser/mod.rs` 368, 383; `extensions.rs` 350, 542, 556, 583; `git.rs` 430; `ipc/app.rs` 71; `library.rs` 142-365 (9); `mcp_library.rs` 86, 124, 140, 161; `policy.rs` 92, 150, 166, 203, 254, 262; `profiles.rs` 133, 210, 337, 410, 419, 441, 479, 512, 526, 540, 612, 631, 632, 714, 735, 762, 772, 781; `runtime.rs` 340, 597, 628, 629, 674, 676; `sessions/branch.rs` 102, 104, 246, 251, 268, 365; `sessions/lifecycle.rs` 215, 220, 234, 242, 293, 298, 358, 476; `sessions/manage.rs` 78, 230; `sessions/mod.rs` 276; `sessions/options.rs` 33, 443, 451, 458; `trust.rs` 141; `worktrees.rs` 70, 385, 417, 625, 813.

Scripts: `scripts/clean-env.ps1` (7-13, 19-50, 81-84, 118-150, 162-214), `scripts/lib/MonolithDev.psm1` (30-47, 300-320), `scripts/clean-env-fake.test.mjs`, `scripts/login-profile.ps1`: only Claude.

### 1.3 Frontend places that assume Claude

| Where | What |
|---|---|
| `lib/runtime/types.ts:159-173` | `PermissionMode`, `EFFORTS` (`low … max`), `BYPASS_MODE` as closed lists |
| `lib/chat/composer.ts:93, 435-474` | `ACCOUNT_PREFIX 'anthropic-skills:'`, `MODE_LABEL`, `MODE_HINT`, `modeOf` |
| `lib/chat/models.ts` (264): `:30, 48, 105, 115-142, 204-264` | family names, `claude-…` id parsing, Ultracode, Fable rules, `:215` `'Workflow'` |
| `lib/stores/options.svelte.ts:66-235`, `lib/stores/home.svelte.ts:55-174`, `components/composer/OptionChips.svelte:12-165`, `FableConfirm.svelte` | Fable and Ultracode state |
| `lib/chat/events/tools.ts:168-217` | fallback from Claude tool names to kinds (only for events without `kind`) |
| `lib/chat/tools.ts:316, 324, 348, 392, 397` | `TaskStop`, `Glob`, `WebSearch`, `ScheduleWakeup`, `CronCreate` by name |
| `lib/cards/model.ts:46, 526, 538, 559-582, 668, 702-729`, `lib/cards/diff.ts:200-221`, `components/cards/PermissionBody.svelte:34, 38` | permission cards branch on Claude tool names |
| `components/chat/rows/ToolDetails.svelte:56, 61`, `lib/activity/model.ts:25`, `components/activity/ActivityLine.svelte:69`, `TaskRow.svelte:65`, `lib/workspace/agents.ts:7` (`EDIT_TOOLS`), `lib/workspace/review.ts:144-161`, `lib/extensions/model.ts:247` | tool names |
| `lib/extensions/chips.ts:80`, `lib/extensions/model.ts:28, 65, 89, 302`, `lib/library/model.ts:26-27` | connectors, official marketplace, `anthropic-skills:` |
| `lib/accounts/model.ts:27-44, 177` | plan words, `claude.ai` method |
| `components/extensions/McpSignInDialog.svelte:115`, `library/mcp/LoginDialog.svelte:80` | `claude mcp login …` |
| `components/settings/TerminalSection.svelte:92`, `workspace/EditorPane.svelte:124, 271`, `stores/activity.svelte.ts:527` | words |
| `lib/i18n/en/*.ts` | 217 of 3,927 lines name Claude: accounts 22, activity 19, chat 18, permissions 18, cards 14, mcp 14, extensions 13, trust 13, composer 12, library 11, session 7, lifecycle 6, bypass 5, policy 5, usage 5, worktrees 5, attention 4, panel 4, previews 4, settings 4, app 3, review 3, terminal 3, branch 2, editor 2, search 1 |
| `lib/testing.ts:16, 48, 55` | fixtures |
| `lib/palette.ts:84` | `vendor:` filter by `providerId` (the only place that already knows providers) |

### 1.4 State, commands, events

- Settings keys (JSON in `settings`): `chat.options.<session>`, `chat.bypass.<session>`, `profile.{models,limits,cli,meta,state,features}.<profile>`, `project.trust.<project>`, `worktree.trust.<worktree>`, `session.trust.mods.<session>`, `identity.salt`, `accounts.rules`, `accounts.projectDefaults`, `ui.defaultProfile`.
- Launch: `session_start` (`sessions/lifecycle.rs:153-250`) stores a `Session` with the hard-coded provider id and a pre-assigned UUID, `open_chat`, `register` (event pump every 16 ms into the store and the timeline channel), `launch`; `persist` projects status, conversation, cards, limits, models, plan, folders, expiry.
- Commands of this area: `cli_status`, `runtime_status`, `profiles_list`, `profile_create`, `profile_login_start(profileId, mode, cols, rows, onOutput, onEvents) -> terminalId`, `profile_check_sign_in`, `profile_adopt_default_detect`, `profile_adopt_default`, `profile_update`, `profile_set_feature`, `profile_logout`, `profile_remove`, `profile_models`, `profile_plan_limits`, `profile_idle_chats`, `profile_stop_idle_chats`, `terminal_*`, all `session_*`, `interaction_answer`, `project_trust_status/accept`, `policy_view` (event `policy-changed`), `library_*`, `registry_*`, `account_settings_get`, `project_set_default_profile`, `account_rules_set`, `profile_set_kind`, `session_terminal_command`.
- Event contract a provider must emit: `docs/design/chat-structured.md` §2 and `docs/design/activity.md`; the additions of `agents-inbox.md` 6.1 (`agentUsage`, `usageUpdated.messageId`, `taskStarted.prompt`, `taskEnded.report`) apply to every provider.

### 1.5 Tests that pin behaviour

`sessions/mod.rs` `user_actions_come_only_from_click_handlers` (source scan over `.chat.*`, `.handle.*`, `.adapter.ext_*`), `sessions/permissions.rs` `no_app_command_writes_a_permission_rule`, `ipc` and `ipc/acl_commands.rs` (every command registered and allowed), `shells/tests.rs:150-180` (shells do not know adapters), adapter test `user_actions_come_only_from_user_entry_points`, the poisoned-environment test in `env.rs`, `runtime-tests/tests/secrets.rs` (no e-mail, organization or token in an event or a log line), `fake-claude/tests/conformance.rs`, frontend `accounts/*.test.ts`, `c5.test.ts` (account choice ignores usage), `models.test.ts`, `cards.test.ts`, `sections.test.ts`, bindings test, `scripts/clean-env-fake.test.mjs`.

### 1.6 What Codex is (facts used below)

| Topic | Fact | Source |
|---|---|---|
| Program | One 408 MB `codex.exe` with siblings `codex-code-mode-host.exe`, `codex-command-runner.exe`, `codex-windows-sandbox-setup.exe`, `rg.exe` and `codex-package.json {layoutVersion, version, target, entrypoint, resourcesDir, pathDir}`. `--version` prints `codex-cli <x.y.z[-pre]>` | run |
| App-server | `codex app-server` (default `--listen stdio://`), newline-delimited JSON without a `jsonrpc` field. Analytics stay off unless `--analytics-default-enabled`, which is never passed | run |
| Envelope | Request `{id, method, params}`, response `{id, result}` or `{id, error{code, message, data?}}`, notification `{method, params}`; ids string or integer; both sides send requests. The client's only notification is `initialized` | S |
| Error texts | "Not initialized", "Already initialized", "Invalid clientInfo.name…", "<x> requires experimentalApi capability", "Server overloaded; retry later." (-32001), "no active turn to steer", "expected active turn id `a` but found `b`", "cannot steer a review/compact turn", "no active turn to interrupt", "thread not found: <id>", "thread not loaded: <id>", "no rollout found for thread id <id>" | B |
| Home | `CODEX_HOME` holds `config.toml`, `auth.json`, `AGENTS.md`, `AGENTS.override.md`, `rules/default.rules`, `skills/`, `sessions/`, `log/`, SQLite state. Default `%USERPROFILE%\.codex` (never used, never read by Monolith) | B |
| Identity headers | `clientInfo.name` becomes the originator; `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` replaces it (the VS Code extension uses it; Monolith never does) | B |
| Vendor CLI modes | TUI labels: "Ask for approval" (on-request, workspace-write), "Approve for me" (auto review), "Read Only", "Full Access"; Plan mode ends with "Implement this plan?" | B |
| Sandbox | Windows: elevated (separate local users, set up once by an administrator) or limited (restricted token). Without set-up, writable modes fall back to asking or read-only | B, V |
| Project files | `.codex/config.toml`, `.codex/hooks.json`, `.codex/rules/*.rules`, `.codex/agents`, `.agents/skills`, plugins, `AGENTS.md`/`AGENTS.override.md` up the tree; project settings load only for a trusted project | B |


---

## 2. Target

### 2.0 One model for every provider

- An **AI account** is a profile with a `providerId`. A chat answers through one account at a time; the provider of a chat is the provider of its account. A chat never changes its provider: another provider means a hand-off (a new chat). Nothing in core, shell or UI compares a vendor name; they read `ProviderInfo` (6.1).
- A **provider** has a program (an installed CLI), accounts, chats, gates (trust, policy, program version, setup) and tools.
- **Words.** `short` ("Claude", "Codex") is the agent in prose and in account names; `name` ("Claude Code", "Codex") is the program. Every string that names the agent takes `{agent}`, every string that names the program takes `{program}`. Where no chat or account is in sight: "the agent".
- **Account label**: free text, 1-40 printable characters (`check_label`, one rule for TypeScript and Rust), unique among live accounts (case ignored). Suggested: AS 2.6 (the first free one of "<short> Personal", "<short> Work", "<short> 3", …). The header chip, menus and lists show the label whole.
- **Names** (`lib/accounts/names.ts`, AS 2.10): the short name of the New chat chip is the label without its provider word when that is unique ("Claude Personal" reads "Personal"); for a provider other than Claude its `short` while it has one account ("Codex"), else the label. Letter: `ProviderInfo.avatarLetter` when set (Codex `X`), else the first letter of the short name. DS `AccountAvatar` (16 side bar, 18 chips, 26 menu, 28 list, 34 dialogs, 44 settings head), colours in order of linking, the first account of a provider with its own letter slate `#3d4450`. The label always stands beside an avatar.
- **Limit badge**, one rule for chip, menu, New chat and Settings (`lib/accounts/limits.ts`, AS 2.10): a general window at 100 % or reported as rejected, without extra usage in use: "Limit until 21:00" (today), "Limit until Fri 21:00" (within 6 days), "Limit until Dec 24", "Limit reached" (no time); else the fullest general window above 80 %: "9% left" (`max(1, floor(100 - used))`); else nothing. Model windows and extra usage never make a badge. Text `attentionText`, tabular.
- **Plan**: the provider maps its plan once to `AccountPlan { word, label, kind: personal | organization | unknown }` (stored in `profile.meta.<id>`); nothing else parses a vendor's plan word. Claude: pro "Pro", max "Max" (personal), team "Team", enterprise "Enterprise" (organization). Codex (`planType`): free "Free", go "Go", plus "Plus", pro "Pro", prolite "Pro Lite", promax "Pro Max", sci and sci_plus "Science" (personal); team "Team", business and the `self_serve_business_*` words "Business", ent26, enterprise and the `enterprise_*` words "Enterprise", edu, edu_plus, edu_pro "Edu" (organization); `unknown`: no label, kind unknown. Settings shows "<short> <label>" ("Claude Max", "Codex Plus"). `kind` drives the amber organization lines and "Chats may continue in" (AS A5, A6).

### 2.1 What each provider can do

`Capabilities` drive the UI. A missing capability removes the control (no disabled teaser); the last column says what the user sees instead.

| Capability | Claude | Codex | When it is missing |
|---|---|---|---|
| `assignsConversationId` | yes (`--session-id`) | no: the thread id comes back from `thread/start` | internal |
| `continueInAccount` | yes (AS-3: staged copy, fork) | no: a rollout carries content bound to the organization that made it, and its path form is marked unstable (S) | menu rows of the same provider read "New chat with a summary" |
| `planMode` | yes | yes, over `collaborationMode` (experimental API) | "Plan" is not in the mode menu |
| `autoMode` | yes | yes, `approvalsReviewer: auto_review` | "Auto" is not in the menu |
| `bypassMode` | yes, per-chat opt-in | yes, per-chat opt-in | not in the menu |
| `queue` | `cli` (the CLI holds the message) | `server` (`thread/queue/*`), else `steer` | `steer`: the message joins the running turn at once and has no queue row |
| `sendNow` | interrupts, then the message runs | joins the running turn (`turn/steer`) without stopping it | no "Send now" on the queued row |
| `takeBack` | yes | yes with `server` (`thread/queue/delete`) | the queued row has no "Edit" and no "Remove" |
| `fork`, `forkAtMessage` | whole chat, no | whole chat, yes (`thread/fork lastTurnId`) | "Branch" only in the chat menu, not on a message |
| `denyMessage` | `native` (goes with the denial) | `steer` (the denial, then the note joins the turn on the same click) | note field hidden |
| `thinkingText` | summaries | reasoning summaries | no thinking rows |
| `liveCommandOutput` | no | yes (`outputDelta`) | output appears at the end |
| `contextBreakdown` | categories | no, only used and window | Context › Usage shows the bar and "By model", no "Where it goes" |
| `compact` (`compactFocus`) | `/compact` (with a focus text) | `thread/compact/start` (no focus) | not in the slash menu, no "Compact now" |
| `review` | no | `review/start` | `/review` is not in the slash menu |
| `attachments` | images, PDF, text | images (only for models with image input), text | the file chip is refused in place: "Codex cannot read PDF files" |
| `permissionRules` | allow, ask, deny | allow, ask, deny as `prefix_rule` lines of the account's own rules file | Settings › Permissions does not list the account |
| `mcp`, `skills`, `plugins`, `hooks` | yes | yes | the group is not listed |
| `agentsList`, `styles`, `workflows`, `schedules`, `ultracode`, `checklist` | yes | no | nothing is shown |
| `mcpReconnect` | one server | all servers of the account (`config/mcpServer/reload`) | no "Reconnect" |
| `subagents` | yes | yes (child threads) | Agents panel shows background work only |
| `backgroundCommands`, `moveToBackground` | yes, yes | yes (`backgroundTerminals`), no | no such action |
| `todos` | TodoWrite, task tools | `turn/plan/updated` | no progress line |
| `limitsOnDemand` | no (a running chat, or AS's probe on a click); pushed with chat events | yes, and pushed | Limits card: "Not reported by {program}" |
| `signInExpiry` | yes ("Signed in until Dec 24") | no ("Signed in") | no date |
| `signInMethods` | browser, console | browser, code | the missing buttons are not shown |
| `terminalResume` | `claude --resume` | `codex resume` | "Open in terminal" leaves the chat menu |
| `sessionCap` | 4 per account (`.claude.json` corruption) | none | no eviction |
| `setup` | none | Windows sandbox | no card |

### 2.2 Permission modes

Same five ids everywhere; a provider lists the ones it has (`ProviderInfo.modes`), policy removes more, an unknown mode of a stored chat shows as its word. The menu words:

| Id | Claude label | Codex label | Codex settings (per turn, 6.4.6) |
|---|---|---|---|
| `default` | Ask first | Ask first | `approvalPolicy: "untrusted"`, `workspaceWrite`, reviewer `user`: asks before every edit and before every command that is not known to be safe |
| `acceptEdits` | Accept edits | Work in the folder | `"on-request"`, `workspaceWrite`, `user`: edits and commands inside the chat's folders run in the sandbox, anything else asks |
| `plan` | Plan | Plan | `collaborationMode plan`, `readOnly`, `"on-request"` |
| `auto` | Auto | Auto | `"on-request"`, `workspaceWrite`, reviewer `auto_review`: a reviewer model answers, its denials are listed in the chat |
| `bypassPermissions` | Bypass | Bypass | `"never"`, `dangerFullAccess`; only after the per-chat opt-in, never as a default, never for a new chat |

Changing the mode, model or effort of a Codex chat applies from the next message (`thread/settings/update` when idle, else the next `turn/start`); a running turn keeps its own. The chip shows the picked value at once; while a turn still runs under the old one its tooltip says "From the next message".

### 2.3 `new`

Frame and behaviour: AS 2.14 and SH 2.10. Measured: heading 29/600, composer max 760, radius 8, padding 13 10 9 14, placeholder min-height 54; row gap 2; attach 30x30; project and account chips outline (30 high, padding 0 7, inset 1 px `lineStrong`); divider 1x20 `line`, margin 0 6; model (`spark` 15), mode (`shield` 15), effort (`gauge` 15) ghost chips; Send 32x32 `primary`. Account chip: avatar 18, short name ("Personal", "Codex"), badge in `attentionText`, chevron 12.

Added by this area: the account menu lists the accounts of every provider in order of linking. Picking an account of another provider keeps the text, the image and text attachments and the project; PDF chips turn to the refusal of 2.1 and block Send until they are removed; model and effort become that provider's last choice (`chat.defaults.<provider>` `{model, effort}`, written when a chat starts); the mode (from `chat.defaultPermission`, or the draft's pick) stays when the provider has it, else "Ask first".

| State | What is shown | Action |
|---|---|---|
| Program of the picked account missing or too old | `ProgramLine` above the composer, 13 px, `triangle-alert` 15 `attentionText`: "Codex is not installed" / "Codex 0.160.0 is too old, 0.171.0 or later is needed" | "How to install" / "How to update" (`se` small); Send disabled |
| Program being looked up | 12 px spinner in place of the badge | none |
| No account at all | no chip; `FirstSteps` has the action (SH 2.11) | - |
| Picked account signed out | chip "Signed out" `attentionText`, Send becomes "Sign in" (AS 2.14) | starts the sign-in of that account; the draft stays |
| Windows sandbox not ready (Codex, every mode but Bypass) | line "Codex has no sandbox here yet, so it can only read and ask" | "Set up" (menu of 2.7, 5); Send works |
| Folder not trusted | the trust dialog on Send, with the provider's own findings (6.4.10); trusting for Claude does not trust for Codex | Trust / Cancel |
| Models loading; failed | model chip "Model" with a spinner; failed: chip "Default", menu row "Models could not be read: <reason>" | "Try again" in the menu |

Model menu (Codex): rows from `model/list` without hidden ones: display name, second line the model's description (12.5 `textMuted`, two lines at most), check on the current; the account's default model has "Default" in `textFaint` after its name. Effort menu: the levels the model supports, in its order: None, Minimal, Low, Medium, High, Extra high, Max, Ultra (an unknown level is its own word with a capital); the model's default carries "Default". A model without levels hides the effort chip. Ultracode and the usage-credit note appear only with their capability.

Keyboard: the composer's keys (chat.md); inside a menu arrows, Home, End, type-ahead, Enter, Esc.

### 2.4 `acc`: the chip's menu

Layout, rows and states: AS 2.10 (344 wide, radius 12, padding 6, shadow `0 18px 50px rgb(0 0 0/45%)`; headings "Account", "Continue in" 12.5 `textFaint` padding 8 10 4; rows 57 with a second line, 42 without, padding 8 10, gap 12, radius 6, hover `hover`; avatar 26; check 16; last row "Link an AI account", `plus` 16, 1 px top line, margin-top 6, padding-top 11). What providers add:

| Row | Second line | Click |
|---|---|---|
| Account of another provider, or of the same provider without `continueInAccount` | "New chat with a summary" `textMuted`; with a limit state its text first in `attentionText`, then " · new chat with a summary" | hand-off dialog (AS 2.11) |
| Any account whose program is missing or too old | "Codex is not installed" / "Codex is too old" `textMuted` | Settings › About at Programs |
| Any account that is being linked or checked | 12 px spinner, "Signing in" | brings the dialog back |

"Continue in" lists the same provider first, then the others, each in order of linking; nothing is sorted, marked or hidden by usage. Opening the menu shows the stored figures and, when they are older than 60 s, asks for fresh ones (`profiles_limits_refresh`, 6.6); rows update in place without a spinner, a failure keeps the old figure. For Claude no process is started for it; for Codex the account's app-server may start (a view, 6.4.2). Keyboard as AS 2.10.

### 2.5 `slink`: Link an AI account

Frame, form, waiting, console, checking, wrong kind, failed and done: AS 2.6 (440 wide, radius 14, padding 22, gap 16, title 19/600; tiles in two columns, gap 8, 46 high, padding 10 12, gap 12, border `line`, chosen `text`, `spark` 20 and `short`: a neutral glyph for every provider, never a vendor logo; Name row with a field 200x32; Cancel ghost, "Sign in" primary; overlay `rgb(0 0 0/55%)`). One tile per registered provider, always. The states this area fills, in place of the Name card; tiles are disabled meanwhile except in the first three:

| State | Content | Buttons |
|---|---|---|
| Looking for the program | spinner 16, "Looking for Codex" | Cancel; Sign in disabled |
| Program missing | "Codex is not installed" + "How to install" (`se` small) and "Choose a file" (`gh2` small: native open dialog for the program; a file that fails a check says why in `errorText`: "Not a program", "Not codex.exe", "The version could not be read", "Version 0.160.0 is too old") | Cancel; Sign in disabled |
| Program too old | "Codex 0.160.0 is too old, 0.171.0 or later is needed" + "How to update", "Choose a file" | Cancel; Sign in disabled |
| Waiting | AS: spinner 16, "Finish signing in in your browser"; after 20 s "The browser did not open?" with "Open again" and, for providers with `code`, "Use a code" (both `gh2` small) | Cancel |
| Code | row 1 "Enter this code" and the code in Geist Mono 22/600, letter-spacing 0.08em, selectable, Copy (icon 15, "Copied" for 2 s); row 2 "Open the page" (`se` small; the full address first, in the link dialog); row 3 spinner 16 "Waiting for the sign-in" | Cancel |
| Port taken | "Another program is using the sign-in port" | Cancel, "Try again" (`gh2`), "Use a code" (`pr`) |
| Timed out (10 minutes) | "The sign-in took too long" | Cancel, "Use a code" (`gh2`), "Try again" (`pr`) |
| Not finished (failed in the browser, cancelled there) | AS: "The sign-in did not finish", second line the server's reason (cleaned) | Cancel, "Use a code", "Try again" |
| Wrong kind (API key, Bedrock, GCP, access token) | AS: "That is an API key sign-in. Monolith needs a subscription."; the pending sign-in is signed out and removed | Cancel, Try again |
| Refused by policy (Codex `allowedLoginMethods`, Claude `forceLoginMethod`) | "Your organization does not allow this sign-in" | Cancel |

Nothing is stored before the check passed (AS 6.4: marker file, pending link, sweep). Cancel, Esc, a closed window or a crash leave no account and no signed-in folder: `account/login/cancel`, `account/logout` when the server reports a sign-in, server ended, folder removed. The same sign-in linked twice is allowed and shown (AS U9). Sign in again for an existing account uses the same steps in AS's `SignInDialog` and Sign-in card. Keyboard: AS 2.6; in the code step Ctrl+C copies the code, Enter opens the page.

### 2.6 Hand-off to another provider

Dialog, draft, gate, dividers and start are AS 2.11, 6.7 (AS-3). Provider parts: the title and the primary button use `short` ("Hand off to Codex", "Start in Codex"; same provider "New chat with a summary"); the target's program, sign-in and trust are checked before the dialog opens, and the refusals show the words and actions of this document ("Codex is not installed" + "How to install", …); model and effort come from `chat.defaults.<provider>`, the mode from `chat.defaultPermission`; the amber line compares the two providers' plan kinds. It works in both directions, from a working chat (stored events only), from a chat at its limit and from a chat whose program is gone.

### 2.7 `sai`, `sdata` and the other Settings pages, provider parts

1. **List and head**: AS 2.5. Sub line "Codex Plus"; only "Codex" without a plan. Dots menu: Rename, Sign out, Remove.
2. **Sign-in card**: Claude "Signed in until Dec 24"; Codex "Signed in"; the other rows of AS 2.5. A sign-in again for Codex with running chats: AS's "2 chats of Codex Personal run. They stop while you sign in."
3. **Limits card**: AS 2.5. Windows by length: 300 min "5 hours", 10,080 min "Week", others "3 hours", "30 days"; a second bucket with a name adds rows "<name>, 5 hours". Codex reads fresh figures when the page opens (at most once a minute) and never needs a chat: an unknown figure reads "Not reported yet" + "Check". Credits, resets for sale and upsell banners of the server are never shown.
4. **Program problem**: first card "Program", only while something is wrong: "Codex is not installed" + "How to install", "Codex 0.160.0 is too old" + "How to update".
5. **Windows sandbox** (Codex, only while `setup` is not ready): label "Windows sandbox", row "Not set up" / "Needs an update" + "Set up" (`se` small) with a menu of two rows: "With administrator rights" (second line "Best protection, Windows asks once") and "Without" (second line "Less protection, no question"). Running: spinner "Setting up"; failed: second line with the reason + "Try again". Windows shows its own UAC prompt.
6. **Organization rules**: AS `orgRules` over the provider's `PolicyView`, plus "Only these modes: Ask first, Plan" where the server lists the allowed ones.
7. **`stools`, `sperm`, `ctx*`**: CT, through `AccountTools` and `AccountRules` (6.2). The account select already shows the provider's word.
8. **`sdata` › Programs** (AS 2.9): row "Codex": version `textMuted` tabular; missing "How to install"; too old "0.160.0, needs 0.171.0" `attentionText` + "How to update". Provider rows have a dots menu "Choose a file", "Use the found one" (after a pick), "Show in folder". Second line (12.5 `textMuted`, ellipsis) only when more than one program was found: the path in use.

### 2.8 `work`: a Codex chat

Nothing in the layout differs. What fills it:

- **Header chip**: avatar X, "Codex Personal", "9% left" when low, chevron (26 high, 12.5/500, radius 8, padding 0 9).
- **Transcript**: answers, "Worked" groups, thinking, "Started agents", compaction divider, the limit row come from the same events. A running command shows its live output in the opened row (last 200 lines, Geist Mono 12.5, max-height 260, follows the end until the user scrolls). Text of phase `commentary` belongs to the work, not to the answer.
- **Rows**: "Ran cargo test", "Edited session.rs +3 −1" (one row per file of a patch), "Read src/lib.rs", "Searched for size_for", "Searched the web for …", "Used <tool> of <server>", "Planned", "Started agent <name>", "Waited for agents", "Typed into <command>", "Reviewed the changes".
- **Queue**: rows over the composer as for Claude (chat.md 2.11); "Send now" joins the running turn, "Edit" and "Remove" take the message back from the server.
- **Stop**: `turn/interrupt`. After 8 s without an end the button is "Stop now" (chat.md 2.9); for a process that other chats share a confirm line in place: "Codex does not answer. Stopping it also ends 2 other working chats of this account." with "Stop all" (`dg` small) and "Wait".
- **Cards** (in place of the composer, `dec`): "Run this command?", "Make these edits?", "Connect to <host>?", "Give more access?", "Type into the running command?", questions, MCP forms, plan. Buttons exactly from the server's offer: Allow once (Ctrl Enter), Always allow…, Deny. "Always allow…" opens the scopes the server offered, each a full sentence: "This command, in this chat", "Commands that start with cargo test, in every chat of this account", "example.com, in every chat of this account", "Edits, in this chat". Nothing else is offered. The body shows the folder, the server's reason and any extra access ("Also asks for: network, write to D:\tools").
- **Plan**: while it is written the row reads "Writing the plan"; finished: the plan document of chat.md 2.18 and the card "Continue with this plan?" with "Start" (its mode menu: "Ask first", "Work in the folder", Auto) and "Keep planning"; the text of the input goes with either, as chat.md 2.18 says.
- **Agents panel**: child threads with their nickname or task line, tokens, model; Stop interrupts the child; "Background" lists terminals that outlive their turn, Stop ends them; no schedules.
- **Placeholders**: idle "Reply…", working "Add a message to the queue…", during a review or a compaction "Codex takes no messages now" (Send disabled, the text stays).

### 2.9 States that exist only because of providers

Failure lines, their look and actions are chat.md 2.7 (`turnFailed.cause`); what Codex puts into them:

| Where | State | Words and action |
|---|---|---|
| Chat | app-server ended (`exit`) | "Codex stopped" + "Try again", "Details" unfolds exit code and last stderr lines (cleaned); the next message starts it again |
| Chat | conversation gone ("no rollout found", `start`) | "Codex no longer has this conversation" + "Start again with a summary" (the hand-off dialog, same account) |
| Chat | signed out (`unauthorized`, `auth`) | "Codex Personal is signed out" + "Sign in" |
| Chat | signed in as someone else | "This chat started under another sign-in of Codex Personal" (no action) |
| Chat | usage limit (`limit`) | "Limit reached until 21:00"; no account is named |
| Chat | context full, model gone, server busy, no connection | "The context is full" + "Compact"; "The model <name> is not available" + "Choose a model"; "Codex is busy" + "Try again"; "No connection to Codex" + "Try again" (a click, never by itself) |
| Chat | sandbox error (`sandbox`) | "The Windows sandbox failed: <reason>" + "Set up" (2.7, 5) |
| Chat | model rerouted | muted line "Answered by <model>" |
| Chat | unknown item | nothing; a line in Context › Log |
| Composer of an open chat | program missing or too old at the next send | `ProgramLine` above the composer; the text stays |
| Composer | review or compaction runs | Send disabled with `why` "Codex takes no messages now" |
| Side bar, Inbox | - | marks come from the same states; no provider mark besides the avatar |
| First start (SH 2.11) | no provider's program is ready | SH's row "No agent program is installed" + "How to install" (a menu with one row per provider); not shown when any provider is ready (`providers.anyReady`) |
| Dev | a debug build with CDP open | chats and sign-ins of every provider run only with its fake (`devCdpActive`) |

---

## 3. Remove

| What | Where | Proof, and what must change |
|---|---|---|
| `AgentAdapter`, `ResumeSession`, `ForkSession`, `SharedAdapter`; `UserInput`, `PtyHandle`, `PtyIo`, `OutputStream`, `LiveChannels`, `SessionHandle::{pty, take_output, send_input}` | `core/adapter.rs`, `core/capabilities.rs:60-71`, `core/lib.rs:26`; adapter `adapter.rs:1359-1400`, `lib.rs:83` | `grep -rn "AgentAdapter\|SharedAdapter"`: only those files and `runtime-tests/tests/sessions.rs:422-425`; `src-tauri` names none of them. `LoginFlow` moves into the Claude adapter (users: `profiles.rs`, `signin.rs`, `mcp_login.rs`) |
| The PTY chat: `ClaudeAdapter::launch` + `LaunchRequest` (`adapter.rs:283-290, 911-1130`), `session.rs` (`ClaudeSession`; 1,837 lines less the four helpers below), `gate.rs` (1,008), `mapper::{map_hook, map_statusline, check_response_body}`, statusline and OTel generation (`plugin.rs:596-720`) with their hub routes, `TransportKind::Pty` for new chats | adapter-claude, bridge | `grep -rn "ClaudeSession"`: adapter `adapter.rs`, `lib.rs`, `session.rs`, `runtime-tests/{common,profiles,sessions}.rs`; none in `src-tauri` (`.launch(` there is the chat's: `sessions/branch.rs:263,269`, `lifecycle.rs:229,235`). `gate::` only in `session.rs`, `adapter.rs:957-967`, `tests/mapping.rs`. Structured chats use `mapper::map_decision` once (`structured/interactions.rs:175`, the Elicitation hook) and get no statusline (`plugin.rs:1217`). Kept: `EventBus`, `now`, `SessionOptions`, `remove_runtime_dir` (moved to the kit first), `spawn_terminal` (sign-in console, MCP login); stored rows with `transport: pty` stay readable (`terminalSession`). Goes with it: `runtime-tests/tests/sessions.rs`, the PTY half of `tests/mapping.rs`, `fake-claude/src/tui.rs` except its login screens, the knobs `STEP_MS`, `PROBE_MS`, `NOTIFY_DELAY_MS`, `TRUST`, `FLOOD_SECONDS`. Last commit of PC-1; left out when it is not green within a day |
| `cli_status` + `CliInfo`, port `cli.status` | `runtime.rs:569-612`, `lib/runtime/ipc.ts:407`, `stores/accounts.svelte.ts:324` | `grep cliStatus`: only `lib/runtime/ipc.ts`. Replaced by `providers_list` (first start, composer line) and AS-1's `programs_status` (About). Consumers of the store value: `CliSection.svelte`, `statusbar/CliItem.svelte`, `AboutSection.svelte` (all replaced by AS-1 and SH) |
| `profile_create`, `profile_login_start`, `profile_check_sign_in`, `profile_adopt_default_detect`, `profile_adopt_default`, `profile_set_feature`, `profile_set_kind`, `account_settings_get`, `account_rules_set`, `project_set_default_profile` | `profiles.rs:329-700`, `accounts.rs:401-460` | AS-2 replaces them with `profile_link_*` and `profile_rename`, PC-3 the last two with `profile_sign_in_*`; each is named only in `ipc.rs`, `ipc/acl_commands.rs`, its module and `lib/runtime/ipc.ts`. Here only their Claude calls move behind the provider |
| `thinkingDisplay`, `verifiedVersion` in `cli_status`; notice `cliVersionChanged`, `attention.cli.*` | `runtime.rs:587-590, 606-607`, `reports.rs`, `i18n/en/attention.ts:41-49` | Not drawn; `VERIFIED` becomes a tooltip in About |
| Model-name rules of the credits question: `FABLE_ALIAS`, `FABLE_ID`, `isFable`, `fableIds` (`chat/models.ts:227-264`), `fable*` fields in `stores/options.svelte.ts:66-235`, `home.svelte.ts:55-174`, localStorage `monolith.fable.confirmed` | frontend | chat.md 2.10 keeps the question as a dialog asked once per chat, keyed on the catalog entry: `ModelInfo.usageCredits`, set by the Claude adapter; no model name in shared code |
| Name tables of Claude models in `chat/models.ts:105-142, 204-226` | frontend | Display names come from the catalogs (`ModelInfo.displayName`); the fallback parser moves to `providers/claude.ts` |

i18n: removed components take their keys; keys that only named Claude and stay are re-worded (5.6).

## 4. Keep and restyle

| What stays | Where it goes |
|---|---|
| Trust gate before a launch (fingerprint, record, dialog) | per provider (6.4.10), same dialog |
| Identity pins (salted e-mail hash, organization id), `identityChanged`, `startedIdentity` | kit `identity.rs`, both providers |
| `ProfileOps` (launch, check, library, sign-in, logout, removal of one account never overlap) | unchanged; `SignIn` covers linking by the pending profile id |
| Session registry, event pump, projections, replay | unchanged, with `Arc<dyn Chat>` |
| Branch and lineage by reference | unchanged; `ForkKind::HandOff` (AS-3) shows only the dividers |
| Bypass opt-in per chat, never a default | same rules for Codex |
| Policy view, MCP view, choices, library, registries | behind `Provider`, `AccountTools`, `AccountRules`; Claude keeps its code |
| Attachment store (hash, thumbnails, 20 files, 10 MiB each, 30 MiB total, text 256 KiB) | kit `attachments.rs` |
| Debug capture `MONOLITH_DEV_CAPTURE=1` | kit `capture.rs`; for Codex only the lines of the chat's own threads, account and e-mail fields blanked |
| Kill-on-close job objects, stderr tail of 40 lines, no console windows | kit, `monolith_pty::process::PipeChild` |
| Cap of 4 running chats and eviction of the oldest idle one | `sessionCap`, Claude only |
| An account adopted from the terminal's sign-in | keeps working (Claude only) |

## 5. Build, frontend

### 5.1 `lib/providers/`

| File | Contents |
|---|---|
| `types.ts` | `ProviderView`, `ProgramView`, `Capabilities`, `ModeId`, `SetupItem` from the bindings |
| `store.svelte.ts` | `class ProviderStore { list: ProviderView[]; state: 'loading' \| 'ready' \| 'failed'; reason: string \| null; of(id): ProviderView; program(id): ProgramView; anyReady: boolean; refresh(id?); browse(id); clear(id) }`, export `providers`. Loaded with the profiles at start; the event `providers-changed` refreshes one. `of()` of an unknown id returns a neutral view (`short: 'Agent'`, no capabilities), so stored rows of a missing provider still render |
| `words.ts` | `agentWord(id)`, `programWord(id)`, `modeLabel(id, mode)`, `effortLabel(level)`, `windowLabel(minutes, name)`; keys `provider.<id>.mode.<mode>` fall back to `mode.<mode>` |
| `models.ts` | `modelRows(catalog)`, `effortRows(model)`, `defaultModel(catalog)` |
| `claude.ts` | what only old Claude events need: tool-name fallback, model-name fallback, plugin and connector prefixes |

Names and limit functions are `lib/accounts/{names,limits}.ts` (AS).

### 5.2 Stores

| Store | Change |
|---|---|
| `stores/accounts.svelte.ts` (AS-2) | `ProfileView` gains `plan: AccountPlan \| null`, `program: 'ready' \| 'missing' \| 'tooOld' \| 'checking'`, `setup: SetupItem[]`; reloads on `account-changed` |
| `stores/link.svelte.ts` (AS-2) | `LinkStore.state` gains `'code'` and `'timedOut'`; `code: { code, url } \| null`; `useCode()`; `programProblem: ProgramView \| null`; `choose()`. Fed only by the sign-in channel (`signInPrompt`, `linked`, `linkEnded`); nothing is polled |
| `stores/limits.svelte.ts` (AS-2) | `refresh(ids)` on menu and page open, `check(profileId)` on a click |
| `stores/options.svelte.ts` | modes from `providers.of(session.providerId).modes` minus policy; effort is a string from the model; defaults in `chat.defaults.<provider>` |
| `stores/home.svelte.ts` | on a provider change model, effort and mode follow 2.3 |
| `stores/sessions.svelte.ts` | `session.provider`; placeholder, slash menu, deny note, send-now and take-back by capability |

### 5.3 Components

| Component | Props | Notes |
|---|---|---|
| `components/accounts/SignInSteps.svelte` (AS-2) | AS 5.2 | gains the steps `code`, port, timed out, program; used by `LinkAccountDialog`, `SignInDialog` and the Sign-in card |
| `components/accounts/DeviceCode.svelte` | `{ code, url }` | Copy writes the clipboard on the click; the page opens through the link dialog |
| `components/accounts/ProgramProblem.svelte` | `{ provider }` | the rows of 2.5 with their buttons; `slink`, `sai` |
| `components/accounts/SandboxCard.svelte` | `{ profileId }` | 2.7, 5 |
| `components/composer/ProgramLine.svelte` | `{ profileId, mode }` | program, sandbox; one line above the composer, the first that applies |
| `components/settings/ProgramRow.svelte` | `{ provider }` | About › Programs (AS-1 hosts it) |
| `components/chat/rows/OutputTail.svelte` | `{ text, running }` | live output; `aria-live` off, follows the end |
| `components/cards/PermissionBody.svelte` | `{ request }` | branches on `payload.toolKind` |
| `components/cards/PatchBody.svelte` | `{ changes: PatchChange[] }` | every file of a patch with its own `DiffView`; more than 6 files: the rest folded, "Show all 14" |
| `components/cards/AccessBody.svelte` | `{ access: { network, read[], write[] } }` | extra access, one line each |

### 5.4 Events and tools (provider-neutral)

- `chat/events/tools.ts:157-217`: the name fallback moves to `providers/claude.ts` and runs only for events without `kind`.
- Canonical tool inputs every adapter must send: edit and write `{ file_path, change?: 'add' \| 'update' \| 'delete' \| 'move', move_to?, unified_diff? }` (Claude keeps `old_string`/`new_string`), bash `{ command, cwd }`, read `{ file_path }`, search `{ pattern, path?, files? }`, web `{ query }` or `{ url }`, task `{ description, prompt, subagent_type?, model? }`, mcp the call's own arguments.
- `chat/tools.ts`: `toolView` uses `kind` and these keys; `Glob` becomes `search` with `files: true` (set by the Claude mapper); `TaskStop`, `ScheduleWakeup`, `CronCreate` stay in `providers/claude.ts`.
- `cards/diff.ts`: `editDiffs(input)` first reads `unified_diff` with `unifiedLines(text)` (hunk headers, `+`, `-`, space, "\ No newline at end of file"); malformed text is shown as plain lines. Counts come from it, or from `structured.patch` once the call finished.
- `workspace/agents.ts`: `EDIT_TOOLS` becomes `isEdit(tool)` by kind. `activity/model.ts:25` `MOVABLE_TOOLS` becomes `capabilities.moveToBackground && kind === 'bash'`.
- New live event `toolOutputDelta { toolUseId, delta }` appends to `ToolItem.live` (64 KiB, cut at the front); dropped when the call finishes.
- `turnFailed.subtype` (the provider's word, for the Log) gains `usage_limit`, `context_full`, `not_signed_in`, `model_not_found`, `sandbox`, `overloaded`, `refused`, `bad_request`, `conversation_gone`; the UI reads chat.md 6.2 `cause` and `limit { resetsAt, window }`, which every adapter fills.
- `agentText.phase` (`commentary` \| `final`, optional): the fold rule of chat.md may use it; without it today's rule stays.

### 5.5 Cards

`payload.toolKind` decides title and body; the name table `TOOL_ASK` (`cards/model.ts:702`) stays for stored cards only. Titles come from `askText` (AI, chat.md 2.13): `bash` "Run this command?", `edit` and `write` "Make these edits?" (one file: "Edit <name>?"), `read` "Read this file?", `search` "Search here?", `web` "Open this page?", `network` "Connect to <host>?", `access` "Give more access?", `stdin` "Type into the running command?", `mcp` "Use <tool> of <server>?", `task` "Start an agent?", `skill` "Use this skill?". Options keep the runtime's order and words; scopes: `session`, `accountRules` (Codex), Claude's four. "Deny" sends `{ optionId: 'deny', message }`; "Deny and stop" keeps `interrupt: true`. Key approval, `defaultToNo`, hidden characters and the 700 ms settle time apply to every provider.

### 5.6 Words

- No component and no string outside `providers/*` contains "Claude", "Anthropic", "Codex" or "OpenAI", except program names in About, `library` marketplace names and the non-affiliation line. Test `lib/i18n/vendor.test.ts` scans `i18n/en/*.ts` and `components/**` (allowlist in the test).
- The 217 lines become `{agent}` (the assistant: "{agent} wants to …", "Edit with {agent}") or `{program}` (the CLI: "{program} no longer has this conversation", "{program} {version}"). Call sites pass `agentWord(session.providerId)`. Each area re-words the strings of the components it rewrites; PC-4 does the rest and adds the test.
- Command lines shown to the user (`claude mcp login …`) come from the backend as text.

### 5.7 Dev mocks and snapshots

`dev/mocks/accounts.ts` (AS `ref` world, X Codex Plus): added flags `codex:missing`, `codex:old`, `codex:signedout`, `codex:sandbox`, `link:code`, `link:port`, `link:timeout`, `link:missing`. `dev/mocks/codex.ts`: a Codex chat script (commentary, commands with live output, a two-file patch, plan, question, MCP form, queue, limit, server stop). Scenes in `scripts/ui/providers.mjs`, both themes, 1440x900: `ref:acc` with X, `acc-codex-chat`, `slink-codex-missing`, `slink-code`, `slink-port`, `sai-codex`, `sai-codex-sandbox`, `sdata-codex`, `new-codex`, `new-codex-sandbox`, `handoff-codex`, `work-codex`, `dec-codex-command`, `dec-codex-edit`, `dec-codex-access`, `plan-codex`, `codex-stopped`, `codex-gone`.

### 5.8 Frontend tests

`providers/{store,words,models}.test.ts`; `stores/link.test.ts` (AS) extended: code, port, timeout, program states, no account before `linked`; `cards/approvals.test.ts` with Codex requests (options as offered, scope sentences, none invented, Deny note, hidden characters); `cards/diff.test.ts` unified diffs (rename, delete, no newline, CRLF, hidden characters, 5,000 lines); `chat/events/replay.test.ts` with a log recorded from fake-codex; `c5.test.ts` (the hand-off and the menu's order ignore usage); `i18n/vendor.test.ts`.

---

## 6. Build, backend

### 6.1 `monolith-core` (still no IO)

```rust
// capabilities.rs
pub struct ProviderInfo {
    pub id: ProviderId,
    pub name: String,                 // program: "Claude Code", "Codex"
    pub short: String,                // agent: "Claude", "Codex"
    pub avatar_letter: Option<char>,  // Codex 'X'
    pub install_url: String,          // page of "How to install" (opened through the link dialog)
    pub transports: Vec<TransportKind>,
    pub modes: Vec<String>,           // subset of default, acceptEdits, plan, auto, bypassPermissions, in menu order
    pub sign_in: Vec<SignInMethod>,   // Browser, Code, Console
    pub capabilities: Capabilities,
    pub policy: ProviderPolicy,
}
pub enum SignInMethod { Browser, Code, Console }
pub enum QueueKind { Cli, Server, Steer }
pub enum SendNowKind { Interrupt, Steer, None }
pub enum DenyMessage { Native, Steer, None }
pub struct Capabilities {             // the 8 old flags stay; added, all serde(default):
    pub assigns_conversation_id: bool, pub continue_in_account: bool,
    pub plan_mode: bool, pub auto_mode: bool, pub bypass_mode: bool,
    pub queue: QueueKind, pub send_now: SendNowKind, pub take_back: bool,
    pub fork_at_message: bool, pub deny_message: DenyMessage,
    pub thinking_text: bool, pub live_command_output: bool, pub context_breakdown: bool,
    pub compact: bool, pub compact_focus: bool, pub review: bool,
    pub attachments: AttachmentKinds,         // { images, pdf, text }
    pub permission_rules: bool, pub mcp: bool, pub mcp_reconnect_one: bool, pub skills: bool, pub plugins: bool,
    pub hooks: bool, pub agents_list: bool, pub styles: bool, pub workflows: bool, pub schedules: bool,
    pub ultracode: bool, pub checklist: bool, pub todos: bool,
    pub background_commands: bool, pub move_to_background: bool,
    pub limits_on_demand: bool, pub sign_in_expiry: bool, pub terminal_resume: bool,
    pub session_cap: Option<u32>, pub setup: bool,
}
```

| File | Change |
|---|---|
| `adapter.rs` | `AgentAdapter` and the PTY types go (§3); `SessionHandle` keeps `session_id, profile_id, transport, events, answer, interrupt, stop, terminate` |
| `model.rs` | `pending_fork()`: a chat with no vendor session yet and a fork is pending too (providers that assign no id). `Session.assigned: bool` (serde default true: rows before this field ran Claude; `assigned_vendor()` of AS 6.6.1 is `None` when false). `ForkKind::HandOff` (AS-3). New `AccountPlan { word, label, kind: PlanKind }`, `PlanKind { Personal, Organization, Unknown }` |
| `events.rs` | `ToolOutputDelta` (transient); everything else Codex needs uses existing kinds or `Other` |
| `paths.rs` | `profile_home(id, provider) -> profiles\<id>\<provider>`; `profile_config_dir` = `profile_home(id, "claude")`; `provider_runtime(provider) -> runtime\provider-<id>` (probe home, scratch) |
| `policy.rs` | `PolicySourceKind::VendorRequirements` (managed; location = the server's words, never a value), `PolicyEffect::ModesRestricted` |
| `permissions.rs` | sources `accountRules` (Codex `rules/default.rules`), `projectRules` |
| `interaction.rs` | documented payload keys (6.4.8); `AnswerRecord` is chat.md 6.1 |
| `git_profile.rs` | `ToolEnv` (GP 6.14) |
| `redact.rs` | `sk-`, `sess-`, `eyJ…` (JWT) and `code=`/`state=`/`access_token=`/`refresh_token=`/`id_token=` masks (bug 9.2) |

### 6.2 New crate `crates/monolith-agent` (the provider kit)

Depends on `monolith-core`, `monolith-pty`; never on an adapter, the store or Tauri.

| Module | Moved from adapter-claude | Contents |
|---|---|---|
| `provider.rs` | new | `trait Provider`, `trait SignIn`, `trait AccountTools`, `trait AccountRules`, `AccountEvent`, `ProviderRegistry` |
| `chat.rs` | `structured/mod.rs:150-260`, `lifecycle.rs:15-130` | `trait Chat`, `ChatRequest`, `ChatMessage`, `ChatAttachment`, `SentMessage`, `Applied`, `SettingsApplied`, `EffectiveSettings`, `CloseFacts`, `TaskOutput`, `OutputTrigger`, `BypassOptIn`, `McpViewRead`, `ChoiceResult`, `ReloadKind`, caps (`MAX_TEXT_BYTES` …), `EXIT_GRACE`, `end_all(&[Arc<dyn Chat>], …)` |
| `proof.rs` | `structured/control.rs:222-260` | `UserAction::clicked(&'static str)`, `ViewOpen::visible(&'static str)` |
| `bus.rs` | `session.rs` | `EventBus`, `now()`, `remove_runtime_dir`, `SessionOptions` |
| `locks.rs`, `runner.rs`, `attachments.rs`, `capture.rs`, `identity.rs`, `bypass.rs` (rules only) | same names | unchanged; `identity` takes `ObservedIdentity` from a provider |
| `platform.rs` | same | DACL, SIDs, quoting; later `monolith-platform` (P-06) |
| `env.rs` | `env.rs` | `user_default_environment`, builder `build(base, &EnvRules, &ChildEnvSpec)`, `assert_clean`, notices. `EnvRules { remove_prefixes, remove_names, never_set, never_set_prefixes, parent_markers, additions, required: &[&str] }` per provider |
| `detect.rs` | `detect.rs` | `Version` (with pre-release), `FileStamp`, `check_launchable`, `Detector<R>`, `VersionCache`, `CandidateSource` as a string |
| `text.rs` | `stream/mod.rs` | `clean_text`, `has_hidden`, `truncate`, `line`, caps, `strip_terminal` |
| `ndjson.rs` | `structured/lifecycle.rs` | line reader with a cap, stderr tail, writer task |
| `trust.rs` | `trust.rs`, `trust/{scan,frontmatter}.rs` | `TrustReport`, `TrustItem`, scan helpers (links, size caps, fingerprint); each provider lists its own places |
| `signin.rs` | `signin.rs` types | `SignInVerdict`, `SignInCheck`, `check_color`, `check_label` (1-40, AS A16) |
| `error.rs` | `adapter.rs:127-240` | `AgentError { code: &'static str, kind, message }`, `error_code(&CoreError)`; every present code is kept |
| `ids.rs` | `adapter.rs:1407-1440`, `vendor.rs` | `new_session_id`, `new_vendor_session_id`, `conversation_id(&str) -> Option<String>` (canonical UUID, any version) |
| `cwd.rs` | `adapter.rs:1271` | `normalize_cwd` |

adapter-claude keeps `pub use monolith_agent::…` re-exports until the last commit of PC-1, so the moves are pure `git mv` commits that rebase easily.

```rust
#[async_trait::async_trait]
pub trait Provider: Send + Sync {
    fn info(&self) -> &ProviderInfo;

    // program
    async fn program(&self) -> ProgramStatus;                                  // cached by file stamp
    async fn set_program(&self, by: &UserAction, exe: Option<PathBuf>) -> Result<ProgramStatus, AgentError>;

    // account files
    fn new_profile(&self, label: &str, color: &str, now: Timestamp) -> Result<Profile, AgentError>;
    fn remove_profile_files(&self, profile: &Profile) -> Result<bool, AgentError>;
    fn config_dir(&self, profile: &Profile) -> Option<PathBuf>;
    fn protected(&self) -> Protected;                                          // names, trees, predicate

    // sign-in
    async fn sign_in(&self, by: &UserAction, p: &Profile, how: SignInStart) -> Result<Arc<dyn SignIn>, AgentError>;
    //   SignInStart { method: SignInMethod, again: bool, cols: u16, rows: u16 }
    async fn check_sign_in(&self, p: &Profile) -> Result<SignInCheck, AgentError>;      // carries plan, expiry
    async fn sign_out(&self, by: &UserAction, p: &Profile) -> Result<SignOut, AgentError>;

    // account facts
    fn account_events(&self) -> tokio::sync::broadcast::Receiver<AccountEvent>;
    async fn read_limits(&self, by: LimitsBy<'_>, p: &Profile) -> Result<LimitsRead, AgentError>;
    async fn models(&self, by: &ViewOpen, p: &Profile) -> Result<Option<ModelCatalog>, AgentError>;
    async fn setup_items(&self, by: &ViewOpen, p: &Profile) -> Result<Vec<SetupItem>, AgentError>;
    async fn run_setup(&self, by: &UserAction, p: &Profile, item: &str, choice: &str) -> Result<(), AgentError>;

    // chats
    fn new_conversation(&self) -> Option<String>;                              // None: the server assigns it
    fn resume_target(&self, s: &Session, p: &Profile) -> Option<String>;
    fn open_chat(&self, req: ChatRequest) -> Result<Arc<dyn Chat>, AgentError>;
    fn running(&self, p: &ProfileId) -> usize;
    fn is_open(&self, conversation: &str) -> bool;
    fn set_tool_env(&self, env: Arc<dyn ToolEnv>);                             // GP 6.14
    fn resume_command(&self, s: &Session, p: &Profile) -> Result<CommandSpec, AgentError>;   // chat.md 6.4
    fn set_chat_prefs(&self, prefs: ChatPrefs);                                // thinking summaries, checklist (AS 6.1)
    fn stage(&self) -> Option<Arc<dyn StageConversation>> { None }             // AS-3, Claude only

    // gates (blocking; called on a blocking thread)
    fn policy(&self, p: &Profile, folder: Option<&Path>) -> Result<PolicyView, AgentError>;
    fn policy_files(&self, p: &[Profile], folders: &[PathBuf]) -> Vec<PathBuf>;
    fn inspect_trust(&self, p: &Profile, folder: &Path) -> Result<TrustReport, AgentError>;

    // Settings › Tools, Permissions
    fn tools(&self) -> Option<Arc<dyn AccountTools>> { None }
    fn rules(&self) -> Option<Arc<dyn AccountRules>> { None }

    fn is_fake(&self) -> bool { false }                                        // debug builds, check_cdp
    async fn shutdown(&self, grace: Duration) -> usize;                        // processes the job objects had to end
}

#[async_trait::async_trait]
pub trait SignIn: Send + Sync {
    fn prompt(&self) -> SignInPrompt;        // Browser { can_open_again }, Code { url, code }, Console { terminal }
    async fn open_again(&self, by: &UserAction) -> Result<(), AgentError>;
    async fn wait(&self) -> SignInEnd;       // Ended, Failed { code, message }, Cancelled, TimedOut
    async fn cancel(&self);
}

pub struct Protected {
    pub names_anywhere: Vec<String>,                       // refused wherever they are found
    pub home_dirs: Vec<PathBuf>,                           // config homes of the user's own installs
    pub home_entry: Arc<dyn Fn(&Path) -> bool + Send + Sync>,   // entry inside a config home that is never opened
    pub denied_trees: Vec<PathBuf>, pub view_only_trees: Vec<PathBuf>,
    pub project_dirs: Vec<String>,                         // ".claude", ".codex", ".agents": never moved or trashed whole
}

pub enum AccountEvent { Limits(ProfileId, PlanLimits), Plan(ProfileId, AccountPlan), SignIn(ProfileId),
                        Models(ProfileId, ModelCatalog), Setup(ProfileId), Program }
pub enum LimitsBy<'a> { View(&'a ViewOpen), Click(&'a UserAction) }            // AS 6.5, item 4
pub enum LimitsRead { Fresh(PlanLimits), Unchanged, Unsupported }
pub struct PlanLimits { pub windows: Vec<PlanWindow>, pub using_extra: bool, pub read_at: Timestamp }
pub struct PlanWindow { pub window: String, pub minutes: Option<u32>, pub name: Option<String>, pub model: Option<String>,
                        pub utilization: Option<f64>, pub resets_at: Option<Timestamp>, pub status: Option<String> }
pub struct ProgramStatus { pub state: ProgramState, pub exe: Option<PathBuf>, pub version: Option<String>, pub gate: String,
                           pub verified: String, pub source: Option<String>, pub picked: bool,
                           pub candidates: Vec<InstallCandidate>, pub problem: Option<String>, pub override_active: bool }
pub enum ProgramState { Ready, Missing, TooOld, Unreadable, Checking }
pub struct SetupItem { pub id: String, pub state: String, pub message: Option<String> }
pub struct ChatPrefs { pub thinking_summaries: bool, pub checklist: bool }     // Codex: summary "auto" or "none"
// SignOut = today's LogoutOutcome; ModelCatalog, ModelInfo move here from sessions/options.rs:116-140;
// StageConversation is AS 6.6.2; ToolEnv is GP 6.14; CommandSpec is core's

pub struct ProviderRegistry { … }
impl ProviderRegistry {
    pub fn new(list: Vec<Arc<dyn Provider>>) -> Arc<Self>;
    pub fn all(&self) -> &[Arc<dyn Provider>];
    pub fn get(&self, id: &ProviderId) -> Result<Arc<dyn Provider>, AgentError>;   // "unknownProvider"
    pub fn of(&self, p: &Profile) -> Result<Arc<dyn Provider>, AgentError>;
    pub fn protected(&self) -> Protected;                                          // union
    pub async fn shutdown(&self, grace: Duration) -> usize;
}
```

```rust
#[async_trait::async_trait]
pub trait Chat: SessionHandle {              // SessionHandle: session_id, profile_id, transport, events, answer, interrupt, stop, terminate
    fn caps(&self) -> Capabilities;          // the provider's, corrected for this chat (a server without the experimental API)
    // lifecycle
    async fn launch(&self) -> Result<(), CoreError>;
    async fn wait_stopped(&self, timeout: Duration) -> bool;
    async fn close(&self);
    async fn close_idle(&self, by: &UserAction) -> bool;
    async fn evict(&self, by: &UserAction, for_session: &SessionId, for_title: Option<&str>) -> bool;
    async fn end(&self, by: Option<&UserAction>, grace: Duration) -> bool;     // app exit
    fn is_running(&self) -> bool;
    fn state(&self) -> &'static str;
    fn vendor_session(&self) -> Option<String>;
    fn set_context(&self, profile: Profile, project: Project, trusted: Option<String>);
    fn close_facts(&self) -> Option<CloseFacts>;
    fn may_close(&self) -> bool;
    // messages
    async fn send_message(&self, msg: ChatMessage) -> Result<SentMessage, CoreError>;
    async fn send_now(&self, item: &str) -> Result<SentMessage, CoreError>;
    async fn cancel_queued(&self, by: &UserAction, item: &str) -> Result<(), CoreError>;
    async fn compact(&self, by: &UserAction, focus: Option<&str>) -> Result<(), CoreError>;
    async fn review(&self, by: &UserAction, target: ReviewTarget) -> Result<(), CoreError>;
    async fn rename(&self, title: &str) -> Result<bool, CoreError>;
    fn open_interactions(&self) -> Vec<InteractionRequest>;
    // options
    fn permission_mode(&self) -> String;
    async fn set_permission_mode(&self, mode: &str) -> Result<Applied, CoreError>;
    async fn set_model(&self, model: Option<String>) -> Result<Applied, CoreError>;
    async fn apply_settings(&self, effort: Option<String>, ultracode: bool) -> Result<SettingsApplied, CoreError>;
    async fn set_bypass_opt_in(&self, on: bool) -> Result<BypassOptIn, CoreError>;
    fn folders(&self) -> Vec<String>;
    fn set_folders(&self, folders: Vec<String>);
    // work
    async fn stop_task(&self, by: &UserAction, task: &str) -> Result<(), CoreError>;
    async fn background(&self, by: &UserAction, tool: Option<&str>) -> Result<Vec<String>, CoreError>;
    async fn task_output(&self, by: OutputTrigger<'_>, task: &str) -> Result<TaskOutput, CoreError>;
    // views
    async fn view_reads(&self, by: &ViewOpen) -> Vec<String>;
    async fn check_plan_usage(&self) -> Result<serde_json::Value, CoreError>;
    async fn permission_rules(&self, by: &ViewOpen) -> Result<Option<PermissionRules>, CoreError>;
    async fn mcp_view(&self, by: &ViewOpen, opened: bool) -> McpViewRead;
    async fn mcp_toggle(&self, by: &UserAction, server: &str, on: bool) -> Result<McpViewRead, CoreError>;
    async fn mcp_reconnect(&self, by: &UserAction, server: &str) -> Result<McpViewRead, CoreError>;
    fn mcp_server(&self, server: &str) -> Option<(String, Option<String>)>;
    fn mcp_servers(&self) -> Option<Vec<serde_json::Value>>;
    // extensions (CT)
    async fn choose(&self, by: &UserAction, change: ExtensionChange) -> Result<ChoiceResult, CoreError>;
    async fn reload_extensions(&self, by: &UserAction, kind: ReloadKind) -> Result<ChoiceResult, CoreError>;
    async fn restart_for_choices(&self, by: &UserAction) -> Result<(), CoreError>;
    fn extension_choices(&self) -> ExtensionChoices;
}
```

Every method a provider may lack has a default body that returns `CoreError::Unsupported("notSupported: …")` (or the empty answer). `AccountTools` (open, set, remove, add plans, probe, sign-in, plugin lists and options, skills, hooks; `command_line(kind, name)` as text) and `AccountRules` (list, remove, restore; adding is the CLI's own work on a card) are CT's ports (CT 6.8-6.10, 6.13). New field of `ChatRequest`: `tool_env: ToolEnvChange`. CT 6.13 changes the trait when CT lands: out `mcp_toggle`, `permission_rules`, `restart_for_choices` and the non-plugin forms of `reload_extensions`; in `wake(&UserAction)`, `mcp_enable(&UserAction, server)`, `report_paths()`.

Proof rule unchanged (ADR 0009): `UserAction` and `ViewOpen` are built only inside `#[tauri::command]` handlers; the source-scan test moves to the kit's list and covers `.provider.`, `.tools.`, `.rules.`, `.chat.`, `.handle.` and both adapters.

### 6.3 `monolith-adapter-claude`

`ClaudeProvider` (was `ClaudeAdapter`, same file) implements `Provider`; `ChatSession` implements `Chat`. Behaviour is unchanged. Differences: plan word mapped to `AccountPlan`; `policy()` wraps `policy_view_blocking` with its own `PolicyConfig`; `protected()` = `CREDENTIAL_NAMES`, `is_protected_entry`, `%USERPROFILE%\.claude`, `CLAUDE_CONFIG_DIR`, `%APPDATA%\Anthropic`, `MANAGED_DIR`; `resume_command` = `claude --resume <id>` with the account's config variable (`accounts.rs:340-380`, chat.md 6.4); `AccountPlan` from `auth status` (AS 6.3); `EnvRules` gain the parent markers of Codex (`CODEX_SANDBOX`, `CODEX_SANDBOX_NETWORK_DISABLED`, `CODEX_THREAD_ID`, `CODEX_CI`, `CODEX_MANAGED_BY_*`, `CODEX_INTERNAL_ORIGINATOR_OVERRIDE`) in `remove_names`; `OPENAI_API_KEY` is **not** removed for Claude (it is the user's own tool key there). Cards gain `toolKind`; `search` gains `files: true` for Glob.

### 6.4 New crate `crates/monolith-adapter-codex`

#### 6.4.1 Files

| File | Contents (size estimate) |
|---|---|
| `lib.rs` | `PROVIDER_ID = "codex"`, `GATE = 0.171.0`, `VERIFIED = "0.171.0-alpha.13.2"` |
| `detect.rs` (450) | candidates, checks, version |
| `env.rs` (200) | `EnvRules`, home check |
| `home.rs` (250) | `CODEX_HOME` layout, create, remove, protected entries |
| `proto/{mod,account,model,thread,turn,item,approval,config,mcp,skills,hooks,plugins,sandbox}.rs` (1,800) | serde types of the used subset: every struct tolerant (`#[serde(default)]`, unknown fields ignored, unknown enum words → `Other(String)`), a `Method` impl per request (`NAME`, `EXPERIMENTAL`, `TIMEOUT`) |
| `rpc.rs` (500) | NDJSON client: ids, pending map, timeouts, inbound requests, outbound cap |
| `server.rs` (700) | one app-server per profile: start, handshake, router, idle close, crash |
| `provider.rs` (500) | `CodexProvider: Provider` |
| `signin.rs` (350), `limits.rs` (250), `models.rs` (120), `policy.rs` (200), `trust.rs` (400), `setup.rs` (120) | account parts |
| `tools.rs` (700), `rules.rs` (400) | `AccountTools`, `AccountRules` |
| `chat/{mod,launch,send,queue,modes,map,items,agents,terminals,approvals,plan,usage,extensions}.rs` (3,600) | `CodexChat: Chat` |

#### 6.4.2 Process model

One `codex app-server` per profile, shared by all its chats, started lazily by a launch, a sign-in, or a view that needs account facts; `CODEX_HOME` = `profiles\<id>\codex`; arguments exactly `["app-server"]` (no `--analytics-default-enabled`, no `--enable`, no `-c`); cwd `profiles\<id>\run` (empty, so no project layer is picked up); no window; stdin, stdout, stderr pipes; kill-on-close job. Environment 6.4.5.

- States `stopped → starting → ready → closing`, `failed { reason }`. Start under `ProfileOp::Launch` or `Check`. Two starts coalesce.
- Reader thread: lines up to 64 MiB (`lineTooLong` drops the line); malformed JSON counts and logs a length, never the text. Writer task: bounded queue of 256.
- Idle: no loaded thread, no sign-in, no view for 60 s → close after 15 min without use (60 s when it was only a view): stdin closed, 2.5 s, then the job ends it.
- Crash or exit: every open chat gets `processExited { error: "serverExited", exitCode }`, open cards close (`sessionEnded`), a running turn ends as `turnFailed { subtype: "server_exited", cause: "exit" }`; the next message starts the server again and resumes. Never restarted by itself.
- App exit: `shutdown`: turns are not interrupted by a write (no user asked for it); stdin closes, `grace`, job.
- Calls: default timeout 30 s, `thread/start|resume|fork` 60 s, `turn/interrupt` 8 s, `account/login/start` 20 s; "Server overloaded" (-32001) is `overloaded`, never retried by the app.
- Router: `threadId` → chat (root or child). Notifications for an unknown thread wait in a buffer (256 per thread, 5 s) because `thread/started` and items may come before the answer of `thread/start`; then dropped with a counter.

#### 6.4.3 Handshake

1. `initialize { clientInfo: { name: "monolith", title: "Monolith", version: <app version> }, capabilities: { experimentalApi: true, requestAttestation: false, optOutNotificationMethods: OPT_OUT } }`. `OPT_OUT` = `rawResponseItem/completed`, `rawResponse/completed`, `item/reasoning/textDelta`, `turn/diff/updated`, `turn/moderationMetadata`, `command/exec/outputDelta`, `process/outputDelta`, `process/exited`, `fs/changed`, `fuzzyFileSearch/sessionUpdated`, `fuzzyFileSearch/sessionCompleted`, `remoteControl/status/changed`, `externalAgentConfig/import/progress`, `externalAgentConfig/import/completed`, `thread/readState/changed`, `thread/section/changed`, `thread/attachment/updated`, `thread/prediction/updated`, `thread/project/updated`, `project/changed`, `model/verification`, `model/safetyBuffering/updated`, `app/list/updated`.
2. The answer's `codexHome` must equal the profile's folder (normalised, case-insensitive), else the server is ended: `homeMismatch`. `userAgent` is not kept.
3. `initialized`.
4. `account/read { refreshToken: false }`: `account.type` must be `chatgpt` (else `notSubscription`); the e-mail and `userId` are hashed at once with the installation salt and dropped; `workspaceRouting.chatgptAccountId` is the organization id of the pin. Compared with the profile's pin (`identityChanged`); no account: `notSignedIn` (only account calls are allowed then).
5. `configRequirements/read` (policy), `windowsSandbox/readiness`, `model/list { limit: 100 }` to the end. A method the server does not know (`-32601`) sets that capability off for this server.

If `initialize` refuses `experimentalApi`, or any experimental method answers "requires experimentalApi capability", the server runs in the stable subset: no plan mode, `queue: steer`, no background-terminal list, no `availableDecisions` (the default options of 6.4.8 are used).

#### 6.4.4 The program

Candidates, in this order, each file once: 1 the user's pick (`provider.codex.program`), 2 `PATH` (`codex.exe` only; `.cmd`, `.ps1` shims are followed to the package folder below, never run), 3 npm global `%APPDATA%\npm\node_modules\@openai\codex*` (also the prefix named by a `codex.cmd` in `PATH`): the `codex.exe` found at most six levels down, 4 WinGet `%LOCALAPPDATA%\Microsoft\WinGet\Packages\OpenAI.Codex*` and the target of `…\WinGet\Links\codex.exe`, 5 editor extensions, highest version first: `%USERPROFILE%\{.vscode,.vscode-insiders,.vscode-oss,.cursor,.windsurf}\extensions\openai.chatgpt-*\bin\windows-{x86_64|aarch64}\codex.exe`. `%USERPROFILE%\.codex` is never searched or opened; a program inside it runs only when the user picks it.

Checks (kit `check_launchable`): absolute, regular file, no reparse point in the path, not on a removable or network drive for automatic candidates, PE header, at least 20 MiB, not inside the data root or a project. Version: `codex.exe --version` with `CODEX_HOME` = `runtime\provider-codex\probe` (created empty), 10 s, output `codex-cli <version>`; cached by size and time stamp. Gate: numeric core ≥ 0.171.0 (a pre-release of the gate's core counts). An older program is "too old", a newer one runs. `VERIFIED` is shown in About's tooltip. Lowering the gate needs that version's schema fixture and a green conformance run.

A folder of an editor extension disappears when the extension updates: a failed start (`spawnFailed`) re-runs detection once inside the same click before it is reported.

#### 6.4.5 Home and environment

`profiles\<id>\codex` under the protected DACL, created empty. Monolith writes nothing into it by itself; the one file it edits is `rules\default.rules`, on the user's click (6.4.12). Where the CLI keeps its sign-in is the CLI's choice (its key is per `CODEX_HOME`, V); removal always runs `account/logout` first. Never read or opened by Monolith: `auth.json`, `.credentials*`, `*.sqlite*`, `sessions\**`, `archived_sessions\**`, `history.jsonl`, `log\**`, `.sandbox*\**`, `tmp\**`. Read: `rules\default.rules`, `skills\**\SKILL.md`, `AGENTS*.md` (for the trust report and CT), `config.toml` only through `config/read`.

`EnvRules` of Codex: remove prefixes `CODEX_`, `OPENAI_`, `CHATGPT_`, `AZURE_OPENAI_`, `CLAUDE_`, `ANTHROPIC_`, `OTEL_`, `VSCODE_`, `TERM_PROGRAM`, `CCR_`, `MONOLITH_`, `FAKE_`; remove names: the parent markers of Appendix B (`GIT_AUTHOR_*` and `GIT_COMMITTER_*` are removed per thread, below); never set any `CODEX_*` or `OPENAI_*` except `CODEX_HOME`. Set exactly `CODEX_HOME`, `TERM_PROGRAM=Monolith`, `TERM_PROGRAM_VERSION`, plus the profile's own allowlist (proxy and CA variables, Appendix B.3; `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`). The builder refuses to build a Codex environment without `CODEX_HOME` inside the data root (`EnvError::MissingHome`): no spawn of `codex.exe` can reach `%USERPROFILE%\.codex`. A warning names removed provider variables (names only).

Per chat (the server process is shared), through the thread's `config`: `shell_environment_policy.set.<NAME>` for `PORT` (worktree) and GP's `ToolEnvChange.set`; `shell_environment_policy.exclude` = GP's `unset`; `mcp_servers.<name>.enabled = false` for "Turn off here"; `thread_unload_delay_secs = 0` (so `thread/unsubscribe` frees the thread and its MCP servers at once). The CLI's own default filter (it drops names with KEY, SECRET or TOKEN from its commands' environment) stays as it is.

#### 6.4.6 Chats

`launch()`:

1. Gates, in this order, each with its code: profile live, signed in and pinned; folder trusted for this provider (fingerprint); policy allows the mode (else it falls back to `default` with the warning `modeNotAllowed`); program ready; server ready.
2. New chat: `thread/start`; pending fork: `thread/fork { threadId: <parent>, lastTurnId?, excludeTurns: true }`; else `thread/resume { threadId, excludeTurns: true }`. All with `cwd`, `model`, `approvalPolicy`, `approvalsReviewer`, `sandbox` and `config`. `serviceName`, `threadSource`, `baseInstructions`, `developerInstructions`, `personality`, `dynamicTools`, `environments`, `historyMode` are never sent.
3. "no rollout found" on a chat that never had a user message: `thread/start` again (a thread without a turn may not be on disk, V); otherwise `conversationGone`.
4. Events: `processStarted { pid, transport: "appServer", shared: true, cliVersion, vendorSessionId, resumed, cwd, permissionMode, model, effort, addDirs, profileId }`, `vendorSessionStarted { vendorSessionId, main: true, source: "init", assigned: false, model, permissionMode, cwd, cliVersion, instructionSources }`, `modelsChanged`, `commandsChanged` (slash menu: `compact`, `review`, one per enabled skill), `statusChanged idle`. Plan, limits and catalog travel as `AccountEvent`s, not in a chat's log.

Modes (per `turn/start`, sticky in the server; `thread/settings/update` when idle and experimental):

| Mode | `approvalPolicy` | `sandboxPolicy` | `approvalsReviewer` | `collaborationMode` |
|---|---|---|---|---|
| `default` | `"untrusted"` | `{type:"workspaceWrite", writableRoots, networkAccess:false, excludeTmpdirEnvVar:false, excludeSlashTmp:false}` | `"user"` | `{mode:"default", settings:{model, reasoning_effort, developer_instructions:null}}` once after plan |
| `acceptEdits` | `"on-request"` | same | `"user"` | same |
| `plan` | `"on-request"` | `{type:"readOnly", networkAccess:false}` | `"user"` | `{mode:"plan", settings:{model, reasoning_effort, developer_instructions:null}}` |
| `auto` | `"on-request"` | `workspaceWrite` | `"auto_review"` | as default |
| `bypassPermissions` | `"never"` | `{type:"dangerFullAccess"}` | `"user"` | as default |

`writableRoots` = the chat's Folders list (canonical, existing); the cwd is implied. `collaborationMode.settings.model` is required: the chat's model, else the catalog's default.

`send_message(msg)`:

- Input items (`UserInput`): the text (`{type:"text", text, text_elements:[]}`), then per attachment: image → `{type:"localImage", path}` of the stored copy (`attachments\…\<hash>`; a data URL when storing is off); text and code → a text item `<file name="…">…</file>`; PDF → `attachmentNotSupported`. A leading `/compact` or `/review [text]` becomes `thread/compact/start` / `review/start { target: text ? custom : uncommittedChanges }` (refused while a turn runs). A leading `/<skill>` becomes `$<skill>` in the text plus `{type:"skill", name, path}`.
- `userPrompt` is published before the write (item id = `clientUserMessageId`, a UUID).
- Idle: `turn/start`. A turn runs or a card is open: `thread/queue/add` (`outcome: queued`); in the stable subset `turn/steer { expectedTurnId }` (`outcome: sent`). `activeTurnNotSteerable` or a review or compaction: `held: notSteerable`, nothing is written.
- The server's queue is drained by the server (V). If the spike shows that it is not, the adapter calls `thread/queue/start` once after `turn/completed { status: completed }`, never after an interrupted or failed turn: the message was typed and sent by the user.
- `thread/queue/changed` → `thread/queue/list`; an entry that left the list and appears as `userMessage { clientId }` → `messagesStarted`; one that left without → `messagesCancelled`.
- `send_now(item)`: `thread/queue/delete`, then `turn/steer` (idle: `turn/start`). `cancel_queued(item)`: `thread/queue/delete`.

`interrupt()`: `turn/interrupt { threadId, turnId }`; `interruptSent` event; the queue stays. `terminate()` (second click, "Stop now"): the shell asks first when other chats of the account work (2.8), then the provider ends the whole server.

`close()`/idle (15 min after the last turn, no view, nothing in the background): `thread/unsubscribe`; `processExited { idleExit: true }`. `close_facts()`: turn running, open cards, background terminals, running children, queued messages.

`rename`: `thread/name/set`. `compact`: `thread/compact/start`. Branch: 6.4.6 step 2 at the first launch of the new chat (the source may keep running); `lastTurnId` = `Event.turn_id` of the picked answer.

`resume_command`: program = the resolved `codex.exe`, args `["resume", <threadId>]`, env = the user's default block with `TERM_PROGRAM=Monolith`, `CODEX_HOME` of the account and GP's tool variables, cwd = the chat's folder; the chat's thread is unsubscribed first (chat.md 6.4 locks the conversation). Copying the line is not offered any more.

`stop_task(id)`: child thread → `turn/interrupt` on the child's running turn; terminal → `thread/backgroundTerminals/terminate { threadId, processId }`. `task_output`: the in-memory tail of the command item (64 KiB), else the stored result.

`view_reads`: publishes `contextUsageReported { used, window, categories: null }` from the last usage; no request. `check_plan_usage`: `account/rateLimits/read`. `permission_rules`: from `rules.rs`. `mcp_view`: `mcpServerStatus/list { threadId, detail: "full" }` paged; the events `mcpServer/startupStatus/updated` update it; no polling.

#### 6.4.7 Notifications and items → events

Every text passes the kit's `clean_text` and caps before it leaves the adapter; a hidden character sets `hiddenCharacters`. `turn_id` = the server's turn id, `item_id` = the server's item id. Items of a child thread carry `parentToolUseId` = the item that started it.

| From the server | To Monolith |
|---|---|
| `turn/started` | `statusChanged working`; a turn nobody here asked for carries `origin: "queue" \| "auto"` in its `turnCompleted` |
| `item/started` `userMessage { clientId }` | `messagesStarted { ids: [clientId] }`; without a `clientId` (typed elsewhere): `userPrompt` with `origin: "external"` |
| `item/agentMessage/delta` | `agentTextDelta { messageId: itemId, blockIndex: 0, delta }`, coalesced to 60 ms |
| `item/completed` `agentMessage { text, phase, questions }` | `agentText { messageId, blockIndex: 0, text, phase? }`; `questions` (asynchronous): appended as a list, no card; `moderation` with `moderated: true`: the server's text as it is |
| `item/reasoning/summaryTextDelta`, `summaryPartAdded`; completed `reasoning { summary, content }` | `agentThinkingDelta { messageId: itemId, blockIndex: summaryIndex }`; `agentThinking { text: summary joined, redacted: false, durationMs }`; `content` is dropped |
| `commandExecution` started | `toolCallStarted { toolUseId: itemId, name: "shell", kind, input }`: exactly one action of type `read` → kind `read` `{ file_path, command }`; `listFiles` → `search` `{ pattern: "", path, files: true, command }`; `search` → `search` `{ pattern: query, path, command }`; else `bash` `{ command, cwd }`. `source: userShell` is never created by us and shows as `bash` |
| `item/commandExecution/outputDelta` | `toolOutputDelta { toolUseId, delta }` (transient; per item at most one per 100 ms, 64 KiB live; terminal control sequences stripped) |
| `item/commandExecution/terminalInteraction` | row "Typed into <command>": `other: terminalInput { toolUseId, text }` |
| `commandExecution` completed | exit 0: `toolCallFinished { result { text: aggregatedOutput, truncated, bytes }, structured { v: 1, kind: "shell", tool: "shell", exitCode, status }, durationMs }`; another exit code: `toolCallFailed { error: "Exit code N\n" + output }`; `declined`: `toolCallFailed { error: "declined" }` |
| Still `inProgress` when its turn ends (`processId`) | `taskStarted { taskId: "pty:" + processId, toolUseId, kind: "shell", description: command, background: true }`, `backgroundTasksChanged`; its `item/completed` → `taskEnded { status, summary }` |
| `fileChange` started | per change `n`: `toolCallStarted { toolUseId: itemId + ":" + n, name: "apply_patch", kind: add → "write", else "edit", input { file_path, change, move_to?, unified_diff } }` (diff cut at 256 KiB, `inputTruncated`) |
| `item/fileChange/patchUpdated` | `toolInputProgress` for changes already started; new changes start |
| `fileChange` completed | per change: `toolCallFinished { structured { v: 1, kind: "edit" \| "write", tool: "apply_patch", filePath, patch: hunks (64 KiB cap as for Claude), patchBytes, patchTruncated?, gitDiff { additions, deletions, changes, status } } }`; `failed` → `toolCallFailed`; `declined` as above |
| `mcpToolCall` started, `item/mcpToolCall/progress`, completed | `toolCallStarted { name: "mcp__<server>__<tool>", kind: "mcp", mcpServer, input: arguments }`; `toolProgress { toolUseId, message }`; result text blocks joined, images to the attachment store, `structuredContent` flagged; `error` → `toolCallFailed` |
| `webSearch` | kind `web`, name `web_search`; `search` → `{ query }`, `open_page` → `{ url }`, `find_in_page` → `{ url, pattern }`; finished: `Links: [{title,url}]` (http and https only, 20) |
| `imageView` | kind `read` `{ file_path }`; an image the server can name goes to the attachment store only when it lies in the chat's folders |
| `imageGeneration` | kind `other`, name `image`; `savedPath` inside the chat's folders → file row |
| `plan` (`item/plan/delta`, completed) | `toolInputProgress { name: "plan", kind: "plan", bytes }`; completed: `toolCallStarted` + `toolCallFinished` `{ name: "plan", kind: "plan", input { plan } }`, then the plan card (6.4.8) when the turn ends in plan mode |
| `turn/plan/updated` | `taskListChanged { todos: [{ id: null, content: step, activeForm: step, status: pending \| in_progress \| completed }], source: "todo" }`; `explanation` → `notification` level info once per change |
| `collabAgentToolCall spawnAgent`, `subAgentActivity started`, `thread/started` with `parentThreadId` | `toolCallStarted { name: "spawn_agent", kind: "task", input { description, prompt, subagent_type: agentRole, model } }` + `subagentStarted` + `taskStarted { taskId: childThreadId, toolUseId, parentTaskId, depth, kind: "agent", subagentType, description: nickname or the prompt's first line, prompt (2,000 bytes), background: true }` |
| child `turn/*`, `item/*`, `thread/tokenUsage/updated` | same mapping with `parentToolUseId`; usage → `agentUsage { toolUseId, agentId: childThreadId, messageId, model, usage }` and `taskProgress { tokens, toolUses, durationMs, lastTool }` |
| child `turn/completed`, `thread/closed`, `agentsStates` `completed/errored/interrupted/shutdown` | `taskEnded { status: completed \| failed \| stopped, summary: last agent message (2,000), report }`, `subagentStopped` |
| `collabAgentToolCall` others | `sendInput`, `sendMessage`, `followupTask` → kind `message`; `wait` → kind `agents`, name `wait`; `listAgents` → `agents`; `closeAgent`, `interruptAgent` → kind `other`, name `stop_agent`; `resumeAgent` → `taskUpdated { status: running }` |
| `sleep` | kind `other`, name `sleep` |
| `contextCompaction` started, completed | `compactionStarted`, `compactionFinished { trigger: "manual" \| "auto", preTokens }` (`thread/compacted` is the older form of the same and ignored after an item) |
| `enteredReviewMode`, `exitedReviewMode { review }` | `notification { code: "reviewStarted" }`; the review text → `agentText` |
| `hookPrompt`, `hook/started`, `hook/completed` | CT's `hookRun { event, matcher, status, durationMs, source }` (no output kept) |
| `item/autoApprovalReview/started` | `toolProgress { toolUseId: targetItemId, message: "underReview" }` |
| `item/autoApprovalReview/completed` denied or timed out | `permissionDenied { toolUseId: targetItemId, toolName, reasonType: "classifier", reason: rationale }` |
| `thread/tokenUsage/updated` | `usageUpdated { messageId, usage { input: inputTokens - cachedInputTokens, cacheRead: cachedInputTokens, cacheWrite: cacheWriteInputTokens, output: outputTokens, thinking: reasoningOutputTokens }, contextTokens: last.totalTokens, contextWindow: modelContextWindow, model }` from `last`; skipped when `total` did not change; outside a turn it only sets the context |
| `turn/completed` completed | `turnCompleted { durationMs, usage (sum of the turn's `last` values), contextTokens, contextWindow, modelUsage [{ model, … }], lastAssistantMessage, queuedTurns, userMessageIds, origin }`, `statusChanged idle` |
| `turn/completed` interrupted | `turnFailed { subtype: "error_during_execution", interrupted: true }`, `idle` |
| `turn/completed` failed | `turnFailed { subtype, cause, limit, message: error.message (cleaned, 2,000) }` (chat.md 6.2) by `codexErrorInfo`: `usageLimitExceeded`, `sessionBudgetExceeded` → `usage_limit`, cause `limit`, `limit { resetsAt, window }` from the account's record (credits: window `credits`); `contextWindowExceeded` → `context_full`, `contextFull`; `unauthorized` → `not_signed_in`, `auth` and `statusChanged error notSignedIn`; `modelNotFound` → `model_not_found`, `modelNotFound`; `sandboxError` → `sandbox`; `rateLimitExceeded`, `serverOverloaded`, `flexUnavailable`, `policyCapacityUnavailable` → `overloaded`; `cyberPolicy`, `bioPolicy`, `misalignmentPolicyViolation`, `tooManyDenials`, `inferenceHookDenied` → `refused`; `httpConnectionFailed`, `responseStream*`, `responseTooManyFailedAttempts` → `api_error`, `network`; `badRequest` → `bad_request`, `other`; the rest → `api_error`, `other` |
| `error { willRetry: true }` | `other: apiRetry { error }` (one quiet line, replaced) |
| `model/rerouted` | `other: modelRerouted { from, to }` |
| `warning`, `guardianWarning`, `windows/worldWritableWarning`, `configWarning`, `deprecationNotice` | `notification` (level warning; the two last only to Context › Log) |
| `thread/status/changed` | `systemError` → the running turn fails; `active [waitingOnApproval\|waitingOnUserInput]` is only compared with our open cards (a mismatch logs a counter) |
| `thread/closed` of a root thread nobody asked for | `processExited { idleExit: true }`; the next message resumes |
| `thread/name/updated` | ignored when it is our own rename; else `chatRenamed { title, source: "cli" }` |
| `thread/settings/updated` | `permissionModeChanged` / `modelChanged` / `effortChanged` when it differs from ours and was not asked here |
| `thread/goal/*`, realtime, remote control, apps, anything unknown | dropped; unknown item types once per type → `warning { code: "unknownMessage", type }` to the Log |

#### 6.4.8 Server requests → cards

`RequestId` is ours (UUID); the RPC id stays in memory. Expiry 3,600 s as for Claude: the request is declined, `interactionClosed expired`. `serverRequest/resolved` without our answer → `interactionClosed cancelled`. A card answers only from `interaction_answer` (a click); nothing else writes a response with a positive decision. Not routable, unknown or malformed requests are refused: approvals with `decline`, everything else with error -32601.

| Request | Card | Payload | Options (offered by the server; order kept) → response |
|---|---|---|---|
| `item/commandExecution/requestApproval`, kind `command` | permission, `toolKind: "bash"` | `toolName: "shell"`, `toolInput { command, cwd }`, `toolUseId: itemId`, `cwd`, `description: reason`, `access` (from `additionalPermissions`), `agentId`/`agentType` for a child | `accept` → "Allow once" (allowOnce); `acceptForSession` → "This command, in this chat" (allowSession, scope `session`); `acceptWithExecpolicyAmendment` → "Commands that start with <prefix>, in every chat of this account" (allowAlways, scope `accountRules`, detail `{type:"execPrefix", prefix}`); `decline` → "Deny"; `cancel` → only with "Deny and stop" (`interrupt: true`) |
| same with `networkApprovalContext` | `toolKind: "network"` | + `network { host, protocol }` | + `applyNetworkPolicyAmendment` (allow) → "<host>, in every chat of this account" (allowAlways); a `deny` amendment is not offered |
| same, kind `writeStdin` | `toolKind: "stdin"` | `toolInput { text: command }`, the running command from its item | accept, decline, cancel |
| same, kind `humanCommand` | not declared, never sent; refused if it comes | | |
| `item/fileChange/requestApproval` | `toolKind: "edit"` (`write` when every change is an add) | `toolInput { changes: [{ file_path, change, move_to?, unified_diff }] }` from the item, `grantRoot`, `description: reason` | accept; `acceptForSession` → "Edits, in this chat" ("Edits in <grantRoot>, in this chat"); decline; cancel |
| `item/permissions/requestApproval` | `toolKind: "access"` | `access { network, read[], write[], entries[] }`, `description: reason` | "Allow once" → `{ permissions: as asked, scope: "turn" }`; "In this chat" → `scope: "session"`; Deny → `{ permissions: {}, scope: "turn" }` |
| `item/tool/requestUserInput` | question | `form` schema: per question `{ type: string, title: header, description: question, oneOf: options with descriptions, "x-other": isOther, "x-secret": isSecret }`, `blocking: isBlocking` | "Submit" → `{ answers: { id: { answers: [label or own text] } } }`; "Skip" → `{ answers: {} }`. Secret answers never reach an event, a log, the store or `AnswerRecord` ("Answered") |
| `mcpServer/elicitation/request` form | elicitation | `requestedSchema` through the existing schema form, `serverName` | accept with content, decline, cancel |
| same, url | elicitation, url mode | full URL, opened only through the link dialog | accept ("I have finished"), decline |
| same, `openai/form`, `openaiForm`, `openai/userVerification` | none | | declined (`extensions` are not declared) |
| `item/tool/call`, `attestation/generate`, `account/chatgptAuthTokens/refresh`, `applyPatchApproval`, `execCommandApproval` | none | | error -32601; the token refresh is never answered with data |
| plan (client side, after a `plan` item in a turn of plan mode) | planApproval | `toolInput { plan }` | "Start" (allowOnce) → `turn/start` with the text "Implement the plan." in `default`, or in the mode picked beside it (`acceptEdits`, `auto`: options of kind allowSession with a `setMode` detail, as Claude's); "Keep planning" (deny) → stays in plan, its text goes as the next message. The chat's mode changes with the choice, on the same click; text given with Start is sent by the UI right after (chat.md 2.18) and joins the turn |

Every answer builds `AnswerRecord` (chat.md 6.1) before `interactionAnswered`. Deny with a note: the decline is written first, then, when the turn still runs, `turn/steer` with the note as an ordinary user message (it appears in the transcript). Deny without a note writes only the decline. Auto review (`auto` mode) sends no card; its denials are the rows above.

#### 6.4.9 Accounts

- **Link, sign in again** (`SignInStart { method, by link or profile }`): server up, `account/login/start { type: "chatgpt" }` → `authUrl` must be https on `auth.openai.com` or `chatgpt.com` (or a subdomain), else refused; opened with the system browser by `open_external` on the user's click (no embedded page, nothing read from it). `{ type: "chatgptDeviceCode" }` → `verificationUrl` (same check) and `userCode` (shown, never logged). One sign-in per machine at a time across Codex accounts (the CLI listens on a fixed local port). Wait for `account/login/completed { loginId, success, error }`, at most 10 minutes; then `account/read`. `apiKey`, `chatgptAuthTokens`, `amazonBedrock*` types are never sent. `useHostedLoginSuccessPage`, `appBrand`, `codexStreamlinedLogin` are never sent.
- **Check**: server up, `account/read`; verdict from type and pin. `SignInCheck.plan` from `planType`, `expires: None`.
- **Sign out**: `account/logout`, `account/read` must be empty; server ended. **Remove**: sign out, server ended, `remove_profile_files` (the profile's own folder only).
- `account/updated` → `AccountEvent::SignIn`/`Plan`; a changed identity while chats run: open chats refuse their next message (`chatIdentityChanged`), nothing is stopped.
- **Limits**: `account/rateLimits/read` on handshake when a view or chat needs it, on `ViewOpen` (60 s floor), after `turn/completed` (60 s floor), and `account/rateLimits/updated` (sparse: only present fields replace). Mapping: `primary`, `secondary` of the bucket `codex` (else `rateLimits`) → `PlanWindow { window: 300 min → "five_hour", 10080 → "seven_day", else "w<minutes>", minutes, name: null, utilization: usedPercent / 100, resetsAt: seconds → ms, status: rejected when used ≥ 100 or rateLimitReachedType is set or ordinaryUsageAllowed is false, else allowed }`; other buckets with a `limitName` add windows with `name` and `model: normalModelSlug` (model windows). `usingExtra` = credits are used while a window is full. `limits-changed` as in AS 6.5; AI's LimitWatch gets the record without a session. `LimitsBy::View` and `LimitsBy::Click` both may start the server; a view at most once a minute per account. `rateLimitUpsell`, `rateLimitResetCredits`, credits balances and spend controls are dropped.
- **Models**: `Model` → `ModelInfo { value: model, displayName, description, supportedEffortLevels, defaultEffort, inputImages, isDefault, usageCredits: false }`; stored per profile as today (`profile.models.<id>`).

#### 6.4.10 Trust

`thread/start` with a writable sandbox makes the CLI itself record the project as trusted in the account's `config.toml` (B, V). So Monolith's gate runs first and lists what Codex would load from the folder; "Trust" is the user's consent for that list, and the launch is refused while the fingerprint differs. Findings (kit scan: no links followed, size caps, text shown cleaned): `AGENTS.md`, `AGENTS.override.md` (and configured fallback names) from the folder up to the repository root, `.codex/config.toml` (MCP servers with their commands, `shell_environment_policy`, `model_providers`, `notify`, sandbox and approval keys), `.codex/hooks.json` and hook tables, `.codex/rules/*.rules`, `.codex/agents/*`, `.agents/skills/*/SKILL.md`, plugin manifests named there. Red findings (refused, `blocked`): a `model_provider` with another base URL, `chatgpt_base_url`, `openai_base_url`, `cli_auth_credentials_store`, `forced_login_method`, an env policy that sets `CODEX_*`/`OPENAI_*`. Records: `project.trust.<project>` stays Claude's, `project.trust.codex.<project>` and `worktree.trust.codex.<worktree>` are new; the account's own skills and hooks (`CODEX_HOME`, `%USERPROFILE%\.agents\skills`) are the user's and listed in Context only. Project hooks additionally have the CLI's own trust (`trustStatus`): shown in CT, trusted there by a click (`config/batchWrite` of `hooks.state.<key>.trusted_hash = <currentHash>`, V).

#### 6.4.11 Policy

`configRequirements/read` per server start and on `policy_view`. Effects: `allowedSandboxModes` without `danger-full-access` or `allowedApprovalPolicies` without `never` → `BypassUnavailable`; `allowedApprovalsReviewers` without `auto_review` → `AutoUnavailable`; without `workspace-write` → `ModesRestricted` (only Plan and Ask first with a read-only sandbox); `allowManagedHooksOnly` → `NoHookRoute`; `allowedLoginMethods` without `chatgpt` → `SignInEnforced` (linking refused); `allowBrowserAndComputerUse`, network and model requirements → a "limited by your organization" line each, names only. Values never leave the adapter. The requirement file or cloud source is named by kind (`VendorRequirements`), not by path.

#### 6.4.12 Tools and rules

| CT operation | Codex |
|---|---|
| MCP list, state, tools | `mcpServerStatus/list` (with the thread for a chat, without for the account); `mcpServer/startupStatus/updated` |
| Add, change, remove a server | `config/batchWrite { edits: [{ keyPath: "mcp_servers.<name>", value, mergeStrategy: "replace" }], reloadUserConfig: true }`; secrets go as `env_http_headers`/`bearer_token_env_var` names only, a literal secret is refused (as for Claude); then `config/mcpServer/reload` |
| On, off for the account | `mcp_servers.<name>.enabled` |
| On, off in this chat | thread config override; takes effect after `unsubscribe` + `resume` (idle chats at once, working ones after the turn, "From the next message") |
| Sign in to a server | `mcpServer/oauth/login { name, threadId? }` → `authorizationUrl` through the link dialog; `mcpServer/oauthLogin/completed` |
| Skills list, on/off | `skills/list { cwds: [cwd] }`, `skills/config/write { path \| name, enabled }`, `skills/changed` |
| Plugins, marketplaces | `plugin/list`, `plugin/installed`, `plugin/install`, `plugin/uninstall`, `marketplace/add\|remove\|upgrade` (user click, names and sources shown first) |
| Hooks | `hooks/list { cwds }`; on/off and trust through `hooks.state` keys |
| Permissions page | `rules.rs`: reads `CODEX_HOME\rules\default.rules` (256 KiB) and lists only whole statements `prefix_rule(pattern=[…literals…], decision="allow"\|"prompt"\|"forbidden")`; others are shown as "Custom rule" without an action; removing writes the file without exactly that statement (hash check, backup in memory for Undo); adding happens only through the server's own amendment on a card |

Every write is `UserAction`, refuses a policy-managed key, and re-reads.

#### 6.4.13 Windows sandbox

`windowsSandbox/readiness` → `SetupItem { id: "windowsSandbox", state: ready \| notConfigured \| updateRequired }`; `run_setup` → `windowsSandbox/setupStart { mode: "elevated" \| "unelevated", cwd }`, completion by `windowsSandbox/setupCompleted { success, error }` (10 minutes). The elevated form shows Windows' UAC prompt from the CLI's own helper; Monolith never elevates. Not ready: chats start all the same; the server falls back to asking or read-only (V) and the line of 2.3 says so.

#### 6.4.14 Error codes

`programMissing`, `programTooOld`, `versionUnreadable`, `installRejected`, `spawnFailed`, `serverFailed`, `serverExited`, `homeMismatch`, `handshakeTimeout`, `notSignedIn`, `notSubscription`, `identityChanged`, `identityUnavailable`, `signInRunning`, `portBusy`, `signInTimeout`, `signInRefused`, `signInFailed`, `trustRequired`, `trustBlocked`, `modeNotAllowed`, `conversationGone`, `conversationOpen`, `notSteerable`, `attachmentNotSupported`, `overloaded`, `rpcTimeout`, `rpcRefused` (message cleaned), `notSupported`, `setupFailed`, `devCdpActive`. Server messages are shown cleaned and cut at 500 characters; they never carry a URL query (redact).

### 6.5 Shell refactor (`src-tauri`)

| File | Change |
|---|---|
| `runtime.rs` | `Runtime { providers: Arc<ProviderRegistry>, agent: Arc<AgentConfig>, … }`. `AgentConfig` (kit) holds paths, app version, base environment, identity salt, session options, locks, dev capture. `start()` builds hub and relay for Claude, then `ClaudeProvider` and `CodexProvider`; a provider that cannot start is registered with a failed program, never left out. `for_tests` registers both without a program. `DEV_FAKES: [("claude", "MONOLITH_DEV_CLAUDE_EXE", "fake-claude.exe", "FAKE_CLAUDE_"), ("codex", "MONOLITH_DEV_CODEX_EXE", "fake-codex.exe", "FAKE_CODEX_")]`; `check_cdp` = `providers.all().all(is_fake)` for providers that have a program; a real program without a fake is hidden while CDP is open |
| `sessions/mod.rs`, `lifecycle.rs`, `options.rs`, `branch.rs`, `tasks.rs`, `usage.rs`, `bypass.rs`, `permissions.rs`, `identity.rs`, `export.rs` | `Arc<dyn Chat>`; `provider_of(rt, &profile)`; `session.provider_id = profile.provider_id`; `vendor_sessions` empty when `new_conversation()` is `None`; `resume_target` from the provider; `effort: String`; `options::remember_cli_report` for Claude only (event `claudeCodeVersion`), `cliVersion` for every provider; export writes "## Claude" / "## Codex" from `short` and "- {program} session: `id`" |
| `sessions/lifecycle.rs:227-250` | eviction only when the provider has `session_cap` |
| `profiles.rs`, `link.rs` (AS-2), `terminals.rs` | `SignIn` in place of `LoginProcess`; a protocol sign-in has no terminal (`terminalId: null`). `sign_in_may_start`: also one protocol sign-in per provider (`signInRunning`) |
| `accounts.rs` | `AccountMeta { plan: Option<AccountPlan>, plan_at }`; `chat_terminal.rs` (chat.md 6.4) calls `resume_command` |
| `policy.rs` | tick over `policy_files` of every provider; `policy_view(profile, project)` dispatches |
| `trust.rs` | records per provider (6.4.10); `project_trust_status(project, worktree, profileId)` and `project_trust_accept` gain the profile |
| `extensions.rs`, `library.rs`, `mcp_library.rs`, `registry.rs` | until CT lands: `provider.tools()` or `notSupported`; Claude's implementation moves behind it |
| `git.rs`, `worktrees.rs`, `workspace/mod.rs`, `fsproto/*` | `registry.protected()` |
| `quit.rs`, `policy.rs`, `lsp_manager.rs`, `office.rs`, `external/freecad.rs`, `lib.rs` | kit functions |
| `ipc.rs`, `ipc/acl_commands.rs` | block "Providers" |

Account events: one task per provider drains `account_events()`: limits → `remember_limits(None)`, plan → `note_plan`, sign-in → re-check under `ProfileOp::Check`, models → `profile.models.<id>`, setup and program → events 6.8.

### 6.6 Commands (each also in `ipc.rs` and `ipc/acl_commands.rs`)

| Command | Arguments → result | Errors | Proof |
|---|---|---|---|
| `providers_list` | `() → ProviderView[] { id, name, short, avatarLetter, installUrl, modes[], signIn[], capabilities, program: ProgramView }` | - | - |
| `provider_program_refresh` | `(providerId) → ProgramView { state: ready\|missing\|tooOld\|unreadable, version, gate, verified, path, source, picked, candidates[], problem, overrideActive }` | `unknownProvider` | click |
| `provider_program_browse` | `(providerId) → ProgramView \| null` (native open dialog, `*.exe`; null: cancelled) | `installRejected`, `programTooOld`, `versionUnreadable` (nothing is stored then) | click |
| `provider_program_clear` | `(providerId) → ProgramView` | - | click |
| `profile_link_start` (AS) | `mode` gains `"code"`; → `{ linkId, terminalId: string \| null }` | AS + `portBusy`, `signInRefused` | click |
| `profile_link_open` | `(linkId) → null` (opens the same page again) | `noLink` | click |
| `profile_link_method` | `(linkId, mode) → { terminalId }` (cancels the running method, starts the other in the same pending folder) | `noLink`, as start | click |
| `profile_sign_in_start` | `(profileId, mode, cols, rows, onOutput, onEvents) → { linkId, terminalId }`; `profile_link_open`, `_method`, `_cancel` then work on it; replaces `profile_login_start` | `sessionsRunning`, `signInRunning` | click |
| `profile_sign_in_check` | `(profileId, acceptFingerprint) → ProfileView`; replaces `profile_check_sign_in` | as today | click |
| `profiles_limits_refresh` | `(profileIds) → null`; results as `limits-changed` (60 s floor per account; no Claude process) | - | view |
| `profile_limits_check` (AS) | Codex: `account/rateLimits/read` through the app-server, no probe chat | AS | click |
| `profile_models` | `(profileId, refresh: bool) → ModelCatalog` | `notSignedIn`, `programMissing` | view when `refresh` |
| `profile_setup` | `(profileId) → SetupItem[] { id, state, message }` | - | view |
| `profile_setup_run` | `(profileId, item, choice) → null`; end by `account-changed` | `setupFailed`, `notSupported` | click |
| `session_start` | unchanged here (`handoffFrom` is AS-3's) | + codes of 6.4.14 | click |
| `session_branch` | `+ atTurn: string \| null` (only with `forkAtMessage`) | `notSupported` | click |
| `session_compact`, `session_review` | `(sessionId, note \| null)`, `(sessionId, target)` → null | `notSupported`, `sourceBusy` | click |
| `project_trust_status`, `project_trust_accept` | `+ profileId` | as today | - / click |

Sign-in channel (`TerminalEvent`, AS): added `signInPrompt { kind: "browser" | "code" | "console", canOpenAgain, code, url }`; `linked`, `linkEnded { code, message }` as in AS. Project trust commands take the profile because trust is per provider.

### 6.7 Storage and migrations

No SQL migration. New settings keys: `provider.<id>.program` (picked path or absent), `chat.defaults.<provider>` `{ model, effort }`, `project.trust.codex.<project>`, `worktree.trust.codex.<worktree>`. Changed: `profile.meta.<id>` `{ plan: AccountPlan, planAt }` (an older plain word is mapped by AS's migration, unknown words keep their text with kind unknown), `profile.limits.<id>` windows gain `minutes`, `name`, `model` (serde default), `profile.models.<id>` rows gain `defaultEffort`, `inputImages`, `isDefault`, `usageCredits`. AS's `settings_migrate` copies nothing for this area. A pending link of any provider uses AS's `link-pending.json` (provider id inside); the sweep asks that provider's `check_sign_in`. Codex rows of chats keep `vendor_sessions: []` until the first launch; `data` of older rows reads unchanged (tests: a v4 database with Claude chats opens, resumes, branches).

### 6.8 Events

Tauri: `providers-changed { providerId }`, `account-changed { profileId, what: "signIn" \| "plan" \| "models" \| "setup" }`, `limits-changed` (AS). Session log, new `other` kinds: `modelRerouted { from, to }`, `terminalInput { toolUseId, text }`. New transient kind `toolOutputDelta`. Everything else uses documented kinds; `docs/design/chat-structured.md` §2 gets the column "Codex".

### 6.9 New crate `crates/fake-codex` (dev only)

Binary `fake-codex`: `--version`, `app-server [--listen stdio://]`, `login status`, `resume <id>` (prints and exits). Files: `main.rs`, `rpc.rs` (envelope, ids, strict: unknown method → -32601, calls before `initialize` → "Not initialized", a second one → "Already initialized"), `state.rs` (in `CODEX_HOME`: `fake-state.json` with account, threads, queue, config, rules), `account.rs`, `config.rs`, `models.rs`, `mcp.rs`, `skills.rs`, `hooks.rs`, `thread.rs`, `turn.rs`, `scenarios/*` (one file per word), `knobs.rs` (table as in fake-claude, with a test that every `FAKE_CODEX_` read is listed), `schema.rs` (validator used by tests).

Prompt words, the same as fake-claude's where both exist: `think`, `read`, `tool`/`perm` (command approval), `hidden`, `outside`, `editfile`, `editpair` (two-file patch), `big`, `agent`, `background` (child thread that outlives the turn), `nested`, `todo`, `ask`, `plan`, `elicit`, `bgshell` (background terminal), `mcpcall`, `skill`, `autodeny`, `refusal`, `limits`, `usage`, `previews`, `notify`; own ones: `network`, `access`, `stdin`, `websearch`, `compact`, `review`, `reroute`, `retry`, `fulllimit`, `contextfull`, `signedout`, `crash`, `hang`, `flood`, `unknownitem`, `image`. Knobs: `FAKE_CODEX_LOG` (JSON lines: method names and ids, never texts), `_SEED`, `_VERSION` (0.171.0-alpha.13.2), `_ACCOUNT` (`chatgpt\|none\|apikey\|bedrock`), `_EMAIL`, `_WORKSPACE`, `_PLAN`, `_LOGIN` (`ok\|fail\|slow\|port\|never`), `_LOGIN_MS`, `_DEVICE` (`ok\|unsupported`), `_LIMITS` (`ok\|high\|full\|none\|credits`), `_SANDBOX` (`ready\|notConfigured\|updateRequired`), `_REQUIREMENTS` (`none\|noBypass\|readOnly\|managedHooks\|noChatgpt`), `_EXPERIMENTAL` (`1\|0`), `_QUEUE` (`drain\|hold`), `_MCP`, `_SKILLS`, `_HOOKS`, `_STEP_MS`, `_HOME` (`match\|other`: what `initialize` returns), `_CRASH` (`initialize\|turn\|idle`), `_STDERR`.

### 6.10 Tests

| Where | What |
|---|---|
| `monolith-agent` | moved unit tests stay with their modules; `EnvRules` (both providers, poisoned environment: exact child environment, no removed name, `CODEX_HOME` required); `Protected` union; registry |
| `adapter-codex` unit | `proto` round trips and unknown fields/variants; `detect` (candidate order, shims not run, links, network drive, small file, editor folder versions 26.1120 > 26.1117, gate and pre-release compare); `home` protected entries; `limits` mapping (sparse merge, seconds, unknown windows, reached without reset, credits); `map` golden files per item type; usage maths (cached tokens, repeated totals, resume totals, two models); approvals (each decision → exact JSON, offered options only, refusal of unknown requests, secret answers); trust findings and red findings; policy table; rules parser (only literal statements, byte-identical rest); device and browser addresses (host check); error mapping |
| Schema conformance | `fixtures/codex/0.171.0-alpha.13/schema.json` (trimmed closure of the used methods, notifications, requests and items; descriptions stripped; ~95 KB; made by `scripts/codex-schema.mjs` from `codex app-server generate-json-schema --experimental` under an isolated home). Test: every request the adapter can build and every message fake-codex can send validate (small validator in `fake-codex/src/schema.rs`: `$ref`, type, properties, required, oneOf/anyOf, enum, const, items, additionalProperties). A second test fails when `VERIFIED` and the fixture's folder differ |
| `runtime-tests/tests/codex_*.rs` with `rt-fake-codex` | `codex_lifecycle` (start, stream, resume after idle, crash, home mismatch, below gate), `codex_signin` (browser, code, cancel at each step, fail, port, API key refused, pin change, sign out, two accounts with two homes), `codex_cards`, `codex_queue` (both queue kinds, steer, take back, send now, interrupt), `codex_modes` (exact approval and sandbox per mode, plan → start, policy fallback), `codex_agents`, `codex_terminals`, `codex_usage`, `codex_limits`, `codex_mcp`, `codex_skills`, `codex_rules`, `codex_trust`, `codex_branch` (whole, at a turn), `codex_attachments`, `codex_secrets` (no e-mail, workspace id, code, authUrl query, secret answer in events, log, capture), `codex_env` |
| R7: provider suite | `runtime-tests/tests/provider_suite.rs`: one list of ~25 behaviours (first message, queue, stop, approve, deny with note, question, edit rows with counts, failed command, plan, branch, rename, idle close and resume, crash, limit row, usage totals, agent rows and stop, attachments, hand-off text, export, trust refusal, identity change, bypass opt-in, replay after restart, event order invariants, no unknown kinds) run against fake-claude and fake-codex by the same code |
| Shell | source scans updated (`.provider.`, `.tools.`, `.rules.`, both adapters), ACL test, bindings, `workspace` denies `%USERPROFILE%\.codex` and a foreign `CODEX_HOME`, removed provider renders |
| `scripts/*.test.mjs` | clean-env accepts only a workspace-built `fake-codex.exe` for `MONOLITH_DEV_CODEX_EXE`, `FAKE_CODEX_*` only next to it; real `codex` only with `-ProfileId` and the allowlisted subcommands |

### 6.11 Dev scripts

`clean-env.ps1`: `codex` handled like `claude`: a real one needs `-ProfileId`, gets `CODEX_HOME=%LOCALAPPDATA%\Monolith-dev\profiles\<id>\codex`, a cwd under `scratch\`, and only `--version`, `login status`, `app-server`, `app-server generate-json-schema|generate-ts`; `login`, `logout`, `exec`, `resume`, `mcp add`, `update` are refused. `login-profile.ps1 <id> -Provider codex` (run by the user) starts `codex login` in that home. `CleanEnvOnlyNames` gains `MONOLITH_DEV_CODEX_EXE`; knob prefix list; `NeverSet` gains the Codex names. `scripts/codex-schema.mjs [--exe <path>]`: isolated temp `CODEX_HOME`, generates and trims the fixture, prints the diff of methods and fields against the stored one. `.gitattributes`: `fixtures/codex/** -text`.

### 6.12 Docs

ADR "Codex provider policy" (login owned by the CLI, credential access forbidden, billing surface unknown, no originator override, experimental API, sandbox set-up, trust record; Appendix C asks for it before the adapter), ADR "Provider registry" (R7), `docs/design/providers.md` (this document's §6 as the living contract), `chat-structured.md` §2 column, brief 3.3 and Appendix B (Codex environment), Appendix C (done), CLAUDE.md constraint 2 wording ("`auth.json`" and the §3.2 list) and dev loop, `portability.md` (Windows-only: detection places, sandbox), `docs/research/spikes.md` entry.

---

## 7. Shared files and order

### 7.1 Interfaces with the other areas

| Area | Point |
|---|---|
| AS | AS-2 builds chip, menu, `LinkAccountDialog`, `SignInSteps` with their Claude steps, limits store and card, `link.rs`, `names.ts`; AS-3 builds the hand-off and "Continue in"; this area builds the trait they call (`Provider`, `SignIn`, `LimitsBy`, `stage()`), the code step, program and sandbox cards, Codex limits and sign-in, `orgRules`' modes line. Continue in place needs `continueInAccount` and `Provider::stage()` (Claude only) |
| CH | `cause`/`limit` from every adapter, `AnswerRecord`, `resume_command`, capabilities list, `ProgramLine`, `OutputTail`, `payload.toolKind`, plan options, `toolOutputDelta`, optional `agentText.phase` |
| AI | `LiveSession.chat: Arc<dyn Chat>`; LimitWatch takes a record without a session; `agentUsage`, `taskStarted.prompt`, `taskEnded.report` also from Codex |
| CT | ports `AccountTools`, `AccountRules`; `hookRun`; CT-1/CT-2 rebase onto PC-1's moves. The Codex half is PC-2 |
| GP | `ToolEnv` is called by both providers; Codex: `set` → `shell_environment_policy.set`, `unset` → `exclude`. Never `GIT_CONFIG_*` |
| SH | first start uses `providers.anyReady`; `cli_status` goes |
| FE | `Protected` in `deny_spec`; `.codex` and `.agents` project folders are guarded like `.claude`; `isEdit(tool)` |
| DS | slate for the first Codex account (there) |
| BR | nothing (vendor hosts are closed already) |

### 7.2 Hot spots

`src-tauri/runtime.rs`, `sessions/{mod,lifecycle,options,branch}.rs`, `profiles.rs`, `trust.rs`, `policy.rs`, `workspace/mod.rs`, `ipc.rs`, `ipc/acl_commands.rs`; `crates/monolith-core/{model,capabilities,events,paths}.rs`; every file of `crates/monolith-adapter-claude` (moves); `crates/runtime-tests/tests/common/mod.rs`; `lib/runtime/{types,ports,ipc}.ts`, `lib/ipc/bindings.ts` (generated at merge); `lib/chat/{tools,models,composer}.ts`, `lib/chat/events/{tools,conversation}.ts`, `lib/cards/{model,diff}.ts`, `components/cards/PermissionBody.svelte`, `components/composer/OptionChips.svelte`; `stores/{accounts,link,options,home,sessions}.svelte.ts`; `i18n/en/*`; `dev/mocks/accounts.ts`; `scripts/clean-env.ps1`, `scripts/lib/MonolithDev.psm1`; `Cargo.toml`, `Cargo.lock`, `deny.toml`.

### 7.3 Order

1. **PC-1** with DS-1 to DS-3, right after the rename: before SH, AS-2, CH's 6.1-6.2, AI-1, CT-1, CT-2 (AS's landing order has it there). It changes no behaviour and no screen; its moves are `git mv` plus re-exports, so a package already under way rebases mechanically.
2. **PC-2** in parallel with the UI areas (own crates; shared files: `Cargo.toml`, `Cargo.lock`, `deny.toml`, the runtime-tests harness). The shell does not register Codex before PC-3.
3. AS-1, AS-2, CH-1 to CH-3, AS-3.
4. **PC-3**, then **PC-4** (the Codex tile, rows and screens appear only now).
5. The user-present real-CLI spike (S-Codex; the user signs in with their own ChatGPT account in a dev home, the agent never does) before the next stable build. It decides the points marked V, in this order: handshake and `codexHome`; sign-in in an isolated home; `thread/start` trust record; `untrusted` behaviour for edits and for approved commands; sandbox not configured; queue draining; child-thread notifications; `shell_environment_policy` overrides; `thread_unload_delay_secs`; token totals on resume; limits push; device code; hook trust key. A failing point turns its capability off; none of them blocks the rest.

## 8. Work packages

### PC-1 Provider kit and registry (XL, Rust)
- **Scope:** 6.1, 6.2, 6.3, 6.5 (Claude only), removals of §3 that are Rust; `providers_list`, `provider_program_*`.
- **Files:** `crates/monolith-agent/*` (moves), `crates/monolith-core/src/{capabilities,adapter,model,paths,events,policy,permissions,redact}.rs`, `crates/monolith-adapter-claude/src/*`, `apps/desktop/src-tauri/src/{runtime,profiles,accounts,trust,policy,terminals,quit,git,worktrees,workspace,fsproto,extensions,library,mcp_library,registry,lsp_manager,office,external,attachments,lib}.rs`, `sessions/*`, `crates/runtime-tests/*`, bugs 9.1-9.6, 9.8, 9.9, frontend `lib/providers/{types,store,words}.ts` and the bindings.
- **Commits:** (1) kit skeleton and moves with re-exports, (2) traits and `ClaudeProvider`, (3) shell on `dyn Chat`/registry, (4) re-exports out, (5) PTY chat out (optional).
- **Accept:** full gate green after each commit; no behaviour change (fake-claude conformance and all `structured_*` tests untouched except imports; event logs of five recorded chats byte-identical before and after); `grep -rn monolith_adapter_claude apps/desktop/src-tauri/src` only in `runtime.rs` (construction), the Claude-only commands that wait for CT's ports, and tests; source scans updated; stored v4 database opens, resumes and branches; release build starts.
- **Depends:** rename (done). **Size:** XL.

### PC-2 `monolith-adapter-codex` and `fake-codex` (XL, Rust)
- **Scope:** 6.4, 6.9, 6.10 (Rust), 6.11, schema fixture, provider suite.
- **Files:** `crates/monolith-adapter-codex/*`, `crates/fake-codex/*`, `fixtures/codex/*`, `crates/runtime-tests/{Cargo.toml,tests/codex_*.rs,tests/provider_suite.rs,tests/common/codex.rs}`, `scripts/{codex-schema.mjs,clean-env.ps1,login-profile.ps1,lib/MonolithDev.psm1}`, ADRs.
- **Accept:** provider suite green for both fakes; schema conformance both ways; `codex_secrets` and `codex_env` green; no request outside A.1 can be built (test over the `Method` impls); a run of the real `codex.exe --version` through detection on a machine with the editor extension only; `cargo deny` green (no new runtime crate besides existing ones); no `unwrap` on server data (clippy gate).
- **Depends:** PC-1. **Size:** XL.

### PC-3 Desktop wiring (L, Rust and TS ports)
- **Scope:** 6.5 (Codex), 6.6, 6.7, 6.8; link and sign-in in AS's `link.rs`, limits, models, setup, trust per provider, policy, tools and rules dispatch, `resume_command`, `defaults` per provider, dev fakes, LimitWatch.
- **Files:** `src-tauri/{runtime,link,profiles,accounts,trust,policy,limits}.rs`, `sessions/{lifecycle,mod,options,branch}.rs`, `ipc*`, `lib/runtime/{ports,ipc,types}.ts`, `stores/{link,limits,accounts}.svelte.ts`.
- **Accept:** dev app with fake-codex: link by browser and by code, cancel and crash at every step leave no row and no folder; sign out and remove; two Codex accounts stay apart (two homes, two processes); limits in menu and Settings update after a turn and on open; missing, old and picked program; sandbox card both ways; trust asked separately for Claude and Codex; a Codex chat survives restart, idle close, server crash, sign-out; hand-off both ways; CDP build refuses the real program.
- **Depends:** PC-1, PC-2, AS-2 (hand-off checks: AS-3). **Size:** L.

### PC-4 Frontend for providers and Codex (L, TS)
- **Scope:** 2.3-2.9, 5, bug 9.10; words, capabilities, cards, live output, patches, plan card, queue by capability, menus by provider, mocks, scenes.
- **Files:** `lib/providers/*`, `components/accounts/{SignInSteps (added steps),DeviceCode,ProgramProblem,SandboxCard}.svelte`, `components/composer/ProgramLine.svelte`, `components/settings/ProgramRow.svelte`, `components/cards/{PermissionBody,PatchBody,AccessBody}.svelte`, `components/chat/rows/OutputTail.svelte`, `lib/{cards/model,cards/diff,chat/tools,chat/events/tools,chat/models,chat/composer}.ts`, `i18n/en/*`, `dev/mocks/{accounts,codex}.ts`, `scripts/ui/providers.mjs`.
- **Accept:** scenes of 5.7 in both themes; a Codex chat and a Claude chat side by side in the dev app with the fakes: every row, card, queue action, stop, plan, agent, limit and error of 2.8-2.9; hand-off both ways from a working and from a limited chat (AS-3's dialog); keyboard through menus and cards; `vendor.test.ts` green; no control without its capability; nothing under 12 px; a missing provider's chats still read.
- **Depends:** PC-1 (types), PC-3, AS-2, CH-2, CH-3. **Size:** L.

## 9. Bugs and risks

### 9.A Bugs found

| # | Where | Problem | Fix |
|---|---|---|---|
| 9.1 | `src-tauri/workspace/mod.rs:49-65`, `git.rs:170`, `worktrees.rs:133` | The file tree, search, preview and Git views deny Claude's homes and names only: a project or folder that contains `%USERPROFILE%\.codex` (or a `CODEX_HOME`) opens `auth.json` and session files of the user's own Codex | `registry.protected()`; `auth.json` by place, not by name |
| 9.2 | `core/redact.rs:30-60` | Only `Bearer`, `sk-ant-`, `token=` and URL queries are masked; OpenAI keys, JWTs and OAuth codes in plain text are not | 6.1 |
| 9.3 | `crates/monolith-lsp-manager/src/launch.rs:17-22` | Language servers get `OPENAI_*`, `CODEX_*`, `CHATGPT_*` of the user's environment | add the prefixes |
| 9.4 | `crates/monolith-workspace/src/ops.rs:36, 52`, `write.rs:179` | A folder named `.codex` or `.agents` at a project root can be moved or trashed like any other, while `.claude` is refused | `Protected.project_dirs` |
| 9.5 | `sessions/lifecycle.rs:186` | A new chat's provider id is a constant, not its account's | 6.5 |
| 9.6 | `sessions/export.rs:125, 156` | Every export says "Claude" | 6.5 |
| 9.7 | `sessions/usage.rs:87` (also AS S5) | `<= 2.0` guesses fraction or percent; Codex sends percent | adapters send fractions only |
| 9.8 | `runtime.rs:386` | `is_fake_cli` looks at the file name only: any `fake-claude.exe` on disk passes `check_cdp` when the variable is set by hand (debug builds) | compare with the workspace's `target\debug` path, as `clean-env.ps1` does |
| 9.9 | `sessions/options.rs:41` | The CLI report needs `claudeCodeVersion`; another provider's version is dropped | `cliVersion` |
| 9.10 | `lib/cards/model.ts:46, 526-582` | Permission cards choose body and title by Claude tool names; any other name shows raw JSON | `toolKind` |

### 9.B Audit items of this area, checked again

| Item | Result |
|---|---|
| Ghost account | Confirmed (`accounts/flow.svelte.ts:148` `continue()` creates before the sign-in, `:319-326` `cancel()` removes nothing, `profiles.rs:329-358` stores the row). Fixed by AS 6.4 for both providers; Codex's pending sign-in also ends its server and signs out |
| A personal account follows into a work project | Confirmed (`home.svelte.ts:59` one pick per draft, `Composer.svelte:188` changes the project without clearing it, `home.svelte.ts:176` clears it only after a start); AS A9 |
| Dead items "Continue in another account… Coming soon" | Confirmed (`composer/AccountChip.svelte:79-89`); gone with AS-2, AS-3 |
| "claude" written into launch and sign-in | Confirmed, 107 uses in 31 files (1.2); PC-1 |
| Limits on the rows of the account menu | Shown (lead's ruling), no order or highlight by them |

### 9.C Risks

| Risk | Answer |
|---|---|
| The app-server protocol is young; `experimentalApi` fields move between alphas | Tolerant types, capability switched off on refusal, schema fixture per version, `scripts/codex-schema.mjs` diff before raising `VERIFIED`; the stable subset still gives a full chat |
| Only alpha builds were seen (0.171.0-alpha.13); a stable 0.170 may be what users have | The gate is the verified core; lowering needs that version's schema. The editor extension is the most likely install, so it stays a source |
| The extension's folder vanishes during an update | detection again on a failed start, one retry inside the click |
| Sandbox set-up needs an administrator; without it writable modes may fall back | the line and the card say so; "Without" is offered; nothing is blocked |
| Protected DACL of `profiles\` against the elevated sandbox's own users (`.sandbox*` under `CODEX_HOME`) | spike; fallback: the sandbox folders are created by the CLI with its own ACL, traversal needs no right on the parents; else "Without" |
| Other accounts' folders are readable by a command that runs as the same Windows user (Bypass, or without the elevated sandbox), as with Claude | said in the Bypass opt-in text; the elevated sandbox closes it |
| The CLI records project trust by itself when a writable thread starts | Monolith's gate runs first; spike V |
| One server process per account: a crash or a forced stop ends all its chats | state per chat, resume on the next message, the confirm of 2.8 |
| Queue semantics unknown | both kinds behind one interface, knob `FAKE_CODEX_QUEUE` |
| Codex's usage reporting differs (percent of windows, no cost) | no cost is shown anywhere; tokens only |
| ChatGPT terms for third-party front ends | the CLI is the user's own, unmodified, honest `clientInfo`; ADR; release note. Not a code question |
| PC-1 blocks many packages for its duration | pure moves first, re-exports, landed within the first days; every commit keeps the gate green |
| Two providers double the test time of the runtime suite | `provider_suite` runs both fakes in one binary; `codex_*` in parallel |

---

## Appendix A. Protocol reference (used subset)

### A.1 Client → server (S; "exp" needs `experimentalApi`)

| Method | Params | Result | Used for |
|---|---|---|---|
| `initialize` | `{clientInfo{name,title,version}, capabilities{experimentalApi, requestAttestation, optOutNotificationMethods}}` | `{userAgent, codexHome, platformFamily, platformOs}` | handshake |
| `initialized` (notification) | - | - | handshake |
| `account/read` | `{refreshToken?}` | `{account: null \| {type:"chatgpt", email, planType, workspaceName} \| {type:"apiKey"} \| {type:"amazonBedrock"} \| {type:"gcp"}, userId, requiresOpenaiAuth, workspaceRouting{chatgptAccountId, …} \| null}` | pin, check |
| `account/login/start` | `{type:"chatgpt"}` / `{type:"chatgptDeviceCode"}` | `{type:"chatgpt", loginId, authUrl}` / `{type:"chatgptDeviceCode", loginId, verificationUrl, userCode}` | link |
| `account/login/cancel` | `{loginId}` | - | cancel |
| `account/logout` | - | - | sign out, remove |
| `account/rateLimits/read` | - | `{ordinaryUsageAllowed, rateLimits, rateLimitsByLimitId, …}`; snapshot `{limitId, limitName, normalModelSlug, primary, secondary: {usedPercent, windowDurationMins, resetsAt (s)}, credits, planType, rateLimitReachedType}` | limits |
| `model/list` | `{cursor?, limit?, includeHidden?}` | `{data: Model[], nextCursor}`; `Model {id, model, displayName, description, hidden, isDefault, supportedReasoningEfforts[{reasoningEffort, description}], defaultReasoningEffort, inputModalities, …}` | models |
| `configRequirements/read` | - | `{requirements \| null}` | policy |
| `windowsSandbox/readiness`, `windowsSandbox/setupStart` | -, `{mode: "elevated"\|"unelevated", cwd?}` | `{status}`, `{started}` | set-up |
| `thread/start` | `{cwd, model?, approvalPolicy?, approvalsReviewer?, sandbox?, config?}` | `{thread, model, modelProvider, cwd, instructionSources, approvalPolicy, approvalsReviewer, sandbox, reasoningEffort, …}` | new chat |
| `thread/resume` | `{threadId, excludeTurns, + overrides}` | as start + `collaborationMode` | resume |
| `thread/fork` | `{threadId, lastTurnId?, excludeTurns, + overrides}` | as start | branch |
| `thread/unsubscribe` | `{threadId}` | `{status}` | close |
| `thread/name/set`, `thread/compact/start` | `{threadId, name}`, `{threadId}` | - | rename, compact |
| `thread/settings/update` (exp) | `{threadId, model?, effort?, approvalPolicy?, approvalsReviewer?, sandboxPolicy?, collaborationMode?}` | - | options while idle |
| `thread/queue/add\|list\|delete\|start` (exp) | `{threadId, input, clientUserMessageId}` / `{threadId}` / `{threadId, queuedSubmissionId}` / `{threadId, queuedSubmissionId?}` | `{queuedSubmission}` / `{data, nextCursor}` / - / `{turn}` | queue |
| `thread/backgroundTerminals/list\|terminate` (exp) | `{threadId}` / `{threadId, processId}` | `{data: [{itemId, processId, command, cwd, osPid}], nextCursor}` / `{terminated}` | background |
| `collaborationMode/list` (exp) | - | `{data: [{name, mode, model, reasoning_effort}]}` | plan mode check |
| `turn/start` | `{threadId, input: UserInput[], clientUserMessageId, model?, effort?, summary: "auto"\|"none", approvalPolicy, approvalsReviewer, sandboxPolicy, collaborationMode? (exp)}` | `{turn}` | message |
| `turn/steer` | `{threadId, input, clientUserMessageId, expectedTurnId}` | `{turnId}` | send now, deny note |
| `turn/interrupt` | `{threadId, turnId}` | - | stop |
| `review/start` | `{threadId, target: {type: uncommittedChanges \| baseBranch{branch} \| commit{sha} \| custom{instructions}}, delivery: "inline"}` | `{turn, reviewThreadId}` | /review |
| `skills/list`, `skills/config/write` | `{cwds, forceReload?}`, `{path?, name?, enabled}` | `{data: [{cwd, skills, errors}]}` | skills |
| `hooks/list` | `{cwds?, threadId?}` | `{data: [{…, hooks: [{key, eventName, matcher, handlerType, command?, source, enabled, isManaged, currentHash, trustStatus}]}]}` | hooks |
| `mcpServerStatus/list`, `config/mcpServer/reload`, `mcpServer/oauth/login` | `{threadId?, detail?, serverName?, cursor?}`, -, `{name, threadId?}` | `{data: [{name, runtimeStatus, pluginId, httpOrigin, serverInfo, tools, toolsError, authStatus}], nextCursor}`, -, `{authorizationUrl, loginId?}` | MCP |
| `config/read`, `config/batchWrite` | `{includeLayers?, cwd?}`, `{edits: [{keyPath, value, mergeStrategy: "replace"\|"upsert"}], expectedVersion?, reloadUserConfig?}` | `{config, origins, layers}`, - | tools, hooks |
| `plugin/list\|installed\|install\|uninstall`, `marketplace/add\|remove\|upgrade` | by name and marketplace | marketplaces with plugins | plugins |

Never sent: `account/login/start` with `apiKey`, `chatgptAuthTokens`, `amazonBedrock*`; `accountSession/*`; `remoteControl/*`; `thread/shellCommand`; `command/exec`, `process/*`, `fs/*` (Monolith has its own); `thread/inject_items`; `thread/realtime/*`; `externalAgentConfig/*`; `feedback/*`; `attestation`; `userVerification/*`; `thread/resume` with `history` or `path`; `thread/fork` with `path`; `environment/*`; `project/*`; `thread/list`, `thread/read`, `thread/turns/list`, `thread/items/list`, `thread/search*`, `thread/archive`, `thread/delete` (Monolith's own event log is the history; nothing drawn lists, archives or deletes the vendor's conversations, and deleting a chat in Monolith leaves them). `codex exec` and `codex mcp-server` are never run.

### A.2 Server → client requests

`item/commandExecution/requestApproval` `{kind: command\|humanCommand\|writeStdin, threadId, turnId, itemId, startedAtMs, approvalId?, environmentId, reason?, networkApprovalContext? {host, protocol: http\|https\|socks5Tcp\|socks5Udp}, command?, cwd?, commandActions?, additionalPermissions?, proposedExecpolicyAmendment?: string[], proposedNetworkPolicyAmendments?: [{host, action}], availableDecisions?}` → `{decision: "accept" \| "acceptForSession" \| {acceptWithExecpolicyAmendment: {execpolicy_amendment}} \| {applyNetworkPolicyAmendment: {network_policy_amendment}} \| "decline" \| "cancel"}`.
`item/fileChange/requestApproval` `{threadId, turnId, itemId, startedAtMs, reason?, grantRoot?}` → `{decision: "accept" \| "acceptForSession" \| "decline" \| "cancel"}`.
`item/permissions/requestApproval` `{threadId, turnId, itemId, environmentId, startedAtMs, cwd, reason, permissions: {network: {enabled} \| null, fileSystem: {read, write, entries?} \| null}}` → `{permissions: {network?, fileSystem?}, scope: "turn" \| "session", strictAutoReview?}`.
`item/tool/requestUserInput` `{threadId, turnId, itemId, questions: [{id, header, question, isOther, isSecret, options: [{label, description}] \| null}], isBlocking, autoResolutionMs (deprecated)}` → `{answers: {<id>: {answers: string[]}}}`.
`mcpServer/elicitation/request` `{threadId, turnId, serverName, mode: form {message, requestedSchema} \| url {message, url, elicitationId} \| …}` → `{action: "accept" \| "decline" \| "cancel", content, _meta}`.

Default decisions without `availableDecisions`: accept, acceptForSession, the execpolicy amendment when one is proposed, each proposed network amendment with action allow, decline.

### A.3 Notifications handled

`account/login/completed`, `account/updated`, `account/rateLimits/updated`; `thread/started`, `thread/closed`, `thread/status/changed`, `thread/name/updated`, `thread/settings/updated`, `thread/tokenUsage/updated`, `thread/queue/changed`, `thread/compacted`; `turn/started`, `turn/completed`, `turn/plan/updated`; `item/started`, `item/completed`, `item/agentMessage/delta`, `item/reasoning/summaryTextDelta`, `item/reasoning/summaryPartAdded`, `item/plan/delta`, `item/commandExecution/outputDelta`, `item/commandExecution/terminalInteraction`, `item/fileChange/patchUpdated`, `item/mcpToolCall/progress`, `item/autoApprovalReview/started`, `item/autoApprovalReview/completed`; `hook/started`, `hook/completed`; `mcpServer/startupStatus/updated`, `mcpServer/oauthLogin/completed`; `skills/changed`; `model/rerouted`; `error`, `warning`, `configWarning`, `deprecationNotice`, `guardianWarning`; `serverRequest/resolved`; `windowsSandbox/setupCompleted`, `windows/worldWritableWarning`. Opted out: the list in 6.4.3. Everything else is counted and dropped.

### A.4 Items (`ThreadItem.type`)

`userMessage {clientId, content}`, `hookPrompt {fragments}`, `agentMessage {text, phase: commentary\|partial_answer\|final_answer\|null, questions}`, `plan {text}`, `reasoning {summary[], content[]}`, `commandExecution {command, cwd, processId, source: agent\|userShell\|unifiedExecStartup\|unifiedExecInteraction, status: inProgress\|completed\|failed\|declined, commandActions: read{name,path}\|listFiles{path}\|search{query,path}\|unknown, aggregatedOutput, exitCode, durationMs}`, `fileChange {changes: [{path, kind: add\|delete\|update{move_path}, diff}], status}`, `mcpToolCall {server, tool, arguments, status: inProgress\|completed\|failed, result {content, structuredContent}, error {message}, durationMs}`, `dynamicToolCall`, `functionCallOutput`, `collabAgentToolCall {tool: spawnAgent\|sendInput\|resumeAgent\|wait\|closeAgent\|sendMessage\|followupTask\|interruptAgent\|listAgents, status, senderThreadId, receiverThreadIds, prompt, model, reasoningEffort, agentsStates {<id>: {status: pendingInit\|running\|interrupted\|completed\|errored\|shutdown\|notFound, message}}}`, `subAgentActivity {kind: started\|interacted\|interrupted\|completed, agentThreadId, agentPath, model}`, `webSearch {query, action: search\|open_page\|find_in_page\|other, results}`, `imageView {path}`, `imageGeneration {status, savedPath?}`, `sleep {durationMs}`, `enteredReviewMode`, `exitedReviewMode {review}`, `contextCompaction`.
Child threads: `Thread {parentThreadId, agentNickname, agentRole, source.subagent.thread_spawn {parent_thread_id, depth, agent_nickname, agent_role}}`.
