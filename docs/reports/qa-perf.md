# qa-perf: performance and resources (report)

Date: 2026-11-27. Branch `task/qa-perf` from `main` a9426121 (main did not move). Acceptance: [quality.md](../design/redesign/quality.md) 1 and its row qa-perf; the budgets of the area specs. Numbers: [docs/perf/qa-perf-2026-11-27.md](../perf/qa-perf-2026-11-27.md).

## What was wrong, and what was fixed (most severe first)

| Finding | Fix | Pinned by |
|---|---|---|
| Every chat opened in a run kept the first chat view that opened it (18 detached views after 25 chats): its state was made in the view's effect, and Svelte's deriveds keep the context of the component running while they are made | the state is made after the view's effect (`sessions.open`) | `stores/kept.dom.test.ts` (GC, fails without the fix) |
| Every chat started from New chat kept its New chat view, about 480 DOM nodes and 0.3 MB, for good: the event channel's handler was a closure made in `launch` and shared its scope with the request and its `onStarted`; a branch kept its dialog the same way | the handler is made once per store (`home`, `branch`) | `stores/channels.test.ts` (GC, fails without the fix) |
| The start loaded and compiled the terminal panel with xterm.js and the Git tab's Diff and Blame (DS-4's note) | chunks of their own at their first use; start 2,566,533 → 2,139,218 B (−16.6 %) | `lib/startLoad.test.ts` walks the static imports (also editor, KaTeX, three.js) |
| Without a side bar the empty notice stack ran a 250 ms timer: the idle window woke four times a second | it looks only while it holds a notice | `notices.dom.test.ts`, fails without the fix |
| The `git-perf` scene timed the layout before the scroll event ran: it always read 0.0 ms | it sends the scroll event first (2.4-2.7 ms, budget 8) | the scene |

Results after the fixes, same data root: after opening every chat 2,994 DOM nodes and 14.6 MB of heap (before 20,320 and 22.9 MB); a chat started adds its row only (26 nodes). Cold start, navigation to the listed chats: median 440 ms (before 503). Idle with 20 chats: well under 1 % of one core, the page itself 0.5 ms of tasks in 30 s.

## How it was checked

- Measured before and after in the dev app (`tauri build --debug --no-bundle`: debug core, production frontend), fake-claude, data root `Monolith-dev\qa-perf`, ports 9310 (CDP); repositories of 2,000 and 50,000 commits and a 5 MB file made in the scratch folder; heap snapshots read with ephemeron semantics to find what held the detached views.
- Mock scenes on Vite 1600: `perf`, `chat-long`, `perf-agents`, `shell-perf`, `find-perf`, `git-perf`, `git-perf-files`, `git-diff-perf`: all within their budgets. After the lazy change `ref:term` and `ref:gitd` in Black and Fog (over `--launch=build`) pass their sizes and match the pictures; `git-blame`, `terminal-tabs`, `git-diff-perf` show their views. On the dev server `ref:term` fails now and then with nothing on the page, with or without this change (a cold page under load).
- Tests: the four new tests fail without their fixes; `pnpm -C apps/desktop test` 3,097 in 258 files and the viewers' 93 pass; `scripts\check.ps1 -Fast` 8 passed. No Rust changed.

## Kept as they are, with the reason

- **More lazy views (the registries' tabs, panels and the 18 dialogs):** not done. With the terminal, Diff and Blame out, the start's 16.6 % less code moved the first paint by about 30 ms cold and 5-10 ms warm, within the machine's noise; the registries are the shell's API and every lazy view adds a first-use moment. The start is 17 % under DS-4's limit.
- **Terminal throughput** (0.25-1.3 MB/s in the panel, 233 s for 58.5 MB): the page is 87 % idle and the core at 3.5 % while it runs; the rate is ConPTY's and the machine's, the same in both builds, and the view stays at one frame per frame. Not changed.
- **Typing in a 5 MB file right after opening it at its end** (p95 22 ms while the parser catches up): CodeMirror's parse from the top, as W3-14 measured; after it, p95 6.0-6.8 ms.
- **Git tab fling at 2,400 px a frame:** p95 18 ms; no budget names it, the wheel speed is in budget.
- Leftover of gp-4 (the pty flood test can pass 120 s under load): a load cliff of the test machine, 3.5-4 s here; not a product problem.

## Not verified

- A release build: built, not run, because without fake-claude it would start the installed CLI. Core start numbers are of a debug core.
- Other machines, other displays, a quiet machine: up to ten agents worked beside these runs; ranges are given.
- The 58.5 MB flood after the change (the 5 MiB one was run in both builds).

## Follow-ups (other areas)

- Runtime (qa-core-a): `runtime.rs` logs "archive pass: not implemented yet" at every start, a stub line (R29 says there is no archive pass).
- Terminal (qa-shell): the first opening resizes the new shell twice (130x8, 133x9, 130x8); a terminal reply (`ESC[5;129R`) goes to `shell_write` with the cause `key`.
- The shared scratch folder of this session was emptied by another agent at about 16:30; the measurements were made again in a new folder.
