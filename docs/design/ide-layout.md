# IDE layout: the chat as the default tab, the title bar as the tab strip

Superseded by the redesign: the strip, the panels, the terminal panel, the stores and the keys are [redesign/shell.md](redesign/shell.md) and [ADR 0030](../adr/0030-one-strip-and-keymap.md) (SH-1 the model, SH-2 the look). Kept for the reasons it records.

Date: 2026-11-24. Status: accepted. The user approved A2's three recommendations, and phase B built the layout (branch `task/w3-13c`; see "Phase B, as built" below and [the report](../reports/w3-13b.md)). The rest of this note is the A2 proposal as approved.

Inputs:
- [ide-program.md](ide-program.md): W3-13, the vision check §1, U4 (§5);
- [ui-v2.md](ui-v2.md): the visual system, R5 (the right dock that was removed);
- [ux-patterns.md](../research/discovery-2026-11-22/ux-patterns.md) §1.6, §2, §6, §7;
- [roadmap.md](../research/discovery-2026-11-22/roadmap.md) §2.2;
- [worktrees.md](worktrees.md): Monolith worktrees, W2-11;
- the code at `0e041e0` (W3-01a and W3-15 merged): `AppShell.svelte`, `TitleBar.svelte`, `Sidebar.svelte`, `ChatView.svelte`, `chat/ChatHeader.svelte`, `chat/ChatPanel.svelte` with `chat/panel/tabs.ts`, `stores/ui.svelte.ts` (`PANEL_TABS`, `ViewEntry`), the slots in `components/*/slots.ts`, `chat/rows/ToolRow.svelte`, `lib/keys.ts`;
- Tauri 2.12.7's drag script (`tauri/src/window/scripts/drag.js`).

The user's words, all from 2026-11-24:

- **U4:** "в основном был agentic window, но чтобы я мог открывать и файлы и тд… табы, где чат с агентом будет дефолтным табом, а всё остальное это как в вс коде… нужно подумать". Mainly an agentic window that can also open files: tabs, with the chat as the default tab and everything else like VS Code.
- **The title bar:** "верхнюю часть с поиском и с бредкрамбсами нужно убрать и вместо неё в титлбар установить чат…". Remove the breadcrumb and the search box, put the chat into the title bar, and later the tabs.
- **Review of phase A:**
  - **The sidebar switch:** "…у каждого проекта своя папка, а у тебя переключение между чатами, файлами и гитом стоит как бы вне понятия проектов… файлы должны переехать в правое меню (его нужно переделать), тоже самое касается гита… когда в проекте будет несколько репозиториев, как отображать гит? он по идеи должен поддерживать несколько окон". Every project has its own folder, but the Chats/Files/Git switch sat outside the project idea. Files and Git belong in a redesigned right panel. A project can hold several repositories; git should support several windows.
  - **The header row:** remove it.
  - **Splits:** "пока я не хочу разделять, только чтобы вкладки были, и чтобы из чата я например мог открыть что-то что клод напишет (если путь есть)". No splits for now, only tabs; a path Claude mentions should open from the chat.
  - **The tabs:** "мне так же не нравится дизайн табов, какие-то они огромные, что для терминала, что для верхней части". The tabs are too big, both in the title bar and in the terminal panel.

## Changes from A

| Phase A | A2 |
|---|---|
| A Chats · Files · Search · Git switch at the top of the left sidebar | Gone. The left sidebar is projects and their chats, as today. Files, Git and Search move into the right panel's project section (§5). |
| The right panel: one tab row of the chat's views | A context panel with two stacked sections: the chat (Activity, Changes, Todos, Usage) above the project (Files, Git, Search). Each section has its own slim tabs, folds to its header and resizes (§5). |
| A split as a joined pair of tabs | No splits (the user's answer). One tab on screen at a time (§4). |
| One repository per project, implicitly | Several repositories per project folder: a repo list in the Git view, and each repo's full view as its own tab (§6). |
| — | Paths in the chat open as tabs (§7). |
| 32 px pill tabs in the title bar, 36 px pill strip in the bottom panel | 28 px compact title-bar tabs; a 28 px bottom strip with underlined labels (§3.2, picture 9). |
| The chat header row: recommended to remove | Removed (the user's answer); the mapping stays as in A (§3.4). |
| Chat tabs: one pinned tab, the alternative open | Re-proposed against project scope (§2.3). |

## Phase B, as built

The user approved, on 2026-11-24:
- one chat tab per project that follows the sidebar, with the tab set changing with the project (§2.3 A);
- the two-section context panel, the chat above the project (§5.1);
- a Git repo list in the panel, each repo opening as a tab (§6). The Git view itself is W4-04's; W4-04 also gives the repo tab a commit graph.

Built in phase B:

| Part | Where | Notes |
|---|---|---|
| Tab model | `lib/layout/tabs.ts` | Pure functions over a project's tab set: the pinned chat tab, kept chat tabs, preview and kept tabs, most-recent order, close, close others, close to the right, reopen, move, restore from storage. |
| Layout state | `stores/layout.svelte.ts` (`layout`) | One tab set per project; the panel's view, folds and divider share per project; its width for the window; the bottom panel's height per project and its Maximize. All of it is in the webview's storage. |
| Registries | `stores/ui.svelte.ts` | `CENTER_TAB_KINDS` (chat, file, diff, gitRepo, browser), with views in `components/layout/tab-kinds.ts`. `PROJECT_VIEWS` (files, git, search), with views in `components/layout/project-views.ts`. `PANEL_TABS` keeps its name as the chat section (see the deviations). |
| Title bar | `TitleBar.svelte`, `layout/TabStrip.svelte`, `layout/ChatTab.svelte` | Compact tabs (§3.2), the chat tab first, overflow into "+N", pointer reordering, middle-click close, a right-click menu, a 56 px drag gap, search as an icon, "+" for a new chat. |
| Chat header | removed (`chat/ChatHeader.svelte`, `chat/SessionPopover.svelte`) | The chat tab carries:<ul><li>the state icon;</li><li>the title, renamed inline with F2 or the menu;</li><li>`HEADER_BADGES` as glyphs (`compact`);</li><li>every `HEADER_MENU_ITEMS` entry, plus Session details.</li></ul>Model, mode and account are composer chips. |
| Centre | `layout/CenterArea.svelte` | One tab on screen. Chat tabs stay mounted while hidden: invisible and inert, not `display: none`, so the windowed list keeps its measures. |
| Tab views | `layout/{ChatTabView,FileTabView}.svelte`, `workspace/ReviewTab.svelte`, `browser/BrowserTab.svelte` | `file`: a read-only viewer over `fs_read_text`, opened at a line or at an Edit's first added line (W3-14 swaps in the editor). `review` and `diff` (W4-03): a chat's review queue, and one file of it. `gitRepo` (W4-04) and `browser` (W4-08b, docs/design/browser.md "UI") have their views. |
| Context panel | `layout/ContextPanel.svelte`, `layout/PanelTabs.svelte`, `layout/FilesView.svelte` | Two sections with slim tabs, folding, a resizable divider and a resizable width (280–560 px). It floats under 1100 px and narrows to 300 px under 1280 px. Files lists `ws_roots` and `fs_list` lazily, with a root switcher (the project and its worktrees). |
| Path links | `lib/workspace/links.ts`, `chat/paths.ts`, `markdown/CodeSpan.svelte`, `chat/rows/StepRow.svelte`, `chat/PathLink.svelte` | §7, resolved through `fs_resolve` and `fs_stat`, with the touched-file suffix fallback. |
| Bottom panel | `layout/BottomPanel.svelte`, `terminal/TerminalPanel.svelte` | W3-15's panel under the centre; its height per project; Maximize in its strip. |
| Keys | `lib/keys.ts`, `lib/terminal/keys.ts` | §11, with Ctrl+P and Ctrl+Shift+F since W4-05. Ctrl+Shift+G does nothing until W4-04's view lands, and a shell keeps it meanwhile. |

Deviations from the proposal:
- **The chat section keeps the name `PANEL_TABS`,** and the project section is a separate registry, `PROJECT_VIEWS`, instead of one `CONTEXT_VIEWS` with a scope field. The work packages that register panel tabs now (W3-02a's Extensions and others) need no rebase.
- **Git is registered but not listed** until W4-04 fills it (`PROJECT_VIEW_SHOWN`; ui-v2 R1, no teasers); Search is listed since W4-05. For the same reason nothing opened the `gitRepo` and `browser` kinds until their packages landed. The approved scenes 3 and 4 therefore wait for W4-04.
- **A tool row's path is a mouse shortcut** inside the row's button: a button cannot hold another button. The same file opens by keyboard from Changes ("Open as a tab") and Files.
- **Tabs are reordered with pointer events.** Tauri's file-drop handling, on by default, swallows HTML5 drag-and-drop in WebView2.

## 0. Summary

1. **The title bar is the window's one tab strip.**
   - The chat is its pinned first tab. Files, diffs, repo views, previews and later the browser open beside it.
   - There is no breadcrumb, no search box and no split. The tabs are compact: 28 px high with 12 px text.
2. **Everything is scoped to the project.**
   - The left sidebar lists projects and their chats.
   - The tab set belongs to the project.
   - The right panel shows the current chat on top and its project below.
3. **The right context panel** has two sections:
   - **Chat:** Activity, Changes, Todos, Usage, plus Folders and Extensions when they have something;
   - **the project, named:** Files, Git, Search.

   Each section folds to a 32 px header. The divider between them and the panel's left edge resize.
4. **Git lists every repository in the project's folder:**
   - the root repo, nested repos, submodules, and worktrees under their repo;
   - each row shows its branch, ahead/behind from local refs and its change count, and expands into a commit box and changes;
   - "Open in a tab" shows a repo's full view in the centre, so two repos are two tabs.
5. **Paths in the chat are links.** This covers tool-row targets and code spans that name a project file. A click opens a preview tab at the changed line; Ctrl+click keeps it.
6. **The chat header row is gone.** The title and state are in the chat tab; model, mode, effort and account are in the composer chips; the details and the menu are on the tab.
7. **The bottom panel** (Terminal, Problems, Output) sits under the centre only. It is hidden at start, and its strip is 28 px.

The screenshots are in §12, and the three questions for the user in §13.

## 1. Window anatomy

```
+------------------+-- title bar, 44 px, the drag region ---------------------------------------------+
| [=] * MONOLITH   | (o Wire the PTY host... v) | session.rs [b] x | resize.rs | +  .....  (s)(i)[>] _ [] X |
+------------------+------------------------------------------------+--------------------------------+
| New chat         | editor toolbar 32 px: path, chat, Review 3     | v CHAT  Activity Changes 3 ... |
| Search           |                                                |   this chat's changes          |
| PROJECTS       + | centre: the active tab                         +--------------------------------+
| v monolith       |                                                | v MONOLITH  Files Git 4 Search |
|   o chat A       |                                                |   the project's tree, or its   |
|   o chat B       +------------------------------------------------+   repositories                 |
| > loontail       | Terminal  Problems 2  Output   (bottom, 28 px) |                                |
| [Work account]   | PS C:\src\monolith> _                          |   (340 px, 280-560)            |
+------------------+------------------------------------------------+--------------------------------+

(o ... v) the pinned chat tab: state icon, title, menu     [b] the agent mark     x close
.....     the free drag gap, at least 56 px                (s) search  (i) Inbox  [>] context panel
```

- The title bar keeps its 44 px. Its left zone is as wide as the sidebar while the sidebar is open, and the strip starts where the centre starts.
- The left sidebar keeps 264 px and today's content: New chat, Search (chat search; renamed "Search chats" in phase B), Projects with their chats, Background and Archived, and the account footer.
- The centre shows the active tab. File, diff and repo tabs have a 32 px toolbar. The context panel's section headers are also 32 px, so the lines meet.
- The context panel runs the full height under the title bar. The bottom panel opens under the centre only.

## 2. Tabs

### 2.1 Tab kinds (`CENTER_TAB_KINDS`)

| Kind | Owner | Icon | Closable | Notes |
|---|---|---|---|---|
| `chat` | W3-13 | the chat's state icon | the first chat tab never; extra chat tabs yes | first in the strip |
| `file` | W3-14 | file type | yes | preview (italic, replaced by the next preview) or kept; dirty dot; agent mark |
| `preview` | W3-06b | type | yes | images, media, Markdown, CSV, JSON, hex |
| `diff`, `review` | W4-03 | compare | yes | working tree against HEAD; the review queue |
| `repo` | W4-04 | graph | yes | one repository's full git view (§6.3); titled "Git", with the repo's name as the faint hint |
| `browser` | W4-08b, BR-1 | a globe; the file mark for an HTML file, the "private" mark for Private | yes | per project (as built); a web page's tab is not restored, an HTML file's is |

### 2.2 Scope: one tab set per project (recommended)

| Option | Behaviour | For | Against |
|---|---|---|---|
| **Per project (recommended)** | Each project has its own tab set: its chat tab and its files. Switching chats inside a project keeps the files. Picking a chat in another project swaps in that project's set and keeps the old one for later. | It matches the user's rule: every project is a folder, and everything belongs to one. The tab strip never mixes two folders. | A file of project A is not one click away while you work in B (Ctrl+P across projects, or the sidebar). |
| Global | One strip for everything; each tab shows its project when two projects are open. | Like a browser. | Files of several folders mix; the context panel and the tabs could disagree about the project. |
| Per chat | Each chat has its own files. | "The files of this task". | Switching chats loses your files; one file under two chats means two buffers. |

- **Home** (New chat): the chat tab shows the home composer and is titled "New chat". The tab set and the panel's project section follow the project in the composer's project chip. With no project chosen, the strip holds only that tab and the panel has no project section.
- **Restore:** each set is kept per project in the webview's storage, as the sidebar's expanded set is, and restored on start. It holds the tab kinds, relative paths, the active tab, the preview tab and the most-recent order, capped. No IPC command is needed.

### 2.3 Chat tabs, against project scope

| Option | What happens | For | Against |
|---|---|---|---|
| **A. One chat tab per project, following the sidebar (recommended)** | The project's first tab shows the chat selected in the sidebar under that project. Picking another chat of the project swaps its content. "Open in new tab" (middle click or the row menu) keeps a chat as an extra, closable chat tab. | The sidebar stays the chat navigator, with live states and counts. The strip holds files and the few chats you keep. The default window is today's. | Two ways to reach a chat: the sidebar, or an extra tab. |
| B. Every opened chat of the project is a tab | Opening a chat opens or focuses its tab in the project's set. | One model; Ctrl+Tab between chats. Per-project sets keep the count bounded. | Users run five or more chats per project, so files get pushed into "+N". It duplicates the sidebar. Closing chat tabs becomes a chore. |

## 3. The title bar as the tab strip

### 3.1 What goes, what stays

Unchanged from A:
- the breadcrumb and the search pill go;
- a search icon (Ctrl+K) goes before the badges;
- the left zone, `TITLEBAR_BADGES`, the panel toggle and the window controls stay.

### 3.2 Tab sizes (A2: compact)

| | Phase A | A2 |
|---|---|---|
| Title-bar tab height | 32 px | **28 px** (8 px above and below in the 44 px bar) |
| Text | 12.5 px, medium | **12 px, regular**; the active tab in full white |
| Padding, radius | 10 / 6 px, radius 8 | **8 / 4 px, radius 5** |
| Active tab | `--selected` (white 8%) pill | a **white 6.5%** surface, nothing else |
| Hover | — | white 5% |
| Icons | 14 px | **12 px** (state icon, type icon, agent mark) |
| Close × | on the active tab | on the active tab and on hover only; 16 px target, 12 px glyph |
| Dirty dot | 7 px | 6 px, in place of the × |
| Widths | chat tab up to 420 px alone, 260 px beside others; file tabs 96–200 px | chat tab up to 280 px alone, **240 px** beside others (shrinks to 112 px); file tabs **88–180 px** |
| Gap between tabs | 4 px | 2 px; a 1 px divider after the chat tab |
| "+N" overflow, "+" | 28 px with a ring | 24 px, no ring |
| Bottom panel strip | 36 px, 28 px pills, a pill counter | **28 px**; 12 px labels; the active one in full white with a **1.5 px line** under it; the counter is a faint number; 24 px icon buttons with 13 px glyphs |
| Context panel section header | — | 32 px; the same underlined 12 px tabs |

The title bar's tabs keep a surface, because they are the window's main navigation and sit on the drag region. The panels' tabs are lines, as in VS Code. Picture 9 shows both strips before and after at 2x.

### 3.3 Drag region rules (Tauri 2.12.7)

Unchanged from A:
- the header stays `data-tauri-drag-region="deep"`;
- every tab is `role="tab"`, which Tauri treats as clickable, so a press on a tab never drags the window;
- the gaps between tabs drag;
- a spacer of at least 56 px after the strip is never given to tabs (overflow goes into "+N" first);
- a double click on free space maximizes;
- the left zone drags.

### 3.4 The chat header row: removed

The user agreed. The mapping is as in A:

| Today | Where it goes |
|---|---|
| Title | The chat tab's label. Rename is in the tab menu or F2. |
| State pill | The tab's state icon, with its name in the tooltip and `aria-label`. |
| Project | The sidebar, the tab tooltip and the panel's project section header. |
| Account, model, mode | The composer chips (already there). |
| Session popover | "Session details…" in the chat tab's menu. |
| `HEADER_BADGES` (worktree branch, bypass) | Glyphs on the chat tab. The bypass mark also stays in the title bar. |
| ⋯ menu (`HEADER_MENU_ITEMS`) | The chat tab's menu: its chevron, or a right click. |

The slot names stay, so registered work packages need no rebase.

## 4. No splits

One tab is on screen at a time; the user does not want splits for now.
- There is no Ctrl+\\ and no split-focus chords.
- The joined-pair design of phase A is shelved.
- Phase B keeps `CenterArea` single-pane but leaves it room for a pair later. `paneforge` is not added.

## 5. The context panel (right)

### 5.1 Layout options

| Option | For | Against |
|---|---|---|
| **Two stacked sections: Chat above, the project below, each with its own tabs (recommended)** | The scope is visible: the section headers say "Chat" and the project's name. You see the agent's changes and the project's files at once. Each row holds three or four tabs, so nothing overflows at 340 px. Either section folds away. | Each view gets part of the height (the divider and folding fix that). |
| One tab row with a [Chat · Project] switch | Each view gets the full height. | The scope is a click away and hidden; two rows of controls. |
| A right icon rail with badges (JetBrains-style tool windows) | Badges are visible while the panel is closed; it scales to many views. | It brings back the always-visible right dock that ui-v2 R5 removed; icons only. |

### 5.2 What is per chat and what is per project

| View | Section | Shown | Owner |
|---|---|---|---|
| Activity | Chat | always (first, as W3-01a registered it) | W3-01a (merged) |
| Changes | Chat | always, with the count of files this chat changed | today (`ChangesTab`) |
| Todos (and Plan) | Chat | Plan while the chat has a plan; Todos while it has a list | today (`TodosTab`, `PlanTab`) |
| Usage | Chat | always | today, W3-05 |
| Folders | Chat | while the chat has added folders | today (`FoldersTab`) |
| Extensions (loaded in this chat) | Chat | while the chat reports some | W3-02a |
| Files | Project | always | W3-14 |
| Git | Project | while the folder holds a repository, with the count of changed files | W4-04 |
| Search (find and replace in files) | Project | always | W4-05 |

### 5.3 Behaviour

- **Header (32 px):**
  - a fold chevron;
  - the section's name as a label ("Chat", or the project's name);
  - the slim tabs;
  - a ⋯ menu that holds the tabs that do not fit and the section's actions.
- **Folding.** Clicking the chevron, or the active tab, folds a section to its header. A folded section's tabs stay visible; clicking one unfolds it.
- **Divider.** It drags between the sections. The default share is 35% for the chat. The share and the folds are kept per project.
- **Width:**
  - default 340 px, or 300 px between 1100 and 1279 px;
  - drag the left edge between 280 and 560 px; a double click resets it;
  - the width is one window setting, the same for every project.
- **What it follows:**
  - The chat section follows the current chat: the chat tab's, or the extra chat tab focused last.
  - The project section follows the tab set's project.
  - On Home it shows only the project section; with no project, the panel toggle is disabled.
- **Opening it:**
  - the title-bar toggle (Ctrl+Alt+B);
  - Ctrl+Shift+E, Ctrl+Shift+G and Ctrl+Shift+F open the project section on Files, Git or Search;
  - a click on the agent mark or on "Review N" opens Changes.
- **Visibility.** The panel stays open on file tabs, so the agent's changes and the project's files stay in view while editing.
- **Files** (W3-14):
  - the root row: the project's folder, or the chat's worktree when the chat runs in one, with a switcher;
  - New file, New folder, Collapse all;
  - a lazy tree with indent guides; ignored entries dimmed;
  - per row: the agent mark and the git letter;
  - a nested repository's folder carries a "repo" badge;
  - a click opens a preview tab; a double click keeps it.

## 6. Git with several repositories

> Superseded on 2026-11-25 by [redesign/git.md](redesign/git.md) and [ADR 0028](../adr/0028-git-operations-network-and-programs.md): one Git tab per project and the Changes panel. This section describes the view that stays until GT-2 replaces it. Discovery (6.1) is kept, with 100 repositories shown.

### 6.1 Discovery (W4-04, in Rust, no network: C12)

- **The project's folder.**
  - If it is inside a repository (`.git` above it), that repository is the root.
  - Below it, up to 4 levels deep, every folder with a `.git` (a directory, or a file for worktrees and submodules) is another repository.
  - Ignored folders and the heavy ones are skipped: `node_modules`, `target`, `.venv` and the folders `.gitignore` excludes.
- **Submodules** come from `.gitmodules` and are marked "submodule". Other repositories inside a repository are marked "nested".
- **Worktrees** come from two places:
  - the project's Monolith worktrees (W2-11's store), each with the chat that runs there;
  - `git worktree list` for the others, marked "external".

  A worktree is listed under its repository even when its folder is outside the project's folder (Monolith keeps its worktrees in its data folder).
- **Limits.** At most 32 repositories are shown, with "and N more" after them. The list refreshes on the folder watcher's events (W3-06a) and on the refresh button. Ahead and behind come from local tracking refs only; fetching is W5-08's, on a click.

### 6.2 The Git view in the panel (recommended)

- **The header:** "N repositories in <folder>", and a refresh button (local only).
- **A row per repository:**
  - the fold chevron and the repo's name;
  - the path and kind for one that is not the root ("vendor/conpty-sys · nested");
  - the branch and ahead/behind;
  - the count of changed files;
  - "Open in a tab".
- **Order:**
  - the repository that holds the current chat's folder comes first, expanded;
  - then those with changes;
  - then the clean ones, folded under "N clean".
- **An expanded repository shows:**
  - its worktrees, indented, with their branch, chat and change count; a click on one opens it in a tab;
  - a one-line commit box and Commit;
  - its changes, each with the agent mark and the status letter. A click opens a diff tab; + stages.
- **One repository:** the list's chrome goes, and the view is that repository's content directly (the common case stays simple).
- **A chat in a worktree:** its worktree is "the chat's repository" and comes first. Its main checkout is listed under it.

### 6.3 Several windows: one tab per repository

"Open in a tab" puts the repository's full view in the centre as a `repo` tab, titled "Git", with the repo's name as the hint. It holds:
- the repo, its folder, its branch switcher and "↑2 to push";
- on the left, its changes and commit box;
- on the right, the log with a graph. The uncommitted changes come first, with the chat that made them.

Two repositories are two tabs, side by side in the strip (picture 4). A worktree opens the same way.

Alternatives:
- **A repo picker at the top of the Git view** (one repository at a time). Simpler, but you cannot see two repositories' state at once.
- **Repositories only as tabs, without a panel view.** That loses the at-a-glance list while chatting.

## 7. Paths in the chat open as tabs

- **What becomes a link:**
  - the target of a Read, Edit, Write or NotebookEdit row;
  - `path:line` hits in Grep and Glob output;
  - inline code spans and plain text that name a file of the project, with an optional `:line`.

  Text is never rewritten. The link is drawn on the span that is already there.
- **Resolution** (`lib/workspace/links.ts`, through W3-06a's guard):
  1. an absolute path inside the project's roots (its folder, the chat's worktree, the chat's added folders);
  2. a path relative to the chat's working folder;
  3. else, a suffix that matches exactly one file the chat read or edited, then exactly one file in the project's index (W4-05);
  4. several matches give a small chooser; none, or a path outside the roots, stays plain text.

  The hover card shows the resolved path (picture 5).
- **Actions:**
  - a click opens a preview tab: italic, replaced by the next preview;
  - Ctrl+click opens a kept tab; a middle click opens it without switching;
  - an Edit row opens at the first line the chat changed, and a `:line` at that line. The line is marked for a moment (picture 6);
  - a folder reveals itself in Files;
  - images, PDFs and the like open in their preview kinds (W3-06b);
  - the right-click menu: Open, Open and keep, Show in Files, Copy path, Copy relative path, Attach to message (an `@path` chip in the composer; nothing is sent: C4).
- **A deleted file:** the link is dimmed, with "No longer exists" in its tooltip.
- **Safety:** links open only inside the roots, through the workspace guard. Nothing goes through ShellExecute, and nothing is opened that the user did not click.

## 8. Bottom panel

As in A:
- Terminal (W3-15), Problems (W4-10) and Output (W4-11);
- hidden at start; Ctrl+\` toggles it;
- 264 px high, kept per project;
- under the centre only;
- never a chat.

The strip is now 28 px (§3.2). W3-15 has landed the real panel: `components/layout/BottomPanel.svelte`, `bottom-panels.ts` (heights 120 / 264 / at most 50%) and a 28 px terminal strip with 12 px labels, which already matches §3.2. Phase B keeps it and only places the region.

## 9. Agent edits

Superseded by docs/design/redesign/files-editor.md 3.1 and 3.2 (FE-1): the bot glyphs, change bars, the toolbar's "Review N" and the review queue are gone. As it was in A:
- the bot glyph on tabs, tree rows and git rows, with the chat named in the tooltip and `aria-label`;
- a 3 px change bar in the editor gutter;
- "chat title · 2 min ago · Review N" in the editor toolbar;
- the dirty dot;
- Changes as the queue's index, and W4-03's `review` tab;
- reviewing clears the marks;
- nothing is sent or answered by itself (C4), and nothing offers another account (C5).

## 10. Narrow windows (minimum 900 × 560)

| Width | Behaviour |
|---|---|
| ≥ 1280 px | Everything docked: the sidebar (264), the centre, the context panel (340). |
| 1100–1279 px | The context panel narrows to 300 px. |
| < 1100 px | The context panel floats over the centre as a card under the title bar: 8 px inset, a strong hairline and the popover shadow. Esc or the toggle closes it. The chat keeps its full width underneath. Section tabs that do not fit go into the section's ⋯. |
| The strip | Chat tab down to 112 px, file tabs to 88 px, then "+N". The 56 px drag gap stays. |
| The sidebar | It stays until the user hides it (Ctrl+B). |

## 11. Keyboard

Changes from A: no split chords; no Ctrl+Shift+A; Ctrl+Shift+E/G/F open the context panel's project views; Ctrl+Alt+B toggles the panel.

| Chord | Action | In a shell terminal | Notes |
|---|---|---|---|
| Ctrl+K, Ctrl+Shift+P | Palette | Ctrl+Shift+P only | Unchanged. |
| Ctrl+, / Ctrl+B / Ctrl+Shift+N | Settings / sidebar / new chat | Ctrl+Shift+N only | Unchanged. |
| Ctrl+Alt+B | Toggle the context panel | no | VS Code's secondary-sidebar chord. `lib/keys.ts` ignores Alt today and gains this one exception. |
| Ctrl+Shift+E, Ctrl+Shift+G, Ctrl+Shift+F | The context panel on Files, Git or Search | yes | W6-02's planned effort menu moves off Ctrl+Shift+E. |
| Ctrl+P | Quick open (W4-05) | no | |
| Ctrl+\` | Toggle the bottom panel | **yes** | |
| Ctrl+Tab, Ctrl+Shift+Tab | Next / previous tab, most recent first | yes | |
| Ctrl+PageDown, Ctrl+PageUp | Next / previous tab in strip order | yes | |
| Ctrl+1 / Ctrl+2 … Ctrl+9 | The chat tab / tab N | no | |
| Ctrl+W, Ctrl+F4 | Close the tab (never the pinned chat tab) | no | Ctrl+W stays the shell's. |
| Ctrl+Shift+T | Reopen the last closed tab | yes | |
| Ctrl+Shift+B | The browser tab and back (W4-08b) | yes | A new browser tab when there is none. In a browser tab Ctrl+L, Ctrl+T, Ctrl+R, F5, F12 and Alt+Left/Right are the pane's. |
| Ctrl+S | Save (W3-14); nothing in a chat tab | no | |
| F2 | Rename (the chat tab, a Files row) | no | |
| Ctrl+Shift+V | Markdown preview (W4-02), Markdown editor only | no | It opens beside the source as a tab, not a split. |
| Ctrl+J, Ctrl+Shift+M | Not used | — | The composer's newline; W6-02's mode menu. |
| Esc | Unchanged | — | It interrupts a turn only from the visible chat tab (§14.2). |

The collision test covers composer focus, shell focus and editor focus, as in A.

## 12. Mock screenshots

The mock is dev-only:
- it lives in `apps/desktop/src/lib/dev/ide/` and loads behind `?devMocks=demo,open:m1,ide:<scene>`;
- the real Sidebar, ChatView (header hidden) and the chat's panel views render inside;
- the tabs, editor, Files, Git, diff, repo view and terminal are pictures from fake data;
- the path links are the one live part: a hover shows the card, a click opens the tab.

Captured with:

```
node scripts/ui-snapshot.mjs --launch=http://127.0.0.1:<vite>/ --scenario=ide-chat,ide-files,ide-git,ide-repo,ide-path,ide-terminal,ide-narrow,ide-tabs
```

| # | State | Screenshot |
|---|---|---|
| 1 | The chat alone: its compact tab in the title bar; the sidebar is projects and chats | ![1](ide-layout/1-chat.png) |
| 2 | File tabs beside the chat; the context panel with this chat's Changes above the project's Files | ![2](ide-layout/2-files.png) |
| 3 | The panel's Git view with two repositories (the root with a worktree and its changes, and a nested repo); a change open as a diff tab | ![3](ide-layout/3-git-panel.png) |
| 4 | Two repositories as two tabs; the root repo's full view | ![4](ide-layout/4-git-tabs.png) |
| 5 | A path in the chat, hovered: the resolved file and what a click does | ![5](ide-layout/5-path-hover.png) |
| 6 | After the click: a preview tab at the line the chat changed | ![6](ide-layout/6-path-open.png) |
| 7 | The bottom panel with a shell, its 28 px strip | ![7](ide-layout/7-terminal.png) |
| 8 | 900 × 560: tabs overflow into "+2"; the context panel floats | ![8](ide-layout/8-narrow.png) |
| 9 | The tab strips before (A) and after (A2), at 2x | ![9](ide-layout/9-tabs-2x.png) |

The mock's limits:
- the tabs, the panel's folds and the divider do not react;
- the editor is not CodeMirror;
- the sidebar's Search row keeps today's label;
- the mock marks the real chat's DOM from outside to draw the links (phase B renders them in the rows).

## 13. Open questions for the user

1. **Chat tabs.**
   - **Recommended:** one chat tab per project that shows the chat picked in the sidebar, plus "Open in new tab" when you want to keep another chat beside it (§2.3 A).
   - The alternative: every chat you open becomes its own tab in its project's strip.
2. **The right context panel.**
   - **Recommended:** two stacked sections: this chat (Activity, Changes, Todos, Usage) above the project (Files, Git, Search), each foldable and resizable (§5).
   - The alternatives: one tab row with a [Chat · Project] switch; or an icon rail on the right edge with badges, like JetBrains (the always-visible right dock that was removed earlier).
3. **Git with several repositories.**
   - **Recommended:** a list of all repositories in the panel's Git view, each expanding into its changes, and each repository's full view opening as its own tab (§6).
   - The alternative: one repository at a time, picked at the top of the Git view.

Recommended here, with the alternatives in the sections:
- file tabs per project (§2.2);
- no splits (the user's answer);
- the header row removed (the user's answer);
- compact tabs with the sizes of §3.2;
- the overlay panel under 1100 px.

## 14. Mapping to the code, and phase B

### 14.1 Registries (`stores/ui.svelte.ts`, `ViewEntry`)

| Registry | Ids | Registered by |
|---|---|---|
| `CENTER_TAB_KINDS` | `chat`, `file`, `preview`, `diff`, `review`, `repo`, `browser` | W3-13 (`chat`), W3-14, W3-06b, W4-03, W4-04, W4-08b |
| `CONTEXT_VIEWS` (replaces `PANEL_TABS`; each entry gets `scope: 'chat' \| 'project'`) | chat: `activity`, `changes`, `todos`, `plan`, `usage`, `folders`, `extensions`; project: `files`, `git`, `search` | today's six (W3-01a's `activity` included), W3-02a, W3-14, W4-04, W4-05 |
| `BOTTOM_PANELS` (landed with W3-15: `stores/ui.svelte.ts` plus `components/layout/bottom-panels.ts`) | `terminal` (merged), `problems`, `output` | W3-15, W4-10, W4-11 |
| `HEADER_BADGES`, `HEADER_MENU_ITEMS` (names kept) | as today, rendered by the chat tab | W2-11, W3-03, W3-04, W3-08 |
| `PALETTE_ACTIONS` (new) | layout commands first | W3-13, then the IDE packages |

`SIDEBAR_VIEWS` from phase A is dropped. `PANEL_TAB_VIEWS` and `PANEL_TAB_SHOWN` become `CONTEXT_VIEW_VIEWS` and `CONTEXT_VIEW_SHOWN`; the existing tab components keep their props (`session`, `cwd`), and project views get `project` too.

### 14.2 Who owns what

| Area | Phase B change |
|---|---|
| `AppShell.svelte` | `TitleBar`, then the sidebar (unchanged), the centre (`CenterArea` plus `BottomPanel`) and the context panel. |
| `TitleBar.svelte` | The breadcrumb and the search pill go. `TabStrip` (compact), the drag spacer, the search icon, the badges, the panel toggle and the window controls. |
| `components/layout/` | New: `TabStrip`, `Tab`, `ChatTab`, `CenterArea` (one pane), `ContextPanel` (two sections, divider, width), `PanelTabs` (the slim underlined tabs). `BottomPanel` exists (W3-15); its strip already has the A2 sizes. |
| `stores/layout.svelte.ts` (new) | Per project: tabs, the active tab, the preview tab, the most-recent order, the closed stack, the panel's folds, share and open views, and the bottom panel. The panel's width, once for the window. An `open({ kind, path, line, keep })` call that path links, Files, Git and search results all use. |
| `lib/workspace/links.ts` (new; W3-06b fills in the rows) | Path detection and resolution (§7), through W3-06a's guard. |
| `ChatView.svelte` | Loses `ChatHeader` and `ChatPanel`. Its Esc acts only while its tab is on screen. |
| `chat/ChatHeader.svelte` | Removed; its parts move into `ChatTab`. |
| `chat/ChatPanel.svelte` | Replaced by `ContextPanel`; its tab views move unchanged. |
| `Sidebar.svelte` | Unchanged, except "Search" becomes "Search chats". |
| `lib/keys.ts` and its test | The §11 table; Alt allowed for Ctrl+Alt+B only. |
| `lib/workspace/{ports,ipc}.ts`, `lib/dev/mocks/workspace.ts`, `lib/i18n/en/layout.ts` | Skeletons, as in the spec. |
| `lib/dev/ide/` and the `ide-*` scenarios | Deleted; real `layout-*` scenarios replace them. |

Tabs off screen stay mounted (hidden), so the chat keeps its scroll and draft.

### 14.3 Accept changes for phase B

- With only the chat tab open, the conversation and the composer render as today, the title bar shows the compact chat tab, and the header row is gone (checked against picture 1).
- The tab sizes match §3.2 (a ui-snapshot DOM check of heights and font sizes).
- Every header action works from the chat tab.
- Drag works on free strip space and the left zone, never on a tab; the spacer is at least 56 px at 900 px.
- A path in a tool row and one in text each open a preview tab at the right line. A path outside the roots stays text.
- The context panel:
  - its folds, divider share and project views are kept per project;
  - its width is kept for the window;
  - the overlay appears under 1100 px.
- Esc in a file tab never interrupts the chat.
- The chat tab cannot be closed (Ctrl+W, a middle click, Close others).
- The tab sets survive a restart (dev mocks).
- The key-collision test passes, and no new IPC command is added.

## 15. Earlier deviations from the W3-13 spec (phase A, still valid)

- The tab strip lives in the title bar (the user's input). The spec's "hide the strip while only the chat tab exists" no longer applies.
- The mock is a dev mock in the app rather than static HTML in `spikes/ide-layout-mock/`, as the lead asked. `scripts/check-dev-mocks.mjs` checks the production build.
- The phase B Accept line "chat-alone snapshot unchanged" is replaced by §14.3.
- No editor groups and no splits (A2), so `paneforge` is not needed.
