# Redesign spec: Git profiles (identities)

Area: the Git profile store, Settings › Git profiles, hosts and their sign-ins, signing, the profile of each repository, what makes the app, the agent and the terminal commit and push as that profile, the cards "Git profile" and "New worktree" of Settings › Projects, the link to the browser's identities.
Screens: `sgp shost gitm gitr sproj webp`.
Written 2026-11-24 from branch `rebrand` at b6edab5 (831afb9 plus the rename), aligned on 2026-11-25 with the sibling specs of this folder (7.1). Reference: the UI reference folder outside the repo (`screens/`, `html/`, `mock.css`, `tokens.json`, `icons.json`, `prototype.html`). **Extension** marks something that is not drawn.

Token names are those of `tokens.json`, primitives those of `design-system.md` 2.10. Sizes are CSS px. Text is Geist 13.5 unless said. "Own mode", "machine profile" and the other terms are defined in section 0. Facts marked **[checked]** were run on 2026-11-24 with git 2.51.0.windows.1 and Git Credential Manager (GCM) 2.6.1, **[source]** were read in the program's public source (appendix A); **[verify]** marks what could not be run here.

---

## 0. Decisions

| # | Decision | Why |
|---|---|---|
| P1 | The profile of a repository is stored by the app **and written to the repository's local git config on the click**, as plain keys, with the values that were there before kept for an exact undo. No include line, no global config write, no identity in the `GIT_CONFIG_*` variables of agents and terminals. | 0.1, 0.3 |
| P2 | Git processes the app itself starts get the same identity again from the command scope and the environment; helpers and programs a repository's own settings name are pinned off, and what cannot be pinned is confirmed first (`git.md` 6.10). | The app must do what the chip says even when the config could not be written or was changed; a repository must not run a program or redirect a push on the user's click |
| P3 | Every profile except one has its own credential namespace in GCM (`monolith-<id>`) and its own config folders for gh and glab. The imported first profile is the **machine profile**: namespace `git`, default gh and glab folders, the user's own `~/.ssh` setup. | GCM stores every GitLab OAuth sign-in under the one account name `oauth2` and looks it up by the requested user name, so `credential.<url>.username` cannot tell two GitLab accounts of one host apart and breaks the sign-in when it is set **[source]**. gh keeps tokens per host and login, so a folder per profile separates accounts; glab keeps one token per host whatever the folder **[source]** (6.9) |
| P4 | No secret is ever in the database, a settings row, a log, an IPC result or a child's argv or environment. Secrets live in Windows Credential Manager through GCM (or gh, glab, ssh-agent, gpg-agent). The app sees a token only inside one Rust call. | Lead's ruling; C2 by analogy |
| P5 | In own mode git never asks for an account: a missing or refused sign-in is a typed error, and the one place that signs in is the Connect dialog, after a click on "Sign in". Where git's own sign-ins are used, git asks as it would in a terminal (Credential Manager's window, the Prompt dialog of `git.md` 6.11), only for an operation the user started. Nothing asks in the background. | One action in one place. A profile's sign-in is checked and named; a window that opens in the middle of a push is neither |
| P6 | What the chip shows is what is used. 0.2 says it for every state. | The chip reads "Commit and push as" |
| P7 | First start: the user's own git identity becomes the first profile. Nothing is written anywhere. | Drawn screens always have a profile |
| P8 | The agent and the terminal need nothing injected for the identity: the repository's config carries it. They get only `GH_CONFIG_DIR` and `GLAB_CONFIG_DIR` where a profile isolates them, and `safe.directory` pairs for a folder the user trusted (`git.md` 6.12). | A chat in one project works in several repositories with different profiles (`gitr`, `gits`) |
| P9 | Browser identities are keyed by `GitProfileId`; the contract is `browser.md` B2, B3, 6.1, 6.2. This area implements the list, the marks and the retirement. | User's choice `bid: gitp` |
| P10 | Colours are given by the app (the first unused ring colour of `design-system.md` 2.3) and not chosen. | Not drawn; a good default exists |

### 0.1 How the identity reaches git

| | A. Keys in the repository's local config (**chosen**) | B. Pairs `GIT_CONFIG_COUNT/KEY/VALUE` in the environment | C. One include line or router file (as a line in the repository, or through B) |
|---|---|---|---|
| Belongs to a repository | yes | no: one process, one identity. A chat in `atlas` that runs `git -C libs/billing-sdk commit` would commit as atlas, because the command scope beats local config **[checked]** | yes with `includeIf "gitdir/i:"` **[checked]** |
| Reaches the app, running chats and terminals, hooks, other tools, WSL | all, at once (WSL: name and e-mail; section 9 row 22) | only processes the app starts later | through B: the app's children only, edits at once. As a line: all but WSL (a missing path is ignored **[checked]**, the machine's identity is used silently) |
| Agent shells that filter variables | not affected | a filter that drops names with KEY but keeps the count (Codex `shell_environment_policy.ignore_default_excludes = false`; off by default in its current source) leaves the count without `GIT_CONFIG_KEY_0`: **every** git command then exits 128 "missing config key" **[checked]** | through B: the same |
| Sandboxed agent or second Windows user | not affected | not affected | a file that exists but cannot be read is fatal for **every** git command, exit 128 **[checked]**. Codex's Windows sandbox runs commands as separate local users that read by inherited rights **[source]** |
| An agent changes the local config | its own commits and other tools follow; the chip shows it (drift, 6.4), the app's own commits do not (P2) | no effect on children of the app | through B: no effect; as a line: as A |
| Left in the repository | the keys, until the undo | nothing | one line, or nothing |
| Undo | per key; byte-identical file for single values **[checked]** | – | one line, or – |
| Editing a profile | rewrites its repositories on that click; failures are listed and retried on a click | nothing | one file, at once |
| Visible with git's own tools | `git config --show-origin` | no | yes |

B stays in use for the app's own git children, where the app owns the whole environment (P2).

### 0.2 States of a repository and what is used

**Own mode:** a profile that is not the machine profile and has at least one connected host. **Author-only:** not the machine profile, no host. `source` is `RepoIdentity.source` (6.2).

| source | Chip | App commit | App push, publish, pull requests | Agent, terminal, other tools |
|---|---|---|---|---|
| `assigned`, own mode | ring, label | the profile | the profile's sign-in for the remote's host; `hostNotConnected` when that host is not connected | the repository's config: the same; an unconnected host asks in the profile's own namespace, never with another account |
| `assigned`, author-only | ring, label | the profile | git's own sign-ins | the same |
| `assigned`, machine | ring, label | the profile | the machine's sign-ins | the same |
| `inherited` (a submodule of an assigned repository) | as its superproject | as `assigned` | as `assigned` | the same |
| `matched` (the effective e-mail is a profile's, nothing assigned), machine or author-only | ring, label | the same name and e-mail | git's own sign-ins | git's own config: the same e-mail |
| `matched`, own mode | ring, label | the first app write (commit, push, pull, fetch, publish) assigns it first (P1), then as `assigned` | as `assigned` | until then git's own config |
| `own` (no profile has this e-mail) | neutral ring, initials and name from the config | as the config says | git's own sign-ins | the same |
| `none` (no identity anywhere) | "Choose a Git profile" in `attentionText`; Commit is disabled | refused `noIdentity` | git's own sign-ins | git fails |

Fetch and pull of an own-mode profile on an unconnected host are tried without a prompt and end in `notSignedIn`. A background fetch (`git.md` 6.14) never asks and never assigns.

### 0.3 Where `git.md` decides otherwise (G4, 6.3, GT-3)

`git.md` hands a generated router file (`map.gitconfig`, `repos/<hash>.gitconfig`, `profiles/<id>.gitconfig`) to the app's git, to agents and to terminals through `GIT_CONFIG_*` with `include.path`, writes nothing into repositories, keeps a profile "This computer", and gives a new repository a profile by itself (host and owner, else the one used last). For the app's own git both specs end at the same point (command scope, P2). They differ for agents, terminals and other tools.

For G4: nothing in the user's repositories, so no undo, drift or retry and nothing left after an uninstall; an edit is live at once; an agent's `git config` cannot change what the app's children use.

Against G4:
1. Only the app's children have it. An editor, a terminal outside, WSL or a hook runner with a clean environment commits in the same repository as somebody else. `index.html`: "The Git profile belongs to the repository".
2. An unreadable router file ends **every** git command of an agent **[checked]**, and its folder is meant to have a protected DACL, which gives Codex's sandbox users no right at all **[source]**.
3. A shell filter that keeps the count and drops the keys does the same **[checked]**.
4. The command scope silently beats a `user.email` the user set in that repository by hand. With automatic assignment a commit gets an author nobody picked.
5. `providers-codex.md` (6.4.5, 7.1) is written for P1: per chat `set` and `unset` from `ToolEnv`, no `GIT_CONFIG_*` identity.

**Ruling asked of the lead:** P1 for agents, terminals and other tools; no automatic assignment that changes an author (0.2); the first profile is the imported machine profile and `own` shows a repository's own identity, so no "This computer" entry exists. **If the lead keeps G4:** 6.3 loses `state`, `applied`, `previous`; 6.4 and 6.5 become the writer of those files; the dot, "Not written yet" and "Try again" go; `ToolEnv` (6.14) carries the three pairs; everything else here stays. Conditions then: the files lie outside the protected DACL (they hold names, e-mails, addresses and paths, no secret) and are replaced atomically; the pairs are appended to a count the user has; Codex gets them through the thread's `shell_environment_policy.set`; a repository with an identity of its own keeps it until a pick.

---

## 1. Current state

There is no Git profile code. The identity of every commit is whatever `git.exe` finds; every account uses the machine's sign-in; the app never fetches, pulls or pushes.

### 1.1 Rust

| File | LOC | Responsibility today |
|---|---|---|
| `crates/monolith-git/src/run.rs` | 388 | `locate` (absolute PATH entries only), `Git` (exe + the user's default environment block minus `REPOSITORY_VARIABLES`), `Kind::{Read,Write}`, `GIT_TERMINAL_PROMPT=0`, `-c core.fsmonitor=false`, `HookConsent`, `GitError` codes. Minimum git 2.36 |
| `crates/monolith-git/src/write.rs` | 357 | stage, unstage, commit/amend (`--file=` temp file), switch, branch create; `WriteOp::hooks`, `hooks_present` |
| `crates/monolith-git/src/{repo,history,porcelain,discover,includes,links,location,ports}.rs` | 303, 334, 545, 186, 224, 127, 181, 48 | roots, worktrees, status, log (`LOG_FORMAT` has no author e-mail), diffs, repository walk, `.worktreeinclude`, links, worktree folder, ports |
| `apps/desktop/src-tauri/src/git.rs` + `git/tests.rs` | 1256 + 675 | `GitView` (repository ids per run), `git_repos git_status git_log git_commit_details git_diff git_hooks git_stage git_unstage git_commit git_switch git_branch_create`; workspace guard on every call; hooks gate (`gate`, line 1057) |
| `apps/desktop/src-tauri/src/worktrees.rs` | 997 | `WorktreeState::git` (the one `Git`), create with trust, `.worktreeinclude` copies, removal checks |
| `apps/desktop/src-tauri/src/trust.rs` | 555 | `project_trust_status`, `project_trust_accept`; rows `project.trust.<id>`, `worktree.trust.<id>` |
| `apps/desktop/src-tauri/src/projects.rs` | 426 | `projects_list project_add project_rename project_remove project_reveal` |
| `apps/desktop/src-tauri/src/{profiles,accounts,ops}.rs` | 1045, 728, 192 | AI accounts (called `Profile`), kinds, folder rules, project defaults. Not Git identity; the AI accounts area removes kinds and rules |
| `crates/monolith-adapter-claude/src/env.rs` | 970 | Appendix B child environment; `ChildEnvSpec.additions` limited to `MONOLITH_*` and `MONOLITH_ADDITIONS`; `USER_ALLOWLIST` |
| `crates/monolith-adapter-claude/src/plugin.rs` | 1604 | generated `--settings`: deny rules for `archive runtime db browser bin`, allowed settings keys |
| `apps/desktop/src-tauri/src/shells/{mod,env}.rs` | 570, 70 | the user's terminals: default block + `TERM_PROGRAM=Monolith`; `shells/tests.rs:140-185` forbids session and account names in these files |
| `crates/monolith-store/src/{lib,codec,migrations}` | 937, 155, 4 SQL | one SQLite file, `PRAGMA user_version`, JSON in `data` beside copied columns, `path_key` |
| `crates/monolith-core/src/{model,ids,paths,redact}.rs` | 612, 130, 111, 99 | `Project { repo: Option<RepoInfo> }` (always `None` in the app), id newtypes, `Paths::protected_dirs` (6), log redaction |
| `crates/monolith-browser/src/{identity,data}.rs`, `src-tauri/src/browser/{mod,choices}.rs` | 218, 446, 665, 261 | `Identity::Account(ProfileId)`; folders `acct-<id>`; changed by `browser.md` BR-1 |
| `crates/monolith-lsp-manager/src/{net,catalog,grant}.rs` | 461, 593, 69 | the only HTTPS client (`ureq` + native-tls, same-host redirects, caps), `banned_host`, click grants |
| `crates/monolith-pty/src/process.rs` | 331 | `PipeChild`/`PipeConfig` with kill-on-close job and `silent_breakaway` (the browser a sign-in starts outlives it) |

### 1.2 Frontend (`apps/desktop/src/lib/`)

| File | LOC | Responsibility today |
|---|---|---|
| `git/store.svelte.ts`, `git/api.ts`, `git/model.ts`, `git/index.ts`, `git/open.ts` | 505, 70, 181, 11, 28 | repositories per project, freshness, click-only writes, hooks prompt; `initials`, `nameHue` for author marks |
| `components/git/CommitBox.svelte` | 129 | message and Commit; no identity |
| `components/git/CommitGraph.svelte:218-221` | 279 | author mark: hue from the name |
| `components/git/HookDialog.svelte` | 81 | names hooks before a write |
| `components/SettingsDialog.svelte`, `components/settings/sections.ts`, `stores/ui.svelte.ts` | 81, 86, 230 | settings dialog 880×600, section registry (`SETTINGS_SECTIONS`, pinned by `settings/sections.test.ts`) |
| `components/settings/ProjectsSection.svelte` | 76 | flat project list; line 76 is a dead note |
| `components/RemoveProjectDialog.svelte`, `stores/projects.svelte.ts` | 44, 104 | rename, remove, reveal, add |
| `components/browser/IdentityChip.svelte`, `browser/store.svelte.ts` (`defaultIdentity`) | 104, 627 | identity by AI account |
| `components/ProfileAvatar.svelte` | 26 | filled circle of an AI account |

### 1.3 State, settings, events, IPC

Stores: `GitStore` (memory), `AccountsStore`, `BrowserStore`, `ProjectActions`. Settings rows that exist and touch this area: `browser.identity.acct-*`, `browser.settings`, `accounts.rules`, `accounts.projectDefaults`, `ui.defaultProfile`. Events: `FsChangeBatch.git` (a `.git` change) from the workspace watcher drives Git refreshes. No event of this area exists.

### 1.4 Tests that pin behaviour

`crates/monolith-git`: `run.rs` 3, `write.rs` 5, `repo.rs` 2, `history.rs` 4, `porcelain.rs` 7, `discover.rs` 2, `includes.rs` 3 (isolated config through `testing::git`, `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM`). `src-tauri/src/git/tests.rs` 15. `env.rs` `poisoned_parent_environment_gives_the_exact_child`, `allowlist_and_additions_are_enforced`. `shells/tests.rs` `shells_and_sessions_do_not_know_each_other`, `a_poisoned_parent_leaves_the_shell_with_the_users_block_plus_term_program`. `paths.rs:109` (6 protected folders). `monolith-store/src/tests.rs` migrations (142-240, 1279). Browser identity tests (listed in `browser.md` 1). UI: `git/store.test.ts`, `git/model.test.ts`, `settings/sections.test.ts`, `browser/store.test.ts`.

---

## 2. Target

### 2.0 Shared pieces

Built from the design system's `ProfileRing`, `HostBadge`, `MasterRow`, `CardList`, `SettingRow`, `AddRow`, `Switch`, `Select`, `Menu kind="pick"`, `Popover`, `Dialog` (440 and 520), `ConfirmDialog`, `ChoiceTiles`, `Checkbox`, `Input`, `Spinner`, `EmptyState`, `ErrorState`, `LoadingState`; the page frame is `MasterDetail`, `DetailHead`, `RowState` of the Settings area (`accounts-settings.md` 5.1). Numbers below are the pictures'; where a primitive has its own number (card radius 8, group label 400, letters 18 in a 44 px ring: DS C6, C7) the primitive wins.

**`GitProfileMark`** `{ label, color, size }` = `ProfileRing` with the letters worked out here: circle, transparent inside, inset 2 px ring in the profile's colour, two letters 600, letter-spacing -0.02em, `text`. Sizes used: 18 (select), 20 (chip, graph), 24 (compact menu, Settings › Browser), 28 (list, commit menu), 44 (head). Letters of a profile: two or more words (split at spaces, `.`, `_`, `-`): first letter of the first two, upper case ("Open source" → OS); one word: its first two code points, first upper, second lower ("Personal" → Pe). Empty: "?". `aria-hidden`; the label stands beside it or is the button's name.

Ring colours in the order new profiles take them (first unused): the profile list of `design-system.md` 2.3 (`#8457c9 #2f6fd0 #12877d #b03f8e #5a5fd0 #4a7193 #b4552d #6b7230`), one constant in `monolith-core` exported with the bindings. With all eight taken the list starts again.

**`AuthorRing`** `{ name, email, size }` (the name `git.md` uses; one component for the graph, the commit, blame, Settings): the profile's ring when the e-mail (lower case) belongs to a profile (its e-mail, one of its hosts' commit e-mails, or a known no-reply address of one of its hosts), else the person's letters by `git.md` 2.0 (first letters of the first and last word; one word: its first two letters) and a colour by hash of the lower-case e-mail from `AUTHOR_RINGS` (`design-system.md` 2.3). Tooltip: name and e-mail.

**Select button**: DS `Select` or `Menu kind="pick"` with the `Button outline sm` trigger: height 26, padding 0 9, gap 8, radius 8, border `lineStrong`, weight 400, ring 18, label with ellipsis (max 220), `down` 12.

**Profile menu** (`ProfileMenu`, always `kind="pick"`: it only picks). Two forms: *rich* (322 wide, rows 57: padding 8 10, gap 12, ring 28, label, second line 12.5 `textFaint` "name, e-mail", `check` 16 on the current) and *compact* (230 wide, rows 40, ring 24, label, `check` 16). At most 60 % of the window high, then it scrolls. Up/Down/Home/End, type-ahead, Enter or Space picks, Esc closes and returns the focus.

### 2.1 `sgp` Settings › Git profiles

The window, its menu and the two-column frame are `accounts-settings.md` 2.1 (AS-1). Section id `gitProfiles`, label "Git profiles", menu icon `branch` 15, second group, after "AI accounts"; the page is a `MasterDetail`.

**List column** 224 wide, padding 0 10, right border 1 px `line`.
- Profile row 203×48, radius 6, padding 0 10, gap 11, rows 1 px apart: mark 28, label `textNav`, selected: `selected` + `text`, hover `hover` + `text`. Order: as created.
- "New profile": 40 high, `plus` 17 `textMuted`, label `textNav`, gap 11. Opens the New profile dialog. Hidden at 20 profiles.

**Detail column** padding 0 34 10, content 530 wide, 22 px between blocks, scrolls alone.
- Head (`DetailHead`), 44: ring 44, gap 8, label h3 21/600 -0.015em (ellipsis), spacer, `dots` button 30×30 icon 16, accessible name "Rename, remove". Menu (200 wide, rows 36): **Rename** (the h3 becomes a field 30 high with the text selected; Enter or blur saves, Esc restores), **Remove…**.
- Card "Author" (`CardList density="settings" labelTone="plain"`: label 13.5/400, gap 8), rows 43 (padding 11 14, gap 13, 1 px `line` between):
  - **Name**, **Email**: label `text`, value `textMuted` right-aligned, ellipsis at 60 %. The row is a button; on click the value becomes a field 250×28 (border `lineStrong`, radius 8, padding 0 10, text selected; the row keeps its height). Enter or blur saves, Esc restores. Invalid: border `errorText`, a 12.5 `errorText` line under the label ("Enter a name", "Enter an email"). While saving the value shows a 12 px spinner.
  - **Sign commits**: switch 34×20.
  - **Signing key** (**Extension**, only while the switch is on): select button with the key's name. Menu 322 wide: groups "SSH keys" and "GPG keys" (12.5 `textFaint`, padding 8 10 4), rows two lines (name; "Ed25519, SHA256:abc…" or "name, expires 2027-03-01"), `check` 16; last row "New SSH key" (`Menu.Add`). Left of the select, only with an SSH key chosen: ghost button 26 "Copy public key".
- Only when something is pending, between the cards: one 12.5 line `attentionText` "Not written yet: infra, web" + ghost button 26 "Try again" (**Extension**; names of repositories, three and then "and 4 more"; tooltip per name gives the reason).
- Card "Hosts":
  - Host row 60 (59 + line; padding 11 14, gap 13): `HostBadge` 26 (radius 7, `selected`, 12/700: G GitHub, L GitLab, B Bitbucket, F Gitea and Forgejo, A Azure DevOps, S SSH); two lines, line height 1.4: name, then 12.5 `textMuted` "username, address" (only the address while the user name is unknown); `chev` 15 at the right, turned 90° while open (150 ms). Hover `hover`. A click opens the row and closes another.
  - Open row: block padding 2 14 14 53; lines 38 high, label `textMuted` (flex 1) and a select button: **Sign in with** (methods of 6.9 that exist on this computer), **Account** (only GitHub on the machine profile with several accounts in Credential Manager), **Commit email** (2.1.1), for SSH also **Key**. Opening a row checks the sign-in, at most every 5 minutes (6.11; no other check without a click). Then, padding-top 8: ghost button 26 "Sign in again" (SSH: "Check"; token: "Replace token"), spacer, outline button 26 `errorText` "Disconnect". With an SSH key also ghost "Copy public key" after "Check".
  - Last row 43: `plus` 17 `textMuted`, gap 13, "Connect a host" `textMuted`; hover `hover` + `text`. Opens `shost`.

| State | Shown |
|---|---|
| First start, import running | detail: 12 px spinner and "Reading your Git settings" centred |
| No profile | list: only "New profile"; detail centred: "No Git profile" 15/600, 12 under it a primary button "New profile" |
| Git missing | above the cards a row card: "Git is not installed" `errorText`, ghost "Get Git" (link dialog); profiles stay editable, hosts and keys are disabled |
| Database not open | detail: "Git profiles could not be read" and "Try again" |
| Host signed out | second line "Signed out, github.com" in `errorText` |
| Host unreachable at the last check | second line "Could not be reached, git.example.com" in `attentionText` |
| Checking | 12 px spinner instead of the chevron |
| Switch on without exactly one obvious key | the key menu opens at once; closing it without a choice turns the switch back off; with no key at all the menu holds only "New SSH key" |
| Signing probe failed | 12.5 `errorText` under "Signing key": "Signing with this key failed" and the first line of the program's message |

**New profile dialog** (**Extension**): 440 wide, radius 14, padding 22, gap 16, h4 19/600 "New Git profile"; card with three rows 56 (label, field 250×32): "Profile" (placeholder "Work"), "Author" (prefilled with the first profile's name, or the repository's own name when opened from the commit menu of an `own` repository), "Email" (prefilled the same way); Cancel, primary "Create". Errors as 12.5 `errorText` under the label. The new profile is selected.

**Remove dialog** (**Extension**): 440, "Remove {label}?", one sentence when repositories use it: "billing-sdk and infra go back to their own Git settings." (three names, then "and 4 more"); own mode with sign-ins: checkbox row "Sign out of gitlab.com, github.work.example.com", on; Cancel, danger "Remove". The machine profile never shows the checkbox: its sign-ins belong to the user's other tools. Its browser tabs close and its browser data goes (`retire`).

**Disconnect** asks (440): "Disconnect {host name}?" / own namespace: "{username} is signed out of {address} on this computer." / machine sign-in: "Monolith forgets it. Your other Git tools stay signed in." (also a gh login that another folder uses, 6.10) / SSH: "Monolith forgets it. The key file stays."; Cancel, danger "Disconnect".

#### 2.1.1 Commit email

Menu (322, one-line rows): the profile's e-mail (first; stored as "none"), the host's own address if it told one, the no-reply address (6.11), "Other…" (the button becomes a field). The choice applies to repositories whose push remote is on that host. Default: the profile's e-mail.

### 2.2 `shost` Connect a host

Dialog over the settings window (backdrop 55 % again): 520 wide, radius 14, border `lineStrong`, `card`, padding 22, gap 16.
- h4 "Connect a host" 19/600.
- Grid 2 columns, gap 8, `role=radiogroup` (arrow keys move in the grid): tiles 48 high, padding 10 12, gap 12, border 1 px `line`, radius 8, hover border `lineStrong`, chosen border `text`: letter tile 26 + name: GitHub, GitLab, Bitbucket, "Gitea, Forgejo", Azure DevOps, "Other, over SSH". Chosen at first: the first kind this profile has not connected.
- Card with rows 56 (padding 11 14): **Address** + field 250×32, default by kind (6.9), placeholder when there is no default. **Extension** rows, only when they have a choice or are needed: **Sign in with** (select; only with more than one method; GitLab CLI is left out when it is in use for this host, 6.9), **Account** (select; GitHub with GCM when accounts of this host are already signed in on this computer: the names, then "Another account"), **Token** (password field; second line a 12.5 link "Create a token" through the link dialog), **Email** (Bitbucket token), **Key** (SSH: "Default key", the keys, "New SSH key").
- Foot: spacer, ghost "Cancel", primary "Sign in" ("Connect" for SSH, for a token and for an account that is already signed in).

| State | What changes |
|---|---|
| Address not valid | field border `errorText`, 12.5 line under the label |
| Waiting for the browser | fields disabled; left in the foot 12 px spinner + 12.5 `textMuted` "Finish the sign-in in your browser"; primary disabled; Cancel ends the process |
| Waiting for a window of Git Credential Manager (its sign-in, its code) | "Finish the sign-in in the window that opened" |
| Code (gh, glab) | the card is replaced by the code in mono 19, ghost "Copy", primary "Open the page" (link dialog) |
| Which account | radio rows with the accounts, primary "Continue" |
| New SSH host | rows "Host key" (mono 12.5 fingerprint, second line "Published by GitHub" when it is pinned in the app, else "New to this computer"), primary "Trust this key" |
| Host key differs from the known one | `errorText` "The host key of {address} changed"; no primary button; Cancel |
| A passphrase is asked | the Prompt dialog of `git.md` 6.11 over this one |
| Checking | spinner + "Checking the sign-in" |
| Another account than before (only "Sign in again") | "You signed in as {actual}. This host was {expected}.", buttons Cancel, "Use {actual}" |
| Failed | 12.5 `errorText` above the foot (6.19); primary reads "Try again"; after a failed browser sign-in to GitHub also ghost "Use a code instead" |
| Done | the dialog closes, the new host row gets the focus |

"Sign in again" opens the same dialog without the grid: title "Sign in to {name}", address fixed. Esc cancels (a running sign-in is ended first); the settings window stays.

### 2.3 `gitm` Git profile of a commit

`IdentityPicker`, in the foot cell of `CommitBlock` (Git tab and Changes panel, GT-2). Left: chip button height 26, padding 0 6, max width 170, gap 7, 12.5/500 `textMuted`, hover `text` + `hover`: mark 20, label, `down` 12; accessible name "Commit and push as {label}". Right: Amend.

Menu: rich form, 322 wide, above the chip, right edge on the commit card's right edge (in the picture x 1105-1426, 14 from the window's edge), its bottom edge 6 above the line over the foot cell. Head "Commit and push as" 12.5 `textFaint`, padding 8 10 4. Rows as 2.0; the second line is the name and e-mail a commit in **this** repository would get. Last row over a 1 px `line` (margin-top 6, padding-top 11): `plus` 16 `textMuted` + "Add a Git profile" `textMuted` → Settings › Git profiles with the New profile dialog open.

A pick writes (6.4) and closes the menu. While it writes, the mark is at 50 %; a failure puts the old profile back and shows a 12.5 `errorText` line under the card with "Try again".

| State (not drawn) | Shown |
|---|---|
| `own` | first row, checked: neutral ring (`lineStrong`) with the initials, the repository's own name and e-mail; then the profiles |
| `none` | chip "Choose a Git profile" `attentionText`, ring without letters; Commit disabled |
| `assigned` but its keys were changed from outside, or could not be written | 7 px dot `attentionFill` at the mark's top right; in the menu the current row's second line reads "Changed outside Monolith" or "Not written yet" in `attentionText`; picking the row again writes it |
| The last push or fetch failed for its sign-in | the current row's second line reads "Sign in to {host name}" in `errorText` (the same words as the repository menu, `gits`) |
| A repository write is running | chip disabled |

### 2.4 `gitr` Another repository

The chip shows the profile of the repository in view and follows the repository menu at once (identities are part of the repository list). Nothing else of this area is on the screen. The repository menu's second line in `errorText` ("Sign in to GitLab") comes from `RepoIdentity.sign_in` (6.2) and is drawn by the Git area; picking such a repository works like any other, and where the Git area shows the failure (its strip, `git.md` 2.12) the one action "Sign in" opens `shost` for the repository's profile with the kind and address filled in (machine profile included).

### 2.5 `sproj` Settings › Projects

The page (list, head with Open folder, Rename, Remove, missing folder, Folders card, Trust card) is built by AS-4 (`accounts-settings.md` 2.7). This area builds two cards and the rows inside them:

| Card | Rows |
|---|---|
| **Git profile** | One repository: row 48 "Commits" + select button (ring 18, label). Several: one row each: `git` 16 `textMuted`, name (second line the relative path only when two share a name), select button. Nested repositories and submodules are listed, worktrees are not (they share their repository's config). Menu: compact form, then a line, then "Git's own settings" (clears the assignment and puts the old values back). Same dot and red line rules as 2.3 |
| **New worktree** (only when the project is in a repository) | Row 48 "Copy files", second line the patterns joined with ", " (`.env`) or "Nothing", ghost button 26 "Edit". Row 48 "Run", second line the command (mono 12.5) or "Nothing", "Edit" |

**Edit copy files** (**Extension**): dialog 520, title "Copy files", a mono field of 5 lines, one `.gitignore` pattern per line, caption 12.5 `textFaint` ".worktreeinclude"; Cancel, Save (Ctrl+Enter). It edits that file at the checkout root (the CLI's own worktrees honour it too); the write is version-checked through the workspace service; an empty list deletes the file. Errors under the field: "Not a relative path", "Protected file name", more than 50 patterns. **Edit run**: dialog 520, title "Run", one mono line, placeholder "pnpm install"; Cancel, Save. Stored in the app only, never read from the repository.

**What Run does.** The New worktree dialog (`git.md` 2.9) names the command under the copied files: "Then runs `pnpm install`". After the worktree exists **and has its own trust** (the trust dialog asks right after Create, as it otherwise does before the first chat; a worktree of somebody's branch may carry other scripts than the checkout), one terminal tab opens in the worktree's folder: the user's default shell started with the command as its argument, named "Setup, {project}" (`shellPanel.openSetup`, `shell.md` 2.8). The chat does not wait for it. A non-zero end leaves the tab with its "ended with code" bar. Once per worktree.

| State | Shown |
|---|---|
| Listing repositories | Git profile card: spinner 12 + "Looking for repositories" |
| No repository | one muted row "No repository in this folder"; New worktree hidden |
| Git missing, list failed | one row with the reason in `errorText` and "Try again" |
| A repository git cannot read | its row with the reason (12.5 `errorText`), select disabled |
| Not written, changed outside | as 2.3 (dot on the ring, second line in the menu) |
| `.worktreeinclude` changed on disk while the dialog was open | line "The file was changed" `attentionText`, buttons "Use the new file", "Save anyway" |
| Folder gone | both cards hidden (AS-4 shows its row) |

### 2.6 `webp` Whose sign-ins

The face and the engine are `browser.md` 2.4, BR-1 and BR-3: chip 30 high (padding 0 9, gap 7, 12.5/500, max 170, mark 20, label, `down` 12, tooltip "Signed in as"), compact menu 230 wide at top 38 under the chip's right edge, the profiles in Settings order, a 1 px `line` (margin 6 10), then `eyeoff` 22 + "Private". From this area: the list and its order, `GitProfileMark`, `profileOfProject(projectId)` (the profile of the project's root repository, else the only one its repositories share, else null), `profileOfHost(host)` (the only profile with that host connected, else null), and `retire` on removal.

### 2.7 Other places a profile shows

- Git tab: the "By" column (mark 20) and the commit's "Author" row (mark 20 + name) use `AuthorRing`.
- Settings › Browser, "Stay signed in" and the site rows (`browser.md` 2.11).
- Nowhere else. AI accounts keep their filled square avatars; a ring is always a Git profile or a commit author.

### 2.8 Keyboard

Section: Tab order list → head menu → rows. Lists are roving (Up/Down, Home/End); F2 on a list row renames; Enter on Name or Email edits. Host rows: Enter or Space opens, Esc inside an open row closes it. Dialogs: focus starts in the first field (Connect: the chosen tile), Enter is the primary button unless a menu is open, Esc closes the inner dialog only. No new global chord; Search (`SETTINGS_INDEX`, `COMMANDS`) finds "Git profiles", every profile by its label, "Add a Git profile" and "Projects".

### 2.9 Words

Methods: "Credential Manager", "GitHub CLI", "GitLab CLI", "SSH key", "Access token". Host names: GitHub, GitLab, Bitbucket, Gitea, Forgejo, Azure DevOps, SSH. All other words are in the tables above; i18n prefix `gitProfiles.` (and `settings.projects.*` for 2.5).

---

## 3. Remove

| What | Where | Proof or what must change |
|---|---|---|
| Dead note `settings.projects.rulesNote` and the whole old projects list | `components/settings/ProjectsSection.svelte` (76), `i18n/en/settings.ts:34,38` (`.body`, `.rulesNote`) | only used there (grep `rulesNote`: those two files); AS-1 and AS-4 remove the file |
| `nameHue`, author hue marks | `git/model.ts:177`, `components/git/CommitGraph.svelte:24,218-221`, `git/model.test.ts` | replaced by `AuthorRing`; `initials` in `git/model.ts:169` goes with them (a second `initials` lives in `chats.ts:141` for AI accounts and stays) |
| `Identity::Account`, `acct-` folders, `keep_asked`, `IdentityChip.svelte`, `browser_delete_identity` | listed with grep proof in `browser.md` 3 | done by BR-1; this area supplies the list |
| `RepoInfo` and `Project.repo` | `monolith-core/src/model.rs:71,77`; only `monolith-store/src/tests.rs:365` builds one, every writer passes `None` | optional: drop in the AI accounts migration, not here (many `Project { … }` literals) |
| `MAX_REPOS` as a per-list cap for identities | – | not removed: `git_project_profiles` uses the same 32 |
| Module docs "Monolith never fetches, pulls or pushes", "Never fetch…" | `monolith-git/src/lib.rs:17-18`, `write.rs:2-3`, `git.rs:15-17`, `git/store.svelte.ts` header | the Git area rewrites them with its network commands; this area's docs do not repeat them |

No settings key, IPC command or event of this area exists to remove. AI-account kinds, folder rules, project default account and their commands (`account_rules_set`, `project_set_default_profile`, `profile_set_kind`) belong to the AI accounts area; nothing here reads them.

---

## 4. Keep and restyle

| Kept | Where it goes |
|---|---|
| `locate`, the default environment block, no console, no shell, argv only, hook consent, workspace guard, repository ids, credential-file refusals | kept by GT-1's runner; extended by 6.7 and 6.8 |
| `.worktreeinclude` copy rules (§3.2 names, links, caps) | unchanged; its patterns are edited from `sproj` |
| Trust records and the review dialog | AS-4's Trust card; the gate of the setup run (6.16) |
| `project_add/rename/remove/reveal`, `RemoveProjectDialog` | AS-4 (page head); the sidebar's hover menus go with the shell area |
| Hooks dialog | becomes "This repository runs programs" (`git.md` 2.9, 6.10) and gains the rows of 6.8 |
| Per-identity browser folders, wipe and retention | `browser.md`; keyed by Git profile |

---

## 5. Build, frontend

### 5.1 Files

```
lib/git-profiles/
  port.ts        GitProfilesPort over the bindings; useGitProfilesPort(next) for tests and mocks
  model.ts       pure: letters, matchAuthor, menu rows, address defaults, commit e-mail options, error words
  store.svelte.ts   GitProfilesStore
  signin.svelte.ts  HostFlow: the Connect dialog's state machine
  index.ts       export const gitProfiles
lib/components/git-profiles/
  GitProfileMark.svelte  { label, color, size }          AuthorRing.svelte { name, email, size }
  ProfileMenu.svelte     { form: 'rich'|'compact', rows, current, onpick, head?, foot? }
  IdentityPicker.svelte  { projectId, repo, anchor? }     // chip + menu: gitm, gitr, Changes panel
  ProfileSelect.svelte   { identity, onpick, own: true }  // sproj; also the clone and publish dialogs of git.md
  GitProfilesPage.svelte  ProfileDetail.svelte  AuthorCard.svelte  SigningRow.svelte
  HostsCard.svelte  HostRow.svelte
  ConnectHostDialog.svelte  NewProfileDialog.svelte  RemoveProfileDialog.svelte  DisconnectDialog.svelte
lib/components/settings/projects/          (folder of AS-4; these four are this area's)
  ProjectGitCard.svelte  ProjectWorktreeCard.svelte  CopyFilesDialog.svelte  RunDialog.svelte
lib/i18n/en/gitProfiles.ts     lib/dev/mocks/gitProfiles.ts     scripts/ui/git-profiles.mjs
```

`git.md`'s `components/git/ProfileMenu.svelte { repo }` is `IdentityPicker`, its `AuthorRing` is this one: one implementation, imported by GT-2 (`CommitBlock`, graph, commit, blame) and by `browser.md`.

### 5.2 Store

```ts
export class GitProfilesStore {
  profiles: GitProfileView[]; tools: GitToolsView | null; importing: boolean; error: CommandError | null;
  identities: Record<RepoId, RepoIdentity>;            // from git_repos / git_project_profiles / git_identity
  ensure(): Promise<void>; reload(): Promise<void>;     // also on the git-profiles-changed event
  view(id): GitProfileView | undefined;
  matchAuthor(name, email): { profile: GitProfileView } | { initials: string; color: string };
  profileOfProject(projectId): GitProfileId | null; profileOfHost(host): GitProfileId | null;
  create(draft), update(id, patch), remove(id, signOut), retry(id);
  setSigning(id, on, keyId?), signingKeys(id), createSshKey(...), copyPublicKey(keyId);
  flow: HostFlow;                                        // connect(profileId, prefill?), again(hostId)
  updateHost(id, patch), disconnect(id);
  setIdentity(repoId, profileId | null): Promise<boolean>;  // optimistic, reverts on failure; null = Git's own settings
  openSettings(profileId?, dialog?: 'newGitProfile' | 'connectHost', prefill?);
}
```

`openSettings` is `ui.openSettings('gitProfiles', { gitProfile, dialog, prefill })`: the Settings area's `SettingsFocus.dialog` gains the two values. `GitStore` (Git area) calls `gitProfiles.take(repos)` after `git_repos` and re-reads `git_identity` for its repositories whenever a change event says `config` (`git.md` 5.3).

### 5.3 Mocks and pictures

`dev/mocks/gitProfiles.ts` in the mock world `ref`: the profiles of the pictures (Personal machine with GitHub, GitLab and Forgejo; Work own mode with GitLab self-managed and GitHub Enterprise; Open source own mode with GitHub), all addresses under `example.com`; flags `git-profiles-empty`, `git-profiles-import`, `git-profiles-pending`, `git-profiles-signedout`, `git-host-<browser|window|code|account|hostkey|failed>`, `git-own`, `git-none`, `git-drift`, `projects-many`. Scenes in both themes: `ref:sgp`, `sgp-open` (a host open), `sgp-empty`, `ref:shost`, `shost-code`, `ref:gitm`, `ref:gitr`, `ref:sproj` (with AS-4), `sproj-many`, `ref:webp` (Browser area), and one per state of the tables in section 2.

---

## 6. Build, backend

### 6.1 Modules

| Module | Holds |
|---|---|
| `monolith-core/src/git_profile.rs`, `ids.rs` | types of 6.2; `RING_COLORS`; `id_type!(GitProfileId)` with `is_valid()` (shared with `browser.md` 6.1), `GitHostId`; `trait GitProfiles`, `trait ToolEnv`, `safe_directory_pairs(base, dirs)` |
| `monolith-store/src/git_profiles.rs`, `migrations/0005_git_profiles.sql` | 6.3 |
| `monolith-git/src/config.rs` | scoped listing, local set/unset/restore, insteadOf |
| `monolith-git/src/identity.rs` | `keys_for`, journal (`apply`, `release`), `ProcessIdentity`, `trait ProcessIdentities` with `NoIdentities` (what GT-1's runner calls until GP-1 is wired) |
| `monolith-git/src/credential.rs` | `Secret`, `fill/approve/reject`, GCM commands, protected helper chain |
| `monolith-git/src/{ssh,signing,tools}.rs` | keys, host keys, test; signing keys and probes; gh, glab, GCM, ssh, gpg lookup and versions (also About › Programs, `accounts-settings.md` 6.10) |
| of the Git area, used here | the runner (`git.md` 6.2: spawn lock, job, cancel, limits; minimum git 2.38), `remote_url.rs`, `programs.rs` (6.10), askpass through `monolith-relay` (6.11), failure codes (6.17) |
| `crates/monolith-forge` (`git.md` 6.13) | `client.rs` and `user.rs` (`current_user`, 6.11) come from GP-2; pull requests from GT-3 |
| `src-tauri/src/git_profiles/{mod,assign,hosts,signin,keys,import,projects,tests}.rs` | `GitIdentities` (app state; implements `GitProfiles`, `ProcessIdentities`, `ToolEnv`, `BrowserProfiles`), IPC, flows |
| `crates/fake-git-tools` (tests and dev app) | `fake-gcm` (get, store, erase, `github list/login/logout`, `GCM_NAMESPACE`, a JSON file store), `fake-gh`, `fake-glab` (keyring rules of 6.9), and an HTTPS fixture for the hosts' APIs (`Fetcher::with_test_root` pattern) |

Debug builds only: `MONOLITH_DEV_GIT_TOOLS=<dir>` puts these fakes in front (allowlisted in `clean-env.ps1` like `MONOLITH_DEV_CLAUDE_EXE`). No test or dev run touches the real Credential Manager, `~/.ssh` or `~/.gitconfig`.

### 6.2 Types (`specta` behind the feature, `camelCase`)

```rust
pub struct GitProfile { id: GitProfileId, label: String, color: String, author_name: String, author_email: String,
    signing: Signing, machine: bool, position: u32, created_at: Timestamp }
pub struct Signing { on: bool, key: Option<SigningKey> }
pub struct SigningKey { format: SigningFormat /* ssh|openpgp|x509 */, value: String, label: String }

pub enum HostKind { Github, Gitlab, Bitbucket, Gitea, AzureDevops, Ssh }
pub enum SignInMethod { CredentialManager, GithubCli, GitlabCli, SshKey, Token }
pub struct GitHost { id: GitHostId, profile_id: GitProfileId, kind: HostKind, flavour: Option<String> /* "Forgejo" */,
    address: String /* "github.com", "git.example.com:3000", "dev.azure.com/org" */, method: SignInMethod,
    machine_sign_in: bool /* uses the default namespace or the default gh/glab folder */,
    username: Option<String>, user_id: Option<String>, credential_user: Option<String>,
    commit_email: Option<String>, ssh: Option<SshAuth>, api: ApiAccess /* full|gitOnly|unknown|none */,
    state: HostState /* connected|signedOut|unreachable */, checked_at: Option<Timestamp>, position: u32 }
pub struct SshAuth { user: String, port: Option<u16>, key: Option<SshKeyRef { path: String, fingerprint: String }> }

pub enum IdentitySource { Assigned, Inherited, Matched, Own, None }
pub struct RepoIdentity { profile_id: Option<GitProfileId>, source: IdentitySource, name: String, email: String,
    signing: bool, drift: Option<IdentityDrift> /* changed|notWritten */, drift_detail: Option<String>,
    remote: Option<RepoRemote>, sign_in: Option<SignInNeed { host_name: String, address: String, kind: HostKind }> }
pub struct RepoRemote { name: String, protocol: RemoteProtocol /* https|ssh|local|other */, host: Option<String>,
    push_host: Option<String>, rewritten: bool, host_id: Option<GitHostId> }
pub struct RepoProfile { id: String, name: String, rel: String, kind: RepoKind, identity: Option<RepoIdentity>, error: Option<CommandError> }

pub struct ConnectRequest { kind: HostKind, address: String, method: SignInMethod,
    account: Option<String> /* one of HostOptions.accounts */, token: Option<String>, email: Option<String> /* Bitbucket token */,
    ssh_key_id: Option<String> }

pub trait GitProfiles: Send + Sync {
    fn list(&self) -> Result<Vec<GitProfile>, StoreError>;      // in position order
    fn get(&self, id: &GitProfileId) -> Option<GitProfile>;
    fn hosts(&self, id: &GitProfileId) -> Vec<GitHost>;
    fn for_host(&self, host: &str, owner: Option<&str>) -> Option<GitProfileId>;   // only when exactly one fits
}
```

To the webview: `GitProfileView` = `GitProfile` + `initials`, `hosts: GitHostView[]`, `pending: PendingRepo[]`, `usedBy: u32`. Nothing here is secret. `credential_user` is the name a credential helper keys by (`oauth2`, a login), never a password. Limits: 20 profiles, 20 hosts each, label 1-40 characters (trimmed, unique without case), author name 1-100 without `<`, `>`, control or bidi characters and not empty after git's own crud removal, e-mail 3-254 matching `^[^\s<>]+@[^\s<>]+$`.

For `git.md`'s sketch of these types (6.3 there): `name` = `label`; `author` is always set; `sign.{on, format, key}` = `signing.on`, `signing.key.{format, value}`; `GitHost.user` = `username`; `sign_in` = `method` (+ `ssh.key.path`); `email` = `commit_email`; id `system` does not exist.

### 6.3 Storage (`0005_git_profiles.sql`; the lead renumbers)

```sql
CREATE TABLE git_profiles (id TEXT PRIMARY KEY NOT NULL, label TEXT NOT NULL, label_key TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL) STRICT;
CREATE TABLE git_hosts (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL REFERENCES git_profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, address TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL, UNIQUE (profile_id, address, kind)) STRICT;
CREATE TABLE git_repo_identities (repo_key TEXT PRIMARY KEY NOT NULL,   -- path_key of the git common folder, as git_repos.key
  profile_id TEXT REFERENCES git_profiles(id) ON DELETE SET NULL,
  state TEXT NOT NULL,   -- seen | applied | pending | writing
  updated_at INTEGER NOT NULL, data TEXT NOT NULL) STRICT;     -- GitAssignment JSON
CREATE INDEX git_repo_identities_profile ON git_repo_identities (profile_id);
```

`git_repos` of `git.md` 6.16 keeps `safe`, `programs`, `options` and drops `profile_id`, `profile_src` (this table holds them).

`GitAssignment { common_dir, top_level, profile_id, source: user|superproject(key)|commit|clone, applied: [ {key, values[]} ], previous: [ {key, values[]} ], problem: Option<code> }`. `seen` rows (a matched repository the app listed) hold no keys; they let a profile edit reach it (6.6). Settings rows: `git.profiles.imported` (bool), `git.profiles.last` (id, for new repositories and clones), `project.worktree.<projectId>` (`{ run: Option<String> }`), `worktree.setup.<worktreeId>` (`started`). Store API: `git_profiles()`, `upsert_git_profile`, `delete_git_profile`, `git_hosts`, `upsert_git_host`, `delete_git_host`, `repo_identity(key)`, `repo_identities_of(profile)`, `upsert_repo_identity`, `delete_repo_identity`. Memory mode: reads fail with `StoreError::Invalid`, so the browser leaves folders alone.

`Paths::git()` = `<MONOLITH_HOME>\git`, `git_profile_dir(id)` = `git\<id>` (sub-folders `gh`, `glab`), in `protected_dirs()` (7, `paths.rs:109`) and in the agents' deny rules (`plugin.rs` list with `archive runtime db browser bin`).

### 6.4 The local config engine (`config.rs`, `identity.rs`)

1. `local_entries(dir)` = `git config --local --null --list` (includes are off by default for one scope). `entries(dir)` = `git config --show-scope --null --list`: records `scope NUL key LF value NUL` **[checked]**.
2. **apply(repo, desired):** under a lock per common folder (held for milliseconds, independent of GT-1's busy classes; a `config.lock` of another git: three tries in 500 ms, then `configLocked`). For every key in `desired ∪ applied`: remember `previous[key]` = the local values now, unless they are exactly what Monolith wrote before. Store the row as `writing` (a crash is then repaired by the next click), write key by key with `config --local --replace-all <key> <value>` (a second value of one key with `--add`; removed keys: restore), read back, store `applied`. On a failure restore what was written and store `pending` with the code.
3. **restore(key):** 0 previous values → `--unset-all` (exit 5 means absent, fine); 1 → `--replace-all`; n → `--unset-all` and `--add` each. Single values give back a byte-identical file, sections Monolith made disappear with their last key, comments stay; several values of one key keep their order but move to the section's end **[checked]**.
4. **release(repo)** ("Git's own settings", removing a profile): for each applied key restore only when its local values are still exactly what was written; others stay and are reported (`kept`). The row is deleted.
5. Switching profile A → B keeps the first `previous`.
6. Values with a newline or NUL never reach git (validated earlier). Keys are compared with section and name in lower case, the subsection as is.
7. No background write: engine calls happen on a pick, a profile edit, "Try again", or as the first step of an app write (commit, push, pull, fetch, publish, clone, create).

**Drift** (reads only): `changed` when a key's local values differ from `applied`, or a `worktree`-scope entry (`extensions.worktreeConfig`) overrides one; `notWritten` for `pending`. The app never rewrites a `changed` key by itself.

### 6.5 Keys written (`keys_for(profile, hosts, remotes, tools)`: pure, ordered, tested)

| Key | When | Value |
|---|---|---|
| `user.name`, `user.email` | always | author name; the commit e-mail of the push remote's host, else the profile's |
| `author.*`, `committer.*` (name, email) | only where the local scope already has that key (it would win over `user.*` **[checked]**) | the same |
| `commit.gpgsign` | always | `true` / `false` (explicit, so a global `true` does not sign for a profile with the switch off) |
| `gpg.format`, `user.signingkey` | signing on | `ssh` + path of the public key with forward slashes, or `openpgp` + fingerprint, or `x509` + id |
| `credential.namespace` | own mode with a host that keeps a credential in its own namespace | `monolith-<id>` (debug builds `monolith-dev-<id>`) |
| `credential.<https url>.namespace` | a host with `machine_sign_in` in an own-mode profile | `git` |
| `credential.<https url>.username` | Credential Manager or token, `credential_user` known, kind not GitLab | `credential_user` |
| `credential.<https url>.provider` | the host's name does not tell GCM its kind | `github`, `gitlab`, `bitbucket`, `generic` |
| `credential.<https url>.oauthClientId`, `.oauthRedirectUri`, `.oauthAuthorizeEndpoint`, `.oauthTokenEndpoint` | Gitea, Forgejo with Credential Manager | GCM's built-in Gitea client (`WellKnown.GiteaClientId` in GCM's `GenericOAuthConfig.cs`), `http://127.0.0.1`, `https://<host>/login/oauth/authorize`, `…/access_token`: without them an expired one-hour token is refreshed only when the server's realm reads exactly "Gitea" |
| `credential.azrepos:org/<org>.username` | Azure DevOps **[verify]** | the account name GCM reported |
| `credential.<https url>.helper` twice: empty, then `!GH_CONFIG_DIR='…' '…/gh.exe' auth git-credential` (glab: `GLAB_CONFIG_DIR`, `glab.exe`) | GitHub CLI, GitLab CLI | **[verify]** |
| `credential.<https url>.helper` twice: empty, then `manager` | own mode: every https host of the repository's remotes, connected or not, whose method is not gh or glab and whose effective chain is not GCM alone (after `gh auth setup-git` gh's helper would answer with the login used last, 6.9). Without GCM the reset alone, so git asks. A token kept by another storing helper: that helper | |
| `core.sshCommand` | a remote of the repository is on an SSH host of the profile with a chosen key, and the base program is OpenSSH | `<base> -i <key> -o IdentitiesOnly=yes`; base = the protected `core.sshCommand` or `ssh`; a key in `~/.ssh` is written as `~/.ssh/<file>` (works in WSL too), others single-quoted; several SSH hosts of one repository: one `-i` each |

Only hosts that the repository's remotes name get URL keys (effective URLs, 6.8). The machine profile writes a key only when the effective value without it differs. UNC repositories (`\\wsl$`, shares) get no `core.sshCommand` and no key paths.

Hosts are matched by `host[:port]` without case, Azure by organization too; an SSH name without a dot is resolved with `ssh -G <name>` (no network, cached per run). Push remote of a branch: `branch.<b>.pushRemote`, `remote.pushDefault`, `branch.<b>.remote`, `origin`, the only remote, else the first by name.

### 6.6 Matching, import, nested repositories

- **Match:** the effective author e-mail (`author.email` else `user.email`, last value wins, `GIT_AUTHOR_EMAIL` of the user's block first) against profile e-mails, commit e-mails and known no-reply addresses; first by position.
- **Import** (once, on a worker thread after the first successful git lookup of a start, with no profile in the store): from the protected scopes only: `user.name`, `user.email`, signing keys of `commit.gpgsign`, `gpg.format`, `user.signingkey`. Both name and e-mail must exist. Label "Personal" for a public mail provider's domain (a fixed list), else "Work". `machine = true`. Then each `includeIf.*.path` file of the global config that sets another `user.email` becomes a further profile (at most 5; label from the file name: `.gitconfig-work` → "Work"; not machine, author-only). A GitHub account in the machine namespace (`github list`, names only, about 0.2 s **[checked]**) becomes the machine profile's GitHub host; of several the one `credential.https://github.com.username` names, else the row has no user name until the user picks one (row **Account**, 2.1). No credential is read. Nothing is written but rows.
- **Nested repositories** are independent: each has its own row and config.
- **Submodules:** their config is `.git/modules/<name>/config`. On a pick for a superproject, every initialised submodule without a row of its own and without a local `user.email` gets the same profile (`source: superproject`); "Git's own settings" releases those too; a later pick on the submodule makes it independent.
- **Worktrees** (Monolith's, the CLI's, others) share the common config: one row, one write.
- **Moved folder:** the row's key no longer fits; the keys in the config still match by e-mail, so the chip stays right; the undo information is gone. Copied repository: the same.
- **Editing a profile** re-applies every `applied`, `pending` and `seen` repository of it on that click (four at a time); what fails is `pending` and listed in `sgp`. The global config is never written, for the machine profile either.
- **Create repository, clone, publish** (Git area): the dialog shows a `ProfileSelect`, prefilled with the profile whose hosts contain the address's host, if it is the only one; else the profile of the project's other repositories; else `git.profiles.last`; else the first.

### 6.7 ProcessIdentity: the app's own git runs

`ProcessIdentities::process(&self, repo, use_: ProcessUse) -> Result<ProcessIdentity { env, unset, config, profile }, IdentityRefusal>`, called by GT-1's runner for every write and network run (`IdentityRefusal`: `noIdentity`, `hostNotConnected`); `ProcessUse::{Write, Network, Background, SignIn}`. One `config --show-scope --null --list` per call. `git.md` 6.3 stays the owner of the rest of the environment (locale, editors, pager, limits); this is what changes there:

Removed from the user's block, beside what `git.md` 6.3 removes: always `GIT_CONFIG`, `GIT_CURL_VERBOSE`, `GCM_TRACE*`; when a profile is used also `GIT_CONFIG_COUNT` and its pairs, `GIT_CONFIG_PARAMETERS`, `GIT_AUTHOR_*`, `GIT_COMMITTER_*`, `GIT_SSH`, `GIT_SSH_COMMAND`, `GIT_SSH_VARIANT` (kept aside as the protected SSH program), `GIT_PROXY_COMMAND`, `GCM_NAMESPACE` (it would beat every config). In `own` and `none` they stay: they are part of git's own answer, and the pins below are appended to the user's count.

Added for a profile: `GIT_AUTHOR_NAME/EMAIL`, `GIT_COMMITTER_NAME/EMAIL` (they beat every config **[checked]**; an amend and a cherry-pick keep the commit's own author by git's rule), `GH_CONFIG_DIR`, `GLAB_CONFIG_DIR`. The namespace travels as config pairs, per URL, so a fetch of several remotes uses each host's own. For network use:

| | own mode | git's own sign-ins | `Background` |
|---|---|---|---|
| GCM | `GCM_INTERACTIVE=never` | its window, `GCM_MODAL_PARENTHWND=<main window>` **[verify]** | `GCM_INTERACTIVE=never` |
| user name, password | `credential.interactive=false`, `core.askPass=` (empty): typed error | Prompt dialog (`git.md` 6.11) | none |
| SSH passphrase, unknown host key | Prompt dialog | Prompt dialog | `BatchMode=yes` |

Until `git.md` 6.11 exists, `SSH_ASKPASS=<git root>\mingw64\bin\git-askpass.exe` with `SSH_ASKPASS_REQUIRE=force` (git's own window, after the user's click) stands in.

Config pairs (`GIT_CONFIG_COUNT`, safe here): `credential.helper=` (empty: resets every earlier helper, URL ones included **[checked]**), then in own mode only the helper of each remote's host under its URL (GCM; the profile's gh or glab; for a token without GCM the storing helper), with git's own sign-ins the protected chain (system and global entries, in order, with their URLs); `core.sshCommand`, `gpg.program`, `gpg.openpgp.program`, `gpg.x509.program`, `gpg.ssh.program` and `gpg.ssh.defaultKeyCommand` from the protected scopes, else git's defaults; `commit.gpgsign`, `gpg.format`, `user.signingkey` and the credential keys of 6.5; `safe.directory` as `git.md` 6.12 says. A value of the repository's own that `git.md` 6.10 allowed (trust or the remembered Allow) is not pinned away.

Why the chain is pinned: after a successful push git sends the user name and the token to **every** configured helper (`store`), also to one in the repository's own config **[checked]**.

### 6.8 The repository's own programs and addresses

The gate is `git.md` 6.10 (`programs.rs`: list, fingerprint, remembered once per change, dialog "This repository runs programs"). This area adds entries to its list; local- and worktree-scope entries only, included files count, Monolith's own applied keys (6.4) do not:

| For | Keys besides those of `git.md` 6.10 |
|---|---|
| network | `credential.*` (all: an endpoint key would send refresh tokens elsewhere, a namespace or user name would pick another account), `ssh.variant`, `http.proxy`, `http.*.proxy`, `http.sslVerify`, `http.*.sslVerify`, `http.sslCAInfo`, `http.sslCAPath`, `http.extraHeader`, `http.cookieFile`, `remote.*.proxy`, `protocol.*.allow`, `url.*.insteadOf`, `url.*.pushInsteadOf` |
| commit, amend | `gpg.ssh.defaultKeyCommand`, `gpg.ssh.allowedSignersFile` |

While they are not allowed: what has a pin stays pinned (helpers, SSH and GPG programs); what has none (URL rewriting, TLS, proxies, headers, filters) makes the operation answer `need programs`. Reads (`status`, `diff`) blank local `filter.*` with `-c filter.<name>.clean= … required=false` (today they can run them, section 9 row 3).

**Effective address.** `insteadOf` and `pushInsteadOf` are applied by the app's own longest-prefix rule in `remote_url.rs` (tested against `git remote get-url [--push]`). `push_plan(repo) -> PushPlan { remote, url_without_user, host, fetch_host, rewritten, connected }`: a push whose host differs from the fetch host, or that a repository-level rule moved, answers the new need `pushAddress { address, host, fetchHost, rewritten }` (dialog "Push to {host}?", the address mono, Cancel, **Push**; remembered per repository and address). Verified that a local `pushInsteadOf` sends `push` to another host while `fetch` stays **[checked]**. User names and passwords in a remote URL are never shown or logged.

**Failures** are classified by `git.md` 6.17. Additions asked for there: `unable to get password from user`, `Cannot prompt because user interactivity has been disabled` → `notSignedIn`; `Permission to .* denied`, `not allowed to push` → `authFailed`; code `hostNotConnected` ("{address} is not connected to {label}.", action "Sign in"), set before an own-mode push or publish runs; `could not lock config file` → `configLocked`. `notSignedIn` and `authFailed` (also `Permission denied (publickey)`) call `note_failure`: the host becomes `signedOut` and `RepoIdentity.sign_in` is filled; a success clears it.

### 6.9 Host kinds

| Kind | Tile | Default address, placeholder | Methods, default first | Token page |
|---|---|---|---|---|
| GitHub | G | `github.com` | Credential Manager, GitHub CLI, SSH key, Access token | `/settings/tokens/new?scopes=repo,workflow&description=Monolith` |
| GitLab | L | `gitlab.com` | on gitlab.com Credential Manager, elsewhere Access token (GCM has no OAuth app there); GitLab CLI, SSH key, Access token | `/-/user_settings/personal_access_tokens?name=Monolith&scopes=read_api,read_user,read_repository,write_repository` |
| Bitbucket | B | `bitbucket.org` | Credential Manager (Data Center: Access token), SSH key, Access token | Atlassian's API token page |
| Gitea, Forgejo | F | empty, `git.example.com` | Credential Manager (OAuth built in), SSH key, Access token | `/user/settings/applications` |
| Azure DevOps | A | `dev.azure.com/`, `dev.azure.com/organization` | Credential Manager, SSH key, Access token | `/<org>/_usersSettings/tokens` |
| Other, over SSH | S | empty, `git@git.example.com` | SSH key | – |

A method is offered only when it exists: GCM (`git credential-manager --version`), gh ≥ 2.40, glab, an SSH program, any storing helper for tokens. Address: `https://` and paths are cut off, host lower case, port kept, user only for SSH; refused: `http://` (`httpsOnly`), a name starting with `-`, control or bidi characters, spaces, `banned_host`. Known hosts preselect the kind: github.com, `github.*`, gitlab.com, `gitlab.*`, bitbucket.org, dev.azure.com, `*.visualstudio.com`, `ssh.dev.azure.com`, codeberg.org, gitea.com, `gitea.*`, `forgejo.*`. A plain https server of another kind has no tile: git's own sign-ins (machine or author-only profile) serve it.

gh and glab are looked up like git (absolute PATH entries, then their usual install folders and the WinGet link folder). Neither is installed here: their flows are **[verify]** and ship behind the lookup. What their keyring entries are keyed by **[source]**:

- **gh**: service `gh:<host>`, user = the login; the config folder is not part of it. `hosts.yml` of a folder names its active login, so two profiles with two logins of one host stay apart. The slot without a login (`gh:<host>`) is the last login of any folder. For a folder that lists no host, gh's commands say "not logged in", but `gh auth git-credential` answers git with that slot: after `gh auth setup-git` it would push as the machine's account, so own mode resets the helper chain (6.5, 6.7). Two folders with the **same** login share one entry.
- **glab**: service `glab:<host>:<key>`, no account, no folder: one account per host on a computer. So GitLab CLI is offered for a host only when neither the machine's own glab (`glab auth status --hostname`) nor another profile holds it; else the method is left out, and connecting anyway is `glabTaken`.

### 6.10 Sign-in flows

One flow at a time (`signInRunning`), ten minutes at most, every process a direct child in its own kill-on-close job with `silent_breakaway` (the browser it opens must outlive it and a Cancel), started under `monolith_pty::spawn_lock`, cwd `<MONOLITH_HOME>\git` (no repository config applies), environment of 6.7 without `GCM_INTERACTIVE`, with `GCM_MODAL_PARENTHWND`. GCM is started by its absolute path, not through `git credential`, so that Cancel ends GCM itself.

| Method | Steps |
|---|---|
| Credential Manager, GitHub | accounts before: `github list [--url https://host]` in the profile's namespace; `github login [--url …] --browser` (again: `--force --username <known>`; code: `--device`, GCM shows the code in its own window on a desktop **[source]**); accounts after; exactly one new → it; none new and one known → it; else `chooseAccount`; then verify |
| An account already signed in on this computer (GitHub) | no process: `machine_sign_in = true`, verify |
| Credential Manager, others | GCM 2.6.1 has **no** `gitlab` or `bitbucket` command **[checked]**: `git-credential-manager get` with `protocol=https`, `host`, Azure also `path=<org>`, Gitea also `wwwauth[]=Basic realm="Gitea"` (passes through git too **[checked]**), `GCM_PROVIDER` set; the answer is kept in a `Secret`; verify; then `store` with the same fields (GitLab OAuth is stored by GCM before that; PAT and basic are not). **Again:** `get` would give the stored credential back without asking **[source]**, so: read it without a prompt into a `Secret`, `erase`, `get`; on Cancel or failure `store` the old one (GitLab: its refresh token is gone with `erase` **[source]**, so it then lasts at most two hours) |
| Access token | verify with the typed token, then `git credential approve` through the pinned chain (namespace in the environment), then a non-interactive `fill` proves it was kept (`noHelper`). User name sent: GitHub, GitLab, Gitea: the login; Bitbucket Cloud: the static API-token user; Azure: any |
| GitHub CLI | `gh auth login --hostname H --git-protocol https --web --skip-ssh-key` with the profile's `GH_CONFIG_DIR`, `GH_PROMPT_DISABLED=1`, no token variables; without a terminal gh prints the one-time code and the page and polls: they are read from its output (`code` event); then `gh auth status` for the login; "saved in plain text" in its output → `gh auth logout`, `noKeyring` **[verify]** |
| GitLab CLI | `glab auth login --hostname H --web` (keyring is its default; code: `--device`, GitLab 17.9 and newer) with `GLAB_CONFIG_DIR`, never `--insecure-storage`, never `--setup-git-credential-helper` **[verify]** |
| SSH key | host key (6.12), then the test; nothing is stored but the key's path and fingerprint |

Sign out: own namespace: GitHub `github logout <account>`; others `git credential reject` (GitLab: GCM also removes the refresh token; Bitbucket's refresh token stays, so removing a profile deletes every entry whose target starts with `monolith-<id>:` through the Win32 credential API in `platform/windows.rs`, names only, that prefix only). gh: `gh auth logout` only when no other folder (the machine's, another profile's: `gh auth status` of each) has that login, since they share the entry; else only the profile's folder goes. glab: `glab auth logout --hostname H`. Machine sign-in and SSH: forgotten, never erased.

### 6.11 Verification and the API (`monolith-forge`)

`client.rs`: the rules of `git.md` 6.13 (`ureq` over SChannel with the system roots, HTTPS only, at most 3 redirects and only to the same host, no cookies, 4 MiB, 15 s, user agent `Monolith/<version>`, `banned_host` refused), plus the user's `http.proxy` (protected scopes) or the proxy variables. The `Authorization` header is built from the `Secret` and never logged; errors carry a status and a code, never a body.

| Kind | Base | User | Auth | What GCM's credential may do |
|---|---|---|---|---|
| GitHub | `https://api.github.com`; Enterprise `https://host/api/v3` | `GET /user` → login, id | Bearer | git and API (`repo gist workflow`) |
| GitLab | `https://host/api/v4` | `GET /user`; on 403 `GET /oauth/token/info` → id, then `GET /users/:id` | Bearer | OAuth scopes are `read_repository write_repository`: **git only** (`api: gitOnly`), no merge-request list for private projects. A token with `read_api` does both |
| Bitbucket Cloud | `https://api.bitbucket.org/2.0` | `GET /user` | Bearer; API token Basic with the e-mail | pull requests of private repositories need another scope |
| Gitea, Forgejo | `https://host/api/v1` | `GET /user`; `GET /api/forgejo/v1/version` tells Forgejo from Gitea | Bearer | everything (OAuth is unscoped) |
| Azure DevOps | `https://dev.azure.com/<org>` | `GET /_apis/connectionData` | Basic (PAT) or Bearer | git and pull requests |

Shown user name = what the host answered, cleaned (no control or bidi characters, 100 characters). No-reply e-mails: GitHub `<id>+<login>@users.noreply.<github.com or host>`, GitLab `<id>-<login>@users.noreply.<host>`, Gitea/Forgejo `<login>@noreply.<host>` only when the API's own address has that form.

**Token for pull requests (GT-3).** `GitIdentities::api(host_id, |api| …)` is the only way: it runs `git credential fill` without any prompt (pinned chain, the profile's namespace, `GCM_INTERACTIVE=never`; about 0.3 s, exit 128 "Cannot prompt because user interactivity has been disabled" when there is none **[checked]**), or uses `gh api`/`glab api` as the user's own program for those methods, hands the closure an authorised client, and zeroes the buffer when it returns. Nothing is cached. `gitOnly` and SSH-only hosts: `hostScope` ("This sign-in cannot list pull requests"), one action "Sign in" → Settings › Git profiles at that host.

### 6.12 SSH

Programs as git runs them: `<git root>\usr\bin\sh.exe -c '<core.sshCommand or ssh> …'`, `ssh-keygen` and `ssh-keyscan` from the same folder (git root = three levels above `git --exec-path`). Keys: `~/.ssh/*.pub` (public halves only; a private half is checked for existence, never opened) and `ssh-add -l`; `ssh-keygen -lf <pub>` gives type and SHA-256. New key: `ssh-keygen -t ed25519 -f ~/.ssh/<name> -C <label>`, name `[A-Za-z0-9._-]{1,60}`, never over a file (`keyExists`); the passphrase is asked by ssh-keygen itself through askpass (Prompt dialog; it may be left empty).

Host key: `ssh-keygen -F <host>`; unknown → `ssh-keyscan -T 10 [-p port] <host>` + `ssh-keygen -lf -`; published SHA-256 fingerprints of github.com, gitlab.com, bitbucket.org, ssh.dev.azure.com and codeberg.org are pinned in the app and marked; on "Trust this key" exactly the shown line is appended to `~/.ssh/known_hosts`. A different known key is `hostKeyChanged` and never accepted here. Test: `-T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 [-i key -o IdentitiesOnly=yes] user@host`; exit 255 = refused; the greeting gives the user name where one exists ("Hi name!", "Welcome to GitLab, @name!", "Hi there, name!", "authenticated via ssh key"). Arguments after `--`; hosts and users are validated (no leading `-`).

### 6.13 Signing

Candidates: SSH keys as above; GPG `gpg --list-secret-keys --with-colons` (protected `gpg.program`, else git's own gpg); "From your Git settings" when the protected scopes set `user.signingkey`. Picked by itself only when exactly one fits: the key of the Git settings (machine profile), the only GPG key with the profile's e-mail, the only SSH key whose comment is the e-mail, the only SSH key. Choosing a key signs a throwaway text once (`ssh-keygen -Y sign -n git`, `gpg -bsau`), so a wrong or locked key is found before the first commit. Passphrases: askpass, gpg-agent, ssh-agent. An agent's own commit in a repository with signing on fails when its sandbox cannot read the key: that is git's message, nothing is turned off for it.

### 6.14 Agent and terminal

```rust
pub struct ToolEnvChange { pub set: Vec<(String, String)>, pub unset: Vec<String>, pub safe_dirs: Vec<String> }
pub trait ToolEnv: Send + Sync { fn for_folder(&self, cwd: &Path) -> ToolEnvChange; }
pub const TOOL_ENV_SET: &[&str] = &["GH_CONFIG_DIR", "GLAB_CONFIG_DIR"];
pub const TOOL_ENV_UNSET: &[&str] = &["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"];
```

`GitIdentities` implements it for the repository that holds `cwd` (the chat's folder or worktree); it reads the stored row and starts no process. `set`: in an assigned or inherited repository, own-mode profiles without a machine sign-in for that kind get `<MONOLITH_HOME>\git\<id>\gh` (and `glab`; made with the profile), so `gh` is "not logged in" rather than somebody else (the user's own gh aliases are not there); machine and author-only profiles, and hosts with `machine_sign_in`, set nothing. `unset`: only for an assigned repository. `safe_dirs`: `git_repos.safe` of the chat's repository and of the project's other listed ones, only what the user trusted on `gite`; `safe_directory_pairs` turns them into `GIT_CONFIG_*` pairs appended to a count the user's block has. Those are the only `GIT_CONFIG_*` that ever reach an agent or a terminal. Never a token variable, never a proxy.

- **Claude**: called at every launch and resume; the env builder takes it as its own checked list (`env::build` refuses other names, and a pair whose key is not `safe.directory`), not through `additions`.
- **Codex** (`providers-codex.md` 6.4.5; one server process for many chats): at every `thread/start` and `thread/resume` through the thread's `config`: `set` → `shell_environment_policy.set.<NAME>`, `unset` → `exclude`, the pairs of `safe_dirs` → `set` as well (an explicit `set` survives a KEY filter). The sandbox keeps `.git` read-only, so a commit asks and runs outside as the user: the repository's config applies **[verify]**.
- **"Open in terminal"** (`chat.md`, `resume_command`): the same list on top of the user's block.
- **Terminals**: `ShellHostConfig.tool_env: Box<dyn Fn(&Path) -> Vec<(String, String)>>` (a closure: `shells/` may not name profiles, and the word `ProfileId` inside `GitProfileId` trips its source check); `unset` is not applied to the user's own terminals. Appendix B.3, `shells/env.rs` docs and the poisoned-parent test change accordingly.

A changed profile that changes these variables closes idle chat processes of that repository (they resume at the next message), a working one after its turn (the existing idle-close path). `GITHUB_TOKEN`-like variables of the user's own environment pass on as they do today.

### 6.15 Browser

`impl BrowserProfiles for GitIdentities` (ids in position order, `Err` in memory mode); `remove` calls `BrowserState::retire`. Everything else is `browser.md` 6.2.

### 6.16 Projects

`git_project_profiles(project)` runs the Git view's discovery without statuses and registers the ids. `project_worktree_get` / `project_worktree_set`: patterns = the lines of `.worktreeinclude` (comments kept and not shown) with the file's version, written through `workspace` (`fs_write_text` rules, guard, version check; relative patterns only, protected names refused, at most 50); run = 1-500 characters without control characters, in the settings row.

`worktree_create` gains nothing. `shell_open_setup(worktreeId, cols, rows, …)` [click], called by the New worktree dialog (`git.md` 2.9) through `shellPanel.openSetup`: `require_trusted_in` for the worktree (with two providers the trust of either; else `trustRequired`: the trust dialog opens on the worktree for the provider the new chat will use and repeats the call), once per worktree (`worktree.setup.<id>`, else `setupStarted`), `noCommand` without a stored command; then the default shell in `chat_dir` with the command as argument: PowerShell `-NoLogo -NoExit -Command`, cmd `/d /k` (its own unquoting needs a raw command-line tail in `PtyConfig`; quotes and `&&` are tested per shell), Git Bash `-lc '…; exec bash -i'`, WSL `--exec sh -lc '…; exec "$SHELL" -l'` **[verify]** (a shell that fails the quoting tests gives way to the first other one found). The worktree's `PORT` range as for chats. The command text never comes from the webview. ADR 0013 is amended: a program started by the user's click, never bytes typed into a shell.

Removing a project changes nothing in its repositories; its `seen` rows go, its `applied` rows stay (the keys are still in the configs, and the project may come back).

### 6.17 IPC (block "Git profiles", every command also in `ipc/acl_commands.rs`; errors `CommandError`)

| Command | Arguments → result |
|---|---|
| `git_profiles_list` | `() → GitProfilesView { profiles: GitProfileView[], tools, importing, problem? }` |
| `git_profile_create` | `label, authorName, authorEmail → GitProfileView` |
| `git_profile_update` | `id, { label?, authorName?, authorEmail? } → ProfileSaved { profile, pending: PendingRepo[] }` |
| `git_profile_retry` | `id → ProfileSaved` |
| `git_profile_remove_plan` / `git_profile_remove` | `id → RemovePlan { repos, signOut, browserTabs }` / `id, signOut → RemoveDone { kept }` |
| `git_signing_keys` / `git_signing_set` | `id → SigningKeyView[]` / `id, on, keyId? → ProfileSaved` |
| `git_ssh_keys` / `git_ssh_key_create` / `git_ssh_public_key` | `() → SshKeyView[]` / `name → SshKeyView` / `keyId → string` |
| `git_host_options` | `profileId, kind, address → HostOptions { methods, accounts, defaultMethod, tokenUrl?, keysUrl? }` |
| `git_host_connect` / `git_host_again` (the `git_host_sign_in` of `git.md` 6.15) | `profileId, request: ConnectRequest, onEvent → flowId` / `hostId, onEvent → flowId` |
| `git_host_flow_answer` / `git_host_flow_cancel` | `flowId, answer` / `flowId` |
| `git_host_update` / `git_host_check` / `git_host_disconnect` | `hostId, { method?, commitEmail?, keyId? } → ProfileSaved` / `hostId → GitHostView` / `hostId → ProfileSaved` |
| `git_project_profiles` | `projectId → RepoProfile[]` |
| `git_identity` / `git_profile_set` | `repoId → RepoIdentity` / `repoId, profileId \| null → IdentityChanged { identity, also: repoId[], kept: string[] }` (null = Git's own settings) |
| `project_worktree_get` / `project_worktree_set` | `projectId → { patterns, version?, run? }` / `projectId, { patterns?, version?, run? } → same` |
| `shell_open_setup` | `worktreeId, cols, rows, onOutput, onEvents → ShellInfo` |

Changed elsewhere: `RepoBrief.identity` and `RepoDetail.profile` of `git.md` 6.15 are `RepoIdentity`; its graph authors and rows carry the e-mail; `OpNeed.pushAddress`; `Provider::set_tool_env` (`providers-codex.md` 6.2).

`SignInEvent`: `browser`, `window`, `code { code, url }`, `chooseAccount { accounts }`, `hostKey { algorithm, fingerprint, published }`, `ask { text }` (askpass), `checking`, `otherAccount { expected, actual }`, `done { host }`, `failed { code, message }`. A token typed in the dialog crosses IPC once, inside `request`, and is moved into a `Secret` at the edge.

### 6.18 Events

`git-profiles-changed` (app event, main window, transient): `{ profiles: bool, repos: repoId[] }` after a write of this area; the UI reloads what it names.

### 6.19 Error codes and words

`gitMissing` "Git is not installed" · `labelTaken` "There is already a profile with this name" · `labelInvalid` · `nameInvalid` "Enter a name" · `emailInvalid` "Enter an email" · `tooManyProfiles` · `tooManyHosts` · `hostExists` "{address} is already connected" · `addressInvalid` "Not an address" · `httpsOnly` "Only https addresses, or SSH" · `bannedHost` "Monolith does not connect to this host" · `noCredentialManager` "Git Credential Manager is not installed" (action: "Use an access token") · `noHelper` "Git has no place to keep the token" · `noKeyring` "GitHub CLI could not keep the sign-in safely" · `glabTaken` "GitLab CLI keeps one account per host, and it is in use" (action: "Use an access token") · `signInRunning` · `signInTimeout` "The sign-in took too long" · `signInRefused` "{address} refused the sign-in" · `tokenRefused` "{address} refused this token" · `hostUnreachable` "{address} could not be reached" · `tlsFailed` "The certificate of {address} is not trusted" · `otherAccount` · `hostScope` "This sign-in cannot list pull requests" · `sshDenied` "{address} did not accept the key" · `hostKeyChanged` · `keyExists` "There is already a key with this name" · `signProbeFailed` "Signing with this key failed" · `configLocked` "Another program is changing the repository's settings" · `configReadOnly` "The repository's settings cannot be written" · `noIdentity` "Choose a Git profile" · `badPattern` "Not a relative path" · `protectedName` "Protected file name" · `fileChanged` "The file was changed" · `noCommand` · `setupStarted` · `trustRequired` · `repoUnknown`, `repoRefused`, `gitBusy` (as today). Failures of git operations have the words of `git.md` 2.12 (`hostNotConnected` added). A cancelled sign-in shows nothing.

### 6.20 Threats (new rows for ADR 0003) and the answers

| Threat | Answer | Left over |
|---|---|---|
| A planted repository setting (by an agent's file write) gets the token or runs a program on the user's click | pinned helper chain, SSH and GPG programs; the list of 6.8 behind trust or the remembered Allow | an agent with a shell runs as the same Windows user and can call git and GCM itself; the CLI's own permission prompts are the only brake there |
| A push is redirected (`pushurl`, `insteadOf`) | effective address computed and shown, refused until confirmed when a repository rule moved it | an address the user confirms |
| Prompt injection makes the agent commit or push as another profile | identity is the repository's config, shown at the chip with drift; the app's own writes ignore the change; own namespaces ask instead of answering for a host that is not connected | `git -c user.email=…`, an explicit user in a URL, another namespace, a new remote host: possible for a same-user process; nothing that arrives on a bridge can assign, sign in or confirm (no agent IPC) |
| Another account answers quietly (gh's or a storing helper in the global config) | own mode resets the helper chain of every https host its remotes name (6.5) and in the app's own runs (6.7) | a host no remote names |
| Token exposure | `Secret` (zeroed, no `Clone`, no `Serialize`, `Debug` shows a length); never argv, env, IPC result, DB, log; `GIT_TRACE*`, `GCM_TRACE*` removed; git's stderr and remote URLs pass `redact` (new: `basic …`, `scheme://user:…@`, the known host-token prefixes) before they are shown or logged; crash dumps stay local (W4-07) | WebView2 holds a typed token until its memory is reused |
| Wrong account signs in | the account name comes from the host after the sign-in, compared on "Sign in again"; GitHub gets the login hint; nothing rotates or suggests accounts | – |
| Signing out takes somebody else's sign-in along (gh and glab share keyring entries) | 6.10 sign-out rule; glab for one profile per host | a login added in a terminal between check and sign-out |
| Injection through addresses and names | no newline, control, bidi or leading `-` in any credential attribute, host, user, path or label; git refuses a newline in a URL host **[checked]**; keys are single argv entries; helper lines written to a config quote paths in single quotes and refuse a path with one | – |
| Tool planting | gh, glab, GCM, ssh, gpg found by absolute path or inside git's own folder; a repository folder is never searched | a tool the user installed |
| Host key and TLS | no `accept-new`, published keys pinned, changed keys refused; system roots; a repository's `sslVerify=false` needs the confirmation | – |
| A setup command runs somebody's scripts | only after the worktree's own trust, named in the dialog, started by the click, text from the app's storage only | what the user trusted |
| Own namespaces outlive the app | the keys stay useful to git without Monolith; "Remove" signs out | an uninstall leaves entries in Credential Manager and keys in configs (section 9 row 23) |
| Other programs of the user read Credential Manager | the same as for every git client on this computer | – |

### 6.21 Tests

- `monolith-git`: `config` (listing format, set/restore byte identity, several values, empty sections, locked and read-only file, worktree scope, subsection case), `identity::keys_for` (golden table per kind and method; machine writes nothing when equal), apply → switch → release round trip on temp repositories including a submodule and a worktree, crash between keys (`writing` row repaired), `insteadOf` against git, the extra keys of 6.8, protected chain against a planted local helper: `fill` and `approve` never call it and it sees no secret; own mode with a global `!gh auth git-credential` (fake-gh with a slot of another login): never called, in the app's runs and for a plain `git push --dry-run` in the assigned repository.
- `credential` with `fake-gcm`: namespaces apart, GitLab OAuth never gets a user name, non-interactive miss, approve then fill, Gitea attributes, "again" restores the old one on Cancel, cancel kills the process and leaves the browser child. `fake-gh`, `fake-glab`: same login in two folders survives a sign-out of one, `glabTaken`.
- `ssh`, `signing`: fingerprints, names, published keys, a generated temp key signs and verifies, wrong key fails the probe.
- `monolith-forge` (`client`, `user`): each kind against the HTTPS fixture (200, 401, 403 with scope, 404, redirect to another host refused, huge body, timeout), no header in any error or log line.
- Desktop: import (isolated global config, includeIf, none, half), edit reaches applied, pending and seen repositories, removal restores and keeps foreign changes, an app commit under another author's environment and config gives the profile's author, committer and signature switch, own mode refuses a push to an unconnected host, matched own mode assigns on the first commit, one lock for two worktrees of a repository, setup refused before the worktree's trust and a second time, ACL list, source scan: secrets are constructed only in `credential.rs`, no `tracing` call there takes one.
- Adapter: exact child environment with and without `ToolEnv`, refused names and pair keys, pairs appended to a user's count, idle close on a changed `GH_CONFIG_DIR` (`runtime-tests`, fake-claude start log); Codex: the thread `config` (fake-codex, `providers-codex.md`).
- TS: letters, author matching, menu rows and states, flow machine (every event order, cancel, retry), optimistic pick and revert, address rules, words for every code; `c5.test` stays green (no account is offered on an error).

---

## 7. Shared files, interfaces, order

### 7.1 Where the sibling specs touch this one, and the ruling used here

| Point | There | Ruling |
|---|---|---|
| How agents, terminals and other tools get the identity; automatic assignment; "This computer" | `git.md` G4, 2.8, 6.3 | 0.3 (asked of the lead) |
| Scope of GT-3 | `git.md` 8 | Identity, sign-in, agent and terminal environment, the commit menu: GP-1, GP-2, GP-3. GT-3 keeps prompts (6.11), pull requests (6.13), background fetch (6.14), `AskDialog`, `RefTile` |
| `GitProfile`, `GitHost`, `GitProfiles` | `git.md` 6.3 | 6.2, with the mapping there; `for_host` prefills Clone and Publish, it assigns nothing |
| `git_profile_set`, `git_project_profiles`, `git_host_sign_in` | `git.md` 6.15 | first two names taken from there, registered by GP-1; the third is `git_host_connect` and `git_host_again` |
| `git_repos.profile_id`, `profile_src` | `git.md` 6.16 | `git_repo_identities` (6.3); `git_repos` keeps the rest |
| Programs gate, failure codes, prompts, runner, minimum git | `git.md` 6.2, 6.10, 6.11, 6.17, G1 | theirs; additions of 6.8; own mode never prompts for an account (P5) |
| `safe.directory` for agents | `git.md` 6.12 (generated file), `providers-codex.md` 7.1 "never `GIT_CONFIG_*`" | the pairs of 6.14, the one exception; `ToolEnvChange.safe_dirs` |
| `set`, `unset` per thread | `providers-codex.md` 6.4.5 | adopted (6.14). Its line "the default filter drops names with KEY": off when unset in the current source (appendix A); nothing here depends on it, `set` is explicit |
| Environment of "Open in terminal" | `chat.md` `resume_command`: "`git.md` 6.3" | 6.14 |
| `sproj` | `accounts-settings.md` 2.7, 7.1 | page, Folders, Trust, removal: AS-4; cards Git profile and New worktree, setup run: GP-4 |
| Copy files, Run | `git.md` 6.16 `{ copy, run }` | `.worktreeinclude` and `project.worktree.<id>` `{ run }` (`accounts-settings.md` A22) |
| Programs rows in About | `accounts-settings.md` 6.10 | finder in `tools.rs` here |
| Setup tab | `shell.md` 2.8, 7.1 | the tab there, `shell_open_setup` here |
| Letters and colours of people | `git.md` 2.0, `design-system.md` 2.3 | letters as in `git.md`, colours `AUTHOR_RINGS` |
| Bottom edge of the commit menu | `git.md` 2.8: 5 px above the foot cell | measured: 6 px above the line over the foot row |
| `GitProfileMark`, `AuthorRing` | `browser.md`, `design-system.md`, `git.md` | 2.0: both here, over `ProfileRing` |
| Palette entries | shell's Search | no palette exists: `COMMANDS` and `SETTINGS_INDEX` |
| `SettingsFocus.dialog` | `accounts-settings.md` 2.1 | gains `newGitProfile`, `connectHost` |

### 7.2 Hot spots

| File or interface | Also touched by | What this area needs or gives |
|---|---|---|
| `monolith-git/src/lib.rs`, `porcelain.rs` (config listing), `remote_url.rs`, `programs.rs` | GT-1 (heavily) | new modules beside; GT-1's runner calls `ProcessIdentities` |
| `src-tauri/git/{state,ops}.rs` (today `git.rs`) | GT-1 | `process(...)` before every write and network run, `push_plan` before push and publish, `note_failure`, `note_success` |
| `IdentityPicker`, `AuthorRing`, `GitProfileMark`, `ProfileSelect`, `gitProfiles` | GT-2 (`CommitBlock`, graph, dialogs), BR-3 | 5.1 |
| `monolith-forge` (new member) | GT-3 | whoever lands first creates it; `client.rs`, `user.rs` here |
| `monolith-core/src/ids.rs` `GitProfileId`; `BrowserProfiles`, `retire` | BR-1 | whoever lands first adds the id |
| `ToolEnv` in `monolith-core`; `env.rs`, `plugin.rs` deny list, `set_tool_env` | Codex area (kit extraction), chat | 6.14; after PC-1's move the builder is `monolith_agent::env` |
| `shells/{mod,env}.rs`, `shells/tests.rs`, `monolith-pty` `PtyConfig` | SH-4 | `tool_env` closure, `shell_open_setup`, raw command-line tail |
| `Paths`, `protected_dirs` count, store migrations (number), `redact.rs` | every Rust area | 6.3, 6.20 |
| `stores/ui.svelte.ts`, `components/settings/sections.ts`, `lib/settings/index.ts`, `MasterDetail`, `DetailHead` | AS-1 | section `gitProfiles` (one line), focus values |
| `components/settings/projects/*` | AS-4 | slots for two cards |
| `worktrees.rs`, `.worktreeinclude` (`includes.rs`), trust dialog | GT-1, GT-2, AS-4 | 6.16 |
| `ipc.rs`, `ipc/acl_commands.rs`, `bindings.ts`, `lib.rs`, `runtime.rs`, root `Cargo.toml`/`Cargo.lock`, `deny.toml` | every Rust area | new blocks at their own place; bindings regenerated by the integrator |
| `i18n/en/index.ts`, `dev/mocks/areas.ts`, `scripts/ui/*`, `docs/adr`, `docs/brief.md`, `docs/design/portability.md` | all | new ADR "Git profiles: one identity per repository" (next free number); amendments: Appendix B.3 (two variables, `safe.directory` pairs, four removals), C2 (host tokens: in memory for one call), C12 (git hosts on a click), ADR 0013 (setup tab), ADR 0003 rows; portability: the Win32 credential call in `platform/windows.rs` |

Order: **contract commit** of GP-1 (types, traits, `NoIdentities`, ids, IPC names with a fake behind the port) → GP-1's engine and GT-1's runner side by side → GP-1's wiring → **GP-2**; **GP-3** on mocks from the contract commit, after DS-3 and AS-1, live after GP-2 → **GP-4** after AS-4 and SH-4. BR-1 needs only the id.

---

## 8. Work packages

**GP-1 Identity core (L, Rust).** 6.1-6.8, 6.14, 6.15, 6.18, migration, import, `git_profiles_list/create/update/retry/remove*`, `git_identity`, `git_profile_set`, `git_project_profiles`, ADR and document amendments, `fake-gcm` skeleton. Files: `monolith-core/src/{git_profile,ids,paths,redact}.rs`, `monolith-store`, `monolith-git/src/{config,identity,tools}.rs`, `src-tauri/git_profiles/{mod,assign,import}.rs`, adapter `env.rs`, `plugin.rs`, `shells/*`, `lib.rs`, `ipc*`; last commit: GT-1's `ops.rs`, `state.rs`.
Accept: picking a profile writes exactly the keys of 6.5 and "Git's own settings" gives back the same file bytes (temp repository with the user's own comments and values); two worktrees and a submodule follow; a commit from the app carries the profile's author and committer even when the local config and `GIT_AUTHOR_EMAIL` say otherwise; a commit by `git.exe` started without the app in the same repository carries it too; a planted local `credential.helper`, `gpg.program` or `core.sshCommand` never runs before Allow; with a global `!gh auth git-credential` an own-mode repository never reaches it; a first start with an isolated global config creates one profile and writes nothing (file hashes before and after); locked and read-only configs give the typed error and a pending row; a fake-claude chat and a shell show exactly the variables of 6.14; gate green.
Depends: – for the contract, engine, store, import, environment; GT-1's runner (`git.md` 6.2, 6.3) for the wiring commit.

**GP-2 Hosts, sign-ins, keys (XL, Rust).** 6.9-6.13, 6.17 host and key commands, `monolith-forge` `client` and `user`, `Secret`, protected chain, sign-out, `crates/fake-git-tools`, redaction. Files: `monolith-git/src/{credential,ssh,signing,tools}.rs`, `crates/monolith-forge/src/{client,user}.rs`, `crates/fake-git-tools`, `src-tauri/git_profiles/{hosts,signin,keys}.rs`, `platform/windows.rs`.
Accept: with the fakes every row of 6.10 and 6.11 passes, two profiles keep separate sign-ins for one host, a sign-out never ends another folder's or the machine's sign-in, a cancelled sign-in leaves no process but the browser and keeps the old one, a wrong account is named, no secret in any log, event, DB file or dump of IPC (scan); one live check per host kind by the user with a throwaway account (GitHub browser and code, GitLab.com, a Forgejo server, Bitbucket, Azure DevOps, SSH) recorded in the report; gh and glab checked live once they are installed, else marked unverified.
Depends: GP-1. GT-3's Prompt dialog for passphrases (until then git's askpass window).

**GP-3 Faces: Settings › Git profiles and the commit picker (L).** 2.0-2.4, 2.6-2.9, 5.1-5.3 without the projects cards. Accept: `sgp`, `shost`, `gitm`, `gitr` match the pictures (measured: list 224, rows 48, card 530, dialog 520 and 364 high in the drawn state, tiles 48, menu 322, rows 57, chip 26, ring sizes) in both themes; every state of the tables is a scene; the whole page and dialog work by keyboard; nothing under 12 px; a pick shows at once and reverts on failure; Search finds "Git profiles", each profile and "Add a Git profile"; `svelte-check`, lint, vitest green.
Depends: GP-1 contract (mocks), DS-3, AS-1; GP-2 for live host rows; GT-2 hosts `IdentityPicker` in `CommitBlock`.

**GP-4 Projects cards and setup run (M, Rust).** 2.5, 6.16: `ProjectGitCard`, `ProjectWorktreeCard`, two dialogs, `project_worktree_get/set`, `shell_open_setup`. Files: `components/settings/projects/{ProjectGitCard,ProjectWorktreeCard,CopyFilesDialog,RunDialog}.svelte`, `src-tauri/git_profiles/projects.rs`, `worktrees.rs`, `shells/mod.rs`, `monolith-pty` (command-line tail).
Accept: `ref:sproj` (with AS-4) and the several-repositories form match; a profile picked here and at the commit button is the same state; `.worktreeinclude` edits survive a conflicting outside change (version check) and the CLI's own worktree copies the same files; a new worktree of a project with "Run" opens one setup tab after its trust, never before, and never twice; quotes, `&&` and a path with spaces work in PowerShell, cmd and Git Bash; the command cannot be set from anything but the dialog (source scan).
Depends: GP-1, AS-4 (page), SH-4 (terminal panel); GT-2 adds the line to the New worktree dialog.

---

## 9. Bugs and risks

| # | Where | What | Fix in |
|---|---|---|---|
| 1 | `monolith-git/src/run.rs:23-35` | `REPOSITORY_VARIABLES` leaves `GIT_AUTHOR_*`, `GIT_CONFIG_*`, `GIT_SSH*`, `GIT_ASKPASS`, `GIT_TRACE*`, `GCM_TRACE*` from the user's block: identity and programs can come from there, and a trace puts headers into stderr, which `GitError::Failed` shows and logs | GT-1 (list), GP-1 |
| 2 | `run.rs:236` | only `core.fsmonitor` is pinned; `credential.helper`, `core.sshCommand`, `gpg.program` of the repository's own config would run on a future push or signed commit | GP-1 |
| 3 | `write.rs:37-63`, `git.rs:1057`, `history.rs` (`status`, `diff`) | hooks are gated, but `filter.*.clean/smudge/process` named in the repository's config run on `add`, `switch` and even `status`, contrary to "Reads never run configured programs" | GT-1 (`programs.rs`), GP-1 (blanking on reads) |
| 4 | `repo.rs:26-35` | any `rev-parse` failure is "no repository", so "dubious ownership" is invisible (`gite`) | GT-1 |
| 5 | `porcelain.rs:255`, `git.rs:626` | the log has no author e-mail, so "By" cannot show a profile | GT-1 |
| 6 | `redact.rs:69` | no rule for `Basic …`, `scheme://user:secret@host` or the hosts' token prefixes; git prints remote URLs | GP-1 |
| 7 | `git.rs:140` | the busy key is per folder: two worktrees of one repository can write the shared config and refs at once | GP-1 (lock per common folder), GT-1 |
| 8 | `write.rs:160` | the commit message file stays in the temp folder when the app dies during a commit | GT-1 (`-F -`) |
| 9 | `run.rs:252`, `run.rs:255-285` | git is spawned without `monolith_pty::spawn_lock`, so a handle of another child can leak into it and keep a pipe open; output over the cap blocks the child (`git.md` N2, N3) | GT-1 |
| 10 | `browser/data.rs:213` | a folder whose name is no identity is skipped for ever: without BR-1's migration old `acct-*` cookies would never be wiped | BR-1 |
| 11 | `settings/ProjectsSection.svelte:76` (audit: dead items) | confirmed: the note says rules will come although they exist | AS-1 (the file goes) |
| 12 | `git/store.svelte.ts:150-165`, `project-views.ts:33-35` (audit: Git stays silent) | confirmed; not this area, but `gits`' red line and the picker need the list to load by itself | GT-2, SH-2 |
| 13 | audit: "A personal account follows into a work project" | `accounts-settings.md` A9; with this spec the commit's author no longer depends on the AI account | – |
| 14 | risk | a global `credential.<url>.helper = !gh auth git-credential` (after `gh auth setup-git`) answers for a profile's empty gh folder with the login used last on this computer **[source]** | GP-1: 6.5, 6.7 resets; test |
| 15 | risk | glab keeps one account per host **[source]**: profiles of one GitLab host cannot all use it | GP-2: offered to one, words |
| 16 | risk | GCM windows started by a console-less GUI program, and `GCM_MODAL_PARENTHWND` (in its source, not in its documentation): not run here. Fallback: "Use a code instead", or a sign-in in the terminal panel | GP-2 live check |
| 17 | risk | gh and glab are not installed here; their flags are from documentation and source | GP-2 |
| 18 | risk | GCM versions differ: `azreposCredentialType` defaults to `pat` in 2.6.1 and may be `oauth` in later builds (then GCM writes organization bindings into the global config by itself on sign-in) | GP-2: the local binding key is always written; document |
| 19 | risk | Forgejo instances with another realm or the built-in OAuth apps turned off end in GCM's own password window: the token method works there | GP-2 |
| 20 | risk | GitLab.com and Bitbucket through the browser sign-in cannot list merge or pull requests of private projects (6.11, the same in `git.md` 6.3) | open question |
| 21 | risk | a signed commit by a sandboxed agent fails by design; the agent may suggest turning signing off in the config: that shows as drift | – |
| 22 | risk | WSL reads the same `.git/config`: name and e-mail fit, but a Windows path in `user.signingkey` makes a signed commit there fail, `core.sshCommand` with a key outside `~/.ssh` and a `manager` or `gh.exe` helper line do not work either (git reports it, nothing falls back to another account) | keys in `~/.ssh` are written as `~/.ssh/<file>`; documented |
| 23 | risk | after an uninstall the keys stay (namespace, helper lines with paths of this PC): git then asks for a sign-in in a namespace nobody fills | "Remove" of a profile and "Git's own settings" put the old values back; the uninstall note of the installer says so |
| 24 | risk | `.worktreeinclude` is a file of the repository: editing it from Settings shows as a change to commit | accepted (`sproj` draws the list) |
| 25 | risk | Windows OpenSSH against git's own ssh: agents differ; the app uses what git uses and never switches | – |
| 26 | risk | the literal client id of GCM's Gitea app looks like a key to gitleaks: keep it as one named constant and check the gate | GP-1 |
| 27 | risk | this spec and `git.md` describe two mechanisms (0.3): both must not be built | lead's ruling before GP-1's engine |

---

## Appendix A. Facts checked (2026-11-24, 2026-11-25)

Read-only, in throwaway folders written by hand; no sign-in, no credential of the machine was read. Sources were read on the projects' public repositories, never through a vendor's service.

| Fact | Result |
|---|---|
| Versions | git 2.51.0.windows.1; GCM 2.6.1; Git's OpenSSH 10.0p2; Windows OpenSSH 9.5p2, its agent service stopped; gpg 2.4.7 inside Git; `git-askpass.exe` in `mingw64\bin`; gh and glab absent; system config sets `credential.helper=manager` and `useHttpPath` for dev.azure.com |
| GCM commands | `get store erase configure unconfigure diagnose azure-repos github` only; `github list/login/logout` with `--url --username --device --browser --pat --force --no-ui`; `azure-repos list/bind/unbind` (`--local`) |
| Empty namespace | `GCM_NAMESPACE=… github list`: nothing, exit 0, 0.2 s; non-interactive `credential fill`: exit 128, 0.3 s |
| Precedence | command scope beats local; `-c` beats the environment; `GIT_AUTHOR_*` beat `-c user.*`; `author.email` beats `user.email`; git cleans crud from names; an empty name is fatal |
| Missing `GIT_CONFIG_KEY_0` | every command exits 128 |
| Unreadable included file | every command exits 128; a missing one is ignored; `include.path` and `includeIf gitdir/i` work through the environment |
| Helpers (fake ones) | an empty `credential.helper` in the command scope drops all earlier ones, URL-scoped ones too; without it `approve` hands the password to the repository's own helper. An empty `credential.<url>.helper` in the local config drops a global one for that URL; without it the global one answers first |
| Config edits | set and unset of single values give back identical bytes; comments and other sections stay |
| Remotes | a local `pushInsteadOf` changes `git remote get-url --push` only |
| Credential protocol | `wwwauth[]` reaches helpers through `git credential fill`; a newline in a URL host is refused |
| GCM source (v2.6.1) | environment before git config, URL-scoped before plain keys; target names `<namespace>:<scheme>://[account@]host…`; GitHub picks by account, its device code opens a window in a desktop session and goes to the terminal only without one; GitLab OAuth always stores `oauth2` with scopes `read_repository write_repository`, `get` returns a stored token without asking (checked and refreshed when expired), `erase` also drops the refresh token; Gitea client built in, detected by the realm "Gitea"; generic refresh tokens under another service name; `GCM_MODAL_PARENTHWND` is read |
| gh source (trunk) | keyring service `gh:<host>`, user = login, plus one slot without a login for the last active one; the config folder is not part of the key; `auth git-credential` falls back to that slot and to the user name `x-access-token`; commands need a host in the folder or a token variable |
| glab source (main) | keyring service `glab:<host>:<key>`, empty user; read only when the folder's host entry says `use_keyring`; `--web` and `--device` without a terminal; keyring is the default, `--insecure-storage` writes plain text |
| Codex source (main) | `ignore_default_excludes` is true when unset (the KEY/SECRET/TOKEN filter is off); the Windows sandbox appends `safe.directory` pairs to the `GIT_CONFIG_COUNT` it finds, runs commands as separate local users and gives them read access to Windows, Program Files, ProgramData and the children of the user's profile except `.ssh`, `.gnupg`, `.config` and others |
