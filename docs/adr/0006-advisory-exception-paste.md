---
status: accepted
date: 2026-11-22
decision-makers: lead agent
---

# Advisory exception: RUSTSEC-2024-0436 (paste unmaintained) through specta

## Context and Problem Statement

`deny.toml` treats every unmaintained advisory as an error and allows ignores only with a reason and a review note in an ADR. `cargo deny check` reports RUSTSEC-2024-0436: the `paste` crate is no longer maintained. `paste 1.0.15` reaches the workspace only through `specta 2.0.0-rc.28`, which the brief pins exactly as part of the tauri-specta trio (brief §7, §12.4; ADR 0005).

## Considered Options

* Ignore RUSTSEC-2024-0436 by id, with a reason in `deny.toml`
* Relax `unmaintained` to `"workspace"` (direct dependencies only)
* Drop the `specta` feature and hand-write the TypeScript bindings

## Decision Outcome

Chosen option: "Ignore RUSTSEC-2024-0436 by id", because:

* `paste` is a proc-macro. It runs only at compile time and adds no runtime code to any binary.
* The advisory is about maintenance only. It reports no vulnerability or unsoundness.
* An id-scoped ignore keeps the strict policy for every other crate. Relaxing to `"workspace"` would hide future unmaintained transitive crates.

### Consequences

* Good, because the gate stays strict and typed IPC stays generated.
* Bad, because the exception must be revisited: remove it when a specta release drops `paste` (re-check on every tauri-specta trio bump) or when `paste` gets a vulnerability advisory.
