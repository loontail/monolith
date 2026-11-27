# Redesign: shell

**After the quality round** (2026-11-27): what the code does differently on purpose is written into the sections. Lines that name Codex, another provider or `providers_list` describe nothing that is built (plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)): the one program is Claude Code (`cli_status`). Lines that name a migration or old data are void (R20, [ADR 0036](../../adr/0036-no-migrations-while-in-development.md)). The terminal panel and the Git tab's Diff and Blame load on their first use, not at start (qa-perf).

Area: title bar, tab strip, + menu, side bar, Inbox, right-panel frame and header buttons, terminal panel, layout stores, keys, Search (with the commands), notices, window states, first start, dev mocks, ui-snapshot tooling.

Screens: `work`, `plus`, `plusf`, `plusg`, `tabs`, `bare`, `inbox`, `term`; frame only: `new`, `files`.

Sources: the design reference (a folder outside the repository: `index.html`, `screens/`, `html/`, `mock.css`, `tokens.json`, `icons.json`, `prototype.html`) and the code of branch `rebrand` at 8b2c270 plus the staged rename. Paths below are relative to `apps/desktop/src/` unless they start with `crates/`, `scripts/`, `docs/` or `src-tauri/` (= `apps/desktop/src-tauri/`). Colours are token names of the reference (`ground`, `side`, `card`, `selected`, `line`, `lineStrong`, `text`, `textNav`, `textMuted`, `textFaint`, `hover`, `primary`, `onPrimary`, `attentionText`, `attentionFill`, `onAttention`, `okText`, `okFill`, `errorText`); the design-system package gives them CSS names. `DS` = design-system area. Sizes are CSS px at 1440 x 900; a reference PNG is 1442 x 902, because the mock draws a 1 px window border: subtract (1,1).

Text: 13.5/20.25 px weight 400, 600 where "bold" is said, 12.5 px in small buttons, nothing under 12 px. Three dots in quoted words stand for the one character used in the strings today. Icon names are keys of `icons.json` (24 px box, 1.6 px stroke, round ends), drawn at the given size. Focus: 2 px `primary` outline, offset 1. Layers are `design-system.md` 2.7 (`z-bar` 20, `z-float` 30 for the floating panel, `z-dialog` 50, `z-pop` 60, `z-notice` 70, `z-tip` 80); its primitives carry the sizes repeated here (`Bar`, `NavRow`, `PanelButton`, `CountBadge`, `StateMark`, `NoticeCard`, `ResizeHandle`, `Menu`, `Popover`, `Dialog`, `CardList`).

Aligned with the sibling specs that existed when this one was closed (`design-system.md`, `agents-inbox.md`, `browser.md`, `git.md`, `git-profiles.md`, `context-tools.md`, `providers-codex.md`). Where they touch this area, the ruling is in 7.1; the Inbox page, the tray, "Open when Windows starts" and the quit flow are built there, the frame around them here.

---

## 1. Current state

### 1.1 Files and responsibility

| File (LOC) | Responsibility today | Fate |
|---|---|---|
| `components/AppShell.svelte` (257) | Window: title bar, side bar, centre, bottom panel, context panel, status bar, 20 dialogs; global keys; theme; badge; startup reads; follows the sidebar's chat into the tab set | Rewrite |
| `components/TitleBar.svelte` (124) | Brand zone (caps "MONOLITH", DEV tag), TabStrip, + (always a new chat), search icon, badges slot, panel toggle, window controls; `data-tauri-drag-region="deep"` | Rewrite |
| `components/titlebar/slots.ts` (19) | `TITLEBAR_BADGES`: bypass, background, inbox, warnings | Remove |
| `components/WindowControls.svelte` (73) | 46 px min, max/restore, close | Restyle (44 px) |
| `components/layout/TabStrip.svelte` (350) | The project's tab set: preview italics, dirty dot, agent mark, favicon, identity dot, drag reorder, "+N" menu, context menu | Rewrite |
| `components/layout/ChatTab.svelte` (216) | Chat tab with rename, header badges, the 13-item chat menu, session details | Remove (chat header takes its parts) |
| `components/layout/CenterArea.svelte` (33), `ChatTabView.svelte` (21), `tab-kinds.ts` (35) | Mounts the active tab; chat tabs stay mounted; `CENTER_TAB_VIEWS` | Rewrite |
| `components/layout/ContextPanel.svelte` (253), `PanelTabs.svelte` (81), `project-views.ts` (45) | Two stacked sections (chat tabs above project views), folds, divider, width, overlay < 1100 | Remove |
| `components/layout/BottomPanel.svelte` (129), `bottom-panels.ts` (32) | Region under the centre, views `terminal` and `problems`, resize, maximize, height per project | Remove (terminal panel takes over) |
| `components/Sidebar.svelte` (127), `SidebarItem.svelte` (41), `ProjectRow.svelte` (236), `ChatRow.svelte` (149) | New chat, Search chats, projects with chats, Background, Archived, account footer; hover menus | Rewrite |
| `components/sidebar/slots.ts` (89), `AccountAvatar` (26), `FailedCount` (18), `WaitingCount` (17), `WorkingCount` (31) | Chat-row slots and project counts | Remove |
| `components/StateIcon.svelte` (93) | Six states with icons | Replace by DS `StateMark` |
| `components/AccountMenu.svelte` (183) | Sidebar footer: accounts, "New chats use", Settings | Remove |
| `components/InboxButton.svelte` (129) | Title-bar popover with waiting cards | Remove (Inbox view) |
| `components/WarningsButton.svelte` (110) | Title-bar popover with startup, runtime and save problems | Replace (problem strip, About) |
| `components/StatusBar.svelte` (38), `components/statusbar/*` (441 in 8 files) | 22 px bar: accounts and limits, running, LSP, editor, policy, CLI | Remove |
| `components/CommandPalette.svelte` (332), `palette.ts` (90) | Ctrl+K: actions, filter tokens, projects, chat titles | Replace by Search |
| `components/workspace/QuickOpen.svelte` (333), `workspace/quickOpenState.svelte.ts` (13) | Ctrl+P dialog | Replace by `FilePicker` |
| `workspace/quickOpen.ts` (101) | Query language, recents, highlight segments | Keep |
| `components/Notices.svelte` (51), `notices/slots.ts` (10), `stores/notices.svelte.ts` (30) | Toasts bottom right, 6 s, at most 3; LSP prompt card | Rewrite, keep the store API |
| `components/activity/RunningPopover` (84), `RunningList` (255), `ProjectRunning` (19), `RunningChip` (59) | App-wide background work | Remove (Inbox, Agents) |
| `components/QuitDialog.svelte` (86) | Quit with running sessions | AI-4 (`agents-inbox.md` 2.7.2) |
| `components/RemoveProjectDialog.svelte` (44) | Remove a project | Moves to Settings, Projects |
| `components/SettingsDialog.svelte` (81) | Settings modal | Settings area |
| `components/Home.svelte` (86), `Composer.svelte` (239) | New-chat screen | Chat area; the frame is here |
| `components/terminal/TerminalPanel.svelte` (309), `ShellView.svelte` (131), `FindBar.svelte` (66) | Shell tabs with split, shells menu, find, clear, kill, maximize, tip | Rewrite, restyle, remove |
| `terminal/panel.svelte.ts` (301), `shells.ts` (131), `names.ts` (35), `folder.ts` (20), `keys.ts` (54), `theme.ts` (77), `controller.ts` (316), `input.ts` (172), `batch.ts`, `links.ts`, `osc52.ts` | Panel store, IPC port, labels, start folder, terminal keys, look, xterm host, input gate | Keep; edit store, names, keys, theme |
| `layout/tabs.ts` (306) | Pure model of a per-project tab set | Replace by `layout/strip.ts` |
| `stores/layout.svelte.ts` (282) | One tab set per project, panel folds and width, bottom height, all in localStorage | Rewrite |
| `stores/ui.svelte.ts` (230) | Sidebar open, palette, settings, open chat, composer project, panel tab, bottom panel, expanded, unseen; registries `SETTINGS_SECTIONS`, `PANEL_TABS`, `BOTTOM_PANELS`, `PROJECT_VIEWS`, `CENTER_TAB_KINDS` | Trim |
| `stores/window.svelte.ts` (68) | Maximized, focused, visible; min/max/close | Keep |
| `keys.ts` (113) | Fixed key table, `shortcutFor`, `SHORTCUT_KEYS` | Replace by the keymap |
| `chats.ts` (306) | Chat grouping, states, counts, account resolution | Edit |
| `attention/model.ts` (134), `stores/attention.svelte.ts` (140) | Inbox count, expiry, limits; toasts and badge | Edit the count |
| `dev/mocks/*` (10,601 in 42 files), `scripts/ui-snapshot.mjs` (3,609) | Dev mocks and about 490 snapshot scenarios in one file | Split |
| `src-tauri/src/window.rs` (420), `quit.rs` (132), `instance.rs` (164), `settings.rs` (268), `notifications.rs` (717), `shells/` (about 1,500) | Window, quit, single instance, setting whitelist, toasts and badge, shells | Edit `window`, `settings`, `shells`; `quit`, `instance`, `notifications` are AI-4's |

### 1.2 Stores and state

- Open chat: `ui.chatId` (null = home). `AppShell` copies it into `layout.followChat`, and `layout.use(project)` swaps the tab set (AppShell.svelte:119-128).
- localStorage keys: `monolith.layout.tabs.<project>`, `monolith.layout.panel.<project>`, `monolith.layout.bottom.<project>`, `monolith.layout.panelWidth`, `monolith.bottomPanel.height`, `monolith.sidebar.expanded`, `monolith.sidebar.unseen`, `monolith.terminal.tipSeen`, `monolith.quickOpen.recent`. Side bar and panel visibility are not stored.
- Project in view is computed in five places from `ui.composerProjectId` (AppShell:47, TitleBar:29, ContextPanel:27, CommandPalette:66, terminal/folder.ts:19), not from `composerProject()` that the composer shows (Composer:52). See bug B8.

### 1.3 IPC used by the shell

`app_info`, `list_profiles`, `list_sessions(true)`, `projects_list|add|rename|remove|reveal`, `pick_folder`, `settings_get|set`, `cli_status`, `runtime_status`, `interactions_open`, `session_attach_events`, `attention_notify`, `attention_badge`, event `attention-activated`, event `quit-requested` + `app_quit`, `open_logs_folder`, `shells_detect|list`, `shell_open|write|resize|close|attach`, `ws_roots`, `ws_quick_open`, the `browser_*` set (tabs), window plugin: start dragging, minimize, toggle maximize, close, is-maximized.

### 1.4 Tests that pin behaviour

`keys.test.ts` (121), `palette.test.ts` (81), `layout/tabs.test.ts` (183), `stores/layout.test.ts` (99), `components/layout/registries.test.ts` (63), `slots/slots.test.ts` (154), `components/sidebar/state.test.ts` (282), `chats.test.ts` (177), `stores/stores.test.ts` (289: NoticeStore, UiStore), `terminal/shells.test.ts` (554), `terminal/terminal.test.ts` (217), `activity/aggregates.test.ts` (475), `attention/attention.test.ts` (483), `attention/c5.test.ts` (154), `accounts/home.test.ts` (115), `accounts/c5.test.ts` (203), `c5.test.ts` (191; wants >= 23 scanned files), `components/chat/panel/tabs.test.ts` (34), `components/settings/sections.test.ts` (44), `workspace/refused.test.ts` (178), `sessions/approvals.test.ts` (imports `PANEL_TAB_SHOWN`), `components/chat/rows/rows.test.ts` (reads `layout/ChatTabView.svelte` as text), `browser/store.test.ts` (528; layout fake), `dev/mocks/registry.test.ts` (141), `i18n/*.test.ts`; Rust tests inside `settings.rs`, `quit.rs`, `instance.rs`, `shells/tests.rs`, `ipc/acl.rs` (the ACL list must equal `collect_commands!`).

---

## 2. Target

### 2.1 Window anatomy

```
+----------------------+-------------------------------------------------------------+
| [=] # Monolith       | (o chat) (Git: atlas) (session.rs x) +      ..drag..  [_] - [] x |  44
+----------------------+--------------------------------------+----------------------+
| + New chat           | header of the tab                 46 | panel header      46 |
| o Search      Ctrl K |                                      |                      |
| v Inbox            2 |  content of the tab                  |  panel body          |
| Projects           + |                                      |  392                 |
| v atlas              |                                      |                      |
|    o chat         P  +--------------------------------------+                      |
| > billing-api     o  | Terminal (PowerShell, atlas) +     x |                      |
| Settings             |                                  210 |                      |
+------- 272 ----------+--------------------------------------+----------------------+
```

- Root: column, `ground`. Title bar 44 px, then a row: side bar (272, if shown) and the content column (flex 1, `container: content / inline-size`).
- Content column: problem strip (only when there is a problem, 2.16), then a row: `main` (flex 1, column: centre, terminal panel) and the right panel (392 or the user's width).
- The line under the title bar belongs to the content: the 46 px header of the tab and of the panel draw `border-top` and `border-bottom` 1 px `line`. New chat and Inbox have no header and no line.
- Every header in a row is 46 px with both borders; the two headers sit on one line.

### 2.1a What each screen shows

| Screen | Strip | Side bar selection | Centre | Right | Terminal |
|---|---|---|---|---|---|
| `work` | chat (spinner, active), Git: atlas, + | the open chat | chat header 46 (title; account chip; chat menu; padding 0 12 0 22) and chat | Agents, "Stop all", spinner on its button, amber dot on Context | closed |
| `plus`, `plusf`, `plusg` | chat (active), Git: atlas, + on | the open chat | chat header with the four buttons, popover under + | closed | closed |
| `tabs` | chat, Git: atlas, session.rs, Sessions, Git: billing-api (active, x), + | none | Git tab (Git area) | never | closed |
| `bare` | chat (active), Git: atlas, + starting right after the brand | hidden | header starts at x 0 with padding-left 22; transcript centred in the whole window | closed | closed |
| `inbox` | chat, Git: atlas, Inbox (active, x), + | Inbox | 2.7, no header line | never | closed |
| `new` | chat, Git: atlas, New chat (active, x), + | New chat | 2.10, no header line | never | closed |
| `files` | chat (active), Git: atlas, + | the open chat | chat | Files (body: Files area) | closed |
| `term` | as `files` | the open chat | chat, shorter | Files, full height | 210 px under the centre only; its button `text` |
| `file` (other area) | chat (green dot), Git: atlas, session.rs (active, x), + | none | file header 46, padding-left 18 | Files | closed |

The chat row is selected only while its chat is on screen (the chat tab, or the browser beside the chat): on a file, Git or browser tab no row is selected.

### 2.2 Title bar (all screens)

| Part | Layout | Colours, words, icon |
|---|---|---|
| Bar | 44 high, flex, no border, `data-tauri-drag-region="deep"` | `ground` |
| Left block, side bar shown | width 272 incl. 1 px right border `line`, padding 0 12 0 8, gap 2, items centred | `side` |
| Left block, hidden (`bare`) | same padding, width of its content, no border | `ground` |
| Toggle | 30 x 30, radius 6, icon `left` 17 | `textMuted`, hover `hover` + `text`; `text` while shown; label and tooltip "Hide or show the sidebar" |
| Brand | padding-left 4, gap 9: mark 19, "Monolith" bold, letter-spacing -0.01em | `text`; opacity .5 while the window is not focused |
| Strip | padding-left 8, gap 3, items centred, min-width 0 | see 2.3 |
| Drag gap | flex 1, min-width 56, never given to tabs | |
| Terminal button | 30 x 30, icon `bottom` 17, directly before the window controls | `textMuted`; `text` while the panel is open; label "Terminal" |
| Window controls | three cells 44 x 44; icons `min` 14, `max` 13 (two offset squares when maximized, "Restore down"), `x` 14 | `textMuted`; hover `hover` + `text`; close hover #c42b1c with white (Windows convention, not drawn) |

Nothing else lives in the title bar: no search, Inbox, warnings, bypass or running badges, no DEV tag (About says "Debug build"). A double click on free space toggles maximize; tabs (`role="tab"`) and buttons never drag.

### 2.3 Tab strip (`work`, `tabs`, `bare`)

**One strip per window; each tab carries its project.**

| Kind | Id | Icon 15 px | Title | Closable | Project | Panel buttons |
|---|---|---|---|---|---|---|
| `chat` | `chat` | state mark (2.5) | the chat's title | never; first | the chat's | yes |
| `new` | `new` | `plus` | New chat | yes (no, when there is no chat) | composer's | no |
| `inbox` | `inbox` | `inbox` | Inbox | yes | none | no |
| `file` | `file:<base>\|<path>`, `file:untitled:<n>` | `file` | file name ("Untitled") | yes | yes | yes |
| `preview` (images, PDF, data...) | `preview:<base>\|<path>` | `file` | file name | yes | yes | yes |
| `doc` (read-only text of a chat, such as a plan) | `doc:<chat>:<name>` | `book` | "Plan" | yes | the chat's | yes |
| `git` | `git:<projectId>` | `git` | "Git: <project>" | yes | yes | no |
| `browser` | `browser:<uuid>` or `browser:<base>\|<path>` | `globe`; `file` for a local page; `eyeoff` for Private | page title, "New tab" while empty | yes | HTML file: yes; web page: none | no |

- Tab: height 30, padding 0 11, gap 8, radius 6, max-width 230, min-width 96 (chat 120), one line with ellipsis. Colours: `textMuted`; hover `text`; active `selected` + `text`. Font 13.5 in all states.
- Close mark (`TabClose`): 20 x 20 at right 5, top 5, radius 5, icon `x` 13, in the tab's colour; on the active tab (padding-right 29) and on hover of any closable tab (there on a `selected` ground so the title does not show through). Its hover: `hover` + `text`. It is for the pointer and has no name: the tab says that Delete closes it. Middle click and Delete (focused tab) close too.
- **Marks.** Chat tab: its state mark. Browser tab: amber dot in place of the icon while its page asks something, on screen or not, in the 12 px a chat tab's mark has. File tab with unsaved edits: an 8 px `text` dot where the close mark is, the mark on hover (extension: without it edits are lost unseen). Preview tabs (a single click in Files): italic title, replaced by the next preview, kept by a double click, an edit or Enter (extension, existing behaviour). No other marks: the agent mark, favicons, identity dots, "diff" and repository hints go.
- Two open file tabs with one name: the parent folder follows in `textFaint` ("lib.rs pty"). Extension.
- Tooltips: chat "<title>, <project>"; git and file the full path; browser the address; none for new and inbox.
- Titles of files, pages and chats are text only; C0/C1 and bidirectional controls are removed, 200 characters at most.

**Behaviour**
- The first tab is the chat that is open on the left. Picking a chat in the side bar, Inbox or Search shows it there and activates the tab; beside a page (`layout.split`, a browser tab active) the browser tab stays active and only the chat beside it changes. There are no other chat tabs ("Open in a new tab", middle click on a chat and `chat:<id>` tabs go).
- **The keys follow the tab on screen.** A chat picked in the side bar, New chat from its row or its key, and what Search opens take the keys: the composer, the card in its place or the one button of a chat that takes no message (Unarchive), a file's editor, else the tab in the strip (`components/shell/focus.ts`). Any other switch (a key, a command, Ctrl+W) hands them over only when they were in the view that gave way or on another tab of the strip; anywhere else they stay.
- New tabs are appended at the end; a preview replaces the preview in place. Opening something already open activates its tab (files by folder and path without case, Git by project).
- Closing the active tab goes to its left neighbour. Ctrl+Shift+T reopens the last closed (20 kept).
- **Temporary tabs.** New chat and Inbox appear at the end of the strip while they are on screen, active, with a close mark. Activating any other tab removes them; their drafts live in stores. Closing one returns to the tab that was active before it (the prototype jumps to the chat tab; the place the user came from is the natural meaning). New chat pressed while Inbox shows swaps the temporary tab and keeps the return place. Settings is never a tab.
- **No chat open** (first start, the chat was deleted or archived): the strip starts with "New chat" without a close mark instead of the chat tab.
- Order: drag a closable tab (6 px threshold, pointer events; Tauri swallows HTML5 drag). The chat tab stays first, a temporary tab last.
- Right click on a closable tab: Close, Close others, Close to the right; file tabs also Copy path.
- **Too many tabs:** tabs shrink to their minimum, then the strip scrolls (wheel, active tab into view) and a 30 x 30 button with icon `down` 15 ("All tabs") appears before the +. Its menu lists every tab with its icon. No number.
- At most 60 tabs: past that the least recent clean file or preview tab closes; a tab with unsaved edits, Git and browser tabs never close by themselves.
- A tab of a project that is removed closes (unsaved edits ask first).
- Roving tabindex: Left/Right move, Home/End, Enter or Space activates, Delete closes, Shift+F10 opens the menu. The close mark is no button: a `div role="tab"` is one control (a button in it would be a control in a control), so the mark is `aria-hidden`, never takes the focus, and the tab announces Delete (`aria-keyshortcuts`).

### 2.4 + menu (`plus`, `plusf`, `plusg`)

The + is a tab-shaped button after the last tab: 37 x 30, icon `plus` 15, label "Open"; `selected` + `text` while open. Popover: 6 px under the button, left edges aligned, kept 8 px inside the window (aligned right when it would not fit), radius 12, border 1 px `lineStrong`, ground `card`, padding 6, shadow `0 18px 50px rgb(0 0 0/45%)`; a DS popover, so it registers as an overlay and is seen over a page (7.1). Closes on Esc, a click outside and a second click on the +; focus returns to the +.

| Step | Width | Content |
|---|---|---|
| Root | 200 (122 high) | Rows 36 high, padding 6 10, gap 11, radius 6, icon 17 `textMuted`, hover `hover`: File (`file`, chevron 14 `textFaint`), Git (`git`, chevron), Browser (`globe`). With one project Git has no chevron and opens at once |
| File | 330 | Head 32 (padding 0 2, margin-bottom 4): back button 30 (padding 0 10 0 6, gap 8, chevron 14 turned left, "File" bold), spacer, project button (ghost small: 26, 12.5/500, `textMuted`, name + `down` 12). Field 34 (margin 0 2 6, ground `ground`, border `lineStrong`, radius 8, padding 0 11, gap 9, icon `search` 14, placeholder "Find a file", focused). Rows 36: icon `file` 16, name, folder in `textFaint`, matched letters bold. Last: "New file" (`plus` 16, `textMuted`) under a 1 px `line` (margin-top 6, padding-top 11) |
| Project of File | 330 | Head "Project" (back to File), a row per project with `folder` 17 |
| Git | 250 | Head "Git", a row per project with `folder` 17 |

- File: typing searches the project's index (`ws_quick_open`, 50 rows, list at most 8 rows high, scrolls). With an empty field: this project's open files by recency, then earlier picks, 8 at most; none: the root's own files. `name:42` opens at a line; `:42` and `@name` act on the file on screen (kept from quick open, no hints). Text opens as a kept file tab, other kinds in their viewer, an HTML file in the browser, offline (`browser.openFile`).
- "New file" opens an unsaved file tab of the project, named after the typed text when no file matches, else "Untitled" (the Files area owns the untitled document and its Save as).
- The preset project is the project in view; its folder is the chat's worktree when that chat runs in one.
- Browser opens an empty browser tab at once. New chat is not in this menu.
- Keys: Up/Down (wraps, also from the field), Enter opens, Right or Enter enters a step, Left or Backspace in an empty field goes back, Esc closes all.
- States: no projects: the second step says "No projects yet" with the button Add project; index still walking: rows so far, then a 30 px row "Looking for files..." with a spinner; no match: "No file matches" above New file; folder missing or refused: the Files area's reason sentence and "Try again".

### 2.5 Side bar (all screens)

272 wide incl. 1 px right border `line`, ground `side`, padding 4 8 8, column, gap 1. Fixed width. Hidden and shown from the title bar or Ctrl+B; remembered.

| Part | Layout | Details |
|---|---|---|
| Row | 255 x 30, padding 0 10, gap 9, radius 6 | `textNav`, icon 16 `textMuted`; hover `hover` + `text`; on `selected` + `text` |
| New chat | `plus` | on while New chat is on screen |
| Search | `search`; right "Ctrl K" 12 px `textFaint` (the current binding, nothing when unbound) | opens Search (2.9) |
| Inbox | `inbox`; right the count: 12 bold, min-width 20, padding 0 6, line-height 18, radius 10, `onAttention` on `attentionFill`; accessible name "Inbox, 2 chats need you" | number of **chats** that need the user, "99+" above 99, absent at 0; on while Inbox is on screen |
| "Projects" | padding 14 4 4 10, bold, 48 high | + 30 x 30, icon 15, "Add project": folder picker; the new project opens expanded and becomes New chat's project when New chat is on screen |
| List | flex 1, scrolls (thin), gap 1 | |
| Project | 30 high, padding 0 2 0 8; button: chevron 13 (`down`/`chev`, `textMuted`), gap 9, name bold `textNav`, `text` under the pointer; hover underlines the name (offset 3) | click folds; collapsed: one mark at the right (margin-right 8) |
| Chat | row with padding-left 30: mark 12, title, avatar 16 (radius 5, letter 12/700 white) | on = the chat tab is active (or the browser beside this chat) and shows this chat |
| "Show all" / "Show fewer" | 30 high, padding-left 51, `textMuted`, no number | only when chats are hidden |
| Foot | border-top 1 px `line`, padding-top 8: Settings (`gear`) | a plain row, also while the Settings window is open (it stands over the app; the row is not a place in it) |

- **Which chats are listed:** the five most recent of the project, plus every chat that needs the user, works, or is the open one, in activity order. Archived chats are not listed; Search finds them.
- **Marks** (12 px column; DS `StateMark`): working = spinner 12 (2 px `lineStrong`, top `primary`, 1.1 s); needs the user = dot 8 `attentionFill`; new result = dot 8 `okFill`; failed or interrupted = dot 8 `errorText`; else empty. Every mark has a tooltip and a screen-reader name ("Working", "Needs you", "New result", "Failed", "Interrupted: Monolith closed during its turn").
- **Mark of a chat** = one function for side bar, project row, tab and Inbox (`chatMark` in `lib/attention/marks.ts`, rules of `agents-inbox.md` 2.0): `rowState` (chats.ts:53) with two changes: an idle chat whose agents, workflows, MCP tasks or cloud sessions still run is working (a background command or a schedule alone is not), and interrupted maps to failed. Order: needs > working > failed > result > none; a **collapsed project** shows the strongest of its chats (`strongest`). A chat without a title reads "New chat".
- A new result is marked when a turn ends while its chat is not on screen or the window is not focused. It stays while the chat is open, as the reference draws "Clamp terminal resize" in the side bar and on its tab (`plus`, `changes`, `files`, `ctx`), and goes when the user leaves the chat they looked at (another chat or tab on screen, in a focused window; DS-4, `UiStore.look`). A chat that was on screen while the window was not focused keeps it.
- No auto-expansion of a waiting project (`expandWaiting` goes: the picture shows a collapsed project with an amber dot). Opening a chat expands its project.
- No hover buttons, no row menus: rename, archive and the rest are in the chat header's menu; project actions are in Settings, Projects. The account avatar always shows.
- Keyboard: Up/Down move between rows, Left collapses or goes to the project, Right expands, Enter opens.
- States: loading: under "Projects" a row "Loading..." with a spinner; failed: "Chats and projects could not be read" (`errorText`) and "Try again"; no projects: a row "Add project" (`plus`); project without chats: "No chats yet" (`textFaint`, padding-left 51); folder missing: name in `textFaint`, first child row "Folder not found" (`errorText`), click = Settings, Projects, this project.

### 2.6 Right panel frame and the four buttons (`work`, `files`, `bare`, `term`)

- Buttons: Agents (`panels.agents`), Changes, Files, Context; each 34 x 30, radius 6, icon 18, gap 2; `textMuted`; hover `hover` + `text`; on `selected` + `text`, `aria-pressed`. Names in tooltips.
- Place: the right end of the 46 px header, 8 px from the right edge **in every header**, so they do not move when a panel opens (the mock is 4 px off between chat and panel; the rule "same corner" wins). In a chat or file header without a panel they follow a 1 px `line` divider (margin-left 4, padding-left 10). With a panel open they sit in the panel's header and not in the tab's.
- Shown for `chat`, `file`, `preview`, `doc`. Not for Git, browser, New chat, Inbox. The panel state survives visits to those tabs.
- Click opens that panel, a click on another switches, a second click closes. Ctrl+Alt+B closes or reopens the last one. No close button, no title-bar button.
- Panel: width 392 (drag its left edge 340-640, double click = 392; no visible handle; extension), full height beside `main` including the terminal, ground `side`, left border 1 px `line`. Header 46 (padding 0 8 0 16, gap 8): name bold, then the panel's own action (Agents: "Stop all", ghost small, margin-left 4), spacer, buttons. Body scrolls, no padding of its own.
- Badges on a button (absolute, top 3 right 3): working = spinner 9 (1.5 px); needs attention = dot 7 `attentionFill`. Agents: spinner while anything works for the chat, commands included (`agents-inbox.md` 2.1). Context: amber when a server needs a sign-in, `errorText` when a server, plugin or hook failed (`context-tools.md` 2.0). Changes and Files: none.
- **What a panel follows:** Agents and Context always the chat of the first tab; Changes and Files the project in view (2.12). Without an open chat, Agents and Context say "No chat is open." in `textMuted`.
- A command that opens a panel (Ctrl+Shift+F, "Started agents", Inbox) from a tab without panels first activates the most recent tab that has them, else the chat tab; Ctrl+Alt+B does nothing there.
- First start: closed. Remembered after that (open panel, last panel, width).
- Esc inside a panel moves focus back to its button; it never reaches the chat.

### 2.7 Inbox (`inbox`)

The shell owns the temporary tab, the side bar row and its count. The page is `components/inbox/InboxView.svelte` of `agents-inbox.md` 2.3 (AI-3), the one source of its rows, words, order, states and of the "Stop all" dialog. Here: the sizes the scene check measures, and what the shell relies on.

| Part | Layout |
|---|---|
| Page | `ground`, no header and no line under the title bar, padding 26 34, scrolls; column max-width 720 centred, gap 22; "Inbox" 21/600, letter-spacing -0.015em, line-height 1.2 |
| Group | label row 30 (13.5/600, padding-left 2; right slot: "Stop all" ghost small for Running), gap 7, list 1 px `line`, radius 8, `card`, rows split by `line` |
| Needs you, row 56 | padding 9 13, gap 12, line-height 1.45: amber dot in a 16 px column, headline 13.5, chat title 13 `textMuted`, avatar 20 (radius 6) at the right |
| Running, row | spinner, chat title, project name `textMuted`, tokens right 13 `textMuted` tabular ("214k") |
| Agent of a running chat, row 34 | padding 0 13 0 46, gap 11, 13 `textNav`, spinner, title, tokens; hung on one unbroken 2 px `lineStrong` line (DS `TreeLines`) |

- One row per chat under "Needs you", longest wait first, so the rows equal the count in the side bar and on the taskbar; a chat that needs the user is not listed under Running. Background commands are neither listed nor stopped by "Stop all".
- Headline of a command as drawn: `cargo test -p bridge -- --nocapture` reads "Run cargo test -p bridge?": cut at ` -- `, a pipe, `&&` or 60 characters, the whole text as the tooltip, hidden characters as tokens (`visibleText`). Asked of AI-3.
- Rows only open (chat and card; chat; chat with that agent in the panel). Nothing in the Inbox answers a card. Opening from it removes its temporary tab. Up/Down move, Enter opens.
- Both groups always show; an empty one has one 38 px row in `textMuted` ("No chat needs you", "Nothing is running"). Loading: one row with a spinner, "Loading...". Error: "The chats did not load" and "Try again" (`app.load`).
- Until AI-3 lands, SH-2 mounts today's list (the rows of `InboxButton.svelte`) as the page, so the row in the side bar works from the first day.

### 2.8 Terminal panel (`term`)

- Under the centre, inside `main`: not under the side bar or the right panel. On every tab kind. Height 210 incl. the 42 px head, dragged at its top edge (min 120, max 60 % of `main`; no visible handle; remembered per window). Border-top 1 px `line`, ground `side`.
- Head 42, padding 0 16, gap 8: "Terminal" bold; tabs; + (30 x 30, icon 15, "New terminal"); spacer; x (30 x 30, icon 15, "Close" = hide). Tab: ghost small button 26, 12.5/500, padding 0 9, radius 8; active `selected` + `text`, others `textMuted`. A tab shows `x` 13 at its right on hover ("Close <name>", ends its shell): extension, there is no other way to end one. Tabs scroll when they do not fit.
- Tab name: "<title or shell>, <project>": the program's own title when it set one (`shownTitle`), else PowerShell, Command Prompt, Git Bash, WSL; then the project whose folder holds the start folder, else that folder's name.
- + starts the default shell (Settings, Editor and terminal, Shell) in the project in view: the open chat's folder or worktree on its tab, else the project's, else home.
- Hidden at every start (shells do not survive a restart); the first opening starts a shell or attaches the ones a UI reload left. Title-bar button or Ctrl+\`. Opening focuses the shell; hiding returns focus to the element that had it, else the composer, else into the tab on screen as any hand-over does (the card or bar in the composer's place, the editor, the tab in the strip).
- Text: the code font (Geist Mono by default) 12.5, row 18.75 (xterm `lineHeight` 1.2), padding 0 16, following the theme: ground `side`, text and cursor `text`, selection rgb(255 255 255/20%) and rgb(0 0 0/12%), the 16 ANSI colours of `design-system.md` 2.3 (`terminalTheme(theme)` in `lib/palette.ts`), `minimumContrastRatio: 4.5`. A change of theme, text size or code font updates open terminals and refits them.
- **Setup tab** (a project's "Run" for a new worktree, drawn in Settings, Projects): `git-profiles.md` 2 and 6.16. The panel opens one tab in the new worktree, named "Setup, <project>", whose default shell was started by the core with the stored command as its argument (`shell_open_setup(worktreeId)`; the command never comes from the webview and is never typed into a shell, so the input rule holds). The panel's side is `shellPanel.openSetup(worktreeId)`; it opens the panel without taking the focus.
- A background command's output is not here: it opens in the Agents panel (`agents-inbox.md` D1). The mock's click on a Background row, which toggles this panel, is dropped: the panel holds the user's own shells and no chat reaches it (ADR 0013).
- States: "Starting <shell>..." (`textFaint`); ended: a 34 px bar at the bottom "PowerShell ended with code 1." + Restart + Close; failed: reason + Restart; no shell found: "No shell was found" + button "Editor and terminal"; folder gone: "The folder is gone, so this terminal is in your home folder." one `textFaint` line; CDP refusal (debug) as the reason.
- Copy, paste, OSC 52, links through the link dialog: unchanged. The input gate and its counter stay (ADR 0013).

### 2.9 Search (not drawn; Ctrl+K, side bar row)

One dialog for everything; there is no separate palette. Width 640 (window - 48 when smaller), top 96, max-height min(560, window - 160), radius 14, `card`, border `lineStrong`, shadow `0 24px 70px rgb(0 0 0/45%)`, overlay `rgb(0 0 0/55%)`.

- Field row 48: icon `search` 17 `textMuted`, input 13.5, placeholder "Search chats, files, commands and settings".
- Scope chips row 40 (padding 0 14, the file header's chips, 12 px): All, Chats, Files, Commands, Settings. Tab and Shift+Tab cycle them. Typing `>` first means Commands.
- Groups in this order, label bold 13 (28 high); at most 6 rows each in All, everything (200) in a scope; "Show more" row (`textMuted`) switches to that scope.

| Group | Source | Row (36) |
|---|---|---|
| Chats | title matches of every chat (live first, then archived), then text matches (`chats_search`) | mark 12, title, project `textFaint` 12.5, avatar 16; archived: the word "Archived" `textFaint`. Text match: 54 high, second line = snippet 12.5 `textMuted`, hits `text` 500 |
| Files | `ws_quick_open` on the project in view, then on projects that have a tab open; last row: "Find \"<text>\" in files" (opens the Files panel's search); without a file that matches, the group (that row, a spinner, a folder that cannot be read) goes after Settings | `file` 16, name, folder `textFaint` |
| Commands | `COMMANDS` (5.5) | icon 16, label, key caps at the right |
| Settings | `SETTINGS_INDEX` (Settings area): sections and rows | section icon 16, label, section `textFaint` |

- Matching: every word must occur; score title prefix > word prefix > inside; ties by recency. Empty query: the 8 most recent chats, then New chat, Find a file, Git, Browser, Terminal.
- Enter opens: a chat (text match: scrolled to the message), a kept file tab, runs the command, opens Settings at the row. What a row opened takes the focus: a chat's composer, a file's editor, else the new tab in the strip. Up/Down/Home/End, Esc or click outside closes, focus returns.
- States: nothing: "Nothing matches" + (with text) the find-in-files row; the index walking: spinner in the Files label; text search failed: that group's row "Messages could not be searched" + "Try again".
- Filter tokens (`account:`, `state:`, `is:`...) go.

### 2.10 New chat (`new`, frame)

Temporary tab; centre: column max-width 760, gap 24, vertically centred with padding-bottom 120; h4 "What should we build?" 29/600, -0.02em, line-height 1.2, centred; the composer (chat area). No header, no panel buttons, no line under the title bar. `layout.showNew(projectId?)` presets the project; the draft lives in `HomeStore`.

### 2.11 First start and onboarding (not drawn)

Between the heading and the composer, a card list with only what is missing, one action each:

| Row (46) | Shown while | Action |
|---|---|---|
| `spark` "No agent program is installed" (`attentionText`), or the one program's version problem | no provider has a usable program (`cli_status`; `providers_list` of `providers-codex.md` once it lands) | "How to install": a menu with one row per provider, each opens the link dialog with the vendor's page; the check repeats whenever the window gets the focus |
| `spark` "Link an AI account" | no account | "Link" (primary) = the link dialog of the accounts area |
| `folder` "Add a project" | no project | "Add" (primary) = folder picker |

When a row's thing exists it turns into a check and its name, and the whole card goes once nothing is missing; focus moves to the composer. The composer below shows its placeholder and Send is disabled until ready. No welcome text, no tour. The side bar shows "Add project"; the strip shows "New chat" only; the Inbox is empty.

### 2.12 Project in view

`layout.projectId` = the active tab's project (chat: its chat's; new: `composerProject(app.projects, app.sessions, ui.composerProjectId)`; file, preview, doc, git, HTML file in the browser: the tab's), else the last one that had a value (remembered). Everything uses it: Ctrl+P, Ctrl+Shift+G, Search, the + menu, the Changes and Files panels, the terminal's folder.

### 2.13 Narrow windows (min 900 x 560)

| Window width | Behaviour |
|---|---|
| >= 1100 | all docked |
| < 1100 | the right panel floats over `main`: right 0, top 0, bottom 0 (under the title bar, over the terminal), its width, left border `lineStrong`, shadow; the tab keeps its full width under it; the buttons stay in the same corner. Esc, a second click on its button or a click outside closes it |
| any | the side bar stays until hidden; tabs shrink, then scroll; Settings, Search and dialogs clamp to window - 48 |
| content < 760 | "Beside the chat" is off (button disabled, tooltip "The window is too narrow"; without an open chat "No chat is open"); the preference stays (`browser.md` 2.9) |
| content < 900 | Git decides its own columns with container queries on `content` |

### 2.14 Keys

Drawn actions are rebindable (Settings, Keyboard; "Reset" restores them). The rest are fixed and not listed.

| Action | Default | In a focused terminal |
|---|---|---|
| New chat | Ctrl+N (fixed alias Ctrl+Shift+N) | alias only |
| Search | Ctrl+K (fixed alias Ctrl+Shift+P = Search with `>`) | alias only |
| Left side | Ctrl+B | no |
| Right side | Ctrl+Alt+B | no |
| Terminal | Ctrl+\` | yes |
| Git | Ctrl+Shift+G: opens or activates the project's Git tab (several projects and none in view: the + menu at Git); again: back to the tab before | yes |
| Browser | Ctrl+Shift+B: last browser tab or an empty one; again: back | yes |
| Find a file | Ctrl+P: the + menu at File | no |
| Next chat that needs you | Ctrl+J: oldest wait first, wraps, focuses the card (`attention.openNext()`, `agents-inbox.md` 2.8); none: opens the Inbox | no |
| Send, New line, Allow once, Deny, Stop | Enter, Shift+Enter, Ctrl+Enter, Ctrl+Backspace, Ctrl+. (handled by the chat area, only in the chat on screen) | no |
| Settings | Ctrl+, | no |
| Find in files / Files panel | Ctrl+Shift+F / Ctrl+Shift+E | yes |
| Close tab / reopen | Ctrl+W, Ctrl+F4 / Ctrl+Shift+T | reopen only |
| Tabs by recency / by place | Ctrl+Tab, Ctrl+Shift+Tab / Ctrl+PageDown, Ctrl+PageUp | yes |
| Chat tab / nth tab | Ctrl+1 / Ctrl+2..9 | no |
| Save | Ctrl+S (editor) | no |

Rules: physical codes (layouts), AltGr never counts as Ctrl+Alt, nothing acts while a modal dialog is open except Esc and, over Search, Search itself. In a terminal only Ctrl+Shift chords, Ctrl+\`, Ctrl+Tab and Ctrl+PageUp/Down act, whatever the bindings. Ctrl+J is no longer the composer's new line. A page in the browser hands the app-wide chords to the app, never the chat's (Send, New line, Allow once, Deny, Stop; 6.4). A browser tab's own keys (Ctrl+L, Ctrl+T, Ctrl+R, F5...) are fixed and the browser area's; while a page or its bar has the focus a rebound action loses against them.

### 2.15 Notices (not drawn)

Outcomes without a place of their own ("Archived ...", "Session id copied", failed clicks). They stack at the foot of the side bar, above its line, newest last, gap 6, so they never cover the composer, the Commit button or the browser's native window; with the side bar hidden: fixed at left 12, bottom 12 of the content, width 320, `data-notices`, registered as a `notice` overlay (the page makes room). The stack takes at most 60 % of the side bar's list area (the list keeps the rest, the rows above it keep 30), floating never more than the room under the title bar; past that it scrolls, and a new card is scrolled to. Over a dialog they float at the window's foot clear of it (where not even a card has room beside it they wait unseen until it closes); while Settings is open they stand at the foot of its page, width 320, so they cover none of the window.

Card: `card`, border `line` (errors `lineStrong`), radius 8, padding 9 6 9 12, 13 px, icon 15 (`check`/`ban`, errors `errorText`), text up to four lines selectable, optional action (ghost small), close 26. Info: 6 s, paused while hovered or focused. Errors stay until closed. At most 4 (oldest info leaves first, an error never). `role=status|alert`. Archive pushes "Archived \"<title>\"" with **Undo**.

### 2.16 Problems of the app (not drawn)

`stores/problems.svelte.ts` derives them; three levels:

| Level | Which | Where |
|---|---|---|
| strip | database not opened, settings not saved (memory), core unreachable, a setting failed to save | 48 px strip above the tab's header over the whole content column: `card`, border-bottom `line`, padding 8 12 8 18, icon 17 `attentionText`, text, one action ("Open logs" / "Try again"), x (for this run) |
| about | folders not protected, log file, bridge unavailable, console host missing, provider variables ignored, parent markers | Settings, About, card "Problems" (Settings area) |
| dev | override, fake knobs, elicitation hook off | About in debug builds |

Core unreachable at start: the centre shows "Monolith could not start" + Try again + Open logs.

### 2.17 Window states

- Loading: title bar, side bar frame with "Loading...", empty centre; a 12 px spinner in the centre after 300 ms.
- Not focused: brand at opacity .5 (a focused page in the browser tab counts as focused: `win.focused` = the document or the engine has the focus). Maximized: restore glyph. Minimized or in the tray: `win.visible` false (no reads of open panels, notifications allowed).
- Size, position and maximized state are remembered; a rectangle that is not at least 100 x 100 on a screen is centred at 1280 x 820.
- No theme flash: the window opens with the theme's ground and `data-theme` set before the first paint.
- **Tray, start with Windows, quit:** `agents-inbox.md` 2.7.2-2.7.4 (AI-4): × hides while "Keep working in the tray" is on, the tray menu has Open Monolith, Inbox, Quit Monolith, the app opens normally at sign-in. The shell's part: × and Alt+F4 are the same close request; the command "Quit Monolith" in Search; a hidden or minimized window never stores its bounds. Asked of AI-4: when the quit dialog lists unsaved files its button is "Save and quit" ("Save, stop and quit" with running chats), and a save that fails keeps the app open and names the file; a plain "Stop and quit" would lose them (B3).

### 2.18 Design corrections made here

1. Panel buttons 8 px from the right in all headers. 2. Temporary tabs return to where they came from. 3. Unsaved dot, preview italics, duplicate-name folder, close mark on terminal tabs. 4. Fog: `selected` on `side` is 1.04:1 (invisible: the same fault as the audit's invisible tab); selected rows, panel buttons and terminal tabs on `side` are #d0d7dd there (1.16:1, as Black has; DS C1). 5. The terminal follows the theme. 6. List radius 8 in the Inbox too (the mock has 10; its own rule says 8 for cards; DS C6). 7. Amber and green dots on `side` in Fog are 1.7:1 and 2.8:1: 1 px inner edge (DS C3).

---

## 3. Remove

Grep counts are non-test uses in `apps/desktop/src` (file list where short). "Moves" = the function survives elsewhere.

| What | Uses | Condition |
|---|---|---|
| `components/StatusBar.svelte`, `components/statusbar/` (8 files) | AppShell; `policy/PolicyBadge` imports `StatusButton`; `workspace/EditorFooter` is hosted by `EditorItems` | limits: account menu and Settings, AI accounts; policy line: Settings, AI accounts; CLI version: About; running: Inbox, Agents; `EditorFooter` and `LspStatus` lose their host: the Files area decides |
| `--statusbar-h` in `app.css`, setting `attention.cliVersionSeen` | CliItem | Settings area removes the key (section 6) |
| `components/AccountMenu.svelte` | Sidebar, `sidebar/state.test.ts` | accounts area; `ui.defaultProfile` goes with it |
| `components/InboxButton.svelte`, `titlebar/slots.ts`, `WarningsButton.svelte` | TitleBar, slots.test, c5.test scan list | replaced |
| `components/activity/{RunningPopover,RunningList,ProjectRunning,RunningChip}.svelte` | titlebar, sidebar and chat/header slots, `aggregates.test.ts` | Inbox and Agents replace them (SH-2 removes the slots, AI-2 the files and `activity/aggregates.ts`) |
| `components/bypass/{TitleBarBypassBadge,SidebarBypassBadge}`, `chat/branch/BranchGlyph`, `worktrees/WorktreeGlyph`, `sidebar/*` | slots only | the composer's mode chip and the branch picker show both facts |
| `components/layout/{ContextPanel,PanelTabs,ChatTab,ChatTabView,BottomPanel,TabStrip,CenterArea}.svelte`, `project-views.ts`, `bottom-panels.ts`, `tab-kinds.ts` | AppShell, TitleBar, `TabViewProps`/`ProjectViewProps` type imports in browser, git, workspace components | types move to `components/shell/registry.ts`; old view components stay as panel adapters until their areas replace them (section 7) |
| `workspace/ProblemsPanel.svelte` as a bottom view | `bottom-panels.ts`, LspStatus | no bottom view but the terminal; Files area may reuse it |
| `components/CommandPalette.svelte`, `palette.ts`, `workspace/QuickOpen.svelte`, `quickOpenState.svelte.ts` | AppShell, CommandPalette, ProjectRow (`filterToken`) | Search, FilePicker |
| `stores/ui.svelte.ts`: `PANEL_TABS` (7), `PanelTab` (10), `panelTabOf` (3), `BOTTOM_PANELS` (7), `PROJECT_VIEWS` (8), `CENTER_TAB_KINDS` (3), `panelOpen`, `panelTab`, `bottomOpen`, `bottomPanel`, `toggleBottom`, `palette*`, `expandWaiting`, `renaming`, `removing`, `showAll` | `ui.panelTab/panelOpen` writers: ActivityLine:86, KeptNote:27, RunningList:85, TaskOutput:23, InteractionCard:340, PlanBody:52, UsageTab:30, ExtensionsChip:35, ExtensionsSummary:30, ExtensionsTab:69, PermissionsTab:18, ContextRing:36, stores/index.ts:81 | mapping in 5.2 |
| `layout/tabs.ts`: `openChatTab`, kept chat tabs, per-project sets, `bottomMaximized` (9) | 5.2 | |
| Tab kinds `diff`, `review`, `gitRepo` | `chat/panel/ChangesTab:31`, `rows/cards/PatchView:55`, `workspace/open.ts:74`, `git/open.ts:24`, EditorPane, ReviewTab | `gitRepo` becomes `git`; `diff` and `review` go with the Changes and Files areas (file tab, Diff mode) |
| `chats.ts`: `waitingProjects`, `chatCounts`, `accountActivity`, `showsAccountAvatars`, `visibleChats`, `archivedChats`, `VISIBLE_CHATS` | Sidebar, AccountMenu, ProjectRow, AccountAvatar | replaced by `listedChats` (chats.ts) and `lib/attention/marks.ts`; `resolveAccount`, `accountContradiction`, `defaultProfile` belong to the accounts area |
| Terminal: split (`MAX_PANES` 4, `panel.split` 1), rename (1), tip (`tipSeen` 4), shells menu, find bar, clear, kill buttons, maximize | TerminalPanel, `shells.test.ts` | one pane per tab; right click and keys stay |
| Sidebar "Background", "Archived" sections; project hover menu; chat hover Archive and menu | | Search; chat header; Settings, Projects |
| Settings keys (Settings area lands them): `ui.defaultProfile`, `attention.cliVersionSeen`, `notifications.badge` (the count follows "A chat needs you") | `stores/settings.svelte.ts`, `settings.rs` | |
| i18n: `sidebar.ts` (43 keys; `project.*` moves to Settings, `chat.state.*` to DS marks), `layout.ts` (62; `layout.files.*`, `layout.viewer.*` move to the Files area; 8 already unused: `layout.tab.showInFiles`, `layout.files.noProject`, `layout.files.changedBy`, `layout.viewer.cut`, `.changedBy`, `.review`, `layout.diff.title`, `.empty`), `app.ts` prefixes `titlebar.` (7), `inbox.` (6), `warnings.`/`warning.` (19), `palette.` (11), `cmd.` (13), `quit.` (5), `attention.bar/account/accounts/expiry/running/cli` (35 of 44), `quickOpen.` (20), `terminal.` (18 of 38); unused today: `titlebar.search`, `titlebar.breadcrumb`, `cmd.newChatIn`, `project.expand`, `project.collapse`, `terminal.rename`, `home.account` | | new area `shell` (5.7) |
| Tests that go or are rewritten | | `palette.test`, `layout/tabs.test`, `stores/layout.test`, `layout/registries.test`, `slots/slots.test` (slots list shrinks), `sidebar/state.test`, `attention/c5.test` (status bar half), `chat/panel/tabs.test`, `sessions/approvals.test` (PANEL_TAB_SHOWN lines), `rows.test` (ChatTabView path), `accounts/home.test` (sidebar avatars), `aggregates.test` (tab, rows, popover parts), `shells.test` (bottom panel, split, tip), `c5.test` (SCANNED regex and the minimum count) |

Dead items of the audit in other areas, for the record: `account.chat.comingSoon` (ContinueAccountItem:19, AccountChip:87), `settings.projects.rulesNote` (ProjectsSection:76).

---

## 4. Keep and restyle

| What stays | Where it moves |
|---|---|
| Chat view stays mounted (hidden: `visibility`, `inert`) so scroll, draft and live rows survive | `CenterArea`, `keep: 'always'` |
| Preview tabs, reorder, middle click, reopen, close guard (`closeHooks`), retarget on rename, `onRemoved` (browser pages end) | `layout/strip.ts`, store |
| Web tabs are never stored; an HTML file's tab is | `storable()` |
| Inbox count on the taskbar (`attention_badge`) | counts chats now; AI-4 replaces the command by `attention_state` |
| `ViewerFrames` (viewers that survive a hidden tab) | `CenterArea` |
| Unseen results, expanded projects | same localStorage keys |
| Attach running chats at load, card refresh, `attention.listen`, `browser.reclaim` | `AppShell.start` |
| Input gate, replay, write counter, default-shell setting, OSC 52, links | terminal |
| Window-level key order (terminal first), `data-own-esc` on panel and terminal | keymap |
| Quick open's query language and recents | FilePicker |
| Warnings' texts | problem store (shortened) |
| Minimum window 900 x 560, title "Monolith" (the second instance finds the window by it, instance.rs) | unchanged: never put a chat title into the window title |
| Safety: Inbox, notices and Search only open; no account action anywhere in the shell; unmodified CLI and env untouched | tests in 8 |

---

## 5. Build, frontend

### 5.1 `layout/strip.ts` (pure, tested without a window)

```ts
export type TabKind = 'chat' | 'new' | 'inbox' | 'file' | 'preview' | 'doc' | 'git' | 'browser'
  | 'diff' | 'review';            // the last two only until the Changes and Files areas drop them
export interface TabTarget { scope: WsScope; base: string; path: string }   // unchanged
export interface TabRef {
  readonly id: string; readonly kind: TabKind;
  title: string;
  projectId: ProjectId | null;
  target?: TabTarget; untitled?: number; chatId?: SessionId | null;   // doc
  line?: number | null; find?: string | null;
  mode?: 'edit' | 'diff' | 'blame'; preview?: boolean;
}
export interface Strip {
  chatId: SessionId | null;       // what the first tab shows
  open: TabRef[];                 // closable, in order
  temp: 'new' | 'inbox' | null;
  active: string; back: string | null;   // where a temporary tab returns
  recent: string[]; closed: TabRef[];
}
export function tabsOf(s: Strip): TabRef[];   // chat (or 'new' when chatId is null), open, temp
showChat, showTemp, openTab, activate, closeTabs, closeOthers, closeToRight, reopenClosed, moveTab,
keepTab, patchTab, retargetTab, neighbour(step, 'recent'|'strip'), dropProject, dropChat,
storable, restore(raw, { chats, projects })
```

`closeTabs`: left neighbour of the active one. `openTab`: append; preview replaces in place; over 60 the least recent clean `file`/`preview` (a `dirty(id)` callback decides) closes through the guard. `targetId` folds the folder and the path (today only the folder, B15) through one helper `pathKey()`, so a port can change the rule in one place.

### 5.2 `stores/layout.svelte.ts` (same export `layout`)

```ts
class LayoutStore {
  readonly tabs; readonly active; readonly chatId; readonly chatOnScreen; readonly projectId;
  showChat(id, projectId);                     // beside a page the browser tab stays active: strip.showChat(s, id, { stay })
  showNew(projectId?); showInbox();
  open(tab, opts?); activate(id); close(id); closeOthers(id); closeToRight(id); forceClose(ids);
  reopen(); keep(id); move(id, index); patch(id, p); retarget(id, next); cycle(step, order); goTo(n);
  openGit(projectId); openUntitled(projectId, name?); openDoc(chatId, name, title);
  closeHooks; onRemoved;                       // unchanged contracts
  sideBar: boolean; panel: PanelId | null; lastPanel: PanelId; panelWidth: number;
  togglePanel(id); toggleLastPanel(); openPanel(id, focus?: PanelFocus); closePanel();
  terminalOpen: boolean; terminalHeight: number; toggleTerminal();
  split: boolean; setSplit(on);                // "Beside the chat": wanted; shown on a browser tab (browser.md 2.9)
  follow(lists): void;                         // app.lists, whenever they change: restores, then drops what is gone
}
```

Storage: one key `monolith.layout` = `{ chatId, open, active, recent, closed, projectId, sideBar, panel, lastPanel, panelWidth, terminalHeight, split, context: { tab, open } }`, written debounced 200 ms and when the page goes. No migration (plan R20): an unknown or unreadable record is the default layout. `restore` drops tabs of unknown projects, a chat that is gone or archived, and web tabs; nothing loads before its tab is activated.

The strip's recency and closed tabs are `layout.recent` and `layout.closed`; the compatibility getters of the move (`key`, `set`, `pinnedChat`, `use`, `followChat`) are gone. The split lives in the layout record, not under a key of its own.

| Old call | New call |
|---|---|
| `ui.panelTab='activity'; ui.panelOpen=true` | `layout.openPanel('agents')` |
| `changes` / `usage`, `extensions` | `openPanel('changes')` / `openPanel('context', { tab })` |
| `permissions`, `folders` | `ui.openSettings('permissions'\|'projects')` |
| `plan` | `layout.openDoc(chatId, 'plan', 'Plan')` |
| `todos` | the composer's progress line (chat area) |
| `ui.toggleBottom('terminal')` | `layout.toggleTerminal()` |
| `ui.newChat`, `ui.openChat`, `ui.chatId` | stay as methods and a getter over `layout` |
| new: `ui.openAgents(chatId, keys?)`, `ui.openInbox()`, `ui.openContext(tab?, item?)` | `showChat` (when another chat is open) + `openPanel('agents')` + `ui.agentKey`; `showInbox()`; `openPanel('context', { tab, item })` (names of `agents-inbox.md` 5.2 and `context-tools.md` 5) |
| `openRepo(project, repo, focus)` | `layout.openGit(project)` + `git.focus` |
| `layout.openChatTab` | `ui.openChat` |

### 5.3 `stores/ui.svelte.ts` (trimmed)

`expanded`, `unseen`, `showAll` (renamed `allShown`), `composerProjectId`, `terminalFocused`, `settings {open, section, focus?}`, `search {open, query, scope}`, `plus {open, step, projectId}`, `agentKey: { chatId, key } | null`. `notices.push(kind, text, { action?: { label, run }, sticky? })` (old two-argument calls keep working). `resultArrived(id)` marks unless `layout.chatOnScreen === id && win.focused`; focusing the window clears the chat on screen.

### 5.4 Keymap

`keys/chord.ts` (parse, format, match `Ctrl+Shift+KeyG`; caps for display; AltGr test; `isTerminalChord`), `keys/actions.ts` (ids, labels, groups `everywhere|chat|null`, defaults, fixed aliases), `stores/keymap.svelte.ts`:

```ts
class KeymapStore {
  load(): Promise<void>;                      // settings 'ui.keymap'
  match(e, ctx: { terminal: boolean; modal: boolean; chat: boolean }): ActionId | null;
  caps(id): string[];                         // what tooltips, Search and the side bar show
  set(id, chord | null): { ok: true } | { conflict: ActionId } | { invalid: 'needsModifier' | 'reserved' };
  reset(): Promise<void>;
  engineChords(): Chord[];                    // for browser_set_chords, sent on load and change
}
```

`reserved`: the fixed chords of 2.14 and their aliases, Esc, Tab, Alt+F4, Ctrl+A, C, V, X, Y, Z. An action of the group `everywhere` needs Ctrl, Alt or an F key and never takes Enter, Backspace, Delete, Space or Period (6.4); those are for the group `chat` only. `conflict` names the action that has the chord; the Keyboard page offers to move it.

`chat` is false for every event of `browser.pageKeys` and while the focus is outside the chat column, so the actions of the group `chat` never fire from a page or its bar; `engineChords()` has none of them. `terminal/keys.ts` asks `isTerminalChord` instead of its own sets. `keys.ts` keeps `SHORTCUT_KEYS`/`shortcutFor` as thin wrappers until Files and Browser moved off them.

### 5.5 Registries (the extension points other areas use)

```ts
// components/shell/registry.ts
export interface TabViewProps { tab: TabRef; visible: boolean }
export interface TabEntry { view; icon; panels: boolean; keep: 'always'|'recent'|'never';
                            mark?(tab): Mark; title?(tab): string; tip?(tab): string | null }
export const TABS: Readonly<Record<TabKind, TabEntry>>;
export interface PanelContext { projectId: ProjectId | null; chat: SessionListItem | null; session: LiveSession | null }
export interface PanelEntry { id: PanelId; label; icon; view; actions?; mark?(c: PanelContext): 'working'|'needsYou'|'failed'|null }
export const PANELS: readonly PanelEntry[];            // agents, changes, files, context
// components/shell/commands.ts: { id, label, icon, action?, words?, shown?(), run() }
export const COMMANDS: readonly Command[];             // new chat, inbox, next that needs you, find a file, find in files,
                                                       // git, browser, terminal, side bar, four panels, add project, settings,
                                                       // theme Black/Fog/System, link an AI account, close/reopen tab,
                                                       // open logs, quit Monolith
// components/shell/dialogs.ts
export const APP_DIALOGS: readonly { id: string; component: Component }[];   // AppShell only loops
```

`git` keeps the three most recent views mounted (`keep: 'recent'`); chat `always`; the rest `never`. `agents-inbox.md` names the same entry `{ label, icon, View, Action, busy }`: `view`, `actions`, `mark` here.

### 5.6 Components (`components/shell/`)

| File | Props | Notes |
|---|---|---|
| `AppShell.svelte` | | layout, `start()`, theme, badge, global keys through the keymap, APP_DIALOGS |
| `TitleBar.svelte`, `WindowControls.svelte` | | 2.2 |
| `TabStrip.svelte`, `Tab.svelte` | `tab, active` | 2.3 |
| `PlusMenu.svelte` | | steps from `ui.plus` so Ctrl+P and Ctrl+Shift+G open it |
| `FilePicker.svelte` | `projectId, rootPath?, onpick(target, line), onnew?(name)` | + menu; its list logic (`search/files.ts`) is shared with Search |
| `SideBar.svelte`, `SideRow.svelte`, `ProjectGroup.svelte`, `ChatRow.svelte` | | 2.5 |
| `CenterArea.svelte` | | mounts by `keep`, keeps `ViewerFrames`; reads `besideState` and `chatWidth` of `browser/split.ts` (names and numbers of `browser.md` 5.3; SH-2 creates the file): beside, the chat section is visible and not inert with `right: calc(100% - chatWidth)`, the browser section gets the matching `left`, `HeaderBar` drops the panel buttons |
| `HeaderBar.svelte` | `pad=22 (file 18), panels=true, children, end?` | 46 px, gap 8, both borders; right padding 8 with `PanelButtons` at the end, 12 without them (a panel is open, or the split); chat, file, preview and doc views use it |
| `PanelButtons.svelte`, `RightPanel.svelte` | | 2.6 |
| `components/inbox/InboxView.svelte` | `tab, visible` | AI-3; the interim page of SH-2 is replaced by it |
| `SearchDialog.svelte` | | `lib/search/all.ts`: `rank`, `chatRows`, `commandRows`, `settingRows` |
| `FirstSteps.svelte` | | used by the New-chat view |
| `Notices.svelte`, `ProblemStrip.svelte` | | 2.15, 2.16 |
| `components/terminal/TerminalPanel.svelte`, `TerminalTab.svelte`, `ShellView.svelte` | `visible` | 2.8 |

Pure helpers: `chats.ts` gains `listedChats(chats, { all, openId, marks })`. SH-1 creates the two modules `agents-inbox.md` 5.1 names, with what the side bar needs, and AI-3 extends them: `lib/attention/marks.ts` (`ChatMark`, `chatMark(item, live, unseen)`, `strongest(marks)`, `agentsWorking(live)`) and `lib/attention/inbox.ts` (`needsYouChats(...)`, `nextNeedsYou(current)`); the taskbar count is `needsYouChats().length`.

### 5.7 Strings

`i18n/en/shell.ts`, prefix `shell.` (`shell.side.`, `.tab.`, `.plus.`, `.panel.`, `.search.`, `.first.`, `.notice.`, `.problem.`, `.key.`, `.terminal.`, `.window.`), words as written in section 2; `mark.` is created with `marks.ts`, `inbox.` and `quit.` are rewritten by AI-3 and AI-4. No string in it names another account or an account action.

### 5.8 Dev mocks and snapshot tooling

- New mock area `dev/mocks/reference.ts`, flag `ref`: the reference's world (projects atlas, loontail-launcher, billing-api, web-admin; accounts P, W, C, X; chats "Map the session runtime" working with its agents, "Review hook responses" waiting on `cargo test -p bridge -- --nocapture`, "Clamp terminal resize" with a new result, "Fix flaky migration" limited, "Sketch the usage pane"; "Port the tray menu" working; "Invoice rounding" two questions; "Nightly audit" working). Other areas add their data to it (Git, files, context). `demo` stays for existing scenarios.
- Flags: `open:<chat>`, `panel:agents|changes|files|context`, `tabs:<kind>=<arg>+...`, `terminal`, `narrow`; `keep-layout` as today.
- `scripts/ui-snapshot.mjs` shrinks to the runner (args, launch, CDP, capture, CSP and editor checks); scenarios move to `scripts/ui/<area>.mjs` (one file per area, each exporting `{ name: run | mock }`), helpers to `scripts/ui/lib.mjs`. Scenarios of removed UI go (`account-menu*`, `status-bar*`, `running-*`, `palette*`, `warnings`, `project-menu`, `rename`, `remove-dialog`, `sidebar-archived`, `chat-row-*`, `layout-*`, `chat-panel*`).
- DOM hooks the scenes and tests use: `data-tab-id`, `data-tab-kind`, `data-tab-mark`, `data-plus-step`, `data-side-row`, `data-project`, `data-chat-row`, `data-mark`, `data-panel`, `data-panel-button`, `data-terminal-tab`, `data-notices`, `data-problem`, `data-measure`.
- Reference scenes: `ref:<id>` for every id of the area, 1440 x 900, both themes (`ref-light:<id>`); `--against=<folder>` writes `target/ui/compare.html` with the reference PNG (cropped by 1 px) and the capture side by side. The folder is an argument and never committed.
- `scripts/ui/sizes.mjs`: measured sizes of the shell (title bar 1440 x 44, left block 272, tab 30, side bar 272 x 856, row 255 x 30, header 46, panel 392, panel button 34 x 30, + menu 200 x 122, its row 186 x 36, terminal 210/42); a `ref:` scene fails when a `[data-measure=...]` element is off by more than 1 px.

---

## 6. Build, backend (`src-tauri/src` unless noted)

### 6.1 Commands (each also in `ipc.rs` `collect_commands!` and `ipc/acl_commands.rs`; `bindings.ts` regenerated)

| Command | Arguments | Result | Errors |
|---|---|---|---|
| `chats_search` (new `chats_search.rs`) | `query: String` (cut at 512 chars), `limit: u32` (1-50) | `Vec<ChatHit>` | `storage` |
| `browser_set_chords` (`browser/mod.rs`) | `chords: Vec<Chord>` (max 64) | `()` | `invalidValue` |

Not here: `shell_open_setup` and `ShellHostConfig.tool_env` (`git-profiles.md` 6.14, 6.16; note for it: `cmd.exe` does its own unquoting, so `/k` needs a raw command-line tail in `PtyConfig`, and quotes or `&&` in the command must be tested in each shell). `attention_state`, `attention_status`, `open_windows_settings`, `autostart_get`, `autostart_set` (AI-4). The number of unsaved files reaches the core through `attention_state(needsYou, working, unsaved)`; a count of dirty documents, new in `workspace/store.svelte.ts` (Files area), feeds it.

```rust
pub struct ChatHit { session_id: SessionId, seq: u64, item_id: Option<String>, from: HitFrom /* user | answer */, ts: i64, parts: Vec<HitPart> }
pub struct HitPart { text: String, hit: bool }
```

- Store (`crates/monolith-store`): `search_chats(query, limit)`: `search()` with limit 200, joined to `events` for `item_id`, `ts`, `kind`; best hit per session; the U+0002/U+0003 markers become `HitPart`s. The index exists already (`search_fts`; filled at `sessions/mod.rs:254,267` with prompts and final answers). No migration. Nothing is logged but counts.
- UI reveal: `sessions.reveal(sessionId, { seq, itemId, from })`: user row key `user:<itemId|seq>`, answer row `turn:<seq>` (the chat area keeps those keys).

### 6.2 Settings (`settings.rs`, `stores/settings.svelte.ts`)

- `ui.keymap`: object, at most 40 entries, key = a rebindable action id, value = chord string (`^(Ctrl\+)?(Alt\+)?(Shift\+)?(Key[A-Z]|Digit\d|F([1-9]|1[0-2])|Backquote|Comma|Period|Slash|Backspace|Enter|Space|Arrow(Up|Down|Left|Right))$`) or null (unbound).
- `notifications.badge`, `ui.defaultProfile`, `attention.cliVersionSeen` removed with AI-4, the Settings and accounts areas; unknown stored keys stay ignored. `window.keepInTray` is AI-4's.

### 6.3 Window and start

- `window_state.rs`: stores `{x,y,width,height,maximized}` under `window.bounds` (Rust-owned setting, not in the UI whitelist) 500 ms after `Moved`/`Resized` and on close; `window.rs` applies it before `build()` when at least 100 x 100 of it is on a monitor (`available_monitors`). Never while minimized or hidden.
- Theme at start: `ui.theme`, `ui.textSize` and `ui.codeFont` are read before the window is built. It is built hidden (`.visible(false)`), gets its ground (`set_background_color`: #000000 / #eef0f2; System: `window.theme()` of the built window), then `show()`; `.initialization_script()` sets `data-theme`, `data-text-size` and `--code-font` on `document.documentElement` (System: `matchMedia`), from a fixed template with whitelisted values only. `app.html` loses its fixed `class="dark"` (DS-1 moves the effect to `lib/theme.svelte.ts`).
- Tray, autostart, quit, the second instance's show event and the hidden browser pane are AI-4's (`agents-inbox.md` 6.4-6.6). `window.rs` is touched by both: bounds and the theme in its builder (SH-4), `hide_main`/`show_main` beside it (AI-4); SH-4 lands first.

### 6.4 Browser chords

`EngineConfig.chords: Vec<Chord>` becomes `SharedChords` (`Arc<RwLock<BTreeSet<Chord>>>`), read in `windows/tab.rs` (accelerator handler) and replaced by `browser_set_chords` through the engine trait's `set_chords` (the signature of `browser.md` 6.3; SH-1 builds it, BR-2 finds it). The UI sends the bound chords of the app-wide actions and of "next that needs you", the fixed chords of 2.14 and their aliases. Never the chat's: the command refuses a chord with Enter, Backspace, Escape, Delete, Space or Period, and one without Ctrl, Alt or an F key, because a key pressed in a page must never send, stop or answer a card beside it (a test pins it). `app_chords()` stays the start value and gains Ctrl+N and Ctrl+J; the pane's own keys are BR-2's and stay fixed.

### 6.5 Tests

Rust: `search_chats` (best per session, markers, archived, empty and hostile input), keymap validation, bounds on lost monitors and never from a hidden window, ACL list, engine chords replaced while a tab runs, the refused chord list. TypeScript: section 8.

Docs to update with the code: ADR 0013 (one pane per tab, no tip, theme), ADR 0023 (chords), `docs/design/attention.md` (status bar removed, count = chats), `ide-layout.md` and `ui-v2.md` (superseded), brief §8.2/§8.7.

---

## 7. Interfaces and order

| Interface | Owner | Users |
|---|---|---|
| Tokens and primitives of `design-system.md` 2.10 (DS-1..3); `palette.ts` for the terminal; `lib/overlays.svelte.ts` | DS | this area |
| `layout`, `TABS`, `PANELS`, `HeaderBar`, `COMMANDS`, `APP_DIALOGS`, keymap | shell | all |
| Chat header (title, rename F2, account chip, menu) inside `HeaderBar`; `sessions.reveal`; card focus; Enter/Allow/Deny/Stop through the keymap, only while the focus is inside the chat column; `composer.ts` drops Ctrl+J | chat | |
| `agents` panel view, its mark and "Stop all"; Inbox page; `lib/usage/tokens.ts`; `marks.ts`, `inbox.ts` (after SH-1 created them); tray, autostart, notifications, quit | agents and Inbox (AI-1..4) | |
| `changes` panel view, dropping `diff`/`review` tabs | git (GT-2, GT-4) | |
| `files` panel view, file header, untitled documents, `openPanel('files', { find: text })`, EditorFooter's new home, the count of dirty documents | files | Search, + menu |
| `context` panel view and its amber mark | context | |
| `git:<project>` tab, repository pick inside, `git.focus`; Git never hidden (states inside the tab) | git | |
| Browser tabs: `mark`, icon, what the split shows (BR-4); the overlay registry `lib/overlays.svelte.ts` through the DS wrappers (+ menu, tab menus, Search, notices) instead of the `OVERLAYS`/`CUTS` selectors; the floating panel never meets a page, so `data-context-overlay` goes | browser, DS | |
| Settings window, Keyboard page (capture UI over `KeymapStore.set`), General (tray, autostart), About (problems, debug build), `SETTINGS_INDEX`, project rename/remove | settings | Search |
| Accounts: "Link" dialog, avatar letters, removal of `defaultProfile` | accounts | side bar, first steps |

Hot spots (many areas edit them): `components/AppShell.svelte`, `stores/index.ts`, `stores/ui.svelte.ts`, `stores/layout.svelte.ts`, `layout/tabs.ts`, `keys.ts`, `components/chat/header/slots.ts`, `i18n/en/{app,layout,sidebar,terminal,attention}.ts`, `app.css`, `dev/mocks/{index,areas,sidebar,world}.ts`, `scripts/ui-snapshot.mjs`, `c5.test.ts`, `slots/slots.test.ts`, `src-tauri/src/{settings,ipc,lib,window,quit}.rs`, `src-tauri/src/ipc/acl_commands.rs`, `lib/ipc/bindings.ts`, `crates/monolith-browser/src/{engine,windows/tab}.rs`.

Order: DS-1 (alone) -> **SH-1** beside AI-1, GT-1, DS-2, DS-3 (BR-1 after SH-1: both touch `engine.rs` and `browser/mod.rs`) -> **SH-2** (after DS-3) -> everything else in parallel (chat, agents, changes, files, context, git, browser, accounts, settings) with **SH-3** and **SH-4**; AI-4 after SH-4's part of `window.rs`. After SH-2 the old views run inside the new panels as adapters: agents = `ActivityTab`, changes = `ChangesTab` + `GitPanel`, files = `FileTree` + `SearchPanel`, context = `UsageTab` + `ExtensionsTab`; a panel area replaces its one line in `PANELS`.

### 7.1 Where the sibling specs touch this one

| Point | There | Ruling |
|---|---|---|
| Inbox page, its words, "Stop all", marks and waiting rows | `agents-inbox.md` 2.0, 2.3, 5.1 (AI-3) | Built there. The tab, the side bar row, the count and an interim page: SH-2. SH-1 creates `attention/marks.ts` and `attention/inbox.ts` under those names |
| Tray, start with Windows, quit, second instance, taskbar count, toasts | 2.6, 2.7, 6.2-6.6 (AI-4) | Built there. SH-4 keeps bounds, the theme at start and the terminal |
| Output of a background command | D1: in the Agents panel | Adopted: no output tabs in the terminal panel |
| `ui.openAgents`, `ui.openInbox`, the registry entry of a panel | 5.2, 7 | SH-1 provides them over `layout` (5.2, 5.5) |
| Ctrl+J with nothing waiting | 2.8: opens the Inbox | Adopted |
| Activity files, `StatusBar`, `InboxButton`, slots | 3 | SH-2 removes the shell's slots and the bar, AI-2 and AI-3 the activity files |
| Overlays over the engine | `browser.md` 2.0: registry, holes, picture | Every floating part of the shell is a DS wrapper and registers itself; nothing in the shell hand-makes an overlay |
| Chords a page hands over | 6.4: never Enter, Backspace, Escape, Delete, Space, Period | Adopted (6.4 here) |
| Split | 2.9, 5.3, B8 | `layout.split`, its storage in the layout record and the two columns: SH-1, SH-2; the rule, the button and the behaviour inside: BR-4 |
| `win.focused` | 2.0 rule 6, BR-4 | SH-1 gives `stores/window.svelte.ts` the second input (`engineFocused`), BR-4 feeds it |
| List radius | 10 in Inbox, popovers, settings | 8 (`CardList`, DS C6) |
| Layers, terminal colours, start script, notices' look | `design-system.md` 2.3, 2.7, 5.4, 7 | Taken from there; the table of terminal colours lives there only |
| Git tab and Changes panel | `git.md` 7 | `TABS.git`, `layout.openGit`, `PANELS.changes`, `COMMANDS`, container `content` as specified here; the mark, the pick and all states are GT-2's |
| A command in a new terminal tab (the project's "Run" for a new worktree) | `git.md` 7, `git-profiles.md` 2, 6.16 | The core command and the start arguments: `git-profiles.md`; the tab: 2.8 here, `shellPanel.openSetup`. Variables for shells (`tool_env`): `git-profiles.md` 6.14 and `git.md` 6.3, one of them in `shells/env.rs` |
| Context panel: remembered tab and open groups, `ui.openContext(tab, item)`, red mark | `context-tools.md` 2.0, 5 | `layout.context` in the layout record (SH-1); `ui.openContext` = `openPanel('context', { tab, item })`; `PanelEntry.mark` knows `failed` |

---

## 8. Work packages

### SH-1 Layout model, keymap, registries, reference mocks (L; Rust: small)
- Scope: 5.1-5.5, 6.2 (`ui.keymap`), 6.4, `chats.ts` helpers, `attention/{marks,inbox}.ts`, project in view, 5.8 (mock world `ref`, snapshot split and `sizes.mjs`). Old chrome keeps working over the compatibility getters.
- Files: `layout/strip.ts`, `stores/{layout,ui,keymap,window}.svelte.ts`, `keys/*`, `components/shell/{registry,commands,dialogs}.ts`, `chats.ts`, `attention/{marks,inbox,model}.ts`, `terminal/{keys,folder}.ts`, `browser/{store,model}`, `settings.rs`, `browser/mod.rs`, `crates/monolith-browser`, `dev/mocks/reference.ts`, `scripts/ui/*`.
- Accept: strip tests (left neighbour, temporary tabs, no chat, an unreadable record is the default (R20), 60 cap never drops unsaved, projects and chats removed, `docs/X.html` = `docs/x.html`); layout survives a reload; project in view equals the composer's project with nothing picked (B8); keymap: rebinding, conflict, reset, AltGr, terminal rule, modal rule; engine chords follow and refuse the chat's keys; every `ui.panel*` writer mapped; an idle chat with a running agent is working, one with a dev server is not; `svelte-check`, lint, vitest, clippy, cargo-test green.
- Depends on: DS-1.

### SH-2 Title bar, strip, + menu, side bar, right-panel frame (L)
- Scope: 2.1-2.7 (Inbox: tab, row, count, interim page), 2.10 frame, 2.13, the split's geometry, removals of section 3 that belong to them (status bar, context panel, old palette triggers, footer).
- Files: `components/shell/{AppShell,TitleBar,WindowControls,TabStrip,Tab,PlusMenu,FilePicker,SideBar,SideRow,ProjectGroup,ChatRow,CenterArea,HeaderBar,PanelButtons,RightPanel}.svelte`, `i18n/en/shell.ts`, `app.css`, deletions.
- Accept: `ref:work|plus|plusf|plusg|tabs|bare|new|files` (and `ref:inbox` once AI-3 has its page) pass `sizes.mjs` in both themes and match the PNGs by eye; nothing else in the title bar; buttons do not move when a panel opens; Ctrl+Shift+G opens Git on the first press with no list loaded and after a failed load (audit row 1); a sixth waiting chat is listed; active tab and selected row visible in Fog; no text under 12 px in `components/shell`; keyboard walk of strip, + menu, side bar; drag region and 56 px gap by a manual check; 900 x 560 scene; 60 projects with 2,000 chats: side bar renders under 50 ms, tab switch under 50 ms (`perf` scene).
- Depends on: SH-1, DS-2, DS-3.

### SH-3 Search, notices, problems, first steps (L; Rust: chats_search)
- Scope: 2.9, 2.11, 2.15, 2.16; `chats_search`; Undo of Archive (with the chat area's menu).
- Files: `components/shell/{SearchDialog,FirstSteps,Notices,ProblemStrip}.svelte`, `lib/search/*`, `stores/{notices,problems}.svelte.ts`, `chats_search.rs`, `crates/monolith-store`.
- Accept: Search finds an archived chat and a sentence of an old answer and scrolls to it; `chats_search` under 100 ms on 100,000 indexed texts; errors stay until closed; notices never overlap composer, Commit or the browser pane; first start without CLI, account or project shows one action per row; c5 scan lists updated and green (Search and notices name no other account and offer none).
- Depends on: SH-2; Settings (`SETTINGS_INDEX`) for full rows (falls back to sections).

### SH-4 Terminal panel and window (M; Rust: bounds, theme at start)
- Scope: 2.8, 2.17 without tray and quit, 6.3.
- Files: `components/terminal/*`, `terminal/{panel.svelte,names,theme,controller,shells}.ts`, `window_state.rs`, `window.rs`, `app.html`, `tauri.conf.json`.
- Accept: `ref:term` in both themes; one shell per tab, names with project; a theme change recolours open terminals; the input-gate and "no chat reaches a shell" tests still pass; size, position and maximized survive a restart, a lost monitor centres the window; no white or black flash in either theme (recorded at 50 ms).
- Depends on: SH-1 (store), SH-2 (place).

---

## 9. Bugs and risks

Audit list, re-checked:

| Audit bug | Found at | Where it is fixed |
|---|---|---|
| Git stays silent | confirmed: `git.hasRepos` returns false while it starts the listing (git/store.svelte.ts:159-167), `ensure` never retries after an error (:150), the view is not listed (project-views.ts:33-35), so the chord is dropped (AppShell.svelte:153-158, 165-170) | SH-2 (`openGit` needs no list), Git area (states, retry) |
| Active tab invisible in the light theme | confirmed: white 6.5 % (TabStrip.svelte:204, ChatTab.svelte:135); also Fog `selected` on `side` = 1.039:1 | SH-2, DS (2.18) |
| A click on an open panel tab folds the section | confirmed: ContextPanel.svelte:45-56 | SH-2 (panel replaced) |
| A chat waits and is not listed | confirmed: `slice(0, VISIBLE_CHATS)` chats.ts:95 | SH-1 `listedChats` |
| Archive in one click, without undo | confirmed: ChatRow.svelte:127 | SH-2 removes it, SH-3 Undo |
| "Background" means two sets | confirmed: status count chats.ts:113 against tasks aggregates.ts:37-49, 176 | removed |
| Dead items | confirmed: ContinueAccountItem:19, AccountChip:87, ProjectsSection:76 | accounts, settings |
| Esc, cards, composer, ghost account rows | not this area | chat, accounts |

New findings:

| Id | What | Where |
|---|---|---|
| B1 | Global shortcuts act while a modal dialog is open: Ctrl+W closes a tab behind Settings, Ctrl+Shift+N leaves a dialog over another screen | AppShell.svelte:160-208 |
| B2 | Opening the 61st tab removes the least recent one without the close guard: a file with unsaved edits loses its tab, its `FileDoc` stays dirty and unreachable | layout/tabs.ts:120-124, layout.svelte.ts `#update` |
| B3 | Closing the window loses unsaved edits that autosave cannot write (conflict, read-only, agent writing; every edit once "Save automatically" is off): `quit::intercept` looks at sessions only, the UI has no close guard. Fixed by AI-4 with the request of 2.17 | quit.rs:65-78; no `onCloseRequested` in the UI |
| B4 | Error notices vanish after 6 s and the fourth notice drops the first, errors included | Notices.svelte:15-19, notices.svelte.ts:23 |
| B5 | Inbox, taskbar and side bar count different things (cards against chats) | attention/model.ts:17-31, chats.ts |
| B6 | A window a page opens lands in the tab set on screen, not in its opener's project | browser/store.svelte.ts:441-449 (gone with one strip) |
| B7 | A module-level key listener arms "focus the search field" on every Ctrl+Shift+F, even when the chord did nothing; the next time Search shows it steals the focus | workspace/searchSession.svelte.ts:131-138 |
| B8 | With nothing picked, the home composer shows a project while the rest of the app has none: no panel, no quick open, terminals in the home folder | TitleBar:29, AppShell:47, terminal/folder.ts:19 against Composer:52 |
| B9 | AltGr+B triggers the panel on layouts where it types a letter | keys.ts:79-83 |
| B10 | Notices cover Send, Stop and the old status bar; over a browser page they cut the pane | Notices.svelte:22 |
| B11 | Light theme starts with a black frame (window colour and `class="dark"` are fixed) | tauri.conf.json, app.html, AppShell theme effect |
| B12 | 19 lines of the shell and 418 in all components use text under 12 px | grep `text-\[(8|9|10|11)...px\]` |
| B13 | Quit dialog speaks of terminals that chats do not have | i18n `quit.body` |
| B14 | Storage keys of removed projects stay for ever | layout.svelte.ts |
| B15 | The id of a file tab folds the case of its folder but not of its path, so one file can have two tabs on Windows (`docs/X.html`, `docs/x.html`) and two dirty documents | layout/tabs.ts:65-67 |

Risks:
- **Parallel edits** of the hot spots in section 7; SH-1 and SH-2 must land before the panel areas start, or they rebase on the compatibility getters.
- **Rename and data:** the webview storage keys changed their prefix and the data root its name; nothing moves or reads the old ones (plan R20), so a data root of an older build starts with an empty strip (harmless).
- **Native browser window:** anything drawn over it must be an overlay of the registry (until that lands: match `OVERLAYS`, `data-slot="popover-content"`, `role=dialog|menu|listbox`); the + menu, Search and the tab menus are; a hand-made overlay is invisible over a page.
- **Two areas in one file:** `window.rs`, `attention/*` and `stores/ui.svelte.ts` are edited by this area and by AI-1..4; the order in 7 keeps them apart.
- **Keyboard changes** (Ctrl+N, Ctrl+J, Ctrl+.) collide with habits and with WebView2 only if accelerators were on (they are off in the main window, filtered in the pane).
- **Hidden-window reads:** a tray-hidden window must count as not visible (AI-4 sets the webview invisible), or open panels keep polling.
