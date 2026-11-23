# CodeMirror 6 baseline (W2-14, 2026-11-24)

The baseline for W4-02's acceptance check ("a 50k-line, 5 MB file edits smoothly; numbers in
`docs/perf/`"). Measured in `spikes/ide-fs` (`cm.html`). Full method, more scenarios and the
reload-by-diff numbers: [spike-ide.md](../research/discovery-2026-11-22/spike-ide.md) rows
3.1-3.9.

Setup:
- WebView2 157.0.4341.60, the product CSP, no inline `<style>`;
- Ryzen 7 9800X3D, display at 164 Hz (one frame is 6.1 ms);
- @codemirror/view 6.43.15, state 6.7.6, language 6.13.1, lang-javascript 6.2.5;
- extensions: line numbers, active line, special characters, history, drawn selection,
  selection matches, the default keymaps; "JS" adds `javascript()`, highlighting, folding,
  bracket matching and indent on input.

Typing: 60 CDP key events, 40 ms apart, measured from `keydown.timeStamp` to the next frame.

| File | Open to first paint | Typing p50 / p95 / max | Keydowns ≥16 ms (Event Timing) | Scroll frame p95 |
|---|---|---|---|---|
| 50k lines, 5.27 MB, JS | 31-49 ms | 5.4-7.4 / 25-26 / 33 ms | 20-30 of 60 | 6.2 ms |
| 50k lines, 5.27 MB, plain | 6-7 ms | 4.0-4.6 / 6.7-6.9 / 7.3 ms | 0 | 6.2 ms |
| 200k lines, 21.1 MB, plain | 11-12 ms | 4.1-4.2 / 6.6-6.9 / 7.0 ms | 0 | 6.2 ms |
| 200k lines, 21.1 MB, JS | 40 ms | 23.2 / 24.8 / 29 ms | 60 of 60 | 6.2 ms |
| one 1 MiB line, JS | 8-11 ms, then 359-390 ms of long tasks | 6.4-10.8 / 7.8-17.9 / 22 ms | 12-57 of 60 | 8.6-9.0 ms (horizontal) |
| one 1 MiB line, plain | 2.6-3.3 ms | 4.1-4.2 / 6.5-6.9 / 7 ms | 1 | 6.5 ms (horizontal) |

The W4-02 check should repeat the first two rows in the product build and compare. A
regression is a p95 above 33 ms (two 60 Hz frames) for the 5 MB file with highlighting, or
any keydown of 50 ms or more.
