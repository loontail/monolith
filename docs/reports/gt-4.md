# GT-4 Git diff, Blame, history, conflicts, line staging

Branch `task/gt-4` from `main` 838fa2d, with task/gt-2 (89f7e68) and task/fe-1 (b68ca91) merged, which had not landed, task/sh-2 (d065176) for its resolution of main's AS-1 against the shell they build on, and main 523bbb6 with gt-1b landed. Spec: [git.md](../design/redesign/git.md) 2.4, 2.7, 2.10, 2.11 (lines, file menus), 2.13, 5.1, 6.8, 6.9; [files-editor.md](../design/redesign/files-editor.md) 2.1 (marks), 2.9, 2.10.

## What is built

| Part | Where |
|---|---|
| A diff as rows: the whole file around the changes while under 2 MiB (else git's three lines), runs folded into a row that opens, Split pairs, widths for the tints | `lib/git/diff/rows.ts`, `selection.ts` |
| Reading: again on every state read of the checkout (an outside edit too, N7), unchanged while `rev` is, picks and the current run carried by line; line actions with their `rev`, stale read again | `lib/git/diff/doc.svelte.ts`, `RepoState.{stageLines,unstageLines,discardLines,version}` |
| `DiffView`: windowed (at most 120 rows), tints to the longest line (N19), picks on the numbers (click, drag, Shift), the current run's bar, line strip or the bar over picked lines, Show unstaged, keys of 2.13, the menu of lines, every state; `ImageDiff`, `SubmoduleDiff`, `LineStrip` | `components/git/` |
| Blame with its card (hover 300 ms, focus, click; Open commit), a file's history (renames, 200 a page), both at a commit for a commit's file | `BlameView`, `BlameCard`, `FileHistory`, `lib/git/blame.ts` |
| Conflicts: CodeMirror with a card per block (merge, diff3, zdiff3, nested), Take, Take both, Edit, Base, F7, Alt+1..3, Take all, Mark resolved (text and version), files without markers; the next conflict opens | `ConflictView`, `ConflictCard`, `lib/git/conflict/` |
| The Git tab's centre (Unified or Split, remembered; Blame; History) and its routing: a Changes row opens the file's tab in Diff with its side and stays selected; File history in the menus | `CentreFile`, `lib/git/open.ts`, `WorkingPane`, `FileMenu`, `CommitFiles`, `OpStrip` |
| The file tab's Diff and Blame are these views; the chip reads Merge for a file in conflict | `components/file/{FileDiff,FileBlame,FileHeader,GitState}`, `lib/git/located.svelte.ts` |
| `git.locate`, `diffSource`, `marks`/`letter`/`folderMark`/`ghosts`, `attach(project, 'tree')` (files level, one read a repository), `conflictAt`, `projectOf` | `lib/git/projects.svelte.ts`, `marks.ts` |
| Mocks of single files (line states, Blame, history, conflict texts, pictures, locate), a five-file merge; scenes | `dev/mocks/gitFiles.ts`, `scripts/ui/gitFile.mjs` |

Gone, `git grep` empty: FE-1's interim `workspace/gitFile.svelte.ts`, `workspace/diffLines.ts` and its test, `dev/mocks/fileGit.ts` and the flag `file-git`, the words `file.age.*`, `file.diff.clean|truncated`, `file.blame.notTracked|long`, `file.git.binary|notDownloaded|submodule`.

## How it was checked

| What | Result |
|---|---|
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 176 files, 2257 tests, and the viewers' 92: all pass |
| `cargo test -p monolith-desktop bindings` after the merges | passes (no Rust changed here) |
| New tests | rows, folds, picks, carry (`diff.test`), `DiffDoc` (`doc.test`), markers, tree marks, locate and diff sources (`files.test`), Blame, DOM tests of DiffView, BlameView, ConflictView (`views.dom.test`) |
| `ref:gitd`, `ref:chd`, both themes, and all `ref:`/`ref-light:` screens of Changes and the Git tab | sizes as the reference (line strip 39, rows 21) and the pictures by eye |
| 16 scenes `git-diff-*`, `git-blame`, `git-history`, `git-conflict-resolve` (five conflicts by clicks and keys, committed), `git-conflict-file`; all 136 of GT-2's and the `file-*` scenes | pass |
| `git-diff-perf`: 20 000 lines | scroll p95 3.2 ms, at most 72 rows, tints 2396 of 2396 px |

## Deviations

- FE-3's hosts are done here: the file tab mounts these views (one body per view, G14). Edits in a conflict of a file tab are kept for the run, not as FE's drafts (FE-3).
- The current run's bar shows while nothing is picked, so "these lines" is never in doubt; an open fold reads "Hide unchanged lines".
- `git.diffSource` keeps `{ kind, from }`: a renamed file's diff needs both paths.
- `stale` and `filtered` refusals have sentences of their own in the strip.
- DS `DiffRow` draws one side's numbers (`gutter: 'old' | 'new'`, `data-diff-number`) for Split.
- Merge fixes: Settings › Editor for language servers (AS-1 has no section of their own), a worktree's create sends the hooks it showed (gt-1b) with gt-2's repository and branch, Git's file rows measured where DS FileRow has its padding.
- The deletions above went into 7a2b96a by a staged index; the series is not rewritten.

## Not verified

- A live run of the app with real git (fake-claude, ports 1580/9308); the line operations on CRLF, UTF-16 and no-newline files are gt-1b's Rust tests, here only through the mocks. (CRLF and no-newline done since, see the integration below; UTF-16 stays with gt-1b's tests.)
- Screen readers, forced colours. (Shift+F10 on diff lines: done in the review round.)

## Integration on main 9af3c5ef (GT-2, FE-1 and the rest landed)

GT-4 had merged GT-2 (89f7e68) and FE-1 (b68ca91) before their reviews; both landed with many more commits. The merge (a4ec607) had 24 conflicts. Files GT-4 never wrote itself (TurnFooter, FilePopover, dialogs, worktrees store, roots, the workspace store, `ui-debt.json`, `docs/STATUS.md`) are main's. In the Git and file-tab files both sides stay:

- `git/open.ts`: GT-2's `openRepo(aimed)` and `openFile(target, preview, mode)`; a file's diff, Blame or history in the Git tab is aimed, so the tab does not reset to the uncommitted changes. A Changes row in the panel opens its file's tab in Diff as a preview with its side (GT-2's "beside the chat", GT-4's sides); a deleted file, a folder or a submodule goes to the Git tab as GT-2 had it (`changedFile`).
- `git/projects.svelte.ts`: FE-1's `checkoutOf` and `conflicted` on marks' `pathKey`, the one path key of the area; GT-4's `conflictAt` goes. The Merge chip is the Changes row's conflict side or `conflicted` (`FileTab`, FE-1's `labels`). GT-2's `folderLost` sits beside the trees' looks.
- `git/repo.svelte.ts`: the level a read asks for (GT-4) and the operation counter that has a stale read done again (GT-2).
- The file tab: GT-4's `FileDiff` and `FileBlame`. `GitState` keeps FE-1's Create repository and "Git cannot read its repository." for a bare one. Blame reads the saved text in the encoding the user chose (FE-1's `chosenEncoding`), and reads again when it changes.
- FE-1's interim `workspace/gitFile.svelte.ts` and its `fileGit` mock stay deleted. `hasDiff` (Changed files, an edit card's Diff) moved to `git/diff/changed.ts`; the core answers an untracked file's work diff as all added, so the second read is gone.
- Scenes: main's `git.mjs`; `file.mjs` with GT-4's selectors and without the flag `file-git`. GT-4's c49d3a1 had run Prettier without the app's config over `scripts/ui/*.mjs` (double quotes): main's files are taken as they are, `gitFile.mjs` is in single quotes now.

Finished after the merge:

- **Blame's keys** (7c7f065): FE-1's interim Blame went through its lines with the keys and GT-4's view replaces it. The lines are one stop of Tab; Up, Down, Page Up, Page Down, Home and End move the line of the keys, drawn on its own so scrolling keeps its focus; Enter or a double click opens Edit at it. At the first line of a run the commit's card comes as on hover; Space opens it with the focus inside; Esc gives the focus back. The "who" cells stay for the pointer and are no stops of Tab.
- **Diff from the chat against the last commit** (4e5031a): a file's tab kept the side a Changes row had asked for, so Changed files or an edit card's Diff could show the staged side. `againstHead` resets it first.
- Tests: the file tab's DOM tests mount GT-4's views (Diff keys and Enter, Blame keys, Space and Enter, Create repository); `git/diff/changed.test.ts`; Blame of 5 000 lines (windowed, End reaches line 5 000).
- `file-diff-norepo` waits for the new repository's diff, not the interim's "No changes".

Found by the live run on real git and fixed:

- **A resolved conflict lost its CRs** (7fbd62a): CodeMirror's `doc.toString()` joins lines with LF whatever the line separator; Mark resolved wrote a CRLF file with LF lines, and the merge commit had it. The text is `sliceDoc()` now; untouched CRLF conflicts are no longer kept as edited, and a resolved view keeps nothing. DOM test with a CRLF conflict.
- **The conflict view's numbers stood 12 px above their lines below a card and touched the text** (3cfb76f): a card's margin collapsed out of its block widget, so CodeMirror measured it short; the space is padding now. The view has the editor's gap gutter. Measured in the app: numbers and lines at the same top, 10 px apart.

### Checks of the integration

| What | Result |
|---|---|
| `check.ps1 -Fast` after the second merge (main 67c3dfa, SH-3) | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 202 files, 2542 tests, and the viewers' 92: all pass (one run before b5d4dae failed the Blame ages test by a millisecond race, fixed there) |
| `svelte-check`, `eslint`, `prettier` of the touched files | 0 errors, 0 warnings |
| `node --test scripts/*.test.mjs` | 79 pass |
| `bindings.ts` | equals main's: no Rust in this package |
| 391 scenes over a dev build (`git-*`, `file-*`, `ref:*`, `ref-light:*`, `tabs-*`, `plus-*`, `chat-*`) | all get there; `git-diff-perf` p95 2.5 ms, at most 72 rows, tints 2396 of 2396 px; `ref:chd`, `ref:gitd` looked at beside the pictures |
| Live: dev app with fake-claude (ports 1530/9303, data root `Monolith-dev\gt-4`), a scratch repository with an LF file, a CRLF file and one without a last newline, `core.autocrlf false` | `live-project`, `live-git-lines` (render.rs), `live-git-file-lines` (crlf.rs, tail.rs), `live-git-conflict-view`: all pass; `git diff --cached` shows exactly the picked lines, CRs kept, `\ No newline` where git puts it; the merge commit keeps crlf.rs in CRLF; processes stopped |

`live-signin-done` and `live-start` do not reach their controls since AS-2 (the palette has no "link an ai account"); the new live scenes need no chat. Left for the scenes' owner.

## Review round (on main 5314e26, SH-4 landed)

Main merged first (no conflicts). Every finding of the reviewers was verified against the code and the mocks, and fixed:

| Finding | Fix |
|---|---|
| A view of an untracked file kept that source after the file was staged or committed: it showed it all added with Discard and Stage these lines, and Stage ran `add -N` (no-op), failed and rolled back with `rm --cached` (the file left the index) | The core refuses a file shown as untracked that is in the index as `stale` before it writes (0fe7f12, Rust test with `add`, a later write and a commit). The view shows `liveSource` (7eb7b55): such a file is the work tree against the index |
| The file tab's head side of a file git does not track (a chat's new file, the Diff chip, a new repository) was refused as `stale` forever | The core picks a work-tree-against-HEAD source of an untracked file as untracked (Rust test); the view sends it as untracked too, also in an untracked folder |
| A modify/delete conflict opened the editor (git leaves the other side's text without markers) | The page of 2.10 is chosen by the sides: a side that is not there is Keep / Delete. The mock holds the text now; DOM test with text |
| The conflict view did not follow the checkout (row's Start over, Take, outside edits) | Reads again on the checkout's reads; the same file keeps the editor, another text replaces it, a file in no conflict goes on to the next |
| Menu of lines on an unchanged line acted on the current run; Copy copied the run | Only Copy, of that line |
| Split side from the numbers only | Each half names its side (`data-diff-half`) |
| Line actions' failures invisible in the file tab | A notice over the lines with the failure's sentence; closing it closes the checkout's failure |
| Blame kept old text when a write kept the counts | Reads again on every read of the checkout while the saved file differs from HEAD |
| A failed Show more was dropped; back from a commit reloaded page 1 | The error under the rows with Try again; the list stays mounted (hidden), its scroll restored |
| A failed picture read said "too large" | ErrorState with the reason and Try again; "too large" only over 16 MiB |
| Conflict cards as wide as the longest line (Take off screen) | Sticky, as wide as what is seen after the numbers; a side's long lines scroll in the card. Measured: Take ends at 577 of 600 (900 x 560), 937 of 960 (1280) |
| Split halves as wide as their lines (new side off screen at 1440) | Halves share the column (288 + 288 of 576 at 1440); the list scrolls sideways as far as the wider half, both move together (measured: 60 px scroll moves both texts by 60) |
| The header's name shrank to 0 at 900 x 560 | Under 480 px the column shows the diff unified without the chips and without the folder: the name keeps 65 px of 328 |
| The line strip spilled over the side bar | Wraps inside its column (`justify-end-safe`, `flex-wrap`), 8 px apart |
| Shift+F10 / menu key opened no menu in a diff | The list's own event means the cursor's line; measured in Edge: menu with Stage these lines, Copy, Discard |
| Unified stayed on in Blame / History and did nothing | No layout reads as chosen there; either chip goes back to the diff |
| Layout chips for pictures, binaries, submodules; Blame for a submodule; mock Blame of a tracked picture | Chips only for text, Blame / History not for a submodule or a protected file; the mocks blame a committed picture and their workspace calls it binary |
| Dead `git/diff.ts`, unused words | Deleted; `git.conflict.label` names the conflict editor |
| DiffRow numbers `muted` on tints | `faint` on every row (DS) |

Deviations: `addedByUs` / `addedByThem` (one side only) are Keep / Delete with "{file} was deleted on one side", not "Both sides added"; `bothDeleted` has its own sentence, "{file} was deleted on both sides" (the spec names none). A diff column under 480 px is unified without the layout chips (two halves of 160 px are not readable). Blame and History are also left out for a protected file. `git/diff.ts` went out in 0fe7f12 by a staged index; the series is not rewritten.

| Check | Result |
|---|---|
| `check.ps1 -Fast` before and after merging main a3a4426 (GT-3 landed; one conflict of imports in `git/open.ts`, both sides kept) | 8 passed, 0 failed, 0 skipped, both times |
| `cargo test -p monolith-git --lib patch::` after the merge | 10 pass (2 new) |
| `cargo test -p monolith-desktop bindings` after the merge | passes: no IPC type changed here |
| `vitest` of the whole app before the merge; of `lib/git`, `components/git`, `components/file` after it | 204 files, 2578 tests; 20 files, 137 tests: all pass |
| Scenes over the dev mocks (Vite 1530): `git-conflict*`, `git-diff-*`, `git-blame`, `git-history`, `git-conflict-resolve`, `git-conflict-file`, `ref:chd`, `ref:gitd`, `ref-light:gitd`, again after the merge | all pass; `git-diff-perf` p95 4.1 ms, at most 72 rows |

A last fix of the round, 8305dd8: a mapped source is the same object while the checkout is read again, so a picture's sides do not read again and flash on every read.

Left for others: FE-2's Files panel reads the tree marks (`git.marks`, `letter`, `folderMark`, `ghosts`, `attach(project, 'tree')`), which nothing shows yet; FE-3 keeps a file tab's edits of a conflict as drafts (here they last the run); the owner of `scripts/ui/live.mjs` brings `live-signin-done` and `live-start` to AS-2's link flow.

## Integration gate (2026-11-27)

main a3a4426 was already merged (951f82f); nothing was uncommitted, no migration or ADR is added here, `bindings.ts` is current (its test passed in cargo-test), and `git grep -i` for the old product name is empty.

| What | Result |
|---|---|
| `check.ps1` (full) | 12 PASS (fmt, clippy, cargo-test, deny, lint, svelte-check, js-test, script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate with claude 2.1.331), 1677 s |

## Landing on main 9202139 (2026-11-27)

main moved from a3a4426 to 9202139 (GP-3, FE-2, CH-1 landed); merged in 61d11df. No migration or ADR is added here; `bindings.ts` regenerated with no change; `git grep -i` for the old product name is empty.

| Conflict or break | Resolution |
|---|---|
| CH-1 deleted `TurnFooter.svelte` and `cards/PatchView.svelte`, which GT-4 had moved to `git/diff/changed` | Deletions kept; CH-1's `chat/DiffBlock.svelte` and `rows/ChangedFilesMenu.svelte` now take `hasDiff` from `git/diff/changed` and call `againstHead` before opening a Diff (FE-1's `workspace/gitFile.svelte.ts` stays deleted) |
| GP-3 replaced `git/AuthorRing.svelte` by `git-profiles/AuthorMark.svelte` | Blame's card and a file's History draw authors with `AuthorMark` |
| `file/GitState.svelte`: FE-2 moved `RefusedFolder` to `components/files/` | GT-4's `GitFileState` kept, `RefusedFolder` from `files/` |
| `dev/mocks/areas.ts`, `dev/mocks/git.ts` | GP-3's `gitProfiles` mock area and repository identities beside GT-4's picture rule and scenes; the `fileGit` mock stays deleted |

A test pins the Diff source: Changed files opens a file left on the staged side by a Changes row against HEAD (f3af7d0).

| Check | Result |
|---|---|
| `check.ps1` (full; the move touched the same components) | 12 PASS (fmt, clippy, cargo-test, deny, lint, svelte-check, js-test 224 files / 2775 tests, script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate with claude 2.1.331), 2063 s |
| Scenes over the dev mocks (Vite 1530): every `git-conflict*`, `git-diff-*`, `git-blame`, `git-history`, `ref:chd`, `ref:gitd` | all pass; `git-diff-perf` p95 2.1 ms, at most 72 rows. `git-conflict-resolve` failed once on Vite's cold "Outdated Optimize Dep" reload and passed on the warm server |
