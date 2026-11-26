---
status: accepted
date: 2026-11-24
amended: 2026-11-25 (ADR 0028; see "Amended 2026-11-25 by ADR 0028")
decision-makers: lead agent (roadmap L6 and the W2-11 lead decisions, under the user's standing delegation of 2026-11-22); the user may override them
---

# Worktree chats: where they live, how git runs, and what guards the main checkout

## Amended 2026-11-25 by ADR 0028

[ADR 0028](0028-git-operations-network-and-programs.md) holds the rules for every git process of the app; where this ADR differs, it wins:

* Git fetches, commits and pushes, on the user's click. Making and removing a worktree still does none of it.
* The minimum version is 2.38. The environment, the limits, the job a git process runs in and what a read may do are its "The engine" and "Reads".
* A worktree is made in any repository of the project (one outside the project's folder is refused, because no trust covers its hooks), on a new branch the user names or on a local branch no checkout has. `monolith/<name>` is the proposed name. The folder is called after the branch, with a number when that is taken.
* A worktree Monolith did not make has the same removal checks, those about chats aside, and one more: commits only its detached HEAD holds block the removal.
* Work inside a submodule is found by asking the submodule itself, for every commit the index records.

## Context and Problem Statement

Brief §6.7 gives chats an app-owned git worktree. Hard constraint 7 allows bypass mode only "inside a Monolith worktree", so W3-03 needs these worktrees first (roadmap W2-11). Running git for the user touches the repository and runs its hooks. Removing a worktree can destroy work. A chat that starts in a worktree is not isolated by the CLI (amendments BG-57). This ADR records how Monolith makes, uses and removes its worktrees. The contract is in `docs/design/worktrees.md`. The research is amendments §6.7 (BG-52, BG-54 to BG-57, BG-62), §A.10 (CLO-26) and §A.11 (BG-02), plus roadmap §10 L6.

## Decision Drivers

* C10: Monolith never accepts trust for the user, and runs nothing a folder ships before its own trust gate. `git worktree add` runs the repository's hooks, and `core.hooksPath` can point into the repository (this repository uses `.githooks`).
* C4 and C12: git writes happen only on a click. Monolith never fetches, commits or pushes.
* C2: no brief §3.2 file is copied anywhere.
* C3: child environments follow Appendix B. Additions must not be identity markers.
* C7: this work package is only the prerequisite for bypass.
* C8: a managed `allowManagedPermissionRulesOnly` makes the CLI ignore `--settings` rules (CLO-26).
* BG-56: removal must not lose work. On Windows a junction inside a worktree is a data-destruction vector (brief §9.1).
* S3 (V1 part C) has not run, so trust carry-over and nesting for an in-repository worktree are unconfirmed (L6).

## Considered Options

* A. The CLI's own worktrees (`claude --worktree`, `.claude/worktrees/`) for Monolith chats.
* B. Monolith worktrees made with the user's git, outside the repository until S3, guarded by Monolith (chosen).
* C. B, but inside the repository (`<repo>\.monolith\worktrees\<name>`) from the start.

## Decision Outcome

Chosen option: B. Monolith keeps its own registry and its own rules. Each risk the research names gets a guard Monolith controls, and the in-repository location stays one constant away.

### Location (L6)

`monolith_git::location::worktree_dir` is the only place that decides the folder, with the constant `LOCATION`:

* now, `Location::MonolithHome`: `<MONOLITH_HOME>\worktrees\<repo-hash>\<name>` (12 hex digits of SHA-256 over the lowercase checkout path). It is outside the repository, so it cannot be a nested repository and needs no ignore line.
* after S3 confirms that the CLI's folder trust carries over and that an in-repository worktree is not nested, the lead flips `LOCATION` to `Location::InRepo`: `<repo>\.monolith\worktrees\<name>` with `/.monolith/` in the repository's `info/exclude`. That line and the in-repository deny rules below are built and tested now, so nothing else changes at the flip.

Branches are `monolith/<name>`. The worktree starts at the commit the user's base names, so no upstream is set up. The branch stays when the worktree is removed. The CLI's own `.claude\worktrees\*` are never Monolith worktrees: they are listed read-only, with a warning about the agent view's delete (BG-52, BG-62).

### git.exe and its environment

* Found once per app run as an absolute path: the first `git.exe` in the absolute `PATH` entries of the user's default environment block (`CreateEnvironmentBlock`, the base of every chat), then the Git for Windows folders `%ProgramFiles%`, `%ProgramW6432%` and `%LOCALAPPDATA%\Programs` (`\Git\cmd\git.exe`) from that block. Relative and UNC entries are skipped, so a repository cannot plant `git.exe`. The version must be 2.36 or later.
* It runs with that block minus the variables that redirect it to another repository (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, ...), with no console and no stdin, `GIT_TERMINAL_PROMPT=0` and `-c core.fsmonitor=false`. Reads add `GIT_OPTIONAL_LOCKS=0` and a 60-second limit.
* Output is porcelain only. The only writes are `worktree add`, `worktree remove` and `worktree prune` on the user's click, the `InRepo` exclude line, and the `.worktreeinclude` copies. These copies are ignored files that match the patterns (BG-54), never a §3.2 name and never through a link.

### Trust before hooks (C10)

* Before the project folder is trusted, only reads run (the plan). Those reads run no hook and no fsmonitor.
* `worktree_create` refuses with `trustRequired` until the project folder is trusted for exactly what it runs now. The hooks the dialog named are accepted by that click as the repository's programs ([ADR 0028](0028-git-operations-network-and-programs.md)), as the plan showed them (their SHA-256 comes back with the click); one that changed since is refused with `hooksChanged`.
* The create dialog names the hooks `worktree add` will run (`reference-transaction`, `post-checkout`) and their resolved paths. Paths are resolved through `rev-parse --git-path hooks`, which follows `core.hooksPath`. With a relative `core.hooksPath`, git runs the main checkout's working copy, which is the path the dialog shows (checked with git 2.51.0).
* The new worktree folder is its own trust target (`worktree.trust.<id>`). Amended 2026-11-25 (plan R25, docs/design/redesign/chat.md 6.7): the project's trust carries over only to a worktree that runs exactly what the user trusted in the project (the fingerprint without the folder's path, recorded with the project's trust); the worktree then gets its own record at its first launch. Anything different asks.

### The main checkout (BG-57, CLO-26)

The CLI guards only worktrees it isolated itself. A chat in a Monolith worktree therefore gets restriction-only `Edit(<checkout>/**)` and `Write(<checkout>/**)` deny rules in the `//c/...` form, and it may still read the checkout.

* They go in the generated `--settings` and in the single `--disallowedTools` flag.
* Under a managed `allowManagedPermissionRulesOnly`, which makes the CLI ignore settings rules, they go on the command line only.
* No `!` carve-outs are used. With the `InRepo` location the rules name each top-level entry of the checkout except `.monolith`.

### Removal (BG-56)

Removal happens only on a click, after these checks:

* changed and untracked files, uncommitted submodule work, live Monolith chats inside and `git worktree lock` all block the removal;
* commits past the base, unpushed commits, saved approvals (BG-53) and the chats that become read-only produce warnings;
* sessions started outside Monolith are an unknown that the user must confirm.

The checks run again at the click. Then Monolith removes every junction and symbolic link inside the worktree as a link, never entering it, and only then runs `git worktree remove` (with `--force` only when it removed links).

**Finding, git 2.51.0.windows.1 (2026-11-24):** `git worktree remove --force` follows a directory junction inside the worktree and deletes the files of its target. Without `--force` git refuses, because it lists the junction as untracked. This closes BG-56's open spike. The link pass is therefore a requirement, not a precaution: no code path runs `worktree remove` on a folder that still holds a link.

### Ports and the environment (BG-55, C3)

Each worktree gets 10 ports of its own in 41000-48999. A block is skipped when another live worktree holds it, or when a port in it cannot be bound now (Windows' excluded ranges, ports in use). Its chats get `PORT=<first>` and `MONOLITH_PORT_RANGE=<first>-<last>`. `PORT` joins `env::MONOLITH_ADDITIONS`. `MONOLITH_PORT_RANGE` passes as a `MONOLITH_*` name.

The lead accepts `PORT` under C3 as a feature variable, not an identity marker. It names no client, product or host and changes nothing about how the CLI authenticates or identifies itself. It follows the convention Claude Code Desktop already uses for dev servers (`PORT` per server). Its value is always a number from the worktree's own range. Like every addition, it passes the Appendix B checks (`is_never_set`, the additions allowlist). `TERM_PROGRAM=Monolith` stays the only identity Monolith sets.

### Bypass (C7)

Nothing in this decision enables bypass. `--dangerously-skip-permissions` and `bypassPermissions` stay out of every launch: the adapter's launch modes exclude bypass, and the forbidden-flag check refuses it. W3-03 adds the per-chat opt-in for worktree chats only, where policy allows it (`permissions.disableBypassPermissionsMode`, W2-12).

### Consequences

* Good, because every git command that runs repository code sits behind Monolith's own trust and a click that named the code.
* Good, because a worktree chat cannot edit the main checkout with its file tools, even under managed rules-only policy.
* Good, because removal cannot follow a planted junction and refuses before losing work. The branch and its commits always stay.
* Good, because the S3 outcome is one constant.
* Bad, because the out-of-repository folder sits outside the project tree, where some editors and tools do not look. "Open folder" and the header badge show where it is.
* Bad, because a chat's Bash tool is not restricted by the deny rules. Only Edit and Write are, as the research describes for file tools. Bypass in W3-03 must keep this in mind.
* Bad, because the `InRepo` deny rules miss a top-level entry created after the launch until the next launch.
* Bad, because sessions started outside Monolith inside a worktree cannot be detected: the user confirms that check.

### Confirmation

* `crates/monolith-git` tests: `locate`, porcelain parsers, add and remove, hooks through `core.hooksPath`, includes, link removal, ports, and the location function with the `InRepo` exclude line.
* `apps/desktop/src-tauri/src/worktrees.rs` tests on temporary repositories:
  * create is refused before the project's trust, and the hook fixture does not run;
  * after the trust the plan names the hook's path and create runs it once;
  * the copied includes, with protected names skipped;
  * the worktree's own trust;
  * removal is refused with the changed files listed; a lock blocks;
  * a junction's target survives removal.
* `crates/runtime-tests/tests/structured_worktree.rs` with fake-claude: the cwd, the deny rules in the settings and the flag, the rules-only policy case, the ports, and the worktree's own trust.
* `plugin.rs` tests: the deny-rule allowlist and the in-repository split.
* The live check in a dev app with fake-claude (W2-11 report).

## Pros and Cons of the Options

### A. The CLI's own worktrees

* Good, because the CLI enforces isolation for sessions it isolated itself.
* Bad, because the CLI owns their life cycle: its exit cleanup and agent-view delete remove uncommitted changes, and Monolith could not apply its own removal checks.
* Bad, because `--worktree` decides location and branch naming, and a WorktreeCreate hook would not be observe-only (brief §3.9).

### B. Monolith worktrees outside the repository until S3

* Good, because nothing depends on an unconfirmed trust or nesting behaviour.
* Good, because the folder needs no change to the repository's ignore files.
* Bad, because the worktree is not next to the project.

### C. Inside the repository from the start

* Good, because this is the brief's default, next to the project.
* Bad, because trust carry-over and nesting are unconfirmed until S3.
* Bad, because it needs an `info/exclude` write and per-entry deny rules.

## More Information

* Contract and UI: `docs/design/worktrees.md`.
* Revisit after V1 part C (S3): flip `LOCATION`, and confirm that the CLI accepts a `Write(path)` rule like `Edit(path)`.
* Follow-ups: location and branch-prefix settings (BG-62), the git view and snapshots (W4-04), and bypass in worktree chats (W3-03).
