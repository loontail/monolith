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

## Not verified

- A real `ssh` asking through the relay, and a real host's API: tested only with the relay protocol, the stand-ins and fixtures.
- A release bundle with the relay staged by `prepare-native.ps1` (x64 and arm64).
- A live dev app with the fakes: the scenes ran over Vite with the dev mocks, not over IPC.
