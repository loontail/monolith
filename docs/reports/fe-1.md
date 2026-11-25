# FE-1: cleanup, file tab, editor (report)

Date: 2026-11-25. Branch `task/fe-1` from `main` 48e57236 with `task/ds-3` and `task/sh-2` merged; `main` (b79d66a9: GT-1a, SH-1, R28) and `task/ds-3` (0a5163a3) merged again before the end. Spec: [redesign/files-editor.md](../design/redesign/files-editor.md) FE-1 (3.1, 3.2, 5.1, 5.3, 5.4, 2.5 to 2.8, 2.12, 2.13 closing).

## What is built

- **Review queue gone, both sides:** `review.rs`, `review_write`, `review_trash` (IPC, ACL, bindings), `ReviewTab`, `ReviewHunk`, `review.ts`, `review.svelte.ts`, `editor/review.ts`, the chat's Changes tab, edited-by marks, "Review N", comment drafts, the `review.` words. What a turn changed is `chat/turnFiles.ts`; the turn footer opens one file in Diff or lists several.
- **One tab per file** (`kind: 'file'`, modes Preview, Edit, Diff, Blame; `preview`, `diff`, `review` kinds gone). `workspace/open.ts`: `openFile`, `openResolved`, `defaultMode`, `modesOf` (`modes.ts`), every caller moved; the mode picked by a chip is remembered per extension; an HTML file opens as a page, its source from a chat link, a line or Open as text. `reveal` (line, columns, text to find) is never stored.
- **Header** (`components/file/FileHeader`): name as the popover's button, folder cut on the left (a worktree's or added folder's name first), "Waiting for the agent", "Saving" after 400 ms, the problems mark, chips; under 520 px no folder, under 400 px one chip with a menu.
- **Popover** (`FilePopover`, 344): path; Position (types a line), Language (list with a filter, per tab), Indent (2, 4, 8, Tabs; convert as one undoable edit), Encoding (Reopen with, Save with: 15, with a filter), Line breaks (LF, CRLF as one undoable edit), Wrap lines, Show spaces, Language server (Restart, Stop, Output, Trust this folder, Start, Install); Type and Size for a preview; Copy path, Copy relative path, Show in Explorer, Open in the installed editors (`external_apps`, cached per run), Open in the default app (not for programs), Reload from disk.
- **Strips** (`strips.ts`, `FileStrip`): 1, 2, 3, 4, 6, 8, 9, 10, 11 and 15 with their actions; Compare (`CompareView`, On disk and Yours) from strip 1.
- **Edit** (`FileEdit`, `CodeEditor`): theme of 2.8 (`editor/theme.ts`): padding 10 0, numbers 24 right-aligned, gap 10, no active line, no guides, no change bars; fold arrows on gutter hover (`gutters.ts`); lint dots in the left edge, F8 and Shift+F8 with the message card; the flash of 700 ms (`flash.ts`). Own find bar (`editor/find.ts`, `FindBar`): Aa, ab, .*, "3 of 12", "None", "10,000+", Replace and Replace all as one undo, preserve case, Alt+L, F3, Esc returns the caret, shared words. Menu (`EditorMenu`): the server's commands when it serves them, Cut, Copy, Paste, Add to message, Find in files, Copy path with line. States Opening, could not be read, no longer there, not opened here; bytes go to Preview; over 20 MB the line viewer.
- **Diff and Blame** until FE-3 mounts GT-4's views (`FileDiff`, `FileBlame`, `gitFile.svelte.ts`): `git_locate`, `git_diff` work against HEAD (untracked as added), `git_blame` of the saved file with "Sam 3 d" runs, every folder state in words; double click opens the line in Edit.
- **Preview** (`FilePreview`): the viewers unchanged inside, read again when the file changes on disk.
- **Keys:** Alt+1..4, Ctrl+S, Alt+Left and Alt+Right (`jumps.ts`, 50 places; F12 marks), Ctrl+G and Ctrl+Shift+O (the + menu with `:` and `@`), only while a file shows; a page keeps them. Focus only on request (`editorFocus`).
- **Strip bugs of 9.1:** a replaced preview or the 61st tab now releases its buffer, watch and language-server document; a dirty preview is kept instead of replaced; a rename keeps a pending autosave and moves the server's document; a moved preview is kept.
- `@replit/codemirror-indentation-markers` removed; ADR 0018's Reverting and ide-layout §9 marked superseded; unused words removed (`editor.*` became `file.*`).

## How it was checked

| What | Result |
|---|---|
| `pnpm -C apps/desktop test` (vitest) | 2079 pass in 162 files |
| new tests | `modes`, `open` (one tab, focus, browser, release on replace and on the 61st, jumps), `strips` (every row and the order), `filePopover` (EOL, indent, encoding, language, place, rename), `fileFacts`, `find.dom` (count, cap, scope, replace, undo, read-only), `diffLines`, `jumps`, `turnFiles`, `eol` (convert, undo) |
| `cargo test -p monolith-desktop` | 416 pass (`external_apps`, and the browser's kept chords with the file tab's keys) |
| scenes, headless Edge over Vite | `ref:file`, `ref-light:file`, `ref:chd`, `ref-light:chd` pass `sizes.mjs`; `file-*` (17) get there and were looked at in Black and Fog |
| all 68 `ref:` scenes, `tabs-*`, `plus-*`, `preview-*`, `layout-reload`, `shell-perf` | get there; no size failure (`tabs-keys` now looks for the strip's tab, not a chip) |
| `node --test scripts/*.test.mjs` | 72 pass (`ui-debt.json` shorter by 9) |
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed, 0 skipped |

## Deviations

1. `migrate.ts` and the conversion of stored `preview:`/`diff:` tabs are void (plan R20): an unknown stored kind is dropped.
2. Diff and Blame are interim bodies on the landed Git contract, not GT-4's `DiffView`/`BlameView` (not on `main` yet); no image diff, no line actions, no blame card.
3. `.mcp.json` and the settings files are still view-only (FE-3 makes them writable); their strip says "Agents read this file when they start, so it is read-only here." Strip 7's Ctrl+S line comes with FE-3.
4. Viewers report no facts yet (FE-4): a preview's popover has Type and Size.
5. `lsp/active.svelte.ts` stays as the main chunk's bridge to the language servers (the popover's row); `LspCard` stays until FE-4's strips 12 to 14.
6. `untitled.svelte.ts` and `UntitledPane` stay for FE-3's unsaved file.
7. A file's header ends 18 px from its edge (`HeaderBar`, shell's file) as drawn; the chat's stays 12.

## Not verified

- The running app with fake-claude (only the dev mocks over Vite); real git answers for Diff and Blame are tested in Rust by GT-1a, not through this tab.
- Screen readers, 200 % scaling, the language-server rows against a real server.
