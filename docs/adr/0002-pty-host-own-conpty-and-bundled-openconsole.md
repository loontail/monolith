---
status: accepted
date: 2026-11-22
decision-makers: lead agent (implementation delegated by the user; open to review)
---

# PTY host: own Win32 ConPTY code with the bundled OpenConsole

*Note, 2026-11-25: chats have no terminal (ADR 0008). The host runs the CLI's own sign-in and the user's shells; it neither parses their output nor answers a query (the OSC 7501 parts below describe the removed terminal chat).*

## Context and Problem Statement

Every Claude session runs the real `claude` TUI in a pseudo console (docs/brief.md §4.2, §7 "PTY"). The brief planned `portable-pty` 0.9 plus a bundled `conpty.dll` and `OpenConsole.exe`, and Job Objects for every session tree (§6.5). Spike S1 part 1 (docs/research/s1-conpty-2026-11-22.md) measured both ConPTY variants and both host implementations.

## Decision Drivers

* OSC 7501 status (§A.7) needs the host's reply to the capability probe to reach `claude`.
* No orphan process may outlive Monolith (§6.5).
* No DLL search-order surprises (§9.1 threat model: other local processes).
* Throughput and memory budgets (§11).

## Considered Options

* portable-pty 0.9 with a sideloaded `conpty.dll`
* portable-pty 0.9 with the inbox ConPTY
* Own Win32 ConPTY code in `monolith-pty` with the bundled OpenConsole
* Own Win32 ConPTY code with the inbox ConPTY

## Decision Outcome

Chosen option: "Own Win32 ConPTY code in `monolith-pty` with the bundled OpenConsole", because it is the only combination that passes the OSC 7501 round trip and creates the session tree inside a kill-on-close Job Object without a race.

### Consequences

* Good, because the host's OSC 7501, OSC 10/11, DSR and DA1 replies reach the child (inbox ConPTY drops the OSC 7501 reply and answers DSR/DA1/OSC 11 itself).
* Good, because `PROC_THREAD_ATTRIBUTE_JOB_LIST` puts the child in the job at creation; the spike left no survivor, even for a detached grandchild with its own console.
* Good, because `conpty.dll` is loaded by absolute path from the install folder (`LoadLibraryExW` with an absolute path), never by name.
* Good, because the CreatePseudoConsole flags are ours to choose (portable-pty hard-codes `INHERIT_CURSOR | RESIZE_QUIRK | WIN32_INPUT_MODE`).
* Bad, because Monolith owns about 300-500 lines of unsafe Win32 code (pipes, attribute lists, process creation, resize, close); it needs focused review and tests.
* Bad, because Monolith ships and updates `conpty.dll` + `x64\OpenConsole.exe` (NuGet `Microsoft.Windows.Console.ConPTY`, MIT); they go into THIRD_PARTY_NOTICES (§12.4) and are re-tested on each package update.
* Neutral: the terminal layer must decide, per query, who answers terminal queries that the bundled ConPTY now forwards (DA1, DSR, OSC 10/11 by xterm.js; the OSC 7501 probe by the Rust side, which parses OSC 7501 before bytes reach xterm.js).

### Confirmation

`monolith-pty` gets tests for: OSC 7501 probe/reply round trip with `osc-emitter`-style children, resize, kill-on-close behaviour after an abrupt host exit, and loading `conpty.dll` only from the install folder. The Tauri window part of S1 (rAF gap during a 100 MB flood) and the U2 hands-on checks complete the S1 gate.

### Implementation requirements for monolith-pty

From the independent review of the spike code (2026-11-22; the spike's `conpty.rs` already follows 1-6):

1. The child environment is an explicit, required input (no inheritance): a sorted, validated UTF-16 block built by the Appendix B env builder; hidden `=X:` drive entries never go in. Test: a variable set in the host process does not reach a child whose block omits it, with both ConPTY variants.
2. The program is started by absolute path through `lpApplicationName`; no PATH or current-directory search by CreateProcess.
3. Every handle (pipe ends, HPCON, job, process, thread, attribute list) is owned by a guard, so error paths leak nothing.
4. With the bundled ConPTY, `OpenConsole.exe` must exist next to `conpty.dll` or in `<native arch>\`; otherwise spawning fails instead of silently using conhost. Packages for x64 ship `x64\` and `arm64\OpenConsole.exe` (B2 STK-32).
5. Only `PSEUDOCONSOLE_INHERIT_CURSOR` (0x1) means the same in both sources; other flag bits differ (0x8 is a glyph-width mode in conpty.h 1.25) and are not used.
6. A watcher closes the pseudo console when the child exits; ConPTY keeps the output pipe open until then.
7. Spawns that create pseudo consoles are serialized with every other process spawn in the app (one process-wide lock around `CreatePseudoConsole` and any `std::process`/`tokio::process` spawn), because conpty.dll creates the console host with inheritable handle duplicates.
8. Documentation states the job's real boundary: every CreateProcess descendant is in the job from its first instruction, but processes created by brokers on the child's behalf (WMI, Task Scheduler, COM servers, elevation, services) are not, and `CREATE_BREAKAWAY_FROM_JOB` children leave it when breakaway is allowed.

## Pros and Cons of the Options

### portable-pty 0.9 with a sideloaded conpty.dll

* Good, because it is a maintained crate with Unix support for later.
* Bad, because `conpty.dll` is loaded by bare name through the DLL search order.
* Bad, because there is no Job Object support; assigning the job after spawn races with grandchildren.

### Inbox ConPTY (either host code)

* Good, because nothing extra ships.
* Bad, because the host's OSC 7501 reply never reaches the child, so Claude Code reports no status; OSC 11 is answered by conhost, not by Monolith.

## More Information

Spike code: `spikes/pty-probe`. macOS/Linux (later) need a Unix PTY path; `monolith-pty` keeps a small platform trait so a Unix implementation (possibly portable-pty's) can be added without touching callers.
