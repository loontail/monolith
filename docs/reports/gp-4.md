# GP-4: Settings › Projects, the cards Git profile and New worktree (report)

Date: 2026-11-25, synced 2026-11-27. Branch `task/gp-4` on `main` 5314e26a, where every dependency of 8 has landed (gp-1, gt-1b, as-4, gp-2, gt-2, sh-4), with `task/gp-3` (ce4db31c) merged; GP-3 is not on main yet and lands first. Spec: [git-profiles.md](../design/redesign/git-profiles.md) 2.5, 6.16, 8 (GP-4); plan R17, R19, R25, R27.

## What is built

- **Core** (`worktree_setup.rs`): `project_worktree_get/set`: the patterns of `.worktreeinclude` at the project's checkout root through the workspace service (version-checked, comments and line breaks kept, absolute, `..` and §3.2 names refused, at most 50, an empty list to the Recycle Bin) and the project's command (`project.worktree.<id>` `{ run }`, one line of at most 500 characters, Monolith's own). `session_start` answers `SessionStarted.setup` for a worktree whose setup is due; `shell_open_setup(worktreeId, …)` checks the worktree's trust again, marks it (`worktree.setup.<id>`; `setupStarted` the second time; `noCommand`), and starts the default shell in the chat's folder with the worktree's ports. The marks go with the worktree and the project. `WorktreePlan.run`.
- **Shells** (`shells/setup.rs`, `ShellHost::open_setup`, `PtyConfig.raw_tail`): PowerShell `-NoExit -EncodedCommand`, cmd `/d /s /k "<command>"` as a raw tail, Git Bash `--login -c 'eval "$1"; exec bash --login -i'` with every argument quoted, WSL `--exec sh -lc` (its options unquoted) with `WSLENV` naming the ports. Nothing is typed into the shell.
- **Settings › Projects** (`components/settings/projects/`): Git profile (`ProjectGitCard`, `git-profiles/ProfileSelect`, `lib/git-profiles/projects.svelte.ts` over `git_project_identities`): "Commits" or a row per repository, the compact menu with "Git's own settings", dot and state line, failure with Try again (in the words of 6.19 for its code, as the commit card says it), looking, none, list failed, unreadable repository; while who commits is not read the select waits as the commit chip does (a neutral ring, off, `aria-busy`, which `Pressable` now keeps when it is given). New worktree (`ProjectWorktreeCard`, `CopyFilesDialog`, `RunDialog`, `lib/worktrees/setup.svelte.ts`). Browser profile (R27, `ProjectBrowserCard`). `ForeignFolderRow` under Trust (`git_trusted_folders`, Remove = `git_untrust_folder`).
- **Setup tab**: the start's `setup` goes through `worktrees.setupDue` to `terminal/setup.ts` (SH-4's `openStarted`): "Setup, <project>" opens without the focus; Restart runs the shell again without the command. New worktree dialog: "Runs <command>".
- **Mocks and scenes**: `dev/mocks/worktreeSetup.ts`, the Git mock's project repositories and trusted folders, a chat start that answers `setup`, the pretend shell's `pnpm install`; `scripts/ui/git-profiles.mjs`: `ref:sproj` part (select, ring, row sizes) and 27 scenes (`sproj-*`, `worktree-new-runs`, `worktree-setup-tab`).
- **Docs**: ADR 0013 amended (the setup shell), `design/worktrees.md`, `design/settings.md`.

## How it was checked

After the review fixes of 2026-11-27 (14 findings, all fixed; the two about the worktree card's raw reason by one change):

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed |
| `cargo test -p monolith-desktop --lib` | 609 pass (2 ignored); real cmd and Git Bash run the `&&` setup line, and Windows PowerShell as the user's choice runs it in cmd (no pwsh 7 here); `windows_powershell_does_not_run_a_line_with_and_and` shows 5.1's parser error; new `a_worktree_made_before_the_command_never_runs_it`, `the_marks_go_with_their_worktrees_and_stay_while_the_project_does`, `a_new_worktree_of_a_project_with_a_command_has_its_setup_due` |
| vitest (settings, git-profiles, worktrees, terminal, i18n, dev, stores, git, ui controls) | 39 files, 548 tests; `cards.dom.test.ts` 16 (the waiting and failed select, no line without profiles, one-line details, failure words and busy Try again, no room outside a repository, refusals by code, the field's bound, Remove reads the cards again, the Browser group) |
| Scenes over the dev mocks (Vite 1620) | `ref:sproj`, `sproj-norepo`, `sproj-worktree-loading`, `sproj-worktree-failed`, new `sproj-profiles-waiting`, `sproj-profiles-failed`, `sproj-profiles-empty`, `sproj-many-menu`, `sproj-copy-invalid`; by hand: a 300-character Run on one cut line, 26 patterns in Copy files at 900 x 560 with the field scrolling and the error in view |

After the sync of 2026-11-27 (main 5314e26a, GP-3 ce4db31c):

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed |
| `cargo test -p monolith-desktop -p monolith-pty` | 604 pass (2 ignored) + 57 pass. The pty crate's two 5 MiB flood tests (`output_is_coalesced_and_complete`, not touched here) ran out of their 120 s once while lint, vitest and other slots loaded the machine; alone they passed in 16 s, and the whole crate again |
| `pnpm -C apps/desktop test` | 203 files, 2611 tests; viewers 92; `node --test scripts/*.test.mjs` 79 |
| Scenes over the dev mocks (Vite 1620) | `ref:sproj` and `ref-light:sproj` beside the pictures: as drawn but for the Browser profile card (R27) and Run's mono line (9 below); the 27 `sproj-*`, `worktree-new-runs` and `worktree-setup-tab` run and were looked at |
| Live, dev app with fake-claude (1620, 9312, `Monolith-dev\gp-4` from empty, `FAKE_CLAUDE_AUTH=folder`) | AS-2's Link signed the account in; a scratch repository added and trusted by its first chat; Settings › Projects: Copy files saved (`.worktreeinclude` with the typed comment), Run saved `echo "setup ran" > "set up.txt"`; New worktree said "Copies .env.local" and "Runs …"; Create, and no setup tab while the worktree asked for its trust; after "Trust this folder" one tab "Setup, repo" in Windows PowerShell in the worktree's folder, which held the copied `.env.local` and `set up.txt` ("setup ran"); after a reload and a new message in the same chat no second setup tab. Every process ended after |

When it was built (2026-11-25):

| What | Result |
|---|---|
| `cargo test -p monolith-desktop -p monolith-pty` | 558 + 57 pass (2 ignored); real cmd, Windows PowerShell and Git Bash run a setup with quotes, `&&`, a folder with spaces and `PORT`, stay open, write counter 0 |
| WSL setup test by hand (`--ignored`) | pass after the fix that keeps wsl.exe's options unquoted |
| `worktree_setup` tests | version conflict, comments, CRLF, refusals, empty list, the CLI's own `includes::candidates` copy the saved patterns, trust before setup, once only, ports, default shell, removal |
| `pnpm -C apps/desktop test` | 172 files, 2236 tests; viewers 92; `node --test scripts/*.test.mjs` 79 |
| New vitest | `cards.dom.test.ts` (10: pick = commit button state, failure and Try again, list failure, waiting while not read and off where git cannot read, dialogs only writers, conflict without overwrite, refused pattern, Run, foreign Remove, browser pick), `worktrees/setup.test.ts` (8, incl. source checks: only Run's Save sets the command, the window never passes it), terminal and worktree store tests |
| `check.ps1 -Fast` | 8 passed, 0 failed |
| Scenes, both themes, looked at | `ref:sproj` matches the picture but for the Browser profile card (R27); the rest as drawn or specified |
| Live, dev app with fake-claude (1570, 9307, `Monolith-dev\gp-4`) | a scratch repository: real identity in the select; Copy files wrote `.worktreeinclude` with the comment; an outside change was not overwritten ("The file was changed"); Run saved; `shell_open_setup` refused before the worktree's trust, then cmd ran `echo "setup ran" > "set up.txt" && echo %PORT%>> "set up.txt"` in the worktree (41000), the second call `setupStarted` |

## Deviations

1. `task/gp-3` is merged: the select is built on GP-3's store, ring and menu, and is the commit button's state. GP-3 must land first (gt-2, which it carried, is on main).
2. The core module is `worktree_setup.rs`, not `git_profiles/projects.rs`: it is about worktrees and shells.
3. PowerShell 7 gets `-EncodedCommand`, not `-Command`: no quoting layer between the command and PowerShell. Windows PowerShell 5.1 fails the `&&` test (its parser: "The token '&&' is not a valid statement separator in this version"), so by 6.16's rule it gives way: a setup whose default shell (or the user's choice) is Windows PowerShell runs in PowerShell 7, else in Command Prompt (`shells::setup_kind`, tested by hand-running 5.1 on `&&`). WSL passed its test here and does not give way.
4. The setup shell also gets `PORT` and `MONOLITH_PORT_RANGE` (as chats; WSL through `WSLENV`).
5. `worktree_create` does gain something (6.16 says it gains nothing): it marks a new worktree of a project that has a command (`worktree.setup.<id>` = `"due"`), and only such a worktree runs the setup. By the spec's rule alone (a command and no mark) every older worktree of the project ran the command with its next chat. Where the command went before the worktree's first chat, that chat ends the wait. A setup that did not start is due again.
6. Browser profile is a card of one row under its own group label "Browser", after New worktree (not drawn; without a label it read as part of the Git profile group).
7. The compact menu is 280 wide while a state line shows (230 cuts it). The select's label is weight 400 in a span (the DS outline button is 500).
8. A refused pattern's message is the pattern, so the dialog names it ("Protected file name: .credentials.json").
9. Run's second line is mono as specified (12.5, the line's size); the picture draws it plain. Each second line is one line, cut, with its whole text on hover.
10. The reasons of the New worktree card and its dialogs are in the words of 6.19 by the core's code, as the Git profile card says them (`projects/words.ts`); a code without words shows the core's own line.
11. The commit button's chip (GP-3's `IdentityPicker`) got the same fix as the select: while the list of profiles is on its way a repository with a profile waits, and where the list failed the chip opens on the failure, never on the repository's own settings (whose pick cleared the profile).

## Integration gate on main 9c861235 (FE-2, CH-1, GT-4, FE-4 and AS-3 landed)

`main` landed four times while the gate ran, so it was merged four times: 74d35b4e (FE-2) with no conflict; cc2d8ad7 (CH-1, GT-4) with one, the imports of the Git dev mock (`dev/mocks/git.ts`: GP-4's `ProjectRepo` and GT-4's `MockFiles`, both kept); 16cb2b64 (FE-4) with no conflict; 9c861235 (AS-3) with five, all where AS-3's hand-off and this package's setup both changed the start of a chat:

- `sessions/lifecycle.rs`: `session_start` records the hand-off (`handoff::record_handed_off`), then returns `SessionStarted` with its `setup` as before.
- `runtime/ipc.ts`, `runtime/ports.ts`: `start` takes AS-3's `handoffFrom` and still returns `setup`; the port's comment names both.
- `stores/home.svelte.ts`: AS-3 moved the steps after a start from `start` into `launch` (which the hand-off dialog calls too); the `setupDue` hook moved with them, after `onStarted`, so a chat started by a hand-off in a worktree whose setup is due runs it as any first chat there.
- `bindings.ts`: regenerated from the merged Rust (`handoffFrom` and `SessionStarted` with `setup`). After the other three merges it came out unchanged.

The store migrations (0001, 0003 to 0007) and the ADR numbers have no doubles; no merge brought a dependency. `git grep -i` for the old product name is empty.

| What | Result |
|---|---|
| `check.ps1` (full) on edabe974, main 9c861235 merged | 12 passed, 0 failed, 0 skipped: cargo 2329 tests pass, 10 ignored (`monolith-desktop` 658, 2 ignored); js-test 2876 tests in 233 files, viewers 93 |
| `check.ps1` (full) on the earlier merges | 12 passed before FE-2 and on e7fa506a (CH-1, GT-4); on 217c1146 (FE-2) and 540fdc3e (FE-4) 11 passed and cargo-test failed on one of the load flakes below; `-Only cargo-test` on 217c1146 passed after two more failed runs |
| svelte-check and vitest of `stores`, `worktrees`, `sessions`, `terminal`, `runtime` right after the AS-3 merge | 0 errors; 29 files, 379 tests |

Load flakes, recorded and not changed. None is in code this package changed: its `monolith-pty` change only appends an optional tail, and the command line is the same bytes without one. Each test passed alone three times out of three. The machine ran at 100 % CPU, mostly from other slots' `rustc`:

- `monolith-pty` `output_is_coalesced_and_complete::{inbox,bundled}` ("flood did not finish" after 120 s), in four runs: once in the gate's cargo-test, once in `cargo test --workspace --no-fail-fast`, and in two of three runs of the pair alone, where the two ran at once. Run one after the other they took 4 to 13 s each. Run at once at 47 % CPU they took 6 s. So it is a cliff under load, not a hang.
- `monolith-desktop` `git::tests::ops::programs_of_a_repository_run_once_they_are_allowed`: git could not write `.git/config` ("Permission denied", a Windows lock on the file).
- `monolith-desktop` `git::tests::undo::every_operation_is_taken_back_to_the_byte_and_done_again`: Undo was refused with "this commit is already pushed". `monolith_git::Git::pushed` treats a `for-each-ref --contains` that runs past its 2 s `PUSHED_LIMIT` as pushed, which is safe by design. Alone the test took 145 to 260 s on this machine.
- `monolith-browser` `windows::live::stopping_an_identity_ends_what_is_being_opened` ("its files are free (false, 20 ms)") and `tabs_navigate_hide_and_stop` (a browser process still there): the family GP-3's report lists.

## Not verified

- A setup in Git Bash or WSL in the live app (the live walks ran Windows PowerShell and cmd; Git Bash and WSL ran in the core's tests). The live walk before the review fixes ran its setup in Windows PowerShell with a line without `&&`; that shell now gives way to cmd, which the core's tests run.
- pwsh 7 (not installed here); macOS and Linux (typed errors only); a screen reader.
