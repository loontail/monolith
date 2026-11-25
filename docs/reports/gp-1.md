# GP-1: Git profiles, identity core (report)

Date: 2026-11-25. Branch `task/gp-1`, with `main` (b79d66a9: gt-1a and SH-1 landed, R28) merged; gt-1a's last two commits (the pipes' time, the worktree tests on the app's launcher) needed no change here. Spec: [git-profiles.md](../design/redesign/git-profiles.md) 6.1-6.8, 6.14, 6.18, import; [git.md](../design/redesign/git.md) 6.2, 6.3; plan R7, R7a, R12, R27 (6.15 is void). Decision: [ADR 0029](../adr/0029-git-profiles-one-identity-per-repository.md).

## Built

- **Core, store:** profile, host, assignment types; `ToolEnv`; redaction of `Basic`, host tokens; `git_profiles`, `git_hosts`, `git_repos` (`0006_git_profiles.sql`).
- **monolith-git:** `settings_file` (keys into a repository's own settings and back, byte for byte, under `config.lock`), `keys` (table 6.5), `identity` (what the app's own runs get; `ProcessIdentities` is wired into `GitState::write`), `risky` (6.8), `hosts`, `tools`, additions to `config`, `discover`, `invocation`, `errors` (why a signature failed).
- **Desktop `git_profiles/`:** list, create, update, retry, remove with its plan; `git_identity`, `git_identity_set`, `git_project_identities`; `RepoView.identity`; event `GitProfilesChanged`; the one import; first commit or network run of a matched profile that signs in by itself; submodules follow; drift, pending, and what the end of the app cut off.
- **Chats and terminals (6.14):** `GH_CONFIG_DIR`, `GLAB_CONFIG_DIR`, four names removed; `follow_tool_env` ends idle chats a click changed this for.
- **Browser (6.15):** nothing. What was built of it was taken out again when R27 came (bb7d7982, fae01471); the browser's files are BR-1's, unchanged.
- **Fakes:** `crates/fake-git-tools` (`fake-gcm`); `MONOLITH_DEV_GIT_TOOLS` in `clean-env.ps1`; fake-claude logs the two folders.
- **Docs:** ADR 0029; brief (C2, C12, 6.4, 9.4, App. B.3), ADR 0003 (T48-T53), ADR 0013, session-runtime, portability.

## Acceptance

| Line | Evidence |
|---|---|
| A pick writes exactly the keys of 6.5; undo gives the same bytes | `keys` tables; `settings_file` tests (comments, hand-written layout, several values, bytes that are no text); desktop `git_profiles/tests.rs` |
| Two worktrees and a submodule follow | `git_profiles/tests.rs` |
| The app's commit has author and committer against settings and `GIT_AUTHOR_EMAIL`; `git.exe` alone too | `identity` and `git_profiles` tests with the user's git; live |
| Planted helper, GPG and SSH programs never run before they are accepted | `identity`, `risky` tests with a real git |
| A global `gh auth git-credential` is never reached in own mode | `identity` tests; `fake-git-tools/tests/manager.rs` |
| First start: one profile, nothing written | import test (snapshot of home and `.git` before and after); live |
| Locked and read-only settings: typed error and pending row | `settings_file`, `git_profiles` tests; live |
| A chat and a shell show exactly 6.14 | `runtime-tests/structured_tool_env.rs`, `shells/tests.rs`; shell also live |

## Checked

- After the review fixes: `check.ps1 -Fast`: all PASS (fmt and clippy again on the last commit). `cargo test`: core 39, store 47, git 216, desktop 448, fake-git-tools 3. Vitest: the mocks' registry, the sidebar's state, identity (28). `bindings.ts` regenerated: one comment. Each new test was run against the code before its fix (or a mutation of it) and failed there.
- After the last merge: `check.ps1 -Fast`: all PASS; `-Only script-test`: PASS. `cargo test`: core 39, store 47, git 212, adapter 321 and its integration tests, desktop 441, fake-git-tools 3, fake-claude, all runtime-tests. `pnpm -C apps/desktop test`: 1771 and 92. `bindings.ts` regenerated: no change. Before it: `-Only deny`: PASS. The old product name: no hit. `buffer.test.ts` ("Save and quit" gives up) failed once in one full run under load before gt-1a's cbcbc1b0 was merged, and not since.
- Dev app with the fakes (ports 1530 and 9303, two runs): import; pick; commits by the app and by `git.exe`; drift; a held `config.lock`, pending, retry; update; remove; a shell's environment. No secret in database and logs. Stopped, its data deleted.

## Deviations

- Settings are edited as a copy by the user's git and swapped under git's lock, not key by key in place; extra fields `next`, `lines`. A UNC repository gets no signing keys; a helper line with a password is left in place.
- `ProcessUse::Commit` added: only what makes a commit is refused `noIdentity`. `ProcessIdentities::process` takes the `Git`; `GitState::write` takes the use.
- Own mode: not the machine profile and at least one host row (also signed out). `credential.namespace` is written for every such profile. An SSH remote counts as connected with an SSH key only.
- `git_profile_remove` has no `signOut` and its plan none: GP-2 adds both with the sign-outs. The failure classes stay in gt-1a's `errors.rs`, extended.
- Repositories only seen are written on an edit of a profile only while they still have the old address and sign as the profile does (an edit of the author never turns signing on or off where nobody gave the profile).
- Debug builds never start the real Git Credential Manager; `MONOLITH_DEV_GIT_TOOLS` also isolates git's settings. The switch is documented in `clean-env.ps1`, CLAUDE.md is untouched.
- After gt-1a's second review: paths stored by a profile are looked at for links to other computers before they are opened; `risky` values whose bytes are no text are never accepted; on the list also `curloptResolve`, `sslCert`, `sslKey`.
- After the review of this branch:
  - "Git's own settings" is kept as a row of a fifth state, `own` (6.3 names four): nothing gives such a repository a profile by its e-mail, `source` is `own`, and only a pick changes it. A project's end leaves the choice, like what was written.
  - A row whose write the end of the app cut off is listed as waiting only where the settings lack it, with the code `notWritten`; `git_profiles_list` takes the `GitView` for that. A waiting row without a reason is `notWritten` too.
  - The storing helper of a token host without Git Credential Manager comes from the system and global settings only. `commit.gpgsign=false` is still always written for a profile with signing off (6.5: a later global `true` must not sign for it); the import gives an included file's profile the signing git applies there instead.
  - A write of `ProcessUse::Write` runs as git's own where git cannot read the checkout (a pruned worktree); commits and network runs are still refused.
  - Remote hosts and Azure organizations with control, space, quote or bidirectional characters, or a leading `-`, are no hosts. A profile's run pins the user's `GIT_SSH_VARIANT` as `ssh.variant`.

## Not verified

- The real Git Credential Manager, gh, glab, SSH agents, GPG. A repository on a share or in WSL; another Windows user's sandbox; macOS, Linux.
- A chat's environment in the running app (tests only). The link test of `settings_file` needs the right to make symbolic links, which this machine does not give.

## Follow-ups

- gt-1b, gt-3: `Config::risky` (accept by key and `sha`, in `git_folders.programs`), `push_plan`, `note_failure`, `note_success`, `for_new_repo`; a handler that may assign calls `live.chat.follow_tool_env`. GT-3 replaces `git-askpass` with `monolith-askpass`.
- gp-2: `signOut`; host commands call `follow_tool_env`. gp-3: re-read `git_identity` after a failed pick. CH-4: `GitIdentities::for_folder` for the resume command. Installer: a note about the keys left in repositories.

## Integration

- `main` 664ff14d (bp-1 landed) merged. Conflicts: `ids.rs` (`GitHostId` and `BrowserProfileId` both kept, both from `short_id`), the table list and the store's table test (`0006_git_profiles.sql` stays, bp-1 holds `0007_browser_profiles.sql`; no number taken twice), the event list of `bindings.ts` (regenerated: both events). No ADR number clash (0029 is this package's). bp-1's browser has no word of Git profiles left, so the follow-up for it is gone.
- Full `check.ps1` after the merge: 11 PASS, cargo-test FAIL on a `monolith-browser` live test under load (CPU at 99 % on the shared machine): `identities_are_apart_and_wiped_at_exit` (`Os("0x800700AA")`, resource busy), then on a rerun of the step `a_clear_has_the_folder_alone` ("its files are free" within 8 s), the family bp-1 lists. Each passed alone three times; no test was changed. The next `-Only cargo-test`: PASS (471 s; core 42, store 51, git 216, browser 87, desktop 454). Vitest 1995 and 92.
