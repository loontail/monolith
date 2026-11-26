# GT-2 Changes panel and Git tab

Branch `task/gt-2`, built with task/sh-2 and main 4ade0fd (gt-1a) merged in, against the 6.15 contract; since then main with gt-1b, SH-2 and AS-4 (05d46fc) is merged and the writes run on gt-1b's `git_op` (see Integration). Spec: [git.md](../design/redesign/git.md) 2.0-2.3, 2.5, 2.6, 2.8, 2.9 (without Publish on a host or PR sign-in), 2.11-2.16, 3, 5.1-5.6 (without `diff/` and `conflict/`).

## What is built

| Part | Where |
|---|---|
| Projects and checkouts: list order, pick per project, a worktree's chat shows its worktree (G9), a checkout that went | `lib/git/projects.svelte.ts` |
| A checkout's state: one read of a kind runs and one waits, a watch is held while Monolith's own operation runs, a 5 s read while the watch is lost, staging shown at once and taken back on a refusal, the message per checkout, Amend, Undo, Redo | `lib/git/repo.svelte.ts`, `changes.ts`, `storage.ts` |
| One write path: needs as dialogs, progress, Cancel, Show output | `lib/git/ops.svelte.ts`, `dialogs/AskDialog.svelte`, `OpStrip.svelte` |
| The graph: pages streamed, the lanes of 5.4 (freed lanes reused, 2.15), windowed rows, Ctrl+F | `lib/git/graph/`, `GraphView`, `GraphCell` |
| The panel: repository and branch menus, Pull, Push, Publish, the groups, the commit block | `components/git/panel/ChangesPanel.svelte`, `WorkingPane`, `CommitBlock` |
| The tab: toolbar, refs (filter, keys, menus), graph, commit column, states of 2.3 and 2.8, narrow widths of 2.14 | `components/git/GitTab.svelte` and its parts |
| The dialogs of 2.9 and the worktree dialogs of 2.11 and 2.12 | `components/git/dialogs/`, `components/git/worktrees/` |
| Git's commands in Search | `lib/git/commands.ts` |
| Mocks (atlas with the commits of 5.4, five more repositories, every state, failure and need); 136 `git-*` scenes and 17 reference screens in both themes | `dev/mocks/git.ts`, `scripts/ui/git.mjs` |

Removed (section 3), each with `git grep` empty: `GitPanel`, `RepoTab`, `RepoRow`, `RefList`, `CommitGraph`, `CommitBox`, `ChangeList`, `GitDiff`, `HookDialog`, `NewBranchDialog`, `labels.ts`, `chat/panel/ChangesTab`, the shell's `GitTab` and `ChangesPanel` stand-ins, `CreateWorktreeDialog`, `RemoveWorktreeDialog`, `CliWorktrees`, `git/{compat,model,graph,diff,store}` with their tests, `panelViews.changes`, the strings `panel.changes*`, `changes.files*`, `shell.git.*`, `layout.git`, and the W4-04 writes in the frontend's API.

## Checks

| What | Result |
|---|---|
| `check.ps1 -Fast` (lint and svelte-check again after the last fix) | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 153 files, 1987 tests passed (and the viewers' 92) |
| `node --test scripts/*.test.mjs` | 72 passed |
| `ref:*` and `ref-light:*` of the 17 screens of this package | all reach their state, sizes as the reference |
| All 136 `git-*` scenes (states, 35 failures, 13 needs, menus, dialogs, controls, keys, perf) | pass |
| `git-perf` (20 000 commits) and `git-perf-files` (3 000 files) | at most 40 and 35 rows in the DOM, scroll p95 under 5 ms |

New tests: the 5.4 paths and lanes, 20 000 commits, staging and its rollback, reads that come together, a watch held during an operation, message, Amend, Undo and Redo, G9, failure words against `errors.rs`, run words for every `GitOp`, names and addresses, the strip's order, storage, no AI vendor in `git.` strings, `gitOp` called from `ops.svelte.ts` only.

## Deviations

- Rings show the author's initials ("Sa" where the reference has "Pe"), and the commit block has no profile button: both come with GP-3's profiles.
- "Switch branch" in Search is "Check out a branch": the shell's safety test refuses "switch" in a command's words.
- Tools are off with the reasons of 2.2 where the reference draws them on (`gitr`: Undo, Redo, Pull, Pop). The reference world has one Undo and one Redo, so `git` matches.
- The centre's file view is a plain unified diff until GT-4's `DiffView`; `chd` (2.4) is GT-4's.
- The refs list shows the focus ring as the graph does; the earlier allowlist entry for `RepoTab` is gone.
- Commit 894dc3c2 also carries the removal of the old views: they had been staged before that commit.
- `live-git-writes` became `live-git` (5.5) on the new views. The live scenes stay in `scripts/ui/live.mjs` with the other live scenes (5.5 names `git.mjs`); `live-git-remote` waits for GT-3, whose network operations answer `notBuilt`.

## Not verified

- A screen reader and forced colours.
- `live-git-remote` (GT-3) and `live-git-perf` (a 10 000-commit repository; `git-perf` in the mocks covers 20 000).

## Left open

- GP-3: the profile button of the commit block and the profile rings.
- GT-4: `DiffView` in the centre and `chd`, `gitd`.
- Lead: after a page reload of the dev app, the core keeps sending a reloaded page's `git_watch` channels (TAURI "Couldn't find callback id" warnings per change); a production window does not reload, so it is noted, not fixed here.
- Lead: the main checkout had an unstaged `apps/desktop/ui-debt.json` (`"max": 176`, list unchanged) at 23:52 on 2026-11-25 that this package did not write. It also briefly held an empty untracked `apps/desktop/src/lib/git/repo.test.ts`, written by a mistyped relative path in this session; it was deleted at once.

## Integration

Main merged twice: 3281562 (gt-1b, SH-2) and 05d46fc (AS-4).

| What | How |
|---|---|
| Conflicts | the shell's `GitTab` stand-in, `git/store.svelte.ts` and its test (deleted here, changed on main) stay deleted; `dev/mocks/git.ts` is this package's (main's stand-in gave every project one repository; `git-fails` is `git-unreadable` here); `worktree_create` takes the plan's hook `sha`s (`hooks`) beside this package's `repo` and `WorktreeBranch`, and `hooksChanged` reads the plan again; `FileRow` takes DS's padding inside its button and keeps this package's label and tab stop; `ui-debt.json` is the union less the deleted files; the trust union keeps AS-4's `settings` |
| SH-2's sentence for a failed read | `GitState`'s error state names the reason only for a known failure and folds what was said into its details (`refused.test.ts`) |
| gt-1b's follow-up | `legacy.rs` and `git_hooks`, `git_stage`, `git_unstage`, `git_commit`, `git_switch`, `git_branch_create` gone with `HookPlan`, `TrustScope`, `GitWrite`, `GitHookView`, `WriteHooks`, `CommitDone`, `read::stageable` (bindings, ACL, `api.ts`), and the trust dialog's `git` continuation with `trust.then.git`. Their tests run on `git_op` (`tests/guard.rs`, `tests/writes.rs`) |
| A safety gap the ported test found | git for Windows follows a junction: `git_op` staged a linked folder's files, a stash of everything took them and Discard all binned them. A path through a link to a folder is refused, left out of Stage all, Discard all and a stash of everything (which then names its files) and not listed (`local.rs`, `read.rs`, `writes.rs::a_link_to_a_folder…`) |
| `OpNote::Draft` | Undo puts the message the core read from the undone commit into an empty box (it took HEAD's message from the last read); the mocks send it too |
| DS's `FileRow` | the reference screens measure a file row's padding as the gallery does, the letter 13 px in and a commit file's counts 14 px from the edge |

Checks on the branch after the second merge (main 05d46fc):

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped (289 s) |
| `cargo test -p monolith-desktop` | 531 passed, 1 ignored (BR-2's helper process, started by another test) |
| `pnpm -C apps/desktop test` | 168 files, 2187 tests passed (and the viewers' 92) |
| `node --test scripts/*.test.mjs` | 79 passed |
| The 136 `git-*` scenes and the 16 reference screens of this package in both themes (`--launch=build`) | pass; `git-perf` p95 0.0 ms with at most 40 rows of 20 001, `git-perf-files` p95 6.4 ms with at most 35 rows |
| `tabs-*`, `panel-corner`, `ref:tabs`; after the second merge again the 16 screens and `git-first-press` | pass |
| Live: dev app with fake-claude (ports 1620, 9312, data root `Monolith-dev\gt-2`, a scratch repository): `live-signin-done`, `live-project`, `live-start`, `live-git-panel`, `live-git-tab`, `live-git` (stage, commit, amend, Undo, Redo, stash, pop, branch, switch), `live-git-conflict` (merge, Abort, merge, Take incoming, commit the merge), `live-git-change` | all passed; the repository's reflog and stash list show each step; processes stopped, data root deleted |

## Review round (2026-11-26)

Main 5f56bdf (gp-2) merged first, main f259f9f (br-3) before the checks (`ui-debt.json`: the union of both sides' removals, 162 files). Of the 25 findings, 21 are fixed, two in part (the toolbar: its opacity, not the 14 px spinner; the panel's repository menu: its highlight, not its place) and two are rejected (the 14 px spinner, found a second time, and the repository icons in `text`).

| Finding | What changed |
|---|---|
| A status read older than an operation's answer put back the old state | a detail read that began before an operation ended is dropped and read again (`repo.svelte.ts`, test) |
| A worktree Monolith did not make could never be removed | Remove answers the core's `worktreeChecks` with yes when they are those the dialog showed and every asked check is ticked (`git/removal.ts`, `sameRemoval`); the mock asks first as the core does; scene `git-remove-worktree` |
| Undo and Redo ignored `undoOff`/`redoOff` | `undoable()` for the tools, Ctrl+Z / Ctrl+Y and Search; mock flags `git-undo-pushed`, `git-undo-changed` with scenes; `tools.test.ts` |
| Delete branch asked twice | the core's `unmerged` question is the one dialog and names lost commits only when there are some; the mock asks every time; scenes `git-dialog-delete`, `git-dialog-unmerged`, `git-delete-branch` |
| New worktree reset the user's choice on every plan | the fields start over for a new request only (`firstChoice`, `keptChoice`, tests) |
| Search's Git commands needed a Git view first | while Search is open the project in view is watched and its checkout read (`git/search.svelte.ts`, DOM test) |
| A lost watch of the project's folder was ignored | the list is asked for again when a view comes and on the focus (`projects.svelte.ts`, test) |
| File lists without selection state | listbox (multi-selectable in the working pane) of options with `aria-selected` |
| The Git tab reopened on a commit or a diff | a tab that opens selects the first row and shows the graph, unless openDiff or openCommit asked for something (`gitUi.aimed`); the panel notice's Show stash and Show them open the tab; scene `git-reopen` |
| Opacity .45 in the toolbar; selector 47 high | opacity .38; the caption takes line height 1.3 |
| `git.state.partial` and four other unused strings | the repository menu's last row says "More repositories are not listed" (mock flag and scene `git-partial`); the four others are deleted |
| A file click in the panel switched to the Git tab | the panel opens the file in the centre beside the chat (preview tab; double click keeps it), the panel and the row's selection stay; a deleted file or a submodule still opens in the Git tab; scene `git-panel-file`, `live-git-change` follows |
| Rename dialogs opened red | an unchanged name shows no error, only keeps the action off (`dialogs.dom.test.ts`) |
| The focus fell to the page after Stage, Unstage, Stage all, Unstage all | it goes to the row that takes the place, on the same button, or to the other group's head; scene `git-focus-moves` |
| The message cell was 75 px at 1280 wide | see Deviations; scene `git-widths` |
| An empty Local card before the first commit | HEAD's unborn branch is Local's current row |
| Remote label menu: Remove in the middle; Ignore as a label | DS submenus (`Menu.Sub`, `Menu.SubTrigger`, `Menu.SubContent`, also in `ContextMenu`, DOM test); Add a remote after Fetch and Prune, Remove last; Ignore is a submenu; scene `git-menu-ignore` |
| No gap under a commit's and a stash's title | `mb-1` |
| Add a remote in textMuted | textNav as the other rows |
| The current row lit on a pointer-opened pick menu | DS menus light a row under the pointer or with the keys' focus (`:focus-visible`), and an open submenu's row |

Rejected:

- The 14 px spinner of a running tool (found twice): `Spinner` has the sizes 9, 12, 16 and 22, and design-system.md (the table of what the areas had) maps spinners of 13 and 14 px to 12; DS owns the spinner. The tool keeps 12 in the 17 px box.

- The repository menu's icons in `text` (`chr`, `gits`): design-system.md 2.10 names the menu icons `muted`, the 18 px repository icons among them; the owner of menus ranks above the reference's markup.
- The panel's repository menu 37 px under its button (`chr` y 161): menus open 4 px under what opens them (DS `Menu.Content`), and 2.2 fixes only the left edge in the panel; a menu that far from its button reads as another one's. The left edge is the pane's 14 px padding as 2.2 says. For the lead: record it as a correction if the picture should win.

Deviations of this round:

- 2.15 #12 (added to the spec): the first step of 2.14 starts under 1100 instead of 1000; with the graph column under 560 the name cell is 90 and By is hidden; under 480 the name stands after the lanes and its cell goes. The lanes stay aligned in every step.
- Two DS changes for areas beyond Git: menus of actions have submenus, and a menu row is lit only under the pointer or with the keys' focus. Design-system.md does not list the submenu parts yet (DS-4).
- The panel opens a changed file as the file tab without its Diff mode, which FE-3 or GT-4 host (2.4); the row stays selected as 2.4 asks.

Checks of this round, on the branch with main f259f9f:

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped (453 s) |
| `pnpm -C apps/desktop test` | 180 files, 2345 tests passed (and the viewers' 92) |
| `node --test scripts/*.test.mjs` | 79 passed |
| `cargo test -p monolith-desktop --lib bindings` | the bindings are current (no Rust was changed in this round) |
| Every `git-*` scene (`--launch=build`), the new ones among them | pass; `git-widths` 212 to 234 px for a row's words from 900 to 1440 wide; `git-perf` p95 0.0 ms with at most 40 rows, `git-perf-files` p95 4.1 ms with at most 35 |
| The 17 reference screens of this package in both themes | pass |

Not run in this round: the live scenes with fake-claude (`live-git-change` was changed to the new panel click and is not run).


## Landing (2026-11-26)

Main 42ddb5e (as-2) merged in 0c5010c. The one conflict was `ui-debt.json`: the union of both sides' removals, `max` 151. `bindings.ts` regenerated from the merged Rust code and unchanged against git's merge. Store migrations (0001, 0003-0007) and ADR numbers stay unique; `git grep -i` for the old name is empty.

| What | Result |
|---|---|
| `check.ps1` (full) on 0c5010c | 12 passed, 0 failed, 0 skipped (1467 s) |

A load flake, recorded and not changed: the full gate before the merge (main f259f9f) failed `git::tests::undo::what_was_done_outside_is_taken_back_and_done_again` once (gt-1b's test) with `stale` "this commit is already pushed". `Git::pushed` gives its `for-each-ref --contains` 2 s (`PUSHED_LIMIT`), and a timeout counts as pushed, so under the shared machine's load Undo of the outside commit is refused. The test passed alone 3 of 3 times and in the full gate after the merge. For gt-1b's owner if it recurs: a limit the tests can widen would keep the safe answer and the test steady.
