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
| After the review fixes and main e4866d6 (AS-1) merged: `check.ps1 -Fast`; `cargo test -p monolith-git -p monolith-desktop -p monolith-store`; `vitest run` | all 8 PASS (408 s); git 260, desktop 526 (1 ignored: BR-2's helper process, started by another test), store 52; 2079 |
| Live, dev app with fake-claude and fake-git-tools (ports 1560, 9306), real IPC over CDP: stage all, commit, Undo with the draft, Redo, a hook asked then run, discard asked, undone byte for byte, an answer to no question refused, push `notBuilt`, the old `git_stage` | all passed; the log names operations only, no file of the data root holds the commit message; processes stopped, data deleted |

## Deviations

- Hooks keep up to eight accepted versions per name in `git_folders.programs` (`"<sha> <sha>"`): worktrees of one repository may differ. Config keys keep one.
- The journal keeps no commit message or subject: labels and the draft are read from the commit. Stash titles are kept (6.7 needs them for `stash store`).
- `OpNote::Draft { message }` added: the undone commit's message for the empty draft.
- Undo of a hard reset moves HEAD with `reset --keep`, then writes the kept files over what the move left, then the index; Redo takes only the kept files (as Discard does) and then `reset --keep`, so an edit made since to any other file is kept or stops the Redo (`failed` naming it). Ignored files at a path the target has stop a move of HEAD before anything moves (`failed` naming them: no stash takes them, so Carry is not offered).
- A squash merge's Abort forgets `SQUASH_MSG` only (git has no abort for it); staged changes stay.
- A rebase run by this app is recorded when it ends by Continue or Skip; one begun outside is found in the reflog.
- `stashBranch` and the resolve operations are not taken back (not in the 6.7 table); stage and unstage as specified.
- An unaccepted program the identity pins (helpers, SSH, GPG) never blocks: it runs as the user's own.
- Commit with nothing staged is refused before git (`invalid`), so `emptyPick` never names it.
- `worktree_create` takes `hooks` (the `sha` of each hook its plan showed) and refuses `hooksChanged` (6.15 lists it without); the old view's writes take shas instead of hook names.
- A stash of what is staged is refused (`protected`) while a sign-in file is staged: git takes no list of files with `--staged`.
- A deleted branch's settings come back without a value that is an address with a user or password (never kept); the others still go to `git config` on the command line, which holds no secret then.

## Review fixes

| Finding | Fix | Test |
|---|---|---|
| Redo of a hard reset ran `reset --hard`; Undo of one restored over the wrong version ("stale" after HEAD moved) | `journal::{undo_hard, redo_hard}`: never `--hard`; the restore expects what the move left; a file that cannot be written puts back what was written and moves HEAD back (`Writer::restore` rolls back for every kind); the reset is kept in the journal before git runs and settled after, also when it is cancelled half way | `undo.rs`: commits differing in the discarded file and an untracked file the target holds; an edit outside the snapshot before Redo |
| Monolith's own Undo was offered as an outside reset or switch | `undo_candidate`: HEAD where the newest undone entry moved it is explained | `undo.rs`: Undo twice after a commit and a switch in a terminal-made history |
| Allow accepted programs recomputed at the click | the gate accepts only `(name, sha)` the stored question showed, else asks again; the old view's confirm and `worktree_create` carry the shas their plan showed (`GitHookView.sha`, `HookView.sha`, `worktree_create(…, hooks)`, new refusal `hooksChanged`, the dialog reads the plan again) | `ops.rs`, `writes.rs`, `worktrees.rs`, `worktrees.test.ts`, `store.test.ts` |
| Carry and Stash stashed sign-in files | the carry stash, a stash of everything and Redo of one name the files without them (`KeptOut` note); a stash of what is staged is refused while such a file is staged (git takes no pathspec file with `--staged`) | `ops.rs::a_file_that_holds_a_sign_in_is_never_put_aside` |
| Merge parent and Carry looped | an answer carries the answers given to the operation's earlier questions (`OpenNeed.answers`, `local::Answers`) | `ops.rs::which_parent_stays…` |
| Overwritten needs Carry could not clear | rebase takes Carry and Stash; Continue, Skip, Abort and other operations that cannot carry name the files as `failed`; ignored files in the way of a move are `failed` at once | `ops.rs::an_untracked_file_in_the_way_of_a_rebase…`, `undo.rs::an_ignored_file_in_the_way…` |
| Worktree removal's ticks broke the answer | questions of `worktreeRemove` match by path; the answer's op carries the ticks | `ops.rs::worktrees_are_locked…` |
| Undo refused as pushed after a reset or fast-forward to a pushed commit | only commits the operation made count (commit, amend, rebase, pick, revert, a merge commit of its own) | `undo.rs::what_undo_takes_back_decides…` |
| Discard lost its snapshot when a later step failed; two processes per staged path | the Recycle Bin first, then git; what happened is kept for Undo also after a failure or a cancel; HEAD's files in one `cat-file --batch-check` | `ops.rs::what_a_discard_did…`, `index.rs` |
| `.` and `.git` paths; folders as conflicts | `plain_path` refuses `.`, `.git` (also `.git.`, `.git `, `git~1`); Mark resolved and Start over take only files in conflict | `checks.rs`, `ops.rs` |
| Undo's buttons hashed every snapshot file on each refresh | the buttons use size and write time (`holds_as_seen`, a hash cache) and the stash's place; the click reads every byte | `snapshot.rs` |
| A deleted branch's address with a token went to the journal and argv | `branch_settings` leaves out an address with a user or password | `branch.rs` |
| Folder rows (`build/`) failed in Discard and stash; Stage all was quadratic with three status reads | paths lose the `/` once; one status read and a map | `ops.rs::an_untracked_folder_row…` |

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
- `main` e4866d6 (AS-1 and BR-2 landed) merged after the review fixes: one conflict, the imports of `src-tauri/store.rs` (this package's `Timestamp` and `JournalRow` beside main's `path_key`); no new migration, bindings up to date after the merge.
- Integration check on e411540 (main e4866d6, nothing newer): `git merge main` is up to date; ADR numbers and store migrations (0001, 0003-0007) are unique. Full `check.ps1`: all 12 steps PASS (1337 s), plugin-validate against claude 2.1.331; cargo git 260, desktop 526 (1 ignored, as above); vitest 2079 and 92; script tests 79.
