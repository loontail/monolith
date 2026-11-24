# IDE program: from previews to a full editor

Date: 2026-11-24. Status: proposal for the lead (planning only; no product code). Branch `task/ide-program`.

The user's request (2026-11-24, translated): the app should literally become an IDE, with a full code editor and the rest, so that no third-party IDE is ever needed, and it should support as many file types as possible.

This document checks the current IDE plan against that request, lists the file types and how each one is covered, proposes new and changed work packages, reorders the IDE track so a usable editor arrives as early as possible, and names the few decisions the user has to make.

Inputs:
- [ide.md](../research/discovery-2026-11-22/ide.md) (all of it);
- [roadmap.md](../research/discovery-2026-11-22/roadmap.md): W3-06a, W3-06b, W4-01 … W4-05, W5-04 … W5-07, §2.2, §10 (L8-L12, L16);
- [spike-ide.md](../research/discovery-2026-11-22/spike-ide.md) (S-IDE-1, S-IDE-2);
- ADR 0003 rows T16-T24;
- `CLAUDE.md`, brief §3, §8.1, §8.7, §11 and §12.4, `deny.toml`;
- the code at `b08e528`: `dardanus-pty`, `src-tauri/src/terminals.rs`, `lib/terminal/`, `stores/ui.svelte.ts` (the `ViewEntry` registries), `lib/keys.ts`;
- npm and crates.io metadata fetched on 2026-11-24 (§6).

Conventions:
- Hard constraints are cited as C1-C12 (brief §3). WP sizes follow roadmap §2.1: **S**, **M** or **L**.
- "(guess)" marks a statement that no file or registry here confirms. Everything else is taken from the inputs above or from the registry data in §6.
- W3-06a is being built in `E:\workspace\dardanus-wt\w3-06a` (no commits yet on 2026-11-24). Its scope is taken as given. Its `open_external` button ("Open in VS Code") is an extra, not the plan.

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
   - eight new WPs: W3-13, W3-14, W3-15, W4-10, W4-11, W5-08, W5-09 and W6-06;
   - W5-05 split into W5-05a and W5-05b;
   - changed scopes for W3-06b, W4-02, W4-03, W4-04, W4-05, W5-04, W5-06 and W6-02.
   - Language servers, debug adapters and shells are detected, never bundled. So their licences never reach the §12.4 gate (U2).
4. **First four IDE packages, in order:**
   1. W3-06a, the workspace service (running now);
   2. W3-13, the IDE shell seams. It is S, UI only, and can start now in parallel with W3-06a;
   3. W3-14, the editor MVP: tree, tabs, CodeMirror editing, save and reload on agent changes. It comes right after W3-06a, before W3-06b;
   4. W4-05, quick open and search. Its Rust half can fork right after W3-06a.

   W3-15 (the terminal panel) runs in parallel from W3-13 on. W3-06b and W4-04 fork as soon as W3-14 merges.
5. **Five user decisions** (§5), each with a proposed default:
   - U1: CodeMirror 6 or Monaco;
   - U2: detect language servers or ship them;
   - U3: whether the terminal panel is available;
   - U4: an IDE layout next to the chat-first one;
   - U5: LGPL exceptions for STEP/IGES, RAW and HEIC.

## 1. Vision check

What a user needs to never open VS Code, against the current plan (roadmap as of `b08e528`). "Current" is the plan before this document. "Proposed" is the owner after §3.

| # | Need | Current plan | Status | Proposed |
|---|---|---|---|---|
| **Editor** |||||
| 1 | Multi-cursor, rectangular selection | ide §10.3 (P1) lists multi-cursor. Roadmap W4-02's In and Accept do not name it (it comes with CodeMirror). | partial | W3-14, named and tested |
| 2 | Find and replace in a file (regex, case, whole word, in selection) | ide §10.3 "search/replace"; W4-02 only binds the keys | partial | W3-14 |
| 3 | Folding, fold all | ide §10.3. spike-ide rec 20: fold all forces a whole-tree parse. | partial | W3-14 (folding); W4-02 measures fold all |
| 4 | Minimap | ide §3.2 suggests `@replit/codemirror-minimap` or our own canvas. 0.5.2 is MIT, last released 2023-12-12 (§6). Not in the roadmap. | partial | W4-02: an overview ruler (scrollbar marks for changes, search hits, diagnostics and agent edits) instead; a minimap only as an option later |
| 5 | Keybindings: configurable, presets, vim/emacs | W4-02 binds Ctrl+P, Ctrl+Shift+F, Ctrl+Shift+E, Ctrl+S and Ctrl+K V; brief §8.7 keys are configurable; vim is opt-in in ide §10.3. Ctrl+K is already the palette (`lib/keys.ts`), so Ctrl+K V collides. | partial | W3-13 (registry, collision test), W4-02 (editor, vim, emacs) |
| 6 | Editor settings (font, tab size, wrap, whitespace, rulers, line numbers, autosave) | only the autosave switch (L11) | missing | W4-02 |
| 7 | Themes | none for the editor | missing | W3-14 (one theme matching the app), W4-02 (dark, light, high contrast) |
| 8 | Completion without a server (words, brackets, snippets) | ide §3.2 lists `@codemirror/autocomplete` for P1; not in the roadmap | partial | W3-14 (words, brackets), W4-02 (snippets) |
| 9 | Outline, breadcrumbs, sticky scroll | outline in W4-05 (Lezer) | partial | W4-05 (outline), W4-02 (breadcrumbs, sticky scroll), W4-10 (LSP symbols) |
| 10 | EditorConfig | W4-02 (`ec4rs`) | planned (W4-02) | W4-02 |
| **Files** |||||
| 11 | File tree: create, rename, move, delete | W4-02: New, Rename, Duplicate, Delete to the Recycle Bin, drag-move with a confirm | planned (W4-02) | moved to W3-14 |
| 12 | Multi-select, copy paths, reveal in Explorer | W3-06a `open_external`, W3-06b path menu | partial | W3-14 |
| 13 | Tree decorations: git, "changed by chat", ignored | W4-04 (git), W4-03 (chat dot); ignore dimming in ide §4.3 | planned (W4-03, W4-04) | unchanged |
| **Tabs and layout** |||||
| 14 | Tabs: preview and pinned, dirty mark, restore per root | W3-06b (strip and registry), W4-02 | planned (W3-06b, W4-02) | W3-13 (strip and registry), W3-14 (editor tabs) |
| 15 | Splits and editor groups | W4-02 "Open to the side" only. Split groups are ide P2; the roadmap's split view (W6-02) is for chats. | partial | W4-02 (groups) |
| 16 | Pop-out windows | ide §4.2 P3; not in the roadmap | missing | W6-02 task, with an ADR 0003 T16 amendment (§3.3) |
| 17 | An IDE layout: activity rail, side views, bottom panel, chat docked | ux-audit §7: centre tabs, right panel keeps chat state; chat-first default | partial | W3-13 behind U4 |
| **Navigation** |||||
| 18 | Quick open (Ctrl+P) | W4-05 | planned (W4-05) | W4-05, earlier (§4) |
| 19 | Project search and replace | W4-05 | planned (W4-05) | W4-05 |
| 20 | Go to symbol: file and workspace | file outline in W4-05; workspace symbols nowhere | partial | W4-05, W4-10 |
| 21 | Command palette | the palette exists (`lib/palette.ts`); W6-02 plans Ctrl+Shift+P over UI commands | planned (W6-02) | editor commands register from W3-13 on |
| **Git** |||||
| 22 | Status, diff, stage and unstage (file, hunk), discard, commit, amend | W4-04 | planned (W4-04) | unchanged |
| 23 | Branches: switch | W4-04 | planned (W4-04) | W4-04 adds create, rename, delete |
| 24 | Blame, file history, conflict merge | W4-04 | planned (W4-04) | W4-04 adds a repository log |
| 25 | Fetch, pull, push, stash, tags, pull requests and CI | W4-04 C12 says "no fetch or push"; `gh` is brief §8.1 "Later" | missing | W5-08 |
| **Terminal, run, debug** |||||
| 26 | Terminal panel | W5-06 "optional shell panel", off by default, wave 5 | partial (late, off) | W3-15, now (U3) |
| 27 | Task running (npm/pnpm scripts, cargo, `tasks.json`, just, make) | only `.claude/launch.json` dev servers for the browser (W5-01) | missing | W4-11 |
| 28 | Run and debug | nothing | missing | Run through W4-11. Debug through W6-06 (DAP with installed adapters), last in the track: it is the largest new surface and agent-led work needs it least. |
| **Language intelligence** |||||
| 29 | LSP for the common languages | W5-06, wave 5, after W5-01 | planned (W5-06), late | W4-10, wave 4 |
| 30 | Diagnostics and a Problems panel | diagnostics in W5-06; no Problems panel | partial | W4-10 |
| 31 | Go to definition, references, rename, format, hover, signature help, completion | W5-06 through `@codemirror/lsp-client` (all exported by 6.3.1, §6) | planned (W5-06) | W4-10 |
| 32 | Code actions and quick fixes, inlay hints, workspace symbols | not exported by `lsp-client` 6.3.1 (§6) | missing | W4-10 own extensions over `LSPClient.request` (exported) |
| 33 | Format on save, linters | nothing beyond LSP formatting | missing | W4-10 (format on save, opt-in); linters as language servers (for example ESLint in `vscode-langservers-extracted`) |
| 34 | Inline AI completions as you type | nothing | not possible | Dardanus never calls model endpoints itself (C12), and an automatic prompt to `claude` breaks C4. Instead: "Edit with Claude…" on a selection makes a composer draft (W4-03). |
| **Previews and viewers** |||||
| 35 | Markdown preview (side by side, synced) | W3-06b viewer; W4-02 Ctrl+K V; Mermaid blocked (L12) | planned (W3-06b, W4-02) | unchanged |
| 36 | Images | W3-06b native; transcodes, HEIC, RAW, JXR in W5-05 | planned (W3-06b, W5-05) | W5-05a adds a JPEG XL fallback |
| 37 | PDF | W4-01 | planned (W4-01) | unchanged |
| 38 | Audio and video | W3-06b | planned (W3-06b) | unchanged |
| 39 | 3D | W5-04 | planned (W5-04) | W5-04 adds IFC and DXF |
| 40 | Office documents (view) | W5-05 | planned (W5-05) | W5-05a (spreadsheets), W5-05b (DOCX, PPTX, ODF) |
| 41 | Notebooks | W5-05 view only | partial | W5-05b (view), W5-09 (cell editing); kernels not planned |
| 42 | Archives, fonts | W5-05 | planned (W5-05) | W5-05a |
| 43 | CSV and data | W3-06b CSV grid and JSON tree; SQLite in W5-05. YAML/TOML trees are ide P1 but not in the roadmap; XML tree and Parquet are not planned. | partial | W5-05a |
| 44 | EPUB | nothing | missing | W5-05b |
| 45 | Hex view | W3-06b view only | partial | W4-02 (hex editing) |
| **Files on disk** |||||
| 46 | Large files | W3-06a line index (1 GB in under 1 s); W3-06b large-text viewer; W4-02 size bands (S-IDE-2) | planned (W3-06a, W3-06b, W4-02) | bands move to W3-14 |
| 47 | Encodings and line endings | W3-06a decodes; W4-02 keeps encoding, BOM and EOL, refuses lossy saves, Convert to UTF-8 | partial | W3-14: decode errors open read-only, mixed EOL asks before normalizing. W4-02: Reopen and Save with encoding, Change EOL. |
| 48 | External file changes | W3-06a watcher; W4-02 save conflict; W4-03 clean reload and dirty banner | planned (W4-02, W4-03), late | basic reload and banner move to W3-14 |
| **Agents** |||||
| 49 | Agent-aware editing: Claude edits next to the user, with review | W4-03 (attribution, review queue, line comments, chips) and W4-04 (per-turn snapshots) | planned (W4-03, W4-04) | unchanged, forks from W3-14 |
| 50 | Per-chat worktrees | W2-11 merged (worktree chats); W3-06a worktree roots; ide §4.1 root switcher | planned (W2-11 done, W3-06a) | W3-14 root switcher |
| **Other** |||||
| 51 | VS Code extensions | nothing | not planned | It would need the VS Code extension host and Node: out of scope. Language servers (W4-10) and debug adapters (W6-06) cover most of what extensions add. |

## 2. File-type matrix

Columns:
- **View**, **Edit**: what the user can do;
- **How**: the library with its licence and version, or the platform;
- **WP**: the proposed owner after §3.

"Main" means the privileged UI webview. "Frame" means a `dardanus-view` frame served by Dardanus's own WebView2 handler (spike-ide recs 1-10, ADR 0003 T17). Libraries without a source note come from ide.md. The others come from §6.

### 2.1 Code

Highlighting comes from CodeMirror 6 and is MIT throughout:
- 21 official language packages listed by `@codemirror/language-data` 6.5.2;
- 103 legacy modes in `@codemirror/legacy-modes` 6.5.5.

Editing comes with W3-14 for every row. Intelligence comes from a detected language server (W4-10). Server licences matter only if U2 chooses to ship them.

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
| Markdown | rendered and source; synced side preview | yes | the existing safe node-tree renderer; KaTeX 0.19.1 (MIT) for math; relative images through `dardanus-fs` | W3-06b, W4-02 (side preview) |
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
| Parquet | schema plus paged rows | no | `parquet` 60.2.0 (Apache-2.0, MSRV 1.88; "heavy build", ide §6) behind a feature, or `hyparquet` 1.33.1 (MIT, JS, released 2026-11-17) in a worker; the WP picks by build and bundle cost | W5-05a |
| Arrow IPC, Feather | optional | no | the `arrow` crate (licence not checked) | W5-05a, optional |
| SQLite (`.db`, `.sqlite`) | read-only table browser; read-only `SELECT` runner with time and row caps | no | `rusqlite` 0.43.0 (MIT, already in the tree), opened read-only and `immutable`, no extensions | W5-05a |
| XLSX, XLSM, XLSB, XLS, ODS | cached values per sheet in a grid; no formulas evaluated | no | `calamine` 0.38.0 (MIT). Not SheetJS: npm is stuck at 0.18.5 (2022) with CVEs. | W5-05a |
| HDF5, NetCDF | no | no | not planned | — |

### 2.4 Images

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| PNG, JPEG, GIF/APNG, WebP, AVIF, BMP, ICO/CUR | zoom, pan, 1:1, checkerboard, EXIF orientation | no | Chromium `<img>` through `dardanus-fs` | W3-06b |
| SVG | see §2.2 | as XML | | W3-06b |
| JPEG XL | yes | no | Native from Chromium 155 per ide §6; whether WebView2 157 enables it is unverified. Fallback: transcode with `jxl-oxide` 0.12.6 (MIT OR Apache-2.0). | W5-05a |
| TIFF, TGA, DDS, QOI, PNM, HDR, EXR | transcoded to PNG through `/t/` | no | `image` 0.25 features (today built with png, jpeg, webp and gif only, STATUS W2-09), `tiff` (MIT), `exr` (BSD-3) | W5-05a |
| HEIC, HEIF | through the Windows Imaging Component codecs when installed, else "Open in Photos" | no | the OS. **Bundling is blocked:** `libheif-rs` 3.0.0 and `libheif-sys` 5.3.2 are MIT bindings over libheif, which is LGPL (guess) | W5-05a |
| Camera RAW (CR2, CR3, NEF, ARW, DNG, …) | through a WIC raw codec when installed (guess: availability varies by Windows build) | no | the OS. **Bundling is blocked:** `rawloader` 0.37.2 and `rawler` 0.8.0 are LGPL-2.1 (§6) | W5-05a, U5 |
| JPEG XR | WIC | no | the OS | W5-05a |
| PSD | composite image | no | `psd` 0.3.5 (MIT/Apache) or `ag-psd` (MIT) | W5-05a |
| Image editing | — | not planned (Open with the default app) | — | — |

### 2.5 Audio and video

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| MP4 and MOV with H.264, WebM, OGG; MP3, AAC/M4A, WAV, FLAC, Opus | `<video>`/`<audio>` with Range seeking. S-IDE-1 row 1.2 measured H.264: seeks of 7.5-38 ms on a 308 MB file. | no | Chromium | W3-06b |
| HEVC | where hardware and the OS extension allow | no | Chromium | W3-06b |
| MKV, AVI, WMV | not guaranteed; "Open in player" | no | — | W3-06b |
| Waveform | optional | no | `wavesurfer.js` 8.1.0 (BSD-3-Clause) | W5-05a |
| WebVTT, SRT | as text; VTT as a `<track>` on a video (guess) | yes (text) | Chromium | W3-14, W5-05a |
| MIDI | no | no | not planned | — |

### 2.6 Documents

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| PDF | pages, thumbnails, text layer, find | no | `pdfjs-dist` 6.5.438 (Apache-2.0) in a frame, `isEvalSupported: false`, scripting off. Do not bundle `standard_fonts/Liberation*` (GPL-2.0 with a font exception). | W4-01 |
| DOCX | HTML rendering, remote images blocked | no | `docx-preview` 0.4.1 (Apache-2.0; its `jszip` 3.10.2 is `MIT OR GPL-3.0-or-later`, which passes on MIT) or `mammoth` 1.13.0 (BSD-2-Clause) in a frame | W5-05b |
| XLSX, XLS, XLSB, ODS | see §2.3 | no | `calamine` | W5-05a |
| PPTX, PPT, DOC, ODT, ODP, RTF | the user's LibreOffice (`soffice --headless --convert-to pdf`) on a click, then pdf.js; otherwise Open with the default app | no | the user's install; nothing bundled | W5-05b |
| EPUB | chapters with the book's CSS; no scripts, no remote loads | no | Own renderer: list the zip in Rust (`zip` 9.8.2, MIT) and render chapter XHTML in a script-less frame. `epubjs` 0.3.93 (BSD-2-Clause) last shipped 2022-02-16, so it is stale. | W5-05b |
| Office editing | — | not planned (Open with the default app) | — | — |

### 2.7 Notebooks

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| Jupyter `.ipynb` | Markdown cells (safe renderer plus KaTeX); code cells highlighted; stream and ANSI outputs; PNG/JPEG/GIF as data URLs; SVG as `<img>`; `text/html` in a script-less frame. JavaScript outputs and widgets never run. | Cell editing: add, move, delete, change type, edit; outputs kept; nbformat key order and indentation kept for clean diffs | own renderer (ide §6); CodeMirror per cell | W5-05b (view), W5-09 (edit) |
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
| COLLADA, USD/USDZ, 3DS, VRML, VTK, PCD, XYZ, AMF, LDraw, LWO, KMZ, MD2, VOX, G-code | subset or partial | no | the r187 example loaders | W5-04 |
| Rhino `.3dm` | yes | no | `rhino3dm` 8.35 (MIT, wasm, hosted locally) | W5-04 |
| IFC (BIM) | yes | no | `web-ifc` 0.0.80 (MPL-2.0, which is on the allow list; wasm, 25 MB unpacked) | W5-04 (added) |
| DXF | 2D view | as text | `dxf-parser` 1.1.2 (MIT, last released 2021), drawn with three.js | W5-04 (added, low priority) |
| STEP, IGES, BREP | through the user's FreeCAD (`FreeCADCmd` converts to GLB or STL on a click; L12) | no | **Bundling is blocked:** OCCT builds are LGPL-2.1: `occt-import-js` 0.0.23, `opencascade.js` 1.1.1 | W5-04, U5 |
| DWG | no | no | not supported | — |

### 2.9 Archives

Archives are listed only; entries preview into memory under entry-count and ratio caps (ide I16). Nothing is extracted.

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| zip family (`.zip`, `.jar`, `.whl`, `.nupkg`, `.vsix`; `.docx` as a zip) | listing plus entry preview | no | `zip` 9.8.2 (MIT, MSRV 1.89) | W5-05a |
| tar, tar.gz, tgz | listing plus entry preview | no | `tar` + `flate2` | W5-05a |
| 7z | listing plus entry preview | no | `sevenz-rust2` 0.25.0 (Apache-2.0). **Its MSRV is 1.93, above the workspace's 1.91**: raise `rust-version` by ADR, or skip 7z. | W5-05a |
| gz, bz2, xz, zst (single files) | decompressed preview with caps | no | crates not checked (guess: all exist under allowed licences) | W5-05a |
| RAR | no; Open with the default app | no | **Review needed:** the `unrar` 0.5.8 and `unrar_sys` 0.5.8 licence fields say `MIT OR Apache-2.0`, but they bundle the unRAR source under its own restrictive licence (guess). The gate would not see it. | — |

### 2.10 Fonts

| Type | View | Edit | How | WP |
|---|---|---|---|---|
| TTF, OTF, WOFF, WOFF2, TTC | metadata, glyph preview, sample text, the font's own licence string | no | `ttf-parser` 0.25.1 (MIT OR Apache-2.0) in Rust; preview through `FontFace` from `dardanus-fs` (Chromium's OTS sanitizer) | W5-05a |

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
| OCCT for STEP/IGES | `occt-import-js` 0.0.23 and `opencascade.js` 1.1.1 are LGPL-2.1 (ide §7.4) | FreeCAD route (L12); exception only per U5 |
| Camera RAW decoders | `rawloader` 0.37.2 and `rawler` 0.8.0 are LGPL-2.1 (§6) | WIC route; exception only per U5 |
| HEIC decoder | `libheif-rs`/`libheif-sys` are MIT bindings over libheif, which is LGPL (guess) | WIC route; exception only per U5 |
| RAR | `unrar`/`unrar_sys` say MIT OR Apache-2.0 but bundle unRAR source (guess: restrictive licence) | not supported |
| Graphviz in `@viz-js/viz` 3.31.0 | MIT field, Graphviz inside (guess: EPL) | review before use; source view meanwhile |
| `sevenz-rust2` 0.25.0 | Apache-2.0, MSRV 1.93 > 1.91 | MSRV ADR or no 7z |
| `gix` 0.91.0 | MIT OR Apache-2.0, **MSRV 1.95** (released 2026-11-22). 0.90.0 needs 1.88. | W4-04 pins 0.90.0, or raises the MSRV by ADR (the toolchain in use is Rust 1.95, spike-ide environment) |
| `jszip` 3.10.2 | `MIT OR GPL-3.0-or-later` | passes (the checker evaluates OR) |
| Language servers, debug adapters, shells, LibreOffice, FreeCAD | user-installed and only detected | outside the §12.4 gate as long as nothing is bundled (U2) |

## 3. Gaps and proposed roadmap changes

### 3.1 New work packages

Each package follows the roadmap's format.

#### W3-13 IDE shell: layout seams and registries · S
- **Goal.** Give every IDE package a place to register into, so the IDE lanes run in parallel without editing `AppShell.svelte` (a roadmap §2.2 hotspot). This is the same move as W2-00b.
- **In.**
  - The centre tab strip `[Chat] [file …]` with a tab-kind registry, `CENTER_TAB_KINDS`. It is a `ViewEntry` registry like `PANEL_TABS` in `stores/ui.svelte.ts`. It has preview and pinned states and one editor group (split groups come in W4-02). This moves out of W3-06b.
  - A side-view registry, `SIDE_VIEWS` (Chats, Explorer, Search, Source control, Run), behind an activity rail. Only views that are registered appear.
  - A bottom panel with a registry, `BOTTOM_PANELS` (Terminal, Problems, Output). It is collapsed by default and toggles on a chord from the key registry. VS Code's Ctrl+J adds a newline in the composer (`lib/chat/composer.ts`), so it can act only outside the composer.
  - The IDE layout, as an alternative to today's chat-first layout (U4):
    - rail and side view on the left;
    - editor groups in the centre;
    - the open chat docked on the right, keeping `PANEL_TABS`;
    - the bottom panel.

    The choice is remembered per project.
  - IDE chords in `lib/keys.ts` (Ctrl+P, Ctrl+Shift+F/E/G, Ctrl+`), with a collision test against reserved chords and the existing bindings.
    - **Known collision:** `lib/keys.ts` binds Ctrl+K to the palette, so the planned Ctrl+K V (ide §4.2, W4-02) cannot work as a chord. Proposed: Ctrl+Shift+V for the Markdown preview, plus a palette command for "to the side".
    - Ctrl+` must also work while a shell terminal has focus. Today every key except the reserved Ctrl+Shift chords goes to the PTY there.
  - Skeletons for the later packages:
    - `lib/workspace/{ports,ipc}.ts` against the command names of ide §9 (W3-06b listed these as new; they move here);
    - `lib/dev/mocks/workspace.ts`;
    - `lib/i18n/en/workspace.ts`.
- **User sees.** With the IDE layout off, nothing changes. With it on, an empty Explorer and a bottom panel.
- **Areas.** `components/AppShell.svelte`, `components/layout/*` (new), `stores/ui.svelte.ts` (three registries), `lib/keys.ts`, `lib/workspace/{ports,ipc}.ts` (new), `lib/dev/mocks/workspace.ts` (new), `lib/i18n/en/workspace.ts` (new).
- **Depends on.** W2-00b (merged). It forks now and runs in parallel with W3-06a: the two share no files, since W3-06a is Rust plus `tauri.conf.json`.
- **Accept.**
  - Registry tests: ids are unique and every id has a view.
  - ui-snapshot of both layouts on the dev-mock page.
  - With the IDE layout off, the chat view's snapshot is unchanged.
  - No new IPC command.
  - The key collision test passes.
- **Constraints.** C6 (neutral chrome: no vendor marks in the rail); brief §8.7.
- **Risks.** Layout churn. Chat-first stays the default until U4 is answered.

#### W3-14 Editor MVP: tree, tabs, editing and save · L
- **Goal.** The first usable editor: open, edit and save project files next to running chats, right after W3-06a (ide §3, §4.3, §4.5; S-IDE-2). It takes W4-02's core and W3-06b's code viewer.
- **In.**
  - **Rust (`dardanus-workspace`).** W3-06a has no write path, so this package adds it:
    - `fs_write_text(root, path, text, meta, expected)`:
      - the guard runs on the parent folder;
      - the text is encoded with the file's encoding, BOM and EOL; lossy encodes are refused;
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
  - **Explorer side view:**
    - a lazy, virtualized tree over W3-06a's listing: ignored entries dimmed, junctions badged, protected entries never listed;
    - New File, New Folder, Rename (F2), Duplicate, Delete (to the Recycle Bin, with a confirm), drag-move with a confirm;
    - Copy path and relative path; Reveal in Explorer (W3-06a's `open_external`); multi-select;
    - a root switcher: the open chat's root, the project, and its worktrees (W2-11).
  - **Editor.** CodeMirror 6, pinned exactly:
    - packages: `view`, `state`, `language`, `language-data`, `legacy-modes`, `search`, `commands`, `autocomplete`, `merge`, `@lezer/highlight`, and `@replit/codemirror-indentation-markers` 6.5.3 (MIT);
    - multi-cursor and rectangular selection;
    - find and replace in the file (regex, case, whole word, in selection);
    - folding, bracket matching and auto-close, comment toggle, indent and outdent, go to line;
    - word completion (no server);
    - whitespace and wrap toggles;
    - the language from the extension, the file name or the shebang, through `language-data`;
    - one dark theme that matches the app.
  - **Size bands** (spike-ide recs 16-17):
    - all features up to 5 MB;
    - the plain editor (no highlighting, folding or bracket matching, wrap off) above 5 MB or when the longest line is over 128 KiB;
    - above 20 MB, a "too large to edit" placeholder with "Open read-only" (W3-06b's large-text viewer) and "Open externally".
  - **Text model safety:**
    - W3-06a's `TextMeta` shows in an editor footer: line and column, selection count, language, encoding, EOL, indentation. It moves into W3-11's status bar when that lands.
    - A file that decoded with errors opens read-only, with "Reopen with encoding…". Saving replacement characters would change the file.
    - A file with mixed line endings shows the counts and asks once before the first save normalizes them. ide §4.5 keeps only the majority EOL, so byte-for-byte round trips hold only for uniform files.
  - **Tabs:** preview and pinned, a dirty mark, Close others, Close to the right, restored per root; Ctrl+S, Save All, Ctrl+W.
  - **Autosave** (L11):
    - on by default: after 1 s idle and on focus change;
    - never across a conflict;
    - never while the file has an agent write in flight. That means an Edit, Write, MultiEdit or NotebookEdit `toolCallStarted` without its `toolCallFinished`, or an open permission card for that path, read from the sessions store.
    - The switch to turn autosave off ships with the drafts in W4-02, so an unsaved buffer is never left without a copy.
  - **Disk changes** (moved forward from W4-03):
    - A clean buffer reloads by `diff(a, b, {scanLimit: 500, timeout: 100})`. When the result is crude, the line-and-column fallback applies. The reload is one transaction with `userEvent: "reload.external"` and `addToHistory: false` (spike-ide rec 18).
    - A dirty buffer gets a banner with three choices:
      - **Keep mine**: a version-checked write, only on the click;
      - **Take disk**;
      - **Compare**: a `MergeView` with the disk on the left and the buffer on the right.
    - Attribution labels stay in W4-03.
  - **View-only files:** `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json` and managed settings. Rust refuses the write, not just the UI.
  - **CSP check** (spike-ide rec 19): ui-snapshot asserts that `.cm-scroller` computes `overflow-x: auto`.
- **Out.**
  - Images, media, PDF and hex (W3-06b, W4-01).
  - Groups, drafts, settings and keymaps (W4-02).
  - Attribution and review (W4-03); git decorations (W4-04); quick open and search (W4-05); LSP (W4-10).
- **User sees.** An Explorer and editable tabs. Agent edits appear in open files without losing the cursor.
- **Areas.** `crates/dardanus-workspace/src/{write,ops}.rs` (new), the workspace command module in `apps/desktop/src-tauri/src/` (its own file per §4.3), `ipc/acl_commands.rs`, `lib/workspace/{store.svelte,buffers,autosave}.ts`, `components/workspace/{FileTree,CodeEditor,ConflictBanner,EditorFooter}.svelte`, the Explorer and code-tab registrations, `apps/desktop/package.json` (CodeMirror pins), `docs/design/workspace.md`, `docs/perf/`.
- **Depends on.** W3-06a, W3-13, W2-14 (merged).
- **Accept.**
  - Encodings:
    - CP1251, CP866, UTF-16LE with a BOM and CRLF files round-trip byte for byte;
    - a lossy save is refused;
    - a mixed-EOL file is not normalized without the confirm;
    - a file with decode errors opens read-only.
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

#### W3-15 Terminal panel · M
- **Goal.** Shell terminals in the bottom panel, so builds, tests and git commands run without another app (ide §4.8; brief §8.1 "extra terminal tabs"). Moved out of W5-06 (U3).
- **In.**
  - **Host.** `shells.rs` reuses two things:
    - `dardanus-pty`: `PtySession::spawn` with an absolute program and an explicit environment block, in a kill-on-close job;
    - the raw-byte channel pattern of `terminals.rs`: `InvokeResponseBody::Raw`, `MAX_WRITE_BYTES` and the size checks.
  - **Shells,** found by absolute path: PowerShell 7, Windows PowerShell, cmd, Git Bash next to the `git.exe` that `dardanus-git` locates, and WSL when `wsl.exe` exists. The detection details are the WP's own (guess).
  - **Working folder:** the side view's root (chat cwd, worktree or project).
  - **Environment:**
    - the user's default environment block (`CreateEnvironmentBlock`, as `dardanus-git` and the adapter use), plus `TERM_PROGRAM=Dardanus` only (C3);
    - no `DARDANUS_*`, profile or bridge variables;
    - a `claude` the user types there runs under the user's own default login and is not a Dardanus chat. A first-use tip says so.
  - **Terminal UI:**
    - xterm.js 6.0.0 with the pinned `fit` and `unicode11` addons, plus `@xterm/addon-search` 0.16.0 and `@xterm/addon-web-links` 0.12.0 (both MIT);
    - URLs open through the link dialog; paths inside the roots open in the editor on Ctrl+click;
    - several terminals, split, rename, kill, clear; Ctrl+`.
  - **Output handling:** scrollback stays in memory with a cap; nothing is persisted or logged. OSC 52 may write the clipboard and never reads it (C2 text).
- **Out.**
  - Tasks (W4-11).
  - "Run selection in terminal" is not planned: it would write app-chosen bytes into a shell PTY. Tasks run as their own processes instead.
- **User sees.** Ctrl+` opens a shell in the chat's folder.
- **Areas.** `apps/desktop/src-tauri/src/shells.rs` (new), `ipc/acl_commands.rs`, `lib/terminal/*` (reused), `components/terminal/TerminalPanel.svelte` (new), the bottom-panel registration, a Terminal settings section.
- **Depends on.** W3-13. It runs in parallel with W3-06a and W3-14: no shared files apart from `ipc/acl_commands.rs`, where conflicts are line-level.
- **Accept.**
  - A write counter shows PTY writes only from key, paste and resize events.
  - The child environment equals the user's default block plus `TERM_PROGRAM`, checked by a poisoned-parent test like `env.rs`'s.
  - Closing the app leaves no shell process (the job).
  - A 100 MB flood keeps the UI frame p95 under 16 ms (as in S1).
  - A file-access trace shows no scrollback on disk.
- **Constraints.** C4 (only the user's keys and pastes); C3; C2 (no recording; OSC 52 write only); C12; brief §11 (lazy start).
- **Risks.**
  - Users expect "Run selected text"; the tip explains why it is absent.
  - WSL path mapping for links (guess).

#### W4-10 Language servers for the user · L
- **Goal.** Code intelligence from installed language servers (ide §4.9; L16). It is split from W5-06 because the user-facing part does not need W5-01's SDK MCP route.
- **In.**
  - **`crates/dardanus-lsp`** (new):
    - Content-Length JSON-RPC framing over a child's stdio, kept generic so that W6-06's DAP client reuses it;
    - the lifecycle: `initialize`, `shutdown`, `exit`;
    - one automatic restart after a crash, then a Restart button;
    - stderr kept in memory with a cap for the Output panel, never written to log files.
  - **Detection only, per language.** Sources:
    - absolute `PATH` entries, as `dardanus-git` locates git;
    - rustup's toolchain folder and the user's global npm and pip folders (guess on the exact folders);
    - Dardanus settings;
    - a read-only prefill from the `.lsp.json` of the profile's Claude plugins (ide §4.9).

    A project-local binary (for example under `node_modules\.bin`) counts as repository code (C10) and gets its own confirmation. Nothing is downloaded (U2).
  - **Trust and environment.**
    - The folder's Dardanus trust plus a first-start confirmation per server and folder (L16).
    - The environment is the user's default block (C3).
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
    - an unsolicited `applyEdit` is refused;
    - `window/showDocument` with an external URI goes through the link dialog;
    - hover Markdown goes through the safe renderer (brief §9.2).
  - **Problems panel** (bottom-panel registry) over all open files, plus gutter and scrollbar marks. "Add to chat" on a diagnostic makes a composer chip, which is only a draft (C4).
  - **Format on save:** off by default, per language.
  - **Settings:**
    - Settings › Languages lists the servers found, with version and path, and a per-project switch.
    - Settings › Performance shows servers that Claude's own LSP plugins also run.
- **Out.** Diagnostics offered to Claude (W5-06). Debugging (W6-06).
- **User sees.** Completion, go to definition, rename, quick fixes and a Problems panel in trusted folders.
- **Areas.** `crates/dardanus-lsp/` (new), `crates/fake-lsp/` (new, a test server like fake-claude), the `Cargo.toml` members, `apps/desktop/src-tauri/src/lsp.rs` (new), `ipc/acl_commands.rs`, `components/workspace/lsp/*`, `components/workspace/ProblemsPanel.svelte`, the Languages settings section, `apps/desktop/package.json` (`@codemirror/lsp-client`).
- **Depends on.** W3-14, W3-13, W2-08 (trust, merged), L16.
- **Accept.**
  - fake-lsp drives each feature in CI.
  - No server starts in an untrusted folder or before its confirmation (a spawn counter). A project-local server asks separately.
  - Edits:
    - an unsolicited `applyEdit` changes nothing;
    - a rename that touches a file outside the roots is refused;
    - a rename is a version-checked user write after its preview.
  - A server's stderr never reaches `<DARDANUS_HOME>\logs\`.
  - Real servers sit behind a feature flag for a manual check: rust-analyzer, typescript-language-server, pyright.
- **Constraints.** C10; brief §9.7 (never `executeCode`; this WP offers nothing to Claude); C3; C12 (Dardanus downloads nothing; a server's own network use is the server's); C2 (the guard on server-driven edits); C4 (chips are drafts); C11 (diagnostics are data).
- **Risks.** Memory when a server also runs inside Claude's LSP plugin. Windows file-URI casing against canonical paths.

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
- **Areas.** `crates/dardanus-workspace/src/tasks/` (detection and parsing, new), `apps/desktop/src-tauri/src/tasks.rs` (new), `ipc/acl_commands.rs`, `components/workspace/run/*`, the Run side view.
- **Depends on.** W3-15, W2-08. W4-10 is soft (it owns the Problems panel).
- **Accept.**
  - No task process starts without a click (a spawn counter).
  - An untrusted folder refuses.
  - A changed `tasks.json` shows the command line again.
  - The environment is the user's default block plus the task's own env, with no `DARDANUS_*`.
  - Matcher fixtures land in Problems.
- **Constraints.** C10; C4 (no timers and no automatic re-runs); C3; C12.
- **Risks.** `tasks.json` variants beyond the subset are shown as unsupported, never guessed.

#### W5-05a Previews in Rust: spreadsheets, data, archives, fonts and images · L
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
- **Areas.** `crates/dardanus-workspace/src/preview/` (new), `apps/desktop/src-tauri/src/` (the preview command file), `components/workspace/viewers/*` (the Rust-backed viewers), `deny.toml` (only if the MSRV ADR lands), `Cargo.toml` (`rust-version`, only by ADR).
- **Depends on.** W3-06a, W3-06b (the viewer registry).
- **Accept.**
  - Hostile fixtures: a zip bomb listed within its caps; a malformed TIFF fails cleanly; a 30k x 30k PNG is refused by `image::Limits`.
  - One fixture per format renders in ui-snapshot.
  - `SELECT` is the only statement kind that runs.
- **Constraints.** Brief §9.2; C12; brief §12.4 (no LGPL decoder without U5).
- **Risks.** WIC codec availability differs between machines.

#### W5-05b Documents in frames: office, EPUB and notebooks · L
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

#### W5-08 Git remotes, stash and pull requests · M
- **Goal.** The git operations W4-04 leaves out.
- **In.**
  - **Remote operations,** each on a click, through the user's `git.exe` and credential helper:
    - fetch;
    - pull, merging or rebasing per the user's git config;
    - push, through a dialog that names the remote, the branch and the `pre-push` hook.

    Dardanus never reads or stores git credentials. These operations run in a task terminal so that a credential prompt works; today's reads use `GIT_TERMINAL_PROMPT=0` and a closed stdin (worktrees.md).
  - Auto-fetch is optional and off by default (C12). Ahead and behind counts come from the last fetch.
  - Stash: list, save, apply, pop, drop and show.
  - Branches: create, rename, delete (with a confirm when unmerged).
  - Merge and rebase: continue, abort and skip, with the three-way merge view.
  - Tags: list and create. Remotes: listed read-only.
  - Pull-request and CI status through the user's `gh` when it is installed (brief §8.1 "Later"):
    - `gh pr status` and `gh pr checks`;
    - opening in the system browser;
    - creating a PR through a dialog, on a click.
- **Areas.** `crates/dardanus-git/src/{remote,stash}.rs` (new), the git command module in `src-tauri`, `components/git/*`.
- **Depends on.** W4-04.
- **Accept.**
  - Temp-repo tests against a local bare remote.
  - No network git process without a click (a spawn counter).
  - Hooks run only in trusted folders and are named first.
  - Without `gh`, its actions are hidden.
- **Constraints.** C12 (remote traffic is the user's git on the user's click; no Anthropic or OpenAI endpoint; auto-fetch opt-in); C10 (hooks); C4 (clicks only); C2 by analogy (the credential helper's own UI; nothing read by Dardanus).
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
  - A DAP client that reuses `dardanus-lsp`'s framing.
  - Detected adapters: debugpy (Python), CodeLLDB or lldb-dap (Rust, C, C++), vscode-js-debug (Node), delve (Go), netcoredbg (.NET). None is bundled, so their licences are not checked here and do not need to be.
  - Launch configurations from a subset of `.vscode/launch.json`, or from a simple form.
  - The UI:
    - breakpoints, including conditional ones and logpoints;
    - the call stack, variables, watch;
    - a debug console that evaluates only what the user enters;
    - step controls.
  - A `runInTerminal` request opens a W3-15 task terminal.
- **Areas.** `crates/dardanus-lsp/` (a shared framing module) or `crates/dardanus-dap/` (new), `apps/desktop/src-tauri/src/debug.rs` (new), `components/workspace/debug/*`, the Run side view.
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
| **W3-06b** | Loses the centre tab strip and the tab-kind registry (to W3-13) and the CodeMirror read-only viewer: code opens in W3-14's editor, read-only when needed. `lib/workspace/{ports,ipc}.ts` move to W3-13. It keeps the image, SVG, media, Markdown, JSON, CSV, large-text and hex viewers, KaTeX, path links, rich cards and the composer changes. Depends on W3-13 in addition; W3-14 soft (code links open the editor). Its Accept line "the editor and KaTeX chunks load lazily" keeps only KaTeX. |
| **W4-02** | Becomes "Editor depth" (L). In:<ul><li>editor groups (split right or down, drag tabs between groups) with `paneforge` 1.0.2 (MIT); "Open to the side";</li><li>hot-exit drafts under `<DARDANUS_HOME>\drafts\`, plus the autosave switch;</li><li>EditorConfig (`ec4rs`); Reopen and Save with encoding, Convert to UTF-8, Change EOL;</li><li>an Editor settings section (font, size, ligatures, tab size, spaces, wrap, rulers, whitespace, line numbers, cursor);</li><li>themes (dark, light, high contrast, following the app);</li><li>keymaps: configurable chords (brief §8.7), vim (`@replit/codemirror-vim` 6.4.0, MIT) and emacs (`@replit/codemirror-emacs` 6.1.0, MIT), both opt-in;</li><li>the overview ruler; breadcrumbs and sticky scroll (own; measure the parse cost, spike-ide rec 20); snippets;</li><li>the Markdown side preview with synced scroll (on W3-13's chord, not Ctrl+K V); the SVG live preview; Compare two files;</li><li>hex editing;</li><li>the missing-language highlighting sub-task (§2.1).</li></ul>Depends on W3-14 and W3-06b. Its old core (tree, save, autosave, size bands, view-only list) is W3-14. |
| **W4-03** | Depends on W3-14 instead of W4-02. The clean reload and the dirty banner move to W3-14. W4-03 keeps attribution ("chat X", "chat X (command)", "outside Dardanus"), changed-line marks, "Revert agent change", the proposed-edit view, the review queue, line comments, chips and Follow the agent. Adds "Edit with Claude…" on a selection: a composer draft with the range chip, nothing sent (C4). |
| **W4-04** | Depends on W3-14 instead of W4-02. Pins `gix` 0.90.0 (MSRV 1.88), because 0.91.0 needs Rust 1.95 and the workspace says 1.91; or raises `rust-version` by ADR. Adds a repository log (graph optional), branch create, rename and delete, and registers the Source control side view. Remote operations, stash and PRs go to W5-08. |
| **W4-05** | Depends on W3-06a and W3-14 instead of W4-02. The Rust half (`index.rs`, `search.rs`) may fork right after W3-06a; the UI half rebases on W3-14. Registers the Search side view. Workspace symbols come from W4-10. |
| **W5-04** | Adds IFC (`web-ifc`, MPL-2.0) and DXF (`dxf-parser`, MIT) as optional loaders. |
| **W5-05** | Split into W5-05a (Rust-side, wave 4) and W5-05b (frames, after W4-01); §3.1. |
| **W5-06** | Trimmed to "Diagnostics for Claude" (M): the in-process SDK MCP server with read-only tools, never `executeCode`, and no tools under the managed MCP policy. It depends on W4-10, W5-01 and W2-12. The shell panel moves to W3-15 and the LSP client to W4-10. |
| **W6-02** | Adds a task "Pop-out editor and panel windows". A second app window needs app commands, and W3-00 grants them only to the `main` webview label (ADR 0003 T16), so this needs an ADR 0003 amendment before code (§3.3). |
| **W6-05** | Adds IDE perf scenarios: a 5 MB edit session with LSP on; a 100 MB terminal flood; memory per language server; idle CPU with servers detected but not started. |

### 3.3 Threat-model additions (ADR 0003, numbers at merge)

The T25+ numbers are reserved for the browser pane, so these rows take the next free numbers at merge.

| Threat | Mitigation | WP |
|---|---|---|
| Language servers, task runners, debug adapters, formatters and LibreOffice run repository code or open hostile documents | Detected, never bundled; trusted folders only; a confirmation per server or task command line; LibreOffice runs headless on a temp copy (ide I10, L16) | W4-10, W4-11, W6-06, W5-05b |
| Server-driven edits and navigation: unsolicited `workspace/applyEdit`, file URIs outside the roots, `window/showDocument` to external URLs, hover Markdown | Edits only in response to a user command, through the guard and the version-checked save path; external URIs through the link dialog; the safe renderer (T8) | W4-10 |
| Shell PTYs: input the user did not cause; secrets in the environment; scrollback on disk | Writes only from key, paste and resize events; the user's default block plus `TERM_PROGRAM` only; scrollback in memory | W3-15 |
| A pop-out window with app commands | A new webview label with an explicit capability, created only by the app, for the app origin; the T16 tests extended | W6-02 |
| Git remote operations leak credentials, or run hooks unseen | The user's credential helper; hooks named, trusted folders only; no background network without opt-in | W5-08 |

### 3.4 ADRs

| ADR | WP |
|---|---|
| Editor engine and the diff engine: CodeMirror 6, drop `@pierre/diffs` (L8). Moves from W4-02. | W3-14 |
| Autosave and concurrent agent edits (L11), including the mixed-EOL and decode-error rules | W3-14, W4-03 |
| Terminal panel: environment, input rule, availability (U3). Amends ide §4.8 "off by default". | W3-15 |
| Language-server trust and detection (L16, U2) | W4-10 |
| Tasks: detection, trust, command-line display | W4-11 |
| MSRV raise for `sevenz-rust2` (and `gix` 0.91 if chosen) | W5-05a, W4-04 |
| Licence exceptions, only if U5 says yes | W5-04, W5-05a |
| Pop-out windows and the ADR 0003 T16 amendment | W6-02 |

## 4. Reordered IDE track

### 4.1 Milestones

| Milestone | Packages | What the user gets |
|---|---|---|
| **M1 Edit** | W3-06a, W3-13, W3-14 | open, edit and save any text file; tree and tabs; agent edits reload into open files; conflicts are caught |
| **M2 Work without another app** | + W3-15, W4-05, W4-04, W3-06b | terminal, quick open and search, git, previews of images and media from the chat |
| **M3 Intelligence and review** | + W4-03, W4-10, W4-02, W4-11 | review queue, language servers, Problems, groups and settings, tasks |
| **M4 Every file** | + W4-01, W5-05a, W5-04, W5-05b, W5-09 | PDF, HTML, office, data, archives, fonts, 3D, notebooks |
| **M5 Remote and debug** | + W5-08, W5-06, W6-06 | push and pull, PRs, diagnostics for Claude, debugger |

### 4.2 Lanes and forks

A WP forks when its hard dependencies have merged (roadmap §2.1). Each lane below can run beside the others. The "shared with" column lists the files that two lanes both touch; all of them are line-level conflicts that are resolved by keeping both sides.

| Order | WP | Forks after | Main files | Shared with |
|---|---|---|---|---|
| 1 | W3-06a (running) | W3-00 | `crates/dardanus-workspace/` (new), `dardanus-core/src/workspace.rs`, `src-tauri/src/{workspace,fsproto}.rs`, `tauri.conf.json` | none of the IDE lanes |
| 2 | W3-13 | now (W2-00b merged) | `AppShell.svelte`, `components/layout/*`, `stores/ui.svelte.ts`, `lib/keys.ts`, `lib/workspace/{ports,ipc}.ts` | none (UI only, disjoint from W3-06a) |
| 3 | W3-14 | W3-06a + W3-13 | `dardanus-workspace/src/{write,ops}.rs`, the workspace command file, `lib/workspace/*`, `components/workspace/*`, `package.json` | `ipc/acl_commands.rs`; the crate's `lib.rs` `mod` lines |
| 3' | W3-15 | W3-13 | `src-tauri/src/shells.rs`, `lib/terminal/*`, `components/terminal/*` | `ipc/acl_commands.rs`; `package.json` (xterm addons) |
| 3'' | W4-05 Rust half | W3-06a | `dardanus-workspace/src/{index,search}.rs` | the crate's `lib.rs` `mod` lines |
| 4 | W4-05 UI half | W3-14 | `components/workspace/{QuickOpen,SearchPanel}.svelte`, the Search side view, the composer `@` source | `ChatComposer.svelte` (one line, through the slot) |
| 4' | W3-06b | W3-13 (soft W3-14) | `components/workspace/viewers/*`, `components/chat/rows/*`, `ChatComposer.svelte`, `lib/markdown.ts` | `ChatComposer.svelte` with W4-05 |
| 4'' | W4-04 | W3-14 | `crates/dardanus-git/`, `src-tauri/src/git.rs`, `components/git/*` | `deny.toml` only if `gix` needs it |
| 5 | W4-03 | W3-14 (soft W4-04 for local history) | `lib/workspace/attribution.ts`, `components/workspace/{MergeEditor,ReviewTab}.svelte`, cards, fake-claude file writes | `components/workspace/CodeEditor.svelte` (marks extension; owner W3-14) |
| 5' | W4-10 | W3-14 | `crates/dardanus-lsp/`, `crates/fake-lsp/`, `src-tauri/src/lsp.rs`, `components/workspace/lsp/*`, Problems | `Cargo.toml` members; `CodeEditor.svelte` (extension slot) |
| 5'' | W4-11 | W3-15 | `dardanus-workspace/src/tasks/`, `src-tauri/src/tasks.rs`, `components/workspace/run/*` | Problems panel (W4-10 owns it; W4-11 adds a source) |
| 6 | W4-02 | W3-14 + W3-06b | `components/workspace/{groups,settings}/*`, drafts in the crate, settings section | `CodeEditor.svelte`, `package.json` |
| 6' | W4-01 | W3-06b (as planned) | `apps/desktop/src-viewers/`, `src-tauri/src/viewproto.rs`, `tauri.conf.json` | `tauri.conf.json` serial after W3-06a |
| 6'' | W5-05a | W3-06a + W3-06b | `dardanus-workspace/src/preview/`, Rust-backed viewers | the crate's `lib.rs` `mod` lines |
| 7 | W5-04, W5-05b | W4-01 | `src-viewers/` pages (one page per WP) | `src-viewers/package.json` |
| 8 | W5-09 | W5-05b + W3-14 | `components/workspace/notebook/*` | none |
| 8' | W5-08 | W4-04 | `dardanus-git/src/{remote,stash}.rs` | `components/git/*` (owner W4-04) |
| 9 | W5-06 | W4-10 + W5-01 | SDK MCP plumbing | `structured/interactions.rs` (W5-01's rules) |
| 10 | W6-06 | W4-10 + W4-11 | `debug.rs`, `components/workspace/debug/*` | `dardanus-lsp` framing |

`CodeEditor.svelte` is the one real hotspot inside the IDE track. W3-14 should expose an extension registry, `EDITOR_EXTENSIONS`: a list of compartments that each WP adds to with one line. W4-02, W4-03, W4-04 (gutter), W4-10 and W5-09 then never edit the component itself.

### 4.3 Updates to roadmap §2.2 (hotspots)

| Hotspot | New rule |
|---|---|
| `components/AppShell.svelte` | Only W3-13 edits it. W3-06b, W3-11 (status bar), W4-02, W4-08b and W6-02 register into W3-13's registries. |
| `stores/ui.svelte.ts` (`CENTER_TAB_KINDS`, `SIDE_VIEWS`, `BOTTOM_PANELS`) | One registration line per WP. |
| The workspace command module in `src-tauri/src/` | Per-area files: `workspace/{fs,ops,search,preview,tasks}.rs`. If W3-06a lands a single `workspace.rs`, W3-14 splits it in its first commit. |
| `crates/dardanus-workspace/src/lib.rs` | `mod` lines only; conflicts are line-level. |
| `components/workspace/CodeEditor.svelte` | W3-14 owns it. Later WPs add to `EDITOR_EXTENSIONS`. |
| `Cargo.toml` (`members`, `rust-version`) | Members are line-level (W4-10, W6-06). `rust-version` changes only by ADR (W5-05a, W4-04). |
| `apps/desktop/package.json`, `pnpm-lock.yaml` | As today: the lock is regenerated at merge. The licence list does not change (§2.12). |
| Settings sections | W3-15 (Terminal), W4-02 (Editor), W4-10 (Languages), each through `SETTINGS_SECTIONS`. |
| `tauri.conf.json` CSP | Unchanged order: W3-00, W3-06a, W4-01, W4-08a. W3-13 … W4-11 need no CSP change, since LSP and terminal bytes come over IPC channels. |

### 4.4 Merge order (IDE track)

W3-06a, W3-13, W3-14, then:
- W3-15 whenever it is done after W3-13;
- W3-06b, after W3-01a as planned;
- W4-05, W4-04, W4-03, W4-10, W4-02, W4-11, W4-01, W5-05a;
- W5-04, then W5-05b, then W5-09;
- W5-08;
- W5-06, after W5-01;
- W6-06.

The non-IDE packages keep their own order. W4-08b's tab-kind registration rebases on W3-13 instead of W4-02.

## 5. Decisions that need the user

| # | Question | Proposed default |
|---|---|---|
| U1 | **Editor engine.** L8 picked CodeMirror 6 and does not plan Monaco. Does "a full IDE" change that? | **Keep CodeMirror 6.** It measured within budget: 5 MB with highlighting, 21 MB plain (S-IDE-2), core 156 KB gz. Monaco needs 2.4-3.7 MB of editor chunks plus a 6.6 MB TypeScript worker (ide §3.1). Monaco's built-in IntelliSense covers only TS, JS, CSS, HTML and JSON; every other language needs a language server either way, which W4-10 brings to CodeMirror. Reconsider only if TypeScript IntelliSense with no installed tooling becomes a must. |
| U2 | **Language servers:** detect installed ones, or ship them? | **Detect, never download or bundle.** For a missing server, Settings › Languages shows the install command for the user to run. Shipping would mean: bundling Node for the Node-based servers; a licence review per server (JDT LS is EPL, a guess); supply-chain updates; and Dardanus making network requests (C12). |
| U3 | **Terminal panel.** On 2026-11-22 you chose "no terminal in the UI" for chats. May Dardanus offer shell terminals for your own commands? | **Yes:** available from Ctrl+` and the View menu, hidden at start, never used for chats. Input comes only from your keys and pastes. |
| U4 | **Layout.** Add an IDE layout (activity rail with Explorer, Search, Git and Run; editor groups in the centre; the chat docked on the right; a bottom panel) next to today's chat-first layout? | **Yes.** Chat-first stays the default. The first time you open the Explorer, the project switches to the IDE layout and remembers it; one click switches back. |
| U5 | **LGPL decoders for more formats:** OCCT (`occt-import-js`) for STEP and IGES, `rawler` for camera RAW, libheif for HEIC. Each would ship as a separate, replaceable library with its notice and an ADR exception to §12.4. | **No for now** (L12). STEP and IGES go through your FreeCAD; RAW and HEIC through Windows codecs. Ask again per format if those routes fall short. |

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
- `dardanus-pty`'s contract: `PtySession::spawn` with an absolute program, an explicit environment block and a kill-on-close job.
- `src-tauri/src/terminals.rs` streams raw bytes over a `Channel` (`InvokeResponseBody::Raw`), today only for sign-in consoles.
- `apps/desktop/package.json` pins `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0 and `@xterm/addon-unicode11` 0.9.0.
- `stores/ui.svelte.ts` holds the `ViewEntry` registries `SETTINGS_SECTIONS` and `PANEL_TABS`.
- `crates/dardanus-git` runs git with `GIT_TERMINAL_PROMPT=0` and stdin closed (worktrees.md).
- The `w3-06a` worktree had no commits beyond `80fa1a4` when this was written.
