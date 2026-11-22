---
status: accepted
date: 2026-11-22
decision-makers: lead agent (implementation delegated by the user; open to review)
---

# PTY host: own Win32 ConPTY code with the bundled OpenConsole

## Context and Problem Statement

Every Claude session runs the real `claude` TUI in a pseudo console (docs/brief.md §4.2, §7 "PTY"). The brief planned `portable-pty` 0.9 plus a bundled `conpty.dll` and `OpenConsole.exe`, and Job Objects for every session tree (§6.5). Spike S1 part 1 (docs/research/s1-conpty-2026-11-22.md) measured both ConPTY variants and both host implementations.

## Decision Drivers

* OSC 7501 status (§A.7) needs the host's reply to the capability probe to reach `claude`.
* No orphan process may outlive Dardanus (§6.5).
* No DLL search-order surprises (§9.1 threat model: other local processes).
* Throughput and memory budgets (§11).

## Considered Options

* portable-pty 0.9 with a sideloaded `conpty.dll`
* portable-pty 0.9 with the inbox ConPTY
* Own Win32 ConPTY code in `dardanus-pty` with the bundled OpenConsole
* Own Win32 ConPTY code with the inbox ConPTY

## Decision Outcome

Chosen option: "Own Win32 ConPTY code in `dardanus-pty` with the bundled OpenConsole", because it is the only combination that passes the OSC 7501 round trip and creates the session tree inside a kill-on-close Job Object without a race.

### Consequences

* Good, because the host's OSC 7501, OSC 10/11, DSR and DA1 replies reach the child (inbox ConPTY drops the OSC 7501 reply and answers DSR/DA1/OSC 11 itself).
* Good, because `PROC_THREAD_ATTRIBUTE_JOB_LIST` puts the child in the job at creation; the spike left no survivor, even for a detached grandchild with its own console.
* Good, because `conpty.dll` is loaded by absolute path from the install folder (`LoadLibraryExW` with an absolute path), never by name.
* Good, because the CreatePseudoConsole flags are ours to choose (portable-pty hard-codes `INHERIT_CURSOR | RESIZE_QUIRK | WIN32_INPUT_MODE`).
* Bad, because Dardanus owns about 300-500 lines of unsafe Win32 code (pipes, attribute lists, process creation, resize, close); it needs focused review and tests.
* Bad, because Dardanus ships and updates `conpty.dll` + `x64\OpenConsole.exe` (NuGet `Microsoft.Windows.Console.ConPTY`, MIT); they go into THIRD_PARTY_NOTICES (§12.4) and are re-tested on each package update.
* Neutral: the terminal layer must decide, per query, who answers terminal queries that the bundled ConPTY now forwards (DA1, DSR, OSC 10/11 by xterm.js; the OSC 7501 probe by the Rust side, which parses OSC 7501 before bytes reach xterm.js).

### Confirmation

`dardanus-pty` gets tests for: OSC 7501 probe/reply round trip with `osc-emitter`-style children, resize, kill-on-close behaviour after an abrupt host exit, and loading `conpty.dll` only from the install folder. The Tauri window part of S1 (rAF gap during a 100 MB flood) and the U2 hands-on checks complete the S1 gate.

## Pros and Cons of the Options

### portable-pty 0.9 with a sideloaded conpty.dll

* Good, because it is a maintained crate with Unix support for later.
* Bad, because `conpty.dll` is loaded by bare name through the DLL search order.
* Bad, because there is no Job Object support; assigning the job after spawn races with grandchildren.

### Inbox ConPTY (either host code)

* Good, because nothing extra ships.
* Bad, because the host's OSC 7501 reply never reaches the child, so Claude Code reports no status; OSC 11 is answered by conhost, not by Dardanus.

## More Information

Spike code: `spikes/pty-probe`. macOS/Linux (later) need a Unix PTY path; `dardanus-pty` keeps a small platform trait so a Unix implementation (possibly portable-pty's) can be added without touching callers.
