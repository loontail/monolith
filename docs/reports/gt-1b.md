# GT-1b Git local operations, Undo and Redo, programs

Branch `task/gt-1b`, with `main` (gt-1a, SH-1, DS-3, BP-1 and GP-1 landed, to 2aaf6e1) merged; BP-1 and GP-1 ids, tables and events kept side by side (migrations 0006 and 0007). Spec: [git.md](../design/redesign/git.md) 6.4 (local rows), 6.6-6.11, 6.14-6.19, GT-1 step 2. Decisions: [ADR 0028](../adr/0028-git-operations-network-and-programs.md), amended.

## What is built

| Part | Where |
|---|---|
| Operations without the network: stage, unstage, all of them, lines (patch on git's bytes; discard by editing the file), discard, ignore, restore a version, commit and amend ("Commit anyway"), switch (local, remote, commit, tag), branch create, rename, delete, forward, tags, remotes, merge, rebase, cherry-pick, revert (merge parent), reset soft, mixed, hard, Continue, Skip, Abort, resolve (text, sides, keep, delete, start over, mark), stash push, pop, apply, drop, rename, branch, worktree lock, unlock, forget, remove, remove a left lock, allow long paths | `monolith-git/{index,patch,commit,branch,remotes,sequence,stash,worktree}.rs`, `src-tauri/git/local.rs` |
| `git_op`: checks, classes, an answer only to its own open question (same operation, 10 min), programs gate, identity, run, journal, fresh state; failures in git's words; progress and `started` on the channel; cancel; "Bring them along" and "Stash them" | `src-tauri/git/ops.rs` |
| Programs of a repository: hooks per operation, settings that name a program (filters, merge drivers, `hook.*.command`, Git LFS extensions, network keys), accepted by hash, first sight in a trusted project, changed ones asked again; reads use accepted filters; no write lets git into a submodule | `monolith-git/programs.rs`, `risky.rs`, `invocation.rs`, `submodule.rs`; `src-tauri/git/programs.rs` |
| Undo and Redo: journal per checkout (50, 30 days, files 10 days), the whole matrix of 6.7, outside operations from HEAD's reflog, pushed commits refused, files back byte for byte through the guard's write, the Recycle Bin for files that were not there | `monolith-git/{snapshot,undo}.rs`, `src-tauri/git/journal.rs`, store `git_journal` |
| Workspace: `write_bytes`, `create_parents`, a bin of the caller's (tests) | `monolith-workspace` |
| The old view's six writes and `worktree_create` on the new gate; `HookConsent`, `WriteOp`, `hooks_for_add`, `create_branch` gone | `legacy.rs`, `worktrees.rs` |

## How it was checked

| What | Result |
|---|---|
| `check.ps1 -Fast` (after the last merges) | all PASS |
| `cargo test` monolith-git (before BP-1, which leaves it untouched), -core, -workspace, -store, -desktop (after the last merges) | git 257 of 258, desktop 483, core, workspace and store all; the one is gt-1a's peak of seven reads at once, missed once under load, passes alone 3 of 3. A gt-1a timing test was made robust (7be0b74) |
| `pnpm -C apps/desktop test` (after the last merges) | 1995 and 92 passed |
| Undo matrix: 32 operations (and a rebase, an outside commit, switch and merge, a first commit) from a work tree with a change, a staged file, a new file and CRLF; Undo gives back every byte of files, index, refs, stash list and HEAD, Redo the operation's result, Undo again | `git/tests/undo.rs` |
| Line picks: 20 random files (CRLF, no final newline, non-UTF-8, autocrlf) stage, unstage block by block equal `git add`, discard equals the index | `patch.rs` |
| No hook outside an operation's list runs; no program of a submodule runs (also with the user's `submodule.recurse`) | `programs.rs` |
| Live, dev app with fake-claude and fake-git-tools (ports 1560, 9306), real IPC over CDP: stage all, commit, Undo with the draft, Redo, a hook asked then run, discard asked, undone byte for byte, an answer to no question refused, push `notBuilt`, the old `git_stage` | all passed; the log names operations only, no file of the data root holds the commit message; processes stopped, data deleted |

## Deviations

- Hooks keep up to eight accepted versions per name in `git_folders.programs` (`"<sha> <sha>"`): worktrees of one repository may differ. Config keys keep one.
- The journal keeps no commit message or subject: labels and the draft are read from the commit. Stash titles are kept (6.7 needs them for `stash store`).
- `OpNote::Draft { message }` added: the undone commit's message for the empty draft.
- Undo of a hard reset moves HEAD with `reset --keep`, then the files and the index; ignored files at a path the target has are asked about (`overwritten`) before anything moves.
- A squash merge's Abort forgets `SQUASH_MSG` only (git has no abort for it); staged changes stay.
- A rebase run by this app is recorded when it ends by Continue or Skip; one begun outside is found in the reflog.
- `stashBranch` and the resolve operations are not taken back (not in the 6.7 table); stage and unstage as specified.
- An unaccepted program the identity pins (helpers, SSH, GPG) never blocks: it runs as the user's own.
- Commit with nothing staged is refused before git (`invalid`), so `emptyPick` never names it.

## Not verified

- A real Git LFS repository with `lfs.extension.*`, `extensions.worktreeConfig`, reftable repositories, SHA-256 repositories (code paths exist, no test).
- macOS and Linux (the Recycle Bin is Windows only; `use_bin` and `ops` are `cfg(windows)`).

## Follow-ups

- gt-2: the new view calls `git_op` with these needs and notes; then delete `legacy.rs`, `git_hooks`/`git_stage`/`git_unstage`/`git_commit`/`git_switch`/`git_branch_create`, `HookPlan`, `TrustScope`, `GitWrite`, `CommitDone` (bindings, ACL, `HookDialog`).
- gt-3: the network rows answer `notBuilt` (`GitOp::network`); `OpNeed` network variants still carry their `expect(dead_code)`.
- Lead: SH-1's Git tab and gt-1a's list shape needed the same fix main got at the gt-1a merge (4577cac, identical).
- gt-1a: `run::tests::three_reads_of_a_folder_run_at_once…` counts a peak of concurrent processes and can miss it on a loaded machine.

## Integration

- `main` 2aaf6e1 (GP-1 landed) merged without conflicts. The GP-1 code that landed is the code merged here before (183c6b3), so the merge only brought gp-1's report: no code, IPC type or binding changed, and nothing of this package was waiting on it. GP-1's follow-ups for this package are already in place: `Config::risky` with acceptance by key and `sha` in `git_folders.programs` (`programs.rs`), and `follow_tool_env` after an operation that may assign (`ops.rs`). `push_plan`, `note_failure` and `note_success` belong to gt-3.
- `check.ps1 -Fast` after the merge: all 8 steps PASS (517 s). The old product name is absent (`git grep -i` is empty).
