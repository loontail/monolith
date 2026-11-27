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
* The app starts git through `JobLauncher`: a kill-on-close job, a handle allowlist, the app's spawn lock, no window. A normal end lets the job go, so what a hook left running lives on as after a terminal command. Cancel ends the whole job. A lock does not say whose it is, and git closes it long before it lets go of it, so the locks of a stopped run are removed only for an operation that holds its own until it is done (not a commit, whose hooks run without), and only while no git runs that the app did not start. The rest is the user's to remove.
* Both pipes are drained for as long as anything holds them. A read has a limit and a cap and is stopped past them; it ends with the last view that looks. Of the three places per folder one is never taken by a read that may go through a whole history. A write has neither limit nor cap (it keeps the end of what it printed) and can be cancelled.
* Failures are told apart by what git printed in English (`errors::classify`); unknown text stays a failure with its first line.
* Git's housekeeping never runs in the foreground of an operation: `git maintenance run --auto` follows at below-normal priority, at most hourly per repository. It reaches no remote, and stays off where a hook nobody accepted or a program of the repository's settings (`gc.recentObjectsHook`) would run with it. It is in no job and never stopped: a stopped one leaves `objects/maintenance.lock`, and with that git's housekeeping is off for good.

### Reads

A read changes no byte of the git folder, asks no remote, and never runs a program the repository's own settings name:

* no optional locks, no index refresh, no lazy fetch, no protocol allowed;
* filter drivers of the repository's settings are replaced by the user's own of that name, or blanked; no external diff, textconv, fsmonitor or signature check. Where it is not known what git would work in, or a setting that matters cannot be read as text, the read does not start. The user's own other filters run, as git runs them;
* Git LFS never runs, although it is the user's own: it takes programs and folders from the repository's settings (`lfs.extension.*`, `lfs.storage`) and writes into the git folder. A file it keeps is compared with its pointer by size and hash, its diff is one of contents, a picture comes from the store in the git folder;
* git is not started in a folder whose `.git` file, common folder, worktree or object stores, included settings or `core.worktree` are on another computer or a device, unless the folder is on that share too: opening the path would sign in there as the user. Files the settings name there (ignore, attribute, people, order and blame lists, the commit template) are the user's own instead; worktrees there are listed without looking;
* git never looks into a submodule for a read (`--ignore-submodules=dirty`): it would start itself there with settings nobody looked at. Each submodule is read as the checkout it is;
* a diff, a picture and a blame are of one file: what git prints of others is passed over, and a folder's name is refused.

What git says of a folder is remembered with everything it depends on and asked again when any of that changed; what changed while it was asked counts for that time only. That a folder belongs to another user is taken from git's own words, for that folder or the checkout around it, and nothing a file can make git print. A checkout, no repository, a bare one, a folder of another Windows user, a damaged one and a missing or too old git are different answers.

### What the workspace guard decides

As in [ADR 0012](0012-file-access.md): a repository answers by its id only while the guard allows its folder, its work tree and both git folders, checked on every command. Files that hold an AI sign-in, and files in denied places, are never diffed, shown, staged, committed, stashed, snapshotted or restored, whatever names them.

### Operations

* One command, `git_op(repo, op)`, with a tagged enum. Questions come back as data (`need`) before anything changed; the answer is accepted for the same operation only. Progress, cancel, an undo record and the fresh state are part of it. A failure is a result, not an exception.
* Operations, trust, init and clone start from the user's click or key in the window, never from an effect, a timer or a watch, and are reachable from no bridge endpoint and no agent (constraints 4 and 11). Nothing retries by itself except a short wait for another process's `index.lock`.
* Two operations that need the same thing do not run at once: index and work tree per checkout, the way to a remote per checkout, refs and settings per repository.

### Network (amends constraint 12 of the brief)

The user's own git, gh and glab reach the remotes and hosts the user configured: on a click; for the list of pull requests of a connected host while a Git tab is on screen; and for "Fetch in the background", off by default. HTTPS never prompts: a missing or refused sign-in is a typed failure whose one action is "Sign in". SSH questions are asked in Monolith's own dialog, for an operation the user started (plan R7a). No token is stored by the app. Still no telemetry, and still never an Anthropic or OpenAI endpoint.

* **What runs.** Fetch, prune, pull (rebase by default, the branch's own rule first, the changes in the way carried or stashed as for a switch), push, force push, publish, tag push, the deletion of a remote branch or tag, submodule update, the checkout of a pull request and the download of what a partial clone left out are `git_op` operations and hold the way to the remote; clone is its own command into an empty folder, and what it made goes on cancel or failure. Each runs as the repository's identity with `ProcessUse::Network`. None of them goes into a submodule, whatever the settings say (`fetch --no-recurse-submodules`, `push --recurse-submodules=no`): git would run there what the submodule's own settings and hooks name. Submodules are fetched by Update submodules, which asks about them first; the user's `push.recurseSubmodules=check` is not applied to Monolith's pushes.
* **Where a push goes** is git's own answer (the push remote, `remote.pushDefault`, the upstream). Monolith asks only when that is not one remote (`chooseRemote`), when the upstream has another name (`pushTarget`), and before the first push to a host other than the fetch host or to an address a rule of the repository moved (`pushHost`); each answer is kept per branch or per host in `git_folders`. A host the profile is not connected to fails before git starts.
* **A force push** is offered only when the remote's tip was in the branch once (its reflog): the question lists what it replaces, and the push is `--force-with-lease=<ref>:<seen> --force-if-includes`. Otherwise it is `behind`: pull first.
* **Publish** makes the repository on a connected host through the profile's own sign-in (the hosts' API in `monolith-hosts`, or the profile's gh or glab), adds `origin` and pushes with an upstream; a name the host has, or an owner it refuses, asks the dialog again with the choice. An address the user types is taken as it is.
* **Pull requests** are listed only through the profile's sign-in to that host, kept two minutes, and asked again on Refresh; without a sign-in, or with one that may not read them, the group says so and nothing is asked. A request is checked out by its remote and number (the main remote and `upstream` number theirs independently): one of another repository is fetched into `pr/<n>`, or `pr/<remote>/<n>` for a remote other than `origin`, replaced only while it is where a fetch left it (its newest reflog entry), so a request its author rewrote is followed, and a branch with commits of the user's own stays as it is and Pull brings the rest. Its page opens in Monolith's browser when it is an https page of the remote's host, else through the link dialog.
* **Fetch in the background** runs every five minutes while the window is in front, one repository at a time, with `BatchMode`, no prompt and a minute's limit; a repository whose sign-in failed is skipped until the user's own run succeeds.
* **The SSH prompt.** `monolith-relay` (std only, installed into the app's `bin` folder by checked hash) is `SSH_ASKPASS` for the user's network runs, never for background ones. It hands ssh's question to a loopback port that is open while an operation runs (closed when the last one ends, a few calls at a time), with a per-operation token in its environment. A passphrase, a PIN and an unknown host key with its fingerprint are shown in the Prompt dialog of the window that started the operation; anything else ssh would ask, its warnings among them, is answered no without a dialog. The answer goes to the relay only, on the user's click, and is never kept, logged or sent as an event. Without the relay, git's own window asks and a new host is refused (`StrictHostKeyChecking=yes` stays).

### Programs of a repository (amends constraint 10 of the brief, and ADR 0010 for worktrees)

Hooks, and programs and addresses a repository's own settings name, run for an operation only when they were accepted: hooks of a trusted project at first sight, anything new or changed once, config-named programs always once, each in a dialog that names them. The dialog's Allow accepts exactly what it showed: a program that is new or another one by the time of the click is asked about again, never run unseen. Accepted means the content's hash is stored for that repository (a few versions of a hook side by side: worktrees of one repository may differ). Hooks are skipped only by "Commit anyway". The user's global and system hooks are theirs and not asked about. A program the identity pins (helpers, SSH, GPG) does not stop an operation: it runs as the user's own until accepted.

Each operation lists what git may run for it: the hooks of its kind (a superset of what git runs, so no hook goes unasked), and the keys of the repository's settings that name a program for that use, Git LFS extensions and `hook.*.command` included. An operation that reaches a remote and then changes files lists both: a pull the network's keys with a merge's and a rebase's, the checkout of a pull request the network's with a switch's. Once a filter driver is accepted with all its keys, reads use it too; until then reads blank it. A write never lets git go into a submodule (`submodule.recurse=false`, no optional locks); a stash, which looks at submodules on its own, blanks the filters their settings name. Update submodules is the one operation that goes into them: it lists the superproject's `submodule.<name>.update = !command`, and, for each submodule it reaches that is there already (a checkout, or the git folder the superproject keeps for one that is not checked out, with those they keep in turn), that repository's hooks of a checkout, a merge and a rebase and what its settings name, each accepted in that repository's own record. A submodule cloned anew brings nothing along. The New worktree dialog names the hooks `worktree add` runs; its click accepts them (by the hash the plan showed) in a trusted project, a hook that changed since is refused with `hooksChanged` and shown again, and what the settings name is asked about in the Git view first.

The old Git view's writes, until the new view replaces them, use the same gate: a trusted folder's hooks at first sight, a new or changed one after the folder's trust and a confirm of the hash its dialog showed; programs of the settings are refused there with `programsNeeded`.

### Undo and Redo

Monolith's own operations are kept in `git_journal` per checkout (50, 30 days; those with files 10 days, while git keeps their objects): HEAD before and after, the refs moved, the index (a tree, or the entries of the paths), and files as they were, kept as objects no ref names (`hash-object -w --no-filters`, byte for byte). A step is taken only while everything is as the last step left it; HEAD moves with `reset --keep` (what was staged is staged again) or `--soft`, never `--hard`, and nothing git does not know is written over (ignored files at a path the target has, which no stash takes, stop the step and are named). A hard reset is taken back by `reset --keep` and then the files it wrote over, over what the move left; it is done again by taking only those files (as Discard does, their bytes kept) and then `reset --keep`, so an edit made since to another file is kept or stops the redo, never lost. Files come back through the workspace guard's write, version-checked; a file that was not there goes to the Recycle Bin; a step that cannot write a file puts back what it wrote and moved. A commit the operation made that was pushed is not taken back (a reset or a fast-forward brought nothing of its own and is); what HEAD's reflog says was done outside is (a commit, an amend, a merge, a rebase, a pick, a revert, a reset, a switch), unless the line is Monolith's own Undo, and its Redo is kept like any other. Stage and unstage (their button is their undo), remote edits, worktrees and what reaches a remote are not taken back.

### Trust of a folder of another Windows user

Git's own suggestion for `safe.directory` goes onto the command line of Monolith's git for that folder, after the user's click, kept in the database. The global configuration is never written. An agent's or a terminal's git still refuses.

### Who commits and pushes

A write and a network run ask `ProcessIdentities`; a refusal starts nothing. Reads act as nobody, and so does the making of a repository. The identity itself is [redesign/git-profiles.md](../design/redesign/git-profiles.md) and ADR 0029.

### What is stored

`git_folders` (trust, accepted programs, options per repository), `git_journal` (Undo and Redo) and `git_project_repos` (the list that shows at once after a start). No token, no address with a secret, no commit message.

### Consequences

* Good, because one environment, one runner and one pipeline are checked once for seventy operations.
* Good, because looking at a repository is safe whatever an agent wrote into it.
* Good, because the app does what the user's own git does, with the user's hooks, filters and settings.
* Bad, because a process per read costs 20 to 40 ms on Windows; the list and the guard therefore start none while nothing changed.
* Bad, because failures are recognised by text. Every pattern has a test over the real git.
* Bad, because a repository's own filter definition does not apply to reads until it is accepted: a file git has to compare may show as changed.
* Bad, because settings are read once before git reads them again: a change in the milliseconds between is seen by the next read only.
* Bad, because a repository that borrows objects from a share, or whose git folder is there, is not read while its folder is elsewhere.
* Bad, because git itself looks into the `.git` of every folder it does not track when it lists changes. Those that lead to another computer are left out as far as a quick look finds them (submodules, 5 000 folders, every 30 s); one that is made in between, or lies beyond, is opened by git.

### Confirmation

* `crates/monolith-git`: invocation (environment, identity, pins), runner (caps, limits, cancel, background children, slow consumers, places), every read with the git folder's hash before and after, planted filters in a repository, a submodule and a commit `.gitmodules` does not list, names that are no text, the real Git LFS with extensions and a store elsewhere, links and settings that lead to another computer (none may take the time of one), forged words of git, probe freshness with a process count and with a writer in between, watch classification for root, nested, submodule, linked worktree and subfolder projects.
* `apps/desktop/src-tauri/src/git/tests/`: the guard over every command, states of a folder, trust and its removal, the list after a restart, projects that share a checkout or lie behind a junction, every read's end with the last view, processes to open the tab, 20 000 commits; a source scan that only the webview's commands reach what changes a repository. `git/launcher.rs`: a live `git commit -a` whose lock a stopped write of ours must leave; `git/state.rs`: `gc.recentObjectsHook`.
* `monolith-pty`: `PipeChild::finish` and `end_tree`.
* Vitest `git/clicks.test.ts`: the click-only commands are called in the Git area only, never from an effect, a timer or a watch.
* `crates/monolith-git`: every local operation against temporary repositories (`index`, `commit`, `branch`, `sequence`, `stash`, `remotes`, `worktree`), line picks as property tests over random files, line ends and encodings (`patch`), kept files and objects git let go of (`snapshot`), what was done outside (`undo`), which hooks each operation runs and that none of a submodule's programs run (`programs`).
* `apps/desktop/src-tauri/src/git/tests/`: `ops.rs` (questions before anything changed, answers only to them, programs gate, conflicts, cancel, worktrees, locks), `undo.rs` (every operation of the matrix taken back to the byte of the work tree, the index, the refs and HEAD, and done again).
* `crates/monolith-git` `net`: fetch, pull, push with and without a lease, clone, submodule update and the partial clone's download against a bare remote. `crates/monolith-relay`: the wire format and the binary against a listener. `crates/monolith-hosts`: pull requests of every host kind from fixtures, the making of a repository.
* `apps/desktop/src-tauri/src/git/tests/net.rs` and `git/prompts.rs`: every question of a push and of publish, the force push's lease, clone into a folder and its cancel, background fetch and its skip after a failed sign-in, the prompt service's token, kinds and one-line answers. `git_profiles/host_tests.rs`: pull requests and publish through the stand-in host.
* Reports: [gt-1a](../reports/gt-1a.md), [gt-1b](../reports/gt-1b.md), [gt-3](../reports/gt-3.md).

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
