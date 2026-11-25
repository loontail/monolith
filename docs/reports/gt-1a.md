# GT-1a Git engine: runner, invocation, reads, watch, contract

Branch `task/gt-1a`, main merged in. Spec: [git.md](../design/redesign/git.md) 6.1-6.3, 6.5, 6.6, 6.12 (init, trust), 6.15-6.19, GT-1 step 1. Decisions: [ADR 0028](../adr/0028-git-operations-network-and-programs.md). Several agents worked here; the three files 9fc76ea took along (`blame.rs`, `history.rs`, `store/git.rs`) were reviewed line by line and tested.

## What is built

| Part | Where |
|---|---|
| `Launcher`, `JobLauncher` (job, handle allowlist, spawn lock, no window), `PipeChild::{finish, end_tree, tree_runs}` | `monolith-git/launch.rs`, `src-tauri/git/launcher.rs`, `monolith-pty/process.rs` |
| `Git::invocation`, `ProcessIdentity`, `ProcessIdentities` (gp-1 plugs in), caps, limits, cancel, progress, three reads per folder, lock sweep, upkeep, 35 failure codes | `invocation, identity, run, progress, locks, upkeep, errors, text` |
| Reads: probe with everything it depends on, settings, status and counts, state, refs, graph, commit, history, diff, blame, blob, conflict, submodules, remote addresses | `checkout, config, status, state, refs, graph, history, diff, blame, blob, conflicts, submodule, remote_url` |
| Watch of root, nested, submodule, linked worktree and subfolder projects | `monolith-git/watch.rs`, `src-tauri/git/watch.rs` |
| Registry (ids of the run, guard on every command), folder states, init, trust of a foreign folder, project repositories kept for the next start | `src-tauri/git/{registry,folders,state,read}.rs`, store `0005_git.sql` |
| The whole 6.15 contract: every type, arguments checked, busy classes; `git_op` and `git_clone` answer `notBuilt` | `src-tauri/git/{views,ops}.rs`, `lib/git/{api,fake}.ts` |
| `worktree_plan` and `worktree_create` in any repository of the project, on a new or an existing branch; `git_worktree_check` | `worktrees.rs` |
| The old view on the new reads until GT-2 (`legacy.rs`, `compat.ts`); its read commands are gone, its six writes stay until gt-1b | `lib/git/`, `components/git/` |

In the last stretch: CRLF commit messages; a blame of a commit where HEAD has none; state reads end with the last view and start over for a new one; a view that is gone ends like one that says goodbye; a project removed during a look leaves nothing; the graph is ordered again after one slow look.

## Checks

| What | Result |
|---|---|
| `check.ps1 -Fast`; `-Only deny,script-test` | all PASS |
| `cargo test` of monolith-git, -store, -pty, -core, -workspace, -desktop | all passed (desktop 325, git 147) |
| `pnpm -C apps/desktop test` | 1157 and 92 passed. One earlier run on a machine at 100 % CPU: one 5 s timeout in `chat.test.ts` (highlighting), not this package's |
| Live, fake-claude, ports 1560 and 9306, scratch repositories | panel, tab, diff, stage, commit as the repository's own identity, branch, switch with its confirm; the dirty submodule stays out of the list after a commit (the open point of the hand-over); a worktree chat made and removed; every command of the contract called from the page; the watch heard each of work tree, index, linked worktree, submodule, nested, new repository, stash, and nothing after `git_unwatch` |
| Pictures | looked at; the old view is unchanged, dark only (GT-2 replaces it) |
| `git grep` for the old name; R12, R20, TODO over the diff | empty; `legacy` and `compat` are adapters that go with GT-2 and gt-1b |
| 1 000 changed files, debug build, machine at 100 % CPU | state with counts 370-870 ms, once 2 s (git's own `diff --numstat` alone 530-680 ms there) |

## Deviations

- Status and diffs use `--ignore-submodules=dirty` (6.5: `none`): git would start itself in a submodule with settings nobody checked. Each submodule is asked as the checkout it is.
- Filters of a repository are pinned to the user's own or blanked in every read. 6.10 (gt-1b) may lift that for accepted ones.
- Reads also get `GIT_ALLOW_PROTOCOL=none` (git before 2.44 does not know `GIT_NO_LAZY_FETCH`).
- The lock sweep goes by write time: Windows hands a new file the creation time of one of its name that went shortly before.
- `options.order` is kept when ordering took too long twice and the history has 10 000 commits; otherwise the order is tried again after a minute, ever later. The same for `--untracked-files=all`.
- `git_repo` and `git_graph` end with the last view. The other reads have no view in the contract and run to their limit.
- `FolderState::Broken` and `RepoProblem::Broken` carry a code; a stash and a commit are read with `diff-tree` and `log --no-walk`.
- A worktree outside the project's folder is refused (`hooksUntrusted`): no trust covers its hooks.

## Not verified

- A folder of another Windows user (tests use git's own `GIT_TEST_ASSUME_DIFFERENT_OWNER`), a network drive, 100 000 tracked files, the budgets of 6.18 on an idle machine and a release build.
- macOS and Linux: `StdLauncher` ends only git itself on a cancel (portability.md).

## Follow-ups

- Lead: `0005_git.sql` gets its number at merge. Discovery is kept as it was and skips folders the parent repository ignores, where nested repositories usually are: decide whether they should be listed (GT-2).
- gp-1: implement `ProcessIdentities`; `set_identities` is for tests only today. gt-1b: `legacy.rs` goes, `git.write` and `Ops` are there for it.
- After a reload of the page (a crashed renderer) its watches stay until the app ends, `ws_watch`'s too.
