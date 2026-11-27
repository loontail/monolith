# QA-files: files, editor, viewers, language servers (report)

Date: 2026-11-27. Branch `task/qa-files` from `main` a9426121 (no dependencies; `main` did not move). Acceptance: [quality.md](../design/redesign/quality.md) section 1 and the row qa-files; design: [files-editor.md](../design/redesign/files-editor.md).

## What was checked

- **Reference.** `ref:files`, `ref:file` (and `ref:chd` with the area's scenes) in Black and Fog at 1440 x 900, side by side with the pictures and cropped where in doubt. Rows, field, header, chips, code lines and numbers measure as drawn (`sizes.mjs`); colours match.
- **Scenes.** All 139 scenes of the area (`file-*`, `files-*`, `find*`, `lsp-*`, `viewer-*`, `quit-files`, the `ref:` ones) with `--a11y --contrast --focus`, and a sample at 900 x 560 and 1920 x 1080: no axe finding, no hidden focus, no text under 12 px; one contrast fault (below), fixed.
- **Live** (Tauri dev app, fake-claude, `MONOLITH_HOME` qa-files, ports 1550 and 9305; fake-lsp installed as the managed rust-analyzer in that data folder only): trust strip and dialog, the server starting, diagnostics, F12 and Alt+Left, Shift+F12 into References, Problems, Shift+Alt+F, Ctrl+. with the preview and Apply, F2's name panel; autosave, autosave off asking on close, a conflict with Compare and Keep mine, the popover's line breaks, a guarded `.mcp.json` saved only by Ctrl+S; find and replace all with Undo on disk; tree rename of an open folder; Diff and Blame of a changed file; every viewer kind on real sample files made in the scratch folder (PNG, SVG, TIFF, CSV, JSON, YAML, log, JSON lines, bytes, PDF, SQLite, XLSX, DOCX, ZIP, EPUB, notebook, TTF, STL, OBJ, WAV, windows-1251 text); a 55 MB log; a project of 100,000 files (quick open 233 ms with typing, find in files first result 64 ms, 20,000-line cap with its note); quit with an unsaved new file and a conflicted file, then restart: both texts back, the conflict strip back. No ERROR line in the app's log.
- **Code.** A read of the tree, panel, find session, file tab, modes, Compare, LSP features and the watch and page lifecycle; greps for raw colours, small text, raw controls and TODOs in the area (none).

## What was fixed

1. A renamed or moved open folder stayed a spinner: its listing under the new path was never read (`treeState`; focus and anchor follow too).
2. Compare's changed words fell to 2.8:1 (Black) and about 3:1 (Fog): they take the text colour over the strong tint.
3. The trust dialog now says that language servers that are on start too and can run the folder's code (2.15, ADR 0020); the `lsp-untrusted-trust` scene waited for a role the dialog never had.
4. lsp-client's own failure lines (F12, Ctrl+F12, Shift+Alt+F, signature help) use the app's words (`EditorState.phrases`; leftover of FE-4).
5. A picture a repository holds gets its Diff chip (2.5); it had Preview only.
6. A text over 20 MB picked from Search or the + menu (no size known) showed Preview and Edit and sent a large Markdown file to its viewer whole; it now opens in Edit alone with strip 11.
7. A reloaded page (the page process ended) left every folder watch of the old page running for the run: the page's start ends them.
8. The edit preview said "1 changes in 1 file" and "1 more lines change".
9. Dead code: the panel's folder choice for Git, New chat, Inbox and pages, which never show the panel (shell.md 2.6), with its tests.
10. Four literal NUL bytes in `tests/preview.rs` are escapes now (leftover of GT-3).
11. `ref:file` opens the folders the picture shows open.

## Deviations kept

- `files-editor.md` 2.18 lists them (DS sizes and icons, the folder dot at every depth, the extra find notes and limits, pictures the window does not draw have no Diff, no Codex file, no conversion of stored tabs, `notNeeded`, the trust line). 2.1 now says where the panel shows.
- The revealed file of the active tab has the `selected` ground, which the `file` picture does not show (2.1's rule). The first tab's spinner and the Agents button's ring in `ref:file` come from the mocks' running chat (shell area, as FE-3 noted). `ref:file` shows a sliver of line 85 above 86: the picture draws a cut of the file.
- F2 asks for the name in CodeMirror's panel under the text (styled with the tokens); 2.8 does not draw it.

## Leftovers

Fixed: 0 (NUL bytes), 8 (long names checked live in tree, results and header), 14 (lsp-client's words). Already done on `main`: 7 (worktree scope), 9 (the FileTab freeze), 14 (references in `ResultList`), 34 and 35 (PDF and 3D seen live over real files). Kept: 19, the tab of a file whose draft was rehomed keeps its state with Close tab, so the user sees what happened to the file. 20 to 24 are build notes (fake-lsp must be rebuilt after it changes).

## Checks

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-workspace` | all pass; `watch` `batches_are_throttled...` failed once under load (a known flake, FE-3), passed three times alone |
| `cargo test -p monolith-desktop --lib` | 686 passed, 2 ignored |
| `pnpm -C apps/desktop test` | 3094 of 3096; the two others (`settings/sections` and `settings/projects/cards`, over their time while the machine was loaded) pass alone; viewer pages 93 |
| New tests | `treeState` (open folder renamed), `modes` (picture Diff, large text), `file.dom` (picture chips), `pure` (lsp-client words), `trust.dom` (the line), `preview.dom` (one change), Rust `every_watch_ends_with_the_page_that_asked_for_it` |
| Scenes after the fixes | `ref:files`, `ref:file` (both themes), `lsp-untrusted-trust` (both), `file-conflict` (both), `files-menu`, `find-replace`, `file-popover`: all get there, no contrast, focus or axe finding |

## Not verified

- The native Save dialog; a real language server (only fake-lsp); Windows high contrast and 200 % scaling; a screen reader.
- Git watches still send to a gone page after a reload (seen live); that is the Git area's (followup).
