# FE-1: cleanup, file tab, editor (report)

Date: 2026-11-25, integrated 2026-11-26. Branch `task/fe-1` from `main` 48e57236 with `task/ds-3` and `task/sh-2` merged; `main` (b79d66a9: GT-1a, SH-1, R28) and `task/ds-3` (dd585968) merged again; `main` 32815627 (all dependencies landed) merged last. Spec: [redesign/files-editor.md](../design/redesign/files-editor.md) FE-1 (3.1, 3.2, 5.1, 5.3, 5.4, 2.5 to 2.8, 2.12, 2.13 closing).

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

### Integration on main 32815627 (DS-3, BP-1, GP-1, BR-2, AS-1, GT-1b and SH-2 landed)

All of FE-1's dependencies are on `main` now; it was merged into the branch with nine conflicts.

- **Shell** (`TabStrip`, `actions.ts`): SH-2's last imports (`cn`, `focusPanelButton`) beside the file tab's focus requests; `dialogs.ts` hosts AS-1's `SettingsWindow` and FE-1's `file/UnsavedDialog`.
- **Turn footer:** FE-1's "Changed files" (one in Diff, several as a menu) without the cost estimate AS-1 removed.
- **Picked files:** both sides had written `pickedRoot`; `main`'s `roots.ts` and `FilesStore.rootOf` stay. AS-1's `openPicked` (the licences of About) opens through `openFile`, kept, in Edit. `roots.test.ts` builds `FilesStore` without the removed `chatsOf`.
- **Git mocks:** `dev/mocks/git.ts` (one repository a project, `git-fails`) now builds its stand-in with `worldGitApi(world, over)`; `fileGit` (flag `file-git`) adds the diff and blame of `session.rs` on top of it and runs after it, so neither replaces the other.
- **Settings:** the popover's Install opens Settings at Editor and terminal (AS-1 has no `languageServers` section).
- `ui-debt.json`: the union of both lists, 181 files.
- Found on the way: a read-only root that is one file (a picked file, the licences) said "This folder is read-only here."; it now says "This file is read-only here." (strip 10, `file.strip.rootFile`). The dev mocks give the licences a text, so `settings-licenses` shows the read-only file instead of "no longer there".

No dependency left work waiting here: Diff and Blame wait for GT-4, the rest for FE-2 to FE-4 as below. `bindings.ts` was regenerated and equals the merge.

| What | Result |
|---|---|
| `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings` | pass, no change |
| `cargo test -p monolith-desktop` | 522 pass, 1 ignored |
| `pnpm -C apps/desktop test` | 2214 and 92 pass |
| `node --test scripts/*.test.mjs` | 79 pass |
| `ref:file`, `ref-light:file`, `ref:chd`, `ref-light:chd` over Vite | pass sizes.mjs; looked at beside the pictures (the Files and Changes panels are FE-2's and GT-2's) |
| `file-*` (17), `tabs-*`, `plus-*`, `preview-*`, `layout-reload`, `settings-licenses` | all get there, no console error |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |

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

## After the review

Eighteen findings, all confirmed against the code (and the pictures where visual) and fixed; none rejected.

- **Edits never lost or written by surprise.** Strip 2's and the Preview's Close tab go through the close guard (`layout.close`), so edits autosave cannot save ask "Save your changes?". The popover's Position field takes its Enter (it inserted a line break that autosave wrote). A failed Save with keeps the encoding it tried (`FileDoc.triedEncoding`): the strip names it, Try again and Overwrite repeat it (`Buffer.retrySave`), the file stays in its own. Reload from disk, a change on disk and Blame keep an encoding the user chose (`chosenEncoding`).
- **Only what can work is offered.** New read-only command `default_app_allowed(names)` (ACL, bindings) answers by `open_external`'s own rule (block list and `AssocIsDangerous`); the popover, strip 11 and a preview's problem page ask it (cached per extension); `isExecutable` is gone. Diff and Blame without a repository show git.md 2.3's "No repository in this folder" with Create repository (`git.createRepository`, click only, for a file of the project's own folder; the click-only test covers it); a bare repository reads "Git cannot read its repository." The popover's Install opens Settings at the language's row.
- **Focus and keys.** The find bar answers each request once per file (`FindValue.asked`): a bar that comes back with its tab keeps the focus where it was and the caret where it was, the words typed elsewhere become its query. Diff and Blame are one Tab stop with Up, Down, Page Up, Page Down, Home, End and Enter (Edit at the line); Blame draws the line of the keys on its own so scrolling keeps its focus.
- **Changed files** (chat.md 2.6): the drawn `Button quiet sm` "Changed files"; the file opens in Diff when git shows a change of it (`hasDiff`: `git_locate` and the work diff), else in Edit at the first line the turn changed (`firstLine`, or the line holding what it wrote, `firstAdded`); the menu rows have the letter, name, folder and `+n −m`, a gone file "deleted" and no action. An edit card's Diff does the same.
- **As drawn.** Rust's primitive types in the keyword colour (`rustPrimitives` in the Rust support); Compare in the editor's language and colours, its arrows at their chunks (`styles/editor.css`, over CodeMirror's later rule); the caret a 1.5 px box (a border snapped to 1 px); a narrow header's one chip is a chip (`Chips one`, 22 px, measured by `file-narrow`); Position has no mark of a choice; a conflicted file's Diff chip reads Merge (`git.conflicted`, `file.mode.merge`; the tab keeps its project's repositories read while it shows).
- **Large text.** Opening after 150 ms, "This file could not be read." with Try again, and the view's own failure with Try again.

Left as they are: the turn foot's Copy and an edit card's Diff and Open stay raw buttons (CH-1 rewrites the foot and replaces `PatchView` with `DiffBlock`; both files stay in `ui-debt.json`).

A note on the history: the first five commits of the review were staged by zero-context hunks, which put four single lines a few lines off (one of them left `FileStrip.svelte` uncompilable in 5a3a93c2); 0c612c55 puts them back. History was not rewritten.

`main` 5f56bdff (AS-4, GP-2) merged: a save formats with `format`, EditorPane stays deleted, main's `lsp.ts` strings and prompt import are gone, the trust dialog's `then` has `lsp` and `settings`, `files.ts` follows the autosave switch. Then `main` 283e8da9 (CT-3): its rules store opened a settings file with the removed `openTarget({ asText })`, now `openFile` in Edit; `ui-debt.json` holds 172 files.

| What (after the review and both merges) | Result |
|---|---|
| `pnpm -C apps/desktop exec vitest run` | 2357 pass in 184 files; new `components/file/file.dom.test.ts` (7), `editor/theme.dom.test.ts` (2), cases in `strips`, `filePopover`, `fileFacts`, `turnFiles`, git `store` and `clicks` |
| `cargo test -p monolith-desktop` | 559 pass, 1 ignored; new: `the_default_app_is_offered_by_the_rule_that_refuses_it` |
| `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings` | pass, no change after either merge |
| `node --test scripts/*.test.mjs` | 79 pass |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| scenes over Vite: `ref:file`, `ref-light:file`, `ref:chd`, `file-narrow`, `file-diff-norepo` (new, mock flag `git-none`), `file-popover`, `file-conflict` (with `--focus`), `file-not-saved`, `file-readonly`, `file-deleted`, `file-findbar`, `file-blame`, `file-leave-edit`, `file-menu`, `ref:changes` | all get there, no console error; looked at; the caret measures 1.5 px |

### Integration on main 6f3a5dce (GT-2 landed)

GT-2 replaced the Git store (`git/store`, `compat`, `model`, `graph`, `diff`) with `GitProjects` and `RepoState`. The merge (ac52e3fb) takes GT-2's side of every Git file, and the file tab moves onto it:

- `GitProjects.checkoutOf(project, path)`: the deepest listed checkout whose folder holds the file. Case and separators do not count, as on Windows. While a file's tab shows, it calls `look('panel')` on that checkout, so Diff, Blame and the Merge chip follow HEAD and the index. This replaces the removed `git.revision`.
- `GitProjects.conflicted(project, path)` reads the checkout's status (git.md 2.10). Create repository returns a boolean, and the strip takes the refusal from the project's `error`.
- The retry of a read the core cancelled (`readAgain`) moved from the removed `compat.ts` into `gitFile.svelte.ts`. It is the only user of that retry.
- The Changes panel opens a changed file's tab in Diff (`openFile(target, true, 'diff')`, git.md 2.4). GT-2 had left this for the file tab's Diff mode.
- New cases in `git/repo.test.ts`: the holding checkout (depth, case, separators, outside), conflict once read, Create repository and its refusal. `file.dom.test.ts` follows the boolean.
- `bindings.ts` was regenerated and equals the merge. No migration or ADR number is shared, `git grep -i` for the old name is empty, and `ui-debt.json` is GT-2's union with this branch.

| What | Result |
|---|---|
| `check.ps1` (full) on aacf9b8c | 11 passed, 1 failed (`cargo-test`, the load flake below), 0 skipped |
| the two failed tests alone, three times | 3 of 3 pass |
| `check.ps1 -Only cargo-test` again | PASS: 2170 tests pass, 8 ignored, in every crate (the first run stopped at `monolith-browser`) |
| vitest in the gate | 2420 pass in 191 files; viewers 92 |
| `node --test scripts/*.test.mjs` | 79 pass |

A load flake, recorded and not changed: in the full gate, `monolith-browser`'s `windows::live::tabs_navigate_hide_and_stop` and `the_browser_ends_with_a_crashed_app` saw WebView2 processes still alive after `wait_ended`'s 15 s, on a machine shared with other builds. This branch changes nothing under `crates/`. Both tests passed alone three times out of three, and in the cargo-test rerun.

Not verified after this merge: the `file-*` and `ref:changes` scenes over Vite (only the gate ran).
