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

## Review round

Twelve findings of the independent review (two of them the same), each checked against the code, the scenes and the reference; all fixed.

| Finding | What was done |
|---|---|
| Ask and Deny said "No rules" while reading, after a failed read, and beside unreadable files (3 findings) | A group says "No rules" only when the last read read every file; else an empty group is left out. The first read is the one spinner row in Allow. Dom tests for every state, both groups. |
| A failed read after the first was never shown | Why the last read failed stands in a card above the groups with "Try again", whatever was read before; what was read stays below. "Try again" keeps its place and the focus when it fails again. |
| `remove` and `undo` did not check `isTrusted` | X, Undo, Open and Show in folder take the click's event and send nothing for a click that is not the user's own (`clicked`). Store and dom tests with untrusted events. |
| Undo read the etag before the file's lock | `settings_edit::Known::Now` is read under the lock; the changes of one list go one after another in the core (`RuleUndos::turn`), so an Undo counts its place after the change before it. Without this second part, two Undos of one list would land in the wrong order once the first part was fixed. Tests: two Undos of one file at once; three Undos of one list at once come back byte for byte. On the page, the clicks on one file go one after another, each with the etag and place the one before left (quick X on two rules of one file were refused as a changed file). |
| Stale "never edits its settings files", "View rules…" | Doc of `profile_adopt_default` (and bindings) and InteractionCard's header. |
| `rules::list` blocked on an unreachable share | Each project's folder is looked at and read on a thread of its own; one that has not answered within 3 s is a problem `unavailable` ("settings.json of X cannot be opened here"), and the others are listed at once. Test with a folder that answers late. |
| A rule's line break added lines to its tooltip; the problem row's tooltip had raw bidi characters | Tooltips keep line breaks only where they ask (`lines`); before, the branch had turned them on for every tooltip of the app. `visibleLine` shows line breaks as tokens; rule words, project names, file names and both tooltips use it. |
| A problem row's reason was cut | A `SettingRow` with `tone="error"` wraps; the tooltip is the file. |
| The account select drew "C" for every account | The letter of the label without the vendor's word, as drawn (P, W, C): first a `shortName`/`letter` of this branch, then, once SH-2 landed `accounts/names.ts` with `accountLetter`, that one, as in the side bar. |
| No "Settings: Permissions" in Search | Added, with a test. |

Deviation 6: file problems stand in a card of their own above the groups, not "a row in its group" (2.9 by 2.7): a settings file holds rules of all three lists, so no group is its own.


Also on the way: the source scan `user_actions_come_only_from_click_handlers` keeps every `settings_files::edit(` in a command handler (the turn's bookkeeping is `RuleUndos::{removal_turn, undo_turn, removed, restored}`); two adapter tests of clicks at once used the account's file, whose CLI lock the tests give 50 ms, and could fail as `Busy` on a loaded machine: they use a project's file. A mutation check (the Undo's turn left out) makes `undos_close_together_each_find_their_place` fail with the rules out of order.

`main` 523bbb63 (GT-1b) merged without conflicts; bindings unchanged by it. That merge commit has no Co-Authored-By line (made by `git merge --no-edit`; not amended, as history is not rewritten). Then `main` 32815627 (SH-2 and what came with it): `accounts/names.ts` is SH-2's (`accountLetter`), this branch's `shortName`/`letter` went; `ui-debt.json` is main's without the two deleted Permissions view files (188); the palette takes main's icons, with `Shield`.

| Check | Result |
|---|---|
| `check.ps1 -Fast` after the merge of 32815627 | 8 passed, 0 failed, 0 skipped |
| `cargo test --no-fail-fast -p monolith-core -p monolith-adapter-claude -p monolith-desktop` after that merge | all passed (adapter 361, desktop 537); bindings regenerated, unchanged. Before it, `browser::tests::answers_that_cannot_be_read_are_not_lost` (BR's, a 60 ms hold) failed once under load with a sharing violation and passed when run again |
| `cargo test -p runtime-tests --test settings_rules` after that merge | 1 passed |
| vitest: ui, settings, stores, permissions, tools, accounts, cards, shell, after that merge | 929 passed; `sections.test.ts` "load the page of general" timed out once at 30 s while cargo built beside it, and passed when run again |
| `node --test scripts/ui-debt.test.mjs` | passed |
| `ref:sperm`, `ref-light:sperm`, `sperm-reading`, `-refused`, `-problem` (both themes), `-changed`, `-managed`, `-removed`, `-undo`, `-changed-again`, `-account`, `-own-setup-answers`, `-no-account` over Vite (1530) | 16 of 16, looked at: the select reads P, W, C; reading is one row in Allow; a refused read is one card; problems stand above Allow |

### Integration on main with AS-4 and GP-2

`main` 05d46fc3 (AS-4) merged. Conflicts: `trust.rs` keeps this branch's `inspect_project`, `OwnEdit` and `rebase_after_own_edit` beside AS-4's `TrustState`, `summary` and `forget`; `stores/index.ts` imports both `RulesStore` and `ProjectSettingsStore`; `ui-debt.json` is the union of both removals (181 files); `settings.md` names the hosts that are left (`AccountsHost`, `ToolsHost`, `BrowserHost`). Bindings regenerated, the same as the merge's. Then `main` 5f56bdff (GP-2): `bindings.ts` regenerated; GP-2 took T54-T57 of ADR 0003, so the settings files' threat of this branch is T58 (no other file named it). No store migration on this branch; ADR 0032 stays.

| Check | Result |
|---|---|
| `check.ps1` (full) on c4cfeb66 | 12 passed, 0 failed, 0 skipped in 1,228 s; cargo 2,154 tests, vitest 2,274 and 92 of the viewers, scripts 79 |
| Earlier full runs (before GP-2) under the machine's load | the 11 other steps passed; `cargo test` stopped three times on a different timing test each time, none of this branch: `monolith-bridge` `limits::a_slot_is_released_when_its_body_times_out` (503 "busy" for 408), `monolith-browser` `windows::live::{stopping_an_identity_ends_what_is_being_opened, the_browser_ends_with_a_crashed_app, a_clear_has_the_folder_alone, links_leave_a_local_page_only_by_the_user, identities_are_apart_and_wiped_at_exit}` (files still held, `0x800700AA` busy, a target that navigated), `monolith-workspace` `search::cancel_stops_a_search_within_100_ms` (278 ms); each passed alone three times, and the step passed on the next try |
