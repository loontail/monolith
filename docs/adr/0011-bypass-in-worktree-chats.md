---
status: accepted
date: 2026-11-24
amended: 2026-11-24 (by the user: bypass in any folder; see "Amended 2026-11-24 by the user")
decision-makers: the user (the amendment of 2026-11-24, which supersedes roadmap D2); before it, the lead agent (D2, decided "as written" under the user's standing delegation of 2026-11-22)
---

# Bypass permissions per chat, in any folder

The file keeps its first name (`…-in-worktree-chats`) so that links to it stay valid.

## Amended 2026-11-24 by the user

The user decided that bypass permissions must be available in any folder, not only in Monolith worktree chats, the same as the official Desktop app. This supersedes roadmap D2 and amends hard constraint 7 (brief §3.7, CLAUDE.md). The record is the STATUS user-decisions table (commit 9303973). Work package W3-03b carried it out.

What changed:

* **Where:** the worktree requirement is gone. A chat in the project's own folder gets the opt-in and the flag like a worktree chat. The only place still refused is a removed worktree's chat, which can only be read anyway (W2-11). The block codes `notWorktree` and `notMonolithWorktree`, and the UI reason "Not a worktree chat", no longer exist.
* **The dialog** is honest for a normal folder. It now leads with "Claude can change or delete anything in this folder and run any command, without asking." It also says the folder is not the container or VM the documentation asks for, and neither is a worktree. Outside a worktree, it recommends a worktree chat in one line, as a recommendation and not a requirement.
* **Unchanged:**
  * the opt-in, per chat, confirmed in Monolith's dialog each time it is turned on;
  * never a default, and never on a new chat's start;
  * the policy pre-check, with the CLI's refusal authoritative;
  * `--allow-dangerously-skip-permissions` only with the opt-in;
  * `--dangerously-skip-permissions`, `permissions.defaultMode: bypassPermissions` and `skipDangerousModePermissionPrompt` forbidden;
  * the transparent-restart rule;
  * the end of a bypass chat on a runtime-file change;
  * the badges.

The sections below describe the decision as amended. Option B, rejected first because it needed the user's override, is now part of the chosen option.

## Context and Problem Statement

After the first real chat the user asked for bypass permissions mode (bugs-reported.md §1). Hard constraint 7 first allowed bypass only per session, opt-in, inside a Monolith worktree, and only where policy allows, and roadmap decision D2 kept it that way. On 2026-11-24 the user widened it to any folder.

This ADR records:

* how a chat gets bypass;
* which flags a launch passes;
* what happens across restarts;
* what the opt-in dialog says;
* how refusals are handled.

The research is protocol.md P5 and §1.11, cli-features.md §4 and §9 item 6, ux-audit.md P0-3, and amendments CLM-17, CLI-03, SET-58 and SET-59.

## Decision Drivers

* C7 as amended: bypass only per chat, after an opt-in in Monolith's own dialog, never as a default, where policy allows, in any folder; `--dangerously-skip-permissions` is never used. SET-58 names three enablers: `--dangerously-skip-permissions`, `--permission-mode bypassPermissions` and `--allow-dangerously-skip-permissions`. It also names `permissions.defaultMode: bypassPermissions` in a settings file.
* C8: the policy (`permissions.disableBypassPermissionsMode: "disable"` in any scope, `--restricted`, server-managed values) wins, and the CLI's refusal is authoritative. Monolith never works around it.
* C4: the opt-in and the pick are the user's clicks. The CLI shows no bypass warning in `-p` (CLI-03), so Monolith's own dialog is the only per-chat confirmation. Monolith never writes `skipDangerousModePermissionPrompt`.
* C10 and C11: each folder keeps Monolith's trust gate (a worktree its own, ADR 0010), and nothing from a bridge endpoint can turn bypass on.
* The facts (2.1.330):
  * `--allow-dangerously-skip-permissions` only makes the mode selectable, and `set_permission_mode bypassPermissions` then switches to it.
  * A session started without an enabling flag cannot enter bypass.
  * A resume never restores bypass.
  * Deny rules, ask rules and the actions no mode approves (AskUserQuestion, `requiresUserInteraction` tools, critical-path `rm`) still reach the permission host.
* SET-59 and CLM-17: with bypass available, plan mode does not block edits, and Monolith's runtime plugin and `--settings` file become writable without a prompt.
* L7: red means error or danger. Bypass shows a red outline with a shield-off icon and the word "Bypass", never colour alone.
* L21: every restart that Monolith performs says "Approvals you gave in this chat will be asked again".

## Considered Options

* A. Worktree chats only, a per-chat opt-in confirmed each time, and the allow flag on every launch of an opted-in chat (D2 as written; chosen first).
* B. Bypass in the project's own folder too, like the official Desktop app (the user's amendment of 2026-11-24; chosen now, with A's other rules).
* C. `--dangerously-skip-permissions` on the launches of an opted-in chat.
* D. An opt-in remembered per project, or a default for new chats.

## Decision Outcome

Chosen option: B with A's rules. The opt-in is per chat in any folder, confirmed in Monolith's dialog each time, and an opted-in chat's launches pass the allow flag. This is constraint 7 as the user amended it. It uses the least-privilege enabler: the mode becomes selectable but is never entered without the user's pick. C and D stay rejected.

### Where (the adapter checks it, not the UI)

`monolith_adapter_claude::bypass::place_block` passes every chat except the chat of a removed worktree (`worktreeRemoved`, "This worktree was removed"). That chat can only be read, and the desktop refuses its other actions too (`worktrees::usable`). The project's own checkout, a subfolder of it, a non-git folder and a Monolith worktree are all allowed.

### Policy

* Pre-check: `policy_block` reads W2-12's PolicyView. `permissions.disableBypassPermissionsMode: "disable"` from any scope Monolith can read (managed, user, project, local) turns bypass off ("Turned off by policy").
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
* It is set only by `session_set_bypass_opt_in(sessionId, on)`. The UI calls it on "Turn on bypass" in Monolith's dialog, which it shows each time the opt-in is turned on, or on "Turn off".
* `session_start` refuses a new chat in Bypass, and the home composer's row stays disabled ("Turn it on in the chat, once it has started").
* The opt-in lasts for that chat across transparent restarts and app restarts until the user turns it off. Later work packages that branch, fork or continue a chat elsewhere (W3-12, W4-09) must not copy it.
* Turning it off on a chat in Bypass leaves Bypass for Manual on the same click.

### Flag rules

* `--allow-dangerously-skip-permissions` goes on every launch of an opted-in chat that passes the place and policy checks: the start, resumes, reopens after an app restart, and the opt-in restart. It is no longer in `structured::FORBIDDEN_FLAGS`. `bypass::check_args` refuses it on every other launch.
* `--permission-mode bypassPermissions` goes only with that flag.
* `--dangerously-skip-permissions` is never passed (`FORBIDDEN_FLAGS` and `check_args`).
* `permissions.defaultMode: bypassPermissions` and `skipDangerousModePermissionPrompt` are never written: `plugin::check_settings` refuses them, and the runtime tests read the generated `--settings` file of bypass launches.
* Only a chat may hold Bypass as its pick (`check_chat_options`).
* `set_permission_mode bypassPermissions`:
  * it is a `UserAction` through the `ControlClient` (ADR 0009);
  * it is refused without a write before the opt-in (`bypassNotOptedIn`) and where a removed worktree or the latest policy blocks it (`bypassUnavailable`);
  * a process launched without the flag cannot enter the mode, so the pick applies at the restart of the next message (`applied: "nextStart"`).
* Cards may offer a `setMode` switch to Bypass, or ExitPlanMode's Bypass option, only while the process has the flag and the chat is opted in.

### The transparent-restart rule

The CLI never restores bypass on a resume. Monolith decides at each launch it performs: a resume after Stop, the idle ceiling or a crash, a reopen after an app restart, and the opt-in restart.

* `--permission-mode bypassPermissions` is passed only while the opt-in is on, the place and policy allow it, and the chat's last pick was Bypass. A pick that the CLI reports back (`system/status`) counts only while the chat is opted in.
* Otherwise a last pick of Bypass launches in Manual, with:
  * a `permissionModeChanged {permissionMode: "default", reason: "bypassUnavailable"}` event, which also makes Manual the stored pick;
  * a notice that names why.
* Changing the opt-in while a process runs restarts the chat at the next message the user sends while the process may close (the shared close predicate). Stdin closes, which writes nothing, and the job ends the process after the stop grace. A busy process keeps the message, and the restart waits for a later one. Both the opt-in notice and the restart notice say "Approvals you gave in this chat will be asked again".

### Runtime files

In bypass almost nothing reaches a card, so denying cards does not protect the session. A change to the generated runtime files of a process launched with the flag therefore ends the chat through the job. The process is refused with `runtimeFilesChanged`, and a `bypassEnded` notice explains it. The next message starts a new process with new files.

### The opt-in dialog (UI copy, `lib/i18n/en/bypass.ts`)

Title: "Bypass permissions for this chat?". Lead: "Claude Code stops asking before it acts in this chat. Read what that means before you turn it on." Points:

* "Claude can change or delete anything in this folder and run any command, without asking."
* "No prompts for edits, commands or network access, including in .git, .claude, Monolith's runtime plugin and the --settings file of this chat."
* "This folder is not the container or virtual machine the Claude Code documentation asks for, and neither is a worktree."
* "Native Windows has no Bash sandbox: commands run with your own rights."
* "Plan mode stops blocking edits."
* "Deny rules, ask rules and the actions Claude Code always asks about still ask, and Monolith's browser site approvals still apply."
* "This chat only, until you turn it off. It is never a default for other chats."

Outside a worktree, one line follows the points: "Safer: a worktree chat works on a copy of the project. Pick a worktree in New chat’s project list." (CH-3: New chat's project list replaced the Worktree chip.)

The dialog ends with "Turning it on restarts the chat at your next message. Approvals you gave in this chat will be asked again."

The buttons are Cancel (focused) and "Turn on bypass". While the chat is opted in, Plan's hint reads "Plans first. With Bypass permissions on for this chat, plan mode does not block edits."

### Visible state

A shield-off icon and the word "Bypass" in a red outline appear on the mode chip of the chat's composer ("Bypass permissions"). The header, the side bar and the title bar carry no badge of it (redesign, SH-2).

The mode-menu row is disabled with its reason only for a removed worktree ("This worktree was removed") or under policy ("Turned off by policy"). Otherwise it offers "Set up…", and once the chat is opted in it is a mode with "Turn off Bypass for this chat" below it.

### Consequences

* Good, because every enabler is decided in one place, the adapter, and checked again on the final command line.
* Good, because the mode is entered only on the user's pick. The flag alone does not skip anything.
* Good, because a policy Monolith can read turns the option off before launch, and one it cannot read is answered by the CLI in its own words.
* Good, because the official Desktop app's users find the option where they expect it.
* Bad, because a chat in the project's own folder can change or delete anything in the user's working copy without asking. The dialog says so first, and recommends a worktree chat.
* Bad, because with the flag, plan mode does not block edits even outside Bypass. The UI says so while the chat is opted in.
* Bad, because neither a folder nor a worktree is a sandbox, and the Bash tool is not restricted by a worktree chat's main-checkout deny rules (ADR 0010). The dialog says so.
* Bad, because turning the opt-in on or off costs a restart, and session approvals with it.

### Confirmation

* `monolith-adapter-claude`:
  * `bypass::tests`:
    * any folder, but not a removed worktree's chat;
    * policy from any scope (`disableAutoMode` not counted);
    * the flag and mode per launch;
    * the command-line check;
  * `adapter::tests::launch_options_are_whitelisted`: Bypass only for chats;
  * `control::tests::user_actions_come_only_from_user_entry_points`: `set_bypass_opt_in` is an entry point;
  * `plugin::tests`: the forbidden settings keys.
* `crates/runtime-tests/tests/structured_bypass.rs` with fake-claude:
  * no bypass flag on any launch path of a chat without the opt-in, in its project folder or in a worktree;
  * a project chat with the opt-in gets the flag on every launch, and the mode only with the last pick;
  * a worktree chat gets it too, and a removed worktree's chat is refused;
  * the pick is refused before the opt-in;
  * the policy from the managed, user, project and local scopes;
  * the CLI's refusal verbatim (`FAKE_CLAUDE_BYPASS_DISABLED`);
  * a runtime-file change ends the chat;
  * turning the opt-in off drops the flag at the next launch.
* Desktop `sessions::bypass::tests`: the opt-in is stored apart from the options, and the sidebar flag in any folder.
* Vitest (`lib/bypass/bypass.test.ts`):
  * the row reasons, with no "Not a worktree chat";
  * the dialog text with the approvals sentence and the one-line worktree recommendation;
  * the sub-store and the badges;
  * a home composer that never offers Bypass.
* The live checks in a dev app with fake-claude: a worktree chat (W3-03) and a project chat (W3-03b, `docs/reports/w3-03b.md`).
* V2 (W3-09) on the real CLI, in a scratch folder:
  * the switch succeeds with the flag;
  * ask rules, AskUserQuestion and `requiresUserInteraction` tools still reach `can_use_tool` (cli-features.md §9 item 6);
  * the error text without the flag, and under `disableBypassPermissionsMode`;
  * whether a start in bypass under policy exits or falls back;
  * the mode reported in `system/status`.

## Pros and Cons of the Options

### A. Worktree chats, per-chat opt-in, the allow flag

* Good, because the chat works on a copy.
* Bad, because the official Desktop app allows more, and the user chose to allow it too (2026-11-24).

### B. Also the project's own folder

* Good, because it matches the official Desktop app.
* Bad, because the user's working copy is exposed. The dialog says so and recommends a worktree chat.

### C. `--dangerously-skip-permissions`

* Good, because it needs no mode switch.
* Bad, because every launch would start in bypass whatever the user's pick, and constraint 7 says it is never used.

### D. Remembered per project, or a default

* Good, because it means fewer clicks.
* Bad, because constraint 7 rules it out: never a default for a project or for all chats.

## More Information

* Roadmap W3-03, W3-03b, D2 (superseded on 2026-11-24) and L7 (§9, §10).
* docs/design/chat-structured.md §15, for the events and IPC.
* docs/design/policy.md, for the key table row.
* ADR 0009, for the control-request classes.
* ADR 0010, for worktree chats.
* ADR 0033: a chat that continues in another account never takes the opt-in along; a last pick of Bypass becomes Ask first there, and an undo of the move gives both back.
* Revisit after V2 (W3-09): replace the `// shape:` refusal texts in fake-claude with the real ones, and confirm what reaches `can_use_tool` in bypass.
