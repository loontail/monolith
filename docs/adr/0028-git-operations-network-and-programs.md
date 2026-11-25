---
status: accepted
date: 2026-11-25
decision-makers: the user (2026-11-24: finish Git, lift the app's own restrictions where they block a drawn function); the lead agent (redesign plan R1, R2, R7, R7a, R8, R24, R25); gt-1a for the engine
---

# Git: operations, network and programs

## Context and Problem Statement

The old Git view read repositories and could stage, commit, switch and make a branch; git never touched the network ([ADR 0010](0010-worktree-chats.md), [ide-layout.md](../design/ide-layout.md) §6). The redesign draws a whole Git client: fetch, pull, push, stash, discard, merge, rebase, undo, clone, pull requests ([redesign/git.md](../design/redesign/git.md)). About seventy operations run the user's git in folders that agents write to. This ADR records the rules they share. The engine, the reads and the contract are built by gt-1a, the identity by gp-1, the local operations by gt-1b, the network by gt-3.

## Decision Drivers

* Hard constraints 2, 4, 10, 11 and 12, and plan R1 (safety that stays) and R2 (restrictions lifted).
* An agent can write any file of a repository, its `.git/config` and hooks included.
* A read must not change, reach or run anything; a write must be the user's click and nothing else.
* Nothing may be lost: not by a killed run, not by an undo, not by a hook that leaves a process behind.

## Considered Options

* A. The user's own `git.exe` as the only engine, one place that builds its processes, one pipeline for every operation (chosen).
* B. A library (gix, libgit2) for reads, `git.exe` for writes.
* C. Operations typed into a terminal panel.

## Decision Outcome

Chosen option: **A**.

### The engine

* `crates/monolith-git` runs the installed `git.exe`, 2.38 or newer (from then on `safe.directory` counts on the command line), found by absolute path ([ADR 0010](0010-worktree-chats.md)). `Git::invocation` is the only place that builds arguments and environment: the user's default block without what redirects git or traces it, then the run's `ProcessIdentity`, then the fixed part (English messages, no prompt, no editor, no pager, no `ext::` transport). Every argument is one argv entry; paths go as literal pathspecs.
* The app starts git through `JobLauncher`: a kill-on-close job, a handle allowlist, the app's spawn lock, no window. A normal end lets the job go, so what a hook left running lives on as after a terminal command. Cancel ends the whole job, then removes the locks that run wrote, and only when nothing of it runs any more.
* Both pipes are drained for as long as anything holds them. A read has a limit and a cap and is stopped past them; a write has neither limit nor cap (it keeps the end of what it printed) and can be cancelled.
* Failures are told apart by what git printed in English (`errors::classify`); unknown text stays a failure with its first line.
* Git's housekeeping never runs in the foreground of an operation: `git maintenance run --auto` follows at below-normal priority, at most hourly per repository, never with a hook nobody accepted.

### Reads

A read changes no byte of the git folder, never reaches the network, and never runs a program the repository's own settings name:

* no optional locks, no index refresh, no lazy fetch, no protocol allowed;
* filter drivers of the repository's settings are replaced by the user's own of that name, or blanked; no external diff, textconv, fsmonitor or signature check. Where it is not known what git would work in, the read does not start;
* git never looks into a submodule for a read (`--ignore-submodules=dirty`): it would start itself there with settings nobody looked at. Each submodule is read as the checkout it is;
* a diff, a picture and a blame are of one file; a folder's name is refused, because git would show what is in it.

What git says of a folder is remembered with everything it depends on and asked again when any of that changed. A checkout, no repository, a bare one, a folder of another Windows user, a damaged one and a missing or too old git are different answers.

### What the workspace guard decides

As in [ADR 0012](0012-file-access.md): a repository answers by its id only while the guard allows its folder, its work tree and both git folders, checked on every command. Files that hold an AI sign-in, and files in denied places, are never diffed, shown, staged, committed, stashed, snapshotted or restored, whatever names them.

### Operations

* One command, `git_op(repo, op)`, with a tagged enum. Questions come back as data (`need`) before anything changed; the answer is accepted for the same operation only. Progress, cancel, an undo record and the fresh state are part of it. A failure is a result, not an exception.
* Operations, trust, init and clone start from the user's click or key in the window, never from an effect, a timer or a watch, and are reachable from no bridge endpoint and no agent (constraints 4 and 11). Nothing retries by itself except a short wait for another process's `index.lock`.
* Two operations that need the same thing do not run at once: index and work tree per checkout, the way to a remote per checkout, refs and settings per repository.

### Network (amends constraint 12 of the brief)

The user's own git, gh and glab reach the remotes and hosts the user configured: on a click; for the list of pull requests of a connected host while a Git tab is on screen; and for "Fetch in the background", off by default. HTTPS never prompts: a missing or refused sign-in is a typed failure whose one action is "Sign in". SSH questions are asked in Monolith's own dialog, for an operation the user started (plan R7a). No token is stored by the app. Still no telemetry, and still never an Anthropic or OpenAI endpoint.

### Programs of a repository (amends constraint 10 of the brief, and ADR 0010 for worktrees)

Hooks, and programs and addresses a repository's own settings name, run for an operation only when they were accepted: hooks of a trusted project at first sight, anything new or changed once, config-named programs always once, each in a dialog that names them. Accepted means the content's hash is stored for that repository. Hooks are skipped only by "Commit anyway". The user's global and system hooks are theirs and not asked about.

### Trust of a folder of another Windows user

Git's own suggestion for `safe.directory` goes onto the command line of Monolith's git for that folder, after the user's click, kept in the database. The global configuration is never written. An agent's or a terminal's git still refuses.

### Who commits and pushes

A write and a network run ask `ProcessIdentities`; a refusal starts nothing. Reads act as nobody. The identity itself is [redesign/git-profiles.md](../design/redesign/git-profiles.md) and ADR 0029.

### What is stored

`git_folders` (trust, accepted programs, options per repository), `git_journal` (Undo and Redo) and `git_project_repos` (the list that shows at once after a start). No token, no address with a secret, no commit message.

### Consequences

* Good, because one environment, one runner and one pipeline are checked once for seventy operations.
* Good, because looking at a repository is safe whatever an agent wrote into it.
* Good, because the app does what the user's own git does, with the user's hooks, filters and settings.
* Bad, because a process per read costs 20 to 40 ms on Windows; the list and the guard therefore start none while nothing changed.
* Bad, because failures are recognised by text. Every pattern has a test over the real git.
* Bad, because a repository's own LFS or other filter definition does not apply to reads until it is accepted: a file git has to compare may show as changed.
* Bad, because settings are read once before git reads them again: a change in the milliseconds between is seen by the next read only.

### Confirmation

* `crates/monolith-git`: invocation (environment, identity, pins), runner (caps, limits, cancel, background children, slow consumers), locks, every read with the git folder's hash before and after, planted filters in a repository, a submodule and a commit `.gitmodules` does not list, probe freshness with a process count, watch classification for root, nested, submodule, linked worktree and subfolder projects.
* `apps/desktop/src-tauri/src/git/tests/`: the guard over every command, states of a folder, trust and its removal, the list after a restart, processes to open the tab, 20 000 commits; a source scan that only the webview's commands reach what changes a repository.
* `monolith-pty`: `PipeChild::finish` and `end_tree`.
* Vitest `git/clicks.test.ts`: the click-only commands are called in the Git area only, never from an effect, a timer or a watch.
* Reports: [gt-1a](../reports/gt-1a.md); gt-1b and gt-3 add theirs.

## Pros and Cons of the Options

### B. A library for reads

* Good, because no process per read.
* Bad, because two engines disagree about filters, attributes, sparse and partial clones, reftable and worktree configuration, and the writes need `git.exe` anyway.

### C. Operations in a terminal

* Good, because prompts work.
* Bad, because there is no state, no undo, no progress, and a console the app would have to drive.

## More Information

* Amends: brief §3 constraints 4, 10 and 12; ADR 0010 (git never fetched, committed or pushed; minimum version; where a worktree is made and on which branch); ADR 0012 (repositories); ADR 0013 (nothing of Git is typed into a shell).
* Contract: [redesign/git.md](../design/redesign/git.md) 6.15. Supersedes [ide-layout.md](../design/ide-layout.md) §6 and W4-04, W4-04b, W5-08 of [ide-program.md](../design/ide-program.md).
