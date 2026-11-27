---
status: accepted
date: 2026-11-27
decision-makers: the lead agent (ruling R25 of docs/design/redesign/plan.md, chat.md open question 2) under the user's order of 2026-11-24; the user may override it
---

# A new worktree inherits its project's trust only when it runs exactly what the user trusted there

## Context and Problem Statement

Monolith's trust gate (ADR 0008, chat-structured.md §1) refuses to start a chat in a folder until the user has clicked "Trust this folder" for exactly what the folder runs under `claude -p`: its settings hooks, `env` keys, helper commands, plugins, MCP servers, instruction files, skills, agents and commands, hashed into a fingerprint. A Monolith worktree (ADR 0010) is a folder of its own, so its chats need their own trust, recorded per worktree. A worktree made from a trusted project's branch holds the same files, yet each new one asked again with the same list, which teaches the user to click through it. Hard constraint 10 says Monolith never accepts trust for the user.

## Decision Drivers

* Hard constraint 10: no trust record without a click of the user on a trust dialog.
* A trust dialog that repeats an answer already given is noise that wears down the answers that matter.
* Anything the worktree runs that the user did not see in the project must be asked about.

## Considered Options

* Every worktree asks, as any folder does.
* A worktree inherits its project's trust when the trust items are equal, else asks.
* A worktree always inherits its project's trust.

## Decision Outcome

Chosen option: "inherits when the trust items are equal", because the user's click on the project's dialog covered exactly those items, and nothing more is let through.

* With every trust record of a project Monolith keeps its **portable fingerprint**: the same hash of the trust items without the folder's path.
* When a chat starts in a worktree that has no record of its own (or one that no longer matches), the worktree inherits the trust only if its own portable fingerprint equals the one recorded with the project's trust and nothing blocks (a project `apiKeyHelper` always does). The worktree's own record is then written with its own fingerprint, and the log says "worktree trusted as its project".
* One hook more, one setting changed, an untrusted project, or a project whose record has no portable fingerprint: the worktree's own trust dialog asks, as for any folder.
* A later change in the worktree asks in the worktree, unless the worktree again runs exactly what the project's trust covers; the project's record is never changed by a worktree.
* The CLI's own trust is never accepted for the user, in a worktree or anywhere else.

### Consequences

* Good: a worktree made from a trusted branch starts its first chat without a second dialog, and every dialog the user sees lists something new.
* Bad: the trust given to the project's items reaches every worktree of that project that holds them, also one made later; the user who wants to look again removes the project's trust.
* Neutral: Monolith's own edits of a settings file move the project's record with them (ADR 0032, `rebase_after_own_edit`); a worktree's record is not touched by them.

### Confirmation

`trust.rs` test `a_worktree_inherits_the_trust_only_on_an_equal_fingerprint` (equal, one hook more, one setting changed, project not trusted); qa-git's live walk of a new worktree.

## More Information

Plan R24 (hooks are accepted at first sight in a trusted project), R25; chat.md 6.7; ADR 0008, ADR 0010, ADR 0032.
