# qa-perf: performance and resources (report)

Date: 2026-11-27. Branch `task/qa-perf` from `main` a9426121 (main did not move). Acceptance: [quality.md](../design/redesign/quality.md) 1 and its row qa-perf; the budgets of the area specs. Numbers, with what was not measured and why: [docs/perf/qa-perf-2026-11-27.md](../perf/qa-perf-2026-11-27.md).

## What was wrong, and what was fixed (most severe first)

| Finding | Fix | Pinned by |
|---|---|---|
| Every chat opened in a run kept the first chat view that opened it (18 detached views after 25 chats): its state was made in the view's effect, and Svelte's deriveds keep the context of the component running while they are made | the state is made after the view's effect (`sessions.open`) | `stores/kept.dom.test.ts` (GC, fails without the fix) |
| Every chat started from New chat kept its New chat view, about 480 DOM nodes and 0.3 MB, for good: the event channel's handler was a closure made in `launch` and shared its scope with the request and its `onStarted`; a branch kept its dialog the same way | the handler is made once per store (`home`, `branch`) | `stores/channels.test.ts` (GC, fails without the fix) |
| The start loaded and compiled the terminal panel with xterm.js and the Git tab's Diff and Blame (DS-4's note) | chunks of their own at their first use; start 2,566,533 → 2,139,218 B (−16.6 %): the terminal 388 KB of it, Diff and Blame 41 KB | `lib/startLoad.test.ts` walks the static imports (also editor, KaTeX, three.js) |
| Without a side bar the notice stack read its place every 250 ms, also for hours while an error notice waited to be closed (brief 11: no polling loop under 1 s) | no timer: what must not be covered marks itself (`{@attach keepsClear}`), and the stack places itself when one comes or goes, a view or dialog shows, one of them or what holds it changes its size (ResizeObserver), a dialog has zoomed in | `notices.dom.test.ts`: an hour of an error sets no timer and reads nothing; a composer that grows, what holds it, a commit button that comes |
| A new worktree's setup could start its shell at 100x8 before the lazy panel had measured itself | the core's shell waits for the panel's first measure; the panel measures again while it is resized | `terminal/shells.test.ts` |
| The new lazy views had no error state: a failed import left the Git file view at its header and the terminal an empty strip | ErrorState with Try again in their place (also the conflict view's) | `lateParts.dom.test.ts` |
| The `git-perf` scene timed the layout before the scroll event ran (always 0.0 ms); `chat-long` turned the wheel up at the top of its view (it timed a page that did not move) | the scroll event is sent first (2.4-2.7 ms, budget 8); the chat scenes scroll where there is room, at a notch and a fling, fail where nothing moved, and tell the longest frame | the scenes |

Results after the fixes, same data root: after opening every chat once, 2,994 DOM nodes and 14.6 MB of heap with 20 chats (before: 20,320 and 22.9 MB with 25 chats, of which 18 views were detached); a chat started adds its row only (26 nodes). Cold start, navigation to the listed chats: median 440 ms (before 503); from the process start 1.2-2.0 s, over brief 11's 1.5 s in the slower runs (a debug core). Idle with 20 chats: well under 1 % of one core, the page itself 0.5 ms of tasks in 30 s.

## How it was checked

- Measured before and after in the dev app (`tauri build --debug --no-bundle`: debug core, production frontend), fake-claude, data root `Monolith-dev\qa-perf`, ports 9310 (CDP); repositories of 2,000 and 50,000 commits and a 5 MB file made in the scratch folder; heap snapshots read with ephemeron semantics to find what held the detached views.
- Mock scenes on the dev server (1540) and on a build with the mocks and Svelte's production compiler: `chat-open-5k`, `chat-scroll-10k` (new, with the mocks' `long-5k` and `long-10k`), `chat-long`, `perf` (now also one batch and the frame that applies it, from a trace), and `perf-agents`, `shell-perf`, `find-perf`, `git-perf`, `git-perf-files`, `git-diff-perf` from the first runs. Met: a 5,000-item chat opens in 100-119 ms of script (150), one batch p95 0.1 ms (4), streaming p95 6.2 ms, the Git and side bar scenes. **Over:** the chat's scrolling, see below. After the lazy change `ref:term` and `ref:gitd` in Black and Fog (over `--launch=build`) pass their sizes and match the pictures.
- Tests: the new tests fail without their fixes; the touched suites (git, shell, terminal, composer, i18n, mocks) pass; `scripts\check.ps1 -Fast` all PASS. No Rust changed.

## Kept as they are, with the reason

- **The chat's scrolling is over its budgets** (chat.md 2.22: no frame over 16 ms for 2,000 steps; brief 11: 10,000 items at 60 fps): at a notch a frame p95 6.2 ms but single frames of 18-24 ms; in a fling p95 12-24 ms. A trace puts it in the rows that mount as they come into the window (each with its context menu root and trigger, markdown, times formatted by a new `Intl` formatter) and a forced layout in the list. It is the chat's windowed list and rows, which qa-chat is changing now: a follow-up, not fixed here.
- **More lazy views (the registries' tabs, panels and the 18 dialogs):** not done. With the terminal, Diff and Blame out, the start's 16.6 % less code moved the first paint by about 30 ms cold and 5-10 ms warm, within the machine's noise; the registries are the shell's API and every lazy view adds a first-use moment.
- **Terminal throughput** (0.25-1.3 MB/s in the panel, 233 s for 58.5 MB): the page is 87 % idle and the core at 3.5 % while it runs; the rate is ConPTY's and the machine's. Not changed.
- **Typing in a 5 MB file right after opening it at its end** (p95 22 ms while the parser catches up): CodeMirror's parse from the top, as W3-14 measured; after it, p95 6.0-6.8 ms.
- **Git tab fling at 2,400 px a frame:** p95 18 ms; no budget names it, the wheel speed is in budget.
- Leftover of gp-4 (the pty flood test can pass 120 s under load): a load cliff of the test machine, 3.5-4 s here; not a product problem.

## Not verified

- The budgets listed under "Not measured, and why" in the perf document: a release core's start, 10 sessions streaming (fake-claude has no flood mode), 100 MB in a terminal, the footprint baseline, and the git.md 6.18 rows of status, processes, staging, a 2,000-line diff, the commits' memory and a Git view's idle.
- Other machines, a quiet machine, a GPU-drawn webview: up to ten agents worked beside these runs, and the scenes run in headless Edge; ranges are given.

## Follow-ups (other areas)

- Chat (qa-chat): the scrolling above. Ideas from the trace: one context menu for the transcript instead of a root and trigger per row; formatters made once in `chat/format.ts`; `VirtualList` reading its own sizes instead of `scrollHeight` after a change.
- Runtime (qa-core-a): `runtime.rs` logs "archive pass: not implemented yet" at every start, a stub line (R29 says there is no archive pass).
- Terminal (qa-shell): the first opening resizes the new shell twice (130x8, 133x9, 130x8); a terminal reply (`ESC[5;129R`) goes to `shell_write` with the cause `key`.

## Integration gate (2026-11-27)

main 32c3bb3 (qa-changes) merged without conflicts (865997a), then 9a10c67 (STATUS only, bf89ae9). Nothing was uncommitted. Both sides touched `CommitBlock.svelte`: qa-changes' card anchor for the profile menu and this package's `{@attach keepsClear}` stand together, and no `data-keep-clear` is left in the code. No Rust changed here, so `bindings.ts` is main's (its test passed in cargo-test); no migration or ADR number is shared; `git grep -i` for the old product name is empty.

| What | Result |
|---|---|
| `check.ps1` (full) | 10 PASS (fmt, clippy, deny, lint, svelte-check, script-test, npm-licenses, gitleaks, scan-sensitive, plugin-validate with claude 2.1.331); cargo-test and js-test FAIL, load flakes below |
| `check.ps1 -Only cargo-test,js-test` | PASS both (1,230 s and 188 s) |

Load flakes, recorded and not changed, on a machine shared with other builds (lint alone took 344 s):

- `monolith-browser`'s live `the_browser_ends_with_a_crashed_app` (the sweep wiped 0, the folder still held), the family BP-1, BR-2, CT-3, FE-1, FE-3, GT-3 and SH-4 list. Passed alone three times out of three (15-21 s).
- js-test: four tests over their time (`settings/sections.test.ts` load the page of general, 30 s; `files/files.dom.test.ts` walks 200 rows of 440, 60 s; `shell/search.dom.test.ts` the commands scope, 5 s; `git/dialogs/PublishDialog.dom.test.ts` a name the host has, 5 s) and two timing assertions (`browser/pane.dom.test.ts` checks the frozen picture inside its 150 ms cap; `files.dom.test.ts` "keeps the row with the focus in place" ran while the timed-out walk before it was still pressing keys). The five files passed alone three times out of three (69 tests each run).

None of these is this package's code.
