# dardanus-pty

The ConPTY host of Dardanus (ADR 0002, `docs/research/s1-conpty-2026-11-22.md`). It starts a
program in a pseudo console, filters its output in Rust before the terminal emulator sees it
(OSC 0/1/2 titles, BEL, OSC 7501 status reports and the OSC 7501 capability probe), coalesces
output into frames and reports the exit. The public API is the contract in `src/lib.rs`.

## Bundled ConPTY at runtime

Dardanus ships the ConPTY from the NuGet package `Microsoft.Windows.Console.ConPTY`
1.25.261109001 (MIT, Microsoft-signed), because only the bundled `OpenConsole.exe` passes the
OSC 7501 reply through to the child (S1). The files sit next to `dardanus.exe`:

```
<install dir>\dardanus.exe
<install dir>\conpty.dll               runtimes\win-x64\native\conpty.dll from the package
<install dir>\x64\OpenConsole.exe      build\native\runtimes\x64\OpenConsole.exe
<install dir>\arm64\OpenConsole.exe    build\native\runtimes\arm64\OpenConsole.exe
```

The caller passes `ConptySource::Bundled(<install dir>\conpty.dll)`;
`ConptySource::beside_current_exe()` builds exactly that path. On every spawn the crate:

- requires an absolute `conpty.dll` path and loads it with `LoadLibraryExW(path,
  LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32)`: no DLL search order for
  the DLL or its imports (ADR 0003 T13);
- requires `OpenConsole.exe` next to `conpty.dll` or in its `<native arch>\` folder (the two
  places `conpty.dll` looks, chosen by `IsWow64Process2`), and fails with `PtyError::Conpty`
  otherwise. Without this check `conpty.dll` would fall back to the inbox `conhost.exe`
  silently.

`ConptySource::Inbox` (kernel32 + conhost.exe) is a fallback only: it drops the OSC 7501 reply
and answers DA1, DSR and OSC 10/11 itself. `PtySession::console_host()` names the ConPTY and
console host a session uses, for logs and Settings.

Signature checks of the shipped files belong to the build and packaging step (T13):
`scripts/prepare-native.ps1` (run by `pnpm dev` and the installer build) takes the files only
from the cache that `scripts/fetch-conpty.ps1` verifies by pinned SHA-256 and Authenticode on
every run; the tests below verify the same files the same way.

## Behaviour

- **Spawn.** The program must be an existing absolute path (started through
  `lpApplicationName`, no search); `cwd` an existing absolute folder; `cols`/`rows` 1..=32767.
  The environment is the complete, explicit block from `PtyConfig::env`: nothing is inherited;
  names must be non-empty, without `=` or NUL, and unique (case-insensitively). Validation
  errors never echo environment values. `CreatePseudoConsole` gets no flags. Every spawn holds
  `spawn_lock()`; the rest of the app takes the same lock around its own process spawns
  (ADR 0002 requirement 7), and must not hold it while calling `PtySession::spawn`.
- **Job Object.** With `job` (default) the child joins a kill-on-close job at creation
  (`PROC_THREAD_ATTRIBUTE_JOB_LIST`). Every CreateProcess descendant is in the job from its
  first instruction; processes that brokers start on the child's behalf (WMI
  `Win32_Process.Create`, Task Scheduler, COM servers, elevation, services) are not, and with
  `breakaway_ok` children created with `CREATE_BREAKAWAY_FROM_JOB` leave it. The console host
  is not in the job; it exits when the pseudo console closes. Dropping the session closes the
  console, then terminates and closes the job.
- **Threads.** Four per session. A reader thread reads the output pipe, filters each chunk at
  once and queues the probe reply right there; a writer thread owns the input pipe and
  performs every write in order (`write` waits for its own job, replies do not wait); a frames
  thread owns the sink; an exit thread waits on the process, closes the pseudo console
  (ConPTY keeps the output pipe open until then) and reports the exit code. The reader never
  waits for the sink or the input pipe; it pauses only when more than 64 MiB (or
  4 x `max_frame_bytes`) of output are queued, which applies backpressure to the child, and
  never while the session closes.
- **OSC 7501.** The probe `ESC ] 7501 ; ? ST` (ST = `ESC \` or BEL) is always removed from the
  output and reported as `PtyEvent::StatusProbe`. With `answer_osc7501` the fixed reply
  `OSC7501_PROBE_REPLY` (`ESC ] 7501 ; ? : states=idle,working,done,blocked,error :
  kinds=permission,question,auth ESC \`) is queued as one write before any byte after the
  probe is forwarded, so the emulator's DA1 answer (written through the same queue) cannot
  overtake it; at most a burst of 8 replies, then 8 per second. Reports are parsed by the rev 0.4 grammar (syntax only; see
  `src/osc7501.rs`) and forwarded unchanged; the consumer applies the semantic rules.
- **Parser limits.** It works across arbitrary chunk boundaries, holds at most one OSC of
  4 KiB payload (larger ones pass through unparsed), treats BEL inside DCS/SOS/PM/APC as
  data, and does not interpret 8-bit C1 bytes (the stream is UTF-8). Titles are lossy UTF-8
  without control characters.
- **Unparsed output.** With `parse_output: false` (the sign-in terminal, whose output is
  never parsed, brief §3.2) the bytes pass through untouched and only `Output` and `Exited`
  are reported: no titles, bells, reports or probes.
- **Replay.** `replay::QueryFilter` / `replay::strip_queries` remove terminal queries (DA1,
  DA2, DA3, DSR/CPR, DECRQM, kitty keyboard flags, XTVERSION, window reports, OSC queries
  with a `?` parameter, DECRQSS, XTGETTCAP, DECID; 7-bit and UTF-8 C1 forms) from output that
  is replayed to a re-attached emulator, which would otherwise answer them into the running
  program. Rendering sequences pass unchanged; long strings pass once they are known not to
  be queries; a sequence cut by the end of the replay is finished on the live output with
  `feed_until_ground`. Live output is never filtered.
- **Frames.** Output is delivered in `Output` frames at least `frame_interval` apart (the
  first output after an idle period goes at once), or as soon as `max_frame_bytes` are pending;
  no `Output` is larger than `max_frame_bytes`. Each frame is the output followed by the
  events that arrived with it; titles collapse to the latest per frame, `Bell` and
  `StatusProbe` to one each.
- **Exit.** `Exited` is the last event, sent exactly once, after all output (or 5 s after
  the exit if the output never ends); the sink is dropped afterwards. After the exit or
  `close()`, `write` and `resize` return `PtyError::Closed`. `close()` is idempotent. Neither
  `close()` nor `Drop` waits for the threads, so both may be called from inside the sink.

## Pipe processes

`process::PipeChild` starts a program on three anonymous pipes instead of a pseudo console:
the structured transport (`claude -p` stream-json, ADR 0008) and the no-console sign-in use
it. The spawn rules are the pseudo console's: the absolute program through
`lpApplicationName`, the complete explicit environment block (nothing inherited), the same
validation, `spawn_lock()`, and a kill-on-close Job Object joined at creation. Only the three
pipe ends are inherited (`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`), and `CREATE_NO_WINDOW` keeps
any console window away. The caller takes each pipe end once (`take_stdin`, `take_stdout`,
`take_stderr`) and reads or writes it on its own threads; closing stdin is the child's end
of input. `wait` returns the exit code; `terminate` and `Drop` end the whole tree through the
job. The Win32 helpers both hosts share (job, process handle, attribute list, environment
block, command-line quoting) live in `src/win.rs`.

## Tests

`cargo test -p dardanus-pty` runs unit tests (parser at every chunk split, report grammar,
frame timing, config validation, Win32 helpers), `tests/session.rs`, which runs real
pseudo consoles with the test child, and `tests/process.rs`, which runs the test child on
pipes (`pipes`, `env` and `grandchild` modes).

- **Test child.** `tests/bin/pty_test_child.rs` is the `[[bin]]` target `pty-test-child`
  (modes are listed at the top of the file). Cargo builds it for the integration tests and
  passes its path as `CARGO_BIN_EXE_pty-test-child`, so it is always current; crates that
  depend on dardanus-pty never build it. It is never shipped.
- **Bundled ConPTY.** The first bundled test runs `scripts/fetch-conpty.ps1` (shared with the build helper
  `scripts/prepare-native.ps1`), which
  downloads the pinned package from `api.nuget.org` into
  `%LOCALAPPDATA%\Dardanus-dev\cache\conpty\1.25.261109001\` (override the root with
  `DARDANUS_CONPTY_CACHE`), extracts `conpty.dll`, `x64\OpenConsole.exe` and
  `arm64\OpenConsole.exe` into the runtime layout (plus `win-arm64\conpty.dll` for arm64
  bundles) and checks the package and each file against pinned SHA-256 hashes
  (`scripts/lib/ConptyPins.psm1`) and a valid Microsoft Authenticode signature. A cache that
  already exists is verified, not downloaded again; files missing from it are filled in. Offline, the bundled tests print a `SKIP` line and
  pass; set `DARDANUS_REQUIRE_BUNDLED_CONPTY=1` (CI) to make that a failure. A hash or
  signature mismatch always fails.
- **Both sources.** Every session behaviour runs as `<test>::inbox` and `<test>::bundled`.
  The OSC 7501 round trip is asserted on the bundled source only (the inbox ConPTY drops the
  reply, S1).

When the package version changes: update the version and every pinned hash in
`scripts/lib/ConptyPins.psm1`, re-run these tests and the S1 checks (ADR 0002), and update
THIRD_PARTY_NOTICES.
