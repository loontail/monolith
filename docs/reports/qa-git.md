# QA-Git: the Git tab

Branch `task/qa-git` from main a9426121; main merged in at 6b69fcf7 (qa-changes, qa-perf). Acceptance: [quality.md](../design/redesign/quality.md) section 1 and row qa-git; design [git.md](../design/redesign/git.md).

## What was checked

| Check | How |
|---|---|
| Reference | the 13 screens (`git git1 gits gitr gitc gitd gitst gite0 gitm gitl git0 gite gitw`) in Black and Fog against `monolith-brand/reference`, with `sizes.mjs` and `--a11y`; a per-cell difference map, then each region cropped beside its picture |
| States | every `git-*` scene (175) with `--a11y --contrast --focus`; the tab and the panel at 900 x 560 and 1920 x 1080 |
| Keys | live: graph Up/Down, Enter to the commit column, F6 round refs, graph, column, Esc back to the first row, Ctrl+F find; DOM: Esc in the message and in the refs' filter |
| Live | dev app with fake-claude (data root `Monolith-dev\qa-git`), real git 2.51 on throwaway repositories with a bare remote and a second clone: fetch, pull (rebase, with staged and unstaged changes), stage all, commit by Ctrl+Enter, amend, amend of a pushed commit (the "already pushed" line, Replace dialog), push, merge with a conflict, the conflict view, Take, Mark resolved, the merge commit, Undo and Redo of merge and amend, a submodule and its Open repository, a 50,000-commit history, a restart of the app (the tab came back). Second round: every kind of conflict and worktrees (below) |
| Code | the Git area's frontend read for half-wired controls; the core paths the live walk touched |

## What was fixed, first round

- **Pull and rebase lost the staging** (live): git's own `--autostash` brings changes back unstaged, so every line-staged change was flattened. They put the changed tracked files aside themselves and pop with `--index`; untracked files stay for git's "would be overwritten" question (second round: when, and what of a stop, below).
- **Git watches leaked across page loads** (live, "Couldn't find callback id"): the page-load hook ends them (`watch::page_gone`, test).
- **Open repository of a submodule diff threw** in the window (live); **a diff opened again** showed Unified, Split, Blame and History over a submodule (DOM tests fail without the fixes).
- **Waiting for GP-3** (leftover): the pull requests' "Sign in to {host}" and Publish's "Connect a host" opened Settings without a section; both open the Connect dialog of the repository's profile now (`git/signin.ts`, test; on main the pull requests' row uses qa-changes' own picker of the remote). The Clone dialog's profile button landed with qa-changes; this branch's duplicate of it went in the merge.
- **"Sam Reed is not signed in to The host."** (leftover): the remote's host is named where the failure does not name one (the stand-ins' capitals are qa-changes').
- **axe**: the branch menu with a new name (`git-branch-create`, critical): the empty words in a list box are a disabled option that stays live (DS `PickListEmpty`); the diff's fold row held a button inside an option (`git-diff-fold`); the windowed graph named an active row that was not drawn (`git-perf`, critical).
- Scenes `ref:gitr`, `ref:gite0` left the pointer over the refs after picking a repository.

## Second round: the reviewers' findings

| Finding | Verdict | What was done |
|---|---|---|
| A pull or rebase that stopped left Monolith's stash behind; Continue, Skip, Abort never brought it back | fixed | What stops gives its stash to git's own place for the end (`rebase-merge/autostash`, `MERGE_AUTOSTASH`) and off the stash list; Continue, Skip, Abort and the commit of a merge take it back and pop it with `--index`; ended in a terminal or after a restart, git brings it back itself (unstaged). Tests: `the_changes_of_a_pull_that_stops_come_back_however_it_ends` (rebase and merge, Continue, Abort, Commit), `..._when_it_ends_elsewhere`, `the_changes_of_a_rebase_that_stops_come_back_when_it_is_over` (with a Skip that stops again), crate `what_waits_for_a_stop_comes_back_however_it_ends` |
| The pull stashed before the whole `git pull`: files gone during the network phase | fixed | Pull fetches first (`pull_fetch`: `fetch <remote>`, same identity, prompts and cancel), then stashes only around `pull_in`: what git's pull does next (`rebase --fork-point` onto the remote's branch, onto the fetched commit for a pull request's head, `merge FETCH_HEAD`, a merge into a branch without commits; the branch's rule and `pull.ff` read as git reads them). Tests: the command order, fork point after a force push, a pull request's head, an unborn branch, a gone upstream, the rule table, one fetch per pull |
| Git's `--autostash` still copied a changed protected file into a stash | fixed | Git's autostash takes nothing (`--no-autostash` for pull, rebase and merge, also against `rebase.autoStash`/`merge.autoStash`). A rebase (Rebase, Pull by rebase) refuses a changed tracked file Monolith never touches before anything runs, `protected` with its own words ("{file} holds an AI sign-in and has changes that Git would put in a stash."); a merge leaves it where it is. The misleading KeptOut note of Pull is gone |
| Clone sent the previous address's profile | fixed (on main by qa-changes) | Main's dialog sends a stale answer as none, so the core decides by the address it clones; the race test now runs on main's dialog (`clone.dom.test.ts`) |
| Thin tests of the new clone and submodule code | fixed | the Clone race test; a DOM test of Open repository on a submodule through a harness that closes the view on the pick (fails with "Cannot read properties of null" on the old handler); a Rust test of `for_clone_of` for a host only one profile is connected to |
| Conflicts of every kind and worktrees not walked live | walked | `live-git-conflict-kinds`: both changed, deleted by us, deleted by them, added by both, rename against delete, binary, each merged, settled in the conflict view, committed and checked in git; one aborted. `live-git-worktrees`: New worktree from a branch row (the trust first), open, removal refused with the changed file, removed after the tick; its branch stays. The walk found one bug: a removed Monolith worktree stayed in the Git tab's Worktrees and checkouts (fixed: the registry tells Git, which reads them again; test) |
| The commit block covered a short column | fixed | below a group head and two rows of room it scrolls with the files; 900 x 560 with the terminal shows the files (DOM test, picture) |
| Esc in the message dropped the focus | fixed | to the pane's row Tab comes back to, else the graph, else the block's next control (DOM test) |
| The second Esc in the refs' filter dropped the focus | fixed | back to the list on its row (DOM test) |
| File names cut while the folder showed | fixed (DS primitive `FileRow`) | the folder takes only what the name leaves; `git-many` shows whole names. QA-DS was not told (agents do not message each other): the lead should pass it on |
| The pill's tooltip ran names together | fixed | one a line (`lines`), the first 12 then "and {count} more"; git.md 2.5 says so (DOM test) |
| `{profile}` named the person | fixed (on main by qa-changes) | the profile's label; the branch's own fix went in the merge |
| The open selectors kept a hover ground | fixed | no ground while open, as `gits` |
| The repository menu's dot 2 to 3 px left | kept, recorded | DS's menu row holds the mark in a 16 px box and the check at 16 px (design-system.md 2.9); the reference has 12 px and 15 px. A DS matter for QA-DS |
| The pull requests' loading row in no scene | fixed | atlas's origin is on Personal's connected GitHub in the mocks; `git-prs-loading` fails without the row |
| Damaged page: Details instead of Show output | spec changed | there is no operation whose output the Output dialog could show; git.md 2.3 says what is built |

## Deviations kept

- Lanes: freed lanes reused, Fog lane colours (git.md 2.15 #1, #9). Tools off where the mock world has nothing to do (`gitr`, `gite0`), as gt-2 recorded.
- Pane titles (`gitc`, stash) keep the DS type ramp's -0.01em; the reference has none.
- Icons are lucide's (design-system.md 2.9), slightly unlike the mock's; the panel menu icons stay `muted` (gt-2's ruling).
- The branch menu offers Push or Publish on the current branch only: the push operation sends HEAD's branch.
- The repository menu's dot (above).
- A pull or rebase that stops and is ended outside the app gets its changes back unstaged (git applies the stash it was given); in the app they come back staged.
- A cherry-pick or revert that stops with changes carried along has no git place for them: they wait in their stash ("Before {subject}" in Stashes).

## Leftovers

Fixed: gt-3's two GP-3 waits, gp-3's "The host" sentence. Already on main: fe-3's FileTab freeze (3013119). Rejected: git.md line 413 names the old create dialog in its removal table, which is true. Not reproduced: the undo test flake. Left: see followups (line numbers in a sideways-scrolled diff, the panel row of an untracked file's diff, start-up load of DiffView and BlameView for qa-perf, the FileRow and menu-dot notes for QA-DS).

## Checks

First round: `check.ps1 -Fast` 8 PASS; `pnpm -C apps/desktop test` 3099 tests, the 5 that failed under load (settings sections, file caret, two Search tests) pass alone, Search's after the PickListEmpty revision; `cargo test -p monolith-desktop` 687 passed, 2 ignored; the 26 reference scenes pass sizes and axe. Live: 50,000 commits, first rows 1.4 s cold for a new project (scan and first status included), the whole history reached by scrolling with 31 rows in the page.

Second round: `cargo test -p monolith-git` (297 tests) and the vitest suites of Git, Git profiles, worktrees and the DS primitives (786 tests) as the round's last runs counted them; the live scenes above. The closing gate after the merge of `main` (`check.ps1 -Fast`, the Git tests of `monolith-desktop`, the whole vitest suite) was stopped before it ended; the merge train (`task/qa-train`) runs it on the merged tree.

## Not verified

A real host (push, pull requests, publish: the user's), SSH passphrase prompts, a screen reader, forced colours, 900 x 560 in the live app (mocks only), a pull that stops in the live app (the core's tests cover it with real git).
