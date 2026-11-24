---
status: accepted
date: 2026-11-24
decision-makers: lead agent (D5, adopted under the user's delegation of 2026-11-22); W4-07 (the rules below)
---

# MCP servers from registries: opt-in, mapped by the core, added on stdin

## Context and Problem Statement

The user asked for a library of MCP servers (user priority 7; roadmap W4-07). A registry is a public list anyone can publish to; adding an entry makes Claude Code run its code on every start, and often needs a secret. Dardanus must contact nothing without opt-in (hard constraint 12, D5), keep secrets off command lines, logs and its own storage (2), act only on a click (4) and respect a managed policy (8). Contract: [design/extensions.md](../design/extensions.md) "MCP servers and registries". Builds on [ADR 0021](0021-extension-library.md).

## Decision Drivers

* Hard constraints 2, 4, 8, 11, 12 and D5.
* Registry entries are hostile text with a supply-chain risk behind them.
* `claude mcp add -e KEY=value` puts values on a command line.

## Considered Options

* A. Registries asked by Dardanus on a click, entries mapped in Rust, added with `claude mcp add-json <name> -` (chosen).
* B. Link out to the registries' web pages; the user adds by hand only.
* C. The webview fetches and maps, and hands the finished command to the core.
* D. Write `.claude.json` and `.mcp.json` directly.

## Decision Outcome

Chosen option: **A**.

* **Opt-in twice.** A registry is off until its switch is turned on, and a request is a click. Nothing is asked at startup, on open or while typing. Answers stay in memory for an hour.
* **One HTTP stack.** The language-server manager's fetcher (ADR 0014), with a mode that also takes plain http to this computer. Redirects stay on the registry's host; Anthropic and OpenAI hosts are refused everywhere.
* **The core maps entries.** Only pinned packages and https URLs; anything that would change what runs (program options, another package registry, a range, a tag) makes an entry not installable. The webview names the entry and the values.
* **Values on stdin,** a client secret in one child's environment; shown masked; scrubbed from messages; never stored.
* **Only the plan that was shown runs,** once (a salted digest). A button takes one single click, none in its first 700 ms, and the focus starts on Cancel.
* **Policy per server,** read the strict way where a list has variables. The CLI checks again.

### Consequences

* Good, because what the user reviewed is what runs, and a page script or a changed entry cannot swap it.
* Good, because a registry sees a search text and a plain user agent, and only after two decisions of the user.
* Bad, because many entries cannot be installed here (bundles, unpinned versions, options for the program).
* Bad, because pinning does not vouch for the code: the dialog says that anyone can publish and that code is downloaded on every start.
* Bad, because the v0.1 API is a preview; a changed shape reads as `registryShape`.

### Confirmation

* `crates/runtime-tests/tests/library_mcp.rs`, adapter `extmcp` and `mcp_registry`, desktop `registry`, `lib/library/mcp.test.ts`; the mutation checks and the live check in [reports/w4-07.md](../reports/w4-07.md).
* V2 confirms `add-json -`, `remove`, `logout` and `login` on the real CLI.

## Pros and Cons of the Options

### B. Link out only

* Good, because nothing is fetched.
* Bad, because the user copies commands from web pages, unpinned and with secrets on the command line.

### C. The webview maps

* Bad, because the command would come from the least trusted part.

### D. Write the files

* Bad, because `.claude.json` is never touched (hard constraint 2).

## More Information

* Roadmap W4-07; extensions research §3.3, §4.2, §4.3, §4.6.
* Threat rows (proposed, numbers at merge): a hostile registry entry (mapping, pinning, cleaning, the review); a registry as a network surface (opt-in, click, host checks, caps); secrets of added servers (stdin, masking, scrubbing, no storage).
