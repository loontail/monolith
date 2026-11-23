# Spikes S-IDE-1 and S-IDE-2: results (W2-14, 2026-11-24)

Measurements for W3-06a (workspace service, file protocol, watcher), W4-01 (viewer frames)
and W4-02 (editor), as planned in [ide.md](ide.md) §10.1 and [roadmap.md](roadmap.md) W2-14.
Code and how to run it: [spikes/ide-fs/](../../../spikes/ide-fs/README.md). Every number below
comes from that spike on the machine described next. Raw result files stayed in the scratch
folder; nothing here comes from user data.

## Environment

| | |
|---|---|
| OS, hardware | Windows 11 Pro 10.0.26200; AMD Ryzen 7 9800X3D (8 cores, 16 threads); 62 GB RAM; display at 164 Hz, so one frame is 6.1 ms (16.7 ms at 60 Hz) |
| **WebView2** | Evergreen Runtime **157.0.4341.60** (`webview_version()` and the EdgeUpdate `pv` value agree); Chromium 157.0.8103.80 (`userAgentData` full version list) |
| Tauri stack | tauri 2.12.7, tauri-runtime-wry 2.12.5, wry 0.57.3, webview2-com 0.39.1 (the versions of `apps/desktop`) |
| **notify** | **notify 9.0.0**, notify-debouncer-full 0.8.0, notify-types 2.3.1 |
| Editor | @codemirror/view 6.43.15, state 6.7.6, language 6.13.1, lang-javascript 6.2.5, commands 6.11.1, search 6.7.2, merge 6.12.3 (all MIT, pinned exactly) |
| Tooling | Rust 1.95.0, Node 24.16.0, esbuild 0.28.2 (MIT); mp4-muxer 5.2.2 (MIT; deprecated upstream for Mediabunny, used only to make the test video) |
| Builds | the app in a debug build (page timings run in WebView2 and do not depend on it; fs handler times are upper bounds); `watch_probe` in release |
| Noise | other agents built in parallel worktrees during the runs |

Method notes:
- `scripts/drive.mjs` drives the app over CDP on 127.0.0.1:9339. Keys reach CodeMirror as CDP
  `Input.dispatchKeyEvent` events, so they are real DOM input events, but they skip the OS
  input path.
- A frame check counts as refused only when nothing reached Rust. The shell records every
  call to a `spike_ping` command and logs every protocol request with its webview label.
- The test video (`big.mp4`, 120 s, 1280x720 H.264 at 24 Mbit/s, 307.9 MB, moov at the end)
  was encoded in the page with WebCodecs (hardware encoder, 7.5 s). Each frame draws its
  index as 16 blocks, so after a seek the decoded frame is checked against the target time.

## Summary

1. **The frame design in ide §5.4 does not hold on Windows as written.**
   - `__TAURI_INTERNALS__`, with a working `invoke`, is injected into every frame.
   - Tauri also treats IPC from any host it serves as a custom protocol as Local.
   - The frame CSP is therefore the only barrier. A worker script served without that header
     ran an app command and a core plugin command, using the invoke key captured inside the
     frame.
   - Serving the viewer pages from a host Tauri does not register makes the same IPC Remote,
     and the ACL refuses it. That is the fix for W4-01 (rows 2.1 and 2.2).
2. **Frames run out of process** on WebView2 157 (row 2.3). A 100 MB ArrayBuffer crosses
   processes in about 62 ms each way (row 2.6).
3. **The `dardanus-fs` design works as written.** Range seeking, CORS for canvas and WebGL,
   the label check, tokens and caps all pass (rows 1.2 to 1.6). Two details change:
   - frames inside the main webview pass the label check;
   - suffix and multi-part ranges are preflighted.
4. **CodeMirror depends on `'unsafe-inline'` staying effective.** Its style-mod inserts a
   `<style>` element. If the served HTML has any inline `<style>`, Tauri adds a `style-src`
   nonce and the editor loses its base theme (row 3.9).
   - §3.3's size bands hold (rows 3.1 to 3.6).
   - A 1 MB line needs highlighting off, not a read-only viewer.
   - Reload by diff must use a bounded diff: the default config took 48 s in the worst case.
     It also needs a line and column fallback (rows 3.7 and 3.8).
5. **Watcher (rows 4.1-4.12).** notify 9's raw watcher takes the storms easily:
   - 47k paths during `pnpm install`, peaking at 8.9k/s; 44k during `cargo build`;
   - 11 % and 3 % of one core on average; 0.6 ms event latency; idle CPU about 0.

   The storms still overflow the 64 KiB buffer (1-2 rescans per install). After path
   filtering only 4-8 UI-relevant paths remain, so the batch window barely matters.

   notify-debouncer-full's Windows default cache (`FileIdMap`) should not be used:
   - it walks every root through junctions (5.2 s and +32 MB on the built clone);
   - it burns 63 % of a core during an install, and keeps going afterwards;
   - it fell behind and lost markers;
   - it slows `pnpm install` by about 30 %.

## Results

### S-IDE-1: the `dardanus-fs` protocol

| # | Check | Result | Evidence |
|---|---|---|---|
| 1.1 | WebView2 version | 157.0.4341.60 | `tauri::webview_version()`; EdgeUpdate client `pv`; UA full version list (Chromium 157.0.8103.80) |
| 1.2 | Range requests, `<video>` seeking on a big MP4 | **pass** | 307.9 MB file: `loadedmetadata` after 13.9 ms. Six seeks (60, 12, 108, 36, 90, 119.88 s) took 7.5-38.3 ms, and every one landed on the expected frame. 2 s of playback played 2.0 s. 57 requests, all 206, each part at most 1,048,576 B; 58.7 MB served of 307.9 MB. The first ranges were `bytes=0-` and then `bytes=307888128-` (the moov at the end). The handler took at most 0.7 ms per request. |
| 1.3 | CORS for canvas `getImageData` and WebGL `texImage2D` | **pass** | `<img crossorigin>` with `Access-Control-Allow-Origin: http://tauri.localhost`: 2D pixel `[255,0,0,255]`; WebGL2 texture read back `[0,255,0,255]`. The video needs `crossOrigin = "anonymous"` too, and then frames can be read (row 1.2 decoded them). Controls: without ACAO the image fails to load; without the attribute, both APIs throw `SecurityError` (tainted). |
| 1.4 | Webview-label check | **pass**, with a caveat | A second webview (`other`) holding a valid root token: its image and video requests got 404 (label `other`), image error, video error 4. **Caveat:** frames inside the main webview carry the label `main`. Every frame sub-request (pages, module scripts, worker scripts, wasm) was logged as `main`. The label check cannot tell a frame from the app. |
| 1.5 | Tokens | **pass** | Root token: 200. Wrong token: 404. Garbage token: 404. Capability URL: 200; after revoke: 404. `..%2F` traversal: 404. Missing file: 404. Whole body over 32 MiB: 413. `%2e%2e` never reaches the handler: Chromium resolves it first, and the request arrived as `/r/files/test.png` (404). |
| 1.6 | Methods, Range edge cases, headers | **pass**, with notes | CSP-bypassed `fetch` over CDP; statuses read from the Rust log: <ul><li>HEAD: 200, with or without `Content-Length`.</li><li>`bytes=0-99`: 206, 100 B. `bytes=-100`: 206, 100 B. `bytes=0-`: 206, 1 MiB. Past the end: 416. `bytes=0-1,5-6`: 206 (the first part only).</li><li>POST: 405.</li><li>An `X-Test` header: the preflight got 204 and the browser sent no GET.</li></ul> Suffix and multi-part ranges are not CORS-safelisted, so they were **preflighted** (OPTIONS 204, then GET). Media elements sent no preflight. Error responses carry no ACAO, so JS sees a network error. `Sec-Fetch-Dest` was **absent** from every request WebView2 handed to the handler, whatever the destination (video, image, frame, script, worker); `-Site` and `-Mode` were not logged. |
| 1.7 | Main page refuses wasm | **pass** | `WebAssembly.instantiate` throws `CompileError` (no `'wasm-unsafe-eval'`). Tauri adds three `sha256` hashes of its own init scripts to `script-src`. |

### S-IDE-1: `dardanus-view` frames

Frame variants:

| Variant | Origin | Sandbox | CSP |
|---|---|---|---|
| `view` | `http://dardanus-view.localhost`, a Tauri-registered custom protocol | `allow-scripts allow-same-origin` | frame CSP of ide §5.4 |
| `view2` | `http://dardanus-view2.localhost`, a WebView2 `WebResourceRequested` handler of our own; Tauri does not know the host | same | same |
| `view-nocsp` | as `view` | same | none (control) |
| `view-selfconnect` | as `view` | same | frame CSP with `connect-src 'self'` |
| `opaque` | as `view` | `allow-scripts` only | frame CSP |

In every variant, `probe.js` plays hostile content.

| # | Check | Result | Evidence |
|---|---|---|---|
| 2.1 | No `window.__TAURI_INTERNALS__` in the frame | **fail** | Present in every variant, with `invoke`, `ipc`, `postMessage`, `transformCallback` and `metadata` (window and webview `main`); also `isTauri`, `window.ipc` and `window.chrome.webview.postMessage`. Workers get none. **Cause:** wry 0.57.3 adds every init script with `AddScriptToExecuteOnDocumentCreated`. Its docs say "Windows: scripts are always added to subframes regardless of the `for_main_frame_only` option", and Tauri 2.12.7 relies on `for_main_frame_only: true` (`manager/webview.rs` `main_frame_script`). |
| 2.2 | Tauri IPC from the frame is refused | **fail for `view`; pass for `view2`** | **`view`:**<ul><li>With the frame CSP, the frame's own `invoke` got no answer: `connect-src 'none'` blocked the `fetch` to `ipc.localhost`, and the `postMessage` fallback, `window.ipc.postMessage` and `chrome.webview.postMessage` never reached Rust (WebView2 raises iframe messages on `CoreWebView2Frame`, which wry does not subscribe to).</li><li>The **invoke key was captured** by wrapping `window.fetch` before calling `invoke` (1 of 1).</li><li>A module worker whose script response carried **no CSP** POSTed to `http://ipc.localhost/spike_ping` with that key, and **the command ran in Rust** (Origin `http://dardanus-view.localhost`, webview `main`). `plugin:app\|version` answered `"0.0.0"`.</li><li>Without the frame CSP (`view-nocsp`), the plain `__TAURI_INTERNALS__.invoke` answered `"pong"`.</li><li>**Cause:** `Webview::is_local_url` counts `http://<registered scheme>.localhost` as Local, and Local requests pass app commands when the app has no ACL manifest (Dardanus has none) and get the main window's capabilities.</li></ul>**`view2`:** the same worker with the same key was refused: `spike_ping not allowed. Plugin not found` and `app.version not allowed on window "main"…`. Tauri classified it as Remote; no ping arrived. **`opaque`:** no ping (its http workers cannot even be built). |
| 2.3 | The frame runs out of process (Site Isolation) | **pass** | <ul><li>CDP `Target.getTargets` lists each frame (`view`, `view2`, `opaque`) as its own `iframe` target. `Page.getFrameTree` of the app page lists no child frames.</li><li>A 1.5 s busy loop in the frame left the parent's 4 ms timer with a largest gap of 5.9, 6.4 and 6.5 ms; the control (busy parent) gave 1500 ms.</li><li>A transferred 100 MB buffer moved 100 MB of private memory from the parent's renderer PID to another renderer PID.</li><li>Renderer count went from 3 to 4 (process reuse makes counts a weak signal).</li></ul> |
| 2.4 | Module scripts, workers and wasm under the frame CSP, `'wasm-unsafe-eval'` only there | **pass**, with three caveats | Static and dynamic `import` work; module, classic and blob workers run; `WebAssembly.instantiate` from bytes works in the frame and in every worker; `eval` and `new Function` are blocked; the main page refuses wasm (1.7). Caveats:<ul><li>`connect-src 'none'` blocks fetching a `.wasm` (`instantiateStreaming(fetch(…))` fails); `connect-src 'self'` allows it.</li><li>A dedicated worker takes its CSP from **its own script response**: served with the header it is restricted; served without, it may `eval`, `fetch` and call IPC (2.2). Blob workers inherit the frame's policy.</li><li>An opaque-origin frame (no `allow-same-origin`) cannot construct http workers (`SecurityError`), only blob workers, and needs ACAO for module scripts.</li></ul> |
| 2.5 | `frame-src` enforced on the frame's own navigations | **pass** | The frame set `location.href` itself, from both view origins:<ul><li>App origin, `dardanus-fs` origin, `http://127.0.0.1:9/` and a `data:` URL: blocked. Each raised a `frame-src` violation in the parent, and no request reached the fs handler.</li><li>The other view origin: allowed, because both are in the spike's `frame-src`.</li><li>`about:blank`: allowed (CSP does not cover it).</li></ul> Inside the frame: a nested frame is blocked by its own `frame-src 'none'`; `window.open` returns `null`; top navigation throws `SecurityError`; an fs image with a valid token is blocked by `img-src`. |
| 2.6 | 100 MB ArrayBuffer through `postMessage` | **pass** | Transferred, 3 rounds:<ul><li>parent to frame 61-64 ms; frame to parent 65-68 ms; round trip 126-131 ms;</li><li>the `postMessage` call itself 0.1 ms;</li><li>the parent's buffer detached; every 1 MiB sample intact.</li></ul> Not transferred (a copy): 145-148 ms, and the parent keeps its copy. 100 MB allocated in the frame reached the parent in 68 ms. `view2` measured the same (66 and 63 ms). Memory: the transfer is a cross-process copy, about 1.6 GB/s: +100 MB in the frame's renderer, −100 MB in the parent's. |

### S-IDE-2: CodeMirror 6

The documents were generated JavaScript:
- 50k lines, 5.27 MB;
- one 1 MiB line (minified style), and for calibration one 64 KiB and one 256 KiB line;
- 200k lines, 21.1 MB.

Each scenario was measured as follows:
- "JS" is `javascript()` plus highlighting, folding and bracket matching; "plain" has none of them.
- The page has the product CSP and no inline `<style>`.
- Typing is 60 CDP keys, 40 ms apart, measured from `keydown.timeStamp` to the next frame.
- The Event Timing column counts keydowns of 16 ms or more (8 ms granularity).
- Scrolling is 240 frames of 120 px each.

| # | Scenario | Open to first paint | Typing, key to next frame (p50 / p95 / max) | Event Timing keydowns ≥16 ms | Scroll frame (p95 / max) | Other |
|---|---|---|---|---|---|---|
| 3.1 | 50k lines / 5 MB, JS | 31-49 ms (state 8-15, view 16-23) | middle 6.7-7.4 / 25.7-26.4 / 33 ms; end 5.4-5.9 / 25.2 / 29 ms | 20-30 of 60 (24-40 ms) | 6.2 / 6.8 ms (no frame over 33 ms) | Parsed 2 % of the file after 2 s idle (viewport plus about 100k characters). After a jump anywhere, highlighting is ready in 6-14 ms (the skipping parser). Renderer +36 MB. |
| 3.2 | 50k lines / 5 MB, plain | 6-7 ms | 4.0-4.6 / 6.7-6.9 / 7.3 ms | 0 | 6.2 / 6.2 ms | Jumps 5-8 ms. Renderer +7-9 MB. |
| 3.3 | 200k lines / 21 MB, plain | 11-12 ms | 4.1-4.2 / 6.6-6.9 / 7.0 ms | 0 | 6.2 / 6.3 ms | Jumps 5-8 ms. Renderer +5-7 MB beyond the string. |
| 3.4 | 200k lines / 21 MB, JS | 40 ms | 23.2-23.3 / 24.7-24.9 / 29 ms | 60 of 60 (24-32 ms) | 6.2 / 6.2 ms | Highlight cost grows with size: every key costs about 4 frames at 164 Hz. Renderer +39 MB. |
| 3.5 | one 1 MiB line, JS | 8-11 ms paint, then **4 long tasks of 59-100 ms** (359-390 ms busy, three runs) | middle 6.5-7.4 / 7.8-9.1 / 11 ms; end 6.4-10.8 / 7.9-17.9 / 22 ms | 13-21 (middle), 12-57 (end) of 60 | 8.6-9.0 / 9.7-10.1 ms (horizontal) | The viewport is the whole line (1,048,576 characters), so it is parsed whole. Renderer +34-35 MB. |
| 3.6 | one 1 MiB line, plain (no wrap / wrap) | 2.6-3.3 ms / 126-154 ms (**one long task of 122-150 ms** to lay out the wrapped line) | 4.1-4.2 / 6.5-6.9 / 7 ms; wrapped 5.3-5.6 / 7.1-9.1 / 10.5 ms | 1; wrapped 2-7 | 6.5-6.6 / 6.9-7.4 ms (horizontal); wrapped 9.3 / 12.3-12.9 ms | Renderer +11-15 MB (one wrapped run +46 MB). |

Long-line calibration (one run each, typing as above):

| # | Scenario | Open to first paint | Typing (p50 / p95 / max) | Event Timing keydowns ≥16 ms | Horizontal scroll frame (p95 / max) | Other |
|---|---|---|---|---|---|---|
| 3.10 | one 64 KiB line, JS | 23 ms, **no long task** | middle 6.8 / 10.2 / 15 ms; end 4.6 / 6.7 / 7.1 ms | 17 (middle), 0 (end) of 60 | 8.8 / 9.7 ms | |
| 3.11 | one 256 KiB line, JS | 7.8 ms paint, then **one 91 ms long task** | middle 6.0 / 7.8 / 8.7 ms; end 4.9 / 7.2 / 7.2 ms | 9 and 4 of 60 | 8.7 / 9.4 ms | Parsing a fully visible line costs about 0.35 ms per KiB at open (256 KiB: 91 ms; 1 MiB: 359-390 ms). |

A synthetic `view.dispatch` of one insertion costs 1.4-1.6 ms (p50) with JS at 5 MB and
0.3-0.4 ms plain. Most of the key latency in 3.1 and 3.4 is therefore input handling and highlighting
work inside the same frame, not the transaction itself.

Reload by diff, 50k lines / 5 MB. The outside change:
- inserts 10 lines at line 100;
- edits line 30000;
- deletes lines 45000-45004;
- appends a line.

Before the reload, the editor (focused) has a cursor at 40002:10 and a range at 40003:2-20,
with line 39992 at the top. The worst case re-indents every line.

| # | Strategy | Time (JS / plain) | Cursor and range | Scroll |
|---|---|---|---|---|
| 3.7a | `@codemirror/merge` `diff()`, default config: 4 changes, one transaction | diff 8.5-11 ms; dispatch 24-28 ms / 0.5-2 ms; to paint 34-41 / 11-15 ms | **kept** (40012:10, 40013:2-20) | **kept** (top +10 lines, anchored) |
| 3.7b | `diff()` with `{scanLimit: 500, timeout: 100}` (merge views default to `scanLimit: 500`) | same as 3.7a | kept | kept |
| 3.7c | prefix/suffix trim: one change of 5.26 M characters | 0.2 ms + dispatch 27 / 3 ms | **lost** (the cursor jumps to line 100; the range now spans lines 100-50006) | lost (top 99) |
| 3.7d | whole-document replace | 31-33 / 6.5-7.3 ms | **lost** (line 1) | lost (line 1) |
| 3.8a | every line changed, default `diff()` | **48,127 ms** (55,591 changes), JS | exact (columns +2) | — |
| 3.8b | every line changed, bounded `diff()` | 7-8 ms, but **one crude change** | lost (line 1) | lost |
| 3.8c | every line changed, bounded `diff()` plus a line/column fallback when the result is crude (at most 2 changes spanning over half the file) | 10-36 ms | kept by line and column | within 1 line |

All runs used `addToHistory: false` and `userEvent: "reload.external"`; the document matched
the new text every time.

| # | Check | Result | Evidence |
|---|---|---|---|
| 3.9 | CodeMirror styles under the Tauri CSP | **conditional** | style-mod 4.1.5 uses `adoptedStyleSheets` only inside shadow roots (`if (!root.head && root.adoptedStyleSheets …)`); in a document it inserts a `<style>` without a nonce. Tauri 2.12.7 (`manager/mod.rs` `replace_csp_nonce`) adds `'nonce-…'` to `style-src` when the served HTML contains an inline `<style>` element, and a nonce turns `'unsafe-inline'` off. With an inline `<style>` in the spike's page: a `style-src-elem` violation, and `.cm-scroller` computed `overflow-x: visible`, so the editor grew to its full 2,064,450 px height with no scroller of its own. After moving the page's CSS to a file: `overflow-x: auto` and all numbers above. `apps/desktop/src/app.html` has no `<style>` element today (only a `style` attribute), so the product is in the working state. |

### S-IDE-2: `notify` 9 watcher

Setup:
- `scripts/watch-run.ps1` clones the repository (`git clone --no-hardlinks`) into scratch.
- Three `watch_probe` processes (release build) watch the clone, each with one recursive
  `ReadDirectoryChangesW` watch through notify's `RecommendedWatcher`:
  - **raw**: notify alone;
  - **NoCache**: notify-debouncer-full, 100 ms timeout, `NoCache`;
  - **FileIdMap**: notify-debouncer-full, 100 ms timeout, `FileIdMap`, the crate's
    `RecommendedCache` on Windows.
- While they watch, the clone runs `pnpm install --frozen-lockfile` (a fresh store in scratch)
  and then `cargo build --workspace` (debug, warm registry), with idle phases around them.
- Paths are bucketed by where they fall:
  - `src`: everything else, the UI-relevant part;
  - `target`;
  - `node_modules` (any component);
  - `.git/objects`, other `.git`;
  - generated folders (`.svelte-kit`, `build`, `dist`, `gen`).
- UI batches are simulated from 10 ms bins with a leading-edge throttle of W ms.
- CPU is the probe process's own kernel plus user time, as a share of one core.
- After the build, the clone held 27,405 files, 2,795 folders and 601 junctions (`node_modules`:
  18,749 files, 564 junctions; `target`: 5,388 files).
- Run 1 is complete. In run 2, `pnpm install` failed after 1.4 s (row 4.11), so run 2 repeats
  only the build phase. Phase windows are whole seconds, so the first second of the next
  phase can leak in.

| # | Check | Result | Evidence |
|---|---|---|---|
| 4.1 | Event volume, `pnpm install` | 47.0-47.5k paths in 26 s, **peak 8.7-8.9k paths/s** | 99.8 % under `node_modules`; 81 generated (`svelte-kit sync`); **4 in `src`**. |
| 4.2 | Event volume, `cargo build --workspace` | 43.9k paths in 69 s (run 1) and 75 s (run 2), **peak 2.55-2.77k paths/s** | 99.9 % under `target`; 16-19 generated (`src-tauri/gen`); **8 in `src`**. |
| 4.3 | Rescans (`Flag::Rescan`, the 64 KiB buffer overflowed) | **1-2 per watcher during `pnpm install`**; none during the build or idle | Run 1, pnpm: raw 1, NoCache 2, FileIdMap 2 (each process has its own buffer). Builds in both runs: 0. |
| 4.4 | UI batches per window W (50, 100, 250, 500, 1000 ms) | **After filtering, W hardly matters** | `src` only: pnpm gives 3 batches at every W (at most 2 paths each); cargo gives 2 (at most 7). Unfiltered at W = 100 ms: pnpm 232-234 batches of up to 993-1,382 paths; cargo 439-468 batches of up to 468-641 paths. Unfiltered at W = 1000 ms: 26 and 54 batches, of up to about 9k and 2.6k paths. |
| 4.5 | Watcher CPU (average / peak per second, share of one core) | raw is cheap; **FileIdMap is not** | pnpm: raw 10.6 % / 42 %; NoCache 19.6 % / 91 %; FileIdMap 62.6 % / 119 %, and then **74 % on average through the 20 idle seconds after the install** (it keeps walking new folders). Cargo: raw 2.0-2.9 % / 12.5 %; NoCache 5.1-5.2 % / 23-27 %; FileIdMap 13.2-13.5 % / 67 %. |
| 4.6 | Watcher memory (private bytes) | raw ≤ 1.1 MB; NoCache ≤ 2.5 MB; FileIdMap up to **36.9 MB** | FileIdMap reached 5.3 MB in run 2, which had no `node_modules`. |
| 4.7 | `watch()` start-up | raw and NoCache under 0.5 ms; **FileIdMap walks every root** | FileIdMap: 102-133 ms on a fresh clone; 380 ms on the built clone without `node_modules` (8.7k files); **5,158 ms and +32 MB with `node_modules`**. It walks with `WalkDir::follow_links(true)`, so it goes through junctions. |
| 4.8 | Idle CPU with three roots | **about 0** | Roots: the built clone plus two copies of `crates/`; 90 s; raw, NoCache and FileIdMap each measured 0 ms of CPU (under `GetProcessTimes`' 15.6 ms resolution, so below 0.02 % of a core). Single-root idle phases: 0-0.1 %. |
| 4.9 | Event latency (a marker file written into the root every 5 s) | raw **0.6 ms** median; debounced **102 ms** idle, **115 ms (max 126 ms) during the build** | Run 2, 38 markers, all seen by both. Raw maximum 1.6 ms during the build. In run 1, **6 of 42 markers never came out of the FileIdMap debouncer**, while the raw watcher saw all 42 (run 1's output cannot place them in phases). |
| 4.10 | Debouncer output | NoCache keeps up; FileIdMap falls behind | Run 1: NoCache delivered 41.3k events in 2,207 batches (from 91.6k raw); FileIdMap delivered 16.7k in 1,411, only 18 batches during the 26 s install against NoCache's 794. Neither filters by path: everything under `target` and `node_modules` comes through. |
| 4.11 | Watching while `pnpm install` runs | **1 failure in 22 installs (18 of them watched); cause not attributed.** Watchers **slow the install by 9-50 %** | Storm run 2 (cold store, three watchers at once) failed after 1.4 s: pnpm could not create a junction under `node_modules/.pnpm` (`os error 32`, "being used by another process"). `scripts/pnpm-contention.ps1` then ran 20 warm-store installs, all successful, each checked for "Done in" in pnpm's output: 3 rounds each of no watcher, raw, NoCache and FileIdMap, then 4 rounds of all three at once against no watcher. Install times: no watcher 9.7-11.5 s (after a 20 s first run); raw 10.8-12.6 s; NoCache 11.2-12.9 s; FileIdMap 13.7-14.3 s; all three 15.1-15.7 s. FileIdMap opens every new entry to read its file ID, which makes it the likeliest holder. Defender scanning freshly downloaded files is the other candidate. |
| 4.12 | Background events | small | After the build: 99-100 `target` paths and 7 `.git` paths in 61 s (cargo finishing; `git status` rewrites `.git/index`); no `src` paths. Three-root idle: 79 paths in the first second (74 under a freshly copied root), then none. |

## Recommendations

These update the plan; roadmap.md and ide.md are left as they are for the lead to fold in.
By work package: W4-01 items 1-10; W3-06a items 11-15 (file protocol) and 21-27
(watcher); W4-02 items 16-20.

### W4-01: viewer frames (replaces parts of ide §5.4)

1. **Serve the viewer pages from a host Tauri does not register.**
   - Install our own WebView2 `WebResourceRequested` handler on the main webview for
     `http://dardanus-view.localhost/*`. The spike's `rawview.rs` does it in about 80 lines
     through `Webview::with_webview`, using `AddWebResourceRequestedFilterWithRequestSourceKinds`
     with `…_CONTEXT_ALL` and `…_SOURCE_KINDS_ALL` so frames and workers are covered.
   - Do not use `register_*_uri_scheme_protocol` for it. A Tauri-registered host makes frame
     IPC Local, with every command the main window has (2.2).
   - With an unknown host, Tauri classifies frame IPC as Remote, and the ACL refuses app and
     plugin commands as long as no capability lists `remote` URLs. Keep it that way.
   - wry's own handler skips URIs it does not own, so the two coexist. Only the main webview
     gets the handler, which replaces the label check for this origin.
2. **Assume `__TAURI_INTERNALS__` and the invoke key exist inside every frame** on Windows
   (2.1). W4-01's acceptance line "No `__TAURI_INTERNALS__` in a frame" cannot pass with Tauri
   2.12.7. Replace it with: IPC from a frame is refused, including a CSP-less worker that
   holds the captured key. The spike's probe is that test; run it on every Tauri upgrade,
   because the fix rests on `is_local_url`'s current behaviour.
3. **Report the injection upstream.** wry ignores `for_main_frame_only` on Windows, and Tauri
   2.12.7 relies on it for its IPC script. That puts the invoke key in cross-origin frames.
   This is a security report for the lead to file (Tauri's private advisory channel), not a
   public issue.
4. **Send the frame CSP on every `dardanus-view` response**, including module and worker
   scripts. A dedicated worker takes its policy from its own script response (2.4).
5. **Use `connect-src 'self'` instead of `'none'`** in viewer pages that load their own wasm.
   pdf.js's decoders are one case. `fetch` of a `.wasm` is a connect (2.4). `'self'` is the
   view origin, which serves only bundled files. `connect-src` must never list `ipc:` or
   `http://ipc.localhost`.
6. **List exactly one view origin in the main CSP's `frame-src`.** A frame can navigate itself
   to any origin listed there (2.5).
7. **Keep `sandbox="allow-scripts allow-same-origin"`.** An opaque origin cannot start http
   workers (2.4). With item 1 it gains nothing for IPC.
8. **Out-of-process frames are confirmed (2.3)**, so the "workers inside the frame" fallback
   in W4-01's risks is not needed for UI responsiveness. Keep workers for parses over about
   100 ms only so the viewer itself stays responsive.
9. **Transfer buffers, never clone them.**
   - 100 MB crosses in about 62 ms each way. A clone costs 147 ms and doubles memory (2.6).
   - Keep the 64 MiB switch to capability URLs; the reason is peak memory, not time. Each
     transfer is a cross-process copy, so the parent and the frame both hold the bytes while
     it runs.
10. **Frames pass the fs label check** (1.4). Keep `dardanus-fs` out of viewer CSPs except
    `/c/` capability URLs, for the pages that stream. `/c/` answers with
    `Access-Control-Allow-Origin` set to the view origin.

### W3-06a: the file protocol

11. **Keep Range parts at 1 MiB and the 32 MiB whole-body cap** (1.2, 1.5).
    - Seeks took 8-38 ms, and 19 % of a 308 MB file was served for six seeks plus 2 s of
      playback. The handler took under 1 ms per part, even in a debug build.
    - Players read the tail first when the moov is at the end; nothing special is needed.
12. **Answer OPTIONS with `Access-Control-Allow-Headers: Range`.** Suffix (`bytes=-N`) and
    multi-part ranges are preflighted (1.6).
    - Send `Vary: Origin` with a per-origin ACAO.
    - Add `Access-Control-Expose-Headers` (`Content-Range`, `Accept-Ranges`, `ETag`) only if a
      viewer reads ranges from JS. Media elements do not need it.
13. **Do not plan on `Sec-Fetch-*` headers** to tell request kinds apart: WebView2 does not
    pass them to the handler (1.6). Gate with tokens and the label.
14. **The guard still checks `..` itself.** Chromium resolves `%2e%2e` before sending, but
    `..%2F` arrives encoded (1.5).
15. **Video thumbnails and frame grabs need `crossOrigin = "anonymous"`** on the `<video>`.

### W4-02: editor sizes and reload (updates ide §3.3)

16. **Size bands** (rows 3.1-3.6):
    - Highlighting, folding and bracket matching up to **5 MB** (typing p95 25-26 ms there).
      At 21 MB with highlighting every key costs about 23 ms, so do not raise the bound.
    - The **plain editor holds to at least 21 MB**: open 12 ms, typing p95 7 ms, +5-7 MB of
      renderer memory beyond the text. So the 5-20 MB band works as specified.
    - Over 20 MB, keep the Rust line-index viewer. Nothing larger was measured.
17. **Long lines: the editor turns highlighting off, instead of opening a read-only viewer.**
    This replaces "minified (average line over 1000 characters)".
    - A 1 MiB line with highlighting costs 360-390 ms of main-thread long tasks at open, and
      up to 57 of 60 keys at its end took 16 ms or more.
    - Without highlighting the same line opens in 3 ms and types at p95 7 ms.
    - Turn wrapping off by default for such files: wrapping a 1 MiB line is one 122-150 ms
      long task.
    - **Threshold: the longest line over 128 KiB** (rows 3.10, 3.11). Highlighting a fully
      visible line costs about 0.35 ms per KiB at open: a 64 KiB line opens with no long task,
      a 256 KiB line with one 91 ms task. The average-line rule (over 1000 characters) can
      remain as a hint for "minified".
18. **Reload by diff** (rows 3.7-3.8):
    - Always call `@codemirror/merge`'s `diff(a, b, { scanLimit: 500, timeout: 100 })`;
      **never the defaults**, which took 48 s on a re-indented 5 MB file.
    - Apply the result as one transaction annotated `userEvent: "reload.external"`.
    - When the result is crude (at most two changes spanning more than half the file), replace
      the document and restore each range by line and column, plus the top line.
    - Budget at 5 MB: about 9 ms of diff plus 24-28 ms of dispatch with highlighting (2 ms
      plain).
    - Never use prefix/suffix trimming or a whole-document replace on their own: both lose the
      cursor and the scroll position.
    - The undo-history policy for outside changes is W4-03's call; the spike used
      `addToHistory: false`.
19. **Keep CodeMirror's styles working under Tauri's CSP** (row 3.9). ide §3.1's "the current
    CSP fits unchanged" holds only while the served HTML has no inline `<style>` element.
    - Add a check to ui-snapshot (or a test in the real webview) that `.cm-scroller` computes
      `overflow-x: auto`.
    - If an inline `<style>` is ever needed, pass `EditorView.cspNonce` the page's nonce, read
      from `document.querySelector('style[nonce]').nonce`.
20. **Parse-ahead stops near the viewport** (2 % of a 5 MB file after 2 s). Features that need
    the whole tree, such as "fold all", an outline, or bracket matching far away, force a long
    parse. W4-02 measures them if it ships them.

### W3-06a: the watcher (debounce and caps)

21. **Use notify 9's `RecommendedWatcher` directly**, or notify-debouncer-full only with
    `NoCache`.
    - **Never use the debouncer's Windows default `FileIdMap`**, for these reasons (4.5-4.11):
      - it walks every root at `watch()`, through junctions;
      - it keeps walking new folders;
      - it costs 37 MB and over half a core during an install;
      - it dropped markers;
      - it slows `pnpm install` the most.
    - If rename stitching is needed, write a cache that skips the ignored folders and does not
      follow reparse points.
22. **Filter first, then batch.**
    - Drop `target`, `node_modules`, `.git/objects` and generated folders inside the
      notify event handler, before any debouncing, cache or channel.
    - Send `.git/HEAD`, `.git/index` and refs to the git-status trigger.
    - Filtering removes 99.9 % of storm events: 4 to 8 paths remained, against 44-47k (4.1, 4.2,
      4.4). Neither debouncer filters by path (4.10).
23. **The UI batch window: a leading-edge throttle of 100 ms.** The first change goes out at
    once (raw latency 0.6 ms) and the rest wait at least 100 ms.
    - After filtering, every window from 50 to 1000 ms gave the same 2-3 batches per storm
      (4.4), so 100 ms costs nothing.
    - A trailing debounce adds 102-126 ms to every change (4.9). Keep it only for the git-status
      trigger (suggested 300 ms; not measured).
24. **Cap a batch at 256 paths.**
    - Above the cap, collapse it to "folder changed" per top-level folder and let the tree
      re-list.
    - Unfiltered storms reached about 1,400 paths per 100 ms batch; filtered ones at most 7
      (4.4).
25. **Rescans are routine, not an edge case.** The completed install overflowed the 64 KiB
    buffer once or twice in each of the three watchers (4.3).
    - Treat `need_rescan()` as a re-list of the expanded folders, a re-check of open files and
      a git-status refresh.
    - Coalesce rescans to at most one per second.
26. **W3-06a's idle-CPU acceptance check is achievable.** Three roots measured 0 ms of CPU in
    90 s (4.8). The first second after creating a root may still bring a burst (4.12).
27. **Add an install test to W3-06a's watcher tests**: watch a root while `pnpm install` runs
    in it, five times, and require five successes (4.11). The guard's reads already use full
    share flags (ide §5.2); the watcher must never open entries under ignored folders.

## Not verified, and why

**Environment and evidence:**
- **One machine, one runtime.** WebView2 157.0.4341.60 on a fast desktop with a 164 Hz
  display. Frame-quantised numbers (6.1 ms) become 16.7 ms at 60 Hz. Remote desktop, VMs,
  other GPUs and other runtime versions were not tried. Only H.264 was played (no HEVC, VP9 or
  AV1).
- **`chrome://process-internals` was not opened.** Out-of-process frames rest on CDP targets,
  the busy-loop test and per-PID memory (2.3). Whether the opaque frame shares a process with
  the `view` frame was not determined; it is out of the parent's process either way.
- **Keys came from CDP, not the OS.** OS input latency is not included; a perceived number
  needs ETW or a camera.
- **Builds:** the app was a debug build, and other agents built in parallel. Treat the timings
  as indicative, ±20 %.

**Out of scope:**
- **Product parts the spike stands in for:** the hostile-path guard (W3-06a's corpus), pdf.js,
  three.js and real viewer pages, the Tauri isolation pattern, and frames under the Vite dev
  origin (`devCsp` needs the same `frame-src`).
- **Watcher variants:**
  - network drives, `ReadDirectoryChangesExW` extended information and the poll fallback;
  - a warm pnpm store on another drive (the copy import method);
  - repositories larger than this one;
  - how quickly events follow an agent's own writes, which is S-IDE-3's question.
- **Editor:** files over 21 MB in the editor, lines between 256 KiB and 1 MiB, and the cost of
  whole-tree features (row 20).

**Upstream:** the Tauri and wry injection behaviour was read in the 2.12.7 and 0.57.3 sources
and observed. Whether newer releases change it was not checked; no network calls were made
for this.
