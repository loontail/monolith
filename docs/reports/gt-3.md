# GT-3 Git network, clone, publish, pull requests, prompts

Branch `task/gt-3`, with `task/gt-1b`, `task/sh-2`, main 3281562 (both landed), `task/gt-2` and `task/gp-2` merged. Spec: [git.md](../design/redesign/git.md) 6.3, 6.4 (network rows), 6.12-6.14, GT-3; plan R7a. Decisions: [ADR 0028](../adr/0028-git-operations-network-and-programs.md) (network section amended), [ADR 0003](../adr/0003-threat-model.md) T49 and the new T59 (CT-3 took T58 for the settings files).

## What is built

| Part | Where |
|---|---|
| The SSH prompt: `monolith-relay` (std only) is `SSH_ASKPASS` for the user's network runs. It reaches a loopback port that is open while an operation runs, with a per-operation token in its environment. A passphrase, a PIN and an unknown host key are asked in the Prompt dialog; anything else is no. The answer goes back on the click only, in a zeroed `Secret`. The relay is installed into `bin` by checked hash, and the bridge's deny rules cover that folder. `relayMissing`/`relayNotInstalled` warnings | `crates/monolith-relay`, `src-tauri/git/prompts.rs`, `runtime.rs`, `prepare-native.ps1`, `PromptDialog.svelte` |
| Network operations: fetch, prune, pull (rebase/merge/the branch's rule, changes carried or stashed, journalled as `pull`), push (`chooseRemote`, `pushTarget`, `pushHost`, each kept), force push (only what the branch had, lease and `--force-if-includes`), tag push, remote branch/tag delete, submodule update, pull request checkout, partial-clone download | `monolith-git/net.rs`, `src-tauri/git/net.rs` |
| Publish: a connected host (owner, name, private) through the profile's sign-in (API or gh/glab), or an address; a taken name or a refusal asks the dialog again with the choice | `monolith-hosts/create.rs`, `PublishDialog.svelte` |
| Clone into the empty folder or a named subfolder, the profile adopted, cancel removes what was made | `src-tauri/git/net.rs` `clone`, `CloneDialog.svelte` |
| Pull requests of GitHub, GitLab, Bitbucket (Cloud and Server), Gitea and Azure DevOps, through the profile's sign-in only, kept 2 min; "Sign in" and "cannot list" rows | `monolith-hosts/pulls.rs`, `src-tauri/git/prs.rs`, `RefsColumn`, `RefRow` |
| Fetch in the background (setting, off by default): every 5 min while focused, one at a time, 60 s, BatchMode, skip after a failed sign-in until the user's own run succeeds | `src-tauri/git/fetcher.rs` |
| Stand-ins: pull requests, owners, repository creation, `--input` of gh/glab `api` | `crates/fake-git-tools` |

## How it was checked

| What | Result |
|---|---|
| `check.ps1 -Fast` and `-Only script-test` after the last merges | all 8 PASS; PASS (ui-debt's `max` set to its 176 files) |
| `cargo test -p monolith-desktop` (Rust unchanged since) | 567 passed, 1 ignored (BR-2's helper) |
| `cargo test` monolith-git, -hosts, -relay, fake-git-tools, -core, -adapter-claude | 283; 17; 9; 19; 46; 332, all passed |
| `pnpm -C apps/desktop test` | 2149 and 92 passed |
| Network ops against bare remotes (fetch, pull both ways, push with and without a lease, clone with submodules, download); every push and publish question; clone cancel; background fetch and its skip; prompt token, kinds, one-line answers; pull requests and publish through the stand-in host | `monolith-git` `net`, `git/tests/net.rs`, `git/prompts.rs`, `git_profiles/host_tests.rs` |
| UI scenes over Vite in both themes: prompts (passphrase, PIN, host, answered, cancelled), Publish (hosts, owner, none, failed, taken), Clone, pull request sign-in/scope rows, push questions; `ref:git*` measures | looked at; the rows keep their colour on hover, nothing under 12 px |
| `git grep -i` for the old product name | empty |

## Deviations

- The relay crate is `monolith-relay` (R7a names it monolith-askpass): it is the crate the layout in CLAUDE.md names.
- A Publish failure that is the user's to fix (`repoExists`, `cannotCreate`) asks the dialog again with what was chosen (`tried`), instead of failing in the strip.
- PIN prompts (security keys) are asked too; the spec names passphrases and host keys.
- The pull request checkout of a fork on Bitbucket and Azure DevOps is left out of the menu: those hosts have no ref for it in this repository.
- A pull is journalled as its own kind, `pull`. Undo of a pull that merged or rebased this branch's own commits is refused once HEAD is pushed, as for a merge.
- Merging gt-1b: `worktree_create` takes both gt-2's `WorktreeBranch` and gt-1b's hook hashes. Network questions carry the earlier answers (`Answers`).
- `scripts/ui/git.mjs` measures follow the DS FileRow change of main.

## Sync with main (2026-11-26)

All dependencies (gt-1b, gp-2, gt-2) are on main. The branch already held main 5ef6fc0 (the gt-2 merge); main 6f3a5dc (STATUS only) is merged on top. The uncommitted work of the stopped agent was taken back from its stash and finished:

- ADR 0003: CT-3 and this branch both named their new threat T58. The settings files keep T58; the SSH prompt is T59 in a section of its own, with its verification line.
- `live-git-remote` (`scripts/ui/live.mjs`), the live scene GT-2 left to this package: it had a line break inside a string and did not parse; fixed. The hooks question of `live-git` became `allowPrograms`, shared by both scenes.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped (459 s) |
| `node --test scripts/*.test.mjs` | 79 passed |
| `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings` | `bindings.ts` unchanged |
| `cargo test` monolith-relay, -hosts, fake-git-tools, monolith-git, monolith-desktop | 9; 17; 19; 286; 600 passed, 1 ignored (BR-2's helper) |
| `pnpm -C apps/desktop test` | 184 files, 2342 tests; the viewers' 92 |
| Scenes over a development build (`--launch=build`): `git-prompt-*`, `git-dialog-publish*`, `git-dialog-clone`, `git-prs-*`, `git-need-{forcePush,pushTarget,pushHost,chooseRemote,publish,remoteDelete}` in Black, six of them in Fog | looked at; as before the merges |
| Live: dev app with fake-claude (ports 1550, 9305, data root `Monolith-dev\gt-3`), a project whose `origin` is a bare repository on disk and another clone of it; signed in and the folder trusted by hand, then `live-git-remote` | passed: main pushed, the other clone's commit fetched (↓) and pulled (fast-forward), `feature/remote-check` pushed with its upstream set, deleted from origin after the question, back on main; git confirmed each step on the remote; processes stopped, data root and repositories deleted |

`live-signin-done` and `live-start` no longer reach their controls (the Link dialog and the home composer changed on main); they are not this package's scenes, so the live run did those two steps by hand.

## Waits for GP-3

GP-3 makes Settings › Git profiles, the Connect flow and `IdentityPicker`; until it lands:

- the Clone dialog has no profile button (`git-profiles.md` 6.6: the profile `for_new_repo` picks is used and written after the clone);
- "Sign in to {host}" in Pull requests and "Connect a host" in Publish open Settings without a section. With GP-3 they open the repository profile's Connect flow (`gitProfiles.flow.connect(profileId, prefill)`).

## Not verified

- A real `ssh` asking through the relay, and a real host's API: tested only with the relay protocol, the stand-ins and fixtures. The spec's live check on GitHub (push, pull, pull request list, publish of a private repository) is the user's.
- A release bundle with the relay staged by `prepare-native.ps1` (x64 and arm64).
