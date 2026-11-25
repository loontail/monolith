# GP-2: Git hosts, sign-ins, keys, signing (report)

Date: 2026-11-25. Branch `task/gp-2` with `main` at 2aaf6e1b (gp-1, ds-3, bp-1 landed). Spec: [git-profiles.md](../design/redesign/git-profiles.md) 6.9-6.13, 6.17 (host and key commands), 6.20; plan R1, R7, R7a, R12, R20, R27. Decision: [ADR 0029](../adr/0029-git-profiles-one-identity-per-repository.md); threats T54-T57 in [ADR 0003](../adr/0003-threat-model.md).

## Built

- **monolith-core:** `net::banned_host` (moved from the language-server manager, which re-exports it), `host_address`, `token_page`, `keys_page`, `HostUser`, `clean_name`, `GitHost.account_email`; `redact` masks `password=`.
- **monolith-git:** `credential` (`Secret`, git's credential protocol through a pinned chain, Git Credential Manager by path), `clis` (gh, glab per folder), `ssh` (keys, new key, host keys with published fingerprints, test), `signing` (candidates, the obvious key, a proof), `signin` (every method of 6.10, `check`, `sign_out`); the runner hears stderr, lets a browser leave its job, keeps a secret's buffers small and zeroed.
- **monolith-hosts** (new): the hosts' HTTPS client (same-host redirects, caps, banned hosts, the user's proxy) and who a sign-in is on GitHub, GitLab, Bitbucket Cloud and Data Center, Gitea and Forgejo, Azure DevOps.
- **fake-git-tools:** a library (one store, the hosts' HTTPS fixture) and fake-gh, fake-glab, fake-ssh, fake-ssh-keyscan, fake-gpg, fake-askpass, fake-git-host; fake-gcm extended.
- **Desktop `git_profiles/{hosts,signin,keys}.rs`:** 14 commands (`git_host_options`, `_connect`, `_again`, `_flow_answer`, `_flow_cancel`, `_update`, `_check`, `_disconnect_plan`, `_disconnect`, `git_signing_keys`, `_set`, `git_ssh_keys`, `_key_create`, `_public_key`), `git_profile_remove(signOut)` and its plan, `GitIdentities::api` for GT-3, `platform::delete_credentials`; a development run with the stand-ins asks fake-git-host and keeps `HOME` apart.

## Acceptance

| Line | Evidence |
|---|---|
| Every row of 6.10 and 6.11 with the fakes | `fake-git-tools/tests/signin.rs` (8 tests: manager for GitHub and others, token, gh, glab, SSH, GPG), `monolith-hosts/tests/hosts.rs` (every kind; 401, 403 with scope, 404, other-host and plain redirects, 5 MiB, timeout) |
| Two profiles keep separate sign-ins on one host | `github_through_the_manager_two_profiles_apart_and_signed_out_alone`; gp-1's `manager.rs` |
| A sign-out never ends another folder's or the machine's sign-in | the same and `the_command_lines_keep_their_sign_ins_where_they_key_them` (shared gh login: the folder only); desktop `disconnecting_and_removing_…` |
| A cancelled sign-in leaves only the browser and keeps the old one | `a_cancelled_sign_in_keeps_the_old_one_and_leaves_the_browser_running`; desktop `one_sign_in_at_a_time_and_cancel_…` (nothing kept); job breakaway for interactive runs |
| A wrong account is named | `an_account_already_signed_in_is_used_as_it_is_and_another_one_is_named` |
| No secret in a log, event, DB file or IPC dump | desktop token flow (events, the database file), hosts' log capture, dev run (logs, database, all data files: no token), source scan of `Secret` and `tracing` lines |
| Live checks per host kind with throwaway accounts; gh and glab live | not done: no sign-in here (R1, lead's note); see below |

## Checked

- After the last merge: `cargo test -p` core (46), git (227), hosts (6), fake-git-tools (12), store, lsp-manager, desktop (463): all green. `check.ps1 -Fast`: 8 PASS. `pnpm -C apps/desktop test`: 1994 of 1995; `viewers/files.test.ts` (reading 4 MiB parts, 5 s) timed out while the gate ran beside it and passed alone. Bindings regenerated.
- Dev app with the stand-ins (ports 1610, 9311), IPC driven over CDP (no UI yet): profile, GitHub through the manager (browser, checking, done), GitLab CLI, Gitea token, a look, a new SSH key, SSH host with its host key trusted, signing on with that key (proved), "Sign in again", the same host refused, Disconnect, removal with sign-out. Processes stopped by PID, data deleted.
- The pinned host-key fingerprints were read again on the hosts' own pages (GitHub, GitLab, Bitbucket, Azure DevOps, Codeberg).

## Deviations

- The flows are in `monolith-git/src/signin.rs` (portable, tested against the fakes); the desktop holds the dialog's registry. gh and glab are in `clis.rs`.
- IPC beyond 6.17: `git_host_again(hostId, {token?, user?, method?, sshKeyId?, device}, onEvent)` for "Replace token", "Use a code instead" and signing in another way in place (the `hostScope` path: Access token); `git_host_disconnect_plan(hostId) → HostSignOut` (`signOut`, `forget`, `keyStays`: the Disconnect question's sentence); `ConnectRequest.device`, `.repo` (a host of unknown kind is checked by reading that repository); `GitHostPatch.account` (the machine's sign-in only); `git_ssh_key_create(name, profileId?)` (comment: the profile's e-mail); flow ids are numbers; `RemovePlan.signOut` lists addresses (no `browserTabs`, R27); `GitHostView.commitEmails`.
- A GitHub sign-in signs out accounts it added that nobody chose. A change of the way to sign in ("Sign in with") ends the profile's own sign-in of the way before and marks the host signed out until "Sign in again"; "Sign in again" with another way keeps the way before until the new one signed in. Bitbucket through the manager counts as git only.
- Before GT-3, SSH passphrases are asked by git's own `git-askpass` (Connect and "Check" ask it; the look on opening a row asks nobody). Removing a profile deletes its `monolith-<id>:` entries of Credential Manager, and a Bitbucket host's sign-out its renewal token there, in release builds only.

## Review (2026-11-25)

Each finding of the independent review was checked against the code and fixed with a test, unless said otherwise below.

| Finding | Now | Evidence |
|---|---|---|
| gh/glab "Sign in again" as another account kept it on Cancel | the folder's logins are noted first; a sign-in not kept (Cancel, refusal, plain text, a cancel after the login) is undone: gh's added login goes (a token another folder shares stays: only the folder goes back), the login before is used again (`gh auth switch`); glab's one sign-in per host goes | `a_command_lines_other_account_is_undone_unless_taken` |
| Manager (non-GitHub) and token "Sign in again" never named another account | both compare the host's answer (its name, else its number) with the account before and ask; refused: what was kept comes back, nothing new is kept | `signing_in_again_as_another_account_is_asked_on_every_way` |
| `hostExists` compared the method too, while the table is one host per kind and address | refused by kind and address before any program starts; another way is "Sign in again" with `method`, in place | `a_host_is_connected_once_and_signs_in_another_way_in_place` |
| SSH test always in batch mode | Connect and "Check" run with `BatchMode=no` and git's `git-askpass` (`SSH_ASKPASS_REQUIRE=force`); the row's look keeps batch mode and, with `-v`, counts a key the host accepts but whose passphrase nobody asked as signed in | `an_ssh_key_its_host_key_and_a_test` (fake-ssh's `FAKE_SSH_PASSPHRASE`) |
| GitLab user name dropped for tokens too | dropped only for GitLab through the manager; a token is asked for, kept and written (`credential.<url>.username`) by its login; a sign-out names exactly the host's entry (`CredentialAsk::to_forget`, `oauth2` too) | `a_gitlab_token_signs_out_alone` (store helper beside the machine's own entry), `a_sign_out_takes_only_its_own_entry`, keys' golden table |
| Bitbucket API token's e-mail thrown away | kept in `account_email`; look, "Replace token" and `api` show the token with it (`signin::kept_auth`); without an e-mail a token is an access token (`x-token-auth`, bearer); fake-git-host refuses an API token as a bearer | `a_bitbucket_api_token_keeps_its_email` |
| Host of unknown kind through the manager never verified | the answer is stored, then a repository of the host is read with it (`git ls-remote`); refused: taken away, the one before back. Connect needs that repository (`repoUnknown`); "Sign in again" and the look find one among the profile's repositories, the look keeps the state without one | `a_host_of_unknown_kind_is_checked_by_reading_its_repository` (git over HTTPS against the fixture's smart-HTTP route) |
| Account change kept the old account's number and e-mail; allowed for own namespaces | only for the machine's sign-in; number, e-mail, interface and look are cleared, then looked up; an address of the account before stops being the commit e-mail | `an_account_is_picked_only_for_the_machines_sign_in` |
| First Connect through the manager left GitLab's browser sign-in | a first sign-in that does not end signed in erases what the manager kept for it in the profile's own namespace (never the user's own, never one another host of the profile uses) | `a_new_host_that_was_not_signed_in_leaves_nothing_behind` |
| Disconnect's sentence could not be known | `git_host_disconnect_plan` (gh's shared login looked up, as the sign-out does) | `disconnecting_is_said_before`; plans equal outcomes in every flow test |
| Client codes outside 6.19 | `signin::flow_code` maps them; the rest are listed below | `the_hosts_codes_are_the_dialogs` |
| JobLauncher breakaway untested | a cancelled run with breakaway leaves its "browser" running and its job empty; without it the job ends the browser | `git::launcher::tests::a_cancelled_sign_in_leaves_only_its_browser_running` |
| Typed token copied by `trim()`; requests `Clone` | trimmed in its own buffer, which the `Secret` takes over; a `Secret` zeroes its whole capacity; requests are not `Clone`; the Basic header is built without moving a buffer | `a_typed_token_is_trimmed_in_its_own_buffer`, credential tests |
| HWND taken in `git_profiles/mod.rs` | through `ipc/folders.rs::window_handle` (allowlisted); the portability row names it | – |
| Changing the way left the old sign-in | "Sign in with" ends the profile's own sign-in of the way before (refused with `signOutFailed` when it cannot); "Sign in again" with another account or way ends the one before once the new one is kept, unless both are kept in one place (`signin::same_place`) | `the_sign_in_before_ends_when_another_one_takes_its_place` |
| A look overwrote a concurrent change | `Store::update_git_host` changes the row as it is now, in one transaction; a look writes only its fields and only while the row is the sign-in it looked at; a finished sign-in writes only its sign-in (the commit e-mail and the place stay); `note_failure` too | `a_look_keeps_what_changed_while_it_ran`, store test |
| Bitbucket's renewal token outlived Disconnect and made "Sign in again" silent | `Target::forget` (desktop: `platform::delete_host_credentials`, names only, release builds) on Disconnect, before the interactive `get` of "Sign in again", and after a first sign-in that did not end signed in; never in the user's own namespace | `a_sign_out_takes_only_its_own_entry`; `platform::tests::a_hosts_entries_are_told_by_their_names` |
| Exit codes other than 255, non-OpenSSH programs, `GIT_SSH` | 126, 127 and a signal are failures; the program is git's choice (`GIT_SSH_COMMAND`, `core.sshCommand`, `GIT_SSH`) with `ssh.variant`/`GIT_SSH_VARIANT` (`keys::SshProgram`, shared with the app's own runs); one that is not OpenSSH is not tested | `an_ssh_key_its_host_key_and_a_test` |
| Unknown-kind token approved before the check, the check not cancellable | what the helpers kept under that name is read first and put back when the check fails; `ls_remote_as` takes the flow's cancel; refusals and network failures are told apart (`FlowError::of_probe`) | `a_host_of_unknown_kind_is_checked_by_reading_its_repository` (the machine's own entry comes back) |
| Manager "Sign in again" erased when the look failed | a failed look stops the sign-in before anything is erased; nothing is erased when nothing is kept | `a_failed_look_takes_no_sign_in_away` (fake-gcm's `FAKE_GCM_QUIET_FAIL`) |
| Key names `config`, `known_hosts`, … | refused, also a public half's name, a trailing dot and Windows' device names | ssh unit test, `an_ssh_key_its_host_key_and_a_test` |
| (found on the way) A flow sent `Done` while it still held the one sign-in slot | the slot is free when the last event is sent: a dialog may start the next sign-in at once | `the_sign_in_before_ends_when_another_one_takes_its_place` |
| Debug build without stand-ins handed tokens to the real manager | `reaches_real_manager`: such a token way is not offered, "Sign in again" is refused, no look, sign-out or interface call goes through it | `a_debug_build_hands_no_token_to_the_real_manager` |

Checked after the review and the merge with main at e4866d66 (AS-1): `cargo test -p` fake-git-tools (15 flow tests), monolith-git (231), monolith-hosts, monolith-store (51), monolith-desktop (505 of 506; `git::tests::writes::a_write_acts_as_the_repositorys_identity_and_a_refusal_starts_nothing`, gt-1a's, counted a second git start of its fixture once under the load of a gate beside it and passed alone; nothing it counts changed here); `check.ps1 -Fast`: 8 PASS; vitest `accounts/c5.test.ts` (no account offered on an error); bindings regenerated.

Not done as suggested, and why:

- **A wider unique key for hosts** (one SSH and one HTTPS row per kind and address): `0006_git_profiles.sql` has landed on main and plan R12 allows no migrations; spec 6.3 keeps one row per kind and address. Another way goes in place ("Sign in again" with `method`); an SSH sign-in beside an HTTPS one on one address is a host of kind "Other, over SSH" (the key includes the kind).
- **Checking an unknown-kind token before it is kept, with a one-shot helper or `http.extraHeader`**: either puts the token into a child's environment or arguments (6.20, T54). The check runs after `approve`, with what was there before put back.
- **"Sign in again" through the manager without the window of an empty store** (#22): GCM's `get` signs in only when it holds nothing, and a sign-in in a scratch namespace would leave GitLab's and Bitbucket's renewal tokens outside the profile's (the new sign-in would end within two hours). Left over: Monolith ending between `erase` and the end of the browser sign-in loses the sign-in before, which then exists only in memory.
- **"Unknown" for an SSH key the look cannot read**: there are three host states and no words for a fourth; the look tells a locked key the host accepts (`Server accepts key` of `-v`) and counts it as signed in, and keeps the state it had where it learnt nothing (the program missing, not OpenSSH).
- **SSH with PuTTY's plink**: refused as `sshUnchecked` (with the program's name) instead of being shown signed in unchecked; such a setup cannot connect an SSH host until it uses OpenSSH.

Codes the dialog gets beyond 6.19's words, for GP-3: `methodUnavailable` (the way is not on this computer; also a missing gh or glab), `accountUnknown`, `keyInAgent` (only the agent holds the key), `keyNeeded` (signing on without a key), `keyNameInvalid`, `sshFailed` (the SSH tools could not run, with their message), `sshUnchecked` (the message names the user's SSH program), `repoUnknown` (no repository of a host of unknown kind to check with), `profileGone`, `signOutFailed` (the sign-in before could not end), `otherAccount` (the user did not take the other account; 6.19 has no words), `hostScope` (also from a sign-in's look), `failed` (a store error without a code). The client's `unauthorized`, `forbidden`, `notFound`, `httpStatus`, `badAnswer`, `redirectRefused`, `tooLarge` and `invalid` arrive as `signInRefused` (`tokenRefused` for a typed token), `timeout` as `hostUnreachable`.

## Not verified

- The real Git Credential Manager, gh, glab, GPG, an SSH agent and real hosts; GCM's windows and `GCM_MODAL_PARENTHWND`; the per-kind live checks (the user's list: GitHub browser and code, GitLab.com, Forgejo, Bitbucket, Azure DevOps, SSH). gh's and glab's flags and output come from their documentation and source, `gh auth switch` too.
- `platform::delete_credentials` and `platform::delete_host_credentials` (no test may touch the real Credential Manager; the names they match are GCM's by its source: `<namespace>:https://[account@]host[/path]`); X.509 signing; macOS, Linux.
- `run::tests::three_reads_of_a_folder_run_at_once_…` (gt-1a) failed once under load (6 of 7 reads at once) and passed three times after.

## Follow-ups

- GP-3: the faces (`sgp`, `shost`'s HostFlow over `SignInEvent`, signing rows) and dev mocks for the 14 commands; the Disconnect question from `git_host_disconnect_plan`; the `hostScope` "Sign in" as `git_host_again` with `method: token`; words for the codes above.
- GT-3: `monolith-askpass` in `GitIdentities::askpass`; pull requests and publishing over `GitIdentities::api` and `monolith_hosts::Client`; `note_failure` and `note_success`; fake-git-host routes for them.
