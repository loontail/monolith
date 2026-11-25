# gt-1a: hand-over report

State of `task/gt-1a` at `9fc76ea`, 2026-11-25. The agent that wrote this has stood down; another agent owns the branch. Only what is under "Verified" was run or looked at for this report; the rest is read from the log.

## Commit 9fc76ea holds two authors' work

`9fc76ea` was made with `git add -A` while another agent had uncommitted edits in the same worktree. Its message describes only the first group:

| Files | Whose | What |
|---|---|---|
| `apps/desktop/src/lib/git/compat.ts`, `compat.test.ts`, `src-tauri/src/git/views.rs`, `src/lib/ipc/bindings.ts` | this agent | the old view leaves out work that is only inside a submodule, at every level |
| `crates/monolith-git/src/blame.rs` | the other agent | the throwaway settings of a blame hold only the sections a blame looks at, so no secret goes into a file |
| `crates/monolith-git/src/history.rs` | the other agent | `parse_history` reads field by field: no name or subject passes for a commit |
| `crates/monolith-store/src/git.rs` | the other agent | unreadable `programs` and `options` fall back to their defaults (R20) |

The second group was not reviewed or tested by this agent. It may have been unfinished when it was committed. Nothing was lost; history was not rewritten.

## Done (from the log)

- Engine: `bf2281e`, `9bab34e`, `2974608`, `597821a`, `cfff564`, `d5c0a08`; tests `cf370a0`.
- Desktop contract `cc51a4e`, the old view on it `73ba06f`; fixes `3020b8e`, `ab93d1f`.
- Store `b5fb58d`, core `223d475` and `7f50493`, workspace `2f4ffcf`, pty `346de25`; ADR 0028 `b3370d4`.
- In this stretch: merge of main with R20 (`3c5d288`), the spawn lock test (`f5bb991`), the submodule fix (in `9fc76ea`). The merge `e0d2bcc` is not this agent's.

## Verified

| What | Result |
|---|---|
| `cargo test -p monolith-pty --test process` | 8 passed, with the new `a_spawn_waits_for_the_apps_spawn_lock` |
| `vitest run src/lib/git`, with the new submodule test | 33 passed in 6 files |
| Live, fake-claude, scratch repositories (root, nested, submodule, linked worktree), CDP 9306, before `9fc76ea` | `live-project`, `live-git-panel`, `live-git-tab`, `live-git-change`, `live-git-writes` ran. Looked at: list, graph, commit and staged diffs, a commit as the repository's own identity, a new branch, the switch back to `main`; `git log` agrees on the commit |
| Gate `-Fast` | stopped on the lead's word: fmt and clippy PASS; lint was running; the rest did not run. The `exit 1` in its log is the stop, not a finding |

Limits of these:

- `live-signin-done` was skipped (a 5 s click timeout). `live-git-writes-3-confirm.png` was not looked at.
- The first dev app ended with exit code -1 between two runs. The cause is not known; its log has no panic. The second was stopped from outside after the run.
- The worktree was shared: which of the other agent's edits the live build, the tests and the gate saw is not known. Another full gate was started in this slot at 03:25, before the edits of 03:29, so its result does not speak for `9fc76ea` either.

## Left

1. Decide on `9fc76ea`: keep it as it is or split it. Review and test its `blame.rs`, `history.rs` and `store/git.rs`.
2. A full gate on one unchanging tree. cargo-test, js-test, svelte-check and script-test are not shown for the tip.
3. The submodule fix live: before it, `libs/lib` came up as a change after a commit and left with the next read. Only the unit test covers the fix.
4. The R20 check is not finished: one search over the diff, cut at 60 lines, gave `git/legacy.rs` and `lib/git/compat` (adapters for the old view, until GT-2). The comment "Options written by another version" is gone with the other agent's edit.
5. The lead renumbers `migrations/0005_git.sql` at merge.
6. Seen, not changed: "Uncommitted changes · 1 files" in the Git tab; console warnings "Couldn't find callback id" when a scenario reloads the page during a read.

## Left on the machine

`%LOCALAPPDATA%\Monolith-dev\gt-1a` (data root) and `%LOCALAPPDATA%\Monolith-dev\scratch\gt-1a` (repositories); both can be deleted. Pictures in `target/ui/`. No process of this agent is left running.
