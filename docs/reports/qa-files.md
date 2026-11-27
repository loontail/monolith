# QA-files: files, editor, viewers, language servers (report)

Date: 2026-11-27. Branch `task/qa-files` from `main` a9426121 (no dependencies); `main` merged in twice, with qa-changes (c4dc80a0) and with qa-perf (1d2d5139), without conflicts. Acceptance: [quality.md](../design/redesign/quality.md) section 1 and the row qa-files; design: [files-editor.md](../design/redesign/files-editor.md).

## What was checked

- **Reference.** `ref:files`, `ref:file` (and `ref:chd` with the area's scenes) in Black and Fog at 1440 x 900, side by side with the pictures and cropped where in doubt. Rows, field, header, chips, code lines and numbers measure as drawn (`sizes.mjs`); colours match.
- **Scenes.** All 139 scenes of the area (`file-*`, `files-*`, `find*`, `lsp-*`, `viewer-*`, `quit-files`, the `ref:` ones) with `--a11y --contrast --focus`, and a sample at 900 x 560 and 1920 x 1080: no axe finding, no hidden focus, no text under 12 px; one contrast fault (below), fixed.
- **Live** (Tauri dev app, fake-claude, `MONOLITH_HOME` qa-files, ports 1550 and 9305; fake-lsp installed as the managed rust-analyzer in that data folder only): trust strip and dialog, the server starting, diagnostics, F12 and Alt+Left, Shift+F12 into References, Problems, Shift+Alt+F, Ctrl+. with the preview and Apply, F2's name panel; autosave, autosave off asking on close, a conflict with Compare and Keep mine, the popover's line breaks, a guarded `.mcp.json` saved only by Ctrl+S; find and replace all with Undo on disk; tree rename of an open folder; Diff and Blame of a changed file; every viewer kind on real sample files made in the scratch folder (PNG, SVG, TIFF, CSV, JSON, YAML, log, JSON lines, bytes, PDF, SQLite, XLSX, DOCX, ZIP, EPUB, notebook, TTF, STL, OBJ, WAV, windows-1251 text); a 55 MB log; a project of 100,000 files (quick open 233 ms with typing, find in files first result 64 ms, 20,000-line cap with its note); quit with an unsaved new file and a conflicted file, then restart: both texts back, the conflict strip back. No ERROR line in the app's log.
- **Code.** A read of the tree, panel, find session, file tab, modes, Compare, LSP features and the watch and page lifecycle; greps for raw colours, small text, raw controls and TODOs in the area (none).
- **Review round.** The keys over the dev mocks in Edge (Vite 1510): Ctrl+Shift+1 row after row, Dismiss and Replace here from a row's menu and its button, Replace all confirmed, Del on the last result, Recent with no history, Del in the tree and on the previewed file, the back row of Problems, a guarded `.mcp.json` in the tree and in find. The focus stays in the panel on every path.

## What was fixed

1. A renamed or moved open folder stayed a spinner: its listing under the new path was never read (`treeState`; focus and anchor follow too).
2. Compare's changed words fell to 2.8:1 (Black) and about 3:1 (Fog): they take the text colour over the strong tint.
3. The trust dialog now says that language servers that are on start too and can run the folder's code (2.15, ADR 0020); the `lsp-untrusted-trust` scene waited for a role the dialog never had.
4. lsp-client's own failure lines (F12, Ctrl+F12, Shift+Alt+F, signature help) use the app's words (`EditorState.phrases`; leftover of FE-4).
5. A picture a repository holds gets its Diff chip (2.5), also in a repository the project does not list (an added folder, a picked file: `git.locate`).
6. A text over 20 MB picked from Search or the + menu (no size known) showed Preview and Edit and sent a large Markdown file to its viewer whole; it now opens in Edit alone with strip 11.
7. A reloaded page (the page process ended) left every folder watch of the old page running for the run: the page's start ends them, and only them (the quick-open indexes keep their own and stay current).
8. The edit preview said "1 changes in 1 file" and "1 more lines change".
9. Dead code: the panel's folder choice for Git, New chat, Inbox and pages, which never show the panel (shell.md 2.6), with its tests.
10. Four literal NUL bytes in `tests/preview.rs` are escapes now (leftover of GT-3).
11. `ref:file` opens the folders the picture shows open, and draws session.rs as the picture does: the editor scrolls past the end of its text (2.8), and the mock file ends at line 97.
12. The focus is never lost in the panel: a replaced, dismissed or dropped result, a note that runs the search again, Replace all, a deleted or moved tree row (also by another program), the back row of Problems and References. Deleting the file of the tab on screen puts the tab shown before it on screen, not the Git tab beside it.
13. Replace all is off when every result left is locked; Recent opens only with searches in it.
14. Guarded and managed files have no Rename, Delete or drag in the tree (2.13; `isViewOnly` as the core's); the dev mocks refuse them as the core does. The tree menu names only the keys 2.1 draws.
15. A folder that is read shows one spinner; the file rows of Problems and References have Git's letter (2.3).
16. A tab shown in Diff or Blame before its text was read had no root: no Create repository (git.md 2.3), no worktree folder in the header, its changes on disk unheard (`file-diff-norepo` failed under load).

## Deviations kept

- `files-editor.md` 2.18 lists them (DS sizes and icons, the folder's spinner 12, the folder dot at every depth, the extra find notes and limits, pictures the window does not draw have no Diff, no Codex file, no conversion of stored tabs, `notNeeded`, the trust line). 2.1 says where the panel shows.
- The revealed file of the active tab has the `selected` ground, which the `file` picture does not show (2.1's rule). The first tab's spinner and the Agents button's ring in `ref:file` come from the mocks' running chat (shell area, as FE-3 noted). `ref:file` shows a sliver of line 85 above 86 (the text's top padding of 10 px, 2.8).
- F2 asks for the name in CodeMirror's panel under the text (styled with the tokens); 2.8 does not draw it.

## Leftovers

Fixed: 0 (NUL bytes), 8 (long names checked live in tree, results and header), 14 (lsp-client's words), 19 second item (a restored draft's conflict reads the disk side in the edits' encoding while the file's own is a guess; Keep mine and Use the disk version keep it). Already done on `main`: 7 (worktree scope), 9 (the FileTab freeze), 14 (references in `ResultList`), 34 and 35 (PDF and 3D seen live over real files). Kept: 19 third item, the tab of a file whose draft was rehomed keeps its state with Close tab, so the user sees what happened to the file; 19 first item is under Not verified. 20 to 24 are build notes (fake-lsp must be rebuilt after it changes).

## Checks

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-workspace` | all pass (with `the_index_keeps_its_watch_when_the_page_goes`) |
| `cargo test -p monolith-desktop --lib` | 685 passed, 2 ignored; `git::tests::list::a_repository_that_leads_to_another_computer...` failed once under load (654 s run) and passes alone |
| `pnpm -C apps/desktop exec vitest run` | 3109 of 3109 (a first run under load timed out in `settings/projects/cards` and one other file; the rerun passed whole) |
| New tests | `treeState` (open folder renamed), `modes` (picture Diff, large text), `file.dom` (picture chips, also outside the project's repositories), `pure` (lsp-client words), `trust.dom`, `preview.dom`, `drafts.dom` (a guessed encoding in a draft's conflict), `session` (locked results), `tree` (`isViewOnly`), `files.dom` (focus after replace, dismiss, a dropped result, tree Delete and outside deletes, the panel kept, guarded rows, Recent, References' letters and back row), `file.dom` (Create repository in Diff and Blame before the text is read); Rust `every_watch_ends_with_the_page_that_asked_for_it`, `the_index_keeps_its_watch_when_the_page_goes` |
| Full gate after merging `main` (qa-changes) | 11 passed, 1 failed: js-test timed out once in `settings/projects/cards.dom.test.ts` ("puts the old profile back when the pick cannot be written", 5491 ms under load, 663 ms alone); the file passed alone three times and the js-test step passed whole on its rerun |
| After merging `main` (qa-perf) | the gate was stopped before it ended; the merge train (`task/qa-train`) runs it |
| Scenes after the fixes | the area's `file-*`, `files-*`, `find*`, `lsp-*`, `quit-files`, `ref:file`, `ref:files`, `ref:chd`, `ref:tabs` with `--a11y --focus`: all get there with no axe or focus finding (`quit-files` once timed out in a batch under load, passes alone) |

## Not verified

- The native Save dialog (leftover 19, first item); a real language server (only fake-lsp); Windows high contrast and 200 % scaling; a screen reader.
- Git watches still send to a gone page after a reload (seen live); that is the Git area's (followup).
