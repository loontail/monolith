# FE-2: Files panel and find in files (report)

Date: 2026-11-25. Branch `task/fe-2` from `main` b79d66a9 with `task/fe-1` (b68ca916, with SH-2 and DS-3) merged; `main` 2aaf6e1b (DS-3, BP-1, GP-1) merged again before the end. Spec: [redesign/files-editor.md](../design/redesign/files-editor.md) FE-2 (2.1, 2.2, 2.3, 2.16, 5.2, 6.1).

## What is built

- **Core search** (`monolith-core/src/search.rs`, `monolith-workspace/src/search.rs`): up to five lines of context, editors' unsaved text as overlays (64, 8 MiB; guard check kept), `only` (512 files, same globs, `.gitignore`, generated and VCS folders, no links), `max_lines` up to 100,000, cloud placeholders counted apart, links never searched, `guarded` in place of `view_only`. Bad pattern, line break and bad globs are typed (`invalidPattern` with the engine's last line, never the pattern; `multiline`; `invalidInclude`, `invalidExclude`). Replace keeps the case when asked (one table of cases in Rust and TypeScript), returns an undo of the bytes it wrote (64 MiB an entry, 10 entries, 64 MiB in all; used up; only over the versions it left), and the same replace runs on a text (`replace_in_text`). IPC: `ws_search` (+overlays), `ws_replace` (+preserve case, `ReplaceResult`), new `ws_replace_undo`, `ws_replace_text`; ACL and bindings.
- **Files panel** (`components/files/`, `PANELS.files`): the field "Find in files" over the tree of the tab's folder (file tab's root, chat's worktree / working folder / project, Git and New chat's project, Inbox and pages keep the last); the title's tooltip is that folder.
- **Tree** (`FileTree`, `TreeMenu`, `NameBox`, `treeState`, `tree`, `treeMarks`): `TreeRow` rows of 28, Git's letters, folder dots, ghosts of deleted files (open their Diff), numeric order, no `.git`, link icon, faint ignored and hidden entries; every key of 2.1 with the focused row always drawn; menus for file, folder, several, ghost and empty area; name box with its three problems; Delete and drag to move after a question; tabs follow; the active file is revealed while the tree is not focused; open folders, selection and scroll per folder for the run, open folders (500) and scroll in storage; every state of 2.1.
- **Find in files** (`FindField`, `FindResults`, `FindRow`, `ReplaceDialog`, `RecentSearches`, `lib/workspace/find/*`): Aa, ab, .*, Replace with AB, Filter (two globs, Ignored files, Open files only), Context; Names first without regex or filters; one windowed list that keeps its first row in place as batches arrive (first batch at once, then every 100 ms); results, folds, dismissals and scroll per folder for the run; fresh results for changed files (64 per 300 ms, else "Files changed since this search."); Esc sequence, Alt C/W/R/P, Alt Up/Down history, Down for Recent, every key of the results (Ctrl+Shift+1, Ctrl+Alt+Enter); row menu; replace one row or file at once, Replace all after the question of 2.2 (first new line from the core with a regex); editors change as one undoable edit (and save when clean with autosave), files through the core; "Replaced." / "except n" with Undo for both; history of 20 per project; all states and end notes.
- **Problems and References** (`ResultList`): back row, titles, groups (active file first), problem rows with severity, two lines, line, tooltip; Open, Quick fix, Copy text, Add to message; "No problems." / "No language server runs..." [Languages]. Shift+F12 asks the server itself and lists the references (Looking, None, Try again), lines read as their file comes into view.
- **Keys and commands**: Ctrl+Shift+F and H (one-line selection as the text, escaped with Regex), Ctrl+Shift+E, Ctrl+Shift+M, F4 and Shift+F4 (wrap, a preview tab, not from a terminal; a page hands all four over); commands Replace in files and Problems.
- **Removed**: `SearchPanel`, the old `FileTree`, `ProblemsPanel`, `searchSession`, `search.ts`, the panel's tab adapter, the `search.` words, `layout.files*`, `problems.*` words of the old panel, CodeMirror's reference panel and its styles.

## How it was checked

| What | Result |
|---|---|
| `cargo test -p monolith-workspace` (unit, `search`, `logs`, `hostile`, `write`) | pass; new: context, line cap, reasons without the pattern, preserve table, undo budget, overlays, `only` with hostile paths, undo byte for byte (CRLF, BOM, UTF-16) and its conflict |
| `search_perf` release, 200,000 files, context 2 | first results 31 ms (regex 17 ms), cancel 1.1 ms, quick open 46 ms |
| `cargo test -p fake-lsp`, `-p monolith-core`, `-p monolith-desktop` after the last merge | pass (desktop 450: ACL, bindings, the page's default chords with the four new ones) |
| `pnpm -C apps/desktop test` | 2140 pass in 169 files (new: find model, session, rows, history, plan, preview, tree, marks, folder choice, DOM walks of 200 rows in tree and results, LSP references end to end) |
| svelte-check, eslint, prettier | clean |
| Scenes over the mocks (Vite 1550, headless Edge) | `ref:files`, `ref-light:files` pass `sizes.mjs`, colours equal to the pictures; `files-*` (menu, name, delete, empty, failed, keys), `find*` (14), `problems`, `references`, `ref:file`, `ref:term`, `browser-file-entry` get there; `find-perf`: first batch 6 ms, scroll p95 11.5 ms |
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed, 0 skipped |

## Deviations

1. Recent rows are `PickList.Item` (36 px), not 28; the name box is `Input xs` (26), not 24; small icon buttons are `IconButton xs` (20), not 22; the clear button stands before the toggles (DS `SearchField`).
2. `crates` gets the folder dot the rule asks for; the picture has none.
3. Git marks come from today's `GitStore` list (`gitMarks.ts`) until GT-2/GT-4's `git.marks`; the reference repository is mocked in `fileGit.ts`.
4. Added: a note for cloud-only files, "except n files that could not be written", a notice when Undo leaves changed files; `ChipToggle` primitive, `SearchField invalid`.
5. No `filesPanel.reveal(target)`: nothing calls it; the tree reveals the active file itself. The replace plan has no `bytes`.
6. The reference tree's `.mcp.json` comes only with the mock flag `mcp-file` (FE-1's `file-guarded` scene takes it).
7. Commit 4016fad2 also carries the deletion of the old views (staged before it).

## Not verified

- The Tauri app with fake-claude; real language servers' references and quick fixes from Problems; the context-menu key's position; screen readers, 200 % scaling.
