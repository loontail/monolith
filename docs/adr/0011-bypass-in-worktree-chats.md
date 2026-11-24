---
status: accepted
date: 2026-11-24
decision-makers: lead agent (roadmap D2, decided "as written" under the user's standing delegation of 2026-11-22); the user may override it
---

# Bypass in Dardanus worktree chats

## Context and Problem Statement

After the first real chat the user asked for bypass permissions mode (bugs-reported.md §1). Hard constraint 7 (brief §3.7) allows bypass only per session, opt-in, inside a Dardanus worktree, and only where policy allows. Roadmap decision D2 keeps the constraint as written: Dardanus worktree chats only, never the project's own checkout, never a default. Worktree chats exist since W2-11 (ADR 0010). This ADR records how a chat gets bypass, which flags a launch passes, what happens across restarts, what the opt-in dialog says, and how refusals are handled. The research is protocol.md P5 and §1.11, cli-features.md §4 and §9 item 6, ux-audit.md P0-3, and amendments CLM-17, CLI-03, SET-58 and SET-59.

## Decision Drivers

* C7: bypass only per session, opt-in, in a Dardanus worktree, where policy allows. SET-58 names three enablers: `--dangerously-skip-permissions`, `--permission-mode bypassPermissions` and `--allow-dangerously-skip-permissions`. It also names `permissions.defaultMode: bypassPermissions` in a settings file.
* C8: the policy (`permissions.disableBypassPermissionsMode: "disable"` in any scope, `--restricted`, server-managed values) wins, and the CLI's refusal is authoritative. Dardanus never works around it.
* C4: the opt-in and the pick are the user's clicks. The CLI shows no bypass warning in `-p` (CLI-03), so Dardanus's own dialog is the only per-session confirmation. Dardanus never writes `skipDangerousModePermissionPrompt`.
* C10 and C11: the worktree folder keeps its own trust (ADR 0010), and nothing from a bridge endpoint can turn bypass on.
* The facts (2.1.330): `--allow-dangerously-skip-permissions` only makes the mode selectable, and `set_permission_mode bypassPermissions` then switches to it. A session started without an enabling flag cannot enter bypass. A resume never restores bypass. Deny rules, ask rules and the actions no mode approves (AskUserQuestion, `requiresUserInteraction` tools, critical-path `rm`) still reach the permission host.
* SET-59 and CLM-17: with bypass available, plan mode does not block edits, and Dardanus's runtime plugin and `--settings` file become writable without a prompt.
* L7: red means error or danger. Bypass shows a red outline with a shield-off icon and the word "Bypass", never colour alone.
* L21: every restart that Dardanus performs says "Approvals you gave in this chat will be asked again".

## Considered Options

* A. Worktree chats only, a per-chat opt-in confirmed each time, and the allow flag on every launch of an opted-in chat (D2 as written; chosen).
* B. Bypass in the project's own folder too, like the official Desktop app.
* C. `--dangerously-skip-permissions` on the launches of an opted-in chat.
* D. An opt-in remembered per project, or a default for new chats.

## Decision Outcome

Chosen option: A, because it is constraint 7 as written. It uses the least-privilege enabler: the mode becomes selectable but is never entered without the user's pick. B and D need the user's explicit override of constraint 7 (cli-features.md §4), and D2 declined them.

### Where (the adapter checks it, not the UI)

`dardanus_adapter_claude::bypass::place_block` passes a chat only when all of these hold:

* `StartSession.worktree` is set. This is the registry row the desktop read from the store (`worktrees::usable`).
* The session is recorded in that worktree, and the worktree belongs to the chat's project.
* The worktree was not removed.
* Its branch is a `dardanus/` branch.
* Its folder is in a Dardanus location: `<DARDANUS_HOME>\worktrees\<12 hex>\<name>`, or `<checkout>\.dardanus\worktrees\<name>` once the location flips. It is never the checkout itself and never the CLI's own `.claude\worktrees\*`. The path has no `.` or `..` parts.
* The folder is a linked worktree: its `.git` is a file, not a folder.

Anything else is `notWorktree`, `worktreeRemoved` or `notDardanusWorktree`. The UI groups them as "Not a worktree chat" and "This worktree was removed".

### Policy

* Pre-check: `policy_block` reads W2-12's PolicyView. `permissions.disableBypassPermissionsMode: "disable"` from any scope Dardanus can read (managed, user, project, local) turns bypass off ("Turned off by policy").
* When it applies:
  * turning the opt-in on reads the view again for the chat's folder;
  * a pick of Bypass uses the view of the chat's latest launch;
  * every launch reads it again (`prepare`).
* `disableAutoMode` turns off Auto only (W2-12) and has no effect on bypass.
* Server-managed values and `--restricted` are not readable. The CLI's refusal is the answer for them, shown as is:
  * a refused `set_permission_mode` is `modeRefused` with the CLI's text, and the mode is not kept;
  * a launch the CLI refuses ends with the CLI's message in `processExited.error`.

  Nothing retries, and no flag is changed to get around a refusal.

### The opt-in

* Per chat, stored apart from `ChatOptions` (`chat.bypass.<sessionId>`), so no new chat, project setting or default can carry it.
* It is set only by `session_set_bypass_opt_in(sessionId, on)`. The UI calls it on "Turn on bypass" in Dardanus's dialog, which it shows each time the opt-in is turned on, or on "Turn off".
* `session_start` refuses a new chat in Bypass.
* The opt-in lasts for that chat across transparent restarts and app restarts until the user turns it off. Later work packages that branch, fork or continue a chat elsewhere (W3-12, W4-09) must not copy it.
* Turning it off on a chat in Bypass leaves Bypass for Manual on the same click.

### Flag rules

* `--allow-dangerously-skip-permissions` goes on every launch of an opted-in chat that passes the place and policy checks: the start, resumes, reopens after an app restart, and the opt-in restart. It is no longer in `structured::FORBIDDEN_FLAGS`. `bypass::check_args` refuses it on every other launch.
* `--permission-mode bypassPermissions` goes only with that flag.
* `--dangerously-skip-permissions` is never passed (`FORBIDDEN_FLAGS` and `check_args`).
* `permissions.defaultMode: bypassPermissions` and `skipDangerousModePermissionPrompt` are never written: `plugin::check_settings` refuses them, and the runtime tests read the generated `--settings` file of bypass launches.
* The PTY transport never takes Bypass (`check_launch_options`). Only a structured chat may hold it as its pick (`check_chat_options`).
* `set_permission_mode bypassPermissions`:
  * it is a `UserAction` through the `ControlClient` (ADR 0009);
  * it is refused without a write before the opt-in (`bypassNotOptedIn`) and where the place or the latest policy blocks it (`bypassUnavailable`);
  * a process launched without the flag cannot enter the mode, so the pick applies at the restart of the next message (`applied: "nextStart"`).
* Cards may offer a `setMode` switch to Bypass, or ExitPlanMode's Bypass option, only while the process has the flag and the chat is opted in.

### The transparent-restart rule

The CLI never restores bypass on a resume. Dardanus decides at each launch it performs: a resume after Stop, the idle ceiling or a crash, a reopen after an app restart, and the opt-in restart.

* `--permission-mode bypassPermissions` is passed only while the opt-in is on, the place and policy allow it, and the chat's last pick was Bypass. A pick that the CLI reports back (`system/status`) counts only while the chat is opted in.
* Otherwise a last pick of Bypass launches in Manual, with:
  * a `permissionModeChanged {permissionMode: "default", reason: "bypassUnavailable"}` event, which also makes Manual the stored pick;
  * a notice that names why.
* Changing the opt-in while a process runs restarts the chat at the next message the user sends while the process may close (the shared close predicate). Stdin closes, which writes nothing, and the job ends the process after the stop grace. A busy process keeps the message, and the restart waits for a later one. Both the opt-in notice and the restart notice say "Approvals you gave in this chat will be asked again".

### Runtime files

In bypass almost nothing reaches a card, so denying cards does not protect the session. A change to the generated runtime files of a process launched with the flag therefore ends the chat through the job. The process is refused with `runtimeFilesChanged`, and a `bypassEnded` notice explains it. The next message starts a new process with new files.

### The opt-in dialog (UI copy, `lib/i18n/en/bypass.ts`)

Title: "Bypass permissions for this chat?". Lead: "Claude Code stops asking before it acts in this chat. Read what that means before you turn it on." Points:

* "No prompts for edits, commands or network access, including in .git, .claude, Dardanus's runtime plugin and the --settings file of this chat."
* "A worktree keeps the main checkout apart, but it is not the container or virtual machine the Claude Code documentation asks for."
* "Native Windows has no Bash sandbox: commands run with your own rights."
* "Plan mode stops blocking edits."
* "Deny rules, ask rules and the actions Claude Code always asks about still ask, and Dardanus's browser site approvals still apply."
* "This chat only, until you turn it off. It is never a default for other chats."
* "Turning it on restarts the chat at your next message. Approvals you gave in this chat will be asked again."

The buttons are Cancel (focused) and "Turn on bypass". While the chat is opted in, Plan's hint reads "Plans first. With Bypass permissions on for this chat, plan mode does not block edits."

### Visible state

A shield-off icon and the word "Bypass" in a red outline appear on:

* the mode chip ("Bypass permissions");
* the header (`HEADER_BADGES`);
* the sidebar row (`CHAT_ROW_SLOTS`, `SessionListItem.bypass`);
* the title bar (`TITLEBAR_BADGES`).

The mode-menu row is disabled with its reason ("Not a worktree chat", "This worktree was removed", "Turned off by policy") until it is available. Then it offers "Set up…", and once the chat is opted in it is a mode with "Turn off Bypass for this chat" below it.

### Consequences

* Good, because every enabler is decided in one place, the adapter, and checked again on the final command line.
* Good, because the mode is entered only on the user's pick. The flag alone does not skip anything.
* Good, because a policy Dardanus can read turns the option off before launch, and one it cannot read is answered by the CLI in its own words.
* Bad, because with the flag, plan mode does not block edits even outside Bypass. The UI says so while the chat is opted in.
* Bad, because a worktree is not a sandbox, and the Bash tool is not restricted by the main-checkout deny rules (ADR 0010). The dialog says so.
* Bad, because the official Desktop app allows bypass in any folder, so users may expect more (D2's risk).
* Bad, because turning the opt-in on or off costs a restart, and session approvals with it.

### Confirmation

* `dardanus-adapter-claude`:
  * `bypass::tests`: the place rules, the in-repository location, policy from any scope (`disableAutoMode` not counted), the flag and mode per launch, and the command-line check;
  * `adapter::tests::launch_options_are_whitelisted`: Bypass only for chats;
  * `control::tests::user_actions_come_only_from_user_entry_points`: `set_bypass_opt_in` is an entry point;
  * `plugin::tests`: the forbidden settings keys.
* `crates/runtime-tests/tests/structured_bypass.rs` with fake-claude:
  * no bypass flag on any launch path of a plain chat or of a worktree chat without the opt-in;
  * the flag on every launch of an opted-in chat, and the mode only with the last pick;
  * the pick refused before the opt-in;
  * the policy from the managed, user, project and local scopes;
  * the CLI's refusal verbatim (`FAKE_CLAUDE_BYPASS_DISABLED`);
  * a runtime-file change ends the chat;
  * turning the opt-in off drops the flag at the next launch.
* Desktop `sessions::bypass::tests`: the opt-in is stored apart from the options, and the sidebar flag.
* Vitest (`lib/bypass/bypass.test.ts`): the row reasons, the dialog text with the approvals sentence, the sub-store, the badges, and a home composer that never offers Bypass.
* The live check in a dev app with fake-claude (W3-03 report).
* V2 (W3-09) on the real CLI, in a scratch worktree:
  * the switch succeeds with the flag;
  * ask rules, AskUserQuestion and `requiresUserInteraction` tools still reach `can_use_tool` (cli-features.md §9 item 6);
  * the error text without the flag, and under `disableBypassPermissionsMode`;
  * whether a start in bypass under policy exits or falls back;
  * the mode reported in `system/status`.

## Pros and Cons of the Options

### A. Worktree chats, per-chat opt-in, the allow flag

* Good, because it is constraint 7 as written, with the least-privilege enabler.
* Bad, because the opt-in needs a restart.

### B. Also the project's own folder

* Good, because it matches the official Desktop app.
* Bad, because it breaks "inside a Dardanus worktree" (needs the user's override).

### C. `--dangerously-skip-permissions`

* Good, because it needs no mode switch.
* Bad, because every launch would start in bypass whatever the user's pick, and constraint 7 names it as the flag to keep the tightest.

### D. Remembered per project, or a default

* Good, because it means fewer clicks.
* Bad, because D2 rules it out: never a default for a project or for all chats.

## More Information

* Roadmap W3-03, D2 and L7 (§9, §10); docs/design/chat-structured.md §15 (the events and IPC); docs/design/policy.md (the key table row); ADR 0009 (control-request classes); ADR 0010 (worktree chats).
* Revisit after V2 (W3-09): replace the `// shape:` refusal texts in fake-claude with the real ones, and confirm what reaches `can_use_tool` in bypass.
