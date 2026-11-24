# IDE in Monolith: stack, architecture, security model and plan

Date: 2026-11-22. Discovery wave, task "IDE" (the user's priority 4: previews in chat, editing, most file types including 3D). This is research only; no code changed.

Inputs:
- brief §3, §6.1, §6.4, §6.7, §7, §8.1, §9 and §12.4, with the B2 amendments;
- `docs/design/chat-structured.md`, ADR 0003, 0007 and 0008;
- the code at `6850eb9`;
- the cached docs snapshot (`%LOCALAPPDATA%\Monolith-dev\research\docs-2026-11-22\pages\`), cited as `desktop.md:292`;
- npm, crates.io and jsDelivr metadata, fetched 2026-11-22;
- the sibling reports `ux-audit.md` (P1-7, P1-9, §7) and `cli-features.md` (D2, D4).

Sizes marked "min/gz" are jsDelivr's minified `+esm` build of each package, gzipped at level 9 and summed. No bundler ran, so a real Vite bundle comes out somewhat smaller.

## 0. Summary

1. **Editor: CodeMirror 6.** This confirms brief §7.
   - Measured size: the core set is about 453 KB min / 156 KB gz. Monaco 0.57 needs 2.4-3.7 MB of editor chunks plus a 6.6 MB TypeScript worker.
   - CodeMirror 6 has a merge view with accept/reject and an official LSP client (6.3.1, 2026-11-16). It covers 23 official languages plus 103 legacy modes.
   - It needs no eval, wasm or workers, so it runs under today's CSP unchanged. Monaco is not planned.
2. **One Rust service owns all file IO.**
   - A new `monolith-workspace` crate handles roots, a path guard, read/write, watching, the index, search and preview helpers.
   - The planned `monolith-git` crate (brief §6.1) drives the user's `git.exe`, with gix for reads.
   - The webview never gets the fs plugin or Tauri's asset protocol.
3. **Bytes reach the webview two ways:**
   - typed IPC with raw `tauri::ipc::Response` bodies, for text and byte ranges;
   - a read-only custom protocol `monolith-fs` (origin `http://monolith-fs.localhost` on Windows) for `<img>`, `<video>`, `<audio>` and fonts. It supports Range, uses per-root tokens, validates paths on the opened handle, applies the credential deny list, sends `nosniff` and sandbox CSP headers, and accepts requests only when `webview_label() == "main"`.
4. **Risky parsers run in sandboxed iframes** from a second origin, `monolith-view`, with their own CSP. These are pdf.js, the three.js loaders with the Draco/KTX2/meshopt wasm, docx-preview, notebook HTML and (if allowed) mermaid. That CSP is the only place with `'wasm-unsafe-eval'`. Tauri 2.12.7 injects its IPC scripts into the main frame only and requires a per-run invoke key, so frames get no IPC.
5. **Agent-aware editing.**
   - Disk changes are attributed to chats from tool events.
   - Clean buffers reload as minimal diffs and keep the cursor.
   - Dirty buffers get the Desktop's Override/Discard plus Compare.
   - Autosave (on by default in Desktop) never overwrites a disk version it has not seen, and waits while an agent write to that file is in flight.
6. **Chat previews need a mapper change.**
   - Keep bounded projections of `tool_use_result`: Read text/image/pdf/notebook, Edit/Write `structuredPatch`, Bash `gitOperation` and MCP `resourceLinks`.
   - Store images and attachments by content hash under `attachments\`. Today image blocks are only counted and history keeps file names only.
7. **Licence findings:**
   - mermaid 12.3 depends on `elkjs` (EPL-2.0 OR GPL-3.0-or-later) and `khroma` (no licence field), so it fails the npm gate.
   - `pdfjs-dist` ships Liberation fonts under GPL-2.0 with a font exception. The gate cannot see files inside packages, so these fonts must be excluded by hand.
   - SheetJS on npm has been frozen at 0.18.5 since 2022: use `calamine` in Rust.
   - STEP/IGES need OCCT (LGPL-2.1): this needs an ADR, or use the user's own FreeCAD.
8. **Plan.** Three spikes first, then four phases:

   | Phase | Content | Size |
   |---|---|---|
   | P0 | Read-only viewer, previews, the protocol | L |
   | P1 | Editor, save, conflicts | L |
   | P2 | Git, search, quick open, local history, notebooks | M-L |
   | P3 | 3D, CAD, office documents, LSP | XL |

## 1. Where the code is today (`6850eb9`)

| Area | State | Where |
|---|---|---|
| File access from the UI | None: no fs plugin and no asset protocol. The CSP still lists the unused `http://asset.localhost`. | `apps/desktop/src-tauri/tauri.conf.json:29-30`, `capabilities/default.json` |
| Navigation | Only the app origin; new windows and downloads are denied | `src-tauri/src/navigation.rs:7-19`, `window.rs:32-48` |
| Frames | `frame-src 'none'` | `tauri.conf.json:29` |
| Changes panel | Hunks are rebuilt from tool-input strings, never from disk | `src/lib/cards/diff.ts:1-3`, `components/chat/ChatPanel.svelte:39-55` |
| Tool results | Text is cut at 64 KiB and image blocks are only counted. The mapper ignores `tool_use_result`, although fake-claude already emits it. | `docs/design/chat-structured.md:49`, `crates/fake-claude/src/chat.rs:410` |
| Attachments | Images only. Thumbnails show only in the app run that sent them; the log keeps the names. | `docs/design/chat-structured.md:182` |
| Markdown | A safe node tree with no HTML strings; images become alt text | `src/lib/markdown.ts:1-5` |
| Highlighting | lowlight with 22 highlight.js grammars, a 97 KB chunk (the brief said Shiki) | `docs/design/chat-structured.md:188` |
| Credential skip list | A reusable predicate with prefix matching and names matched anywhere | `crates/monolith-adapter-claude/src/profiles.rs:28-89` |
| Projects | Canonical folders; Monolith data folders are refused as projects | `src-tauri/src/projects.rs:52-53,70-87` |
| Right panel | One panel with the tabs changes, todos and usage. UI v2 planned Files, Plan and Tasks too. | `src/lib/stores/ui.svelte.ts:17`, `docs/design/ui-v2.md:25` |
| Git, worktrees, shadow repo | Not started; `crates/monolith-git` does not exist | brief §6.1, §6.7 |
| Brief's file editing | "Later: file editing with autosave"; Files pane read-only in v1 | brief §8.1 (`docs/brief.md:329,336`), §10.9 (`:482`) |

## 2. Parity targets

**Official Desktop Code tab:**
- **File pane.**
  - You can edit files inside the session's working directory. `.mcp.json` and `.claude/settings.json` are view-only (`desktop.md:292`).
  - Auto save is on by default; with it off, Save and Cancel appear (`:297`).
  - When the file changes on disk, the pane offers **Override** or **Discard** (`:299`).
- **Previews.** Clicking an HTML, PDF or video path in the chat opens it in the Browser pane (`:119`).
- **Diff view.** Comments on lines are submitted together (`:202-211`).
- **Layout.** Panes are arranged freely (chat, diff, browser, terminal, file, plan, tasks, subagent) and can pop out (`:244-257`).
- **Terminal.** It opens in the session's cwd and environment (`:280`).
- **Context menu on any path:** Attach as context; Open in VS Code, Cursor or Zed; Show in Explorer; Copy the absolute path, relative path or file name (`:301-309`).

**VS Code extension:**
- **Mentions.** `@app.ts#5-10` from a selection with Alt+K (`vs-code.md:252`). Selection and open file are attached automatically, behind the `attachSelection` and `attachOpenFile` settings (`:248-263`). Selections from excluded or git-ignored files are withheld (`:265-272`).
- **Math.** LaTeX math is typeset in responses (`:274-283`).
- **IDE MCP server.** Lock file under `$CLAUDE_CONFIG_DIR/ide/`; only `getDiagnostics` and `executeCode` reach the model. The chat panel uses a separate built-in `claude-vscode` server for diagnostics (`:921-980`).

**Claude Code behaviour that shapes the editor:**
- **Encodings.** Edit and NotebookEdit refuse files that are not UTF-8, except UTF-16LE with a BOM (`tools-reference.md:278`).
  - Saves must keep the encoding.
  - A "Convert to UTF-8" action helps: Windows-1251 and CP866 files are common on a Russian-locale machine.
- **Concurrent edits.** Edit still applies when the file changed after Claude read it, as long as `old_string` matches exactly (`tools-reference.md:266`). So the user's edits made while an agent works are survivable.
- **Read output.** Read returns images, PDFs and notebooks (`tools-reference.md:547-553`). The structured shapes are listed in `agent-sdk__typescript.md:4218-4500`.
- **Language servers.** Claude Code runs the user's own language servers through LSP plugins (`plugins__code-intelligence.md`).

## 3. Editor engine

### 3.1 Comparison

| | CodeMirror 6 | Monaco 0.57.0 | Monaco + `@codingame/monaco-vscode-api` 40 | Ace 1.45.2 |
|---|---|---|---|---|
| Licence | MIT | MIT | MIT (large dependency tree) | BSD-3-Clause |
| Activity | `view` 6.43.15 (2026-10-19), `lsp-client` 6.3.1 (2026-11-16). Repos moved from GitHub to Forgejo (code.haverbeke.berlin) in 2026. One main maintainer. | 2026-09-24, Microsoft | 2026-11-20 | 2026-10-21 |
| Size | Core set 453 KB min / 156 KB gz; `merge` 29/10; `lsp-client` 29/10. One language is 15-110 KB, loaded lazily. | Editor chunks 2.4-3.7 MB min plus 382 KB CSS. Workers: TS 6.6 MB, CSS 1.0 MB, HTML 0.7 MB, JSON 0.4 MB. | 56 MB unpacked; brings VS Code workbench services | `ace.js` 468 KB min |
| Languages | 23 official Lezer packages plus 103 legacy stream modes. `@codemirror/language-data` maps names to lazy loaders. | About 80 Monarch grammars plus TS/JS/CSS/HTML/JSON workers | TextMate grammars (Oniguruma wasm) | About 150 modes |
| Large files | Renders the viewport only. The parser limits its work and catches up; the demo loads "a few million lines" (codemirror.net/examples/million). | Piece-tree buffer; `largeFileOptimizations` turns features off | same | adequate |
| Diff/merge | `@codemirror/merge`: `MergeView` side by side, `unifiedMergeView` with `mergeControls` (accept/reject), `acceptChunk`/`rejectChunk`, `collapseUnchanged`, an exported `diff()` | Built-in diff editor | same | none |
| Multi-cursor, rectangular selection, find/replace | yes | yes | yes | yes |
| Minimap | `@replit/codemirror-minimap` 0.5.2 (last release 2023-12), or our own | built in | built in | no |
| LSP | `@codemirror/lsp-client`: completion, hover, signature help, definition, declaration, type definition, implementation, references, rename, format, diagnostics. Its `Transport` is `send`/`subscribe` of JSON strings, with a pluggable `Workspace`. | `monaco-languageclient` 11 (pulls the VS Code API stack) | native | none |
| CSP | No eval, no wasm, no workers. Styles go through style-mod (adopted stylesheets; `EditorView.cspNonce` exists). The current CSP fits unchanged. | Workers from 'self' and dynamic `<style>` are both allowed today; no wasm by default | TextMate needs `'wasm-unsafe-eval'` | fits |
| Fit with Svelte 5 | A thin wrapper (about 150 lines); compartments for reconfiguration | A global model registry. Sourcegraph found it hard to run many instances with small differences. | heavy | old API |

Field reports:
- **Sourcegraph** dropped Monaco. Monaco alone was 2.4 MB, "40% of all the JavaScript for our search page". Moving to CodeMirror cut the page from 6 MB to 3.4 MB ("a 43% improvement").
- **Replit** measured Monaco and related libraries at 51.17 MB of bundle (5.01 MB parsed and gzipped) before moving to CodeMirror 6.
- **Chrome DevTools** also uses CodeMirror.

### 3.2 Decision
- **CodeMirror 6 for every code surface:**
  - the read-only viewer (P0);
  - the editor (P1);
  - file diffs and conflict merges through `@codemirror/merge`;
  - LSP (P3).
- **Monaco is not planned.** Revisit only if built-in TypeScript IntelliSense without any installed language server becomes a requirement.
- **Deviations from brief §7, for an ADR:**
  - Drop `@pierre/diffs`: CodeMirror merge serves files and the existing text `DiffView` serves chat cards. The package is 10.9 MB unpacked and pulls shiki and hast.
  - Keep lowlight in the chat for now. Optionally move it later to Lezer's `highlightCode`, so the chat and the editor use one engine.
- **Packages, pinned exactly like Tauri:**
  - P0: `@codemirror/{view,state,language,language-data,legacy-modes,search,commands,merge}`, `@lezer/highlight`;
  - P1: `@codemirror/{autocomplete,lint}`, `@replit/codemirror-indentation-markers` (2024-07), `@replit/codemirror-vim` (opt-in), and a minimap (the replit package from 2023, or our own canvas);
  - P3: `@codemirror/lsp-client`.
- **Language gaps:** no official or legacy mode exists for Zig, Nix, HCL/Terraform, GraphQL, Elixir, Astro, Makefile, Windows batch and WGSL. Svelte has only `@replit/codemirror-lang-svelte` from 2022.
  - Use community Lezer grammars where they are MIT and maintained; otherwise plain text with indentation.
  - `web-tree-sitter` (MIT) needs wasm, so it stays out of the main webview.

### 3.3 Large files and binaries (calibrate in S-IDE-2)

| File | Mode |
|---|---|
| up to 5 MB | full editor |
| 5-20 MB | Editor without highlighting or folding |
| over 20 MB, or minified (average line over 1000 characters) | Read-only large-file viewer: a Rust line index (memchr), 64 KiB pages over IPC, virtual lines, search in Rust, tail mode. JSON and JS offer "Pretty print into a new tab". |
| binary (NUL in the first 8 KiB, or an unknown kind that is not valid text) | hex viewer |

## 4. Workspace model

### 4.1 Roots
A root is a folder that Monolith may serve and watch. Roots exist only in Rust, built from store ids or from a native dialog result. The webview never registers a path.

| Kind | Source | Access |
|---|---|---|
| `project` | stored project (canonical, `projects.rs`) | read/write |
| `worktree` | Monolith worktree registry (§6.7), plus CLI worktrees under `.claude/worktrees/` (B2 BG-62) | read/write |
| `chatCwd`, `addedDir` | a chat's cwd when it differs, and its `--add-dir` folders | read/write |
| `attachments` | one session's `attachments\<profile>\<session>\` folder | read-only |
| `pick` | one file the user chose in the open dialog | read-only |

- **Ids.** Each root gets a `RootId` and a 128-bit random token per app run, used in protocol URLs.
- **Files view.** It follows the open chat's root and has a switcher for the project and its worktrees.
- **Nested worktrees.** Worktree folders inside the main checkout (`.monolith/worktrees`, `.claude/worktrees`) are hidden there and shown as their own roots.

### 4.2 Layout
- **Centre tab strip,** as in ux-audit §7: the chat, file tabs, review/diff tabs and the browser.
- **Split.** "Open to the side" splits chat and editor, using `paneforge` 1.0.2 (MIT, Svelte 5, the bits-ui ecosystem).
- **Right panel.** It keeps the chat's state and gains Files, Search and Git tabs (UI v2 already planned Files).
- **Keys** (configurable, brief §8.7):

  | Key | Action |
  |---|---|
  | Ctrl+P | quick open |
  | Ctrl+Shift+F | search |
  | Ctrl+Shift+E | files |
  | Ctrl+Shift+G | git |
  | Ctrl+S | save |
  | Ctrl+K V | markdown preview to the side |
  | Ctrl+` | shell, when enabled |

- **Pop-out windows** come in P3.

### 4.3 File tree, tabs, quick open, search
- **Tree:**
  - lazy `fs_list` per expanded folder, virtualized;
  - aware of `.gitignore` through `ignore`: ignored entries are dimmed and can be toggled;
  - protected entries are never listed;
  - symlinks and junctions get a badge and are never followed when recursing (pnpm's `node_modules` junctions);
  - decorations: git status, a "changed by chat" dot in the chat's colour, open state;
  - context menu: the Desktop entries plus New, Rename, Duplicate and Delete (to the Recycle Bin), and drag-move with a confirmation.
- **Tabs:**
  - A single click opens a preview tab (italic, replaced by the next one); editing or a double click pins it.
  - Dirty tabs show a dot, and tabs are restored per root.
  - Tab kinds: code, viewer by file kind, diff, review, search results and markdown preview.
  - Split editor groups come in P2.
- **Quick open.**
  - A Rust index per root: `ignore::WalkParallel` with `.gitignore` and the protected list, kept in memory and updated by the watcher.
  - Ranking: `frizbee` 0.13 (MIT, 2026-08, SIMD Smith-Waterman), or `nucleo-matcher` 0.3.1 (MPL-2.0, last release 2024-02).
  - The composer's `@` file picker reuses it (ux-audit P1-9).
- **Search:**
  - ripgrep's crates `grep-searcher`, `grep-regex`, `ignore` and `globset` (Unlicense OR MIT);
  - literal or regex, case and whole-word options, include/exclude globs, size and count caps, binary files skipped;
  - results stream over a `Channel` in batches of at least 16 ms, with a cancel token;
  - Replace shows a preview list, then writes through the normal save path after the user confirms (version-checked, attributed to "you").

### 4.4 Watching
- **Crates.** `notify` 9.0.0 (CC0-1.0, 2026-11-21, MSRV 1.91, the same as the workspace) and `notify-debouncer-full` 0.8.0, as brief §7 pins them.
- **Per root:**
  - one recursive watch (ReadDirectoryChangesW);
  - `WatchPathConfig::with_user_data` tags events with the root, and `Config::with_event_kinds` filters them;
  - a rescan notification re-lists the expanded folders and re-checks open files.
- **Filtering.**
  - Events under `.git/objects`, `node_modules`, `target` and similar folders are dropped for the UI.
  - `.git/HEAD`, `.git/index` and refs feed a debounced git status.
  - The UI gets batches at least 100 ms apart.
- **Network drives** fall back to a poll of the open files only, no faster than 1 s (brief §11). The target is idle CPU of about 0.

### 4.5 Text model and saving
- **Decoding:**
  1. Sniff a BOM (UTF-8, UTF-16LE, UTF-16BE).
  2. Otherwise check for valid UTF-8.
  3. Otherwise guess with `chardetng` (with a locale hint) and decode with `encoding_rs`.

  Keep `{encoding, bom, eol (the majority), finalNewline}`. The status bar shows them and offers Reopen with encoding, Save with encoding and Convert to UTF-8. A save that cannot encode every character is refused, never written lossily.
- **`.editorconfig`** through `ec4rs` (Apache-2.0): defaults for indentation, EOL, charset and trailing whitespace.
- **Save:**
  - Encode with the same encoding, BOM and EOL.
  - Write a temp file in the same folder, flush it, then `ReplaceFileW`. That keeps the ACL, attributes and creation time; the `windows` crate's `Win32_Storage_FileSystem` feature is already on.
  - On a sharing violation (an antivirus scan, an editor lock), retry briefly, then report "in use".
  - A read-only file asks first.
  - Every write carries `expected: {size, mtimeNs, sha256}`. A mismatch returns `Conflict` and writes nothing.
- **Autosave** is on by default, as in Desktop: after 1 s idle and on focus change. It never runs:
  - while the file has an agent write in flight: an Edit, Write, MultiEdit or NotebookEdit `toolCallStarted` without its `toolCallFinished`, or an open permission card for that path;
  - across a version conflict.
- **Hot exit.** With autosave off, dirty buffers are copied every 5 s to `<MONOLITH_HOME>\drafts\` (protected DACL, §9.4) and restored after a crash.
- **View-only files:**
  - `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json` and managed settings files open read-only with "This file changes what Claude runs" (Desktop parity, `desktop.md:292`);
  - skill, agent, command and hook files stay editable, with a note that the trust gate asks again when entries change.

### 4.6 Agents and open files
- **Attribution.** A disk change to a path P is labelled by what the chats did shortly before:
  - "chat X" when X started and finished an Edit, Write, MultiEdit or NotebookEdit on P within about 2 s;
  - "chat X (command)" when X ran Bash or PowerShell over that time;
  - "outside Monolith" otherwise.
- **Clean buffer.**
  - Reload in place: compute changes with `@codemirror/merge`'s `diff()` and dispatch one transaction (`userEvent: "agent"`, not in the undo history). The cursor, folds and scroll survive.
  - Changed lines flash and keep a gutter mark until the user reviews them, and the tab shows "edited by <chat> 3 s ago".
  - Undo of an agent change is an explicit "Revert agent change" from local history, which is a user write.
- **Dirty buffer.**
  - A banner says "Changed on disk by <chat>". It offers **Override** (write mine), **Discard** (take the disk version) and **Compare**: a merge view with the disk on the left and the buffer on the right, taking chunks.
  - P2 adds a three-way merge with `node-diff3` 4.0.0 (MIT) when the hunks do not overlap. It is always shown before it applies.
- **Permission cards.**
  - An edit request for a dirty file warns "You have unsaved changes; Claude edits the version on disk".
  - "Open proposed edit" shows the proposal in a read-only merge view.
  - The decision stays in the card. Monolith never sends tool input the user changed: `updatedInput` is only for AskUserQuestion and ExitPlanMode (brief §3.9).
- **Review queue** per chat and turn:
  - files changed (from tool events now, from shadow snapshots later);
  - a unified merge view with Revert hunk (a user write) and Mark reviewed;
  - line comments compiled into one prompt draft in the composer (brief §8.1, `desktop.md:206`).
- **Context from the editor.**
  - "Add selection to chat" and "Add file" put a chip in the composer that shows exactly what will be sent.
  - On send it becomes `@<relative path>#<a>-<b>`. Claude Code expands `@` mentions unless `client_composed` is set (`agent-sdk__typescript.md:1808`); the range form comes from `vs-code.md:252`. [verify in `-p`]
  - Fallback: the excerpt as text, listed in `inline_pastes` (`agent-sdk__typescript.md:1798`), so Claude sees it as pasted, not typed.
  - Never automatic. Files that the project's Read deny rules match get no chip (as in `vs-code.md:265-272`).
- **Undo a turn.**
  - Monolith's shadow snapshots (brief §6.7) are for viewing.
  - The CLI's own file checkpointing (`CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING`, `--replay-user-messages`, `rewind_files`) restores only the main conversation's tool edits: not Bash, not subagents (`agent-sdk__file-checkpointing.md:13,160-163,612-622`). [verify over raw stream-json; ux-audit P1-7]

### 4.7 Git
- **Reads:** `gix` 0.90 for blobs at HEAD and in the index. Gutter markers come from `gix::diff::blob` (amendment STK-36).
- **Status and writes:**
  - The user's `git.exe` by absolute path, spawned with the user's default environment block, not Monolith's own.
  - `git status --porcelain=v2 -z --branch` runs debounced (300 ms) after index, HEAD or worktree events, and only while a tree or Git view is visible.
- **User actions** (each on a click):
  - stage and unstage a file or hunk (`git apply --cached` of a generated patch);
  - discard, after a confirmation and a shadow snapshot so it can be undone;
  - commit with a message editor and amend. The user's hooks and signing run as configured, and the dialog says when a pre-commit hook will run.
  - the current branch, and switching it (with a confirmation while files are dirty);
  - file history (`git log --follow`), blame, and conflict markers resolved in a three-way merge view.
- **Agents run git too.**
  - `BashOutput.gitOperation` (`agent-sdk__typescript.md:4218-4240`) refreshes status at once and can show a commit chip.
  - Contention on `index.lock` shows "git is busy" and retries on a click.
- **Worktrees:** one root per worktree; removal follows amendment BG-56.

### 4.8 Optional shell panel
- Off by default: the user rejected a terminal-first chat, not terminals as such.
- It reuses xterm.js 6 and the existing ConPTY host to run the user's shell in the root's folder.
- The PTY receives only keys the user types (constraint 4). The Appendix B environment rules apply.
- Scrollback is kept in memory only (amendments CLI-102 and CLI-111).

### 4.9 Code intelligence (P3)
- **Wiring.** `@codemirror/lsp-client` talks over a `Channel` to a Rust `monolith-lsp`, which frames Content-Length messages over the stdio of user-installed servers (rust-analyzer, typescript-language-server, pyright, clangd, and so on).
- **Server commands** come from Monolith settings. They can be prefilled read-only from the `.lsp.json` of the profile's Claude plugins.
- **Trust.** Servers execute repository code: build scripts, proc macros, ESLint configs. They start only in folders the user trusted.
- **Cost.** A server can run twice when Claude's own LSP plugin starts the same one; Settings > Performance shows it.
- **Diagnostics for Claude,** with read-only tools only and never `executeCode`, by one of two routes:
  - A: the IDE lock file of brief §A.14 (spike S7). Only `getDiagnostics` reaches the model (`vs-code.md:946-951`, amendments BG-73 and BG-75).
  - B: an in-process "sdk" MCP server over the stdio control protocol, like the VS Code chat panel's `claude-vscode` server. [verify]

## 5. Security model

### 5.1 New threats and their mitigations

| # | Threat | Mitigation |
|---|---|---|
| I1 | Path traversal through IPC or the protocol: `..`, `%2e%2e`, absolute or drive-relative paths, `\\?\`, `\\.\` | Relative paths only, a component check, then canonical containment (§5.2) |
| I2 | A junction, symlink or mount point inside a root that leads outside | Validate the final path of the opened handle |
| I3 | A hard link to a credential file inside a project | If the link count is over 1, list the file's names (`FindFirstFileNameW`) and deny when any name is protected |
| I4 | 8.3 short names, trailing dots or spaces, alternate data streams (`a.txt:s`), device names (`CON`, `NUL`, `COM1`) | Reject them in the input; compare only normalized final paths |
| I5 | UNC paths: opening `\\host\share` sends NTLM credentials | Refuse UNC and device paths unless the root itself is on that share. Absolute paths from tool output map into roots or stay text. |
| I6 | Credential files inside a root, for example the home folder opened as a project | The deny list (§5.2 step 6) |
| I7 | Parser exploits in hostile files. pdf.js CVE-2024-4367 ran JavaScript from a FontMatrix entry when `isEvalSupported` was true (GHSA-wgrm-67xf-hhpq). | Parsers run in sandboxed frames with no IPC and `connect-src 'none'`; `isEvalSupported: false`; spreadsheets, archives and fonts parsed in Rust; Chromium's own image decoders and its OTS font sanitizer |
| I8 | Active content: HTML, SVG, notebook HTML outputs | Never inlined. SVG only through `<img>`. HTML in sandboxed frames without scripts; the protocol sends `CSP: sandbox`. |
| I9 | "Open with default app" runs an executable from a cloned repo; such files carry no Mark of the Web | Executable types are blocked; Show in Explorer is offered instead |
| I10 | Repository code runs through IDE features: LSP, formatters, tasks, `launch.json`, git hooks | Only in trusted folders and on a click; the commit dialog names the hooks |
| I11 | Editing files that change what Claude runs | View-only list (§4.5) |
| I12 | The browser pane or another webview reaching the file origin | `webview_label() == "main"`, per-root tokens. Add `monolith-fs.localhost` and `monolith-view.localhost` to the §9.6 navigation block list. |
| I13 | Data loss when autosave races an agent | Version-checked writes, the in-flight guard, drafts, local history |
| I14 | Argument injection when opening external editors through `code.cmd` (BatBadBut, CVE-2024-24576) | URL handlers such as `vscode://file/<path>:<line>:<col>` through `ShellExecuteW`; never through `cmd.exe` |
| I15 | File paths or contents leaking into logs | No contents ever; paths only at debug level, redacted (brief §9.5) |
| I16 | Zip bombs, huge images, deeply nested JSON | Archives are listed only, with entry and ratio caps; `image::Limits`; parsing in workers with size caps |

### 5.2 The path guard (`monolith-workspace::guard`)
1. **Check the input:** a `RootId` plus a relative path with `/`. Reject:
   - empty, `.` and `..` components;
   - `:` anywhere, NUL and control characters;
   - a leading separator or a drive prefix;
   - components ending in `.` or a space;
   - device names with any extension;
   - paths longer than 32 760 characters.
2. **Join** the path to the root's canonical path.
3. **Open** with `FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE`, Rust's Windows default, so Monolith never blocks Claude, git or the user. Folders use `FILE_FLAG_BACKUP_SEMANTICS`.
4. **Resolve** the final path with `GetFinalPathNameByHandleW` (normalized, which expands 8.3 names; cover this in tests). It must lie inside this root, or inside another root of the same chat. The comparison is component-wise and case-insensitive.
5. **Refuse UNC and network paths** unless the root is on that share.
6. **Deny** when the final path is:
   - inside `<MONOLITH_HOME>`, except through the session's own `attachments` root;
   - inside `%USERPROFILE%\.claude\` or a profile config folder where `profiles::is_protected_path` matches (decision D5: or the whole folder);
   - inside `%APPDATA%\Anthropic\`;
   - any component starting with `.credentials.json`, `.claude.json` or `.oauth_refresh.lock`;
   - `.config.json` in config folders and at the home root. B2 CLM-18 calls it a legacy name, but matching it anywhere would hide ordinary project files (decision D4).
7. **Check hard links:** with more than one link, deny when any of the file's names hits step 6.
8. **Read from the same handle,** so there is no window between check and use, under per-operation size caps.

**Writes** run the same steps on the parent folder, then create or replace. Creating a protected name is refused anywhere.

**Tests** use a hostile corpus in temp folders: a junction (`mklink /J` needs no admin), a symlink (where Developer Mode allows), a hard link, an 8.3 alias, an alternate data stream, `CON.txt`, a UNC path, long paths and mixed case.

### 5.3 The `monolith-fs` protocol
- **Registration.** `register_asynchronous_uri_scheme_protocol`. On Windows, Tauri serves a custom scheme as `http://<scheme>.localhost` (docs.rs `Builder`), and the responder works off the UI thread.
- **URLs:**
  - `/r/<rootToken>/<percent-encoded path>`: files;
  - `/t/<rootToken>/<path>?w=256`: thumbnails and transcodes;
  - `/c/<capToken>`: single-file capability URLs minted over IPC for viewer frames; they expire with the tab.
- **Requests.** Only GET, HEAD and OPTIONS, and only from `webview_label() == "main"` (`UriSchemeContext::webview_label`). Anything denied gets a 404 with no reason, and no path is logged.
- **Response headers:**
  - `Content-Type` from a fixed extension table, using magic bytes (`infer`) only for unknown extensions;
  - `X-Content-Type-Options: nosniff`;
  - `Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox` on HTML, SVG, XML and PDF;
  - `Cache-Control: no-cache` with an `ETag` built from size and mtime;
  - `Access-Control-Allow-Origin` set to the app origin (plus the dev server in debug builds), so canvas and WebGL can read pixels;
  - `Cross-Origin-Resource-Policy: same-site`.
- **Range.** `Accept-Ranges: bytes` and 206 responses of at most 1 MiB per part, so `<video>` seeks without loading the whole file. Tauri's asset protocol uses 1000 KiB (`src/protocol/asset.rs`). Whole-body responses are capped (for example at 32 MiB), above that 413.
- **Why not Tauri's asset protocol:**
  - absolute paths go in the URL;
  - the scope glob is checked and then the path is opened again (a check-then-use window);
  - there are no per-file headers and no webview-label check;
  - it logs requested paths at error level;
  - it needs the `protocol-asset` feature.

### 5.4 Viewer frames (`monolith-view`)
- **Pages.** A second protocol serves only the bundled viewer pages, built by a separate Vite config. Each page gets its own CSP header:
  - `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:`
  - `style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; media-src blob:`
  - `connect-src 'none'`, plus `http://monolith-fs.localhost` for pages that stream through capability URLs
  - `frame-src 'none'; base-uri 'none'; form-action 'none'`
- **Embedding.** `<iframe sandbox="allow-scripts allow-same-origin" src="http://monolith-view.localhost/pdf.html">`.
  - `allow-same-origin` keeps the frame's own origin, which module scripts and workers need. It is safe because that origin differs from the app's.
  - The frame gets no popups, top navigation, forms, downloads or modals.
  - The main CSP's `frame-src http://monolith-view.localhost` also limits where the frame itself can navigate.
- **No IPC.**
  - Tauri 2.12.7 injects its IPC and core scripts through `main_frame_script` with `for_main_frame_only: true`, and checks a per-run invoke key (`src/manager/webview.rs`).
  - Capabilities name only the main window.
  - The frame CSP's `connect-src 'none'` blocks `http://ipc.localhost` anyway.
- **Data in:**
  - The parent reads bytes over IPC and transfers ArrayBuffers with `postMessage`; frames never see paths.
  - Files over 64 MiB get a capability URL instead.
  - Sibling files (glTF `.bin` and textures, `.mtl`) are requested by the frame and resolved by the parent inside the same root, through the guard. In the frame they become blob URLs through `LoadingManager.setURLModifier`.
- **Messages.** A versioned schema, `event.source` checks on both sides and size caps. The parent never renders a string from a frame as HTML.
- **Process isolation.** `tauri.localhost` and `monolith-view.localhost` should be different sites, so Site Isolation should put frames in their own process. [verify in S-IDE-1] Otherwise heavy parsing (FBX, large PDFs) shares the UI's main thread: run the loaders in workers inside the frame.

### 5.5 CSP changes
- **Main CSP:**
  - `img-src 'self' data: blob: http://monolith-fs.localhost`
  - `media-src blob: http://monolith-fs.localhost`
  - `font-src 'self' http://monolith-fs.localhost`
  - `frame-src http://monolith-view.localhost`
  - drop `http://asset.localhost`.
- **Unchanged:** `script-src 'self'`, with no `unsafe-eval` and no `wasm-unsafe-eval`, and `connect-src`, because bytes come over IPC.
- **`devCsp`** gets the same additions plus the dev server for `frame-src`.

### 5.6 Execution boundaries and data at rest
- **Open with the default app.** Blocked for `.exe .com .bat .cmd .ps1 .psm1 .vbs .vbe .js .jse .wsf .wsh .msi .msp .lnk .url .scr .hta .cpl .reg .jar .application .appref-ms .settingcontent-ms .library-ms .search-ms .chm`. Show in Explorer is offered instead.
- **Code from the repository** runs only in a trusted folder and after a click: language servers, formatters, tasks and `launch.json` dev servers (B2 BG-60).
- **Data at rest.** Drafts, local history, thumbnails and attachments live under `MONOLITH_HOME` with the protected DACL, and are included in the profile and session delete flows.
- **Event log.** Events keep bounded projections, never whole files.

## 6. Preview stack by format

"Frame" means a `monolith-view` frame (§5.4); "main" means the privileged UI webview.

**Text and binaries**

| Format | Renderer | Runs in | Library (licence, size, last release) | Phase | Notes |
|---|---|---|---|---|---|
| Code, config, plain text | CodeMirror 6, read-only in P0, editable in P1 | main | MIT, see §3 | P0 | Language from extension, file name or shebang through `language-data` |
| Logs, huge text | Rust line index plus virtual lines; ANSI colours through `anser` | Rust + main | `anser` 2.3.5 (MIT, 2025-12) | P0 | Tail through the watcher, level colours, search in Rust |
| Binary or unknown | Hex view: 16-byte rows, 64 KiB pages over IPC, offset and ASCII columns, a data inspector | main | own | P0 | Byte search in P2 |

**Images, SVG and media**

| Format | Renderer | Runs in | Library (licence, size, last release) | Phase | Notes |
|---|---|---|---|---|---|
| PNG, JPEG, GIF/APNG, WebP, AVIF, BMP, ICO/CUR | native `<img>` through the protocol | main | Chromium | P0 | Zoom, pan, 1:1, alpha checkerboard, EXIF orientation by default, size and dimensions |
| JPEG XL | native from Chromium 155 (Chrome blog 2026-10-06); otherwise transcoded | main | Chromium | P0/P1 | This machine runs WebView2 157.0.4341.60 [verify that WebView2 enables it] |
| TIFF, TGA, DDS, QOI, PNM, HDR, EXR | Rust transcode to PNG through `/t/` | Rust | `image` 0.25.10 (MIT/Apache), `tiff` (MIT), `exr` (BSD-3) | P1 | `image::Limits`; enable only the needed features |
| HEIC/HEIF, camera RAW, JXR | Windows Imaging Component codecs, when installed | Rust | the OS | P2 | Otherwise "Open in Photos" |
| PSD | Composite image | Rust or frame | `psd` 0.3.5 (MIT/Apache, 2024) or `ag-psd` 34 (MIT) | P3 | |
| SVG | `<img>` (no scripts, no external loads) plus a source tab; thumbnails rasterized | main, Rust | `resvg` 0.50 (Apache-2.0 OR MIT) | P0 | Never inlined |
| Video (MP4, WebM, MOV with H.264, OGG) and audio (MP3, AAC/M4A, WAV, FLAC, Opus) | `<video>`/`<audio>` with Range | main | Chromium | P0 | HEVC needs hardware plus the OS extension; MKV and AVI not guaranteed (offer Open in player). Waveforms: `wavesurfer.js` 8.1 (BSD-3), P2. Metadata: `mp4box` 2.6 (BSD-3). |

**Documents**

| Format | Renderer | Runs in | Library (licence, size, last release) | Phase | Notes |
|---|---|---|---|---|---|
| PDF | pdf.js | frame | `pdfjs-dist` 6.5.438 (Apache-2.0, 2026-11). 463 KB plus a 1.24 MB worker (min); wasm: openjpeg 216 KB, jbig2 101 KB, qcms 94 KB, with JS fallbacks. | P0 | `isEvalSupported: false` and `enableScripting: false` (do not ship `quickjs-eval.wasm`, 458 KB); the worker comes from the frame's own origin; thumbnails, text layer, find. **Do not bundle `standard_fonts/Liberation*`** (GPL-2.0 with a font exception). The Foxit `.pfb` files (BSD-3, PDFium) and the cmaps (Adobe, BSD-3) are fine. |
| Markdown | The existing node-tree renderer plus relative images through the protocol (inside roots only), anchors, task lists and GitHub alerts; synced side-by-side view in P1 | main | `marked` 18 (MIT) | P0 | Raw HTML stays text (brief §9.2) |
| Math | KaTeX: `katex.render` builds DOM nodes, with `trust: false` and `maxExpand` | main | `katex` 0.19.1 (MIT, fonts MIT too). 267 KB plus 254 KB of woff2. | P1 | In the chat and in markdown; parity with `vs-code.md:276` |
| Mermaid | Rendered on a click; the result shows as `<img src=blob:>` | frame | `mermaid` 12.3.0 (MIT), 5.4 MB UMD. Pulls `elkjs` (EPL-2.0 OR GPL-3.0-or-later) and `khroma` (no licence field), so it **fails the npm gate**. | P2 + ADR | The checker has no per-package exceptions (`scripts/check-npm-licenses.mjs:5-9`) |
| HTML | Static view in a script-less sandboxed frame; "Run" opens the browser pane (a separate webview without IPC, see the browser report) | frame | none | P1 | Desktop opens HTML in the Browser pane (`desktop.md:119`) |
| CSV, TSV | Parse in Rust (delimiter and header sniffing, row paging), virtualized grid | Rust + main | `csv` 1.4 (Unlicense/MIT) | P0 | |
| XLSX, XLSM, XLSB, XLS, ODS | Cached values per sheet, grid | Rust | `calamine` 0.38 (MIT, 2026-11) | P3 (P2 possible) | No formula evaluation. Not SheetJS: npm is stuck at `xlsx` 0.18.5 (2022, CVE-2023-30533, CVE-2024-22363). Not ExcelJS: 4.4.0 from 2023, 20 MB. |
| DOCX | HTML rendering | frame | `docx-preview` 0.4.1 (Apache-2.0, 2026-09; `jszip` is MIT OR GPL); `mammoth` 1.13 (BSD-2) as a lighter fallback | P3 | Remote images and links stay blocked by the frame CSP |
| PPTX | Best fidelity: the user's LibreOffice (`soffice --headless --convert-to pdf`, on a click), then pdf.js; otherwise `pptxtojson` 3.0.2 (MIT, parse only) plus our own renderer | frame, Rust | `pptx-preview` 1.0.7 (ISC) has no repository in its metadata and pulls echarts 6: avoid it | P3 | |
| DOC, PPT, ODT, ODP, RTF | The LibreOffice route when installed; otherwise Open in... | Rust | the user's install | P3 | |
| Jupyter `.ipynb` | Our own renderer: markdown cells (safe renderer plus KaTeX); code cells with Lezer highlighting; stream and ANSI outputs; `image/png`, `jpeg`, `gif` as data URLs; `image/svg+xml` as `<img>`; `text/html` in a script-less frame; JavaScript and widgets never run. NotebookEdit diffs come from `original_file`/`updated_file`. | main + frame | own | P2 | |
| JSON, JSONC, JSONL, YAML, TOML | Tree plus text; JSON parsed in a worker (up to 50 MB); JSONL line by line | main, worker | `yaml` 2.9 (ISC), `smol-toml` 1.9 (BSD-3) | JSON P0, others P1 | |

**Archives, fonts, data and 3D**

| Format | Renderer | Runs in | Library (licence, size, last release) | Phase | Notes |
|---|---|---|---|---|---|
| zip family (jar, whl, nupkg, vsix, and docx as a zip), tar/tgz, 7z | Listing plus an entry preview into memory, with caps | Rust | `zip` 9.8 (MIT), `tar` + `flate2`, `sevenz-rust2` 0.25 (Apache-2.0; MSRV 1.93 is above the workspace's 1.91) | P3 | Never extracted. RAR: Open in... |
| TTF, OTF, WOFF, WOFF2, TTC | Metadata in Rust; preview text through `FontFace` from the protocol (Chromium sanitizes web fonts with OTS) | Rust + main | `ttf-parser` 0.25 (MIT/Apache) | P3 | Shows the font's own licence string |
| SQLite (`.db`, `.sqlite`) | Read-only table browser (`immutable`, no extensions) | Rust | rusqlite, already in the tree | P3 | |
| Parquet, Arrow | optional | Rust | `parquet` (Apache-2.0; heavy build) | P3+ | |
| 3D, CAD | see §7 | | | | |

## 7. 3D and CAD

### 7.1 The 3D viewer
- **Engine:** three.js r187 (0.187.0, MIT; monthly releases, so pin it exactly), in a frame with WebGL2.
- **Features:**
  - orbit controls and fit to bounds;
  - grid and axes, environment light (`RoomEnvironment`);
  - wireframe, normals and bounding-box helpers;
  - scene graph with visibility toggles, and animation clips;
  - statistics: triangles, vertices, draw calls, materials, textures, memory;
  - a screenshot.

### 7.2 Loaders in r187 (`examples/jsm/loaders`, listed 2026-11-22)

| Format | Loader | Status |
|---|---|---|
| glTF 2.0 `.gltf`/`.glb` | `GLTFLoader` + `DRACOLoader` (wasm 279 KB, or the JS decoder 703 KB), `KTX2Loader` (basis wasm 515 KB), `MeshoptDecoder` | Best supported; the preferred format |
| OBJ + MTL | `OBJLoader`, `MTLLoader` | Good. Absolute texture paths from the authoring machine are mapped to file names in the same folder. |
| STL (ASCII and binary) | `STLLoader` | Good |
| FBX | `FBXLoader`: ASCII 7.0 or newer, binary 6400 or newer | Good; embedded textures work |
| PLY (meshes and point clouds); Gaussian splats (PLY, SPLAT, KSPLAT, SPZ) | `PLYLoader`; `GaussianSplatPLYLoader`, `SPLATLoader`, `KSPLATLoader`, `SPZLoader` | Meshes good; splats are new, treat them as experimental |
| 3MF | `3MFLoader` (fflate) | Good |
| COLLADA `.dae` | `ColladaLoader` | Only "a subset" of the specification |
| USD, USDA, USDC, USDZ | `USDLoader` (ASCII and binary crate files; `USDZLoader` deprecated in r179) | Partial: a composition subset |
| 3DS, VRML, VTK, PCD, XYZ, AMF, LDraw, LWO, KMZ, MD2, VOX, G-code, BVH | `TDSLoader`, `VRMLLoader` (chevrotain, Apache-2.0), and so on | Fair |
| Rhino `.3dm` | `3DMLoader` + `rhino3dm` 8.35 (MIT, wasm) | Host the library locally; the loader's example path points at a CDN |
| IFC (BIM) | `web-ifc` 0.0.80 (MPL-2.0, wasm, 25 MB unpacked) | P3+ |

### 7.3 Textures and large models
- **Textures and sibling files** go through the parent resolver (§5.4). A missing texture becomes a placeholder and is listed. Remote URIs are blocked and listed.
- **Size limits.** Refuse files over 1 GB and warn above 200 MB.
- **Workers.** Parse in a worker where the loader allows it (OBJ, STL, PLY and FBX parse functions); Draco and KTX2 already decode in workers.
- **Lifetime.** Dispose everything when the tab closes. On a lost WebGL context, reload. Without WebGL (remote desktop, GPU blocklist), show the metadata and a message.

### 7.4 CAD
STEP, IGES and BREP need OCCT, and both packaged options are outside the allow list:
- `occt-import-js` 0.0.23: LGPL-2.1, 11 MB, last release 2024-12;
- `opencascade.js` 1.1.1: LGPL-2.1-only, last release 2020.

The options are:
- **(a) An ADR exception:** ship `occt-import-js` unmodified as a separate, replaceable wasm file, loaded only in the viewer frame, with the LGPL notice and a source offer.
- **(b) The user's FreeCAD:** on a click, run `FreeCADCmd` to convert to GLB or STL in a temp folder. Nothing is bundled, but it starts slowly.
- **(c) None.**

Recommendation: (b) first, and (a) only if the user wants fast STEP viewing. For 2D CAD, DXF has `dxf-parser` 1.1.2 (MIT, last release 2021) and is low priority. DWG is not supported.

## 8. Chat previews

### 8.1 Data: the mapper keeps bounded `tool_use_result` projections
`toolCallFinished` gains a version-tagged `structured` field, parsed tolerantly; unknown shapes are dropped (brief §12.3). Shapes: `agent-sdk__typescript.md:1829-1835,4218-4500`.

| Tool | Kept | Card |
|---|---|---|
| Read, text | `filePath`, `startLine`, `numLines`, `totalLines`, `truncatedByTokenCap` | Code excerpt with real line numbers; Open at line |
| Read, image | `mediaType`, `originalSize`, `dimensions`, plus a stored thumbnail | Thumbnail, lightbox, Open |
| Read, pdf / parts | `filePath`, `originalSize`, `count`, `firstPage`, plus page thumbnails from the image blocks | PDF card with a page strip |
| Read, notebook / unchanged | `filePath` and the cell count / a flag | Notebook card / "unchanged since the last read" |
| Edit, MultiEdit, Write | `filePath`, create or update, `structuredPatch` (capped at 256 KiB), `userModified`, `gitDiff` counts | Diff card built from the CLI's own patch; Review and Open |
| NotebookEdit | `notebook_path`, `cell_id`, `edit_mode`, `cell_type` | Cell diff |
| Bash, PowerShell | `interrupted`, `backgroundTaskId`, `persistedOutputPath` (shown, not opened), `gitOperation` | Commit and push chips; paths and URLs in the output become links |
| MCP | `resourceLinks` (at most 50), `structuredContentOmitted` | File and resource cards |
| WebFetch | `url`, `code`, `bytes` | Link card (system browser after the confirm dialog) |

**Image storage** (tool results and attachments):
- Store by `sha256` under `<MONOLITH_HOME>\attachments\<profile>\<session>\` (brief §6.4; protected DACL, §9.4).
- Keep the original up to 10 MiB plus a thumbnail of at most 1024 px.
- Cap each session (for example at 200 MiB); tool-result originals are evicted first.
- Serve them through the session's `attachments` root.

This also restores thumbnails in replayed history (ux-audit P1-9, cli-features D4).

### 8.2 Interactions
- **Paths become links** in tool rows, cards, markdown and diff headers when they resolve inside one of that chat's roots (a batched `fs_stat`).
- **Other paths stay text,** with "Open read-only..."; UNC paths never become links.
- **Clicks:** a click opens a preview tab at the line, Ctrl+click a pinned tab, Alt+click a tab to the side.
- **Context menu:** the same as Desktop's.

### 8.3 Assistant text
- **Local images** `![](path)` load through the protocol when they are inside a root; remote images stay text (§9.2).
- **Math** renders with KaTeX; **mermaid** renders on a click, after its ADR.
- **Code fences** get Copy, Open as a new file and Insert at cursor, each on a user action. Nothing is ever applied automatically.

### 8.4 Composer
- An `@` file picker built on the quick-open index.
- PDF and text attachments: the runtime already accepts them (cli-features D2).
- Chips that preview what will be sent.

## 9. Architecture

```
main webview (http://tauri.localhost), Svelte 5              Rust: monolith.exe
+----------------------------------------------+   invoke    +------------------------------------------+
| $lib/workspace: ports.ts -> ipc.ts           |-----------> | src-tauri/workspace.rs (commands)        |
|   store.svelte.ts: roots, tree, tabs,        |   Channel   |  `- monolith-workspace: roots, guard,    |
|   buffers, versions                          |<----------- |     read/write, watch, index, search,    |
| components/workspace: FileTree, TabStrip,    |             |     kinds, previews, drafts, history     |
|   CodeEditor (CM6), MergeEditor, QuickOpen,  |             |  `- monolith-git: git.exe + gix reads,   |
|   SearchPanel, GitPanel, viewers/*,          |  <img src>  |     worktrees, shadow snapshots          |
|   ViewerFrame                                |-----------> | src-tauri/fsproto.rs: monolith-fs        |
| chat cards: FileCard, ImageCard, DiffCard    |             |   (Range, tokens, label check, headers)  |
+----------------------+-----------------------+             | src-tauri/viewproto.rs: monolith-view    |
                       | postMessage (ArrayBuffer)            |   (bundled viewer pages + their CSP)     |
+----------------------v-----------------------+             | monolith-lsp (P3): stdio servers         |
| iframe sandbox, http://monolith-view.localhost|            | monolith-adapter-claude: tool_use_result |
| pdf.js, three.js, docx-preview, notebook HTML|             |   projections, attachment store          |
+----------------------------------------------+             +------------------------------------------+
```

**Core types** (in `monolith-core`, no IO):
- `RootId`, `RootKind`;
- `FsEntry {name, kind, size, mtime, link, ignored}`;
- `FileVersion {size, mtimeNs, sha256}`;
- `TextMeta {encoding, bom, eol, finalNewline}`;
- `FileKind`: code, text, image, video, audio, pdf, markdown, table, notebook, archive, font, model3d, document, binary;
- `FsChange {root, path, kind, attributedTo?}`;
- error codes: `denied`, `notFound`, `conflict`, `tooLarge`, `binary`, `inUse`.

**Commands** (tauri-specta, all scoped to a root):

| Area | Commands |
|---|---|
| Roots and watching | `ws_roots(chatId or projectId)`, `ws_watch(rootId, Channel<FsChange[]>)` |
| Listing and reading | `fs_list`, `fs_stat(paths[])`, `fs_read_text` (raw bytes plus `TextMeta` and `FileVersion`), `fs_read_range(offset, len)`, `fs_line_index` |
| Writing | `fs_write_text(text, meta, expected)` returns a `FileVersion` or a `Conflict`; `fs_create`, `fs_rename`, `fs_trash`, `fs_copy` |
| Quick open and search | `ws_quick_open`, `ws_search(query, Channel)`, `ws_search_cancel`, `ws_replace(plan)` |
| Previews | `fs_capability_url`, `preview_table`, `preview_archive`, `preview_font` |
| Git | `git_status`, `git_file_diff`, `git_stage`, `git_unstage`, `git_discard`, `git_commit`, `git_branches`, `git_log_file`, `git_blame` |
| External apps | `open_external(target: vscode, cursor, explorer or default)` |
| P3 | `lsp_start`, `lsp_send`, server messages on a `Channel` |

**Svelte:**
- `$lib/workspace/{ports,ipc}.ts` follow the runtime ports pattern (`docs/design/chat-structured.md:178`).
- The CodeMirror wrapper owns its `EditorView`, reconfigures through compartments and is never recreated when props change.
- Viewers are lazy-imported by kind, and frames are pooled per kind (one or two) to limit memory.

**Tests:**
- Rust: the guard against the hostile corpus; protocol handler tests with synthetic requests; encoding round trips (CP1251, CP866, UTF-16 with a BOM, CRLF); watcher tests in temp folders.
- Vitest: the buffer and conflict state machine, and the frame message schemas.
- fake-claude actually writes the files of its Edit and Write calls, so concurrent-edit scenarios run in CI.
- `ui-snapshot` for the viewers.
- Hostile fixtures: an SVG with a script, a PDF with JavaScript and a FontMatrix payload, HTML with scripts, a notebook with a JavaScript output, a zip bomb, a 30k x 30k PNG.

## 10. Plan

### 10.1 Spikes first

| Spike | What it checks |
|---|---|
| S-IDE-1, protocol and frames, on WebView2 157 | `monolith-fs` with Range `<video>` seeking; CORS for canvas and WebGL; the label check; tokens. In a `monolith-view` frame with `allow-scripts allow-same-origin`: no `__TAURI_INTERNALS__`, IPC refused, out-of-process frame, module scripts, workers and wasm under the page CSP, `frame-src` enforced on the frame's own navigation, a 100 MB ArrayBuffer transfer. |
| S-IDE-2, watching and editor performance | notify 9 event volume and rescans while `cargo build` and `pnpm install` run; CPU while idle; CodeMirror with 50k lines / 5 MB and with a 1 MB line; a reload by diff that keeps the cursor. |
| S-IDE-3, interplay with Claude | `tool_use_result` shapes from 2.1.330 into `fixtures/`; `@path#a-b` in `-p`; Edit on a file with unsaved Monolith changes; how quickly watcher events follow `toolCallFinished`. Use fake-claude first; the real CLI only for the shapes (at most 5 haiku turns, logged in `docs/research/spikes.md`). |

### 10.2 P0: previews and a read-only viewer (L)
Four parallel tasks:

| Task | Content |
|---|---|
| Rust | `monolith-workspace`: roots, guard, list, stat, read text and ranges, encoding detection, kinds, watcher, CSV paging; the `monolith-fs` protocol; the CSP change; the §9.6 block list |
| UI | Files tab with the tree; centre tabs (preview tab); CodeMirror read-only viewer; viewers for images, SVG, video/audio, markdown, JSON (folding), CSV grid, large text and logs, and hex |
| Frames | The `monolith-view` protocol and its Vite build; the PDF viewer (pdf.js) |
| Chat | `tool_use_result` projections; image and attachment storage; path links; Read, Edit, Write, Bash and MCP cards; Open in VS Code, Show in Explorer, Copy path, Attach as context |

Acceptance:
- Every hostile path case returns 404.
- The protocol is unreachable from a second webview.
- An SVG script and PDF JavaScript never run.
- A 1 GB log opens in under 1 s and tails.
- Idle CPU stays about 0 with three roots watched.
- The editor chunk loads lazily, and the main chunk grows by under 50 KB.

### 10.3 P1: editor and save (L)
- **Editing:** CodeMirror editing with search/replace, multi-cursor, folding, indent guides, a minimap and optional vim; EditorConfig; keeping the encoding, EOL and BOM.
- **Saving:** save through `ReplaceFileW`; autosave with its guards; drafts.
- **Conflicts:** agent attribution, reload by diff, the dirty-buffer conflict banner.
- **Rules:** the view-only list; file operations (Recycle Bin).
- **Review:** the review queue with accept/reject per hunk and line comments compiled into a prompt draft; "Add selection to chat".
- **Rendering:** KaTeX; TIFF and other transcodes; static HTML preview.

Acceptance:
- fake-claude edits a dirty file and nothing is lost.
- Autosave never overwrites an unseen disk version.
- CP1251, UTF-16 and CRLF files round-trip byte for byte.
- After a killed process, the drafts come back.

### 10.4 P2: git and search (M-L)
- Quick open, global search and replace, go to line and symbol (outline from Lezer).
- Git: status, gutter markers, stage, discard, commit, branches, history, blame, conflict merge.
- Local history in the shadow repository: user saves plus per-turn snapshots (§6.7).
- The notebook viewer, HEIC/RAW through the Windows codecs, mermaid after its ADR, and the optional shell panel.

Acceptance:
- First search results in under 300 ms on a 200k-file repository.
- No storm of git processes while an agent builds.
- `index.lock` contention is handled.

### 10.5 P3: 3D, CAD, documents and intelligence (XL)
- The three.js viewer (§7) and IFC; CAD by the chosen route.
- DOCX, XLSX/ODS and PPTX (LibreOffice route); archives, fonts, SQLite, PSD.
- LSP (trust-gated) and diagnostics for Claude (S7 or SDK-MCP); split editors and pop-out windows.

### 10.6 ADRs to write
1. Editor and diff engine: CodeMirror 6; drop `@pierre/diffs`; Monaco not planned.
2. File access: roots, the guard, the `monolith-fs` protocol; no asset protocol and no fs plugin.
3. Viewer frames and the CSP split.
4. Autosave and concurrent agent edits.
5. Licence exceptions, if mermaid or OCCT go ahead, plus a review of files bundled inside packages (pdf.js fonts, three.js `examples/jsm/libs`).
6. Trust for language servers and formatters.

## 11. Risks

- **Scope.** A full IDE can starve chat quality. Keep the phases separate and the default view chat-first (ux-audit §7).
- **Footprint.** Editors, frames and big files raise WebView2 memory. Lazy chunks, pooled frames and disposal on tab close; measure against brief §11.
- **Maintenance.**
  - CodeMirror has one main maintainer and moved to a self-hosted forge in 2026; it is still widely used.
  - Community extensions are stale: minimap 2023, indentation markers 2024, Svelte grammar 2022.
  - three.js changes monthly and pdf.js often: pin exact versions and upgrade on purpose.
- **Licence traps the gate cannot see.** Files inside packages (pdf.js Liberation fonts; three.js bundled libraries) and mermaid's dependencies. THIRD_PARTY_NOTICES (brief §12.4) needs a manual review of bundled assets.
- **Windows file semantics.**
  - Sharing violations from antivirus and other editors, and `ReplaceFileW` failures.
  - Case-insensitivity and long paths.
  - pnpm's junction-heavy `node_modules`, and network drives without change notifications.
- **Encodings.** Misdetection could corrupt files. Never convert on its own; show the encoding; refuse lossy saves.
- **Unverified frame assumptions:** out-of-process frames, IPC absence, workers and wasm under the frame CSP (S-IDE-1).
- **Uneven platform support.** WebGL and codecs vary with GPU, remote desktop, VMs and HEVC.
- **CLI changes.** `tool_use_result` shapes come from the SDK reference, not a raw-protocol spec. Tag the mappers with versions and keep fixtures per CLI version.
- **Policy.** No IDE feature sends prompts or keys by itself. Context chips, line comments and diagnostics stay drafts until the user sends them (constraint 4). Diagnostics offered to Claude are data, never control (constraint 11).
- **Language servers.** Running a server twice costs memory, and servers execute repository code (trust gate).
- **Disk growth.** Thumbnails, attachments, drafts and local history need caps and a retention pass (brief §5.6).

## 12. Decisions for the lead

1. **D1:** CodeMirror 6, dropping `@pierre/diffs`. This deviates from brief §7.
2. **D2:** the two custom protocols and the CSP change, with `'wasm-unsafe-eval'` only in viewer pages.
3. **D3:** autosave on by default (Desktop parity, with the guards) or off.
4. **D4:** whether `.config.json` is denied only in config folders and the home root (recommended) or anywhere in project trees (as `profiles.rs:39` does today).
5. **D5:** for `%USERPROFILE%\.claude\` in trees, apply only the skip list (the extensions task may want skills and agents visible) or deny the whole folder.
6. **D6:** mermaid with a licence exception; the CAD route (FreeCAD first).
7. **D7:** layout: centre tabs (ux-audit §7) plus "Open to the side".
8. **D8:** trust for language servers: reuse the chat trust gate or add a separate prompt.

## Sources

Cached docs, snapshot 2026-11-22:
- `desktop.md:119,202-211,244-257,280,286-309`
- `vs-code.md:248-283,921-980`
- `tools-reference.md:256-282,366-380,539-566`
- `agent-sdk__typescript.md:1775-1835,4218-4500`
- `agent-sdk__file-checkpointing.md`
- `plugins__code-intelligence.md`

Web, fetched 2026-11-22:
- [Sourcegraph: Migrating from Monaco Editor to CodeMirror](https://sourcegraph.com/blog/migrating-monaco-codemirror)
- [Replit: Betting on CodeMirror](https://replit.com/blog/codemirror)
- [CodeMirror huge document demo](https://codemirror.net/examples/million/)
- [CodeMirror's migration to Forgejo](https://discuss.codemirror.net/t/codemirrors-migration-to-forgejo/9706)
- [`@codemirror/lsp-client` 6.3.1 types](https://cdn.jsdelivr.net/npm/@codemirror/lsp-client@6.3.1/dist/index.d.ts)
- [`@codemirror/merge` 6.12.3 types](https://cdn.jsdelivr.net/npm/@codemirror/merge@6.12.3/dist/index.d.ts)
- [Tauri `Builder` custom protocols](https://docs.rs/tauri/2.12.7/tauri/struct.Builder.html)
- [Tauri `UriSchemeContext`](https://docs.rs/tauri/2.12.7/tauri/struct.UriSchemeContext.html)
- [Tauri 2.12.7 `src/manager/webview.rs`](https://docs.rs/crate/tauri/2.12.7/source/src/manager/webview.rs)
- [Tauri 2.12.7 `src/protocol/asset.rs`](https://docs.rs/crate/tauri/2.12.7/source/src/protocol/asset.rs)
- [pdf.js releases](https://github.com/mozilla/pdf.js/releases)
- [GHSA-wgrm-67xf-hhpq (CVE-2024-4367)](https://github.com/advisories/GHSA-wgrm-67xf-hhpq)
- [three.js r187 file list](https://data.jsdelivr.com/v1/packages/npm/three@0.187.0)
- [pdfjs-dist 6.5.438 file list](https://data.jsdelivr.com/v1/packages/npm/pdfjs-dist@6.5.438)
- [Shipping JPEG XL in Chrome](https://developer.chrome.com/blog/jpeg-xl-in-chrome)
- [notify 9.0.0 changelog](https://raw.githubusercontent.com/notify-rs/notify/main/notify/CHANGELOG.md)
- [WebView2 WebResourceRequested for iframes](https://www.github.com/MicrosoftEdge/WebView2Feedback/pull/2560)

Registries (versions and licences in the tables come from there):
- npm: `https://registry.npmjs.org/<package>`
- crates.io: `https://crates.io/api/v1/crates/<crate>`
