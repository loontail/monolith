---
status: accepted
date: 2026-11-25
decision-makers: the user (the redesign's order, 2026-11-24: finish every function, the reference's chat menu); the lead agent (docs/design/redesign/plan.md); CH-4
---

# A chat may be opened in its CLI's own terminal

## Context and Problem Statement

A chat runs on the structured transport and has no terminal (ADR 0008); the terminal panel hosts the user's own shells and never a chat (ADR 0013). Some things only the CLI's own interactive screen does (its own commands, its trust question, its views), and users asked to "continue in a terminal". Until now the chat menu showed command lines to copy into the user's own terminal (`session_terminal_command`): a teaser that still needed the user to find the right account folder, and that nothing kept from running beside the chat's own process on the same conversation, which loses messages. The redesign's chat menu has "Open in terminal" (docs/design/redesign/chat.md 2.3, 2.14, 6.4, H13).

## Decision Drivers

* C1, unmodified binary: the installed CLI by its absolute path, nothing patched or added.
* C3, honest identity: the environment of a `claude` that Monolith starts is Appendix B's.
* C4, human-initiated input: nothing the app chooses reaches the program; only the user's keys and pastes.
* One process per conversation (brief §5.7): two processes on one conversation lose messages.
* ADR 0013's separation: no session code writes to a shell.

## Considered Options

* A. Monolith starts the CLI on the chat's conversation in a tab of the terminal panel, locks the conversation while it runs, and marks where it left off (chosen).
* B. Keep the copied command lines.
* C. Start the CLI in an external console window.

## Decision Outcome

Chosen option: **A**.

* **What runs.** `ClaudeAdapter::resume_command_blocking`: the CLI the gate accepts, `--resume <conversation>` (a Monolith-assigned or transcript-backed UUID, never a path), in the chat's folder (its worktree's for a worktree chat), with the account's utility environment of Appendix B, as the sign-in console has it: its config folder (unset for the adopted default login), `TERM_PROGRAM=Monolith`, its allowlist, and a worktree's ports. No bridge token, no plugin, no generated settings, no other argument. Before it: a sign-in, the folder's trust and credential helper, the CLI's gate and the policy's version range, as for a launch.
* **The lock.** The chat's own process ends first: quietly when idle, after "Stop and open in the terminal?" when work runs. Then the launch lock of the chat's id and its conversation, with a slot of the account, is held until the program ends: the chat cannot start meanwhile (`conversationOpen`), and the account's cap counts it.
* **The one bridge.** `src-tauri/chat_terminal.rs` is the only file that knows chats and shells (a source scan); in the window, `$lib/chatTerminal`. It starts the program through the shell host with a label ("Claude: <title>"), a tag (the chat's id) and an `on_exit`; to the panel it is a tab like any other, whose only input is the panel's input gate. Nothing writes into it and nothing reads it back: the transcript gets a divider "Continued in the terminal, 19:42"; what happened there is the CLI's own history.
* **Its end.** The program's end releases the lock and stores `chatTerminal {open: false}`; the app's exit ends it with every shell; a crash's leftover is closed at the next start. Archive and Delete end it after their own question.

### Consequences

* Good, because "continue in a terminal" works with one click, under the chat's account, without a second process on the conversation.
* Good, because the CLI's own trust question and commands are answered by the user in the CLI itself.
* Bad, because the transcript has a gap for that stretch; the divider says so.
* Neutral: a reloaded window attaches the running program from `shells_list` (its label and tag); such a tab cannot restart it, its chat can.

### Confirmation

Runtime tests (`crates/runtime-tests/tests/chat_terminal.rs`): the argv and environment, the folder per account, the refusals, the lock against a chat start. Unit tests: a started program's name, tag and single end, nothing written into it (`shells/tests.rs`), the bridge scan in Rust and TypeScript, the click-handler guard over `resume_command_blocking`, the window's panel and chat actions.

## More Information

Amends the notes of ADR 0008 (a chat has no terminal view; its CLI may run in a terminal tab of its own on the user's click) and ADR 0013 (the panel hosts the user's shells and, through this bridge, a chat's CLI).
