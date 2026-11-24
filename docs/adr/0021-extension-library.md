---
status: proposed
date: 2026-11-24
decision-makers: the user (D5, 2026-11-22); lead agent (L15); W4-06 (the rules below)
---

# Extension library: the CLI's own commands, on a click, shown first

The number 0021 is the next free one on `main` at 3b9d1ab; it may change at merge.

## Context and Problem Statement

The user asked for a library of skills and MCP servers (user priority 7; roadmap W4-06). Installing a plugin runs third-party code, may run a command a marketplace declares, writes the account's settings and may store secrets. Dardanus must not read credential files (hard constraint 2), act without a click (4), work around a managed policy (8) or contact a catalog without opt-in (12). Contract: [design/extensions.md](../design/extensions.md) "Library".

## Decision Drivers

* Hard constraints 2, 4, 8, 10, 11, 12, and D5.
* The plugin files on disk are internal formats; the CLI's `--json` output is documented.
* CLI output, catalogs and marketplaces are hostile text.

## Considered Options

* A. Run the CLI's own `claude plugin …` commands on a click (chosen).
* B. Read and write the plugin files and settings directly.
* C. Open the CLI's `/plugin` view in a terminal.

## Decision Outcome

Chosen option: **A**.

* **One click, one command, shown first.** The dialog shows the arguments the adapter will pass. Never `-y`; a declared command runs only on its own click, with the hash the CLI reported and this app showed, once.
* **The adopted default login asks once more** before every run. A managed policy refuses every change, confirmed or not.
* **Nothing runs on open** except reading extension folders and settings keys. The CLI's lists wait for a click until V2 shows that they stay offline. MCP servers are asked only on a click; the probe is a chat launch without a message, behind the folder's trust.
* **No catalog of our own.** Marketplaces are only those the user added; the official one is offered once. All traffic is the CLI's.
* **Secrets on stdin**, never on a command line, in a log or in the store.

### Consequences

* Good, because the CLI keeps its own formats, checks and policy, and what the user approved is what runs.
* Good, because a spoofed result line, a hidden character or a swapped command does not reach an install.
* Bad, because a slow clone holds the account's CLI lock, so another command or a launch of that account waits.
* Bad, because the policy lock is all or nothing: a `PolicyView` carries no plugin ids.
* Bad, because auto-update can change a plugin after its review; the row says when it is on.

### Confirmation

* `crates/runtime-tests/tests/library.rs`: one test per Accept line. Twelve guards were each broken on purpose from a green baseline, and each break was caught.
* `lib/library/library.test.ts`, including scans that only a click calls the CLI.
* V2 (W3-09) confirms the shapes and the offline lists on the real CLI ([reports/w4-06.md](../reports/w4-06.md)); accepted after that.

## Pros and Cons of the Options

### B. Read and write the plugin files directly

* Bad, because the formats are internal, and secrets sit in files Dardanus must not touch.

### C. The CLI's `/plugin` view in a terminal

* Good, because it needs no contract.
* Bad, because it cannot show what will run, ask once more for the default login, or work in structured chats.

## More Information

* Roadmap W4-06, D5, L15; research: `docs/research/discovery-2026-11-22/extensions.md` and `extensions-cli-help.md`.
* W4-07 adds MCP servers and registries on the same rules.
