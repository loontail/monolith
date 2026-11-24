---
status: accepted
date: 2026-11-24
decision-makers: the user (U1, 2026-11-24: CodeMirror 6, L8 stands); the lead agent and W3-14 for the details below
---

# Editor engine: CodeMirror 6 for every code surface

## Context and Problem Statement

The user wants Dardanus to become a full code editor, so that no other IDE is needed (docs/design/ide-program.md, 2026-11-24). W3-14 is the first usable editor: file tabs beside the chat, editing, save, and reload when an agent changes a file. The engine choice was L8 in the discovery roadmap; the user confirmed it as U1. This ADR records the engine, how it is loaded and bounded, and the diff engine. It moves here from W4-02, as ide-program §3.4 asks.

## Decision Drivers

* Size and start-up: the editor shares the main webview with the chats (brief §11).
* Large files: agents write logs and generated files; S-IDE-2 measured 5 MB with highlighting and 21 MB plain.
* CSP: no `eval`, no wasm and no workers in the main webview (ADR 0003, ADR 0012).
* Licences: brief §12.4's allow list, no LGPL exceptions (U5).
* Many languages: highlighting for every common one now, language servers later (W4-10, W4-12).
* One engine for files, diffs and merges.

## Considered Options

* A. CodeMirror 6 (chosen; L8, U1).
* B. Monaco.
* C. Monaco with the VS Code API layer (`@codingame/monaco-vscode-api`).

## Decision Outcome

Chosen option: A, CodeMirror 6. The core is 156 KB gzipped against Monaco's 2.4-3.7 MB of editor chunks plus a 6.6 MB TypeScript worker. Monaco's built-in IntelliSense covers TS, JS, CSS, HTML and JSON only, while W4-10 brings language servers to every language. CodeMirror needs no eval, wasm or workers. Option C adds 56 MB unpacked and VS Code's workbench services.

### Packages (pinned exactly, MIT)

`@codemirror/view` 6.43.15, `state` 6.7.6, `language` 6.13.1, `language-data` 6.5.2, `legacy-modes` 6.5.5, `search` 6.7.2, `commands` 6.11.1, `autocomplete` 6.20.4, `merge` 6.12.3, `@lezer/highlight` 1.2.5 and `@replit/codemirror-indentation-markers` 6.5.3. `language-data`'s own `lang-*` dependencies come through the lock file. `@pierre/diffs` (brief §7) is dropped: CodeMirror's merge serves file diffs and conflict merges, and the chat keeps its text `DiffView`.

### Loading

* The editor is its own chunk, loaded the first time a file tab shows (`EditorTab.svelte` imports `EditorPane.svelte`). Each language is a further chunk, loaded by `language-data` when a file of that language opens.
* The main chunk carries only the open-files store, the Files tree and the tab-strip marks (docs/perf/editor-w3-14-2026-11-24.md has the sizes).
* The text crosses IPC as a raw body (`fs_open_text`: a length-prefixed JSON header, then UTF-8), not as JSON. In a debug build the JSON path costs about 30 ms per MB; the raw path opens a 5 MB file in about 62 ms.

### Size bands (spike-ide recs 16-17)

| File | Editor |
|---|---|
| up to 5 MB | full: highlighting, folding, bracket matching, auto-close, indent guides, word completion |
| over 5 MB, or a line over 128 KiB | plain: none of those, no wrapping |
| over 20 MB | not opened; a placeholder offers the default app and Explorer (W3-06b's large-text viewer joins later) |

### CSP (spike-ide rec 19)

CodeMirror's styles go through style-mod, which inserts `<style>` elements without a nonce. Tauri adds a nonce to `style-src` when the served HTML has an inline `<style>`, and a nonce turns `'unsafe-inline'` off. The page has none today. The editor reads the page's style nonce when there is one and passes it as `EditorView.cspNonce`. Each view checks that its scroller computes `overflow-x: auto` and marks itself `data-csp-styles="broken"` otherwise. ui-snapshot fails a capture where an editor's styles did not apply.

### Extension registry

`EDITOR_EXTENSIONS` (`lib/workspace/editor/setup.ts`) lists extensions, each in its own compartment. W4-02 (settings, keymaps, the overview ruler), W4-03 (attribution, review marks), W4-04 (the git gutter), W4-10 (language servers) and W5-09 add one line there; `CodeEditor.svelte` stays W3-14's.

### Consequences

* Good, because the main chunk stays small and a 5 MB file opens in about 62 ms in the dev build.
* Good, because one engine serves files, Compare and later diffs and merges.
* Good, because 21 official language packages and 103 legacy modes cover the common languages without a server.
* Bad, because Zig, Nix, HCL, GraphQL, Elixir, Astro, Makefile, batch and WGSL have no highlighting yet (W4-02's sub-task).
* Bad, because CodeMirror has one main maintainer; the packages are pinned and the registry keeps our code in one place.
* Neutral: the theme uses the app's tokens and the chat's `syn-*` classes, so it follows the app's dark and light themes; W4-02 adds more.

### Confirmation

* `lib/workspace/{eol,reload,buffer,autosave,tree}.test.ts` (vitest).
* `scripts/ui-snapshot.mjs`: the `.cm-scroller` check on every capture, and `live-editor`.
* docs/perf/editor-w3-14-2026-11-24.md: open and typing numbers in the dev build.

## Pros and Cons of the Options

### A. CodeMirror 6

* Good, because of size, large-file behaviour, the CSP fit and `@codemirror/merge`.
* Bad, because language intelligence needs servers (W4-10).

### B. Monaco

* Good, because of built-in IntelliSense for five languages and a familiar look.
* Bad, because of its size, its TypeScript worker, and a global model registry that is hard to run many times.

### C. Monaco with the VS Code API

* Good, because of VS Code's services and TextMate grammars.
* Bad, because of its size, and TextMate needs `'wasm-unsafe-eval'` in the main webview.
