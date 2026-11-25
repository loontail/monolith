# GT-1a Git engine: runner, invocation, reads, watch, contract

Branch `task/gt-1a`, main 810a279 merged in (with ds-2, ct-2, sh-1). Spec: [git.md](../design/redesign/git.md) 6.1-6.3, 6.5, 6.6, 6.12 (init, trust), 6.15-6.19, GT-1 step 1. Decisions: [ADR 0028](../adr/0028-git-operations-network-and-programs.md). Several agents worked here; `blame.rs`, `history.rs` and `store/git.rs`, which 9fc76ea took along, were reviewed line by line and tested.

## What is built

| Part | Where |
|---|---|
| `Launcher`, `JobLauncher` (job, handle allowlist, spawn lock, no window; housekeeping in no job), `PipeChild::{finish, end_tree, tree_runs}`, `running_processes` | `monolith-git/launch.rs`, `src-tauri/git/launcher.rs`, `monolith-pty/process.rs` |
| `Git::invocation`, `Git::until`, `ProcessIdentity`, `ProcessIdentities` (gp-1 plugs in), caps, limits, cancel, progress, three reads per folder, lock sweep, upkeep, 35 failure codes | `invocation, identity, run, progress, locks, upkeep, errors, text` |
| Reads: probe with everything it depends on, where links and settings lead, settings, status and counts, state, refs, graph, commit, history, diff, blame, blob, Git LFS without running it, conflict, submodules, remote addresses | `checkout, reach, config, status, state, refs, graph, history, diff, blame, blob, lfs, conflicts, submodule, remote_url` |
| Watch of root, nested, submodule, linked worktree and subfolder projects | `monolith-git/watch.rs`, `src-tauri/git/watch.rs` |
| Registry (ids of the run, guard on every command, what each project knows of a checkout), folder states, init, trust of a foreign folder, project repositories kept for the next start | `src-tauri/git/{registry,folders,state,read}.rs`, store `0005_git.sql` |
| The whole 6.15 contract: every type, arguments checked, busy classes; `git_op` and `git_clone` answer `notBuilt` | `src-tauri/git/{views,ops}.rs`, `lib/git/{api,fake}.ts` |
| `worktree_plan` and `worktree_create` in any repository of the project, on a new or an existing branch; `git_worktree_check`; all worktree changes and `git_init` as operations | `worktrees.rs`, `folders.rs` |
| The old view on the new reads until GT-2 (`legacy.rs`, `compat.ts`); its read commands are gone, its six writes stay until gt-1b | `lib/git/`, `components/git/` |

## After the second review

29 findings, all fixed but one half; each has a test. New there: `reach.rs` (git is not started where a link or setting leads to another computer), `lfs.rs` (Git LFS runs for no read), tokens for every read of a view, locks swept only when they can be ours. In passing: a tag's name no longer hides a branch's anywhere (`heads/v1`), `ignore`'s walker followed `.git` files to other computers, `blame.ignoreRevsFile` and `core.hooksPath` there, a stopped `worktree add` is taken back with its branch, checks of Monolith's own broken worktrees, two spellings of one checkout are listed once, remotes are capped at 200.

Rejected: remembering that a folder is no checkout "for a while" (checkout.rs:216). It was for folders that take 21 s each; git is not started in these any more, and a remembered "no" would hide a fresh `git init`.

## Checks

| What | Result |
|---|---|
| `check.ps1` on the last merge of main | 12 passed, 0 failed, 0 skipped |
| Addresses nothing answers at (192.0.2.x) in every link and setting, in a nested folder, a worktree and the list of the run before | no test takes the time of one (21 s each before) |
| The real Git LFS 3.7.0, git 2.51 | no extension runs, nothing is written, a touched file is no change |
| A quick look for far repositories in this repository | 13 ms, every 30 s at most |

Live (fake-claude, ports 1570 and 9307, a scratch repository with a submodule, a file that became a folder, a file called `__proto__`, a nested `.git` that leads away and a planted `gc.recentObjectsHook`): the list names the reason, the whole state takes 79 ms, the diff, "stage all" and the submodule's worktree plan are right, nothing planted ran after the stage. The pictures of the first report hold: the page changed in `compat.ts` only (and asks again for a diff that ended while its tab was hidden).

## After the merges

- A gate on a machine with every processor taken lost the output of four git runs: the 300 ms of an ended write passed before the threads that read its pipes had started. They count from when both are read now; the tests' git says that nothing is left running, as the app's launcher does.
- Three tests of other packages failed once under load and are steady: the runtime tests' bridge request goes out in one write, the quit tests' files do not save themselves into the next test, the browser's live test presses its chord until the tab takes it.
- sh-1's Git tab takes the project's folder from the project. Live again (fake-claude, 1570 and 9307): the tab, two repositories, a change from outside within 3.5 s, a commit with its diff, no error in the console.

## Deviations

- Status and diffs use `--ignore-submodules=dirty` (6.5: `none`): git would start itself in a submodule with settings nobody checked. Each submodule is asked as the checkout it is.
- Filters of a repository are pinned to the user's own or blanked in every read; a driver whose process the user does not have is off. 6.10 (gt-1b) may lift that for accepted ones.
- Reads also get `GIT_ALLOW_PROTOCOL=none` (git before 2.44 does not know `GIT_NO_LAZY_FETCH`).
- Cancel removes locks for stage, unstage, switch and branch only, and only while no other git runs (6.2 rested on "held open", which proves nothing).
- `GitEvent::watchLost` without a repository is the project's folder; `head_message` is null over 64 KiB.
- `options.order` is kept when ordering took too long twice and the history has 10 000 commits; otherwise the order is tried again after a minute, ever later. The same for `--untracked-files=all`.
- `FolderState::Broken` and `RepoProblem::Broken` carry a code; a stash and a commit are read with `diff-tree` and `log --no-walk`.
- A worktree outside the project's folder is refused (`hooksUntrusted`): no trust covers its hooks.

## Not verified

- A folder of another Windows user (tests use git's own `GIT_TEST_ASSUME_DIFFERENT_OWNER`), a real share, a network drive, 100 000 tracked files, the budgets of 6.18 on an idle machine and a release build.
- macOS and Linux: `StdLauncher` ends only git itself on a cancel (portability.md).

## Left open

- Git's own status opens the `.git` of every untracked folder and of every commit the index records. Those that lead to another computer are left out as far as a quick look finds them; one made in between, or beyond 5 000 folders, is opened by git.
- A change of the settings in the milliseconds between Monolith's look and git's run counts for the next read only.

## Follow-ups

- Lead: discovery is kept as it was and skips folders the parent repository ignores, where nested repositories usually are: decide whether they should be listed (GT-2).
- gp-1: implement `ProcessIdentities`; `set_identities` is for tests only today; `init` acts as nobody. `status_read` and `count_changes` lost their token (`Git::until`), `GitState::write` takes an `Op`.
- gt-1b: `legacy.rs` goes; `git.write`, `Op::own_locks` and `Ops` are there for it, and a worktree's creation and removal should get their operation's id to the page (they can be cancelled in the core only).
- After a reload of the page (a crashed renderer) its watches stay until the app ends, `ws_watch`'s too.
