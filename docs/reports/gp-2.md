# GP-2: Git hosts, sign-ins, keys, signing (report)

Date: 2026-11-25. Branch `task/gp-2` with `main` at 2aaf6e1b (gp-1, ds-3, bp-1 landed). Spec: [git-profiles.md](../design/redesign/git-profiles.md) 6.9-6.13, 6.17 (host and key commands), 6.20; plan R1, R7, R7a, R12, R20, R27. Decision: [ADR 0029](../adr/0029-git-profiles-one-identity-per-repository.md); threats T54-T57 in [ADR 0003](../adr/0003-threat-model.md).

## Built

- **monolith-core:** `net::banned_host` (moved from the language-server manager, which re-exports it), `host_address`, `token_page`, `keys_page`, `HostUser`, `clean_name`, `GitHost.account_email`; `redact` masks `password=`.
- **monolith-git:** `credential` (`Secret`, git's credential protocol through a pinned chain, Git Credential Manager by path), `clis` (gh, glab per folder), `ssh` (keys, new key, host keys with published fingerprints, test), `signing` (candidates, the obvious key, a proof), `signin` (every method of 6.10, `check`, `sign_out`); the runner hears stderr, lets a browser leave its job, keeps a secret's buffers small and zeroed.
- **monolith-hosts** (new): the hosts' HTTPS client (same-host redirects, caps, banned hosts, the user's proxy) and who a sign-in is on GitHub, GitLab, Bitbucket Cloud and Data Center, Gitea and Forgejo, Azure DevOps.
- **fake-git-tools:** a library (one store, the hosts' HTTPS fixture) and fake-gh, fake-glab, fake-ssh, fake-ssh-keyscan, fake-gpg, fake-askpass, fake-git-host; fake-gcm extended.
- **Desktop `git_profiles/{hosts,signin,keys}.rs`:** 13 commands (`git_host_options`, `_connect`, `_again`, `_flow_answer`, `_flow_cancel`, `_update`, `_check`, `_disconnect`, `git_signing_keys`, `_set`, `git_ssh_keys`, `_key_create`, `_public_key`), `git_profile_remove(signOut)` and its plan, `GitIdentities::api` for GT-3, `platform::delete_credentials`; a development run with the stand-ins asks fake-git-host and keeps `HOME` apart.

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
- IPC beyond 6.17: `git_host_again(hostId, {token?, device}, onEvent)` for "Replace token" and "Use a code instead"; `ConnectRequest.device`, `.repo` (a host of unknown kind is checked by reading that repository); `GitHostPatch.account`; `git_ssh_key_create(name, profileId?)` (comment: the profile's e-mail); flow ids are numbers; `RemovePlan.signOut` lists addresses (no `browserTabs`, R27); `GitHostView.commitEmails`.
- A GitHub sign-in signs out accounts it added that nobody chose. A change of the way to sign in marks the host signed out until "Sign in again". Bitbucket through the manager counts as git only.
- Before GT-3, SSH passphrases are asked by git's own `git-askpass`. Removing a profile deletes its `monolith-<id>:` entries of Credential Manager in release builds only.

## Not verified

- The real Git Credential Manager, gh, glab, GPG, an SSH agent and real hosts; GCM's windows and `GCM_MODAL_PARENTHWND`; the per-kind live checks (the user's list: GitHub browser and code, GitLab.com, Forgejo, Bitbucket, Azure DevOps, SSH). gh's and glab's flags and output come from their documentation and source.
- `platform::delete_credentials` (no test may touch the real Credential Manager); X.509 signing; macOS, Linux.
- `run::tests::three_reads_of_a_folder_run_at_once_…` (gt-1a) failed once under load (6 of 7 reads at once) and passed three times after.

## Follow-ups

- GP-3: the faces (`sgp`, `shost`'s HostFlow over `SignInEvent`, signing rows) and dev mocks for the 13 commands.
- GT-3: `monolith-askpass` in `GitIdentities::askpass`; pull requests and publishing over `GitIdentities::api` and `monolith_hosts::Client`; `note_failure` and `note_success`; fake-git-host routes for them.
