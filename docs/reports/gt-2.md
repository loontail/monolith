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
