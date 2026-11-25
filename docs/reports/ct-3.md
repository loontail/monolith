# CT-3 Settings writer and Permissions

Branch `task/ct-3`: main (with GT-1a and SH-1) and `task/as-1` merged in; PT-1 is on main. Spec: [context-tools.md](../design/redesign/context-tools.md) 2.9, 2.10, 6.8, 6.9 and the CT-3 package of section 8; plan R1, R2, R20, R23. ADR [0032](../adr/0032-settings-files-edited-on-a-click.md); contract [permissions.md](../design/permissions.md) §1.

## What is built

| Part | Where |
|---|---|
| One file outside the roots, held for a replacement (chain held, links and second names refused, compared right before the swap) | `monolith-workspace/held.rs` |
| Strict JSON with spans; one splice per change; cuts that put back byte for byte; new entries in the file's style | adapter `json_edit.rs` |
| The writer: `SettingsFile` (three files), `SettingsOp` (rules, skill, server, project server, hooks), etag, check on the parsed value, one lock per file, the account's CLI lock, own setup | adapter `settings_edit.rs` |
| The rules of the account's, the projects' and the organization's files | adapter `rules.rs`, `policy::managed_rules` |
| What a trust fingerprint is made of, by path, as digests | adapter `trust.rs` (`TrustReport::parts`) |
| Trust follows an own edit only; Git's `info/exclude` for a new `settings.local.json`; `tools-changed` | desktop `settings_files.rs`, `trust.rs`, `monolith-git/exclude.rs` |
| `permission_rules_list`, `_remove`, `_restore`, `tools_show_file`; the removals of this run | desktop `permission_rules.rs` |
| Settings, Permissions: groups, X, Undo in place, "Not used", the organization's rows, unreadable files with Open or Show in folder, no accounts | `components/settings/permissions/`, `stores/rules.svelte.ts`, `lib/permissions/{model,describe}.ts`, `lib/tools/file.ts` |
| For CT-4 too: the account select, the own-setup question | `AccountPick`, `OwnSetup`, `stores/{settingsAccount,ownSetup}.svelte.ts`, i18n `tools.*` |
| `SettingRow` `tip`, `tone`, `struck`; `Select` `mark`; room for a focus ring beside a page's title | `components/ui`, `SettingsPage` |
| fake-claude follows the rules of the settings files at every Bash call | `FAKE_CLAUDE_SETTINGS_RULES`, `chat/rules.rs` |

**Removed** (grep empty): `list_permission_rules` (subtype, request, rate, fake, runtime tests), `session_permission_rules`, `PermissionRules` and its parts, `stream/` and `structured/permissions.rs`, the view, section, reads, store and host of W3-07, `permissions.openFor` and "View rules…" on cards, the `perm-*` mocks and scenes, `card-view-rules`, `live-perm-view-rules`. No migration code (R20).

**Fixed on the way:** the folders of every write were not held: a handle that asks for attributes alone takes no part in share modes (`win_write::open_hold` now asks for `FILE_TRAVERSE`). The policy note said Monolith never edits settings.

## How it was checked

- `check.ps1 -Fast`: 8 PASS, after the last merge. `cargo test`: core, workspace, git, adapter-claude (357), fake-claude passed; desktop 441 and runtime-tests 177 passed after the merge. `pnpm -C apps/desktop test`: 2,027 passed, 92 of the viewers.
- Property tests over 6,000 generated files in many layouts × 8 operations: the value is what the operation says, the undo is byte for byte where it can be, a wrong edit fails the check. A 400-line CRLF file changes by one line. Links, junctions, hard links, read-only, busy, changed, broken, deep, duplicate and 1 MiB files.
- Desktop: removing a rule never touches trust; a hook out and back keeps the record; a change beside the edit (another file, a value in the same file, a rewrite) does not; no record is made; the Undo order in six orders; Git's exclude line.
- `runtime-tests/settings_rules.rs`: a running fake chat asks again after its allow rule is removed from the account's or the local file, and not after the undo; the chat gets no request.
- Mocks: `ref:sperm` in both themes (sizes pass, compared with the picture), `sperm-*` (removed, undo by keys, managed, problems, none, reading, refused, forms, changed, read-only, account, own setup, no account), both themes, looked at; `settings-narrow-permissions`, `settings-keys`; 29 captures, none failed, no text under 12 px.
- Live, dev app with fake-claude (1620, 9312, own data root, deleted after): a signed-out account and no chat; a project rule removed and undone byte for byte; a file changed under the page refused, then removed and undone; trust untouched.

### On main with its dependencies landed

`main` e4866d66 merged (AS-1 as it landed, DS-3, BR-2, GP-1, BP-1). Conflicts: `settings.rs` and `SettingsPage.svelte` take AS-1's last (one macro list of the keys; the page reaches 3 px into the window's head for a focus ring, which replaces this branch's 4 px); the adapter keeps both `settings_locks` and GP-1's `tool_env`; ADR 0003 has GP-1's T48-T53, then T54. Bindings regenerated. AS-2 has not landed, so `AccountPick` stays (deviation 5).

Adapted to AS-1's review: Permissions shows the loading state until the accounts are known, "AI accounts could not be read" with "Try again" where their read failed (`AccountsStore.failed`, `RowState`), and "No AI accounts" only for a list that was read; before, the page stayed empty in both cases. "Try again" of the accounts and of the rules stays, busy, while it reads (the store keeps the reason of a failed read until the next answer), and the first control of what was read takes the focus, unless the user went on elsewhere.

| What | Result |
|---|---|
| `check.ps1 -Fast`, on the merge and after the change | 8 passed, 0 failed, 0 skipped, both times |
| `cargo test -p monolith-core -p monolith-workspace -p monolith-git -p monolith-adapter-claude -p fake-claude -p monolith-desktop -p runtime-tests` | 1,548 passed, 0 failed |
| `pnpm -C apps/desktop test` after the change | 2,152 passed, 92 of the viewers |
| `permissions.dom.test.ts`, `rules.test.ts` after the change | 14 and 14 passed; new: the accounts' states, the focus the user moved, a reason forgotten for another account; the rules' "Try again" test checks the busy button and the focus |
| `ref:sperm`, `ref-light:sperm`, `sperm-no-account`, `-reading`, `-refused`, `-removed`, `-undo`, `-problem`, `-managed` over Vite (`--launch`, 1530) | 9 of 9, only Vite's own console lines, looked at beside the pictures |

## Deviations

1. Undo is a name the core keeps (`rule-<n>`), not a `RuleRef` from the page: the page cannot put in a rule that was not there. `RuleRestored.before` tells the page to read again when something else changed the file.
2. Rules are read verbatim up to 4,000 characters; the reading of a rule (`describe.ts`) covers only forms whose meaning the words keep; the rest is shown as written.
3. Trust follows an own edit by comparing the reports' parts (digests by path) and the edited file's parts, not the items alone: an `env` value is not an item.
4. A rule's tooltip is the rule and its file (two lines); the reference has none.
5. The account select is `AccountPick` over `Select` with a new `mark`; AS-2's `AccountSelect` can take its place.

## Not verified

- The real CLI: that it picks up a rule removed from a settings file while it runs (documented; fake only).
- "Open" of a project's file in the editor in the live app (mocks and store tests only); "Show in folder" on screen.
- A managed registry policy with rules on a real machine; a share or `subst` drive as a project folder.
