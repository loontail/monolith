# CT-4 Settings, Tools and Add

Branch `task/ct-4`: main c41cdbf1 (GP-3 landed) and `task/ct-1` 04456ed1, `task/fe-3` 5793c452 merged in (both not on main yet). Spec: [context-tools.md](../design/redesign/context-tools.md) 2.7, 2.8, 6.10 and the CT-4 package of section 8; plan R1, R2, R12, R20. Contracts: [extensions.md](../design/extensions.md) "Library", [permissions.md](../design/permissions.md).

## What is built

| Part | Where |
|---|---|
| Rows of an account from the files: servers (known-server cache, `.mcp.json`, connectors), skills and commands, plugins of three layers, one row per hook handler, the organization's rows locked | adapter `tools.rs`, core `tools.rs`, desktop `sessions/servers.rs` |
| Switches: `deniedMcpServers`, `disabledMcpjsonServers`, `skillOverrides` through the CT-3 writer; `plugin enable/disable`; a hook parked in `parked_hooks` (0008) and put back byte for byte; a hook with a key stays | desktop `tools.rs`, store `parked_hooks.rs` |
| Skills made, copied from a folder (200 files, 10 MB, no links) and removed to the Recycle Bin | adapter `skills_admin.rs`, `monolith-workspace/held.rs` |
| Trust follows Monolith's own hook, server, plugin and skill change, not a foreign one beside it | desktop `settings_files::own_change`, `library.rs`, `mcp_library.rs`, `tools.rs` |
| IPC `tools_open`, `_set`, `_remove`, `_hook_read`, `_hook_save`, `_skill_create`, `_skill_import`, `_open_file`, `_server_read`; `library_*` and `registry_*` kept without the reload question | `ipc/acl_commands.rs`, bindings |
| Settings, Tools: account select, Add, four groups with loading, empty and error rows, "Not checked yet" with Check, unreadable files with Open or Show in folder, no accounts; row menu Sign in, Options, Update, Edit, Remove, Open account settings | `components/settings/tools/*`, `lib/tools/*` |
| Add: MCP server (search, paste, by hand, registries with the opt-in, plan, Added and Sign in), Skill (Create opens SKILL.md, From a folder), Plugin (marketplaces with Update, Remove, Add, plan, declared command asked twice), Hook | `components/settings/tools/add/*`, `lib/tools/add.svelte.ts` |
| Own-setup question once per account and run; trust dialog then the change | `stores/ownSetup.svelte.ts`, `OwnSetup.svelte` |
| fake-claude: settings layers, `plugin update`, the switches the CLI writes | `crates/fake-claude` |

**Removed** (grep empty): the nine-tab library (`AccountExtensions`, its tabs, `ActionDialog`, `OptionsDialog`, `mcp/*`), `lib/library/*`, i18n `library.ts` and `mcp.ts` (no `library.` or `mcp.` key left), mocks `library.ts` and `mcpLibrary.ts`, `scripts/ui/library.mjs`, `AccountPick`, `ToolsHost`; the guard's `ext_mcp_list`.

## How it was checked

- `check.ps1 -Fast`: 8 PASS after the last merge. `cargo test`: core, store, workspace, adapter-claude (390), fake-claude, desktop (593) and runtime-tests (all 28 files) passed. `pnpm -C apps/desktop test`: 2,485 passed, 92 of the viewers. `node --test scripts/*.test.mjs`: 78 passed.
- Adapter: each switch writes its key and back, plugins of three layers, hook ids that stay, parked hooks, unreadable files, the organization's rows. Desktop: hook off and on is the file byte for byte with trust kept; a foreign change beside asks again; trust follows a plugin switch, a server added to `.mcp.json` and a skill made, not with a hook nobody asked for beside them (new test).
- `runtime-tests/settings_tools.rs`: a switch is followed by fake-claude at the next launch; a parked hook does not run. `library_mcp.rs`: a secret travels on stdin only.
- Vitest: switch, own setup once, remove, update, options, Check, Add by paste, by hand and from a registry (the last two new), plugin with a declared command, hook, Edit of a server.
- Mocks over a UI build: `ref:stools` in both themes (sizes pass) and 50 `stools-*` captures (dark and light), looked at against `screens/{dark,light}/stools.png`; none failed, no text under 12 px.

## Fixed on the way

- The click guard failed on `library.rs` and `tools.rs`, whose helpers write with the proof their command made: a function handed `&UserAction` now counts, making the proof stays in command handlers; Tools' parking and skill writes joined the list.
- `settings-tools` asked for the deleted `library` mock. A plugin option's field cut "Empty keeps the saved value" (200 to 240 px).
- Earlier merges had lost main's BT-05 banner and limits tests and three ui-debt removals; restored.

## Review step 1: main, CT-1 and FE-3 again

- `task/ct-1` 04456ed1 (it holds main a3a44263: GT-3, SH-3, SH-4) and `task/fe-3` 48685a28 merged, then its 03ff4708 (GT-4's same-source diff fix; `git/diff` tests 23 passed, svelte-check, fmt and gitleaks PASS). Kept from both sides: `chats_search` beside `context`; SH-3's `Notices`, `SearchDialog`, no-core page and `openLogs` with FE-3's `files` (no `untitled` store, no `UntitledDialog`); GT-3's `git-prompt` and `git-publish` mock values with FE-3's `draft`; CT-1's `context` mock and account roots in `pickedRoot`; `ui-debt.json` 109 files. The FE-3 files and `git/open.ts` (GT-3's `openPr` through the browser with FE-3's `openDiff` and `openConflict`) are `task/fe-3`'s. `lib/workspace/gitDiff.ts`, which an earlier merge made, is gone. `rules.test.ts` no longer lists the deleted library's `CatalogTab` and `RegistryBrowser`.
- Bindings regenerated after each merge (the second changed nothing). `check.ps1 -Fast`: 8 PASS. `cargo test -p monolith-desktop --lib` 637 passed, 1 ignored; adapter-claude 390, core, store, workspace (all test files); runtime-tests `settings_tools`, `library_mcp`, `library`. Vitest over tools, settings, file, context, workspace, git, stores, dev, shell, chat and the rules: 95 files and 941 tests, `--project dom` 26 files and 270 tests. `node --test scripts/*.test.mjs` 79 passed.
- Nothing of this package waited for FE-3 beyond its guarded save: a project's settings file that Tools opens is FE-3's guarded file (Ctrl+S only, strip 7).

## Review step 2: the reviewers' findings

Main c41cdbf (GP-3 landed) and `task/fe-3` 5793c45 merged first: the start reads the drafts and the Git profiles; the Git profiles' mock beside the Tools mock; FE-3's blame and file history take GP-3's `AuthorMark` (its `AuthorRing` is gone). Bindings regenerated (unchanged). At the end `task/fe-3` 334d813 (it holds main with FE-2) merged again: FE-2's Files panel with its folder's tooltip beside CT-1's Context view; `ui-debt.json` the union of both lists (105, its test passes); bindings regenerated.

Main 9202139 (CH-1 landed) is **not** merged: all its conflicts are CT-1's (merged into this branch, not on main) against CH-1 — `chat/events/conversation.ts` and `index.ts`, `chat/usage.test.ts`, both `c5.test.ts`, `i18n/en/panel.ts`, `dev/mocks/reference.ts`, `ui-debt.json`, CT-1's removed `CompactDialog` and `FoldersTab` that CH-1 changed, and CH-1's removed `TurnFooter` and `PatchView` that FE-3 changed; besides, CH-1's new `DiffBlock` and `ChangedFilesMenu` import `hasDiff` from `workspace/gitFile.svelte`, which FE-3 replaced by `git/diff/changed` (`hasDiff`, `againstHead`). Resolving them here would be a second resolution of CT-1's and FE-3's own merges with main; they belong on `task/ct-1` and `task/fe-3`, and this branch takes main once those carry it.

Fixed (each with tests):

- **Add, MCP server reads the field only on a paste, Enter or Search.** Typing is search words key by key (`type`), a paste with a server in it fills the form (`paste`, `onpaste`), Enter or the primary (now "Search" while the field holds words) reads typed text strictly: a program's name with plain words (`python tools`, `docker`, `uv`, `owner/repo`) is searched; a path, script, flag, package, address or variable is a command. A half-typed address is not one.
- **Nothing that reads as a command line or a key goes to a registry** (`searchWords`): flags, `=`, quotes, pipes, schemes, token prefixes and long letter-digit runs are refused with "This reads as a command or a key, so it is not sent to a registry." Variables set before a command (`NAME=value cmd`, `set NAME=value && cmd`) are the form's variables, masked.
- **The trust dialog for every project command of Tools**: Remove (server plan and run, plugin uninstall), Options (open and save), Update (plan and run), Sign in, Add's server plan and add (and an Edit's removal), Add's plugin plan and run; the step runs again after "Trust this folder", and the refusal stays in its dialog when the trust dialog is cancelled. The Projects select of a plugin's plan stays when the plan could not be made.
- **Switches of one file go one after the other**, each with the etag the previous answer returned.
- **An Edit whose add failed after its removal reads the rows again.**
- **Trust follows a plugin's CLI change only when nothing but its keys changed** (`enabledPlugins`, and `extraKnownMarketplaces` for an install): `Expected::Settings { file, keys }` compares the file before and after without them; a hook that lands in the same file meanwhile asks again (new test).
- **Switches write names as their files have them.** `.mcp.json`, skill and command names stay raw in the targets; a row shows them cleaned and its id holds a digest of a name that is not shown as it is. Sign in, Edit and Remove of a server are the CLI's commands by name, so a name the CLI does not take has none of them.
- **The hook form edits only what it can save**: an event it offers, a matcher that reads as shown (and none on an event without one), a one-line command; the others open their file.
- **Known servers**: each report of a chat (and Check) is what the account's own, its connectors and the chat project's local servers are, so a server removed in a terminal goes at the next chat start; the chat's own "Turn off here" stays. A `.mcp.json` server that a chat reports as asking for a sign-in offers Sign in.
- **Parked hooks** (0008 rewritten, no data kept): a project's are the project's (every account sees them), the account's own go with the account; a project is not forgotten while it keeps one: its removal puts them back first (`hookNotBack` when one cannot, and nothing is forgotten), and removing the user's own login puts its file's back. Parking keeps the put-back operation (`settings_edit::plan`) before the file changes (`parking`), putting back marks `returning` first; a change the app did not finish is settled at the next read by whether the handler is in its file.
- **A project's skills are held from the project folder** (`SkillPlace`): a missing `.claude` is made, a `.claude` that is a link is refused (`skillLink`) for create, copy and remove.
- **Plugins named `monolith…`** are listed: only the bridge's `@inline` id is no settings file's plugin.
- **Rows keep their columns and height**: a 34 px place for a missing switch and 30 px for a missing menu; "Not checked yet" and an unreadable file's row are 53 px; Check stays a button (busy) while it runs; "Try again" stays (busy) while its change runs and the focus goes to the switch when it went through. The menu button is named by what its menu holds ("Options, update, remove issue-kit", "Open account settings: brand").
- **Options while saving** keep the form, disabled, with Save busy.
- **Add's fields are 250 px** (DS: 200 or 250), selects too; a plugin's description takes two lines (`ItemRow detailLines`); a plugin's plan says its marketplace's source and place and how the plugin is fetched.
- **The page title stays** while the account select and Add are not there yet (`SettingsPage`: a page with actions keeps 32 px).

Rejected: the options dialog stays `Dialog md` (500 px): the design system has 440, 500, 520 and 640, and a one-off 480 would be a size of its own (deviation 5).

Checks: `cargo test` adapter-claude 396, store 56 (+1 ignored), core, desktop `--lib` 643 (+1 ignored); runtime-tests `settings_tools` 12, `library_mcp` 9, `library` 2. Vitest over tools, settings, shell, dev mocks, i18n, ui, context and the rules: 42 files, 873 tests (unit and DOM). `svelte-check` and `pnpm lint` clean; `scripts/ui-debt.test.mjs` passes. `check.ps1 -Fast`: 8 PASS (fmt after one rustfmt commit). Scenes over the dev server (`--launch`, port 1570): `ref:stools` (sizes pass) and the 57 `stools-*` captures, among them the new `stools-locked`, `stools-add-server-typed` and `stools-add-server-not-words`; looked at against the reference, no text under 12 px.

## Review step 3: main with every dependency landed

Main d7d296c merged, then bde6a18 (AI-3, no conflicts, bindings unchanged) and f96311e (CH-3): CT-3, AS-2 and now FE-3 are on main, with CH-1, CH-2, CH-4, AS-3, AI-2, BR-4, GT-4, FE-4 and GP-4 since the last merge. FE-3 has no code after the tip this branch held (334d813), only its merges with main, so nothing of this package waited for it. **CT-1 (`task/ct-1` 04456ed) is still not on main**: this branch carries it, and its conflicts with CH-1, CH-2 and CH-4, which step 2 left to `task/ct-1`, are resolved here.

Resolved (36 conflicts):

- **Chat menu**: CH-4's (Rename, Branch, Export, Archive). Its `lifecycleMenu.ts`, `LifecycleMenuItems`, `chatActions.run`, the Branch and Terminal dialogs stay deleted; CT-1's "Session details" item goes with the old menu, the details are the Context panel's Session group (chat-structured.md §26 says so). Copy session id's `cliSessionId`, which CH-4 removed from `chat/lifecycle.ts`, is now `context/model.ts` for that group.
- **Compact**: CT-1's `components/context/CompactDialog` (`ctx.*` words) stays; the chat's `CompactDialog` and the `lifecycle.compact.*` and `lifecycle.cancel` words are gone. The `compaction` event keeps CT-1's `preTokens` and `error` with CH-1's `failed` (also when the process ended).
- **Trust dialog**: CH-1's design-system dialog, which has no "then" line, so `trust.then.tools` went with the others; Tools still hands its step to the gate (`then: 'tools'`) and runs it after "Trust this folder".
- **Panels**: CT-1's `ContextView` and `contextMark` (`lib/context/model`) with AI-2's Agents line; `shell/panels/marks.ts` is deleted (CT-1 moved the Context mark out, AI-2 the Agents mark). The `panel` i18n area is deleted: CT-1 removed the Usage, Folders and Extensions words, CH-2 the plan and Todos words, and nothing used `panel.plan.copy`. `FoldersTab` stays deleted.
- **Stores**: `ownSetup` beside GP-4's `worktreeSetup`; the sessions' `ownSetup` hook beside AS-3's `setupDue`; CT-1's `context` part beside CH-1's `view`.
- **Rust**: `tools_epoch` beside AS-3's `moved` fork; `skills_admin` beside CH-1's `stage`; `Proc::is_ending` with AS-3's fork comment; the runtime's `rule_undos` once, before AS-3's `continue_in::recover`. AS-3's `Session.moves` joins CT-1's context test fixture, CT-1's `ChatRequest.probe` AS-3's runtime tests `secrets.rs` and `continue_in_account.rs`.
- **Workspace**: CH-4 removed `ws_pick_file` and `pickFile`; `accountFile` (a skill's folder that Tools opens) stays, with the deny rule's exemption for the accounts' own text.
- **Menu item**: this package's click proof (`mergeProps` of the row's own events) with main's `tip` and `dim`.
- **Tests and mocks**: `c5.test.ts` scans CH-1's rows and CT-1's Context tabs (44 at least); the accounts' C5 test renders CT-1's Usage tab and CH-1's failed-turn line; `usage.test.ts` takes CH-1's `WorkEnd` and `AnswerText`; `lifecycle.test.ts` and `chatActions.test.ts` are CH-4's; the dev mocks have `context` beside AS-3's `continueIn`, and the reference's clamp turn takes `refTurn` and CH-1's `chat-long`. `composer.mjs` keeps no ring or chip scene. `rules.test.ts` adds CH-1's `DecisionFrame`, not the deleted library's. `ui-debt.json` keeps the files both sides left (17).
- **Docs**: chat-structured.md CH-4 §25 and CT-1 §26; settings.md no longer names `components/settings/hosted/` (gone: every section is drawn).

Checks after d7d296c: bindings regenerated. `cargo test` core, store, workspace, adapter-claude, fake-claude, desktop: 1,481 passed; `runtime-tests` all 29 binaries, 203 passed. `pnpm -C apps/desktop test`: 3,024 tests, 249 files; the two LSP end-to-end tests that failed ran against a stale `fake-lsp.exe` of this slot and passed (21 of 21) after `cargo build -p fake-lsp`. After bde6a18: `cargo check --workspace --tests` clean, `cargo test` core, store, desktop 791 passed, svelte-check 0 problems, `pnpm -C apps/desktop test` 3,047 and the viewers' 93 passed. `node --test scripts/*.test.mjs` 79 passed. `check.ps1 -Fast`: 8 PASS after each merge. Scenes over Vite (port 1640, `--launch`): `ref:stools`, `ref-light:stools` and the 56 `stools-*` captures, then `ref:ctx`, `ref:ctxu`, `ref:chd`, `chat-menu`, `trust-dialog`, `ctx-compact`, `ctx-usage`, `ctx-demo`, `ctx-signin`, `ctx-own-setup`; looked at against `screens/{dark,light}/stools.png`: as in step 2 (rows by name, Lucide's ellipsis), no text under 12 px.

Then main f96311e (CH-3, 18 conflicts), CT-1 against CH-3:

- **What is left of the context**: CH-3's composer figure (`chat/dock/ContextLeft`) and CT-1's Usage bar read one figure now. `contextLeft(used, window, autoCompactAt)` (`lib/chat/usage.ts`) is the share left of the auto-compact threshold, else of the window (null without either); `CONTEXT_LOW` (0.2) is where the chat shows it and the bar turns amber; `ContextLeft` takes the panel's `contextUse` (the newer of the context report and the last turn), so both say the same. CH-3's `contextFill` and `ContextFill` were not taken: nothing else used them. Tests: the share, the bar's tone at the same point, the chat's figure only at 20 % or less and not while compacting, and that it asks the runtime nothing.
- CH-3 renamed the default mode "Ask first": CT-1's Session group and Log tests read it.
- Stay deleted: the composer's `slots.ts` (CH-3 deleted it, CT-1 had emptied it), the extension chip's and choices' tests (`extensions/choices.test.ts`, `extensions.test.ts`, of CT-1's removed tab), the Session popover's test (`composer.test.ts` keeps CH-3's Send and Stop, `/` list and pressed Stop), the ring's `usage.*` words and the old Extensions tab's `extensions.*` words. The `cli.*` words had no user on either side, so the settings area lost its `cli.` prefix.
- `c5.test.ts` scans CH-3's dock and composer beside CT-1's Context tabs (53 at least); the accounts' C5 test takes CH-3's `RefusalNotice`. `rules.test.ts`: neither the composer's `PromptBox` (CH-3) nor the library's components (CT-4) are left among the focus exceptions. Mocks: `context` with CH-3's lifecycle comment. `composer.mjs` is CH-3's. Docs: chat-structured.md §17 keeps CT-1's `view_reads` line and CH-3's figure; extensions.md's UI is CT-1's. `ui-debt.json`: what both sides left (5).

Checks after f96311e: `cargo check --workspace --tests` clean, bindings unchanged; `cargo test` adapter-claude, desktop and runtime-tests: 38 binaries, 1,318 passed; `pnpm -C apps/desktop test` 3,076 and the viewers' 93 passed; `check.ps1 -Fast` 8 PASS (after prettier over the three files of the merge). Scenes over Vite (port 1640): `ref:stools`, `stools-add-server`, `stools-menu`, `composer-split-context` and `composer-360-context` (both checked: the figure reads 12%), `ctx-usage-high`, `ref:ctxu`.

Landing gate on 9202e12 (main f96311e merged, nothing left to merge or commit, no migration or ADR number taken twice): the full `check.ps1`, 12 PASS (fmt, clippy, cargo-test 556 s, deny, lint, svelte-check, js-test, script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate with claude 2.1.331).

## Deviations

1. Rows are ordered by name, then scope (spec 2.7); the picture orders them otherwise.
2. The guarded names are the code's: `settings_files::edit(`, `.adapter.ext_change(`, `.park_hook(`, `skills_admin::{create,import,remove}(` in place of the spec's `.settings.apply(`, `.adapter.tools_set(`, `.adapter.skills_admin(`.
3. The file tab, its Diff and Blame hosts, the Git views and `scripts/ui/file.mjs` are FE-3's as `task/fe-3` holds them (it has main with FE-1); `hasDiff` is FE-3's `lib/git/diff/changed.ts`.
4. The ellipsis of a row is Lucide's (2.5 px dots); the reference draws 1.5 px. A DS icon, left as it is.
5. The plugin options dialog is `Dialog md` 500 px, not the spec's 480: the design system's sizes are 440, 500, 520 and 640.
6. Add, MCP server: the primary reads "Search" while the field holds search words (the spec names only "Review"), so a search can start from a click.

## Not verified

- No live run of the dev app with fake-claude; the switches, parking and trust were checked by runtime and desktop tests.
- The spikes S3 to S5 (hot reload of overrides, command folders, `plugin --scope local`) need the real CLI.
