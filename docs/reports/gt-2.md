# GT-2 Changes panel and Git tab

Branch `task/gt-2`, with task/sh-2 and main 4ade0fd (gt-1a) merged in. task/gt-1b has not landed: the views are built against the 6.15 contract, so the core answers every write with `notBuilt` and the writes work in the dev mocks only. Spec: [git.md](../design/redesign/git.md) 2.0-2.3, 2.5, 2.6, 2.8, 2.9 (without Publish on a host or PR sign-in), 2.11-2.16, 3, 5.1-5.6 (without `diff/` and `conflict/`).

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
- `live-git-writes` became `live-git` (5.5) on the new views; `live-git-remote` and `live-git-conflict` wait for gt-1b.

## Not verified

- A live run of the Tauri app with fake-claude (ports 1580, 9308) and the `live-git*` scenes.
- Any write against a real repository: `git_op` answers `notBuilt` until gt-1b.
- A screen reader and forced colours.

## Left open

- Merge gt-1b when it lands, run `live-git`, then drop the backend's W4-04 commands (`legacy.rs`).
- GP-3: the profile button of the commit block and the profile rings.
