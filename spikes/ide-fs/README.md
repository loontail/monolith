# ide-fs spike (W2-14: S-IDE-1, S-IDE-2)

Throwaway measurements for the IDE work (W3-06a, W4-01, W4-02). Nothing here is product
code. Results and recommendations: [docs/research/discovery-2026-11-22/spike-ide.md](../../docs/research/discovery-2026-11-22/spike-ide.md).

- **S-IDE-1** (Tauri 2.12.7 app, installed WebView2): the `monolith-fs` file protocol
  (Range, CORS for canvas and WebGL, the webview-label check, root and capability tokens,
  caps) and `monolith-view` viewer frames (Tauri globals and IPC from a frame, out-of-process
  frames, module scripts, workers and wasm under the frame CSP, `frame-src` on the frame's own
  navigations, a 100 MB ArrayBuffer transfer).
- **S-IDE-2**: `notify` 9 during `pnpm install` and `cargo build` in a scratch clone, idle CPU
  with three roots; CodeMirror 6 with a 50k-line / 5 MB file, a 1 MB line and a 20 MB file;
  reload by diff that keeps the cursor.

It is a standalone Cargo project (its own empty `[workspace]`), outside the main workspace
and the pnpm workspace.

## Layout

| Path | What |
|---|---|
| `src-tauri/src/main.rs` | the shell: scratch paths, commands (`info`, `write_chunk`, `mint_cap`, `req_log`, `spike_ping`, `proc_mem`, ...) |
| `src-tauri/src/fsproto.rs` | `monolith-fs` (`/r/<rootToken>/<path>`, `/c/<capToken>`) |
| `src-tauri/src/viewproto.rs` | `monolith-view`: bundled frame pages with the frame CSP (`?csp=frame`, `self-connect`, `none`) |
| `src-tauri/src/rawview.rs` | `monolith-view2`: the same pages through a WebView2 handler Tauri does not know about |
| `src-tauri/src/bin/watch_probe.rs` | the notify 9 probe (no Tauri) |
| `web/` | main-page harness (`main.js`), the second webview (`other.js`), the CodeMirror bench (`cm.js`) |
| `view/` | frame pages: `probe.js` plays hostile content, `worker.js`, navigation helpers |
| `scripts/drive.mjs` | runs the app and every S-IDE-1 and CodeMirror check over CDP |
| `scripts/watch-run.ps1`, `scripts/analyze-watch.mjs`, `scripts/pnpm-contention.ps1` | the S-IDE-2 watcher storm, its summary, and the install-contention check |

## Build

Needs Rust 1.91+, Node 24 and the WebView2 runtime. `npm ci` needs the npm registry once;
the runs themselves make no network calls.

```powershell
npm ci
npm run build                     # dist/ (esbuild) + cargo build (debug app)
cargo build --release --manifest-path src-tauri/Cargo.toml --bin watch_probe
```

Every page is rebuilt into the binary (Tauri embeds `dist/`), so run `npm run build` after a
change under `web/`. `view/` is read from disk at run time.

## Run

All data goes to `%LOCALAPPDATA%\Monolith-dev\scratch\w2-14\` (`IDEFS_SCRATCH` overrides):
generated test files in `files\`, the WebView2 data folder in `webview-data\`, results in
`out\`.

```powershell
node scripts/drive.mjs                 # all steps; or a subset, e.g. "info fs frames"
```

The driver starts `src-tauri\target\debug\ide-fs.exe` with `IDEFS_CDP_PORT=9339` (CDP bound to
127.0.0.1; it refuses 1420, 1421 and 9222) and `IDEFS_ON_TOP=1` (an occluded window throttles
animation frames), runs the steps, writes `out\drive-<time>.json` and quits the app. Steps:
`info prepare fs other frames nav oopif transfer busy proto cm`, plus `cmreload`, and `eval`
(`IDEFS_EVAL`) and `cmpage` for debugging. `prepare` encodes `big.mp4` (120 s, 1280x720,
H.264, about 300 MB) in the page with WebCodecs and mp4-muxer; every frame carries its index
as 16 blocks, so a seek is checked against the frame it lands on.

Without the driver, start `ide-fs.exe` and use the buttons (the CodeMirror bench is
`cm.html`).

S-IDE-2 watcher storm (clones the repository into scratch, about 10 minutes):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\watch-run.ps1 -Source <repo>
node scripts/analyze-watch.mjs         # writes watch\out\summary.json
# Optional, on the clone the run left: pnpm install per watcher mode (none, raw,
# deb-nocache, deb-fileid, all3), checking for sharing violations.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\pnpm-contention.ps1 -Rounds 3
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\watch-run.ps1 -Cleanup
```

## Notes

- `spike_ping` exists so frame IPC attempts can be counted in Rust: a frame check passes only
  when no ping from the frame arrived.
- The fs path check is a stand-in (no `..`, canonical containment); the product guard is
  W3-06a's.
- The main page and the CodeMirror page have no inline `<style>`: Tauri would add a
  `style-src` nonce, which turns off `'unsafe-inline'` and blocks CodeMirror's own `<style>`
  (see spike-ide.md).
