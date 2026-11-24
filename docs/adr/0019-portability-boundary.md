---
status: proposed
date: 2026-11-24
decision-makers: the user (the port itself, 2026-11-24); the lead for the boundary; open decisions listed in the consequences
---

# Portability boundary: one platform crate, refusal instead of fallback

## Context and Problem Statement

The user decided that Monolith will run on macOS and Linux later (brief §1, §10.8). Today it is Windows-only in practice: 153 `cfg(windows)` sites, 16 source files that call the `windows` crate, 162 `unsafe` blocks, PowerShell dev scripts, an MSVC-only toolchain and CI, and product rules written for Windows paths, the registry, Job Objects and WebView2 (audit: [portability.md](../design/portability.md)). Some non-Windows branches already compile, but several return neutral values (empty files, "no managed policy", missing deny rules). Without a boundary, every new package adds Windows calls wherever it needs them, and the port's cost grows with each one.

Measured on 2026-11-24 from Windows, with stub C tools and nothing linked or run: with a one-line manifest change and about 60 lines of throwaway stubs, `cargo check` of the whole workspace (libraries and binaries) passes for `aarch64-apple-darwin` and `x86_64-unknown-linux-gnu`. So the compile is cheap; the behaviour behind the boundary is the work, and it is untested.

## Decision Drivers

* Windows behaviour, tests and performance must not change (the reference platform, brief §1).
* Hard constraints hold on every OS: unmodified CLI (§3.1), credentials untouched including the Keychain (§3.2), honest identity (§3.3), no policy bypass (§3.8).
* A wrong platform fallback is worse than a missing feature: guards, deny rules and policy must fail closed.
* Parallel feature work continues: the boundary must not need a big merge.
* Dependencies: the licence rules of brief §12.4 and the user's U5 (no LGPL).

## Considered Options

* A. One crate `monolith-platform` with a per-OS implementation behind a small set of functions and five traits (chosen).
* B. `cfg` blocks in each crate, as today, plus a lint.
* C. A third-party cross-platform layer (`portable-pty`, `notify-rust`, `rfd`, Tauri plugins for shell, dialog and notification) instead of our own.
* D. Windows-only until the port starts; design the boundary then.

## Decision Outcome

Chosen option: **A**, with B's lint as its enforcement and C's crates as *implementation details inside* the platform crate where their licence and behaviour fit (each one needs its own row in the ADR's follow-up list).

* All OS calls live in `monolith-platform` (`windows/`, `unix/`, `macos/`, `linux/`). Other crates use its functions or the traits `PtyHost`, `ProcessTree`, `SafeFs`, `PolicySource`, `ShellHost`.
* The `windows` and `webview2-com` crates, `std::os::windows` and Win32 imports outside the crate are refused by a gate step (`scripts/check-platform.mjs`) with an allowlist that only shrinks (P-01).
* Paths are compared through a `PathPolicy` value, never `cfg!(windows)`. Deny rules fold case and normalise to NFC on every OS.
* **Refuse, never approximate.** A non-Windows function without a real implementation returns a typed error (`Unavailable`, `Unsupported`), and the UI says so. No empty, false or default values stand in for one.
* A process tree on Unix is a process group (plus the Linux subreaper and `PDEATHSIG`, and a watchdog on macOS) until a stronger mechanism is chosen; the ADR of P-07 records the choice and its residual risk.

### Consequences

* Good, because each platform has one place to implement and one set of contract tests; new features cannot add Win32 calls unnoticed.
* Good, because the workspace compiles for macOS and Linux early (P-02, P-03), which keeps the cost from growing.
* Bad, because a mechanical move of about 4,500 lines (est.) touches files that other packages work on; it is scheduled for a quiet point, and P-01 to P-04 need no such move.
* Bad, because some Windows guarantees have no Unix equivalent (kill-on-close Job Objects, listing hard-link names, case rules of one volume type); the port documents each gap and its residual risk instead of claiming parity.
* Open for the user: the order of platforms, distribution and notarisation, the browser pane outside Windows, the macOS base environment, hard-link policy, TLS on Linux, toolchain downloads (portability.md §10).

### Confirmation

* The gate step `platform` fails on a new Win32 use outside the allowlist; the allowlist is reviewed with every move package.
* A CI or local `cargo check` for `x86_64-unknown-linux-gnu` and `aarch64-apple-darwin` (P-03) fails when a change breaks the compile on another OS.
* The existing Windows tests pass unchanged in every move commit; each moved function has a contract test that later runs on Unix too.
* Security rows T16-T18 are re-verified per engine before any non-Windows build ships (P-13).

## Pros and Cons of the Options

### A. One platform crate

* Good, because it has one boundary, one set of contract tests, and reviewers see every OS call in one place.
* Good, because it does not change call sites more than once.
* Bad, because it adds a crate and a move of existing code.

### B. `cfg` blocks in place, plus a lint

* Good, because it needs no move.
* Bad, because every crate keeps its own copies of rules (path comparison, spawn, permissions), and the silent-fallback problem stays where it is.

### C. Third-party cross-platform crates as the boundary

* Good, because they exist.
* Bad, because their behaviour was not written for our rules (no absolute-path-only spawn, no explicit environment, a different job model, no reparse walk); each would need its own adapter and licence check anyway.

### D. Wait until the port starts

* Good, because no work is spent now.
* Bad, because Windows calls keep spreading; the compile has already drifted 25 errors, which is cheap today and grows with each package.

## More Information

* Design and audit: [portability.md](../design/portability.md), work packages P-01 to P-17.
* Windows-only decisions this ADR does not change: ADR 0002 (ConPTY host), ADR 0012 (file access), ADR 0013 (terminal panel), ADR 0014 (language servers).
* Related threat rows: ADR 0003 T16-T21.
* Number 0019 is the next free number on `main`; the lead may renumber it at merge, as ADRs from parallel branches have been before.
* Revisit when P-06 is planned, and when the browser pane (L13, W4-08a) is decided for other platforms.
