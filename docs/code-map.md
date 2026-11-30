# Code map

Where things live and which lists must change together. Shorthand: `app/` = `apps/desktop/src-tauri/src/`, `ui/` = `apps/desktop/src/lib/`, `adapter/` = `crates/monolith-adapter-claude/src/`. Crate headers (`//!` in `lib.rs`/`mod.rs`) carry module tables; read them first.

## Repository and build

- Cargo workspace: members `crates/*` and `apps/desktop/src-tauri` (package `monolith-desktop`, lib `monolith_desktop_lib`, the only crate that depends on tauri); edition 2024, rust-version 1.91.
- Clippy: root `Cargo.toml` `[workspace.lints.clippy]` warns on `unwrap_used`/`expect_used`, check.ps1 runs `-D warnings`; test files opt out with `#![allow(clippy::unwrap_used, clippy::expect_used)]`; `apps/desktop/src-tauri/clippy.toml` allows them in tests.
- Exact pins: root `Cargo.toml` (`tauri =2.12.7` with tray-icon, `tauri-build =2.7.6`, `tauri-specta =2.0.0-rc.29`, `specta =2.0.0-rc.28`, `specta-typescript =0.0.15`) and `apps/desktop/package.json` (`@tauri-apps/api` 2.12.5, `@tauri-apps/cli` 2.12.6); keep all on minor 2.12.
- `monolith-core` derives `specta::Type` only under its `specta` feature (`cfg_attr`); the desktop crate enables it for core, `monolith-lsp-manager` and `monolith-browser`.
- Dev start: `apps/desktop/src-tauri/tauri.conf.json` `beforeDevCommand` = `scripts/prepare-native.ps1`, `pnpm -C src-viewers build`, `pnpm dev`.
- Release: root `pnpm build` = `tauri build --config src-tauri/tauri.bundle.conf.json`; its `beforeBuildCommand` = prepare-native `-Release -Bundle`, apps/desktop `pnpm build`, `node ../../scripts/third-party.mjs`. NSIS hooks: `apps/desktop/src-tauri/windows/installer-hooks.nsh` (`installerHooks`).
- ConPTY: prepare-native copies `conpty.dll`, `x64|arm64\OpenConsole.exe` and the relay next to monolith.exe from the cache `scripts/fetch-conpty.ps1` verifies against `scripts/lib/ConptyPins.psm1` (missing at runtime: warning `bundledConptyMissing`). Bump steps: `crates/monolith-pty/README.md`.
- Licenses: the `allow` list in `deny.toml` serves both `cargo deny` and `scripts/check-npm-licenses.mjs`.

## Data root and paths

- `monolith_core::Paths` (`crates/monolith-core/src/paths.rs`): root `MONOLITH_HOME`, else `%LOCALAPPDATA%\Monolith` (`Monolith-dev` in debug). Folders: profiles, attachments, runtime, browser, git, db, shadow, bin, logs, drafts, worktrees. `profile_config_dir` = `profiles\<id>\claude` (CLAUDE_CONFIG_DIR), `profile_tmp_dir` = `profiles\<id>\tmp`, `session_runtime` = `runtime\<session-id>`.
- IO side `app/paths.rs`: `resolve` (never Tauri's app_data_dir), `ui_webview_dir`, `lsp_dir`, `all_dirs`/`create_all`, `sweep_runtime`, `protect`.
- Protected DACL: `Paths::protected_dirs` plus `app/paths.rs::protected_dirs`, applied by `platform::protect_dir`. A new sensitive folder goes into one of these lists and usually into `plugin::deny_rules`.

## Desktop shell (`app/`)

- `lib.rs` `start`: `instance::acquire`, `webview_env::prepare`, `paths::sweep_runtime`, `export_dev_bindings` (debug), `window::create_main`, `RunEvent` handling.
- `runtime.rs`: adapter setup (`PolicyConfig::system()`), `install_relay` (SHA-256 `sha256_file` into `<MONOLITH_HOME>\bin\`), startup warnings (`relayNotInstalled`, `parentSessionMarkers`, `providerVariablesIgnored`, `devCliOverrideRefused`, `devFakeKnobs`), `DEV_CLI_OVERRIDE`/`is_fake_cli`, `check_cdp` (`devCdpActive`), `CommandError`.
- `instance.rs`: `instance.lock` (`LOCK_FILE`), `InstanceLock::mark_ending`, `second_start`, `ShowEvent`/`ask_to_show`/`show_event_name`.
- Quit: `quit.rs` (`request`, `ask`, `busy_sessions`, `busy_of`, `QuitRequested`, commands `app_quit_request`/`app_quit`); callers: lib.rs `RunEvent::WindowEvent` (with `tray::keeps`), tray `MENU_QUIT`, Search. UI: `ui/quit/store.svelte.ts` `quitFlow`, `ui/components/QuitDialog.svelte`.
- Window: `window.rs` `create_main` (hidden until painted, `look.script()`, `navigation::is_allowed`, `on_new_window`/`on_download` denied, autofill off); `look.rs` fills `look.js`; `window_state.rs` (store key `window.bounds`, not a SettingKey).
- `webview_env.rs`: strips `WEBVIEW2_*`, debug CDP (`MONOLITH_DEV_CDP`, `MONOLITH_DEV_CDP_PORT`), `check_secondary_environment` (called from `app/browser/mod.rs`).
- `logging.rs`: every line through `monolith_core::redact::redact` (`Redacting`, `crates/monolith-core/src/redact.rs`); caps `MAX_AGE`, `MAX_TOTAL_BYTES`, `RUN_BUDGET_BYTES`, `MAX_LINE_BYTES`.
- `tray.rs` (`apply`, `follow_setting`, `keeps`, `hide_main`, `show_main`, `OpenInbox`), `notifications.rs` (toasts `monolith.needsYou|finished|limit|tray`, `attention_notify|state|status`, `open_windows_settings`), `limits.rs` (`blocked_until`, `reset_of`, `LimitReset`), `autostart.rs` (`autostart_get|set`, `view_of`).
- Protocols: `fsproto.rs` serves `http://monolith-fs.localhost` (`/r/`, `/t/`, `/c/` from `fs_capability_url`) to `main` only; `viewproto.rs` serves `http://monolith-view.localhost` from a WebView2 `WebResourceRequested` handler (not a Tauri protocol, so viewer frames get no IPC) out of `apps/desktop/src-viewers/dist` (pdf, html, model).
- CSP: `app.security.csp` in `tauri.conf.json`; the Vite copy is `devServerCsp` (`scripts/lib/dev-csp.mjs`) in `apps/desktop/vite.config.js`.
- Relay: `crates/monolith-relay` is SSH's `SSH_ASKPASS` (`MONOLITH_PROMPT=<port>:<token>`, `MAGIC`), bundle `externalBin` `binaries/monolith-relay`; the app side is `app/git/prompts.rs`.

## IPC

- New command: add it to `ipc::specta_builder`'s `collect_commands!` (one `// ---- Area ----` block per area) in `app/ipc.rs` and, same block and order, to `APP_COMMANDS` in `app/ipc/acl_commands.rs`. `apps/desktop/src-tauri/build.rs` makes `allow-<command>` and the `app-commands` set, granted to `main` only in `capabilities/default.json`. Test: `the_acl_list_is_the_command_list` (`app/ipc/acl.rs`).
- Typed events: `collect_events!` in the same builder; wire names pinned by `NAME` tests (`LimitReset`, `OpenInbox`, `QuitRequested`).
- Errors: `IpcError` (`app/ipc.rs`, `tag = "kind", content = "message"`) for shell and store commands; `CommandError { kind, code, message }` (`app/runtime.rs`) for runtime commands; the UI words by `code`.
- UI: data commands via `api` (`ui/ipc/client.ts`; `Api` is a `Pick` of `commands`, add new ones there); chats via `ui/runtime/ports.ts`, implemented in `ui/runtime/ipc.ts`, `useRuntime` in `ui/runtime/index.ts`. Other ports: `ui/workspace/index.ts`, `ui/git/api.ts`, `ui/browser/port.ts`, `ui/lsp/port.ts`, `ui/tools/port.ts`, `ui/terminal/shells.ts`, `ui/git-profiles/port.ts`. Importing `invoke` fails lint (`NO_INVOKE`, `apps/desktop/eslint-rules/primitives.js`).
- Terminal bytes: `app/termio.rs` `TerminalBytes` (raw `ArrayBuffer` over `Channel<TerminalBytes>`), `MAX_WRITE_BYTES`, `check_write`, `check_size`.
- No IPC for frames: `viewer_frames_get_nothing_even_with_the_invoke_key`, `pages_from_hosts_tauri_does_not_serve_get_nothing_even_in_main` (`app/ipc/acl.rs`).

## Chat runtime and the CLI adapter

- Map of the adapter: `adapter/lib.rs` header and `crates/monolith-adapter-claude/README.md`.
- Send: `ui/runtime/ipc.ts` `sessions.send` → `commands.sessionSend` → `app/sessions/lifecycle.rs` `session_send` (`UserAction::clicked`) → `ChatSession::send_message` (`adapter/structured/lifecycle.rs`: `ensure_running`, `UserPrompt` event, stream-json on stdin, queued during a turn). An untitled chat's first message then names it: `name_chat` (same file as `session_send`) → `ChatSession::generate_title` (`structured/actions.rs`, `generate_session_title`) → `keep_generated_title` (`chatRenamed {source: "generated"}`).
- Launch: `ChatShared::spawn` (`structured/lifecycle.rs`): trust gate (`trust::inspect`, `TrustReport::launch_fingerprint`) → `ClaudeAdapter::prepare` (`adapter/adapter.rs`: hub, option whitelists, identity pin, resume target, CLI and gate, policy view, locks, runtime folder, `env::build`, `auth status` with that env) → `PipeChild` → `initialize`.
- Flags: `STREAM_FLAGS`, `FORBIDDEN_FLAGS` (`structured/mod.rs`), checked before spawn in `structured/lifecycle.rs`, then `bypass::check_args` (`adapter/bypass.rs`: `SKIP_FLAG`, `ALLOW_FLAG`, `BYPASS_MODE`, `BypassLaunch::flag`).
- Processes: `monolith_pty::process::PipeChild`/`PipeConfig` (`crates/monolith-pty/src/process.rs`, kill-on-close job); every spawn holds `monolith_pty::spawn_lock()`, not re-entrant (`PtySession::spawn` takes it itself). Short CLI commands: `adapter/runner.rs` `SystemRunner` (`env_clear`), `ScriptedRunner` in tests, secrets via `runner::Stdin`.
- Ending: `CloseFacts`/`may_close` (`structured/lifecycle.rs`) for the idle ceiling, `close_idle` and `ChatSession::evict` (`structured/tasks.rs`); `ChatShared::close_input` is the only stdin close; quit = `end_all` with `EXIT_GRACE` (2.5 s).
- Env: `adapter/env.rs` `build(base, spec)`, base `user_default_environment()` or `BaseEnv::Fixed`; `REMOVE_PREFIXES`, `REMOVE_NAMES`, `KEEP_FROM_BASE`, `NEVER_SET`, `NEVER_SET_PREFIXES`, `MONOLITH_ADDITIONS`, `STRUCTURED_ADDITIONS`, `PARENT_MARKERS`, `own_process_markers`, `worktree_port_env`; `ChildEnv::assert_clean`. Git-profile names: `monolith_core::git_profile::ToolEnv` (`TOOL_ENV_SET`, `TOOL_ENV_UNSET`), implemented by `GitIdentities` (`app/git_profiles/mod.rs`).
- Runtime folder (`adapter/plugin.rs`): `settings_json` + `check_settings` (`ALLOWED_SETTINGS_KEYS`, `FORBIDDEN_SETTINGS_KEYS`, `PROVIDER_GUARD_NAMES`, `CHECKLIST_ENV`), `deny_rules` (`permission_path`, `//c/...`), `hooks_json(port, decision_timeout_s)`, `HOOK_EVENTS` = Elicitation only, `MANIFEST_TEMPLATE` = `plugins/claude-bridge/.claude-plugin/plugin.json`. `plugins/claude-bridge/hooks/hooks.json` is only for `claude plugin validate`. Chat choices → `adapter/choices.rs` (`CHOICE_SETTINGS_KEYS`).
- Approvals: `can_use_tool` control requests on stdio (`structured/control.rs`) → `mapper::map_decision` (cards) and `mapper::answer_body` (responses); `mapper::answer_record` → `record` of InteractionAnswered (`structured/interactions.rs`, `card_fields`; type `AnswerRecord` in `crates/monolith-core/src/interaction.rs`).
- Stream: `stream::StreamMapper` (`adapter/stream/mod.rs`; tools, results, tasks `ProgressFrames`, hooks `HookTracker`, failure `Trouble::of`, usage, assistant, user, system, result, checklist, …); `clean_text`, `hidden`, `has_hidden`; caps `MAX_RESULT_BYTES`, `MAX_TEXT_BYTES`, `MAX_INPUT_BYTES`.
- Bridge: `crates/monolith-bridge` (`POST /hooks/{event}` only; the ordered checks are listed atop `server.rs`), `adapter/hub.rs` `BridgeHub` routes by token; token only as env `MONOLITH_BRIDGE_TOKEN` (`ENV_BRIDGE_TOKEN`, `SecretToken`). `adapter/hooks_config.rs` + `stream/hooks.rs` drop the bridge's own hook frames.
- Resume and locks: `adapter/vendor.rs` (`session_id`, `projects_dir`, `has_transcript`), `adapter/locks.rs` `SessionLocks`, `DEFAULT_PROFILE_CAP` = 4.
- CLI detection: `adapter/detect.rs` (`GATE`, `MIN_EXE_BYTES`, `VersionCache`).
- Background work: `stream/tasks.rs`; controls `stop_task`, `background`, `task_output`, `cancel_queued`, `withdraw_queued` in `structured/tasks.rs`; launch reads `structured/launch_reads.rs` `LaunchReads`; MCP watch `structured/extensions.rs` `McpWatch`.
- Debug capture: `adapter/capture.rs` (`AVAILABLE = cfg!(debug_assertions)`).
- App per chat: `app/sessions/mod.rs` `LiveSession` task (append → `seq`, projections, `db.index_text`, batches every `FRAME` 16 ms, transient events seq 0); `attach.rs` `session_attach_events` (replay, the running tasks' latest progress `KeptProgress`, `replayDone`, live); `manage.rs` (`session_archive`, exports), `export.rs` `MarkdownExport`, `options.rs`, `bypass.rs`, `usage.rs` `remember_limits`, `continue_in.rs`, `handoff.rs`.
- Event kinds: `EventKind` + `persistence()` in `crates/monolith-core/src/events.rs` (test `reserved_kinds_have_their_wire_names_and_rows`).

## Accounts, policy, trust, Claude Code settings

- Sign-in and profiles: `app/link.rs` (`profile_link_*`, tests `link/tests.rs`), `app/profiles.rs` (`profile_login_start`, `profile_check_sign_in`, `profile_logout`, `profile_remove`), `adapter/signin.rs` (`login_process`, `check_label`), consoles `app/terminals.rs` + `adapter/console.rs`; per-profile op guard `app/ops.rs` (`OpGuard`, `ProfileOp`); `app/accounts.rs` (`profile_open_folder`). An account's e-mail and organization name, in memory only: `adapter/facts.rs` (`AccountFacts`, `FactsMemory`), from a chat's `initialize` (`structured/init.rs` `note_account`) and from `auth status` (`adapter/auth.rs` `parse_auth_report`); a change tells the UI (`AccountEvents::follow_facts`, `app/accounts.rs`); while none is known the UI asks once per run (`accounts.learn`, `ui/stores/accounts.svelte.ts`).
- `adapter/profiles.rs`: `CREDENTIAL_NAMES`, `SKIP_PREFIXES`, `is_protected_entry`; reused by `trust/scan.rs`, `protected_include` (`app/worktrees.rs`) and `deny_spec`. Extend the list only there.
- Limits and Continue: `app/limits.rs`, `ui/accounts/limits.ts` (`limitState`, `windowRows`, `cardWindows`), `ui/accounts/resolve.ts`; a chat whose latest turn the CLI refused at a limit: `LimitStop` (`monolith_core`), read by `Store::list_sessions` into `SessionListItem.limit_stop`, followed live by `ui/stores/sessions.svelte.ts` (`patchSession`), marked red by `chatMark` and named by `markText` (`ui/attention/marks.ts`), mirrored by the mocks' `limitStopOf` (`ui/dev/mocks/sidebar.ts`); `app/sessions/continue_in.rs`, `handoff.rs`, `adapter/stage.rs`, `ui/components/accounts/` (`AccountMenu`, `AccountCard` at its head, `ContinueDialog`, `AccountAbout`), `ui/stores/continue.svelte.ts`.
- Managed policy: the only reader is `adapter/policy.rs` (`RULES`, `read_view`, `PolicyRegistry`, `MANAGED_DIR`); types `crates/monolith-core/src/policy.rs`; `app/policy.rs` (`policy_view`, `PolicyChanged`); UI `ui/stores/policy.svelte.ts`, `ui/policy/model.ts`. Tests use `PolicyConfig::none()` (default of `AdapterConfig::new`), `FakeRegistry`, runtime-tests `NoRegistry`.
- Trust: `adapter/trust.rs` (`inspect`, `fingerprint`, `SCHEME`; `trust/scan.rs`, `trust/frontmatter.rs`); `app/trust.rs` (`project_trust_status`, `project_trust_accept`, `require_trusted`, `inherits`, `rebase_after_own_edit`).
- Settings files: only `adapter/settings_edit.rs` (`SettingsFile`, `SettingsOp`, etag, `json_edit.rs`, `monolith_workspace::held`; tests `settings_edit/tests.rs`), wrapped by `app/settings_files.rs::edit` (`&UserAction`, emits `ToolsChanged`). Rules: `adapter/rules.rs` → `app/permission_rules.rs`.
- Own setup: `extcli::is_own_setup`; refusals `ownSetup`/`ownSetupConfirm`; UI `ui/stores/ownSetup.svelte.ts`, `ui/components/settings/OwnSetup.svelte`.
- Extensions and library: `adapter/extcli.rs` (`ExtCommand`, `FORBIDDEN_ARGS`), `extmcp.rs`, `mcp_registry.rs`, `tools.rs`, `skills_admin.rs`; app `extensions.rs`, `context.rs`, `tools.rs`, `library.rs`, `mcp_library.rs`, `registry.rs` (HTTP over `Fetcher::for_registries`).

## UI app structure (`ui/`)

- Boot: `ui/components/shell/start.ts` `start()`; dev mocks load only there (`import.meta.env.DEV` and `?devMocks=`).
- Stores: every singleton is built in `ui/stores/index.ts`; navigation API `UiStore` (`ui/stores/ui.svelte.ts`: `openChat`, `openProject`, `newChat`, `openSettings`, `openSearch`, `openPlus`, `openInbox`, `openAgents`, `openContext`).
- Tabs: `TABS` (`ui/components/shell/registry.ts`, `KEPT_VIEWS`); `TabKind`, `hasPanels`, `WITH_PANELS` and the pure model of one set of tabs in `ui/layout/strip.ts`; every project's own set (its head: the chat on screen or the project's New chat; the old per-chat records read once by `migrate`) in `ui/layout/sets.ts` (`TabSets`, `StoredSets`, `SETS_KEY` in the `LAYOUT_KEY` record). New kind = union member + `TABS` entry + `hasPanels` decision.
- Side bar: `ui/components/shell/SideBar.svelte` (one column of the window's height: toggle and brand, the project switcher, New chat, Search, Inbox (it opens the Inbox page), one project's chats, Settings; folded it is gone and its toggle heads `TitleBar.svelte`), pure model `side.ts` (the switcher's order `switchProjects`, rows and heights), view state `sideState.svelte.ts`, switcher `ProjectSwitch.svelte` with its list `SwitchList.svelte` and the project menu `ProjectItems.svelte`, `ChatRow.svelte` (its status in a `StateMark` by `TILE_STATUS` in `side.ts`, which Search's chat rows and the tab strip's head share, then its title, its account's `AccountAvatar` at the end); project looks `ui/projects/look.ts` (`PROJECT_GLYPHS`, `PROJECT_COLORS` = `app/project_meta.rs` `GLYPHS`, `COLORS`), drawn by `ProjectMark` (`ui/components/ui/`), kept by `ui/stores/projectMeta.svelte.ts`, chosen in `ui/components/projects/ProjectLookDialog.svelte`.
- Right panel: `PANELS` (registry.ts) must match `PANEL_IDS` (`ui/stores/layout.svelte.ts`); which show beside a tab: `layout.available`/`layout.fits` there (while New chat is the head: Changes and Files only, with a project, its own `layout.newPanel`, Files by itself where it does not float: `layout.floating`); Send carries it to the chat (`layout.startChat`); `PanelFocus`, `layout.openPanel`; layout persisted under `LAYOUT_KEY` = `monolith.layout`.
- Dialogs: `APP_DIALOGS` (`ui/components/shell/dialogs.ts`, mounted by `AppShell.svelte`). Search commands: `COMMANDS` (`ui/components/shell/commands.ts`) + `ui/git/commands.ts` + `profileCommands` (`ui/git-profiles/commands.ts`).
- Keys: `ui/keys/actions.ts` (`BindableId`, `BINDABLE_ACTIONS`, `FIXED_ACTIONS`), `ui/keys/chord.ts`, `ui/stores/keymap.svelte.ts` (setting `ui.keymap`); AppShell → `runAction` (`ui/components/shell/actions.ts`); chat-group keys in CardDock, PromptBox, ChatView. Chords while a page has focus: `engineChords` → `browser_set_chords` (`app/browser/mod.rs`, `MAX_CHORDS`, `may_hand`) ↔ `pageMayHand`.
- Edges the user moves (`ResizeHandle`): the widths and shares the window keeps are `PANES` and `layout.setPaneWidth` (`ui/stores/layout.svelte.ts`); the edge of a part of a view `ui/components/shell/PaneEdge.svelte`; the Git tab's columns `ui/git/columns.ts`; the chat beside a page `chatWidth` (`ui/browser/split.ts`).
- Search: `SearchDialog.svelte` → `SearchList.svelte` → `ui/search/messages.svelte.ts` → `chats_search` (`app/chats_search.rs`) → `Store::search_chats` (FTS5 `search_fts` over `search_docs`, `0001_initial.sql`). Ranking `ui/search/all.ts`, files `ui/search/finder.svelte.ts`, reveal `ui/chat/reveal.ts`.
- Overlays: every floating primitive registers in `ui/overlays.svelte.ts`; `ui/browser/pane.svelte.ts` reads it to cut holes in the native browser window (`ui/overlays.test.ts` pins the set). The scroll bars' layer (`ui/scrollbars.ts`) does not: it draws over the app's own boxes only, cut where anything covers them.
- Lazy chunks: terminal (`TerminalPlace.svelte`), git views, CodeMirror, katex, three, the file-type icons' table (`ui/components/ui/icons/files/`); `ui/startLoad.test.ts` forbids them in the static graph of `src/routes/+layout.svelte`/`+page.svelte`.
- i18n: `ui/i18n/en/<area>.ts` built with `area()` (`en/area.ts`), joined in `EN_AREAS` (`en/index.ts`); `areas.test.ts` (longest prefix owns a key), `used.test.ts` (unused keys fail).
- Attention: `ui/attention/marks.ts`, `ui/attention/inbox.ts`, `ui/stores/attention.svelte.ts` (`sync` → `attention_state`).

## Chat UI

- Event names and payloads are read only in `ui/chat/events/` (one parser file per area, joined as `EVENT_PARSERS = parserRegistry(AREAS)` in `index.ts`, `registry.ts` refuses double claims).
- Per-chat state: `LiveSession` (`ui/stores/sessions.svelte.ts`); sub-stores implement `SessionPart.onEvent` (`ui/stores/sessionParts.ts`) and join `#parts`; other readers use `sessions.observe`.
- Transcript: `ui/chat/timeline.svelte.ts` (the running turn's output count for the live line: `ui/chat/output.svelte.ts` `TurnOutput`) → `ui/chat/turns.ts` → `ui/chat/turnCache.svelte.ts` → `ui/components/chat/Transcript.svelte` (VirtualList) → `ui/components/chat/rows/`.
- Pure helpers in `ui/chat/`: `live.ts`, `steps.ts`, `tools.ts`, `failure.ts` (`lineOf`), `records.ts` (`recordOf`), `menu.ts` (`chatMenu`), `queue.ts`, `composer.ts` (`slashMenu`), `lineage.ts`.
- Dock: `ui/components/chat/dock/ChatDock.svelte` → `ui/components/cards/CardDock.svelte` or `ui/components/chat/ChatComposer.svelte` (parts in `ui/components/composer/`); `ui/cards/model.ts` `optionGroups`, `ui/cards/decision.ts` `SETTLE_MS`; trusted-click gate `ui/gate.svelte.ts`.
- Panels: Agents `ui/agents/model.ts`, `ui/components/agents/`, `ui/stores/activity.svelte.ts` (one agent's view is its own transcript, `ui/agents/feed.ts`, drawn with the chat's rows: `StepRow` with `onAgent`, `WorkText`, `LiveLine` with `word`, `AnswerText`); Context `ui/components/context/ContextView.svelte`, `ui/context/` (`ContextReads` decides when the CLI is asked), `ui/stores/context.svelte.ts`; tokens `ui/usage/tokens.ts` `countOnce`.
- Markdown: `ui/markdown.ts` → node tree → `ui/components/markdown/*.svelte`; no HTML strings (`markdown.test.ts`, `previews.test.ts`; the one iframe is `ui/components/viewers/ViewerFrames.svelte`).
- Media viewer: a picture's click → `mediaViewer` (`ui/components/chat/mediaViewer.svelte.ts`, which place of the chat draws it) → `ChatMedia.svelte` over `ChatView`'s column, or over the window from `AgentsBody.svelte` while the chat is not on screen (the chat's pictures in order: `ui/chat/media.ts`) → `PictureBox.svelte` (its actions, `pictures.ts`; Save as of a kept original: `attachment_save_as` in `app/attachments.rs` over `platform::pick_save_file`, its notice's Show in Explorer `session_export_show`) → primitive `ui/components/ui/MediaViewer.svelte` (`zoom.ts`). "Show in the Files panel" is `filesPanel.reveal` (`ui/workspace/filesPanel.svelte.ts`, offered where `treeShows` the file's folder), taken by `FileTree.svelte`.

## Settings

- App setting: `setting_keys!` in `app/settings.rs` (`SettingKey`, `validate`, `default_flag`) + `SettingValues`/`SETTINGS` in `ui/stores/settings.svelte.ts` + regenerated bindings; immediate effects in `settings_set` (`app/ipc/app.rs`: `settings::hand_to_chats`, `look::follow`, `tray::follow_setting`, `notifications::draw`).
- Per-object keys (not SettingKey) beside their commands: `chat.options.*`, `profile.models.*`, `profile.cli.*` (`app/sessions/options.rs`); `chat.bypass.*` (`sessions/bypass.rs`); `*.trust.*` (`app/trust.rs`); `profile.limits.*` (`sessions/usage.rs`); `profile.knownServers.*` (`sessions/servers.rs`); `profile.meta.*`, `project.account.*`, `profile.state.*` (`app/accounts.rs`, `app/profiles.rs`); `move.pending.*` (`sessions/continue_in.rs`); `project.folders.*` (`app/project_settings.rs`); `project.meta.*` (the side bar's look, pin and pinned chats of a project, `app/project_meta.rs`); `project.worktree.*` (`app/worktree_setup.rs`); `lsp.confirm.*` (`app/lsp_manager.rs`); `browser.projectProfile.*`, `browser.profileGlyph.*` (`crates/monolith-store/src/browser_profiles.rs`).
- Pages: ids `SETTINGS_SECTIONS` (`ui/settings/sections.ts`); icons and `VIEWS` (`ui/components/settings/sections.ts`, no `VIEWS` line = not listed); rows `ui/settings/general.ts`; project cards `ui/components/settings/projects/cards.ts`; search `settingsIndex` (`ui/settings/index.ts`); target rows carry `data-setting-row`.
- Tools and Permissions: `app/tools.rs`, `ui/tools/`, `ui/components/settings/tools/`; `app/permission_rules.rs`, `ui/permissions/`, `ui/components/settings/permissions/`, `ui/stores/rules.svelte.ts`; parked hooks table `0008_parked_hooks.sql`.

## Design system and UI lint

- CSS: `apps/desktop/src/app.css` imports `src/styles/tokens.css` (both themes), `theme.css` (`@theme inline`, `@utility`), `scrollbars.css`, `prose.css`, `editor.css`; theme only via `data-theme`.
- Primitives: `ui/components/ui/` (`index.ts`, `menu/`, `icons/` with `RawIcon.svelte`); elsewhere ESLint `PRIMITIVES_ONLY` and `monolith/ui-classes`; tokens rule `monolith/ui-tokens` (`apps/desktop/eslint-rules/ui.js`, `tailwind.js` `known`/`NOT_CLASSES`); tests `scripts/ui-rules.test.mjs`, `ui/rules.test.ts`.
- Copy: every Copy button is `CopyButton` (`ui/components/ui/`), whose "Copied" is `flashTip` (`tip.ts`, shown by `TipLayer`); menu rows copy with `copyText` (`ui/workspace/external.ts`, a notice); `ui/rules.test.ts` lists what may write the clipboard.
- Icons: one registry, `ui/components/ui/icons/index.ts`; sizes only from `ICON_SIZES` (`icons/sizes.ts`, scanned by `icons/sizes.test.ts`), one line weight for all (`.lucide-icon`, `.ui-icon` in theme.css). File-type icons: `FileTypeIcon.svelte` → `icons/files/load.svelte.ts` → `files/set.ts` (`iconId`, `iconUrl`) over `files/table.ts`; the SVGs and their licence are `apps/desktop/static/file-icons/`, both written by `scripts/vendor-file-icons.mjs` (`NEVER`: no coding agent's mark); licence in `scripts/third-party.mjs` ("Files of the UI").
- Focus: a ring only where the keys moved it, `ui/keys/modality.ts` (`data-keys` on `<html>`, followed from `src/routes/+layout.svelte`); `--focus` (tokens.css) colours the ring and a focused field's border; theme.css variant `keys`, utilities `focus-inset`, `focus-cursor` (a list's cursor row), `focus-region` (scroll regions, never ringed); a list with `aria-activedescendant` leaves the ring to its row.
- Scroll bars: drawn over the content by one layer, `ui/scrollbars.ts` `followScrollbars` (from `src/routes/+layout.svelte`; the PDF and 3D-model frames call it from their `main.ts` through `src-viewers/shared/frame.ts`); `src/styles/scrollbars.css` hides the native bars (`scrollbar-width: none`) and draws the layer, imported by `app.css` and by both frames. xterm draws its own (`editor.css`), which the layer leaves alone. `monolith/ui-classes` refuses `scrollbar-width`, `scrollbar-color`, `scrollbar-gutter` and `::-webkit-scrollbar` in a component, `ui/rules.test.ts` anywhere else.
- `cn` (`ui/utils.ts`) and `ui/components/ui/tv.ts` share `twMergeExtension`: a new text size, surface or z layer in theme.css goes there too.
- Look: `ui/theme.svelte.ts` (`look`, `lookNow`, `applyLook`, `LOOK_KEY`); value copies `TOKENS` in `ui/palette.ts` (`palette.test.ts`); avatars `ui/identity.ts`.
- Gallery (debug, `?gallery`): `ui/dev/gallery/Gallery.svelte`, `sections.ts`; sizes `scripts/ui/sizes.mjs`, scenes `scripts/ui/design.mjs`.

## Workspace and files

- `crates/monolith-workspace`: every file op for previews and the IDE; `guard.rs` `resolve`, `deny.rs`, `write.rs`, `ops.rs` (Recycle Bin), `held.rs`, `watch.rs`, `index.rs` (quick open), `walk.rs`/`search.rs`, `preview.rs` → `crates/monolith-preview` (bytes in, models out); errors are `FsErrorCode`, no paths logged.
- `app/workspace/`: `mod.rs` (roots `ws_roots`, `ws_refused_roots`; `deny_spec` with `ACCOUNT_FILES`, adapter `CREDENTIAL_NAMES`/`is_protected_entry`, `policy::MANAGED_DIR` view-only), `fs.rs`, `ops.rs`, `drafts.rs`, `preview.rs`, `search.rs`; Show in Explorer `fs_reveal` → `app/external.rs`, named for the system by `revealLabel` (`ui/workspace/external.ts`, from `AppInfo.build.target`). No file is handed to another editor or app.
- UI: `ui/workspace/` (port `index.ts`, `store.svelte.ts`, `editor/`, `find/`, `lsp/`), `ui/components/file/` (FileTab, CodeEditor, CompareView; the name's `FilePopover`: path and actions, a preview's facts; `FileStatus` under a text: position, indent, encoding, line breaks, language and its server, wrap and spaces, words in `ui/workspace/fileFacts.ts`; wrap and spaces are the settings `editor.wrapLines`, `editor.showSpaces`, shown by every open text through `followTextView` and `FilesStore.shows` in `ui/workspace/store.svelte.ts`), `ui/components/files/` (FilesPanel, FileTree, find and replace), `ui/components/viewers/` (which by `viewerOf` in `ui/workspace/preview.ts`; where a file cannot be shown, `CannotShow`: the limit it is past, then Show in Explorer).

## Git

- Engine `crates/monolith-git` (header in `lib.rs`): `locate`, `Git::new` (`MIN_VERSION`), `invocation.rs` (the only place that builds args and env, `SCRUBBED_VARIABLES`), `launch.rs` `Launcher`, `errors.rs`, `locks.rs`, `programs.rs`, `reach.rs`, reads (`status`, `refs`, `graph`, `history`, `diff`, `blame`, …), ops (`index`, `patch`, `commit`, `branch`, `sequence`, `squash`, `stash`, `remotes`, `worktree`, `net`), `snapshot.rs`/`undo.rs`, `keys.rs`/`settings_file.rs`.
- Worktree placement: `crates/monolith-git/src/location.rs` (`LOCATION`, `worktree_dir`, `repo_hash`, `BRANCH_PREFIX`, `EXCLUDE_LINE`); commands `app/worktrees.rs`, setup `app/worktree_setup.rs`.
- App `app/git/` (header in `mod.rs`): `state`, `registry` (ids, never paths), `read`, `ops`, `folders`, `prompts`, `watch`, `fetcher`, `avatars` (the graph authors' pictures from the connected host), `launcher` (`JobLauncher`); tests `app/git/tests/` (`hostile.rs`, `guard.rs`, …).
- Hosts and profiles: `crates/monolith-hosts` (`client`, `user`, `pulls`, `create`, `avatars`); `app/git_profiles/` (`GitIdentities`, assign, hosts, signin, keys, `stand_ins`).
- UI: `ui/git/` (`index.ts` builds `git`, `gitOps`, `gitDialogs`), `ui/git-profiles/`, `ui/components/git/`.
- What runs and how it ended: `ui/git/strip.ts` (`stripOf`; `RepoState.strip`, and `card` with `done` for `DONE_MS`), words `runText`/`doneText` (`ui/git/words.ts`), drawn by `OpStatus.svelte`: the Git tab's `StatusCard` in the graph's corner, the panel's `Notice`.
- The commit column (`CommitColumn.svelte`): `CommitDetails` (a merge's badge and its Into / From branches from `ui/git/merge.ts`, Co-author(s), trailers left out of the body by `ui/git/trailers.ts`), `CommitsSummary` (`branchOf`, `filesOf`, `runOf` in `ui/git/picks.ts`; one run of a line is read whole by `git_range_view` and diffed as `DiffSource::Range`), their files `CommitFiles` as `FileList` or `ChangeTree` (`treeLines`, `ui/git/fileTree.ts`), List or Tree kept as `tree` in `GitStorage` (`setFilesTree`).
- A local branch's menu (`RefMenu.svelte`, also the refs column's): pull and push of one that is not checked out (`branchPull`, `branchPush` in `app/git/net.rs`), what it follows (`branchUpstream`, picked in `dialogs/UpstreamDialog.svelte`).
- Solo and Hide of branches: `RepoState.focus`, what goes faint in `ui/git/solo.ts` (`dimmedOf`), the strip `GraphFocus.svelte` over the graph, the items in `RefMenu.svelte`.
- The refs column's "+" (`RefsCreate.svelte`): a new pull request's page on the host from `newPullUrl` (`ui/git/urls.ts`).

## Browser

- Engine `crates/monolith-browser` (module table in `lib.rs`): `engine.rs` (`BrowserEngine`, `SharedChords`), `policy.rs` (`APP_HOSTS`, `VENDOR_HOSTS`, `input_kind`), `guard.rs`, `approvals.rs`, `grant.rs` (`BrowserClick`, `EnvironmentCleared`), `unsupported.rs`, WebView2 in `src/windows/`.
- App `app/browser/` (profiles, identities, choices, servers, files, events, tests); UI `ui/browser/` (port, model, store, pane) and `ui/components/browser/`.

## LSP and terminals

- `crates/monolith-lsp-manager`: `catalog/servers.toml` (`catalog::EMBEDDED`, npm locks `catalog/npm/<id>/`), `Manager`, `net.rs` `Fetcher` (its only network client), `host/` (`MAX_MESSAGE`), `grant.rs` `UserClick`; tests `tests/catalog.rs`, opt-in `tests/live.rs` (`MONOLITH_LSP_LIVE=1`); catalog update `scripts/update-lsp-catalog.mjs`. App `app/lsp_manager.rs`; UI `ui/lsp/`, `ui/workspace/lsp/`.
- ConPTY `monolith_pty::PtySession` runs only sign-in consoles and user shells (`app/shells/`); shell input only through `InputGate` (`ui/terminal/input.ts`); `shells_and_sessions_do_not_know_each_other` (`app/shells/tests.rs`).

## Store

- `crates/monolith-store`: synchronous SQLite, one connection behind a mutex, WAL; async callers use `spawn_blocking`. Schema = numbered SQL in `src/migrations/` (`TABLES`); no migrations: the hash of the SQL plus `ROWS` names `db\monolith-<hash>.sqlite` (`migrations::file_name`). Raise `ROWS` when a JSON-stored struct stops reading old rows.
- Demo data: `cargo run -p monolith-store --example seed_ui_demo -- <data root> <project folder root>` (data root name starts with `ui-demo`).

## Guards (proof values and source scans)

- `UserAction`/`ViewOpen` (`adapter/structured/control.rs`): `UserAction::clicked(` only in `#[tauri::command]` fns. Scans: `user_actions_come_only_from_click_handlers` (`app/sessions/mod.rs`; add every new CLI-writing or network call to its `guarded` list) and `user_actions_come_only_from_user_entry_points` (control.rs).
- `production_sources()` twins: `app/source_scan.rs` and `adapter/source_scan.rs`; keep identical.
- `BrowserClick::clicked("name")` only in the browser command of that name (`clicks_are_made_by_their_own_commands`, `app/browser/tests.rs`, fixed name list); LSP `clicks_come_only_from_command_handlers` (`app/lsp_manager.rs`), UI `ui/lsp/lsp.test.ts`.
- No account offers on limits or errors: `ui/c5.test.ts` (`SCANNED`), `ui/accounts/c5.test.ts`, `ui/attention/c5.test.ts`; add new refusal or limit components there.
- Secrets: `crates/runtime-tests/tests/secrets.rs`, plugin.rs `generate_writes_the_runtime_folder_without_secrets`. Env: `poisoned_parent_environment_gives_the_exact_child` (env.rs), `crates/monolith-adapter-claude/tests/user_default_env.rs`, runtime-tests `launch.rs`, `servers_lose_every_name_a_chat_loses` (`app/lsp_manager.rs`).
- Deny rules: `deny_rules_cover_other_profiles_own_credentials_and_app_data` (plugin.rs).

## Tests and test doubles

- `crates/fake-claude`: CLI double (README lists commands, flags, prompt words, knobs). Knobs in `KNOBS` tables (`src/knobs.rs`, `chat/*.rs`, `library.rs`, `mcp_servers.rs`, each scenario); `every_knob_the_sources_name_is_registered`. Scenarios: `src/chat/scenarios/` (file + `mod` line + one `if` in `Chat::scenarios`).
- Conformance: `crates/fake-claude/tests/conformance.rs` vs the newest `fixtures/claude/<v>/stream/` (`EXPECTED_DIFFERENCES`, `REAL_ONLY`, `SHAPE_DIFFERENCES`; every frame's and mapped payload's paths, types and words: `FAKE_ONLY` with its capture scenario, `FAKE_SIMPLIFIED`; the rhythm of `thinking_tokens`, `task_progress`; `FAKE_CLAUDE_VERSION`'s default is the newest folder's; `CONFORMANCE_PRINT=1`).
- `crates/runtime-tests`: no lib; `[[bin]] rt-fake-claude` from `../fake-claude/src/main.rs`; `Harness` in `tests/common/mod.rs` (`Options::knob`, `log_events`, `wait_log`, `managed_dir`, `started_chat`, `Recorder`); one file per area (`structured_*.rs`, `launch.rs`, `secrets.rs`, `continue_in_account.rs`, …); version gate stays on.
- Adapter tests never start a CLI (`ScriptedRunner`, `tests/fixtures/2.1.330/`). PTY tests: `[[bin]] pty-test-child`; bundled-ConPTY tests SKIP offline unless `MONOLITH_REQUIRE_BUNDLED_CONPTY=1`; cache `MONOLITH_CONPTY_CACHE`.
- `crates/fake-git-tools`: `fake-gcm|gh|glab|ssh|ssh-keyscan|gpg|askpass|git-host`, state in `FAKE_GIT_TOOLS_STORE`; dev app via `MONOLITH_DEV_GIT_TOOLS=<folder>` (then `<MONOLITH_HOME>\dev-gitconfig`, `dev-home`).
- `crates/fake-lsp`: scripted stdio server; hooks and flags documented in the `main.rs` header.
- UI dev mocks: `ui/dev/mocks/` (`MockArea` in `registry.ts`, `MOCK_AREAS`/`FLAGS` in `areas.ts`, `WINDOW_FLAGS` and value flags in `index.ts`, `ref` world `reference.ts`); change the mock with any IPC or payload change (`registry.test.ts`, `scenes.test.ts`); `scripts/check-dev-mocks.mjs` (`MARKERS`) keeps them out of release.
- Real data first: `ui/dev/mocks/conformance.test.ts` runs every flag's world and holds its events to `fixtures/claude/<newest>/events/shapes.json` (same reduction `ui/dev/shapes.ts`; fixture folder `ui/dev/fixtures.ts`): `MOCK_ONLY` (Monolith's own, or "no real sample yet" with its capture scenario), `REAL_ONLY` (read fields the mocks omit), `RHYTHM`; the parsers' reads are seen through a Proxy.
- UI snapshots: `scripts/ui-snapshot.mjs` runner; scenes `scripts/ui/<area>.mjs` joined by `scenes.mjs`, helpers `lib.mjs`, live fake-claude scenes `live.mjs`, reference screens `reference.mjs`, `--against` → `compare.mjs`; min text size check `scripts/lib/ui-checks.mjs`; `scripts/ui-scenes.test.mjs`.
- Fixtures: raw into git-ignored `fixtures/raw/`, then `scrub-fixtures scrub <raw> <out>` / `check <dir>` (`crates/scrub-fixtures`); `scripts/scan-sensitive.ps1`. Recordings: a dev capture (`MONOLITH_DEV_CAPTURE=1`) through `scrub-fixtures normalize <capture> fixtures/claude/<v>/stream/<scenario>.ndjson` (`src/normalize.rs`, then scrubbed); the scenarios (what the user does, which frames must appear) are `SCENARIOS` in `src/scenarios.rs`, listed by `scrub-fixtures scenarios`, copied to `fixtures/claude/scenarios.json` for the UI; `tests/scenarios.rs` (`TO_RECORD`) fails when the newest folder lacks one. Tests read the newest `fixtures/claude/<v>` (`src/fixtures.rs`, `ui/dev/fixtures.ts`).

## Generated files

- `ui/ipc/bindings.ts` (tauri-specta, committed, never hand-edited): debug app start or `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings`; stale → `bindings_are_up_to_date` fails.
- `fixtures/claude/<newest>/events/`, written with `MONOLITH_UPDATE_FIXTURES=1 cargo test -p monolith-adapter-claude` from every recording as the session makes its events (`tests/common/mod.rs`): `b*.json` (`--test usage_events`; read by `ui/usage/tokens.test.ts`, `ui/activity/facts.test.ts`, the `*.live.json` ones by `ui/chat/output.test.ts`) and `shapes.json` (`--test event_shapes`: per kind each payload path's count, types and words, and the rhythm of the live counters).
- `fixtures/claude/<v>/cli-strings.json`: `node scripts/cli-strings.mjs` (the installed claude.exe's embedded JavaScript, never run: the SDK schema's message types and subtypes, control requests and responses, failure codes, `auth status` keys); held against the mapper's tables (`stream::MAPPED_TYPES`, `MAPPED_SYSTEM`, `KNOWN_QUIET`), `ControlSubtype::ALL` and what Monolith reads by adapter `tests/cli_strings.rs` (`UNSUPPORTED`, `READ`), and against fake-claude's frames by its conformance test. The gate's `cli-drift` step (`scripts/check.ps1`) runs `--check`: WARN when the installed CLI's version has no fixtures folder.
- `build.rs` outputs (git-ignored): `<OUT_DIR>/app-permissions/app-commands.toml`, `permissions/autogenerated/`, `<OUT_DIR>/viewer_bundle.rs` (`write_viewer_bundle`; fails without `apps/desktop/src-viewers/dist`, so build src-viewers first).
- `apps/desktop/src-tauri/native/THIRD-PARTY.txt` (`scripts/third-party.mjs`); `binaries/monolith-relay-<triple>.exe` (prepare-native `-Bundle`); `target/ui/` (snapshots).

## Change together

- Forbidden settings keys: `plugin::FORBIDDEN_SETTINGS_KEYS` must contain every name of `$script:ForbiddenSettingsKeys` in `scripts/lib/MonolithDev.psm1` (`the_allowlist_and_the_dev_scripts_guard_agree`).
- Env strip lists: `adapter/env.rs`/`plugin.rs` constants and psm1 `$script:RemovePrefixes`, `RemoveNames`, `KeepFromBase`, `NeverSet`, `ParentMarkers`, `ProviderGuardNames` (no test; by hand).
- CLI gate: `detect::GATE`, psm1 `$script:GateVersion`, fake-claude `FAKE_CLAUDE_VERSION` default (`src/knobs.rs`, `src/session.rs` `DEFAULT_VERSION`, at or above the gate and the newest `fixtures/claude/<v>`: `the_fake_is_the_version_of_the_newest_recordings`), the mocks' `MOCK_CLI_VERSION` (`ui/dev/mocks/world.ts`).
- Shared fixtures: `fixtures/unicode/hidden-chars.json` (`stream::hidden`, `HIDDEN_RANGES` in `ui/cards/visibleText.ts`, `app/sessions/export.rs`); `fixtures/accounts/labels.json` (`signin::check_label`, `labelProblem` in `ui/accounts/names.ts`); `fixtures/browser/input-kinds.json` (`policy::input_kind`, `inputKind` in `ui/browser/model.ts`).
- New app host or protocol: `monolith_browser::policy::APP_HOSTS` and the CSP in `tauri.conf.json`.
- Failure causes: `stream/failure.rs` and `FAIL_CAUSES` (`ui/chat/events/conversation.ts`) + `lineOf` (`ui/chat/failure.ts`).
- New event kind: `EventKind` + `persistence()` row + area parser in `ui/chat/events/` + its union variant (+ conformance tables if fake-claude differs; in the mocks only with a `MOCK_ONLY` entry until a recording has it, `ui/dev/mocks/conformance.test.ts`).
- Bindable keys: `BindableId` (`ui/keys/actions.ts`) and `BINDABLE` in `app/settings.rs` (`the_bindable_actions_are_the_ones_of_the_ui`).
- Look: `ui/theme.svelte.ts` (families, defaults, `LOOK_KEY`), `--ground` in `src/styles/tokens.css`, `app/look.rs` (`fonts_grounds_and_defaults_are_the_ones_of_the_ui`), lists in `app/settings.rs`.
- Signs of accounts and browser profiles: `monolith_core::mark::GLYPHS` and `MARK_GLYPHS` (`ui/identity.ts`; drawings `ui/components/ui/glyphs.ts`, names `ui/glyphNames.ts`), test `the_signs_are_the_ones_the_ui_draws` (`app/accounts.rs`). Account colours: `accounts::COLORS` and `AVATAR_COLORS`.
- Tokens: `src/styles/tokens.css`, `ui/palette.ts` `TOKENS`, `apps/desktop/src-viewers/pdf/viewer.css`, `src-viewers/model/style.css`.
- Autostart names: `app/autostart.rs`, `windows/installer-hooks.nsh`, `productName` in `tauri.conf.json`.
- Panels: `PANELS` and `PANEL_IDS`. Source-scan twins: both `source_scan.rs`. Dev-script clean-env allowlists: psm1 `$script:AssignAllowNames`, `$script:FakeClaudeKnobPrefix` (`scripts/clean-env-fake.test.mjs`).

## OS-specific code

Calls to the `windows` crate, `webview2_com`, `std::os::windows`, the registry or Win32 belong only in the files below; other code reaches them through these modules, and a non-Windows branch without a real implementation returns a typed error (as `platform/mod.rs` and `external.rs` do).

- ConPTY, pipe processes, Job Objects, command line and env block: `crates/monolith-pty/src/conpty.rs`, `process.rs`, `win.rs`.
- CLI child env, detection, managed policy, short runs, DACL/quoting/plain-file open: `adapter/env.rs`, `detect.rs`, `policy.rs`, `runner.rs`, `platform.rs`.
- Workspace guard reads and writes: `crates/monolith-workspace/src/lib.rs`, `win.rs`, `win_write.rs`.
- Git child flags and links: `crates/monolith-git/src/launch.rs`, `links.rs`.
- LSP archive links: `crates/monolith-lsp-manager/src/extract.rs`.
- Browser engine (WebView2, child windows, listeners, processes): `crates/monolith-browser/src/windows/` only, behind `BrowserEngine` (`unsupported.rs` elsewhere).
- Desktop helpers (DACL, known folders, pickers, registry, Credential Manager, WSL, window placement, focus, dialogs, AUMID): `app/platform/windows.rs`; stubs `app/platform/mod.rs`.
- Shell integration (Show in Explorer, the save dialog): `app/external.rs`.
- Single instance and show event: `app/instance.rs`. Toasts and taskbar overlay: `app/notifications.rs`. Main window WebView2 (accelerators, viewer handler): `app/window.rs`. Reserved names and UTF-16 length: `app/projects.rs`.
- Test doubles: `crates/fake-claude/src/console.rs`, `chat/scenarios/vanish.rs`.
- Only inside `#[cfg(test)]`: `monolith-git` `locks.rs`, `programs.rs`, `settings_file.rs`, `stash.rs`; `monolith-workspace` `held.rs`; `adapter/trust.rs`; `monolith-browser` `data.rs`; `app/git/launcher.rs`, `app/git/state.rs`.
- Windows-only tooling: `scripts/*.ps1`, `scripts/lib/*.psm1`, `.githooks/pre-commit`, `tauri.bundle.conf.json` (NSIS), `windows/installer-hooks.nsh`, `.github/workflows/check.yml` (windows-latest).
