# Redesign spec FE: files, find in files, file tab, viewers, language servers

**After the quality round** (2026-11-27): 2.18 lists what the code does differently on purpose. Lines that name Codex or `providers-codex.md` describe nothing that is built (plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)); lines that name a migration, `migrate.ts` or the conversion of stored tabs are void (R20, [ADR 0036](../../adr/0036-no-migrations-while-in-development.md)).

Screens: `files`, `file`, `chd`, `plusf`, `sedit` of the UI reference, plus what is not drawn: find and replace
in files, quick open (Ctrl P), Blame, problems, references, viewers, the unsaved file, language servers.

Reading rules. The reference wins over the current UI. Token names are the reference's (`ground`, `side`,
`card`, `selected`, `line`, `lineStrong`, `text`, `textNav`, `textMuted`, `textFaint`, `hover`, `primary`,
`onPrimary`, `attentionText`, `attentionFill`, `okText`, `errorText`, `codeKeyword`); the token package decides
the CSS variable names. Paths are relative to the repository root; `lib/` means `apps/desktop/src/lib/`,
`components/` means `apps/desktop/src/lib/components/`, `src-tauri/` means `apps/desktop/src-tauri/src/`.
"Agent" means any provider's agent. Nothing in this area is smaller than 12 px.

Siblings read for this spec (same folder): `shell.md`, `design-system.md`, `git.md`, `chat.md`, `accounts-settings.md`,
`agents-inbox.md`, `browser.md`, `context-tools.md`, `providers-codex.md`. Where they overlap with this area, 7.3 says who
builds what; their parts are named here only as far as this area touches them.

Primitives carry the names of `design-system.md` 2.10: `Bar`/`HeaderBar`, `Chips` (22 px pills), `SearchField` and
`FieldToggle`, `TreeRow` (28), `Strip` (48, icon 17, buttons 30), `Popover` (radius 12), `Menu` (rows 36),
`ContextMenu` (230 wide, rows 32, 13 px, no icons), `Dialog lg` (520), `CardList`, `SettingRow`, `Switch`, `Select`,
`Button` (`primary`, `quiet`, `ghost`, `outline`; `sm` 26, `strip` 30), `IconButton`, `EmptyState`/`ErrorState`/
`LoadingState` (scales `page`, `panel`, `row`), `DiffRows`, `PickList`. Colours of code and editor are the DS tokens
`--syn-*`, `--editor-*`, `--diff-*`.

---

## 1 Current state

### 1.1 Files and responsibilities (LOC)

| Where | Files (LOC) and what they do |
|---|---|
| `components/workspace/` | `EditorTab` 24 lazy host; `EditorPane` 370 toolbar (breadcrumbs, edited-by, Add to chat, Edit with Claude, Review N), states, Ctrl S; `CodeEditor` 53 hosts the CodeMirror view; `CompareView` 67 MergeView disk/buffer; `ConflictBanner` 111; `EditorFooter` 139 status bar items; `UnsavedDialog` 48; `FileTree` 884 tree with all file operations; `SearchPanel` 676 find/replace view; `QuickOpen` 333 Ctrl P dialog; `ProblemsPanel` 149 bottom panel view; `PreviewTab` 17 and `PreviewTabView` 211 viewer host; `ReviewTab` 306 and `ReviewHunk` 217 review queue and diff tab; `RefusedFolder` 35; `ViewerFrame` 56 and `ViewerFrames` 60 (one frame host over the centre, `z-[1]`) |
| `components/workspace/lsp/` | `CodeActionMenu` 43, `EditPreviewDialog` 77, `HoverCard` 12, `LspCard` 122 (first start, crash, untrusted), `LspStatus` 94 (status bar), `OutputDialog` 33, `ServerPrompt` 109 and `ServerPromptHost` 18 (first-open install popup) |
| `components/workspace/viewers/` | `ArchiveViewer` 253, `CadViewer` 90, `DataGrid` 109, `DataViewer` 193, `DocBlocks` 104, `DocImage` 76, `DocumentViewer` 198, `EpubViewer` 219, `ExternalViewer` 53, `FontViewer` 231, `HexViewer` 169, `HtmlViewer` 154, `ImageViewer` 192, `JsonViewer` 226, `LinesViewer` 198, `MarkdownViewer` 66, `MediaViewer` 97, `ModelViewer` 455, `NotebookOutputs` 98, `NotebookViewer` 208, `OfficePages` 109, `OfficeViewer` 35, `PdfViewer` 396, `PreviewNotes` 23, `PreviewProblem` 57, `TableViewer` 148, `modelState.ts` 24, `types.ts` 46 (`VIEWERS` registry, `ViewerProps`) |
| `lib/workspace/` | `store.svelte` 389 `FileDoc`, `FilesStore` (docs, roots, watches, close guard); `files` 67 app wiring; `autosave` 102; `agents` 114 write tools, edited marks; `open` 86 open a file as a tab; `goto` 39 default root, `openAt`; `preview` 342 which viewer; `previewTabs` 56, `previewData` 176; `tree` 130 tree model; `search` 189 and `searchSession.svelte` 138; `quickOpen` 101 and `quickOpenState.svelte` 13; `review` 518 and `review.svelte` 349 review queue; `links` 371, `roots` 38, `refused.svelte` 29, `external` 57, `eol` 279, `indent` 53, `reload` 98, `outline` 31, `ansi` 173, `hex` 114, `jsonTree` 277, `jsonClient` 61, `json.worker` 30, `table` 28, `languages` 57, `index` 202 (`WorkspaceApi`) |
| `lib/workspace/editor/` | `buffer` 508 text, save, reload, conflict; `setup` 330 extensions, theme, size bands; `languages` 92; `marks` 77 change bars and flash; `outline` 112; `review` 343 inline Keep/Revert; `services` 26; `active.svelte` 28 status bar bridge |
| `lib/workspace/lsp/` | `clients.svelte` 533 which server for which buffer; `server.svelte` 292; `features` 389; `edits` 295; `requests` 89; `transport` 123; `workspace` 156; `problems.svelte` 130; `protocol` 167; `settings.svelte` 99; `ui.svelte` 66; `port` 80; `languages` 75; `uri` 53; `plain` 27; `active.svelte` 11; `testkit` 177 |
| `lib/viewers/`, `lib/lsp/` | frames, document client, protocol, files, model, units (1,121 without tests); `store.svelte` 271 (`LspStore`, `LspPromptStore`), `port` 133, `model` 87, `languages` 46 |
| Settings | `components/settings/languages/`: `ServerRow` 203, `FeaturesPanel` 168, `ServersPanel` 110, `LanguagesSection` 11, `panels.ts` 13; `components/settings/TerminalSection` 99; section ids `languageServers`, `terminal` |
| Layout glue | `layout/tabs.ts` 306 (`TabKind = chat, file, preview, diff, review, gitRepo, browser`, one set per project), `stores/layout.svelte.ts` 282, registries `components/layout/{tab-kinds 35, project-views 45, bottom-panels 32}`, `components/statusbar/{EditorItems 12, LspItem 10, slots 37}`, `components/notices/slots.ts`, `keys.ts` 113, `CommandPalette` 332, `AppShell` 257 |
| Rust, files | `crates/monolith-workspace/src/`: `lib` 842, `index` 719, `search` 666, `win` 488, `write` 473, `guard` 441, `watch` 431, `kinds` 429, `preview` 391, `walk` 380, `deny` 353, `lines` 340, `table` 320, `text` 300, `win_write` 222, `roots` 218, `ops` 197, `thumb` 185, `paths` 179, `gitignore` 165; tests `hostile` 467, `write` 390, `search` 357, `preview` 215, `logs` 202, `watch` 141, `search_perf` 129, `big_log` 62, `idle_cpu` 58. Types in `monolith-core/src/{search,workspace}.rs`. `crates/monolith-preview`: about 10,500 lines of parsers |
| Rust, desktop | `src-tauri/workspace/`: `mod` 396, `fs` 287, `ops` 108, `preview` 155, `search` 103, `review` 480; `external` 542, `external/freecad` 178, `office` 494, `fsproto` 310, `viewproto` 333, `lsp_manager` 866, `git` 1,256, `git/tests` 675, `settings` 268, `quit` 132 |
| Rust, language servers | `crates/monolith-lsp-manager/src/`: `lib` 1,007, `catalog` 593, `net` 461, `install` 444, `extract` 383, `updates` 365, `host/mod` 304, `verify` 280, `detect` 249, `store` 243, `launch` 229, `licence` 198, `host/frame` 171, `state` 129, `grant` 69; `catalog/servers.toml` 17 entries (rust-analyzer, clangd, basedpyright, pyright, ruff, typescript-language-server, vscode-langservers-extracted, yaml, bash, tailwindcss, lua, marksman, tinymist, zls, texlab, jdtls, Node runtime): no Svelte, no Go; `crates/fake-lsp` 690 |
| Rust, git | `crates/monolith-git/src/`: `porcelain` 545, `run` 388, `write` 357, `history` 334, `repo` 303, `includes` 224, `discover` 186, `location` 181, `links` 127, `lib` 135. No blame; stdin of every git run is null; diff context fixed at 3 |

### 1.2 Stores and stored state

- `FilesStore` (`lib/workspace/store.svelte.ts`): `docs: SvelteMap<tabId, FileDoc>`, roots per scope, one watch
  per root, close guard through `layout.closeHooks`. `FileDoc`: status, dirty, saving, saveError, access, lossy,
  conflict, deleted, meta, eol, language, indent, band, cursor, comparing, wrap, whitespace, `buffer`.
- `SearchSession` per project (`searchSession.svelte.ts`): boxes, toggles, results, collapsed, dismissed, run id.
- `LspStore`, `LspPromptStore` (`lib/lsp/store.svelte.ts`), `LspClients`, `problems`, `languageSettings`.
- `LayoutStore`: tab sets per project in `localStorage` `monolith.layout.tabs.<project>`.
- `localStorage`: `monolith.quickOpen.recent`, `monolith.review.<chat>`, `monolith.review.chats`,
  `monolith.layout.panel.<project>`, `monolith.layout.panelWidth`, `monolith.layout.bottom.<project>`.
- Settings keys (`src-tauri/settings.rs`): `editor.languages` (`{<id>: {enabled?, formatOnSave?}}`, at most 64),
  `terminal.defaultShell` (`auto`, `pwsh`, `windowsPowerShell`, `cmd`, `gitBash`, `wsl`). Autosave has no key:
  `Autosave.enabled` is never wired.
- Core state: `lsp\state.json` (choices, prompt answers, check on start), `lsp.confirm.*` settings rows (L16).

### 1.3 IPC of the area

- Files: `ws_roots`, `ws_refused_roots`, `ws_pick_file`, `ws_watch`, `ws_unwatch`, `fs_list`, `fs_stat`,
  `fs_resolve`, `fs_read_text`, `fs_open_text`, `fs_read_range`, `fs_line_index`, `fs_read_lines`,
  `fs_table_page`, `fs_capability_url`, `fs_capability_revoke`, `open_external`, `cad_status`, `fs_access`,
  `fs_write_text`, `fs_create`, `fs_rename`, `fs_copy`, `fs_trash`.
- Search: `ws_quick_open(root, query, limit, dirs)`, `ws_search(root, options, channel) -> id`,
  `ws_search_cancel(id)`, `ws_replace(root, options, replacement, files) -> ReplaceOutcome[]`.
- Previews: `preview_tables`, `preview_table_page`, `preview_archive`, `preview_archive_entry`,
  `preview_document`, `preview_part`, `preview_epub`, `preview_epub_chapter`, `preview_notebook`,
  `preview_font`, `preview_tree`, `preview_release`, three `office_*`, `viewer_status`.
- Review: `review_write`, `review_trash`. Git diffs: `git_diff(repo, DiffSource)`, `git_status`, `git_repos`.
- Language servers: `lsp_overview`, `lsp_install`, `lsp_install_update`, `lsp_cancel_install`, `lsp_remove`,
  `lsp_check_updates`, `lsp_set_check_on_start`, `lsp_set_choice`, `lsp_use_installed_node`, `lsp_prompt`,
  `lsp_prompt_answer`, `lsp_launch_preview`, `lsp_confirm_start`, `lsp_start`, `lsp_send`, `lsp_stop`,
  `lsp_output`.
- No events. Channels: `FsChangeBatch {root, changes, folders, rescan, git}`, `SearchEvent {files | done}`, LSP
  message bytes and `HostEvent`.
- Limits: pattern 4,096 bytes; `PREVIEW_UNITS` 240, `PREVIEW_BEFORE` 26, `LINE_MATCH_CAP` 200, `SEARCH_LINE_CAP`
  20,000, `SEARCH_FILE_CAP` 16 MiB, batch 16 ms, `REPLACE_CAP` 5,000 files; index 500,000 entries, 6 roots, 200
  answers; editor full band 5 MiB, editable 20 MiB, long line 128 KiB; `fs_list` 20,000 entries; git status 5,000
  files, 32 repositories, diff 4 MiB, untracked text 1 MiB, read timeout 60 s. Measured on 200,000 files: quick
  open 24 ms, first search result 29 ms.

### 1.4 Tests that pin behaviour

`lib/workspace/`: `autosave`, `buffer`, `eol`, `explicitSave`, `links`, `batch`, `outline`, `preview`,
`previewData`, `quickOpen`, `refused` (renders FileTree, SearchPanel, GitPanel, RepoTab), `reload`, `review`,
`reviewQueue`, `search`, `tree`, `viewers`; `editor/review`; `lsp/clients`, `e2e`, `formatOnSave`, `pure`.
`lib/viewers/*.test.ts`, `lib/lsp/lsp.test.ts`, `lib/git/{diff,graph,model,store}.test.ts`,
`lib/layout/tabs.test.ts`, `lib/stores/layout.test.ts`, `components/layout/registries.test.ts` (exact kind and
panel lists), `lib/keys.test.ts`, `lib/chat/{ranges,mentions}.test.ts`, `i18n/areas.test.ts`. Rust: the workspace
tests of 1.1, unit tests in `search.rs` (the replacement cases are mirrored in `search.test.ts`), `write.rs`,
`settings.rs`, `lsp_manager.rs` (spawn counter gates; a source scan that counts 10 `UserClick::clicked(` and
forbids `ScheduledCheck` elsewhere), `ipc/acl.rs`, `git/tests.rs`, `crates/monolith-lsp-manager/tests/*`,
`crates/fake-lsp/tests/*`. `scripts/ui-snapshot.mjs` scenarios: `layout-files`, `layout-path`, `layout-project`,
`live-layout-*`, `preview-*`, `live-editor`, `live-lsp-*`, `live-preview-*`, `settings-lsp*`, `lsp-prompt`,
`chat-panel-changes`.

---

## 2 Target

### 2.1 Files panel (`files`)

**Frame.** Right panel 392 px (ground `side`, left border 1 px `line`), owned by the shell. Header 46 px, title
"Files" 600 with a tooltip that holds the panel root's path, four panel buttons at the right end. Body padding
10 8, one vertical scroller. No toolbar, no folder switcher, no cards, no counters: the tree is flat.

**Field.** 30 px high, full width (375), margin-bottom 6, radius 8, border 1 px `lineStrong`, ground `card`,
padding 0 11, gap 9, search icon 14 `textFaint`, placeholder "Find in files" `textFaint`, 13.5 px. At rest it looks
exactly like the picture. Behaviour in 2.2.

**Rows.** 28 px pitch, no gap, 13 px text, radius 6, gap 9, padding-left `8 + 15 * depth`, padding-right 8, colour
`textNav`; hover ground `hover`; selected rows ground `selected`, colour `text`. Folder row: chevron 13 (`chev`
closed, `down` open) `textMuted`, folder icon 15 `textMuted`, name. File row: 13 px spacer, file icon 15, name. No
indent guides. Name truncates with an ellipsis; tooltip is the relative path. A link (junction, symbolic link)
shows a 13 px link icon `textFaint` after the name; it is never followed.
`.git` is not listed. Ignored and hidden entries: name and icon `textFaint`. Sorting: folders first, then names,
case aside, numeric (`a2` before `a10`).

**Git marks.** `git.marks(projectId)` and `folderMark(path)` of the Git area (`git.md` 5.1) give letter and folder
mark; an open Files panel counts as a visible Git view for `git_watch`. The same letters as in the Changes panel:

| Status code | Letter | Tone | Word (tooltip) |
|---|---|---|---|
| `??`, `A.`, `.A`, `AM` | A | `okText` | Added |
| `M`, `T` in X or Y | M | `attentionText` | Modified |
| `R`, `C` | R | `attentionText` | Renamed / Copied |
| `D` in X or Y | D | `errorText` | Deleted |
| `DD AU UD UA DU AA UU` | ! | `errorText` | Conflict (the "U" of the task; `git.md` 2.0 and DS use `!`, as VS Code does) |
| ignored | none | `textFaint` | Ignored by Git |

A marked file: name in the tone, letter at the right end, 13 px 600, in the tone. A folder with marks below it: name
in the tone plus an 8 px dot at the right end, margin 0 2; tone `attentionText`/`attentionFill` when anything below is
M, R, D or `!`, else `okText`/`okFill` (only A below). DS `TreeRow.status` needs `R` added. Untracked folders that
git lists as one entry (`dir/`) mark the folder and everything under it A. Deleted files that git still tracks appear as
ghost rows in their open folder (name `errorText`, letter D, sorted in place); a click opens the Diff, no other action
except Copy path. When the status is truncated, marks show for the listed files and folders above use what is known.
No marks while the status loads, none in a folder without a repository; a status error shows nothing in the tree
(the Changes panel owns that state).

**Panel root.** The panel shows beside chats, files and documents only (`shell.md` 2.6; Git, New chat, Inbox and
browser tabs have none). The folder whose tree shows: (1) a file tab: the root its target lies in; (2) a chat tab: the
chat's worktree, else its working folder when it is a root, else the project folder; (3) an unsaved new file: the last
root shown. Changing the active tab changes the root; every root keeps its own state
(expanded folders, selection, focus, scroll, search) for the run and in `localStorage` (expanded set at most 500
paths, scroll) per root path.

**Behaviour.**
- Click on a folder: fold/unfold. Click on a file: opens it as a preview tab (italic, replaced by the next), focus stays in the tree. Double
  click or Enter: a kept tab, focus goes to the editor. Middle click: a kept tab in the background. Ctrl click and
  Shift click select several.
- The file of the active tab is revealed (its folders open, the row is scrolled into view and gets ground
  `selected`) when the tab becomes active and the tree is not focused.
- Right click opens a `ContextMenu` at the pointer (Shift F10 and the Menu key at the row). On a file: Open; Open as
  text (only when the default is not Edit); New file; New folder; Rename F2; Duplicate; Add to message; divider; Copy
  path; Copy relative path; Show in Explorer; divider; Delete Del (danger). On a folder: New file; New folder; Rename; Find in folder; Add to
  message; divider; Copy path; Copy relative path; Show in Explorer; divider; Delete. On several rows: Add to message;
  Copy paths; divider; Delete. On the empty area: New file; New folder; Collapse all; Refresh. "Add to message" puts
  `@path` mentions into the draft of the chat that is open (nothing is sent); absent when no chat is open.
- The name box replaces the row: 24 px field, radius 6, border `lineStrong` (focus `text`, problem `errorText`);
  Enter commits, Esc cancels, leaving the field commits a valid name and cancels an invalid one. The problem shows
  under it, 12.5 px `errorText` on `card` with border: "Something with this name is already there.", "Names cannot
  hold \ / : * ? \" < > | or end with a dot or a space.", "This is not changed from here."
- Delete asks: dialog "Move to the Recycle Bin?" with the name (or "{count} items") and Cancel / Move to the Recycle
  Bin. Drag to move asks: "Move here?". Open tabs follow renames and moves (all modes); clean tabs of deleted files
  close, dirty ones stay with the "deleted" strip.
- Keyboard (focus in the tree): Up, Down, Home, End, PageUp, PageDown move; Right unfolds or goes to the first
  child, Left folds or goes to the parent; Enter opens, Space opens a preview tab; F2, Del, Ctrl A (siblings), F5
  (refresh), Ctrl C (copy path), Menu key (menu at the row); typing letters jumps to the next visible row that
  starts with them (700 ms buffer). The row that gets the focus is always mounted (windowing keeps it in the DOM).

**States.** Loading the first time: spinner 16 with "Reading the folder" `textMuted` at row position 1 after 150 ms
(a re-read keeps the old rows). Folder loading: a 28 px row with a spinner 13 under it. Empty folder root: "This
folder is empty." and [New file] (`quiet sm`). Folder that failed: row "Could not be read." with [Try again] (`ghost
sm`). Root failed: "This folder could not be read." and [Try again]. Refused root (the guard): the existing reasons
(data folder, protected place, not available) plus [Show in Explorer] or, for "not available", [Try again]. More
than 20,000 entries: last row "Only the first 20,000 entries are shown." No project: "No project is open." and [Add
project]. Not drawn and decided here: all of the above.

### 2.2 Find in files (designed here)

**Where.** In the Files panel. The field stays in place; while the query has text, the results replace the tree
under it; an empty query brings the tree back exactly as it was. There is no separate Search view. Entries:
Ctrl Shift F (opens the panel on Files, focuses the field, the editor's one-line selection becomes the query,
escaped when Regex is on), Ctrl Shift H (same plus the Replace row), a click on the field, "Find in folder" in the
tree menu, "Find in files" in the editor menu (selection as query), the Ctrl K row "Find in files: {text}".

**Field when focused or not empty.** `SearchField` with three `FieldToggle`s (22 x 22, radius 5) inside at the right:
`Aa` Match case (Alt C), `ab` underlined Whole word (Alt W), `.*` Regular expression (Alt R); on: ground
`selected`, colour `text`; off: `textMuted`. After them, only with text, a 22 px clear button (`x` 13). Tooltips:
"Match case Alt C", "Whole word Alt W", "Regular expression Alt R", "Clear Esc".

**Chips row** under the field (shown while the field is focused or the query, replacement or a filter has text):
height 30, `Chips`-sized toggles gap 6: `Replace`, `Filter`, `Context`; right side: spinner 13 and a 22 px stop button while
running, else a 22 px "Collapse all"/"Expand all" button when there are results. `Filter` shows as on while any
filter is set, even when its row is folded.

- `Replace` on: a second 30 px field, placeholder "Replace", inside it at the right the toggle `AB` Preserve case
  (Alt P); to its right, gap 6, [Replace all] (`quiet sm`, 26 px). Off: the row is gone, the text is kept.
- `Filter` on: two 30 px fields with placeholders "Only in, for example src/**" and "Not in, for example *.lock",
  then two rows 30 px with a switch at the right: "Ignored files", "Open files only".
- `Context` on: two lines before and after every match line.

**What is searched.** The panel root, as today (guard, deny rules, `.gitignore` unless "Ignored files", generated
folders, no links, binary and files over 16 MB skipped), plus the text of open editors with unsaved edits in place
of their disk text. Typing searches after 250 ms; Enter searches at once; a new search cancels the old one. Regex
syntax is the core's (Rust); the search works line by line.

**Results list** (one windowed list, rows of fixed heights by kind; everything 13 px unless said):

| Row | Height | Look |
|---|---|---|
| label "Names" / "Text" | 28 | 12.5 px 600 `textMuted`, padding-left 8; "Text" label only when "Names" shows |
| name match | 28 | padding-left 8, file icon 15, name with matched letters 600 `text`, folder `textFaint` truncated on its left side, git letter at the right |
| "Show more" (names) | 28 | `textMuted`, padding-left 32; 5 names first, 50 after |
| file | 28 | chevron 13, file icon 15, name, folder `textFaint` (left truncation), git letter; on the current row the letter gives way to [replace in file] (only with Replace on) and [dismiss] 22 px icon buttons |
| match line | 24 | mono 12.5; line number 34 px right-aligned `textFaint`, gap 10, then the preview line `textNav`, `...` when cut before; match ground `--editor-find`, radius 3; the current result's match `--editor-find-current`; the current row shows [replace] (with Replace on) and [dismiss] |
| context line | 24 | as a match line, all `textFaint`, no actions; an 8 px gap row between separate groups |
| end notes | 28 | 12.5 `textMuted`, with one action |

With Replace on, every match shows struck on `errorText` 15% followed by the new text on `okText` 15%. Rows that
cannot be replaced (guarded, undecodable, linked, read-only root) keep the plain look and show a 13 px lock icon
`textFaint` at the right with the reason as its tooltip. No result counts anywhere in the list.

**Order.** Names first (hidden when Regex is on or any filter is set, because names do not use them), then text
results by path: folders before files, case aside.

**Opening.** Click or Enter on a match line: the file as a preview tab at the match, the match selected and
flashed, focus stays in the list; double click or Ctrl Enter: kept, focus to the editor; middle click: background.
A file whose default is Preview opens in Edit when the result has a line. F4 / Shift F4 go to the next / previous
result from anywhere outside a terminal (as a preview tab; wraps). Dismiss removes a row from the list (Del); a
file with nothing left goes too. No action is on hover only (DS rule 10): the current row, its menu and the keys. Row `ContextMenu`: Open; Open and keep; Replace here (with Replace on);
Dismiss; Copy line; Copy path; Search only in this folder; Leave this folder out.

**Keyboard.** In the query: Enter runs now, and when the results are current moves to the first result; Down moves
to the first result; Alt Down / Alt Up walk the history; Down in an empty field opens Recent; Esc: stops a running
search, else clears the text, else (empty) moves the focus to the tree; Alt C, W, R, P toggle; Tab order: query,
toggles, chips, replace, filters, results. In the results: Up, Down, Home, End, PageUp, PageDown; Right/Left unfold
and fold a file; Space folds; Enter, Ctrl Enter as above; Del dismisses; Ctrl Shift 1 replaces the focused row;
Ctrl Alt Enter = Replace all; Esc back to the query; typing a letter goes back to the query with that letter.

**History.** The last 20 searches per project (query, toggles, filters; newest first, no duplicates), stored in
`localStorage` `monolith.find.recent.<projectId>`; an entry is added when a result opens, a replace runs, or the
text stays unchanged for 2 s with results. Recent popover: under the field, same width, rows 28, 8 entries, query in
mono, filters `textFaint`; Enter or click restores the whole entry; Del removes one; last row "Clear recent".

**Streaming and size.** Results stream (core batches 16 ms); the list updates at once for the first batch and then
at most every 100 ms; a batch never moves the row under the pointer or the focus (scroll position is anchored to
the first visible row). Limits: 20,000 lines, then the end note "Stopped at 20,000 lines." with [Show more], which
runs again up to 100,000. Collapsing state, dismissals and scroll survive panel switches.

**Freshness.** While results show, watcher batches re-search just the files that changed (at most 64 paths per
300 ms, `only`), keep their place and fold state, and drop files without matches. A rescan or more than 64 paths
puts the note "Files changed since this search." with [Search again] at the top of the list instead.

**Replace.** A single row or file replaces at once; "Replace all" opens a dialog (title "Replace in {n} files?", or
"Replace in 1 file?"; body: old text and new text in two mono lines, or "Delete the matches." when the new text is
empty; a bordered list of the first six files with folders, with Regex on each with its first new line as the core makes it,
"and {n} more"; below it, only when needed, "Left out: {n} files that cannot be changed here." and "Only the results shown are replaced." when the search stopped at its
limit; buttons Cancel `ghost`, Replace `primary`). Files open in an editor change in their editor as one undoable edit
(and save when autosave is on and they were clean); all other files are written by the core, each only over the
version the search showed. After it: notice "Replaced." with [Undo] (sticky until closed or the next replace; puts
back every file still as the replace left it and undoes the editor edits), or "Replaced, except {n} files that changed meanwhile." with [Undo].
Replaced rows leave the list without a new search; files that conflicted stay and are searched again. Preserve
case: an all-upper match gives an all-upper replacement, all-lower gives all-lower, a capitalised one gives a
capitalised one; parts split at `-` or `_` follow the same rule when both sides have the same number of parts.

**States.** Running and nothing found yet (after 150 ms): "Searching". None: "No results." Bad expression: red
field border and under it 12.5 `errorText` "Not a valid expression: {reason}." A line break in the expression:
"Search works line by line." Bad filter: the same under its field, "Not a valid pattern." Could not run: "The search
could not run." [Try again]. Stopped by the user: results stay, note "Stopped." [Search again]. Large files: end note
"Files over 16 MB were not searched." Refused or missing folder: the states of 2.1.

### 2.3 Problems and references (lists of the Files panel)

The bottom panel keeps only the terminal. Two more lists show in the Files panel body in place of the tree; a back
row (30 px, chevron left 13, "All files" `textMuted`) returns to the tree.

- **Problems** (Ctrl Shift M, the mark in a file header, the Ctrl K command): title "Problems" 17 px 600 under the
  back row; groups by file (28 px file rows as in 2.2, the active file's group first), then problem rows min 28 px:
  severity icon 15 (`errorText` error, `attentionText` warning, `textMuted` information and hint), message up to two
  lines, line number 12 px mono `textFaint` right; source and code in the tooltip. Click opens the file at the
  range; menu: Open, Quick fix, Copy text, Add to message. F8 / Shift F8 go to the next / previous problem of the
  file. Covers the open files of the project, as today. Empty: "No problems." No language server runs: "No language
  server runs for the open files." [Languages] (opens Settings, Editor and terminal).
- **References** (Shift F12 or the editor menu): title "References" 17 px with the symbol in mono 12.5 `textFaint`;
  rows as text results; previews read lazily for rows on screen. States: spinner with "Looking", "No references.",
  error line with [Try again].

### 2.4 Find a file: the + menu's second step and Ctrl P (`plusf`)

Built by the shell (`shell.md` 2.4: steps, keys, states; `components/shell/FilePicker.svelte`, list logic in
`search/files.ts`, shared with Ctrl K). As drawn: popover 330 under the +, padding 6; head 32 with the back button "File"
and the project button ("atlas" and `down`, ghost small 26); field 34 on `ground`, "Find a file"; rows 36 (padding 6 10,
gap 11, icon 16, name `text`, folder `textFaint` on the same line); after a 1 px `line` the row "New file" (`plus`,
`textMuted`). The Ctrl P dialog of today goes. What this area fixes for it:

- A pick calls `openFile(target, stat, { keep: true, line })`; HTML goes to the browser (2.12). Ctrl Enter opens in the
  background and keeps the popover.
- The query language stays (`quickOpen.ts` `parseQuickQuery`): `name:12`, `:12`, `@name`. Symbols come from
  `BufferHandle.outline()` of the file on screen (icon by kind, container `textFaint`). Ctrl G opens the step with `:`,
  Ctrl Shift O with `@` (`ui.plus` with preset text).
- "New file" calls `layout.openUntitled(projectId, name?)` (2.13); the typed text becomes the suggested name.
- Empty text: the shell's order (open files by recency, earlier picks, root entries); earlier picks come from
  `monolith.files.recent` (per project, 30), which `openFile(..., { keep: true })` feeds whatever the mode.

### 2.5 File tab: one kind, four modes (`file`, `chd`)

**One tab per file.** The kinds `file`, `preview`, `diff`, `review` become one kind `file` with a mode: Preview, Edit,
Diff, Blame. Opening a file that is open activates its tab (folder and path without case) and switches mode, line or
diff source as asked. The preview flag of a tab (italic title, replaced by the next one; kept by an edit, a double click,
Enter or a drag) stays. Unsaved edits: the 8 px dot of `shell.md` 2.3.

**Header** 46 px (`HeaderBar pad=18`, lines at y 45 and y 90 of the window):
1. name, 600 `text`, a button (underline on hover, offset 3 px) that opens the file popover (2.6);
2. folder relative to the root, `textMuted`, truncated on its left side (`MonoText path` look, not mono); a file of a
   worktree or an added folder shows that folder's name first; picked files show their full folder;
3. optional state words `textFaint` 12.5: "Waiting for the agent" (autosave holds back), "Saving" (after 400 ms);
4. spacer;
5. problems mark: 15 px icon button (`errorText` when the file has errors, else `attentionText`), only with errors or
   warnings; opens 2.3;
6. `Chips` (role tabs): Preview (when there is one), Edit, Diff, Blame; for a file in conflict Diff reads Merge (`git.md`
   2.10);
7. the panel buttons of the shell when no panel is open.

Under 520 px of header width the folder goes; under 400 px the chips become one chip (the current mode and `down`) with
a pick menu of the others.

**Which chips and which default:**

| Files | Chips | Opens in |
|---|---|---|
| code and text | Edit Diff Blame | Edit |
| Markdown, CSV and TSV, SVG, logs and JSON lines, notebooks, glTF and OBJ text | Preview Edit Diff Blame | Preview |
| JSON, YAML, TOML, XML | Preview (tree) Edit Diff Blame | Edit |
| HTML | Preview Edit Diff Blame | the browser (2.12); with a line: Edit |
| images | Diff (old and new side by side, `git.md`) when the file is in a repository; else none | Preview |
| media, PDF, office, data, archives, EPUB, fonts, models, CAD, bytes | none | Preview |
| text over 20 MB | Edit | Edit, read-only lines |
| unsaved new file | none | Edit |
| deleted file with git history | Diff | Diff |

A link with a line or a search result opens Edit. The last mode the user picked by a chip is remembered per extension
(`localStorage` `monolith.file.mode`, Preview or Edit only) and wins over the table. Diff and Blame chips are always there
for text files; without a repository they show the states of `git.md` 2.3 (No repository with Create repository,
untrusted owner, refused, Git missing). Mode switches never touch the disk; leaving Edit flushes autosave.

**Keyboard in a file tab:** Alt 1..4 Preview, Edit, Diff, Blame (skips absent ones); Ctrl S save; Alt Left / Alt Right
back and forward through jumps (definition, reference, search result, problem, symbol, line; 50 per window, no buttons).

### 2.6 File popover (replaces every status bar item and the viewer toolbars' facts)

`Popover info` 344 (padding 14) under the name. Head: file icon 17, name 600, second line the absolute path 12.5
`textMuted` (wraps, selectable). Then one `CardList` of `KeyValueRow`-sized rows (36, padding 0 13, 13 px, name `muted`
left, value right, `down` 12 when it opens a choice):

| Row | Value | Action |
|---|---|---|
| Position | `Ln 91, Col 9`; with a selection `Ln 91, Col 9, 24 selected`; several: `3 selections` | turns into a field: type a line, Enter goes |
| Language | `Rust`, `Plain text`; in the plain band `Rust, no highlighting` | list with a filter; for this tab |
| Indent | `4 spaces`, `Tabs, 4` | 2, 4, 8 spaces, Tabs; Convert to spaces, Convert to tabs |
| Encoding | `UTF-8`, `UTF-8 with BOM`, `windows-1251, guessed` | Reopen with, Save with (15 common ones, filter) |
| Line breaks | `LF`, `CRLF`, `Mixed` | LF, CRLF: changes the whole file as one undoable edit |
| Wrap lines, Show spaces | `Switch` | for this tab |
| Language server | `rust-analyzer`, `Starting`, `Stopped`, `Off`, `Not installed`, `Folder is not trusted` | Restart, Stop, Output / Install (Settings, Editor and terminal) / Trust this folder |

For Preview these rows are the facts the viewer knows: Type, Size, Dimensions, Duration, Pages, Rows and columns, Sheets,
Encoding, Units, Triangles, Author, Version. Rows without a value are absent.
Then a list of actions (36 px rows): Copy path; Copy relative path; Show in Explorer; Open in VS Code, Open in Cursor, Open
in Zed (only the installed ones); Open in the default app (never for programs and scripts); Reload from disk (only
clean). Closes on Esc, outside click, action. For a picked file only the actions that work.

### 2.7 Strips under the header

One DS `Strip` at a time, the first that applies; the last action `quiet`, others `ghost`; tone `attention` or `error` for 1
to 4 (`role="alert"`), else plain (`status`). They never close by themselves.

| # | When | Text | Actions |
|---|---|---|---|
| 1 | the disk changed under unsaved edits | This file changed on disk while you were editing it. | Compare / Back, Use the disk version, Keep mine |
| 2 | deleted under unsaved edits, or deleted while open | This file was deleted on disk. | Close tab, Save again |
| 3 | save refused by the read-only attribute | This file is read-only on disk. | Not now, Overwrite |
| 4 | save failed | Not saved: {reason} | Try again |
| 5 | a draft was restored | Unsaved edits from last time are back. | Discard, Save |
| 6 | decode errors | Some characters do not read as {encoding}, so the file is read-only. | Reopen with |
| 7 | guarded file (2.13) | Agents read this file when they start. Saved only with Ctrl S. | none |
| 8 | managed settings | This file is managed on this computer and is read-only. | Show in Explorer |
| 9 | through a link | This file is reached through a link, so it is read-only here. | Show in Explorer |
| 10 | read-only root | This folder is read-only here. | none |
| 11 | over 20 MB | This file is over 20 MB and opens read-only. | Open in the default app |
| 12 | server crashed or failed (Edit) | {server} stopped. | Output, Restart |
| 13 | folder without Monolith trust (Edit, a server is on for the language) | Code intelligence needs trust in this folder. | Trust this folder |
| 14 | the server's program lies in the folder | {server} would run a program from this folder. | Review |
| 15 | Diff, Blame or Preview of a file with unsaved edits | Unsaved edits are not shown. | Save |

Review (14) opens a `Dialog lg` "Start {server}?" with the program and arguments in mono, the folder, Cancel / Start
(700 ms settle); Start records the confirmation for exactly that command line. Compare (1) shows the MergeView (2.8).

### 2.8 Edit mode

- **Text.** `text-code` (12.5 / 21 px), content padding 10 0, left padding 18, number column 24 px right-aligned
  `textFaint` (grows with the digits), gap 10. No active-line tint, no indent guides, no fold arrows at rest (as drawn).
  Fold arrows show in the gap while the pointer is over the gutter and stay on folded lines (also Ctrl Shift [ and ]); lint
  marks (8 px dot) sit in the left 18 px, the message card opens on hover and with F8. Change bars after a reload go; the flash of changed or revealed lines stays (`--editor-flash`, 700 ms). Caret
  `text` 1.5 px. Colours `--syn-*`, `--editor-*` (`--editor-line` and `--editor-guide*` are not used any more). The text
  scrolls on until its last line is at the top, as `file` draws it (line 86 at the top, nothing after 97).
- **Find bar** (Ctrl F, Ctrl H): floats at the top right of the text, 8 px from the top, 18 px from the right, 360 px
  wide, `card` with `lineStrong` border, radius 8, padding 6. Row 1: `Input sm` (26) with the toggles Aa, ab, `.*`; the
  words "3 of 12" / "None" 12.5 `textMuted`; previous and next (Shift Enter, Enter); close. Row 2 with Ctrl H: Replace field
  with AB; [Replace] [Replace all] (`quiet sm`). Alt L: only in the selection. Esc closes and returns the caret. The find
  text is shared between tabs of the window. Counting stops at 10,000 ("10,000+").
- **Language features** (when a server runs): completion, signature help, hover card, F12 definition, Ctrl F12
  implementation, Shift F12 references (2.3), F2 rename (preview dialog), Ctrl . quick fix, Shift Alt F format, lint.
  Words of the file complete when no server runs.
- **`ContextMenu`**: Go to definition F12; Find references Shift F12; Rename F2; Quick fix Ctrl .; Format Shift Alt F (only
  when a server serves them); divider; Cut, Copy, Paste; divider; Add to message (selection as `@path#12-20`, nothing is
  sent); Find in files Ctrl Shift F (selection); Copy path with line.
- **Compare** (strip 1): two columns 50/50 with titles "On disk" (read-only) and "Yours"; same text style; `--diff-add`,
  `--diff-del`, changed words `--diff-*-strong`; per-chunk arrows take the disk side; Back keeps the right side as an
  undoable edit.
- **Sizes.** Up to 5 MB full editor; above, or with a line over 128 KiB, the plain editor; above 20 MB the line viewer
  read-only.
- **States** (DS scale `page`): "Opening" (spinner after 150 ms). "This file could not be read." [Try again]. "This file is
  no longer there." [Close tab]. "This file is not opened here." [Close tab]. Binary goes to Preview (bytes).

### 2.9 Diff and Blame modes

As drawn (`chd`): header of 2.5 with Diff on; rows 21 high in `text-code`, padding 10 0 around, 0 18 per row, gap 10, two
number cells of 24 (old, new) right-aligned `textFaint`, added rows `okText` 15 %, removed rows `errorText` 15 % over the
whole width, plain `text`, no signs and no hunk headers; unified only (Split is the Git tab's). The bodies are the Git
area's (`git.md` 2.4, 2.7, 2.10): `DiffView { repoId, source, layout: 'unified', tools: 'bar' }`,
`ConflictView`, `BlameView`, image and submodule diffs, with their states and line actions. This area mounts them
(`FileDiff`, `FileBlame`) and adds:

- **Source.** Chip Diff: `git.diffSource(tabId)` is `head` (working file against the last commit). A row of the Changes
  panel sets its own source and calls `openFile(target, null, { mode: 'diff' })`. A second press of the chip goes back to
  `head`.
- **Repository of the file**: `git.locate(target): { repoId, path } | { state }` (asked of the Git area: deepest
  repository, also in folders outside the project such as `--add-dir`); states as `git.md` 2.3.
- **Double click on a line or Enter** opens Edit at it. Edits pending: both modes show the saved file with strip 15 (autosave
  is flushed first, so this is rare). Blame numbers are therefore the saved file's.
- Hidden tabs do not read; a shown tab reads again when the file or HEAD changed.
- **"Changed files"** under an answer is the chat's (`chat.md` 2.6): one file opens its tab in Diff, unchanged against HEAD
  or without a repository in Edit at the first changed line; several open a pick menu. The review queue goes (section 3);
  the CLI's patches stay in the transcript (`DiffBlock`).

### 2.10 Blame

`BlameView { repoId, path }` of the Git area: "Sam 3 d" in a 104 px cell before the numbers on the first line of a run, blank
for uncommitted lines, hover card with subject, ring, name, date, hash and [Open commit] (`git.md` 2.7). The file tab adds the
header, strip 15 and these states before it: no repository (2.9), "This file is not committed yet." for an untracked file
(asked of the Git area as error `notTracked`), binary "This file is not text."

### 2.11 Preview mode and the viewers (all stay)

Frame: no toolbar and no footer. Facts go to the file popover. Controls sit in one floating bar (`ViewerBar`): bottom centre,
16 px from the bottom, 40 px high, radius 12, `card`, `lineStrong` border, popover shadow, padding 0 6, `IconButton sm` and
short values. It never fades (nothing hides itself); scrolling viewers end with 72 px of padding so it covers nothing. It
lies above viewer frames (z over `z-[1]`). Notes ("Some cells were cut",
"Scripts and remote content are off") are one bottom line 32 px, 12.5 `textMuted`, with an action when there is one. Left
lists (EPUB contents, archive tree, PDF pages, sheets) are a 220 px column, `surface-side`, right line, rows 28 as the tree.
A file that changes on disk while visible is shown again (scroll kept where the viewer can).

| Viewer | Bar | Popover facts |
|---|---|---|
| Image, SVG, TIFF, PSD and similar | minus, value, plus, Fit, checkerboard | type, dimensions, size |
| Video, audio | the player's own | duration, dimensions, type, size |
| Markdown | none | size |
| JSON, YAML, TOML, XML tree | Expand all, Collapse all, filter | size, top level |
| CSV and TSV | none | rows, columns, delimiter, encoding, size |
| Log, large text | Follow (switch), go to line, wrap | lines, encoding, size |
| Bytes | Little / Big endian, inspector (switch), go to offset | size |
| PDF | pages list, page field, minus, value, plus, rotate, find | pages, size |
| Data (sheets, SQLite, Parquet) | sheet or table picker when there are several | sheets, rows, columns, written by, size |
| Archive | filter | entries, unpacked size, format |
| Documents and slides, old office | contents (switch), Show pages (LibreOffice, on click) | author, pages or slides, size |
| EPUB | contents (switch), previous, next | author, chapter, size |
| Notebook | none | cells, language, size |
| Font | sample text field, size, characters | family, style, version, glyphs |
| 3D model | reset, minus, plus, wireframe, grid, axes, up axis, background, units | size of the model, triangles, points, units |
| CAD, external | [Open in {app}], [Show in Explorer], bytes (centred block) | type, size |
| HTML without a browser | none | scripts removed, remote content not loaded |

Every viewer keeps its limits, its sandbox (frames on the viewer origin, no scripts of the file, CSP unchanged), and its
empty, damaged, encrypted, too large and unsupported states as centred blocks with one action. Content of files never
becomes HTML outside a frame. Viewer page colours: `design-system.md` 2.3 "Viewer frames".

### 2.12 HTML

Opening an HTML file from the tree, the + menu, Ctrl K or a name result opens a browser tab that shows it offline, in its own
identity (`browser.openFile(target, title)`; `browser.md` `webl`). "Open as text" (tree menu), a chat's path link
(`chat.md` 2.8) and a text result open Edit. The Preview chip of its Edit tab activates that browser tab. Where the browser is
not available the static viewer shows it as Preview.

### 2.13 Unsaved file, saving, drafts, closing

- **New file** (+ menu): a tab "Untitled" ("Untitled 2" next), one empty line with the caret, no chips; the name button opens
  the popover without path rows. Ctrl S opens the system's Save dialog in the project folder (worktree of the chat) with the
  suggested name; the place must be inside a writable folder of the project, else a notice "Choose a place in the project."
  After saving the tab becomes that file's tab. The tree's New file creates the file at once with the name box.
- **Autosave** (`editor.autosave`, on): 1 s after the last edit, on leaving the tab, on window blur; never over a conflict,
  never while an agent writes the file, never for guarded files. Off: Ctrl S only, the dot shows.
- **Format on save** (`editor.formatOnSave`): on Ctrl S and when the focus leaves the file, never on the idle autosave
  (`accounts-settings.md` 2.8); only languages that are on and a server that formats; 2.5 s limit, then saved unformatted.
- **Drafts.** Text without a safe place on disk (unsaved new files, autosave off, conflict, read-only, guarded, failed saves)
  is kept as a draft 500 ms after each edit. After a restart the tab comes back with the text and strip 5 (untitled tabs come
  back silently). A draft whose file changed on disk opens as a conflict. Drafts go when the file is saved or the edits are
  discarded.
- **Closing a tab** with unsaved edits: saved first when autosave may; else `Dialog` "Save your changes?" (names; Don't save
  `ghost`, Cancel `ghost`, Save `primary`). An untitled tab with text asks too.
- **Quitting** (`agents-inbox.md` 2.7.2, 6.6): the UI calls `files.flushForQuit()`; what may be saved is saved, the rest becomes
  drafts. Only edits that neither worked for (draft over its limit, disk full) count as unsaved and are listed in the quit
  dialog.
- **Guarded files**: `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`, `.codex/config.toml` of a project
  folder. They open in Edit and are written only by the user's Ctrl S: no autosave, no replace in files, no language-server
  edit, no move, copy over or delete. Managed settings stay read-only. Credential files are never listed or opened.

### 2.14 Settings, Editor and terminal (`sedit`)

As drawn: content column 700, title "Editor and terminal" 21 px 600, groups gap 22 with a plain 600 label (gap 8) over a
bordered list (radius 8, `card`, rows padding 11 14, controls right): **Editor**: "Save automatically" (switch, on),
"Format on save" (switch; default off, `accounts-settings.md` A13); **Languages**: Rust, TypeScript, Svelte (switches),
Python, Go ([Install], `quiet sm`), the other languages after them; **Terminal**: "Shell" with `Select` ("PowerShell 7").
The page is built by the settings area (`accounts-settings.md` 2.8, 5.4, 6.9; AS-4) with the row states (Install with its
dialog, progress with Cancel, failed, switch, Found, Update, Remove, "Needs Go") and the manager changes. This area reads
`settings.autosave`, `settings.formatOnSave`, `languageSettings.enabled(id)` and the language view of `lsp_overview`; it
offers no second place for any of them. The file popover's "Install" opens that page at the language
(`ui.openSettings('editor', { row: <id> })`).

### 2.15 Language servers in the editor

- A file of a language whose switch is on (installed or found server; found ones are off until switched on), in a project or
  worktree folder with Monolith trust: its server starts at once. The switch and Install are the consent; the first-start card
  goes. Only a server program inside the folder itself (strip 14) asks, once per exact command line and folder.
- Switch off or not installed: nothing shows except the popover row. Untrusted: strip 13; Trust this folder opens the trust
  dialog (which says that language servers run the project's code), then the server starts.
- Crash: one automatic restart, then strip 12. Idle 3 minutes without its files: stops. No popups, no notices without a user
  action behind them.
- Languages added with AS-4: Svelte (`.svelte`), Go (`.go`, `go.mod`); the editor colours `.svelte` as HTML with nested
  TypeScript and CSS, as today.

### 2.16 Keys of this area (fixed chords in the shell's keymap; none is listed in Settings, Keyboard except Find a file)

| Keys | Action |
|---|---|
| Ctrl P / Ctrl G / Ctrl Shift O | Find a file / go to line / go to symbol (+ menu, File step) |
| Ctrl Shift F / Ctrl Shift H | Find in files / with Replace |
| Ctrl Shift E / Ctrl Shift M | Files panel / Problems |
| F4, Shift F4 / F8, Shift F8 | next, previous result / problem |
| Ctrl S, Alt 1..4, Alt Left, Alt Right | save, modes, back, forward |
| editor | 2.8; Ctrl F, Ctrl H, Ctrl Z, Ctrl Shift Z, Ctrl /, Ctrl D, Alt Up, Alt Down, Ctrl Shift K as CodeMirror |

A focused terminal keeps everything except the Ctrl Shift chords. AltGr never counts. Ctrl Shift M is free (the old note in
`keys.ts` about a mode menu is dropped).

### 2.17 Not in this redesign

Search across line breaks, workspace symbols, inlay hints, editor modes (vim, emacs), several editors side by side, a minimap,
a git gutter, word-level tints in diffs, a file history in the file tab (it is in the Git tab). None is drawn; the search core and
the editor registry leave room for them.

### 2.18 Where the code differs (kept, quality round)

- DS sizes: Recent rows are `PickList.Item` (36), the name box `Input xs` (26), small icon buttons `IconButton xs` (20); the
  clear button stands before the toggles (`SearchField`); the row under a folder that is read has the DS spinner 12 (its
  sizes are 9, 12, 16, 22), the folder's own chevron stays. Tree icons are the DS lucide `folder` and `file` (DS 2.9).
- A folder with marks below has its dot at every depth (the `files` picture leaves it out on `crates`).
- Find in files says more than 2.2 lists: cloud-only files left out, "Nothing was replaced" (changed or not written),
  files that could not be written; `ws_replace` takes up to 100,000 files; a bad filter opens its row; Replace all is
  off while no result left can be replaced here (every one dismissed or locked).
- A picture has its Diff chip only when the window draws it itself (not TIFF, PSD and the like).
- `.codex/config.toml` is not guarded (plan R12). Stored tabs are not converted and there is no `migrate.ts` (plan R20).
- `lsp_confirm_start` refuses a launch whose program is not in the folder (`notNeeded`) instead of recording it.
- The trust dialog says in one line that the language servers that are on start too and can run the folder's code.

---

## 3 Remove

Proof lines are greps over `apps/desktop/src` and the crates at commit `b6edab5` (importers outside the removed set). Who
deletes what when siblings list the same thing: 7.3.

### 3.1 Review queue (both sides; FE-1 deletes all of it)

| Remove | Importers to change (proof) |
|---|---|
| `components/workspace/ReviewTab.svelte`, `ReviewHunk.svelte` | `components/layout/tab-kinds.ts` only |
| `lib/workspace/review.svelte.ts`, `reviewQueue.test.ts` | `lib/workspace/files.ts` (`review`, `reviewChatsOf`, `waits`), `components/chat/panel/ChangesTab.svelte`, `components/chat/rows/TurnFooter.svelte`, `EditorPane.svelte` |
| `lib/workspace/editor/review.ts`, `editor/review.test.ts` | `lib/workspace/editor/setup.ts` (`EDITOR_EXTENSIONS` entry `review`), `EditorPane.svelte` |
| `lib/workspace/review.ts` from line 219 on (text work, find, revert, place), `Decision`, `strings`/`anywhere` of `ReviewChange`; `review.test.ts` cases for them | keep `editPath`, `editChanges`, `buildTurns` as `lib/chat/turnFiles.ts` (5.4) |
| `open.ts` `openReview`, `ReviewFocus`; `files.ts` `chatsOf` where unused after the above | `ChangesTab`, `TurnFooter`, `EditorPane` |
| `TabKind` `diff` and `review`, the `diff` hint in `TabStrip.svelte:263` | `layout/tabs.ts:10,253`, `stores/ui.svelte.ts:88-95`, `tab-kinds.ts`, `PatchView.svelte:43-58`, `ChangesTab.svelte:32` |
| `lib/chat/ranges.ts` `commentsDraft`, `LineComment`, `appendBlock` and their tests | `ReviewTab`, `EditorPane` only; `selectedLines` and `rangeMention` stay |
| i18n area `review` (all 54 keys; `review.addToChat`, `review.added` become `file.addToMessage`, `file.added`), `toolCard.patch.review` becomes `toolCard.patch.diff`, `layout.kind.diff`, `layout.kind.review`, `layout.diff.*`, `layout.viewer.review`, `layout.viewer.changedBy` | `i18n/en/index.ts` `EN_AREAS`; `area.ts` prefix list; `areas.test.ts` |
| `app.css` `--editor-review-added`, `--editor-review-removed` (71-72, 143-144) | `editor/review.ts` only |
| `localStorage` `monolith.review.<chat>`, `monolith.review.chats` | never read again; nothing deletes them at start (plan R20) |
| `dev/mocks/workspace.ts:569-600` (`reviewWrite`, `reviewTrash`), ui-snapshot `chat-panel-changes` | only users |
| Rust `src-tauri/workspace/review.rs` (480), `pub mod review` (`workspace/mod.rs:42`), `ipc.rs:347-349`, `ipc/acl_commands.rs:185-187`, `permissions/autogenerated/review_write.toml`, `review_trash.toml`, `gen/schemas/*` regenerated, bindings `reviewWrite`, `reviewTrash` and their types | `WorkspaceApi` names in `lib/workspace/index.ts`, `dev/mocks/workspace.ts` |
| ADR 0018 section "Reverting", `docs/design/ide-layout.md` §9 | mark superseded by this spec |

Stays from it: the list of files a turn changed (the chat's "Changed files"), the CLI's patches in the transcript, "Add to
message" for a selection, autosave waiting for agent writes. Reverting an agent's change is Git's Discard (files, lines);
outside a repository there is none.

### 3.2 Status bar, quick open, views, popups

| Remove | Importers (proof) |
|---|---|
| `EditorFooter.svelte`, `editor/active.svelte.ts`, `statusbar/EditorItems.svelte` | `statusbar/slots.ts:17,30` (the whole bar goes with the shell) |
| `lsp/LspStatus.svelte`, `lsp/active.svelte.ts`, `statusbar/LspItem.svelte` | `statusbar/slots.ts:18,28` |
| `QuickOpen.svelte`, `quickOpenState.svelte.ts` (shell SH-2 with the + menu and Search) | `AppShell.svelte:27,174-176`, `CommandPalette.svelte:32,73-84` |
| `SearchPanel.svelte` as a view, `project-views.ts` entries `files`, `search`; `shortcutFor` results `files`, `search` change meaning | `AppShell.svelte:154-165`, `ContextPanel.svelte` |
| `ProblemsPanel.svelte`, bottom panel id `problems`, BottomPanel tabs | `bottom-panels.ts:8,17`, `stores/ui.svelte.ts:63-68`, `terminal/shells.test.ts:464` |
| `PreviewTab.svelte`, `PreviewTabView.svelte`, `TabKind` `preview`, `previewTabs` keys `preview:` | `tab-kinds.ts`, viewers that call `targetId('preview', ...)`: DataViewer 25, DocumentViewer 73-116, EpubViewer 30, HtmlViewer 31, ModelViewer 54, NotebookViewer 32, OfficePages 28, OfficeViewer 29, PdfViewer 49 |
| `EditorPane.svelte` toolbar (breadcrumbs, edited-by, Edit with Claude, Review N), `LspCard.svelte` (becomes strips), `ConflictBanner.svelte` (becomes strips) | `EditorTab.svelte` |
| Edited-by marks: `editedFiles`, `EditedBy`, `FilesStore.edited`, `editedBy`, `FilesDeps.waits`, bot icons | `TabStrip.svelte:42,233-236`, `FileTree.svelte:197,673-676`, `EditorPane.svelte:51,256-263`, `agents.ts:81-114` |
| `ServerPrompt.svelte`, `ServerPromptHost.svelte`, `LspPromptStore`, `promptTitle` (FE-4; the commands behind them AS-4) | `notices/slots.ts:5,9`, `stores/index.ts:12,89`, `clients.svelte.ts:152`, `dev/mocks/lsp.ts:363`, `lsp.test.ts:190-250` |
| `settings/languages/*` (5 files), settings sections `languageServers` and `terminal`, `TerminalSection.svelte` (AS-4) | `settings/sections.ts`, `sections.test.ts`, ui-snapshot `settings-lsp*` |
| Preview toolbars' "Open with" menus (moved to the file popover) | `PreviewTabView.svelte:156-194` |
| `@replit/codemirror-indentation-markers` | `setup.ts:48`, `package.json:33`, lockfile, the licence list in About |
| `editor/marks.ts` change bars (`markChanged`, `clearChanged`, `changedLineStarts`, gutter); the flash stays | `buffer.ts:40,426-430,498` |
| `setup.ts` `highlightActiveLine`, `highlightActiveLineGutter`, indentation markers, `--editor-line` | `CompareView.svelte:24` |

### 3.3 Core: language-server manager (AS-4; the list for the proof)

`lsp_prompt`, `lsp_prompt_answer`, `lsp_set_check_on_start`, `lsp_use_installed_node` (ipc, acl, permissions, bindings);
`Manager::prompt*`, `answer_prompt*`, `set_check_on_start`, `startup`, `set_runtime`; `PromptView`, `PromptAnswer`,
`RuntimeChoice::Installed`, `UpdatePrefs.check_on_start`, `Overview.check_on_start`, `LanguageView.prompt`,
`grant::ScheduledCheck` and `CheckGrant` (`check_updates` takes `&UserClick`), `updates::due`, `probe_node`,
`LspState::startup` and its caller in `lib.rs`. `State.runtimes` and `LanguageState.prompt` are dropped as fields, so an old
`state.json` still loads (unknown fields are ignored; an unknown enum value would move the whole file aside); they disappear
on the next save. `accounts-settings.md` also drops `lsp_set_choice` and `lsp_check_updates` (`lsp_language_set` replaces
them). Tests: the click scan counts the handlers that are left; the prompt and schedule cases of
`crates/monolith-lsp-manager/tests/downloads.rs` go.

### 3.4 i18n keys

Dead already (no use found): `editor.unsaved`, `editor.footer.encoding`, `editor.footer.mixed`, `files.selected`,
`layout.tab.showInFiles`, `layout.files.noProject`, `layout.files.changedBy`, `layout.viewer.cut`, `layout.viewer.changedBy`,
`layout.viewer.review`, `layout.diff.title`, `layout.diff.empty`, `problems.counts`, `lsp.status.upToDate`,
`lsp.status.checkFailed`, `lsp.version`, `lsp.licence`, `lsp.licenceLabel`, `preview.data.schema`, `preview.data.readOnly`,
`preview.notebook.out`, `preview.notebook.raw`, `frame.pdf.wrapped`.

Unused after the removals: `editor.footer.*` (14), `editor.editedBy`, `editor.editedByAgo`, `editor.waitingAgent`,
`editor.readOnly`, `editor.tooLargeHint`, `editor.openReadOnly`, `editor.largeFile`, `files.openKeep`, `layout.files.root`,
`layout.viewer.readOnly`, `layout.kind.preview`, `layout.diff.open`, `quickOpen.*` (the shell takes its words), `search.*`
(moved to `find.*`), `preview.openAsText`, `preview.openWith`, `lsp.prompt.*`, `intel.confirm.*` (the dialog of strip 14 keeps
four), `intel.status.*`, `intel.declined*`, `intel.menu.*`; with AS-4 `lsp.checkOnStart*`, `lsp.section*`, `lsp.servers`,
`lsp.runtimes`, `lsp.runtimeFor`, `lsp.noNetwork`, `lsp.diskUse`, `lsp.neverChecked`, `intel.settings.*`, `settings.terminal.*`
except the shell names.

---

## 4 Keep and restyle

| Keep | Change |
|---|---|
| `FilesStore`, `FileDoc`, `Buffer`, `eol`, `indent`, `reload`, `outline`, `links`, `refused`, `roots` | API additions of 5.1 and 5.3; no rewrite |
| `CodeEditor.svelte` | focus from `editorFocus` requests only (no `[data-file-tree]` rule) |
| `CompareView.svelte` | columns, tokens, per-chunk arrows; no raw colours |
| `UnsavedDialog.svelte` | dialog of 2.13; asks when autosave is off or blocked |
| `EditPreviewDialog`, `CodeActionMenu`, `OutputDialog`, `HoverCard` | 520 dialog / 344 popover / tokens, 12 px minimum; server messages stay text |
| Language-server engine (`server`, `transport`, `requests`, `workspace`, `edits`, `protocol`, host, gates, spawn counter) | start rule of 2.15; references to 2.3 |
| `tree.ts`, `RefusedFolder` | rows, marks, states of 2.1 |
| `search.ts` helpers (`lineParts`, `replacer`, `replacePlan`, `comparePaths`, `splitGlobs`) | extended (5.2) |
| All viewers, frames, `monolith-preview`, `viewproto`, `fsproto`, office, CAD | 2.11: bar, facts, notes, tokens; behaviour and limits unchanged |
| `GitDiff.svelte` and its data path | the Git area's `DiffView` replaces it (GT-4) |
| `PatchView`, `ReadCard`, `PathMenu`, `@` mentions | only their open calls change (5.1) |
| LSP manager catalog, store, verify, net, install, licence checks | AS-4 (Svelte, Go, one server per language) |

---

## 5 Build, frontend

### 5.1 Tabs and opening (contract for every area)

On top of `shell.md` 5.1 (`layout/strip.ts`), FE-1 changes `TabRef`:

```ts
export type FileMode = 'preview' | 'edit' | 'diff' | 'blame';
export interface Reveal { n: number; line: number; from?: number; to?: number } // 1-based line, UTF-16 columns
// TabRef: `mode?: FileMode` gains 'preview'; `line` and `find` are replaced by `reveal?: Reveal | null` (not stored);
// `preview?: boolean` stays the "replaced by the next" flag; `untitled?: number` gets `draft?: string` (draft id).
// The kinds 'preview', 'diff', 'review' leave the union; ids stay `file:<pathKey>` and `file:untitled:<n>`.
```

Void (plan R20): `restore` converts no stored tab and there is no `lib/workspace/migrate.ts`; a stored tab of a kind
that is gone is dropped, and old storage keys are never read. `LayoutStore.open` and the 60-tab cap call `closeHooks.closed` for every file tab that leaves the
strip (9.1).

`lib/workspace/open.ts` (replaces `openTarget`, `openAt`, `openReview`):

```ts
export interface OpenOptions {
  mode?: FileMode;
  line?: number | null; columns?: [from: number, to: number] | null;
  find?: string | null;                    // the first line holding this text, when no line is known
  keep?: boolean; background?: boolean;
  focus?: 'editor' | 'none';               // default: 'editor' when keep, else 'none'
}
export function openFile(target: TabTarget, stat: Pick<FsStat, 'kind' | 'size'> | null, o?: OpenOptions): string | null;
export function openResolved(r: Resolved, line: number | null, o?: OpenOptions): void;   // chat.md 2.8
export function defaultMode(name: string, stat: Pick<FsStat, 'kind' | 'size'> | null, hasLine: boolean): FileMode | 'browser';
export function modesOf(name: string, stat: Pick<FsStat, 'kind' | 'size'> | null): FileMode[];   // the chips
```

`openFile` returns the tab id, or null when the file went to a browser tab. Callers to move: `PathMenu` 43-65, `ChatView` 72,
`ReadCard` 58-96, `PatchView`, `TurnFooter`, `FileTree` 220-238, `ModelViewer` 441, `lsp/clients` 518, problems, search, picker,
`context-tools.md` `context_open_file` (a `pick` root). `lib/workspace/editorFocus.svelte.ts`: `request(tabId)`,
`take(tabId)`; `CodeEditor` focuses only on a taken request; the strip requests it when the user activates a file tab.

### 5.2 Files panel and find in files

`lib/workspace/find/` (pure parts tested without a window):

| File | Content |
|---|---|
| `session.svelte.ts` | `class FindSession { query, replacement, showReplace, showFilter, context, regex, caseSensitive, wholeWord, preserveCase, include, exclude, includeIgnored, openOnly; files: readonly FoundFile[]; names: QuickOpenItem[]; status: 'idle' \| 'waiting' \| 'running' \| 'done' \| 'stopped' \| 'failed'; error: FindError \| null; summary; stale; current: RowKey \| null; run(), stop(), clear(), more(), refresh(paths), dismiss(key), toggle(path) }`, one per root path, kept for the run |
| `merge.ts` | `merge(list, batch)` linear merge of sorted lists; `replaceFiles(list, changed, removed)` |
| `rows.ts` | `buildRows(session): Row[]`, `rowHeight(row)`, `offsets(rows): Float64Array`, `rowAt(offsets, y)`; kinds `label, name, more, file, line, context, gap, note` |
| `history.ts` | `recent(projectId)`, `remember(projectId, entry)`, `forget`, `clear` (20, no duplicates) |
| `plan.ts` | `replacePlan(files, dismissed, editors, only?)` -> `{ disk: ReplaceFile[], editors: { key, lines }[], leftOut, matches, bytes }` |
| `preview.ts` | `lineParts`, `replacer(options, text, preserveCase)`, `preserveCase(match, text)`; the same cases as Rust |

Components in `components/files/`: `FilesPanel.svelte` (the `PANELS.files` view, props `PanelContext`), `FindField.svelte`
(props `session`, `root`), `FindResults.svelte`, `FindRow.svelte`, `ReplaceDialog.svelte`, `RecentSearches.svelte`,
`ResultList.svelte` (problems, references), `FileTree.svelte` (rows are DS `TreeRow`), `TreeMenu.svelte`, `NameBox.svelte`,
`RefusedFolder.svelte`.

`lib/workspace/filesPanel.svelte.ts`:

```ts
export const filesPanel: {
  list: 'tree' | 'problems' | 'references';
  find(o?: { query?: string; include?: string; replace?: boolean }): void;   // layout.openPanel('files', { find, replace, include })
  show(list: 'tree' | 'problems' | 'references'): void;
  reveal(target: TabTarget): void;
  references(title: string, items: ReferenceItem[]): void;
  rootFor(tab: TabRef | null, chat: SessionListItem | null, roots: readonly RootInfo[]): RootInfo | null;   // 2.1
};
```

`PanelFocus` of the shell's `openPanel('files', focus)` is `{ find?, include?, replace?, list? }`. `COMMANDS` gets "Find in
files", "Replace in files", "Problems" from here. `lib/workspace/treeState.svelte.ts`: `treeOf(rootPath): TreeState` with
`expanded, selected, focused, scrollTop, folders` (listings survive unmount; a re-show re-lists open folders quietly; roving
focus moves the DOM focus with the model). `tree.ts` gains `mergeGhosts(entries, deleted)` and numeric sorting.

### 5.3 File tab

`components/file/`: `FileTab.svelte` (main chunk: header, strip, body; lazy chunks for Edit, Diff and Blame, Preview),
`FileHeader.svelte` (props `tab`, `doc`, `modes`, `mode`, `onmode`; inside `HeaderBar`), `FilePopover.svelte`,
`FileStrip.svelte`, `FileEdit.svelte`, `FileDiff.svelte`, `FileBlame.svelte`, `FilePreview.svelte`, `CodeEditor.svelte`,
`CompareView.svelte`, `EditorMenu.svelte`, `UnsavedDialog.svelte`.

- `lib/workspace/strips.ts`: `fileStrip(s: StripState): FileStripModel | null` (pure, the table 2.7 in order).
- `lib/workspace/fileFacts.ts`: `codeFacts(doc, buffer, server)`; viewers report through
  `ViewerProps.onfacts(facts: { key: MessageKey; value: string }[])`.
- `lib/workspace/editor/`: `find.ts` (the floating bar over `@codemirror/search`'s query, replaces the built-in panel and its
  key map; shared query store), `theme.ts` (2.8), `gutters.ts` (numbers, lint, fold on hover), `flash.ts` (from `marks.ts`).
- `lib/workspace/jumps.ts`: `record(location)`, `back()`, `forward()`.
- `lib/workspace/drafts.svelte.ts`: `keep(doc)` (500 ms), `restore(tab)`, `drop(id)`, `pending(): number`.
- `FileDoc` gains `untitled`, `guarded`, `draft: { id, restored } | null`, `eolKind`; `FileDoc.writable` and `Buffer`'s write
  check accept `guarded`, and only `save({ explicit: true })` passes `guardedOk`; `AutosaveBlock` gains `'off'`, `'guarded'`,
  `'untitled'`; `Autosave.enabled` follows `settings.autosave`; `FilesStore.hold` asks when autosave is off or blocked;
  `FilesStore.flushForQuit(): Promise<FileDoc[]>` (what is neither saved nor drafted); `FilesStore.unsafe: number` (for
  `attention.sync`); `FilesStore.docAt(target)` (Git's `ConflictView`); `retarget` keeps a pending autosave and calls
  `BUFFER_SERVICES.renamed?(buffer, oldPath)` (LSP closes the old URI and opens the new one).
- `Buffer.setEol(kind)`, `Buffer.convertIndent(to)`, `Buffer.setEncoding(save)`, `Buffer.setLanguage(name)` (popover rows).
- `writesInFlight` uses `isEdit(tool)` of `providers-codex.md` 5.4 (kinds `edit`, `write`), so it waits for every provider.

### 5.4 Edit model of the transcript

`editPath`, `editChanges`, `buildTurns` (`review.ts` 131-217, types 29-80 without `anywhere`, `strings`, `content`) move to
`lib/chat/turnFiles.ts` for the chat's "Changed files" (`chat.md` 2.6); CH-1 may fold them into its own step model and delete
the file. FE-1 only moves them and keeps their tests.

### 5.5 Language servers in the editor

`LspClients`: states `untrusted`, `needsReview`, `server`, `notConfigured`, `off`, `error`; `trust(entryKey, event)` calls
`sessions.askTrust(projectId, 'lsp', resume)`; `review(entryKey, event)` is the Start of strip 14; `retry` on `lsp.listen`, on
`languageSettings` changes and after a trust. No `lspPrompts`. `ReferenceItem { target, line, columns, text? }` from
`textDocument/references`. English texts in `features.ts`, `clients.svelte.ts` (`REFUSAL`, "No code actions here.", ...) move to
i18n (`lsp.msg.*`).

### 5.6 Words (area `editor` owns `file.`; area `search` becomes `find` and owns `find.`; `lsp`, `problems` stay)

`file.mode.{preview,edit,diff,blame,merge}`; `file.untitled`; `file.waiting`; `file.saving`; `file.pop.*` (2.6);
`file.strip.*`, `file.do.*` (texts and actions of 2.7); `file.state.*` (2.8); `file.unsaved.*` (2.13); `file.menu.*` (2.1, 2.8);
`find.{placeholder,case,word,regex,clear,replace,filter,context,replaceText,preserve,replaceAll,include,exclude,ignored,
openOnly,names,text,more,searching,none,invalid,byLine,invalidGlob,failed,stopped,again,limit,large,changed,recent,
clearRecent,dismiss,replaceHere,onlyHere,leaveOut}`; `find.confirm.*`; `find.done.*`; `list.{problems,references,all,
noProblems,noServers,looking,noReferences}`; `viewer.*` (bar and facts). Full texts are the ones written in section 2. Every
unused key goes with its user (the i18n test of `accounts-settings.md` 3).

### 5.7 Dev mocks and scenes

`dev/mocks/workspace.ts`: context lines, overlays, `only`, error reasons, undo, save-as, drafts, guarded files;
`dev/mocks/reference.ts` gets the tree of `files` (folders, marks) and the text of `file`; `dev/mocks/lsp.ts`: problems,
references, crashed, untrusted. Scenes in `scripts/ui/files.mjs`, light and dark: `ref:files`, `ref:file`, `ref:chd` (with
GT-4), `files-states`, `files-menu`, `find`, `find-replace`, `find-filter`, `find-error`, `find-none`, `find-limit`,
`file-popover`, `file-conflict`, `file-untitled`, `file-compare`, `file-findbar`, `problems`, `references`, `viewer-*` (one per
row of 2.11), `live-editor`, `live-lsp-*`, `live-preview-*` adapted. Removed: `layout-files`, `layout-path`, `preview-*` (renamed),
`lsp-prompt`, `settings-lsp*` (AS-4). `sizes.mjs`: field 375 x 30, tree row pitch 28, header 46, chips 22, code line 21, number
column 24, popover 344, find bar 360, viewer bar 40.

---

## 6 Build, backend

### 6.1 Search (`monolith-core/src/search.rs`, `monolith-workspace/src/search.rs`, `src-tauri/workspace/search.rs`)

```rust
pub struct SearchOptions { /* today's fields, then, all #[serde(default)]: */
    pub context: u8,                 // 0..=5 lines before and after
    pub only: Option<Vec<String>>,   // search just these files (<= 512), relative to the root
    pub max_lines: Option<u32> }     // default 20_000, at most 100_000
pub struct SearchOverlay { pub path: String, pub text: String }
pub struct ContextLine { pub line: u32, pub text: String }          // cut to PREVIEW_UNITS
pub struct SearchFile { /* today's */ pub context: Vec<ContextLine>, pub overlay: bool,
    pub guarded: bool /* was view_only: guarded or managed, never replaced */, pub version: Option<FileVersion> /* None for an overlay */ }
pub struct SearchSummary { /* today's */ pub skipped_remote: u32 }  // cloud placeholders, apart from skipped_large
pub struct ReplaceResult { pub outcomes: Vec<ReplaceOutcome>, pub undo: Option<u64> }
pub struct ReplacedText { pub text: String, pub replaced: u32 }
```

- `ws_search(root, options, overlays: Vec<SearchOverlay>, on_event) -> u64`; overlays at most 64 and 8 MiB in all
  (`tooLarge`). Overlays and `only` go through `guard::resolve` like any file; `only` obeys globs and `.gitignore`.
- Errors before anything runs: code `invalidPattern` with the message = the regex engine's last `error:` line without the
  pattern; `multiline` for a line break in the pattern; `invalidInclude`, `invalidExclude`. Nothing is logged.
- Context through `SearcherBuilder::before_context/after_context` and `Sink::context`; with `only` the walk is replaced by the
  list on the same worker threads; overlay text replaces the read, not the guard check.
- `ws_replace(root, options, replacement, preserve_case, files) -> ReplaceResult`: the old bytes of each written file go to an
  in-memory undo entry; entry at most 64 MiB, 10 entries, 64 MiB in all, oldest dropped; too large: `undo: None`.
- `ws_replace_undo(undo) -> Vec<ReplaceOutcome>`: writes the old bytes back, each file only while it is the version the replace
  left (`conflict` otherwise); the entry is used up. `ws_replace_text(options, replacement, preserve_case, text, lines) ->
  ReplacedText`: pure, at most 20 MiB (text of open editors, and the dialog's first match when Regex is on).
- `preserve_case(matched, with)` in Rust and TypeScript share one table of cases in both test files.
- Replace refuses guarded, lossy, linked, read-only and over-version files as today.

Tests: context lines at file edges and joined groups; overlay text wins over disk, an overlay outside the root is ignored; `only`
limits and its globs; `max_lines` at the cap; reasons contain no pattern text; undo puts bytes back (CRLF, BOM, UTF-16) and
refuses a changed file; undo budget; preserve-case table; hostile paths in `only` and overlays (`..`, links, protected names)
return nothing; `logs.rs` proves that patterns, replacements, overlays and reasons never reach the log; `search_perf` first
result under 60 ms and cancel under 20 ms on 200,000 files with context 2.

### 6.2 Files: guarded, save as, drafts, apps (`src-tauri/workspace/`, `crates/monolith-workspace`)

- `FileAccess::Guarded` for `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`, `.codex/config.toml`; managed
  settings stay `ViewOnly`. `fs_write_text(..., guarded_ok: bool)`; `write_text` refuses a guarded file without it (`denied`);
  create, rename, move, copy to and trash of these names stay refused; language-server edits and replace pass `false`.
- `ws_save_as(project: ProjectId, root: RootId, name: String, text, encoding: SaveEncoding) -> Option<SavedAs { root, path,
  version }>`: the system's save dialog (`external::platform::save_file`, overwrite prompt, starts in the root), then the chosen
  place must resolve into a writable root of the project (`outside` otherwise), then the normal write path (an existing file
  through its current version). Non-Windows: typed `unsupported`.
- `drafts` (`src-tauri/workspace/drafts.rs`, pure std): folder `<MONOLITH_HOME>\drafts` (added to the protected data folders in
  `monolith-core/src/paths.rs`, `src-tauri/paths.rs` and the deny spec), one JSON per draft, written to a temp name and renamed.
  `draft_put(DraftPut { id?, project, untitled: bool, name, base?, path?, encoding, bom, base_version?, text }) -> DraftInfo
  { id, saved_at }`, `draft_list() -> Vec<DraftInfo>`, `draft_read(id) -> Draft`, `draft_delete(ids)`. Limits: 20 MiB per draft, 200
  drafts, 256 MiB in all, 30 days; ids are 16 hex digits made by the core; errors `tooLarge`, `full`, `notFound`. Nothing of a draft
  is logged. Drafts of a removed project go with it.
- `external_apps() -> Vec<ExternalApp { target, installed }>` over `url_handler_registered`, cached for the run.

Tests: guarded names table; a guarded write without the flag leaves the file; save-as outside the roots, over an existing file,
onto a guarded name, into a link; drafts: limits, unknown ids, corrupt file skipped and moved aside, age; a draft folder never
readable through `fs_*` or the file protocol (hostile test).

### 6.3 Language servers (`src-tauri/lsp_manager.rs`)

`start_host`: trust, then `lsp_confirm_start`'s record only when `project_local`; otherwise the launch is allowed (the switch or
Install is the consent). `LaunchPreview.needs_confirm: bool`. The managed executable's hash check on first start stays. Tests: the
spawn-counter gates (trusted starts without a record; project-local refuses without it and after its program or arguments
change; untrusted refuses; switch off never asks for a start). ADR 0020 amended. Everything else of the manager: AS-4.

### 6.4 IPC summary of this area

| | Commands |
|---|---|
| removed | `review_write`, `review_trash` |
| changed | `ws_search` (+overlays, options), `ws_replace` (+preserve case, result), `fs_write_text` (+guarded), `lsp_launch_preview` (`needsConfirm`), `lsp_confirm_start` (only when needed) |
| new | `ws_replace_undo`, `ws_replace_text`, `ws_save_as`, `draft_put`, `draft_list`, `draft_read`, `draft_delete`, `external_apps` |
| by others, used here | `git_diff`, `git_blame`, `git_conflict`, `git_blob`, `git_watch` (Git), `lsp_overview`, `lsp_language_set` (AS-4), `attention_state` (AI-4), `settings_get_all` (AS-1) |

Each new or removed command changes `ipc.rs`, `ipc/acl_commands.rs`, `permissions/autogenerated`, `gen/schemas`, `bindings.ts` and the
ACL tests. Settings: no key of its own; `editor.autosave`, `editor.formatOnSave`, `editor.languages` come with AS-1. No table, no
migration.

---

## 7 Shared files, interfaces, landing order

### 7.1 Conflict hot spots

| File | Who else | Rule |
|---|---|---|
| `layout/strip.ts` (was `tabs.ts`), `stores/layout.svelte.ts`, `components/shell/*` | shell SH-1, SH-2, Git, browser | SH-1 lands the strip with the kinds `preview`, `diff`, `review` still in it; FE-1 folds them into `file` |
| `lib/workspace/{files,open,store.svelte,index}.ts`, `workspace/editor/setup.ts`, `components/workspace/EditorPane.svelte` | Git GT-4, chat (`mode`), providers (`agents.ts`) | FE-1 first; GT-4 and CH-1 only call the new API |
| `components/chat/{ChatView,PathMenu,paths,rows/*,panel/*}` | chat CH-1 | FE-1 changes the open calls and deletes review entries; CH-1 rewrites the rows |
| `stores/ui.svelte.ts`, `components/layout/*`, `registries.test.ts`, `terminal/shells.test.ts` | shell | gone with SH-2; FE-2 gives `PANELS.files` its view |
| `keys/*`, `stores/keymap.svelte.ts`, `commands.ts` | shell | FE adds fixed chords (2.16) and three commands |
| `components/statusbar/*`, `components/notices/slots.ts` | shell, AS-4 | the bar goes with SH-2, the `lspPrompt` slot with FE-4 |
| `app.css`, `styles/*`, `components/ui/*`, `ui-debt.json` | DS | this area only removes uses; asks for `TreeRow.status: 'R'` and `IconButton sm` in floating bars |
| `lib/git/*`, `components/git/*`, `src-tauri/git*`, `crates/monolith-git` | Git | nothing of this area edits them |
| `src-tauri/lsp_manager.rs`, `lib/lsp/*`, `lib/workspace/lsp/*` | AS-4 | AS-4: manager, commands, rows; FE-4: `start_host` rule, editor client, texts. Land FE-4's Rust hunk after AS-4 |
| `components/settings/*`, `src-tauri/settings.rs`, `stores/settings.svelte.ts` | settings | read only here |
| `src-tauri/{ipc.rs,ipc/acl_commands.rs,paths.rs,external.rs}`, `permissions/`, `gen/schemas`, `lib/ipc/bindings.ts` | every Rust area | own block; regenerate at merge |
| `i18n/en/{index,area,editor,search,layout,lsp,intel,previews,viewers,documents,review}.ts`, `areas.test.ts` | everyone | `layout.files.*` and `layout.viewer.*` move here (shell agrees) |
| `dev/mocks/{workspace,lsp,previews,previewDocs,previewFiles,reference}.ts`, `scripts/ui/files.mjs`, `scripts/ui-snapshot.mjs` | everyone | one scenes file per area |
| `docs/adr/{0012,0018,0020}`, `docs/design/{lsp,workspace,ide-layout}.md`, `CLAUDE.md`, `docs/STATUS.md` | lead | amended with the package that changes the rule |

### 7.2 Interfaces

Given: `openFile`, `openResolved`, `defaultMode`, `modesOf`, `filesPanel`, `PANELS.files`, "Find in files" / "Problems"
commands, `BufferHandle.outline`, `FilesStore.{docAt, flushForQuit, unsafe, agentWriting}`, the file header with chips for
Git's bodies, `monolith.files.recent`.
Needed: shell `HeaderBar`, `PanelButtons`, `openPanel('files', focus)`, `openUntitled`, `ui.plus` with preset text, close
guard on every way a tab leaves, `notices.push(.., { action })`; Git `DiffView`, `BlameView`, `ConflictView`, `marks`,
`folderMark`, `diffSource`, `locate(target)`, `openCommit`, `git_watch`, error `notTracked`; settings page `editor` with
row focus; `sessions.askTrust`; `browser.openFile`; AI-4's quit request; DS primitives.

### 7.3 Where the sibling specs overlap with this one

| Point | There | Ruling taken here |
|---|---|---|
| Deleting the review queue (UI and `review.rs`) | `git.md` 3, GT-1, GT-4 | FE-1 deletes all of it (the lead's task for this area names it, and the tab kinds go with it). If GT-1 lands first, it deletes the Rust half and FE-1 skips it; GT-4 does not touch it |
| Tab kind `preview` | `shell.md` 2.3, 5.1 keeps it | it folds into `file` (one header, chips between modes); SH-1 may keep it until FE-1 |
| Diff, Blame, Merge bodies, line actions, letters, marks | `git.md` 2.4, 2.7, 2.10, 5 | adopted; this area mounts them |
| Source of Diff | `git.md` `git.diffSource` | adopted; no diff source in the tab record |
| "Changed files" | `chat.md` 2.6 against `git.md` 7 | `chat.md` (the mock's action opens the diff) |
| Edit model of turns | `chat.md` 5.1 | FE-1 moves it, CH-1 decides |
| Find a file, Search (Ctrl K) | `shell.md` 2.4, 2.9 | adopted |
| `sedit` page, language rows, manager, Svelte and Go, one server per language | `accounts-settings.md` 2.8, 5.4, 6.9 (AS-4) | adopted; this area keeps the editor side |
| First-start confirmation | `accounts-settings.md` 2.8 ("that click is the consent of ADR 0020") | same; the extra question stays only for a program inside the folder |
| Format on save | `accounts-settings.md` 2.8 (Ctrl S and focus leaving) | adopted |
| Quit and unsaved files | `agents-inbox.md` 6.6, `shell.md` B3, `accounts-settings.md` 2.8 ("close and quit ask") | drafts make quitting silent; the quit dialog lists only what neither save nor draft holds |
| HTML | `browser.md` 4 ("the tree's plain click stays the editor unless the files area decides otherwise"), `chat.md` 2.8 (source) | tree, + menu, Search: browser; chat links and text results: Edit |
| `agents.ts` tool names | `providers-codex.md` 5.4 | `isEdit` from there |
| Guarded files and the settings writer | `context-tools.md` 6.8 edits the same settings files by operations | no conflict: both write version-checked; the editor shows strip 1 when the file changed under it |
| Memory files of an account | `context-tools.md` 6.6 | opens as a picked read-only root |
| Menus | DS `ContextMenu` 230 / 32 | adopted |

### 7.4 Order

DS-1 to DS-3, SH-1, SH-2, then **FE-1**; **FE-2** after FE-1; **FE-3** after FE-1 (its Diff and Blame hosts after GT-4, else they
mount `GitDiff` for one step); **FE-4** after FE-1 and AS-4. Files that a package replaces are deleted in that package, never
earlier.

---

## 8 Work packages

### FE-1 Cleanup, file tab, editor (XL; Rust: small)

Scope: 3.1, 3.2 (except quick open, settings, prompts), 5.1, 5.3 without drafts, save-as and Diff/Blame hosts, 5.4; header,
popover, strips 1 to 4, 6, 8 to 11, 15, editor theme, gutters, find bar, menus, jumps, focus requests, `FilePreview` host
(viewers unchanged inside), HTML to the browser, `external_apps`, removal of `src-tauri/workspace/review.rs`.
Files: `layout/strip.ts`, `stores/layout.svelte.ts`, `lib/workspace/{open,files,store.svelte,strips,jumps,editorFocus,
fileFacts}.ts`, `lib/workspace/editor/*`, `components/file/*`, registry line, chat call sites, `src-tauri/workspace/{mod,review}.rs`,
`external.rs`, `ipc*`, i18n `editor`, `layout`, `previews`, `review`.
Acceptance: no file mentions `review_write`, `ReviewTab`, `openReview`, `'preview:'`; one tab per file in all modes; no
conversion of stored sets (R20); `ref:file` within 1 px (`sizes.mjs`) in both themes; every strip of its list has a scene or a test; find bar
counts and toggles; popover rows write EOL, indent, encoding; replacing a preview tab releases its buffer, watch and LSP document
(test); 50 jumps; gate green.
Depends on: DS-1..3, SH-1, SH-2.

### FE-2 Files panel and find in files (XL; Rust)

Scope: 2.1, 2.2, 2.3, 2.16 (its keys), 5.2, 6.1.
Files: `components/files/*`, `lib/workspace/{find/*,filesPanel,treeState,tree}.ts`, `crates/monolith-core/src/search.rs`,
`crates/monolith-workspace/src/search.rs` and tests, `src-tauri/workspace/search.rs`, `dev/mocks/{workspace,reference}.ts`,
`scripts/ui/files.mjs`, i18n `search`.
Acceptance: `ref:files` within 1 px in both themes (pitch 28, field 375 x 30, marks, dots); the tree keeps its state across panel
and root switches; keyboard-only use of tree and results (a test walks 200 rows with windowing); replace all, undo and
conflicts (Rust and TypeScript with the same cases); 20,000 result lines scroll at 60 fps and the first batch shows under 100 ms
from Enter on 200,000 files (perf scene); Esc sequence; incremental re-search after a file change; Ctrl Shift F, Ctrl Shift H, F4
work from every tab kind and not from a terminal; hostile and log tests green.
Depends on: FE-1; SH-2 (panel host); GT-2 for live marks (none before).

### FE-3 Saving, drafts, unsaved file, Diff and Blame hosts (L; Rust)

Scope: 2.9, 2.10, 2.13, 5.3 (drafts, hosts, quit), 6.2; strips 5 and 7.
Files: `components/file/{FileDiff,FileBlame,UnsavedDialog}`, `lib/workspace/{drafts.svelte,autosave,store.svelte}.ts`,
`src-tauri/workspace/{ops,drafts}.rs`, `src-tauri/{external,paths}.rs`, `crates/monolith-workspace/src/write.rs`,
`monolith-core/src/{paths,workspace}.rs`.
Acceptance: `ref:chd` with GT-4's body; autosave off asks on close; kill the app with unsaved text in an untitled tab, a conflicted
file and an autosave-off file: all three are back after restart; quit never loses text and never blocks; guarded files change only on
Ctrl S; save-as outside the project is refused and keeps the text; drafts folder unreadable from the UI (hostile test); limits.
Depends on: FE-1; GT-4 for the bodies; AI-4 for the quit request (else `quit-requested` of today).

### FE-4 Viewers and language servers in the editor (L; Rust: small)

Scope: 2.11, 2.12 fallback, 2.14 use, 2.15, 5.5, 6.3; strips 12 to 14; `ViewerBar`, facts, notes, `src-viewers` colours; removal of
the prompts.
Files: `components/workspace/viewers/*` (moved to `components/viewers/`), `components/viewers/ViewerBar.svelte`,
`apps/desktop/src-viewers/*`, `lib/workspace/lsp/*`, `lib/lsp/store.svelte.ts` (prompt half), `src-tauri/lsp_manager.rs`
(`start_host`), `notices/slots.ts`, i18n `lsp`, `intel`, `previews`, `viewers`, `documents`, ADR 0020.
Acceptance: `viewer-*` scenes in both themes; `rg "text-\[(9|10|11)(\.5)?px\]"` empty in the area and no raw colours in viewers and
lsp components; a visible preview follows a changed file; spawn-counter gates (6.3); a trusted Rust project gets diagnostics without
a question, an untrusted one only after Trust; popups gone; problems and references fed (with FE-2's lists).
Depends on: FE-1, AS-4.

---

## 9 Bugs and risks

### 9.1 Bugs found (fix in the package of the file)

| Where | Bug |
|---|---|
| `stores/layout.svelte.ts:158`, `layout/tabs.ts:99-126` | a preview tab that is replaced, or the 61st tab, leaves without `closeHooks.closed`: its `FileDoc`, buffer, root watch and LSP document live on for the run; a dirty dropped tab cannot be reached again (also `shell.md` B2) |
| `quit.rs:65-82` with no running session | the window closes at once; text typed in the last second, or blocked by a conflict or read-only state, is lost (also `shell.md` B3) |
| `workspace/autosave.ts:45`, `store.svelte.ts:342-370` | the autosave switch is wired nowhere; closing a tab always saves first, so "off" could never mean off |
| `workspace/store.svelte.ts:221-232`, `lsp/clients.svelte.ts:162,174` | a rename cancels a pending autosave (224) and leaves the LSP document under its old URI and key |
| `lsp/clients.svelte.ts:152` | the install popup is asked before the folder's trust is known |
| `components/workspace/CodeEditor.svelte:41` | opening a search result moves the focus from the result list to the editor (only the tree is exempt) |
| `components/workspace/SearchPanel.svelte:259` | after each single replace the whole search runs again and clears folds, dismissals and scroll |
| `workspace/searchSession.svelte.ts:130-137` | a focus request of Ctrl Shift F that did nothing is used by a later mount (also `shell.md` B7) |
| `workspace/search.ts:21-25`; `LINE_MATCH_CAP` | every 16 ms batch sorts the whole list again; the confirm counts at most 200 matches per line while all are replaced |
| `ws_replace` | a replace over many files cannot be undone |
| `workspace/editor/buffer.ts:62,162`, `EditorFooter.svelte:21,136`, `i18n/en/editor.ts:66` | untranslated labels; a work package name shown to the user ("W4-02 adds Change EOL") |
| `workspace/lsp/features.ts:194-317`, `clients.svelte.ts:107-116,438,515` | untranslated messages |
| `components/workspace/FileTree.svelte:288-304` | arrow keys move the selection but not the DOM focus: when the focused row leaves the window, keys stop working |
| `FileTree.svelte:89-107,130-141` | Refresh and a panel switch fold the whole tree |
| `FileTree.svelte:413,480` | renames and deletions ignore preview tabs |
| `FileTree.svelte:776` | the menu opens at the row, not at the pointer |
| `components/workspace/QuickOpen.svelte:114`, `AppShell.svelte:176` | recents skip previews; Ctrl P does nothing without a project and says nothing |
| `components/workspace/PreviewTabView.svelte:75-77` | a visible preview is not read again when the file changes |
| `components/workspace/EditorPane.svelte:334-341` | states without an action |
| `components/git/GitDiff.svelte:101` | `min-w-max` around absolute rows: tints end at the panel edge on long lines (Git area) |
| `viewers/JsonViewer.svelte:152-155,196`, `LinesViewer.svelte:155`, `ConflictBanner.svelte:54`, `LspCard.svelte:103`, `CompareView.svelte:25-26` | raw colours, unreadable or invisible in the light theme |
| 76 places in the area | text of 9 to 11.5 px |
| `workspace/agents.ts:7` | write tools known by one provider's tool names only |
| `workspace/search.ts:127-145` | the replacement preview uses the browser's regex engine; a pattern the core reads differently shows a wrong preview. Kept, with the core's result shown in the dialog (6.1) |
| `viewers/LinesViewer.svelte:87-98` | its own watcher besides the store's |

### 9.2 Audit list re-checked (rows that touch this area)

| Audit row | Today |
|---|---|
| Active tab invisible in the light theme | still there: `TabStrip.svelte:204` (`bg-white/[0.065]`); goes with the shell's strip |
| Git stays silent | still there: `git/store.svelte.ts:154-166` with `project-views.ts:34`; the tree asks Git itself and shows no marks until it answers |
| A click on an open panel tab folds the section | still there: `ContextPanel.svelte:46-54`; the panel goes |
| Other rows | outside this area; nothing here depends on them |

### 9.3 Risks

- Merging three tab kinds touches every caller at once. `openFile` lands with the old functions as wrappers for one commit; stored
  sets are not converted (R20).
- Floating bars and popovers must stay above DOM viewer frames (they do, z-index) and register as overlays (DS) so a browser pane
  beside makes room.
- Undo of a replace keeps file contents in memory (64 MiB): dropped on quit, never logged.
- Drafts keep text on disk that the user has not saved: local, protected folder, 30 days, removed with the project; Settings, About
  lists the folder with "Chats and settings" (settings area).
- A trusted folder's build scripts run through rust-analyzer without a second question. The trust dialog must say so.
- Guarded files become editable: the trust fingerprint asks again when they change; agents cannot write them through Monolith.
- Replacing the built-in search panel of CodeMirror: its key map (F3, Esc, Alt L) must be taken over, else keys go dead.
- The panel root follows the active tab: a user who edits a worktree file sees the worktree's tree. Tooltip and header folder name
  say so; a test covers the switch back.

### 9.4 Open questions (defaults taken unless the user says otherwise)

1. Guarded agent configuration files are editable with Ctrl S (2.13). Default: yes.
2. Language servers start in a trusted folder without the first-start confirmation, except a program inside the folder (2.15).
   Default: yes (ADR 0020 amended).
3. Counts in functional places (find bar "3 of 12", the replace and delete dialogs) although the rules say no extra numbers.
   Default: allowed there only.
4. Autosave keeps drafts instead of asking on quit. Default: yes.
5. Plain click on an HTML file in the tree opens the browser, not the source. Default: yes; "Open as text" opens the source.
