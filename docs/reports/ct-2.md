# CT-2 Hook events kept (backend half)

Branch `task/ct-2`, main (AI-1, AI-4, BR-1, DS-1, PT-1) merged in. Spec: [context-tools.md](../design/redesign/context-tools.md) 6.1 and the CT-2 package of section 8, backend half; plan R12, R20, R23. The Log, the hook rows and the mark are CT-1's.

## What is built

| Part | Where |
|---|---|
| `--include-hook-events` on every launch | `structured::STREAM_FLAGS` |
| Event kinds `hookRun` (stored) and `hookProblem` (transient) | `monolith-core/events.rs`, bindings |
| Pairing, outcome, bounds | `stream/hooks.rs` (`HookTracker`) |
| The credentials in a problem's line | `stream/mask.rs` |
| Monolith's own hook leaves no trace | `hooks_config.rs`, `policy::managed_hook_events`, `lifecycle.rs` |
| Newest 1,000 per chat | `Store::cap_kind`, desktop `sessions/hooks.rs` |
| Hooks of an idle chat | store `insert_event`, `lifecycle.rs` |
| `hook_name` as the real CLI's, gating, frames in chats too, `hookrun`, `hookflood`, `hookfails`, `hookidle` | fake-claude `hook_frames.rs`, `scenarios/hooks.rs` |
| Contract | chat-structured.md §1 and §2, session-runtime.md, ADR 0009 (no new control request), the READMEs |

- `hookRun`: `{hookId, event, name, outcome, exitCode, startedAt, durationMs, order}`, or `{skipped, startedAt}` for the runs of a second past the fiftieth. `blocked` is the CLI's `error` with exit code 2. `stdout`, `stderr` and `output` never leave `stream/hooks.rs`.
- `hookProblem {hookId, text}` for failed and blocked runs: the first line of stderr (else of the output), escapes and hidden characters dropped, 300 characters. Masked: what `secret_shape` finds in a word or in its parts, what the log redaction masks, the value after a secret's name (with `=`, `:`, spaces around them, as a JSON key, as an option), the rest of an `Authorization:` or `Cookie:` line, and what follows `Basic`, `Bearer`, `Token` or `password` unless it is a plain word ("token expired" stays). In doubt a value is masked.
- Bounds: 256 open runs; 50 stored runs per second and process, failures always; the skipped count goes out with the next frame, the session's timer or the process's end; the log is trimmed on a chat's first hook run of an app run and on every 100th.
- Hooks run in an idle chat too (FileChanged, ConfigChange, asynchronous ones). Their runs are stored, but they are no activity: the chat list neither moves the chat nor dates it by them, and their frames do not start the 15-minute idle ceiling again.
- Frames of the bridge's `Elicitation` hook are dropped while the launch registered it and nothing else handles the event: the account's `settings.json`, the managed settings, the trust gate's items of the project, and with each init the loaded plugins' `hooks/hooks.json` and `plugin.json` (only inside the account's or the project's folder, no parent steps, no links).

## For CT-1

- `hooks_config.rs` is the start of 6.5's reader: `handled`, the plugin paths' check (`is_plain`) and the managed accessor are there.
- A `hookRun` with `skipped` has no id, event or outcome; it is a Log row only, never a hook's last run.
- The web side drops both kinds today (no parser); `events/hooks.ts` is CT-1's.

## Checks

- `check.ps1 -Fast`: 8/8. `cargo test` of core, store, adapter, fake-claude, runtime-tests and desktop: 1,051 passed, none failed. `pnpm -C apps/desktop test`: passed.
- Two tests of the fakes failed once each on the loaded machine and were made deterministic: the terminal helper reads the output to its end before it reports the exit, and the sign-in timeout test waits for the CLI's start to be logged.
- `runtime-tests/structured_hooks.rs`: a chat's events go into a database file, whose bytes and Monolith's trace log hold nothing a hook printed; 200 quick runs are kept or counted, over however many seconds; 1,200 failures all arrive; a chat whose hooks go on while it is idle ends at its idle ceiling; the bridge's frames are dropped and kept again with a handler in the project, the account and a plugin. The desktop test stores 1,200 runs and finds the newest 1,000.
- Live with fake-claude (ports 1620, 9312; data root deleted after): browser sign-in, trust, `hookrun`, `hookflood`, `hookfails`, an elicitation declined over the hook, the page reloaded and the chat opened again. The transcript and the status bar do not change, the database holds at most 1,099 runs, no `hookProblem`, no `Elicitation` run and none of the printed text; neither do the log files.

## Deviations

- `hookRun` has one field more than the spec: `order`, the place of the run's start in its process. The attribution "k-th frame of the group" needs it, because parallel runs end in any order and start in the same millisecond.
- The spec names `Elicitation` and `ElicitationResult` as the bridge's events; Monolith registers no `ElicitationResult` hook, so those frames are the user's and are kept (`plugin::HOOK_EVENTS` decides).
- "No user handler configured" counts plugins and the organization too: their runs would otherwise read "Not run yet" for ever.

## Not verified

- The real CLI: spike S1 (the order of parallel frames, `hook_name` of events without a matcher, whether an async hook ever sends its response, whether an HTTP hook sends frames at all).
- Hooks in the frontmatter of the account's own skills and agents are not read; one for `Elicitation` would have its runs dropped with the bridge's.
