# QA-Git: the Git tab

Branch `task/qa-git` from main a9426121 (main did not move). Acceptance: [quality.md](../design/redesign/quality.md) section 1 and row qa-git; design [git.md](../design/redesign/git.md).

## What was checked

| Check | How |
|---|---|
| Reference | the 13 screens (`git git1 gits gitr gitc gitd gitst gite0 gitm gitl git0 gite gitw`) in Black and Fog against `monolith-brand/reference`, with `sizes.mjs` and `--a11y`; a per-cell difference map, then each region cropped beside its picture |
| States | every `git-*` scene (175) with `--a11y --contrast --focus`; the tab and the panel at 900 x 560 and 1920 x 1080 |
| Keys | live: graph Up/Down, Enter to the commit column, F6 round refs, graph, column, Esc back to the first row, Ctrl+F find |
| Live | dev app with fake-claude (ports 1540/9304, data root `Monolith-dev\qa-git`), real git 2.51 on throwaway repositories with a bare remote and a second clone: fetch, pull (rebase, with staged and unstaged changes), stage all, commit by Ctrl+Enter, amend, amend of a pushed commit (the "already pushed" line, Replace dialog), push, merge with a conflict, the conflict view, Take, Mark resolved, the merge commit, Undo and Redo of merge and amend, a submodule and its Open repository, a 50,000-commit history, a restart of the app (the tab came back) |
| Code | the Git area's frontend read for half-wired controls; the core paths the live walk touched |

## What was fixed (13 commits)

- **Pull and rebase lost the staging** (live): git's own `--autostash` brings changes back unstaged, so every line-staged change was flattened. They now put the changed tracked files aside themselves and pop with `--index`; untracked files stay for git's "would be overwritten" question; protected files stay out (`local.rs autostashed`, tests in `tests/net.rs`, `tests/ops.rs`).
- **Git watches leaked across page loads** (live, "Couldn't find callback id"): the page-load hook ends them (`watch::page_gone`, test).
- **Open repository of a submodule diff threw** in the window (live); **a diff opened again** showed Unified, Split, Blame and History over a submodule (DOM test fails without the fix).
- **Waiting for GP-3** (leftover): the pull requests' "Sign in to {host}" and Publish's "Connect a host" opened Settings without a section; both open the Connect dialog of the repository's profile now (`git/signin.ts`, test). The Clone dialog has its profile button: `git_clone_profile` (new IPC, ACL, bindings) gives the profile `for_new_repo` picks, `IdentityPicker` takes a value without a repository, a pick goes with the clone.
- **"Sam Reed is not signed in to The host."** (leftover): the remote's host is named first; stand-in words are lower case and a sentence that starts with one gets its capital.
- **axe**: the branch menu with a new name (`git-branch-create`, critical): the empty words in a list box are a disabled option that stays live (DS `PickListEmpty`, a small fix in a shared primitive; Search's DOM tests pass); the diff's fold row held a button inside an option (`git-diff-fold`); the windowed graph named an active row that was not drawn (`git-perf`, critical).
- Scenes `ref:gitr`, `ref:gite0` left the pointer over the refs after picking a repository (hover the picture does not have).
- git.md 6.4 (Pull, Rebase), 2.11 (Push in the branch menu), 6.15 (`git_clone_profile`) say what is true.

## Deviations kept

- Lanes: freed lanes reused, Fog lane colours (git.md 2.15 #1, #9). Tools off where the mock world has nothing to do (`gitr`, `gite0`: Undo, Redo, Pull, Pop, Push, Stash), as gt-2 recorded; `gite0`'s docs-site has origin/main at its head, so no remote pill and nothing hot.
- Pane titles (`gitc`, stash) keep the DS type ramp's -0.01em; the reference has none. The ramp is DS's and ESLint locks tracking.
- Icons are lucide's (design-system.md 2.9), slightly unlike the mock's; the panel menu icons stay `muted` (gt-2's ruling).
- The branch menu offers Push or Publish on the current branch only: the push operation sends HEAD's branch.
- The Clone profile chip shows "Choose a Git profile" while no profile exists.

## Leftovers

Fixed: gt-3's two GP-3 waits, gp-3's "The host" sentence. Already on main: fe-3's FileTab freeze (3013119). Rejected: git.md line 413 names the old create dialog in its removal table, which is true. Not reproduced: the undo test flake (117 git tests pass in one run). Left: see followups (line numbers in a sideways-scrolled diff, the panel row of an untracked file's diff, start-up load of DiffView and BlameView for qa-perf).

## Checks

`check.ps1 -Fast` 8 PASS; `pnpm -C apps/desktop test` 3099 tests, the 5 that failed under load (settings sections, file caret, two Search tests) pass alone, Search's after the PickListEmpty revision; `cargo test -p monolith-desktop` 687 passed, 2 ignored; the 26 reference scenes pass sizes and axe. Live: 50,000 commits, first rows 1.4 s cold for a new project (scan and first status included), the whole history reached by scrolling with 31 rows in the page.

## Not verified

A real host (push, pull requests, publish: the user's), SSH passphrase prompts, a screen reader, forced colours, conflicts of every kind (only both-changed live; the others through the mocks and the core's tests), worktree create and remove live, 900 x 560 in the live app (mocks only).
