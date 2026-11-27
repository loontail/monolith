# GP-3: Settings › Git profiles and the commit picker (report)

Date: 2026-11-25, synced 2026-11-26. Branch `task/gp-3`, built on `main` at 838fa2db (gp-1, bp-1, ds-3) with `task/as-1` and `task/gt-2` merged before they landed; now on `main` at 6f3a5dce (as-1, gt-2, gp-2 and the rest landed), with the faces on GP-2's host commands (see "Sync"). Spec: [git-profiles.md](../design/redesign/git-profiles.md) 2.0-2.4, 2.8, 2.9, 5.1-5.3; plan R12, R20, R27.

## What is built

- **Store** (`lib/git-profiles/`): `port.ts` (bindings behind `useGitProfilesPort`), `contract.ts`, `model.ts` (letters, whose an address is, chip and menu rows, addresses, commit e-mails, fields, words of every 6.19 code), `store.svelte.ts` (one read that follows `git-profiles-changed` and a swapped port, a pick shown at once and taken back with its reason, then read again; dialogs; host checks at most every 5 minutes), `signin.svelte.ts` (the Connect dialog's steps), `commands.ts` (Search).
- **Settings › Git profiles** (`components/git-profiles/`): list (marks 28, New profile hidden at 20), head (ring 44, Rename, Remove…, F2), Author (Name and Email edited in their rows, Sign commits, Signing key with SSH and GPG groups, New SSH key, Copy public key), the pending line with a reason per name and Try again, Hosts (rows of 59, one open: Sign in with, Account, Commit email with Other…, Key, Sign in again, Check, Replace token, Disconnect), states (import, none, not read, Git missing, signed out, unreachable, checking). Dialogs: New profile, Remove (sign-out row), Disconnect (three texts), New SSH key, Connect a host (grid, address rules, token, key, account, code, which account, host key, other account, failure with "Use an access token" or "Use a code instead"; over Settings and over the window).
- **Commit picker** in GT-2's `CommitBlock` (Git tab and Changes panel): chip 26, menu 322 with rows 57, own and none states (Commit off), dot for changed or not written, red line for a sign-in, failure line with Try again. OpStrip's Choose opens it, Sign in and Connect open Connect a host for the repository's profile.
- **AuthorMark** in the graph and the commit (a profile's ring for its addresses); `AuthorRing` and `git/authors.ts` removed. Search: Add a Git profile, each profile by its name (`Command.params`).
- **Hosts, sign-ins and keys on GP-2's commands** (the sync): the live port calls the 14 generated commands, sign-in events come on a channel, flow ids are numbers; `contract.ts` takes every type from the bindings. Disconnect asks `git_host_disconnect_plan` and shows its sentence (the button waits for it); Remove offers to sign out of the addresses `RemovePlan.signOut` lists; a host's commit e-mails are the core's `commitEmails` (the UI no longer works out no-reply addresses); signing keys carry `current`, `obvious` and `settings` (switching on uses the key signed with before or the one obvious key, else the menu opens; Copy public key only for an SSH key of the folder); "Default key" of an SSH host is an empty `keyId` (core: the key goes, SSH chooses); "New SSH key" passes the profile, whose e-mail becomes the key's comment; a repository's "Sign in" signs in again to a host the profile has (address compared case aside), with `method` when one is asked for, else connects; "Connect" of an unknown host key (`step: hostKey`) starts the SSH check at once and stops at the host key, for a new host or one that signs in with a key (another way is only offered); the address's ways to sign in are read 300 ms after the typing pauses, and why they cannot be read stands under the address. Every refusal is said with `refusalText` (6.19 words filled with the address and the first line of the core's message; words for GP-2's codes `methodUnavailable`, `accountUnknown`, `keyInAgent`, `keyNeeded`, `keyNameInvalid`, `sshFailed`, `sshUnchecked`, `profileGone`, `signOutFailed`, `otherAccount`, a gone item, and `repoUnknown` in a sign-in).
- **Small additions to shared parts**: `MasterDetail` `mark` (as AS-2 has it) and `add.hidden`; `DetailHead` `menuLabel`, and its rename field takes the focus; `SettingRow` `tight`; `SettingsFocus.dialog` gains `newGitProfile`, `connectHost`; profiles are read at start.
- **Mocks and scenes**: `dev/mocks/gitProfiles.ts` (the pictures' three profiles; 19 flags), the Git mock's repositories carry profiles; `scripts/ui/git-profiles.mjs`: `ref:sgp`, `ref:shost`, `ref:gitm` (which now drafts and opens the menu) and 46 state and key scenes.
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

1. (Resolved in the sync.) Hosts, signing and keys were written against 6.17 before GP-2 landed; they now run on its commands, and `hosts: null`, the flag `git-profiles-nohosts`, the scene `sgp-nohosts`, the code `notBuilt` and the UI's no-reply addresses are gone.
2. Connect a host: "Sign in with" is the card row of spec 2.2 (since the review). Every computer has more than one way to sign in to gitlab.com (Credential Manager, SSH key, token), so the drawn state `ref:shost` has that row under Address and is 413 high, not the picture's 364; the picture draws a computer with one way. The lead may want the picture updated.
3. The machine profile shows "Signing key" only once Monolith chose one (it signs with the key of the user's Git settings): the picture has no such row.
4. 2.6, 2.7 (browser) and the store's `profileOfProject`, `profileOfHost`, `retire` are void (R27). `ProfileSelect` and the Projects cards are GP-4's.
5. Flags `git-identity-own|none|drift` (spec: `git-own|none|drift`; `git-none` is GT-2's). Input fields are the DS's 30 and 32 px (drawn 28 and 32). The open host row's menus and the signing key's are 322 wide (since the review); the Connect dialog's selects keep their own width (the spec gives none).
6. The first commit (e8953b69) also carries the removal of `AuthorRing` and `git/authors.ts`, staged before it.
7. The commit chip in the `none` state may be 200 wide (spec 170): "Choose a Git profile" needs 115 px of words and is never cut. An identity not read yet shows a neutral ring without words and the chip is off (spec silent).
8. "Published by {host}" names GitHub, GitLab, Bitbucket and Azure DevOps by the grid's words; Codeberg, the fifth host whose keys the core pins, is named by its address (`codeberg.org`), as no word of 2.9 is its name.

## Sync (2026-11-26)

- `main` merged at 6f3a5dce (only GT-2's status line since the merge before; no conflict). The work a stopped agent had stashed (GP-2's commands wired into the faces) was taken back and finished: the dev mocks speak GP-2's shapes (numbered flows, Sign in again with its request, the Disconnect plan, signing keys with `current` and `obvious` by the core's rule, keys made for a profile, `RemovePlan.signOut`), the tests follow them, and the mocks' SSH key paths were broken template literals (`C:Users<user>.ssh${name}`), now `C:\Users\<user>\.ssh\<name>`.
- Core (GP-2's `git_host_update`): an empty `keyId` gives an SSH host back to the key SSH chooses (test `an_ssh_host_goes_back_to_the_key_ssh_chooses`); bindings regenerated (one doc line).
- New tests: model (the core's commit e-mails, `hostKeys`, `sshKeyDetail`, words of GP-2's codes, `refusalText`), flow (sign in again with its request, another way with a token, the SSH key kept, the default way, the typing pause and refused options, the host-key start for a new and a known host), store (Sign in over the window, the Disconnect plan and a dialog closed meanwhile, disconnect, a key for a profile), DOM (Disconnect's sentence from the plan, Remove's sign-out row).

| What | Result |
|---|---|
| `ref:` and `ref-light:` sgp, shost, gitm, gitr with `--against` (Vite on 1540, dev mocks) | match the pictures as before (looked at) |
| 46 state scenes `sgp-*`, `shost-*`, `gitm-*`, `git-profiles-search` | all captured, no console error; disconnect, remove, signing, keys and sign in again looked at |
| vitest of the area (model, store, flow, DOM, settings sections) | pass |
| `cargo test -p monolith-desktop --lib git_profiles` | 45 pass (host tests 17) |
| `pnpm -C apps/desktop test` | 187 files, 2398 tests pass; viewers 6 files, 92 pass |
| `cargo test -p monolith-desktop` | 579 pass, 1 ignored |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| after `main` 93e93169 (FE-1) merged: one conflict, the dev mock areas (both stay after git); bindings regenerated, unchanged | `check.ps1 -Fast` 8 passed; `pnpm -C apps/desktop test` 195 files, 2482 tests and 92 pass; `cargo test -p monolith-desktop` 576 pass, 1 ignored |

## Review fixes (2026-11-26)

Independent reviewers found 27 problems on `task/gp-3`; each was checked against the code, the core and the pictures, and fixed (none rejected; two were the same finding).

- Sign-in: Cancel or Esc while a sign-in starts ends it once the core gives its id (`port.cancel`); a dialog opened anew hears nothing of an earlier sign-in, and options read for a closed dialog start nothing.
- A host row's "Sign in with" no longer calls `git_host_update { method }` (which ends the sign-in at once): it opens "Sign in to {name}" on that way (`AgainRequest.method`), so the old sign-in stays until the new one is made. The dev mock's `update` signs a host out when its way changes, as the core does.
- Every open host row has "Commit email"; an SSH-key host also "Key" (spec order). Its menus and the signing key's are 322 wide (Select's new `menuWidth`).
- Addresses follow the core's `host_address` (scp form on any tile, users only for SSH, `<org>.visualstudio.com`, ports as `u16`, the core's own test cases); the Azure start `dev.azure.com/` is not an error; a repository's "Sign in" passes the remote's whole address and is "Sign in to {name}" without the grid, the address fixed, an unknown https host as `https`.
- OpStrip read the action after it had turned into "Try again", so "Connect" of an unknown host key never started at the key; it now keeps the pressed action.
- `git-profiles-changed` reads again every repository the window shows (newest answer kept); the repository menu's sign-in line reads through the same identities.
- Menu rows and a pick carry the e-mail of that profile's host on the push remote; a pick's failure is said with the 6.19 words; an identity not read yet is `unknown`, not "Choose a Git profile".
- Faces: the host key whole on its own line, "Published by" the host whose key it is; no "The code to enter" label (key removed); "Sign in with" a card row; Key and Account selects at their own width; switching signing on says why keys cannot be read, Esc gives the focus back to the switch; the drift dot 7 px at the ring's top right; the Author card's line under Name; host rows' second line at 1.4; the head's gap 8; "New profile" in the nav colour; the chip at rest under its open menu and never cutting "Choose a Git profile"; without Git the words in the error colour and hosts shut.
- New scenes: `shost-checking`, `shost-hostkey-codeberg`, `sgp-signing-esc`, `gitm-busy`, `gitr-signin`, `gitr-hostkey`.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 195 files, 2494 tests pass; viewers 6 files, 92 pass |
| `cargo test -p monolith-desktop --lib git_profiles`; `-p monolith-core --lib git_profile` | 45 pass; 6 pass |
| after `main` 67c3dfa7 (SH-3) merged: CommandPalette.svelte goes as on main; `shell/commands.ts` keeps `Command.params` and `commandLabel`, which SH-3's SearchList now ranks and shows commands by (`matchesCommand` goes); bindings regenerated, unchanged | `pnpm -C apps/desktop test` 199 files, 2566 tests and 92 pass; `cargo test -p monolith-desktop --lib git_profiles` 45 pass; `git-profiles-search`, `gitr-signin`, `ref:sgp`, `gitm-pick` captured and looked at; `check.ps1 -Fast` 8 passed, 0 failed, 0 skipped |
| 185 scenes over Vite on 1540 (`sgp-*`, `shost-*`, `gitm-*`, `gitr-*`, `ref:`/`ref-light:` of every Settings screen and gitm, gitr, AS-1's `settings-*`) | all captured; `settings-project-menu-light` timed out once and passed when run again; new and changed ones looked at |

## Review fixes checked again (2026-11-27)

The fixer of the 27 findings was stopped after its commits (58082f3a, 1c756a4b, 54a7da30, 78e316ce); its last change, the pointer off the chip in the `gitm` scenes, is committed. Each finding was checked again against the code, the core and the captures: all 27 hold as fixed, none rejected. "Sign in with" in Connect a host stays the card row of 2.2 (deviation 2): the lead may rule on the picture.

- On the way: a repository's "Sign in" and "Connect" took the remote's URL as it was and called a host of no known kind `https`, so an SSH remote on such a host became an https sign-in (no key, never the host-key step), and an Azure DevOps remote over SSH (`git@ssh.dev.azure.com:v3/<org>/…`) or git's `host:path` form were "Not an address". `remoteHost` (model) reads a remote as monolith-git's `RemoteHost::of` does; a remote over SSH starts the dialog on an SSH key (a way asked for, such as `hostScope`'s token, still wins).

| What | Result |
|---|---|
| `main` 5314e26a merged (STATUS only) | no conflict |
| vitest: `git-profiles`, `components/git-profiles`, `components/settings`, `lib/git` | 16 files, 199 pass |
| `cargo test -p monolith-desktop --lib git_profiles`; `-p monolith-core --lib git_profile` | 45 pass; 6 pass |
| 56 scenes over Vite on 1540: `ref:`/`ref-light:sgp`, `ref:shost`, `ref:gitm`, `ref:gitr` (`--against`), `sgp-*`, `shost-*`, `gitm-*`, `gitr-*`; `gitr-*` and `shost-again` again after the fix | all captured, no console error but Vite's blocked HMR socket; the findings' states looked at |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |

## Integration gate (2026-11-27)

`main` a3a44263 (GT-3) merged without a conflict: `git_profiles/hosts.rs` and `host_tests.rs`, the Git dev mock, `projects.svelte.ts`, `bindings.ts` and `scripts/ui/git.mjs` merged on their own. `bindings.ts` is current (regenerated, unchanged); no migration or ADR number is shared; `git grep -i` for the old product name is empty. GT-3 touched the same crate and components, so the full gate ran.

| What | Result |
|---|---|
| `check.ps1` (full) | 11 PASS (fmt, clippy, deny, lint, svelte-check, js-test with 204 files and 2601 tests plus the viewers' 92, script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate with claude 2.1.331); cargo-test FAIL, the load flake below |
| `cargo test --workspace --no-fail-fast` | 2244 pass, 9 ignored; one target failed, `monolith-browser`'s lib (3 live tests); `monolith-desktop` 618 pass, 1 ignored |
| `cargo test -p monolith-browser` alone | 112 pass, 3 ignored |
| `check.ps1 -Only cargo-test`, two reruns | FAIL both times, each on other live tests of `monolith-browser` |
| 13 scenes over `--launch=build`: `ref:sgp`, `ref:gitm`, `ref:gitr`, `sgp-open`, `gitm-pick`, `gitm-signin`, `gitm-drift`, `gitr-signin`, `gitr-hostkey`, `git-profiles-search`, GT-3's `git-prs-signin`, `git-prs-scope`, `git-prompt-passphrase` | all captured; the only console line is the dev build's `history.replaceState` warning |

The load flake, recorded and not changed (the family GT-3, BP-1, BR-2, CT-3, FE-1 and SH-4 list), on a machine at 100 % CPU with other builds: `monolith-browser`'s live `stopping_an_identity_ends_what_is_being_opened` and `choices_reach_what_is_being_opened` (an open right after a stop got `0x800700AA` busy), `a_clear_has_the_folder_alone` and `the_browser_ends_with_a_crashed_app` (the folder still held), `tabs_navigate_hide_and_stop` (a browser process still there). This branch changes nothing under `crates/` (`git diff main` there is empty). Each passed alone, the two busy ones three times out of three after a first failure, and the crate passed whole.

## Not verified

- Any of it against the real core's host commands (GP-2), GCM, gh, glab, ssh or gpg.
- A screen reader, forced colours, 200 % scaling.

## Follow-ups

- GT-3 (landed): the Pull requests group's "Sign in to {host}" row, also when its sign-in cannot list them, opens Settings (`RefsColumn.svelte`, `ui.openSettings()`), not Connect a host as `gitProfiles.signIn(profile, { address, method: 'token' })`, which the store and the dialog take.
- GP-4: `ProfileSelect` and the Projects cards (section 2.5).
- The faces have not run against the real core's host commands in a dev app with the fake tools; GP-2's tests cover the core.
- GT-2: an auth failure of a repository whose identity has no remote reads "Sam Reed is not signed in to The host." (`git.fail.theHost` mid-sentence); the Git mock's identities have `remote: null`, so `gitr-signin` shows it.
- DS: `ProfileRing` draws 18 px letters at 44 (design-system.md 2.10); the head ring of the picture `sgp` has 12 px letters (mock.css `.gpv`).
