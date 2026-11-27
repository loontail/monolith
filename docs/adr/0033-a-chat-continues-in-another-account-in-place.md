---
status: accepted
date: 2026-11-25
decision-makers: the lead agent (redesign plan R1, R11; accounts-settings.md A5, A6, 6.6, 6.7, decided under the user's delegation of the redesign of 2026-11-24); as-3 for the mechanism
---

# A chat continues in another account in place

## Context and Problem Statement

A chat has one account. The user sometimes wants the same conversation to go on under another of their accounts: a personal chat that turned into work, or the other way round. The brief (§5.5, "Move to another account…") and the research of 2026-11-22 ([profiles.md](../research/discovery-2026-11-22/profiles.md) §0 item 2, §4.1) made that a **new linked chat** under the target, with the original left behind. The redesign draws something else ([accounts-settings.md](../design/redesign/accounts-settings.md) 2.10 to 2.12): the chat itself goes on in the other account, with its title, tabs, draft, worktree and timeline, a divider where it changed and an Undo next to it.

The CLI keeps each account's conversations in that account's own folder (`CLAUDE_CONFIG_DIR\projects`). Resuming another account's conversation is documented flag by flag, but the combination across folders was never run on a real CLI (spike S4), and no signed-in dev account was available to run it.

## Decision Drivers

* Hard constraint 5: an account is an identity. The user names the target in the chat's account menu; nothing picks, orders or offers an account, and limit, error and refusal UI never mention another one.
* Hard constraints 1, 2, 4: the unmodified CLI with documented flags only; nothing of the credentials or `.claude.json` is read or copied; nothing is written to a CLI without the user's message.
* Plan R1: nothing an agent or a transcript says can move a chat; secrets never in the database, logs, argv or IPC.
* Plan R11: the move ships on before S4; a fork the CLI refuses at launch is undone and offered as the hand-off.
* A5, A6: a chat of an organization's account continues only where the user switched that target on; the rule lives in Rust and covers hand-offs.
* F4: the old account's conversation id is never resumed in the new account (that would resume the copy itself, not a fork of it).

## Considered Options

* A. The chat changes its account in place; the CLI forks the conversation in the target's folder at the next message (chosen).
* B. A new linked chat under the target (brief §5.5, research profiles.md §0).
* C. Only "New chat with a summary" (the hand-off), no conversation carried.

For A, two ways to point the target at the conversation: **mechanism B**, a copy of the transcript in the target's own folder and `--resume <id> --fork-session --session-id <new>` (chosen); **mechanism A**, `--resume <absolute path of the source's .jsonl> --fork-session` (not built; S4 step 4 checks it).

## Decision Outcome

Chosen option: **A with mechanism B**, and C beside it for every case A cannot serve.

### The move

* Data (`monolith-core`): `Session.moves: Vec<AccountMove { from, to, from_name, to_name, at, seq, source_vendor_session, vendor_session, from_identity, state: Pending | Done | Failed }>`; each `VendorSessionRef` carries the account it belongs to. `assigned_vendor()` and `account_of()` answer per account, so a resume in the new account never finds the old account's id. `ForkKind` is `Branch | HandOff`; a moved chat has no branch fork.
* `session_continue_preview(sessionId, target)` is a read: what the dialog says (the whole conversation is sent again, plan and organization lines, a model the target does not offer) and a token of what it saw. `session_continue(sessionId, target, token)` is the dialog's Continue: the gate, the target's sign-in, program and policy, the source quiet (no answer, background work, schedule or terminal), a token that still matches, then the copy, the chat's pictures and options carried over, and in one store transaction (`Store::move_session`) the row's new account with its `accountMoved` event. A pending move (nothing said since) is taken back first, in the same click, so the gate, the lines and the conversation are its source account's; continuing back into that account is the undo alone.
* Nothing is launched and nothing is written to a CLI. The user's next message launches `--resume <source> --fork-session --session-id <assigned>` with the target's folder. Before that launch the copy is checked again, and copied again when it went or the source changed (the user went on in a terminal).
* The init guard decides: the assigned id (or one the CLI chose) makes the move Done; the source's id stops the process through its job with `turnFailed { subtype: "continueFailed" }`.
* A chat that never said anything changes its account without a copy (kind `fresh`).

### What is copied (`monolith-adapter-claude/src/stage.rs`)

Read: the names in `<source>\projects\*`, then exactly `<folder>\<id>.jsonl`, `<folder>\<id>\subagents\**` and `<folder>\<id>\tool-results\**`. Written: the same relative paths under `<target>\projects\<same folder>`. Regular files only, each read through a handle opened on the name itself that names a file with one name only (a hard link, to an account's credentials say, refuses the copy like any link); a reparse point anywhere refuses the copy; names on the §3.2 list refuse it; at most 512 MiB for the transcript, 1 GiB and 5,000 files beside it, depth 3. Each file goes to a temp name, is flushed, and is linked into place without replacing anything; the source is hashed while it is copied and once more after (a writer refuses with `sourceBusy`). A file that exists with the same hash counts as copied, with another hash it refuses (`Conflict`). Undo and clean-up remove only files that copy created and nobody changed since. Every step needs the user's click (`UserAction`).

### Undo, a refused fork, a crash

* `session_continue_undo(sessionId)`: while no message followed the move, or for a move the CLI refused: the copy, pictures, options, Bypass opt-in, account, identity and conversations as they were, with `accountMoveUndone`. All or nothing: everything is checked first, the pictures go back (refused with `picturesOpen` while a file of them is open), then the row and its event in one transaction, then the rest from the crash record, which the next start replays when the run dies in between. A move whose source account was removed cannot be taken back (`cannotUndo`): the chat goes on where it is, from the copy there, and a continue from it starts from that account.
* R11: when the CLI keeps the source's id, the move is taken back at once, after its process ended. The chat goes on where it was, and the failed turn's line offers "New chat with a summary" in the account it was moved to.
* `move.pending.<session>` is written before each step and names what was done, and what a copy is about to write before its first file; the next start undoes a move cut short (removing what a copy cut short left: its planned files while they are still the source's bytes, its temporary files, its empty folders) and settles one the CLI took. Copies stay in `move.staged.<session>` and go with the chat or its undo; they are deleted once the CLI took the move only after S4 sets `STAGED_COPY_SELF_CONTAINED` (a fork resumes without its parent's file). Until then the constant is `false`.

### The organization gate

`accounts.continueTo` maps an organization's account to the accounts its chats may continue in, all off at first, switched in Settings › AI accounts (`account_continue_set`). An unknown plan counts as personal for the gate (A6). A row that is off is dimmed in the account menu and opens the switch. Removing an account removes its switches both ways. A chat that goes on in its own account (the summary of a conversation the CLI no longer has) meets no gate.

### The hand-off

`session_handoff_draft(sessionId, target)` builds "Goal: … Done: … Next: …" deterministically from the stored events (title, user messages, checklist, files written, the last answer's first paragraph), cleaned and cut, no tool output, thinking, attachment or path outside the project. `session_start(…, handoffFrom)` starts a new chat under the gate, stores `fork: { kind: HandOff, … }` and `handedOff` on the source; the UI sends the text the user saw and could edit, on the same click. Lineage stops at a hand-off: the new chat shows "Handed off from <title>" and none of the source's events. It is offered where nothing can be carried: in the Continue dialog when the CLI no longer has the conversation, in the menu of a removed account's chat (its folder went with it), on the line of a move the CLI refused (to that account), and on the line "Claude no longer has this conversation" (to the chat's own account).

### What comes along

The conversation as the CLI replays it, worktree and folders, title, draft, model (when the target offers it), effort, Ultracode and the stored timeline. Not: the prompt cache (the first answer reads everything again), session approvals, checkpoints, the other account's memory, skills, MCP servers and plugins, outputs saved by absolute path into the old folder, and Bypass: its mode goes to Ask first and its opt-in is not carried (ADR 0011). Branch children keep their parent's conversation in the old account.

### Consequences

* Good, because the user keeps one chat, and an undo is exact while nothing was said.
* Good, because the CLI forks on its own documented flags; the app only copies a file it can name, in a folder it owns the layout of, and never the account's other files.
* Good, because a fork the CLI refuses costs one failed start and puts the chat back, with the hand-off one click away.
* Bad, because until S4 runs, every move is decided at its first launch, and staged copies stay in the target's folder until the chat goes.
* Bad, because the first answer after a move reads the whole conversation uncached, from the target's limits; the dialog says so.
* Bad, because two accounts' data terms meet in one chat; the gate is off for organizations until the user switches it on, and the dialog names the organization.

### Confirmation

* `monolith-core` model tests: a move changes the account in place and undo puts it back; a hand-off and a moved chat have no branch fork. `monolith-store`: the account and its event are written together.
* `stage::tests`: the transcript and side folders only, a changed file stays, conflicts, missing and doubled transcripts, §3.2 names, caps, depth, a junction anywhere, 50 MB in under a second.
* `apps/desktop/src-tauri/src/sessions/continue_in.rs` tests: the gate, the preview and its refusals, move and undo with copy, pictures and options, fresh, the CLI taking or refusing, copying again before the first launch, the next start after a crash, the hand-off's gate, and that staging needs a click. `handoff.rs`: the summary.
* `crates/runtime-tests/tests/continue_in_account.rs` with fake-claude: the first message forks the copy in the new account's folder, a CLI that kept the source's id is stopped with `continueFailed`, an id the CLI chose is adopted, there and back, a pending branch, after `/clear`, a fork written with its first message, fresh, the target's own cap. `secrets.rs`: no folder, e-mail or prompt text in the logs.
* Vitest: `stores/continue.test.ts`, `chat/failure.test.ts`, `chat/lineage.test.ts`, and `accounts/c5.test.ts` (Continue only from the account menu and its dialogs, never from limit or error UI).
* S4 on the real CLI: prepared in `spikes/s3-s4/run-s4.ps1`, on the user's list ([spikes.md](../research/spikes.md)). Step 2 failing and step 4 passing switches to mechanism A; both failing turns same-provider rows into "New chat with a summary".

## Pros and Cons of the Options

### B. A new linked chat

* Good, because the original stays untouched under its account.
* Bad, because the user then has two chats of one task, with the tabs, draft and worktree in the old one; the redesign draws one chat.

### C. The hand-off only

* Good, because it needs nothing of the CLI and works between any accounts.
* Bad, because only a summary goes along; it stays as the fallback and for every refusal.

### Mechanism A, the path form

* Good, because nothing is copied.
* Bad, because the target's CLI reads a file in another account's folder, and whether it writes its fork beside it is unverified; it is the fallback S4 may choose.

## More Information

* Supersedes: brief §5.5 "Move to another account…" (a new session in the target) and research profiles.md §0 item 2 and §4.1 (`ForkKind::Account`). Hard constraint 5 is unchanged.
* Amends ADR 0011: a move never carries Bypass; the mode goes to Ask first and the opt-in is not copied.
* [docs/design/accounts.md](../design/accounts.md), "Continue in another account", for commands, events, keys, mocks and scenes. Report: [as-3](../reports/as-3.md).
