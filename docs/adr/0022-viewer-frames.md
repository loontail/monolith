---
status: accepted
date: 2026-11-24
decision-makers: lead agent (roadmap L10, L12 and the W4-01 scope, under the user's standing delegation of 2026-11-22); the user may override them
---

# Viewer frames and the CSP split

## Context and Problem Statement

PDF and HTML files come from repositories and agents, and their parsers are large: pdf.js had a script-execution bug (CVE-2024-4367). The main webview holds every Monolith command, so neither may be parsed there (brief §9.2, ide I7, I8). Spike S-IDE-1 showed that the frame design of ide §5.4 does not hold on Windows as written: wry adds Tauri's scripts to every frame, so `__TAURI_INTERNALS__` and the invoke key are in every frame, and Tauri counts every host it serves as a custom protocol as a local IPC origin. This ADR records where risky formats are shown, what stops a viewer that is taken over, and how the next formats (W5-04, W5-05b) join. Threat model rows: ADR 0003 T17, T18, T22, T24.

## Decision Drivers

* A taken-over viewer gets no command, no file beyond the one it was given, and no network.
* The main webview keeps `script-src 'self'` without wasm and `connect-src` without any http origin but the IPC (L10).
* C4: nothing a document does opens, sends or runs anything; a link needs the user's click in the link dialog.
* The rules must hold in the user's daily app, which is a `tauri dev` build.
* Licences: no GPL fonts (L12); bundled files reviewed by hand (brief §12.4).

## Considered Options

* A. A second Tauri custom protocol for the pages (ide §5.4).
* B. A host Tauri does not know, answered by our own WebView2 `WebResourceRequested` handler (chosen; spike-ide recommendation 1).
* C. A separate webview per viewer.
* D. Parse in Rust and send pictures.

## Decision Outcome

Chosen option: B.

### The origin

`http://monolith-view.localhost`, answered on the main webview only: `src-tauri/src/viewproto.rs` says what is served, `window.rs` holds the WebView2 calls (docs/design/portability.md §2), for every request source kind (frames, dedicated, shared and service workers). Tauri lists no such protocol, so `Webview::is_local_url` calls its IPC remote, and the ACL refuses it: no capability lists `remote` URLs. The handler needs `ICoreWebView2_22`; without it, or without the embedded pages, `viewer_status` says so and the UI makes no frame, because the host would then resolve to 127.0.0.1.

It serves only the files build.rs embedded from `apps/desktop/src-viewers/dist/`, each page in its own folder (`pdf/`, `html/`, `model/`). GET and HEAD only; service worker scripts are refused; every claimed address gets an answer, a 404 at worst.

### The policies

Each folder has its own CSP, sent on **every** response, because a dedicated worker takes its policy from its own script response (S-IDE-1 2.4).

| | PDF | HTML | 3D (W5-04) |
|---|---|---|---|
| `script-src` | its folder, `'wasm-unsafe-eval'` | its folder | its folder, `'wasm-unsafe-eval'` |
| `worker-src` | its folder | `'none'` | its folder (no `blob:`) |
| `connect-src` | its folder, `http://monolith-fs.localhost/c/` | `'none'` | its folder, `http://monolith-fs.localhost/c/` |
| `img-src`, `font-src` | its folder, `blob:`, `data:` | `blob:`, `data:` | `'none'` |
| `frame-src` | `'none'` | `'none'` (by `default-src`) | `'none'` |
| `frame-ancestors` | the app origins (and the dev server in `tauri dev`) | same | same |

Two deviations from ide §5.4 and spike-ide recommendation 5:

* **Sources are the page's own folder, never `'self'`.** CSP's `'self'` also matches `ws:`, `wss:` and `https:` on the same host. WebView2 does not intercept those, so they would reach whatever listens on 127.0.0.1. `http:` sources still match `https:`, so the handler also answers `https://monolith-view.localhost` and `https://monolith-fs.localhost` with a bare 404.
* **`connect-src` names its own folder instead of `'none'`** on the PDF page, because pdf.js fetches its wasm, cmaps and fonts.

The main CSP gains exactly one source: `frame-src http://monolith-view.localhost`.

### Navigation

A `FrameNavigationStarting` handler cancels every frame navigation that is not to the viewer origin, `about:blank` or `about:srcdoc`. The main CSP's `frame-src` says the same in builds with embedded assets. The handler was added because `tauri dev` loads the Vite server directly and Tauri applies no CSP there, so the user's daily app, a dev build, had no page CSP at all; since SEC-01 the Vite server sends the shipped one (`scripts/lib/dev-csp.mjs`), and the handler stays as the second layer. A later frame of another origin has to be added to both.

### The frames

`<iframe sandbox="allow-scripts allow-same-origin">`. An opaque origin could not start pdf.js's worker (S-IDE-1 2.4), and the view origin differs from the app's. All frames sit in one host over the centre and are placed over their tab's slot, since an iframe that moves in the DOM reloads. A hidden tab's frame keeps its document; at most 4 PDF, 6 HTML and 3 3D frames live, the least recently used hidden one goes first. A frame whose document did not show is never reused.

### Messages

`src/lib/viewers/protocol.ts`, bundled into both sides: `v: 1`, source window and origin checked, every field parsed with caps, anything else dropped. Bytes are transferred, never copied. A PDF above 64 MiB gets a capability URL for that one file, revoked with the tab. The parent shows only numbers and known states a frame reports. A link message opens the link dialog, one at a time, and never for the app's own hosts. A resource request is a read of an image, style sheet or font in the document's own root, through the guard, at most 256 per document and 64 MiB in all. For a 3D model it is a buffer, a material file or a texture instead, at most 256 per model, 256 MiB each and 512 MiB in all.

### PDF

`pdfjs-dist` 6.5.438, pinned, Apache-2.0. pdf.js 6 removed `isEvalSupported` with the code it guarded: its build holds no `eval` and no `new Function`, which `verifyDist` checks on every build. The option is still passed, for a version that brings it back, and the page's CSP blocks eval regardless. XFA is off; no scripting manager is created and QuickJS is not shipped, so PDF JavaScript never runs. Without the Liberation fonts pdf.js uses the system's for Helvetica and Arial. The bundled files and licences are in `apps/desktop/src-viewers/THIRD-PARTY.md`.

### Static HTML

Three layers, each enough alone to stop scripts:

1. the page parses the document inertly (`DOMParser`) and removes scripts, handlers, frames, plugins, `<base>`, every `http-equiv` and every remote address;
2. the result shows in a nested frame with `sandbox=""`;
3. that frame inherits the page's CSP and adds its own.

Relative images, style sheets and fonts are inlined as `data:` addresses. `@import` and root-relative addresses are not followed, and links keep their text with the address as a tooltip. Pages with scripts are the browser pane's (W4-08b).

### EPUB chapters and notebook HTML outputs (W5-05)

Both use the `html` page as it is. A chapter is rebuilt as HTML in Rust first (an allow list of elements and attributes, no scripts, handlers, frames, forms or remote addresses), and its resource requests are answered from the book, through the core, by the type of their first bytes. A notebook's HTML output shows on a click, and every resource it asks for gets nothing.

### 3D models (W5-04)

`three` 0.187.0 and `fflate` 0.8.3, pinned, MIT. The page owns the canvas and the pointer; **everything that touches the file runs in one dedicated worker per opened file**, with an `OffscreenCanvas`: reading, parsing, checking and drawing. A parser that loops or a file that exhausts memory costs that worker. The page stays free, ends the worker after a limit that grows with the file (30 s to 3 min), and says so; the tab has its own, slightly longer limit for a renderer that died.

* **Counts are claims.** Each format is checked before its loader allocates or loops for it: glTF's whole JSON (ranges, counts, the node tree, instances, overlapping views), STL, PLY and OBJ headers and lines, FBX records, 3MF components. Inflating has caps (256 MiB a part, 512 MiB a file); three's own `fflate` is mapped to the capped one. After parsing, the geometry itself is checked: bad indices and coordinates are left out and counted, the bounds come from what is left.
* **Caps** (`model/limits.ts`): 5 million triangles and 10 million points drawn, instances included; 15 million vertices; 20,000 draw calls; 256 textures, 8192 a side, 2^27 pixels in all, by their headers; text formats 256 MiB. The tab asks above 200 MB and refuses above 1 GB, before anything is read.
* **The graphics card.** A small file can draw a million full-size layers; one such frame holds the card for seconds, and Windows resets it, for every window. So a model's first frame is tiny, its time on the card is measured with a fence, and the size grows only while the next step is predicted to stay under 250 ms. No frame is submitted before the last one is done; a slow view gets coarser pixels (`model/pacer.ts`).
* **No fetches.** Loaders get their buffers and textures handed to them; a reference is data inside the file, a path beside it that the parent reads, or it is listed as not used. `img-src 'none'`: textures are decoded from bytes.
* **No code from text.** The Emscripten wrapper of Basis Universal builds functions from strings, which `'wasm-unsafe-eval'` does not allow. The build replaces those two places with closures (`scripts/vendor.mjs`, `licences/CHANGES-basis.txt`); it fails when the file changes. Draco and KTX2 are decoded in the model's worker, since three's loaders make workers from blobs.
* **Names** of textures that were not used come from the file, so the page lists them itself, as text; the parent gets their number.
* **STEP, IGES, BREP** are never parsed here (OCCT is LGPL, U5). The core looks for an installed FreeCAD in its installer's folders, read-only, and starts it with the file on the user's click (`external/freecad.rs`).

### Adding a viewer

A folder in `src-viewers/`, a `Page` with its policy in `viewproto.rs`, the page id in `protocol.ts`, the reviewed file list in `scripts/assets.mjs` and `THIRD-PARTY.md`, and a section in the frame probe.

### Consequences

* Good, because a taken-over viewer has no IPC transport (CSP), no permission if it gets one (ACL), nowhere to go (navigation) and one file.
* Good, because the rules hold in `tauri dev` too: the frames' CSP, the ACL and the navigation handler do not depend on the page's CSP.
* Bad, because the safety of the origin rests on `is_local_url` (T24). The gate has a mock-runtime test, and a test that fails when Cargo.lock's Tauri stack differs from the last recorded live probe.
* Bad, because with the frame's CSP switched off, the ACL-exempt channel fetch still answers (T17); only the CSP keeps a frame from it.
* Bad, because the viewers' build must run before a build that should have them. `tauri dev` and `tauri build` do it; a plain `cargo build` embeds whatever is in `dist/`.
* Neutral: the handler runs on the UI thread, from memory. It is Windows-only: elsewhere `install_viewer_handler` returns `Unsupported`, `viewer_status` says `noHandler`, and the UI offers the file's own app (ADR 0019, "refuse, never approximate").

### Confirmation

* `src/viewproto/tests.rs`: the policies, the headers on every answer, only bundled files, methods, service workers, sinks, frame navigation, the main CSP, the embedded files, the probe record.
* `src/ipc/acl.rs` `viewer_frames_get_nothing_even_with_the_invoke_key`: every app and core command from the viewer origin, with the real key, on the app built with its real protocols; `monolith-fs` is the control.
* `src/lib/viewers/*.test.ts`, `src-viewers/**/*.test.ts`: the schema, the pool, the document lifecycle, the reads, the HTML preparation, the bundled files.
* `src-viewers/model/*.test.ts`: one generated model of each format, hostile ones, the wasm decoders with `Function` disabled.
* `scripts/frame-probe.mjs`: hostile content in the real frames, recorded in `src/viewproto/frame-probe.json`. Run it on a debug build with embedded assets (`pnpm -C apps/desktop tauri build --debug --no-bundle`) after every Tauri, wry or webview2-com upgrade.

## Pros and Cons of the Options

### A. A Tauri custom protocol

* Good, because it is off the UI thread and has a label check.
* Bad, because its host is a local IPC origin: one response without the CSP gives a frame every command (S-IDE-1 2.2).

### B. Our own handler

* Good, because IPC is refused by the ACL even without any CSP.
* Bad, because it rests on Tauri's classification and needs the live probe.

### C. A webview per viewer

* Good, because it needs no frame.
* Bad, because each has its own controller, focus and z-order over the UI, and gets Tauri's scripts too.

### D. Pictures from Rust

* Good, because nothing is parsed in the browser.
* Bad, because there is no text layer, search or selection, and a native PDF parser is a bigger risk than a sandboxed one.
