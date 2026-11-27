# Redesign: Git

**After the quality round** (2026-11-27): what the code does differently on purpose is written into the sections (2.15 lists the deviations from the pictures). Lines that name Codex or the provider registry describe nothing that is built (plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)); lines that name a migration or old data are void (R20, [ADR 0036](../../adr/0036-no-migrations-while-in-development.md)). An SSH prompt reaches Monolith's Prompt dialog through `monolith-relay` as `SSH_ASKPASS` ([ADR 0028](../../adr/0028-git-operations-network-and-programs.md)); there is no crate `monolith-askpass`.

Area: the Changes panel, the Git tab, every Git operation, pull requests, the repositories of a project, clone / init / trust, the diff, blame, history and conflict views (also as bodies of the file tab), line staging, tree marks.

Screens: `changes`, `chd`, `chr`, `ch1`, `ch0`, `git`, `git1`, `gits`, `gitr`, `gitc`, `gitd`, `gitst`, `gite0`, `gitm`, `gitl`, `git0`, `gite`, `gitw`.

Sources: the design reference (a folder outside the repository: `index.html`, `screens/`, `html/`, `mock.css`, `tokens.json`, `icons.json`, `prototype.html`) and the code of `main` at b6edab5 (the rename commit). Frontend paths are relative to `apps/desktop/src/lib/` unless they start with `crates/`, `scripts/`, `docs/` or `src-tauri/` (= `apps/desktop/src-tauri/src/`). Token names are those of `tokens.json`; sizes are CSS px, text is Geist 13.5 unless said. **Extension** marks what is not drawn, **Correction** what leaves a picture on purpose (list in 2.15).

Siblings used, each owner of its part: [shell.md](shell.md) (tab kind `git`, id `git:<projectId>`, `layout.openGit`, `TABS`, `PANELS`, `COMMANDS`, `APP_DIALOGS`, container `content`, `ref:` scenes, `sizes.mjs`), [design-system.md](design-system.md) = DS (primitives of its 2.10), [git-profiles.md](git-profiles.md) = GP (identity of a repository, sign-ins, `ProcessIdentity`, host API), [files-editor.md](files-editor.md) = FE (the file tab: header, chips, strips; it mounts the bodies of this area; review queue removal), [chat.md](chat.md) (New chat's project menu, "Changed files"), [browser.md](browser.md) (pull-request pages), [accounts-settings.md](accounts-settings.md) (General, Git rows).

## 0. Decisions of this spec

| # | Decision | Why |
|---|---|---|
| G1 | The only engine is the user's `git.exe` through `crates/monolith-git` (no gix, no libgit2). Minimum version goes from 2.36 to **2.38** | `safe.directory` counts on the command line as protected configuration only from 2.38; everything else used here is older |
| G2 | One write pipeline: IPC `git_op(repo, op)` with a tagged enum, questions back as data (`need`), progress, cancel, undo record and fresh status in the answer. Reads are separate commands | today every write is its own command with its own plumbing; about 70 operations follow |
| G3 | Network only from a click, with two exceptions the design draws: the pull-request list while a Git tab is on screen and its host is connected, and "Fetch in the background" (General, off by default) | the old "git never touches the network" is lifted |
| G4 | Author, signing, SSH key and sign-in of every run come from GP: `GitIdentities::process(...)` gives a `ProcessIdentity`, `Git::invocation` builds the process from it. The profile is written to the repository's local config by GP on the user's pick. Nothing here writes identity or global config | GP P1, P2. Earlier drafts of 6.3 (generated include files) are dropped: an agent shell that filters variables breaks every git command (GP table 0.1) |
| G5 | No token here. The pull-request list and "create on the host" go through `GitIdentities::api(host, ...)`, which holds a token for one call | GP P4 |
| G6 | Programs of a repository (hooks, and programs or addresses its own config names) run on a click only when they were accepted: hooks of a trusted project are accepted at first sight, anything new or changed is shown **once**, config programs always once. No dialog per write | today every commit with a hook asks; a program an agent planted later must not run silently |
| G7 | Undo and Redo: Monolith's own journal first, HEAD's reflog for what happened outside. Never touches uncommitted work it did not record, never undoes a pushed commit, never `--hard` | 6.7 |
| G8 | One Git tab per project with a repository drop-down; the Changes panel is the real state of one checkout | reference |
| G9 | A chat that runs in a worktree: the panel shows that worktree while the chat is on the first tab. Other chats: the repository picked for the project | the panel would otherwise show a folder the chat does not work in |
| G10 | Dropped: the review queue (FE 3.1), the chat's Changes tab, per-turn shadow snapshots, editor gutter marks, log scopes, the commit filter box, the split details pane, the two-section Git panel | reference, "What goes" |
| G11 | AI vendor sign-in files (names and places the workspace guard and the provider registry deny) are never diffed, staged, committed, stashed, snapshotted or restored, whatever the click | safety constraint that stays |
| G12 | Every text from a repository, a remote or a host (names, subjects, bodies, paths, diff lines, PR titles, git output) is text only, through `VisibleText`; ANSI sequences are stripped; `user:secret@` in addresses is never shown or logged | hostile content rule |
| G13 | Monolith's git never prompts. A missing or refused sign-in is a typed failure whose one action is "Sign in" (GP's Connect dialog). An SSH or GPG passphrase is asked by git's own askpass or the agent's window, after the click. No console ever appears; no askpass of our own | GP P5 |
| G14 | `DiffView`, `BlameView`, `ConflictView` are this area's components, used by the Git tab and mounted by FE in the file tab (FE 2.9, 2.10), with DS `DiffRow` under them | one body for one kind of view |
| G15 | A failure is a result, not an exception: the strip says one sentence and one action, the old state stays on screen. Nothing retries by itself except a short wait for another process's `index.lock` | hard constraint 4, "nothing hides itself" |

---

## 1. Current state

### 1.1 Files

| File (LOC) | Responsibility today | Fate |
|---|---|---|
| `crates/monolith-git/src/run.rs` (388) | find `git.exe`, version gate, spawn (std::process), 60 s read limit, 64 MiB stdout cap, `HookConsent` | rewrite |
| `.../repo.rs` (303) | roots, branches, worktree list/add/remove/prune, `hooks_for_add`, status, unpushed count | split, keep the worktree part |
| `.../history.rs` (334) | status + branch header, log, refs, commit details, diffs, `plain_path`, `is_commit_id` | replace by `status.rs`, `graph.rs`, `diff.rs`; the two checks stay |
| `.../write.rs` (357) | stage, unstage, commit, switch, branch create; hooks per op | replace by `index.rs`, `commit.rs`, `branch.rs` |
| `.../porcelain.rs` (545) | parsers: worktree list, status v2, refs, log, raw + numstat | keep, extend |
| `.../discover.rs` (186) | walk for `.git`, 4 levels, 20 000 folders, submodules from `.gitmodules` | keep |
| `.../includes.rs` (224), `links.rs` (127), `location.rs` (181), `ports.rs` (48), `testing.rs` (70), `lib.rs` (135) | `.worktreeinclude` copies, link removal, worktree folder and names, ports, test helpers | keep |
| `src-tauri/git.rs` (1256), `git/tests.rs` (675) | repository registry (ids per run), guard checks, 11 commands, hooks plan and gate | rewrite as `src-tauri/git/*` |
| `src-tauri/worktrees.rs` (997) | worktree plan / create / list / removal checks / remove; owns the resolved `Git` | keep; `Git` moves to `git/state.rs` |
| `src-tauri/workspace/review.rs` (480) | `review_write`, `review_trash` | removed by FE-1 |
| `git/store.svelte.ts` (505), `api.ts` (70), `model.ts` (181), `graph.ts` (166), `diff.ts` (98), `open.ts` (28), `index.ts` (11) | store, IPC port, pure helpers, lane layout, patch parser, tab opener | rewrite (the linear layout idea of `graph.ts` survives) |
| `components/git/`: `GitPanel` (169), `RepoRow` (178), `ChangeList` (166), `CommitBox` (129), `RepoTab` (484), `RefList` (148), `CommitGraph` (279), `CommitDetails` (194), `GitDiff` (158), `HookDialog` (81), `NewBranchDialog` (102), `labels.ts` (22) | the W4-04 view | remove all; new components in 5.2 |
| `components/chat/panel/ChangesTab.svelte` (133) | this chat's edits per file | remove (GT-2 or FE-1, whoever lands first) |
| `components/worktrees/*` (680 in 9 files), `worktrees/model.ts` (61), `stores/worktrees.svelte.ts` (321) | worktree chat: chip, create and remove dialogs, badges | create and remove dialogs rebuilt here (2.9); chip, glyph, badge go with chat and shell |
| `diff/refine.ts` (56), `diff/worker.ts` (32), `cards/diff.ts` (227), `components/cards/DiffView.svelte` (160) | LCS diff of permission cards and tool rows | **not this area**: chat (users: `PermissionBody`, `ToolDetails`, `approvals.test`) |
| `i18n/en/git.ts` (139), `worktrees.ts` (108) | strings | rewrite, trim |

### 1.2 State today

- `GitStore`: `projects[id] = { list, loading, error, revision }`, `prompt` (hooks dialog), `busy[repo]`, `failures[repo]`, `focus[repo]`; watch per project root with 300 ms settle and 2 s maximum wait; `write()` asks `git_hooks` first.
- Commit drafts: a module-level record in `CommitBox.svelte`, lost at exit. `RepoTab` keeps log, selection, filter, scope and divider share in component state; every `revision` bump re-reads up to 20 000 commits.
- Core: `GitView { repos: id -> path, project, worktree, inner; busy }`. Ids are 16 hex digits of a path hash, valid for the run; each command re-checks the guard with one `rev-parse`.

### 1.3 IPC and events today

`git_repos`, `git_status`, `git_log`, `git_commit_details`, `git_diff`, `git_hooks`, `git_stage`, `git_unstage`, `git_commit`, `git_switch`, `git_branch_create` (`ipc.rs:380-390`, `acl_commands.rs:218-228`); `worktree_plan|create|list|removal_check|remove|open_folder` (291-296, 126-131); `review_write`, `review_trash` (348-349, 186-187); reads `ws_roots`, watch `ws_watch`/`ws_unwatch` (`FsChangeBatch.git`). No Tauri events. No fetch, pull, push, stash, discard, merge, rebase, tag, remote, blame, undo, pull request, clone, init.

### 1.4 Tests that pin behaviour

`crates/monolith-git` (32 tests: discover 2, history 4, includes 3, lib 1, links 1, location 3, porcelain 7, ports 1, repo 2, run 3, write 5), `src-tauri/git/tests.rs` (15: listing, worktrees, stage/commit/switch, hooks only after trust and confirm, outside worktree hooks, credential files, guard refusals, junctions, denied places, diffs, busy, 10 000 commits), `git/{store,model,graph,diff}.test.ts`, `workspace/refused.test.ts` (renders GitPanel and RepoTab), `components/layout/registries.test.ts` (tab kinds and the `git` project view), `components/chat/panel/tabs.test.ts`, `worktrees/worktrees.test.ts`, `keys.test.ts:76`, `ipc/acl.rs` (ACL list equals `collect_commands!`), `bindings_are_up_to_date`; snapshot scenarios `live-git-panel|tab|change|writes|perf` in `scripts/ui-snapshot.mjs:3194-3320`. There are no dev mocks for Git (`useGitApi` has no caller in `dev/mocks`).

### 1.5 Facts about the machine and git, checked read-only

git 2.51.0.windows.1; `credential.helper=manager` in the system config; GCM 2.6.1; no gh, no glab; ssh, gpg, `git-askpass.exe` ship inside Git. `git log --stdin` takes the tips, 940 commits print in 80 ms; `status` with 800 changed files 335 ms, `diff --cached --numstat` 344 ms; `# stash N` comes with `--show-stash`; `--pathspec-from-file=- --pathspec-file-nul` works for add, restore, rm, stash push; `GIT_PROGRESS_DELAY` defaults to 2 s; this Git build ships no translations, others do.

---

## 2. Target

### 2.0 Building blocks (measured from the reference; `data-measure` names for `sizes.mjs` in brackets; DS primitive in italics)

| Block | Size and look |
|---|---|
| Pane [`git-pane`] *PanelBody* | column, scrolls, padding 14 14 0, gap 18 between blocks. In the panel on `side`, in the Git tab on `ground`. The commit block is pinned (*StickyFoot*): `margin-top:auto; position:sticky; bottom:0`, ground of its pane, padding-bottom 14, gap 10 |
| Group *CardList* | gap 7; label row min-height 26, padding-left 2: label 13.5/600 `text`, spacer, *Button ghost sm* (26 high, padding 0 9, 12.5/500) |
| Card [`git-card`] | `card`, border 1 `line`, radius 8, `overflow:hidden`, rows split by 1 px `line` |
| File row [`git-file` 333 x 38 in the tab] *FileRow* | height 38, padding 0 4 0 13, gap 4; hover `hover`, selected `selected`. Main button fills: gap 10, letter 14 wide 12/700 centred, name `text`, folder 12.5 `textMuted` margin-left 7 (one line, ellipsis), counts 12.5 tabular `+n` `okText` and `−n` (U+2212) `errorText` with one space, a zero part is left out, binary shows no counts. Then one 30 x 30 icon button, radius 6, icon 15 `textMuted` |
| Commit card [`git-message` min 92] | textarea cell (*Textarea bare*): padding 11 14, min-height 92, grows to 240 then scrolls, placeholder "Message" `textFaint`; foot cell: padding 5 13 5 4, gap 4: profile button, spacer, Amend |
| Profile button | GP 2.3: ghost small, padding 0 6, max-width 170, ring 20, name `textMuted`, `down` 12 |
| Checkbox *Checkbox sm* | 15 x 15, radius 3, border 1.5 `lineStrong`; on: `primary` ground with `onPrimary` check; label 12.5 |
| Commit button [`git-commit` 335 x 32] *Button primary full* | 32, radius 8, 13.5/500 `onPrimary` on `primary`; disabled opacity .45 |
| Popover *Menu*, *Popover* | radius 12, border 1 `lineStrong`, `card`, padding 6, shadow `0 18px 50px rgb(0 0 0/45%)`; row: gap 12, padding 8 10, radius 6, hover `hover`; second line 12.5 |
| Context menu *ContextMenu* | popover, width 230, rows 32 high (padding 5 10, 13 px, no icons, key hints right), separators 1 `line` margin 6 10, dangerous rows `errorText` and last; items that do not apply are **left out**, not greyed. Right click, Shift+F10, menu key |
| Strip *Strip* | min-height 48, padding 8 12 8 18, gap 12, `card`, border-bottom `line`; icon 17, text 13.5 (wraps), buttons 30 high. In the panel the same content is a *Notice*: border `line`, radius 8, padding 10 10 10 14, gap 11, small buttons, first child of the pane |
| Dialog *Dialog* | 520 (`lg`), 440 (`sm`, one field), 640 (`xl`, output), radius 14, border `lineStrong`, padding 22, gap 16, title 19/600; Cancel ghost, then the action |
| Empty page *EmptyState page* | centred column, gap 14, padding-bottom 60: h4 21/600 -0.015em, text max 440 `textMuted`, buttons 32 gap 8 |
| Ref pill *RefPill* | 12 px, height 20, padding 0 7, radius 4, gap 4, icon 11, max-width 124, ellipsis. `head` (HEAD's branch): `check`, #2a5ea8, white. `local`: `branch`, #7a5310, white. `worktree` (a local branch checked out in another worktree): `folder`, #1d6a45, white. `remote`: `cloud`, transparent, inset 1 px `lineStrong`. `tag`: `tag`, the same, radius 10. Detached HEAD: `head` pill "HEAD" |
| Author ring | `AuthorMark` of GP 2.0 (20 in the graph, in details with the name): the profile whose e-mail matches, else initials (one word: its first two letters, "Ki") and a colour by hash. Tooltip: name and e-mail. No network avatars. Until GP-3: `components/git/AuthorRing.svelte` over *ProfileRing* with the same rule |

Marks and letters (*StatusLetter*): `M` `T` `attentionText`, `A` and untracked `okText` (both "A"), `D` `errorText`, `R` `C` `attentionText` (tooltip "old -> new"), conflict `!` `errorText`. Refs: `↑` 12.5 `okText` (something to push), `↓` 12.5 `attentionText` (something to pull). Repository dot 8 `attentionFill`: something to commit, push or pull. Lanes: DS `--lane-0` to `--lane-5` by `lane % 6` (Black `#5b9dff #e8a33d #4cc38a #c58bff #f2776c #3fb5ac`).

Ages, one function `lib/age.ts` `shortAge` (graph, refs, blame): under a minute "now", "12 min", "3 h", "3 d" (to 13 days), "5 w" (to 8 weeks), "4 mo" (to 23), "2 y". Details add "ago" ("12 min ago"). Tooltip: full local date, time and zone. Refreshed every 60 s while visible.

Selection: lists select on click, Ctrl and Shift extend where a list is multi-select; the selected row is `selected`; the keyboard cursor is the focus ring.

### 2.1 `changes`, `ch1`: the Changes panel

Shell owns the frame and the 46 px header "Changes". Body (391 wide, ground `side`):

- **Top row** [`git-px-top` 34 high]: padding 8 14 0 5, gap 2, *Button ghost sm*: repository (`git` 14, name, `down` 12; only with several, or with G9; `chr`), branch (`branch` 14, name, `down` 12; ellipsis at 150), spacer, **Pull**, **Push** (text only). Pull is *quiet* when the branch is behind, Push when it is ahead, must be replaced, or has no upstream yet (2.5), else *ghost*. Without any remote: only **Publish** (*ghost*), no Pull. While one runs its label stays and a 12 px spinner precedes it; a second click cancels.
- **Changes** group ("Stage all"), **Staged** group ("Unstage all"), each only when it has rows; **Conflicts** first when there are any (2.10). Stage icon `plus` ("Stage"), unstage `minus` ("Unstage"). Groups are sized by their content and scroll with the pane; a group over 200 rows is windowed. Order inside: as git lists them (by path); the page does not sort again.
- **Commit** group: label "Commit", the commit card, the **Commit** button. Disabled without a message or without staged files (Amend: a message is enough). Ctrl+Enter in the message commits.
- No changes: the line "No changes" `textMuted` (*EmptyState row*) at the top, groups absent, Commit disabled.

Behaviour
- A click on a file opens its diff in the centre (`chd`), Enter too; a double click opens the file in Edit. Ctrl and Shift click select several: the row button, Space, and the context menu act on the selection; the label button always acts on the group.
- `+` / `−` act at once (optimistic move under 16 ms; on failure the row returns and the notice says why). A file changed on both sides is in both groups; the counts are per side.
- The draft is per checkout, shared by the panel and the Git tab, saved 300 ms after the last key, and survives a restart.
- Amend on: an empty box takes HEAD's message (switching off restores the old draft); the button reads **Amend**; when HEAD is on the upstream a line 12.5 `attentionText` stands above the button: "This commit is already pushed". Amend is hidden while there is no commit or an operation is unfinished.
- A merge or squash in progress fills an empty draft from `MERGE_MSG` / `SQUASH_MSG` (comment lines dropped); else `commit.template`.
- While a rebase, cherry-pick, revert or am is unfinished the box shows the message git will use (read-only), Amend is hidden and Commit is disabled with `why` "Continue the rebase" (the strip's Continue, 2.9): a commit made there by hand would lose the original author.
- After a commit the box empties, Amend goes off, the selection stays on the first row; a diff of a file that left the list says "No changes".

### 2.2 `chr`, `gits`: choosing a repository

*Menu pick* 340 wide, opened by the repository button; left edge on the pane's 14 px padding (panel) or under the button (tab, 4 px below the toolbar); in the panel too it opens 4 px under the button (correction 13 of 2.15). The button keeps its look at rest while the menu is open, as drawn. Rows: `git` 18, name `text` + branch `textMuted`, dot, `check` 15 on the current one; with an error a second line in `errorText` ("Sign in to GitLab", from `RepoIdentity.sign_in`; else "Cannot be read"). It only picks: no search, no Fetch all. Branch text: branch, exact tag of a detached HEAD ("v2.3.1"), else the short hash. Order: the project folder's own repository, then those with a dot, then the rest, then those with an error; inside each by relative path. Name = folder name; two equal names show the relative path. More than 10 rows scroll. With G9 the worktree is the first row (`folder` 18, name, branch) and the button shows `folder` 14 and the worktree's name. Opening the menu refreshes the brief state of every listed repository (four at a time); rows keep what they know meanwhile.

The pick is remembered per project and is the same in the panel and the tab. A worktree shown in the Git tab (refs, Worktrees) is a pick of the tab only. Picking a repository with an error shows its state (2.3 or the strip with its one action).

### 2.3 `ch0`: no repository (panel), and the other folder states

*EmptyState panel*: padding 16, title 13.5/600, a `textMuted` line (4 px above it, 12 below), small buttons. The same states in the tab are full pages (2.8).

| State | Title | Text | Buttons |
|---|---|---|---|
| Looking | - | "Looking for a repository…" `textMuted`, padding 8 10 | - |
| No repository | No repository in this folder | - | **Create repository** (*quiet*): runs `init` at once and shows the panel |
| Foreign owner (`notTrusted`) | Git cannot read this folder | It belongs to another Windows user. | **Trust this folder** (*quiet*), **Try again** (*ghost*) |
| Bare repository | Git cannot read this folder | It is a bare repository without files. | Try again |
| Damaged, other error | Git cannot read this folder | the reason of 2.12 | Try again; what git said folded under Details (DS `ErrorState`) when it said something |
| Git missing | Git is not installed | - | How to install (link dialog), Try again |
| Git too old | Git {v} is too old | Monolith needs Git 2.38 or newer. | How to update, Try again |
| Folder missing | The folder is gone | the path | Try again |
| Refused by the guard | Monolith does not open this folder | reason of `RootRefusal` in one sentence | - |

With several repositories the repository button stays above these states.

### 2.4 `chd`: a diff in the centre

A file tab in `mode: 'diff'`; FE draws the 46 px header (name, folder, chips Edit / Diff / Blame) and mounts `DiffView { repoId, source, layout: 'unified', tools: 'bar' }` [`git-diff`]: padding 10 0; rows 21 high, padding 0 18, gap 10, Geist Mono 12.5 `pre`; two number cells 24 wide, right-aligned, `textFaint`; added rows `okText` 15 %, removed `errorText` 15 % over the whole width (also the part scrolled to); plain `text`, no sign column, no hunk headers (DS `DiffRow`); scrolls both ways. The file row stays `selected` in the panel while its diff is the active tab.

- **Source.** From the Changes group index to work tree, from Staged HEAD to index, an untracked file as all added; from the Diff chip HEAD to work tree. `git.diffSource(tabId)` keeps it per tab (default `head`); a panel row sets it, then calls `openFile(target, null, { mode: 'diff' })`.
- **Unchanged regions.** Three lines around each change (the file is read with its whole context up to 2 MiB, else with git's three lines); longer runs fold into one 28 px row "Show unchanged lines" (icon `expand` 13, `textFaint`, hover `hover`, 1 px `line` above and below); a click opens that run, a second click folds it.
- **Line selection** on the numbers: click, drag, Shift+click; Space selects the row at the cursor; Esc clears. While lines are selected a small floating bar (*card*, radius 8, padding 4, right 18, above the first selected row) holds **Discard** (*ghost sm*) and **Stage these lines** (*quiet sm*); staged side: **Unstage these lines**; source `head`: the same while nothing of the file is staged, else one button **Show unstaged** that switches the source. Discarding lines asks nothing (Undo brings them back). Text selection and Ctrl+C work as usual; line numbers are never copied. Double click on a line, or Enter, opens Edit at it.
- Virtualised: at most 120 rows in the DOM; hidden and bidirectional characters show as tokens.
- The view re-reads when the file's entry in the status changes (or its index or HEAD side); scroll and selection stay when `rev` is the same. An action on a diff that changed meanwhile is refused (`stale`), the view re-reads and keeps the selection by line.

States: loading (after 150 ms a 12 px spinner and "Reading the diff"); "No changes"; binary ("This file is not text."; images show old and new side by side, 2.7); rename without change ("Renamed from {path}"); mode change as a row; submodule ("{path}", "from a1b2c3d to d4e5f6a", **Open repository** which picks it); more than 4 MiB or 60 000 rows: cut, with the row "The rest is not shown" and Open file; protected file ("This file is never shown here"); not downloaded (partial clone): reason and **Download**; error with Try again. `git.locate(target)` gives the repository of a file in any root or the state of 2.3 that FE shows instead.

### 2.5 `git`, `git1`: the Git tab

Column on `ground`: toolbar, strip (only when there is something to say), three columns.

**Toolbar** [`git-toolbar` 1168 x 56]: 56 high, `side`, 1 px `line` above (the tab header line) and below. Left block 228 wide, padding 0 4, gap 2: selector buttons (padding 5 9, radius 6, hover `hover`): label 12 `textFaint` over value 13.5/600 with `down` 12 (gap 6, ellipsis; two selectors shrink equally). **Repository** appears only with several; **Branch** always. A checkout that is a worktree shows **Worktree** (name) in place of Repository, also with one repository; its menu lists the worktree first, then the repositories. Middle block (flex 1, centred, gap 2): tools [`git-tool` 50 x 46] built from *Pressable*: min-width 50, padding 6 9, radius 6, icon 17 over label 12 (gap 3), `textMuted`; hover `hover` + `text`; hot: label `text`, icon `okText`; disabled opacity .38 with the reason as tooltip. Separators 1 x 20 `line`, margin 0 6. Right block 364 empty.

| Tool (icon) | Hot | Does | Disabled reason (tooltip) |
|---|---|---|---|
| Undo (`undo`) | - | 6.7 | "Nothing to undo"; "This commit is already pushed. Revert it instead."; "Finish the {merge} first"; "Files changed since" |
| Redo (`redo`) | - | 6.7 | "Nothing to redo" |
| Fetch (`fetch`) | - | all remotes | - |
| Pull (`pull`) | behind and not rewritten | upstream into the branch, by the Pull setting | "Not on a branch"; "No upstream"; "Finish the {merge} first" |
| Push (`push`) | ahead, rewritten, or a branch without an upstream (`gitr`) | branch to its push target; without an upstream it is created on the remote and followed (several remotes: choose); a rewritten branch asks (2.9 Force push) | "Not on a branch"; "Nothing to push"; "No commits yet" |
| Publish (`push`) | - | only without any remote: 2.9 Publish | "No commits yet" |
| Branch (`branch`) | - | New branch popover | "No commits yet" |
| Stash (`stash`) | - | all changes, "WIP on {branch}" | "Nothing to stash"; "Finish the {merge} first" |
| Pop (`pop`) | - | newest stash | "No stash"; "Finish the {merge} first" |

Order: Undo Redo | Fetch Pull Push | Branch Stash Pop. Without any remote (`gitl`): Undo Redo | Publish | Branch Stash Pop. Running: a 14 px spinner replaces the icon, click = cancel (tooltip "Cancel"). Tooltips name what will happen, with the key: "Undo commit “Add a resize test” (Ctrl+Z)", "Pull origin/main, rebase", "2 commits to push to origin/main", "Create origin/fix/rounding" (numbers only in tooltips). "Rewritten" = the upstream's tip is in this branch's own reflog (an amended or rebased pushed commit): then Pull is not hot and Push asks to replace.

**Refs column** [`git-refs` 228 x 800]: border-right `line`, padding 10, scrolls. *SearchField* 30 high (radius 8, border `lineStrong`, `card`, padding 0 11, gap 9, `search` 14, placeholder "Filter"). Then per group: label row padding 12 4 6, gap 8, icon 14, 13/600; card radius 8 (DS C6), padding 4, gap 1; rows [`git-ref` 197 x 28] min-height 28, padding 0 8 0 10, radius 6, 13 px `textNav`, one line; current branch `selected` + `text`.

| Group (icon) | Rows | Right side | Order |
|---|---|---|---|
| Local (`branch`) | branch names | `↑` (ahead, or the current branch without an upstream) `↓`; "gone" 12.5 `textFaint` (upstream deleted); `folder` 13 `textFaint` (checked out in another worktree) | current, default branch, then natural order |
| Remote (`cloud`) | `origin/main` | - | each remote's default branch, then natural order. No remote: the row "Add a remote" (`plus` 13) |
| Pull requests (`pr`) ("Merge requests" on GitLab) | "#57 Git hunks" (GitLab "!57 …") | state word 12.5 (2.9) | newest update first |
| Worktrees (`folder`) | branch's last part, or folder name | `lock` 13 when locked; "missing" `textFaint` | main checkout first when a worktree is shown (the shown one is left out), then by name |
| Stashes (`stash`) | "WIP on main", or the message | - | newest first |
| Tags (`tag`) | tag names | - | newest first, 60 |

Empty groups are left out (Local and Remote always show). More than 60 rows: 60 and a row "Show all". The filter matches case-insensitively in every group, hides empty groups, "Nothing matches" `textFaint` when nothing is left; Esc clears it, then leaves the field.

A single click selects: the row is `selected` (the current branch keeps its ground too), the graph scrolls to the commit and selects it; a stash shows its details in the commit column; a pull request opens its page at once (there is nothing else to show). Double click or Enter: local = check out; remote = check out (tracking branch, or the local one of that name); worktree = show that checkout in this tab; stash = its details; tag = select its commit. Context menus: 2.11.

**Graph column** [`git-graph`]: head [`git-graph-head` 576 x 32] padding 0 14 0 6, gap 10, 12.5 `textFaint`, border-bottom `line`: "Branch or tag" (126, right), "Graph" (84), "Message" (flex), "By" (20), "When" (52). Rows [`git-row` 576 x 30]: same paddings and gaps, 13 px; hover `hover`, selected `selected`. Cells: at most one ref pill (right-aligned), the lanes, the message (one line), ring 20, age `textFaint` tabular.

- Several refs on one commit: the first of HEAD branch, local, remote, tag; the tooltip lists them, one a line (the first 12, then "and {count} more"); a click on the pill selects the ref in the column (reveals it).
- Lanes: node x = 14 + 17 x lane inside a 94 px box that starts at x 132 of the column; radius 5.5, lane colour, 1.5 px `ground` outline; lines 2 px. A line leaves a merge horizontally and turns down with an 8 px radius; a branch line comes down its lane and turns into its parent with an 8 px radius (5.4 has the paths). The line takes the colour of the outer lane.
- First row: "Uncommitted changes" (600) with "now", or "No changes" (`gite0`); node radius 5, `ground` fill, 2 px dashed `3 2` lane-0 outline; its connector down to HEAD is dashed `3 3` (through the rows between when HEAD is not first). It is selected when the tab opens and after every commit made here.
- Lane 0 is always HEAD's line. A freed lane is used again by the next line. More than 5 lanes: the Graph column (head and rows) grows by 17 per lane up to 220; then the pitch shrinks to 9; from 24 lanes on they are clipped.
- 20 000 commits load at once; scrolling within 400 rows of the end loads 20 000 more. Rows are windowed (at most 60 in the DOM). New commits keep the view: the first visible commit stays where it is, unless the view was at the top.
- **Ctrl+F** turns the head row into a find field ("Find a commit": subject, author, hash prefix; Enter and Shift+Enter move between hits, hits are tinted `hover`, Esc closes). When nothing loaded matches, Enter asks git (`git_find`), and the hit's page loads. No box is shown before Ctrl+F. (**Extension**: the old filter box goes, the function stays.)
- First load: head row and one line "Loading…" (*LoadingState row*); later loads keep the rows and show a 12 px spinner in the head's "Graph" cell. Load error: *ErrorState row* with the reason and Try again under the first row.

**Commit column** [`git-commits` 364 x 800]: border-left `line`. The uncommitted row shows the pane of 2.1 without the top row; a commit shows 2.6; a stash shows 2.9b.

### 2.6 `gitc`: a commit

Pane: title 17/600 line-height 1.3 (the subject, selectable), body `textMuted`, `pre-wrap`, links through the link dialog, 12 lines then "Show more". Card "Commit" (*KeyValueRow*): rows 36 high, padding 0 13, gap 12, 13 px, label `textMuted`, value right: Author (ring 20 + name), When ("12 min ago"), Hash (7 characters mono; click copies, a `check` for 1.2 s), Parent (mono; click selects; a merge has one row per parent; root: "none"). The Author's tooltip holds the e-mail and, when somebody else committed it, the committer. Card "Files": file rows without a button, counts with padding-right 10; a click opens the diff in the centre (`gitd` without the strip); 3 000 files at most, then the row "More files are not listed". Buttons, row gap 8: **Branch here** (*quiet sm*), **Revert**, **Cherry-pick** (*ghost sm*).

- Branch here: the New branch popover (2.9) anchored to the button, start = the commit.
- Revert: disabled with `why` "Not in {branch}" when HEAD does not contain it. A merge commit asks which parent to keep (2.9).
- Cherry-pick: a commit HEAD does not contain goes onto the current branch. A commit HEAD already contains opens the branch menu titled "Cherry-pick onto": the pick is checked out and the commit applied there.
- Loading: the subject from the graph row at once, *Skeleton* of three rows for the rest after 150 ms; failed: reason and Try again; a commit that is gone ("This commit is no longer here").

### 2.7 `gitd`: a diff in the Git tab

Takes the place of the graph column; the toolbar and the other columns do not move. Header *Bar* 46 high, padding 0 18, gap 10, border-bottom: icon button `x` 16 ("Back to the graph", Esc), name 600, folder `textMuted` ellipsis, spacer, *Chips* Unified | Split (12 px, padding 2 9, radius 20, gap 6; on: `selected` + inset `lineStrong`; remembered), **Blame**, **History** (*ghost sm*; pressed = *quiet*). Line strip [`git-linebar` 39 high] below for work-tree and staged diffs: padding 6 14, `card`, border-bottom, right-aligned small buttons: work tree **Discard** (*ghost*), **Stage these lines** (*quiet*); staged **Unstage these lines**. Commit and stash diffs have no strip.

- `DiffView` with `tools: 'strip'`, unified or split. "These lines": the selected lines, else the current block (a run of changed lines). The current block and selected lines carry a 3 px `text` bar at the left edge; the first block is current at the start. Alt+Down / Alt+Up (or J / K, F7 / Shift+F7) move between blocks and scroll; a click on a changed row makes its block current; clicks on numbers select lines (2.4). After staging, the next block is current; after the last one the view says "No changes".
- Discard of lines asks nothing (Undo brings them back). Whole files: 2.9 dialog.
- Split: two halves with one number cell each, a removed run beside the added run, blanks tinted `hover`; both halves scroll together.
- **Blame** (`BlameView`, the same body as the file tab's): the saved file's text in the same layout with a 104 px cell before the numbers, 12.5 `textFaint`: "Sam 3 d" (the author's first word and the age) on the first line of a run, blank for uncommitted lines. Hover (300 ms) or focus: card 320 with subject 600, ring and name, date, hash mono, **Open commit**. States: spinner "Reading the history"; `notTracked` "This file is not committed yet."; over 200 000 lines "This file is too long for Blame."; failed with Try again. `blame.ignoreRevsFile` is honoured as git does; a missing list is ignored. **History** (`FileHistory`): list rows 38 (subject, ring 20, age) newest first, renames followed, 200 and "Show more"; a click shows that commit's diff of the file; History again returns to the list.
- For a commit's file Blame and History start at that commit.
- Images: old and new side by side (checkerboard, fit, sizes 12.5 `textMuted`), at most 16 MiB each. Binary: "This file is not text."

### 2.8 `gitst`, `gite0`, `gitm`, `gitl`, `gitr`, `git0`, `gite`, `gitw`

- `gitst` (everything staged): only the Staged group. `gite0`: "No changes" `textMuted` at 14/14, Commit disabled, Push not hot, first graph row "No changes".
- `gitr`: Repository and Branch selectors shrink with ellipsis; groups without rows are absent; the profile button shows that repository's profile.
- `gitm`: GP 2.3 (`IdentityPicker`): popover 322, right edge on the card's right edge, its foot 14 above the row; "Commit and push as", rings 28, `check` 16, "Add a Git profile". This area mounts it in `CommitBlock` and passes the repository.
- `gitl` (no remote): Publish in place of Fetch, Pull and Push; Remote group holds "Add a remote"; no Pull requests group.
- `git0`: empty page "No repository in this folder", **Create repository** (*primary*), **Clone into this folder…** (*quiet*; dialog 2.9). No toolbar.
- `gite`: empty page "Git cannot read this folder", "{path} belongs to another Windows user, so Git refuses to work in it.", **Trust this folder** (*primary*), **Try again** (*quiet*). Every state of 2.3 is such a page. With several repositories the toolbar shows with its selectors and no tools, so another one can be picked.
- `gitw`: spinner 22 and "Looking for a repository in {path}". The tab opens at once, whatever is known; the cached list of the project's repositories is shown instead when there is one, and the scan goes on behind it.
- Unborn branch: toolbar works; graph shows only the first row without a connector, under it "No commits yet" `textFaint`; Undo, Pull, Push, Branch, Stash disabled.
- A repository that disappears while shown: the state page of its reason; its tab does not close.

### 2.9 Popovers, dialogs and strips that are not drawn (Extension)

| What | Content |
|---|---|
| **Branch menu** (Branch selector, panel branch button) | *Popover* 340 with *PickList*: field 34 ("Find or create a branch", focused); list max 320 high with labels "Local", "Remote" (12.5 `textFaint`); rows 36: `branch` 16, name, `↑` `↓`, `folder` 13 when in a worktree, `check` 15. Typing a valid new name adds the last row "Create “{name}”" (`plus`); spaces become `-` while typing. Up/Down, Enter, Esc. A branch open in another worktree shows that worktree in the tab instead of switching. Mode "pick" (Cherry-pick onto): the same list without Create |
| **New branch** (tool Branch, Branch here, refs) | *Popover* 300: field "Branch name", *Button primary sm* **Create**; below 12.5 `textFaint` "From {branch or hash}". Name errors inline in `errorText` ("Not a valid name", "There is already a branch with this name"). Creates and switches; uncommitted changes come along |
| **Add a remote** | dialog 440: rows Name ("origin"), Address; 12.5 `textFaint` line with the host's name once it is known. **Add** |
| **Publish** (no remote) | dialog 520 "Publish {repo}". Row "On": select of the profile's connected hosts whose sign-in may create repositories ("GitHub, sreed"), then "Another address". A host: rows Name (folder name), Owner (login, organizations or groups; only with a choice), Private (switch, on). "Another address": row Address. No connected host: only Address and a link "Connect a host" (GP 2.2). **Publish** creates the repository there (6.13), adds the remote `origin`, pushes with upstream. Inline errors: "There is already a repository with this name", "This sign-in cannot create repositories" |
| **Choose a remote** (first push with several) | *Menu pick* with the remotes, at the Push button |
| **Push to** (the upstream has another name) | dialog 440: two radio rows `origin/{branch}` (new) and `{upstream}`; **Push**. The answer is remembered per branch |
| **Push to another host** (GP `push_plan`: the push host differs from the fetch host, or a repository rule rewrote the address) | dialog 520 "Push to {host}?" with the effective address mono; **Push** (`settleMs` 700). Remembered per repository and host |
| **Force push** | dialog 520 "Replace {upstream}?" text "Your branch was rewritten. These commits on {upstream} will be replaced." list of their subjects (5, "and more"); **Replace** (*danger*, `settleMs` 700). For the remote's default branch the title is in `attentionText` |
| **Changes in the way** (switch, pull, merge, rebase, cherry-pick, revert) | dialog 520 "These files would be overwritten" with the list (8, "and more"); **Bring them along** (primary: stash, act, pop), **Stash them** (quiet), Cancel. Untracked files in the way: the same two |
| **Discard** | dialog 440 "Discard changes in {file}?" / "Discard changes in these files?" (list); untracked files add "New files go to the Recycle Bin."; **Discard** (*danger*) |
| **Delete branch** | dialog 440 "Delete {name}?"; unmerged: "These commits are only on this branch." with their subjects; **Delete** (*danger*). Remote: "Delete {name} from {remote}?" |
| **Rename branch**, **Rename remote**, **Rename stash**, **Edit address**, **Stash with a message** | dialog 440, one field |
| **Remove remote** | dialog 440 "Remove {remote}?" / "Its branches go from the list. Nothing is deleted there."; **Remove** |
| **Tag** | dialog 440: Name, Message (optional: annotated); **Create** |
| **Reset** ("Move {branch} here") | dialog 520 "Move {branch} to {hash}?" *Segmented* Keep staged, Keep changes, Discard changes; the last one lists the files and turns the button to *danger*; **Move** |
| **Revert or pick a merge** | dialog 440 "Which side stays?" radio rows with the parents' subjects; **Revert** / **Cherry-pick** |
| **Markers left** (Mark resolved, Continue) | dialog 440 "Conflict markers are left in {file}"; **Mark resolved** / Cancel |
| **Clone** | dialog 520 "Clone into this folder": Address; the folder it will use `textFaint` (the folder when empty, else a subfolder named after the repository); the profile button (`IdentityPicker`: the profile the core gives a clone of the address typed, git-profiles.md 6.6, until another is picked; the clone gets the one it shows; its "Add a Git profile" opens New profile over the dialog, and the new profile is the pick). While it runs: phase line and *ProgressBar full*, Cancel. **Clone** |
| **This repository runs programs** | dialog 520 "{repo} runs its own programs", *CardList* rows: name ("pre-commit", "filter.lfs.clean", "core.sshCommand", "push goes to …"), second line the path or value mono `textMuted`, "new" / "changed" 12.5 `attentionText`; Cancel, **Allow** (`settleMs` 700, remembered until one changes) |
| **Output** | dialog 640, body max 60 % of the window: mono 12.5 sanitised text; Copy, Close. For a failed hook also **Commit anyway** (*danger*, skips hooks for this one run) |
| **New worktree** (`NewWorktreeDialog`) | dialog 520: Branch (*Segmented* New, Existing; new: name prefilled `monolith/<three words>`, "From" select), folder `textFaint`, "Copies" (`.worktreeinclude` patterns) `textFaint`, "Runs" (the project's command) mono `textFaint`; **Create**. From the refs column the new worktree is then shown in the tab; from New chat `oncreated(worktree)` selects it there (chat 2.10). The command runs with the first chat (GP 6.16) |
| **Remove worktree** | today's removal checks (ADR 0010) as *CardList* rows with their state; **Remove**; with lost work the rows that lose it in `errorText` and *danger*. A worktree Monolith did not make: the same checks without chats |

**Strip** (tab) / **notice** (panel), one at a time, in this priority:

| Priority | When | Text | Buttons |
|---|---|---|---|
| 1 | the last operation failed | 2.12 (icon `ban` 17 `errorText`) | the code's action, Show output if any, `x` |
| 2 | an operation runs longer than 1 s | spinner, "Pulling origin/main" + phase `textMuted` ("Receiving objects, 45%", or the last line the hook printed) | Cancel |
| 3 | merge | "Merging {from} into {branch}" | Abort (Commit finishes it) |
| 3 | rebase | "Rebasing {branch} onto {onto}" + "stopped at “{subject}”" `textMuted` | Continue (*quiet*, `why` "Conflicts are left"), Skip, Abort |
| 3 | cherry-pick, revert | "Picking “{subject}”" / "Reverting “{subject}”" | Continue, Skip, Abort |
| 3 | am / bisect | "Applying patches" / "Bisecting" | Abort / Stop |
| 4 | autostash conflict after pull or rebase, or a carried change that did not come back | "Your changes conflict and wait in a stash" | Show stash, `x` |
| 5 | recorded submodule commits changed by the last operation (a rebase is one) | "Submodules are behind: {paths}" | Update, `x` |
| 6 | detached HEAD, nothing else | "Not on a branch ({label})" | Create branch |

Success says nothing: the arrow, the dot or the row changes. A strip of another checkout never shows here; it waits with its checkout (and its repository gets the dot).

**Pull request words**: "review" `attentionText` (open, no decision), "approved" `okText`, "changes" `errorText` (changes requested), "failed" `errorText` (checks failed), "draft" `textFaint`, "conflict" `errorText`. First load: one row with a spinner and "Loading…". Not signed in: one row "Sign in to GitHub" `errorText` (GP Connect dialog for the repository's profile and host); the sign-in has no API access: "Sign in to GitLab" with the tooltip "This sign-in cannot list merge requests". Load error: one row with the reason, tooltip the details, click = try again. None open, unknown host, no remote: no group.

**2.9b Stash details** (commit column): title 17/600 = its message, `textMuted` "On {branch}, 2 h ago"; card Files (click: diff in the centre); buttons **Pop** (*quiet sm*), **Apply**, **Drop** (*ghost sm*).

### 2.10 Conflicts (Extension)

- Group **Conflicts** above Changes: rows `!`, name, folder, tooltip ("both changed", "deleted by them", "added by both", …), right button `check` 15 "Mark resolved" (asks while markers remain).
- A click opens `ConflictView` in the centre (Git tab: in place of the graph; panel: the file tab in Diff mode, whose chip reads **Merge**). Header as 2.7 with name, folder, and instead of the chips: icon buttons `chev` turned up and down ("Previous conflict", "Next conflict"). Line strip: spacer, **Take all current**, **Take all incoming** (*ghost sm*), **Mark resolved** (*quiet sm*; `why` "Conflicts are left" while a block is left).
- Body: CodeMirror over the file's text with each marker block replaced by a card (border `line`, radius 8, margin 6 18): a 30 px row "Current, {name}" + **Take**, its lines on lane 0 at 12 %, a 30 px row "Incoming, {name}" + **Take**, its lines on lane 1 at 12 %, a 30 px foot **Take both**, **Edit** (shows the markers as text). A base part (`|||||||`) is a folded row "Base". Everything is undoable with Ctrl+Z in the editor. Names come from the backend: in a rebase "Current" is the branch rebased onto and "Incoming" the commit being applied.
- Mark resolved writes the text (version-checked through the workspace service) and stages it. Esc goes back without staging; unsaved work is kept as FE's draft.
- Files without markers: an empty page with one sentence ("{file} was deleted on one side", "Both sides added {file}", "{file} is not text") and **Keep**, **Delete** (or **Take current**, **Take incoming**).
- "Start over" (context menu) restores the markers (`checkout --merge`).
- The same view for a stash that popped with conflicts.

### 2.11 Context menus

| On | Items |
|---|---|
| Local branch | Check out; Pull (current) or Fast-forward; Push or Publish (current: the push operation sends HEAD's branch); – ; Merge into {current}; Rebase {current} onto this; – ; New branch here; New worktree; Rename; Copy name; – ; Delete |
| Remote branch | Check out; Merge into {current}; Rebase {current} onto this; New branch here; Copy name; – ; Delete from {remote} |
| Remote label | Fetch {remote}; Prune {remote}; Add a remote; per remote a submenu: Edit address, Rename, Remove |
| Pull request | Open; Check out; Open in system browser; Copy link |
| Worktree | Open; New chat here; Show in Explorer; Copy path; Lock or Unlock; – ; Remove (missing: Forget) |
| Stash | Pop; Apply; New branch from this; Rename; – ; Drop |
| Tag | Show commit; Check out; Push to {remote}; Copy name; – ; Delete; Delete from {remote} |
| Commit | Check out; New branch here; New worktree here; Tag here; – ; Cherry-pick; Revert; – ; Copy hash; Copy message; Open on {host}; – ; Move {branch} here |
| First row | Stage all; Unstage all; Stash with a message; – ; Discard all |
| Changes file | Open file; Open diff; Stage; Stash; – ; Ignore (submenu: this file, *.ext, this folder; untracked only); File history; – ; Copy path; Copy relative path; Show in Explorer; – ; Discard |
| Staged file | Open file; Open diff; Unstage; – ; File history; – ; Copy path; Copy relative path; Show in Explorer; – ; Discard |
| Conflict file | Open; Take current; Take incoming; Mark resolved; Start over |
| File of a commit or stash | Open file; Open diff; File history; Restore this version; – ; Copy path; Copy relative path |
| Changed lines | Stage these lines (Unstage these lines); Copy; – ; Discard |

Dangerous rows stand last in `errorText`.

### 2.12 Error words (one sentence, one action; **Show output** is added whenever there is output)

Codes shared with GP 6.8 and 6.19 keep GP's words.

| Code | Text | Action |
|---|---|---|
| `authNeeded` / `authDenied` | {profile} is not signed in to {host}. / {host} did not accept the sign-in of {profile}. | Sign in |
| `hostNotConnected` | {host} is not connected to {profile}. | Sign in |
| `sshDenied` / `hostKeyUnknown` / `hostKeyChanged` | {host} did not accept the key. / {host} is new to this computer. / The host key of {host} changed. | Sign in / Connect / Show output |
| `repoNotFound` | {remote} was not found, or {profile} may not see it. | Edit address |
| `hostUnreachable` | {host} could not be reached. | Try again |
| `tlsFailed` | The certificate of {host} is not trusted. | Try again |
| `behind` | {upstream} has commits you do not have. | Pull |
| `refusedByRemote` | {remote} refused the push: {reason}. | Show output |
| `staleLease` | {upstream} changed since the last fetch. | Fetch |
| `indexLocked` / `lockLeft` | Another Git command is running in {repo}. / A Git command left a lock in {repo}. | Try again / Remove the lock |
| `configLocked` | Another program is changing the repository's settings. | Try again |
| `noIdentity` | Choose a Git profile. | Choose (opens the picker) |
| `signFailed` | The commit could not be signed. | Show output |
| `hookFailed` | {hook} stopped it. | Show output |
| `checkedOutElsewhere` | {branch} is open in the worktree {name}. | Open it |
| `emptyPick` | The change is already in {branch}. | Skip |
| `unrelated` | {a} and {b} have no common history. | Show output |
| `conflictsLeft` | Conflicts are left. | Show them |
| `longPath` | A path is too long for Windows. | Allow long paths |
| `badPath` | {file} cannot exist on Windows. | Show output |
| `lfsMissing` | This repository needs Git LFS. | How to install |
| `notDownloaded` | This content is not downloaded. | Download |
| `diskFull` / `readOnly` | The disk is full. / {file} cannot be written. | Try again |
| `damaged` | The repository is damaged. | Show output |
| `notTrusted` | It belongs to another Windows user. | Trust this folder |
| `timeout` / `tooMuchOutput` | Git did not answer. / Git printed too much. | Try again |
| `gone` | This is no longer there. | Refresh |
| `protected` | {file} holds an AI sign-in and stays out. Of Pull and Rebase: {file} holds an AI sign-in and has changes that Git would put in a stash. | – |
| `failed` | the first meaningful line git printed | Show output |

After a sign-in started from a failure the strip's action becomes **Try again**; nothing runs by itself. "Sign in" never offers another account.

### 2.13 Keyboard

| Where | Keys |
|---|---|
| Everywhere | Ctrl+Shift+G (shell): open or activate the project's Git tab, again: back |
| Git tab, not in a field | Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y Undo / Redo; F5 refresh; Ctrl+F find a commit; Esc: diff to graph, then first row; F6 / Shift+F6 cycle refs, graph or diff, commit column |
| Toolbar | Left/Right between tools, Enter |
| Refs | Up/Down across groups, Enter primary action, typing goes to the filter, Delete deletes (asks), F2 renames a branch, Shift+F10 menu |
| Graph | Up/Down, PageUp/PageDown, Home/End, Enter focuses the commit column, Shift+F10 |
| File lists | Up/Down, Enter diff, Space stage/unstage, Delete discard (asks), Ctrl+A, Shift+arrows, Shift+F10 |
| Diff | Up/Down rows, Space selects a line, Shift+arrows extend, Ctrl+A all lines of the block; J/K, Alt+Down/Up, F7/Shift+F7 blocks; Enter = Stage (Unstage) these lines in the Git tab, Edit at the line in the file tab; Delete = Discard; Esc clears the selection, then back |
| Conflict view | F7/Shift+F7 conflicts; Alt+1 current, Alt+2 incoming, Alt+3 both; Esc back |
| Message | Ctrl+Enter commit; Esc leaves the field |
| Popovers, dialogs | arrows, Enter, Esc; focus returns to the opener |

Roles: refs and file lists `listbox` (files `aria-multiselectable`), graph `listbox` with `aria-activedescendant`, toolbar `toolbar` with roving focus, strips `status` (running) or `alert` (failed), menus and dialogs by DS. Every row has a full name for a screen reader ("session.rs, crates/runtime/src, modified, 42 added, 7 removed").

### 2.14 Narrow (container `content`)

Under 1 000: refs 200, commit column 320. Under 860: refs column hidden (the Branch menu stays), the toolbar's right block collapses and the tools align left after the selectors. Under 700: "By" and "When" hidden, the tools without labels (34 x 30), the commit column 300. Under 560: the commit column stands under the graph, 45 % of the height. The diff replaces the graph column only.

### 2.15 Corrections to the reference made here

1. Freed lanes are reused and a linear history stays in one lane (the mock assigns lanes by hand: `task/usage-ring` would sit in lane 1, not 3, and `main` in `gitr` in lane 0). 2. "Create repository" in the panel creates it (the mock only opens the Git tab). 3. The worktree chat (G9). 4. "Merge requests" and "!57" on GitLab. 5. Blame text once per run. 6. Find a commit behind Ctrl+F. 7. Cherry-pick of a commit that is already in the branch picks another branch instead of failing. 8. Strips for running, failed and half-done operations. 9. Lane colours in Fog (DS C4), radius 8 of the refs tiles (DS C6), `selected` on `side` in Fog (DS C1). 10. "Publish" can create the repository on a connected host. 11. The Branch tool is off while there is no commit. 12. The commit message keeps about 200 px at every width (at 1280 wide the numbers of 2.5 left it 75): the first step of 2.14 (refs 200, commit column 320) starts under 1 100 instead of 1 000; with the graph column under 560 the "Branch or tag" cell is 90 and "By" is hidden; under 480 the name stands after the lanes, before the message, and the cell goes. 13. The panel's repository menu opens 4 px under its button, as every DS menu does; `chr` draws it 37 px lower, under the group label, where it reads as the menu of something else.

### 2.16 Screen index

| Screen | State of the mock world (5.5) | Must show |
|---|---|---|
| `changes`, `ch1` | chat "Clamp terminal resize" open, panel Changes, one repository | `main` picker, Pull ghost, Push quiet; Changes: M session.rs crates/runtime/src +42 −7, A resize.rs crates/runtime/tests +31, M lib.rs crates/pty/src +10 −1; Staged: M README.md +2 −2; message "Update the README"; Pe Personal; Amend; Commit |
| `chd` | the file tab session.rs in Diff, panel Changes | FE header with Edit, Diff (on), Blame; 11 diff rows (old 88-94, new 88-96: 2 removed, 4 added); session.rs row selected |
| `chr` | six repositories, menu open | `atlas` and `main` pickers; rows atlas main (dot, check), web main (dot), billing-sdk fix/rounding (dot), docs-site main, proto v2.3.1, infra main with "Sign in to GitLab" |
| `ch0` | folder without a repository | "No repository in this folder", Create repository |
| `git`, `git1` | one repository | Branch main; Push hot; Local main ↑ (selected), task/git-hunks, task/portability, task/usage-ring; Remote origin/main, origin/task/usage-ring; Pull requests #57 Git hunks review, #55 Usage ring approved; Worktrees git-hunks, portability; Stashes WIP on main; Tags v0.4.0; 17 commits under "Uncommitted changes" |
| `gits` | six repositories, Repository menu open | two selectors; the menu of `chr` under Repository |
| `gitr` | billing-sdk picked | Repository billing-sdk, Branch fix/rounding; Local fix/rounding ↑, main; Remote origin/main; five commits; M round.ts src +9 −3; empty message, Commit disabled; Wo Work |
| `gitc` | first commit selected | title, body "Sizes go through one clamp, the last one is kept for a replay."; Author Pe Sam, When 12 min ago, Hash 9f31c0a, Parent 4be2d17; three files; Branch here, Revert, Cherry-pick |
| `gitd` | session.rs of Changes in the centre | Back, name, folder, Unified (on), Split, Blame, History; Discard, Stage these lines; the rows of `chd` |
| `gitst` | everything staged | Staged with four rows, "Unstage all", message "Clamp terminal resize" |
| `gite0` | docs-site, clean | Repository docs-site, Branch main, nothing hot; first row "No changes"; "No changes", Commit disabled |
| `gitm` | profile menu open | "Commit and push as"; Personal (check), Work, Open source, each with "name, e-mail" as second line (texts in `html/gitm.html`); Add a Git profile |
| `gitl` | no remote | Publish; Remote: Add a remote; no Pull requests; no remote pill |
| `git0` | no repository | the empty page with two buttons |
| `gite` | foreign owner | the page with Trust this folder, Try again |
| `gitw` | looking | spinner 22 and "Looking for a repository in C:\src\atlas" |

---

## 3. Remove

| What | Proof / condition |
|---|---|
| `components/git/*` (12 files), `git/{store.svelte,model,open,graph,diff}.ts` and their tests | importers outside the folders (grep of `$lib/git`, `components/git`): `components/AppShell.svelte:33` (HookDialog), `components/layout/project-views.ts:8,11`, `components/layout/tab-kinds.ts:11`, `components/layout/registries.test.ts`, `workspace/refused.test.ts`. They go with shell SH-2 and GT-2; `refused.test.ts` renders the new panel and tab states. `diff.ts` (patch parser) has no user left: diffs arrive structured |
| `components/chat/panel/ChangesTab.svelte`, `PANEL_TABS` entry `changes`, `panel.changes*`, `changes.files*` strings | importers: `chat/panel/tabs.ts`, `tabs.test.ts`. The first of FE-1 and GT-2 to land deletes it (until then shell's adapter shows `GitPanel` alone) |
| Review queue (frontend, Rust, strings, tests) | **FE 3.1**, package FE-1. Nothing of it is left to this area |
| IPC `git_status`, `git_log`, `git_commit_details`, `git_hooks`, `git_stage`, `git_unstage`, `git_commit`, `git_switch`, `git_branch_create` | replaced by 6.15; used only in `git/api.ts` and `src-tauri/git/tests.rs` |
| `HookConsent`, `WriteOp`, `hooks_for_add` as a per-write gate, `HookPlan`, `TrustScope` | replaced by 6.10; `worktree_plan` lists the hooks it found through `programs.rs` |
| Tab kind `gitRepo`, `layout.kind.gitRepo` | gone; a stored tab of that kind is dropped, nothing converts it (plan R20) |
| `PROJECT_VIEWS` `git`, `PROJECT_VIEW_SHOWN.git`, `PROJECT_VIEW_COUNTS`, `RECOUNT` of git | shell SH-2 (audit row 1 dies with them) |
| `live-git-*` scenarios, `data-git-*` hooks of the old view | replaced by `scripts/ui/git.mjs` |
| `components/worktrees/{WorktreeChip,WorktreeGlyph,BranchBadge,OpenFolderItem,RemoveWorktreeItem,CliWorktrees,CreateWorktreeDialog}.svelte`, the create half of `stores/worktrees.svelte.ts` | chat 3 and shell remove the slots; `NewWorktreeDialog` and `RemoveWorktreeDialog` (2.9) replace the dialogs |
| `nameHue`, `initials` in `git/model.ts:169-181` | GP 3 |
| i18n: the whole `git` area (139 keys) and `worktrees.*` except the removal checks | rewritten (5.6); `i18n/en/{git,worktrees}.ts` |
| Docs superseded: `ide-layout.md` §6, `ide-program.md` W4-04, W4-04b, W5-08, `worktrees.md` "Never fetch, commit, push" | edited by GT-1 with the new ADR |

No settings key of this area goes. Every removed command leaves `ipc.rs`, `ipc/acl_commands.rs`, `permissions/autogenerated/*.toml`, `gen/schemas/*` and `bindings.ts` in the same commit.

---

## 4. Keep and restyle

| What | Where |
|---|---|
| Repository ids for the run, guard check per call, credential and denied-place refusals, inner repositories hidden as untracked folders | `src-tauri/git/registry.rs`; the guard check stops spawning `rev-parse` per call (6.6) |
| Discovery walk and its limits (32 listed becomes 100), `.gitmodules`, worktree origins (Monolith, CLI, external) | `discover.rs` |
| Porcelain parsers, `plain_path`, `is_commit_id`, `valid_branch_name` | extended |
| Virtualised rows, pure linear lane layout, 10 000-commit test | `git/graph/layout.ts` |
| Worktree create, removal checks (BG-56), link removal, ports, `.worktreeinclude` | unchanged core (`worktrees.rs`, `location.rs`, `links.rs`, `includes.rs`); new dialog faces |
| `locate` (absolute PATH entries, install folders), default environment block, no shell, argv only | `run.rs`, `invocation.rs` (GP extends) |
| `VisibleText`, link dialog, trust review, `RefusedFolder`'s sentences | reused, reworded in 2.3 |

---

## 5. Build, frontend

### 5.1 Modules (`git/`)

| File | Exports |
|---|---|
| `api.ts` | `gitApi: GitApi` (swappable target: bindings, tests, dev mocks through `useGitApi`), type aliases of the bindings |
| `projects.svelte.ts` | `class GitProjects` and the singleton `git` (below) |
| `repo.svelte.ts` | `class RepoState` (one per checkout, kept while its project is open) |
| `ops.svelte.ts` | `class GitOps`: `run(repo, op): Promise<OpResult>`, `cancel(opId)`, the dialog queue `need: { repo, op, need, resolve }[]`, `answer(value)`, `dismiss()`, `output(opId)`; one dialog at a time, the rest wait; an answer re-sends the same op with `answer` |
| `graph/layout.ts` | `createLayout(): Layout`, `layout.push(commits: CommitLike[]): CellRow[]` (resumable), `CellRow { lane: number; pieces: Piece[] }`, `Piece = { kind: 'through' \| 'into' \| 'out'; from: number; to: number; dashed?: boolean }` |
| `graph/paths.ts` | `piecePath(p: Piece, pitch: number): string`, `nodeX(lane, pitch)`, `pitchFor(lanes)`, `columnWidth(lanes)` |
| `graph/store.svelte.ts` | `class GraphStore`: `rows`, `cells`, `state: 'empty' \| 'loading' \| 'ready' \| 'failed'`, `more()`, `reload(tips)`, `find(text)`, `indexOf(id)`, `ensure(id)`; aborts an older stream; anchors the scroll by commit id |
| `diff/rows.ts` | pure: `rowsOf(diff, { layout, open: ReadonlySet<number> }): DiffLine[]` (context, add, del, fold, note; split pairs), `foldRuns(diff, keep = 3)`, `widthOf(rows)` (scroll width, so tints span it) |
| `diff/selection.ts` | pure: `blocksOf(diff)`, `rangeOf(anchor, to)`, `picksOf(diff, rows): Picks`, `nextBlock`; `Picks { old: number[]; new: number[] }` |
| `marks.ts` | letters and folder marks of the tree: deepest repository first, ghosts of deleted files (FE 2.1) |
| `conflict/markers.ts` | `blocksIn(text): MarkerBlock[]` (merge, diff3, zdiff3), `take(text, block, 'current' \| 'incoming' \| 'both')` |
| `words.ts` | failure, need, strip and tooltip texts from codes (exhaustive over the generated unions, checked by `satisfies Record<...>`); `urls.ts` `webUrl(remote, 'commit' \| 'branch' \| 'file', …)` per host kind |
| `commands.ts` | entries for shell's `COMMANDS`: Git, Commit, Fetch, Pull, Push, Publish, Switch branch, New branch, Stash, Pop, Undo, Redo, Create repository, Clone, Add a remote, Add a Git profile (each `when` it applies to the project in view) |
| `open.ts` | `openDiff(repo, entry)`, `openConflict(repo, path)`, `openCommit(projectId, repoId, id)`, `openPr(repo, pr)`, `openWorktree(projectId, path)` |
| `storage.ts` | one key `monolith.git.v1` = `{ v: 1, picked: {projectId: key}, drafts: {key: text}, split: boolean }`, 500 entries each, least recent dropped, debounced 300 ms, `try/catch` |
| `index.ts` | `git`, `gitOps`, the functions of `open.ts`; nothing else is imported from outside the folder |

```ts
export class GitProjects {
  project(id: string): GitProject;                       // reactive; created on first use
  ensure(id: string): Promise<void>;                     // starts or restarts the list; after an error it tries again
  retry(id: string): Promise<void>; rescan(id: string): Promise<void>;
  pick(id: string, repoId: string): void;                // panel and tab
  showInTab(id: string, repoId: string): void;           // a worktree, tab only
  shown(id: string, where: 'tab' | 'panel', chat?: SessionListItem): RepoState | null;   // G9
  repo(repoId: string): RepoState | undefined;
  locate(target: TabTarget): Promise<{ repoId: string; path: string } | { state: FolderState }>;   // FE: Diff and Blame of any file
  marks(id: string): ReadonlyMap<string, Letter>;        // by absolute path key; loads the `files` level of every listed repository
  folderMark(path: string): 'changed' | 'added' | null; ghosts(folder: string): string[];
  diffSource(tabId: string): DiffSourceKind;             // 'head' | 'unstaged' | 'staged' | 'untracked' | 'conflict'
  setDiffSource(tabId: string, kind: DiffSourceKind): void;
  worktrees(id: string): WorktreeRef[];                  // chat's project menu
  attach(id: string, need: 'tab' | 'panel' | 'tree'): () => void;   // a visible view: watch and freshness
  createRepository(id: string): Promise<boolean>;
  newWorktree(o: { projectId: string; repoId?: string; start?: string; oncreated?: (w: WorktreeRef) => void }): void;
  removeWorktree(o: { repoId: string; path: string }): void;
}
export interface GitProject { folder: FolderState | null; repos: RepoView[]; scanning: boolean; error: CommandError | null; picked: string | null }

export class RepoState {
  view: RepoView; detail: RepoDetail | null; loading: boolean; error: CommandError | null;
  files: readonly ChangeEntry[];                         // detail.files with the optimistic moves applied
  refs: RefsView | null; graph: GraphStore; prs: PrList | null; prsLoading: boolean;
  selection: { kind: 'work' } | { kind: 'commit'; id: string } | { kind: 'stash'; oid: string };
  centre: { source: DiffSource; mode: 'diff' | 'blame' | 'history' } | null;
  running: RunningOp[]; failure: GitFailure | null; draft: string; amend: boolean;
  refresh(kinds?: ('detail' | 'refs' | 'graph' | 'prs')[]): Promise<void>;
  act(op: GitOp): Promise<OpResult>;                     // through GitOps
  stageLines(source: DiffSource, rev: string, picks: Picks): Promise<OpResult>; unstageLines(…): …; discardLines(…): …;
  stage(paths: string[]): void; unstage(paths: string[]): void; stageAll(): void; unstageAll(): void;
  commit(): void; pull(): void; push(): void; publish(): void; fetch(): void; undo(): void; redo(): void;
  branch(name: string, start?: string): void; switchTo(to: SwitchTarget): void; stash(message?: string, paths?: string[]): void; pop(): void;
  // derived: `todo` (dot), `canUndo`, `strip`, `stagedCount > 0`, `conflicts`
}
```

### 5.2 Components (`components/git/`), built from DS primitives

| Component | Props |
|---|---|
| `GitTab.svelte` | `TabViewProps`; states of 2.8; `data-git-tab` |
| `GitToolbar.svelte`, `ToolButton.svelte` (from *Pressable*) | `repo` / `icon, label, hot, why, busy, onclick` |
| `RepoMenu.svelte`, `BranchMenu.svelte`, `NewBranchPopover.svelte` | `projectId, where` / `repo, mode: 'switch' \| 'pick', title?, onpick` / `repo, start` |
| `OpStrip.svelte` | `repo, look: 'strip' \| 'notice'` |
| `RefsColumn.svelte`, `RefTile.svelte`, `RefRow.svelte`, `RefMenu.svelte` | `repo` / `group, rows` / `row` / `repo, row` |
| `GraphView.svelte`, `GraphRow.svelte`, `GraphCell.svelte` (SVG) | `repo` / `row, cells` / `pieces, lane, work` |
| `CommitColumn.svelte`, `CommitDetails.svelte`, `StashDetails.svelte` | `repo` |
| `WorkingPane.svelte` (shared by tab and panel), `FileGroup.svelte` (windowed above 200), `FileMenu.svelte` | `repo, where: 'panel' \| 'tab'` |
| `CommitBlock.svelte` | `repo` (mounts GP's `IdentityPicker`) |
| `CentreFile.svelte`, `LineStrip.svelte`, `FileHistory.svelte` | `repo, source, onclose`: header of 2.7 and one of the four views |
| `DiffView.svelte` | `repoId, source, layout: 'unified' \| 'split', tools: 'strip' \| 'bar' \| 'none', onopen?: (line) => void` (FE mounts it with `bar`); windowed, draws DS `DiffRow`s |
| `BlameView.svelte`, `BlameCard.svelte` | `repoId, path, rev?` |
| `ConflictView.svelte` (lazy chunk, CodeMirror) | `repoId, path, header: boolean` (the file tab brings its own header and passes FE's `FilesStore.docAt(target)`) |
| `ImageDiff.svelte`, `SubmoduleDiff.svelte` | `repoId, source` |
| `panel/ChangesPanel.svelte` | `PanelContext` (entry in `PANELS`; no header action, no mark) |
| `dialogs/*.svelte`, `dialogs/GitDialogs.svelte` | one per row of 2.9; `GitDialogs` is the one line in `APP_DIALOGS`, shows `gitOps.need` and the requested dialog |
| `worktrees/{NewWorktreeDialog,RemoveWorktreeDialog}.svelte` | `projectId, repoId?, start?, oncreated` / `repoId, path` |
| `AuthorRing.svelte` | `email, name, size`; a thin wrapper over GP's `AuthorMark` once GP-3 is there |

Wrappers over DS: file rows `FileRow`, diff rows `DiffRow`, pills `RefPill`, letters `StatusLetter`, groups `CardList`, details `KeyValueRow`, pages `EmptyState`, `ErrorState`, `LoadingState`. `GraphRow` and `RefRow` are `div role="option"`; every button is a DS one.

### 5.3 Freshness

`git.attach(project, need)` counts visible views; while any is attached one `git_watch(project)` runs. Events: `workTree`, `index` -> `git_repo` (level `full` for the shown checkout, `files` for the others while a tree is attached, else a dirty flag re-read when shown); `head`, `refs`, `stash`, `fetch` -> `git_refs`, then the graph only if the set of tips changed; `op` -> `git_repo`; `config` -> remotes, identity (GP), `git_refs`. One request of a kind per repository in flight, one queued. While Monolith's own operation runs, events of that checkout wait and the operation's own answer carries the fresh detail. Window focus: refresh the shown checkout when its state is older than 5 s. Hidden tabs and panels refresh when shown. A lost watch (`GitEvent::WatchLost`) is replaced by a status every 5 s while visible; without a repository it is the project's folder, whose list is then asked for again whenever it is shown.

Optimism: only stage and unstage. `files` = `detail.files` with the pending paths moved (stage: the unstaged entry leaves, a staged one appears or takes over its letter, untracked becomes A; unstage the other way; counts are added up); the operation's detail replaces it, a failure or a need drops the pending paths. Everything else waits for the answer (its control shows a spinner).

### 5.4 Graph geometry (per row, height 30, node at (14+17l, 15))

`through(l)`: `M{x} 0V30`. `into(from,to)`, from the row's top into the node: equal lanes `M{x} 0V15`; else with `d = sign(x1-x0)`: `M{x0} 0V7q0 8 {8d} 8H{x1}`. `out(from,to)`: equal `M{x} 15V30`; else `M{x0} 15H{x1-8d}q{8d} 0 {8d} 8V30`. Dashed `3 3` for the pieces of the first row's line. Colour: lane of the outer (higher) lane. Layout: lanes wait for a commit id; a commit takes the lowest lane waiting for it, the others end there (`into`); its first parent keeps the lane, further parents take an existing waiting lane or the first free one (`out`); lane 0 is reserved for the first row's line and HEAD. A parent that was already drawn (plain order, 6.5) ends the line. State survives between pages. Curves shrink to radius 5 when the pitch is 9.

Test data (`dev/mocks/git.ts` uses the same), rows 1-17 of `git`: id, parents, author, age, refs.

| # | Subject | Parents | By | When | Refs |
|---|---|---|---|---|---|
| 1 | Clamp terminal resize to the runtime limits | 2 | Pe | 12 min | main (head) |
| 2 | Add a resize test | 5 | Pe | 1 h | |
| 3 | Stage by hunk in the Git panel | 4 | Ki | 1 h | task/git-hunks |
| 4 | Commit box keeps the draft | 6 | Ki | 2 h | |
| 5 | Merge task/portability | 7, 8 | Pe | 2 h | origin/main |
| 6 | Discover repositories in subfolders | 9 | Ki | 3 h | |
| 7 | Renumber the viewer ADR | 9 | Pe | 3 h | |
| 8 | Portability audit and plan | 10 | Ki | 4 h | task/portability |
| 9 | Status after the merge | 10 | Pe | 5 h | |
| 10 | One hash function everywhere | 11 | Pe | 6 h | v0.4.0 (tag) |
| 11 | Sandbox the viewer frames | 12 | Pe | 8 h | |
| 12 | Merge task/usage-ring | 13, 14 | Pe | 9 h | |
| 13 | Read on the async pool | 15 | Pe | 10 h | |
| 14 | Usage ring popover | 15 | Ki | 11 h | task/usage-ring |
| 15 | Rename symbols through the language server | 16 | Pe | 1 d | |
| 16 | Skills in the slash menu | 17 | Pe | 1 d | |
| 17 | Accounts per chat | - | Pe | 1 d | |

Lanes of the picture: 3, 4, 6 in lane 1; 8 in lane 2; 14 in lane 3 (here lane 1, 2.15); the rest lane 0. Absolute paths of the picture for the test: first row `M14 15V45`; 5 to 8 `M14 165H40q8 0 8 8V255`; 6 into 9 `M31 195V277q0 8 -8 8H14`; 8 into 10 `M48 255V307q0 8 -8 8H14`. `gitr`: five commits in one line: Round half to even (Ki, 20 min, fix/rounding), Failing cases for rounding (Ki, 41 min), Release 1.8.0 (Pe, 2 d, main), Currency table (Pe, 3 d), Split invoice lines (Pe, 4 d).

### 5.5 Dev mocks and scenes

Area `dev/mocks/git.ts` (registered in `MOCK_AREAS`) adds to shell's `ref` world: repositories atlas, web, billing-sdk (in `libs/`), docs-site, proto (submodule, v2.3.1), infra (signed out of GitLab); billing-api, the root repository of the project of that name (branch `fix/rounding` ahead of `main`, `round.ts` changed, the Work profile; `tabs`); the commits of 5.4; the changes of 2.16; stash, tag, two worktrees, two pull requests, GP's three profiles. Flags: `git-repos`, `git-none`, `git-foreign`, `git-load`, `git-local`, `git-clean`, `git-staged`, `git-conflict`, `git-rebase`, `git-detached`, `git-unborn`, `git-error:<code>`, `git-need:<kind>`, `git-running`, `git-nogit`, `git-oldgit`, `git-big` (20 000 generated commits), `git-many` (3 000 changed files), `git-prs:<loading|signin|scope|error|none>`, `git-worktree` (G9). Operations in mocks change the mock world (stage, commit, branch, stash, undo), so every control works in pictures. `scripts/ui/git.mjs`: `ref:<id>` for the 18 screens in both themes with `sizes.mjs` boxes, `git-<state>` for every undrawn state and dialog, `git-perf`, and the live scenarios `live-git` (local repository), `live-git-remote` (a bare repository on disk as remote), `live-git-conflict`.

### 5.6 Strings

`i18n/en/git.ts` rewritten, prefix `git.` (`git.panel.`, `.tool.`, `.ref.`, `.graph.`, `.commit.`, `.file.`, `.diff.`, `.blame.`, `.history.`, `.conflict.`, `.strip.`, `.fail.`, `.need.`, `.menu.`, `.dialog.`, `.pr.`, `.state.`, `.worktree.`, `.age.`). Words exactly as in section 2. `file.*` belongs to FE, `gitProfiles.*` to GP. A test scans that no `git.` string names an AI vendor or account.

---

## 6. Build, backend

### 6.1 `crates/monolith-git`

| Module | Content |
|---|---|
| `launch.rs` | `trait Launcher: Send + Sync { fn spawn(&self, &ProcSpec) -> io::Result<Box<dyn Proc>> }`, `trait Proc { stdin, stdout, stderr; wait(timeout); kill(); finish() }`; `StdLauncher` (tests, other systems). The desktop passes `JobLauncher` over `monolith_pty::process::PipeChild` (kill-on-close job, handle allowlist, `spawn_lock`, no window) |
| `invocation.rs` | `Invocation { exe, args: Vec<OsString>, env, cwd }`; `Git::invocation(dir, args, kind, &ProcessIdentity)` = the only place that builds argv and environment (6.3). GT-1 lands it with `ProcessIdentity::none()`, GP-1 fills it |
| `run.rs` | `Git { exe, version, launcher }`, `RunSpec { invocation, kind: Read \| Write \| Net, stdin: Null \| Bytes, progress, cancel: CancelToken, limit }`, `RunOut`; locate and version gate (2.38) |
| `errors.rs` | `classify(op, &RunOut) -> GitFailure` (6.17) |
| `status.rs`, `graph.rs`, `refs.rs`, `diff.rs`, `blame.rs`, `conflicts.rs`, `submodule.rs`, `state.rs` (operation in progress) | reads (6.5) |
| `index.rs`, `commit.rs`, `branch.rs`, `tags.rs`, `remotes.rs`, `net.rs` (fetch, pull, push, clone), `sequence.rs` (merge, rebase, pick, revert, reset, continue), `stash.rs`, `worktree.rs` | writes (6.4) |
| `patch.rs` | line picks on raw bytes: `staged_patch`, `reverse_patch`, `revert_lines` (6.8) |
| `snapshot.rs`, `undo.rs` | 6.7 |
| `programs.rs` | 6.10 (hooks per operation; config programs through GP's `config::risky`) |
| `watch.rs` (feature `watch`, `notify`) | 6.6 |
| kept | `discover`, `includes`, `links`, `location`, `ports`, `porcelain` |
| GP's | `config.rs`, `identity.rs`, `credential.rs`, `ssh.rs`, `signing.rs`, `tools.rs` (remote addresses, `insteadOf`, redaction and host matching live there) |

Argument lists never go through a shell. Paths go through `--pathspec-from-file=- --pathspec-file-nul` with `--literal-pathspecs`; argv gets paths only for at most 300 of them and 24 KB (reads that take no file list).

### 6.2 Runner

- `Read`: stdin null or bytes, `GIT_OPTIONAL_LOCKS=0`, `GIT_NO_LAZY_FETCH=1`, 60 s limit (status, blame, history 120 s), killable when its view closes; three at once per folder, of which reads of a whole history (graph, find, blame, file history) take two. `Write`: no limit, cancellable after 1 s. `Net`: no limit, cancellable at once.
- Both pipes are drained by threads; over the cap (64 MiB stdout, 1 MiB stderr) the child is **killed** and the result is `tooMuchOutput` (today the reader stops and the child blocks, section 9 N2). Streams (graph, blame) parse while git prints. After the process ended the readers get 300 ms to reach the end of the pipes: a background child that inherited them must not hold the operation (today `run.rs:288` joins them without a limit, N20).
- The end of a normal run is `Proc::finish()`: the job's kill-on-close limit is lifted before its handle closes, so what a hook left running (a build daemon, a file watcher) lives on as after a terminal commit. Cancel and quitting end the whole job. Needs `PipeChild::finish(self)` in `monolith-pty/src/process.rs` (`SetInformationJobObject` with no limit flags, then close).
- Cancel = end the job, then remove the locks the killed command left: `index.lock`, `HEAD.lock`, `config.lock`, `packed-refs.lock`, `shallow.lock`, `refs/**.lock` of that checkout's and the common folder, only files written after the operation started, only after the job is empty. "Held open" proves nothing: git closes `index.lock` while the editor or the hooks of `git commit -a` run and still needs it. So only for an operation that holds its locks until it is done (not a commit of the index, fetch, push or a worktree), and only while no `git.exe` runs that Monolith did not start; what stays is "Remove the lock" (older than 60 s). Then the state is read again: what git left half-done (a rebase, a merge) shows as its strip.
- Progress: stderr split at CR and LF; `^(?:remote: )?([A-Z][A-Za-z ]+):\s+(\d+)%` and `Rebasing \((\d+)/(\d+)\)` become `{ phase, percent }`; any other line becomes `{ line }` (sanitised, 200 characters); at most 10 events a second.
- After an operation: `git maintenance run --auto --quiet` at below-normal priority, at most once per repository and hour, because every command carries `-c gc.auto=0 -c maintenance.auto=false` (on Windows git would gc in the foreground of a commit); skipped while a `pre-auto-gc` hook is not accepted or the repository's settings name a program for it (`gc.recentObjectsHook`). It reaches no remote, is in no job and is never stopped (a stopped one leaves `objects/maintenance.lock`, which turns git's housekeeping off for good).
- Busy classes per checkout: `index` (everything that writes index or work tree) and `net` (fetch, push, publish, prune, remote deletes); per common folder: `config` (GP) and `refs` (branch, tag, stash, remote edits). Pull, clone, submodule update take `index` and `net`. A second operation of a busy class is `gitBusy` (the tools are disabled while it runs, so this is a race only). `index.lock` met by any `index` operation is retried five times over 750 ms, then `indexLocked`.
- Logs: operation name, repository id, exit code, milliseconds. Never arguments, addresses or messages.

### 6.3 Environment and identity (interface to GP)

- Every process is `Git::invocation(dir, args, kind, &identity)` with `identity = GitIdentities::process(rt, entry, ProcessUse::{Write, Network})` for writes and network, `ProcessIdentity::none()` for reads. GP 6.7 lists what it removes and pins (`SCRUBBED_VARIABLES`, author and committer, namespace, gh and glab folders, the protected helper chain, SSH and GPG programs, `LC_ALL=C.UTF-8`, `LANGUAGE=en`, `GCM_INTERACTIVE=never` for network).
- Added here for every run: `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=:`, `GIT_SEQUENCE_EDITOR=:`, `GIT_PAGER=cat`, `GIT_MERGE_AUTOEDIT=no`, `GIT_ADVICE=0`, `GIT_PROGRESS_DELAY=0`, and `-c core.fsmonitor=false -c core.quotePath=false -c color.ui=false -c gc.auto=0 -c maintenance.auto=false -c protocol.ext.allow=never`, per checkout `-c safe.directory=<value>` (6.12) and `-c core.longpaths=true` when allowed. Reads always run with `core.longpaths=true` (a read makes no file), and a write that is not allowed long paths runs with `-c core.fscache=false`: Git for Windows' own settings turn that cache on, and without long paths it takes a tracked path over 260 characters for a deleted file (shown deleted, and `add -A` takes it out of the index). `add` only warns of such a path and ends with 0: when one of git's own lines (`<path>: Filename too long`, `warning: could not open directory '<folder>/': Filename too long`) names a path it was given, or what is in or around one, Stage is the failure `longPath`. What a run printed is never a failure otherwise: stderr holds what its hooks said too (a hook's own git prints these lines of every long path). `rm --cached` and `restore --staged` warn and do what was asked; `stash push` ends with 1 (Stash below).
- `matched` repositories in own mode are assigned before the first write (GP 0.2): `GitIdentities::process` does it, the operation goes on.
- After a network run: `note_failure(repo, code)` for `authNeeded`, `authDenied`, `sshDenied`, `note_success(repo)` else; `RepoView.identity.sign_in` then carries the red line of the repository menu.
- Push: `GitIdentities::push_plan(repo)` first (effective host, rewritten address, connected); `hostNotConnected` fails before git starts, `pushHostDiffers` and `remoteRewritten` are the need `pushHost`.
- Agents and terminals: GP 6.14 (`ToolEnv`: `GH_CONFIG_DIR`, `GLAB_CONFIG_DIR` only). Nothing from here goes into their environment; `shells/env.rs` and `env.rs` are not touched by this area.
- Types (`GitProfileId`, `GitProfile`, `GitHost`, `RepoIdentity`, `IdentityChoice`), settings pages, sign-in flows and their commands: GP 6.2, 6.9 to 6.17.

### 6.4 Operations

Flow of `git_op`: validate arguments (types, `plain_path`, ref names through `valid_branch_name`, oids through `is_commit_id`) -> open the repository (guard) -> take the busy class -> programs gate (6.10) -> identity -> facts for the journal -> run -> journal row -> fresh `RepoDetail` -> result. Every step that needs the user returns `need` and has changed nothing.

| Operation | Commands (after the common prefix; `<>` from checked values) | Notes |
|---|---|---|
| Stage | `add -A --pathspec-from-file=- --pathspec-file-nul` | protected names and denied places refused per path (`Below::touches_denied`, `registry.protected()`); Stage all takes the full status list (also past the UI's cut) without conflicts and protected paths, which the strip names (`protected`). With `core.ignorecase`, a name the index holds beside one that differs only in case (a repository made where case counts; the folder holds one file for both) is one `add` takes for the other and stages nothing: such a name takes `hash-object -w --stdin-paths` of the file through `update-index --index-info`, by its own name |
| Unstage | `restore --staged …`; unborn `rm --cached -r -q --ignore-unmatch …` | a rename sends both paths |
| Stage / unstage lines | `apply --cached --whitespace=nowarn -` / `… --cached --reverse …`; untracked: `add -N` first | 6.8 |
| Discard lines | bytes edited by Monolith, written version-checked through the workspace service | 6.8; snapshot first |
| Discard | snapshot (6.7), then tracked `restore --worktree`, from Staged `restore --source=HEAD --staged --worktree` (unborn: `rm --cached` + Recycle Bin), untracked to the Recycle Bin | never `clean`, never `checkout -f` |
| Commit, Amend | `commit --quiet --cleanup=whitespace -F - [--amend] [--no-verify]` | message over stdin; a merge in progress is concluded by it; protected staged files refuse it; `--no-verify` only from "Commit anyway" |
| Fetch | `fetch --all --progress` or `fetch --progress <remote>` | `fetch.prune` and submodule settings are the user's |
| Pull | `fetch --progress --no-recurse-submodules <remote>` (no file of the work tree changes while git reaches the remote), then `stash push --include-untracked -m "Before {upstream}" --pathspec-from-file=-` (the changed tracked files), then what git's own pull does after its fetch: `rebase --no-autostash [--rebase-merges] --fork-point <remote>/<branch>` (onto the fetched commit when the upstream has no remote branch here, as a pull request's head) or `merge --no-edit --no-autostash [--ff \| --ff-only \| --no-ff] FETCH_HEAD` (also into a branch without commits), then `stash pop --index` | setting `git.pull` (default `rebase`, merges kept; `merge` with `--ff`); when `branch.<n>.rebase` is set it is read as git reads it (`merges`; `true` or `interactive` a rebase; `false` a merge as `pull.ff` says; `pull.ff=only` wins over a rebase). The changes are put aside by Monolith, not by git's autostash, which brings them back unstaged; untracked files stay for git's "would be overwritten" (need `overwritten`). A changed tracked file that holds an AI sign-in (or lies where Monolith does not open) stays where it is in a merge and refuses a rebase before anything runs (`protected`): nothing copies it into a stash. A change that does not fit back stays in its stash (`carryConflict`). One that stops on conflicts gives its stash to git's own place for the end (`rebase-merge/autostash`, `MERGE_AUTOSTASH`) and off the stash list: Continue, Skip, Abort and the commit of the merge take it back and pop it with `--index` (`carryConflict` when it does not fit); ended anywhere else, git brings it back unstaged |
| Push | `push --progress --porcelain [--set-upstream] <remote> refs/heads/<b>:refs/heads/<rb>` | remote = `branch.<n>.pushRemote`, `remote.pushDefault`, `branch.<n>.remote`, the only remote, else need `chooseRemote`; without an upstream `--set-upstream` and `<rb>` = `<b>`; upstream with another name = need `pushTarget`; per-ref flags of `--porcelain` decide the failure |
| Publish | `remote add origin <address>`, then Push | only without a remote: need `publish` (a new repository on a connected host, 6.13, or an address) |
| Force push | `push … --force-with-lease=refs/heads/<rb>:<seen oid> --force-if-includes` | need `forcePush` first; offered only when the upstream's tip is in this branch's reflog; otherwise `behind` |
| Switch | `switch --no-guess --progress <b>`; remote `switch -c <b> --track <r>/<b>` (existing local: switch to it); commit and tag `switch --detach <oid>`; PR: same-repository branch as remote, else `fetch <remote> refs/pull/<n>/head:refs/heads/pr/<n>` (GitLab `refs/merge-requests/<n>/head`, Gitea as GitHub; Bitbucket and Azure: only requests of the same repository, else the item is left out) with `branch.<b>.merge` set to it | "would be overwritten" = need `overwritten` |
| Bring them along | `stash push --include-untracked -m "Before {op}"`, the operation, `stash pop --index` | a conflict on pop keeps the stash and reports `carryConflict` |
| Stash them | `stash push --include-untracked -m "Before {op}"`, the operation | |
| Branch | create `switch --no-track -c <n> <oid>`; rename `branch -m`; delete `branch -d`, after the dialog `-D`; fast-forward `fetch . refs/remotes/<u>:refs/heads/<b>`; remote delete `push --porcelain <remote> --delete refs/heads/<n>` | delete keeps `branch.<n>.*` and the oid in the journal |
| Merge, Rebase | `merge --no-edit --ff --no-autostash <ref>`; `rebase --no-autostash --rebase-merges <onto>` | stops on conflicts: state, not an error. A rebase puts the changed tracked files aside first and refuses a changed protected file, as Pull does; git's autostash takes nothing, whatever the settings say |
| Cherry-pick, Revert | `cherry-pick [-m n] <oid>` (onto another branch: switch first); `revert --no-edit [-m n] <oid>` | a merge commit without `n` = need `mergeParent` |
| Continue, Skip, Abort | by state: `rebase --continue\|--skip\|--abort`, `cherry-pick --…`, `revert --…`, `merge --continue\|--abort`, `am --…`, `bisect reset` | Continue with unmerged paths: `conflictsLeft`; with markers left in a staged file: need `markers` |
| Reset | `reset --soft\|--mixed -q\|--hard -q <oid>` | `--hard` only after its dialog and a snapshot (changed tracked files and untracked files the target holds) |
| Resolve | text: write (expected version) + `add`; `checkout --ours\|--theirs -- <p>` + `add`; delete `rm -q`; keep `add`; start over `checkout --merge -- <p>` | through the workspace service for text |
| Stash | push `stash push --include-untracked [-m <m>] [--staged] [--pathspec-from-file]`; `pop --index` (retry without `--index` when the index cannot be restored), `apply --index`, `drop`, `branch`; rename `stash store -m <m> <oid>` + drop | addressed by oid: `rev-parse stash@{n}` must equal it, else `gone`. The first click on Stash makes "WIP on {branch}". With protected files among the changes the paths are listed explicitly without them. A push does all or nothing: git stores the entry before it takes the changes out of the work tree, and stops at a file it cannot remove (another program holds it open, a path too long for Windows) or that `add` refuses, with the others gone. Then the index takes the entry's index back, tracked files of the paths asked for take the entry's version where they differ (not after `--staged`), untracked ones that are gone come back from it, the entry is dropped, and the failure is git's; if that fails too, the entry stays and the failure's first line names it |
| Tag | `tag <n> <oid>` or `tag -a -F - <n> <oid>`; `tag -d`; `push --porcelain <r> refs/tags/<n>`; `push <r> --delete refs/tags/<n>` | |
| Remote | `remote add\|rename\|remove\|set-url`, `remote prune` | address checked: https, http (amber note), ssh, scp form, file, local path; `ext::`, leading `-`, control characters, user with password refused |
| Ignore | one line appended to the top-level `.gitignore` (created when missing; final newline kept) | through the guard's write path; file: `/path`, folder: `/path/`, extension `*.ext`; special characters escaped |
| Restore version | `restore --source=<commit> --worktree -- <p>` after a snapshot | a path the commit does not hold: Recycle Bin |
| Worktree | `worktree add [-b <b>] <path> <oid>`, `lock`, `unlock`, `remove`, `prune` | `worktrees.rs` (plan, trust, copies, checks of ADR 0010) |
| Submodules | `submodule update --init --recursive --progress -- <paths>` | |
| Remove the lock | deletes `index.lock` older than 60 s that no process holds open | after the click on the strip |
| Allow long paths, Download | `git_folders.options.longPaths = true` (passed on the command line); the failed read again as `Net` | |
| Clone, Init, Trust | 6.12 | |
| Undo, Redo | 6.7 | |

### 6.5 Reads

| Read | Command | Result |
|---|---|---|
| Status | `status --porcelain=v2 -z --branch --show-stash --untracked-files=all --ignore-submodules=none` (over 5 s or 8 MiB: again with `normal`) | entries, branch, ahead/behind, stash count; 5 000 entries to the UI |
| Line counts | `diff --numstat -z -M [-- paths]` and `diff --cached --numstat -z -M` (only sides that have tracked changes; with at most 300 changed paths they are named, so git does not stat the whole tree again); untracked: newline count up to 1 MiB, binary by NUL | `added`, `removed` per entry; null = binary or over the cap |
| HEAD label | detached: `describe --tags --exact-match HEAD`, else 7 digits | |
| In progress | files in the git folder: `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `sequencer/todo`, `rebase-merge/{head-name,onto,msgnum,end,message}`, `rebase-apply/*` (`applying` = am), `BISECT_LOG` | |
| Rewritten | only when ahead and behind are both above 0: `reflog show --format=%H -n 200 refs/heads/<b>` holds the upstream's tip | |
| Pushed HEAD | upstream and ahead 0; without an upstream `for-each-ref --contains HEAD --count=1 refs/remotes` (2 s, unknown counts as pushed) | |
| Last reflog line | tail of `<git dir>/logs/HEAD` (reftable: `reflog -n 1`) | 6.7 |
| Refs | `for-each-ref` over heads, remotes, tags with `%(worktreepath)`, `%(upstream:short)`, `%(upstream:track,nobracket)` (only up to 200 branches), `%(*objectname)`; tags by `-creatordate`, 2 000 | |
| Worktrees, stashes | `worktree list --porcelain -z`; `stash list -z --format=%gd%x00%H%x00%ct%x00%gs` (only when the count is above 0) | |
| Graph | `log -z --date-order --stdin --max-count --skip --format=%H%x00%P%x00%an%x00%ae%x00%at%x00%s`, tips on stdin (branches, remotes, tags, HEAD when born), streamed while git prints | first chunk 300 rows, then 2 000 each. When the first chunk is later than 1 s (huge history without a commit-graph file): restarted without `--date-order`, remembered in `options.order` |
| Find | `log -z --stdin -i --fixed-strings --grep=<t> --max-count=200 --format=%H` and the same with `--author` | ids |
| Commit | `show -s` + `diff-tree -r -z -M --raw --numstat` (first parent, `--root`); `merge-base --is-ancestor <id> HEAD` | |
| Diff | `diff [--cached]` / `diff HEAD` / `diff-tree -p` / `stash show -p --include-untracked`, with `--no-color --no-ext-diff --no-textconv -M -U<n>`, raw bytes kept; structured hunks and `rev` to the UI. `rev` = SHA-256 over the changed lines with their sides and numbers (independent of the context size) | untracked, and work source before the first commit: synthesised additions |
| Blame | `blame --porcelain --no-textconv [<rev>] -- <p>` of the saved file | caps 200 000 lines, 64 MiB, 120 s; with a missing ignore list again with `-c blame.ignoreRevsFile=`; untracked = `notTracked` |
| File history | `log --follow -z -M --name-status --format=… --max-count=200 --skip -- <p>` | rows with the path at that commit |
| Push preview | `log --format=%s -n 6 <mine>..<theirs>` | force-push dialog |
| Conflict | `ls-files -u -z`, the stages' sizes and binary flag, the work file's text, encoding and version | |
| Images | `cat-file blob` (with `--filters` for the work side's eol), 16 MiB | |

Git LFS runs for no read (it takes programs and folders from the repository's settings): what it keeps is compared, diffed and shown without it. A repository whose links or settings lead to another computer is not read ([ADR 0028](../../adr/0028-git-operations-network-and-programs.md)).

Reads of a repository whose programs are not accepted (6.10) blank its **local** filter drivers (`-c filter.<n>.clean= -c filter.<n>.smudge= -c filter.<n>.process= -c filter.<n>.required=false`), because `status` and `diff` run clean filters. (Today's claim that reads run no configured program is wrong for filters.)

### 6.6 Watching and the guard

- `RepoWatch { top, git_dir, common_dir }`, one per listed checkout (notify, own threads), alive while a view is attached (5.3): work tree recursive (drops any path with a `.git` component, `NOISE_*` folders, save temps, 8.3 names, and directories ignored by the top-level `.gitignore` and `info/exclude`); git folder recursive without `objects`, `lfs`, `modules`, `*.lock`, and `worktrees` of the main one; a linked worktree watches its own git folder and the common folder's `refs`, `packed-refs`, `logs/refs/stash`, `config`. Classification: `index` -> index; `HEAD`, `ORIG_HEAD` -> head; `refs/**`, `packed-refs` -> refs; `FETCH_HEAD` -> fetch; `logs/refs/stash`, `refs/stash` -> stash; `MERGE_*`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `sequencer`, `rebase-*`, `BISECT_*` -> op; `config*` -> config. Trailing 120 ms (max 1 s) for git folders, 300 ms (max 2 s) for the work tree. A watch that cannot start (network drive): `WatchLost`.
- A new `.git` under the project (an agent ran `git init` or cloned) or a deleted one rescans the list.
- Guard: `access()` results are cached per id with the identity of the `.git` entry (file id and change time; for a `.git` file its content) and the config's change time; a change re-runs `rev-parse` and the guard. Every command still refuses a checkout the guard would refuse. `git_locate` registers the repository of a file in any root (also `--add-dir` folders) the same way.
- `repo_roots` distinguishes: not a repository, bare, **notTrusted** ("detected dubious ownership in repository at '<p>'": the value of the printed `safe.directory` suggestion is kept), damaged, other.

### 6.7 Undo and Redo

Journal entry, written after a successful operation (table `git_journal`, 50 per checkout; 30 days, with file snapshots 10 days, because git prunes loose objects after two weeks; an entry whose objects are gone is dropped): `{ kind, label, before, after, data, state: done|undone }` where `before`/`after` = HEAD (branch, oid), the refs the operation moved (name, oid), the index tree (`write-tree`, null with conflicts), the index entries of the touched paths (`ls-files -s -z`), and, where files were touched, a snapshot of exactly those paths.

**Snapshot** = `[{ path, oid | missing, size }]`: `hash-object -w --no-filters --stdin-paths` (byte-exact: with `core.autocrlf` a filtered round trip would change line ends); dangling blobs, no ref, no change to the repository's state. Files over 100 MiB, links and protected names are left out (the dialog then says "cannot be undone" for them). Restore of a path: the blob's bytes through the workspace service's write (the checkout as a transient, guard-checked root; version-checked, the open editor follows); a path that was missing goes to the Recycle Bin. "As the operation left them" = every recorded path has the `after` size and hash.

| Kind | Undo | Redo | Allowed while |
|---|---|---|---|
| commit | `reset --soft <before>` (first commit: `update-ref -d HEAD <oid>`); the message goes back into an empty draft | `reset --soft <after>` when the index tree equals `<after>`'s tree | HEAD = after, not pushed |
| amend | `reset --soft <before>` | `reset --soft <after>` | HEAD = after, not pushed |
| switch | `switch <before branch>` or `--detach` | `switch` back | HEAD = after |
| branch create | switch back, `branch -D` | `switch -c` again | the branch is still at its start |
| branch delete | `update-ref refs/heads/<n> <oid> 0…0`, its `branch.<n>.*` entries back | `branch -D` | the name is free / still at the oid |
| branch rename; tag create; tag delete | rename back; `tag -d`; `update-ref refs/tags/<n> <oid> 0…0` (an annotated tag's object is still there) | again | the names are as left |
| merge, pull, rebase, cherry-pick, revert, fast-forward, hard reset | `reset --keep <before>`; then the staged entries of other paths (listed before with `diff-index --cached --raw -z HEAD`) go back with `update-index -z --index-info`, because `--keep` unstages them; hard reset: also the snapshot and `read-tree <before index>` | `reset --keep <after>` with the same care | HEAD = after, not pushed, nothing unfinished |
| soft, mixed reset | `reset --soft <before>` + `read-tree <before index>` + `update-index -q --refresh` | again | HEAD = after |
| stash push | `stash pop --index` of that oid | push the same paths again | that stash is on top and those paths are clean |
| stash pop, apply | the touched paths back (snapshot and index entries), `stash store -m <m> <oid>` for pop | pop or apply again | the paths are as the operation left them |
| stash drop, rename | `stash store -m <m> <oid>` (it returns on top); rename back | drop; rename | the oid exists |
| discard, discard lines, restore version, ignore | the paths from the snapshot and index entries | the "after" snapshot | the paths are as the operation left them |

Not undoable: fetch, push, publish, remote edits, clone, init, worktrees, submodules, stage and unstage (their button is their undo).

- **Outside operations.** When HEAD is not the newest entry's `after`, the newest HEAD reflog line decides (its message): `commit`, `commit (initial)`, `commit (amend)` as above; `commit (merge)`, `merge …`, `pull…`, `revert`, `cherry-pick`, `rebase (finish)` (the branch's own reflog `@{1}`), `reset: moving to …` -> `reset --keep`; `checkout: moving from A to B` -> switch back. Anything else: nothing to undo. Their redo is kept like any other.
- **Pushed** = the commit to undo is an ancestor of the upstream, or (no upstream) of any remote branch. Switch, branch, tag, stash and discard entries do not depend on it.
- **Safety.** Never `--hard`, never `clean`; HEAD and the recorded values are compared again right before the command; ref updates use old values; git's own refusal ("would be overwritten", "not uptodate") is the need `overwritten`. A new operation, or HEAD moving outside, clears the redo entries. Both buttons are off while an operation runs or is unfinished. Undo and Redo go through the programs gate like the commands they run (post-checkout, reference-transaction).

### 6.8 Line staging

The UI sends `{ source, rev, picks: { old: [line], new: [line] } }` (line numbers of removed and added lines). The core re-runs the diff with `-U3`, compares `rev` (else `stale`: the UI re-reads), and builds a patch from the raw bytes: staging keeps picked `-` and `+`, turns unpicked `-` into context, drops unpicked `+`; reverse (unstage) turns unpicked `+` into context and drops unpicked `-`. `\ No newline at end of file` stays with its line; hunk starts and counts are recomputed; file headers are git's own. A hunk without picked changes is dropped. Untracked file: `add -N` first (rolled back with `reset -q -- p` if apply fails), then its real diff. Deleted files, renames: whole blocks only. Binary and combined diffs refuse. CRLF in the repository and other encodings pass because bytes are never decoded.

**Discard lines** does not use `git apply`: with `core.autocrlf` it would rewrite the line ends of the whole file. `revert_lines(bytes, hunks, picks)` removes picked added lines from the work file's bytes and puts picked removed lines back with the line end of their neighbour; the file is read before and after the diff and must not have changed; files with a `working-tree-encoding` or a content filter refuse (`filtered`: "Discard the whole file instead").

### 6.9 Conflicts

`git_conflict` gives `ConflictView` (6.15). Labels by state: merge = HEAD branch and `MERGE_HEAD`'s name; rebase = `onto` name and "{subject}"; pick and revert = HEAD branch and "{subject}"; stash pop = "Your branch" and the stash. `resolve { path, how: text { text, version } }` writes with the version check of the workspace service (the checkout's folder as a transient root) and stages.

### 6.10 Programs of a repository

`programs.rs::plan(op, entries) -> Vec<RepoProgram { kind: hook | config, name, detail, sha, changed }>`:

- Hooks: for every operation the names git may run (today's `WriteOp::hooks` table extended: stage, unstage, discard, stash, reset `post-index-change`; commit and amend `pre-commit`, `prepare-commit-msg`, `commit-msg`, `post-commit`, `post-rewrite`, `reference-transaction`, `pre-auto-gc`; merge and pull additionally `pre-merge-commit`, `post-merge`; rebase `pre-rebase`, `post-rewrite`, `post-checkout`; switch, worktree add, clone `post-checkout`; push and publish `pre-push`; fetch and branch, tag, stash edits `reference-transaction`), with or without `.exe`, in the effective hooks folder when it lies in the checkout or git folder or is named by local or worktree config.
- Config: GP 6.8 `config::risky(entries, use)` for network, commit, and stage/switch/merge uses (programs, filters, helper, SSH, proxy, TLS and address rewriting keys of the local and worktree scopes that are not GP's own applied keys).
- Accepted = the item's SHA-256 is in `git_folders.programs`, or it is a hook, the project (for a Monolith worktree: the worktree) has Monolith trust, and `programs` is still empty (then the present hooks are recorded without a question). Anything else is the need `programs { items }`; **Allow** sends the same operation with `answer: { programs: [sha] }`, which is recorded.
- Until accepted: reads blank local filters (6.5), network runs keep GP's pins; no operation that would run an unaccepted item starts. Global and system hooks and programs are the user's own and never asked about. Hooks are never skipped except by "Commit anyway".

### 6.11 Prompts

None of our own. `GIT_TERMINAL_PROMPT=0`, no console, stdin null or bytes. Network runs are non-interactive (GP 6.7); a missing sign-in is `authNeeded` with the action "Sign in" (GP Connect dialog with profile, host kind and address filled in); an unknown SSH host key is `hostKeyUnknown` with "Connect" (the same dialog, host key step). SSH key passphrases: git's `git-askpass.exe` window after the click (GP `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE=force`); GPG: pinentry. Background fetch: the pinned SSH command with `-o BatchMode=yes`, no askpass at all.

### 6.12 Clone, init, trust

- Clone: folder empty (ignoring Monolith's own files) -> `clone --progress --recurse-submodules -- <url> .`; else into `<name>` (from the address; `plain_path`; a taken name is an inline error), then the repository is rescanned and picked. Profile: `GitIdentities::for_new_repo(host)`, shown in the dialog; its keys are written after the clone (GP 6.6). Cancel ends the job and removes what the clone created (only a folder Monolith created, or the contents of one that was empty). Hooks: only a global `core.hooksPath` or template can run, the user's own.
- Init: `init -q -b <init.defaultBranch or main>`; then GP's "create repository" rule assigns a profile.
- Trust: the stored value is git's own suggestion (a path, or the `%(prefix)///server/share` form); `git_trust_folder` stores it in `git_folders.safe` (for a folder without a key yet under its path) and passes `-c safe.directory=<value>` from then on. The user's global config is never written. It counts for Monolith's git only: an agent's or a terminal's own git still refuses with git's message. Settings, Projects, Trust shows it as a row "Owned by another Windows user, trusted" with Remove (GP-4 reads `git_trusted_folders`).

### 6.13 Pull requests and "create on the host"

In GP's `crates/monolith-hosts`: `pulls.rs`, `create.rs` over its client (HTTPS, caps, redirects, banned hosts, fixtures), reached only through `GitIdentities::api(host_id, |api| …)`; for gh and glab sign-ins the user's own program (`gh api`, `glab api`).

| Host | Pull requests (50 open, newest update first) | State |
|---|---|---|
| GitHub | POST `/graphql` (`/api/graphql` on own servers): number, title, url, isDraft, reviewDecision, mergeable, head ref, repository and owner, `statusCheckRollup` state, updatedAt | draft; CHANGES_REQUESTED = changes; CONFLICTING = conflict; FAILURE/ERROR = failed; APPROVED = approved; else review |
| GitLab | GET `/projects/<id>/merge_requests?state=opened&order_by=updated_at&per_page=50` | `draft`; `detailed_merge_status`: requested_changes, conflict, ci_must_pass = failed, mergeable = approved, else review |
| Bitbucket | GET `/repositories/<w>/<r>/pullrequests?state=OPEN&pagelen=50&sort=-updated_on` | participants: changes_requested, approved |
| Gitea, Forgejo | GET `/repos/<o>/<r>/pulls?state=open&sort=recentupdate&limit=50`, reviews of the first 10 | APPROVED / REQUEST_CHANGES / draft |
| Azure DevOps | GET `_apis/git/repositories/<r>/pullrequests?searchCriteria.status=active&api-version=7.1` | votes: -10 changes, 10 or 5 approved, isDraft |

The repository of the list: the fetch host and path of the upstream's remote, else `origin`, else the only remote; a second remote named `upstream` on a connected host is listed as well (its rows carry "upstream" `textFaint` before the state). Loaded when the Git tab shows (at most every 2 minutes), after fetch and push, on F5, and in the background fetch; kept in memory. Never without a sign-in (no anonymous calls): no connected host = the row "Sign in to GitHub". A GCM sign-in to GitLab or Bitbucket carries no API scope (GP 6.11): `hostScope`. A page opens through `browser.open(url, { identity: profileId })` as the repository's profile when it is https on the remote's host, else through the link dialog.

Create: GitHub `POST /user/repos` or `/orgs/<o>/repos`, GitLab `POST /projects`, Gitea `POST /user/repos` or `/orgs/<o>/repos`, Azure DevOps `POST /<project>/_apis/git/repositories` (Owner = project); Bitbucket's scope does not allow it. Owners: GitHub `/user/orgs`, GitLab `/groups?min_access_level=30`, Gitea `/user/orgs`, Azure `/_apis/projects`. The new remote's address is https, or ssh when the host's method is an SSH key. A failed push after a successful create leaves the remote and shows the push's failure.

### 6.14 Background fetch

Setting `git.backgroundFetch` on: for checkouts with an attached Git view, `fetch --all` every 5 minutes while the window is focused, non-interactive (6.11), one at a time, at most 60 s each, quiet: an auth failure sets the repository's red line ("Sign in to GitLab"), nothing pops up and the repository is skipped until a successful run by a click. Programs that are not accepted keep it off for that repository. Off: no network without a click except 6.13.

### 6.15 IPC (block "Git" in `ipc.rs` and `ipc/acl_commands.rs`; errors `CommandError`)

All types are `camelCase`, `specta::Type`; enums are tagged (`kind`, `state`, `op` as written). `RepoId` = 16 hex digits of the run; `Oid` = 40 or 64 hex digits.

```rust
// Commands
git_repos(project: ProjectId, rescan: bool) -> RepoList              // cached list at once; GitEvent::Repos follows the walk
git_repo(repo: RepoId, level: RepoLevel /* brief | files | full */) -> RepoDetail
git_refs(repo) -> RefsView
git_graph(repo, tips: Vec<Oid>, skip: u32, limit: u32, on_chunk: Channel<GraphChunk>) -> GraphEnd { total: u32, more: bool, ordered: bool }
git_find(repo, text: String) -> Vec<Oid>                              // at most 200
git_commit_view(repo, id: Oid) -> CommitView
git_diff(repo, source: DiffSource, context: Option<u32> /* to 1_000_000 */) -> FileDiff
git_blob(repo, side: BlobSide /* index{path} | head{path} | commit{id,path} | stash{oid,path} */) -> tauri::ipc::Response   // raw bytes
git_blame(repo, path, rev: Option<Oid>) -> BlameView                  // error notTracked
git_file_history(repo, path, rev: Option<Oid>, skip: u32) -> HistoryPage { rows: Vec<HistoryRow>, more: bool }
git_conflict(repo, path) -> ConflictView
git_locate(root: RootId, path: String) -> Located /* found { repo, path } | state { folder: FolderState } */  // any root, guard-checked
git_prs(repo, refresh: bool) -> PrList
git_publish_options(repo) -> PublishOptions { hosts: Vec<PublishHost { host_id, name, login, owners: Vec<String> }>, name: String }
git_op(repo, op: GitOp, answer: Option<OpAnswer>, on_event: Channel<OpEvent>) -> OpResult                    // [click]
git_op_cancel(op: OpId) ; git_output(op: OpId) -> String                                                     // [click]
git_init(project) -> RepoList ; git_clone(project, url, profile: Option<GitProfileId>, on_event) -> OpResult // [click]
git_clone_profile(project, url) -> Option<GitProfileId>             // the profile a clone gets unless one is picked (GP 6.6), shown in the Clone dialog
git_trust_folder(project, path) -> RepoList ; git_untrust_folder(project, path) ; git_trusted_folders(project) -> Vec<String>
git_watch(project, on_event: Channel<GitEvent>) -> u64 ; git_unwatch(id: u64)
git_worktree_check(repo, path) -> RemovalCheck                        // for worktrees without a row; Monolith's keep worktree_removal_check
worktree_plan(project, repo: Option<RepoId>) ; worktree_create(project, repo: Option<RepoId>, branch: WorktreeBranch, base: String)
   // WorktreeBranch: new { name } | existing { name }; the other worktree_* commands stay

// Repositories
struct RepoList { folder: FolderState, repos: Vec<RepoView>, scanning: bool, partial: bool }
enum FolderState { ok, none, missing, refused { reason: RootRefusal }, notTrusted { path }, bare, gitMissing, gitTooOld { found }, broken { detail } }
struct RepoView { id, key: String /* stable: path_key of the git folder */, name, rel, path, kind: RepoKind /* root|nested|submodule|worktree */,
  parent: Option<RepoId>, worktree: Option<WorktreeFacts>, identity: Option<RepoIdentity> /* GP */, brief: Option<RepoBrief>, problem: Option<RepoProblem> }
enum RepoProblem { notTrusted { path }, refused { reason }, missing, bare, broken { detail } }
struct RepoBrief { head: HeadView, ahead: u32, behind: u32, changed: bool, conflicts: bool, upstream: bool, remotes: bool }
struct HeadView { kind: branch|detached|unborn, branch: Option<String>, oid: Option<Oid>, label: String }
struct RepoDetail { brief: RepoBrief, upstream: Option<Upstream { name, remote, branch, gone }>,
  push: Option<PushInfo { remote, branch, name, ahead: u32, rewritten: bool, new: bool /* no upstream yet */ }>, remotes: Vec<RemoteView>,
  files: Vec<ChangeEntry>, total: u32, truncated: bool, kept_out: Vec<String> /* protected */, op: Option<InProgress>, stashes: u32,
  identity: RepoIdentity, undo: Option<UndoView { kind: String, label: String }>, undo_off: Option<UndoOff /* nothing|pushed|unfinished|changed */>,
  redo: Option<UndoView>, redo_off: Option<UndoOff>, pushed_head: bool, head_message: Option<String> /* none also over 64 KiB */, pending_message: Option<String>,
  submodules_behind: Vec<String>, fetched_at: Option<Timestamp> }           // level brief: files empty, messages null; files: no counts
struct RemoteView { name, address: String /* no user, no secret */, push_address: Option<String>, host: Option<String>, kind: Option<HostKind>, host_id: Option<GitHostId>, web: Option<String> }
struct ChangeEntry { path, from: Option<String>, group: conflict|staged|unstaged, letter: String /* M T A D R C ! */, untracked: bool, folder: bool,
  added: Option<u32>, removed: Option<u32>, binary: bool, submodule: Option<SubState { from: Option<Oid>, to: Option<Oid>, dirty: bool }>, conflict: Option<ConflictKind> }
enum ConflictKind { bothChanged, bothAdded, bothDeleted, deletedByUs, deletedByThem, addedByUs, addedByThem }
enum InProgress { merge { from, squash: bool }, rebase { branch, onto, step: u32, total: u32, subject: Option<String>, conflicts: bool },
  cherryPick { subject, remaining: u32 }, revert { subject, remaining: u32 }, am { step: u32, total: u32 }, bisect }

// Refs and history
struct RefsView { locals: Vec<LocalRef>, remotes: Vec<RemoteGroup>, tags: Vec<TagRef>, tags_more: bool, worktrees: Vec<WorktreeRef>,
  stashes: Vec<StashRef>, default_branch: Option<String>, tips: Vec<Tip { oid, kind: head|local|worktree|remote|tag, name, full }> }
struct LocalRef { name, oid, current: bool, upstream: Option<String>, ahead: Option<u32>, behind: Option<u32>, gone: bool, worktree: Option<String> }
struct RemoteGroup { name, head: Option<String>, branches: Vec<RemoteRef { name, full, oid }> }
struct TagRef { name, oid /* peeled */, annotated: bool, at: Option<Timestamp> }
struct WorktreeRef { path, name, branch: Option<String>, oid: Option<Oid>, main: bool, shown: bool, locked: bool, missing: bool, origin: WorktreeOrigin,
  repo: Option<RepoId>, worktree_id: Option<WorktreeId>, chats: Vec<RepoChat> }
struct StashRef { index: u32, oid, message, branch: Option<String>, at: Timestamp }
struct GraphChunk { authors: Vec<Author { name, email }>, rows: Vec<GraphRow { id, parents: Vec<Oid>, author: u32 /* index over all chunks */, at: Timestamp, subject }> }
struct CommitView { id, parents: Vec<ParentRef { id, subject }>, subject, body, author: Author, at, committer: Option<Author> /* when another */, committed_at,
  files: Vec<ChangeEntry>, files_truncated: bool, in_head: bool, pushed: bool, refs: Vec<String> }
struct HistoryRow { id, author: Author, at, subject, path, letter }

// Diffs
enum DiffSource { work { path, from }, unstaged { path, from }, staged { path, from }, untracked { path }, commit { id, path, from }, stash { oid, path, from }, conflict { path } }
struct FileDiff { path, from: Option<String>, what: text|binary|submodule|protected|notDownloaded|empty, rev: String, hunks: Vec<Hunk>, truncated: bool,
  old_mode: Option<String>, new_mode: Option<String>, old_size: Option<u64>, new_size: Option<u64>, submodule: Option<SubState>, image: bool }
struct Hunk { old_start: u32, new_start: u32, section: String, lines: Vec<DiffLine { kind: context|add|del, old: Option<u32>, new: Option<u32>, text, no_newline: bool }> }
struct BlameView { commits: Vec<BlameCommit { id, author, time, summary, uncommitted: bool }>, lines: Vec<u32>, truncated: bool }
struct ConflictView { path, kind: ConflictKind, current: ConflictSide { label, exists, binary, size }, incoming: ConflictSide, base: Option<ConflictSide>,
  text: Option<String>, version: Option<FileVersion>, encoding: Option<SaveEncoding>, markers: bool }
struct PrList { state: none|signIn{host}|scope{host}|ok|failed{message}, label: pullRequests|mergeRequests, host_id: Option<GitHostId>,
  items: Vec<PrItem { number, title, url, author, state: review|approved|changes|failed|draft|conflict, branch, same_repository: bool, remote, updated }> }

// Operations
enum GitOp {  // tag "op"
  stage { paths }, stageAll, unstage { paths }, unstageAll, stageLines { source, rev, picks }, unstageLines { source, rev, picks }, discardLines { source, rev, picks },
  discard { files: Vec<DiscardFile { path, from, group, untracked }> }, discardAll, ignore { what: file { path } | extension { path } | folder { path } }, restoreFrom { commit, path },
  commit { message, amend: bool, skip_hooks: bool }, fetch { remote: Option<String> }, prune { remote }, pull, push, publish, forcePush,
  switch { to: SwitchTarget }, branchCreate { name, start: Option<String> }, branchRename { from, to }, branchDelete { name }, branchForward { name },
  remoteBranchDelete { remote, name }, tagCreate { name, commit, message: Option<String> }, tagDelete { name }, tagPush { remote, name }, remoteTagDelete { remote, name },
  remoteAdd { name, address }, remoteAddress { name, address }, remoteRename { from, to }, remoteRemove { name },
  merge { name }, rebase { onto }, cherryPick { commit, onto: Option<String> }, revert { commit }, reset { commit, mode: soft|mixed|hard },
  proceed, skip, abort,                                               // Continue, Skip, Abort (Stop) of what is in progress
  resolve { path, how: text { text, version } | current | incoming | keep | delete }, resolveReset { path }, resolveAll { how: current | incoming, paths }, markResolved { paths },
  stashPush { message: Option<String>, paths: Option<Vec<String>>, staged: bool }, stashPop { oid }, stashApply { oid }, stashDrop { oid }, stashRename { oid, message }, stashBranch { oid, name },
  worktreeLock { path }, worktreeUnlock { path }, worktreeRemove { path, confirmed: Vec<String> }, worktreeForget { path },
  submoduleUpdate { paths }, removeLock, allowLongPaths, download { source: DiffSource }, undo, redo }
enum SwitchTarget { local { name }, remote { remote, name }, commit { id }, tag { name }, pr { number } }
struct Picks { old: Vec<u32>, new: Vec<u32> }
enum OpEvent { started { id: OpId, cancellable: bool }, progress { phase: Option<String>, percent: Option<u8>, line: Option<String> } }
enum OpResult { done { detail: RepoDetail, refs_moved: bool, note: Option<OpNote /* carryConflict|autostashConflict|keptOut{files}|submodules{paths}|stopped */> },
  need { need: OpNeed }, failed { failure: GitFailure, detail: Option<RepoDetail> }, cancelled { detail: RepoDetail } }
enum OpNeed { programs { items: Vec<RepoProgram { kind: hook|config, name, detail, sha, changed }> }, overwritten { files: Vec<String>, untracked: Vec<String> },
  forcePush { upstream, expected: Oid, theirs: Vec<String>, more: bool, is_default: bool }, pushTarget { options: Vec<String> }, pushHost { host, fetch_host: Option<String>, address, rewritten: bool },
  chooseRemote { remotes }, publish, unmerged { branch, subjects: Vec<String>, more: bool }, discard { files, untracked, snapshot_missing: Vec<String> },
  remoteDelete { remote, name }, mergeParent { parents: Vec<ParentRef> }, markers { files }, resetHard { files }, worktreeChecks(RemovalCheck) }
enum OpAnswer { programs { shas }, carry, stash, force { expected: Oid }, target { name }, host { host }, remote { name },
  publish { to: host { host_id, owner, name, private: bool } | address { address } }, yes, mainline { parent: u32 } }
struct GitFailure { code: String /* 6.17 */, subject: Option<String>, files: Vec<String>, line: String /* first meaningful line */, output: bool, op: OpId }
enum GitEvent { repos { list: RepoList }, changed { repo: RepoId, what: Vec<workTree|index|head|refs|stash|op|config|fetch> }, fetched { repo }, watchLost { repo: Option<RepoId> /* none: the project's folder */ } }
```

`CommandError` codes (a git failure is an `OpResult`, not an error): `repoUnknown`, `repoRefused`, `gitMissing`, `gitTooOld`, `gitUnusable`, `gitBusy`, `gitTimeout`, `tooMuchOutput`, `invalid`, `denied`, `protected`, `stale`, `filtered`, `gone`, `notTracked`, `notTrusted`, `gitFailed` (reads: message = first line).

Rules: `git_op`, `git_init`, `git_clone`, `git_trust_folder`, `git_untrust_folder`, `git_op_cancel` run only from a user's click or key (a vitest scan: their callers are event handlers of `lib/git` and `components/git`, never `$effect`, timers or watch events); none is reachable from a bridge endpoint or an agent. `answer` is accepted only for the same repository and op kind within ten minutes of its `need` (the core keeps the open need, so an answer cannot be invented). Paths, names and oids from the UI are checked again in the core.

### 6.16 Storage

Migration (next free number; today 4; GP takes one too, the lead renumbers) `git`:

```sql
CREATE TABLE git_folders (key TEXT PRIMARY KEY NOT NULL, path TEXT NOT NULL, safe TEXT, programs TEXT,
  options TEXT NOT NULL DEFAULT '{}', fetched_at INTEGER, seen_at INTEGER NOT NULL) STRICT;
CREATE TABLE git_journal (id INTEGER PRIMARY KEY, checkout TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL,
  data TEXT NOT NULL) STRICT;
CREATE INDEX git_journal_checkout ON git_journal (checkout, id);
CREATE TABLE git_project_repos (project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE, path_key TEXT NOT NULL,
  path TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (project_id, path_key)) STRICT;
```

`key` = `path_key` of the common git folder (of the folder itself while git refuses it), `checkout` = of the checkout's git folder; `programs` = JSON `{ "<name>": "<sha256>" }`; `options` = `{ longPaths, order, pushTo: {branch: name}, pushHosts: [host] }`. The profile of a repository is in GP's `git_repos`, nowhere here. Settings (`SettingKey`, rows in accounts-settings 2.2): `git.pull` ("merge" | "rebase", default "rebase"), `git.backgroundFetch` (default false). The memory store keeps all of it for the run. Nothing else is persisted; no token, no address with a secret, no commit message (drafts are in `localStorage`).

### 6.17 Classifying failures

GP's `identity::classify` first (`authNeeded`, `authDenied`, `repoNotFound`, `sshDenied`, `hostKeyUnknown`, `hostKeyChanged`, `hostUnreachable`, `tlsFailed`, `signFailed`, `noIdentity`, `configLocked`, `notTrusted`). Then on the `C.UTF-8` text of stderr and stdout, first match: push porcelain flag `!` with `fetch first|non-fast-forward` behind, `stale info` staleLease, `remote rejected` refusedByRemote (reason = the text in parentheses); `index.lock.*File exists|Another git process` indexLocked (the lock older than 60 s and no git of ours: lockLeft); `would be overwritten by|not uptodate. Cannot` need overwritten (files parsed); `is already (checked out|used by worktree) at` checkedOutElsewhere; `previous cherry-pick is now empty|nothing to commit` emptyPick; `unrelated histories` unrelated; `needs merge|unmerged files|unresolved conflict` conflictsLeft; `Filename too long` longPath; `invalid path` badPath; `git-lfs.*(not found|is not a git command)|smudge filter lfs failed` lfsMissing; `missing blob|promisor` notDownloaded; `No space left|not enough space` diskFull; `Permission denied|unable to (create|unlink)` readOnly; `bad object|is corrupt|unable to read (tree|sha1)|loose object` damaged; hooks of the operation present and an otherwise unknown non-zero exit: hookFailed (hook = the first `<name> hook` named in the output, else the first present one); else failed. Output kept: 16 KiB of stderr and stdout per operation for the run (last 50), ANSI stripped, passed through GP's `redact`.

### 6.18 Budgets

| Measure | Budget |
|---|---|
| Git tab click to first graph rows (10 000 commits, warm) | 400 ms (qa-perf: 85-156 ms, warm, with 50 000 commits; docs/perf/qa-perf-2026-11-27.md) |
| 20 000 commits: last chunk drawn | 1.5 s; no main-thread task over 16 ms; layout of 2 000 rows under 8 ms |
| Scroll, wheel speed | p95 under 8 ms per frame, at most 60 rows in the DOM |
| Status + counts | 1 000 changed files 300 ms; 100 000 tracked files with 20 changed 900 ms |
| Processes to open the tab | at most 9, three at a time; a burst of 200 file changes: at most 3 status reads per repository; an index write alone never reloads the graph |
| Stage click to moved row | under 16 ms (optimistic), confirmed under 250 ms |
| Diff of a 2 000-line change | first rows 200 ms |
| Memory of 20 000 commits in the page | under 40 MiB |
| Idle | no git process and no timer except the watch while a Git view is open and nothing changes |

### 6.19 Tests

- Rust, temporary repositories with an isolated configuration (`testing::git`) and a local bare remote: every operation of 6.4 (success, refusal, conflict), each need and failure code; pull merge / rebase (local merges kept) / autostash conflict; push, publish, upstream of another name, force-with-lease accepted and stale; stash by oid; rebase continue/skip/abort; undo/redo matrix of 6.7 including "pushed", outside commits, dirty files in the way, untracked files, staged entries kept by `--keep`, CRLF files byte-identical after discard and undo; no undo loses a byte of uncommitted work (tree comparison before and after); partial patches and `revert_lines` as property tests (random files and picks, CRLF, no final newline, non-UTF-8; stage then unstage equals the start; stage all blocks one by one equals `add`); protected names never staged, stashed, snapshotted or committed; untrusted programs: no hook, filter or ssh command runs before Allow, a changed hook asks again also in a trusted project, a need cannot be answered for another op; foreign owner (the classifier's text); cancel removes only its own locks and leaves another process's lock; a hook's background child survives a normal end and dies on cancel; two operations of one class refuse; watcher classification for root, nested, submodule, linked worktree, subfolder project; output over the cap kills the child; spawn under `spawn_lock`.
- Read-only proof: every read leaves index, refs and file times as they were (hash of the git folder before and after).
- Identity: the calls of `GitIdentities` (process, push_plan, note_*) per operation with a fake (GP tests the rest).
- `monolith-hosts` pulls and create: fixtures per host, redirects, oversized and hostile answers, banned hosts.
- ACL, bindings, settings, migration tests as in the repository's rules; a scan that only `git/ops.svelte.ts` calls `git_op` and that its callers are event handlers (6.15).
- TypeScript: layout equals the paths of 5.4, 20 000 commits, paging equals one pass, parent-before-child; blocks and picks; conflict markers (merge, diff3, zdiff3, nested, CRLF); words for every code; store: burst, optimistic stage and rollback, one refresh per own operation, retry after error, G9, draft and amend; `render` tests of each state and screen; no AI account words in `git.` strings.

---

## 7. Shared files, interfaces, order

### 7.1 What this area gives

| Interface | For |
|---|---|
| `PANELS.changes` view (`ChangesPanel`), `TABS.git` view (`GitTab`), one `GitDialogs` line in `APP_DIALOGS`, entries in `COMMANDS` | shell |
| `DiffView`, `BlameView`, `ConflictView`, `git.diffSource`, `git.setDiffSource`, `git.locate(target)`, `git.marks(projectId)`, `git.folderMark(path)`, `git.ghosts(folder)`, `git.attach(project, 'tree')`, `openCommit`, error `notTracked` | FE (file tab, tree) |
| `NewWorktreeDialog { projectId, repoId?, start?, oncreated(worktree) }`, `git.worktrees(projectId)`, `git.removeWorktree` | chat (New chat's project menu), shell |
| `git.createRepository(projectId)`, states of 2.3 as `FolderState` | FE, chat |
| `gitApi`, the generated types of 6.15, dev mocks `git-*` | all |
| `busy`, `invocation`, `JobLauncher`, `PipeChild::finish` | GP (sign-in flows may use the launcher) |
| `git.pull`, `git.backgroundFetch` effects | accounts-settings (rows) |
| list of trusted foreign folders (`git_trusted_folders`, `git_untrust_folder`) | GP-4, AS-4 (Projects, Trust) |

### 7.2 What this area needs

| Interface | Owner | Until then |
|---|---|---|
| `TABS`, `PANELS`, `layout.openGit`, `layout.openPanel('changes')`, `TabRef.mode`, `APP_DIALOGS`, `COMMANDS`, keymap, `content` container, `notices`, mocks `ref`, `sizes.mjs` | shell SH-1, SH-2 | old registries through shell's compatibility getters |
| Tokens, lanes, `Pressable`, `Button`, `IconButton`, `Menu`, `ContextMenu`, `Popover`, `PickList`, `Dialog`, `ConfirmDialog`, `CardList`, `FileRow`, `KeyValueRow`, `RefPill`, `ProfileRing`, `StatusLetter`, `Chips`, `Checkbox`, `Textarea`, `SearchField`, `Strip`, `Notice`, `StickyFoot`, `PanelBody`, `Bar`, `DiffRow`, the three states, `Spinner`, `Skeleton`, `ProgressBar` | DS-1 to DS-3 | - |
| `GitIdentities::{process, push_plan, api, note_failure, note_success, for_new_repo}`, `RepoIdentity` in the list, `config::risky`, `identity::classify`, `redact` | GP-1 (api: GP-2) | `ProcessIdentity::none()`, own classifier subset; commit works with git's own identity, network operations are off |
| `IdentityPicker`, `AuthorMark`, the Connect dialog (`gitProfiles.flow.connect(profileId, prefill)`) | GP-3 | `AuthorRing`; no chip; "Sign in" opens Settings |
| `monolith-hosts` client and fixtures | GP-2 | no Pull requests group, Publish with an address only |
| File tab (header, chips, `openFile(target, stat, { mode })`, `FilesStore.docAt`) | FE-1, FE-3 | the panel opens today's tab; the Git tab does not wait |
| `browser.open(url, { identity })` | BR-3 | link dialog |
| `registry.protected()` (vendor sign-in names and folders of every provider) | providers PC-1 | today's `CREDENTIAL_NAMES` and deny rules |
| `shell_open_setup`, `project.worktree.<id>.run` | GP-4, SH-4 | the dialog shows no "Runs" line |

### 7.3 Hot spots

`crates/monolith-git/src/{run,write,repo,history,porcelain,lib}.rs` and `src-tauri/git.rs` (GP-1 wants `Git::invocation`, `SCRUBBED_VARIABLES`, `identity` in the list: GT-1 step 1 splits the files first), `src-tauri/{ipc,lib,settings,runtime,worktrees}.rs`, `src-tauri/ipc/acl_commands.rs`, `permissions/`, `gen/schemas`, `lib/ipc/bindings.ts` (regenerated: `MONOLITH_UPDATE_BINDINGS=1 cargo test -p monolith-desktop bindings`), `crates/monolith-store/src/migrations/mod.rs` (number), `crates/monolith-pty/src/process.rs` (`finish`), root `Cargo.toml` and `Cargo.lock`, `components/shell/{registry,dialogs,commands}.ts`, `stores/index.ts`, `components/chat/panel/*` (ChangesTab), `stores/worktrees.svelte.ts`, `components/worktrees/*` (chat, shell), `i18n/en/index.ts`, `dev/mocks/{areas,reference}.ts`, `scripts/ui/*`, `docs/adr/*` (new ADR "Git operations, network and programs", next free number; amends brief C4, C10, C12 and ADR 0010, 0013), `docs/design/{worktrees,ide-layout,ide-program}.md`; CLAUDE.md's constraint lines are the lead's. Not touched here: `shells/env.rs`, adapter `env.rs`, `monolith-relay`, `workspace/editor/*`, `EditorPane`, `TurnFooter`, `PatchView`.

### 7.4 Where the siblings differ, and the ruling used here

| Point | There | Here |
|---|---|---|
| How a commit gets its identity | GP P1, P2 (local config keys and `ProcessIdentity`); an earlier draft of this file had generated include files; shell 7.1 and browser 7 may still cite that draft | GP. `GitProfileId`, `git_project_identities` and `profileOfProject` are GP's |
| Askpass | GP P5: none | GP (6.11) |
| Table `git_repos` | GP 6.3 | GP's; this area's table is `git_folders` |
| Crate for host APIs | GP `monolith-hosts` | used; no `monolith-forge` |
| Hooks and programs dialog | GP 6.8 keeps "trust and named confirmation" per write | one dialog per new or changed item, remembered (6.10); GP supplies the config part of the list |
| Order of GP-1 and GT-1 | GP: GP-1 first | GT-1 step 1 (split, invocation, contract), then GP-1, then the rest |
| Deleting the review queue | FE-1 | FE-1 |
| "Changed files" under an answer | chat, FE | chat's; this area only shows the diff |
| Copy files / Run of a new worktree | GP 2.5, 6.16, AS A22 | GP; the New worktree dialog shows both lines |
| Letters of a conflict, R and C | DS, FE as 2.0 | - |

### 7.5 Order

1. **GT-1 step 1** (contract types with a fake behind `gitApi`, module split, invocation, launcher, registry, reads, watch): beside DS-2/3, SH-1. 2. **GP-1** on it. 3. **GT-1 step 2** (local writes, programs, undo) and, on mocks, **GT-2** and **GT-4**. 4. **GT-3** after GP-1 (network) and GP-2 (hosts). 5. GT-2's removals land with the last user of the old components (shell SH-2 must be in).

---

## 8. Work packages

### GT-1 Git engine and local operations (XL; Rust)
Scope: 6.1, 6.2, 6.4 (everything without network), 6.5 to 6.10, 6.12 (init, trust), 6.15 (all types first), 6.16, 6.17, 6.18 and 6.19 (core side); `worktree_create` and `git_worktree_check`; removal of the old commands; ADR and document edits.
Step 1: `launch`, `run`, `invocation`, `registry`, `state`, reads, `watch`, folder states, `git_project_repos`, contract with typed "not built yet" answers. Step 2: `index`, `commit`, `branch`, `tags`, `sequence`, `stash`, `conflicts`, `patch`, `programs`, `snapshot`, `undo`.
Files: `crates/monolith-git/**` (without GP's files), `crates/monolith-pty/src/process.rs`, `src-tauri/git/{mod,registry,state,views,read,ops,watch,journal,tests}.rs`, `src-tauri/worktrees.rs`, `src-tauri/{ipc,lib,settings}.rs`, `acl_commands.rs`, store migration, `bindings.ts`, `docs/adr`, `docs/design/worktrees.md`.
Accept: every local row of 6.4 has a passing temporary-repository test (success, refusal, conflict); the undo matrix is green and no undo loses a byte; "belongs to another user", damaged, bare and "not a repository" are told apart; nested repositories, linked worktrees and subfolder projects refresh on HEAD, index and ref changes; an index write causes no graph read; a killed operation leaves no lock of its own and no process; a hook's background child survives a normal end; reads change no byte of the git folder; protected files stay out of every path; a changed hook asks again; fmt, clippy, cargo-test, deny green.
Depends on: nothing for step 1; GP-1 for the final commit path (git's own identity before).

### GT-2 Changes panel and Git tab (XL; frontend)
Scope: 2.0 to 2.3, 2.5, 2.6, 2.8, 2.9 (all but Publish-on-host and PR sign-in), 2.11 to 2.16, 5.1 to 5.6 without `diff/`, `conflict/`; worktree dialogs; removals of section 3 that are UI.
Files: `git/**`, `components/git/**` (toolbar, refs, graph, columns, panel, menus, dialogs, worktrees), one line each in `components/shell/{registry,dialogs,commands}.ts`, `i18n/en/{git,worktrees}.ts`, `stores/worktrees.svelte.ts`, `dev/mocks/git.ts`, `scripts/ui/git.mjs`.
Accept: `ref:` scenes of the screens (`gitd`, `chd` with GT-4) match `sizes.mjs` (1 px) in both themes and the pictures by eye; Ctrl+Shift+G opens the tab with nothing loaded and after a failed load; every control of 2.5 works live against a scratch repository (commit, amend, stage, branch, stash, pop, undo, redo; network ones with GT-3); every state and dialog of 2.3, 2.8, 2.9, 2.12 has a scene; keyboard walk of 2.13; perf scene within 6.18 (20 000 commits, 3 000 files); no raw element outside DS, nothing under 12 px, files out of `ui-debt.json`; no string names an AI account; `lint`, `svelte-check`, vitest green.
Depends on: GT-1 step 1 (contract), SH-1, SH-2, DS-1 to DS-3; GP-3 for the profile button (hidden until then).

### GT-3 Network: fetch, pull, push, publish, clone, pull requests (L; Rust and a little UI)
Scope: network rows of 6.4, 6.3 (calls into GP), 6.12 clone, 6.13, 6.14, failure and need codes of the network, strip progress and cancel, Publish dialog with hosts, Clone dialog, Pull requests group, remote menus, submodule update, the Prompt dialog and its askpass program (`plan.md` R7a).
The askpass program: a new crate `monolith-relay` with that one job, and all of its packaging. PT-1 removed the old crate of that name, whose hook, statusline and MCP modes only the terminal chat used, so nothing of these exists: the build and staging in `scripts/prepare-native.ps1` (release and arm64 cross build, PE machine check, byte-identical staging), `bundle.externalBin`, the `binaries/` line of `.gitignore`, the checked copy to `<MONOLITH_HOME>\bin` with its protected folder and deny rule, the warning when it is missing. The removed versions are in commit a3dcec16 (`scripts/prepare-native.ps1`, `crates/monolith-relay/Cargo.toml`, `apps/desktop/src-tauri/tauri.bundle.conf.json`, `src-tauri/src/runtime.rs`, `crates/monolith-core/src/paths.rs`). Blocking for GT-3: an installer built before it has no such program.
Files: `crates/monolith-git/src/{net,remotes,submodule}.rs`, `crates/monolith-hosts/src/{pulls,create}.rs`, `src-tauri/git/{net,prs,fetcher}.rs`, `components/git/dialogs/{Publish,Clone,ForcePush,PushTarget,PushHost}Dialog.svelte`, `components/git/RefTile.svelte` (PR rows), mocks.
Accept: against a bare repository on disk: fetch, pull merge and rebase (a local merge survives, autostash conflict reported), push, publish, upstream of another name asks, force push only after the dialog and refused on a stale lease, cancel during transfer leaves a usable repository; no window, console or prompt ever appears (GCM_INTERACTIVE proof with the fake tools of GP-2); a missing sign-in shows "Sign in" and never another account; nothing retries; clone into the empty folder and into a subfolder, cancelled clone leaves nothing; PR states from fixtures for five hosts, no request without a connected host; background fetch off by default and silent when on; live check by the user: GitHub push, pull, PR list, publish of a new private repository.
Depends on: GT-1, GP-1; GP-2 for hosts and fakes; GT-2's strip and dialogs host.

### GT-4 Diff, blame, history, conflicts, line staging (L; frontend)
Scope: 2.4, 2.7, 2.10, UI of 6.8 and 6.9: `DiffView`, `BlameView`, `BlameCard`, `FileHistory`, `ConflictView`, `LineStrip`, `CentreFile`, image and submodule diffs, `diff/`, `conflict/`, `marks.ts`, `git.diffSource`, `git.locate`.
Files: `git/{diff,conflict}/**`, `git/marks.ts`, `components/git/{CentreFile,LineStrip,DiffView,BlameView,BlameCard,FileHistory,ConflictView,ImageDiff,SubmoduleDiff}.svelte`, mocks and scenes of these.
Accept: `ref:gitd` matches; `ref:chd` with FE-3's host; staging, unstaging and discarding lines round-trip on CRLF, UTF-16 (refused with its sentence) and no-newline files; a stale diff never applies; the diff refreshes after an outside edit without losing scroll or selection; 20 000-line diff scrolls with tints over the whole width and under 8 ms p95; a merge with five conflicts is resolved with clicks and keys only and committed; blame of a 5 000-line file; tree marks for six repositories with one status read each.
Depends on: GT-1 (step 2 for the actions), DS-3; FE-1 for `openFile` (the Git-tab parts do not wait).

---

## 9. Bugs and risks

Audit, re-checked:

| Audit bug | Found | Fixed by |
|---|---|---|
| Git stays silent | confirmed: `hasRepos` answers false while it starts the list (`git/store.svelte.ts:159-167`), `ensure` never retries after an error (`:148-152`), `PROJECT_VIEW_SHOWN.git` hides the view (`components/layout/project-views.ts:33-35`) so the chord is dropped (`components/AppShell.svelte:153-158, 165-170`), the refresh button lives inside the hidden view; the palette has no Git entry | GT-2 with shell SH-2 |
| Five places with diffs | confirmed: ChangesTab, ReviewTab (`review` and `diff` kinds), RepoTab, GitDiff, editor marks | FE-1, GT-2, GT-4 |

New findings:

| Id | What | Where | Fixed by |
|---|---|---|---|
| N1 | A folder owned by another user, a damaged repository and "no repository" are one answer (`Ok(None)` for every failure) | `crates/monolith-git/src/repo.rs:32-35` | GT-1 |
| N2 | Output over 64 MiB: the reader stops, the child blocks on a full pipe; a read hangs until 60 s, a write for ever with the repository marked busy | `run.rs:255-290` | GT-1 |
| N3 | git is spawned without `monolith_pty::spawn_lock` (ADR 0002 requirement 7; `adapter-claude/src/runner.rs:153` does it): a console host's inheritable handles can leak into git | `run.rs:252` | GT-1 |
| N4 | A write has no limit and no cancel: a hook that waits for input blocks the repository until the app ends | `run.rs:277-287` | GT-1 |
| N5 | Watching sees only the root's own `.git`: nested repositories' internals arrive as file changes, linked worktrees' HEAD and index (`.git/worktrees/<n>`) are dropped, a project in a subfolder of a repository sees nothing, `MERGE_HEAD`, rebase folders, stash log, config and FETCH_HEAD never count | `crates/monolith-workspace/src/watch.rs:93-98` | GT-1 |
| N6 | Every index write (any `git add` of an agent) bumps `revision` and re-reads up to 20 000 commits; all statuses are read one after another per batch | `git/store.svelte.ts:249-251, 333-334`, `RepoTab.svelte:69-84` | GT-2 |
| N7 | A change on disk does not refresh an open diff (its key is the source only) | `components/git/GitDiff.svelte:19-33` | GT-4 |
| N8 | Amend starts with an empty box, so the old message must be typed again; amend without staged files needs a new message | `CommitBox.svelte:26-34` | GT-2 |
| N9 | Orphan or unborn HEAD with other branches shows an empty history (`log … HEAD` fails and is read as "no commits") | `history.rs:96-114` | GT-1 |
| N10 | Errors are recognised by English text without forcing the locale (other Git builds are translated) | `write.rs` `is_busy`, `history.rs:108-112` | GT-1, GP-1 |
| N11 | "Reads never run configured programs" is not true for `filter.*.clean` | `history.rs:1-5`; 6.5 blanks local filters | GT-1 |
| N12 | Every command spawns a `rev-parse` for the guard (about 30 ms on Windows), and every refresh walks up to 20 000 folders | `src-tauri/git.rs:100-113`, `list_blocking` | GT-1 |
| N13 | Commit messages pass through a temp file that a crash leaves behind | `write.rs:160` | GT-1 |
| N14 | Arguments go through `to_string_lossy` | `run.rs:317` | GT-1 |
| N15 | "Show more" of the log reads everything again | `RepoTab.svelte` `PAGE` | GT-2 |
| N16 | Ctrl+Shift+G is not among the terminal's reserved chords, so it goes to the shell there | `terminal/keys.ts:21` | shell keymap |
| N17 | 50 uses of text sizes under 12 px in `components/git` | grep `text-\[(8\|9\|10\|11)` | GT-2 |
| N18 | Two worktrees of one repository can write shared refs and config at once (busy key per folder) | `src-tauri/git.rs:140` | GT-1 (`refs` class per common folder), GP-1 (`config`) |
| N19 | Tints and selection of the old diff end at the panel's edge on long lines | `components/git/GitDiff.svelte:101` | GT-4 |
| N20 | A hook that leaves a background process with the inherited pipes hangs the write for ever: the reader threads are joined without a limit | `run.rs:288-291` | GT-1 |

Risks:
- **Stderr parsing**: two classifiers on forced `C.UTF-8` text; every pattern has a test over the real git of the machine, unknown text stays `failed` with its first line and "Show output".
- **Job kill during network operations** can leave `tmp_pack_*` files; only locks are cleaned, packs are gc's business.
- **`--keep` and staged entries**: the index entries are written back by hand (6.7); the property test of 6.19 is the gate.
- **Snapshots are dangling blobs**: `git gc --prune=now` by the user deletes them; the entry is dropped and the button says "Nothing to undo".
- **Autostash inside a killed rebase** stays in `rebase-merge/autostash` (also the changes Monolith put aside for a pull or rebase that stopped); Abort brings it back, the strip says so.
- **Hooks that read a terminal** hang until Cancel: the strip shows the last line they printed.
- **Huge repositories**: `--date-order` without a commit-graph file walks the whole history before the first row; measured in `git-perf`, the plain order is the fallback (6.5).
- **`status` on 100 000 files** costs about 0.5-1 s with fsmonitor off (kept off: the daemon is a program a config can name); the user's `core.untrackedCache` is honoured.
- **Force push** is the only operation that can lose others' work: lease on the seen oid plus `--force-if-includes`, always a dialog.
- **GCM and SSH builds**: GP's risks 13 to 20; here only that no window may appear from a background fetch.
- **GitLab.com and Bitbucket through Credential Manager** cannot list merge requests of private projects (GP 6.11): the group says "Sign in to GitLab" until glab or an access token is used.
- **Foreign owner trust** counts for Monolith's git only; an agent in that folder still fails with git's own message.
- **Two actors**: the agent's own git and Monolith's run side by side; index locks, moved HEAD and stale diffs are refusals with a retry, never force.
- **Parallel areas**: GP-1, FE-1, shell and chat touch the same registries; the order of 7.5 must hold.
