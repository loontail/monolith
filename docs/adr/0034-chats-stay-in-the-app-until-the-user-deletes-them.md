---
status: accepted
date: 2026-11-27
decision-makers: the user (2026-11-25, ruling R29 of docs/design/redesign/plan.md); the lead agent for the retention part (qa-core-a); the user may override it
---

# Chats stay in the app until the user deletes them: no terminal hand-off, no automatic archive, no purge by age

## Context and Problem Statement

The redesign's chat spec drew three ways for a chat to leave Monolith's chat view without the user's say on each one. "Open in terminal" (chat.md H13, 6.4) handed a conversation to the CLI in a tab of the terminal panel and locked the chat while that tab ran. An automatic archive (`chat.archiveAfterDays`, 30 by default, plan R16) archived chats not used for that long, at start and once a day. Brief §5.6 drew a transcript archive and a retention mirror that would purge Monolith's own records by age. On 2026-11-25 the user asked to remove "Open in terminal" and not to build the automatic archive (plan R29, which voids R16). The quality round (qa-core-a) found the rest: a purge by age with no caller, an archive folder and its deny rule, and a startup "archive pass" that logged "not implemented yet".

## Decision Drivers

* Hard constraint 4: a chat's stdin is written only from a user action in the chat view. A second place that runs the conversation (a terminal tab with its own input rules) doubles what has to be proven.
* The user decides when a chat goes out of sight and when its record goes.
* No teasers: nothing is drawn or logged for a function that is not built.

## Considered Options

* Build what the spec drew: Open in terminal with a lock, archive after N days, a retention mirror.
* Keep chats where the user puts them: one chat view, archive and delete on a click only, nothing purged by age.

## Decision Outcome

Chosen option: "keep chats where the user puts them", because it is what the user asked for and it leaves one path to a chat's process.

* **No terminal hand-off.** A conversation runs only in Monolith's chat view on the structured transport (ADR 0008). There is no menu item, bar or divider for the terminal, no `resume_command`, no `CommandSpec` for a terminal resume (the type stays for the sign-in and MCP sign-in commands), no `terminalResume` capability, and no lock of a chat by a terminal tab. The user can still run the CLI in a terminal of their own; nothing in Monolith offers it.
* **Archive by click.** The chat menu has four items: Rename, Branch, Export and Archive; an archived chat has Rename, Export, Unarchive and Delete (chat.md 2.3, 2.15). Archive shows a notice with Undo, asks first when the chat is working, and leaves no process; Unarchive is on the archived chat's bar and in its menu. There is no setting, no pass at start or once a day, and no event or notice about chats archived for the user.
* **No purge by age.** Monolith's record of a chat (its events, attachments and search entries) stays until the user deletes the chat. Delete removes Monolith's record; the CLI keeps its own transcript until its own cleanup (`cleanupPeriodDays`, which Monolith pins to 3650 in a chat's `--settings` unless a managed value applies), and the dialog says so without a number of days. Monolith copies no transcript into an archive of its own; a resume names a conversation id, never a path.

### Consequences

* Good: one place drives a chat's process, and the hard-constraint tests (`control`, `user_actions_come_only_from_click_handlers`) cover it whole. Nothing disappears from the side bar on its own.
* Good: less code: the terminal command, its dialog and strings, the archive key, its row and pass, the purge functions and the archive folder are gone.
* Bad: the data root grows with every chat until the user deletes chats; a large history stays in the database and the search index.
* Neutral: a user who wants the CLI's own interface on a conversation resumes it in a terminal by hand.

### Confirmation

`lib/chat/menu.test.ts` ("has four items, an archived chat four too, and nothing of a terminal"); `git grep` for `archiveAfterDays`, `session_terminal_command`, `resume_command`, `terminalResume` and `purge_older_than` finds nothing in `apps/`, `crates/`, `plugins/` and `scripts/` (the documents keep them as history or call them void); `monolith-core`'s `paths::tests::resolves_home_and_defaults` asserts that no protected folder is an `archive` ("no transcript archive"), and `plugin::deny_rules`' test lists every deny rule, none for an archive. qa-core-a removed the startup "archive pass" line (its item 3) and the archive folder, its deny rule and the resume by path (its item 14).

## More Information

Plan R16 (void), R29; chat.md H13, 2.3, 2.15, 6.4 (void); brief §5.6 (amended by qa-core-a); reports [ch-4](../reports/ch-4.md), [qa-core-a](../reports/qa-core-a.md). Revisit if the user asks for a hand-off to the terminal or for cleanup by age; either needs its own ADR.
