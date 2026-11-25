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
2. The setting `editor.autosave` and its wiring are AS-4's (`followAutosave`, not landed); here `Autosave.enabled` is that switch, the mocks' `autosave-off` sets it. `SaveOptions.byUser` is apart from `explicit`, which AS-4 renames `format`.
3. Drafts name their chat and an unsaved new file's number (spec: `untitled: bool`), so a tab the stored strip lost comes back; `DraftInfo` carries that and the size.
4. A removed project's drafts go as its tabs close and at the core's next list; `project_remove` is not touched (AS-4 moves it).
5. A Save clicked in a strip or "Save your changes?" counts as the user's own save of a guarded file, as Ctrl+S does; autosave and a quit never.
6. Edits from last time do not save themselves until Save or Discard (block `restored`).
7. "Save and quit" never opens a save dialog: an unsaved new file stays listed there (only when its draft failed).
8. The deletions of the untitled pane landed in 5a1a699 through a staged index; history is not rewritten.

## Not verified

- The native save dialog itself (not drivable over CDP): save as is tested through the mocks and Rust's `save_as`.
- Autosave off in the live app (its setting comes with AS-4); a crash in the middle of a draft write (atomic by rename); other platforms (typed `unsupported`).
