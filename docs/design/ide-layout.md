# IDE layout: the chat as the default tab, the title bar as the tab strip

Date: 2026-11-24. Status: proposal (W3-13 phase A) for the user's review. Nothing here is built; phase B starts after the user's yes or changes.

Inputs:
- [ide-program.md](ide-program.md) W3-13 (the spec and its seven questions), the vision check §1, U4 (§5);
- [ui-v2.md](ui-v2.md) (the visual system and today's layout);
- [ux-patterns.md](../research/discovery-2026-11-22/ux-patterns.md) §1.6, §2, §6, §7;
- [roadmap.md](../research/discovery-2026-11-22/roadmap.md) §2.2 (the AppShell hotspot);
- the code at `f1effe0`: `AppShell.svelte`, `TitleBar.svelte`, `Sidebar.svelte`, `ChatView.svelte`, `chat/ChatHeader.svelte`, `chat/ChatPanel.svelte`, `stores/ui.svelte.ts` (`PANEL_TABS`, `ViewEntry`), the slots in `components/*/slots.ts`, `lib/keys.ts`;
- Tauri 2.12.7's drag script (`tauri/src/window/scripts/drag.js`) for the title-bar drag rules.

The user's words:
- U4: "в основном был agentic window, но чтобы я мог открывать и файлы и тд… табы, где чат с агентом будет дефолтным табом, а всё остальное это как в вс коде… нужно подумать". Mainly an agentic window that can also open files; tabs, where the chat with the agent is the default tab and everything else works like VS Code.
- The same day, after looking at the shell: "верхнюю часть с поиском и с бредкрамбсами нужно убрать и вместо неё в титлбар установить чат, в будущем когда IDE будет готова я хочу чтобы там были табы". Remove the top part with the search box and the breadcrumbs, put the chat into the title bar, and later the tabs go there.

## 0. Summary

1. **The title bar is the window's one tab strip.**
   - The breadcrumb and the search box leave the title bar.
   - The chat is its first tab: pinned, never closed, with the chat's state icon and title.
   - Files, diffs, the git log, previews and the browser open as tabs beside it, browser-style.
   - The left zone (sidebar toggle, brand, `DEV`), the badges, the panel toggle and the window controls stay where they are. Search becomes a small icon (Ctrl+K).
2. **The chat header row goes away.**
   - The title and state move into the chat tab.
   - Model, mode, effort and account are already composer chips.
   - Session details and the chat menu (Rename, Stop, worktree items) open from the chat tab.
   - The conversation gains 52 px of height.
3. **One chat tab per project.**
   - The pinned chat tab shows the chat selected in the sidebar, so the sidebar stays the chat navigator, as today.
   - "Open in new tab" keeps another chat as its own tab.
   - Tabs belong to the project: switching chats inside a project keeps the file tabs; switching projects swaps the whole set.
4. **Splits are a joined pair of tabs.** Two tabs can sit side by side (the chat and a file, or two files). The strip shows the pair joined, as Edge's split screen does. There are no per-group tab rows under the title bar.
5. **Sidebar views:** a segmented switch at the top of the sidebar: Chats, Files, Search, Git (later Run). There is no icon rail.
6. **The right panel** (Changes, Todos, Usage, Plan, Folders, and Activity from W3-01a) stays visible on file tabs. It always shows the current chat.
7. **The bottom panel** sits under the centre only: Terminal, Problems, Output. It is hidden at start, Ctrl+\` toggles it, and its height is kept per project.
8. **Agent edits:**
   - A neutral "changed by a chat" mark (a small bot glyph) on tabs, tree rows and git rows;
   - a change bar in the editor gutter;
   - a "Review N" link that opens W4-03's review tab;
   - the right panel's Changes tab is the queue's index.

Screenshots of every state are in §12. The three questions for the user are in §13.

## 1. Window anatomy

```
+------------------+-- title bar, 44 px, the drag region --------------------------------------------+
| [=] * DARDANUS   | (o Wire the PTY host... v) | session.rs [b] x | resize.rs | +  .....  (s)(i)[>] _ [] X |
+------------------+---------------------------------------------------+------------------------+
| Chats|Files|...  | editor toolbar 40 px: path, chat, Review 3        | Changes  Todos  Usage  |
|                  |                                                   |                        |
| sidebar view     | centre: the active tab, or a split pair           | right panel            |
| (264 px)         |                                                   | (the current chat's,   |
|                  +---------------------------------------------------+  340 px)               |
|                  | Terminal  Problems 2  Output       (bottom panel) |                        |
| [Work account]   | PS C:\src\dardanus> _                             |                        |
+------------------+---------------------------------------------------+------------------------+

(o ... v) the pinned chat tab: state icon, title, menu     [b] the agent mark     x close
.....     the free drag gap, at least 56 px                (s) search  (i) Inbox  [>] right panel
```

- The title bar keeps its 44 px. Its left zone stays as wide as the sidebar while the sidebar is open, so the sidebar still reads as one column from top to bottom (ui-v2 §2.1). The strip starts where the centre starts.
- The sidebar keeps 264 px; its view switch is a 40 px row at its top.
- The centre shows one tab, or two side by side (§4).
- The right panel keeps 340 px (290 px under 1280 px) and runs the full height under the title bar. Its tab row becomes 40 px, the same as the editor toolbar and the sidebar's view switch, so the lines meet across the window.
- The bottom panel opens under the centre only. The sidebar and the right panel keep their full height, as in VS Code's default.

## 2. Tabs

### 2.1 Tab kinds

A tab kind is a registry entry (`CENTER_TAB_KINDS`, §11). Each owning work package registers its kind.

| Kind | Owner | Icon | Closable | Notes |
|---|---|---|---|---|
| `chat` | W3-13 | the chat's state icon (`StateIcon`, as in the sidebar) | the first one never; extra chat tabs yes | first in the strip; title = the chat's title |
| `file` | W3-14 | file type glyph | yes | preview (italic, replaced by the next preview) or pinned; dirty dot; agent mark |
| `preview` | W3-06b | type glyph | yes | images, media, Markdown, CSV, JSON, hex |
| `diff`, `review` | W4-03 | compare glyph | yes | working tree against HEAD; the review queue |
| `git` | W4-04 | graph glyph | yes | the log |
| `browser` | W4-08b | globe | yes | per chat (ux-patterns rec. 10) |

Tab look: the same pill as the right panel's tabs and the sidebar's view switch: 32 px high, 12.5 px medium, `bg-selected` for the active tab, `bg-hover` for the other tab of a split pair, and muted text for the rest. One tab language for the whole app.

On a file tab, the trailing slot shows:
- the agent mark (a small bot glyph) while a chat's change is not reviewed;
- then either the dirty dot (unsaved edits) or the close ×. The × shows on the active tab and on hover, as in VS Code.

### 2.2 Scope: tabs belong to the project

| Option | Behaviour | For | Against |
|---|---|---|---|
| **Project (recommended)** | Each project has its own tab set. Switching chats inside the project keeps the files; picking a chat in another project swaps the set and restores it later. | Files belong to a folder. Parallel chats in one repo share the open files. | Chats in worktrees work in another folder. Their file tabs show a branch glyph, and the tooltip names the root. |
| Chat | Each chat has its own files. | "The files of this task". | Switching chats loses your files; one file open under two chats means two buffers of one file. |
| Window | One set for everything. | Simple. | Files of project A stay open while you work in B. |

**Home** (New chat): the chat tab shows the home composer and is titled "New chat". The tab set is the project's chosen in the composer's project chip, or the last project's when none is chosen.

### 2.3 How several chats and several files coexist

| Option | What happens | For | Against |
|---|---|---|---|
| **A. One pinned chat tab per project (recommended)** | The first tab shows the chat selected in the sidebar; picking another chat swaps its content. "Open in new tab" (middle click, Ctrl+click or the row menu in the sidebar) keeps a chat as an extra, closable chat tab. | The sidebar stays the chat navigator, with live states and counts. The strip holds files plus the few chats you want beside them. The default window is today's. | Two ways to reach a chat: the sidebar, or a pinned extra tab. |
| B. Every chat is a tab (browser) | Opening a chat from the sidebar opens or focuses its tab. | One model, and Ctrl+Tab between chats. | Users run five or more chats, so files get pushed into "+N". Closing chat tabs becomes a chore. The sidebar and the strip duplicate each other. |
| C. Chats only in the sidebar, the strip for files | There are no chat tabs at all; the chat is a fixed area. | Very simple. | No chat in a split. It is not what U4 asked for ("the chat is the default tab"). |

Option A is VS Code's preview-tab idea applied to chats. The pinned chat tab is the "preview" slot for chats, and "Open in new tab" makes a chat permanent.

The sidebar's selection follows the chat of the active chat tab. When a file tab is active, the selection shows the chat in the pinned chat tab.

### 2.4 Overflow, order and restore

- Tabs keep their width until the strip is full:
  - the chat tab is up to 420 px while it is alone and 260 px beside others;
  - a file tab is up to 200 px.
- Then they shrink: the chat tab to 120 px and file tabs to 96 px.
- After that the last tabs move into a "+N" menu. The menu lists every tab, with the dirty and agent marks.
- Drag to reorder. The chat tab stays first, and extra chat tabs stay right after it.
- "+" after the strip opens a small menu: New chat (Ctrl+Shift+N), Open file (Ctrl+P), and later New browser tab.
- Ctrl+Shift+T reopens the last closed tab of the project.
- The tab set, the split, the sidebar view and the bottom panel's state are kept per project in the webview's storage, like the sidebar's expanded set (`dardanus.sidebar.expanded`). They are restored on start. Only relative paths, tab kinds and sizes are kept, capped. This is a window convenience, not a setting, and needs no IPC command.

## 3. The title bar as the tab strip

### 3.1 What goes, what stays

| Today (ui-v2 §2.1) | Proposed |
|---|---|
| Breadcrumb "project / chat" | Gone. The chat tab carries the title. The project is the sidebar's parent row, the chat tab's tooltip ("title · project · branch") and Session details. A file tab's path is in the editor toolbar. |
| Centred search pill "Search… Ctrl K" | Gone. A search icon button sits before the badges; Ctrl+K and Ctrl+Shift+P stay. The sidebar's Search row (palette in chat-search mode) stays, renamed "Search chats" so it is not confused with the Search view. |
| Left zone: sidebar toggle, mark, `DARDANUS`, `DEV` | Unchanged. |
| Badges (`TITLEBAR_BADGES`: bypass, policy, Inbox, Warnings) | Unchanged, right of the search icon. |
| Right-panel toggle | Unchanged. It shows while any chat is open, not only while the chat tab is active. |
| Window controls | Unchanged. |
| Dimming when the window loses focus | It applies to the brand and to the inactive tabs' text; the active tab stays readable. |

### 3.2 Drag region rules (Tauri 2.12.7)

Tauri's drag script walks up from the clicked element:
- A clickable element without its own `data-tauri-drag-region` blocks dragging. Clickable means `button`, `a`, `input` and similar, an element with `tabindex` other than -1, or an element with `role` button, tab, menuitem and similar.
- `"deep"` makes a whole subtree a drag region.
- `"false"` blocks dragging there and above.

The rules for phase B:
1. The header keeps `data-tauri-drag-region="deep"`.
2. Every tab is `role="tab"` (focusable), so a press on a tab never starts a window drag. Tab drag-to-reorder uses pointer events on the tab.
3. The tab list itself has no role in Tauri's list, so the gaps between tabs still drag the window. This is wanted: it is how Chrome behaves.
4. A spacer of at least 56 px sits after the strip and is never given to tabs. Overflow goes into "+N" first. The window can always be dragged, even with 30 tabs.
5. A double click on free strip space toggles maximize. A double click on a tab does nothing (it is not a drag region). Inline rename of the chat tab uses the tab menu or F2, not a double click.
6. The left zone stays draggable: its brand and `DEV` tag are not buttons in the drag sense. The `DEV` tag is a button today, for its tooltip, and keeps blocking.
7. Windows 11 snap layouts on the maximize button still do not appear (ui-v2 §6, unchanged).

The phase B check is a ui-snapshot DOM assertion:
- every element in the strip that can be clicked is a tab, a button or a menu trigger;
- the spacer is at least 56 px wide at 900 px.

A manual drag test on the free area and on a tab goes in the report.

### 3.3 The chat header row

Today the chat header (52 px) holds:
- the title (click to rename);
- a line with the project, account, model and mode that opens the Session popover;
- the header badges: worktree branch and bypass;
- the state pill;
- the ⋯ menu.

| Option | What it is | For | Against |
|---|---|---|---|
| **A. Fold it into the chat tab and the composer (recommended)** | The title and state go into the tab. Model, mode, effort and account are already composer chips. The details, badges and menu go onto the tab. | The user asked for less chrome on top: the chat gains 52 px, and nothing is shown twice (today the header line and the chips both show the model, mode and account). | The project name is no longer on screen while the sidebar is hidden (it is in the tab tooltip). The state pill's word ("Idle") becomes an icon with a tooltip. |
| B. A slim meta row (28 px) under the title bar | The header shrinks to one line: project · account · model · mode, the state pill and ⋯. | Nothing moves; low risk. | It keeps a second row the user asked to remove, and it repeats the composer chips. |
| C. Move only the meta into the composer chips | As A, but the title stays in a header row. | — | It keeps the row and duplicates the tab's title. |

Where each item goes under A:

| Today | Under A |
|---|---|
| Title; click to rename | The chat tab's label. Rename is in the tab menu or on F2 while the tab has focus, and edits inline in the tab. |
| State pill | The tab's state icon (working pulse, needs you, error, interrupted, new result, idle), with its name in the tooltip and `aria-label`. The composer's turn status line already says what runs. |
| Project | The sidebar (the chat sits under its project), the tab tooltip and Session details. |
| Account, model, mode | The composer chips (already there: `AccountChip`, model, mode, effort). |
| Session popover (`SessionDetails`) | "Session details…" in the chat tab's menu, anchored to the tab. |
| `HEADER_BADGES`: worktree branch, bypass | Small glyphs on the chat tab, before the menu chevron. The bypass mark also stays in the title bar's `TitleBarBypassBadge`. |
| ⋯ menu (`HEADER_MENU_ITEMS`: Rename, Stop, Open folder, Remove worktree) | The chat tab's menu: the chevron on the active chat tab, or a right click on any chat tab. |

The slot names `HEADER_BADGES` and `HEADER_MENU_ITEMS` stay, so the running work packages that register into them do not need a rebase. Only their renderer moves from `ChatHeader.svelte` to the chat tab.

## 4. Splits

With one tab strip in the title bar, VS Code's editor groups (each group with its own strip) would bring a second tab row back under the title bar. Proposed instead:

- **A split is a pair of tabs shown side by side.** Ctrl+\\ or "Open to the side" puts the active tab and the chosen one next to each other. The strip draws the pair joined in one outline, as Edge's split screen does.
- **The focused pane's tab** is the active one (`bg-selected`); the other tab of the pair is `bg-hover`.
- **Clicking a tab outside the pair** replaces the focused pane's tab. The pair stays, now joined with the new tab.
- **"Unsplit"** is in the pair's menu, or Ctrl+\\ again.
- **Any two kinds can pair:** chat and file (the common case), file and file, file and its Markdown preview (W4-02's Ctrl+Shift+V), or two chats (an extra chat tab beside the pinned one). The chat may sit on either side.
- **Left and right only** at first. Top and bottom are a later option. The bottom panel already covers "something under the editor".
- **The divider** is a `paneforge` 1.0.2 (MIT) resizer, 50/50 by default. The ratio is kept per project.

What this gives up: more than two panes and per-pane tab lists, which are VS Code's groups. If the user wants them later, groups can come back as a toggle with their own strips under the title bar (§13 Q3).

## 5. Sidebar views

| Option | For | Against |
|---|---|---|
| **A segmented switch at the top of the sidebar: Chats · Files · Search · Git (recommended)** | It keeps the agentic look and needs no icon rail. It uses the same tab pill as the right panel. It names the views in words. Run (W4-11) fits as a fifth segment. | It takes one 40 px row in the sidebar. A hidden sidebar hides the switch (the chords and the palette still work). |
| A VS Code activity bar (a 40 px icon rail left of the sidebar) | Familiar; visible while the sidebar is hidden; scales to many views. | It is extra chrome on every screen and reads as an editor first, not an agent window. It adds 40 px of width. |
| Files as a section under the projects tree | No switch. | The tree and the chats compete for one column; search and git still need a home. |

Each view:
- **Chats** is today's sidebar: New chat, Search chats, Projects with their chats, Background and Archived, and the account footer.
- **Files** (W3-14):
  - a root switcher (the chat's folder, the project, its worktrees);
  - New file, New folder and Collapse all as icons;
  - a lazy tree with indent guides; ignored entries dimmed;
  - per row: the agent mark and the git letter (M, A, U) in muted text, never colour alone;
  - the active file's row selected.
- **Search** (W4-05): find and replace in files.
- **Git** (W4-04):
  - the branch switcher, a commit box and Commit;
  - the Changes and Staged lists, with the agent mark and the status letter;
  - a click on a file opens a diff tab.
- The account footer ("Default for new chats") stays in every view, so the column does not jump.

## 6. Right panel

- **Tabs:** Changes, Todos, Usage, Plan, Folders, and Activity when W3-01a lands (`PANEL_TABS`, unchanged).
- **It belongs to the current chat:** the chat of the most recently focused chat tab. It stays visible while a file tab is active, so the agent's changes and todos stay in view during editing.
  - The alternative is that it follows the chat tab and hides on file tabs. That is calmer, but the user loses the agent's progress exactly when reviewing its files.
- **It moves out of `ChatView` into the shell** (`AppShell`), beside the centre. Its tab row becomes 40 px.

## 7. Bottom panel

- **Tabs:** Terminal (W3-15), Problems (W4-10), Output (W4-11): `BOTTOM_PANELS`, the same tab pill.
- **Hidden at start.** Ctrl+\` toggles it with the terminal in front.
- **Height** 264 px by default and kept per project, capped at 50% of the centre's height in short windows. Maximize fills the centre.
- **It sits under the centre only;** the composer of a chat tab stays above it.
- **Terminal actions:** the instance picker ("pwsh · dardanus"), New, Split, Kill, Maximize, Hide.
- **It never shows a chat** (U3): only the user's own shells.

## 8. Agent edits

- **The mark.** A neutral bot glyph (lucide `bot`, no vendor mark; C6) means "a chat changed this and nobody reviewed it". It appears on:
  - file tabs;
  - tree rows;
  - git rows;
  - the git log's "Uncommitted changes" row, with the chat's title.

  Its tooltip and `aria-label` name the chat ("Changed by chat 'Wire the PTY host…'"), so it never relies on the glyph alone. A file changed by two chats lists both.
- **In the editor** (W3-14, W4-03):
  - a 3 px change bar in the gutter on the lines the chat wrote since the last review (white at 70%; colour stays for state);
  - in the toolbar: the chat's title, "· 2 min ago" and "Review N".
  - A clean buffer reloads quietly (W3-14). A dirty one gets W3-14's banner with Keep mine, Take disk and Compare.
- **Dirty** is the dot that replaces the close button. The footer says "Unsaved · autosave in 1 s" (L11).
- **The review queue** (W4-03):
  - The right panel's Changes tab is the index: this chat's files with +/−, unreviewed first.
  - "Review N" in the editor, or "Review all" in Changes, opens a `review` tab beside the chat. It shows hunks file by file with Keep and Revert per hunk; Revert asks first.
  - Line comments become composer chips. Nothing is sent until the user sends (C4).
  - Reviewing clears the marks.
- **Follow the agent** (W4-03, opt-in): the preview tab follows the file the agent edits. It never moves focus out of the composer.
- **Not offered:**
  - automatic review;
  - anything that answers the agent or writes to the chat;
  - "move to another account" anywhere (C5).

## 9. Narrow windows

The window's minimum is 900 × 560.

| Width | Behaviour |
|---|---|
| ≥ 1280 px | Everything docked: the sidebar (264), the centre, the right panel (340). |
| 1100–1279 px | The right panel narrows to 290 px (today's breakpoint). |
| < 1100 px | The right panel floats over the centre as a card under the title bar (8 px inset, a strong hairline, the popover shadow). The title-bar toggle opens it; Esc or the toggle closes it. The chat keeps its full width underneath. |
| A split under 2 × 380 px | The pair stays in the layout but only the focused pane shows. The joined pair in the strip switches panes; Ctrl+Shift+1 and Ctrl+Shift+2 too. Widening the window shows both again. |
| The strip | The chat tab shrinks to 120 px and file tabs to 96 px, then tabs move into "+N". The 56 px drag gap stays. |
| The sidebar | It stays docked until the user hides it (Ctrl+B). The layout never hides it on its own (ux-patterns: layout churn). |
| The bottom panel | At most 50% of the centre's height. |

## 10. Keyboard

Checked against `lib/keys.ts` and `lib/chat/composer.ts` at `f1effe0`. "Shell" means a shell terminal in the bottom panel has focus. There, every key goes to the shell except those marked yes (brief §8.7).

| Chord | Action | In a shell | Notes |
|---|---|---|---|
| Ctrl+K, Ctrl+Shift+P | Palette | Ctrl+Shift+P only | Unchanged; the title-bar search icon opens it too. |
| Ctrl+, / Ctrl+B / Ctrl+Shift+N | Settings / sidebar / new chat | Ctrl+Shift+N only | Unchanged. |
| Ctrl+Shift+A | Chats view | yes | New; free today. |
| Ctrl+Shift+E | Files view | yes | W6-02 planned it for an effort menu. This table wins, so W6-02 picks another chord. |
| Ctrl+Shift+F, Ctrl+Shift+G | Search view, Git view | yes | |
| Ctrl+P | Quick open (W4-05) | no | Also stops the webview's print. |
| Ctrl+\` | Toggle the bottom panel (Terminal) | **yes** | The one Ctrl chord that acts inside a shell (`Backquote` code, so it works on a Russian layout too). |
| Ctrl+Tab, Ctrl+Shift+Tab | Next / previous tab, most recent first | yes | |
| Ctrl+PageDown, Ctrl+PageUp | Next / previous tab in strip order | yes | |
| Ctrl+1 | The pinned chat tab | no | |
| Ctrl+2 … Ctrl+9 | Tab 2 … 9 | no | The browser habit. |
| Ctrl+W, Ctrl+F4 | Close the tab | no | Never the pinned chat tab. Ctrl+W stays the shell's. |
| Ctrl+Shift+T | Reopen the last closed tab | yes | |
| Ctrl+\\ | Split: the active tab and the next one side by side; again to unsplit | no | |
| Ctrl+Shift+1, Ctrl+Shift+2 | Focus the left / right pane | yes | Brief §8.7's reserved split-focus chords. |
| Ctrl+S | Save (W3-14) | no | In a chat tab it does nothing, which also stops the webview's "save page". |
| F2 | Rename: the chat tab when it has focus, a tree row in Files | no | |
| Ctrl+Shift+V | Markdown preview to the side (W4-02) | no | Only while a Markdown editor has focus; replaces Ctrl+K V. |
| Ctrl+J | Not used | — | The composer's newline. |
| Ctrl+Shift+M | Not used here | — | Reserved for W6-02's mode menu; Problems has no default chord (the panel tab or the palette). |
| Esc | Unchanged | — | It interrupts a running turn only from the visible chat tab (§11.2). |

The collision test covers:
- every chord against the composer's keys (Enter, Shift+Enter, Ctrl+J, Esc, Shift+Tab);
- shell focus (only the "yes" rows act);
- editor focus: CodeMirror keeps Ctrl+F, Ctrl+H, Ctrl+D, Alt+arrows and Ctrl+/.

All chords stay configurable (brief §8.7).

WebView2's own accelerators (print, save page, find) are stopped by `preventDefault` in the window handler. Phase B checks whether Tauri can turn them off in the webview itself (guess).

## 11. Mapping to the code, and phase B

### 11.1 Registries (`stores/ui.svelte.ts`, `ViewEntry` like `PANEL_TABS`)

| Registry | Ids | View map | Registered by |
|---|---|---|---|
| `CENTER_TAB_KINDS` | `chat`, `file`, `preview`, `diff`, `review`, `git`, `browser` | `components/layout/tabKinds.ts`: component, icon, `pinned`, `closable`, `title(tab)` | W3-13 (`chat`), W3-14, W3-06b, W4-03, W4-04, W4-08b |
| `SIDEBAR_VIEWS` | `chats`, `files`, `search`, `git`, `run` | `components/layout/sidebarViews.ts` | W3-13 (`chats`), W3-14, W4-05, W4-04, W4-11 |
| `BOTTOM_PANELS` | `terminal`, `problems`, `output` | `components/layout/bottomPanels.ts` | W3-15, W4-10, W4-11 |
| `HEADER_BADGES`, `HEADER_MENU_ITEMS` (names kept) | as today | rendered by the chat tab | W2-11, W3-03, later WPs |
| `PALETTE_ACTIONS` (new) | layout commands first | `CommandPalette.svelte` reads it | W3-13 (views, tabs, split, panel), then W3-14 onward |

Each registry gets the existing tests: unique ids, every id has a view, and the chat kind exists and is pinned.

### 11.2 Who owns what

| Area | Phase B change |
|---|---|
| `AppShell.svelte` (only W3-13 edits it) | `TitleBar`, then a row with the sidebar column (`SidebarViews`), the centre (`CenterArea` plus `BottomPanel`) and the right panel (`ChatPanel` moved here). |
| `TitleBar.svelte` | The breadcrumb and the search pill go. `TabStrip` goes in the main zone, then the drag spacer, the search icon, the badges, the panel toggle and the window controls. |
| `components/layout/` (new) | `TabStrip`, `Tab`, `ChatTab` (state icon, title, inline rename, badges, menu, Session details), `CenterArea` (one pane or a pair, `paneforge`), `SidebarViews` with `ViewSwitch`, `BottomPanel`. |
| `stores/layout.svelte.ts` (new) | Per project: tabs, the preview tab, the pair and the focused pane, the most-recent order, the closed stack, the sidebar view, and the bottom panel (open, tab, height). Kept in the webview's storage and restored on start. |
| `ChatView.svelte` | Loses `ChatHeader` and `ChatPanel` (a few lines). Its window-level Esc (interrupt) acts only while its tab is on screen and focus is not in another pane. Otherwise Esc in an editor would interrupt a hidden chat. |
| `chat/ChatHeader.svelte` | Removed. Its parts move into `ChatTab` (§3.3). |
| `Sidebar.svelte` | Becomes the Chats view (its `aside` moves into `SidebarViews`). "Search" is renamed "Search chats". |
| `chat/ChatPanel.svelte` | Its tab row becomes 40 px. |
| `lib/keys.ts` and its test | The §10 key table, with a collision test (composer focus, shell-terminal focus). |
| `lib/workspace/{ports,ipc}.ts`, `lib/dev/mocks/workspace.ts`, `lib/i18n/en/layout.ts` | Skeletons, as in the spec. |
| `apps/desktop/package.json` | `paneforge` 1.0.2. |
| `lib/dev/ide/` and the `ide-*` ui-snapshot scenarios | Deleted. Real scenarios replace them (`layout-*`). |

Tabs that are not on screen stay mounted: hidden, not destroyed. The chat keeps its scroll position, measured rows and draft, and an editor keeps its state.

Running packages this touches:
- W3-15 registers the Terminal panel and Ctrl+\` (two lines, as planned).
- W3-01a's Activity tab goes into `PANEL_TABS`, unchanged.
- Chat WPs that edit `ChatHeader.svelte` move their change into `ChatTab` or keep registering through the slots.
- The ui-snapshot scenarios that click the header (`chat-menu`, `chat-rename`, `chat-stopped` and similar) switch to the chat tab.

### 11.3 Accept changes for phase B

The W3-13 spec's Accept list says "with only the chat tab open, the ui-snapshot of today's chat scenarios is unchanged". That cannot hold, because the user asked for the title bar and the header to change. Proposed instead:
- With only the chat tab open, the conversation column and the composer render as today (the same rows, widths and chips). The title bar shows the chat tab and no breadcrumb or search pill. The header row is gone. This is checked against `docs/design/ide-layout/1-chat.png`.
- Every header action works from the chat tab: rename, stop, session details, worktree items, bypass and branch marks.
- Drag: a press on free strip space or the left zone moves the window; a press on a tab never does; a double click on free space maximizes; the spacer is at least 56 px at 900 px.
- Esc in a file tab never interrupts the chat.
- The rest as in the spec:
  - the chat tab cannot be closed by Ctrl+W, a middle click or Close others;
  - a pair, a moved tab and the same layout after a restart, in a dev-mock run;
  - the key-collision test passes;
  - no new IPC command.

## 12. Mock screenshots

The mock is static and dev only:
- it lives in `apps/desktop/src/lib/dev/ide/`;
- it loads behind `?devMocks=demo,open:m1,ide:<scene>` in debug builds;
- the real `Sidebar`, `ChatView` (header hidden) and `ChatPanel` render inside it around the demo chat;
- the tabs, editor, tree, git, diff and terminal are pictures from fake data.

It is captured with `node scripts/ui-snapshot.mjs --launch=http://127.0.0.1:<vite>/ --scenario=ide-chat,ide-files,ide-split,ide-terminal,ide-narrow,ide-git`. It is not functional.

| # | State | Screenshot |
|---|---|---|
| 1 | The chat alone: its tab in the title bar, no breadcrumb, no search box, no header row; the conversation as today | ![1](ide-layout/1-chat.png) |
| 2 | The chat plus two file tabs (one a preview) and a diff tab; the Files view; the right panel kept; the agent mark, change bars and "Review 3" | ![2](ide-layout/2-files.png) |
| 3 | A split: the chat and `session.rs` side by side, joined in the strip; the editor pane focused and dirty | ![3](ide-layout/3-split.png) |
| 4 | The bottom panel with a shell terminal under the centre; Problems counts 2 | ![4](ide-layout/4-terminal.png) |
| 5 | 900 × 560: tabs overflow into "+2"; the right panel floats over the chat | ![5](ide-layout/5-narrow.png) |
| 6 | The Git view and the git log as a tab, with the uncommitted changes and their chat | ![6](ide-layout/6-git.png) |

The mock's limits:
- the title bar's tabs do not react;
- the editor is not CodeMirror;
- the Chats view's Search row keeps today's label ("Search", not yet "Search chats");
- the panel toggle, the sidebar and the chat are the real ones.

## 13. Open questions for the user

1. **Chat tabs.**
   - **Recommended:** one pinned chat tab that shows the chat picked in the sidebar, plus "Open in new tab" when you want a second chat kept beside it (§2.3 A).
   - The alternative: every chat you open becomes its own tab, as in a browser.
2. **The chat header row.**
   - **Recommended:** remove it. The title and state go into the chat tab; model, mode and account are already the composer chips; details and the chat menu open from the tab (§3.3 A).
   - The alternative: keep a slim 28 px line under the title bar with the project, account, model, mode, state and ⋯.
3. **Splits with one tab strip in the title bar.**
   - **Recommended:** two panes side by side, joined in the strip like Edge's split screen (§4).
   - The alternative: VS Code editor groups, any number, each with its own tab row under the title bar. That brings a second row of tabs back.

Decided here, with the alternatives recorded:
- the segmented sidebar switch rather than an activity bar (§5);
- the right panel stays on file tabs (§6);
- the bottom panel sits under the centre only (§7);
- tabs belong to the project (§2.2);
- the overlay right panel under 1100 px (§9).

## 14. Deviations from the W3-13 spec

- **The tab strip moved into the title bar,** following the user's input of 2026-11-24. The spec's question 5 ("hide the strip while only the chat tab exists") no longer applies: the chat tab is always in the title bar, because it replaces the header. The spec's editor groups with split right and down become the pair of §4.
- **The mock is a dev mock in the app, not static HTML in `spikes/ide-layout-mock/`,** as the lead asked. It renders through the real shell. A production build carries none of it: `AppShell` loads it only inside `if (import.meta.env.DEV)`, and `scripts/check-dev-mocks.mjs` checks the build.
- **The phase B Accept line "chat-alone snapshot unchanged" is replaced** by the narrower check in §11.3.
- **The key table adds** Ctrl+Shift+A (Chats view), Ctrl+2…9, Ctrl+Shift+T, F2 and Ctrl+Shift+1/2. It drops nothing. W6-02 has to move its planned effort-menu chord off Ctrl+Shift+E.
