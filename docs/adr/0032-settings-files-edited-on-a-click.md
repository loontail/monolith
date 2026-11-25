---
status: accepted
date: 2026-11-25
decision-makers: the user (the redesign's reference and order, 2026-11-24: the app's own restrictions may be lifted); the lead agent (docs/design/redesign/plan.md R1, R2, R20, R23); CT-3
---

# Monolith edits Claude Code's settings files, one entry per click

## Context and Problem Statement

Until now Monolith wrote no settings file of the user: everything was generated per launch (brief A.1), and the Permissions view was read-only (roadmap L2). The approved picture removes permission rules in Settings, and switches skills, servers and hooks off there. The CLI has no command for any of these. The files are the user's: they hold comments' worth of layout, `env` values that may be secrets, and they are written by the CLI and by editors at the same time. What a folder runs is also what the user trusted it for. How does Monolith change such a file without losing, leaking or widening anything the user did not click on?

## Decision Drivers

* One click changes one entry. Every other byte stays: order, indent, line ends, the BOM.
* Nothing is lost to a write of the CLI or of an editor in between.
* No link leads a write (or a read) elsewhere; managed files and credential names are out of reach.
* No copy of a file that may hold secrets, no path, rule or command in the log.
* The page must not be a way to put a rule in: nothing that reaches the page may allow anything (R1).
* An edit made here must not ask for the folder's trust again, and must not hide a change made elsewhere.

## Considered Options

* A. A writer of typed operations over the file's own text, with the version the page saw (chosen).
* B. Parse, change and write the whole file.
* C. The CLI: `update_settings` of a running chat, or keystrokes into `/permissions`.

## Decision Outcome

Chosen option: **A**, in `settings_edit.rs` and `json_edit.rs` of the adapter.

* **Files are a type.** `SettingsFile` is the account's `settings.json`, a project's `.claude\settings.json` or its `.claude\settings.local.json`. IPC names one as `SettingsPlace`; the core finds the path. The organization's are refused (`managed`). `.mcp.json` stays the CLI's (`mcp add`, `mcp remove`), `.claude.json` is never opened.
* **Operations are a type.** `SettingsOp`: a rule out or back, a skill, a server by name, a project server, a hook out, back or replaced. A page sends no JSON. An Undo names a removal of this run, which the core keeps in memory with the rule's own text; so the page can put nothing in that was not there. A rule comes back between its old neighbours, whatever else was taken out or put back.
* **Reading.** The file's folder chain is held (`monolith_workspace::held`), a link or a second name below it is refused, at most 1 MiB of UTF-8, strict JSON, 64 levels, no key twice: with two of a key the edit could hit the one that is not read. A missing or empty file is an empty object.
* **Editing.** The text is one splice: the entry and its separator. What is taken out keeps its own spelling and the space around it, so putting it back restores the bytes; a hook goes with the group and event it was alone in. New entries are written in the file's indent and line ends. An emptied permission list stays; the keys of the switches go with their last entry, so off and on is the same file.
* **Checking.** The same operation is applied to the parsed old value; the new text must parse to exactly that, else nothing is written.
* **Writing.** The caller's `etag` (SHA-256 of what it read) must match, else `settingsChanged`; an Undo, which carries all it needs, takes the file as it is once its turn comes (`Known::Now`, read under the file's lock), and the changes of one list go one after another, so an Undo counts its place after the change before it. A temp file in the folder is flushed, the file is read once more and compared with what was edited, then `ReplaceFileW` swaps it in (ACL, attributes, streams kept). One change per file at a time; the account's file also waits for the account's CLI commands and is left alone while the account signs in or is removed. A `settings.local.json` that is made is added to the repository's `info/exclude` when Git lists it as new, as the CLI does for the one it makes.
* **Trust.** Permission rules, skill states and denied servers are not in the fingerprint, so removing a rule never asks. For the rest, `rebase_after_own_edit` records the new fingerprint when the old one was the trusted one and the two reports differ only in this file, and the file makes exactly what was read and what was written. A report now keeps its canonical form as digests by path (`TrustReport::parts`), so a changed value that no item of the dialog shows (an `env` value) is a difference too. In every other case nothing is recorded and the dialog asks. Worktrees and chats keep their own records.
* **The user's own setup** (the adopted default login) is changed only after its own question, once per account and run; the core refuses without it (`ownSetup`).
* **Clicks only.** Every edit takes the `UserAction` proof, made in the handler (ADR 0009's rule, the source scan has `settings_files::edit(`). Nothing from a bridge, a hook or the agent reaches it. In the window, the store sends a change only for the user's own click (`isTrusted`), and the clicks on one file go one after another, each with what the one before left of the file.

### Consequences

* Good, because the rules are listed and removed with no chat, no CLI process and no sign-in.
* Good, because the same writer serves Tools (CT-4): what it may write is the list above and nothing else.
* Good, because a rule removed by mistake (a Deny one widens access) is one click from coming back, byte for byte.
* Bad, because a settings file with comments, or one that is a link, is not edited here: the page says so and opens it.
* Bad, because a write of the CLI between the last comparison and `ReplaceFileW` (well under a millisecond) would be lost.
* Neutral: the CLI's `ConfigChange` hooks of running chats fire on an edit, as for any other editor. In a shared `settings.json` the edit shows in Changes, as intended.

### Confirmation

* Property tests over generated files and operations (`settings_edit/tests.rs`): the value is as it should be, the undo is byte for byte, the check sees an edit that hit something else; a 400-line file changes by one line; links, read-only, busy, changed, broken and large files.
* `held.rs`: the held folders, the conflict right before the swap, kept attributes. `trust.rs`: the parts are what the fingerprint is made of.
* `settings_files.rs`, `permission_rules.rs` (desktop): trust follows its own edit only, the Undo order, the account's CLI lock, Git's exclude line, `only_the_settings_page_removes_rules`.
* `runtime-tests/settings_rules.rs`: a running fake chat follows the removal and the undo, and nothing is written to it.

## Pros and Cons of the Options

### B. Parse and write the whole file

* Good, because it is ten lines.
* Bad, because `serde_json` sorts the keys here and loses the layout: the first click would rewrite a file the user keeps in a repository.

### C. The CLI

* Good, because it is the files' owner.
* Bad, because it needs a running chat in the right folder, `update_settings` is undocumented for this and writes one layer only, and scripted keystrokes are out (C4).

## More Information

[design/permissions.md](../design/permissions.md), [redesign/context-tools.md](../design/redesign/context-tools.md) 6.8, 6.9, ADR 0008 (trust), ADR 0012 (writes), ADR 0024 (MCP servers through the CLI). This replaces the sentence "Never edit the user's settings files" of brief A.1 for these operations, and roadmap L2.
