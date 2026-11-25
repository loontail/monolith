# GP-4: Settings › Projects, the cards Git profile and New worktree (report)

Date: 2026-11-25. Branch `task/gp-4` on `main` (032d3492: gt-1b landed) with `task/as-4` (34a8b577), `task/sh-4` (d98b9d4e) and `task/gp-3` (010b091c, which carries `task/gt-2`) merged; none of them is on main yet. Spec: [git-profiles.md](../design/redesign/git-profiles.md) 2.5, 6.16, 8 (GP-4); plan R17, R19, R25, R27.

## What is built

- **Core** (`worktree_setup.rs`): `project_worktree_get/set`: the patterns of `.worktreeinclude` at the project's checkout root through the workspace service (version-checked, comments and line breaks kept, absolute, `..` and §3.2 names refused, at most 50, an empty list to the Recycle Bin) and the project's command (`project.worktree.<id>` `{ run }`, one line of at most 500 characters, Monolith's own). `session_start` answers `SessionStarted.setup` for a worktree whose setup is due; `shell_open_setup(worktreeId, …)` checks the worktree's trust again, marks it (`worktree.setup.<id>`; `setupStarted` the second time; `noCommand`), and starts the default shell in the chat's folder with the worktree's ports. The marks go with the worktree and the project. `WorktreePlan.run`.
- **Shells** (`shells/setup.rs`, `ShellHost::open_setup`, `PtyConfig.raw_tail`): PowerShell `-NoExit -EncodedCommand`, cmd `/d /s /k "<command>"` as a raw tail, Git Bash `--login -c 'eval "$1"; exec bash --login -i'` with every argument quoted, WSL `--exec sh -lc` (its options unquoted) with `WSLENV` naming the ports. Nothing is typed into the shell.
- **Settings › Projects** (`components/settings/projects/`): Git profile (`ProjectGitCard`, `git-profiles/ProfileSelect`, `lib/git-profiles/projects.svelte.ts` over `git_project_identities`): "Commits" or a row per repository, the compact menu with "Git's own settings", dot and state line, failure with Try again, looking, none, list failed, unreadable repository. New worktree (`ProjectWorktreeCard`, `CopyFilesDialog`, `RunDialog`, `lib/worktrees/setup.svelte.ts`). Browser profile (R27, `ProjectBrowserCard`). `ForeignFolderRow` under Trust (`git_trusted_folders`, Remove = `git_untrust_folder`).
- **Setup tab**: the start's `setup` goes through `worktrees.setupDue` to `terminal/setup.ts` (SH-4's `openStarted`): "Setup, <project>" opens without the focus; Restart runs the shell again without the command. New worktree dialog: "Runs <command>".
- **Mocks and scenes**: `dev/mocks/worktreeSetup.ts`, the Git mock's project repositories and trusted folders, a chat start that answers `setup`, the pretend shell's `pnpm install`; `scripts/ui/git-profiles.mjs`: `ref:sproj` part (select, ring, row sizes) and 27 scenes (`sproj-*`, `worktree-new-runs`, `worktree-setup-tab`).
- **Docs**: ADR 0013 amended (the setup shell), `design/worktrees.md`, `design/settings.md`.

## How it was checked

| What | Result |
|---|---|
| `cargo test -p monolith-desktop -p monolith-pty` | 558 + 57 pass (2 ignored); real cmd, Windows PowerShell and Git Bash run a setup with quotes, `&&`, a folder with spaces and `PORT`, stay open, write counter 0 |
| WSL setup test by hand (`--ignored`) | pass after the fix that keeps wsl.exe's options unquoted |
| `worktree_setup` tests | version conflict, comments, CRLF, refusals, empty list, the CLI's own `includes::candidates` copy the saved patterns, trust before setup, once only, ports, default shell, removal |
| `pnpm -C apps/desktop test` | 172 files, 2236 tests; viewers 92; `node --test scripts/*.test.mjs` 79 |
| New vitest | `cards.dom.test.ts` (9: pick = commit button state, failure and Try again, list failure, dialogs only writers, conflict without overwrite, refused pattern, Run, foreign Remove, browser pick), `worktrees/setup.test.ts` (8, incl. source checks: only Run's Save sets the command, the window never passes it), terminal and worktree store tests |
| `check.ps1 -Fast` | 8 passed, 0 failed |
| Scenes, both themes, looked at | `ref:sproj` matches the picture but for the Browser profile card (R27); the rest as drawn or specified |
| Live, dev app with fake-claude (1570, 9307, `Monolith-dev\gp-4`) | a scratch repository: real identity in the select; Copy files wrote `.worktreeinclude` with the comment; an outside change was not overwritten ("The file was changed"); Run saved; `shell_open_setup` refused before the worktree's trust, then cmd ran `echo "setup ran" > "set up.txt" && echo %PORT%>> "set up.txt"` in the worktree (41000), the second call `setupStarted` |

## Deviations

1. `task/gp-3` (with `task/gt-2`) is merged: the select is built on GP-3's store, ring and menu, and is the commit button's state. They must land first. Merging main then joined gt-1b into gt-2's frontend (`worktree_create` with repo, branch kind and hook shas).
2. The core module is `worktree_setup.rs`, not `git_profiles/projects.rs`: it is about worktrees and shells.
3. PowerShell gets `-EncodedCommand`, not `-Command`: no quoting layer between the command and PowerShell. WSL passed its test here and does not give way.
4. The setup shell also gets `PORT` and `MONOLITH_PORT_RANGE` (as chats; WSL through `WSLENV`).
5. A setup is due by the spec's rule (a command and no mark), so also for a later chat of a worktree made before Run was set. A setup that did not start may be asked again.
6. Browser profile is a card of one row without a group label, after New worktree (not drawn).
7. The compact menu is 280 wide while a state line shows (230 cuts it). The select's label is weight 400 in a span (the DS outline button is 500).
8. A refused pattern's message is the pattern, so the dialog names it ("Protected file name: .credentials.json").
9. Run's second line is mono as specified; the picture draws it plain.

## Not verified

- A real chat start answering `setup` in the live app (no signed-in account in the dev data root); the mocks' walk and the unit tests cover it.
- pwsh 7 (not installed here); macOS and Linux (typed errors only); a screen reader.
