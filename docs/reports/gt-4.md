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

- A live run of the app with real git (fake-claude, ports 1580/9308); the line operations on CRLF, UTF-16 and no-newline files are gt-1b's Rust tests, here only through the mocks.
- Screen readers, forced colours, Shift+F10 on diff lines.
