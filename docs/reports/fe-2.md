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
| Scenes over the mocks (Vite 1550, headless Edge) | `ref:files`, `ref-light:files` pass `sizes.mjs`, colours equal to the pictures; `files-*` (menu, name, delete, empty, failed, keys), `find*` (14), `files-problems`, `files-references` (named `problems` and `references` before the integration), `ref:file`, `ref:term`, `browser-file-entry` get there; `find-perf`: first batch 6 ms, scroll p95 11.5 ms |
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed, 0 skipped |

## Deviations

1. Recent rows are `PickList.Item` (36 px), not 28; the name box is `Input xs` (26), not 24; small icon buttons are `IconButton xs` (20), not 22; the clear button stands before the toggles (DS `SearchField`).
2. `crates` gets the folder dot the rule asks for; the picture has none.
3. Git marks are computed here from GT-2's checkouts (`gitMarks.ts`, see the integration below) until GT-4's `git/marks.ts` (`git.marks`, `folderMark`, `ghosts`) lands; that package can replace `gitMarks.ts` without touching the tree.
4. Added: a note for cloud-only files, "except n files that could not be written", a notice when Undo leaves changed files; `ChipToggle` primitive, `SearchField invalid`.
5. No `filesPanel.reveal(target)`: nothing calls it; the tree reveals the active file itself. The replace plan has no `bytes`.
6. The reference tree's `.mcp.json` comes only with the mock flag `mcp-file` (FE-1's `file-guarded` scene takes it).
7. Commit 4016fad2 also carries the deletion of the old views (staged before it).

## Not verified

- The Tauri app with fake-claude; real language servers' references and quick fixes from Problems; the context-menu key's position; screen readers, 200 % scaling.

## Integration on main 93e93169 (FE-1, GT-2, AS-4, BR-3 and the rest landed)

Every dependency is on `main` now. The merge had 18 conflicts; FE-1's final version and the packages that landed since win wherever this branch carried an older copy of them.

- **Live marks (waited for GT-2).** GT-2 replaced the Git store this package read (`git/compat`, `GitStore`, `git.list`). `gitMarks.ts` now works on GT-2's `GitProjects`: `checkoutsAt` picks the checkouts that meet the tree's folder (the deepest one around it and every one inside it; a worktree's folder takes its worktree; refused ones never), the panel watches the project (`git.attach`) and looks at those checkouts (`RepoState.look('panel')`, one detail read each, kept fresh by the watch), and `marksOf` builds the marks from their `files`. `treeMarks.ts` reads GT-2's `ChangeEntry` (`letter`, `untracked`, `folder`) in place of git's two letters: a file listed on both sides shows the letter that says more (`!`, `D`, `R`, `A`, `M`), one ghost per deleted file with git's spelling, and inside a nested checkout only that checkout speaks (the outer one lists it as an untracked folder, which no longer marks its files "A"). `lib/git` is not touched; GT-4's `git/marks.ts` can replace `gitMarks.ts`.
- **Mocks.** The reference repository of `fileGit.ts` is gone: GT-2's `dev/mocks/git.ts` lists atlas with the drawn changes under `ref`, and `ref:files` shows the same marks from it. `dev/mocks/lsp.ts` is AS-4's (`Languages`, the `lang-*` flags) with this package's `lsp-problems` server on top; `lsp-prompt` and `lsp-fail` are gone with AS-4.
- **Words and views.** The `intel.settings.*` words (removed by AS-4) and the old Problems panel's `problems.panel`, `problems.empty`, `problems.emptyHint` stay removed. `RefusedFolder` loses its repository variant and the `git.refused.*` words (GT-2 says a refused repository in its own views). GT-2's deletions of `GitPanel`, `RepoTab` and the shell's `GitTab` stand; `registry.ts` mounts GT-2's `GitTab` and `ChangesPanel` beside `FilesPanel`. Problems' "Languages" opens Settings at Editor and terminal, at the active file's language row when it has one (the `languageServers` section is gone).
- **Shell and browser.** `actions.ts` and `commands.ts` keep SH-2's `focusPanelButton` and `toggleSideBar` beside find in files; the browser store takes BR-3's `layout.projectId`.
- **Tests.** `refused.test.ts` is GT-2's with the Files panel's words in place of the deleted `FileTree` and `SearchPanel`; `rules.test.ts` keeps the two lists of this package and drops `RepoTab`. New `gitMarks.test.ts` (which checkouts, one read each, nothing before the read, release); `treeMarks.test.ts` on `ChangeEntry` (both sides, the letter that says more, nested checkouts inside untracked folders). The scenes `problems` and `references` are `files-problems` and `files-references` now (the shell has a `problems` scene).
- `write.rs` takes `main`'s `pub fn write_bytes` (the undo of a replace uses it as before). `ui-debt.json` is the intersection of both lists (139 files, every one still there). `bindings.ts` regenerated from the merged Rust code.

| What | Result |
|---|---|
| `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop --lib bindings` | pass; the file regenerated |
| `cargo test -p monolith-workspace -p monolith-core -p fake-lsp`, `-p monolith-desktop` | pass (desktop 575, 1 ignored) |
| `pnpm -C apps/desktop test` | 2454 pass in 197 files, viewers 92 (the LSP end-to-end tests need `cargo build -p fake-lsp` of this tree first: the slot held an older binary) |
| `node --test scripts/*.test.mjs` | 79 pass |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| Scenes over a dev build (`--launch=build`): `ref:files`, `ref-light:files`, `ref:file`, `ref-light:file`, `ref:changes`, `files-*` (8), `find*` (15), `file-findbar` | all get there; `ref:` sizes pass; looked at beside `files.png`: the same letters and dots from GT-2's mock; `find-perf` first batch 4 ms, scroll p95 7.9 ms |

## Review round on main 5314e26a

Independent reviewers found 22 problems. Each was checked against the code (and against the scenes for the visual ones). All 22 were real and are fixed; none was rejected. Commits 81e9cd3c, 0c936561, f36a9cc3, f00e91b6 and 7f7b92b7; `main` 5314e26a (SH-3, SH-4) merged in 899faebd.

- **Replace.** Replace all of a large search wrote nothing and said "Replaced, except n files...". `ws_replace` now takes as many files as a search shows lines (100,000), and the session sends bigger plans in parts with one undo for all. A replace that wrote nothing says "Nothing was replaced: the file(s) changed meanwhile." or "... could not be written.". A clean editor is replaced in place only while it holds the disk version the search read; otherwise its file is searched again, as the core does with its own conflict. Ctrl Alt Enter and the button ask only with Replace on, results left in the list and no search running. With a regular expression, the question shows each file's first new line as the core makes it of the whole line, not of the cut result text. Copy line copies the whole line as the file has it now.
- **Globs.** Find in folder and the results' Search only in / Leave out put each glob character of the folder into a class of its own (`app/[slug]` matches only itself). A filter field splits at commas outside classes and braces only. A filter the core cannot use opens the filter row, so its reason shows. The Filter chip shows and folds its row while a filter is set too (`aria-expanded`), and stays on while folded.
- **Search model.** Unsaved texts are counted in UTF-8 bytes against the core's 8 MiB (`find/overlays.ts`). "Open files only" results are up to date after their search. Names show 5 again for a new text after Show more. Only the newest Shift F12 fills References.
- **Panel.** The Git tab's checkout is the folder when it is a root of the project (2.1 (2)). A tab of the folder on screen keeps it, with no new listing and no new watch (`keepPlace`).
- **Rows.** A batch keeps the row with the focus or under the pointer in place, at the top too. Match lines no longer start with a space. Long names ellipsize in results, Problems and References, and no list scrolls sideways. Line numbers take the width of the list's largest number (`numberWidth`). A note's action runs once per click. The focused result row draws the ring as the tree's rows do. The rings of Problems and References rows are drawn inside their lists. The tree and the results list show the ring on themselves for the moment they hold the focus, so `rules.test.ts` no longer excuses them.
- **Words.** The clear button says "Clear Esc" (`SearchField clearKeys`), and the unused `find.clear` is gone. Recent shows its queries in mono (`PickList.Item mono`). `i18n/used.test.ts` now also checks every word of the Files panel's dictionary.

Deviations added: the two "Nothing was replaced" notices (the spec has only "Replaced." and "Replaced, except ..."). A bad filter opens its row. Replace all stays off while every result is dismissed.

| What | Result |
|---|---|
| `cargo test -p monolith-workspace -p monolith-core` | pass (new: a folder escaped into classes); `cancel_stops_a_search_within_100_ms` failed once under load and passed when run again |
| `cargo test -p monolith-desktop --lib` | 590 pass, 1 ignored (bindings up to date after the merge) |
| vitest: `components/files`, `workspace/find`, `filesPanel`, `lsp`, `i18n`, `rules`, `controls`, marks | 232 pass in 18 files (new: chunks with one undo, nothing written, clean editor version, Replace all guard, up to date with open files, names reset, filter error, Filter chip, Clear Esc, note click, line start, anchor at the top, the question's new lines, globs, UTF-8 overlays, References of the newest request, Git tab folder, `keepPlace`, number width) |
| `node --test scripts/ui-debt.test.mjs` | pass (`max` 133 after the merge) |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| Scenes over Vite 1580 with `--focus`: `ref:files`, `files-menu`, `files-keys`, `files-problems`, `files-references`, `find-keys`, `find-esc`, `find-replace`, `find-replaced`, `find-confirm`, `find-filter`, `find-context`, `find-recent`, `find-limit`, `find-perf` | all get there with no hidden or cut focus ring; five-digit line numbers keep their gap; `find-perf`: first batch 5 ms, scroll p95 9.2 ms |

## Integration gate on main 5314e26a

`main` was already merged (899faebd); `git merge main` is up to date. The store migrations (0001, 0003 to 0007) and ADR numbers have no doubles. The old product name does not appear in the tree.

| What | Result |
|---|---|
| `check.ps1` (full) | 11 passed, 1 failed: `js-test`, `settings/sections.test.ts > load the page of general` timed out at 30 s on the cold import while ten agents built |
| `vitest run src/lib/components/settings/sections.test.ts` alone, three times | 13 pass each time (4 to 5 s) |
| `check.ps1 -Only js-test` | pass (2573 tests in 204 files, viewers 92) |

The timeout is recorded as a flake under load (AS-1's test, not touched by this package); the test is not changed.

## Integration gate on main c41cdbf1 (GT-3 and GP-3 landed)

`main` 5314e26a..c41cdbf1 merged in 229b97f7 with no conflicts; both sides touched `ipc.rs`, `acl_commands.rs`, `shell/commands.ts`, `ui/types.ts`, the English `index.ts` and `shell.ts` and `scripts/ui/live.mjs`, so the full gate ran. `bindings.ts` regenerated from the merged Rust code and came out unchanged. The store migrations (0001, 0003 to 0007) and ADR numbers have no doubles; this package adds neither. No file this package deleted is named by the new code. The old product name does not appear in the tree.

| What | Result |
|---|---|
| `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings` | pass; the file unchanged |
| `check.ps1` (full) | 12 passed, 0 failed, 0 skipped (js-test 2659 tests in 211 files, viewers 92) |
