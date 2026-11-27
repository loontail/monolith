# Worktrees: isolated worktree chats

Date: 2026-11-24, updated 2026-11-25. Status: in place (W2-11; decisions in ADR 0010, the git process in ADR 0028); the Git views build on it. Bypass (W3-03) first required a worktree chat; since the user's decision of 2026-11-24 (W3-03b, ADR 0011) it works in any folder, and its dialog recommends a worktree chat as the safer place.

Owned by W2-11 (`docs/research/discovery-2026-11-22/roadmap.md` §3). Spec: brief §6.7 and §8.3, corrected by amendments §6.7 (BG-52, BG-54..BG-57, BG-62), §A.11 (BG-02) and CLO-26; roadmap L6. Hard constraints: C2 (no §3.2 file copied), C4 (git writes only on clicks), C7 (bypass no longer needs a worktree since 2026-11-24; a worktree chat is the recommended place, ADR 0011), C8 (policy-aware deny rules), C10 (Monolith's own trust before any git command that runs hooks).

## What a worktree chat is

A chat whose `Session.worktree_id` names a Monolith worktree (`monolith_core::Worktree`): a `git worktree add` folder on its own branch, a new one (`monolith/<name>` unless the user calls it otherwise) made from the user's base, or one that is there. The chat runs at the project's place inside the worktree (`Worktree::chat_dir`: `path` plus the project's `subdir` relative to its checkout), may read the main checkout but not edit or write it, gets the worktree's ports, and its folder has its own Monolith trust. Worktrees the CLI makes itself (`<repo>\.claude\worktrees\*`, branch `worktree-<name>`) are never Monolith worktrees: they are listed read-only (BG-52, BG-62, L6).

## git (`crates/monolith-git`)

- **Which git, and how it runs:** ADR 0028 ("The engine", "Reads"). The desktop finds it once per run (`git/state.rs`; a failure is tried again next time) and logs the path and version. The minimum is 2.38.
- **Porcelain only.** `worktree list --porcelain -z`, `status --porcelain=v2 -z --untracked-files=all --ignore-submodules=dirty`, `for-each-ref` with NUL-separated fields, `ls-files -z`, `rev-parse --path-format=absolute`.
- **Nothing here** fetches, commits, pushes, resets or deletes a branch. The branch stays when the worktree goes.
- **Hooks.** `git worktree add -b <branch> <path> <commit>` runs `reference-transaction` (the new branch) and `post-checkout`. `Git::hooks` resolves the hooks folder with `rev-parse --git-path hooks`, which follows `core.hooksPath` (this repository's `.githooks`), and lists the hooks `worktree add` may run when present (also `<name>.exe`). `worktree_create` runs only after `require_trusted` passed for the project folder and the user clicked Create in the dialog that named the hooks; the click accepts them as the repository's programs (ADR 0028) by the SHA-256 the plan showed (`HookView.sha`, sent back as `hooks`): a hook that is new or another one since is refused (`hooksChanged`) and the dialog shows the plan again. A program the repository's settings name is refused (`programsNeeded`) until it is allowed in the Git view.
- **Base.** `--end-of-options <base>^{commit}` resolves the user's branch to a commit id, and `worktree add` gets that id: no upstream is set up, so nothing ties the branch to a remote. An existing branch is taken as it is (`git worktree add <path> <branch>`).

## Location (`monolith_git::location`)

One function, `worktree_dir(location, Paths::worktrees(), checkout, name)`, and one constant, `LOCATION`:

| `Location` | Folder | Ignore line |
|---|---|---|
| `MonolithHome` (**current**, L6 fallback) | `<MONOLITH_HOME>\worktrees\<repo-hash>\<name>` (`repo_hash`: 12 hex of SHA-256 over the lowercase checkout path) | none needed |
| `InRepo` (brief default) | `<checkout>\.monolith\worktrees\<name>` | `/.monolith/` in the repository's `info/exclude` (`ensure_excluded`, on the create click) |

After V1 part C (S3) confirms that the CLI's folder trust carries over and that an in-repository worktree is not treated as a nested repository, flip `LOCATION` to `Location::InRepo`. Nothing else changes: the exclude line, the deny-rule split below and the tests of both are in place. Proposed names are `<tree>-<3 hex>` (`cedar-3f2`), their branches `monolith/<name>`. The folder is called after the branch (`location::slug`), with a number when that folder is there.

`Paths::worktrees()` is an ordinary folder: no protected DACL (it holds the user's code) and no deny rule.

## Create (`worktree_create`)

On the click in the create dialog, in this order:

1. The checkout: of the repository the project's folder is in, or the main checkout of one the project lists (`repo`). The workspace guard must allow it (`repoRefused`); one outside the project's folder is refused (`hooksUntrusted`), because no trust covers its hooks.
2. The project folder must be trusted for exactly what it runs now (`trust::require_trusted`), else `trustRequired` and nothing runs. Before that, only reads ran (`worktree_plan`).
3. A new branch must have a valid name and be free (`worktreeExists`), and its base resolves to a commit; an existing one must be checked out nowhere (`branchInUse`).
4. `InRepo` only: the exclude line.
5. A port block (below), then `git worktree add`. If git fails after making the worktree (a failing `post-checkout`), the worktree is registered anyway with `warning` set, so it can be removed.
6. `.worktreeinclude` (BG-54): a file at the checkout root in .gitignore syntax. A file is copied when it matches a pattern **and** the repository ignores it (`ls-files --others --ignored --exclude-from`, then `--exclude-standard` over literal pathspecs). Never a §3.2 name (any path component `.credentials.json`, `.claude.json`, `.config.json`, `backups`, `remote-settings*`, `policy-limits*`, `.oauth_refresh.lock`, from `profiles::SKIP_PREFIXES`), never a link or a file reached through a linked folder, never over an existing file, at most 2000 files and 256 MiB.
7. The registry row (`worktrees`, `0004_w2-11_worktrees.sql`).

The patterns of `.worktreeinclude` and a command for new worktrees are a project's settings (Settings › Projects, card "New worktree"; `worktree_setup.rs`, redesign/git-profiles.md 2.5 and 6.16). `project_worktree_get` reads the file through the workspace service with its version; `project_worktree_set` writes the patterns only from that version (`conflict` otherwise), keeps the file's comments and line breaks, refuses absolute or `..` patterns, §3.2 names and more than 50 patterns, and sends the file to the Recycle Bin for an empty list. The command is `project.worktree.<projectId>` `{ run }`, one line of at most 500 characters, never read from the repository; the plan carries it (`WorktreePlan.run`, the dialog's "Runs"). `worktree_create` marks a new worktree of a project that has a command (`worktree.setup.<worktreeId>` = `"due"`); a worktree made before the command was set never runs it. `session_start` of a worktree chat answers `setup` while the worktree is due and the project still has a command (where the command went meanwhile, that first chat ends the wait); the window then asks for `shell_open_setup`, which checks the worktree's trust again and marks the setup started (a start that fails marks it due again). The mark goes with the worktree (Remove, and Forget in the Git view) and, once the project is gone, with the project. ADR 0013 says how the shell runs it, and that Windows PowerShell 5.1, which has no `&&`, gives way to PowerShell 7 or Command Prompt.

Ports (BG-55, a Monolith design): blocks of 10 in 41000-48999, skipping blocks another live worktree holds and blocks with a port that cannot be bound on 127.0.0.1 now (Windows refuses excluded ports, such as Hyper-V and WinNAT reservations, with an access error). Chats get `PORT=<first>` and `MONOLITH_PORT_RANGE=<first>-<last>` (`env::worktree_port_env`; `PORT` joined `env::MONOLITH_ADDITIONS`).

## A chat in a worktree

- `session_start(projectId, profileId, options, worktreeId, onEvents)`: the worktree must be the project's, not removed or being removed, its folder there (`worktreeRemoved`, `worktreeBusy`, `worktreeMissing`). `StartSession.worktree` is set; the adapter's cwd is `Worktree::chat_dir` (adapter `prepare` and the structured spawn).
- **Trust.** The worktree folder asks for its own trust: the gate inspects `chat_dir` and records `worktree.trust.<worktreeId>` (trust.rs). The project's trust never carries over, since the worktree's files can differ from the checkout at any time. `project_trust_status` and `project_trust_accept` take the worktree id (a stored chat's own worktree wins).
- **The main checkout** (BG-57: the CLI guards only worktrees it isolated itself). `plugin::main_checkout_rules` makes `Edit(<checkout>/**)` and `Write(<checkout>/**)` in the `//c/...` form; Read stays allowed. They go into the generated `--settings` and into the single `--disallowedTools` flag (`plugin::disallowed_tools_args`). Under a managed `allowManagedPermissionRulesOnly` (`PolicyEffect::NoRememberRules`), settings rules are ignored (CLO-26), so they travel on the command line only. With the `InRepo` location the worktree is inside the checkout and `!` carve-outs are not allowed, so the rules go to each top-level entry of the checkout except `.monolith`. A top-level entry created after the launch is not covered until the next launch (open question for S3).
- **Transcript paths** (A.11, BG-02): `Session::record_vendor_session` keeps every transcript path a conversation reported (a known id with a new path appends a reference) and `latest_transcript_path` is the latest. Structured chats report no path today (no SessionStart hook under `-p`); the rule applies to whatever path arrives.
- A chat of a removed worktree is read-only: `session_send` and the option commands refuse with `worktreeRemoved`.

## Removal (`worktree_removal_check`, `worktree_remove`)

Only on a click. The checks (BG-56), each `ok`, `blocks`, `warns` or `unknown`:

| id | Source | State when found |
|---|---|---|
| `changes` | tracked files that differ (status v2) | blocks, files listed |
| `untracked` | untracked, not ignored files | blocks, files listed |
| `submodules` | submodules with work that is not committed there, each asked itself: every commit the index records, at any depth | blocks |
| `liveChats` | Monolith chats in the worktree with a running process | blocks, titles listed |
| `cliWorktrees` | the CLI's own worktrees inside this one (`.claude\worktrees\*`; a chat here used EnterWorktree, and they may be in an ignored folder) | blocks, folders listed |
| `locked` | `git worktree lock` (with its reason) | blocks |
| `commitsPastBase` | `rev-list --count <base commit>..HEAD` | warns: the branch keeps them |
| `unnamedCommits` | a worktree of somebody else's with a detached HEAD: commits no branch, tag or remote has | blocks: they go with it |
| `unpushed` | past the upstream, else past the base and not on any remote | warns |
| `savedApprovals` | the worktree's `.claude\settings.local.json` exists (BG-53) | warns: they go with it |
| `chats` | stored chats of the worktree | warns: they become read-only |
| `outsideSessions` | always: terminals and the CLI's agent view cannot be seen | unknown |

`git_worktree_check` runs the checks for a worktree Monolith did not make, by the folder its repository lists, without those about chats and the base. A check that cannot run (git failed, or works in another folder than this: a worktree without its `.git` file lies inside another checkout) is `unknown` and names why; a worktree git calls prunable counts as gone. `worktree_remove` runs every check again and refuses with `worktreeNotClean` while one blocks, and with `confirmationNeeded` while an `unknown` id is missing from `confirmed` (the user's ticks). Then it removes every junction and symbolic link inside the worktree **as a link** (`monolith_git::links::remove_links`: never entered, the target untouched), runs `git worktree remove` (`--force` only when it removed links, since git would see a removed tracked link as a deleted file; the checks just passed), prunes when the folder is gone anyway, removes the empty `<repo-hash>` folder and marks the row removed. Ignored files (copied includes, build output) go with the folder.

**Finding (2026-11-24, git 2.51.0.windows.1).** `git worktree remove --force` follows a directory junction inside the worktree and deletes the files of its target. Without `--force` git refuses, because it lists the junction as untracked. This is the planted-junction vector of brief §9.1 (BG-56's open spike), and why links are removed first. Junctions in ignored folders (`node_modules`) do not block the checks and are removed as links.

## IPC

```rust
// apps/desktop/src-tauri/src/worktrees.rs (area block "Worktrees" in ipc.rs)
worktree_plan(project_id, repo: Option<RepoId>) -> WorktreePlan   // reads only; runs no hook
worktree_create(project_id, repo: Option<RepoId>, branch: WorktreeBranch, base, hooks: Vec<sha>) -> WorktreeCreated
                                                             // trustRequired, hooksChanged, worktreeExists, branchInUse, git codes
                                                             // WorktreeBranch: new { name } | existing { name }
git_worktree_check(repo, path) -> RemovalCheck               // a worktree Monolith did not make
worktree_list(project_id: Option<ProjectId>) -> Vec<Worktree> // removed ones included
worktree_removal_check(worktree_id) -> RemovalCheck
worktree_remove(worktree_id, confirmed: Vec<String>) -> RemovalDone // worktreeNotClean, confirmationNeeded
// changed signatures
session_start(project_id, profile_id, options, worktree_id: Option<WorktreeId>, on_events)
project_trust_status(project_id, session_id, worktree_id: Option<WorktreeId>)
project_trust_accept(project_id, fingerprint, session_id, worktree_id: Option<WorktreeId>)
```

- `WorktreePlan {problem, problemDetail, git, gitVersion, checkout, bases[{name, current, upstream}], defaultBase, name, branch, path, location, hooksDir, hooksPathSetting, hooks[{name, path}], trusted, includes, includesTotal, ports, cliWorktrees[{path, branch, locked}]}`. `problem` is one of `projectMissing`, `notARepository`, `noCommits`, `gitMissing`, `gitTooOld`, `gitUnusable`, `gitFailed`, `repoUnknown`, `repoRefused`, `hooksUntrusted`.
- `WorktreeCreated {worktree, copied, skipped, warning}`, `RemovalCheck {path, branch, worktree, checks[{id, state, count, items, detail}], canRemove, needsConfirm, cliWorktrees[{path, branch, locked}]}` (`worktree` is null for one Monolith did not make), `RemovalDone {linksRemoved}`.
- Refusal codes: `trustRequired`, `worktreeExists`, `branchInUse`, `worktreeBusy` (one create per project, one removal per worktree), `worktreeRemoved`, `worktreeMissing`, `worktreeNotClean`, `confirmationNeeded`, `linksUnremovable`, and the git codes above.

## Events

None. Worktree changes are the user's own clicks, and the UI reloads `worktree_list` after them. A worktree chat's `processStarted` carries its `cwd` as any chat's does.

## Store

`0004_w2-11_worktrees.sql`: table `worktrees (id, project_id → projects ON DELETE CASCADE, path, path_key, branch, created_at, removed_at, data)`, a unique index on `path_key` for live rows only, and `sessions_worktree` on `sessions.worktree_id`. API: `upsert_worktree`, `get_worktree`, `list_worktrees(project, include_removed)`, `set_worktree_removed`, `sessions_in_worktree`.

## UI

- **New chat** (docs/design/redesign/chat.md 2.10, H16). The project list (`components/composer/ProjectMenu.svelte`) shows the picked project's worktrees under it as picks (`worktrees.of`), and "New worktree", which opens Git's dialog of a new worktree on the project's own repository (`git.newWorktree`). The pick belongs to the draft (`HomeStore.worktreePick`, per project, over with the project or the chat's start); Send starts the chat in it (`session_start` with the worktree). The chip then reads "atlas, cedar-3f2" with the branch icon. Git's "New chat" on a worktree's row opens New chat with that worktree picked.
- **New worktree** (`components/git/worktrees/NewWorktreeDialog.svelte`, docs/design/redesign/git.md 2.9): a new branch from a base or an existing branch, the folder it goes to, and the `.worktreeinclude` files it copies.
  - Untrusted project: "Trust the project folder first: git runs its hooks." with "Review folder…" (the trust dialog with `then: 'worktree'`), and Create disabled.
  - "Create" runs `worktree_create` with the hooks the plan showed (`hooksChanged` reads the plan again), and what asked for it goes on: New chat picks the worktree (`WorktreesStore.askCreate(request)`, its `oncreated`). Its first chat asks for the worktree folder's own trust, unless the folder runs exactly what the trusted project runs (the portable fingerprint, docs/design/redesign/chat.md 6.7): then the worktree gets its own record at that launch.
- **Header.** `components/chat/header/ChatHeader.svelte` names the branch after the title, and marks a removed worktree. Open folder and Remove worktree… left the chat menu (CH-4): they are Git's (the worktree's menu in the refs: Show in Explorer, Remove) and the Files panel's; `worktree_open_folder` went with them.
- **Removal dialog** (`components/git/worktrees/RemoveWorktreeDialog.svelte`). Every check with its state, the files of blocking ones, a tick for each `unknown` one, the notes, and "The branch … stays". The CLI's own worktrees (V1, F18: EnterWorktree leaves `.claude\worktrees\<name>` on `worktree-<name>`, locked) are rows of Git's list with their lock; Monolith never unlocks or removes one. Remove is enabled only when `canRemove` and every `needsConfirm` id is ticked.
- Store `stores/worktrees.svelte.ts`, pure rules in `lib/worktrees/model.ts`, labels in `lib/i18n/en/worktrees.ts`.

## Dev mocks and snapshots

- Area `apps/desktop/src/lib/dev/mocks/worktrees.ts`, flags:
  - `worktree`: a repository project with branches, a post-checkout hook through `core.hooksPath`, `.worktreeinclude` files, a CLI worktree and the seeded worktree chat `mw1`;
  - `worktree-untrusted`: the project folder not trusted yet, so creation is refused;
  - `worktree-dirty`: changed and untracked files, so removal refuses.
- Snapshot scenarios (`scripts/ui-snapshot.mjs`): `worktree-home`, `worktree-create`, `worktree-create-untrusted`, `worktree-trust`, `worktree-chat`; the removal's are Git's (`git-dialog-remove-worktree`, `git-remove-worktree`).

## fake-claude and tests

- fake-claude needs no scenario: it reports its cwd (`system/init` `cwd`, the start log's `cwd`) and logs `PORT` and `MONOLITH_PORT_RANGE`.
- `crates/runtime-tests/tests/structured_worktree.rs`: the chat runs in `chat_dir`; the main-checkout rules are in the settings and in `--disallowedTools`, and only in the flag under `allowManagedPermissionRulesOnly`; the ports; the worktree folder's own trust.
- `apps/desktop/src-tauri/src/worktrees.rs` tests, on temporary repositories with an isolated git configuration:
  - with `core.hooksPath` pointing at a `post-checkout` fixture, create is refused before the project's trust and the hook does not run; after the trust the plan names the hook's path and create runs it once;
  - the branch and the copied includes, with the protected name skipped;
  - the worktree folder's own trust;
  - removal refused with the changed files listed, a lock that blocks, a commit past the base that warns;
  - the CLI's locked worktrees named, and one inside the worktree that blocks even when ignored;
  - a junction's target untouched after removal.
- `crates/monolith-git` tests: porcelain parsers, `locate`, add and remove, hooks through `core.hooksPath`, includes, links, ports, the location function and the in-repo exclude line.

## Open questions

- S3 (V1 part C): trust carry-over and nesting for `InRepo`; then flip `LOCATION`. The `InRepo` deny rules miss top-level entries created after the launch.
- Whether the CLI accepts a `Write(...)` path rule exactly as `Edit(...)` (permissions.md says Edit rules cover every file-editing tool, so the Edit rule alone already covers Write); check it in V1.
- Sessions started outside Monolith inside a worktree cannot be detected; the removal dialog asks the user instead.
- Location and branch-prefix settings (BG-62) are not offered; the defaults are fixed (L6).
