# Workspace: file access, previews and the editor

Date: 2026-11-24. Status: W3-06a's reads and protocols are in ADR 0012; W3-14 filled the editor's and the Files tree's contract below. W3-06b (previews), W4-01 … W4-05 and W5-04 … W5-06 add their parts here.

Owned by W4-02 (`docs/research/discovery-2026-11-22/roadmap.md` §5; it names this file), with W3-06a and W3-06b (roadmap §4), W3-14 (docs/design/ide-program.md), W4-01, W4-03, W4-04 and W4-05 (roadmap §5), and the viewer and code-intelligence packages W5-04, W5-05 and W5-06 (roadmap §6). Contract goes here: events (kind, payload, transient or stored), IPC commands, the `dardanus-fs` and `dardanus-view` protocols, dev mocks (`apps/desktop/src/lib/dev/mocks/workspace.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

## Events

None. The editor reads chat events through the sessions store (write tools in flight, open permission cards, finished edits); it adds no event kind.

## IPC

W3-06a's reads (`ws_roots`, `ws_watch`, `fs_list`, `fs_stat`, `fs_resolve`, `fs_read_text`, `fs_read_range`, `fs_line_index`, `fs_read_lines`, `fs_table_page`, capabilities, `open_external`) are in ADR 0012. The command module is split per area (ide-program §4.3): `src-tauri/src/workspace/{mod,fs,ops}.rs`.

W3-14 adds (all in `ipc/acl_commands.rs`):

| Command | Returns | Notes |
|---|---|---|
| `fs_open_text(root, path, encoding, maxBytes)` | raw body | The editor's read: a little-endian `u32` length, that many bytes of JSON `{meta, version, access}`, then the text as UTF-8 (`lib/workspace/index.ts` `parseOpenedText`). Over `maxBytes`: `tooLarge` before reading. |
| `fs_access(root, path)` | `FileAccess` | `writable`, `readOnlyAttribute` (a save asks), `readOnlyRoot`, `viewOnly` (`.mcp.json`, `.claude/settings*.json`, managed settings), `linked` (reached through a link: writes never pass links). |
| `fs_write_text(root, path, text, encoding, expected, overwriteReadOnly)` | `FileVersion` | `encoding` is `{encoding, bom}` from the read. `expected` is the version the buffer was edited from (`null`: the file must not exist). The text is written as given: the UI joins lines with their own breaks. Codes: `conflict`, `readOnly`, `lossy`, `inUse`, `denied`. |
| `fs_create(root, path, isDir)` | — | `exists` when taken. |
| `fs_rename(root, from, to)` | — | Rename and move inside one root; never replaces (`exists`). |
| `fs_copy(root, from, to)` | — | Duplicate; files only. |
| `fs_trash(root, paths)` | — | One Recycle Bin operation for all of them; `unavailable` on a volume without a Recycle Bin. |

The write path (the chain held without delete sharing, view-only files, the version check, `ReplaceFileW`) is ADR 0012 "Writes (W3-14)". Errors never carry a path.

## Protocols

Unchanged (ADR 0012). The editor's text comes over IPC, not over `dardanus-fs`.

## UI

### Registrations (one line each)

- `components/layout/tab-kinds.ts`: `CENTER_TAB_VIEWS.file` is `workspace/EditorTab.svelte`, which imports the editor chunk (`EditorPane.svelte` and CodeMirror) the first time a file tab shows.
- `components/layout/project-views.ts`: `PROJECT_VIEW_VIEWS.files` is `workspace/FileTree.svelte`.
- `lib/workspace/editor/setup.ts`: `EDITOR_EXTENSIONS`, the editor's extension registry. Each entry `{id, build(ctx)}` gets its own compartment; `ctx` has the band, whether the file is read-only and its name. W4-02, W4-03, W4-04, W4-10 and W5-09 add a line here, never in `CodeEditor.svelte`.
- `stores/layout.svelte.ts`: `closeHooks` (W3-14 holds tabs with unsaved files), `forceClose`, `retarget` (a renamed file's tab).
- `lib/keys.ts`: Ctrl+S is `save` (a focused shell keeps it).

### Modules

| Module | Chunk | What |
|---|---|---|
| `lib/workspace/store.svelte.ts`, `files.ts` | main | `FileDoc` per file tab (status, dirty, saving, conflict, access, footer data), roots per scope, one watch per root with open files, the close guard and Save All |
| `lib/workspace/autosave.ts` | main | the scheduler (1 s idle, focus changes, the agent wait) |
| `lib/workspace/agents.ts` | main | write tools in flight and open permission cards per path; the files each chat edited |
| `lib/workspace/tree.ts` | main | the tree's rows, names, Duplicate's name, moves |
| `lib/workspace/eol.ts` | editor | the EOL map (ADR 0018) |
| `lib/workspace/reload.ts` | editor | reload by bounded diff with the line-and-column fallback |
| `lib/workspace/editor/{buffer,setup,marks}.ts`, `languages.ts`, `indent.ts` | editor | the buffer (state, disk version, save, reload, conflict), the extensions and theme, change bars and the link flash, language and indentation guesses |
| `components/workspace/{EditorTab,EditorPane,CodeEditor,ConflictBanner,CompareView,EditorFooter,UnsavedDialog,FileTree}.svelte` | as above | the views |

### Behaviour

- **Tabs.** A single click in the tree (or a link) opens a preview tab; editing it or a double click keeps it. A dirty file tab shows a 6 px dot in place of its × (× on hover); a file a chat edited shows the bot mark, with the chat's name in its tooltip. Closing a dirty tab saves first when it may, else asks (Save, Don't save, Cancel). The tab menu has Save All. Tabs are restored per project (W3-13); buffers are not (W4-02's drafts).
- **Editor.** ADR 0017 (engine, bands, CSP) and ADR 0018 (saving, autosave, outside changes, line endings, decoding errors).
- **Footer** (24 px, inside the file tab; W3-11's status bar, running in parallel, may take its items through a slot later): line and column, selections, the large-file note, Wrap and Whitespace toggles, indentation (Spaces 2/4/8, Tabs), encoding (Reopen with encoding…), line breaks ("Mixed: CRLF 120, LF 3"), language.
- **Header** (32 px): the path, "Edited by <chat> · <time>", Saving…, "Waiting for Claude's edit to finish", Read-only.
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
