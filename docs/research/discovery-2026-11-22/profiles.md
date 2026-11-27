# Per-chat accounts: design and research

Discovery wave 2026-11-22, user priority 5: "in each chat's text field I must be able to choose the account, change it, and give different chats different accounts; think about the best design".

Inputs: brief §3, §5, §8.2-§8.6; amendments.md §5.x; B2 `cli.md`, `headless.md`, `hooks.md`; cached docs snapshot 2026-11-22 (`pages/…`, `external/…`); the code at 6ddf7e7; the dev store (structure only). No real `claude` was started. Spike S4 has a script (`spikes/s3-s4/run-s4.ps1`) but has never run, so every fork mechanic below is **[verify S4]** until it does.

Superseded in part (2026-11-25): a chat now continues in another account in place, not as a new linked chat; §0 item 2 and the `ForkKind::Account` of §4.1 give way to [ADR 0033](../../adr/0033-a-chat-continues-in-another-account-in-place.md). Mechanism B, the staging rules and the init guard below are what was built.

## 0. Decisions in one screen

1. **New chat:** the composer's account chip chooses the account for **this draft only**. Today it changes the global default. Preselection order: project default, then the longest matching folder rule, then the account of the project's latest chat, then the global default, then the first signed-in account. Usage, limits and errors never affect it. A signed-out preselection stays selected and offers "Sign in"; it never falls over to another account.
2. **Open chat:** a chat's account never changes in place. "Continue in another account…" sits in the chat's account chip and in the header ⋯ menu. It opens a dialog with exact data-terms warnings and an acknowledgement checkbox. On confirm it copies the conversation into a **new linked chat** under the target account. The original stays unchanged under its own account.
3. **Mechanism (recommended "B"):**
   - stage the source `<id>.jsonl`, `<id>\subagents\` and `<id>\tool-results\` into the target profile's `projects\<same folder>\`;
   - launch `claude -p … --resume <id> --fork-session --session-id <new uuid>` under the target profile;
   - check that `system/init` reports the new id;
   - delete the staged copy after the fork's first turn.

   Every piece is documented on its own. The cross-`CLAUDE_CONFIG_DIR` combination is not (B2 CLI-46), so S4 must pass first.
4. **Policy:**
   - Moves from an organization account to a personal one, from one organization to another, and out of a ZDR organization are off by default, with a per-pair switch.
   - Moves out of a HIPAA organization are never allowed.
   - The account kind comes from `initialize.account.subscriptionType` and the user confirms it. An unknown kind counts as an organization.
5. **After the fork:**
   - the new chat shows the parent's history above a divider, by reference (no event copy, so the parent's retention still applies);
   - the original shows "This chat continues in Work →" and leaves the sidebar list unless the user keeps using it.
6. **Sidebar:**
   - an indent guide under each project;
   - an account avatar (initial plus colour) at the start of each chat row, hidden when there is only one account;
   - a fork glyph on continued chats;
   - the account is never shown by colour alone.
7. **New guard:** each chat records the identity fingerprint it started with. A resume after the profile's pin changed asks first, like a move. Today the switch is silent (T10).

## 1. What exists today

| # | Finding | Where | Effect |
|---|---|---|---|
| T1 | The new-chat account chip writes the **global** default (`settings.setDefaultProfile`) | `apps/desktop/src/lib/components/Composer.svelte:29,148-149` | A per-chat choice is impossible; one pick changes every later new chat. |
| T2 | The composer and the footer list the store's raw profiles (removed ones included) with no per-row sign-in state | `Composer.svelte:148`, `AccountMenu.svelte:59`, `apps/desktop/src-tauri/src/ipc.rs:213-218` | A removed or signed-out account looks ready; Send fails afterwards. |
| T3 | The footer's "Signed in" comes from the pin's presence, not from the live view | `AccountMenu.svelte:22-24`, `src/lib/chats.ts:115-117` | Expired, signed-out and identity-changed accounts read "Signed in". |
| T4 | `defaultProfile` falls back to the first profile even if it was removed; `nextPrerequisite` counts removed profiles | `chats.ts:135-141`, `Home.svelte:15` | A removed account can be the default; the "Add an account" step can stay hidden. |
| T5 | An open chat has no account control. The composer has model, mode and effort only; the header shows the label as text with a 6 px dot; the ⋯ menu has Rename and Stop | `components/chat/ChatComposer.svelte:48-60`, `components/chat/ChatHeader.svelte:97-100,122-139` | The account cannot be inspected or changed from the chat. |
| T6 | Fork is not implemented: `fork_into` returns `Unsupported` and `capabilities.fork` is false. A resume path must lie in the chat's own profile or its archive | `crates/monolith-adapter-claude/src/adapter.rs:1007,1066-1069,466-488`, `vendor.rs:105-119` | No way to continue a chat under another account. |
| T7 | Chat rows are as tall as project rows and indented only by `pl-8`. The account is a 6 px dot after the state icon, marked `aria-hidden`, so its `title` never reaches a screen reader | `components/ChatRow.svelte:16,23-29`, `ProjectRow.svelte:95-128,189-207` | The user's report: project membership and account are hard to see; identity by colour alone. |
| T8 | Account swatches sit next to state hues: `#e0a94a` vs needs-you `#f5a524`, `#4fb39c` vs done `#3fb950`, `#e07a55` vs error `#f04438` | `src/lib/accounts/model.ts:10-19`, `docs/design/ui-v2.md:159` | An account dot can read as a state. |
| T9 | No project → account rules and no per-project default; the settings whitelist holds `ui.theme` and `ui.defaultProfile` only | `src-tauri/src/settings.rs:8-17`, `SettingsDialog.svelte:261` (`rulesNote`) | Brief §5.5 rules are missing (STATUS "UI" follow-up). |
| T10 | "Use the new account" replaces the profile's pin. The profile's existing chats then resume under the new account with no warning, because chats do not record the account they started with | `src-tauri/src/profiles.rs:179-193`, `sessions.rs:465-502` | A silent account move that skips the §5.5 warnings. |
| T11 | The per-profile cap (4) also counts idle processes: a chat keeps its process for 15 min after the last turn. The refusal offers no action | `locks.rs:21`, chat-structured.md §1 (idle ceiling), `i18n/en.ts:384-385` | One busy account blocks its fifth chat with no way out but waiting. |
| T12 | The account's plan and kind are unknown: the `initialize` response's `account` is read for `apiKeySource` only | `structured.rs:769-770` | The data-terms warnings of brief §5.5 cannot be chosen. |
| T13 | The model chip offers fixed aliases, not the account's `initialize.models` | `src/lib/chat/composer.ts` (`MODELS`); chat-structured.md "UI deviations: Models" | Per-account availability (e.g. Fable) cannot show, and switching the account cannot re-check the model. Another report in this wave covers models. |
| T14 | S4 never ran (U1 pending) and the archive pass is not implemented (startup log: "archive pass: not implemented yet") | `spikes/s3-s4/run-s4.ps1` | The fork is unverified, and a removed account's transcripts are gone with its folder. |

Side fact from the dev store (structure only, no values read): the adopted profile's pin has an organization id and an e-mail hash. So `claude auth status` 2.1.330 reports both kinds of field, which partly settles B2 CLI-34.

## 2. How a cross-account fork works in structured mode

### 2.1 Documented facts

- **F1:** `--resume` takes an id, or "the absolute path to a session's `.jsonl` transcript file" (`pages/cli-reference.md:128`, `sessions.md:23`, `headless.md:421`).
- **F2:** `--fork-session` "create[s] a new session ID instead of reusing the original" (`cli-reference.md:95`). The fork is a separate session and the original stays unchanged (`sessions.md:201`, `agent-sdk__sessions.md:286-290`). Since 2.1.218, fork lineage survives compaction in headless sessions (`changelog-2.1.150-2.1.259.md:1027`).
- **F3:** "Added support for custom session IDs when forking sessions with `--session-id` combined with `--resume` or `--continue` and `--fork-session`" (`external/github-CHANGELOG.md`, 2.0.73; B2 CLI-08).
- **F4:** `claude -p --resume <file>` adopts the session id recorded in the file; only a malformed one gets a fresh id (CHANGELOG 2.1.261). So a path resume **without** `--fork-session` would continue the same conversation id under the other account. Monolith must never do that.
- **F5:** A resume by id searches the current project folder and its worktrees, then every other project. A second copy of the same id makes the CLI report not-found (`sessions.md:145-150`). The search runs inside the current `CLAUDE_CONFIG_DIR`.
- **F6:** Moving a session elsewhere is documented:
  - copy `<encoded-cwd>/<session-id>.jsonl` "inside any directory under `~/.claude/projects/`" of the other host before calling resume (`agent-sdk__sessions.md:398`);
  - the SDK's own store resume writes the transcript into a temporary config directory and points `CLAUDE_CONFIG_DIR` there (`agent-sdk__session-storage.md:286`);
  - subagent transcripts are separate files that a resume needs restored too (`session-storage.md:315`).

  The SDK also copies credentials into that temporary folder. Monolith never does (constraint 2).
- **F7:** A real fork rewrites every `sessionId` field and remaps message UUIDs. A byte copy "would produce a transcript that still references the old session ID" (`session-storage.md:309-311`). So Monolith never builds a fork itself: it stages an unchanged copy and lets the CLI fork it.
- **F8:** The fork does not include the original's file checkpoints (TS `forkSession()`, `agent-sdk__typescript.md:462`). `file-history/<session>/` lives in the source config folder (`claude-directory.md:310`).
- **F9:** Permission state:
  - "Allow for this session" grants do not carry into a `--fork-session` process (`sessions.md:228`);
  - `-p --resume` starts in the mode a new `-p` run would (`sessions.md:80,97`); Monolith passes `--permission-mode` on every launch anyway (chat-structured.md §1);
  - plan mode is not restored with `--fork-session` (`sessions.md:107`).
- **F10:** State per config folder: auto memory `projects/<project>/memory/` (`memory.md:516,544`), user `CLAUDE.md`, user settings and allow rules, skills, agents, workflows, plugins and user MCP servers. Account-synced skills and connectors follow the account (`desktop.md:662`).
- **F11:** What already went to the model stays in the copy:
  - the transcript holds the system prompt, tool definitions, request parameters and the instruction files loaded (`claude-directory.md:292-297`);
  - "before you type" context includes auto memory, the user `CLAUDE.md`, skill descriptions and MCP tool names (`context-window.md:24-30`);
  - the system prompt recorded on the first request is reused verbatim on every resume until compaction (`cli-reference.md:175`; `--system-prompt-snapshot` in `help-2.1.330/claude_help.txt`).

  So the source account's personal instructions travel with the fork.
- **F12:** Cost:
  - a resumed `-p` run reports the conversation's whole `total_cost_usd`, earlier runs included (`headless.md:136`);
  - the "Resume this conversation?" estimate is a TUI dialog (`sessions.md:111-118`); `-p` warns about nothing, so Monolith's dialog has to.
- **F13:** Two processes on one conversation lose messages (`sessions.md:232`). A fork has its own id, so source and fork can run at the same time.
- **F14:** Unfinished work:
  - background work ends with its process and shows on resume as "didn't finish" (`sessions.md:56`);
  - following running MCP tasks needs `<session>/mcp-tasks/` (`claude-directory.md:309`);
  - plan files sit in `plans/` and are re-injected after compaction (`claude-directory.md:311`, `context-window.md` "What survives compaction").
- **F15:** Data terms (`data-usage.md:13-16,46-55`):
  - consumer plans (Free, Pro, Max, Ultra): training when the model-improvement setting is on; retention 5 years with it, 30 days without;
  - commercial plans (Team, Enterprise, API): no training; 30 days standard; ZDR by agreement on Enterprise.
- **F16:** Plan detection:
  - the `initialize` response carries `account: { email?, organization?, subscriptionType?, tokenSource?, apiKeySource? }` and `models: ModelInfo[]` (`agent-sdk__typescript.md:887-896,5346-5352`);
  - `claude auth status` has also printed `subscriptionType`, which is not in the docs, and wrong values were reported ("pro" for Max on 2.1.104, [anthropics/claude-code#47647](https://github.com/anthropics/claude-code/issues/47647)).

  So the plan is a hint and the user confirms the kind. Third-party advice to read the plan from `.credentials.json` is ruled out by constraint 2.
- **F17:** 2.1.328 fixed "a session that resumes in a new Claude config directory no longer loses its task list", for self-hosted runners only. Whether a CLI fork keeps `tasks/<list>/` is open.

### 2.2 Two ways to point the target profile at the source

| | A: path form (brief §5.5 wording) | **B: staged copy (recommended)** |
|---|---|---|
| Command (target profile env) | `--resume <source cfg>\projects\<f>\<id>.jsonl --fork-session --session-id <new>` | copy into `<target cfg>\projects\<f>\`, then `--resume <id> --fork-session --session-id <new>` |
| Docs | path resume and fork are each documented; across config folders they are not (CLI-46) | follows "move the session file" and the SDK's store resume (F6) |
| Monolith invariant "resume only from the own profile" (`vendor.rs:96-119`) | must widen to another profile's folder | kept: `has_transcript(target, id)` passes once staged |
| Subagent and tool-result files | only if the CLI looks next to the file | copied explicitly |
| Where the fork lands | unknown: the target folder or next to the source [S4] | the target folder: the CLI resolves both from its own config folder [S4] |
| Footprint | none | a staged copy, deleted after the first turn; a startup sweep catches crashes |
| Reuse | none | the §5.6 restore ("copy back into `projects\`, resume by id") uses the same stager |

Folder name: B reuses the name of the source's parent folder. The same CLI derives it from the same cwd, including the 200-character truncation plus hash (`sessions.md:265`), so Monolith never computes the sanitized name. Use the folder that holds the transcript *now*, because the transcript moves on `/cd` and on worktree enter or exit (B2 CLI-108). Never stage `*.orphaned-*.jsonl`, `*.superseded-*` or `mcp-tasks\`.

### 2.3 What carries over and what is lost

| State | Lives in | After the fork | Basis |
|---|---|---|---|
| Messages, tool calls and results, compaction summary | `<id>.jsonl` | carried (re-sent uncached on the first turn) | F2, F6 |
| Subagent transcripts, spilled tool results | `<id>\subagents\`, `<id>\tool-results\` | carried (staged) | F6 |
| Recorded system prompt and loaded instructions (source `CLAUDE.md`, memory) | inside the transcript | carried until compaction | F11 |
| "Allow for this session" approvals | the process | lost | F9 |
| Permission mode | Monolith chat options | passed again; plan only when chosen explicitly | F9 |
| Model and effort | chat options | kept if the target offers the model, else the account default with a note | F16 |
| Rewind to points before the fork | `file-history\<id>\` of the source | lost | F8 |
| Auto memory, user `CLAUDE.md`, skills, agents, workflows, "all projects" allow rules, plugins, user MCP servers, synced skills and connectors | source config folder or account | replaced by the target's own from now on | F10 |
| Folder allow rules (`.claude\settings.local.json`), `.mcp.json`, project `CLAUDE.md` | the repository | same | folder-scoped |
| Task list | `tasks\<list>\` of the source | unknown [S4] | F17 |
| Plan file | `plans\` of the source | lost (not re-injected after compaction) | F14 |
| Running background and MCP tasks | the source process, `mcp-tasks\` | lost; a fork starts only while the source is idle | F14 |
| Monolith folder trust | `project.trust.<project>` (per folder) | same; the fingerprint must still match | chat-structured.md §1 |
| Monolith event log, usage, todos panel | the store | parent shown by reference; the fork's own usage starts at zero | §3.5 |

### 2.4 What S4 must settle

These are additions to `spikes/s3-s4/run-s4.ps1`: one run, about 6-8 haiku turns, two signed-in dev profiles, through `clean-env.ps1`, in a `scratch\` cwd, logged in `docs/research/spikes.md`.

1. **B:** stage A's transcript into B. Run B with `-p --input-format stream-json --output-format stream-json --verbose --resume <id> --fork-session --session-id <uuid>` and record:
   - `system/init.session_id` (the pre-assigned id?);
   - where `<uuid>.jsonl` lands;
   - whether the code word is recalled;
   - `result.usage` (`cache_read_input_tokens` ≈ 0?);
   - `total_cost_usd` (does it include A's?).
2. **A:** the same with the absolute path and no staging. Where does the fork land?
3. A's file SHA-256 before and after: is the source untouched?
4. Delete B's staged copy, then `--resume <uuid>` under B: is the fork self-contained?
5. Path form **without** `--fork-session` under B: which id does the CLI use and where does it write? This shows why Monolith forbids it (F4).
6. A turn with a subagent and a TaskCreate in A, then fork: are the subagent sidecar and the task list there in B?
7. `initialize`: the `account.subscriptionType` value for each profile (a work profile only with the user's consent) and `models[].value`.
8. The permission mode after the fork with `--permission-mode default` (CLI-48).

If S4 fails, the fallback is brief §5.5's: a new chat under the target account, seeded only by text the user sends, with a link back to the source chat.

## 3. UX

### 3.1 Rules

- A chat has one account for its whole life. "Changing" an open chat's account makes a linked copy: always after a dialog, always on a click.
- Account choice never depends on usage, limits, errors or free slots:
  - nothing switches automatically;
  - nothing is sorted or highlighted by what is left;
  - the move dialog and the account menus show no usage of other accounts;
  - limit, error, refusal, toast and Inbox UI never mention another account (constraint 5).
- The new-chat menu may show each account's last-known limits, as brief §8.3/§8.6 ask: grey, "as of HH:MM", in a fixed order, with no "most left" badge.
- An account is shown as initials, colour and label together, never colour alone.

### 3.2 New chat (home composer)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Ask anything…                                                                 │
│                                                                               │
│ [▣ monolith ▾] [(W) Work ▾] │ [✦ Default ▾] [⛨ Manual ▾] [◔ Effort ▾]   [↑]  │
└───────────────────────────────────────────────────────────────────────────────┘

 Account for this chat
 (W) Work        Team · Signed in                                   ✓
                 Folder rule D:\work\**
 (P) Personal    Max · Signed in          5-hour 40% · as of 13:10
 (S) Side        Signed out                               [Sign in]
 ─────────────────────────────────────────────────────────────────
 ☐ Use Work for every new chat in "monolith"
 Folder rules…
 Add account…
```

- **Picking** applies to this draft only (fixes T1). The checkbox sets the project default.
- **Listed accounts:** removed accounts are not listed (fixes T2/T4). Signed-out and needs-sign-in accounts are listed with their state; "Sign in" starts that account's browser sign-in and keeps the draft.
- **Reason line:** a second line names why an account is preselected: "Project default", "Folder rule …", "Last used in this project" or "Default for new chats".
- **Precedence** is one pure function, `resolveAccount` in `$lib/chats.ts`:
  1. the draft's pick;
  2. the project default;
  3. the longest matching folder rule;
  4. the account of the project's most recent chat;
  5. `ui.defaultProfile`;
  6. the first signed-in account in display order.

  Only removed accounts are skipped. A signed-out choice stays and Send reads "Sign in to Work".
- **Contradiction warning:** when the pick contradicts a "warn" rule or the project default, a non-blocking line appears above the box:
  ```
  ⚠ "monolith" is set to use Work (folder rule D:\work\**). This chat will run under
    Personal and its data terms.                                [Use Work] [Keep Personal]
  ```
- **Model and effort:** the model and effort chips read the chosen account's cached `initialize.models` (T13). Changing the account re-checks the model and falls back to "Account default" with a note.
- **Concurrency cap:** "Work runs 4 chats at once. [Stop idle chats of Work (2)]". The cap refusal never names another account (fixes T11 within constraint 5).

### 3.3 Open chat: composer chip and header

```
│ [(P) Personal ▾] │ [✦ Opus 4.5 ▾] [⛨ Manual ▾] [◔ High]                      [↑] │

 This chat runs under
 (P) Personal · Max · Signed in
 Its history lives in Personal's folder.
 ────────────────────────────────────────
 Continue in another account…
 Account settings…
```

- **Chip:** the chip and its menu look the same in every state: no badge on a limit or error, no reordering. The menu offers one neutral "Continue in another account…" item; the target is picked inside the dialog, not from a list of accounts in the menu.
- **Header ⋯ menu:** gains "Continue in another account…" (brief §5.5) and "Continue in a terminal…". The second copies `CLAUDE_CONFIG_DIR=… claude --resume <id>` and notes that `-p` chats are not in `/resume` (amendment SDK-82).
- **Empty chat:** a chat whose first message was never accepted changes account freely. The click discards it and reopens the draft under the other account, with no copy and no warnings.

### 3.4 "Continue in another account" dialog

```
┌ Continue “Fix login bug” in another account ─────────────────────────────┐
│ Continue in  [(W) Work · Team · Signed in ▾]                              │
│ (P) Personal ──copy──▶ (W) Work                                           │
│                                                                           │
│ Monolith copies this conversation into a new chat under Work. This chat   │
│ stays under Personal and does not change.                                 │
│ Your first message there sends the whole conversation again, without the  │
│ prompt cache: about 182,000 tokens of Work's usage.                       │
│                                                                           │
│ ⚠ Work belongs to an organization. The whole history, with any personal   │
│   content in it, goes into that organization: its retention and its      │
│   admins' access apply.                                                   │
│                                                                           │
│ The copy holds everything this chat already contains: messages, file      │
│ contents Claude read, command output, and the instructions it loaded at   │
│ the start, including Personal's CLAUDE.md and memory.                     │
│ Not carried over: approvals given for this session · Personal's memory,   │
│ CLAUDE.md, skills, plugins, MCP servers and connectors (Work uses its own │
│ from now on) · rewinding to points before the move · rules saved for all  │
│ of Personal's projects · background tasks and the task list               │
│                                                                           │
│ First message in Work (optional)  [________________________________]     │
│ ☐ I understand that this conversation goes to Work.                       │
│                                          [Cancel]  [Continue in Work]     │
└───────────────────────────────────────────────────────────────────────────┘
```

- **Token estimate:** from the source chat's last `contextTokens`. Without it the line reads "…uses noticeably more of Work's usage than a normal message".
- **Optional first message:** it is sent as part of the confirm click, like the home composer's "start plus first message" (`Composer.svelte:1-6`). Without it the fork opens idle with an empty composer.
- **Source of the warnings:** the dialog renders warning codes from `session_fork_preview`, so the backend owns the matrix. Confirm sends the preview token; anything that changed since (source `last_seq`, target pin, policy) refuses with `forkPreviewStale`.

| From → to | Default | Extra warning | Confirm |
|---|---|---|---|
| Same account (`sameAccountAs`) | allowed | "{from} and {to} are signed in to the same account: only a new chat is made." | button |
| Personal → another personal | allowed | "Training and retention follow {to}'s privacy settings." | button |
| Personal → organization | allowed | `terms.toOrg` (shown in the sketch) | checkbox |
| Organization → personal | off; per-pair switch | "This chat can contain {from}'s organization's code and data. {to} is a personal account: Anthropic may train models on it if {to}'s model-improvement setting is on, and keeps it up to 5 years instead of 30 days. Your organization may not allow this." | checkbox |
| Organization → another organization | off; per-pair switch | "The history moves from {from}'s organization into {to}'s. Both organizations' policies apply to it." | checkbox |
| Same organization, another profile | allowed | none | button |
| ZDR organization → outside | off; per-pair switch | "{from}'s organization uses zero data retention. The copy sent through {to} is not covered by it." | checkbox |
| HIPAA organization → outside | never | "{from}'s organization is set up for HIPAA. Monolith does not copy its chats to other accounts." | none |
| Kind unknown on either side | treated as organization | "Monolith does not know whether {name} is a personal or an organization account, so it treats it as an organization account. Set it in Settings › Accounts." | checkbox |
| Target org keeps N days / saves no history | allowed | "{to}'s organization keeps chat history {n} days." / "{to}'s policy does not save history: the new chat cannot be resumed after it ends." | as its row |

Blocked and unavailable states show inside the same dialog, each with one action:

- **Pair off:** "Moving chats from {from} to {to} is off. Chats of an organization account can hold your employer's code and data. Turn this on for this pair in Settings › Accounts › Moving chats if your organization allows it." Actions: [Open settings] [Close].
- **Source busy:** "Wait until this chat finishes its turn and has no open requests or background tasks, or stop it."
- **No transcript:** "Claude Code has no saved history for this chat in {from}'s folder (its retention may have deleted it), so it cannot be copied." Action: [Start a new chat in {to}], which opens a new chat linked back, with an empty composer.
- **Target not ready:** signed out, needs sign-in, identity changed or removed. The target is listed but disabled with its state and [Sign in]; the dialog reopens after the sign-in.
- **Target at its cap:** "Work runs 4 chats at once." Action: [Stop idle chats of Work].

### 3.5 After the fork: linked chats

```
 New chat (Work):
 ─── Earlier, in (P) Personal · “Fix login bug” ───────────────────── [Open]
   (the parent's messages up to the move, read-only)
 ─── Continued in (W) Work · 22 Nov, 14:03 ────────────────────────────────
   (new messages)

 Original chat (Personal), above its composer:
 ┌───────────────────────────────────────────────────────────────────────────┐
 │ ⑂ This chat continues in (W) Work.      [Open it]   [Keep using this one] │
 └───────────────────────────────────────────────────────────────────────────┘
```

- **In the sidebar:** the original leaves the list and the fork takes its place in the project. "Keep using this one" brings it back as an independent chat; palette `is:continued` finds it.
- **The fork row** shows ⑂, with the tooltip "Continued from “Fix login bug” in Personal".
- **Parent events by reference:** parent events are shown through `fork_point_seq`, not copied, so an organization's retention purge of the parent still applies (brief §5.6). If the parent is gone, the divider says "Earlier messages were in a chat that no longer exists".
- **By-products:**
  - a same-account "Branch chat" uses the same path without staging;
  - stored PTY-era chats can continue as structured chats through a same-account fork (STATUS: "stored PTY sessions cannot continue as chats").

### 3.6 Per-project default and folder rules

- **Project ⋯ menu:** `Default account ▸ (W) Work ✓ · (P) Personal · None`.
- **Settings › Accounts › Folder rules:**
  ```
  Folder rules                                                   [+ Add rule]
  D:\work\**     → (W) Work       ☑ Warn when another account is used here
  D:\oss\**      → (P) Personal   ☐
  The longest matching folder wins; a project's own default overrides rules.
  ```
  Patterns are absolute drive paths with `*` and `**`, matched case-insensitively against the canonical project path.
- **Settings › Accounts › Moving chats:** a from × to grid of per-pair switches. Turning on an organization → outside pair needs a confirm that repeats the terms text.
- **Each account:**
  - kind: Personal or Organization, with the detected plan as a hint ("Detected: Max"); the user confirms;
  - for Enterprise accounts, ZDR and HIPAA questions asked once when the account is added (brief §5.6, POL-71);
  - display order, set by drag.

### 3.7 Sidebar

```
 PROJECTS                                            +
 ▾ ▣ monolith                                  (W)
 │  (W) Fix login bug                 ⑂        ●
 │  (P) Per-chat accounts                      ◐
 │  (W) Release notes                          ✓
 │      Show all (7)
 ▸ ▣ website                                   (P)  2
```

- **Hierarchy (answers "hard to see that a chat belongs to a project"):**
  - a 1 px guide line from the project icon down its chats;
  - chat titles at 12.5 px, muted until hover;
  - project rows at 13 px medium, with a chat count while collapsed;
  - 6 px between project groups.
- **Account avatar:** a 14 px rounded square with the initial on the account colour, at the **start** of the row. Identity sits on the left, state on the right. It is hidden while only one usable account exists. The project row shows its default account's avatar.
- **Accessible name:** "Fix login bug, Work, working" (fixes T7).
- **Colour:** replace the three swatches close to state hues, or keep account colour out of the state slot entirely (T8).
- **Optional:** a "Group by: Projects | Accounts" toggle in the Projects header menu.

### 3.8 Multi-account at a glance

```
 ┌───────────────────────────────────────────────┐
 │ (W)(P)(S)    3 running · 1 needs you        ⇕ │
 └───────────────────────────────────────────────┘
 Accounts
 (W) Work       Team · 2 running · 1 needs you
 (P) Personal   Max · 1 running · sign-in ends by 28 Nov
 (S) Side       Signed out                       [Sign in]
 New chats use ▸ (W) Work
 Add account… · Settings · About
```

- **Footer:** it becomes an overview built from `profiles_list` views (fixes T3), using `runningSessions` and needs-you counts. The global default moves into the explicit "New chats use ▸" submenu.
- **Inbox:** rows carry the account avatar. The palette already filters with `account:`.
- **Usage:** usage meters stay in Settings › Accounts and in the chat's Usage panel (for the chat's own account), not in this overview.

### 3.9 Edge cases

| Case | Behaviour |
|---|---|
| Preselected account signed out or expired | Stays selected; Send reads "Sign in to {account}" and runs that account's sign-in on click; the draft is kept. Never a fallback to another account. |
| Profile signed in to another account (`identityChanged`) | New chats refused until reviewed (existing behaviour). Old chats: after "Use the new account", a resume compares the chat's `started_identity` with the new pin and asks with the move dialog ("This chat started under another account of this profile"), checkbox included (fixes T10). |
| Target at the cap | `profileCap` with that account's idle chats → [Stop idle chats of Work]; never another account. The fork's process takes a target slot and the source keeps its own. |
| Source busy | Fork refused (`sourceBusy`) until the source has no turn, no open card and no background task; copying a transcript mid-write can load it truncated (CHANGELOG "resume … transcript cut short"). |
| Source transcript missing | Retention sweep, `CLAUDE_CODE_SKIP_PROMPT_HISTORY` (SET-20), or a removed profile with no archive → "Start a new chat in {to}" fallback. |
| Two transcripts with the source id | `ambiguousTranscript`, mirroring the CLI's own not-found rule (F5). |
| CLI keeps the source id (no real fork) | The init guard stops the process before any user input and reports `forkFailed`; the staged copy is removed. |
| Crash between staging and the first turn | A `fork.pending.<chat>` record lets the startup sweep finish or undo; only files Monolith created are deleted. |
| Target is the adopted default login | The staged copy lands briefly in the user's own `projects\`; `-p` chats stay out of the user's `/resume` picker (`sessions.md:133`); the copy is removed after the first turn. |
| Same account in both profiles | Allowed with the "same account" note; no data-terms warning. |
| Target lacks the model | Starts on the account default with a note in the dialog and the header. |
| Source org with retention N days | Parent events in the fork view follow the parent's purge; the fork's own transcript follows the target's terms, which the dialog stated. |
| Long cwd | The source folder name is reused; Rust std adds the verbatim prefix for long paths; an S3 long-cwd case covers it. |
| Removed source account | Fork only from an archive copy (§5.6, not built yet); otherwise read-only, with no fork entry. |

## 4. Backend changes

### 4.1 Core and store (no SQL migration: Session and Project are JSON in `data`)

- `Session.fork: Option<ForkOrigin { parent: SessionId, parent_profile: ProfileId, parent_vendor_session: String, fork_point_seq: u64, kind: Account | Branch, at: Timestamp }>` (serde default). Also set the existing `parent_session_id` column, which `sessions_parent` already indexes (`crates/monolith-core/src/model.rs:146`, `migrations/0001_initial.sql`).
- `Session.started_identity: Option<String>`: the `pin_fingerprint` at creation (`identity.rs:132`).
- `Project.default_profile_id: Option<ProfileId>` (serde default).
- `SessionRow` / `SessionListItem` gain `fork` and `continuedIn { sessionId, profileLabel, profileColor }`, filled from the parent index.
- Typed commands instead of generic settings keys:
  - `accounts.rules`;
  - `accounts.movePolicy` (allowed pairs);
  - `accounts.order`;
  - `profile.meta.<id>` with `{ plan, kind, kindConfirmed, zdr, hipaa, models[], modelsAt }`.
- `ForkSession` (`monolith-core/src/adapter.rs:65-72`) becomes `{ start, source: { profile, vendor_session_id }, kind }`: the adapter finds and stages the file. Set `capabilities.fork = true` after S4.

### 4.2 Adapter (`monolith-adapter-claude`)

- `vendor::find_transcript(config_dir, id)`: exactly one `<cfg>\projects\<f>\<id>.jsonl` that is a regular file reached without links (`plain_file`), otherwise `NotFound` or `Ambiguous`.
- `vendor::stage(source_file, target_config)`:
  - copies `<id>.jsonl`, `<id>\subagents\**` and `<id>\tool-results\**` into `<target>\projects\<f>\`;
  - writes temp names, then renames;
  - skips reparse points;
  - refuses a different existing file (size and SHA-256); an identical one is accepted;
  - caps the total size;
  - returns the created paths;
  - never touches anything outside `projects\`, so never the §3.2 files.

  The §5.6 restore reuses it.
- `ChatRequest.fork: Option<ForkPlan { source_vendor_id, staged }>`:
  - the first launch passes `--resume <source id> --fork-session --session-id <assigned>` where `session_args` puts `--resume` (`adapter.rs:900-909`);
  - the lock keys are `[chat id, assigned id]`;
  - `check_resume_target` keeps its own-folder rule, which the staged copy satisfies.
- **Init guard** (`adopt_vendor`, `structured.rs:654-684`):
  - init id = assigned id: carry on;
  - init id = source id: stop through the job (only `initialize` was written) and emit `turnFailed` `forkFailed`;
  - any other UUID: adopt it (the CLI ignored `--session-id`).
- **Cleanup:** after the first `turnCompleted`, and once `has_transcript(target, assigned)` holds, delete the recorded staged files. The startup sweep handles `fork.pending.<chat>`.
- **Cost baseline:** for a fork, `last_total_cost` = the source's last total and `cost_known = false`, so the first `costUsd` is a delta or absent (F12; `structured.rs:1160`).
- **`on_initialized`** (`structured.rs:765-799`): also read `account.subscriptionType` (checked against `[a-z_]{1,32}`; nothing else from `account`) and `models[] { value, displayName, supportsEffort, supportedEffortLevels }`. Emit them as `accountPlan` and `modelsAvailable` for the desktop to keep per profile.

### 4.3 Desktop IPC (`src-tauri`)

- `session_fork_preview(sessionId, targetProfileId) -> ForkPreview { allowed, block?, fromKind, toKind, sameAccount, contextTokens?, warnings[], notCarried[], target: ProfileView, token }`.
- `session_fork_account(sessionId, targetProfileId, token, firstMessage?, onEvents) -> SessionStarted`:
  - `check_cdp`;
  - `ProfileOp::Launch` on **both** profiles, so a logout or removal waits for the staging (`ops.rs`);
  - recompute the preview and compare it with `token`;
  - check that the source is idle and the target can launch;
  - find and stage;
  - create the row (target profile, same project, assigned vendor id, `fork`, title, options with the model re-checked);
  - open and launch, then send `firstMessage` on the same click;
  - on any refusal, delete the row and the staged files.

  Refusal codes: `sourceBusy`, `forkPairBlocked`, `noTranscript`, `ambiguousTranscript`, `forkPreviewStale`, `forkFailed`, plus the existing `notSignedIn`, `profileRemoved`, `signInRunning`, `profileCap`, `identityChanged`, `trustRequired`, `devCdpActive`.
- `session_keep_using(sessionId)`: clears "continued" on the original.
- An `upToSeq` bound on `session_attach_events`, or a new `session_events_range`, for the lineage view.
- `project_set_default_profile`, `account_rules_get/set`, `account_move_policy_get/set`, `profile_set_kind(profileId, kind, zdr, hipaa)`.
- `session_start` stores `started_identity`. `open_or_reopen` (`sessions.rs:465-502`) refuses with `chatIdentityChanged` when the chat's fingerprint differs from the pin; chats without a fingerprint get one on their next resume.
- The `profileCap` refusal payload lists the same account's idle running chats.
- The composer and the footer read `profiles_list` views (fixes T2/T3).

### 4.4 UI

| Where | Change |
|---|---|
| `$lib/chats.ts` | `resolveAccount`, `matchRule`; `defaultProfile` skips removed accounts |
| `Composer.svelte` | Draft-local account; menu from `accounts.list` with states and plans; the project-default checkbox; the rule warning; inline sign-in; per-account models |
| `chat/ChatComposer.svelte` | The account chip (§3.3) |
| `chat/ChatHeader.svelte` | The two ⋯ items and the lineage link |
| New `chat/ForkDialog.svelte`, `chat/rows/LineageDivider.svelte`, the original's banner | §3.4 and §3.5 |
| `ChatRow.svelte`, `ProjectRow.svelte` | Guide line, avatar, ⑂, accessible names |
| `AccountMenu.svelte` | Overview plus "New chats use ▸" |
| Settings | Folder rules, Moving chats, account kind and ZDR/HIPAA |
| `RefusalCard.svelte` | The `profileCap` action |
| `prerequisites.ts` | Count usable accounts only |

### 4.5 fake-claude

- Already supported: `--resume <id|path> --fork-session --session-id`, as a byte copy into its own config folder (`crates/fake-claude/src/session.rs:139-148`).
- To add:
  - id lookup across project folders in the CLI's order (F5);
  - `FAKE_CLAUDE_FORK_KEEPS_ID=1` (the init guard) and `FAKE_CLAUDE_FORK_IGNORES_SESSION_ID=1` (adoption);
  - `initialize` with `account.subscriptionType` from `FAKE_CLAUDE_PLAN`, and a `models` list;
  - a first fork turn with `cache_read_input_tokens: 0`, input about the history size, and a `total_cost_usd` that includes the source's.

## 5. Tests

- **Adapter (Rust):**
  - `find_transcript`: none, one, two folders, a junction folder, a symlinked file, a path outside `projects\`;
  - `stage`: sidecars copied, links skipped, an identical re-stage accepted, a different file refused, the cap, rollback on error, nothing written outside `projects\`;
  - fork arguments: order, no `FORBIDDEN_FLAGS`, `--permission-mode` present, `--model` dropped when the target lacks it;
  - init guard: a kept id stops the process with only `initialize` on stdin; an ignored id is adopted;
  - staged copy removed after the first turn, and the pending sweep;
  - `on_initialized` keeps only `subscriptionType`: a fixture with an e-mail and an organization never shows them in events or logs.
- **Desktop (Rust):**
  - every refusal code in §4.3 leaves no row and no staged file;
  - the org → personal default is blocked, and allowed after the pair switch; HIPAA is never allowed;
  - success: a `fork` row with `parent_session_id`, the source row and file unchanged (hash), options carried, `continuedIn` on the source, the first message sent only with the click;
  - `chatIdentityChanged` after a pin change;
  - the `profileCap` payload lists only that account's idle chats.
- **UI (vitest):**
  - the `resolveAccount` precedence table; removed accounts skipped; signed-out ones kept; the same result for any `rate_limits` state (no usage input);
  - a composer pick never calls `settings.setDefaultProfile`;
  - the dialog renders the §3.4 matrix from codes; confirm stays disabled until the checkbox; blocked states;
  - **constraint-5 guards:** `RefusalCard` for every refusal code, and the rate-limit and `creditsRequired` notices, render no account action. A source-scan test checks that only the chip and the header menu open the fork dialog.
  - the sidebar avatar is hidden with one account; accessible names include the account.
- **Live (fake-claude, `scripts/ui-snapshot.mjs`):**
  - two fake profiles, a chat in A, a fork to B; check the divider, the banner and ⑂;
  - org → personal blocked;
  - the cap refusal with its idle-chat action.
- **Real CLI:** the S4 additions in §2.4.

## 6. Constraint check

| # | Constraint | How the design keeps it |
|---|---|---|
| 1 | Unmodified binary | The same installed `claude.exe` for every account; only documented flags (`--resume`, `--fork-session`, `--session-id`). |
| 2 | Credentials | <ul><li>The stager copies only `projects\<f>\<id>.jsonl`, `<id>\subagents\` and `<id>\tool-results\`.</li><li>It never touches `.credentials.json`, `.claude.json`, `backups\`, `remote-settings.json` or `policy-limits.json`, and never puts credentials in the target (unlike the SDK store resume, F6).</li><li>The plan comes from CLI output (`initialize`) and the user, never from credential files.</li><li>The e-mail and organization name in `initialize.account` are never kept.</li></ul> |
| 3 | Honest identity | Every launch uses its profile's Appendix B environment; nothing new. |
| 4 | Human-initiated input | The fork starts only on the dialog's confirm. Its only stdin writes are `initialize` and the user's own first message, if typed. Nothing like "continue" is sent for the user. |
| 5 | Identities, not capacity | <ul><li>No automatic choice by usage, error or free slots; a signed-out preselection stays.</li><li>The move lives only in the account chip and the header menu, and looks the same in every state.</li><li>It is never offered from limit, error, refusal, toast or Inbox UI.</li><li>`profileCap` offers stopping the same account's idle chats.</li><li>The move dialog shows no usage of other accounts.</li><li>Regression tests guard all of this.</li></ul> |
| 6 | Branding | Account labels are the user's; the vendor is named in plain text only. |
| 7 | Flags | `STREAM_FLAGS` plus `--fork-session`; never `--bare` or skip-permissions; the `FORBIDDEN_FLAGS` check stays. |
| 8 | Managed policy | Moves out of an organization are off by default per pair; HIPAA never; target retention and "history not saved" are shown; nothing is worked around. |
| 9 | Observe-only bridge | Unchanged; the fork takes nothing from the bridge. |
| 10 | Workspace trust | The project's trust fingerprint must still match; the CLI's own trust records are untouched. |
| 11 | Same-user rule | The fork is a UI command (with `check_cdp`); its source id comes from the store; nothing on a bridge endpoint can start one. |
| 12 | Network | No calls; the kind comes from local CLI output and the user. |

Deviations from the brief that need the user's OK, to be recorded in STATUS decisions and an ADR "Per-chat accounts and continuing a chat in another account":

- **D1.** Brief §5.5 says "Move to another account… (session header menu only)". This design adds the composer account chip (the user's request) and renames the action "Continue in another account…", because the source is not moved.
- **D2.** Mechanism B (a staged copy and a resume by id) instead of the brief's path form. S4 tests both.
- **D3.** The per-chat identity guard (T10). This is new.
- **D4.** Brief §8.3 limits in the new-chat picker are kept, neutral; the move dialog shows none.

## 7. Open questions

1. Should the original leave the sidebar after a fork (recommended), or stay visible next to the fork?
2. Organization → personal pairs: allow them at all behind the switch (the brief's position), or never?
3. Should the fork's launches pass `--system-prompt-snapshot off`, so the target account's prompt applies at once instead of the recorded one (F11)? This costs nothing on the uncached first turn. Try it in S4.
4. Is the cap of 4 per account right when idle processes count? The alternative is to raise it, or to close idle processes of that account sooner on the user's click.

## 8. Sources

Cached docs (snapshot 2026-11-22, `%LOCALAPPDATA%\Monolith-dev\research\docs-2026-11-22\`):

- `pages/sessions.md`: 23, 56, 80, 97, 107, 111-118, 133, 145-150, 201, 228, 232, 265
- `pages/agent-sdk__sessions.md`: 278, 286-290, 398
- `pages/agent-sdk__session-storage.md`: 286-290, 309-311, 315
- `pages/agent-sdk__typescript.md`: 442-468, 887-896, 5206-5216, 5346-5352
- `pages/cli-reference.md`: 95, 128, 130, 175
- `pages/claude-directory.md`: 292-297, 305-311, 318, 334
- `pages/memory.md`: 516, 544
- `pages/context-window.md`: 24-30 and "What survives compaction"
- `pages/headless.md`: 136, 421
- `pages/data-usage.md`: 13-16, 46-55
- `pages/authentication.md`: 48-50
- `pages/desktop.md`: 662
- `external/github-CHANGELOG.md`: 2.0.73, 2.1.261, 2.1.328, and "resume … transcript cut short"
- `external/changelog-2.1.150-2.1.259.md`: 1027
- `help-2.1.330/claude_help.txt`: `--fork-session`, `--session-id`, `--system-prompt-snapshot`

B2 notes and brief:

- `docs/research/verification-2026-11-22/cli.md`: 97-103 (CLI-48), 115 (CLI-08), 163 (CLI-47), 194 (CLI-46), 209
- `docs/research/verification-2026-11-22/amendments.md`: 198-199 (SDK-82, POL-70..74), 206, 208, 459-460
- `docs/brief.md`: §3, §5.1-§5.7, §8.2, §8.3, §8.6

Web:

- [anthropics/claude-code#47647](https://github.com/anthropics/claude-code/issues/47647): `claude auth status` printing `subscriptionType` with a wrong value on 2.1.104.
