# UX audit: the chat UI after the first real use

Date: 2026-11-22. Discovery wave, task "UX audit". Base: `main` at 6850eb9 (chat UI from a2e136a).

Read this with [bugs-reported.md](bugs-reported.md), which traces the user's eight complaints to their root causes in the runtime and the UI. This file covers what the screens show, how they compare with the best agent IDEs, and what to build instead.

Code paths are relative to `apps/desktop/src/lib/` unless they start with `docs/` or `crates/`.

## 0. Method and limits

- **Setup.** A throwaway worktree (`disc/uxaudit`), `pnpm install`, Vite on port 1437, then `node scripts/ui-snapshot.mjs --launch=http://127.0.0.1:1437/?devMocks=demo --scenario=mocks` (headless Edge at 1280×820; 900×560 for `chat-narrow`).
- **Captures.**
  - 85 of the 86 dev-mock scenarios were captured. `chat-effort-menu` failed because the Effort chip is disabled in an open chat.
  - Seven more captures are listed in Appendix A. One of them used a local mock change that delays the reply after an approval by 6 s, as happened in the real chat.
  - No capture logged a console error or a CSP violation.
- **Review.** Every screenshot was reviewed. Screens are named by scenario (`target/ui/<name>-screenshot.png`).
- **Ground truth.** The user's one structured chat in the dev data, read-only and structure only: event kinds, time gaps, option ids, counts (Appendix B).
- **Benchmarks.** The cached official docs (Desktop Code tab, permission modes, model config, workflows, Agent SDK reference) and the public docs of Codex CLI, Cursor and Zed.
- **Limits.** Dev mocks only; no real CLI. The mocks report `claude-opus-4-5` and always offer three persistent "always" options. The real chat did neither.

## 1. Summary

The chat UI is clean, fast and honest about what it does. The trust dialog, the refusal cards, the streaming markdown and the code blocks are good. The problems are about state and control:

1. **Nothing shows that Claude is working after an approval.** This is a bug (`chat/view.ts:36`). In the real chat the screen stayed still for 8.4 s after "Allow once".
2. **Progress is a single word.** There are no live thinking tokens, no elapsed time on tools, and no view of background tasks, agents or workflows. The CLI sends this data and Monolith drops it.
3. **There are fewer controls than in Claude Code.**
   - Three permission modes only: no Auto, which the CLI itself uses by default since 2.1.283, and no Bypass.
   - No way to save a permission rule yourself.
   - A fixed model list without Fable.
   - Effort is fixed when the chat starts, and there is no ultracode.
4. **The sidebar hides the project hierarchy.** Chat titles start to the left of their project's name. A collapsed project does not show that one of its chats needs the user. Every chat row ends in two unlabeled dots.
5. **The chat's account is hidden and cannot change.** The account in the sidebar footer looks like the current account, but it is the default for new chats.
6. **You cannot see what a chat has loaded.** The real chat loaded 15 plugins, 3 MCP servers, 70 tools and 96 commands; only the `/` menu shows any of it. Chat warnings are collected and never shown.
7. **It is not a workspace yet.**
   - File paths are not links.
   - Changes is a list of edit hunks in a 340 px panel.
   - History shows image names instead of images.
   - There are no checkpoints and no file, terminal or browser panes.

## 2. The user's complaints

| Complaint | What the screens show | Cause (details in bugs-reported.md) | UX fix | P |
|---|---|---|---|---|
| The indicator disappears after an approval | `audit-approved-gap`: the header says Working and the composer says "Claude is working", but nothing shows under the answered card | `showsProgress` counts every card as progress (`chat/view.ts:36-37`) | An activity bar pinned above the composer (P0-1, P0-2) | P0 |
| Thinking tokens are not visible | `home-start` shows only "Thinking"; `chat-send` only "Working" | The runtime drops `system/thinking_tokens` (`docs/design/chat-structured.md:68`) | Live tokens and seconds (P0-2) | P0 |
| No bypass mode and no "always allow" | `chat-mode-menu` offers 3 modes; `card-permission` | A whitelist of 3 modes; in the real card the CLI offered only a session rule | Auto plus a gated Bypass (P0-3); a new card layout and a rules editor (P0-4) | P0 |
| Hard to see which project a chat belongs to | sidebar in `chat-demo` | Chat titles start at 40 px, the project name at 42 px | A tree with an indent guide and status counts (P0-6) | P0 |
| No Fable, no effort control, no ultracode | `chat-model-menu`, `audit-home-effort`; `chat-effort-menu` cannot be clicked | A fixed model list; effort fixed at start; ultracode not offered | One model and effort chip filled from `initialize.models` (P0-5) | P0 |
| Choose the account per chat (priority 5) | `chat-resume-send` | The account shows only in the header | An account chip in every composer; switching forks the chat (P0-7) | P0 |
| See which commands, agents and workflows run (priority 3) | `chat-subagent` | Background tasks and workflows are not shown | An Activity tab (P1-1) | P1 |
| See which skills and MCP servers are loaded (priority 7) | nothing shows them | The chat's init data is never rendered | A Session popover, then an Extensions page (P1-2) | P1 |
| Previews in chat and an IDE (priority 4) | `chat-demo` shows an image name; `chat-panel-changes` | Not built yet | P1-7, P1-9, §7 | P1 |

## 3. P0

### P0-1. The activity indicator disappears after an approval

**Screens:** `card-answered`, `audit-approved-gap`.

**Problem.**
- After "Allow once", the card folds to "Answered: Allow once" and stays the last row.
- The Working row stays hidden until another row appears, although the header pill and the composer both say Working.
- In the real chat (Appendix B), the tool finished 0.2 s after the answer and the next event came 8.4 s later.
- Opus 5.5 does not send its thinking text (bugs-reported.md E1), so no thinking row filled the gap either.

**Proposal.**
- Fix the check now: answered and closed cards are not progress. Add a regression test.
- Then move the indicator out of the list (P0-2), so that the order of rows can never hide it again.

### P0-2. Live activity: what runs, for how long, how many tokens

**Screens:**
- `home-start`: only "Thinking".
- `chat-send`: "Working" with no time for the first 2 s.
- `chat-streaming`: no indicator once text streams.
- `card-permission`: the Bash row shows "Running" while it waits for approval.
- `chat-tools`: no elapsed time on rows until they are expanded.

**Problems.**
- **Working row.** It is a row in the list (`components/chat/rows/TailRow.svelte:51-65`). It shows seconds only, its timer restarts whenever it re-renders (E7), and it hides whenever another row looks busy.
- **Thinking row.**
  - While Claude thinks, it shows no time and no token count (`components/chat/rows/ThinkingRow.svelte:14`).
  - Opus 5.5 does not send its thinking text, so the finished row has nothing to expand into, although it looks expandable.
- **Tools waiting for approval.** Their row says "Running" (`i18n/en.ts:466`; E8).
- **Dropped data.** The runtime drops what the CLI reports (`docs/design/chat-structured.md:68`; SDK reference `SDKThinkingTokensMessage`, `SDKToolProgressMessage`, `SDKTaskStartedMessage`):
  - `system/thinking_tokens`: a running estimate per thinking block;
  - `tool_progress`: elapsed seconds, every 30 s;
  - `system/task_*` and `background_tasks_changed`: agents, background shells and workflows.

**Proposal.** One activity bar between the conversation and the composer, shown for the whole turn. The terminal UI shows the same information in its spinner line while a turn runs.

```
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ ◌ Thinking  14s · ~2.3k tokens               Todos 1/4 ▸   2 agents ▸   Esc  │
 └──────────────────────────────────────────────────────────────────────────────┘
 ┌ Reply to Claude Code… ────────────────────────────────────────────────────────┐
```

- **Bar states**, highest precedence first:
  - `Waiting for you · Bash [Show]` (amber);
  - `Running cargo test · 41s`;
  - `Agent Explore · 3 tools · 12s`;
  - `Thinking · 14s · ~2.3k tokens`;
  - `Writing · ↓ 840 tokens`;
  - `Compacting context`;
  - `Retrying 2/10 in 8s`;
  - `1 message queued`.
- **Timer.** Elapsed time counts from the turn's `userPrompt`.
- **Chips in the bar.** "Todos 1/4" replaces the sticky todo card and expands on click. "2 agents" opens the Activity tab (P1-1).
- **Rows keep their own live detail:**
  - Thinking row: `Thinking · 9s · ~1.1k tokens`, then `Thought for 14s · 2.3k tokens`. When the text is empty the row does not expand, and its tooltip says the model hid its thinking.
  - Tool rows: elapsed time after 2 s. While an open card has the same `toolUseId`, the row says `Waiting for approval` (amber, no spinner).
  - Turn footer: `48s · 45k in · 1.2k out (820 thinking)`.
- **Motion.** Respect reduced motion for the pulse and the shimmer.

### P0-3. Permission modes: Auto and Bypass are missing, and "Default" is the wrong name

**Screens:** `chat-mode-menu`, `audit-home-mode`, and every chat header (`… · Opus 4.5 · Default`).

**Problems.**
- **Only three modes.** Chats offer Manual, Accept edits and Plan (`components/composer/OptionChips.svelte:3`). In the real chat the user switched to Plan, then 1.4 s later to Accept edits (Appendix B), and stopped at the most permissive mode on offer.
- **No Auto.** Auto is the CLI's own starting mode for interactive sessions since 2.1.283 (`permission-modes.md:11`). The same task therefore asks the user more often in Monolith than in their terminal. The official Desktop app offers Manual, Accept edits, Plan, Auto and Bypass permissions (`desktop.md:91-95`).
- **"Default" is the config value, not the name.** The product name is Manual (`desktop.md:91`; the CLI also accepts `manual`). In the header, "Default" reads like "Default model". A mode the CLI reports outside the three also shows as "Default" (E6).

**Proposal.**

```
 PERMISSION MODE
 ● Manual            Asks before edits and commands
 ○ Accept edits      Edits files without asking; asks before commands
 ○ Plan              Reads and plans; changes nothing until you approve
 ○ Auto              A classifier approves routine actions; risky ones still ask
 ─────────────────
 ○ Bypass permissions   This chat only · in a Monolith worktree        Set up…
     disabled, with the reason: "Not a worktree chat" / "Turned off by policy"
```

- **Auto.** Offer it only when the model supports it (`ModelInfo.supportsAutoMode`) and no setting turns it off. The hint names the cost rule: classifier requests can count toward usage when server-side checks are off (`auto-mode-classifier-billing.md`).
- **Bypass.**
  - The user opts in per chat in a dialog that names what changes (amendments SET-58/59, CLM-17):
    - plan mode stops blocking edits;
    - the runtime plugin and `--settings` files become writable;
    - a worktree is not the container or VM the docs ask for.
  - It needs worktree chats first, and a relaunch with the allow flag (bugs-reported.md §1).
- **Visible state.**
  - A mode chip other than Manual is tinted: accent for Auto, a red outline with a shield for Bypass.
  - A Bypass chat shows the same shield in its sidebar row and in the title bar, so it never looks like an ordinary chat.

### P0-4. "Always allow": hard to find, often not offered, and you cannot add a rule yourself

**Screens:** `card-permission`, `card-edit`, `cards-closed`, `card-answered`.

**Problems.**
- **No persistent rule was offered.** The real card offered `allow-once`, a session rule and `deny`. For that request (a Read outside the folder) the CLI suggested no persistent rule (bugs-reported.md §2). Monolith has no other way to save a rule: no Permissions view and no `/permissions`.
- **Layout.**
  - Three full-width "Always allow …" rows sit above Allow once.
  - Raw names leak into labels ("Allow, and switch to acceptEdits mode").
  - No keyboard hints.
  - "9:40" in the corner has no label; it is the countdown to the 60-minute auto-deny.
  - The "Full input" JSON is open by default and repeats the command (`components/cards/InteractionCard.svelte:100`, `:210`).
- **No reason.** The card does not say why it asks. `decisionReason` and `blockedPath` are stored but not shown (E2).
- **Order.** Once answered, the card stays a separate row after its tool row ("Ran …", then "Permission · Answered"), so the stream reads backwards.

**Proposal.**

```
 ┌ PERMISSION · Bash ──────────────────────────────────── auto-deny in 9:40 ┐
 │ Run the bridge tests                                                       │
 │ $ cargo test -p monolith-bridge -- --nocapture                             │
 │ Asks because: no allow rule matches Bash(cargo test:*)                     │
 │                                                                            │
 │ [ Allow once  Enter ] [ Allow in this chat ] [ Always allow ▾ ] [ Deny Esc ]│
 │ Full input ▸     Tell Claude why…                                          │
 └────────────────────────────────────────────────────────────────────────────┘
   Always allow ▾   Bash(cargo test:*)   This project, for me     (localSettings)
                    Bash(cargo test:*)   Shared with the repo     (projectSettings)
                    Bash(cargo test:*)   All my projects          (userSettings)
                    Edit rules…          opens Permissions, prefilled
```

- **Buttons.** Show a button only for what the CLI offered. "Always allow ▾" appears only when the CLI offered persistent rules; "Edit rules…" is always there.
- **Keys.** 1-4, Enter and Esc work while the card has focus. A card without focus never takes keys, as today.
- **Countdown.** It reads "auto-deny in m:ss" and appears only in the last 10 minutes.
- **After the answer.** The card folds into its tool row: `Ran cargo test -p monolith-bridge … · allowed once`.
- **Permissions view** (Settings → Permissions, also from the project menu).
  - It lists allow, ask and deny rules per scope: this project for me, shared with the repo, all my projects.
  - The user can add and remove rules, prefilled from a card.
  - Files change only on Save. The lead decides whether Monolith may write these files (§9).

### P0-5. Model, effort and ultracode in one chip

**Screens:** `chat-model-menu`, `audit-home-effort`, `chat-demo` (the Effort chip is greyed out), `chat-exited` (`Default model` without a model name).

**Problems.**
- **Fixed list.** The list is fixed to Default, Opus, Sonnet and Haiku (`chat/composer.ts:142`). Fable, `opusplan` and the 1M variants are missing.
- **Display names.** Only three model families are known (`chat/composer.ts:144`).
- **Effort.**
  - It is disabled in open chats (`components/chat/ChatComposer.svelte:53-59`).
  - The chip reads just "Effort", because the `-p` init event reports no effort.
  - The offered levels are not filtered per model.
- **No ultracode.**
- **"Default model"** never says which model it is.

**Proposal.** One chip, "Opus 5.5 · Medium", with one popover. Its data comes from the CLI's `initialize.models` (bugs-reported.md §4).

```
 MODEL                                                  from Claude Code 2.1.330
 ✓ Default · Opus 5.5            your account's default
   Fable 5.2                     hardest, longest-running tasks   may use usage credits
   Opus 5.5                      complex reasoning
   Sonnet 5.5                    everyday coding
   Haiku 5.5                     quick, simple tasks
   More ▸  Opus 1M · Opus plan → Sonnet · Enter a model id…
 EFFORT   Low  [Medium]  High  Extra high  Max        Medium is Opus 5.5's default
 ULTRACODE  ○ off   Plans a workflow for big tasks; spends more usage
 Changes apply from the next message.
```

- **Levels** come from `supportedEffortLevels`. Max is labelled "this chat only" (`model-config.md:682`).
- **Ultracode** appears only when the model supports `xhigh` and the Workflow tool is loaded.
- **Live changes** go through the runtime: `apply_flag_settings`, or a `/effort` command sent when the user picks a level. In `-p`, `/effort` applies to the current session only (`model-config.md:688`).
- **Fable.**
  - In `-p`, Fable bills usage credits without asking (`model-config.md:119`).
  - Show the CLI's "usage credits" badge, and a one-time confirmation per chat in plain words.
  - Never offer an action that buys or turns on usage credits (amendments §3.4).
- **Names.** The header and the sidebar show `Fable 5.2`, `Opus plan` and `Opus 5.5 (1M)`, never the raw model id.

### P0-6. Sidebar: projects and their chats

**Screens:** `chat-demo`, `home-start`, `inbox-cards`, `audit-chat-hover`.

**Problems.**
- **Indent.**
  - Chat titles start at 40 px, the project's name at 42 px (`components/ChatRow.svelte:16` against `components/ProjectRow.svelte:98`). Chats sit to the left of their parent, in the same 13 px type.
  - New chat and Search use the project's indent too, so the whole list reads as one flat list.
- **Expansion.** The chevron shows only on hover (`components/ProjectRow.svelte:115-117`), and the expanded state is not saved (bugs-reported.md §3).
- **Collapsed projects.** A collapsed project shows nothing about its chats. In `inbox-cards`, a chat inside the collapsed `monolith` waits for approval and its project row shows no mark.
- **Chat rows.**
  - Each row ends in two small unlabeled dots: state and account colour (`components/ChatRow.svelte:23-29`).
  - There is no age and no mark for a new result.
  - Hovering shows no actions.

**Proposal.**

```
 PROJECTS                                         +
 ▾ ▣ monolith                        ◌ 2   ! 1          name 13 px / 500, chevron always shown
 │  ! Review the bridge plugin's…   W   now             state glyph left, fixed column
 │  ◌ Wire the PTY host into the…   W   2m
 │  • Sketch the Usage pane         P   1h              • = finished, not yet seen
 │  × Profile sign-in flow…         W   3h
 │    2 more
 ▸ ▣ loontail-launcher               ◌ 1                counts also when collapsed
```

- **Chat rows.**
  - Chats start 16 px further right than the project name, in 12.5 px muted text, under a 1 px guide line at the centre of the folder icon.
  - The selected chat uses the foreground colour and a 2 px bar on the left.
  - The right column shows the account's initial in its colour (the tooltip names the account) and the age of the last activity.
- **Project rows.**
  - They show how many chats are working, how many need the user, and a mark when one failed.
  - A project with a waiting chat expands once on its own.
- **"Needs you" group.** It appears at the top while any chat waits, across projects. It is the Inbox, placed where the user already looks (compare "Waiting on you" in Claude Projects).
- **Hover.** Archive and a ⋯ menu on chat rows (P1-8).

### P0-7. Each chat's account, in its composer

**Screens:**
- `home-typed`: the account chip exists only on Home.
- `chat-resume-send`: the chat runs as Personal while the footer says Work.
- `audit-home-account`: the footer menu says "New chats use this account".

**Problems.**
- An open chat shows its account only as a word in the header (`components/chat/ChatHeader.svelte:100`), and the user cannot change it.
- The footer looks like the current account, but it is the default for new chats (`components/AccountMenu.svelte:1-4`).

**Proposal.**

```
 ┌ Reply to Claude Code… ────────────────────────────────────────────────────────┐
 │                                                                               │
 │ [+] [● Work ▾] [Opus 5.5 · Medium ▾] [Manual ▾]                    ◔ 21%  (↑) │
 └───────────────────────────────────────────────────────────────────────────────┘
   ● Work ▾   ACCOUNT FOR THIS CHAT
              ✓ ● Work          signed in       this chat's history is kept here
                ● Personal      signed in
                ● Client        sign-in needed  [Sign in]
              Another account continues this chat as a copy; this one stays.
```

- **Switching.**
  - Before the first message, the chip just picks the account.
  - In a chat with history, picking another account forks the conversation into that profile (the `fork_into` follow-up in STATUS, spike S4). The original chat stays as it is.
  - The chip is disabled while a turn runs or a card is open.
- **Constraint 5.** The menu shows the sign-in state only, with no usage or limits. No limit or error message ever offers an account switch.
- **Footer.** It reads "Default for new chats: Work", or moves into Settings → Accounts. A project can have its own default account (the "project → account rules" follow-up in STATUS), shown on Home.
- **Ship order.** The chip can ship read-only first; switching waits for the fork.

## 4. P1

### P1-1. What runs now: tools, agents, background tasks, workflows

**Screens:** `chat-subagent`, `chat-tools`, `chat-demo-mid`.

**Problems.**
- **Subagents.** A subagent is an inline block that shows only a tool count: no elapsed time, no model, no nesting.
- **Background work.** Background shells and workflows do not show. The UI does not parse `backgroundTasksChanged` (`chat/events.ts`).
- **Stopping.** Only the whole turn can be stopped.
- **Workflows.** A Workflow approval would show as a generic card with JSON.
- **New tools.** The new tools in 2.1.330 (Workflow, Skill, SendMessage, Cron*, …) all show as "other" (E10).

**Proposal.** An Activity tab in the side panel, like the Desktop Background tasks pane (`desktop.md:527-531`):

```
 ACTIVITY                                              this chat
 Running
  ◌ $ cargo test -p monolith-pty            41s        [Stop]
  ◌ Agent Explore · callers of resize   3 tools · 12s  [Open]
  ◌ Workflow audit-imports  phase 2/3 · 8 agents       [Open] [Stop]
 Finished this turn
  ✓ Agent general-purpose · 22 tools · 1m 04s
```

- **Stop** sends the CLI's own `stop_task`, on the user's click.
- **Workflow card:** name, phases and a usage warning, with Once, Always and Deny (`workflows.md:186`).
- **Subagent header:** type · description · tools · elapsed time · model.

### P1-2. Extensions: what this chat has loaded

**Problem.**
- The init event's tools and MCP servers are stored (`stores/sessions.svelte.ts:54-63`), but nothing shows them.
- Plugins, skills, agents, plugin load errors, the output style and the CLI version are not parsed at all.
- The real chat loaded 15 plugins, 3 MCP servers, 70 tools and 96 commands.

**Proposal.** A Session popover opened from the chat title, and the same view as a Session tab in the side panel:

```
 SESSION                                Claude Code 2.1.330 · structured
 Model      Opus 5.5 · Medium · Manual
 Context    42k of 200k · 21%                              Breakdown ▸
 MCP        ● issue-tracker   connected      .mcp.json
            ! tracker-2       needs sign-in  How to fix ▸
            ○ design-tool     disabled
 Plugins    15 · 1 failed to load (hooks.json invalid)     ▸
 Skills     12  (account 4 · project 3 · plugins 5)        ▸
 Agents     7   Explore · general-purpose · …              ▸
 Tools      70  (built-in 32 · MCP 38)                     ▸
 Output     Default
```

Later, with the extensions task: Settings → Extensions lists MCP servers, skills, plugins, hooks and agents per scope, with enable and disable switches. Plugin marketplaces serve as the library.

### P1-3. Chat warnings are collected and never shown

**Problem.** Nothing reads `session.warnings` (`stores/sessions.svelte.ts:714-716`). The user never sees `creditsRequired`, `assistantError`, `runtimeFilesChanged`, `decisionDenied` or `unknownMessage`.

**Proposal.**
- A quiet note row at the warning's place in the conversation.
- A banner for `runtimeFilesChanged`, which is a security warning.
- The full list in the Session popover.

### P1-4. Model and mode changes show the wrong state after a refusal

**Screen:** `chat-action-error`. The banner says the change failed, while the header and the chip both show Haiku.

**Cause.**
- `setModel` and `setPermissionMode` write `session.options` before the call and never roll it back (`stores/sessions.svelte.ts:390-400`, `414-429`).
- `ApplyResult.applied` ("now" or "nextStart") is ignored.
- Picking "Default model" never reaches a running CLI (E4).

**Proposal.**
- Show a spinner on the chip while the change is pending.
- Roll back when the CLI refuses.
- For `nextStart`, say "Applies when the chat resumes" under the chip.
- Show what the CLI reports (`modelChanged`, `permissionModeChanged`) as the true state.

### P1-5. States the user cares about, and attention

**Screens:** `chat-stopped`, `chat-not-running`, `chat-done`.

**Problems.**
- **Green check.** Every exited process gets a green check in the sidebar (`chats.ts:20-21`), which reads as "task done". The header says "Not running" for the same chat.
- **Idle.** A chat that just finished an answer shows the same idle ring as one untouched for a week.
- **Unread.** There is no mark for an answer the user has not seen yet.
- **Notifications.** The app sends no OS notification when a chat finishes or needs the user.

**Proposal.**
- **States.** Show the states the user cares about: Working, Needs you, Failed, New result and Idle. Process facts (running, not running, pid) go into the Session popover only.
- **Notifications.** A Windows notification when a chat needs the user or finishes, if the window is not focused or the chat is not open. A setting controls it, on by default, as in Desktop (`desktop.md:515-517`).

### P1-6. Cards: plan, question, elicitation, several at once

- **Plan** (`card-plan`).
  - Problems: "Keep planning" is styled as a destructive red button. The card is taller than the view, so its header scrolls away.
  - Proposal: a neutral style. The plan opens in a document pane with its buttons fixed in place. After Approve, the mode to continue in is a visible choice: Manual, Accept edits, or Auto when available.
- **Question** (`card-question`).
  - Problems: the first question repeats the card title. "Or answer in your own words, sent with 'Decline'" puts the free answer behind a red button.
  - Proposal: an "Other…" option with a text field for each question; Submit sends it.
- **Elicitation** (`card-elicitation`).
  - Problems: the server's name scrolls away. Decline (red) and Cancel sit side by side.
  - Proposal: an "issue-tracker asks" header that stays visible, and one Decline.
- **Several cards** (`card-stack`).
  - Problem: only the last card is visible.
  - Proposal: "1 of 2" with next and previous.

### P1-7. From chat to code

**Screens:** `chat-tools`, `chat-panel-changes`, `chat-demo-top`.

**Problems.**
- File paths in rows, diffs and markdown are not links.
- Changes lists each edit's hunks in a 340 px panel (`components/chat/ChatPanel.svelte:85`). Long lines are cut, and there is no file view, no revert and no git state.
- Edits in a row are separate rows; only reads and searches are grouped.
- Diffs have no syntax highlighting and no line numbers.
- There are no checkpoints.

**Proposal.**
- **Links.** Clicking a path opens the file in an editor tab. Previews for images, markdown, PDF and 3D come with the IDE task.
- **Review changes** opens a full-width diff tab, like the Desktop diff view (`desktop.md:202-211`) and Zed's Review Changes:
  - a file tree;
  - unified or split diff;
  - revert per hunk;
  - comments on lines, sent back as one prompt.
- **Grouping.** Edits in a row become one group row: "Edited 3 files +10 −2".
- **Checkpoints.** Each user message gets a checkpoint mark with "Restore files to here". Cursor restores files only, not messages. Check that `rewindFiles` works over raw stream-json.

### P1-8. Chat lifecycle

**Problem.** The chat menu (`chat-menu`) holds only Rename and Stop.

**Proposal.**
- **Chat menu.** Add Archive, Delete…, Fork (into a new chat, or into another account, see P0-7), Export as Markdown, Copy session id, Open folder and Compact now.
- **Sidebar.** Hovering a chat row shows Archive and a ⋯ menu.

### P1-9. Previews and attachments in the composer and in history

**Screens:**
- `chat-demo`: a sent image shows as a name chip.
- `chat-sent-image`: the thumbnail shows only in the app run that sent it.
- `chat-attach`.

**Problems.**
- The event log keeps image names but not the images, so history loses them.
- Images in tool results are only counted.
- Only images can be attached, although the runtime also accepts PDF and text files.
- There are no `@` mentions (Desktop has them, `desktop.md:74-81`) and no `+` menu.

**Proposal.**
- **Attachments in history.** Store attachments under the data root, keyed by content hash, and show thumbnails with a viewer.
- **Tool results.** Show images from tool results, such as screenshots or a Read of an image file.
- **Other files.** Show PDF and text attachments as file chips with a preview.
- **`@`** opens a fuzzy file picker over the project.
- **`+` menu:** Attach files, Add folder, Skills, MCP prompts.

### P1-10. The `/` menu at real scale

**Problem.** The real chat lists 96 commands, and the menu is one flat list of names (`chat-slash`).

**Proposal.**
- Group commands by source: built-in, skills, plugins, project, MCP prompts.
- Match fuzzily on name and description.
- Show argument hints.
- Hide `terminal_slash_commands`.
- Put recently used commands first.

## 5. P2

- **P2-1. The title appears twice** (`chat-demo`).
  - Problem: the title shows in the breadcrumb and in the chat header. Model and mode show in the header's second line and in the chips. The header takes 52 px.
  - Proposal: one title in the title bar (click to rename), with the state pill and the menu next to it, and no second header.
- **P2-2. Todos appear three times** (`chat-panel-todos`).
  - Problem: a row in the conversation, a sticky card and the panel.
  - Proposal: the chip in the activity bar and the panel. The conversation shows a row only when the list changes.
- **P2-3. Dollar cost per turn** (the footers in `chat-demo` show "$0.31").
  - Problem: for subscription accounts this is an API-equivalent estimate, but it reads like a bill.
  - Proposal: tokens in the footer. The estimate goes into Usage with its label, or behind a setting.
- **P2-4. Narrow window** (`chat-narrow`, 900×560).
  - Problem: the sidebar, the chat and the panel compete for room. The header's second line is cut to "dar…", and the chips lose their labels.
  - Proposal: below 1100 px, collapse the sidebar to a 48 px rail when the panel opens, or let the panel float.
- **P2-5. Home chips without labels** (`audit-home-mode`).
  - Problem: the mode and effort chips show icons only, although the row has room.
  - Proposal: show the labels on Home.
- **P2-6. Usage is hard to see** (`chat-panel-usage`).
  - Problem: context and plan limits show only in the panel. A weekly limit at 91% is not visible anywhere else.
  - Proposal: a context ring next to the model chip, like Desktop's usage ring and Codex's "N% context left". It turns amber at 90% of a limit. It only informs (constraint 5).
- **P2-7. Long chats** (`chat-long`).
  - Problem: you cannot jump between prompts, and Ctrl+F finds only the rows on screen.
  - Proposal: prompt marks in the scrollbar gutter, and an in-chat search over the store's full-text index.
- **P2-8. Few settings** (`audit-settings`).
  - Problem: Settings has only General, Accounts, Projects, Command line and About.
  - Proposal: add Permissions, Models (defaults), Extensions, Notifications and Keyboard.
- **P2-9. Two sign-in states** (`audit-home-account` against `settings-accounts-states`).
  - Problem: the footer menu says "Signed in" for accounts that Settings marks "Signed out or expired" or "Sign-in can't be used". This is mock data: the menu reads the stored profile and Settings reads the live profile state.
  - Proposal: use one source for both. Check with real data first.
- **P2-10. Polish.**
  - The "Chat actions" tooltip stays after the menu closes (`chat-stopped`).
  - "Jump to latest" sits over the text in the middle of the column.
  - The `/` menu covers the last answer.

## 6. Quick wins (about half a day each, no new protocol)

1. `chat/view.ts:36`: answered and closed cards are not progress. Add a regression test.
2. First activity bar: keep today's Working row, but pin it above the composer and count from the turn's start (`TailRow.svelte`, E7).
3. Tool rows say "Waiting for approval" while an open card has their `toolUseId` (E8).
4. Rename the mode "Default" to "Manual" everywhere. Show modes the CLI reports outside the three by their own name (E6).
5. Add `fable` to the model list and to the name parser. Give display names to `opusplan` and `[1m]`.
6. Card layout: main actions first, a label on the countdown, "Full input" closed for Bash and Read, and a neutral "Keep planning".
7. Sidebar: indent and guide line; project rows at weight 500 with a permanent chevron; status counts on collapsed projects; save which projects are expanded.
8. Roll back refused model and mode changes. Show "Applies when the chat resumes".
9. `chats.ts`: show an exited chat as idle, not done.
10. Show `session.warnings` as note rows.
11. A Session popover built from data the UI already keeps: model, MCP servers with their status, tool count.
12. Home composer: labels on the mode and effort chips.
13. A read-only account chip in the open chat's composer, and the footer labelled "Default for new chats".

## 7. Target layout

```
┌ ☰ ✺ MONOLITH │ monolith / Wire the PTY host ✎   ◌ Working  ⋯ │   [ Search… Ctrl K ]   Inbox 1   ◨ │ ─ ▢ ✕ ┐
├────────────────────┬──────────────────────────────────────────────────────┬──────────────────────────┤
│ + New chat         │ [Chat] [session.rs ●] [Review: 3 files] [Browser]    │ Activity  Changes  Usage │
│ ⌕ Search           │                                                      │                          │
│ NEEDS YOU (1)      │   … conversation …                                   │ Running                  │
│  ! Review the bri… │                                                      │  ◌ cargo test   41s Stop │
│ PROJECTS         + │                                                      │  ◌ Agent Explore 12s     │
│ ▾ ▣ monolith ◌2 !1 │                                                      │ Changes  +12 −3 · 3 files│
│ │ ! Review the…  W │                                                      │ Todos 1/4                │
│ │ ◌ Wire the P…  W │ ┌ ◌ Thinking 14s · ~2.3k tokens   Todos 1/4  Esc ─┐  │ Context 42k · 21%        │
│ │ • Sketch the…  P │ └──────────────────────────────────────────────────┘  │ Session: 3 MCP · 15 plug │
│ ▸ ▣ loontail  ◌1   │ ┌ Reply… [+][● Work][Opus 5.5·Medium][Manual] ◔ (↑)┐  │ Plan limits: 5h 34% ·    │
│ Default: ● Work  ⚙ │ └──────────────────────────────────────────────────┘  │   week 91%               │
└────────────────────┴──────────────────────────────────────────────────────┴──────────────────────────┘
```

- **Center.** Tabs hold the chat, files, diffs and the browser (the IDE and browser tasks).
- **Right panel.** It holds the state of the open chat.
- **Defaults.** Every pane can be closed. Today's chat-only view stays the default for new users.

## 8. Benchmarks

| Topic | Claude Desktop Code tab | Codex CLI | Cursor | Zed | Monolith now |
|---|---|---|---|---|---|
| Progress | Session details panel shows what runs; Background tasks pane (`desktop.md:259`, `:527`) | Header shows model, reasoning effort and folder | — | — | A Working row in the list |
| Tokens and context | Context card with a percentage; usage ring under the prompt; plan usage (`desktop.md:358-367`) | "N% context left" on the prompt line | — | Token count of the active thread, next to the profile selector | Usage tab only |
| Permission modes | Manual, Accept edits, Plan, Auto, Bypass (`desktop.md:91-95`) | `/permissions` | — | Tool Permissions: allowed, denied or confirmed | 3 modes |
| Model and effort | Model picker under the prompt; `/effort` slider with an Ultracode toggle (`model-config.md:690`) | `/model` sets model and reasoning effort together | Model picker | Model selector with favorites | 4 fixed models; effort only at start |
| Session list | Group and sort, archive, notifications, split view, Ctrl+Tab (`desktop.md:449-517`) | — | — | Thread History, archive | Tree with a flat indent |
| Changes | Diff view with line comments (`desktop.md:202-211`) | — | Checkpoints that restore files only | Review Changes: accept or reject each hunk | Hunks in a 340 px panel |
| Files, terminal, browser | File, terminal and browser panes (`desktop.md:175-299`) | — | — | Editor | None |
| Messages sent while busy | Type while Claude works; Claude reads the message after the current action (`desktop.md:61`) | — | Enter queues, Cmd+Enter sends at once, drag to reorder | — | Enter queues (no list) |
| Side question | `/btw`, Ctrl+; (`desktop.md:519-525`) | — | — | — | None |

"—" means not checked here; the competitive UX task covers these products in depth.

## 9. Decisions for the lead

1. **Auto mode in structured chats.** The CLI's classifier makes the decisions; Monolith only passes the mode the user picked. Does that fit constraints 4 and 9? It is not verified what `-p` does when the CLI would show its classifier-charges notice.
2. **Bypass.**
   - Prerequisites:
     - worktree chats;
     - detection of `disableBypassPermissionsMode` from any scope;
     - a relaunch with the allow flag;
     - the per-chat warning text (SET-58/59, CLM-17).
   - Until then: show it disabled with the reason, or hide it?
3. **Permission rules editor.**
   - May Monolith write allow, ask and deny rules on an explicit Save, into:
     - the project's `.claude/settings.local.json` and `.claude/settings.json`;
     - the profile's user settings?
   - The trust fingerprint already ignores local always-allow rules (`docs/design/chat-structured.md:33`).
   - The answer to a card stays an exact echo of the CLI's suggestion (brief §8.4).
4. **Fable.** In `-p`, Fable bills usage credits without asking. Monolith would show its own one-time confirmation per chat, worded as information and never as an offer.
5. **Account switch.** It is a fork into the other profile. It never appears in a limit or error message, and the account menu shows no usage numbers.
6. **Data for the activity bar.** Map `system/thinking_tokens`, `tool_progress`, `system/task_*`, `background_tasks_changed` and `session_state_changed` (bugs-reported.md §7-8). They are transient and for display only.

## Appendix A. Reproduce

```
git worktree add ../monolith-wt/disc-uxaudit -b disc/uxaudit
pnpm install
pnpm -C apps/desktop exec vite --port 1437 --strictPort --host 127.0.0.1
node scripts/ui-snapshot.mjs --launch=http://127.0.0.1:1437/?devMocks=demo --scenario=mocks
```

Extra captures, with the same `--launch`:

| Name | Flags and actions |
|---|---|
| `audit-approved-gap` | `--mocks=card-permission,open:m2 --click=button:has-text("Allow once")`, then `--hover=header` four times (about 1.5 s). Local mock change: after the answer, a `toolCallFinished` for `m2-t3`, then 6 s before the reply. |
| `audit-home-effort` | `--mocks=demo --click=button[aria-label^="Effort:"]` |
| `audit-home-mode` | `--mocks=demo --click=button[aria-label^="Permission mode:"]` |
| `audit-home-account` | `--mocks=demo,accounts --click=button[aria-label^="Account"]` (opens the footer menu) |
| `audit-palette` | `--mocks=demo,open:m1 --press=Control+KeyK` |
| `audit-settings` | `--mocks=demo --press=Control+Comma` |
| `audit-chat-hover` | `--mocks=demo,open:m1`, hovering the second chat row |

## Appendix B. The user's real chat (structure only)

One structured chat: 2 turns, 1 card, 36 events. The card was a Read, with the options allow once, a session rule, and deny.

The second turn:

| seq | Gap | Event |
|---|---|---|
| 19 | | userPrompt |
| 23 | 3.4 s | toolCallStarted Read |
| 24 | 0.2 s | interactionOpened |
| 26 | 5.3 s | interactionAnswered allow-once |
| 27 | 0.0 s | statusChanged working |
| 28 | 0.2 s | toolCallFinished |
| 29-30 | **8.4 s** | usageUpdated, agentThinking (empty text) |
| 31-32 | 3.1 s | agentText, turnCompleted (20.6 s, 1131 output tokens) |

- **Events 28 to 29.** The screen showed no activity in this gap (P0-1).
- **Events 15-18.** Two mode switches 1.4 s apart, Plan and then Accept edits. Each is logged twice: once as reported by the CLI, once as applied.
- **Init.**
  - 32 tools, then 70 after the MCP servers connected;
  - 3 MCP servers, 15 plugins and 96 commands;
  - effort `null`;
  - event 7 is a `warning` of type `unknownMessage` (`command_lifecycle`).

## Sources

- **Code** at 6850eb9; file and line references are given in the text.
- **Design docs and reports:** `docs/design/chat-structured.md`, `docs/design/ui-v2.md`, `docs/research/discovery-2026-11-22/bugs-reported.md`.
- **Cached official docs**, snapshot of 2026-11-22, in `%LOCALAPPDATA%\Monolith-dev\research\docs-2026-11-22\pages\`:
  - `desktop.md`, `permission-modes.md`, `model-config.md`, `workflows.md`, `auto-mode-classifier-billing.md`, `settings-reference.md` (`spinnerVerbs`);
  - `agent-sdk__typescript.md`: `SDKSystemMessage`, `SDKControlInitializeResponse`, `ModelInfo`, `McpServerStatus`, `SDKThinkingTokensMessage`, `SDKToolProgressMessage`, `SDKTaskStartedMessage`, `applyFlagSettings()`.
- **Public docs**, fetched on 2026-11-22:
  - https://zed.dev/docs/ai/agent-panel
  - https://learn.chatgpt.com/docs/codex/cli (redirected from developers.openai.com/codex/cli/features)
  - https://cursor.com/docs/agent/overview
