---
status: accepted
date: 2026-11-27
decision-makers: the user (2026-11-25, ruling R12 of docs/design/redesign/plan.md); the user may reverse it when Codex is wanted
---

# One AI provider for now: Claude Code on its own adapter, Codex postponed

## Context and Problem Statement

The approved reference draws two coding-agent CLIs: Claude Code and Codex, with a tile for each in Link account, rows in About, Codex accounts in the lists and a hand-off between providers. The spec [providers-codex.md](../design/redesign/providers-codex.md) planned a provider kit (a trait every adapter implements, a registry, capability words in the UI), a Codex adapter on its app-server protocol, a fake-codex and the Codex parts of every area. Package pc-1 began to move the Claude adapter's files under that kit. On 2026-11-25 the user said: do not do Codex for now.

## Decision Drivers

* No teasers: nothing is drawn for a provider that cannot be linked.
* The hard constraints (brief §3) are proven against one adapter's code; a kit layer with one implementation adds indirection those tests must see through.
* The Codex work done so far must not be lost.

## Considered Options

* Build the provider kit now with Claude as its only implementation, and Codex later.
* Work directly on today's Claude adapter, and postpone the kit with Codex.

## Decision Outcome

Chosen option: "work directly on today's Claude adapter", because the user postponed Codex and a kit with one member would be built on guesses.

* Every chat, account and tool page runs on `monolith-adapter-claude`. There is no provider kit, registry or trait layer, and where a spec names provider-kit or PC types, the code uses the Claude adapter's own.
* No Codex adapter, fake, tile, row, word, icon or setting exists, and nothing stands in for the reference's Codex rows: they are left out. `.codex/config.toml` is not a guarded file.
* About's notice names no provider ("Not affiliated with the AI providers it works with"); the README's names Anthropic and Claude Code, the one CLI Monolith runs (hard constraint 6, `ipc::app`'s README test). The UI names Claude Code where it means the program.
* pc-1's unfinished work is kept on the branch `keep/pc-1-codex` (and the stash "pc-1-stopped") and is not merged. ADR number 0026, planned for pc-1's kit, stays free for it.
* providers-codex.md stays as the plan for later, marked postponed; the Codex lines of the other specs describe nothing that is built.

### Consequences

* Good: the code has one adapter and no abstraction it does not use; every safety test reads the code that runs.
* Good: the reference screens are matched without empty or disabled Codex places.
* Bad: adding Codex later means extracting the kit then, over code that grew without it; providers-codex.md's file map will be out of date and must be checked again.
* Neutral: AI accounts are Claude accounts; Git profiles and browser profiles do not depend on the provider (plan R27).

### Confirmation

`git grep -i codex` over the code finds no adapter, crate, component, setting or string: only vendor scans (`ipc::app`'s `the_product_carries_no_vendor_name`, a Git words test), the language servers' environment filter that drops `CODEX_*` names, and an example in the doc of the vendor id. The quality round's reports list the left-out Codex rows as deliberate deviations.

## More Information

Plan R12; [providers-codex.md](../design/redesign/providers-codex.md) (postponed); `keep/pc-1-codex`. Revisit when the user asks for Codex: start from that branch and spec, and give the kit its own ADR (0026).
