# IDE program: from previews to a full editor

*Note, 2026-11-27:* the program's packages have landed or were superseded by the redesign, whose specs own these areas now: [redesign/files-editor.md](redesign/files-editor.md) (files, editor, viewers, language servers), [redesign/shell.md](redesign/shell.md) (the layout) and [redesign/git.md](redesign/git.md). The plan is kept for the user's answers U1-U5 and the reasons it records.

Date: 2026-11-24. Status: plan, planning only, no product code. Revision 2 (branch `task/ide-program-2`) records the user's answers to U1-U5 (§5). It adds W4-12, the language-server manager, and makes W3-13, W3-14 and W3-15 ready to dispatch.

The user's request (2026-11-24, translated): the app should literally become an IDE, with a full code editor and the rest, so that no third-party IDE is ever needed, and it should support as many file types as possible.

This document checks the current IDE plan against that request, lists the file types and how each one is covered, proposes new and changed work packages, reorders the IDE track so a usable editor arrives as early as possible, and names the few decisions the user has to make.

Inputs:
- [ide.md](../research/discovery-2026-11-22/ide.md) (all of it);
- [roadmap.md](../research/discovery-2026-11-22/roadmap.md): W3-06a, W3-06b, W4-01 … W4-05, W5-04 … W5-07, §2.2, §10 (L8-L12, L16);
- [spike-ide.md](../research/discovery-2026-11-22/spike-ide.md) (S-IDE-1, S-IDE-2);
- ADR 0003 rows T16-T24;
- `CLAUDE.md`, brief §3, §8.1, §8.7, §11 and §12.4, `deny.toml`;
- the code at `b08e528`: `monolith-pty`, `src-tauri/src/terminals.rs`, `lib/terminal/`, `stores/ui.svelte.ts` (the `ViewEntry` registries), `lib/keys.ts`;
- npm and crates.io metadata fetched on 2026-11-24 (§6).

Conventions:
- Hard constraints are cited as C1-C12 (brief §3). WP sizes follow roadmap §2.1: **S**, **M** or **L**.
- "(guess)" marks a statement that no file or registry here confirms. Everything else is taken from the inputs above or from the registry data in §6.
- W3-06a is being built in `E:\workspace\monolith-wt\w3-06a` (no commits yet on 2026-11-24). Its scope is taken as given. Its `open_external` button ("Open in VS Code") is an extra, not the plan.

## 0. Summary

1. **The current plan builds a viewer first and an editor late.**
   - The first editable file arrives with W4-02. W4-02 depends on W3-06b and merges in wave 4.
   - Code intelligence and the shell panel come in wave 5 (W5-06). W5-06 waits for W5-01's SDK MCP route, which only the diagnostics-for-Claude part needs.
   - Run, tasks, a debugger, a Problems panel, git remotes, editor settings, themes and editor groups are not planned at all.
2. **Top gaps**, ranked by what a user who never opens VS Code misses first:
   1. no editing until wave 4;
   2. no terminal until wave 5, and that one is off by default;
   3. no way to run tasks, no Problems panel, no debugger;
   4. language servers wait for wave 5. `@codemirror/lsp-client` 6.3.1 also lacks code actions, workspace symbols and inlay hints (§6);
   5. git has no fetch, pull, push, stash or pull requests (W4-04 excludes fetch and push under C12).

   Smaller gaps:
   - editor settings, themes, keymaps and split editor groups;
   - viewers for EPUB, Parquet, YAML/TOML/XML trees, IFC and DXF;
   - notebook editing and hex editing;
   - a JPEG XL fallback;
   - two unsafe save cases: files with mixed line endings, and files that decoded with errors.
3. **Proposed changes:**
   - nine new WPs: W3-13, W3-14, W3-15, W4-10, W4-11, W4-12, W5-08, W5-09 and W6-06;
   - W5-05 split into W5-05a and W5-05b;
   - changed scopes for W3-06b, W4-02, W4-03, W4-04, W4-05, W5-04, W5-06 and W6-02.
   - Language servers come from W4-12. It downloads pinned, verified builds from each server's official source on the user's click, or uses an installed server if the user picks that (U2). Debug adapters and shells are detected only.
4. **First four IDE packages, in order:**
   1. W3-06a, the workspace service (running now);
   2. W3-13, the tabbed layout. Phase A, a design note plus mock screenshots for the user's review, starts now;
   3. W3-14, the editor MVP: tree, tabs, CodeMirror editing, save and reload on agent changes. It starts when W3-06a and W3-13 phase B have merged, before W3-06b;
   4. W4-05, quick open and search. Its Rust half can fork right after W3-06a.

   **Can start now:**
   - W3-13 phase A;
   - W3-15, the terminal panel: its host and component. Its two registration lines wait for W3-13 phase B.
   - W4-12, the language-server manager: its crate and tests against a local fixture server.

   W3-06b forks after W3-13 phase B. W4-04 forks as soon as W3-14 merges (§4.0, §4.2).
5. **The user answered U1-U5 on 2026-11-24** (§5):
   - U1: CodeMirror 6; L8 stands.
   - U2: the app downloads and hosts the language servers itself (W4-12). This changes the proposed default.
   - U3: yes to a shell terminal panel.
   - U4: a tabbed centre with the chat as the default, pinned tab (W3-13).
   - U5: no LGPL exceptions.

## 1. Vision check

What a user needs to never open VS Code, against the current plan (roadmap as of `b08e528`). "Current" is the plan before this document. "Proposed" is the owner after §3.

| # | Need | Current plan | Status | Proposed |
|---|---|---|---|---|
| **Editor** |||||
| 1 | Multi-cursor, rectangular selection | ide §10.3 (P1) lists multi-cursor. Roadmap W4-02's In and Accept do not name it (it comes with CodeMirror). | partial | W3-14, named and tested |
| 2 | Find and replace in a file (regex, case, whole word, in selection) | ide §10.3 "search/replace"; W4-02 only binds the keys | partial | W3-14 |
| 3 | Folding, fold all | ide §10.3. spike-ide rec 20: fold all forces a whole-tree parse. | partial | W3-14 (folding); W4-02 measures fold all |
| 4 | Minimap | ide §3.2 suggests `@replit/codemirror-minimap` or our own canvas. 0.5.2 is MIT, last released 2023-12-12 (§6). Not in the roadmap. | partial | W4-02: an overview ruler (scrollbar marks for changes, search hits, diagnostics and agent edits) instead; a minimap only as an option later |
| 5 | Keybindings: configurable, presets, vim/emacs | W4-02 binds Ctrl+P, Ctrl+Shift+F, Ctrl+Shift+E, Ctrl+S and Ctrl+K V; brief §8.7 keys are configurable; vim is opt-in in ide §10.3. Ctrl+K is already the palette (`lib/keys.ts`), so Ctrl+K V collides. | partial | W3-13 (key table, collision test; Ctrl+Shift+V replaces Ctrl+K V), W4-02 (editor, vim, emacs) |
| 6 | Editor settings (font, tab size, wrap, whitespace, rulers, line numbers, autosave) | only the autosave switch (L11) | missing | W4-02 |
| 7 | Themes | none for the editor | missing | W3-14 (one theme matching the app), W4-02 (dark, light, high contrast) |
| 8 | Completion without a server (words, brackets, snippets) | ide §3.2 lists `@codemirror/autocomplete` for P1; not in the roadmap | partial | W3-14 (words, brackets), W4-02 (snippets) |
| 9 | Outline, breadcrumbs, sticky scroll | outline in W4-05 (Lezer) | partial | W4-05 (outline), W4-02 (breadcrumbs, sticky scroll), W4-10 (LSP symbols) |
| 10 | EditorConfig | W4-02 (`ec4rs`) | planned (W4-02) | W4-02 |
| **Files** |||||
| 11 | File tree: create, rename, move, delete | W4-02: New, Rename, Duplicate, Delete to the Recycle Bin, drag-move with a confirm | planned (W4-02) | moved to W3-14 |
| 12 | Multi-select, copy paths, reveal in Explorer | W3-06a `open_external`, W3-06b path menu | partial | W3-14 |
| 13 | Tree decorations: git, "changed by chat", ignored | W4-04b (git), W4-03 (chat dot); ignore dimming in ide §4.3 | planned (W4-03, W4-04b) | git letters moved to W4-04b |
| **Tabs and layout** |||||
| 14 | Tabs: preview and pinned, dirty mark, restore per root | W3-06b (strip and registry), W4-02 | planned (W3-06b, W4-02) | W3-13 (strip and registry), W3-14 (editor tabs) |
| 15 | Splits and editor groups | W4-02 "Open to the side" only. Split groups are ide P2; the roadmap's split view (W6-02) is for chats. | partial | W3-13 (groups, split right and down), W4-02 (open to the side, drag between groups) |
| 16 | Pop-out windows | ide §4.2 P3; not in the roadmap | missing | W6-02 task, with an ADR 0003 T16 amendment (§3.3) |
| 17 | The layout: chat as the default tab, everything else as tabs beside it, a file explorer, a bottom panel | ux-audit §7: centre tabs, right panel keeps chat state; chat-first default | partial | W3-13 per U4: a design note and mock screenshots first, then the seams |
| **Navigation** |||||
| 18 | Quick open (Ctrl+P) | W4-05 | planned (W4-05) | W4-05, earlier (§4) |
| 19 | Project search and replace | W4-05 | planned (W4-05) | W4-05 |
| 20 | Go to symbol: file and workspace | file outline in W4-05; workspace symbols nowhere | partial | W4-05, W4-10 |
| 21 | Command palette | the palette exists (`lib/palette.ts`); W6-02 plans Ctrl+Shift+P over UI commands | planned (W6-02) | editor commands register from W3-13 on |
| **Git** |||||
| 22 | Status, diff, stage and unstage (file, hunk), discard, commit, amend | W4-04 (status, diff, stage and unstage a file, commit, amend); W4-04b (hunk staging, discard) | W4-04 merged; planned (W4-04b) | hunk staging and discard moved to W4-04b |
| 23 | Branches: switch | W4-04 (switch, create); W4-04b (rename, delete) | W4-04 merged; planned (W4-04b) | rename and delete moved to W4-04b |
| 24 | Blame, file history, conflict merge | W4-04 (the repository log); W4-04b (blame, conflict merge) | W4-04 merged; planned (W4-04b) | moved to W4-04b |
| 25 | Fetch, pull, push, stash, tags, pull requests and CI | W4-04 C12 says "no fetch or push"; `gh` is brief §8.1 "Later" | missing | W5-08 |
| **Terminal, run, debug** |||||
| 26 | Terminal panel | W5-06 "optional shell panel", off by default, wave 5 | partial (late, off) | W3-15, now. U3 said yes: Ctrl+\`, hidden at start, never used for chats. |
| 27 | Task running (npm/pnpm scripts, cargo, `tasks.json`, just, make) | only `.claude/launch.json` dev servers for the browser (W5-01) | missing | W4-11 |
| 28 | Run and debug | nothing | missing | Run through W4-11. Debug through W6-06 (DAP with installed adapters), last in the track: it is the largest new surface and agent-led work needs it least. |
| **Language intelligence** |||||
| 29 | LSP for the common languages | W5-06, wave 5, after W5-01 | planned (W5-06), late | W4-10 (client and host, wave 4) and W4-12 (download, verify, installed servers) |
| 30 | Diagnostics and a Problems panel | diagnostics in W5-06; no Problems panel | partial | W4-10 |
| 31 | Go to definition, references, rename, format, hover, signature help, completion | W5-06 through `@codemirror/lsp-client` (all exported by 6.3.1, §6) | planned (W5-06) | W4-10 |
| 32 | Code actions and quick fixes, inlay hints, workspace symbols | not exported by `lsp-client` 6.3.1 (§6) | missing | W4-10 own extensions over `LSPClient.request` (exported) |
| 33 | Format on save, linters | nothing beyond LSP formatting | missing | W4-10 (format on save, opt-in); linters as language servers (for example ESLint in `vscode-langservers-extracted`) |
| 34 | Inline AI completions as you type | nothing | not possible | Monolith never calls model endpoints itself (C12), and an automatic prompt to `claude` breaks C4. Instead: "Edit with Claude…" on a selection makes a composer draft (W4-03). |
| **Previews and viewers** |||||
| 35 | Markdown preview (side by side, synced) | W3-06b viewer; W4-02 Ctrl+K V; Mermaid blocked (L12) | planned (W3-06b, W4-02) | unchanged |
| 36 | Images | W3-06b native; transcodes, HEIC, RAW, JXR in W5-05 | planned (W3-06b, W5-05) | W5-05a adds a JPEG XL fallback |
| 37 | PDF | W4-01 | planned (W4-01) | unchanged |
| 38 | Audio and video | W3-06b | planned (W3-06b) | unchanged |
| 39 | 3D | W5-04 | W5-04 merged (632d477); planned (W5-04b) | IFC, DXF and the other loaders moved to W5-04b |
| 40 | Office documents (view) | W5-05 | planned (W5-05) | W5-05a (spreadsheets), W5-05b (DOCX, PPTX, ODF) |
| 41 | Notebooks | W5-05 view only | partial | W5-05b (view), W5-09 (cell editing); kernels not planned |
| 42 | Archives, fonts | W5-05 | planned (W5-05) | W5-05a |
| 43 | CSV and data | W3-06b CSV grid and JSON tree; SQLite in W5-05. YAML/TOML trees are ide P1 but not in the roadmap; XML tree and Parquet are not planned. | partial | W5-05a |
| 44 | EPUB | nothing | missing | W5-05b |
| 45 | Hex view | W3-06b view only | partial | W4-02 (hex editing) |
| **Files on disk** |||||
| 46 | Large files | W3-06a line index (1 GB in under 1 s); W3-06b large-text viewer; W4-02 size bands (S-IDE-2) | planned (W3-06a, W3-06b, W4-02) | bands move to W3-14 |
| 47 | Encodings and line endings | W3-06a decodes; W4-02 keeps encoding, BOM and EOL, refuses lossy saves, Convert to UTF-8. ide §4.5 keeps only the majority EOL, so mixed files would be normalized. | partial | W3-14: each line keeps its own break on save, never normalized silently; decode errors open read-only. W4-02: Reopen and Save with encoding, an explicit Change EOL. |
| 48 | External file changes | W3-06a watcher; W4-02 save conflict; W4-03 clean reload and dirty banner | planned (W4-02, W4-03), late | basic reload and banner move to W3-14 |
| **Agents** |||||
| 49 | Agent-aware editing: Claude edits next to the user, with review | W4-03 (attribution, review queue, line comments, chips) and W4-04b (per-turn snapshots) | planned (W4-03, W4-04b) | forks from W3-14; snapshots moved to W4-04b |
| 50 | Per-chat worktrees | W2-11 merged (worktree chats); W3-06a worktree roots; ide §4.1 root switcher | planned (W2-11 done, W3-06a) | W3-14 root switcher |
| **Other** |||||
| 51 | VS Code extensions | nothing | not planned | It would need the VS Code extension host and Node: out of scope. Language servers (W4-10) and debug adapters (W6-06) cover most of what extensions add. |

## 2. File-type matrix

Columns:
- **View**, **Edit**: what the user can do;
- **How**: the library with its licence and version, or the platform;
- **WP**: the proposed owner after §3.

"Main" means the privileged UI webview. "Frame" means a `monolith-view` frame served by Monolith's own WebView2 handler (spike-ide recs 1-10, ADR 0003 T17). Libraries without a source note come from ide.md. The others come from §6.

### 2.1 Code

Highlighting comes from CodeMirror 6 and is MIT throughout:
- 21 official language packages listed by `@codemirror/language-data` 6.5.2;
- 103 legacy modes in `@codemirror/legacy-modes` 6.5.5.

Editing comes with W3-14 for every row. Intelligence comes from a language server that W4-10 runs. W4-12 provides that server: it downloads it on a click from the server's official source, or uses the installed one if the user picks that (U2). Sources, versions, licences and runtimes are in W4-12's catalog table (§3.1).

| Languages | Highlighting | Language server (detected) | View | Edit | WP |
|---|---|---|---|---|---|
| JavaScript, TypeScript, JSX, TSX | `lang-javascript` | `typescript-language-server` 6.1.0 (Apache-2.0, needs Node). TypeScript 7.0.2 ships native per-platform packages (`@typescript/typescript-win32-x64`); whether its binary serves LSP is a guess to check. | yes | yes | W3-14, W4-10 |
| Python | `lang-python` | `pyright` 1.1.414 (MIT, Node), `basedpyright` 1.40.2 (MIT) | yes | yes | W3-14, W4-10 |
| Rust | `lang-rust` | rust-analyzer (licence not checked) | yes | yes | W3-14, W4-10 |
| C, C++ | `lang-cpp` | clangd (not checked) | yes | yes | W3-14, W4-10 |
| Java | `lang-java` | Eclipse JDT LS (not checked; EPL is a guess, which would fail §12.4 only if shipped) | yes | yes | W3-14, W4-10 |
| C#, Kotlin, Scala, Dart, Objective-C | legacy `clike` | not checked | yes | yes | W3-14, W4-10 |
| Go | `lang-go` | gopls (not checked) | yes | yes | W3-14, W4-10 |
| PHP, SQL | `lang-php`, `lang-sql` | not checked | yes | yes | W3-14, W4-10 |
| Shell (sh, bash, zsh) | legacy `shell` | `bash-language-server` 5.8.1 (MIT, Node) | yes | yes | W3-14, W4-10 |
| PowerShell | legacy `powershell` | not checked | yes | yes | W3-14, W4-10 |
| HTML, CSS, SCSS, Less, Stylus | `lang-html`, `lang-css`, `lang-sass`, `lang-less`, legacy `stylus` | `vscode-langservers-extracted` 4.10.0 (MIT, Node: HTML, CSS, JSON, ESLint) | yes | yes | W3-14, W4-10 |
| Vue, Angular templates | `lang-vue`, `lang-angular` | not checked | yes | yes | W3-14, W4-10 |
| Svelte | `@replit/codemirror-lang-svelte` (2022, per ide §3.2; licence not checked) | `svelte-language-server` 0.18.6 (MIT, Node) | yes | yes | W3-14, W4-10 |
| Ruby, Lua, Perl, R, Swift, Haskell, Clojure, Erlang, Julia, OCaml and F# (`mllike`), Elm, Crystal, D, Pascal, Fortran, Groovy, Tcl, VB, VBScript, Verilog, VHDL, Scheme, Common Lisp, Octave, CoffeeScript, Smalltalk, COBOL | legacy modes of those names | not checked | yes | yes | W3-14, W4-10 |
| WebAssembly text | `lang-wast` | none | yes | yes | W3-14 |
| Zig, Nix, HCL/Terraform, GraphQL, Elixir, Astro, Makefile, Windows batch, WGSL | none, neither official nor legacy (ide §3.2; Makefile and batch are absent from the legacy list) | per language, not checked | plain text | yes | W3-14 (plain text with indentation). W4-02 sub-task: community Lezer grammars with a licence check per grammar, or Rust-side highlighting with `tree-sitter` 0.27.2 (MIT, MSRV 1.90) over IPC (cost unmeasured; guess). |

### 2.2 Markup and config

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| Markdown | rendered and source; synced side preview | yes | the existing safe node-tree renderer; KaTeX 0.19.1 (MIT) for math; relative images through `monolith-fs` | W3-06b, W4-02 (side preview) |
| LaTeX | source; math only through KaTeX | yes | legacy `stex`. A PDF build runs as the user's own task, viewed in pdf.js. | W3-14, W4-11, W4-01 |
| HTML | source; static preview in a script-less frame; "Run" opens the browser pane | yes | `lang-html`; W4-01 frame; W4-08b pane | W3-14, W4-01 |
| SVG | as `<img>` (never inline) plus source; live side preview | yes (as XML) | Chromium; `resvg` 0.50 thumbnails | W3-06b, W4-02 |
| XML, XSD, XSLT, plist, `.csproj` | source; tree | yes | `lang-xml`; tree via `quick-xml` 0.42.0 (MIT) | W3-14, W5-05a (tree) |
| JSON, JSONC | source; tree (worker, up to 50 MB) | yes | `lang-json` | W3-06b, W3-14 |
| YAML | source; tree | yes | `lang-yaml`; tree via `yaml` 2.9 (ISC); `yaml-language-server` 2.0.0 (MIT) | W3-14, W5-05a (tree), W4-10 |
| TOML | source; tree | yes | legacy `toml`; tree via `smol-toml` 1.9 (BSD-3) | W3-14, W5-05a (tree) |
| INI, `.properties`, `.env`, `.editorconfig`, `.gitconfig` | source | yes | legacy `properties` | W3-14 |
| Dockerfile, nginx, CMake, protobuf, diff/patch, Gherkin, HTTP, Jinja, Liquid, Pug, NSIS | source | yes | legacy modes; `lang-jinja`, `lang-liquid` | W3-14 |
| `.mcp.json`, `.claude/settings*.json`, managed settings | source | **view-only** ("This file changes what Claude runs") | Desktop parity (ide §4.5) | W3-14 |
| Mermaid | source only | yes (as text) | **blocked**: `mermaid` 12.3 pulls `elkjs` (EPL-2.0 OR GPL-3.0-or-later) and `khroma` (no licence field); L12 | — |
| Graphviz DOT | source only | yes (as text) | **review needed**: the `@viz-js/viz` 3.31.0 licence field says MIT, but the package compiles Graphviz to wasm, and Graphviz's own licence is EPL (guess). The npm gate cannot see a licence inside a package (ide §11). | — |
| PlantUML | source only | yes (as text) | needs Java; not planned | — |

### 2.3 Data

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| CSV, TSV | virtualized grid with delimiter and header sniffing, row paging | as text; grid editing not planned (quoting and delimiter preservation risk) | `csv` 1.4 (Unlicense/MIT) in Rust | W3-06b (grid), W3-14 (text) |
| JSON Lines / NDJSON | line by line; large-text viewer | as text | own | W3-06b |
| JSON, YAML, TOML, XML | see §2.2 | as text | see §2.2 | — |
| Parquet | schema plus paged rows (plain, dictionary, RLE and delta; flat columns) | no | own reader in `monolith-preview`, with `snap`, `ruzstd`, `flate2`, Brotli and LZ4; no `parquet` crate and no `hyparquet` | W5-05 (built, 23f21e7) |
| Arrow IPC, Feather | no; Open with the default app | no | not built | — |
| SQLite (`.db`, `.sqlite`) | read-only table browser; one fixed query per table, no SQL from the user (the lead narrowed the `SELECT` runner) | no | `rusqlite` (MIT, already in the tree) on a copy in memory, so the user's file is never locked; no extensions; a `-wal` file's content does not show | W5-05 (built, 23f21e7) |
| XLSX, XLSM, XLSB, XLS, ODS | saved values per sheet in a grid; no formulas evaluated | no | `calamine` 0.38.0 (MIT) for XLSX and XLSB only; XLS (BIFF8) and ODS by own readers, because calamine reads XLS into dense grids sized by the file. Not SheetJS: npm is stuck at 0.18.5 (2022) with CVEs. | W5-05 (built, 23f21e7) |
| HDF5, NetCDF | no | no | not planned | — |

### 2.4 Images

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| PNG, JPEG, GIF/APNG, WebP, AVIF, BMP, ICO/CUR | zoom, pan, 1:1, checkerboard, EXIF orientation | no | Chromium `<img>` through `monolith-fs` | W3-06b |
| SVG | see §2.2 | as XML | | W3-06b |
| JPEG XL | tried in `<img>`; the one sample did not show in WebView2 158 | no | no Rust fallback (`jxl-oxide` was not added); unverified | after the redesign (open) |
| TIFF, TGA, DDS, QOI, PNM, HDR, EXR | transcoded to PNG through `/t/` | no | `image` features tiff, tga, dds, qoi, pnm, hdr and exr (OpenEXR kept by the lead; its 7 crates are on the allow list) | W5-05 (built, 23f21e7) |
| HEIC, HEIF | no; Open with the default app | no | no WIC codecs: they would parse hostile files in the main process. **Bundling is blocked:** `libheif-rs` 3.0.0 and `libheif-sys` 5.3.2 are MIT bindings over libheif, which is LGPL (guess) | after the redesign (open) |
| Camera RAW (CR2, CR3, NEF, ARW, DNG, …) | no; Open with the default app | no | no WIC codecs (as HEIC). **Bundling is blocked:** `rawloader` 0.37.2 and `rawler` 0.8.0 are LGPL-2.1 (§6) | after the redesign (open; no LGPL decoder, U5) |
| JPEG XR | no; Open with the default app | no | no WIC codecs (as HEIC) | after the redesign (open) |
| PSD | composite image | no | own reader in `monolith-preview`; no `psd` or `ag-psd` | W5-05 (built, 23f21e7) |
| Image editing | — | not planned (Open with the default app) | — | — |

### 2.5 Audio and video

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| MP4 and MOV with H.264, WebM, OGG; MP3, AAC/M4A, WAV, FLAC, Opus | `<video>`/`<audio>` with Range seeking. S-IDE-1 row 1.2 measured H.264: seeks of 7.5-38 ms on a 308 MB file. | no | Chromium | W3-06b |
| HEVC | where hardware and the OS extension allow | no | Chromium | W3-06b |
| MKV, AVI, WMV | not guaranteed; "Open in player" | no | — | W3-06b |
| Waveform | no | no | optional, not built | — |
| WebVTT, SRT | as text; VTT as a `<track>` not built | yes (text) | Chromium | W3-14 |
| MIDI | no | no | not planned | — |

### 2.6 Documents

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| PDF | pages, thumbnails, text layer, find | no | `pdfjs-dist` 6.5.438 (Apache-2.0) in a frame, `isEvalSupported: false`, scripting off. Do not bundle `standard_fonts/Liberation*` (GPL-2.0 with a font exception). | W4-01 |
| DOCX, DOTX, DOCM | an outline: headings, text, lists, tables, pictures, notes; no page layout; remote pictures stay blocked | no | own reader in `monolith-preview`; no `docx-preview`, no `mammoth`, no `jszip` | W5-05 (built, 23f21e7) |
| XLSX, XLS, XLSB, ODS | see §2.3 | no | see §2.3 | W5-05 (built, 23f21e7) |
| PPTX, ODT, ODP | an outline, as DOCX | no | own readers; "Show pages with LibreOffice" on a click, when installed | W5-05 (built, 23f21e7) |
| PPT, DOC, RTF | the user's LibreOffice on a click, then the PDF frame; otherwise Open with the default app | no | the user's install; nothing bundled. Real LibreOffice was not available to test | W5-05 (built, 23f21e7) |
| EPUB | chapters with the book's CSS, pictures and fonts; no scripts, no remote loads | no | own zip and XHTML readers, rendered in W4-01's static frame; no `zip` crate, no `epubjs` | W5-05 (built, 23f21e7) |
| Office editing | — | not planned (Open with the default app) | — | — |

### 2.7 Notebooks

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| Jupyter `.ipynb` | Markdown cells (safe renderer plus KaTeX); code cells highlighted; stream and ANSI outputs; PNG/JPEG/GIF as data URLs; SVG as `<img>`; `text/html` in a script-less frame. JavaScript outputs and widgets never run. | Cell editing: add, move, delete, change type, edit; outputs kept; nbformat key order and indentation kept for clean diffs | own renderer (ide §6); CodeMirror per cell | W5-05 (built, 23f21e7) (cell editing not built) |
| Running cells | — | not planned | A kernel runs repository code. A later route through the user's own Jupyter server would need C10 trust and a click per run (guess). | — |

### 2.8 3D and CAD

All three.js loaders run in a frame with WebGL2 (three 0.187.0, MIT, pinned exactly). Sibling files go through the parent's resolver. Remote URIs are blocked. Above 200 MB the viewer warns; above 1 GB it refuses.

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| glTF 2.0 `.gltf`, `.glb` | yes, preferred | no | `GLTFLoader` with Draco, KTX2 and meshopt decoders (wasm bundled locally) | W5-04 |
| OBJ + MTL | yes | as text | `OBJLoader`, `MTLLoader` | W5-04 |
| STL (ASCII, binary) | yes | ASCII as text | `STLLoader` | W5-04 |
| FBX | ASCII 7.0+, binary 6400+ | no | `FBXLoader` (three, MIT) | W5-04 |
| PLY, Gaussian splats | meshes; splats experimental | no | `PLYLoader`, splat loaders | W5-04 |
| 3MF | yes | no | `3MFLoader` (fflate) | W5-04 |
| COLLADA, USD/USDZ, 3DS, VRML, VTK, PCD, XYZ, AMF, LDraw, LWO, KMZ, MD2, VOX, G-code | subset or partial | no | the r187 example loaders | W5-04b (COLLADA and USD first) |
| Rhino `.3dm` | yes | no | `rhino3dm` 8.35 (MIT, wasm, hosted locally) | W5-04b |
| IFC (BIM) | yes | no | `web-ifc` 0.0.80 (MPL-2.0, which is on the allow list; wasm, 25 MB unpacked) | W5-04b |
| DXF | 2D view | as text | `dxf-parser` 1.1.2 (MIT, last released 2021), drawn with three.js | W5-04b |
| STEP, IGES, BREP | through the user's FreeCAD ("Open in FreeCAD" opens the file on a click; L12, U5) | no | **Bundling is blocked:** OCCT builds are LGPL-2.1: `occt-import-js` 0.0.23, `opencascade.js` 1.1.1 | W5-04 (no LGPL exception, U5) |
| DWG | no | no | not supported | — |

### 2.9 Archives

Archives are listed only; entries preview into memory under entry-count and ratio caps (ide I16). Nothing is extracted.

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| zip family (`.zip`, `.jar`, `.war`, `.whl`, `.nupkg`, `.vsix`, `.apk`, `.crate`) | listing plus entry preview; nothing is extracted to disk; credential files are neither listed nor unpacked | no | own reader; the `zip` crate is a test dependency only | W5-05 (built, 23f21e7) |
| tar, tar.gz, tar.xz, tar.zst | listing plus entry preview | no | own reader, with `flate2`, `lzma-rust2` and `ruzstd`; the `tar` crate is not used | W5-05 (built, 23f21e7) |
| 7z | no; Open with the default app | no | not built: `sevenz-rust2` 0.25.0 needs Rust 1.93, the workspace says 1.91 | after the redesign (open) |
| gz, xz, zst (single files) | decompressed preview with caps | no | `flate2`, `lzma-rust2`, `ruzstd`; bz2 is not built (its crate carries the bzip2-1.0.6 licence, per the W5-05 report) | W5-05 (built, 23f21e7) |
| RAR | no; Open with the default app | no | **Review needed:** the `unrar` 0.5.8 and `unrar_sys` 0.5.8 licence fields say `MIT OR Apache-2.0`, but they bundle the unRAR source under its own restrictive licence (guess). The gate would not see it. | — |

### 2.10 Fonts

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| TTF, OTF, WOFF, WOFF2, TTC | sample in five sizes, variable axes, character map, names, licence string | no | own table reader (`font.rs`); no `ttf-parser`, refused by `cargo deny` (RUSTSEC-2026-0192, unmaintained); preview through `FontFace` from `monolith-fs` | W5-05 (built, 23f21e7) |

### 2.11 Binaries

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| Binary or unknown (NUL in the first 8 KiB, or not valid text) | hex: 16-byte rows, 64 KiB pages over IPC, offset and ASCII columns, data inspector | overwrite-mode hex editing through the same version-checked save path | own | W3-06b (view), W4-02 (edit) |
| Executables (`.exe`, `.msi`, `.ps1`, …) | hex only | no | never opened with the default app; Show in Explorer instead (ide §5.6 block list, W3-06a) | W3-06a, W3-06b |

### 2.12 Licence blockers and traps

| Item | Finding | Route |
|---|---|---|
| Mermaid 12.3 | `elkjs` EPL-2.0 OR GPL-3.0-or-later; `khroma` has no licence field (ide §6) | blocked (L12); source view |
| pdf.js Liberation fonts | GPL-2.0 with a font exception, inside `pdfjs-dist` (ide §6) | exclude those files by hand (W4-01) |
| OCCT for STEP/IGES | `occt-import-js` 0.0.23 and `opencascade.js` 1.1.1 are LGPL-2.1 (ide §7.4) | FreeCAD route (L12); no exception (U5) |
| Camera RAW decoders | `rawloader` 0.37.2 and `rawler` 0.8.0 are LGPL-2.1 (§6) | not supported; no exception (U5) |
| HEIC decoder | `libheif-rs`/`libheif-sys` are MIT bindings over libheif, which is LGPL (guess) | not supported; no exception (U5) |
| RAR | `unrar`/`unrar_sys` say MIT OR Apache-2.0 but bundle unRAR source (guess: restrictive licence) | not supported |
| Graphviz in `@viz-js/viz` 3.31.0 | MIT field, Graphviz inside (guess: EPL) | review before use; source view meanwhile |
| `sevenz-rust2` 0.25.0 | Apache-2.0, MSRV 1.93 > 1.91 | not used: no 7z for now (lead decision) |
| `gix` 0.91.0 | MIT OR Apache-2.0, **MSRV 1.95** (released 2026-11-22). 0.90.0 needs 1.88. | Not used: at the W4-04 merge the lead decided that the user's `git.exe` (through `monolith-git`) stays the only git engine. |
| `jszip` 3.10.2 | `MIT OR GPL-3.0-or-later` | not used (own DOCX reader) |
| Language servers | Downloaded by W4-12 on a click from each publisher, never bundled. texlab (GPL-3.0) and Eclipse JDT LS (EPL-2.0) are outside the list; wgsl-analyzer's licence is unknown (NOASSERTION); the Node.js runtime needs a review of its LICENSE. | listed with a notice before download; never in an installer, an offline bundle or THIRD_PARTY_NOTICES (W4-12, "What off the list means") |
| Debug adapters, shells, LibreOffice, FreeCAD | user-installed and only detected | outside the §12.4 gate while nothing is bundled |

## 3. Gaps and proposed roadmap changes

### 3.1 New work packages

Each package follows the roadmap's format.

#### W3-13 IDE shell: the tabbed layout and its seams · M
- **Goal.** Own the layout the user asked for (U4, §5): mainly an agentic window, with the chat as the default and pinned tab. Files, previews, diffs, the git view and the browser open as tabs beside the chat, as in VS Code. Every IDE package gets a place to register into, so the IDE lanes run in parallel without editing `AppShell.svelte` (roadmap §2.2 hotspot; the same move as W2-00b).
- **Phase A: a design note and mock screenshots for the user's review, before any build-out.**
  - **The note,** `docs/design/ide-layout.md`, covers the layout, the states below, the key table and the open questions, with a recommendation for each.
  - **The mock** is throwaway and static: HTML and CSS in `spikes/ide-layout-mock/`, using the app's colour tokens and fonts, with no app code and no IPC. It is captured with `playwright-core`, already a devDependency, into `docs/design/ide-layout/*.png`. Only placeholder names and paths appear.
  - **States to show:**
    1. a chat alone, which must look as it does today;
    2. the chat plus two file tabs and a diff tab;
    3. a split, with the chat on the left and an editor on the right;
    4. the Files view in the left sidebar;
    5. the bottom panel with a terminal and Problems;
    6. the git view as a tab;
    7. a window under 1100 px wide.
  - **Questions the note answers, each with a recommendation:**
    1. **Tab scope.** Tabs could belong to the project, the chat or the window. Recommended: the project. Switching chats inside a project keeps the file tabs; switching projects swaps the whole set.
    2. **The chat tab.** Recommended: one pinned tab that shows the chat selected in the sidebar. It can never be closed. "Open chat in a new tab" adds a second chat tab, so two chats can sit in a split.
    3. **The Explorer.** Two options: a switchable sidebar view, or a Files section under the projects-and-chats tree. Recommended: the switchable view, as a segmented header at the top of the existing sidebar: [Chats] [Files] [Search] [Git]. It keeps the agentic look and needs no separate icon rail.
    4. **The chat's right panel** (Changes, Todos, Usage, Plan, Folders). Recommended: it stays visible while a file tab is active, so the agent's changes stay in view during editing. The alternative is that it follows the chat tab.
    5. **The tab strip while only the chat tab exists.** Recommended: hidden, so the window looks as it does today.
    6. **Splits.** Editor groups can split right and down, and the chat tab may sit in any group. "Open to the side" from a chat link opens the file in the next group.
    7. **Bottom panel.** Hidden at start, with its height remembered per project. Its tabs are Terminal, Problems and Output.
  - **Gate.** The lead shows the screenshots to the user. Phase B starts only after the user's yes or changes.
- **Phase B: the seams.**
  - **Centre tab strip.** It uses a tab-kind registry, `CENTER_TAB_KINDS`: a `ViewEntry` registry like `PANEL_TABS` in `stores/ui.svelte.ts`, which also keeps the hotspot rule. The strip has:
    - the pinned chat tab, preview and pinned file tabs, dirty marks, an overflow menu and drag to reorder;
    - editor groups with split right and split down, built on `paneforge` 1.0.2 (MIT). This moves here from W4-02, because U4 wants splits from the start.

    Each owning WP registers its kinds: file (W3-14), preview (W3-06b), diff and review (W4-03), gitRepo (W4-04), browser (W4-08b).
  - **Sidebar views.** A registry, `SIDEBAR_VIEWS` (Chats, Files, Search, Git, Run), in the form the note decides.
  - **Bottom panel.** A registry, `BOTTOM_PANELS` (Terminal, Problems, Output), hidden at start.
  - **Layout state per project** (tabs, groups, sidebar view, panel height), kept in a store and restored on start.
  - **Key table** in `lib/keys.ts`, with a collision test (below).
  - **Skeletons:** `lib/workspace/{ports,ipc}.ts` against the command names of ide §9 (W3-06b listed these as new; they move here), `lib/dev/mocks/workspace.ts`, `lib/i18n/en/workspace.ts`.
- **Key table.** It is checked against `lib/keys.ts` and `lib/chat/composer.ts` at `7c24930`:

  | Chord | Action | Notes |
  |---|---|---|
  | Ctrl+\` | toggle the terminal panel | It must also work while a shell terminal has focus. Today every key there except the Ctrl+Shift chords goes to the PTY. |
  | Ctrl+P | quick open (W4-05) | free today |
  | Ctrl+Shift+E, Ctrl+Shift+F, Ctrl+Shift+G | Files, Search and Git views | W6-02 plans Ctrl+Shift+E and Ctrl+Shift+M for its own uses. This table wins, and W6-02 rechecks. |
  | Ctrl+Shift+V | Markdown preview to the side (W4-02), only while a Markdown editor has focus | **Replaces Ctrl+K V**, because Ctrl+K is the palette in `lib/keys.ts`. Inside CodeMirror a paste inserts text only, so taking over the plain-text paste chord there loses nothing (W4-02 checks this). The preview "in place" is a palette command and an editor title button. |
  | Ctrl+Tab, Ctrl+PageUp, Ctrl+PageDown | next and previous tab | |
  | Ctrl+W | close the tab | never closes the chat tab |
  | Ctrl+\ | split right | |
  | Ctrl+1 | focus the chat tab | |
  | Ctrl+S | save (W3-14) | |
  | Ctrl+J | not used | it is the composer's newline |
  | Ctrl+K, Ctrl+Shift+P, Ctrl+,, Ctrl+B, Ctrl+Shift+N | unchanged | palette, palette, settings, sidebar, new chat |
- **User sees.**
  - Phase A: screenshots to review.
  - Phase B: with only the chat open, the window as today. Opened files appear as tabs beside the chat, and a split shows the chat and a file side by side.
- **Areas.**
  - Phase A: `docs/design/ide-layout.md` (new), `docs/design/ide-layout/*.png` (new), `spikes/ide-layout-mock/` (new).
  - Phase B:
    - `components/AppShell.svelte`;
    - `components/layout/{TabStrip,EditorGroups,SidebarViews,BottomPanel}.svelte` (new);
    - `stores/ui.svelte.ts` (the three registries) and `stores/layout.svelte.ts` (new);
    - `lib/keys.ts` and its test;
    - `components/Sidebar.svelte` (the view header only);
    - `lib/workspace/{ports,ipc}.ts`, `lib/dev/mocks/workspace.ts`, `lib/i18n/en/workspace.ts`;
    - `apps/desktop/package.json` (`paneforge`).
- **Depends on.** Nothing unmerged; W2-00b's registries are on `main`.
  - **Phase A starts now.**
  - Phase B starts after the user's review. It shares no files with W3-06a.
- **Accept (phase B).**
  - Registry tests: ids are unique, every id has a view, and the chat tab kind exists and is pinned.
  - With only the chat tab open, the conversation column and the composer render as today (the same rows, widths and chips); the title bar shows the compact chat tab and no breadcrumb or search box; the chat header row is gone (ide-layout.md §14.3, replacing "today's chat snapshots are unchanged", which the user's title-bar request made impossible).
  - The chat tab cannot be closed by Ctrl+W, a middle click or Close others.
  - Two groups, a tab moved between them, and the same layout after a restart, in a dev-mock run.
  - The key-collision test passes, including with composer focus (Ctrl+J stays the newline) and with shell-terminal focus (Ctrl+\` still toggles).
  - No new IPC command.
- **Constraints.**
  - C6: neutral chrome, so no vendor names or logos in tabs, views or icons. "Open in VS Code" stays a text menu item.
  - Brief §8.7: keys stay configurable.
  - C4: no layout action writes to a chat. Opening a chat tab never sends anything.
- **Risks.** Layout churn in the user's daily app. Phase B merges only while the chat-alone check above holds (the conversation and composer as today).
- **Dispatch.**
  - Worktree `E:\workspace\monolith-wt\w3-13`, branch `task/w3-13`. Own dev ports and data root (CLAUDE.md dev loop); fake-claude only.
  - Rules: never `git stash`; merge `main` before reporting.
  - Phase A reports with the note and the PNGs; phase B is a second report.

#### W3-14 Editor MVP: tree, tabs, editing and save · L
- **Goal.** The first usable editor: open, edit and save project files next to running chats, right after W3-06a (ide §3, §4.3, §4.5; S-IDE-2). It takes W4-02's core and W3-06b's code viewer.
- **In.**
  - **Rust (`monolith-workspace`).** W3-06a has no write path, so this package adds it:
    - `fs_write_text(root, path, text, meta, expected)`:
      - the guard runs on the parent folder;
      - the text is encoded with the file's encoding and BOM, and lossy encodes are refused;
      - line breaks are written exactly as the text carries them. Rust never converts them (see "Line endings" below);
      - it writes a temp file in the same folder, flushes it, then calls `ReplaceFileW`;
      - a read-only file asks first; a sharing violation is retried briefly, then reported as `inUse`;
      - an `expected {size, mtimeNs, sha256}` mismatch returns `Conflict` and writes nothing.
    - File operations:
      - `fs_create` (file or folder);
      - `fs_rename` (rename, and move inside one root);
      - `fs_copy` (Duplicate);
      - `fs_trash`, to the Recycle Bin. The WP picks `trash` 5.4.0 (MIT) or `IFileOperation`.
    - Protected names are refused anywhere. Moves across roots are refused.
    - If W3-06a's read does not return `FileVersion`, this package adds it.
  - **Files view** (W3-13 phase B put it in the context panel's project section, `PROJECT_VIEWS`, over W3-06a's listing; W3-14 deepens it):
    - a lazy, virtualized tree over W3-06a's listing: ignored entries dimmed, junctions badged, protected entries never listed;
    - New File, New Folder, Rename (F2), Duplicate, Delete (to the Recycle Bin, with a confirm), drag-move with a confirm;
    - Copy path and relative path; Reveal in Explorer (W3-06a's `open_external`); multi-select;
    - a root switcher: the open chat's root, the project, and its worktrees (W2-11).
  - **Editor.** CodeMirror 6 (U1: L8 stands), pinned exactly:
    - packages: `view`, `state`, `language`, `language-data`, `legacy-modes`, `search`, `commands`, `autocomplete`, `merge`, `@lezer/highlight`, and `@replit/codemirror-indentation-markers` 6.5.3 (MIT);
    - multi-cursor and rectangular selection;
    - find and replace in the file (regex, case, whole word, in selection);
    - folding, bracket matching and auto-close, comment toggle, indent and outdent, go to line;
    - word completion (no server);
    - whitespace and wrap toggles;
    - the language from the extension, the file name or the shebang, through `language-data`;
    - one dark theme that matches the app.

    The component exposes an extension registry, `EDITOR_EXTENSIONS` (§4.2), so later WPs add compartments without editing it.
  - **Size bands** (spike-ide recs 16-17):
    - all features up to 5 MB;
    - the plain editor (no highlighting, folding or bracket matching, wrap off) above 5 MB or when the longest line is over 128 KiB;
    - above 20 MB, a "too large to edit" placeholder with "Open read-only" (W3-06b's large-text viewer) and "Open externally".
  - **Line endings: preserved per line, never normalized silently.**
    - CodeMirror keeps lines without their breaks. W3-14 adds an EOL map: a state field holding each line's break (CRLF, LF or CR). It is built from the bytes at load and mapped through every change.
    - Unchanged lines keep their own break. A break the user types or pastes gets the file's majority kind; once W4-02 lands, EditorConfig's `end_of_line` decides instead.
    - Saving joins the lines with their own breaks, and the final newline stays as it was.
    - The footer shows "Mixed: CRLF 120, LF 3". The only way to convert is W4-02's explicit "Change EOL" command.
    - This replaces ide §4.5's majority-EOL rule for mixed files.
  - **Decoding errors.** A file that decoded with errors opens read-only, with "Reopen with encoding…". Saving its replacement characters would change the file.
  - **Editor footer** (in W3-11's status bar since the W3-11 merge: `STATUSBAR_CONTEXT`, `components/statusbar/slots.ts`, while a file tab is active; [attention.md](attention.md)): line and column, selection count, language, encoding, EOL state, indentation.
  - **Tabs** (W3-13's strip, kind `file`): preview and pinned, a dirty mark, Close others, Close to the right, restored per project; Ctrl+S, Save All, Ctrl+W.
  - **Autosave** (L11):
    - on by default: after 1 s idle and on focus change;
    - never across a conflict;
    - never while the file has an agent write in flight. That means an Edit, Write, MultiEdit or NotebookEdit `toolCallStarted` without its `toolCallFinished`, or an open permission card for that path, read from the sessions store.
    - The switch to turn autosave off ships with the drafts in W4-02, so an unsaved buffer is never left without a copy.
  - **Disk changes** (moved forward from W4-03):
    - A clean buffer reloads by `diff(a, b, {scanLimit: 500, timeout: 100})`. When the result is crude, the line-and-column fallback applies. The reload is one transaction with `userEvent: "reload.external"` and `addToHistory: false` (spike-ide rec 18). The EOL map is rebuilt from the new bytes.
    - A dirty buffer gets a banner with three choices:
      - **Keep mine**: a version-checked write, only on the click;
      - **Take disk**;
      - **Compare**: a `MergeView` with the disk on the left and the buffer on the right.
    - Attribution labels stay in W4-03.
  - **View-only files:** `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json` and managed settings. Rust refuses the write, not just the UI.
  - **CSP check** (spike-ide rec 19): ui-snapshot asserts that `.cm-scroller` computes `overflow-x: auto`.
- **Out.**
  - Images, media, PDF and hex (W3-06b, W4-01).
  - Drafts, settings, keymaps and Change EOL (W4-02).
  - Attribution and review (W4-03); git decorations (W4-04); quick open and search (W4-05); LSP (W4-10, W4-12).
- **User sees.** A Files view and editable tabs beside the chat. Agent edits appear in open files without losing the cursor.
- **Areas.**
  - `crates/monolith-workspace/src/{write,ops}.rs` (new);
  - the workspace command module in `apps/desktop/src-tauri/src/` (its own file per §4.3), `ipc/acl_commands.rs`;
  - `lib/workspace/{store.svelte,buffers,eol,autosave}.ts` (new);
  - `components/workspace/{FileTree,CodeEditor,ConflictBanner,EditorFooter}.svelte` (new);
  - the Files-view and file-tab registrations (one line each in `stores/ui.svelte.ts`);
  - `apps/desktop/package.json` (the CodeMirror pins), `docs/design/workspace.md`, `docs/perf/`.
- **Depends on.** W3-06a (running), W3-13 phase B, W2-14 (merged).
  - It cannot start yet.
  - Its Rust half (`write.rs`, `ops.rs`, the command file) may fork as soon as W3-06a merges.
  - The UI half follows W3-13 phase B.
- **Accept.**
  - Encodings:
    - CP1251, CP866 and UTF-16LE with a BOM round-trip byte for byte;
    - a lossy save is refused;
    - a file with decode errors opens read-only.
  - **Line endings:**
    - A file mixing CRLF, LF and CR lines, opened and saved without edits, is byte-identical.
    - Saved after editing one line, it differs from the original only in that line.
    - Vitest covers the EOL map: insert, delete across breaks, multi-line paste, undo and redo.
  - A save after an outside change returns `Conflict` and writes nothing. Keep mine writes only after the click.
  - Autosave waits while fake-claude has an Edit in flight on that file, and resumes after `toolCallFinished`.
  - Reloads:
    - a clean reload keeps the cursor, the selection and the top line in the spike's 50k-line scenario;
    - the re-indented 5 MB case completes within 100 ms, through the fallback (S-IDE-2 row 3.8c: 10-36 ms).
  - The hostile corpus applies to writes:
    - protected names are never created or renamed to;
    - a junction that leads outside the root is refused;
    - a move across roots is refused;
    - Delete goes to the Recycle Bin.
  - View-only files refuse writes in Rust.
  - 5 MB with highlighting and 21 MB plain stay within S-IDE-2's numbers (recorded in `docs/perf/`). The editor chunk is lazy, and the main chunk grows by under 50 KB.
- **Constraints.** C2 (the guard on every write; protected names); C10 (no formatter, server or hook runs); C4 (no PTY write or prompt; saves come from the user's own edits); C12; brief §9.5 (no paths or contents in logs).
- **Risks.**
  - Autosave racing agents: the guards plus the conflict path.
  - Encoding misdetection: never convert by itself.
  - Scope creep: everything beyond this list goes to W4-02.
- **Dispatch.**
  - Worktree `E:\workspace\monolith-wt\w3-14`, branch `task/w3-14`, own ports and data root, fake-claude only.
  - Rules: never `git stash`; new commands go into `ipc/acl_commands.rs`; merge `main` before reporting.
  - Its ADRs are "Editor engine" (L8, U1) and "Autosave and concurrent agent edits" (L11, with the EOL rule).

#### W3-15 Terminal panel · M
- **Goal.** Shell terminals in the bottom panel, so builds, tests and git commands run without another app (ide §4.8; brief §8.1 "extra terminal tabs"). Moved out of W5-06.
- **Decision U3 (2026-11-24).** Yes:
  - a shell terminal panel on Ctrl+\`, hidden at start, never used for Claude chats;
  - it **does not revert** the 2026-11-22 decision "no terminal in the UI" for chats. Chats stay on the structured transport with no terminal view (ADR 0008). The panel only runs the user's own shells, and no chat writes to it or reads from it.
- **In.**
  - **Host.** `shells.rs` reuses two things:
    - `monolith-pty`: `PtySession::spawn` with an absolute program and an explicit environment block, in a kill-on-close job;
    - the raw-byte channel pattern of `terminals.rs`: `InvokeResponseBody::Raw`, `MAX_WRITE_BYTES` and the size checks.
  - **Shells,** found by absolute path: PowerShell 7, Windows PowerShell, cmd, Git Bash next to the `git.exe` that `monolith-git` locates, and WSL when `wsl.exe` exists. The detection details are the WP's own (guess).
  - **Working folder:** the sidebar view's root (chat cwd, worktree or project).
  - **Environment:**
    - the user's default environment block (`CreateEnvironmentBlock`, as `monolith-git` and the adapter use), plus `TERM_PROGRAM=Monolith` only (C3);
    - no `MONOLITH_*`, profile or bridge variables;
    - a `claude` the user types there runs under the user's own default login and is not a Monolith chat. A first-use tip says so.
  - **Terminal UI:**
    - xterm.js 6.0.0 with the pinned `fit` and `unicode11` addons, plus `@xterm/addon-search` 0.16.0 and `@xterm/addon-web-links` 0.12.0 (both MIT);
    - URLs open through the link dialog; paths inside the roots open in the editor on Ctrl+click;
    - several terminals, split, rename, kill, clear;
    - Ctrl+\` toggles the panel even while a terminal has focus (W3-13's key table).
  - **Output handling:** scrollback stays in memory with a cap; nothing is persisted or logged. OSC 52 may write the clipboard and never reads it (C2 text).
- **Out.**
  - Tasks (W4-11).
  - Any chat integration.
  - "Run selection in terminal" is not planned: it would write app-chosen bytes into a shell PTY. Tasks run as their own processes instead.
- **User sees.** Ctrl+\` opens a shell in the chat's folder. Nothing appears until then.
- **Areas.** `apps/desktop/src-tauri/src/shells.rs` (new), `ipc/acl_commands.rs`, `lib/terminal/*` (reused), `components/terminal/TerminalPanel.svelte` (new), the `BOTTOM_PANELS` registration (one line), a Terminal settings section (`SETTINGS_SECTIONS`, one line), `apps/desktop/package.json` (two xterm addons).
- **Depends on.** W3-13 phase B, for its two registration lines only.
  - **It can start now:** the host, detection, environment, write counter, the component and their tests are standalone.
  - It rebases on W3-13 phase B to register the panel and the chord.
  - It shares no files with W3-06a or W3-14, apart from `ipc/acl_commands.rs`, where conflicts are line-level.
- **Accept.**
  - A write counter shows PTY writes only from key, paste and resize events.
  - The child environment equals the user's default block plus `TERM_PROGRAM`, checked by a poisoned-parent test like `env.rs`'s.
  - Closing the app leaves no shell process (the job).
  - A 100 MB flood keeps the UI frame p95 under 16 ms (as in S1).
  - A file-access trace shows no scrollback on disk.
  - The panel is hidden at start.
  - No code path connects a chat's session to a shell (a source check: `shells.rs` imports nothing from the sessions modules).
- **Constraints.** C4 (only the user's keys and pastes); C3; C2 (no recording; OSC 52 write only); C12; brief §11 (lazy start); ADR 0008 (chats keep no terminal).
- **Risks.**
  - Users expect "Run selected text"; the tip explains why it is absent.
  - WSL path mapping for links (guess).
- **Dispatch.**
  - Worktree `E:\workspace\monolith-wt\w3-15`, branch `task/w3-15`, own ports and data root.
  - Rules: never `git stash`; new commands go into `ipc/acl_commands.rs`; merge `main` before reporting.
  - Its ADR, "Terminal panel", records U3 and that the chats' no-terminal rule stands.

#### W4-10 Language servers for the user · L
- **Goal.** Code intelligence from language servers that Monolith hosts (ide §4.9; L16; U2). It is split from W5-06 because the editor's own LSP features do not need W5-01's SDK MCP route. W4-12 supplies the servers.
- **How the CodeMirror client talks to a server Monolith hosts.** There is no socket, no port and no MCP:
  1. **The TypeScript side.** `LSPClient` takes a `Transport`: `send` and `subscribe` over JSON strings (ide §3.1). Monolith's `Transport` is a thin TypeScript object:
     - `send` calls `invoke('lsp_send', {server, message})`;
     - `subscribe` listens on a `tauri::ipc::Channel<String>`, opened once per server by `lsp_attach(server, channel)`.
  2. **The child.** `monolith-lsp` in Rust owns the server child through `monolith_pty::process::PipeConfig`: an absolute program, a complete explicit environment, a kill-on-close job, no console window. Two threads move the bytes:
     - one writer thread frames each outgoing message with `Content-Length` and writes it to the child's stdin;
     - one reader thread parses frames from stdout and pushes each message, in order, to the channel.

     stderr goes to the capped Output buffer.
  3. **What Rust enforces.** It does not rewrite messages. It enforces a size cap per message (16 MiB, a guess to calibrate) and the server's lifetime:
     - one server per (server id, root);
     - started by `lsp_start(server, root)` only after the trust and confirmation checks;
     - stopped when the last editor of that root closes, after an idle delay, or with the app, through the job.
  4. **The Workspace** (lsp-client's pluggable part):
     - it maps `file://` URIs to (root, relative path) through W3-06a's guard;
     - it gives the client the open buffers from W3-14's store;
     - documents a server names that are not open are read with `fs_read_text`.
  5. **Which servers run.** W4-12's resolver hands over each server as a `ServerLaunch {program, args, env_additions, version, source}`.

  W5-01's SDK MCP route is not involved. Only W5-06 (diagnostics offered to Claude) needs it.
- **In.**
  - **`crates/monolith-lsp`** (new):
    - the framing above, kept generic so that W6-06's DAP client reuses it;
    - the lifecycle: `initialize`, `shutdown`, `exit`;
    - one automatic restart after a crash, then a Restart button;
    - stderr kept in memory with a cap for the Output panel, never written to log files.
  - **Trust.** The folder's Monolith trust plus a first-start confirmation per server and folder (L16). The environment is the user's default block plus the launch's additions (C3).
  - **Features from `@codemirror/lsp-client` 6.3.1** (MIT), all exported in that version:
    - completion, hover, signature help;
    - definition, declaration, type definition, implementation, references;
    - rename (F2), document formatting, diagnostics.
  - **Own extensions** over `LSPClient.request` (also exported) for what 6.3.1 lacks:
    - code actions and quick fixes;
    - document symbols, for the outline and breadcrumbs;
    - workspace symbols (Ctrl+T);
    - inlay hints, optional.
  - **Edits and content from servers** (rename, code actions, `workspace/applyEdit`):
    - applied only in response to a user command, shown as a preview list, through W3-14's version-checked save path and the guard;
    - an unsolicited `applyEdit` is answered `applied: false`;
    - `window/showDocument` with an external URI goes through the link dialog;
    - hover Markdown goes through the safe renderer (brief §9.2).
  - **Problems panel** (registered in `BOTTOM_PANELS`) over all open files, plus gutter and scrollbar marks through `EDITOR_EXTENSIONS`. "Add to chat" on a diagnostic makes a composer chip, which is only a draft (C4).
  - **Format on save:** off by default, per language.
  - **Settings.**
    - The Languages section has a per-language panel: enable, format on save, which server. W4-12 owns the servers panel in the same section.
    - Settings › Performance shows servers that Claude's own LSP plugins also run.
- **Out.**
  - Downloading, verifying and detecting servers (W4-12).
  - Diagnostics offered to Claude (W5-06).
  - Debugging (W6-06).
- **User sees.** Completion, go to definition, rename, quick fixes and a Problems panel in trusted folders.
- **Areas.** `crates/monolith-lsp/` (new), `crates/fake-lsp/` (new, a test server like fake-claude), the `Cargo.toml` members, `apps/desktop/src-tauri/src/lsp.rs` (new), `ipc/acl_commands.rs`, `lib/workspace/lsp/{transport,workspace}.ts` (new), `components/workspace/lsp/*`, `components/workspace/ProblemsPanel.svelte`, `components/settings/languages/FeaturesPanel.svelte`, `apps/desktop/package.json` (`@codemirror/lsp-client`).
- **Depends on.**
  - Hard: W3-14, W3-13 phase B, W2-08 (trust, merged), L16.
  - W4-12's resolver contract, contract first: W4-12 fixes `ServerLaunch` and a stub resolver with a Custom-command source in `docs/design/lsp.md` early. W4-10 builds against fake-lsp through that stub and rebases on W4-12 before it merges.
- **Accept.**
  - fake-lsp drives each feature in CI over the real channel transport.
  - No server starts in an untrusted folder or before its confirmation (a spawn counter). A project-local server asks separately.
  - Edits:
    - an unsolicited `applyEdit` changes nothing;
    - a rename that touches a file outside the roots is refused;
    - a rename is a version-checked user write after its preview.
  - A server's stderr never reaches `<MONOLITH_HOME>\logs\`.
  - Message order is kept under a 10 MB `didOpen` (a fake-lsp echo test).
  - Killing the app leaves no server process.
  - A manual check with real servers supplied by W4-12: rust-analyzer, typescript-language-server, basedpyright.
- **Constraints.** C10; brief §9.7 (never `executeCode`; this WP offers nothing to Claude); C3; C12 (Monolith downloads nothing here; W4-12 owns downloads); C2 (the guard on server-driven edits); C4 (chips are drafts); C11 (diagnostics are data).
- **Risks.** Memory when a server also runs inside Claude's LSP plugin. Windows file-URI casing against canonical paths.

#### W4-10b Language servers, part two · M
- **Goal.** The part of W4-10 that its merge left (lead decision, 2026-11-24).
- **In.**
  - Go to declaration and type definition.
  - Scrollbar marks for diagnostics.
  - The outline, Ctrl+T (workspace symbols) and inlay hints.
  - References across closed files (today the list holds open files only).
  - A check of the running app after the merge: the app's `Channel` framing (tested only in Node), and the parts not viewed on screen.
- **Areas.** `lib/workspace/lsp/*`, `components/workspace/lsp/*`, `crates/fake-lsp/`.
- **Depends on.** W4-10.
- **Constraints.** As W4-10: ADR 0020 (server edits only from a previewed click), C10, C11, C12. Other servers' archive layouts stay unverified until the user agrees to a download.

#### W4-12 Language-server manager: download, verify and host · L
- **Goal.** U2, in the user's words: "нужно чтобы приложение могло скачивать само и хостить само" ("the app itself must be able to download and host [the servers]"). Code intelligence then works without installing anything by hand, and installed servers stay usable when the user picks them.
- **In.**
  - **Catalog.** It is embedded in the binary under `crates/monolith-lsp-manager/catalog/`. Each server entry holds:
    - its id, languages and file kinds;
    - the pinned version, the official source and the per-platform asset (Windows x64 and arm64);
    - the expected SHA-256, or the npm `integrity`;
    - the publisher's signature scheme and pinned public key, where the publisher signs;
    - the licence (SPDX) with a link to its text;
    - the runtime it needs, the launch command and the size.

    A dev-only script, `scripts/update-lsp-catalog.mjs`, fetches new releases, computes the hashes and writes a diff for review. The catalog changes only through a reviewed commit.
  - **Sources.** Each server's official release source only, named per entry in the table below: GitHub releases, the npm registry, nodejs.org, the Go module proxy, HashiCorp's release site, and so on.
    - The HTTP client allows only that entry's hosts, plus the download redirect hosts those sources use (for GitHub release assets; the exact hosts are the WP's, guess).
    - HTTPS only, no cookies, a plain `Monolith/<version>` user agent, size and time caps.
    - A catalog entry that names an Anthropic or OpenAI host fails a unit test (C12).
  - **When it downloads.** Only on the user's click in Settings › Languages, or from a per-language prompt the first time a file of that language opens. For example: "Python: download basedpyright 1.40.2 (MIT, about 19 MB, from the npm registry)? [Download and use] [Use installed …] [Not now] [Never for Python]". Nothing downloads at startup or in the background, and "Never" sticks.
  - **Verify and store.**
    - It downloads into `<MONOLITH_HOME>\lsp\.partial\` and verifies before anything is extracted:
      - the catalog's SHA-256 (or the npm `integrity`, sha512) must match;
      - where the source also publishes a check, that is verified too: the GitHub asset `digest`, a `.sha256` file (ruff), a minisign signature (zls `.minisig`, through `minisign-verify` 0.3.0, MIT, with the key pinned in the catalog), npm registry `signatures`, and Node.js's `SHASUMS256.txt`. Its `.sig` is checked if the WP adds OpenPGP checking.
    - It extracts with caps: no absolute or `..` entries, no links or reparse points, file-count and size caps (`zip`, `tar` plus `flate2`).
    - It writes `install.json` (server, version, source URL, archive hash, every file's SHA-256, licence, install time), then renames the folder to `<MONOLITH_HOME>\lsp\<server>\<version>\`. The protected DACL of `MONOLITH_HOME` applies.
    - Before the first start in each app run, it checks the executable's hash against `install.json`. A mismatch refuses to start and offers Reinstall.
    - Remove is in Settings, which also shows the disk use.
  - **Runtimes.** Servers published on npm need Node.js.
    - **Node.js itself.** The manager offers a pinned Node.js LTS from `nodejs.org/dist` into `<MONOLITH_HOME>\lsp\node\<version>\`, used only to run servers. On 2026-11-24 that is v26.13.1 (released 2026-11-10); `node-v26.13.1-win-x64.zip`, `SHASUMS256.txt`, `.sig` and `.asc` all exist. Alternatively the installed Node, if the user picks it, checked against the server's `engines` (for example, `typescript-language-server` 6.1.0 needs Node 22.22.2 or later).
    - **Packages with no dependencies** (`pyright`, `basedpyright`, `typescript-language-server`, `@tailwindcss/language-server`) are one tarball each. It is fetched from the registry and verified by `integrity`; npm never runs.
    - **Packages with dependencies** (direct dependency counts: `vscode-langservers-extracted` 16, `yaml-language-server` 13, `bash-language-server` 8, `svelte-language-server` 20) install with the pinned Node's own npm from a lockfile shipped in the catalog: `npm ci --ignore-scripts --no-audit --no-fund`. So every tarball is integrity-checked and no install script runs.
    - **Other runtimes** come from the user's installs only, and the prompt says what is missing: Java (Eclipse JDT LS), .NET (OmniSharp, csharp-ls), Go (gopls is built with `go install`; golang/tools publishes no binaries), Elixir, PowerShell. Downloading those runtimes is not planned; the Temurin and .NET licences were not checked (guess).
  - **Installed servers.**
    - Detection per catalog entry: absolute `PATH` entries (as `monolith-git` finds git), rustup's toolchain folder, and the user's global npm and pip folders (guess on the exact folders).
    - The user picks per language: Managed (downloaded), Installed (a found path) or Custom (a path and arguments they enter).
    - A project-local binary (`node_modules\.bin`) is repository code (C10) and needs its own confirmation.
  - **Updates.**
    - No automatic checks. "Check for updates" runs on a click. An opt-in setting, "Check for language-server updates when Monolith starts", is off by default and checks at most once a day.
    - A newer version is installed only on a click.
    - A version newer than the catalog's is offered only with the source's own digest or signature, and with the note "not in Monolith's reviewed catalog".
  - **Hosting.** The manager hands W4-10 a `ServerLaunch`. The editor's client reaches the server over an IPC channel, as W4-10's "How the CodeMirror client talks to a server Monolith hosts" describes: no socket, no port, no MCP, so nothing waits for W5-01. W4-10 starts it as a pipe child in the kill-on-close job (`monolith_pty::process::PipeConfig`), with the user's default environment block (C3), only in a trusted folder and after the first-start confirmation per server and folder (L16).
  - **Licences.**
    - Every catalog entry carries its licence. Settings and the prompt show it with a link.
    - A licence outside the §12.4 list gets a notice: "<server> is licensed under <licence>, which is not one of the licences Monolith itself ships under. It is downloaded from <source> and runs as a separate program."
    - Such binaries never go into an installer, an offline bundle or THIRD_PARTY_NOTICES.
  - **Never offered:**
    - servers whose licence ties them to the publisher's own products, such as Pylance or the Microsoft C/C++ extension's server (licence terms to recheck; guess);
    - servers without a clear licence, until reviewed (wgsl-analyzer: GitHub reports NOASSERTION).
- **Out.**
  - The LSP client and its features (W4-10).
  - Debug adapters: W6-06 may reuse the manager later.
  - Runtime downloads other than Node.js.
- **User sees.**
  - The first Python file asks once whether to download basedpyright.
  - Settings › Languages lists the servers with source, version, licence and size, and offers Install, Use installed, Remove and Check for updates.
- **Areas.**
  - Rust: `crates/monolith-lsp-manager/` (new: catalog, fetch, verify, extract, store, runtimes, detect, updates), its `catalog/` (TOML plus npm lockfiles), the `Cargo.toml` members and the new dependencies (below), `apps/desktop/src-tauri/src/lsp_manager.rs` (new), `ipc/acl_commands.rs`.
  - UI: the Languages settings section shell (`SETTINGS_SECTIONS`, one line), `components/settings/languages/ServersPanel.svelte`, `components/workspace/lsp/ServerPrompt.svelte` (W4-10 mounts it).
  - Docs and scripts: `scripts/update-lsp-catalog.mjs` (dev only), `docs/design/lsp.md` (new), the ADR "Language-server manager".
- **HTTP and TLS.**
  - No HTTP client exists in the Windows dependency graph today. `reqwest` 0.13.5 is in `Cargo.lock`, but `cargo tree -i reqwest --target x86_64-pc-windows-msvc` prints nothing.
  - Candidates, all on the allow list:
    - `reqwest` 0.13.5 (MIT OR Apache-2.0) with `native-tls` 0.2.18 (MIT OR Apache-2.0) over SChannel (`schannel` 0.1.30, MIT);
    - `ureq` 3.5.2 (MIT OR Apache-2.0) with `rustls` and `ring` 0.17.14 (Apache-2.0 AND ISC).
  - The licence expression of `aws-lc-sys` 0.47.0 also passes.
  - W4-07's registry client should share the choice.
- **Depends on.** Nothing unmerged for the crate.
  - **It can start now:** catalog, fetch, verify and store, with tests against a local HTTP fixture server.
  - The servers panel uses the existing `SETTINGS_SECTIONS`.
  - The first-open prompt rebases on W3-14.
  - Launching goes through W4-10. W4-12 merges before W4-10.
- **Accept.**
  - No network request at startup, on opening a file of a language without a server, or on opening Settings, until a click. Checked by a request counter on the fixture server and a host-allowlist test over the real catalog.
  - The first-open prompt appears once per language, and "Never" sticks across restarts.
  - Downloads go only to catalog hosts. A redirect elsewhere is refused. No catalog entry names an Anthropic or OpenAI host.
  - Each of these leaves nothing installed and nothing in `.partial`: a tampered archive (one byte changed), a wrong signature, a truncated download, a zip-slip entry.
  - An executable changed after install refuses to start and offers Reinstall.
  - With the update setting off, a simulated week of starts makes no request; a click makes one.
  - `npm ci` always carries `--ignore-scripts` (an argument test), and npm runs only with the pinned Node and the shipped lockfile.
  - Every catalog entry has a licence. Entries outside the §12.4 list show the notice (a test over the catalog).
  - The Installed and Custom sources start a fake server found on a fixture `PATH`.
  - CI never touches the real internet: tests use the local fixture server. The dev script is the only real-network path, and it is not in the gate.
- **Constraints.**
  - C12: official sources only, never Anthropic or OpenAI endpoints; downloads and update checks only on a click or the opt-in; no telemetry.
  - C10 and L16: servers start only in trusted folders, after their confirmation.
  - C3: no first-party markers; the user's default environment.
  - C2: the store lives under `MONOLITH_HOME`; nothing touches profile folders.
  - Brief §12.4: nothing bundled; licences listed and flagged.
  - Brief §9.5: no paths or contents in logs.
  - ADR 0003 T13 by analogy: verify before running.
- **Risks.**
  - Publishers change asset names or stop publishing digests. taplo 0.10.0's assets have none, so the catalog hash is the only check there.
  - Download size: Node plus a server is tens of MB.
  - npm dependency trees: the lockfile is reviewed at catalog time, and the dev script checks its licences against the §12.4 list for the notice.

**W4-12 catalog: first entries.** Versions and licences as seen on 2026-11-24 (§6). Licences come from npm's licence field for npm packages and from GitHub's licence detection for repositories.

| Language | Server | Official source | Version seen | Licence | On the §12.4 list | Runtime | Checks besides the catalog hash |
|---|---|---|---|---|---|---|---|
| Rust | rust-analyzer | GitHub releases `rust-lang/rust-analyzer` | 2026-11-23 | Apache-2.0 | yes | none | asset `digest` |
| C, C++ | clangd | GitHub releases `clangd/clangd` | 23.1.0 (`clangd-windows-23.1.0.zip`) | Apache-2.0 | yes | none | asset `digest` |
| Python | basedpyright | npm `basedpyright` (no dependencies) | 1.40.2 | MIT | yes | Node | `integrity`, registry `signatures` |
| Python | pyright | npm (no dependencies, 19.5 MB unpacked) | 1.1.414 | MIT | yes | Node | `integrity`, `signatures` |
| Python (lint, format) | ruff (`ruff server`) | GitHub releases `astral-sh/ruff` | 0.17.6 | MIT | yes | none | `.sha256` file, asset `digest` |
| TypeScript, JavaScript | typescript-language-server | npm (no dependencies; Node 22.22.2 or later) | 6.1.0 | Apache-2.0 | yes | Node, plus a `typescript` package: the project's own (repository code, C10) or a pinned one. Whether TypeScript 7's native packages fit here is a guess to check. | `integrity`, `signatures` |
| HTML, CSS, JSON, ESLint | vscode-langservers-extracted | npm (16 dependencies) | 4.10.0 | MIT | yes | Node | shipped lockfile, `npm ci --ignore-scripts` |
| YAML | yaml-language-server | npm (13 dependencies; Node 22.13.0 or later) | 2.0.0 | MIT | yes | Node | lockfile |
| Shell | bash-language-server | npm (8 dependencies) | 5.8.1 | MIT | yes | Node | lockfile. Its ShellCheck integration is optional; ShellCheck's licence was not checked. |
| Svelte | svelte-language-server | npm (20 dependencies) | 0.18.6 | MIT | yes | Node | lockfile |
| Tailwind CSS | @tailwindcss/language-server | npm (no dependencies) | 0.16.0 | MIT | yes | Node | `integrity` |
| Lua | lua-language-server | GitHub releases `LuaLS/lua-language-server` | 3.19.2 (`win32-x64.zip`) | MIT | yes | none | asset `digest` |
| TOML | taplo | GitHub releases `tamasfe/taplo` | 0.10.0 (2025-05-23) | MIT | yes | none | none: that release's assets carry no digest |
| Markdown | marksman | GitHub releases `artempyanykh/marksman` | 2026-02-08 (`marksman.exe`) | MIT | yes | none | asset `digest` |
| Zig | zls | GitHub releases `zigtools/zls` | 0.17.0 | MIT | yes | none (some features may want Zig; guess) | minisign `.minisig` |
| Typst | tinymist | GitHub releases `Myriad-Dreamin/tinymist` | v0.15.12 | Apache-2.0 | yes | none | `sha256.sum` |
| Terraform | terraform-ls | HashiCorp's release site (the GitHub release has no assets) | v0.39.1 | MPL-2.0 | yes | none | SHA256SUMS (guess) |
| PowerShell | PowerShell Editor Services | GitHub releases `PowerShell/PowerShellEditorServices` | v4.7.0 | MIT | yes | PowerShell (installed with Windows) | — |
| Elixir | elixir-ls | GitHub releases `elixir-lsp/elixir-ls` | v0.31.1 | Apache-2.0 | yes | Elixir and Erlang, installed | — |
| C# | OmniSharp; csharp-ls | GitHub releases `OmniSharp/omnisharp-roslyn`; NuGet (guess) | not checked | MIT; MIT | yes | .NET, installed | — |
| Go | gopls | the Go module proxy, built with the user's `go install` | not checked | BSD-3-Clause | yes | Go, installed | the Go checksum database |
| Nix, SQL, Haskell, Kotlin | nil; sqls; haskell-language-server; kotlin-lsp | GitHub `oxalica/nil`, `sqls-server/sqls`; GHCup (guess); JetBrains (download location not checked) | not checked | Apache-2.0; MIT; Apache-2.0; Apache-2.0 (repository) | yes | Nix; none; GHC; Java (guess) | — |
| **Java** | Eclipse JDT LS | download.eclipse.org (guess) | not checked | **EPL-2.0** | **no** | Java, installed (21 or later is a guess) | — |
| **LaTeX** | texlab | GitHub releases `latex-lsp/texlab` | v5.26.0 | **GPL-3.0** | **no** | none | asset `digest` |
| WGSL | wgsl-analyzer | GitHub | — | **NOASSERTION** | **unknown** | — | not offered until reviewed |
| (runtime) | Node.js | nodejs.org/dist | v26.13.1 LTS | MIT for Node itself; its LICENSE file bundles third-party licences, and GitHub reports NOASSERTION | review | — | `SHASUMS256.txt` (`.sig`, `.asc`) |

**What "off the list" means.**
- §12.4 and `deny.toml` govern code that Monolith ships or links.
- A server that W4-12 downloads is a separate program. The user fetches it from its publisher with a click, and it talks to Monolith over stdio. Monolith neither redistributes it nor links it, so its licence does not block the download. This is the lead's reading, not legal advice.
- It still means four things:
  1. the licence is shown, with the notice, before the download;
  2. the binary never goes into a Monolith installer, an offline bundle or THIRD_PARTY_NOTICES;
  3. bundling servers for offline installs would need the ADR exception route (brief §12.4);
  4. Monolith never modifies these binaries.
- texlab (GPL-3.0) and Eclipse JDT LS (EPL-2.0) are offered on these terms. wgsl-analyzer and anything else without a clear licence are not offered until reviewed.

#### W4-11 Tasks and run configurations · M
- **Goal.** Run build, test and dev commands from the IDE.
- **In.**
  - **Detection:**
    - `package.json` scripts, with the package manager taken from the lockfile;
    - Cargo targets: build, test, run, clippy;
    - `justfile` and `Makefile` targets, run through the user's `just` or `make` when found;
    - a subset of `.vscode/tasks.json`: shell and process tasks with command, args, cwd, env and `dependsOn`;
    - the problem matchers for tsc, rustc and ESLint (the exact matcher names are the WP's; guess);
    - `.claude/launch.json` entries, shared with W5-01.
  - **Running:**
    - each run is its own PTY process in a task terminal (W3-15);
    - it starts only on a click, in a trusted folder;
    - the first run of each task shows the exact command line, and so does the first run after the task's definition changes;
    - re-run last task; a list of running tasks with Stop.
  - **Problems:** matcher output goes to the Problems panel.
- **Out.**
  - Runs triggered by saves: a watch task runs only when the user starts it.
  - Debugging (W6-06).
- **Areas.** `crates/monolith-workspace/src/tasks/` (detection and parsing, new), `apps/desktop/src-tauri/src/tasks.rs` (new), `ipc/acl_commands.rs`, `components/workspace/run/*`, a Run view in the context panel's project section (`PROJECT_VIEWS`).
- **Depends on.** W3-15, W2-08. W4-10 is soft (it owns the Problems panel).
- **Accept.**
  - No task process starts without a click (a spawn counter).
  - An untrusted folder refuses.
  - A changed `tasks.json` shows the command line again.
  - The environment is the user's default block plus the task's own env, with no `MONOLITH_*`.
  - Matcher fixtures land in Problems.
- **Constraints.** C10; C4 (no timers and no automatic re-runs); C3; C12.
- **Risks.** `tasks.json` variants beyond the subset are shown as unsupported, never guessed.

#### W5-05a Previews in Rust: spreadsheets, data, archives, fonts and images · L
- **Built** as one package, W5-05 (23f21e7; [reports/w5-05.md](../reports/w5-05.md)). §2.3-§2.10 say what was built; the text below is the original plan and still names crates that were not used.
- **Goal.** The W5-05 formats that need no viewer frame, moved into wave 4 so they do not wait for W4-01.
- **In.**
  - Spreadsheets: XLSX, XLSM, XLSB, XLS and ODS through `calamine` (cached values).
  - SQLite: a read-only browser plus a read-only `SELECT` runner with time and row caps (`rusqlite`, read-only and `immutable`, no extensions).
  - Parquet: through `parquet` behind a feature or `hyparquet` in a worker (§2.3).
  - Trees for YAML (`yaml`), TOML (`smol-toml`) and XML (`quick-xml`).
  - Archives, with caps, never extracted: zip, tar and gz; 7z by an MSRV ADR or not at all; RAR refused.
  - Fonts through `ttf-parser`.
  - Images:
    - Rust transcodes for TIFF, TGA, DDS, QOI, PNM, HDR and EXR (`image` features);
    - JPEG XL through `jxl-oxide` when WebView2 lacks it;
    - HEIC, RAW and JXR through the installed WIC codecs;
    - PSD.
  - Optional: an audio waveform (`wavesurfer.js`); VTT tracks.
- **Areas.** `crates/monolith-workspace/src/preview/` (new), `apps/desktop/src-tauri/src/` (the preview command file), `components/workspace/viewers/*` (the Rust-backed viewers), `deny.toml` (only if the MSRV ADR lands), `Cargo.toml` (`rust-version`, only by ADR).
- **Depends on.** W3-06a, W3-06b (the viewer registry).
- **Accept.**
  - Hostile fixtures: a zip bomb listed within its caps; a malformed TIFF fails cleanly; a 30k x 30k PNG is refused by `image::Limits`.
  - One fixture per format renders in ui-snapshot.
  - `SELECT` is the only statement kind that runs.
- **Constraints.** Brief §9.2; C12; brief §12.4 (no LGPL decoder, U5).
- **Risks.** WIC codec availability differs between machines.

#### W5-05b Documents in frames: office, EPUB and notebooks · L
- **Built** as one package, W5-05 (23f21e7; [reports/w5-05.md](../reports/w5-05.md)). §2.3-§2.10 say what was built; the text below is the original plan and still names crates that were not used.
- **Goal.** The W5-05 formats that need a frame.
- **In.**
  - DOCX through `docx-preview` or `mammoth`.
  - PPTX, PPT, DOC, ODT, ODP and RTF through the user's LibreOffice on a click, then pdf.js.
  - Notebook rendering per §2.7.
  - EPUB: the zip is listed in Rust and chapters render in a script-less frame.
  - Mermaid stays blocked (L12).
- **Areas.** `apps/desktop/src-viewers/` (pages), `components/workspace/viewers/*` (the frame-backed viewers), `apps/desktop/src-tauri/src/` (the LibreOffice runner, after a click).
- **Depends on.** W4-01.
- **Accept.**
  - A DOCX with a remote image keeps it blocked.
  - A notebook with a JavaScript output never runs it.
  - An EPUB with a script never runs it.
  - LibreOffice starts only on a click, and only when it is installed (a spawn counter).
- **Constraints.** Brief §9.2; C10 (LibreOffice macros: run it headless on a temp copy with macros off; the flags are the WP's, guess); C12.

#### W4-03b Agent-aware editing, part two · M
- **Goal.** The part of W4-03 that its merge left (lead decision, 2026-11-24).
- **In.**
  - Attribution of disk changes as "outside Monolith" and "chat X (command)".
  - "Open proposed edit" from a card, and the card's warning for a dirty file.
  - Follow the agent.
  - No "Add selection" or "Add file" chip for files the Read deny rules match.
  - Shell-made changes in the review queue. W4-03's queue reads the edit tools' patches only; W4-04b's per-turn snapshots can feed its `buildTurns`.
- **Areas.** `lib/workspace/*` (review, attribution), `components/workspace/*`, `components/cards/*` (through the registry), the composer chips.
- **Depends on.** W4-03; W4-04b for the shell-made changes.
- **Constraints.** C4 (drafts only; the decision stays in the card, and tool input is never edited); C9; C11.

#### W4-04b Git, part two · L

> Superseded on 2026-11-25 by the redesign's Git packages ([redesign/git.md](redesign/git.md) §8, [ADR 0028](../adr/0028-git-operations-network-and-programs.md)). Shadow snapshots per turn, the Changes sources and gutter marks are dropped (decision G10 there).

- **Goal.** The part of W4-04 that its merge left (lead decision, 2026-11-24).
- **In.**
  - Per-turn snapshots in the shadow repository `<MONOLITH_HOME>\shadow\<repo-hash>.git` (tracked and untracked-not-ignored files).
  - The Changes panel sources: This chat by prompt, Uncommitted, Branch.
  - Editor gutter markers.
  - Git letters in the file tree.
  - Hunk staging.
  - Discard, after a confirm and a snapshot.
  - Blame.
  - The three-way conflict merge.
  - Branch rename and delete.
- **Areas.** `crates/monolith-git/`, `crates/monolith-workspace/`, the git command module in `src-tauri`, `components/git/*`, the Changes panel tab, W3-14's `EDITOR_EXTENSIONS` and the Files tree (one line each).
- **Depends on.** W4-04, W3-14. The snapshots and the Changes sources share their design with W4-03.
- **Accept.** From the roadmap's W4-04: temp-repo tests per action; one snapshot per turn with the expected diff; discard can be undone from its snapshot; no burst of git processes while fake-claude edits 200 files (spawn count).
- **Constraints.** C4 (git writes only on clicks); C10 (hooks run only in trusted folders, named first); C12 (no fetch, pull or push); brief §6.7 (snapshots never in the user's repository). The git engine is `git.exe` through `monolith-git`; no `gix`.

#### W5-04b 3D and CAD, part two · L
- **Goal.** The part of W5-04 that its merge left (lead decision, 2026-11-24).
- **In.**
  - COLLADA, USD, Rhino `.3dm`, IFC and DXF.
  - The scene tree, animation clips, a normals view and a screenshot.
  - Verifying the FreeCAD launch on a machine that has FreeCAD, and the 3D page under `tauri dev` since SEC-01.
- **Areas.** `apps/desktop/src-viewers/model/`, `components/workspace/viewers/`, `src-tauri/src/external/freecad.rs`.
- **Depends on.** W5-04.
- **Constraints.** As W5-04: ADR 0022 ("3D models"), brief §12.4 (a licence review per new package), C12 (nothing remote is loaded).

#### W5-08 Git remotes, stash and pull requests · M

> Superseded on 2026-11-25 by the redesign's Git packages ([redesign/git.md](redesign/git.md) §8, [ADR 0028](../adr/0028-git-operations-network-and-programs.md)): no task terminal, no prompts in a console, pull requests without `gh` too.

- **Goal.** The git operations W4-04 leaves out.
- **In.**
  - **Remote operations,** each on a click, through the user's `git.exe` and credential helper:
    - fetch;
    - pull, merging or rebasing per the user's git config;
    - push, through a dialog that names the remote, the branch and the `pre-push` hook.

    Monolith never reads or stores git credentials. These operations run in a task terminal so that a credential prompt works; today's reads use `GIT_TERMINAL_PROMPT=0` and a closed stdin (worktrees.md).
  - Auto-fetch is optional and off by default (C12). Ahead and behind counts come from the last fetch.
  - Stash: list, save, apply, pop, drop and show.
  - Branches: create, rename, delete (with a confirm when unmerged).
  - Merge and rebase: continue, abort and skip, with the three-way merge view.
  - Tags: list and create. Remotes: listed read-only.
  - Pull-request and CI status through the user's `gh` when it is installed (brief §8.1 "Later"):
    - `gh pr status` and `gh pr checks`;
    - opening in the system browser;
    - creating a PR through a dialog, on a click.
- **Areas.** `crates/monolith-git/src/{remote,stash}.rs` (new), the git command module in `src-tauri`, `components/git/*`.
- **Depends on.** W4-04.
- **Accept.**
  - Temp-repo tests against a local bare remote.
  - No network git process without a click (a spawn counter).
  - Hooks run only in trusted folders and are named first.
  - Without `gh`, its actions are hidden.
- **Constraints.** C12 (remote traffic is the user's git on the user's click; no Anthropic or OpenAI endpoint; auto-fetch opt-in); C10 (hooks); C4 (clicks only); C2 by analogy (the credential helper's own UI; nothing read by Monolith).
- **Risks.** Credential-helper windows from a GUI child (guess). The task terminal is the fallback.

#### W5-09 Notebook editing · M
- **Goal.** Edit `.ipynb` files as notebooks, not as JSON.
- **In.**
  - Cells: add, move, delete, split, merge, change type; a CodeMirror per code cell and Markdown cells.
  - Outputs are kept untouched. Saving keeps nbformat, the key order and the indentation, so diffs stay clean.
  - NotebookEdit tool changes reload by cell.
  - No kernel: running cells is not planned (§2.7).
- **Areas.** `components/workspace/notebook/*` (new), `lib/workspace/notebook.ts`.
- **Depends on.** W5-05b, W3-14.
- **Accept.**
  - Open and save without edits is byte-identical.
  - A one-cell edit changes only that cell's lines.
  - Output HTML never runs.
- **Constraints.** C10; brief §9.2.

#### W6-06 Debugger (DAP) · L
- **Goal.** Breakpoints and stepping for the common runtimes, through debug adapters the user installed.
- **In.**
  - A DAP client that reuses `monolith-lsp`'s framing.
  - Detected adapters: debugpy (Python), CodeLLDB or lldb-dap (Rust, C, C++), vscode-js-debug (Node), delve (Go), netcoredbg (.NET). None is bundled, so their licences are not checked here and do not need to be.
  - Launch configurations from a subset of `.vscode/launch.json`, or from a simple form.
  - The UI:
    - breakpoints, including conditional ones and logpoints;
    - the call stack, variables, watch;
    - a debug console that evaluates only what the user enters;
    - step controls.
  - A `runInTerminal` request opens a W3-15 task terminal.
- **Areas.** `crates/monolith-lsp/` (a shared framing module) or `crates/monolith-dap/` (new), `apps/desktop/src-tauri/src/debug.rs` (new), `components/workspace/debug/*`, the Run view in the context panel's project section.
- **Depends on.** W4-10 (framing), W3-15, W4-11.
- **Accept.**
  - A fake adapter in CI.
  - Nothing starts without trust and a click.
  - Adapter requests that would open URLs or write files outside the roots are refused.
- **Constraints.** C10; C12; C3; C4 (the debug console takes only what the user types).
- **Risks.** Adapters differ a lot, so ship debugpy and one native adapter first (guess). The size may need a split before it starts.

### 3.2 Changes to existing work packages

| WP | Change |
|---|---|
| **W3-06b** | Loses the centre tab strip and the tab-kind registry (to W3-13) and the CodeMirror read-only viewer: code opens in W3-14's editor, read-only when needed. `lib/workspace/{ports,ipc}.ts` move to W3-13. It keeps the image, SVG, media, Markdown, JSON, CSV, large-text and hex viewers, KaTeX, path links, rich cards and the composer changes, and registers the `preview` tab kind. Depends on W3-13 phase B in addition; W3-14 is soft (code links open the editor). Its Accept line "the editor and KaTeX chunks load lazily" keeps only KaTeX. |
| **W4-02** | Becomes "Editor depth" (L). The split groups themselves move to W3-13 (U4). In:<ul><li>"Open to the side" from chat links; dragging tabs between W3-13's groups;</li><li>hot-exit drafts under `<MONOLITH_HOME>\drafts\`, plus the autosave switch;</li><li>EditorConfig (`ec4rs`); Reopen and Save with encoding; Convert to UTF-8; an explicit Change EOL, the only way line breaks change (W3-14 preserves them per line);</li><li>an Editor settings section (font, size, ligatures, tab size, spaces, wrap, rulers, whitespace, line numbers, cursor);</li><li>themes (dark, light, high contrast, following the app);</li><li>keymaps: configurable chords (brief §8.7), vim (`@replit/codemirror-vim` 6.4.0, MIT) and emacs (`@replit/codemirror-emacs` 6.1.0, MIT), both opt-in;</li><li>the overview ruler; breadcrumbs and sticky scroll (own; measure the parse cost, spike-ide rec 20); snippets;</li><li>the Markdown preview to the side with synced scroll on **Ctrl+Shift+V** while a Markdown editor has focus (W3-13's key table; Ctrl+K is the palette). It checks that CodeMirror's paste loses nothing under that chord.</li><li>the SVG live preview; Compare two files;</li><li>hex editing;</li><li>the missing-language highlighting sub-task (§2.1).</li></ul>Depends on W3-14 and W3-06b. Its old core (tree, save, autosave, size bands, view-only list) is W3-14. |
| **W4-03** | Depends on W3-14 instead of W4-02. The clean reload and the dirty banner move to W3-14. **Merged** (e7201a3): "Edited by <chat>" marks, changed-line marks, Revert per hunk and file, the review queue, line comments and range chips, and the `diff` and `review` tab kinds. Moved to W4-03b: attribution as "chat X (command)" and "outside Monolith", the proposed-edit view and the dirty-file card warning, Follow the agent, chips withheld for Read-denied files, and shell-made changes in the queue. It adds "Edit with Claude…" on a selection: a composer draft with the range chip, nothing sent (C4). |
| **W4-04** | *Superseded on 2026-11-25 by the redesign's Git packages ([redesign/git.md](redesign/git.md), [ADR 0028](../adr/0028-git-operations-network-and-programs.md)); the engine is replaced, the view stays until GT-2.* Depends on W3-14 instead of W4-02. **No `gix`** (lead decision at the merge, 2026-11-24): the user's own `git.exe`, through `monolith-git`, stays the only git engine. It is fast enough: 10k commits show rows after about 850 ms, and normal scrolling has a frame p95 of 6.2 ms. **Merged** (e101c54). What it left moved to W4-04b. Adds branch create (rename and delete are in W4-04b), and, because the user asked for it (2026-11-24), each repo's full Git view as its own tab with the repository history as a commit graph. It is GitKraken-style in function only: our own design, with no copied look or branding. The tab has branch lanes; a commit list with author, date and message; refs and tags; commit details with a diff; and branches and worktrees. The tab is read-mostly: write actions stay as W4-04 defines them, with no fetch, pull or push unless the user decides otherwise later (C12). **Accept** adds: the graph renders a repo with 10k commits smoothly, with virtualised rows. Registers the Git view in the context panel's project section (`PROJECT_VIEWS`: it fills `PROJECT_VIEW_VIEWS.git` and turns on `PROJECT_VIEW_SHOWN.git`, both one line) and fills the `gitRepo` tab kind (`CENTER_TAB_VIEWS.gitRepo`), which W3-13 phase B left as a placeholder that nothing opens yet. Remote operations, stash and PRs go to W5-08. |
| **W4-05** | Depends on W3-06a and W3-14 instead of W4-02. The Rust half (`index.rs`, `search.rs`) may fork right after W3-06a; the UI half rebases on W3-14. Registers the Search view in the context panel's project section (`PROJECT_VIEWS`, one line each in `PROJECT_VIEW_VIEWS` and `PROJECT_VIEW_SHOWN`). Workspace symbols come from W4-10. |
| **W4-08b** | Registers the `browser` tab kind in W3-13's strip instead of rebasing on W4-02. |
| **W5-04** | **Merged** (632d477): glTF, GLB and VRM, OBJ, STL, PLY, FBX and 3MF, and "Open in FreeCAD". IFC (`web-ifc`, MPL-2.0), DXF (`dxf-parser`, MIT) and the other loaders moved to W5-04b. |
| **W5-05** | Split into W5-05a (Rust-side, wave 4) and W5-05b (frames, after W4-01); §3.1. No LGPL decoders (U5): HEIC, RAW and JXR use the Windows codecs. |
| **W5-06** | Trimmed to "Diagnostics for Claude" (M): the in-process SDK MCP server with read-only tools, never `executeCode`, and no tools under the managed MCP policy. It depends on W4-10, W5-01 and W2-12. The shell panel moves to W3-15, the LSP client to W4-10, and the servers to W4-12. |
| **W6-02** | Adds a task "Pop-out editor and panel windows". A second app window needs app commands, and W3-00 grants them only to the `main` webview label (ADR 0003 T16), so this needs an ADR 0003 amendment before code (§3.3). It rechecks its planned Ctrl+Shift+E and Ctrl+Shift+M against W3-13's key table. |
| **W6-05** | Adds IDE perf scenarios: a 5 MB edit session with LSP on; a 100 MB terminal flood; memory per language server; idle CPU with servers installed but not started. |

### 3.3 Threat-model additions (ADR 0003, numbers at merge)

These rows take the next free numbers at merge: the shell PTY rows became ADR 0003 T25-T28 at the W3-15 merge and the four W4-12 language-server rows T29-T32 at the W4-12 merge, so the browser pane's rows take T33 onward.

| Threat | Mitigation | WP |
|---|---|---|
| Language servers, task runners, debug adapters, formatters and LibreOffice run repository code or open hostile documents | Trusted folders only; a confirmation per server and folder, and per task command line; project-local binaries count as repository code; LibreOffice runs headless on a temp copy (ide I10, L16) | W4-10, W4-11, W4-12, W6-06, W5-05b |
| Tampered or substituted server downloads: a compromised release, a network attacker, a file planted in the store | Official hosts only, over HTTPS; a pinned version and SHA-256 in the reviewed catalog; the publisher's digest or signature where one exists; verified before extraction; zip-slip and reparse-point checks; a hash check before the first start in each app run; the protected DACL of `MONOLITH_HOME` | W4-12 |
| The manager as a network surface | Requests only on a click or the opt-in update check; a host allowlist per catalog entry; no cookies; a plain user agent; no Anthropic or OpenAI host (a catalog test) | W4-12 |
| npm install scripts and dependency trees | Zero-dependency packages without npm; otherwise `npm ci --ignore-scripts` from a reviewed lockfile with the pinned Node | W4-12 |
| Server-driven edits and navigation: unsolicited `workspace/applyEdit`, file URIs outside the roots, `window/showDocument` to external URLs, hover Markdown | Edits only in response to a user command, through the guard and the version-checked save path; external URIs through the link dialog; the safe renderer (T8) | W4-10 |
| Shell PTYs: input the user did not cause; secrets in the environment; scrollback on disk; a link to a chat | Writes only from key, paste and resize events; the user's default block plus `TERM_PROGRAM` only; scrollback in memory; no code path from sessions to shells | W3-15 |
| A pop-out window with app commands | A new webview label with an explicit capability, created only by the app, for the app origin; the T16 tests extended | W6-02 |
| Git remote operations leak credentials, or run hooks unseen | The user's credential helper; hooks named, trusted folders only; no background network without opt-in | W5-08 |

### 3.4 ADRs

| ADR | WP |
|---|---|
| Editor engine and the diff engine: CodeMirror 6, drop `@pierre/diffs` (L8, confirmed by U1). Moves from W4-02. | W3-14 |
| Autosave and concurrent agent edits (L11), with the per-line EOL rule and the decode-error rule | W3-14, W4-03 |
| Layout: the chat as the default pinned tab, the tab-kind registry, sidebar views, the bottom panel (U4; from W3-13 phase A once the user approves) | W3-13 |
| Terminal panel: environment, input rule, availability. Records U3, and that ADR 0008's no-terminal chats stand. | W3-15 |
| Language-server manager: sources, verification, store, runtimes, updates, licences (U2) | W4-12 |
| Language-server trust and hosting (L16) | W4-10 |
| Tasks: detection, trust, command-line display | W4-11 |
| MSRV raise for `sevenz-rust2`, or no 7z | W5-05a |
| Pop-out windows and the ADR 0003 T16 amendment | W6-02 |

No licence-exception ADR is planned (U5).

## 4. Reordered IDE track

### 4.0 What can start now (`main` at `7c24930`; W3-06a running)

| WP | Start now? | What it does first | What waits |
|---|---|---|---|
| W3-13 | **yes** (phase A) | the design note, the static mock, the screenshots | phase B waits for the user's review |
| W3-15 | **yes** | `shells.rs`, shell detection, the environment, the write counter, `TerminalPanel.svelte` and the tests | the two registration lines wait for W3-13 phase B |
| W4-12 | **yes** | `crates/monolith-lsp-manager/`: catalog, fetch, verify, extract, store, runtimes; tests against a local HTTP fixture server; the `ServerLaunch` contract and stub resolver in `docs/design/lsp.md` | the first-open prompt waits for W3-14; launching waits for W4-10 |
| W3-14 | no | — | W3-06a and W3-13 phase B (its Rust half only needs W3-06a) |
| W4-05 | no | — | its Rust half waits for W3-06a |
| Everything else in the track | no | — | §4.2 |

### 4.1 Milestones

| Milestone | Packages | What the user gets |
|---|---|---|
| **M1 Edit** | W3-06a, W3-13, W3-14 | the chat as the default tab with files opening beside it; edit and save any text file; agent edits reload into open files; conflicts are caught |
| **M2 Work without another app** | + W3-15, W4-05, W4-04, W3-06b | terminal, quick open and search, git, previews of images and media from the chat |
| **M3 Intelligence and review** | + W4-03, W4-12, W4-10, W4-02, W4-11 | review queue, downloaded or installed language servers, Problems, editor settings, tasks |
| **M4 Every file** | + W4-01, W5-05a, W5-04, W5-05b, W5-09 | PDF, HTML, office, data, archives, fonts, 3D, notebooks |
| **M5 Remote and debug** | + W5-08, W5-06, W6-06 | push and pull, PRs, diagnostics for Claude, debugger |

### 4.2 Lanes and forks

A WP forks when its hard dependencies have merged (roadmap §2.1). Each lane below can run beside the others. The "Shared with" column lists the files that two lanes both touch; all of them are line-level conflicts, resolved by keeping both sides.

| Order | WP | Forks after | Main files | Shared with |
|---|---|---|---|---|
| 1 | W3-06a (running) | W3-00 | `crates/monolith-workspace/` (new), `monolith-core/src/workspace.rs`, `src-tauri/src/{workspace,fsproto}.rs`, `tauri.conf.json` | none of the IDE lanes |
| 2 | W3-13 A, then B | now; B after the user's review | A: `docs/design/ide-layout*`, `spikes/ide-layout-mock/`. B: `AppShell.svelte`, `components/layout/*`, `stores/{ui,layout}.svelte.ts`, `lib/keys.ts`, `Sidebar.svelte` (view header), `lib/workspace/{ports,ipc}.ts` | none (UI only, disjoint from W3-06a) |
| 2' | W3-15 | now; registration after W3-13 B | `src-tauri/src/shells.rs`, `lib/terminal/*`, `components/terminal/*` | `ipc/acl_commands.rs`; `package.json` (xterm addons) |
| 2'' | W4-12 | now; prompt after W3-14 | `crates/monolith-lsp-manager/`, `src-tauri/src/lsp_manager.rs`, `components/settings/languages/*` (section shell, servers panel), `docs/design/lsp.md` | `Cargo.toml` members; `ipc/acl_commands.rs`; `SETTINGS_SECTIONS` (one line) |
| 3 | W3-14 | W3-06a + W3-13 B (Rust half: W3-06a) | `monolith-workspace/src/{write,ops}.rs`, the workspace command file, `lib/workspace/*`, `components/workspace/*`, `package.json` | `ipc/acl_commands.rs`; the crate's `lib.rs` `mod` lines |
| 3' | W4-05 Rust half | W3-06a | `monolith-workspace/src/{index,search}.rs` | the crate's `lib.rs` `mod` lines |
| 4 | W4-05 UI half | W3-14 | `components/workspace/{QuickOpen,SearchPanel}.svelte`, the Search view (context panel), the composer `@` source | `ChatComposer.svelte` (one line, through the slot) |
| 4' | W3-06b | W3-13 B (soft W3-14) | `components/workspace/viewers/*`, `components/chat/rows/*`, `ChatComposer.svelte`, `lib/markdown.ts` | `ChatComposer.svelte` with W4-05 |
| 4'' | W4-04 | W3-14 | `crates/monolith-git/`, `src-tauri/src/git.rs`, `components/git/*` | none (no `gix`) |
| 5 | W4-03 | W3-14 (soft W4-04 for local history) | `lib/workspace/attribution.ts`, `components/workspace/{MergeEditor,ReviewTab}.svelte`, cards, fake-claude file writes | `EDITOR_EXTENSIONS` (one line) |
| 5' | W4-10 | W3-14 + W3-13 B; W4-12's contract (stub) | `crates/monolith-lsp/`, `crates/fake-lsp/`, `src-tauri/src/lsp.rs`, `lib/workspace/lsp/*`, `components/workspace/lsp/*`, Problems, `components/settings/languages/FeaturesPanel.svelte` | `Cargo.toml` members; `EDITOR_EXTENSIONS`; the Languages section (W4-12 owns the shell) |
| 5'' | W4-11 | W3-15 | `monolith-workspace/src/tasks/`, `src-tauri/src/tasks.rs`, `components/workspace/run/*` | Problems panel (W4-10 owns it; W4-11 adds a source) |
| 6 | W4-02 | W3-14 + W3-06b | `components/workspace/settings/*`, drafts in the crate, the Editor settings section | `EDITOR_EXTENSIONS`, `package.json` |
| 6' | W4-01 | W3-06b (as planned) | `apps/desktop/src-viewers/`, `src-tauri/src/viewproto.rs`, `tauri.conf.json` | `tauri.conf.json` serial after W3-06a |
| 6'' | W5-05a | W3-06a + W3-06b | `monolith-workspace/src/preview/`, Rust-backed viewers | the crate's `lib.rs` `mod` lines |
| 7 | W5-04, W5-05b | W4-01 | `src-viewers/` pages (one page per WP) | `src-viewers/package.json` |
| 8 | W5-09 | W5-05b + W3-14 | `components/workspace/notebook/*` | none |
| 8' | W5-08 | W4-04 | `monolith-git/src/{remote,stash}.rs` | `components/git/*` (owner W4-04) |
| 9 | W5-06 | W4-10 + W5-01 | SDK MCP plumbing | `structured/interactions.rs` (W5-01's rules) |
| 10 | W6-06 | W4-10 + W4-11 | `debug.rs`, `components/workspace/debug/*` | `monolith-lsp` framing |

`CodeEditor.svelte` is the one real hotspot inside the IDE track. W3-14 exposes an extension registry, `EDITOR_EXTENSIONS`: a list of compartments that each WP adds to with one line. W4-02, W4-03, W4-04 (gutter), W4-10 and W5-09 then never edit the component itself.

### 4.3 Updates to roadmap §2.2 (hotspots)

| Hotspot | New rule |
|---|---|
| `components/AppShell.svelte` | Only W3-13 edits it. W3-06b, W3-11 (status bar), W4-02, W4-08b and W6-02 register into W3-13's registries. |
| `stores/ui.svelte.ts` (`CENTER_TAB_KINDS`, `PANEL_TABS`, `PROJECT_VIEWS`, `BOTTOM_PANELS`; `SIDEBAR_VIEWS` was dropped in A2) | One registration line per WP. The centre tab strip with its tab-kind registry replaces roadmap §2.2's "W3-06b introduces the centre tab strip". |
| The workspace command module in `src-tauri/src/` | Per-area files: `workspace/{fs,ops,search,preview,tasks}.rs`. If W3-06a lands a single `workspace.rs`, W3-14 splits it in its first commit. |
| `crates/monolith-workspace/src/lib.rs` | `mod` lines only; conflicts are line-level. |
| `components/workspace/CodeEditor.svelte` | W3-14 owns it. Later WPs add to `EDITOR_EXTENSIONS`. |
| `Cargo.toml` (`members`, `rust-version`) | Members are line-level (W4-10, W4-12, W6-06). `rust-version` changes only by ADR (W5-05a); W4-04 uses no `gix`. |
| `apps/desktop/package.json`, `pnpm-lock.yaml` | As today: the lock is regenerated at merge. The licence list does not change (§2.12). |
| Settings sections | W3-15 (Terminal), W4-02 (Editor), W4-12 (Languages: the section shell and the servers panel; W4-10 adds its panel), each through `SETTINGS_SECTIONS`. |
| `tauri.conf.json` CSP | Unchanged order: W3-00, W3-06a, W4-01, W4-08a. W3-13 … W4-12 need no CSP change: LSP and terminal bytes come over IPC channels, and W4-12's downloads run in Rust. |

### 4.4 Merge order (IDE track)

1. W3-06a; W3-13 phase B; W3-14.
2. W3-15 and W4-12, each whenever it is done (W3-15 after W3-13 phase B).
3. W3-06b, after W3-01a as planned.
4. W4-05, W4-04, W4-03; then W4-04b and W4-03b; then W4-12 if it is not in yet, then W4-10.
5. W4-02, W4-11, W4-01, W5-05a.
6. W5-04, then W5-04b, then W5-05b, then W5-09.
7. W5-08.
8. W5-06, after W5-01.
9. W6-06.

The non-IDE packages keep their own order. W4-08b's tab-kind registration rebases on W3-13 instead of W4-02.

## 5. Decisions (the user answered on 2026-11-24)

| # | Question | Answer | What changed in this plan |
|---|---|---|---|
| U1 | Editor engine: CodeMirror 6 or Monaco? | **CodeMirror 6. L8 stands.** | Nothing. The editor-engine ADR (W3-14) records the answer. Reasons, unchanged: 5 MB with highlighting and 21 MB plain measured within budget (S-IDE-2); the core is 156 KB gz against Monaco's 2.4-3.7 MB of editor chunks plus a 6.6 MB TypeScript worker; and Monaco's built-in IntelliSense covers only TS, JS, CSS, HTML and JSON, while W4-10 brings language servers to every language. |
| U2 | Language servers: detect, or ship? | **The app downloads and hosts them itself** ("нужно чтобы приложение могло скачивать само и хостить само"). This differs from the proposed default (detect only). | New W4-12, the language-server manager. Downloads happen on a click or after a per-language prompt, from official sources only, pinned and verified, stored under `<MONOLITH_HOME>\lsp\<server>\<version>\`. No automatic update checks. Servers run in the job under L16. Licences are listed and flagged. Installed servers are used when the user picks them. W4-10 loses detection and talks to hosted servers over an IPC channel, without W5-01. |
| U3 | A shell terminal panel? | **Yes:** Ctrl+\`, hidden at start, never used for Claude chats. | W3-15 records it. This does **not** revert the 2026-11-22 decision "no terminal in the UI" for chats: chats keep no terminal view (ADR 0008), and the panel runs only the user's own shells. |
| U4 | The layout | "в основном был agentic window, но чтобы я мог открывать и файлы и тд… табы, где чат с агентом будет дефолтным табом, а всё остальное это как в вс коде… нужно подумать". In English: mainly an agentic window, with tabs where the chat with the agent is the default tab and everything else works like VS Code; this needs more thought. | W3-13 owns the layout: a tabbed centre with the chat as the default pinned tab; files, previews, diffs, the git view and the browser as tabs beside it; optional splits; Files as a switchable sidebar view next to the chats tree; a bottom panel for Terminal, Problems and Output. Its phase A is a design note with mock screenshots for the user's review before any build-out. The separate "IDE layout" toggle of revision 1 is dropped. |
| U5 | LGPL decoders (OCCT, `rawler`, libheif)? | **No LGPL exceptions** (the lead's default). | STEP and IGES go through the user's FreeCAD; RAW, HEIC and JXR through the Windows codecs (L12 unchanged). No licence-exception ADR. |

Fixes from revision 1's findings:
- **The Ctrl+K V chord** is replaced by Ctrl+Shift+V, active only while a Markdown editor has focus (W3-13's key table), because Ctrl+K is the palette.
- **`gix`** is not used: the W4-04 merge (2026-11-24) kept the user's `git.exe` as the only engine (lead decision), so revision 1's pin is superseded.
- **Mixed line endings** are preserved per line on save and never normalized silently (W3-14). Only W4-02's explicit Change EOL converts them.

## 6. Verified facts and sources

Registry data fetched on 2026-11-24:
- npm: `https://registry.npmjs.org/<package>`;
- crates.io: `https://crates.io/api/v1/crates/<crate>`;
- jsDelivr file lists.

**npm** (version, licence field):
- **Editor:**
  - `@codemirror/lsp-client` 6.3.1, MIT. Its `index.d.ts` exports `serverCompletion`, `hoverTooltips`, `signatureHelp`, `jumpToDefinition`, `jumpToDeclaration`, `jumpToTypeDefinition`, `jumpToImplementation`, `findReferences`, `renameSymbol`, `formatDocument` and `serverDiagnostics`, and `LSPClient.request<Params, Result>(method, params)`. It exports nothing for code actions, inlay hints, semantic tokens, document or workspace symbols.
  - `@codemirror/language-data` 6.5.2, MIT. It depends on the `lang-` packages for go, cpp, css, php, sql, vue, xml, html, java, json, less, rust, sass, wast, yaml, jinja, liquid, python, angular, markdown and javascript, plus `legacy-modes`.
  - `@codemirror/legacy-modes` 6.5.5, MIT: 103 mode files, among them shell, powershell, toml, dockerfile, clike, lua, ruby, swift, properties, cmake, stex and nsis. None for Makefile, batch, Zig, Nix, HCL, GraphQL, Elixir or WGSL.
  - `@codemirror/merge` 6.12.3, MIT.
  - `@replit/codemirror-minimap` 0.5.2, MIT, released 2023-12-12.
  - `@replit/codemirror-indentation-markers` 6.5.3, MIT.
  - `@replit/codemirror-vim` 6.4.0, MIT.
  - `@replit/codemirror-emacs` 6.1.0, MIT.
  - `paneforge` 1.0.2, MIT.
- **Terminal:** `@xterm/addon-search` 0.16.0, `@xterm/addon-web-links` 0.12.0, `@xterm/addon-webgl` 0.19.0, all MIT.
- **Language servers:**
  - `typescript` 7.0.2, Apache-2.0, released 2026-07-08. It depends on per-platform packages such as `@typescript/typescript-win32-x64`.
  - `typescript-language-server` 6.1.0, Apache-2.0.
  - `pyright` 1.1.414, MIT; `basedpyright` 1.40.2, MIT.
  - `vscode-langservers-extracted` 4.10.0, `yaml-language-server` 2.0.0, `bash-language-server` 5.8.1, `svelte-language-server` 0.18.6 and `@tailwindcss/language-server` 0.16.0, all MIT.
- **Viewers:**
  - `monaco-editor` 0.58.0, MIT;
  - `pdfjs-dist` 6.5.438, Apache-2.0;
  - `three` 0.187.0, MIT; `katex` 0.19.1, MIT; `marked` 18.3.0, MIT;
  - `docx-preview` 0.4.1, Apache-2.0; `mammoth` 1.13.0, BSD-2-Clause;
  - `jszip` 3.10.2, `(MIT OR GPL-3.0-or-later)`;
  - `node-diff3` 4.0.0, MIT;
  - `hyparquet` 1.33.1, MIT, released 2026-11-17;
  - `@viz-js/viz` 3.31.0, MIT;
  - `epubjs` 0.3.93, BSD-2-Clause, released 2022-02-16;
  - `opentype.js` 2.0.0, MIT;
  - `wavesurfer.js` 8.1.0, BSD-3-Clause.

**crates.io** (version, licence, release date, MSRV):
- **Blocked or caveated:**
  - `rawloader` 0.37.2, LGPL-2.1, 2026-08-15;
  - `rawler` 0.8.0, LGPL-2.1, 2026-08-30, MSRV 1.89;
  - `unrar` 0.5.8 and `unrar_sys` 0.5.8, MIT OR Apache-2.0, 2025-02-19;
  - `libheif-rs` 3.0.0, MIT; `libheif-sys` 5.3.2+1.23.7, MIT;
  - `sevenz-rust2` 0.25.0, Apache-2.0, MSRV 1.93;
  - `gix` 0.91.0, MIT OR Apache-2.0, 2026-11-22, MSRV 1.95. `gix` 0.90.0 (2026-10-22) has MSRV 1.88.
- **Allowed:**
  - `quick-xml` 0.42.0, MIT, MSRV 1.86;
  - `jxl-oxide` 0.12.6, MIT OR Apache-2.0;
  - `tree-sitter` and `tree-sitter-highlight` 0.27.2, MIT, MSRV 1.90;
  - `parquet` 60.2.0, Apache-2.0, MSRV 1.88;
  - `calamine` 0.38.0, MIT, MSRV 1.88;
  - `ttf-parser` 0.25.1, MIT OR Apache-2.0;
  - `zip` 9.8.2, MIT, MSRV 1.89;
  - `trash` 5.4.0, MIT, MSRV 1.87;
  - `lsp-types` 0.97.0, MIT;
  - `imara-diff` 0.2.0, Apache-2.0;
  - `ec4rs` 2.0.0-rc.1, Apache-2.0;
  - `frizbee` 0.13.0, MIT, MSRV 1.89;
  - `rusqlite` 0.43.0, MIT, MSRV 1.89;
  - `infer` 0.22.0, MIT.

**Repository** (at `b08e528`):
- `Cargo.toml` `rust-version = "1.91"`.
- `deny.toml` allows exactly the brief §12.4 list.
- `monolith-pty`'s contract: `PtySession::spawn` with an absolute program, an explicit environment block and a kill-on-close job.
- `src-tauri/src/terminals.rs` streams raw bytes over a `Channel` (`InvokeResponseBody::Raw`), today only for sign-in consoles.
- `apps/desktop/package.json` pins `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0 and `@xterm/addon-unicode11` 0.9.0.
- `stores/ui.svelte.ts` holds the `ViewEntry` registries `SETTINGS_SECTIONS` and `PANEL_TABS`.
- `crates/monolith-git` runs git with `GIT_TERMINAL_PROMPT=0` and stdin closed (worktrees.md).
- The `w3-06a` worktree had no commits beyond `80fa1a4` when this was written.

**Added in revision 2** (fetched on 2026-11-24):
- **GitHub repository licences** (`api.github.com/repos/<owner>/<repo>`, licence detection):
  - Apache-2.0: `rust-lang/rust-analyzer`, `clangd/clangd`, `elixir-lsp/elixir-ls`, `Kotlin/kotlin-lsp`, `oxalica/nil`, `haskell/haskell-language-server`, `Myriad-Dreamin/tinymist`;
  - MIT: `LuaLS/lua-language-server`, `tamasfe/taplo`, `artempyanykh/marksman`, `astral-sh/ruff`, `zigtools/zls`, `PowerShell/PowerShellEditorServices`, `OmniSharp/omnisharp-roslyn`, `razzmatazz/csharp-language-server`, `sqls-server/sqls`, `fwcd/kotlin-language-server`;
  - other: `hashicorp/terraform-ls` MPL-2.0; `golang/tools` BSD-3-Clause; `latex-lsp/texlab` GPL-3.0; `eclipse-jdtls/eclipse.jdt.ls` EPL-2.0;
  - NOASSERTION: `wgsl-analyzer/wgsl-analyzer`, `nodejs/node`.
- **Latest GitHub releases** (`/releases/latest`):
  - With a SHA-256 `digest` on the assets:
    - rust-analyzer `2026-11-23`;
    - clangd `23.1.0` (`clangd-windows-23.1.0.zip`);
    - lua-language-server `3.19.2` (`…-win32-x64.zip`);
    - marksman `2026-02-08` (`marksman.exe`);
    - ruff `0.17.6`, which also has `.sha256` files;
    - zls `0.17.0`, which also has `.minisig` files;
    - texlab `v5.26.0`;
    - tinymist `v0.15.12`, which also has `sha256.sum`.
  - Without digests: taplo `0.10.0` (2025-05-23).
  - Without platform assets: PowerShellEditorServices `v4.7.0` and elixir-ls `v0.31.1` (none matched a Windows name filter); terraform-ls `v0.39.1` (no Windows assets on GitHub).
  - kotlin-lsp: latest tag `kotlin-lsp/v271.2085.0`.
- **Node.js** (`nodejs.org/dist/index.json`): the latest LTS is v26.13.1 (2026-11-10). `node-v26.13.1-win-x64.zip`, `SHASUMS256.txt`, `SHASUMS256.txt.sig` and `SHASUMS256.txt.asc` all answer HTTP 200.
- **npm:**
  - `typescript-language-server` 6.1.0 has `dist` fields `shasum`, `tarball`, `integrity`, `signatures` and `attestations`, no dependencies, and `engines.node >=22.22.2`.
  - `pyright` 1.1.414 has only the optional `fsevents`, and 19,457,120 bytes unpacked.
  - Direct dependency counts: `vscode-langservers-extracted` 16, `yaml-language-server` 13 (`engines.node >=22.13.0`), `bash-language-server` 8, `svelte-language-server` 20, `@tailwindcss/language-server` 0, `basedpyright` 0. None defines an install script at the top level.
- **PyPI:** `basedpyright` 1.40.2 requires `nodejs-wheel-binaries>=20.13.1` and publishes `sha256` digests.
- **crates.io (TLS and HTTP):**
  - `reqwest` 0.13.5, MIT OR Apache-2.0;
  - `ureq` 3.5.2, MIT OR Apache-2.0;
  - `native-tls` 0.2.18, MIT OR Apache-2.0; `schannel` 0.1.30, MIT;
  - `rustls` 0.24.0-dev.3, Apache-2.0 OR ISC OR MIT;
  - `ring` 0.17.14, Apache-2.0 AND ISC;
  - `aws-lc-rs` 1.19.0, ISC AND (Apache-2.0 OR ISC);
  - `aws-lc-sys` 0.47.0, an expression of ISC, Apache-2.0, MIT, BSD-3-Clause and MIT-0 alternatives, all satisfiable from the allow list;
  - `minisign-verify` 0.3.0, MIT.
- **Repository** (at `7c24930`):
  - `cargo tree -i reqwest --target x86_64-pc-windows-msvc` prints nothing, so the Windows graph has no HTTP client.
  - `monolith_pty::process::PipeConfig` starts pipe children by absolute path, with a complete environment, in a kill-on-close job, with no console window.
  - `lib/keys.ts` binds Ctrl+K and Ctrl+Shift+P to the palette, Ctrl+, to settings, Ctrl+B to the sidebar and Ctrl+Shift+N to a new chat; while a terminal has focus only the Ctrl+Shift chords act.
  - `lib/chat/composer.ts` uses Ctrl+J for a newline.
