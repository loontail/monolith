---
status: accepted
date: 2026-11-25
decision-makers: the user (2026-11-24: finish Git, lift the app's own restrictions where they block a drawn function); the lead agent (redesign plan R1, R2, R7, R7a, R8, R20, R23); gp-1 for the identity core
---

# Git profiles: one identity per repository

## Context and Problem Statement

The design draws Git profiles: who commits and pushes in a repository, picked at the commit button, with each profile's own sign-ins ([redesign/git-profiles.md](../design/redesign/git-profiles.md)). Commits come from the app, from agents in chats, from the user's terminals and from other tools. All of them have to be the profile the chip shows, in projects of several repositories, without a token in the app and without a change nobody can take back.

## Decision Drivers

* Plan R1: secrets never in the database, logs, argv, IPC results; nothing an agent or a repository sends can assign, approve or redirect; hard constraints 2, 4, 11 and 12.
* Plan R2, R7: the app may write the profile's keys into a repository's own settings, with an exact undo. The user's global settings are never written.
* One chat works in several repositories; agent shells filter variables; some agents run as another Windows user.
* An agent can change any file of a repository, its settings included, at any time.

## Considered Options

* A. Keys in the repository's own settings, written on the user's pick (chosen).
* B. `GIT_CONFIG_COUNT` pairs in the environment of chats and terminals.
* C. One include line per repository, or a router file in the global settings.

## Decision Outcome

Chosen option: **A**, with B for the app's own runs, where the app owns the whole environment.

### In a repository's settings

* `keys::keys_for` says which keys a profile has in a repository (table 6.5 of the spec), pure: author, signing, the profile's credential namespace, the account and kind of every HTTPS host a remote names, the helpers for those hosts where the user's own would answer, the SSH program with the profile's keys. The **machine profile** (the user's own identity, imported once) writes only what differs.
* `settings_file` writes them: the user's git edits a copy in `<MONOLITH_HOME>\git`, git reads the result back, and it takes the file's place at once, under git's own `config.lock`, only while the file is what was read; what is kept of the repository is read once its settings are held. So there is never half a change, nobody else's change is lost, and another git's lock is waited for and then respected. A read-only file, a link and a git folder that leads to another computer are left alone.
* What was there before is kept per key in `git_repos`: the values, and the bytes of the lines they stood on, spacing and comments included, in whatever encoding. A value that could not be given back is not written over. "Git's own settings" gives the same bytes back. A key something else changed since stays and is named. The row says what is being written before it is written; what the end of the app cut off is repaired by the next click, and waits until then only where the settings lack it.
* Written on a pick, on a change of the profile, on "Try again", and as the first step of the user's commit or network run; never from a timer, a watch, a list or a background fetch. What cannot be written is `pending`, with its reason. A changed key shows as drift and is never written over by itself. A repository only seen with a profile that signs otherwise than the profile is not written on its edit.
* A submodule nobody gave a profile, with no address of its own, follows its superproject; a folder whose `.git` leads to a repository outside the superproject's git folder and its own is none. Worktrees share one row and one write.

### What the app's own runs get

`GitIdentities::process` gives every run of `GitState::write` a `ProcessIdentity`: the profile's author and committer by environment, and in the command scope its signing and accounts and the programs that may run. The credential helpers, the SSH program and the GPG programs are those of the user's own setup (system and global settings); in a profile that signs in by itself, only the helper of each remote's host, which for a token without Git Credential Manager is a storing helper of the user's own setup. The repository's own count only where the user accepted exactly that value (`risky`, `git_folders.programs`; the question is gt-1b's). HTTPS never asks (R7a): `credential.interactive=false`, no askpass, `GCM_INTERACTIVE=never` for a network run. The user's `GIT_CONFIG_*`, `GIT_AUTHOR_*`, `GIT_SSH*` and `GCM_NAMESPACE` do not reach a profile's run; the SSH program and its variant stay as `core.sshCommand` and `ssh.variant`. A remote's host with control, space, quote or bidirectional characters is no host. Where git cannot say what it would work in, no commit and no network run starts; a write that needs nobody's name runs as git's own.

A repository whose e-mail is a profile's without being assigned (`matched`) keeps git's own answer, unless the profile signs in by itself: then the first commit or network run assigns it. "Git's own settings" is kept as the user's choice (state `own`): such a repository shows git's own identity, and only a pick gives it a profile. With nobody's identity only what makes a commit is refused.

### Chats and terminals

They need no identity: the repository carries it. They get `GH_CONFIG_DIR` and `GLAB_CONFIG_DIR` of a profile that signs in by itself, and a chat loses the four `GIT_AUTHOR_*`/`GIT_COMMITTER_*` names in an assigned repository; nothing else, as a checked list (`ToolEnv`, `env::build`). A click that changes that for a folder ends the idle chat processes there, a working one after its turn; the next message resumes them. No `GIT_CONFIG_*`, no token variable, no proxy.

### Separate accounts

Each profile but the machine's has its own namespace in Git Credential Manager (`monolith-<id>`; debug builds `monolith-dev-<id>`) and its own folders for gh and glab. After `gh auth setup-git` gh answers every host it knows with the account used last, whatever the folder: a profile that signs in by itself therefore takes the helpers of every HTTPS host its remotes name out of git's way, in the repository and in the app's runs.

### The first profile

Once, from the user's own setup only, the user's name and e-mail become the machine profile; files the global settings include with another address become author-only profiles (at most five) that sign as git signs where the file applies; the GitHub account Git Credential Manager lists by name becomes its host. Nothing is written but rows.

### What is stored

`git_profiles`, `git_hosts`, `git_repos` ([0006](../../crates/monolith-store/src/migrations/0006_git_profiles.sql)). No password, no token. The previous value of a credential helper line that holds a password is not kept: that line is left where it is. Without the database there are no profiles, and git's own answer counts everywhere.

### Consequences

* Good, because every git, whoever starts it, commits as the profile; a filter of variables, a sandbox user or another tool changes nothing.
* Good, because the undo is exact and visible with git's own tools (`git config --show-origin`).
* Good, because the app does what its chip says even when a file is locked or an agent changed it.
* Bad, because keys stay in repositories after an uninstall ("Remove" and "Git's own settings" take them out; the installer says so).
* Bad, because an agent with a shell can call `git -c` or change the settings: the app's runs do not follow, other tools do, and the chip shows it.
* Bad, because an edit of the machine profile is written into each repository: the global settings are not the app's to write.

### Confirmation

* `crates/monolith-git`: `settings_file` (same bytes back over hand-written files, several values, a lock, a read-only file, a change meanwhile, a crash), `keys` (a table per kind and method), `identity` (author, committer and signing against settings and environment; planted helpers, SSH and GPG programs against a real git; a global `gh auth git-credential`), `risky`, `hosts`, `tools`, `config`.
* `crates/fake-git-tools`: two profiles' sign-ins on one host against the stand-in of Git Credential Manager, in the app's runs and for git the app did not start.
* `apps/desktop/src-tauri/src/git_profiles/tests.rs`: pick and undo with worktrees and submodules, edit, removal, retry, import, drift, refusals, tool variables, and a scan that a profile is given on clicks only.
* `crates/runtime-tests/tests/structured_tool_env.rs`: the exact environment of a chat, and how it ends when it changes. `shells/tests.rs`: that of a terminal.
* `crates/fake-git-tools/tests/signin.rs` (GP-2): every sign-in method against the stand-ins of Git Credential Manager, gh, glab, SSH and GPG and the hosts' HTTPS fixture; two profiles apart on one host; sign-outs that leave the user's own and a shared gh token; a cancelled "Sign in again" that keeps the old one and the browser; another account named and undone unless taken on every way; a first sign-in that leaves nothing; a host of unknown kind read with git; a Bitbucket API token with its e-mail; an SSH key's passphrase and an SSH program that is not OpenSSH; keys and signing. `crates/monolith-hosts/tests/hosts.rs`: every kind of host, refusals, redirects, caps, no token in errors or logs. `apps/desktop/src-tauri/src/git_profiles/host_tests.rs`: the Connect dialog's flow, one host per kind and address and another way in place, a host row's changes reaching the repositories and ending the sign-in before, looks that keep a change made meanwhile, the machine's account, disconnecting and what it says before, a GitLab token beside the machine's own, the debug build's guard, removal, the interface for one call, signing, a source scan of secrets. pps/desktop/src-tauri/src/git/launcher.rs: a cancelled sign-in leaves its browser running and nothing in its job.
* Report: [gp-1](../reports/gp-1.md), [gp-2](../reports/gp-2.md).

## Pros and Cons of the Options

### B. Pairs in the environment

* Good, because nothing is left in a repository.
* Bad, because one process has one identity: `git -C libs/x commit` in a chat would commit as the wrong one. A shell that drops names with KEY but keeps the count makes every git command fail.

### C. An include line

* Good, because an edit of the profile reaches every repository at once.
* Bad, because an included file that exists and cannot be read is fatal for every git command (an agent's sandbox user), and WSL ignores it silently.

## More Information

* Amends: brief §3 constraints 2 and 12, §6.4, §9.4, Appendix B.3; ADR 0003 (T48 to T53); ADR 0013 (what a terminal gets); ADR 0028 (`process` is implemented here).
* Sign-ins, host calls and keys: gp-2 (spec 6.9 to 6.13; `monolith-hosts`, `monolith-git` `credential`, `clis`, `ssh`, `signing`, `signin`; threats T54 to T57). The pages follow with gp-3 and gp-4.
