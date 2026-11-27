# FE-3: saving, drafts, unsaved new files, Diff and Blame hosts (report)

Date: 2026-11-26. Branch `task/fe-3` from `main` 523bbb6 with `task/gt-4` merged (it holds `task/fe-1` b68ca91 and that `main`), then `main` 3281562 (SH-2) and `task/fe-1` 6d34513 again; AI-4 is on `main`. Spec: [files-editor.md](../design/redesign/files-editor.md) FE-3 (2.7 strips 5 and 7, 2.9, 2.10, 2.13, 5.3, 6.2). Decision: [ADR 0035](../adr/0035-drafts-and-guarded-files.md); ADR 0012 "Writes", ADR 0018 and workspace.md amended.

## What is built

- **Guarded files** (`.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`): `FileAccess::Guarded`, editable; `save_text(..., guarded_ok)` / `fs_write_text(..., guardedOk)` writes one only for the user's own save and only over the version read; no create, move, copy, delete, replace or language-server edit reaches one. Managed settings stay view-only. Strip 7: "Agents read this file when they start. Saved only with Ctrl+S."
- **Save as** (`ws_save_as`, `external::platform::save_file`): the system's save dialog in the project's folder (the chat's worktree when it runs in one) with the suggested name; a place outside the project's writable folder roots is `outside` (notice "Choose a place in the project.", the text stays); then the normal write path. The tab becomes the file's tab with its text, history and language server.
- **Drafts, core** (`workspace/drafts.rs`): `draft_put|list|read|delete` in `<MONOLITH_HOME>\drafts` (added to the protected folders), one JSON per draft, temp file and rename; 20 MiB, 200 drafts, 256 MiB, 30 days; corrupt files moved aside; drafts of removed projects go at the next list; nothing logged. New codes `outside`, `full`.
- **Drafts, editor** (`workspace/drafts.svelte.ts`): edits without a safe place (unsaved new file, autosave off, conflict, read-only, guarded, failed save, an agent writing, edits from last time) are kept 500 ms after the last change and at a quit, dropped when saved, discarded or closed. At the next start each draft's tab is back (opened in the background when the stored strip lost it): an unsaved new file silently, a file's edits with strip 5 (Discard, Save), as a conflict when the file changed, as a deleted file to save again.
- **Quit and close**: `flushForQuit` saves what saves itself, drafts the rest, returns what neither holds; `files.unsafe` counts only those (no quit question, no window brought forward). Closing a tab that would not save itself asks; an unsaved new file with text asks; "Save" there saves (as) and closes the file's tab.
- **Unsaved new file** in the editor: a file tab without folder, chips or path rows; never autosaved; Ctrl+S is the save dialog. Removed: `UntitledPane`, `UntitledDialog`, `untitled.svelte.ts` and its test, the `monolith.untitled` storage, `shell.untitled.*` (`git grep` empty).
- **Autosave**: blocks `off`, `guarded`, `untitled`, `restored`; its switch is state, so strips and drafts follow it.
- **Diff and Blame hosts**: GT-4's `DiffView`, `ConflictView`, `BlameView` are mounted by `FileDiff`, `FileBlame`; checked here, unchanged.

## How it was checked

| What | Result |
|---|---|
| `check.ps1 -Fast` after the last merge | fmt, lint, svelte-check, npm-licenses, gitleaks, scan-sensitive, plugin-validate PASS; clippy failed once (`too_many_arguments`), fixed in 33a3cd3, `-Only clippy` PASS |
| `cargo test -p monolith-core -p monolith-workspace`; `-p monolith-desktop --lib` | all pass (core 42, workspace lib 62, `write` 15 and the other test files); 531 passed, 1 ignored |
| new Rust tests | guarded writes and names, save as (outside, other scope, read-only root, guarded and protected names, a link, a folder, the deepest root), drafts (round trip, ids, limits, age, removed projects, corrupt files, invalid fields), hostile: no read, listing, stat, protocol URL, capability, resolve or write reaches the drafts folder |
| `drafts.dom.test.ts` (14) | a kill and restart bring back an unsaved new file, a file in conflict and a file with autosave off; deleted meanwhile; same text dropped; Discard; a lost draft rewritten; quits; a failed draft listed; closing asks; guarded only by the user's save; save as, outside, cancel, Save from the question |
| `pnpm -C apps/desktop test` | 176 files, 2265 tests, and the viewers' 92: all pass |
| scenes over Vite, dark and light | `file-untitled`, `-saved`, `-outside`, `file-unsaved-close`, `file-restored`, `-conflict`, `-untitled`, `file-guarded`, `quit-files`, `quit-both`, `tabs-names`, `ref:chd`, `ref-light:chd` (as the picture but GP-3's commit picker), `ref:file`; all `file-*` scenes pass |
| live, dev app with fake-claude (`MONOLITH_HOME` fe-3, ports 1510, 9301) | an unsaved new file with text and a file in conflict, the process killed hard, restarted: both tabs back, the text as typed, the name kept, strip 1 on the file; the folder holds two drafts with the protected ACL (user and SYSTEM, inheritance off) |

## Deviations

1. `.codex/config.toml` is not guarded (R12: nothing of Codex).
2. The setting `editor.autosave` and its wiring are AS-4's (`followAutosave`); `Autosave.enabled` is that switch. `SaveOptions.byUser` is apart from `explicit`, which AS-4 renamed `format`. (Built before AS-4 landed; wired since the early review below.)
3. Drafts name their chat and an unsaved new file's number (spec: `untitled: bool`), so a tab the stored strip lost comes back; `DraftInfo` carries that and the size.
4. A removed project's drafts go as its tabs close, with `project_remove` (since the early review below, AS-4 having moved it), and at the core's next list for what that missed.
5. A Save clicked in a strip or "Save your changes?" counts as the user's own save of a guarded file, as Ctrl+S does; autosave and a quit never.
6. Edits from last time do not save themselves until Save or Discard (block `restored`).
7. "Save and quit" never opens a save dialog: an unsaved new file stays listed there (only when its draft failed).
8. The deletions of the untitled pane landed in 5a1a699 through a staged index; history is not rewritten.

## Not verified

- The native save dialog itself (not drivable over CDP): save as is tested through the mocks and Rust's `save_as`.
- Autosave off in the live app (its setting comes with AS-4); a crash in the middle of a draft write (atomic by rename); other platforms (typed `unsupported`).

## Early review, step 1: main and GT-4 merged (2026-11-27)

`task/gt-4` ea1f4e2 merged (b191a35; it holds `main` 67c3dfa, so AS-4, BR-3, AS-2, GT-2, FE-1 and SH-3), then `main` 5314e26 with SH-4 (f8a44dc), then GT-4's new tip d66313c, which only merges that `main` (feac357, the tree unchanged). Both moved during the step: `main` a3a4426 with GT-3 (283a837; the mocks' value flags and `git/open.ts`'s imports of both sides), and GT-4's review fixes up to d1f1ae1 (48685a2), whose conflict view follows the checkout and kept what was typed in a map of its own until its editor went: FE-3's keeper takes the map's place there (each change goes to it; another text on disk, a resolve in the view or elsewhere drops it; the first read of a file asks it), and both sides' tests stay. Last, GT-4's 951f82f (278dd25: a diff's source while the checkout is read, its report, that `main`), merged cleanly; `lib/git`, `components/git` and `components/file` tests (20 files, 139 tests), svelte-check and lint pass on it. The first merge had been stopped half-way by an earlier agent with every conflict staged; its 14 resolutions were checked against both sides before it was committed:

- `FilePopover`, `FileStrip`, `FileTab`: main's (FE-1, GT-4's Merge chip and labels, the core's answer for the default app, `tried`) with FE-3's unsaved new file (no path rows, Reopen, server row or actions), strip 5 with Discard, and saves the user clicked (`byUser`); `StripState.name` is gone, strip 7 reads `access === 'guarded'`.
- `store.svelte.ts`, `editor/buffer.ts`, `autosave.ts`: AS-4's `format` (was `explicit`), `autosaves(on)`, `triedEncoding` and `retrySave`, beside FE-3's drafts, guarded and unsaved new files; `Autosave.enabled` is FE-3's state, which AS-4's `followAutosave` drives.
- `lsp/clients.svelte.ts`: main's, with FE-3's rule that no server formats or edits a guarded file and its writes pass `guardedOk: false`.
- `AppShell`, `dialogs.ts`, `files.ts`: FE-3's; the untitled pane, its dialog and its storage stay deleted (`git grep` empty).
- `workspace/mod.rs`: both doc lines, and main's project folders (`project_settings::folders`) as added roots.
- `ui-debt.json`: main's list. ADR 0018: both amendments.

Finished now that AS-4 and GT-4 are in:

- **AS-4's switch** (75072d2): the mocks' `autosave-off` is the setting's value (it set the store's field, which `followAutosave` undoes); closing a tab reads `off` from the blocker alone.
- **A removed project's drafts** (52ba1ec): `project_remove` (AS-4's, in `project_settings.rs`) calls `Drafts::forget_project` once the records are gone; a failure is logged as a code, and the next list deletes what is left. Rust test `the_drafts_of_a_removed_project_go_with_it`.
- **What is typed into a conflict view is a draft** (e7dd407). GT-4 kept it for the run; git.md 2.10 has it kept as FE's draft. `DraftOf.merge` names it by the checkout's folder and the path in the repository, over the version the view read. `ConflictView` hands each change to the keeper of `lib/git/conflict/kept.ts`, which the app's drafts are (`drafts.conflicts`, wired in `files.ts`); the file tab passes its project, the Git tab's view uses the project that lists the checkout. It is written 500 ms after the last change and by a quit's `flushForQuit`; it is back when the view of that file opens again over the same version; it goes when the file changed, when the text is the file's again, or when the file is marked resolved. It opens no tab at a start: the Changes panel lists the conflict. Tests: Rust `a_conflict_views_text_is_of_a_file_in_a_checkout`; `drafts.dom.test.ts` (a kill and the next run, another version, back to the file's text, Mark resolved, a quit, a checkout no project lists); `views.dom.test.ts` (the view again shows what was typed, a changed file its own text, nothing after Mark resolved); scene `git-conflict-kept` (f78d904).

Found by the scenes and fixed:

- **A double click on a file in the Files panel froze the window** (3013119; on `main` too). `FileTab`'s effect that reads the project's repositories called `git.ensure` in its own tracking. `ensure` reads the project's list state, and a watch that starts while the list is unknown marks it as being read, so the effect ran again, let its watch go and started another, without end, once the tab was kept (its `tab` changed) and no other view held the project. The reading is untracked now. DOM test in `file.dom.test.ts`: one watch while Git's list is read again; without the fix it fails (a spy ends the loop at the twentieth attach) instead of hanging. Scene `quit-files` got stuck there and passes now.

### Checks of this step

| What | Result |
|---|---|
| `check.ps1 -Fast` | after the first merges: svelte-check failed in `drafts.dom.test.ts` (the merged `StripState` fields), fixed in 75072d2; after e7dd407, and after the last merge (48685a2): 8 passed, 0 failed |
| `cargo test -p monolith-desktop --lib` | 601 passed, 1 ignored (drafts: 10, with the two new ones); after the last merges `-- drafts project_settings`: 15 passed |
| `bindings.ts` | regenerated (`DraftOf.merge`, `project_remove`'s doc), and again after the last merges (unchanged); the bindings test passes |
| vitest | `src/lib/workspace`, `components/file`, `components/git`, `lib/git`, `quit`, `components/settings`, `components/shell`: 64 files, 646 tests pass; then `pnpm -C apps/desktop test` after 3013119: 204 files, 2578 tests, and the viewers' 92; after the last merge: 207 files, 2601 tests, and the viewers' 92, all pass |
| `node --test scripts/*.test.mjs` | 78 pass, 1 skipped |
| scenes over a dev build (`--launch=build`), dark | `git-conflict-kept`, `git-conflict-file`, `git-conflict-resolve`, `file-unsaved-close`, `file-restored`, `-conflict`, `-untitled`, `file-untitled`, `-saved`, `-outside`, `file-guarded`, `settings-editor-autosave-off`, `quit-files`, `quit-both`, `ref:chd`, `ref-light:chd`: all get there (`quit-files` after 3013119); after the last merge `git-conflict-kept`, `-file`, `-resolve`, `quit-files`, `file-restored`, `file-untitled-saved`, `ref:chd` again |

### Deviations of this step

1. A conflict view's text whose draft cannot be written (a full drafts folder, a core that does not answer; the view reads files up to 16 MiB, under a draft's 20 MiB) stays for the run and is tried again at the next change and at a quit, but the quit dialog does not list it: its rows are open files that Save and quit can save, and a conflict's only way out is Mark resolved in its view.
2. Typed over a version that changed meanwhile, it goes (as GT-4 had it): it was typed into another conflict.
3. A checkout that no project lists (only a file's tab found it, and that tab had no project) keeps it for the run only.
4. The subject of the merge commit b191a35 starts with a byte-order mark (a PowerShell pipe); history is not rewritten.

### Not verified in this step

- A live run with fake-claude and a real repository in conflict, killed with typed text: the restart path is covered by `drafts.dom.test.ts` over the in-memory core and by Rust's drafts tests.
- Whether the frozen window happened in the Tauri app as it did over the mocks: the loop needs a project whose list is unknown when the last view lets it go.

## Review round (2026-11-27)

Twelve findings of the independent reviewers (two pairs were the same problem), each checked against the code. Fixed with tests, then `main` 74d35b4 (GP-3, FE-2) and GT-4's 1b87767 merged.

| Finding | Verdict | Fix |
|---|---|---|
| A draft restored as a conflict kept the disk's new version as its base, so the next start lost the conflict and strip 5 offered Save over the other program's text | confirmed | addac76: `restoreDraft` leaves the buffer on the draft's version and encoding with the disk's text pending, as a live conflict has it; test: three starts, Save still `conflict`, Keep mine writes |
| A draft of a file that reads as gone, binary, too large, refused or failed was never shown nor deleted, and its tab came back at every start (two findings) | confirmed | addac76: such edits come back as an unsaved new file of the project, named as the file, in a background tab whose draft they are from then on (`Drafts.rehome`, `layout.openUntitled(…, { background })`); tests: too large and binary over three starts, a folder that is gone, read once. Not done: `drop()` deleting a found draft nobody claimed. With `rehome` no path leaves one but a failed `draft_read` or a tab closed while it is read, and deleting those would lose text the user never saw; they come back at the next start |
| A rename or move in Files left the draft under the old path (two findings) | confirmed | addac76: `FilesStore.retarget` calls `drafts.moved`, which writes the draft again at once under the same id; test: rename, kill, the edits come back on `b.rs` with strip 5 |
| A draft's encoding was ignored when it came back over its file | confirmed | addac76: the file is read again in the draft's encoding when it is still the version the edits were made on; in a conflict the buffer keeps that encoding for Keep mine; test with windows-1251 against a UTF-8 detection |
| New file in the + menu gave no caret | confirmed | d8a2768: `newFile` requests the editor's focus for the tab `openUntitled` now returns; plus test, scene `file-untitled-new` (types without a click) |
| Saving an unsaved new file turned a Markdown (CSV, SVG, log) tab into Preview and dropped the focus | confirmed | d8a2768: the tab becomes the file's in `mode: 'edit'` (`retargetTab` takes a mode it is given) and the remounted editor gets the caret when the text had it; DOM test over `FileTab`, scene |
| The header said Saving while the system's save dialog waited for the user | confirmed | d8a2768: a private `#choosing` guards against a second dialog; `doc.saving` is not set for the dialog (the core writes in the same call, briefly); test |
| Overwrite (strip 3) on a guarded file with the read-only attribute did nothing, and an overwrite would have made a guarded file writable (two findings) | confirmed | 03a5740: Overwrite is the user's own save (`byUser`, `format`); only `readOnlyAttribute` turns `writable`; DOM test clicks Overwrite and finds strip 7 again |
| A quit could take 2 s of saves plus 3 s of drafts while the core exits a quiet quit after 3 s | confirmed | b7943a9: saves get 1.5 s and the drafts the rest of 2.4 s (`QUIT_ANSWER_MS`, noted at `ANSWER_WITHIN`); what is not on disk by then is listed, so the page answers `asking`; test with a slow save and a slow draft |

Found on the way and fixed (addac76): a tab closed while its file was read still got a buffer (with its language server) and claimed its draft; `loadDoc` stops there now, and the draft stays for the next start (test).

Merge of `main` (8b1295e): `BufferHandle` has both sides' methods, FE-2's `diskVersion` may be null (an unsaved new file); `start.ts` reads drafts and Git profiles; GT-4's `GitState` with FE-2's `RefusedFolder` path; the dev mocks of both sides (GT-4 without `fileGit`, GP-3's profiles, FE-3's draft flags beside FE-2's find flags and its `mcp-file` switch); GT-4's `BlameCard` and `FileHistory` use GP-3's `AuthorMark`, which replaced `AuthorRing`. ADR 0035 says all of the above (ea3239d).

### Checks of this round

| What | Result |
|---|---|
| new tests against the code before the fixes | `drafts.dom.test.ts` 8 of 24 failed, `file.dom.test.ts` 2 of 10 (and the focus assertion alone without the request) |
| `check.ps1 -Fast` after both merges | 8 passed, 0 failed |
| `pnpm -C apps/desktop test` | 218 files, 2745 tests, and the viewers' 92: all pass (the LSP end-to-end test needed `cargo build -p fake-lsp`: the slot's binary was older than FE-2's references) |
| `cargo test -p monolith-desktop --lib -- quit drafts project_settings bindings`; `-p monolith-workspace --test write` | 26 and 15 passed; bindings unchanged after the merge |
| scenes over a dev build | `file-untitled-new` (new), `file-untitled`, `-saved`, `-outside`, `file-guarded`, `file-restored`, `-conflict`, `-untitled`, `file-unsaved-close`, `quit-files`, `git-conflict-kept`, `ref:chd`: all get there |

## On main with GT-4 and CH-1 landed (2026-11-27)

`main` cc2d8ad merged (f76d620) without conflicts: GT-4 as it landed (its tree was already here, plus a test of CH-1's Changed files that opens a file's Diff against HEAD), CH-1's transcript, the adapter's failed turns and the browser's stop. Nothing of FE-3's files changed on `main`: the merge brought the chat's focus selector, a dev-mock flag (`chat-failed`), a date format in `quit.test.ts` and CH-1's scene helpers. No Rust IPC type changed, so `bindings.ts` stays (its test passes). Nothing of FE-3 waited any more: AS-4's switch, a removed project's drafts and a conflict view's draft were finished in the early review, and CH-1's Changed files opens the file tab's Diff and Edit hosts as they are.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed |
| `cargo test -p monolith-desktop --lib` | 629 passed, 1 ignored (bindings included) |
| `cargo test -p monolith-workspace -p monolith-core` | all pass |
| `pnpm -C apps/desktop test` | 224 files, 2798 tests, and the viewers' 92: all pass |
| `node --test scripts/*.test.mjs` | 78 pass, 1 skipped |
| scenes over a dev build | `ref:chd` and `ref-light:chd` (as the pictures but the first tab's chat state), `ref:file`, `file-untitled`, `-saved`, `-new`, `-outside`, `file-unsaved-close`, `file-restored`, `-conflict`, `-untitled`, `file-guarded`, `quit-files`, `quit-both`, `git-conflict-kept`, `-file`, `-resolve`, `file-diff-none`, `file-blame`: all get there; the only console line is the mocks' `history.replaceState` warning |

## On main with FE-4, AS-3, GP-4, CH-4, BR-4, AI-2 and CH-2 landed (2026-11-27)

`main` moved six times during the integration gate; each was merged and the full gate run again.

- FE-4 (8375992): the strip's actions hold FE-3's Discard and the user's own Save (`byUser`) beside FE-4's Output, Restart, Trust this folder and Review; `editor.ts` has both sides' words; the strip table test has every row now (FE-3's 5 and FE-4's 12 to 14), with both sides' own tests. Both packages had fixed the file tab's Git watch that started itself again: the tab keeps FE-4's `diff` derived (the watch follows only whether the tab shows and has a Diff) and FE-3's untracked `ensure` and `attach`.
- AS-3 (ccabe66) and GP-4 (7722f1d): no conflicts.
- CH-4 (b516ca0): CH-4 removed `ws_pick_file` and its open dialog; `external.rs` keeps FE-3's save dialog (`save_file`, used by `ws_save_as`) with the imports it needs and drops `pick_file`. FE-3's removal of the `shell.untitled.*` words stays (nothing reads them), with CH-4's comment on the chat's header. The strip's note on a file root no longer names a picked file.
- BR-4 (066ab24), AI-2 (cbe49e2) and CH-2 (f66f4a5): no conflicts; CH-2's removal of the old cards' `DiffView` touches nothing of FE-3's (the file tab's Diff host is GT-4's).

`bindings.ts` was regenerated after each merge and did not change. No store migration or ADR number clashed (ADR 0035 is FE-3's alone).

| What | Result |
|---|---|
| `check.ps1`, full, on b516ca0, 10c3057 and cbe49e2 | 12 of 12 PASS each time (on b516ca0: Rust 2345 tests, desktop 235 files and 2911 tests, viewers 93) |
| flaky under load, each passing alone three times | `monolith-workspace --test watch` `batches_are_throttled_and_bursts_collapse_to_folders` (the burst came slower than the collapse threshold, 14 s against 2 s alone); `monolith-browser` `windows::live::the_browser_ends_with_a_crashed_app` (the sweep met a folder still held); three DOM tests that ran over vitest's 5 s (`face.dom.test.ts`, `pages.dom.test.ts`, `settings.dom.test.ts`). None is FE-3's code; none was changed |

Followup: FE-3's save dialog (`external::platform::save_file`: start folder, any name) and the chat export's `platform::pick_save_file` (one file type, default extension) are two wrappers of `IFileSaveDialog`; one function with an optional folder and type would do for both.
