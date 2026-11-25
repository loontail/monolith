# GP-3: Settings › Git profiles and the commit picker (report)

Date: 2026-11-25. Branch `task/gp-3` on `main` (838fa2db: gp-1, bp-1, ds-3 landed), with `task/as-1` (5772fd95) and `task/gt-2` (89f7e682) merged, which are not on main yet. Spec: [git-profiles.md](../design/redesign/git-profiles.md) 2.0-2.4, 2.8, 2.9, 5.1-5.3; plan R12, R20, R27.

## What is built

- **Store** (`lib/git-profiles/`): `port.ts` (bindings behind `useGitProfilesPort`), `contract.ts`, `model.ts` (letters, whose an address is, chip and menu rows, addresses, commit e-mails, fields, words of every 6.19 code), `store.svelte.ts` (one read that follows `git-profiles-changed` and a swapped port, a pick shown at once and taken back with its reason, then read again; dialogs; host checks at most every 5 minutes), `signin.svelte.ts` (the Connect dialog's steps), `commands.ts` (Search).
- **Settings › Git profiles** (`components/git-profiles/`): list (marks 28, New profile hidden at 20), head (ring 44, Rename, Remove…, F2), Author (Name and Email edited in their rows, Sign commits, Signing key with SSH and GPG groups, New SSH key, Copy public key), the pending line with a reason per name and Try again, Hosts (rows of 59, one open: Sign in with, Account, Commit email with Other…, Key, Sign in again, Check, Replace token, Disconnect), states (import, none, not read, Git missing, signed out, unreachable, checking). Dialogs: New profile, Remove (sign-out row), Disconnect (three texts), New SSH key, Connect a host (grid, address rules, token, key, account, code, which account, host key, other account, failure with "Use an access token" or "Use a code instead"; over Settings and over the window).
- **Commit picker** in GT-2's `CommitBlock` (Git tab and Changes panel): chip 26, menu 322 with rows 57, own and none states (Commit off), dot for changed or not written, red line for a sign-in, failure line with Try again. OpStrip's Choose opens it, Sign in and Connect open Connect a host for the repository's profile.
- **AuthorMark** in the graph and the commit (a profile's ring for its addresses); `AuthorRing` and `git/authors.ts` removed. Search: Add a Git profile, each profile by its name (`Command.params`).
- **Small additions to shared parts**: `MasterDetail` `mark` (as AS-2 has it) and `add.hidden`; `DetailHead` `menuLabel`, and its rename field takes the focus; `SettingRow` `tight`; `SettingsFocus.dialog` gains `newGitProfile`, `connectHost`; profiles are read at start.
- **Mocks and scenes**: `dev/mocks/gitProfiles.ts` (the pictures' three profiles; 20 flags), the Git mock's repositories carry profiles; `scripts/ui/git-profiles.mjs`: `ref:sgp`, `ref:shost`, `ref:gitm` (which now drafts and opens the menu) and 47 state and key scenes.
- **On the way**: AS-1's new settings read-again effect moved into SH-2's `shell/AppShell.svelte` at the merge; GT-2's `git-file` sizes measure DS-3's FileRow as it landed on main (its 13 px are the button's); AS-1's `settings-keys` checks the focused element, not its words (a running agent row counts seconds).

## How it was checked

| What | Result |
|---|---|
| `ref:` and `ref-light:` sgp, shost, gitm, gitr, compared with the pictures (`--against`) | pass; sizes: list 224, rows 48 and 59, card 530, rings 44/28/20, dialog 520 × 364, tiles 48, menu 322, rows 57, chip 26 |
| `sgp-*`, `shost-*`, `gitm-*`, `git-profiles-search` (states, dialogs, keys) | pass, looked at |
| GT-2's `git-*` and `ref:git*`, `ref:ch*`, AS-1's `settings-*` and `ref:s*` after the merges | pass (after the two scene fixes above) |
| vitest: model 18, store 11, flow 10, DOM of page and picker 9 | pass |
| `pnpm -C apps/desktop test` after the last merge | 165 files, 2136 tests pass |
| `check.ps1 -Fast` after the last merge | 8 passed, 0 failed, 0 skipped |
| `node --test scripts/*.test.mjs`; `cargo test -p monolith-desktop` | 78 pass, 0 fail; 468 pass, 0 fail |
| bindings regenerated after each merge | no change |

## Deviations

1. Hosts, signing and keys are GP-2's commands, which are not in the bindings: their shapes are in `contract.ts` from 6.17, the live port has `hosts: null`, and the page then shows no Hosts card and no Sign commits (scene `sgp-nohosts`); a repository's Sign in opens the profile's page. The mocks have them all.
2. Connect a host: "Sign in with" is a select at the left of the foot, not a card row, so the drawn state keeps its 364 px with the methods a real computer has.
3. The machine profile shows "Signing key" only once Monolith chose one (it signs with the key of the user's Git settings): the picture has no such row.
4. 2.6, 2.7 (browser) and the store's `profileOfProject`, `profileOfHost`, `retire` are void (R27). `ProfileSelect` and the Projects cards are GP-4's.
5. Flags `git-identity-own|none|drift` (spec: `git-own|none|drift`; `git-none` is GT-2's). Input fields are the DS's 30 and 32 px (drawn 28 and 32). Select menus have their own width (drawn 322).
6. The first commit (e8953b69) also carries the removal of `AuthorRing` and `git/authors.ts`, staged before it.

## Not verified

- Any of it against the real core's host commands (GP-2), GCM, gh, glab, ssh or gpg.
- A screen reader, forced colours, 200 % scaling.

## Follow-ups

- GP-2: give `livePort.hosts` the generated commands and take the types of `contract.ts` (6.17 shapes, plus `device` and `account`) from the bindings; `git_profile_remove` with `signOut`.
- SH-3: Search renders `t(command.label, command.params)` (one profile per row); GT-2 on main: the `git-file` sizes as here.
- AS-4: `settings.projects.rulesNote` and `ProjectsSection` (section 3 of the spec).
