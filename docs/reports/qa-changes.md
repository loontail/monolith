# QA: Changes panel, commit picker, Git profiles (qa-changes)

Branch `task/qa-changes` from `main` a9426121 (main did not move meanwhile). Acceptance: [quality.md](../design/redesign/quality.md) section 1 and its row qa-changes; specs git.md (2.1-2.4, 2.9 Clone, 2.11, 2.13) and git-profiles.md (2.0-2.4, 2.8).

## What was checked

- **Reference.** `ref:` changes, ch1, chd, chr, ch0, sgp, shost in both themes against the pictures (`--against`, crops at 2-8x, colours sampled). The panel, chd's diff rows and the sgp page match to the pixel but for the deviations below.
- **States and a11y.** Every panel state (`git-panel-state-*`, conflict, rebase, unborn, running, failure), the file menus, Discard, the commit picker (`gitm-*`), Settings › Git profiles (`sgp-*`) and Connect a host (`shost-*`) with `--a11y`; the reference scenes with `--contrast --focus`; the panel and sgp at 900 x 560 and 1920 x 1080.
- **Live** (dev app with fake-claude, `Monolith-dev\qa-changes`, ports 1530/9303, throwaway repositories with a local bare remote in the session's scratch folder): open a diff, stage and unstage by button and Space, arrows across groups, Shift+F10 menu, Delete and the menu's Discard with their question, a commit with the imported profile and with a new "Work" profile (author, e-mail and the local config checked with git; picking the first one again took the keys out exactly), Amend (HEAD's message in an empty box), Undo and Redo of the amend and of a commit (message back in the draft), the draft and the panel after a restart of the app, New profile from the picker, rename (F2), e-mail validation, Remove. A repository with 5,000 changed files: Stage all, Unstage all, scrolling, a commit of all, Undo, Redo. No ERROR line in the app's log; the console only had TAURI's "callback id" warnings after a page reload (known, GT-2 report).

- **Gate.** `check.ps1 -Fast` 8 passed; `pnpm -C apps/desktop test` 3101 of 3104, the other three (`lsp/e2e` with a stale `fake-lsp.exe`, a caret test under load) pass alone after `cargo build -p fake-lsp`; the area's 33 test files and 170 scenes pass (`ref:chd` fails only as the first scene of a cold Vite, known). Rust: the read `git_clone_profile` (review round below).

## What was fixed

| Finding | Fix |
|---|---|
| Stage all of 5,000 files: the optimistic move was quadratic (1.2 s in the test, 173 ms to the moved rows in the app; spec: under 16 ms) | the arriving files are sorted once and merged: 6 ms in the test, 39 ms (two frames) in the app (`changes.ts`, test) |
| Delete or the menu's Discard: the focus fell to the page once the row left | rows that leave later give the focus to the row in their place, never taking it from elsewhere (`WorkingPane`, DOM test) |
| "Sam Reed is not signed in to The host." (leftover 7) | fallback words take a capital only at the start of the sentence; `{profile}` is the Git profile's label, not the author (`words.ts`, test) |
| Git tab: the row lost its selection once its new file was tracked (leftover 42) | the row follows the diff that shows (`liveSource`), DOM test |
| Pull requests' "Sign in to {host}" opened Settings without a page (leftover 2) | opens Connect a host for the repository's profile at the list's remote, on a token for `scope`; scene `git-prs-signin-click` |
| Clone had no profile button (leftover 2) | `IdentityPicker` gained its picking mode (git-profiles.md 5.1); it shows the profile the core gives a clone of the address typed (new read `git_clone_profile`, 6.6) until another is picked, and Clone passes the one it shows to `git_clone`; its "Add a Git profile" opens New profile over Clone; tests and scenes |
| `chr`: the repository button lit under its open menu | `steady` on the panel's repository and branch buttons; the scene leaves the pointer off |
| `sgp-loading`: axe critical, skeleton inside the tab list | the skeleton stands before the list, which is `aria-busy` (`MasterDetail`, Settings' shared frame) |
| `sgp-signing-esc` failed under load: focus fell to the page | the switch waits for a closing menu or dialog |
| A long list (over 200 rows) scrolled away from its first file had no Tab stop | the first drawn row is the stop |

New tests: `components/git/pane.dom.test.ts` (12: lists, names, the row button and the keys, Delete, focus, a long list that scrolls its focused row away, selection in the tab and in the panel, No changes, Ctrl+Enter, Amend, pushed line), 5,000 moves, fallback words, the profile a failure names, clone profile (Rust, store, DOM of the picker and of Clone).

### Review round

| Finding | Outcome |
|---|---|
| The focus guard took a row the windowed list stopped drawing for one that left: the pane scrolled back and the focus went to another file | fixed: it follows the row's file; only a file that left gives its focus to the row in its place (without scrolling), a row scrolled away takes it back when drawn again; DOM test that moves the window |
| Clone sent the first profile instead of the core's `for_new_repo` choice | fixed: `git_clone_profile(project, url)` (`GitIdentities::for_clone_of`, also used by the clone itself) is asked as the address is typed; git.md 2.9 matches git-profiles.md 6.6 again |
| Clone's "Add a Git profile" opened Settings under the Clone dialog | fixed: New profile is one dialog of the window (`APP_DIALOGS`), drawn anew at each opening so it lies over Clone; the new profile is Clone's pick |
| The panel's row lost its selection once its new file was tracked | fixed: `diffShown` compares the diff the tab shows (`tabDiff` + `liveSource`), shared with `FileDiff`; DOM test in the panel |
| `{profile}` was the author's name | fixed: the profile's label, else "this Git profile" |
| The focus ring of a file row ran over its counts | fixed in DS `FileRow`: 4 px of padding in the button before an action, the row's 4 px gap gone, so the counts keep their x; the design gallery and `ref:changes`, `ref:chd`, `ref:git` pass with the counts and the padding measured |
| The commit menu ended 28 px short of the panel's card | fixed: anchored to the card's right edge (`anchor` of `IdentityPicker`); scene `gitm-panel-menu` |
| The host row's chevron was muted and 3 px low | colour fixed (`text`); centring kept, written into git-profiles.md 2.1 |
| Clone's ring stood 3 px right of Address | fixed: the chip goes out by its border and padding (9 px); scene `git-dialog-clone-work` checks the edges |

## Deviations kept

- `chr`: the menu opens 4 px under its button (DS menus), the picture 37 px lower; written into git.md 2.2 and 2.15 #13 (GT-2's reasoning).
- `shost`: "Sign in with" stands under Address, as Access token is always a way (leftover 6); written into git-profiles.md 2.2.
- `sgp`: the head ring has 18 px letters at 44 (leftover 8 rejected: git-profiles.md 2.0, DS C7, the primitive wins).
- Light theme: `selected` (#d0d7dd) is darker than the pictures' (DS C1, git.md 2.15 #9). The added "Browser profiles" row moves the Settings menu (plan R27).
- Amend keeps the commit's author, as git does; the chip's profile is the committer.
- `sgp`: the host row's chevron is centred in its row; the picture's stands 3 px higher because it is an inline SVG on its span's baseline (git-profiles.md 2.1).

## Not verified

- A real host sign-in, ssh, gpg, GCM (the user's); signing with a key (it would read the user's keys).
- A screen reader, forced colours, 200 % scaling.
- Core speed: with `core.autocrlf` on this machine git itself takes 3-5 s to stage 5,000 files and prints a warning per file; a commit took about 2 s from click to empty box under the shared load (steps of 0.3-1 s in the log). Measured, not changed (qa-perf, qa-core-b).

## For other packages

- qa-git: in the Git tab a focused graph row whose commit Undo took away leaves the focus on the page (then Ctrl+Y does nothing); the commit column keeps showing the commit that left. The Repository and Branch selectors (`gits`) light under their open menus where the picture does not.
- qa-settings / qa-ds: the detail head's `dots` button is `textMuted` and 1 px larger than the picture's (`sgp`, also `sai`).
- qa-chat or qa-core-a: the app logs "archive pass: not implemented yet" at start (R29 says there is no archive pass).
