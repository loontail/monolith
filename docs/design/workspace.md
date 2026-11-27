# Workspace: file access, previews and the editor

Date: 2026-11-24. Status: W3-06a's reads and protocols are in ADR 0012; W3-14 filled the editor's and the Files tree's contract below. W3-06b (previews), W4-01 … W4-05 and W5-04 … W5-06 add their parts here.

Owned by W4-02 (`docs/research/discovery-2026-11-22/roadmap.md` §5; it names this file), with W3-06a and W3-06b (roadmap §4), W3-14 (docs/design/ide-program.md), W4-01, W4-03, W4-04 and W4-05 (roadmap §5), and the viewer and code-intelligence packages W5-04, W5-05 and W5-06 (roadmap §6). Contract goes here: events (kind, payload, transient or stored), IPC commands, the `monolith-fs` and `monolith-view` protocols, dev mocks (`apps/desktop/src/lib/dev/mocks/workspace.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

## Events

None. The editor reads chat events through the sessions store (write tools in flight, open permission cards, finished edits); it adds no event kind.

## IPC

W3-06a's reads (`ws_roots`, `ws_watch`, `fs_list`, `fs_stat`, `fs_resolve`, `fs_read_text`, `fs_read_range`, `fs_line_index`, `fs_read_lines`, `fs_table_page`, capabilities, `open_external`) are in ADR 0012. The command module is split per area (ide-program §4.3): `src-tauri/src/workspace/{mod,fs,ops}.rs`.

W3-14 adds (all in `ipc/acl_commands.rs`):

| Command | Returns | Notes |
|---|---|---|
| `fs_open_text(root, path, encoding, maxBytes)` | raw body | The editor's read: a little-endian `u32` length, that many bytes of JSON `{meta, version, access}`, then the text as UTF-8 (`lib/workspace/index.ts` `parseOpenedText`). Over `maxBytes`: `tooLarge` before reading. |
| `fs_access(root, path)` | `FileAccess` | `writable`, `readOnlyAttribute` (a save asks), `readOnlyRoot`, `guarded` (`.mcp.json`, `.claude/settings*.json`: only the user's own save), `viewOnly` (managed settings), `linked` (reached through a link: writes never pass links). |
| `fs_write_text(root, path, text, encoding, expected, overwriteReadOnly, guardedOk)` | `FileVersion` | `encoding` is `{encoding, bom}` from the read. `expected` is the version the buffer was edited from (`null`: the file must not exist). The text is written as given: the UI joins lines with their own breaks. `guardedOk` only for the user's own save of a guarded file (FE-3). Codes: `conflict`, `readOnly`, `lossy`, `inUse`, `denied`. |
| `fs_create(root, path, isDir)` | — | `exists` when taken. |
| `fs_rename(root, from, to)` | — | Rename and move inside one root; never replaces (`exists`). |
| `fs_copy(root, from, to)` | — | Duplicate; files only. |
| `fs_trash(root, paths)` | — | One Recycle Bin operation for all of them; `unavailable` on a volume without a Recycle Bin. |

W4-05 adds (`src-tauri/src/workspace/search.rs`; types in `monolith-core/src/search.rs`):

| Command | Returns | Notes |
|---|---|---|
| `ws_quick_open(root, query, limit, dirs)` | `QuickOpenResult` | The best `limit` (at most 200) paths with the matched UTF-16 positions; `dirs` adds folders. The first call starts the index; while `complete` is false the UI asks again. An empty query lists the root's own entries. |
| `ws_search(root, options, onEvent)` | search id | `invalidPattern` for a bad pattern or glob, before anything runs. `SearchEvent`s: `files` batches at least 16 ms apart, then `done` with the summary (transient; nothing is stored). |
| `ws_search_cancel(search)` | — | `done` still arrives, `cancelled`. |
| `ws_replace(root, options, replacement, files)` | `ReplaceOutcome[]` | Each file with the version its results carried and the lines the user kept. Per file: the count, or a code (`conflict`, `lossy`, `readOnly`, `denied`, …). |

The walk, the index, what is never searched and the replace rules are ADR 0012 "Quick open and find in files (W4-05)".

FE-3 adds (`src-tauri/src/workspace/{ops,drafts}.rs`; ADR 0035):

| Command | Returns | Notes |
|---|---|---|
| `ws_save_as(project, root, name, text, encoding)` | `SavedAs \| null` | An unsaved new file: the system's save dialog in `root`'s folder with `name` suggested; null when cancelled. The place must lie in a writable folder of the project (`outside`), then the normal write path (`denied` for a guarded or protected name or a link). `SavedAs { root, path, version }`. |
| `draft_put(draft)` | `DraftInfo` | A new draft, or over `draft.id`. `tooLarge` over 20 MiB, `full` past 200 drafts or 256 MiB, `notFound` for an id the core does not have. |
| `draft_list()` | `DraftInfo[]` | Without text, oldest first; drafts over 30 days and of removed projects go first. |
| `draft_read(id)` | `Draft` | With its text, encoding, BOM and the version the edits were made on. |
| `draft_delete(ids)` | — | An id that names none is passed over. |

The write path (the chain held without delete sharing, guarded and managed files, the version check, `ReplaceFileW`) is ADR 0012 "Writes (W3-14)"; drafts and unsaved new files are ADR 0035. Errors never carry a path.

## Protocols

Unchanged (ADR 0012). The editor's text comes over IPC, not over `monolith-fs`.

## UI

### Registrations (one line each)

- `components/shell/registry.ts`: the view of `TABS.file` is `workspace/EditorTab.svelte`, which imports the editor chunk (`EditorPane.svelte` and CodeMirror) the first time a file tab shows.
- `components/shell/registry.ts`: the view of `PANELS.files` is `components/files/FilesPanel.svelte` (files-editor.md 2.1-2.3): the field "Find in files" over the tree of the tab's folder, the results in its place while the field has text, and the Problems and References lists.
- `lib/workspace/editor/setup.ts`: `EDITOR_EXTENSIONS`, the editor's extension registry. Each entry `{id, build(ctx)}` gets its own compartment; `ctx` has the band, whether the file is read-only and its name. W4-02, W4-03, W4-04, W4-10 and W5-09 add a line here, never in `CodeEditor.svelte`.
- `stores/layout.svelte.ts`: `closeHooks` (W3-14 holds tabs with unsaved files), `forceClose`, `retarget` (a renamed file's tab).
- `lib/keys/actions.ts`: Ctrl+S is `save` (a focused shell and a page keep it).
- FE-2: `filesPanel.findIn` (Ctrl+Shift+F, Ctrl+Shift+H with Replace) and `filesPanel.show` (Ctrl+Shift+E, Ctrl+Shift+M Problems) open the panel; F4 and Shift+F4 walk the results from anywhere but a terminal. Ctrl+P is `findFile`, the + menu's File step (`components/shell/FilePicker.svelte` over `lib/search/`, SH-2) (a focused terminal keeps it); the Ctrl+Shift chords reach the window from a shell.

### Modules

| Module | Chunk | What |
|---|---|---|
| `lib/workspace/store.svelte.ts`, `files.ts` | main | `FileDoc` per file tab (status, dirty, saving, conflict, access, footer data), roots per scope, one watch per root with open files, the close guard and Save All |
| `lib/workspace/autosave.ts` | main | the scheduler (1 s idle, focus changes, the agent wait) |
| `lib/workspace/agents.ts` | main | write tools in flight and open permission cards per path; the files each chat edited |
| `lib/workspace/{tree,treeState.svelte,treeMarks,gitMarks}.ts` | main | the tree's rows (numeric order, ghosts of deleted files), names, Duplicate's name, moves, keys; each folder's open folders, selection and scroll for the run (and its open folders in the webview's storage); Git's letters and folder dots |
| `lib/workspace/eol.ts` | editor | the EOL map (ADR 0018) |
| `lib/workspace/reload.ts` | editor | reload by bounded diff with the line-and-column fallback |
| `lib/workspace/editor/{buffer,setup,marks}.ts`, `languages.ts`, `indent.ts` | editor | the buffer (state, disk version, save, reload, conflict), the extensions and theme, change bars and the link flash, language and indentation guesses |
| `components/workspace/{EditorTab,EditorPane,CodeEditor,ConflictBanner,CompareView,EditorFooter,UnsavedDialog,FileTree}.svelte` | as above | the views |
| `lib/workspace/{quickOpen,goto,outline}.ts` (W4-05) | main | quick open's query language, recent picks, the default folder, opening at a line, the outline's filter |
| `lib/workspace/find/*`, `filesPanel.svelte.ts` (FE-2) | main | one search per folder: the options, streamed and merged results, the rows of the windowed list, the history, the replace plan, the replacement preview with the case kept, the replace in editors and files with its undo; the panel's folder and lists |
| `lib/workspace/editor/outline.ts` (W4-05) | editor | definitions and headings from the Lezer tree, parsed for at most 150 ms |

### Behaviour

- **Quick open** (W4-05, Ctrl+P: the + menu's File step, and the Files group of Search). `name`, `name:line`, `:line` (the file on screen), `@symbol` (its outline). With nothing typed: the open files, then earlier picks (kept per project in the webview's storage). A pick opens a kept tab. It works in the folder Files starts on: the chat's worktree, else the project. On Home without a chosen project it does nothing, like the panel.
- **Find in files** (FE-2; files-editor.md 2.2). The field of the Files panel; results replace the tree while it has text. Searches 250 ms after typing pauses, cancelling the run in flight; Enter at once. The unsaved text of open editors is searched in place of their files; up to two lines around each match with Context; Names first without a regex or filters. Results keep their place, folds and dismissals when the panel shows something else, and the files the watcher reports are searched again by themselves. Replace previews every change; one line or one file at once, everything shown after a question that names the files. Files open in an editor change there as one undoable edit, the rest are written by the core over the version the search showed; one Undo puts both back. Guarded files, files that decode with errors and a read-only folder's are left out and counted. Replacements read `$$`, `$N`, `${N}` and `${name}`, and keep the case when asked; the core and the preview share that syntax and the table of cases (the same test cases on both sides). The browser's engine finds the groups for the preview; the question shows each file's first new line as the core makes it.
- **The composer's `@`** (W4-05, W2-02f): a word asks the index (files and folders) of the chat's or the project's folder; an empty query, one ending in `/`, or an index that has nothing yet lists that folder. The chat's CLI is not asked (V1, F7): its answer is empty for about two seconds and then also names absolute paths outside the folder that carry account and organization ids. A match outside the folder is dropped.

- **Tabs.** A single click in the tree (or a link) opens a preview tab; editing it or a double click keeps it. A dirty file tab shows an 8 px dot in place of its × (× on hover). Closing a dirty tab saves first when it may, else asks (Save, Don't save, Cancel). Tabs are restored (ADR 0030); buffers are not (W4-02's drafts).
- **Editor.** ADR 0017 (engine, bands, CSP) and ADR 0018 (saving, autosave, outside changes, line endings, decoding errors).
- **Footer** (28 px, under the editor, until the Files area has places of its own for these): line and column, selections, the large-file note, Wrap and Whitespace toggles, indentation (Spaces 2/4/8, Tabs), encoding (Reopen with encoding…), line breaks ("Mixed: CRLF 120, LF 3"), language.
- **Header** (46 px, `components/shell/HeaderBar.svelte`): the name and its folder, "Edited by <chat> · <time>", Saving…, "Waiting for Claude's edit to finish", Read-only.
- **Files tree.** ADR 0012's listing (protected entries never listed, links badged and never followed, ignored entries dimmed), windowed at 24 px rows, re-listed from the root's watcher. New file and New folder (in the selected folder), Rename (F2), Duplicate, Delete (Del; to the Recycle Bin after a confirm), drag to move (after a confirm), Copy path, Copy relative path, Show in Explorer; Ctrl and Shift selection; arrows, Enter. A single click leaves the focus in the tree; a double click or Enter focuses the editor.
- **Agent awareness.** Changed lines of a reload get a 3 px gutter bar; who changed them is W4-03's.

### Dev mocks

`lib/dev/mocks/workspace.ts` keeps an in-memory tree per mock project with versions, and implements the W3-14 commands and `watchRoot` (batches on every write). `mockDiskWrite(projectId, path, text)` writes as another program would.

## fake-claude

`editfile [<relpath>]` (crates/fake-claude README): an Edit of a file under the session's folder (`README.md` when no path follows; created with one line when missing). It adds the line `<comment> fake-claude edit <n>` after the first line, with the file's own line breaks, and returns a structured result with `structuredPatch`. `editcard` is the same behind a permission card. `FAKE_CLAUDE_EDIT_MS` (default 1500) is how long the Edit stays in flight between `tool_started` and the write. Note that a prompt naming `README.md` also contains "read" and runs the Read scenario.

## Open questions

- Drafts (hot exit) and the autosave switch are W4-02's; until then a crash or a page reload within a second of the last edit loses that second.
- `ws_watch` subscriptions of a reloaded page (dev only) are not dropped in Rust until the app exits.
- Reads keep ADR 0012's two windows (a swap between walk and open; a replaced root followed by a read); writes close both.
