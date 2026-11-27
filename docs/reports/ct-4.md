# CT-4 Settings, Tools and Add

Branch `task/ct-4`: main a3a44263 (GT-3 landed) and `task/ct-1` 04456ed1, `task/fe-3` 03ff4708 merged in (both not on main yet). Spec: [context-tools.md](../design/redesign/context-tools.md) 2.7, 2.8, 6.10 and the CT-4 package of section 8; plan R1, R2, R12, R20. Contracts: [extensions.md](../design/extensions.md) "Library", [permissions.md](../design/permissions.md).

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

## Deviations

1. Rows are ordered by name, then scope (spec 2.7); the picture orders them otherwise.
2. The guarded names are the code's: `settings_files::edit(`, `.adapter.ext_change(`, `.park_hook(`, `skills_admin::{create,import,remove}(` in place of the spec's `.settings.apply(`, `.adapter.tools_set(`, `.adapter.skills_admin(`.
3. The file tab, its Diff and Blame hosts, the Git views and `scripts/ui/file.mjs` are FE-3's as `task/fe-3` holds them (it has main with FE-1); `hasDiff` is FE-3's `lib/git/diff/changed.ts`.
4. The ellipsis of a row is Lucide's (2.5 px dots); the reference draws 1.5 px. A DS icon, left as it is.

## Not verified

- No live run of the dev app with fake-claude; the switches, parking and trust were checked by runtime and desktop tests.
- The spikes S3 to S5 (hot reload of overrides, command folders, `plugin --scope local`) need the real CLI.
